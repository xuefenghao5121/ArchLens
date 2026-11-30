# platform/benchmarks — benchmark 描述文件

每份 benchmark 一个目录，里面至少有一份 `benchmark.json`；题集再加一份 `cases.jsonl`。
这两份文件是 benchmark 的契约：它是什么、怎么构建、怎么运行、怎么判、哪些文件对 agent 不可见。

## 约定

- `benchmark.json` 的 `root` 是相对仓库根的数据目录；`inputs` / `hidden` / `ignored` 里的 `path` 相对 `root`，支持通配
  （带 `/` 的按整条相对路径匹配，不带的按任一段匹配）。
- 可见输入与判分材料必须分开写。参考补丁、测试 harness、历史作答、评分记录都属于 `hidden`。
- 按形态的必填项（由 `platform/tools/bench.py` 校验）：

  | 形态 | 必须有 |
  |---|---|
  | `workload` | 构建命令、运行命令、退出码或校验和护栏、至少 1 项指标 |
  | `rtl_issue` | 参考答案或参考补丁、等价或形式等价判据 |
  | `spec_to_rtl` | 隐藏测试或判分器、隐藏测试判据 |
  | `design_unit` | 设计源码、构建命令、参考模型等价或隐藏测试判据 |

- 题集的 `cases.jsonl` 一行一例，写清每题的输入、判分材料、评分状态与区分度、是否已被看过、题目是否有缺陷。
  文件路径或数据集字段都可以（`path` 或 `field`）。

## 用法

```bash
# 只预检，不写
python3 platform/tools/wf.py bench-check --descriptor platform/benchmarks/cvdp/benchmark.json

# 从已知的数据集布局生成案例清单
python3 platform/tools/wf.py bench-build-cases --family cvdp \
  --data benchmarks/cvdp-data --out platform/benchmarks/cvdp/cases.jsonl

# 导入（可见输入入册；归类清单与案例清单按内容哈希入册）
python3 platform/tools/wf.py bench-import --descriptor platform/benchmarks/cvdp/benchmark.json --agent <署名>
```

**边界**：这一版登记、展示，并对 CVDP L5 做平台侧判分（`oracle.executor=platform` +
`oracle.runner` 指向判分脚本：agent 收工后平台跑隐藏 harness，结果登记为
`source=platform-benchmark`，最终 gate 要求它存在且 pass）。通用 benchmark 的
“平台执行任意登记测试”（P01）尚未实现；输入隔离仍未做，判分材料目前 agent 仍可读取。
没有描述文件的旧式导入仍可用，登记为「未声明形态」。
