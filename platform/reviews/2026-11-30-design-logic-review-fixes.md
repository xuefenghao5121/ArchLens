# 设计逻辑评审：修复进展（2026-11-30）

对应评审：`platform/reviews/2026-11-30-design-logic-review.md`（对象 `main@33606ad`）。
本记录只写做了什么、探针怎么变；原评审的结论与证据不改。

## 结果

`python3 platform/reviews/gate_logic_probe.py`：

- 修复前：14 条反例、6 条对照成立。
- 修复后：**1 条反例（P01）、6 条对照成立**。
- `--strict` 仍退出 1，因为 P01 未修：平台仍不执行测试，`wf_test_register` 的 verdict 仍是 agent 自报。
  这是评审 R3「平台侧判分」的范围，需要单独一批。

## 逐条

| 探针 | 状态 | 做了什么 |
|---|---|---|
| P02 | 翻转 | 新增 `content_hash`（content-v2）：接口卡、payload、`contract_manifest`、design_spec、工件引用（排除平台生成的报告/契约/机器交付）与三类测试引用；决定记录带 `content_kind`；新签署用 v2，旧记录仍按旧接口卡指纹判断，避免把已封板历史一次性打成过期 |
| P03 | 翻转 | 测试运行记录写入 `artifact_hashes`（本包当前工件，排除 test-run 与平台生成件）；核对要求通过的结果覆盖本包当前工件 |
| P04 | 翻转 | 核对与 `sweep` 在 store 副本之外同时比对 registry 里的工作区原路径；两边分叉即拦/报漂移 |
| P05 | 翻转 | `layer_card` 只数真正通过的项；任一适用项为 ✗ 时状态词回到「未验证」，不再显示「N 项全过」 |
| P06/P07 | 翻转 | L3 的 `targets_bottleneck` 必须存在、必须是 L2、且归因不能是 `rejected` |
| P08 | 翻转 | 以最新一条有效签署为准（同秒按信封引用顺序），批准之后的驳回 → 待人决定 |
| P09/P11 | 翻转 | 失效传播把 depends_on、上游引用、工件引用三条通道合成一个不动点 |
| P10 | 翻转 | 接口卡的实测证据只允许本包或直接上游的 RES；其余层包的结果直接拦 |
| P12 | 翻转 | store 写原语加进程内可重入锁；`save_json` 用唯一临时文件名；`append_jsonl` 加锁并 flush |
| P13/P14 | 翻转（护栏） | `run_command` 增加签名/作废类命令与判分材料路径的文本护栏。**这不是硬隔离**：换写法仍可绕过，真正的隔离（无 store 写权限、看不到判分材料的环境）没有做 |
| R12 | 完成 | 7 处 `wf approve` 提示补上 `--note` |

## 探针本身的调整

- P02/C02 原来把 `targets_bottleneck` 指向一个只借名字、并不存在的 L2。P06/P07 修好之后这个夹具会先被 L3 规则拦下，测不到 P02。现在先建一个真实、已核对通过的 L2。
- `add_test` 增加 `bound=True`，模拟引擎自己的登记路径（写入 `artifact_hashes`），否则 P03/P10 会因“没有绑定”而不是因为真实规则翻转。

## 追加：L8 不再要求本层新测试（2026-11-30）

CVDP LFSR 这轮暴露了结论层的重复登记：L8 把上游 L5 的运行结果重新注册成自己的 `RES-6e96`，
`artifact_hashes={}`、`environment_hash=unspecified`，不是新测量。处理：

- `REQUIRES_TEST_EVIDENCE` 去掉 L8；`LAYER_GUIDE["L8"].needs_test=False`。
- L8 的实测结论仍必须引用本层或直接上游的登记 RES（`interface_errors` 已检查）。
- L8 agent 的 hint/agent.md 改为“不要求本层新测试；不要重新登记上游结果冒充本层测试”。
- 旧 L8 包里已有的重复 RES 保留作历史；新 L8 任务不会再被要求造一条。

## 仍未做

- **P01 / R3**：平台执行测试并写 verdict。这是下一步，也是 `platform/benchmarks/README.md` 里“平台侧判分”的那一步。
- **P13/P14 硬隔离**：命令护栏不是安全边界；需要独立用户/容器/只读挂载与不暴露判分材料的工作区。
- **R13 公开可复现**：回归仍依赖未入库的 `domains/`、`tasks/`；公开仓库目前可跑的仍是 selftest 与本次探针。
- 内容指纹切换：旧决定仍按 interface-v1 判断；新签署用 content-v2。旧包重新核对后才写 `validation.content_sha`。
