---
name: flow-orchestration
description: >-
  Dispatch procedure for one platform iteration. Use when locating the frontier, building a layer brief, dispatching a layer to its agent, deciding whether the layer is actually done, deciding whether downstream may start, or closing an iteration. The orchestration logic must not live in an agent's head: the template decides order, the gate decides completion, and this procedure decides dispatch. The orchestrator only dispatches and checks; it does no layer work, never signs for the human, and never dispatches downstream before upstream is verified.
---

# Orchestration: how one iteration advances

## Why this exists

Platform trust rests on explicit contracts, independent verification, and stated conclusion boundaries. All three require that "who saw what, when" is auditable. If orchestration logic lives in an agent's context, nobody can later explain why a layer was skipped or why "it looked fine" was allowed through.

Order is not remembered by an agent: the template defines the boxes and their order; the gate defines when a box is complete; this procedure defines dispatch. The orchestrator only locates, builds the brief, dispatches, and closes — plus surfaces human decisions. It does no layer work and does not judge microarchitecture.

## Five actions

1. **Locate**: `wf next`. Read the frontier layer, its agent, and the packages to do; also check for pending charter/iteration decisions. Stop if a human decision is pending.
2. **Build the brief**: `wf brief <package> --out --by <name>`. Persist `brief.md` in the package directory and record time, signer, fingerprint, and upstream list in the envelope. This brief is the entire dispatch payload.
3. **Dispatch**: use the platform runtime (UI "dispatch agent" or `python3 platform/tools/runtime.py run --pkg <package>`). The runtime reads `platform/agents/<layer>/agent[.en].md`, executes tools, and runs `wf gate`. Do not open an external session. Confirm upstream is verified first.
4. **Close**: a sub-agent saying "done" is not completion. Run `wf gate <package>` and use the result. Record the run with `wf run-log --pkg <package> --agent <who> [--model name] [--duration seconds]`. If the gate fails, send it back; never edit criteria or hide failures.
5. **Surface to the human**: show `wf card <package>`. If the layer needs sign-off or a decision, stop and wait. **Decisions happen after results**, not as a pre-work request. For high-human layers, the runtime creates a pending sign-off from the produced interface card; the human approves or rejects. Manual decisions use the UI's "record decision".

An iteration is complete only when every box in the template has passed. Whether to ship or run another iteration is a human Mission Review decision, recorded with a signature.

## Hard rules

- **No downstream dispatch before upstream verification.** The gate also blocks it, but do not dispatch knowingly.
- **Give only the brief.** If more upstream detail is needed, use `wf show <upstream> --for <this package> --by <name>` so the extra read is audited.
- **Never sign for the human.** Layer agents start with `WF_ACTOR=layer:<layer>`; approve/reject/override/invalidate are human-only and `wf` rejects them. The orchestrator does not sign either.
- **Do not modify layer packages.** Send content issues back to the layer agent; send judgment issues to a human decision.
- **No parallel dispatch.** The store is append-only with no concurrency lock; the runtime allows one job at a time. Run layers in template order.
- **Do not skip the gate.** A sub-agent's completion claim, a green UI badge, or an error-free log is not completion.

## When to stop

- A human decision is pending (sign-off, redo after rejection, pending charter/iteration).
- The gate fails for a reason this layer cannot fix (e.g. upstream changed and must be re-verified).
- Upstream was invalidated or changed after verification: go back upstream, do not push downstream.
- The template is complete, or the human decides to ship/abort the iteration.
