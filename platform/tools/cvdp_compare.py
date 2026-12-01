#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""CVDP 对比试验：固定 case 清单，用同一个平台侧判分器比较 agent 配置。

设计原则：
- case 清单在 prepare 时冻结；之后只按 ID 取题，不重新挑题。
- 所有配置都跑同一个隐藏 harness（cvdp_runner.py），PASS/FAIL 口径一致。
- 已看过的题、题目缺陷默认排除；排除项写进 manifest，不靠“记得”。
- 单发基线不提供任何工具；L5 复用平台已有层包，必要时可创建并派发。
- 结果落 runs.jsonl；report 只做配对统计，不把基建错误算成 agent 失败。

用法：
    python3 platform/tools/cvdp_compare.py prepare
    python3 platform/tools/cvdp_compare.py run --config single_shot --limit 2
    python3 platform/tools/cvdp_compare.py run --config l5 --limit 2
    python3 platform/tools/cvdp_compare.py report
"""
import argparse
import hashlib
import importlib.util
import itertools
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "platform" / "tools"))

import runtime  # noqa: E402
import wf  # noqa: E402

EXPERIMENT_DIR = ROOT / "platform" / "experiments" / "cvdp-compare"
CASES_SRC = ROOT / "platform" / "benchmarks" / "cvdp" / "cases.jsonl"
DATA_DIR = ROOT / "benchmarks" / "cvdp-data"
RUNNER = DATA_DIR / "cvdp_runner.py"
AGENTIC_DATASET = DATA_DIR / "cvdp_v1.1.0_agentic_code_generation_no_commercial.jsonl"

DIFF_ORDER = {"easy": 0, "medium": 1, "hard": 2}
SUBMIT_TOOL = {"type": "function", "function": {
    "name": "submit_files",
    "description": "提交最终 RTL 文件；这是单发基线唯一的输出动作，不执行其他工具。",
    "parameters": {"type": "object", "required": ["files"], "properties": {
        "files": {"type": "object", "description": "相对路径 -> 完整文件内容",
                  "additionalProperties": {"type": "string"}}}}}}
CONFIGS = {
    "single_shot": "裸模型单发：只给 TASK.md + mini-repo，一次回复，无工具",
    "ace_rtl": "业界专项 agent 复现（ACE-RTL 式 generate-test-reflect）：同模型同判分器，无平台层纪律",
    "l5": "平台单层 L5：领域工具、接口卡、平台侧隐藏 harness 判分",
    "flow": "平台缺陷修复流程：L1 观测 → L2 归因 → L5d 修复 → L8 结论",
}

# ACE-RTL（arXiv:2602.10218）= Generator + Reflector + Coordinator 的迭代循环。
# 复现口径：三个角色都用同一个模型（GLM-5.3），与 l5 臂一致；被测变量是 agent 设计本身。
# Generator 用小步工具循环实现（本端点模型在单发大工件时会把预算耗在思维链上，
# 永远不输出工具调用；小步写入与 l5 臂同力学，也更贴近论文的迭代式部署形态）。
ACE_ROUNDS = 3              # 宏观 generate-test-reflect 轮数
ACE_INNER_CALLS = 16        # 每轮 Generator 最多模型调用数
ACE_KEEP_LESSONS = 4        # Coordinator：上下文只保留最近 4 条反思教训
ACE_TOOLS = [
    {"type": "function", "function": {
        "name": "write_file", "description": "写一个文件（相对本工作区）。RTL 写到目标路径；"
         "testbench 固定写 tb/tb_top.sv（顶层模块名 tb_top，全部检查通过后 $display(\"TB_PASS\")）。",
        "parameters": {"type": "object", "required": ["path", "content"], "properties": {
            "path": {"type": "string"}, "content": {"type": "string"}}}}},
    {"type": "function", "function": {
        "name": "read_repo", "description": "读工作区里一个文本文件（repo 源码或自己写的文件）。",
        "parameters": {"type": "object", "required": ["path"], "properties": {
            "path": {"type": "string"}}}}},
    {"type": "function", "function": {
        "name": "run_sim", "description": "编译并运行 tb/tb_top.sv（Verilator）。返回是否 TB_PASS 与日志尾部。",
        "parameters": {"type": "object", "properties": {}, "required": []}}},
    {"type": "function", "function": {
        "name": "done", "description": "本轮生成结束（自测已过或确认无法再改进）。",
        "parameters": {"type": "object", "properties": {"note": {"type": "string"}}, "required": []}}},
]


def _now():
    return datetime.now().strftime("%Y-%m-%dT%H:%M:%S")


def _load_jsonl(path):
    return [json.loads(line) for line in Path(path).read_text(encoding="utf-8").splitlines()
            if line.strip()]


def _write_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def _append_jsonl(path, row):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")


def _sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _safe_slug(text):
    s = re.sub(r"[^A-Za-z0-9._-]+", "-", text).strip("-")
    return s[:80] or "case"


def _load_problems():
    out = {}
    for line in AGENTIC_DATASET.read_text(encoding="utf-8").splitlines():
        if line.strip():
            d = json.loads(line)
            out[d["id"]] = d
    return out


def _target_path(problem):
    patch = problem.get("patch") or {}
    if patch:
        return next(iter(patch))
    env = ((problem.get("harness") or {}).get("src/.env") or "")
    top = ""
    for line in env.splitlines():
        if line.strip().startswith("TOPLEVEL"):
            top = line.split("=", 1)[-1].strip()
    return f"rtl/{top}.sv" if top else ""


def _ensure_eval_packet(case_id, problem):
    """为没有人工评测包的 case 生成可见输入包（TASK.md + repo + DEPLOY.txt）。

    只写 prompt/context 与目标路径，不写 harness/patch；生成物在 benchmarks/cvdp-data
    下，和现有人工包同一布局，L5 的 case_inspect/case_read 才能看到。
    """
    short = case_id.removeprefix("cvdp_agentic_").removeprefix("cvdp_copilot_")
    base = DATA_DIR / "eval_packets" / short
    if (base / "TASK.md").is_file():
        return base
    base.mkdir(parents=True, exist_ok=True)
    (base / "TASK.md").write_text(problem.get("prompt") or "", encoding="utf-8")
    for name, text in (problem.get("context") or {}).items():
        p = base / "repo" / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    top = ""
    env = ((problem.get("harness") or {}).get("src/.env") or "")
    for line in env.splitlines():
        if line.strip().startswith("TOPLEVEL"):
            top = line.split("=", 1)[-1].strip()
    target = _target_path(problem)
    lines = ["目标文件（你的解法写到这些相对路径，可覆盖已有文件）:"]
    if target:
        lines.append(f"  {target}")
    if top:
        lines.append(f"顶层模块名（综合顶层）: {top}")
    (base / "DEPLOY.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return base


def _select_cases(include_seen=False, include_defects=False):
    """从已登记案例清单里选 unseen agentic；默认排除已看过的题和题目缺陷。"""
    rows = _load_jsonl(CASES_SRC)
    out = []
    for r in rows:
        if not str(r.get("id", "")).startswith("cvdp_agentic_"):
            continue
        seen = bool((r.get("exposure") or {}).get("seen"))
        defect = bool(r.get("defect"))
        if seen and not include_seen:
            continue
        if defect and not include_defects:
            continue
        out.append(r)
    out.sort(key=lambda r: (DIFF_ORDER.get(r.get("difficulty", ""), 9), r["id"]))
    return out


def cmd_prepare(args):
    cases = _select_cases(include_seen=args.include_seen, include_defects=args.include_defects)
    if args.limit:
        cases = cases[: args.limit]
    problems = _load_problems()
    selected = []
    packets = 0
    for r in cases:
        p = problems.get(r["id"]) or {}
        target = _target_path(p)
        if p:
            _ensure_eval_packet(r["id"], p)
            packets += 1
        selected.append({
            "case_id": r["id"],
            "title": r.get("title", ""),
            "difficulty": r.get("difficulty", ""),
            "categories": r.get("categories", []),
            "target": target,
            "excluded": {
                "seen": bool((r.get("exposure") or {}).get("seen")),
                "defect": bool(r.get("defect")),
            },
            "source_file": (r.get("source") or {}).get("file", ""),
            "source_line": (r.get("source") or {}).get("line"),
        })
    EXPERIMENT_DIR.mkdir(parents=True, exist_ok=True)
    cases_path = EXPERIMENT_DIR / "cases.jsonl"
    cases_path.write_text(
        "".join(json.dumps(x, ensure_ascii=False) + "\n" for x in selected),
        encoding="utf-8")
    manifest = {
        "experiment_id": "CVDP-COMPARE-20261130",
        "created_at": _now(),
        "purpose": "在同一批 unseen CVDP agentic case 上比较单发基线与平台 L5 工作流",
        "dataset": str(AGENTIC_DATASET.relative_to(ROOT)),
        "dataset_sha256": _sha256(AGENTIC_DATASET),
        "case_list": str(cases_path.relative_to(ROOT)),
        "case_count": len(selected),
        "eval_packet_count": packets,
        "selection": {
            "kind": "agentic",
            "exclude_seen": not args.include_seen,
            "exclude_defect": not args.include_defects,
            "limit": args.limit,
        },
        "configs": {k: {"description": v, "turns": "single_shot=1；l5=运行时 max_turns"}
                    for k, v in CONFIGS.items()},
        "scoring": {
            "executor": "platform",
            "runner": str(RUNNER.relative_to(ROOT)),
            "verdict": "cvdp_runner exit status",
            "parameterization": "按 test_runner.py 的 pytest parametrize 展开",
        },
        "exclusions": {
            "seen": "exposure.seen=true 不进入能力结论",
            "defect": "cases.jsonl 的 defect 字段非空不进入分母",
            "infra_errors": "API/构建/环境错误记录为 error，不算 agent fail",
        },
        "metrics": ["case-level pass@1", "per-difficulty pass@1", "paired pass/fail"],
    }
    _write_json(EXPERIMENT_DIR / "manifest.json", manifest)
    (EXPERIMENT_DIR / "runs.jsonl").touch()
    print(f"实验清单已冻结：{len(selected)} 个 case")
    for d in ("easy", "medium", "hard"):
        n = sum(1 for x in selected if x["difficulty"] == d)
        if n:
            print(f"  {d}: {n}")
    print(f"  manifest: {EXPERIMENT_DIR / 'manifest.json'}")
    print(f"  cases:    {cases_path}")
    print("下一步：run --config single_shot --limit N；L5 可复用已有层包或用 --create-l5")


def _visible_prompt(problem, target):
    prompt = (problem.get("prompt") or "").strip()
    context = problem.get("context") or {}
    parts = [
        "你是 RTL 工程师。根据 TASK.md 和 repo 实现/修复目标 RTL。",
        "只调用 submit_files 提交最终文件，不要输出分析；files 的键是相对路径，值是完整文件内容。",
        f"目标路径：{target or '按 TASK.md 指定'}",
        "",
        "## TASK.md",
        prompt,
        "",
        "## repo",
    ]
    for name, text in sorted(context.items()):
        parts.append(f"### {name}\n{text}")
    return "\n".join(parts)


def _extract_files(text, target):
    """从模型回复里提取文件；优先 JSON，退化到代码块。"""
    raw = text.strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", raw, re.S)
        data = None
        if m:
            try:
                data = json.loads(m.group(0))
            except json.JSONDecodeError:
                data = None
    files = {}
    if isinstance(data, dict):
        body = data.get("files") if isinstance(data.get("files"), dict) else data
        for k, v in body.items():
            if isinstance(v, str) and ("/" in str(k) or str(k).endswith((".sv", ".v", ".svh"))):
                files[str(k).lstrip("./")] = v
    if not files:
        blocks = re.findall(r"```(?:systemverilog|verilog|sv)?\s*(.*?)```", text, re.S)
        if blocks and target:
            files[target] = "\n".join(blocks).strip() + "\n"
    if files and target and target not in files:
        # 单文件回复：模型可能只给了一个文件名或没有文件名，归到目标路径
        if len(files) == 1:
            files = {target: next(iter(files.values()))}
        else:
            hit = next((k for k in files if Path(k).name == Path(target).name), None)
            if hit:
                files[target] = files.pop(hit)
    return files


def _run_runner(case_id, solution_dir, timeout=1200):
    env = dict(os.environ)
    env["CVDP_DATA_DIR"] = str(DATA_DIR)
    cmd = [sys.executable, str(RUNNER), "run-agentic",
           "--problem", case_id, "--solution-dir", str(solution_dir)]
    p = subprocess.run(cmd, cwd=str(ROOT), text=True, capture_output=True,
                       timeout=timeout, env=env)
    out = (p.stdout or "") + ("\n" + p.stderr if p.stderr else "")
    return p.returncode, out


def _ace_self_test(work):
    """test 步：Verilator 编译并运行 agent 自写的 tb/tb_top.sv。

    返回 (是否 TB_PASS, 日志尾部)。tb 不存在或编译失败都算失败并带回日志供反思。
    """
    tb = work / "tb" / "tb_top.sv"
    if not tb.is_file():
        return False, "缺少 tb/tb_top.sv——先用 write_file 写固定路径的 testbench。"
    rtl = sorted(str(p.relative_to(work)) for p in (work / "rtl").rglob("*.sv"))
    env_sh = ROOT / "toolchain" / "env.sh"
    script = (
        (f"source {env_sh} && " if env_sh.is_file() else "")
        + "verilator --binary --timing -Wno-fatal -sv tb/tb_top.sv "
        + " ".join(rtl)
        + " --top-module tb_top -Mdir sim_ace >/dev/null 2>&1 && ./sim_ace/Vtb_top")
    p = subprocess.run(["bash", "-lc", script], cwd=str(work), text=True,
                       capture_output=True, timeout=240)
    out = (p.stdout or "") + ("\n" + p.stderr if p.stderr else "")
    return ("TB_PASS" in out and p.returncode == 0), out[-3000:]


def _ace_tool_exec(name, args, work):
    """Generator 的通用小工具：写文件 / 读文件 / 跑自测。无任何平台领域工具。"""
    if name == "write_file":
        rel = str(args.get("path") or "").lstrip("./")
        p = (work / rel).resolve()
        if work.resolve() not in p.parents:
            return {"error": "只能写工作区内的路径"}
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(str(args.get("content") or ""), encoding="utf-8")
        return {"path": rel, "bytes": p.stat().st_size}
    if name == "read_repo":
        rel = str(args.get("path") or "").lstrip("./")
        p = (work / rel).resolve()
        if work.resolve() not in p.parents or not p.is_file():
            return {"error": "文件不在工作区内"}
        return {"path": rel, "text": p.read_text(encoding="utf-8", errors="replace")[:16000]}
    if name == "run_sim":
        ok, log = _ace_self_test(work)
        return {"tb_pass": ok, "log_tail": log[-2000:]}
    return {"error": f"未知工具：{name}"}


def _run_ace_rtl(case, problem, cfg, progress=None):
    """ACE-RTL 臂：Generator（小步工具循环）→ test → Reflector → Coordinator。

    与 l5 臂共用模型、可见输入、重试策略与平台侧判分；差别是这里没有层纪律、
    类型化领域工具、接口卡与 gate——被测变量就是 agent 设计本身。
    工作目录保留在 experiments 下，便于事后审计每一轮的提交与日志。
    """
    short = _safe_slug(case["case_id"].removeprefix("cvdp_agentic_"))
    work = EXPERIMENT_DIR / "ace" / short
    started = time.time()
    retries, rounds_log = [], []
    target = case.get("target") or _target_path(problem)
    try:
        if work.exists():
            shutil.rmtree(work)
        work.mkdir(parents=True)
        packet = _ensure_eval_packet(case["case_id"], problem)
        if (packet / "repo").is_dir():
            shutil.copytree(packet / "repo", work / "repo")
        spec = _visible_prompt(problem, target)
        lessons = []
        self_pass, last_log, calls = False, "", 0

        def _say(msg):
            if progress:
                progress(msg)
            rounds_log.append({"round": 0, "note": msg, "at": _now()})
            (work / "ace-loop.json").write_text(
                json.dumps({"case": case["case_id"], "rounds": rounds_log,
                            "lessons": lessons}, ensure_ascii=False, indent=1),
                encoding="utf-8")

        for rnd in range(1, ACE_ROUNDS + 1):
            _say(f"round {rnd}/{ACE_ROUNDS} 生成开始")
            ctx = (f"{spec}\n\n## 已有教训（最近 {len(lessons)} 条）\n"
                   + ("\n".join(f"- {x}" for x in lessons) or "（无）"))
            if last_log:
                ctx += f"\n\n## 上一轮自测输出（截尾）\n```\n{last_log}\n```"
            ctx += (f"\n\n工作方式（严格照做）：每次调用只做一个动作，禁止长篇思考，立即调用工具。"
                    f"第一步：read_repo 读 {target} 与规格相关文件；"
                    "然后 write_file 写独立 testbench 到 tb/tb_top.sv；"
                    "再写/改目标 RTL；run_sim 自测；按日志小步修正；自测通过后调用 done。")
            messages = [{"role": "system", "content": "你是 RTL 工程师。每次只做一个动作，"
                                                     "立即调用工具，不要输出分析。"},
                        {"role": "user", "content": ctx}]
            inner = 0
            nudge = 0
            while inner < ACE_INNER_CALLS:
                msg = runtime._chat(
                    cfg, messages, tools=ACE_TOOLS, max_tokens=6000,
                    on_retry=lambda a, n, e: (retries.append({"round": rnd, "call": inner,
                                                              "attempt": a, "of": n,
                                                              "error": e}),
                                              _say(f"round {rnd} 调用重试 {a}/{n}: {e}")))
                calls += 1
                inner += 1
                content = msg.get("content") or ""
                m = {"role": "assistant", "content": content}
                calls_list = msg.get("tool_calls") or []
                if calls_list:
                    m["tool_calls"] = calls_list
                messages.append(m)
                if not calls_list:
                    # 推理截断/空回复：轻推一次再继续，连续两次才结束本轮
                    nudge += 1
                    if nudge >= 2:
                        _say(f"round {rnd} 模型连续未调用工具（第 {inner} 步），本轮结束")
                        break
                    messages.append({"role": "user", "content":
                                     "继续。立即调用下一个工具，不要输出分析。"})
                    continue
                stop = False
                for call in calls_list:
                    fn = call.get("function") or {}
                    name = fn.get("name") or ""
                    try:
                        cargs = json.loads(fn.get("arguments") or "{}")
                    except json.JSONDecodeError:
                        cargs = {}
                    if name == "done":
                        result = {"ok": True, "note": cargs.get("note", "")}
                        stop = True
                    else:
                        result = _ace_tool_exec(name, cargs, work)
                        if name == "run_sim" and result.get("tb_pass"):
                            self_pass = True
                        if name == "write_file":
                            _say(f"round {rnd} 写 {result.get('path')}")
                    messages.append({"role": "tool", "tool_call_id": call.get("id", ""),
                                     "name": name,
                                     "content": json.dumps(result, ensure_ascii=False)})
                if stop:
                    _say(f"round {rnd} 模型声明完成")
                    break
            # test（本轮终判）
            self_pass, last_log = _ace_self_test(work)
            _say(f"round {rnd} 自测 {'PASS' if self_pass else 'FAIL'}")
            rounds_log.append({"round": rnd, "self_test_pass": self_pass,
                               "inner_calls": inner})
            if self_pass or rnd == ACE_ROUNDS:
                break
            # Reflector
            rmsg = runtime._chat(
                cfg,
                [{"role": "system", "content": "你是验证工程师。只输出 ≤200 字的诊断："
                                               "失败原因 + 下一轮修改要点。不要写代码。"},
                 {"role": "user", "content": f"规格目标：{target}\n失败日志（截尾）：\n{last_log}"}],
                tools=[],
                on_retry=lambda a, n, e: retries.append({"round": rnd, "reflect": True,
                                                         "attempt": a, "of": n, "error": e}),
                max_tokens=1024)
            calls += 1
            note = _clean_reflection(rmsg.get("content") or "")
            lessons = lessons[-(ACE_KEEP_LESSONS - 1):] + [note or "（反思为空：重读日志再修）"]
            # Coordinator：反思并入上下文，旧日志由 round 开头的截尾日志携带
        # 平台侧判分（与 l5 臂同一把尺子）；先清掉自测的构建产物，判分器只该看到源码
        shutil.rmtree(work / "sim_ace", ignore_errors=True)
        rc, out = _run_runner(case["case_id"], work)
        verdict = "pass" if rc == 0 else "fail"
        files = sorted(str(p.relative_to(work)) for p in work.rglob("*.sv"))
        row = {
            "run_id": f"CMP-ACE-{short}", "case_id": case["case_id"], "config": "ace_rtl",
            "status": verdict, "verdict": verdict, "turns": calls,
            "duration_s": round(time.time() - started, 1),
            "self_test_pass": self_pass,
            "rounds_used": sum(1 for e in rounds_log if e.get("round", 0) >= 1),
            "files": files, "retries": retries,
            "workdir": str(work.relative_to(ROOT)),
            "score": out[-4000:], "error": "",
        }
        (work / "ace-loop.json").write_text(
            json.dumps({"case": case["case_id"], "rounds": rounds_log, "lessons": lessons},
                       ensure_ascii=False, indent=1), encoding="utf-8")
        return row
    except Exception as e:  # noqa: BLE001
        return {
            "run_id": f"CMP-ACE-{short}", "case_id": case["case_id"], "config": "ace_rtl",
            "status": "error", "verdict": "", "turns": 0,
            "duration_s": round(time.time() - started, 1),
            "self_test_pass": False,
            "rounds_used": sum(1 for e in rounds_log if e.get("round", 0) >= 1),
            "files": [], "retries": retries, "workdir": str(work.relative_to(ROOT)),
            "score": "", "error": f"{type(e).__name__}: {e}",
        }


def _clean_reflection(text):
    lines = [l for l in str(text or "").splitlines() if l.strip()]
    return " ".join(lines)[:400]


def _run_single_shot(case, problem, cfg):
    run_id = f"CMP-{datetime.now().strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}"
    started = time.time()
    retries = []
    target = case.get("target") or _target_path(problem)
    raw_dir = EXPERIMENT_DIR / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    try:
        msg = runtime._chat(
            cfg,
            [{"role": "system", "content": "你是严谨的 RTL 工程师。直接给出最终答案，"
                                           "不要输出分析或思考过程；只按用户给的规格工作。"},
             {"role": "user", "content": _visible_prompt(problem, target)}],
            tools=[SUBMIT_TOOL],
            tool_choice={"type": "function", "function": {"name": "submit_files"}},
            on_retry=lambda a, n, e: retries.append({"attempt": a, "of": n, "error": e}),
            max_tokens=8192,
        )
        raw = json.dumps(msg, ensure_ascii=False)
        (raw_dir / f"{run_id}.txt").write_text(raw, encoding="utf-8")
        files = {}
        for call in msg.get("tool_calls") or []:
            fn = call.get("function") or {}
            if fn.get("name") != "submit_files":
                continue
            try:
                args = json.loads(fn.get("arguments") or "{}")
            except json.JSONDecodeError:
                continue
            if isinstance(args.get("files"), dict):
                files = _extract_files(json.dumps({"files": args["files"]},
                                                  ensure_ascii=False), target)
                break
        if not files:
            files = _extract_files(msg.get("content") or "", target)
        if not files:
            raise RuntimeError("模型没有提交可解析的 RTL 文件")
        work = Path(tempfile.mkdtemp(prefix=f"cmp-single-{_safe_slug(case['case_id'])}-"))
        try:
            for rel, content in files.items():
                dst = work / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                dst.write_text(content)
            rc, out = _run_runner(case["case_id"], work)
        finally:
            shutil.rmtree(work, ignore_errors=True)
        verdict = "pass" if rc == 0 else "fail"
        return {
            "run_id": run_id, "case_id": case["case_id"], "config": "single_shot",
            "status": verdict, "verdict": verdict, "turns": 1,
            "duration_s": round(time.time() - started, 1),
            "files": sorted(files), "retries": retries,
            "score": out[-4000:], "raw_response": str((raw_dir / f"{run_id}.txt").relative_to(ROOT)),
            "error": "",
        }
    except Exception as e:  # noqa: BLE001
        return {
            "run_id": run_id, "case_id": case["case_id"], "config": "single_shot",
            "status": "error", "verdict": "", "turns": 1,
            "duration_s": round(time.time() - started, 1),
            "files": [], "retries": retries, "score": "",
            "raw_response": "", "error": f"{type(e).__name__}: {e}",
        }


def _find_l5_package(w, case_id, template=None):
    tasks = sorted(w.tasks().values(),
                   key=lambda t: str(t.get("created_at") or ""), reverse=True)
    for task in tasks:
        if template and task.get("flow_template") != template:
            continue
        matched = any(case_id in (b.get("case_ids") or [])
                      for b in (task.get("benchmarks") or []))
        if not matched:
            continue
        for it in reversed(task.get("iterations") or []):
            for pkg_id in reversed(it.get("package_ids") or []):
                try:
                    env = w.resolve_pkg(pkg_id)[1]
                except Exception:  # noqa: BLE001
                    continue
                if env["identity"]["layer_id"] == "L5":
                    return task, pkg_id
    return None, None


def _latest_platform_result(w, pkg_id):
    env = w.resolve_pkg(pkg_id)[1]
    results = w.results()
    for ref in reversed(env.get("validation", {}).get("test_result_refs", [])):
        r = results.get(ref)
        if r and r.get("source") == "platform-benchmark":
            return r
    return None


def _latest_l5_job(pkg_id):
    jobs = sorted((ROOT / "platform" / "runtime" / "jobs").glob("*.json"),
                  key=lambda p: p.stat().st_mtime, reverse=True)
    for p in jobs:
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if d.get("package_id") == pkg_id:
            return d
    return None


def _l5_row(w, case, pkg_id, config="l5"):
    result = _latest_platform_result(w, pkg_id)
    job = _latest_l5_job(pkg_id)
    if not result:
        return {
            "run_id": f"CMP-{config.upper()}-{case['case_id']}", "case_id": case["case_id"],
            "config": config, "status": "missing", "verdict": "", "turns": 0,
            "duration_s": None, "package_id": pkg_id, "result_id": "",
            "error": "L5 层包存在，但没有平台侧判分结果",
        }
    return {
        "run_id": f"CMP-{config.upper()}-{case['case_id']}", "case_id": case["case_id"],
        "config": config, "status": result.get("verdict", ""),
        "verdict": result.get("verdict", ""), "turns": (job or {}).get("turns", 0),
        "duration_s": (job or {}).get("duration_s"),
        "package_id": pkg_id, "result_id": result.get("result_id", ""),
        "score": (result.get("notes") or "")[-4000:], "error": "",
    }


def _create_l5_task(case, template="cvdp_rtl"):
    prefix = "cvdp-cmp-flow-" if template == "bug_fix_with_attribution" else "cvdp-cmp-l5-"
    slug = prefix + _safe_slug(case["case_id"].removeprefix("cvdp_agentic_"))
    w = wf.WF(wf.default_root())

    def existing():
        for tid, task in w.tasks().items():
            if task.get("flow_template") != template:
                continue
            if any(case["case_id"] in (b.get("case_ids") or [])
                   for b in (task.get("benchmarks") or [])):
                return tid
        return None

    hit = existing()
    if hit:
        return hit
    cmd = [sys.executable, str(ROOT / "platform" / "tools" / "wf.py"), "task-new",
           "--title", f"CVDP 对比：{case['case_id']}",
           "--slug", slug,
           "--goal", f"实现 {case['case_id']} 的目标 RTL，使隐藏 harness 通过",
           "--benchmark", "cvdp", "--case", f"cvdp:{case['case_id']}",
           "--template", template, "--create",
           "--as", "cvdp-compare", "--agent", "cvdp-compare"]
    p = subprocess.run(cmd, cwd=str(ROOT), text=True, capture_output=True)
    if p.returncode != 0:
        raise RuntimeError((p.stderr or p.stdout or "task-new 失败")[-1000:])
    w = wf.WF(wf.default_root())
    hit = existing()
    if not hit:
        raise RuntimeError("task-new 后找不到对应任务")
    return hit


def _first_package(w, task_id):
    task = w.tasks().get(task_id) or {}
    for it in task.get("iterations") or []:
        for pkg_id in it.get("package_ids") or []:
            return pkg_id
    return None


def _wait_job(job_id, timeout_s=7200):
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        p = ROOT / "platform" / "runtime" / "jobs" / f"{job_id}.json"
        if p.exists():
            d = json.loads(p.read_text(encoding="utf-8"))
            if d.get("status") not in ("queued", "running"):
                return d
        time.sleep(5)
    return {"status": "timeout", "error": f"作业 {job_id} 超时"}


def _run_l5(case, create=False, config="l5"):
    template = "bug_fix_with_attribution" if config == "flow" else "cvdp_rtl"
    w = wf.WF(wf.default_root())
    task, pkg_id = _find_l5_package(w, case["case_id"], template=template)
    if pkg_id:
        row = _l5_row(w, case, pkg_id, config=config)
        # 包存在但还没判分：--create-l5 时继续派发，而不是把 missing 当成最终结果
        if row["status"] != "missing" or not create:
            return row
    if not create:
        return {
            "run_id": f"CMP-{config.upper()}-{case['case_id']}", "case_id": case["case_id"],
            "config": config, "status": "missing", "verdict": "", "turns": 0,
            "duration_s": None, "package_id": "", "result_id": "",
            "error": "没有对应层包；加 --create-l5 创建并派发",
        }
    try:
        task_id = _create_l5_task(case, template=template)
        w = wf.WF(wf.default_root())
        _, pkg_id = _find_l5_package(w, case["case_id"], template=template)
        if not pkg_id:
            raise RuntimeError("已创建任务，但没有找到 L5 层包")
        start_pkg = pkg_id
        if config == "flow":
            start_pkg = _first_package(w, task_id)
            if not start_pkg:
                raise RuntimeError("流程任务没有可派发的首层包")
        job = runtime.MANAGER.start(start_pkg, auto=(config == "flow"), by="cvdp-compare",
                                    agent="benchmark-harness")
        done = _wait_job(job["job_id"])
        if done.get("status") == "timeout":
            return {
                "run_id": f"CMP-{config.upper()}-{case['case_id']}", "case_id": case["case_id"],
                "config": config, "status": "error", "verdict": "", "turns": done.get("turns", 0),
                "duration_s": None, "package_id": pkg_id, "result_id": "",
                "error": done.get("error", "超时"),
            }
        _, pkg_id = _find_l5_package(wf.WF(wf.default_root()), case["case_id"], template=template)
        if not pkg_id:
            return {
                "run_id": f"CMP-{config.upper()}-{case['case_id']}", "case_id": case["case_id"],
                "config": config, "status": "error", "verdict": "",
                "turns": done.get("turns", 0), "duration_s": done.get("duration_s"),
                "package_id": start_pkg, "result_id": "",
                "error": f"流程未到 L5：job={done.get('status')} "
                         f"gate={done.get('gate_verdict', '')}",
            }
        row = _l5_row(wf.WF(wf.default_root()), case, pkg_id, config=config)
        if row["status"] == "missing":
            if done.get("status") == "needs_decision":
                row["status"] = "blocked_signoff"
                row["error"] = (f"流程停在人签字：gate={done.get('gate_verdict', '')} "
                                f"decision={done.get('signoff_decision_id', '')}")
            else:
                row["status"] = "error"
                row["error"] = (f"L5 包未产出平台判分：job={done.get('status')} "
                                f"gate={done.get('gate_verdict', '')} "
                                f"error={done.get('error', '')}")
        return row
    except Exception as e:  # noqa: BLE001
        return {
            "run_id": f"CMP-{config.upper()}-{case['case_id']}", "case_id": case["case_id"],
            "config": config, "status": "error", "verdict": "", "turns": 0,
            "duration_s": None, "package_id": "", "result_id": "",
            "error": f"{type(e).__name__}: {e}",
        }


def _load_cases():
    path = EXPERIMENT_DIR / "cases.jsonl"
    if not path.exists():
        raise SystemExit("先运行 prepare")
    return _load_jsonl(path)


def _load_runs():
    path = EXPERIMENT_DIR / "runs.jsonl"
    if not path.exists():
        return []
    return _load_jsonl(path)


def _ensure_runtime_python():
    """L5/flow 走 LangGraph；系统 python 没装时自动切到平台运行时 venv。"""
    if importlib.util.find_spec("langgraph"):
        return
    py = ROOT / ".venv-runtime" / "bin" / "python"
    if py.exists() and Path(sys.executable) != py:
        os.execv(str(py), [str(py), str(Path(__file__).resolve()), *sys.argv[1:]])
    raise SystemExit("L5/flow 需要 LangGraph：请用 .venv-runtime/bin/python 运行")


def cmd_run(args):
    if args.config in ("l5", "flow"):
        _ensure_runtime_python()
    cases = _load_cases()
    by_id = {c["case_id"]: c for c in cases}
    picked = []
    for cid in args.case or []:
        if cid not in by_id:
            raise SystemExit(f"case 不在冻结清单里：{cid}")
        picked.append(by_id[cid])
    if not picked:
        picked = cases
    if args.limit:
        picked = picked[: args.limit]
    existing = {(r["case_id"], r["config"]) for r in _load_runs()}
    needs_model = args.config in ("single_shot", "ace_rtl")
    cfg = runtime.load_config() if needs_model else None
    if needs_model and not (cfg.get("base_url") and cfg.get("model") and cfg.get("api_key")):
        raise SystemExit("运行时还没配置模型：先在运行时配置 base_url / model / api_key")
    problems = _load_problems()
    n = 0
    for case in picked:
        if not args.force and (case["case_id"], args.config) in existing:
            print(f"跳过（已有结果）：{case['case_id']} {args.config}")
            continue
        print(f"[{args.config}] {case['case_id']} ...", flush=True)
        if case["case_id"] not in problems:
            row = {"run_id": f"CMP-{args.config.upper()}-{case['case_id']}",
                   "case_id": case["case_id"], "config": args.config,
                   "status": "error", "verdict": "", "error": "数据集里找不到这个 case"}
        else:
            _ensure_eval_packet(case["case_id"], problems[case["case_id"]])
            if args.config == "single_shot":
                row = _run_single_shot(case, problems[case["case_id"]], cfg)
            elif args.config == "ace_rtl":
                row = _run_ace_rtl(case, problems[case["case_id"]], cfg,
                                   progress=lambda m: print(f"  [ace] {m}", flush=True))
            else:
                row = _run_l5(case, create=args.create_l5, config=args.config)
        row["recorded_at"] = _now()
        row["experiment_id"] = "CVDP-COMPARE-20261130"
        _append_jsonl(EXPERIMENT_DIR / "runs.jsonl", row)
        print(f"  → {row['status']} {row.get('verdict', '')} "
              f"({row.get('duration_s')}s) {row.get('error', '')[:120]}", flush=True)
        n += 1
    print(f"完成 {n} 条；结果：{EXPERIMENT_DIR / 'runs.jsonl'}")


def _wilson(p, n, z=1.96):
    if n == 0:
        return (0.0, 0.0)
    denom = 1 + z * z / n
    center = (p + z * z / (2 * n)) / denom
    half = z * ((p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5) / denom
    return (max(0.0, center - half), min(1.0, center + half))


def _summary(rows):
    out = {}
    for r in rows:
        c = r["config"]
        s = out.setdefault(c, {"pass": 0, "fail": 0, "error": 0, "missing": 0,
                               "blocked_signoff": 0})
        s[r["status"] if r["status"] in s else "error"] += 1
    return out


def cmd_report(args):
    cases = {c["case_id"]: c for c in _load_cases()}
    rows = _load_runs()
    latest = {}
    for r in rows:
        key = (r["case_id"], r["config"])
        cur = latest.get(key)
        # 基建错误不能覆盖之前的有效判分；新的 pass/fail 才更新结论
        if cur is None or r["status"] in ("pass", "fail") or cur["status"] not in ("pass", "fail"):
            latest[key] = r
    lines = ["# CVDP 对比试验报告", "",
             f"生成时间：{_now()}；case 清单：{len(cases)} 个冻结 case。", "",
             "> 注意：各配置已判分的 case 数可能不同，单看某一配置的 pass@1 不能横向比较；"
             "只有下面“配对结果”里的同一批 case 才是可比的。", "",
             "## 各配置结果", ""]
    for config in CONFIGS:
        rs = [r for (cid, c), r in latest.items() if c == config]
        if not rs:
            continue
        npass = sum(1 for r in rs if r["status"] == "pass")
        nfail = sum(1 for r in rs if r["status"] == "fail")
        nerr = sum(1 for r in rs if r["status"] in ("error", "missing", "blocked_signoff"))
        lines.append(f"### {config}")
        lines.append("")
        lines.append(f"- 已判分：{npass + nfail}（pass {npass} / fail {nfail}）")
        lines.append(f"- 基建错误/缺结果/待人签字：{nerr}")
        if npass + nfail:
            p = npass / (npass + nfail)
            lo, hi = _wilson(p, npass + nfail)
            lines.append(f"- case-level pass@1：{p:.1%}（95% Wilson {lo:.1%}–{hi:.1%}）")
        lines.append("")
    lines.append("## 配对结果")
    lines.append("")
    present = [c for c in CONFIGS if any(key[1] == c for key in latest)]
    pairs = list(itertools.combinations(present, 2)) if len(present) >= 2 else []
    if not pairs:
        lines.append("还没有同一 case 上两个配置都完成判分的结果。")
    for left, right in pairs:
        paired = []
        for cid in cases:
            a = latest.get((cid, left))
            b = latest.get((cid, right))
            if a and b and a["status"] in ("pass", "fail") and b["status"] in ("pass", "fail"):
                paired.append((cid, a["status"], b["status"]))
        lines.append(f"### {left} vs {right}")
        lines.append("")
        if not paired:
            lines.append("没有同一 case 上两边都完成判分的结果。")
            lines.append("")
            continue
        a_pass = sum(1 for _, x, _ in paired if x == "pass")
        b_pass = sum(1 for _, _, y in paired if y == "pass")
        both = sum(1 for _, x, y in paired if x == y == "pass")
        neither = sum(1 for _, x, y in paired if x == y == "fail")
        a_only = sum(1 for _, x, y in paired if x == "pass" and y == "fail")
        b_only = sum(1 for _, x, y in paired if x == "fail" and y == "pass")
        lines.append(f"- 配对 case：{len(paired)}")
        lines.append(f"- 未配对 case：{len(cases) - len(paired)}（只出现在一个配置或基建错误，不进入对比）")
        lines.append(f"- {left} 通过：{a_pass}；{right} 通过：{b_pass}")
        lines.append(f"- 两者都过：{both}；都失败：{neither}；{left} 独过：{a_only}；{right} 独过：{b_only}")
        lines.append("")
        lines.append(f"| case | {left} | {right} |")
        lines.append("|---|---|---|")
        for cid, x, y in paired:
            lines.append(f"| `{cid}` | {x} | {y} |")
        if len(paired) < 3:
            lines.append("")
            lines.append("> 当前配对 case 少于 3 个，只能验证评测链路，不能据此判断配置优劣。")
        lines.append("")
    lines += ["", "## 口径与限制", "",
              "- PASS/FAIL 都来自平台侧隐藏 harness；agent 自建测试不能替代。",
              "- 已看过的题和标注 defect 的题默认不进分母；基建错误单独计数。",
              "- 单发基线没有工具、没有反馈；L5 有领域工具与平台判分，比较的是配置而非纯模型。",
              "- 样本量小的时候看 Wilson 区间，不要只看点估计。"]
    path = EXPERIMENT_DIR / "report.md"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[:40]))
    print(f"\n报告：{path}")


def cmd_status(args):
    rows = _load_runs()
    print(f"实验目录：{EXPERIMENT_DIR}")
    print(f"冻结 case：{len(_load_cases()) if (EXPERIMENT_DIR / 'cases.jsonl').exists() else 0}")
    print(f"运行记录：{len(rows)}")
    for c, s in _summary(rows).items():
        print(f"  {c}: {s}")


def main():
    ap = argparse.ArgumentParser(description="CVDP 对比试验")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("prepare", help="冻结 case 清单与实验协议")
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--include-seen", action="store_true")
    p.add_argument("--include-defects", action="store_true")
    p.set_defaults(fn=cmd_prepare)
    p = sub.add_parser("run", help="跑一个配置")
    p.add_argument("--config", required=True, choices=sorted(CONFIGS))
    p.add_argument("--case", action="append", default=[])
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--create-l5", action="store_true", help="没有 L5 层包时创建任务并派发")
    p.add_argument("--force", action="store_true")
    p.set_defaults(fn=cmd_run)
    p = sub.add_parser("report", help="生成配对报告")
    p.set_defaults(fn=cmd_report)
    p = sub.add_parser("status", help="查看运行记录")
    p.set_defaults(fn=cmd_status)
    args = ap.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
