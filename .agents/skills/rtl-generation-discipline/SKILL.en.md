---
name: rtl-generation-discipline
description: Judgment support for RTL generation/repair tasks (benchmark solving, L5 artifacts, real module delivery). Use when writing SystemVerilog, debugging an evaluation failure, or delivering an RTL artifact. The method is case-law retrieval by situation, not a preloaded rule list: at task start and at every failure, search the case library with the current situation/error signature; apply a hit only when it matches. R1-R10 below are human reference material.
---

# RTL Generation Discipline

## Correct use: retrieve cases, do not preload rules

- At task start: `python3 platform/tools/caselaw.py search "<your situation>"`
- At every failure: `python3 platform/tools/caselaw.py search "<error/failure signature>"`

Apply a matching case's practice; proceed normally when nothing matches; after the work, record a new case with `caselaw add`.

## R1 Simulator substitution fidelity

When replacing a simulator, check each item: whether warnings are fatal (icarus→verilator needs `-Wno-fatal`), parameter passing format, default timescale, and supported SV subset.

## R2 RTL writing checks

- Do not share a module-level loop variable across multiple `always_comb` blocks (MULTIDRIVEN); use a block-local `for (int i...)`.
- Priority chains: in a combinational block the last assignment wins; for highest-bit priority use an ascending loop.
- One-bit stimulus matching is not functional correctness; self-tests must include multi-bit combinations.

## R3 Failure triage

ERROR (no test output) → check the build (missing files/parameters/compile order). FAIL → read the assertion message and locate the mismatch.

## R4 Golden model first

For bit packing, fixed-point arithmetic, and parameter sweeps, write a Python golden model and self-test all parameters before writing SystemVerilog.

## R5 Feedback channel self-check

Every FAIL must carry readable feedback or an explicit `NO_ASSERTION_FOUND`. The evaluator guarantees this; on the solving side, stop early under R9 when feedback is poor.

## R6 Compile self-containment (agentic)

Compile sources are the DEPLOY target files; existing repo modules do not necessarily participate. Solutions should carry inline/renamed copies to avoid MODMISSING/MODDUP.

## R7 Assertion number interpretation

An `"0x"` prefix in a runner assertion may be a decimal number (`0x37053` = 37053). Align the numeric values of expected/got before reasoning about semantics.

## R8 Handshake semantics pre-scan (top first-run killer)

done/valid/busy/watchdog semantics are the largest single source of first-run failures. Before submitting, test each ambiguous semantic in your own TB: pulse vs level, gated vs free-running, completion cycle vs one cycle after completion. If both interpretations are plausible, write a compatible implementation.

## R9 Stop-loss protocol (budget reallocation)

Signatures of unsolvable problems — stop early and spend the budget on solvable ones:
- **Benchmark defect**: harness crashes before driving stimulus / context missing but referenced by the prompt → stop after 1 eval and record the defect.
- **Poor feedback**: `NO_ASSERTION_FOUND` or empty aggregate messages repeatedly → stop after 3 evals.
- **Architectural contradiction**: document and assertion expectation differ at the architecture level (not a field-level detail) → at most 3 probes, then stop.

## R10 Upstream retrieval and verification

When the spec is incomplete, retrieve a public upstream implementation and follow its exact semantics; but a packet reference may deviate from upstream. Treat upstream semantics as a first-run hypothesis, correct it with evaluator feedback, and if necessary infer private semantics from output evolution.

## What the saved budget is for

Use R8 pre-scan and R4 golden-model self-tests: move budget from blind trial-and-error on unsolvable problems to pre-submit verification on solvable ones.
