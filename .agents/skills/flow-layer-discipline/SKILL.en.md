---
name: flow-layer-discipline
description: >-
  Output and hand-over discipline for every platform layer (L1-L8). Use when writing, revising, or reviewing any layer package (envelope/payload/handover/conclusions), when handing upstream results downstream, when retracting or revising an existing conclusion, or at L8 when deciding whether the task should continue, converge, or ship. Companion to l3-criteria-guard: that skill governs L3 criteria validity; this skill governs number frames, interface cards, hand-over anchors, conclusion levels, retraction trails, and task convergence (Mission Charter / Ship Gate).
---

# Flow Layer Discipline

## Why this exists

A real incident: L2b/L6 hand-over recommendations each carried a "compare with the software solution" number; L3 turned it into a criterion; L7 issued an invalid verdict. The contamination travelled through the hand-over channel and neither the gate nor human approval stopped it. This skill turns the lesson into a pre-flight check for every layer output.

## Rule 1: every number carries a frame (F0-F3)

Any measured number written into an envelope (cycles, share, ticks, throughput) must state which latency model produced it:

- **F0** simulator defaults (uncalibrated)
- **F1** contract-assumed parameters
- **F2** measured RTL / calibrated injection
- **F3** analytical model

Write a `measurement_frames_note` block (or `acceptance_criteria.measurement_frames`) and label each number. An unlabelled number is a number downstream will misuse.

## Rule 2: hand over features, not comparison anchors

Legal hand-over content:
- bottleneck features from upstream attribution (share, instruction mix, dependency depth, binding-constraint location, dose relation)
- mechanism parameters of this layer's artifact (interface, timing, resource states)
- draft falsifiable propositions and experiment-design suggestions

Illegal content:
- any "beats/exceeds solution X by N" statement
- using another solution's performance as a scale, gate, or baseline anchor
- placing absolute numbers from different frames side by side (unless explicitly marked "calibration only, not a verdict")

Self-check: for each number in the hand-over, ask "is this a feature of the system, or someone else's report card?" Delete or downgrade the latter to a framed reference.

**The carrier is the layer interface card** (enforced by `wf gate` for packages under a new task): `question`, `takes`, `gives` (1-5 one-sentence conclusions, each with observed/deduced/assumed truth, F0-F3 frame, and RES/ART evidence), `open`, `limits`. Downstream agents receive this card via `wf brief`, not the upstream full text. The gate also enforces: an "observed" conclusion must point to a registered passing test; downstream cannot pass while upstream is unverified; a signature is valid only for the content that was signed; any later interface change invalidates the gate pass.

## Rule 3: conclusion levels and local repair first

- When a layer behaves unexpectedly, first trace back to the wrong transition/assumption; then decide between a local supersede and a final verdict. A "rejected" verdict is valid only for that candidate and protocol, and must state its scope — never promote it to a roadmap-level death sentence.
- Keep three truth levels separate: measured (cite ART), deduced (state the basis), assumed (state the source).
- Keep `model_causal_status` and `hardware_evidence_status` separate; without calibration evidence, `hardware_supported` is forbidden.

## Rule 6: task convergence (Mission Charter + Ship Gate)

Three compliant L1-L8 rounds can still fail to converge: every new L8 binding constraint becomes the next round's entry. Real chip engineering converges through budget and trade-off sign-off, not through "no more optimizations".

1. **No charter, no task**: before a new iteration or optimization, create a task charter (goal invariant, benchmark, flow template). The template, not an extra success criterion, defines what the task looks like and when an iteration is complete. Whether to run another round or ship is a human decision at Mission Review, with a written reason.
2. **Mission Review after every L8**: if the criteria are met, ship; if not and budget remains, run one justified iteration; if budget is exhausted, ship the best current state with a known-limitations list. "There is always another bottleneck" is not a reason to continue.
3. **SHIP = two deliverables**: an analysis/verification report (L8 chain plus a trade-off sign-off table: adopt/defer/reject/record, each with evidence) and a simulator delivery list (platform, model assets, reproduction, version anchors).
4. **Trade-off is a signature, not an optimization search**: the dose curve from L7 is the trade-off curve; convergence is choosing a point and signing the reason, not finding the optimum.

## Rule 5: causal-chain wording

Separate who does the work from who verifies it. Do not let the layer that produced a result also be the only source of its validity. Cite the independent test or artifact, or mark the claim as deduced/assumed.
