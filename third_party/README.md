# third_party — 第三方依赖清单与安装

这个目录**不存放第三方源码或二进制**。原因：

- gem5 / Verilator / QEMU / Linux 等仓库体积大，且各自有许可证；
- 研究用的本地补丁（例如 gem5 的 `ARM_glm` 扩展）不在公开仓库；
- 直接 vendoring 会让升级、审计和许可证边界都变差。

这里放的是**可审计的依赖清单** `repos.json`：上游地址、固定版本/提交、许可证、安装位置、构建提示。
实际安装由 `scripts/bootstrap_third_party.sh` 完成，源码落到 `.gitignore` 的 `src/`、`toolchain/`、`benchmarks/`。

```bash
scripts/bootstrap_third_party.sh --list
scripts/bootstrap_third_party.sh --env                  # 生成可移植的 toolchain/env.sh
scripts/bootstrap_third_party.sh --gem5                 # clone 到 src/gem5，不自动构建
scripts/bootstrap_third_party.sh --verilator --build-verilator
scripts/bootstrap_third_party.sh --cvdp                 # clone benchmark runner，数据集按上游许可另下
```

pyCircuit SDK 是供应商产物，不是公开仓库；把授权得到的 wheel/mirror 放到 `toolchain/downloads/`，按
`env/manifest.lock` 安装。CVDP 数据集也需要遵守上游数据卡/许可证，脚本只负责 clone benchmark 仓库。
