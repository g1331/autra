# 测试与 CI 体系

测试按反馈速度三层分流（[ADR 0034](../../adr/0034-engineering-simplification-and-fast-ci.md)）；常用本地入口见根目录 [justfile](../../../justfile)（`just --list`）。

## CI 分层总览

| 时机 | Workflow | 覆盖范围 |
| --- | --- | --- |
| PR | `checks.yml` | 按改动路径并行启动 Linux 作业（`lint`、`python`、`rust-core`、`ui`、`desktop-linux`、`linux-it-export` 共享导出、`c-analysis-linux` 两组并行、`c-native-linux` 4 分片）与 Windows 作业（`core-windows`、`python-windows`、`desktop-windows`）；触及 C 链时附加 `ccache` 加速的 3 分片 `native-windows`（`integration-generated`、`integration-os-nm-uds`、`integration-rest`），汇总为 `CI required` |
| PR | `pr-title.yml`（Pull request title） | 打开、编辑、同步、重新打开或从草稿转为待审时运行 `Check PR title`，单独编辑标题或正文不会触发重型构建 |
| `master` push | `checks.yml` / `desktop.yml` | 开启 `cancel-in-progress: true`，运行完整 6 分片 `native-windows`、双平台 `native-os`、`core-windows`、`python-windows`、`desktop-windows` 与双平台 `desktop-scenarios` |
| 每日 / 手动 | `extended.yml` / `acceptance.yml` / `test-coverage.yml` | Linux／Windows 扩展 Python 与 UI 矩阵、双平台四样本零 Python 离线 `receiver`、Bounded Fuzzing、官方档案对照与覆盖率报告发布 |

`master` 分支保护应将 `CI required` 和 `Check PR title` 同时列为必需状态检查。

## 专题说明

- [最小有效反馈](feedback.md)：按改动路径选择最小验证集合
- [生成 C 的静态检查](generated-c.md)：Cppcheck 2.21.0 MISRA 行内豁免、单树 0 告警与 `clang-tidy`
- [纯 C BSW 单元测试](native.md#纯-c-bsw-单元测试) / [进程与原生行为](native.md)：Unity、CTest、clangd 与离线 CMake 交付边界
- [Windows 进程](windows-processes.md)：Job Object 成员取证、`conhost.exe` 收尾与按需崩溃转储
- [覆盖率](coverage.md) / [模糊测试](fuzzing.md) / [桌面场景](desktop.md) / [官方对照](official.md) / [验证、调查与审查](verification-and-review.md)
