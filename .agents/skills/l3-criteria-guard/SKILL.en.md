---
name: l3-criteria-guard
description: >-
  Validity procedure for L3 solution criteria and expected mechanisms. Use when writing or reviewing an L3 package (candidates/acceptance_criteria/expected_mechanism), when setting accept/reject thresholds, when comparing two or more measured numbers at L7/L8, or when comparing a solution-side measured cycle count with a baseline-side cycle count. The core rule: comparison validity belongs to the number pair, not to a single number, and every threshold must state which latency-model frame produced it.
---

# L3 Criteria Guard

## Why this exists

A real incident: L3 set an absolute threshold from a gem5 default model (uncalibrated opLat), while the solution side was measured with RTL injection. The cross-frame comparison necessarily made the solution look slower, and the resulting "reject the hardware path" verdict was invalid. The gate and human approval both missed it. This skill turns that lesson into a structural pre-check.

## Frame vocabulary

- **F0**: simulator defaults, uncalibrated
- **F1**: contract-assumed parameters
- **F2**: measured RTL / calibrated injection
- **F3**: analytical model

## Six steps

### 1. Number provenance table

List every number that will be cited:

```
| value | meaning | run/package | latency model | frame |
```

Do not skip numbers that "look like truth" — baseline numbers are the easiest to leave unlabelled.

### 2. Assign frames

Label each number F0-F3. If unsure, choose the lower (more conservative) frame. Numbers in one package may have different frames.

### 3. Criterion anchor check

L3 criteria may anchor only on:
1. **Upstream bottleneck features** from L2: bottleneck share, instruction mix, dependency depth, binding-constraint location. Pass/fail must be answerable inside the solution system, without another solution's performance.
2. **The solution's own mechanism parameters**: narrow vs wide port, K=1 vs K=4, latency sensitivity — internal A/B comparisons that quantify whether the expected mechanism materialized.

**Illegal anchors**: any other solution's performance number (gem5 baseline, software upper bound, previous generation), regardless of frame. Solution ranking belongs to L8/cross-sectional evaluation and must be same-frame. L3 asks "did the optimization remove the confirmed bottleneck?", not "is it faster than someone else?".

### 4. Symmetry check

For every criterion, ask whether both sides come from the same frame:
- **F2 vs F2 (or within one F1 frame)**: an absolute threshold is allowed.
- **Asymmetric frames (e.g. F2 solution vs F0 baseline)**: absolute accept/reject thresholds are forbidden. Use one of:
  1. **Bottleneck-removal test**: same-system before/after bottleneck metric (share migration, occupancy change) — always legal.
  2. **Same-frame switch comparison**: parametric A/B inside one system (narrow vs wide, K=1 vs K=4) — measures marginal value.
  3. **Calibration-only note**: cross-frame numbers may guide calibration of a lower-frame model, but must be marked "not a verdict".

### 5. Three questions for the human approval request

1. Which latency model/frame produced each threshold number?
2. Are solution and baseline frames symmetric? If not, which legal form replaced the absolute threshold?
3. Does this criterion answer the L3 question (did the optimization remove the confirmed bottleneck) or a different question (absolute performance ranking)?

Expected mechanism must include an observable bottleneck-removal indicator, not only end-state cycles.

### 6. Write and gate

Record `measurement_frames` and `bottleneck_resolution` in the L3 payload. The gate checks that acceptance criteria carry frames and that no cross-frame threshold is used as a verdict. If the frame is unclear, mark `unresolved` rather than inventing a threshold.
