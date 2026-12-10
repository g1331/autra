# 最小有效反馈

改动代码后优先按受影响范围运行最小检查集，快速确认回归后再提交。

运行 `just --list` 查看根目录 [justfile](../../../justfile) 提供的配方。`just check` 运行常用测试、IPC 检查与 lint。按下表运行受影响范围的配方及独立检查。

## 按改动范围选择检查

| 改动位置 | 推荐本地命令 |
| --- | --- |
| 仅文档（`*.md`） | `uv run --locked python -m autosar_tooling quality --scope all --merge-base origin/master` |
| `ui/` 前端 | `just test-ui`、`npm --prefix ui run build` |
| `core/` 配置与生成器 | `just test-core`，按 `just lint` 中的核心 Clippy 命令检查 |
| `src-tauri/` 或 IPC DTO | `just test-desktop`、`just ipc-check` |
| `runtime/` 或 C emitter | `just test-core`、`just test-native`、Cppcheck MISRA 检查（见 [generated-c.md](generated-c.md)） |
| BSW 算法、状态机或 `tests/c/` | `just test-c`（见[纯 C BSW 单元测试](native.md#纯-c-bsw-单元测试)） |
| `tools/python/` 或 `tests/python/` | `just test-py`、`uv run --locked ruff check tools tests/python scripts` |
| 交付资产 | `cargo test --locked -p autosar-config-assets -p autosar-config-core`、`uv run --locked python -m autosar_tooling quality --scope all` |
| `docs/standards/` 条款处置 | `uv run --locked python -m autosar_tooling requirements` |
