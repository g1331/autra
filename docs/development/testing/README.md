# 测试与 CI 体系

测试策略按反馈速度分层：PR 运行按路径分流的高速 Linux 并行门禁与窄触发 Windows 原生 C 冒烟门禁，`master` 合入后运行全分片跨平台原生测试与桌面端到端验收，重型验证放入每日定时构建（[ADR 0034](../../adr/0034-engineering-simplification-and-fast-ci.md)）。

## CI 分层总览

| 触发时机 | Workflow | 覆盖范围 |
| --- | --- | --- |
| Pull Request | `checks.yml` | 按改动路径并行启动 Linux 作业（`lint`、`python`、`rust-core`、`ui`、`desktop-linux`、`c-analysis-linux`、`c-native-linux` 4 分片），并在触及 C 运行时／主机层／生成模板／原生测试或构建入口（`c_native_windows`）时附加 `ccache` 加速的 `native-windows`（仅 `integration` 冒烟分片）；统一汇聚为 `CI required` |
| `master` 推送 | `checks.yml`（调用 `desktop.yml`） | 开启 `cancel-in-progress: true`，运行完整 4 分片 Windows 原生测试（`native-windows`：`protocol`/`projects`/`integration`/`rest`）、双平台原生 OS 套件（`native-os`）、Windows 桌面构建与测试（`desktop-windows`）以及双平台桌面端到端场景（`desktop-scenarios`） |
| 每日 Nightly / 手动 | `extended.yml`（调用 `acceptance.yml`）／`test-coverage.yml` | 次要 Python／macOS 矩阵、双平台四样本全量离线 CMake 接收验证（`receiver`）、Bounded Fuzzing（`fuzz`）、`official-oracles` 官方档案对照，以及 Linux 覆盖率采集与 GitHub Pages 发布 |

## 常用本地测试入口

```sh
# Rust 核心单元与集成测试
cargo test --locked -p autosar-config-core

# Rust 原生 C99 / 虚拟 ECU 集成测试（需 gcc + cmake + ninja）
cargo test --locked -p autosar-config-core --features native-tests --test native

# C99 BSW 单元测试（需 C 编译器 + CMake + Ninja）
just test-c

# 桌面后端测试与 IPC 绑定校验
cargo test --locked --profile dev -p autosar-config-desktop
npm --prefix ui run ipc:check

# 前端单元与类型检查
npm --prefix ui run test && npm --prefix ui run build

# Python 工具与进程测试（自动包含 tests/python/process）
uv run --locked python -B -m unittest discover -s tests/python
```

也可通过根目录 [justfile](../../../justfile) 运行对应快捷命令（`just --list`）。

## 专题说明

- [最小有效反馈](feedback.md)：按改动路径选择最小验证集合。
- [生成 C 的静态检查](generated-c.md)：Cppcheck 2.21.0 MISRA 行内豁免、单树 0 告警与 SARIF 输出。
- [纯 C BSW 单元测试](native.md#纯-c-bsw-单元测试)：Unity、CTest、clangd 跳转及断点调试，Linux GCC／Clang 和 Windows MinGW-w64 作业纳入 `CI required`。
- [进程与原生行为](native.md)：CMake + Ninja + CTest 交付验证、OS 原生测试与进程监督。
- [桌面场景](desktop.md)：Tauri 桌面应用端到端验收。
- [官方对照](official.md)：`official-oracles` 特性与官方 AUTOSAR 档案核验。
- [覆盖率](coverage.md) / [模糊测试](fuzzing.md) / [Windows 进程](windows-processes.md) / [验证与独立审查](verification-and-review.md)。
