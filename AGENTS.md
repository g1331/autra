# Agent 开发指南

极简入口目录（≤ 4 KB）。开工前核对目标分支与工作区并保留用户修改；详细流程见 [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)。

## 结构与入口

- `core/`（Rust 核心）、`src-tauri/`（桌面后端）、`ui/`（React 界面）、`runtime/`（C99 运行时）、`third_party/freertos/`（合入补丁的内核）、`tools/python/src/`（检查／MISRA／进程）、`tests/`、`docs/`（`architecture/`、`development/`、`standards/`、`adr/`）。

```sh
just --list
just preflight
uv run --locked python -X utf8 -m autosar_tooling preflight
cargo test --locked -p autosar-config-core
npm --prefix ui run test && npm --prefix ui run build
uv run --locked python -m autosar_tooling quality --scope all --merge-base origin/master
uv run --locked python -m autosar_tooling requirements
```

## 按任务先读

| 任务 | 先读 |
| --- | --- |
| 所有开发／重构 | [验证、调查与审查](docs/development/testing/verification-and-review.md)（基线对照、调查、证伪、审查） |
| 核心／生成／工作台 | [状态与所有权不变量](docs/architecture/invariants.md) |
| C 源码／模板／emitter | [runtime/AGENTS.md](runtime/AGENTS.md)、[C 规范](docs/development/c-coding-standard.md)、[生成 C 检查](docs/development/testing/generated-c.md) |
| BSW／RTE／OS 规范 | [标准基线](docs/standards/README.md) 及对应模块篇 |
| 独占区与并发 | [运行时架构 · 独占区协议](docs/architecture/runtime.md#独占区协议) |
| CMake 交付／原生／进程 | [原生测试](docs/development/testing/native.md)、[Windows 进程](docs/development/testing/windows-processes.md) |
| 环境／CI／反馈 | [环境](docs/development/environment.md)、[测试说明](docs/development/testing/README.md)、[最小反馈](docs/development/testing/feedback.md) |
| 界面／桌面测试 | [ui/AGENTS.md](ui/AGENTS.md)、[DESIGN.zh-CN.md](DESIGN.zh-CN.md)、[组件规范](docs/architecture/design/components.md)、[桌面测试](docs/development/testing/desktop.md) |
| 资产／官方对照／发行 | [资产](docs/development/assets.md)、[官方对照](docs/development/testing/official.md)、[发行](docs/development/releasing.md) |

## 标准交付流程

1. 确认 Issue 范围与验收标准，按改动区域查阅上表中的二级规范。
2. 从最新目标分支创建主题分支，使用语义前缀（`feat/`、`fix/`、`refactor/`、`perf/`、`docs/`、`ci/`、`chore/`）。
3. 实现改动并补齐测试，运行 `just preflight` 统一验收，核对跳过项并复核差异。
4. 按职责提交，规则文件独立提交。Git 提交与 PR 标题必须使用英文 Conventional Commits（仅 ASCII，禁中文）。提交标题和正文禁写 `Closes #N`、`Fixes #N`、`Resolves #N`，可写 `Refs #N`。
5. 推送分支并创建 PR，正文写明改动、验证结果与 `Closes #N`。

## 核心原则

- **先查成熟做法**：优先采用成熟社区标准；偏离须说明理由。
- **一 Issue 一 PR**：大任务先拆子 Issue，PR 写 `Closes <子 Issue>`、`Refs <父 Issue>`，父 Issue 顶部维护状态表。
- **正常入口**：复用 `just`、`Cargo`、`npm`、`uv`、`CMake + Ninja + CTest` 与 GitHub Issue/PR。
- **原文与实证**：标准结论以固定版次原文为准；验证在正常入口实测，不放宽断言或超时。
- **容量按配置生成**：不由测试样本数硬编码产品上限。
- **聚焦与客观**：避免过度防御与无关重构；UI 变更 PR 须附 Before / After 外部托管对比截图（不入库）。
- **终端输出降噪**：抑制全量测试冗长日志输出，过滤仅保留失败断言或汇总行。
- **摘要压缩后重读源码**：经历长会话摘要或上下文压缩后，编辑前**必须**重新读取当前目标源码文件与 `git diff`。
