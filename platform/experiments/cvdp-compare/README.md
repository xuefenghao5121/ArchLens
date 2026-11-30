# CVDP 对比试验

这是平台侧的配对评测，不是排行榜。目标是在同一批 CVDP agentic case 上，比较
裸模型单发基线与平台 L5 工作流，所有配置用同一个隐藏 harness 判分。

## 协议

- 数据集：`benchmarks/cvdp-data/cvdp_v1.1.0_agentic_code_generation_no_commercial.jsonl`
- 题源：`platform/benchmarks/cvdp/cases.jsonl`
- 默认排除：已看过的题（`exposure.seen=true`）和标注 `defect` 的题。
- 全部 case 冻结在 `cases.jsonl`，之后按 case ID 运行，不重新挑题。
- 判分：`benchmarks/cvdp-data/cvdp_runner.py run-agentic`，按 `test_runner.py`
  的 pytest parametrize 展开；PASS/FAIL 只看隐藏 harness 退出状态。
- 基建错误（API 超时、构建/环境错误、缺层包）记录为 `error`/`missing`，不算 agent 失败。
- 单发基线：只给 `TASK.md` + mini-repo，一次回复，无工具、无反馈。
- L5：平台单层 L5，领域工具 + 平台侧判分；优先复用已有层包，缺包时 `--create-l5`。
- flow：平台缺陷修复流程 L1 观测 → L2 归因 → L5d 修复 → L8 结论；
  不是强行套完整八层，因为 CVDP 的 spec-to-RTL 没有 L3 方案选择、L6 集成、L7 剂量实验。
- 统计：case-level pass@1、按难度分层、配对表；点估计旁给 Wilson 95% 区间。

## 用法

```bash
# 1. 冻结清单（默认 43 个 unseen agentic；已排除 5 个缺陷题）
python3 platform/tools/cvdp_compare.py prepare

# 2. 单发基线；--limit 控制成本
python3 platform/tools/cvdp_compare.py run --config single_shot --limit 5

# 3. L5：先复用已有层包；没有层包才加 --create-l5
python3 platform/tools/cvdp_compare.py run --config l5 --limit 5
python3 platform/tools/cvdp_compare.py run --config l5 --limit 5 --create-l5

# 3b. 平台缺陷修复流程（L1→L2→L5d→L8），自动逐层派发
python3 platform/tools/cvdp_compare.py run --config flow --limit 3 --create-l5

# 4. 配对报告
python3 platform/tools/cvdp_compare.py report
```

单跑某题：

```bash
python3 platform/tools/cvdp_compare.py run --config single_shot \
  --case cvdp_agentic_barrel_shifter_0002
```

## 结果文件

- `manifest.json`：冻结的数据集哈希、筛选条件、配置、判分口径。
- `cases.jsonl`：题号、难度、类别、目标路径、排除标记。
- `runs.jsonl`：每次运行的配置、状态、耗时、层包/结果编号、错误。
- `report.md`：各配置结果、配对表、Wilson 区间与限制。
- `raw/`：单发模型的原始回复（本地保留，不入库）。

## 当前状态

已完成最小 pilot：`barrel_shifter_0002` 在单发和 L5 上都通过；APG 的单发请求
在模型端连续超时/返回空内容，记为基建错误，未进入配对。当前只有 1 个配对 case，
只能验证链路，不能判断配置优劣。`flow` 配置（L1→L2→L5d→L8）已接入但尚未跑 pilot；
首次运行时 `--create-l5` 会创建四层包并自动串行派发。

## 解读限制

- L5 有领域工具和平台判分，单发没有；比较的是“配置”，不是纯模型能力。
- 当前 L5 的 turn 预算取自运行时配置（默认 60）；单发只有 1 次模型调用。
- 样本量小时 Wilson 区间很宽，不能拿点估计宣称优劣。
- 公开论文里的 CVDP 数字通常使用不同子集和 harness，不能直接与本地结果拼接。
