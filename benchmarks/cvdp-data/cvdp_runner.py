#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""cvdp_runner — CVDP 基准的本地评估管道（无 Docker，用本地 Verilator/Icarus）。

工作区结构（模拟 Docker 容器内布局）：
  workdir/
    src/       ← harness（test_runner.py + test_*.py + .env + harness_library.py）
    code/rtl/  ← 模型输出 .sv
"""
import argparse
import ast
import itertools
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

DATA_DIR = Path(os.environ.get("CVDP_DATA_DIR")
                or Path(__file__).resolve().parents[2] / "benchmarks" / "cvdp-data")
RESULTS_DIR = DATA_DIR / "results"


def load_problems():
    dataset = DATA_DIR / "cvdp_v1.1.0_nonagentic_code_generation_no_commercial.jsonl"
    return {json.loads(l)["id"]: json.loads(l) for l in dataset.read_text().splitlines() if l.strip()}


def run_problem(problem, solution_sv: str | None, workdir: Path | None = None):
    """运行单题评估。solution_sv = 模型生成的 SystemVerilog 代码。"""
    pid = problem["id"]
    workdir = workdir or Path(tempfile.mkdtemp(prefix=f"cvdp-{pid[:25]}-"))
    workdir.mkdir(parents=True, exist_ok=True)

    # 1. 展开 harness 文件到 workdir/src/
    harness = problem.get("harness", {}).get("files", {})
    for fname, content in harness.items():
        if fname.startswith("src/"):
            fpath = workdir / fname
            fpath.parent.mkdir(parents=True, exist_ok=True)
            fpath.write_text(content)
        elif fname == "docker-compose.yml":
            (workdir / fname).write_text(content)  # 保存但不使用
        else:
            fpath = workdir / "src" / fname
            fpath.parent.mkdir(parents=True, exist_ok=True)
            fpath.write_text(content)

    # 2. 写模型输出到 workdir/code/rtl/
    if solution_sv is None:
        # 无模型输出 → 从 output.context 提取（非空内容）
        ctx = problem.get("output", {}).get("context", {})
        for fname, content in ctx.items():
            fpath = workdir / "code" / fname
            fpath.parent.mkdir(parents=True, exist_ok=True)
            if content:
                fpath.write_text(content)
                solution_sv = content
        if solution_sv is None:
            return {"id": pid, "status": "NO_SOLUTION"}

    # 写入 .env 中指定的路径（VERILOG_SOURCES）
    env_content = harness.get("src/.env", "")
    env = {}
    for line in env_content.splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            k, _, v = line.partition("=")
            env[k.strip()] = v.strip()

    # 解析 VERILOG_SOURCES → 相对于 /code/ 的文件名
    vsrc = env.get("VERILOG_SOURCES", "")
    vsrc_file = vsrc.replace("/code/", "").strip()  # e.g., "rtl/16qam_mapper.sv"
    out_file = workdir / "code" / vsrc_file
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(solution_sv)

    # 3. 运行 cocotb test（用 cocotb runner 直接调 build+test）
    run_env = dict(os.environ)
    run_env.update(env)
    run_env["VERILOG_SOURCES"] = str(out_file)
    run_env["PYTHONPATH"] = str(workdir / "src")  # 让 cocotb 找到 test module
    run_env["PATH"] = f"/home/huawei/simulate/toolchain/verilator/bin:/usr/bin:/bin:{run_env.get('PATH','')}"
    run_env["VERILATOR_ROOT"] = "/home/huawei/simulate/toolchain/verilator/share/verilator"

    # 选择仿真器（Verilator + cocotb 已验证可跑）
    sim = "verilator"  # 固定用 Verilator（cocotb 2.1.0 + Verilator 5.050 验证通过）

    print(f"  [run] {pid}")
    print(f"  [run] SIM={sim}, TOP={env.get('TOPLEVEL','?')}")
    print(f"  [run] workspace={workdir}")

    # 直接调 cocotb runner（build + test）
    module_name = env.get("MODULE", "")
    toplevel = env.get("TOPLEVEL", "")

    # 检测是否是参数化测试（test_runner.py 里有 parameters= 或 parametrize）
    params_list = extract_build_params(harness)
    if not params_list:
        params_list = [None]  # 无参数化，跑一次

    all_results = []
    for params in params_list:
        params_str = ""
        build_params_line = ""
        if params:
            params_str = json.dumps(params)
            items = ", ".join(f'"{k}": {v}' for k, v in params.items())
            build_params_line = f"parameters={{{items}}},"

        test_script = f'''
import sys, json
sys.path.insert(0, "{workdir / "src"}")
from cocotb_tools.runner import get_runner
runner = get_runner("{sim}")
runner.build(
    sources=["{out_file}"],
    hdl_toplevel="{toplevel}",
    {build_params_line}
    always=True, clean=True,
    build_args=["--timing", "-Wno-fatal"],
)
runner.test(hdl_toplevel="{toplevel}", test_module="{module_name}")
'''
        script_file = workdir / "run_cocotb.py"
        script_file.write_text(test_script)

        cmd = ["/usr/bin/python3", str(script_file)]
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, env=run_env,
                               cwd=str(workdir), timeout=180)
            stdout = r.stdout
            import re as _re
            m = _re.search(r"TESTS=(\d+) PASS=(\d+) FAIL=(\d+)", stdout)
            if m:
                total, passed, failed = int(m.group(1)), int(m.group(2)), int(m.group(3))
                status = "PASS" if failed == 0 and passed > 0 else "FAIL"
                entry = {"status": status, "passed": passed, "total": total, "params": params}
                if status == "FAIL":
                    # 提取失败反馈（断言/期望值/错误行，通道自检）
                    fb = extract_feedback(stdout)
                    if fb:
                        entry["assertion"] = fb
                    else:
                        entry["assertion"] = stdout[-200:] if stdout.strip() else ""
                        entry["feedback_flag"] = "NO_ASSERTION_FOUND"  # 区分通道坏与无信息
                all_results.append(entry)
            else:
                all_results.append({"status": "ERROR", "params": params,
                                   "stdout_tail": stdout[-300:], "stderr_tail": r.stderr[-200:]})
        except subprocess.TimeoutExpired:
            all_results.append({"status": "TIMEOUT", "params": params})
        except Exception as e:
            all_results.append({"status": "ERROR", "params": params, "error": str(e)})

    # 汇总所有参数化的结果
    if len(all_results) == 1 and all_results[0].get("params") is None:
        # 无参数化，直接返回单次结果
        r = all_results[0]
        out = {"id": pid, "status": r["status"],
               "passed": r.get("passed"), "total": r.get("total"),
               "stdout_tail": r.get("stdout_tail", ""), "stderr_tail": r.get("stderr_tail", "")}
        if r.get("assertion"):
            out["assertion"] = r["assertion"]
        return out

    # 参数化：全部 PASS 才 PASS
    all_pass = all(r["status"] == "PASS" for r in all_results)
    total_passed = sum(r.get("passed", 0) for r in all_results)
    total_tests = sum(r.get("total", 0) for r in all_results)
    params_summary = [{**{"N/M": r.get("params", {})}, "status": r["status"],
                       **({"assertion": r["assertion"]} if r.get("assertion") else {})}
                      for r in all_results]
    return {"id": pid, "status": "PASS" if all_pass else "FAIL",
            "passed": total_passed, "total": total_tests,
            "param_results": params_summary,
            "stdout_tail": all_results[-1].get("stdout_tail", "")}


def extract_feedback(stdout: str, max_lines: int = 3) -> str:
    """从 cocotb 输出提取可判读的失败反馈：断言行/期望值行/错误行，过滤分隔符噪音。"""
    lines = []
    for ln in stdout.splitlines():
        s = ln.strip()
        if not s:
            continue
        low = s.lower()
        if ("assert" in low or "expected" in low or "failed" in low or "error" in low
                or "mismatch" in low):
            # 跳过纯分隔符/星号行与构建噪音
            if set(s) & {"*", "=", "-"} and len(set(s)) <= 3:
                continue
            if s.startswith(("g++", "ccache", "make", "%")):
                continue
            lines.append(s[:220])
    # 去重保序
    seen, out = set(), []
    for ln in lines:
        if ln not in seen:
            seen.add(ln)
            out.append(ln)
    return "\n".join(out[-max_lines:])


def run_problem_agentic(problem, solution_files: dict, workdir: Path | None = None):
    """运行 agentic 题评估。solution_files = {相对路径: 文件内容}，覆盖到 repo 的 patch 位置。

    与非代理式的区别：repo 里有既有模块（context），编译源是 VERILOG_SOURCES 列出的
    多个文件，解法文件写到 patch 路径（可能覆盖已有文件）。
    """
    pid = problem["id"]
    workdir = workdir or Path(tempfile.mkdtemp(prefix=f"cvdp-ag-{pid[:25]}-"))
    code_dir = workdir / "code"
    code_dir.mkdir(parents=True, exist_ok=True)

    # 1. 展开 mini-repo（context: docs/ + rtl/）
    for fname, content in (problem.get("context") or {}).items():
        fpath = code_dir / fname
        fpath.parent.mkdir(parents=True, exist_ok=True)
        fpath.write_text(content)

    # 2. 展开 harness src/
    harness = problem.get("harness", {})
    for fname, content in harness.items():
        if fname.startswith("src/"):
            fpath = workdir / fname
            fpath.parent.mkdir(parents=True, exist_ok=True)
            fpath.write_text(content)

    # 3. 写解法文件到 patch 路径（覆盖已有）
    for rel, content in solution_files.items():
        fpath = code_dir / rel
        fpath.parent.mkdir(parents=True, exist_ok=True)
        fpath.write_text(content)

    # 4. 解析 .env
    env_content = harness.get("src/.env", "")
    env = {}
    for line in env_content.splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            k, _, v = line.partition("=")
            env[k.strip()] = v.strip()

    # VERILOG_SOURCES 多文件
    srcs = [s.replace("/code/", "").strip() for s in env.get("VERILOG_SOURCES", "").split()]
    src_files = []
    for s in srcs:
        f = code_dir / s
        if not f.exists():
            return {"id": pid, "status": "MISSING_SOURCE", "detail": f"repo 缺 {s}"}
        src_files.append(f)

    toplevel = env.get("TOPLEVEL", "")
    module_name = env.get("MODULE", "")

    # 5. 参数化检测
    params_list = extract_build_params(harness)
    if not params_list:
        params_list = [None]

    run_env = dict(os.environ)
    run_env["PYTHONPATH"] = str(workdir / "src")
    run_env["PATH"] = f"/home/huawei/simulate/toolchain/verilator/bin:/usr/bin:/bin:{run_env.get('PATH','')}"
    run_env["VERILATOR_ROOT"] = "/home/huawei/simulate/toolchain/verilator/share/verilator"

    print(f"  [agentic-run] {pid}: {len(src_files)} 源文件, TOP={toplevel}")

    all_results = []
    for params in params_list:
        build_params_line = ""
        if params:
            items = ", ".join(f'"{k}": {v}' for k, v in params.items())
            build_params_line = f"parameters={{{items}}},"
        src_list = ", ".join(f'"{f}"' for f in src_files)
        test_script = f'''
import sys, re, json
sys.path.insert(0, "{workdir / "src"}")
from cocotb_tools.runner import get_runner
runner = get_runner("verilator")
runner.build(
    sources=[{src_list}],
    hdl_toplevel="{toplevel}",
    {build_params_line}
    always=True, clean=True,
    build_args=["--timing", "-Wno-fatal"],
)
runner.test(hdl_toplevel="{toplevel}", test_module="{module_name}")
'''
        script_file = workdir / "run_cocotb.py"
        script_file.write_text(test_script)

        cmd = ["/usr/bin/python3", str(script_file)]
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, env=run_env,
                               cwd=str(workdir), timeout=300)
            stdout = r.stdout
            m = re.search(r"TESTS=(\d+) PASS=(\d+) FAIL=(\d+)", stdout)
            if m:
                total, passed, failed = int(m.group(1)), int(m.group(2)), int(m.group(3))
                status = "PASS" if failed == 0 and passed > 0 else "FAIL"
                entry = {"status": status, "passed": passed, "total": total, "params": params}
                if status == "FAIL":
                    fb = extract_feedback(stdout)
                    if fb:
                        entry["assertion"] = fb
                    else:
                        entry["assertion"] = stdout[-200:] if stdout.strip() else ""
                        entry["feedback_flag"] = "NO_ASSERTION_FOUND"
                all_results.append(entry)
            else:
                all_results.append({"status": "ERROR", "params": params,
                                   "stdout_tail": (stdout[-300:] + r.stderr[-300:])[-400:]})
        except subprocess.TimeoutExpired:
            all_results.append({"status": "TIMEOUT", "params": params})
        except Exception as e:
            all_results.append({"status": "ERROR", "params": params, "error": str(e)})

    if len(all_results) == 1 and all_results[0].get("params") is None:
        r = all_results[0]
        out = {"id": pid, "status": r["status"],
               "passed": r.get("passed"), "total": r.get("total"),
               "stdout_tail": r.get("stdout_tail", ""), "stderr_tail": ""}
        if r.get("assertion"):
            out["assertion"] = r["assertion"]
        if r.get("feedback_flag"):
            out["feedback_flag"] = r["feedback_flag"]
        return out

    all_pass = all(r["status"] == "PASS" for r in all_results)
    return {"id": pid, "status": "PASS" if all_pass else "FAIL",
            "passed": sum(r.get("passed", 0) for r in all_results),
            "total": sum(r.get("total", 0) for r in all_results),
            "param_results": [{"params": r.get("params"), "status": r["status"]} for r in all_results]}


def load_agentic_problems():
    dataset = DATA_DIR / "cvdp_v1.1.0_agentic_code_generation_no_commercial.jsonl"
    return {json.loads(l)["id"]: json.loads(l) for l in dataset.read_text().splitlines() if l.strip()}


def cmd_run_agentic(args):
    problems = load_agentic_problems()
    if args.problem not in problems:
        print(f"未找到: {args.problem}（可用 {len(problems)} 题）")
        sys.exit(1)
    p = problems[args.problem]
    # solution-dir 下的文件按相对路径收集
    sol_dir = Path(args.solution_dir)
    solution_files = {}
    for f in sorted(sol_dir.rglob("*")):
        if not f.is_file():
            continue
        # 解法目录可能混入仿真构建产物（二进制）；RTL 解法都是文本，跳过不可解码文件
        try:
            solution_files[str(f.relative_to(sol_dir))] = f.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            print(f"  [skip] 非文本文件：{f.relative_to(sol_dir)}")
            continue
    if not solution_files:
        print(f"解法目录为空: {sol_dir}")
        sys.exit(1)
    r = run_problem_agentic(p, solution_files)
    print(json.dumps(r, indent=2, ensure_ascii=False))
    sys.exit(0 if r["status"] == "PASS" else 1)


def _parse_param_values(expr: str) -> list:
    """把 parametrize 的取值表达式转成确定性列表。

    字面量直接 ast.literal_eval；range 展开；random.randint 取区间中点（CVDP
    官方 harness 本身用随机值，平台侧判分选一个稳定代表值，避免同一交付每次判分不同）。
    """
    expr = expr.strip()
    if expr.startswith("["):
        try:
            values = ast.literal_eval(expr)
            return values if isinstance(values, list) else []
        except (ValueError, SyntaxError):
            pass
        m = re.fullmatch(r'\[\s*random\.randint\(\s*(\d+)\s*,\s*(\d+)\s*\)\s*\]', expr)
        if m:
            lo, hi = int(m.group(1)), int(m.group(2))
            return [(lo + hi) // 2]
        return []
    m = re.fullmatch(r'range\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?(?:,\s*(\d+)\s*)?\)', expr)
    if m:
        start = int(m.group(1))
        stop = int(m.group(2)) if m.group(2) is not None else start
        step = int(m.group(3) or 1)
        if m.group(2) is None:
            start, stop = 0, int(m.group(1))
        return list(range(start, stop, step or 1))
    m = re.fullmatch(r'random\.randint\(\s*(\d+)\s*,\s*(\d+)\s*\)', expr)
    if m:
        lo, hi = int(m.group(1)), int(m.group(2))
        return [(lo + hi) // 2]
    return []


def extract_build_params(harness_files: dict) -> list:
    """从 test_runner.py 中提取 build parameters 列表（pytest 参数化 → 笛卡尔积）。

    CVDP 的 test_runner.py 常写成：
        @pytest.mark.parametrize("WIDTH", [4, 5, 8, 12])
        @pytest.mark.parametrize("CHECK_MODE", [0, 1])
    以前这里只解析 `test_param` / `parameters={...}`，会把参数化题当成默认参数跑一遍，
    平台侧判分因此比官方 harness 弱。这里按 parametrize 展开；超过 256 组时截断，
    避免单题判分无限膨胀（截断会在返回值之外由调用方日志体现）。
    """
    import math

    for fname, content in harness_files.items():
        if "test_runner" not in fname:
            continue

        # 1) pytest.mark.parametrize：取所有装饰器，做笛卡尔积
        #    支持 [4,5]、range(n)、[random.randint(a,b)] 三种常见写法。
        marks = re.findall(
            r'@pytest\.mark\.parametrize\(\s*["\'](\w+)["\']\s*,\s*'
            r'(\[[^\]]*\]|range\([^)]*\)|random\.randint\([^)]*\))\s*\)',
            content)
        names, value_lists = [], []
        for name, expr in marks:
            if name == "test":
                # pytest 的重复次数，不是 RTL 参数；传给 Verilator 会变成无关参数
                continue
            values = _parse_param_values(expr)
            if values:
                names.append(name)
                value_lists.append(values)
        if names:
            combos = [dict(zip(names, combo))
                      for combo in itertools.product(*value_lists)]
            return combos[:256]

        # 2) 旧式 test_param = [...]：N → M = ceil(log2(N))
        m = re.search(r'test_param\s*=\s*\[([^\]]+)\]', content)
        if m:
            n_values = [int(x.strip()) for x in m.group(1).split(',')
                        if x.strip().isdigit()]
            return [{"N": n, "M": math.ceil(math.log2(n)) if n > 1 else 1}
                    for n in n_values]

        # 3) 直接写死一组 parameters={...}
        m = re.search(r'parameters\s*=\s*\{([^}]+)\}', content)
        if m:
            pairs = re.findall(r'["\']?(\w+)["\']?\s*:\s*(\d+)', m.group(1))
            if pairs:
                return [{k: int(v) for k, v in pairs}]

    return []  # 非参数化


def cmd_run(args):
    problems = load_problems()
    if args.problem not in problems:
        print(f"未找到: {args.problem}（可用 {len(problems)} 题）")
        sys.exit(1)
    sol = Path(args.solution).read_text() if args.solution else None
    r = run_problem(problems[args.problem], sol)
    print(json.dumps(r, indent=2, ensure_ascii=False))
    sys.exit(0 if r["status"] == "PASS" else 1)


def cmd_test(args):
    """测试评估管道本身（用一道题跑一次全流程）"""
    problems = load_problems()
    # 用最简单的一道（easy, cid002）
    for pid, p in problems.items():
        if "easy" in p.get("categories", []) and p["categories"][0] == "cid002":
            print(f"测试题：{pid}")
            r = run_problem(p, None)  # None → 尝试从 context 获取
            print(json.dumps(r, indent=2, ensure_ascii=False))
            return


def cmd_batch(args):
    problems = load_problems()
    ids = json.loads(Path(args.ids_file).read_text())
    RESULTS_DIR.mkdir(exist_ok=True)
    solutions_dir = DATA_DIR / "solutions"
    results = []
    for pid in ids:
        if pid not in problems:
            results.append({"id": pid, "status": "NOT_FOUND"})
            continue
        # solutions/<题名去前缀>.sv 自动查找（cvdp_copilot_xxx → xxx.sv）
        short = pid.replace("cvdp_copilot_", "")
        sol_file = solutions_dir / f"{short}.sv"
        sol = sol_file.read_text() if sol_file.exists() else None
        if sol is None:
            results.append({"id": pid, "status": "NO_SOLUTION"})
            print(f"  {pid} → NO_SOLUTION（solutions/{short}.sv 不存在）")
            continue
        r = run_problem(problems[pid], sol)
        results.append(r)
        print(f"  {pid} → {r['status']}")
    out = RESULTS_DIR / (Path(args.ids_file).stem + "_results.json")
    json.dump(results, out.open("w"), indent=1, ensure_ascii=False)
    passed = sum(1 for r in results if r["status"] == "PASS")
    print(f"\n=== {passed}/{len(results)} PASS ===")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("run")
    s.add_argument("--problem", required=True)
    s.add_argument("--solution")
    s.set_defaults(fn=cmd_run)
    s = sub.add_parser("run-agentic")
    s.add_argument("--problem", required=True)
    s.add_argument("--solution-dir", required=True)
    s.set_defaults(fn=cmd_run_agentic)
    s = sub.add_parser("test")
    s.set_defaults(fn=cmd_test)
    s = sub.add_parser("batch")
    s.add_argument("--ids-file", required=True)
    s.set_defaults(fn=cmd_batch)
    args = ap.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
