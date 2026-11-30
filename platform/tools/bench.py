#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""benchmark 契约：一份 benchmark 是什么、怎么构建、怎么运行、怎么判、哪些对 agent 不可见。

只用标准库；wf.py 与 server.py 都从这里取校验、归类、案例清单与形态×模板的兼容表。

- 描述文件 benchmark.json：与 adapters/<sim>/adapter.yaml 同一约定。仿真器那一侧写五个接口
  （build / run / stats / guard / inject），这一侧写被跑的东西。
- 案例清单 cases.jsonl：题集一行一例，写明每题的输入与判分材料、判分有没有区分度、是不是已经被看过。
- 归类是机械的：按描述文件里的通配规则，把根目录下的文件分到 inputs / hidden / ignored；
  分不进去的如实列出来，不猜。

这一版只做登记与展示：不改 agent 的访问权限，也不拦截。隐藏材料目前 agent 仍可读取，界面如实标注。
"""
import fnmatch
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

SCHEMA_DIR = Path(__file__).resolve().parents[1] / "schemas"

FORMS = {
    "workload": {"label": "负载", "what": "跑在 CPU 模型上的程序，量周期与计数"},
    "rtl_issue": {"label": "修缺陷", "what": "仓库里有缺陷的 RTL 加一份 issue，修到与参考等价"},
    "spec_to_rtl": {"label": "看规格写 RTL", "what": "一份规格，写出能过隐藏测试的 RTL"},
    "design_unit": {"label": "设计单元", "what": "一个新设计或改造的微架构单元，以及它怎么接进仿真器"},
}
FORM_ORDER = ["workload", "rtl_issue", "spec_to_rtl", "design_unit"]
RTL_FORMS = ("rtl_issue", "spec_to_rtl", "design_unit")
UNDECLARED = "undeclared"
UNDECLARED_LABEL = "未声明形态"

LANGUAGES = {"asm": "汇编", "c": "C", "cpp": "C++", "systemverilog": "SystemVerilog", "verilog": "Verilog",
             "pycircuit": "pyCircuit（Python 语法的设计语言）", "text": "自然语言规格"}
INPUT_ROLES = {"spec": "规格", "issue": "问题描述", "source": "被研究的源码", "context": "上下文",
               "stimulus": "激励", "config": "配置", "data": "数据"}
HIDDEN_ROLES = {"reference": "参考答案", "patch": "参考补丁", "tests": "测试", "harness": "判分器",
                "expected": "期望输出", "scoring": "评分记录", "prior_solution": "历史作答"}
ORACLES = {"exit_code": "退出码护栏", "checksum": "校验和护栏", "equivalence": "与参考等价",
           "hidden_tests": "隐藏测试", "formal": "形式等价"}
DISCRIMINATION = {"proven": "已证实", "weak": "弱", "limited": "受限", "unknown": "未知", "none": "无"}
LAYER_NAMES = {"L1": "观测", "L2": "归因", "L3": "方案", "L4": "契约", "L5": "RTL", "L6": "集成",
               "L7": "实验", "L8": "结论"}

# 每种形态必须有什么：(字段路径, 缺了时的一句话)
FORM_REQUIREMENTS = {
    "workload": [
        (("build", "cmd"), "build：负载必须有构建命令——只给二进制，别人复现不出来"),
        (("run", "cmd_template"), "run：负载必须写明怎么运行（仿真器、模式、命令）"),
        ("oracle_kind", "oracle：负载的护栏只能是退出码或校验和——没有护栏，崩溃看起来也会像变快"),
        ("metrics", "metrics：负载至少要有 1 项指标，否则观测层无从观测"),
    ],
    "rtl_issue": [
        ("hidden_reference", "hidden：修缺陷必须有参考答案或参考补丁，否则无从判对错"),
        ("oracle_equivalence", "oracle：修缺陷的判据是与参考等价或形式等价"),
    ],
    "spec_to_rtl": [
        ("hidden_tests", "hidden：看规格写 RTL 必须有隐藏的测试或判分器"),
        ("oracle_hidden_tests", "oracle：看规格写 RTL 的判据是隐藏测试"),
    ],
    "design_unit": [
        (("inputs", "source"), "inputs：设计单元必须有被设计的源码"),
        (("build", "cmd"), "build：设计单元必须有构建命令"),
        ("oracle_unit", "oracle：设计单元的判据是与参考模型等价，或隐藏测试"),
    ],
}

LABELS = {"form": {k: v["label"] for k, v in FORMS.items()}, "form_what": {k: v["what"] for k, v in FORMS.items()},
          "undeclared": UNDECLARED_LABEL, "language": LANGUAGES, "input_role": INPUT_ROLES,
          "hidden_role": HIDDEN_ROLES, "oracle": ORACLES, "discrimination": DISCRIMINATION,
          "layer": LAYER_NAMES}


# ---------------------------------------------------------------- 读取与校验

def load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _schema(name):
    return load_json(SCHEMA_DIR / f"{name}.json")


_TYPE_OK = {"object": lambda v: isinstance(v, dict), "array": lambda v: isinstance(v, list),
            "string": lambda v: isinstance(v, str), "boolean": lambda v: isinstance(v, bool),
            "integer": lambda v: isinstance(v, int) and not isinstance(v, bool)}


def _validate(instance, schema):
    """精简 JSON Schema 校验（与 wf.validate 同一套关键字；这里独立实现，避免循环导入）。"""
    errs = []
    t = schema.get("type")
    if t:
        ts = t if isinstance(t, list) else [t]
        if not any(_TYPE_OK.get(tt, lambda v: True)(instance) for tt in ts):
            errs.append(f"期望 type={t}，实际 {type(instance).__name__}")
    if "const" in schema and instance != schema["const"]:
        errs.append(f"期望 const={schema['const']!r}，实际 {instance!r}")
    if "enum" in schema and instance not in schema["enum"]:
        errs.append(f"{instance!r} 不在 enum {schema['enum']}")
    if isinstance(instance, str):
        if "pattern" in schema and not re.search(schema["pattern"], instance):
            errs.append(f"{instance!r} 不匹配 pattern {schema['pattern']}")
        if "minLength" in schema and len(instance) < schema["minLength"]:
            errs.append(f"长度 {len(instance)} < minLength {schema['minLength']}")
    if isinstance(instance, list) and "items" in schema:
        for i, item in enumerate(instance):
            errs += [f"[{i}]{e}" for e in _validate(item, schema["items"])]
    if isinstance(instance, dict):
        for key in schema.get("required", []):
            if key not in instance:
                errs.append(f"缺必填字段 {key!r}")
        for key, sub in schema.get("properties", {}).items():
            if key in instance:
                errs += [f".{key}{e}" for e in _validate(instance[key], sub)]
    return errs


def load_descriptor(path):
    p = Path(path)
    if not p.is_file():
        raise SystemExit(f"错误：描述文件不存在：{path}")
    try:
        d = json.loads(p.read_text(encoding="utf-8"))
    except ValueError as e:
        raise SystemExit(f"错误：描述文件不是合法 JSON：{path}：{e}")
    if not isinstance(d, dict):
        raise SystemExit(f"错误：描述文件的顶层必须是对象：{path}")
    return d


def _get(d, path):
    cur = d
    for k in path:
        if not isinstance(cur, dict) or k not in cur:
            return None
        cur = cur[k]
    return cur


def _roles(items):
    return {x.get("role") for x in items or [] if isinstance(x, dict)}


def _form_errors(d):
    """按形态的必填项。返回 (errors, missing)：missing 是没满足的字段名，给界面标“缺什么”。"""
    form = d.get("form")
    errs, missing = [], []
    if form not in FORM_REQUIREMENTS:
        return errs, missing
    if not d.get("inputs") and not (d.get("cases") or {}).get("manifest"):
        errs.append("inputs：至少要有 1 项可见输入（题集可以在这里留空，改在案例清单里逐题声明）")
        missing.append("inputs")
    oracle = d.get("oracle") or {}
    for key, msg in FORM_REQUIREMENTS[form]:
        if key == "oracle_kind":
            ok = oracle.get("kind") in ("exit_code", "checksum")
        elif key == "oracle_equivalence":
            ok = oracle.get("kind") in ("equivalence", "formal")
        elif key == "oracle_hidden_tests":
            ok = oracle.get("kind") == "hidden_tests"
        elif key == "oracle_unit":
            ok = oracle.get("kind") in ("equivalence", "hidden_tests")
        elif key == "metrics":
            ok = bool(d.get("metrics"))
        elif key == "hidden_reference":
            ok = bool(_roles(d.get("hidden")) & {"reference", "patch"})
        elif key == "hidden_tests":
            ok = bool(_roles(d.get("hidden")) & {"tests", "harness"})
        elif key == ("inputs", "source"):
            ok = "source" in _roles(d.get("inputs"))
        else:
            ok = bool(_get(d, key))
        if not ok:
            errs.append(msg)
            missing.append(".".join(key) if isinstance(key, tuple) else key)
    return errs, missing


def validate_descriptor(d):
    """返回 (errors, missing)。errors 为空 = 通过。"""
    errs = _validate(d, _schema("benchmark"))
    if errs:
        return errs, []
    e2, missing = _form_errors(d)
    return e2, missing


# ---------------------------------------------------------------- 归类

def _seg_match(rel, pattern):
    """通配规则：带 / 的按整条相对路径（或目录前缀）匹配；不带的按任一段（文件名或目录名）匹配。"""
    if fnmatch.fnmatchcase(rel, pattern):
        return True
    parts = rel.split("/")
    if "/" not in pattern:
        return any(fnmatch.fnmatchcase(seg, pattern) for seg in parts)
    pat = pattern.rstrip("/")
    return any(fnmatch.fnmatchcase("/".join(parts[:i]), pat) for i in range(1, len(parts)))


def classify(root, d):
    """把根目录下的文件按描述文件的三张清单归类。分不进任何一条规则的进 unclassified。"""
    root = Path(root)
    out = {"inputs": [], "hidden": [], "ignored": [], "unclassified": []}
    rules = [("inputs", d.get("inputs") or []), ("hidden", d.get("hidden") or []),
             ("ignored", d.get("ignored") or [])]
    for p in sorted(root.rglob("*")):
        if p.is_symlink() or not p.is_file() or ".git" in p.parts:
            continue
        rel = p.relative_to(root).as_posix()
        cls = rule = None
        for name, rl in rules:
            for r in rl:
                if isinstance(r, dict) and r.get("path") and _seg_match(rel, r["path"]):
                    cls, rule = name, r
                    break
            if cls:
                break
        rec = {"path": rel, "size": p.stat().st_size}
        if cls is None:
            out["unclassified"].append(rec)
        else:
            rec["role"] = rule.get("role", "")
            rec["why"] = rule.get("why", "")
            out[cls].append(rec)
    return out


def descriptor_root(d, desc_dir, repo_root=None):
    root = d.get("root") or ""
    if not root:
        return Path(desc_dir)
    p = Path(root)
    if p.is_absolute():
        return p
    return (Path(repo_root) / p) if repo_root else (Path(desc_dir) / p)


# ---------------------------------------------------------------- 案例清单

def load_cases(desc_dir, d):
    """读案例清单并逐行校验。返回 (rows, errors)。"""
    cases = d.get("cases") or {}
    if not cases.get("manifest"):
        return [], []
    p = Path(desc_dir) / cases["manifest"]
    if not p.is_file():
        return [], [f"cases.manifest：清单文件不存在：{cases['manifest']}"]
    schema = _schema("benchmark_case")
    rows, errs = [], []
    for ln, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            r = json.loads(line)
        except ValueError as e:
            errs.append(f"cases.manifest 第 {ln} 行不是合法 JSON：{e}")
            continue
        bad = _validate(r, schema)
        if bad:
            errs.append(f"cases.manifest 第 {ln} 行：{bad[0]}")
        rows.append(r)
    ids = Counter(r.get("id") for r in rows)
    dup = [k for k, v in ids.items() if v > 1]
    if dup:
        errs.append("cases.manifest：案例编号重复：" + "、".join(str(x) for x in dup[:5]))
    form = d.get("form")
    if form == "rtl_issue":
        n = sum(1 for r in rows if not (_roles(r.get("hidden")) & {"reference", "patch"}))
        if n:
            errs.append(f"cases.manifest：{n} 个案例没有参考答案或参考补丁（修缺陷必须有）")
    if form == "spec_to_rtl":
        n = sum(1 for r in rows if not (_roles(r.get("hidden")) & {"tests", "harness"}))
        if n:
            errs.append(f"cases.manifest：{n} 个案例没有隐藏测试或判分器")
    n = sum(1 for r in rows if not r.get("inputs"))
    if n:
        errs.append(f"cases.manifest：{n} 个案例没有任何可见输入")
    return rows, errs


def summarize_cases(rows):
    disc = Counter((r.get("scoring") or {}).get("discrimination") or "unknown" for r in rows)
    return {"count": len(rows),
            "seen": sum(1 for r in rows if (r.get("exposure") or {}).get("seen")),
            "defect": sum(1 for r in rows if r.get("defect")),
            "discrimination": {k: disc.get(k, 0) for k in DISCRIMINATION},
            "difficulty": dict(sorted(Counter(r.get("difficulty") or "" for r in rows).items()))}


def completeness(d):
    """构建 / 运行 / 判据 / 指标四样齐不齐。本形态不要求、也没写的记 None（界面显示为“不需要”）。"""
    form = d.get("form")
    need = {"oracle" if (k[0] if isinstance(k, tuple) else k).startswith("oracle")
            else (k[0] if isinstance(k, tuple) else k) for k, _ in FORM_REQUIREMENTS.get(form, [])}
    has = {k: _has(d, k) for k in ("build", "run", "oracle", "metrics")}
    return {"build": has["build"] if ("build" in need or has["build"]) else None,
            "run": has["run"] if ("run" in need or has["run"]) else None,
            "oracle": (d.get("oracle") or {}).get("kind") or None,
            "metrics": (len(d.get("metrics") or []) if ("metrics" in need or d.get("metrics")) else None),
            "missing": [k for k in ("build", "run", "oracle", "metrics") if k in need and not has[k]]}


def _has(d, key):
    if key == "build":
        return bool((d.get("build") or {}).get("cmd"))
    if key == "run":
        return bool((d.get("run") or {}).get("cmd_template"))
    if key == "oracle":
        return bool(d.get("oracle"))
    return bool(d.get("metrics"))


# ---------------------------------------------------------------- 预检（不写）

def check_descriptor(desc_path, repo_root=None):
    """bench-check：校验 + 归类 + 案例清单，什么都不写。"""
    d = load_descriptor(desc_path)
    errors, missing = validate_descriptor(d)
    warnings = []
    desc_dir = Path(desc_path).resolve().parent
    root = descriptor_root(d, desc_dir, repo_root)
    cls = {"inputs": [], "hidden": [], "ignored": [], "unclassified": []}
    if not root.is_dir():
        errors.append(f"root：目录不存在：{d.get('root')}")
    else:
        cls = classify(root, d)
        n = len(cls["unclassified"])
        if n:
            warnings.append(f"有 {n} 个文件没被 inputs / hidden / ignored 的任何一条规则覆盖："
                            + "、".join(x["path"] for x in cls["unclassified"][:8]) + ("…" if n > 8 else ""))
    rows, case_errs = load_cases(desc_dir, d)
    errors += case_errs
    declared = (d.get("cases") or {}).get("count")
    if declared is not None and declared != len(rows):
        errors.append(f"cases.count 写的是 {declared}，清单里实际 {len(rows)} 行")
    if rows and not cls["inputs"] and not any(r.get("inputs") for r in rows):
        errors.append("inputs：家族级与案例级都没有任何可见输入")
    return {"ok": not errors, "errors": errors, "warnings": warnings, "descriptor": d,
            "root": str(root), "missing": missing, "classification": cls, "cases": rows,
            "case_summary": summarize_cases(rows), "completeness": completeness(d)}


# ---------------------------------------------------------------- 立项时的提醒（不拦截）

def compat_warnings(forms, components):
    """形态 × 模板：这条流程里有哪几层是这份 benchmark 支撑不了的。forms 里有未声明的也提出来。"""
    comps = [str(c).rstrip("d") for c in components or []]
    has = set(forms or [])
    out = []
    undeclared = sorted(x for x in has if x not in FORMS)
    if undeclared:
        out.append("有 benchmark 没有声明形态：看不出它能不能支撑这条流程。先补一份描述文件（benchmark.json）再立项更稳妥。")
    known = has - set(undeclared)
    if not known:
        return out
    names = "、".join(FORMS[f]["label"] for f in FORM_ORDER if f in known)
    # 量周期的层：L7 实验（剂量实验）一定量周期；L2 只有在模板同时有 L7 时才是性能归因，
    # 修缺陷模板里的 L2 是根因归因，不需要周期。
    perf = [L for L in ("L2", "L7") if L in comps] if "L7" in comps else []
    if perf and "workload" not in known:
        out.append(f"选的 benchmark 是「{names}」，没有可运行的负载与周期指标。模板里的 "
                   f"{'、'.join(L + ' ' + LAYER_NAMES[L] for L in perf)} 要量周期、做性能归因或剂量实验，这份 benchmark 无从做起。")
    # L5 前面没有 L3（方案）时，它修的或写的只能是 benchmark 里现成的东西：负载类 benchmark 里没有
    if "L5" in comps and "L3" not in comps and not (known & set(RTL_FORMS)):
        out.append(f"模板要直接产出 RTL 修复（L5），但选的 benchmark 是「{names}」，既没有缺陷可修、也没有规格或设计单元可实现。")
    if ("L1" in comps or "L2" in comps) and "L7" in comps and "workload" not in known and "rtl_issue" not in known:
        out.append(f"选的 benchmark 是「{names}」，没有可观测的基线也没有缺陷可锚定：模板里的观测 / 归因两层只剩形式。")
    if "rtl_issue" in known and "L3" in comps and "L7" in comps:
        out.append("修缺陷通常走 bug_fix_with_attribution（L1 锚定 → L2 归因 → L5 修复 → L8 收口）："
                   "候选方案、契约、剂量实验这几层在修缺陷任务里通常只剩形式。")
    return out


def case_warnings(rows, form):
    """选中案例里：已被看过的、题目本身有缺陷的、判分区分度没证实的。"""
    out = []
    if not rows:
        return out
    seen = [r for r in rows if (r.get("exposure") or {}).get("seen")]
    if seen:
        out.append(f"选中的案例里有 {len(seen)} 个已经被看过或作答过（磁盘上有解答或评分记录，或参与过标定批次）："
                   "不能用来测能力，只能做回归。")
    defects = [r for r in rows if r.get("defect")]
    if defects:
        out.append(f"{len(defects)} 个案例的题目本身有缺陷（规格与隐藏测试对不上），不可解："
                   + "、".join(str(r.get("id")) for r in defects[:5]) + ("…" if len(defects) > 5 else ""))
    if form == "rtl_issue":
        weak = [r for r in rows if (r.get("scoring") or {}).get("discrimination") in
                ("weak", "limited", "unknown", "none")]
        if weak:
            c = Counter((r.get("scoring") or {}).get("discrimination") for r in weak)
            out.append(f"{len(weak)} 个案例的判分区分度没有证实（"
                       + "、".join(f"{DISCRIMINATION.get(k, k)} {v}" for k, v in c.items())
                       + "）：现有激励下缺陷版与正确版可能没差别，判不出对错。")
    return out


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------- 家族适配器：从已知的数据集布局生成案例清单

def _kv(text):
    d = {}
    for line in (text or "").splitlines():
        k, sep, v = line.partition(":")
        if sep and k.strip():
            d[k.strip()] = v.strip()
    return d


DISC_BY_STATUS = {"PASS": "proven", "HARNESS-WEAK": "weak", "HARNESS-LIMITED": "limited",
                  "CANNOT-DETERMINE": "unknown", "FAIL": "unknown", "TODO": "unknown"}


def _discrimination_from_result(text):
    """判分有没有区分度，看评分记录本身：step2（golden 对 base）必须失败，才说明激励能抓到这个缺陷。"""
    m = re.search(r"===\s*step2[^=\n]*===\s*\n(.*?)(?=\n\s*===|\Z)", text or "", re.S)
    seg = m.group(1) if m else ""
    if not seg:
        return ""
    if "BUILD FAIL" in seg or "exit=3" in seg:
        return "limited"
    if "EQUIV_FAIL" in seg or "MISMATCH" in seg:
        return "proven"
    if "EQUIV_PASS" in seg:
        return "weak"
    return "unknown"


def build_cases_rtl_benchls(cases_root, tracking_path=None, overrides=None):
    """RTL-BenchLS Task 3（仓库 issue 修复）已落地的案例目录 → 案例清单。
    输入：issue、meta、base*（缺陷版源码）、仓库@base_commit；判分材料：golden*、case.json（含补丁）、
    candidate*（平台自己的历史作答）、drive*（判分侧定向激励）、RESULT*（评分记录）。
    overrides：{case_id: {discrimination, evidence, note}}——评分记录之外另有区分度证据时手工登记。"""
    root = Path(cases_root)
    status = {}
    if tracking_path and Path(tracking_path).exists():
        status = {x.get("task_id"): x.get("current") for x in load_json(tracking_path)}
    overrides = overrides or {}
    rows = []
    for cdir in sorted(p for p in root.iterdir() if p.is_dir() and not p.name.startswith(".")):
        cid = cdir.name
        names = sorted(q.name for q in cdir.iterdir() if q.is_file())
        if cid not in status and not any(n.startswith("base") for n in names):
            continue
        issue = _kv((cdir / "issue.txt").read_text(encoding="utf-8", errors="replace")
                    if (cdir / "issue.txt").exists() else "")
        meta = _kv((cdir / "meta.txt").read_text(encoding="utf-8", errors="replace")
                   if (cdir / "meta.txt").exists() else "")
        repo = meta.get("repository", "")
        inputs = [{"path": f"{cid}/issue.txt", "role": "issue"},
                  {"path": f"{cid}/meta.txt", "role": "context"}]
        inputs += [{"path": f"{cid}/{n}", "role": "source"} for n in names if n.startswith("base")]
        if repo and meta.get("base_commit"):
            inputs.append({"repo": f"benchmarks/rtl-benchls/repo_cache/{repo.replace('/', '_')}",
                           "commit": meta["base_commit"], "role": "context",
                           "note": "依赖闭包。须按 base_commit 导出；缓存带完整 git 历史，修复提交可达——当前未隔离"})
        hidden = ([{"path": f"{cid}/{n}", "role": "reference"} for n in names if n.startswith("golden")]
                  + [{"path": f"{cid}/case.json", "role": "patch", "note": "含参考补丁与 PR 正文"}]
                  + [{"path": f"{cid}/{n}", "role": "prior_solution"} for n in names if n.startswith("candidate")]
                  + [{"path": f"{cid}/{n}", "role": "scoring", "note": "判分侧定向激励"} for n in names if n.startswith("drive")]
                  + [{"path": f"{cid}/{n}", "role": "scoring"} for n in names if n.startswith("RESULT")])
        results = [n for n in names if n.startswith("RESULT")]
        cands = [n for n in names if n.startswith("candidate")]
        disc, evidence = "", ""
        if results:
            text = (cdir / results[0]).read_text(encoding="utf-8", errors="replace")
            disc = _discrimination_from_result(text)
            evidence = f"{cid}/{results[0]}"
        if not disc:
            disc = DISC_BY_STATUS.get(status.get(cid, ""), "unknown")
        st = status.get(cid, "TODO")
        scoring = {"status": st, "discrimination": disc, "evidence": evidence}
        if cid in overrides:
            scoring.update({k: v for k, v in overrides[cid].items() if k in ("discrimination", "evidence", "note")})
        why, sources = [], []
        if cands:
            why.append("磁盘上有平台自己的历史作答")
            sources += [f"{cid}/{n}" for n in cands]
        if results:
            why.append("已有评分记录")
            sources += [f"{cid}/{n}" for n in results]
        if cid in overrides and overrides[cid].get("seen_why"):
            why.append(overrides[cid]["seen_why"])
        row = {"id": cid, "path": cid, "title": issue.get("TITLE", ""),
               "categories": [repo] if repo else [], "kind": "repo_issue",
               "inputs": inputs, "hidden": hidden, "scoring": scoring,
               "exposure": {"seen": bool(why), "why": why, "sources": sources}}
        if not any(n.startswith("golden") for n in names):
            row["defect"] = "本地没有落地参考答案（golden*）：无法判分"
        rows.append(row)
    return rows


CVDP_DEFECTS = {
    "cvdp_agentic_digital_stopwatch_0001": "context 为空但 prompt 引用 docs/ 规格文件",
    "cvdp_agentic_elevator_control_0004": "判分器在施加激励前崩溃（int(None)）",
    "cvdp_copilot_scrambler_0001": "期望序列不可由任何 16 位 LFSR 实现，判分器不给时钟/复位",
    "cvdp_agentic_queue_0001": "规格未定义 DBITS 默认值与 full 条件；隐藏 harness 直接赋 32 位常量，且在 depth=4 只写 3 个元素时要求 full_o=1。默认 DBITS=8 会越界；改 32 后仍在 full 判据失败",
    "cvdp_agentic_prbs_0001": "顺序测试在 1 拍延迟下喂 scrambled_data[i+1] 却按 data_out==i 比较（应为 i+1），任何符合规格的实现都会因断言期望错位而失败。平台按 test_runner 的 4×2×3×3=72 组参数实测，每个组合都通过其余 2 项、失败在顺序测试（总计 144/216）",
}
CVDP_FILES = (("agentic", "cvdp_v1.1.0_agentic_code_generation_no_commercial.jsonl", "cvdp_agentic_"),
              ("non_agentic", "cvdp_v1.1.0_nonagentic_code_generation_no_commercial.jsonl", "cvdp_copilot_"))


def build_cases_cvdp(data_root):
    """CVDP（NVIDIA，规格 → RTL）→ 案例清单。输入与判分材料的划分沿用 make_blind_packets.py /
    make_agentic_packets.py：prompt、context、部署信息（路径与顶层模块名）是输入；harness、patch、output 是判分材料。
    “已用过” = 出现在任一批次文件里、磁盘上有历史解答、或已有盲测包。"""
    data = Path(data_root)
    used = {}
    for f in sorted(data.glob("*.json")):
        try:
            vals = load_json(f)
        except (OSError, ValueError):
            continue
        if isinstance(vals, list):
            for x in vals:
                if isinstance(x, str):
                    used.setdefault(x, set()).add(f.name)
    sol_files = sorted(p.name for p in (data / "solutions").iterdir()) if (data / "solutions").is_dir() else []
    sol_dirs = sorted(p.name for p in (data / "solutions_agentic").iterdir() if p.is_dir()) \
        if (data / "solutions_agentic").is_dir() else []
    packets = {}
    for sub in ("blind_packets", "agentic_packets"):
        p = data / sub
        if p.is_dir():
            for q in p.iterdir():
                if q.is_dir():
                    packets.setdefault(q.name, []).append(f"{sub}/{q.name}")
    rows = []
    for kind, fname, prefix in CVDP_FILES:
        fp = data / fname
        if not fp.is_file():
            continue
        sha = sha256_file(fp)
        for ln, line in enumerate(fp.read_text(encoding="utf-8").splitlines(), 1):
            if not line.strip():
                continue
            r = json.loads(line)
            pid = r["id"]
            short = pid[len(prefix):] if pid.startswith(prefix) else pid
            cats = list(r.get("categories") or [])
            difficulty = next((c for c in cats if c in ("easy", "medium", "hard")), "")
            harness = r.get("harness") or {}
            if kind == "agentic":
                inputs = [{"field": "prompt", "as": "TASK.md", "role": "spec"},
                          {"field": "context", "as": "repo/", "role": "context", "note": "mini-repo：文档与现有 RTL"},
                          {"field": "harness[src/.env] 的 TOPLEVEL", "as": "DEPLOY.txt", "role": "context"},
                          {"field": "patch 的键（目标路径，不含内容）", "as": "DEPLOY.txt", "role": "context"}]
                hidden = [{"field": "harness", "role": "tests"},
                          {"field": "patch", "role": "reference"}]
            else:
                inputs = [{"field": "input.prompt", "as": "TASK.md", "role": "spec"},
                          {"field": "input.context", "as": "context/", "role": "context"},
                          {"field": "harness.files[src/.env] 的 VERILOG_SOURCES、TOPLEVEL", "as": "DEPLOY.txt",
                           "role": "context", "note": "只取路径与顶层模块名两行"}]
                hidden = [{"field": "harness.files", "role": "tests"},
                          {"field": "output", "role": "reference"}]
            why, sources = [], []
            if pid in used:
                why.append("参与过标定批次：" + "、".join(sorted(used[pid])))
                sources += sorted(used[pid])
            hit = [n for n in sol_files if n == short or n.startswith(short + ".")]
            if hit:
                why.append(f"磁盘上有历史解答 solutions/{hit[0]}")
                sources.append(f"solutions/{hit[0]}")
            hitd = [n for n in sol_dirs if n == short or n.startswith(short + ".")]
            if hitd:
                why.append(f"磁盘上有历史解答目录 solutions_agentic/{hitd[0]}")
                sources.append(f"solutions_agentic/{hitd[0]}")
            for src in packets.get(short, []):
                why.append(f"已有盲测包 {src}")
                sources.append(src)
            row = {"id": pid, "kind": kind, "title": short, "categories": cats, "difficulty": difficulty,
                   "source": {"file": fname, "line": ln, "dataset_sha256": sha},
                   "inputs": inputs, "hidden": hidden,
                   "scoring": {"status": "unscored", "discrimination": "unknown", "evidence": ""},
                   "exposure": {"seen": bool(why), "why": why, "sources": sources}}
            if pid in CVDP_DEFECTS:
                row["defect"] = CVDP_DEFECTS[pid]
            rows.append(row)
    return rows


def write_cases(rows, path):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text("".join(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n" for r in rows), encoding="utf-8")
    return p
