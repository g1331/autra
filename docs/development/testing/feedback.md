# 最小有效反馈

按受影响范围运行最小验证集合（`just --list` 查看全部快捷命令；`just check` 运行核心测试、IPC 校验与 lint）：

| 改动范围 | 推荐本地命令 |
| --- | --- |
| 仅文档（`*.md`） | `just quality` |
| `ui/` 前端 | `just test-ui`、`npm --prefix ui run build`、`npm --prefix ui run ui:review`（视觉与核心任务回归，见 [desktop.md](desktop.md)） |
| `core/` 配置与生成 | `just test-core` + `just lint` 中的 core Clippy 命令 |
| `src-tauri/` 或 IPC | `just test-desktop`、`just ipc-check` |
| `runtime/` 或 C emitter | `just test-core`、`just test-native`、Cppcheck MISRA（见 [generated-c.md](generated-c.md)） |
| BSW 算法或 `tests/c/` | `just test-c`（见[纯 C BSW 单元测试](native.md#纯-c-bsw-单元测试)） |
| `tools/python/` 或 `tests/python/` | `just test-py`、`uv run --locked ruff check tools tests/python scripts` |
| `tests/desktop/` | `node --test tests/desktop/unit/*.test.mjs` 及对应桌面端到端场景（见 [desktop.md](desktop.md)） |
| 交付资产 | `cargo test --locked -p autosar-config-assets -p autosar-config-core`、`just quality` |
| `docs/standards/` | `uv run --locked python -m autosar_tooling requirements` |
