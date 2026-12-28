# 贡献指南

本指南说明 Autra 的日常开发、分支与提交规范、本地验证、PR 评审与文档约定。

## 1. 环境准备

项目支持零环境变量上手，详细依赖见 [开发环境](docs/development/environment.md)。准备就绪后执行：

```sh
npm ci --prefix ui
uv sync --locked
just --list
```

## 2. Issue、分支与提交规范

- **一 Issue 一 PR**：每个子任务由单个 PR 关闭。涉及多 PR 的主题先建父 Issue 并在顶部维护状态表，逐项拆分独立子 Issue；PR 正文写 `Closes #<子 Issue>` 与 `Refs #<父 Issue>`。
- **分支命名**：使用语义化前缀（`feat/`、`fix/`、`refactor/`、`perf/`、`docs/`、`ci/`、`chore/`），不用代理工具名作分支前缀。
- **Conventional Commits**：提交标题遵循 `<type>[(<scope>)]: <description>`（`feat`/`fix`/`docs`/`test`/`refactor`/`perf`/`build`/`ci`/`chore`）。`<description>` 与 PR 标题统一使用简洁英文；PR 正文与 Issue 可使用中文。提交信息中不写 `Closes #N`，关闭关键字统一放在 PR 正文。
- **规则文件独立提交**：修改 `AGENTS.md` 或 `CONTRIBUTING.zh-CN.md` 时单独成一次提交，并在 PR 正文列出。

## 3. 检查改动

交付前运行 `just preflight`。它从当前分支与 `origin/master` 的共同祖先开始，合并已提交、已暂存、未暂存和未忽略的未跟踪改动，始终检查仓库质量，并按 CI 规则选择专项检查。

- 用 `just preflight --dry-run` 查看计划。目标分支不同时可用 `just preflight origin/main --dry-run`。
- 界面视觉改动可加 `--with-ui-review`。检查结束后核对 `[SKIP]` 提示，缺少工具时补装后重跑。
- 未安装 just 时运行 `uv run --locked python -X utf8 -m autosar_tooling preflight`，可用 `--base` 指定基线。
- Python 单元测试限定为顶层测试，C 单元测试使用 CTest。进程、原生集成与桌面测试按改动另行运行。

按需单独复核各项检查（详见 [最小有效反馈](docs/development/testing/feedback.md)）：

| 范围 | 命令 |
| --- | --- |
| Rust 核心 | `cargo test --locked -p autosar-config-core && cargo clippy --locked -p autosar-config-core --all-targets -- -D warnings` |
| 桌面后端与 IPC | `cargo test --locked --profile dev -p autosar-config-desktop && npm --prefix ui run ipc:check` |
| 前端 UI | `npm --prefix ui run test && npm --prefix ui run build` |
| 原生 C / ECU | `cargo test --locked -p autosar-config-core --features native-tests --test native` |
| C 静态检查（MISRA） | 见 [生成 C 静态检查](docs/development/testing/generated-c.md)（单树 Cppcheck 2.21.0 + 行内 `cppcheck-suppress`） |
| Python 工具 | `uv run --locked ruff check tools/python/src tests/python && uv run --locked python -B -m unittest discover -s tests/python` |
| 质量与条款 | `uv run --locked python -m autosar_tooling quality --scope all --merge-base origin/master`、`requirements` |

### 关键领域要求

- **C99 与运行时**：遵循 [C 编码规范](docs/development/c-coding-standard.md)；所有合理 MISRA 偏离通过源码行内 `/* cppcheck-suppress ... */` 声明；交付包统一使用 `CMakeLists.txt + Ninja + ctest`，并保持 `app/` 用户目录所有权隔离。
- **双语消息边界（`core/src/messages.json`）**：仅用户可见的界面文案、操作反馈与配置校验／修复提示进入双语 `core/src/messages.json`。内部逻辑错误与底层系统错误直接传播原始错误，不新增冗余双语键。
- **交付资产**：Cargo 从受控运行时目录发现交付文件。目录规则和 FreeRTOS 固定身份检查见[交付资产](docs/development/assets.md)。
- **仓库文本与清单卫生**：严禁在跟踪文件或提交信息中写入本机个人绝对路径（如 `/home/<user>/...`、`C:\Users\<user>\...` 及本地工作区私有目录）或内部协作工具会话标识，由 `autosar_tooling quality` 自动拦截；不得入库未被任何构建、校验或运行时代码消费的自引用 JSON 清单文件。
- **桌面后端锁序约定（`src-tauri/`）**：桌面端状态访问需要同时获取多把锁时，统一遵循固定的锁获取顺序，禁止反向加锁或跨异步等待点持锁，避免并发命令调用触发死锁。

## 4. Pull Request 规范

- PR 正文简明交代：问题背景、核心改动、实测验证命令与结果、关联 Issue（`Closes #N` / `Refs #M`）。
- **UI 变更附 Before / After 截图**：任何涉及界面布局、交互或视觉变更的 PR 必须在正文附上改动前（Before）与改动后（After）的对比截图表（`| Before | After |`），截图按 [UI 指南第 4 条](ui/AGENTS.md) 使用 GitHub 原生附件上传，**不得提交进仓库源码树**。
- 评审以实质影响功能、契约、安全或兼容性的 P0–P2 问题为阻断依据，保持客观简洁。

## 5. 文档与发布

- **目录收口**：活跃文档统一放在 `docs/architecture/`、`docs/development/`、`docs/standards/`、`docs/adr/`（另有 `docs/official/` 存放本地官方档案入口、`docs/images/` 存放 README 实机截图）。仅对外根目录文档 `README` 与 `SECURITY` 保持中英双语。
- **写作风格**：采用短段落、列表／表格与正向表达，写清楚当前事实与用法；不堆砌历史事故流水账（文档长度上限由 `autosar_tooling quality` 自动拦截）。
- **双通道发行与许可**：`stable`（`v*` 标签）与 `nightly`（滚动预发布）流程见 [发行说明](docs/development/releasing.md)；开源许可与第三方声明见 [许可说明](docs/development/licensing.md)。
