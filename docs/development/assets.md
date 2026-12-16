# 交付资产

`core-assets/build.rs` 编译期递归扫描 `runtime/{common,bsw,mcal,host,ecu,os}`，按路径排序嵌入 `.c`、`.h`、`.cmake`、`CMakeLists.txt`、`ecu/templates/*.{c,h}.in`、`bsw/diag/Det/include/Det_MemMap.h.in` 与 `os/README.md` 字节及 SHA-256（跳过隐藏目录与 `tests/`）。`os/src/host/{linux,windows}/` 按目标选用，其余共享；改动后 Cargo 自动重算，无独立 JSON 清单。

## 边界与校验

- **许可与行尾**：原创资产采用 Apache-2.0（附 `LICENSE`/`NOTICE`）；`.gitattributes` 固定 CRLF/LF，编辑时保留原换行。
- **第三方清单**：FreeRTOS 补丁已合入 `third_party/freertos/`（`patches/` 仅作升级对照），构建零 `git apply`。`core-assets/build.rs` 与 `quality` 校验 `third_party/freertos/*manifest*.json`，`quality --scope all` 校验 `third_party/unity/source-manifest.json`。
- **防逃逸**：交付与资产检查拒绝包根或树内符号链接／reparse point（系统目录别名除外）。

验证：`cargo test --locked -p autosar-config-assets -p autosar-config-core` 与 `just quality`。
