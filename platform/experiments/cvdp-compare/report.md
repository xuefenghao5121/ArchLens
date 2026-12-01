# CVDP 对比试验报告

生成时间：2026-12-01T12:05:35；case 清单：43 个冻结 case。

> 注意：各配置已判分的 case 数可能不同，单看某一配置的 pass@1 不能横向比较；只有下面“配对结果”里的同一批 case 才是可比的。

## 各配置结果

### single_shot

- 已判分：1（pass 1 / fail 0）
- 基建错误/缺结果/待人签字：3
- case-level pass@1：100.0%（95% Wilson 20.7%–100.0%）

### ace_rtl

- 已判分：2（pass 1 / fail 1）
- 基建错误/缺结果/待人签字：0
- case-level pass@1：50.0%（95% Wilson 9.5%–90.5%）

### l5

- 已判分：4（pass 1 / fail 3）
- 基建错误/缺结果/待人签字：0
- case-level pass@1：25.0%（95% Wilson 4.6%–69.9%）

### flow

- 已判分：0（pass 0 / fail 0）
- 基建错误/缺结果/待人签字：1

## 配对结果

### single_shot vs ace_rtl

- 配对 case：1
- 未配对 case：42（只出现在一个配置或基建错误，不进入对比）
- single_shot 通过：1；ace_rtl 通过：1
- 两者都过：1；都失败：0；single_shot 独过：0；ace_rtl 独过：0

| case | single_shot | ace_rtl |
|---|---|---|
| `cvdp_agentic_barrel_shifter_0002` | pass | pass |

> 当前配对 case 少于 3 个，只能验证评测链路，不能据此判断配置优劣。

### single_shot vs l5

- 配对 case：1
- 未配对 case：42（只出现在一个配置或基建错误，不进入对比）
- single_shot 通过：1；l5 通过：1
- 两者都过：1；都失败：0；single_shot 独过：0；l5 独过：0

| case | single_shot | l5 |
|---|---|---|
| `cvdp_agentic_barrel_shifter_0002` | pass | pass |

> 当前配对 case 少于 3 个，只能验证评测链路，不能据此判断配置优劣。

### single_shot vs flow

没有同一 case 上两边都完成判分的结果。

### ace_rtl vs l5

- 配对 case：2
- 未配对 case：41（只出现在一个配置或基建错误，不进入对比）
- ace_rtl 通过：1；l5 通过：1
- 两者都过：1；都失败：1；ace_rtl 独过：0；l5 独过：0

| case | ace_rtl | l5 |
|---|---|---|
| `cvdp_agentic_barrel_shifter_0002` | pass | pass |
| `cvdp_agentic_lfsr_0005` | fail | fail |

> 当前配对 case 少于 3 个，只能验证评测链路，不能据此判断配置优劣。

### ace_rtl vs flow

没有同一 case 上两边都完成判分的结果。

### l5 vs flow

没有同一 case 上两边都完成判分的结果。


## 口径与限制

- PASS/FAIL 都来自平台侧隐藏 harness；agent 自建测试不能替代。
- 已看过的题和标注 defect 的题默认不进分母；基建错误单独计数。
- 单发基线没有工具、没有反馈；L5 有领域工具与平台判分，比较的是配置而非纯模型。
- 样本量小的时候看 Wilson 区间，不要只看点估计。
