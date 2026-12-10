# 目标、工具链与交付

本篇属于[架构](README.md)，按 [ADR 0022](../adr/0022-reference-ecu-before-mcu.md) 先完善主机工程与仿真能力，再接入真实 MCU；主机结果不外推至 MCU 或认证结论。

## 目标与工具链边界

- **受控主机目标**：`windows-x64-controlled-v1`（MinGW-w64 GCC，PE/TLS）与 `linux-x64-controlled-v1`（GCC/Clang，ELF/pthread）；原生工具从 `PATH` 自动发现（可环境变量覆盖），错误宿主或工具缺失明确失败。
- **内核与工具链**：FreeRTOS V11.3.1（MIT，补丁已合入 `third_party/freertos/`，零 `git apply`）；Rust 由 `rust-toolchain.toml` 固定；C 分析采用 Cppcheck 2.21.0 `--addon=misra --inline-suppr` 单树 0 未豁免告警（[generated-c.md](../development/testing/generated-c.md)）。
- **未验证边界**：macOS 原生构建/IPC、网络隔离安装包验收及首个硬件候选 FRDM-A-S32K344 均未验证；CP 与 AP 模型不混用。

## 交付、离线接收与格式版本表

交付包自带 `CMakeLists.txt`（导出 `compile_commands.json` 与 `ecu_probe` CTest）与按目录所有权分层的源码（详见[主线收敛](mainline.md)）；接收方仅需 C 编译器 + CMake + Ninja（零 Python/Git/Rust/Node），禁止源内构建或写入符号链接目录。重生成刷新受控目录、保留 `app/` 与 `.gitignore`，失败时回滚。格式发生不兼容变更须分配新版本号：

| 格式 / 载体 | 版本 |
| --- | --- |
| `autosar-workbench-handoff`（`meta/handoff.json`） | v5 |
| `autosar-ecu-integration`（`meta/integration.json`） | v4（`formatVersion=4`） |
| `autosar-component-contract`（`contract.json` / `meta/contract.json`） | v2 |
| `autosar-build-target`（`target.json`） | v4 |
| `autosar-ecu-test-inputs`（`meta/verification-inputs.json`） | v2 |
| 工程清单（`workbench-project.json` / `.autra`） | 写 2，读 1／2（保留 v2 未知顶层扩展字段） |
| 扩展目录（`catalog.json`） / 主线 profile & targets | 1 / v1 |
| 主机批处理协议（`HostBatchV2` / `HostBatchV3`） | v2、v3 |

## HostBatch V2 / V3 协议与包身份

- **握手与帧格式**（[ADR 0028](../adr/archive/0028-r11-communication-contract.md)）：启动发布 `READY HostBatchV2|V3`，客户端须先发送 `PROTOCOL HostBatchV2|V3` 并收到 `PROTOCOL_OK` 方可 `BEGIN <epoch>`。帧格式为 `RX <channel> <STANDARD|EXTENDED> <fd> <id> <length> <hex_or_->`（支持 Classical 0–8B 与 FD 0–64B），`OUT` 输出 `epoch/sequence/ticket/pdu` 及完整线帧字段。
- **V3 扩展**：配置 CAN 通道的目标发布 `READY HostBatchV3`（兼容 V2 会话），额外支持 `COMM <ComMChannelId> FULL|NO`、`MODE <CanControllerId> BUS_OFF|BUS_OFF_HOLD|BUS_OFF_CLEAR`，并在 `COMMIT_OK` 前发布各通道 `NM_STATE ...` 行。
- **拒绝策略**：未握手、旧格式或仅篡改版本字符串但结构/签名不符的工程与交付包在打开或读取前明确拒绝。
