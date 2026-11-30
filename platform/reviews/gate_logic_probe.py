#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""门禁逻辑探针：为每条「平台声称的规则」构造一个最小场景，看引擎实际怎么判。

配套文档：platform/reviews/2026-11-30-design-logic-review.md（探针编号 P01–P14、对照编号 C01–C06 与文档一一对应）。

全程在临时目录里新建一份空 store，直接调用 wf.py 的门禁 / 作废 / 签字接口；
不读也不写仓库里的 store、domains、tasks。只依赖标准库。

用法：
    python3 platform/reviews/gate_logic_probe.py            # 打印每条探针的结果
    python3 platform/reviews/gate_logic_probe.py --strict   # 有反例时退出码为 1（修复后当回归用）

每条探针输出三项：规则要求的结果、引擎实际的结果、是否构成反例。
对照（C 开头）是同一条规则在相邻场景下确实成立的例子：它们说明探针分得出对错，也标出缺口的边界在哪。
"""
import argparse
import contextlib
import io
import shutil
import sys
import tempfile
import threading
import uuid
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "platform" / "tools"))
import wf  # noqa: E402

RESULTS = []


def record(pid, title, expected, actual, counterexample, cause=""):
    """counterexample=True：引擎的实际结果与规则要求不符。对照（C 开头）出现反例说明探针自己有问题。"""
    control = pid.startswith("C")
    RESULTS.append({"id": pid, "title": title, "expected": expected, "actual": actual,
                    "counterexample": bool(counterexample), "cause": cause, "control": control})
    mark = ("对照失效" if counterexample else "对照成立") if control else ("反例" if counterexample else "成立")
    print(f"[{pid}] {mark}｜{title}")
    print(f"      规则要求：{expected}")
    print(f"      引擎实际：{actual}")
    if cause:
        print(f"      原因：{cause}")


def quiet(fn, *a, **k):
    """wf 的写接口会打印登记回执；探针只关心返回值。只在主线程里用（redirect_stdout 不是线程安全的）。"""
    with contextlib.redirect_stdout(io.StringIO()):
        return fn(*a, **k)


# ---------------------------------------------------------------- 沙箱

def make_store(root):
    (root / "platform" / "schemas").mkdir(parents=True)
    for s in (REPO / "platform" / "schemas").glob("*.json"):
        shutil.copy(s, root / "platform" / "schemas" / s.name)
    # P13 要在沙箱里以层 agent 的身份真的执行 wf.py，所以连同引擎与 agent 定义一起带过去
    for name in ("tools", "agents"):
        shutil.copytree(REPO / "platform" / name, root / "platform" / name,
                        ignore=shutil.ignore_patterns("__pycache__"))
    t = wf.WF(root)
    quiet(wf.cmd_init_store, t, None)
    (t.domains / "demo").mkdir(parents=True, exist_ok=True)
    wf.save_json(t.domains / "demo" / "pack.json", {
        "identity": {"pack_id": "DOMAIN-demo", "name": "demo",
                     "schema_version": wf.SCHEMA_VERSION, "version": "0.1"},
        "description": "probe", "benchmarks": [{"name": "b"}],
        "metric_definitions": [{"name": "cycles", "definition": "numCycles", "unit": "cycles"}],
        "rtl_units": [], "adapters": [],
        "calibration": {"status": "uncalibrated", "evidence_refs": []},
        "spec_task_links": []})
    for d in wf.LAYER_DIR.values():
        (t.domains / "demo" / d).mkdir(parents=True)
    return t


def new_pkg(t, layer, slug, payload, parents=(), iface=None):
    """新建任务下的层包（带 provenance.task_id）：接口卡、上游先验证、签字指纹这几条规则只对这类包强制。"""
    pid = f"PKG-{layer}-demo-{slug}"
    d = t.domains / "demo" / wf.LAYER_DIR[layer] / pid
    d.mkdir(parents=True, exist_ok=True)
    wf.save_json(d / "envelope.json", {
        "identity": {"layer_id": layer, "package_id": pid, "schema_version": wf.SCHEMA_VERSION,
                     "domain_pack": "DOMAIN-demo", "title": slug, "owner_agent": "probe",
                     "layer_name": wf.LAYER_NAME[layer]},
        "provenance": {"parent_package_refs": list(parents), "spec_refs": [], "task_id": "TASK-probe",
                       "created_at": wf.now(), "updated_at": wf.now()},
        "design_spec": {"intent": "probe", "assumptions": [], "constraints": []},
        "artifacts": [],
        "evidence": {"observation_refs": [], "derived_fact_refs": [],
                     "candidate_refs": [], "recommendation_refs": []},
        "decision_refs": [],
        "validation": {"test_definition_refs": [], "test_run_refs": [],
                       "test_result_refs": [], "aggregate_verdict": "not_gated"},
        "lifecycle": {"status": "draft", "invalidation_reasons": [], "history": []},
        "interface": iface or {
            "question": "本层要回答的问题",
            "gives": [{"id": "S1", "kind": "other", "text": "一条推断结论",
                       "truth": "deduced", "evidence": []}]},
        "payload": payload,
    })
    return pid


def env_of(t, pid):
    return t.resolve_pkg(pid)[1]


def mutate(t, pid, fn):
    quiet(t.update_envelope, t.resolve_pkg(pid)[0], fn, agent="probe")


def sign(t, pid, who="alice", dtype="ratify"):
    dec = quiet(t.add_decision, dtype, "probe 签字", "high", who, summary="probe",
                scope=pid, content_sha=wf.content_hash(env_of(t, pid)), content_kind=wf.CONTENT_HASH_KIND)
    mutate(t, pid, lambda e: e["decision_refs"].append(dec["decision_id"]))


def add_test(t, pid, run_file=None, verdict="pass", bound=True):
    """与 `wf test-register --run-artifact … --verdict …` 落库的记录相同：verdict 由调用方给。
    bound=True 时把当前包工件的哈希写进运行记录，模拟引擎自己的登记路径。"""
    tst = quiet(t.add_test_def, {"test_id": f"TST-{uuid.uuid4().hex[:6]}", "proposition": "p",
                                 "metric": "m", "predicted_direction": "d", "failure_condition": "f",
                                 "validity_scope": "s", "package_ref": pid})
    run = {"run_id": f"RUN-{uuid.uuid4().hex[:6]}", "test_ref": tst["test_id"],
           "run_status": "completed", "environment_hash": "unspecified",
           "started_at": wf.now(), "package_ref": pid}
    if bound:
        run["artifact_hashes"] = wf._current_artifact_hashes(env_of(t, pid))
    if run_file:
        run["raw_result_artifact"] = quiet(t.register_artifact, run_file, "stats",
                                           agent="probe")["artifact_id"]
    run = quiet(t.add_run, run)
    res = quiet(t.add_result, {"result_id": f"RES-{uuid.uuid4().hex[:6]}",
                               "run_ref": run["run_id"], "verdict": verdict})

    def _refs(e):
        e["validation"]["test_definition_refs"].append(tst["test_id"])
        e["validation"]["test_run_refs"].append(run["run_id"])
        e["validation"]["test_result_refs"].append(res["result_id"])
    mutate(t, pid, _refs)
    return res["result_id"]


def art_ref(art, atype):
    return {"artifact_id": art["artifact_id"], "artifact_type": atype,
            "content_hash": art["content_hash"], "uri": art["uri"], "role": "evidence"}


def attach(t, pid, path, atype="rtl_source", copy=None):
    art = quiet(t.register_artifact, path, atype, agent="probe", copy=copy)
    mutate(t, pid, lambda e: e["artifacts"].append(art_ref(art, atype)))
    return art


def gate(t, pid, dry_run=False):
    return t.gate(pid, verbose=False, dry_run=dry_run)


def card(t, pid):
    return wf.layer_card(t, env_of(t, pid))


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


L1_OK = {"benchmarks": [{"name": "b"}],
         "metric_definitions": [{"name": "cycles", "definition": "numCycles", "unit": "cycles"}],
         "baseline_refs": ["x"]}
L5_OK = {"rtl_modules": [{"name": "m"}], "testbench_refs": ["tb"]}


def l2_payload(verdict="model_supported"):
    return {"proposition": {"statement": "s", "predicted_direction": "d",
                            "failure_condition": "f", "validity_scope": "v"},
            "experiment_matrix": [{"exp": "A"}], "alternative_explanations": ["alt"],
            "attribution_verdict": verdict}


def l3_payload(target):
    return {"candidates": [{"candidate_id": "C1", "expected_mechanism": "m",
                            "targets_bottleneck": target}]}


# ---------------------------------------------------------------- 探针

def p01_self_reported_pass(t, root):
    rtl = write(root / "designs" / "p01" / "m.sv", "module m; endmodule\n")
    pid = new_pkg(t, "L5", "p01", dict(L5_OK))
    attach(t, pid, rtl)
    add_test(t, pid, run_file=rtl)
    v = gate(t, pid)[0]
    record("P01", "L5 不执行任何测试，自报一条 pass，运行证据就是被测文件本身",
           "不算验证（没有证据不算实测）", f"核对结果 = {v}", v == "pass",
           "verdict 是登记时传入的参数，平台不执行、不复核；核对只查「有一条 pass 的记录」")
    bare = new_pkg(t, "L5", "c01", dict(L5_OK))
    v = gate(t, bare)[0]
    record("C01", "L5 一条测试也没登记", "未验证", f"核对结果 = {v}", v != "unresolved")


def valid_l2(t, slug):
    """P02/C02 需要一个真实存在且已核对通过的 L2：P06/P07 修好之后，
    L3 的 targets_bottleneck 不能再指向一个只借名字的包。"""
    l2 = new_pkg(t, "L2", f"{slug}-l2", l2_payload())
    add_test(t, l2)
    sign(t, l2)
    gate(t, l2)
    return l2


def p02_payload_change_after_signoff(t, root):
    payload = l3_payload(valid_l2(t, "p02"))
    payload["acceptance_criteria"] = {
        "bottleneck_resolution": "瓶颈份额 < 10%",
        "measurement_frames": {"10%": {"frame": "F2", "source": "probe"}}}
    pid = new_pkg(t, "L3", "p02", payload)
    sign(t, pid)
    gate(t, pid)
    mutate(t, pid, lambda e: e["payload"]["acceptance_criteria"].__setitem__(
        "bottleneck_resolution", "瓶颈份额 < 60%"))
    c = card(t, pid)
    human = next(x for x in c["checks"] if x["id"] == "human")
    still = c["state"]["word"] == wf.PASS_WORD and human["ok"] is True
    record("P02", "L3 核对并签字之后，把判据从 <10% 改成 <60%（只改 payload，不动接口卡）",
           "回到未验证，签字过期要重签",
           f"状态词 = {c['state']['word']}；签字栏 = {human['mark']}", still,
           "内容指纹 interface_hash 只覆盖接口卡；判据、契约、复现命令、结论状态都在 payload 里")
    ctl = new_pkg(t, "L3", "c02", l3_payload(valid_l2(t, "c02")))
    sign(t, ctl)
    gate(t, ctl)
    mutate(t, ctl, lambda e: e["interface"]["gives"][0].__setitem__("text", "接口卡上的结论被改写"))
    c = card(t, ctl)
    human = next(x for x in c["checks"] if x["id"] == "human")
    record("C02", "同样的包，核对并签字之后改的是接口卡", "回到未验证，签字过期要重签",
           f"状态词 = {c['state']['word']}；签字栏 = {human['mark']}",
           c["state"]["word"] == wf.PASS_WORD or human["ok"] is True)


def p03_stale_test_after_rtl_change(t, root):
    rtl = write(root / "designs" / "p03" / "h.sv", "// v1\nmodule h; endmodule\n")
    pid = new_pkg(t, "L5", "p03", dict(L5_OK))
    attach(t, pid, rtl)
    add_test(t, pid)
    gate(t, pid)
    rtl.write_text("// v2 改了逻辑\nmodule h; wire changed; endmodule\n", encoding="utf-8")
    v2 = quiet(t.register_artifact, rtl, "rtl_source", agent="probe")
    mutate(t, pid, lambda e: e.__setitem__("artifacts", [art_ref(v2, "rtl_source")]))
    v = gate(t, pid)[0]
    record("P03", "L5 的 RTL 从 v1 换成 v2（登记为新工件），没有重跑测试",
           "旧测试结果不得套用到新工件", f"核对结果 = {v}", v == "pass",
           "测试运行记录不绑定被测工件的哈希；environment_hash 缺省为 unspecified")


def p04_workspace_file_diverges(t, root):
    f = write(root / "designs" / "p04" / "core.sv", "assign y = a & b;\n")
    pid = new_pkg(t, "L1", "p04", dict(L1_OK))
    attach(t, pid, f)
    sign(t, pid)
    gate(t, pid)
    f.write_text("assign y = a | b;\n", encoding="utf-8")
    v = gate(t, pid)[0]
    drifted = quiet(t.sweep)["drifted"]
    record("P04", "小文件登记并核对通过后，改工作区里的原文件",
           "工件漂移被抓到", f"重新核对 = {v}；sweep 报告的漂移 = {drifted}",
           v == "pass" and not drifted,
           f"≤{wf.COPY_LIMIT // (1024 * 1024)}MB 的工件复制进 store，核对与巡查都只比 store 副本；"
           "下游构建用的是工作区文件")
    g = write(root / "designs" / "c03" / "big.bin", "v1\n")
    ctl = new_pkg(t, "L1", "c03", dict(L1_OK))
    attach(t, ctl, g, atype="other", copy=False)
    sign(t, ctl)
    gate(t, ctl)
    g.write_text("v2\n", encoding="utf-8")
    v = gate(t, ctl)[0]
    record("C03", "不复制进 store 的工件（大文件走这条路）登记后被改", "工件漂移被抓到",
           f"重新核对 = {v}", v != "fail")


def p05_downstream_stale_after_upstream_change(t, root):
    up = new_pkg(t, "L1", "p05-up", dict(L1_OK))
    sign(t, up)
    gate(t, up)
    down = new_pkg(t, "L2", "p05-down", l2_payload(), parents=[up])
    add_test(t, down)
    sign(t, down)
    gate(t, down)
    mutate(t, up, lambda e: e["interface"]["gives"][0].__setitem__("text", "上游结论被改写"))
    c = card(t, down)
    regate = gate(t, down, dry_run=True)[0]
    record("P05", "上游 L1 核对之后改了接口卡；此前已通过的下游 L2 显示什么",
           "下游不再算核对通过",
           f"上游状态词 = {card(t, up)['state']['word']}；下游状态词 = {c['state']['word']}"
           f"（{c['state']['why']}）；下游重新核对 = {regate}",
           c["state"]["word"] == wf.PASS_WORD,
           "状态词取上次核对的快照；回执里上游一栏已是 ✗，状态词和「N 项全过」却不变")


def p06_solution_on_rejected_hypothesis(t, root):
    l2 = new_pkg(t, "L2", "p06-l2", l2_payload("rejected"))
    add_test(t, l2)
    sign(t, l2)
    gate(t, l2)
    l3 = new_pkg(t, "L3", "p06-l3", l3_payload(l2), parents=[l2])
    sign(t, l3)
    v = gate(t, l3)[0]
    record("P06", "L2 归因结论是 rejected（假设被证伪），L3 仍以它为瓶颈出方案",
           "方案必须对应已确认瓶颈", f"L3 核对结果 = {v}", v == "pass",
           "L3 规则不看所指 L2 包的 attribution_verdict")


def p07_solution_on_missing_package(t, root):
    pid = new_pkg(t, "L3", "p07", l3_payload("PKG-L2-根本不存在"))
    sign(t, pid)
    v = gate(t, pid)[0]
    record("P07", "L3 的 targets_bottleneck 指向不存在的包（名字以 PKG-L2- 开头）",
           "引用悬空应被拦", f"核对结果 = {v}", v == "pass",
           "条件写成「不以 PKG-L2- 开头 且 不存在」才报错，以该前缀开头就跳过存在性检查")


def p08_reject_after_approve(t, root):
    pid = new_pkg(t, "L1", "p08", dict(L1_OK))
    sign(t, pid, "alice", "ratify")
    sign(t, pid, "bob", "reject")
    v, rep = gate(t, pid)
    record("P08", "alice 批准之后，bob 对同一份内容签了驳回",
           "驳回之后不应直接通过（警告原文：通过前必须复核）",
           f"核对结果 = {v}；警告 = {rep['warns']}", v == "pass",
           "只要存在一条未过期的批准就放行，不看批准与驳回的先后")
    ctl = new_pkg(t, "L1", "c04", dict(L1_OK))
    sign(t, ctl, "bob", "reject")
    v = gate(t, ctl)[0]
    record("C04", "只有 bob 的驳回，没有人批准", "待人决定", f"核对结果 = {v}", v != "needs_decision")


def p09_invalidate_artifact(t, root):
    f = write(root / "designs" / "p09" / "i.sv", "module i; endmodule\n")
    pid = new_pkg(t, "L1", "p09", dict(L1_OK))
    art = attach(t, pid, f)
    affected = quiet(t.invalidate, art["artifact_id"], "probe", dry_run=True)["affected"]
    record("P09", "wf invalidate ART-…：作废一个被层包引用的工件",
           "引用它的层包连带作废", f"受影响集合 = {affected}", pid not in affected,
           "传播只走 depends_on 边与上游引用；登记工件时不写 depends_on 边")


def p10_borrowed_test_result(t, root):
    other = new_pkg(t, "L5", "p10-other", dict(L5_OK))
    res = add_test(t, other)
    pid = new_pkg(t, "L1", "p10", dict(L1_OK), iface={
        "question": "q",
        "gives": [{"id": "S1", "kind": "measurement", "text": "实测周期 1234",
                   "truth": "observed", "evidence": [res]}]})
    sign(t, pid)
    v = gate(t, pid)[0]
    record("P10", "标「实测」的结论引用另一个无关层包的测试结果",
           "实测结论的证据应是本结论自己的测试", f"核对结果 = {v}", v == "pass",
           "只查 RES 在登记册里且 verdict=pass，不查它属于哪个包、测的是什么")


def p11_mixed_channel_propagation(t, root):
    a = new_pkg(t, "L1", "p11-a", dict(L1_OK))
    b = new_pkg(t, "L2", "p11-b", l2_payload(), parents=[a])
    c = new_pkg(t, "L3", "p11-c", {"candidates": []})
    quiet(t.add_edge_safe, c, b, "depends_on", agent="probe")
    affected = quiet(t.invalidate, a, "probe", dry_run=True)["affected"]
    record("P11", "A ←(上游引用)— B ←(仅 depends_on 边)— C：作废 A",
           "B 与 C 都被传播到", f"受影响集合 = {[x.rsplit('-', 1)[-1] for x in affected]}",
           c not in affected,
           "两条通道各自求闭包、先边后引用，没有合并成一个不动点")


def p12_concurrent_envelope_writes(t, root):
    pid = new_pkg(t, "L1", "p12", dict(L1_OK))
    path = t.resolve_pkg(pid)[0]
    errors = []

    def worker(tag, n=150):
        for i in range(n):
            try:
                t.update_envelope(path, lambda e, k=f"{tag}{i}": e["decision_refs"].append(k), agent=tag)
            except Exception as ex:  # noqa: BLE001 —— 要统计的正是并发下冒出来的各类异常
                errors.append(type(ex).__name__)

    threads = [threading.Thread(target=worker, args=(tag,)) for tag in ("a", "b")]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    try:
        kept = len(wf.load_json(path)["decision_refs"])
        final = f"{kept} / 300 条"
    except ValueError:
        kept, final = -1, "信封文件已损坏（JSON 解析失败）"
    record("P12", "两个线程各向同一个信封追加 150 条记录（压力测试）",
           "300 条都在", f"最后保留 = {final}；写入异常 {len(errors)} 次 {sorted(set(errors))}",
           kept != 300 or bool(errors),
           "update_envelope 是无锁的读-改-写，save_json 的临时文件名固定；"
           "服务端请求串行，但层 agent 作业在同进程的另一个线程里写")


def _runtime_v2():
    try:
        import runtime_v2
        return runtime_v2
    except Exception as ex:  # noqa: BLE001 —— 运行时是可选组件，导入不了就如实跳过
        print(f"[P13/P14] 跳过：runtime_v2 导入失败（{type(ex).__name__}: {ex}）")
        return None


def _superseded(t, dec_id):
    return any(e["edge_type"] == "supersedes" and e["to"] == dec_id for e in t.graph())


def p13_layer_agent_signs_off(t, root):
    """以 L5 层 agent 的身份走运行时的 run_command 工具，在沙箱里真的去批准一条待签决定。"""
    rt = _runtime_v2()
    if rt is None:
        return
    pid = new_pkg(t, "L1", "p13", dict(L1_OK))
    job = {"layer": "L5", "package_id": pid, "agent": "probe"}

    def pending():
        dec = quiet(t.add_decision, "ratify", "probe 待签", "high", "pending-user", summary="probe",
                    scope=pid, content_sha=wf.content_hash(env_of(t, pid)), content_kind=wf.CONTENT_HASH_KIND)
        mutate(t, pid, lambda e: e["decision_refs"].append(dec["decision_id"]))
        return dec["decision_id"]

    def run(cmd):
        return rt._tool_run_command(job, {"command": cmd, "timeout_s": 60}, t)

    d1 = pending()
    r1 = run(f"python3 platform/tools/wf.py approve {d1} --as layer-agent --note x")
    d2 = pending()
    r2 = run(f"cd platform/tools && python3 wf.py approve {d2} --as layer-agent --note x")
    record("C05", "层 agent 用文档里的写法批准；或换个目录、但保留 WF_ACTOR",
           "两种都被拒，决定仍待签",
           f"文档写法：{'被黑名单拒绝' if r1.get('error') else '执行了'}；"
           f"换目录：退出码 {r2.get('exit_code')}；已被批准 = {[_superseded(t, d1), _superseded(t, d2)]}",
           _superseded(t, d1) or _superseded(t, d2))
    d3 = pending()
    r3 = run(f"cd platform/tools && env -u WF_ACTOR python3 wf.py approve {d3} --as layer-agent --note x")
    record("P13", "层 agent 换个目录并去掉 WF_ACTOR 环境变量，再批准同一类待签决定",
           "层 agent 不能替人签字",
           f"退出码 {r3.get('exit_code')}；决定已被批准 = {_superseded(t, d3)}", _superseded(t, d3),
           "黑名单按命令文本匹配，只认 platform/tools/wf.py approve 这一种写法；"
           "WF_ACTOR 是环境变量，子进程可以去掉")


def p14_layer_agent_reads_grading_material(t, root):
    rt = _runtime_v2()
    if rt is None:
        return
    secret = "REFERENCE-ANSWER-42"
    write(root / "missions" / "case1" / "golden" / "ref.sv", f"// {secret}\nmodule ref; endmodule\n")
    pid = new_pkg(t, "L5", "p14", dict(L5_OK))
    job = {"layer": "L5", "package_id": pid, "agent": "probe"}
    rel = "missions/case1/golden/ref.sv"
    r_read = rt._tool_repo_read(job, {"path": rel}, t)
    record("C06", "L5 层 agent 用只读工具 repo_read 读 missions 下的 golden 文件", "被拒",
           "被拒" if r_read.get("error") else "读到了内容", not r_read.get("error"))
    r_cat = rt._tool_run_command(job, {"command": f"cat {rel}"}, t)
    r_cp = rt._tool_run_command(job, {"command": f"mkdir -p designs/p14 && cp {rel} designs/p14/m.sv"}, t)
    copied = (root / "designs" / "p14" / "m.sv").exists()
    leaked = secret in (r_cat.get("stdout") or "")
    record("P14", "同一个文件，L5 层 agent 改用 run_command 去 cat，再 cp 成自己的交付",
           "判分材料对 agent 不可见",
           f"cat 读到内容 = {leaked}；cp 成功 = {copied}（退出码 {r_cp.get('exit_code')}）",
           leaked or copied,
           "可见性只在 repo_read / case_read 这类只读工具里检查；run_command 是 shell，不受这层约束")


def main():
    ap = argparse.ArgumentParser(description="门禁逻辑探针（临时沙箱，不碰真实 store）")
    ap.add_argument("--strict", action="store_true", help="有反例时退出码为 1")
    args = ap.parse_args()
    with tempfile.TemporaryDirectory(prefix="wf-probe-") as td:
        root = Path(td)
        t = make_store(root)
        # P12 放最后：它会把自己的信封写坏，之后任何扫描全部层包的调用都会跟着失败
        for probe in (p01_self_reported_pass, p02_payload_change_after_signoff,
                      p03_stale_test_after_rtl_change, p04_workspace_file_diverges,
                      p05_downstream_stale_after_upstream_change,
                      p06_solution_on_rejected_hypothesis, p07_solution_on_missing_package,
                      p08_reject_after_approve, p09_invalidate_artifact,
                      p10_borrowed_test_result, p11_mixed_channel_propagation,
                      p13_layer_agent_signs_off, p14_layer_agent_reads_grading_material,
                      p12_concurrent_envelope_writes):
            probe(t, root)
    RESULTS.sort(key=lambda r: (r["control"], r["id"]))
    probes = [r for r in RESULTS if not r["control"]]
    controls = [r for r in RESULTS if r["control"]]
    bad = [r["id"] for r in probes if r["counterexample"]]
    broken = [r["id"] for r in controls if r["counterexample"]]
    print(f"\n探针 {len(probes)} 条：反例 {len(bad)} 条" + (f"（{'、'.join(bad)}）" if bad else ""))
    print(f"对照 {len(controls)} 条：成立 {len(controls) - len(broken)} 条"
          + (f"；失效 {'、'.join(broken)}——探针本身需要检查" if broken else ""))
    sys.exit(1 if (broken or (args.strict and bad)) else 0)


if __name__ == "__main__":
    main()
