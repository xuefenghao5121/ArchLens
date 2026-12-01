# ArchLens

[English README](README.en.md)

**微架构混合仿真的研究工作台。** 把「观测 → 归因 → 方案 → 契约 → RTL → 集成 → 实验 → 结论」这条链做成可核对、可回溯、可追责的流水线，而不是一个跑完就出结论的黑盒。

平台面向的问题不是「自动跑实验」，而是：结论为什么可信。所以每一层都必须交出一张**接口卡**（这一层回答了什么、用了上游哪几条、交给下游哪几条、哪里没解决、适用边界在哪），每一条数字都带真值与基架标注，每一次核对都留下机械回执，每一个人的决定都留下署名回执。

## 它用几条硬规则替代「相信 agent」

- **没有证据不算实测。** 标「实测」的结论必须指向登记在册、结论为通过的测试结果，否则核对不通过。
- **上游没验证完，下游不能通过。** 层与层之间只传接口卡；上游未验证或核对后内容又改过，下游直接被拦。
- **签字只对签过的那份内容有效。** 每条决定回执记下当时接口卡的内容指纹；之后内容再改，回执显示为过期，要重签。
- **核对通过后内容再改，「核对通过」不再成立。** 自动回到「未验证」，下游随之不能通过。
- **工件漂移会被抓到。** 登记过的工件每次核对重算哈希；文件被改过、丢失、哈希不符，都算证据问题。
- **benchmark 是一份契约，不是一个文件。** 每份 benchmark 用 `benchmark.json` 声明形态（负载 / 修缺陷 / 看规格写 RTL / 设计单元）、语言、来源、可见输入与判分材料、构建与运行、判据与区分度、指标与基架；题集另有一份 `cases.jsonl` 逐例声明。没有描述文件的旧式导入标为「未声明形态」，界面如实显示它缺什么。
- **状态只有一个词。** 未开始 / 进行中 / 待人决定 / 未验证 / 有问题 / 核对通过 / 已作废，由核对结果机械得出，不靠人描述。
- **「核对通过」不等于结论已被证实。** 核对查的是结构、登记证据、上游状态、测试登记和签字；结论内容对不对、测试是否独立、交付是不是输入的拷贝，不在核对范围内。所以每层页头写明核对了什么、没核对什么；交付栏标出内容是不是本层新产生的；每条测试写明拿什么和什么比；批准时人必须写一句核对了什么。

## 组成

| 组件 | 位置 | 作用 |
|---|---|---|
| 流程引擎 | `platform/tools/wf.py` | 层包、门禁、失效传播、决策、测试三分离、任务与迭代、状态导出。只依赖标准库 |
| 层间总线 | `platform/tools/layer_bus.py` | 层组件注册表、类型兼容检查、流程模板引擎；模板本身是数据（`platform/agents/flow_templates.json`） |
| 判例库 | `platform/tools/caselaw.py` | 按情境检索积累的 RTL 与验证教训 |
| 运行时 | `platform/tools/runtime.py`、`runtime_v2.py` | 平台内部执行层 agent：v1 通用工具循环；v2 用 LangGraph + L1–L8 分层的领域工具（可选依赖），跑完由 `wf gate` 核对 |
| 契约 | `platform/schemas/` | 14 份 JSON Schema：层包、接口卡、测试定义/运行/结果、决策、领域包、状态导出、层 agent、流程模板等 |
| 方法论 | `platform/methodology/` | 层输出与交接纪律、L3 判据有效性；`bind_hosts.py` 把它们投影成宿主 skill |
| 服务端 | `platform/viz/server.py` | 只读状态投影 + 受控写操作面（请求来源校验、幂等键、乐观并发） |
| 界面 | `frontend/` | React + TypeScript：研究总览、流程编排、层详情、证据与回溯、演进中心、Agent 管理、技能与工具、编排配置 |
| 适配器 | `adapters/` | 仿真器适配（gem5 ARM、QEMU user-mode），换仿真器只写一份清单 |
| 角色与规范 | `platform/agents/`、`.agents/skills/` | 九份层 agent 定义、工具包清单与流程模板；技能是方法论的功能投影 |

## 部署（从零开始）

### 1. 环境要求

| 组件 | 要求 | 说明 |
|---|---|---|
| Python | 3.10+ | 引擎、服务端都只用标准库；不需要 pip 安装核心依赖 |
| Node.js | 18+（含 npm） | 只用于 React 工作台 |
| 操作系统 | Linux / macOS | Windows 建议 WSL；命令按 bash 写 |
| 可选：LangGraph | `requirements-runtime.txt` | 只有用 v2 引擎跑 L1–L8 agent 时才需要 |
| 可选：仿真工具链 | Verilator / gem5 / pyCircuit | 只有真正跑 RTL / 负载实验时才需要 |

平台本身不依赖数据库；数据落在文件系统：`platform/store/`（证据）、`tasks/`、`domains/`、`designs/`。

### 2. 克隆与初始化

```bash
git clone https://github.com/xuefenghao5121/ArchLens.git
cd ArchLens

# 初始化证据存储（生成 platform/store/；可重复执行，不会清空已有内容）
python3 platform/tools/wf.py init-store

# 先做两项自检：层说明、引擎故障注入
python3 platform/tools/wf.py guide
python3 platform/tools/wf.py selftest
```

`selftest` 应输出 `15/15 符合预期`。如果这里失败，不要继续部署，先看报错。

### 3. 启动后端

```bash
python3 platform/viz/server.py --port 8899
```

默认只监听 `127.0.0.1`，并连仓库里的真实 store。只想试用界面时，用隔离副本：

```bash
mkdir -p /tmp/archlens-sandbox/platform
cp -a platform/store platform/schemas /tmp/archlens-sandbox/platform/
# 可选：把 tasks/、domains/ 也复制进去，才能看到原有任务
WF_ROOT=/tmp/archlens-sandbox python3 platform/viz/server.py --port 8899
```

后端健康检查：

```bash
curl -s http://127.0.0.1:8899/api/state | head -c 300
```

### 4. 启动前端

```bash
cd frontend
npm install
npm run dev
# 打开 http://127.0.0.1:5173
```

Vite 把 `/api` 代理到 `http://127.0.0.1:8899`（见 `frontend/vite.config.ts`）。如果后端换端口，改这里的
`target`；如果前端和后端不在同一台机器，启动后端时加 `--allow-origin http://<前端地址>:5173`，并把
Vite 配置里的代理目标改成后端地址。两个服务都是前台进程，生产部署请用 systemd / supervisor / 容器托管。

### 5. 配置模型运行时

要让平台自己派发层 agent，需要 OpenAI 兼容的 `chat/completions` 端点：

1. 打开工作台 → **Agent 管理 → 运行时**；
2. 填 `base_url`、`model`、API key，保存；
3. 在层详情页点 **派给 agent 开工**。

也可以用环境变量（适合容器/CI，不把密钥写进文件）：

```bash
export RUNTIME_BASE_URL=https://your-endpoint/v1
export RUNTIME_MODEL=your-model
export RUNTIME_API_KEY=sk-...
python3 platform/viz/server.py --port 8899
```

配置保存在 `platform/runtime/config.json`（已在 `.gitignore` 中，不要提交）。模型接口超时/429/5xx 会自动重试，
单次读超时默认 180 秒，可用 `RUNTIME_API_TIMEOUT_S` 覆盖，重试次数用 `RUNTIME_API_RETRIES`。

### 6. 可选：启用 LangGraph v2

v1 通用工具循环开箱即用。v2 用 LangGraph 编排 L1–L8 领域工具，需要单独装依赖：

```bash
python3 -m venv --system-site-packages .venv-runtime
.venv-runtime/bin/pip install -r requirements-runtime.txt
.venv-runtime/bin/python platform/viz/server.py --port 8899
# Agent 管理 → 运行时 → 引擎选 langgraph；或在环境里设 RUNTIME_ENGINE=langgraph
```

v2 对 L1–L8 全部生效；v1 始终保留。L1 没有通用 bash/仓库读，L2/L5/L6/L7 按层开放受控命令与 `designs` 写入，
L3/L4/L8 以结构化写入为主；每层都有显式 ReAct 回路（Thought → Action → Observation）。

### 7. 可选：第三方依赖与仿真工具链

第三方源码和二进制不直接入库（体积、许可证、本地补丁都会让 vendoring 变差）。仓库提供的是
**固定版本的依赖清单** `third_party/repos.json` 和安装脚本 `scripts/bootstrap_third_party.sh`；
源码落到 `.gitignore` 的 `src/`、`toolchain/`、`benchmarks/`。

```bash
scripts/bootstrap_third_party.sh --list       # 看依赖、版本、许可证、安装位置
scripts/bootstrap_third_party.sh --env        # 生成可移植的 toolchain/env.sh
scripts/bootstrap_third_party.sh --gem5       # clone gem5 到 src/gem5（固定提交），不自动构建
scripts/bootstrap_third_party.sh --verilator --build-verilator
scripts/bootstrap_third_party.sh --cvdp       # clone CVDP benchmark；数据集按上游许可另下
```

- **gem5**：固定到 `env/manifest.lock` 的提交；公开仓库不包含研究用的 `ARM_glm` 补丁，公共部署先用上游
  `build/ARM/gem5.opt`。
- **Verilator**：固定 `v5.050`，脚本可下载源码并按需构建到 `toolchain/verilator`。
- **pyCircuit SDK**：供应商产物，不是公开仓库；把授权得到的 wheel/mirror 放到 `toolchain/downloads/`，
  按 `env/manifest.lock` 安装。
- **CVDP**：clone benchmark 仓库后，还需按数据卡/许可证下载 JSONL 与 agentic packets 到
  `benchmarks/cvdp-data/`；没有数据时 `bench-check` 会报找不到文件，不影响平台启动。

`toolchain/env.sh` 由脚本生成，路径相对仓库根，不再写死某台机器。运行时 `run_command` 会自动 source 它；
没有工具链时，agent 只能使用系统 PATH 里已有的工具。

### 8. 英文模式

- 新建任务时选 **Working language: English**，或命令行 `wf task-new ... --lang en`；
- 工作台右上角的语言开关可切换中文/English；
- 英文任务使用英文 agent 定义、brief、card、guide、报告与前端界面；旧任务保持创建时的语言。

### 9. 部署检查清单

```bash
# 引擎
python3 platform/tools/wf.py selftest          # 15/15
python3 platform/tools/wf.py guide             # 能打印 8 层说明

# 后端
curl -sf http://127.0.0.1:8899/api/state >/dev/null && echo backend-ok

# 前端
cd frontend && npm run build                   # tsc + vite build

# 浏览器
# http://127.0.0.1:5173 能看到研究总览；右上角可切语言
```

### 10. 常见问题

| 现象 | 处理 |
|---|---|
| `wf init-store` 后仍然没有任务 | 正常：store 只建目录；先 `bench-import` 再 `task-new` |
| `bench-check` 报文件不存在 | 没有放 CVDP 数据集；见第 7 节，或改用自己导入的 benchmark |
| 前端页面打不开 `/api` | 后端没起、端口不是 8899，或 Vite 代理 target 不对 |
| 派发 agent 报「运行时还没配置模型」 | 在 Agent 管理 → 运行时填 base_url/model/key，或设置 `RUNTIME_*` 环境变量 |
| 报 `ModuleNotFoundError: langgraph` | 用 `.venv-runtime/bin/python` 启服务，或 `pip install -r requirements-runtime.txt` |
| 作业一直 running / 超时 | 看 `platform/runtime/jobs/*.jsonl`；确认模型端点可达、`command_timeout_s` 足够 |
| 切到 English 后仍有中文 | 服务端文案按任务/请求语言生成；先重启后端并刷新页面；作者写的中文标题/结论不会自动翻译 |
| 端口被占用 | 换 `--port`（后端）或 `npm run dev -- --port`（前端），并同步 Vite 代理 |

### 11. 数据与备份

平台是追加式存储：`platform/store/` 里的对象按内容哈希保存，`tasks/`、`domains/`、`designs/` 是可读 JSON /
文件。备份时一起打包这几个目录即可；升级代码不会自动迁移或删除历史记录。公开仓库不包含这些目录，
所以在新机器上部署是「空 store 起家」，不要期望看到原作者的任务与结论。

### 12. 安全边界

服务端没有账号体系，默认只监听回环地址；不要直接暴露到公网。需要远程访问时，放在带认证的反向代理后面，
显式配置 `--allow-origin`，并保留默认的 Host / Origin / Content-Type 校验。模型 API key 只放
`platform/runtime/config.json` 或环境变量，不要写进任务记录、agent.md 或 README。

## 目录

```
platform/
├── tools/        wf.py（引擎）、runtime.py（层 agent 运行时）、layer_bus.py、caselaw.py、bind_hosts.py
├── schemas/      14 份 JSON Schema
├── methodology/  方法论单一事实源（宿主无关的 markdown）
├── agents/       九份层 agent 定义（agent.md / agent.en.md）、工具包清单、流程模板数据
├── i18n.py       平台文案 locale 核心（zh/en）
├── locales/      平台生成文案的中英文目录
├── templates/    领域包与交付物的模板
├── caselaw/      判例库
├── reviews/      可复现的引擎探针
└── viz/          服务端、回归、命令行冒烟、API 跳转页
frontend/         React 界面（src/i18n/ 为页面级中英文文案）
adapters/         仿真器适配器
env/              工具链与构建配方
host-bindings/    跨平台通用 agent 定义（agents/）与方法论副本（manual/）
third_party/      第三方依赖清单与安装说明
scripts/          第三方依赖安装脚本
```

## 一些设计取舍

- **只依赖标准库**：引擎不引入第三方 Python 包，克隆下来就能跑。
- **追加式存储**：决策与证据只追加，不覆盖历史；工件按内容哈希存放。
- **界面是只读投影**：界面不立新事实，所有内容来自 store；写操作走受控入口并留痕。
- **方法论可投影**：方法论是宿主无关的 markdown，通过 `bind_hosts.py` 投影成具体宿主的 skill，换宿主不用改内容。

## 这个仓库里没有什么

公开的是**平台**，不是任何一次具体研究的数据与结论。因此以下内容不在仓库里：

- 层包、任务记录、证据存储（`domains/`、`tasks/`、`platform/store/`）——属于具体研究过程；
- 研究进展日志（`SPEC.md`）与含具体测量数字的复盘；
- 第三方仿真器源码与负载（gem5、pyCircuit、Verilator、benchmark 题集等，合计数十 GB）；
- 交付物与容器镜像。

所以 `platform/viz/regress.py` 这份回归套件在空数据上跑不起来——它断言的是具体研究数据里的包与结论，属于内部开发工具。

## 许可证

本仓库暂未附加开源许可证，版权归作者所有。如需使用、引用或合作，请联系作者。

## benchmark 的四种形态

| 形态 | 是什么 | 典型输入 | 判据 |
|---|---|---|---|
| `workload` | 跑在 CPU 模型上的程序，量周期与计数 | 汇编/C/C++ 源码、构建命令、仿真器配置 | 退出码或校验和护栏 |
| `rtl_issue` | 仓库里有缺陷的 RTL 加一份 issue | issue、base_commit 处的源码、仓库 | 与参考答案等价 / 形式等价 |
| `spec_to_rtl` | 一份自然语言规格，写出能过隐藏测试的 RTL | 规格、上下文、部署路径与顶层模块名 | 隐藏测试 |
| `design_unit` | 一个新设计或改造的微架构单元 | 设计源码、构建命令 | 与参考模型等价 / 隐藏测试 |

实现语言不限定：汇编、C、C++、SystemVerilog、Verilog、pyCircuit（Python 语法的设计语言）都已在库里出现。**关键不是用哪种语言，而是描述文件把「怎么构建、怎么运行、怎么判、哪些对 agent 不可见」写清楚。**

描述文件与 `adapters/<sim>/adapter.yaml` 是同一约定的两侧：仿真器那侧写五个接口，benchmark 这侧写被跑的东西。三份现成描述文件在 `platform/benchmarks/`。

**当前边界**：CVDP 的隐藏 harness 已接入平台侧判分（L5 收工后平台执行，agent 自建测试不能替代）；
输入隔离仍未完成，判分材料目前 agent 仍可读取，页面与立项提醒都如实标注。
