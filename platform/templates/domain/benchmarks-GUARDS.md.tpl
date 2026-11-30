# __NAME__ benchmark 护栏表（跨仿真器正确性锚）
| benchmark | 形态 | 护栏判据（退出码/打印校验和） | 适配器 pattern |
|---|---|---|---|
| （示例）vp_xxx | ... | 退出码 -XXXXXXX | m5_fail / checksum 打印 |

> 这张表是给人看的；机器可读的版本是 benchmark 描述文件（`benchmark.json`）里的
> `form` / `oracle` / `metrics` / `inputs` / `hidden` 字段——见 `platform/benchmarks/README.md`。
