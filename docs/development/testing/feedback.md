# 最小有效反馈

改动代码后优先按受影响范围运行最小检查集，快速确认回归后再提交。

## 按改动范围选择检查

| 改动位置 | 推荐本地命令 |
| --- | --- |
| 仅文档（`*.md`） | `uv run --locked python -m autosar_tooling quality --scope all --merge-base origin/master` |
| `ui/` 前端 | `npm --prefix ui run test && npm --prefix ui run build` |
| `core/` 配置与生成器 | `cargo test --locked -p autosar-config-core && cargo clippy --locked -p autosar-config-core --all-targets -- -D warnings` |
| `src-tauri/` 或 IPC DTO | `cargo test --locked --profile dev -p autosar-config-desktop && npm --prefix ui run ipc:check` |
| `runtime/` 或 C emitter | 上述核心测试 + `cargo test --locked -p autosar-config-core --features native-tests --test native` + Cppcheck MISRA 检查（见 [generated-c.md](generated-c.md)） |
| `tools/python/` 或 `tests/python/` | `uv run --locked ruff check tools/python/src tests/python && uv run --locked python -B -m unittest discover -s tests/python` |
| `runtime/contracts/` 或交付资产 | `uv run --locked python -m autosar_tooling assets check` |
| `docs/standards/` 条款处置 | `uv run --locked python -m autosar_tooling requirements` |

## 自动范围查询

可通过 `verify --scope changed` 列出当前分支相对 `origin/master` 受影响的检查项：

```sh
uv run --locked python -m autosar_tooling verify --scope changed --base origin/master --list
```

## 快捷入口

根目录 [justfile](../../../justfile) 封装了上述常用命令（如 `just check`、`just test-core`、`just test-ui`、`just test-py`），可直接运行或按需拼接参数。
