# ArchLens

**A research workbench for hybrid microarchitecture simulation.** It turns the chain
*observe → attribute → propose → contract → RTL → integrate → experiment → conclude* into a
pipeline that can be checked, traced, and audited, instead of a black box that only prints a result.

The platform is not primarily about "running experiments automatically". It is about **why a conclusion
should be trusted**. Every layer must hand downstream a small **interface card** (what question it
answered, which upstream conclusions it used, which conclusions it hands over, what remains open, and
its validity boundary). Every measured number carries a truth level and a frame; every gate check leaves
a mechanical receipt; every human decision is signed.

[中文 README](README.md)

## Hard rules instead of "trust the agent"

- **No evidence, no "measured".** A conclusion marked `observed` must point to a registered test result
  with verdict `pass`; otherwise the gate fails.
- **No verified upstream, no passing downstream.** Layers exchange interface cards only. If upstream is
  unverified, or its content changed after the gate, downstream is blocked.
- **A signature is valid only for the content that was signed.** Each receipt stores the interface-card
  fingerprint; later edits make the receipt stale and require re-signing.
- **Passing a gate is not proof of the conclusion.** The gate checks structure, registered evidence,
  upstream state, tests, and signatures. It does not prove that the conclusion itself is true.
- **Artifact drift is detected.** Registered artifacts are re-hashed at every gate; missing files or
  changed hashes are evidence failures.
- **A benchmark is a contract, not a file.** Each benchmark declares its form (`workload`, `rtl_issue`,
  `spec_to_rtl`, `design_unit`), language, provenance, visible inputs, hidden grading material, build/run
  commands, oracle, discrimination, and metrics/frames. A case list declares each case individually.
- **One state word.** `not started / running / needs decision / unverified / failed / verified /
  invalidated` is derived mechanically from checks, not narrated by an agent.

## Components

| Component | Location | Role |
|---|---|---|
| Flow engine | `platform/tools/wf.py` | Packages, gates, invalidation, decisions, tests, tasks/iterations, state export. Standard library only |
| Layer bus | `platform/tools/layer_bus.py` | Layer component registry, type compatibility, flow templates |
| Case library | `platform/tools/caselaw.py` | Situation-indexed RTL and verification lessons |
| Runtime | `platform/tools/runtime.py`, `runtime_v2.py` | Internal layer agents: v1 generic tool loop; v2 LangGraph + typed L1–L8 tools (optional) |
| Contracts | `platform/schemas/` | JSON Schemas for packages, interface cards, tests, decisions, tasks, state, agents, templates |
| Methodology | `platform/methodology/` | Host-neutral markdown; projected into host skills |
| Server | `platform/viz/server.py` | Read-only state projection + guarded write API |
| UI | `frontend/` | React + TypeScript workbench, bilingual (中文/English) |
| Adapters | `adapters/` | Simulator adapters (gem5 ARM, QEMU user-mode) |
| Agents | `platform/agents/`, `.agents/skills/` | Nine layer agents, tool packs, templates, host-neutral English/Chinese skills |

## Deploy from scratch

### Requirements

| Component | Requirement | Notes |
|---|---|---|
| Python | 3.10+ | Engine and server use only the standard library |
| Node.js | 18+ (npm) | React workbench only |
| OS | Linux / macOS | Windows via WSL recommended |
| Optional: LangGraph | `requirements-runtime.txt` | Only for the v2 L1–L8 agent engine |
| Optional: simulators | Verilator / gem5 / pyCircuit | Only for real RTL/workload experiments |

There is no database. Data lives in `platform/store/` (evidence), `tasks/`, `domains/`, and `designs/`.

### Clone and initialize

```bash
git clone https://github.com/xuefenghao5121/ArchLens.git
cd ArchLens

python3 platform/tools/wf.py init-store
python3 platform/tools/wf.py guide
python3 platform/tools/wf.py selftest     # expect 15/15
```

If `selftest` fails, stop and fix it before deploying.

### Start the backend

```bash
python3 platform/viz/server.py --port 8899
```

It listens on `127.0.0.1` and uses the real store. To try the UI without touching it:

```bash
mkdir -p /tmp/archlens-sandbox/platform
cp -a platform/store platform/schemas /tmp/archlens-sandbox/platform/
# optional: copy tasks/ and domains/ too if you want the existing tasks
WF_ROOT=/tmp/archlens-sandbox python3 platform/viz/server.py --port 8899
```

Health check:

```bash
curl -s http://127.0.0.1:8899/api/state | head -c 300
```

### Start the frontend

```bash
cd frontend
npm install
npm run dev
# open http://127.0.0.1:5173
```

Vite proxies `/api` to `http://127.0.0.1:8899` (`frontend/vite.config.ts`). If the backend port changes,
update the proxy target. If the frontend and backend run on different hosts, add
`--allow-origin http://<frontend-host>:5173` to the backend and update the Vite proxy. Both processes are
foreground; use systemd/supervisor/containers for production.

### Configure a model runtime

The platform dispatches layer agents through an OpenAI-compatible `chat/completions` endpoint:

1. Open the workbench → **Agents → Runtime**.
2. Fill `base_url`, `model`, and API key; save.
3. In a layer page, choose **dispatch agent**.

Environment variables work too:

```bash
export RUNTIME_BASE_URL=https://your-endpoint/v1
export RUNTIME_MODEL=your-model
export RUNTIME_API_KEY=sk-...
python3 platform/viz/server.py --port 8899
```

The config is stored in `platform/runtime/config.json` (gitignored). Transient timeouts/429/5xx are
retried; the default read timeout is 180 s (`RUNTIME_API_TIMEOUT_S`), and retries default to 3
(`RUNTIME_API_RETRIES`).

### Optional: LangGraph v2

v1 works out of the box. v2 adds LangGraph orchestration and typed L1–L8 tools:

```bash
python3 -m venv --system-site-packages .venv-runtime
.venv-runtime/bin/pip install -r requirements-runtime.txt
.venv-runtime/bin/python platform/viz/server.py --port 8899
# Agents → Runtime → engine = langgraph, or RUNTIME_ENGINE=langgraph
```

v1 remains available. L1 has no general bash/repo access; L2/L5/L6/L7 get controlled commands and
`designs` writes; L3/L4/L8 are structured-write layers. Each layer runs an explicit ReAct loop
(Thought → Action → Observation).

### Optional: third-party dependencies and simulators

Third-party source and binaries are not vendored: size, licenses, and local research patches make that a
bad contract. The repository provides a pinned dependency manifest (`third_party/repos.json`) and an
installer (`scripts/bootstrap_third_party.sh`); source lands in gitignored `src/`, `toolchain/`, and
`benchmarks/`.

```bash
scripts/bootstrap_third_party.sh --list       # versions, licenses, install locations
scripts/bootstrap_third_party.sh --env        # generate portable toolchain/env.sh
scripts/bootstrap_third_party.sh --gem5       # clone pinned gem5 into src/gem5 (no build)
scripts/bootstrap_third_party.sh --verilator --build-verilator
scripts/bootstrap_third_party.sh --cvdp       # clone the CVDP benchmark; dataset is downloaded separately
```

- **gem5**: pinned to the commit in `env/manifest.lock`; the research `ARM_glm` extension is not public,
  so a public deployment starts with upstream `build/ARM/gem5.opt`.
- **Verilator**: pinned to `v5.050`; the script downloads and optionally builds it into `toolchain/verilator`.
- **pyCircuit SDK**: vendor artifact, not a public repo; place the licensed wheel/mirror in
  `toolchain/downloads/` and follow `env/manifest.lock`.
- **CVDP**: clone the benchmark repo, then download the JSONL/agentic packets under the upstream dataset
  license into `benchmarks/cvdp-data/`. Without the data, `bench-check` reports missing files; the platform
  still starts.

`toolchain/env.sh` is generated by the script and uses paths relative to the repository root. The runtime
sources it automatically; without it, agents can only use tools already on `PATH`.

### English mode

- Create a task with **Working language: English**, or `wf task-new ... --lang en`.
- Use the language switch in the workbench top bar.
- English tasks use English agent definitions, briefs, cards, guides, reports, and UI copy. Existing
  tasks keep the language they were created with.

### Deployment checklist

```bash
python3 platform/tools/wf.py selftest        # 15/15
python3 platform/tools/wf.py guide           # eight layer descriptions
curl -sf http://127.0.0.1:8899/api/state >/dev/null && echo backend-ok
cd frontend && npm run build                 # tsc + vite build
# browser: http://127.0.0.1:5173, language switch in the top bar
```

### Troubleshooting

| Symptom | Fix |
|---|---|
| No tasks after `init-store` | Expected: the store starts empty; `bench-import`, then `task-new` |
| `bench-check` says file missing | CVDP data not installed; see the optional data section |
| Frontend cannot reach `/api` | Backend not running, wrong port, or Vite proxy target wrong |
| "Runtime model is not configured" | Fill Agents → Runtime, or set `RUNTIME_*` |
| `ModuleNotFoundError: langgraph` | Use `.venv-runtime/bin/python`, or install `requirements-runtime.txt` |
| Job stuck / timeout | Inspect `platform/runtime/jobs/*.jsonl`; check the endpoint and `command_timeout_s` |
| English UI still shows Chinese | Restart the backend and refresh; authored Chinese titles/conclusions are not translated |
| Port in use | Change `--port` / `npm run dev -- --port`, and update the proxy |

### Data and backup

The store is append-only: `platform/store/` holds content-addressed objects and indexes; `tasks/`,
`domains/`, and `designs/` are readable JSON/files. Back up those directories together. Upgrading code
does not migrate or delete history. The public repository does not include these directories, so a fresh
deployment starts with an empty store.

### Security

There is no account system. The server binds to loopback by default; do not expose it directly to the
public internet. For remote access, put it behind an authenticated reverse proxy, configure
`--allow-origin` explicitly, and keep the Host/Origin/Content-Type checks. Keep model API keys in
`platform/runtime/config.json` or environment variables, never in task records, `agent.md`, or the README.

## Repository layout

```
platform/
├── tools/       wf.py, runtime.py, runtime_v2.py, layer_bus.py, caselaw.py, bind_hosts.py
├── schemas/     JSON Schemas
├── methodology/ host-neutral methodology sources
├── agents/      nine layer agents (agent.md / agent.en.md), tool packs, flow templates
├── i18n.py      locale core (zh/en)
├── locales/     platform message catalogs
├── benchmarks/  benchmark descriptors and case lists
├── caselaw/     case library
├── reviews/     reproducible engine probes
└── viz/         server, regression, CLI smoke, API landing page
frontend/        React workbench (src/i18n/ for page-level copy)
adapters/        simulator adapters
host-bindings/   portable, host-neutral agent definitions and methodology copies
third_party/     pinned dependency manifest and install notes
scripts/         third-party dependency installer
```

## What is not in this repository

The public repository contains the **platform**, not any particular research run:

- layer packages, tasks, evidence store (`domains/`, `tasks/`, `platform/store/`);
- research logs and reports with specific measurements;
- third-party simulators and datasets (gem5, pyCircuit, Verilator, CVDP, etc.);
- deliverables and container images.

So a fresh clone starts with an empty store. The internal `regress.py` suite asserts against a specific
research dataset and is not expected to be runnable on an empty clone.

## License

No open-source license is attached yet; copyright remains with the author. Contact the author for use,
citation, or collaboration.
