# 0015. 仓库代码组织

## 背景

早期目录结构中开发计划编号（如 `epic4`、`epic7`）与 `multi`/`legacy` 相对词渗入代码、fixture、工具与交付身份，且独立 Cargo manifest 与过多散碎工具加重了构建与维护负担。

## 决策与不变量

1. **根目录单一 Cargo workspace**：`members = ["core", "src-tauri"]`，共享根目录 `Cargo.lock` 与 `target`，边界稳定前不拆碎 crate。
2. **产品资源与测试隔离**：产品资源放 `core/resources/`，产品代码禁止引用 `tests/`；`build.rs` 仅写 `OUT_DIR`。
3. **`core/tests` 收敛为三个集成测试二进制**：`it`（普通）、`native`（`native-tests` feature）、`official`（`official-oracles` feature）。
4. **运行时按层组织**：共享基础头位于 `runtime/common/include/`。BSW 按 `comm/diag/mem/sys` 分组，各 BSW 和 MCAL 模块自持 `include/` 与 `src/`。私有头 `*_Internal.h` 与源码同置于 `src/`。`runtime/os/`、`runtime/ecu/`、`runtime/host/` 各自维护源码，生成配置（`*_Cfg`/`*_PBcfg`）位于生成工程。
5. **去编号与按职责命名**：产品源码、测试、fixture、工具与文档禁止使用开发计划编号或 `multi`/`legacy`/`new` 相对词；仅持久化或交付格式携带版本号。

## 否决与后果

- 否决提前拆分多 crate 与按旧规划编号组织目录，减少 Cargo 链接开销与历史包袱。

## 状态

已接受（2026-10-11），已实施。
