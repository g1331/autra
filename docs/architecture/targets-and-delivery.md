# 目标、工具链与交付

本篇属于[架构](README.md)，按 [ADR 0022](../adr/0022-reference-ecu-before-mcu.md) 先完善主机工程与仿真能力，再接入真实 MCU；主机结果不外推至 MCU 或认证结论。

## 目标与工具链边界

- **受控主机目标**：`windows-x64-controlled-v1`（MinGW-w64 GCC，PE/TLS）与 `linux-x64-controlled-v1`（GCC/Clang，ELF/pthread）；原生工具从 `PATH` 自动发现（可环境变量覆盖），错误宿主或工具缺失明确失败。
- **内核与工具链**：FreeRTOS V11.3.1（MIT，补丁已合入 `third_party/freertos/`，零 `git apply`）；Rust 由 `rust-toolchain.toml` 固定；C 分析采用 Cppcheck 2.21.0 `--addon=misra --inline-suppr` 单树 0 未豁免告警（[generated-c.md](../development/testing/generated-c.md)）。
- **零硬件裸机架构探针（CI 门禁）**：Linux CI 独立作业 `baremetal-probe-linux` 使用真实 `arm-none-eabi-gcc`（Cortex-M4/M7）交叉编译全部 30 个 BSW（含 `OsekNm`）、8 个 MCAL 与实时导出的 `standard-ecu` Config-Only `GenData`，机械门禁零 POSIX/Win32 宿主机头泄漏与静态 Flash/RAM 预算基线（`tests/baremetal/cortex-m/budget.json` 与 `budget_s32k144.json` 的 `requiredModules` 均为 38 个 BSW/MCAL + `autra_gendata`，共 39 项；不含宿主 OS），并在 QEMU `mps2-an386` 上实测真实 `SysTick`/`PendSV`、NVIC/`BASEPRI` ISR2 抢占 Task、`SchM` 嵌套独占区保护及 MSP/PSP 栈边界（详见[裸机 Cortex-M 交叉编译预算与 QEMU 中断抢占探针](../development/baremetal-probe-and-budget.md)）。
- **未验证边界**：macOS 原生构建/IPC、网络隔离安装包验收及物理 MCU 开发板（迎板参考 `FRDM-A-S32K144`）均未验证；裸机软件探针不宣称物理开发板支持，物理 CAN 错误帧/硬件 Bus-Off、片上 Data Flash RWW 总线停顿与收发器休眠电流留待 M5 实物板卡取证；CP 与 AP 模型不混用。

## 双交付形态（Standalone vs Config-Only）

工程与 `autra-cli` / 桌面端共享同一交付流水线，支持两种模式（工程清单 `delivery.mode` 可选声明默认模式，缺省向后兼容 `standalone-virtual-ecu`）：

- **`standalone-virtual-ecu`（默认）**：生成完整独立主机虚拟 ECU 工程，包含标准配置与 RTE/SchM 层、`bsw/`、`mcal/`、`os/`、`common/`、`kernel/`（FreeRTOS）、`integration/` 主机胶水、`app/` 用户应用快照、`target.json`、`.clangd` 与可构建/运行 `ecu_probe` 的 `CMakeLists.txt`；要求已初始化本地应用源码（`applicationInitialized`）。
- **`config-only`（纯 `GenData` 配置层）**：面向外部芯片 SDK / IAR / GreenHills / 第三方 BSW 工程集成，仅输出目标中立的标准 AUTOSAR 配置与接口层：
  - `generated/include/`（`{Module}_Cfg.h`、`ComStack_Cfg.h`、`Os_Cfg.h`、`Os_Counter.h`、`Os_Service.h`、`Rte*.h`、`SchM_*.h`、`{Mip}_MemMap.h`）
  - `generated/src/`（`{Module}_PBcfg.c`、目标中立 `Rte.c` 与 `SchM_Main.c`）
  - `generated/descriptions/Os_Arti.arxml`、`generated/templates/<Swc>.c`
  - `meta/contract.json`、`meta/integration.json`（含 `deliveryMode: "config-only"`）、`meta/gendata-manifest.json`（`autosar-gendata-manifest-v1`）及可选 `meta/handoff.json` + `inputs/`
  - 轻量 `CMakeLists.txt` 与可独立复用的 `autra_gendata.cmake`（支持外部工程 `add_subdirectory(...)` 或 `include(autra_gendata.cmake)` 绑定 `AUTRA_EXTERNAL_SDK_DIR` / `AUTRA_EXTERNAL_SDK_INCLUDE_DIRS` / `AUTRA_BSW_INCLUDE_DIRS`，直接链接 `autra_gendata_headers` / `autra_gendata` 并导出 `compile_commands.json`；详见[外置芯片 SDK 与 Config-Only 编译接缝指南](../development/external-sdk-and-config-only-seam.md)）与 `README.md`
  - **严格排除**：`kernel/`、FreeRTOS、`integration/`、`bsw/`、`mcal/`、`os/`、`common/`、`app/`、`target.json`、`.clangd` 以及 `Ecu_Config.{c,h}`、`Ecu_RuntimeConfig.c`、`Ecu_HostFramePolicy.h`、`Fls_HostStore*`、`Ecu_HostBusSM*` 等任何主机仿真胶水；所有标准模块配置产物零反向依赖主机仿真头，允许在未初始化本地 `app/<SWC>.c` 时直接生成，且不支持主机 preflight / build / verify。

## 交付、离线接收与格式版本表

`standalone-virtual-ecu` 交付包自带 `CMakeLists.txt`（导出 `compile_commands.json` 与 `ecu_probe` CTest）与按目录所有权分层的源码（详见[主线收敛](mainline.md)）；接收方仅需 C 编译器 + CMake + Ninja（零 Python/Git/Rust/Node），禁止源内构建或写入符号链接目录。重生成或在同一目录切换 `standalone-virtual-ecu` ↔ `config-only` 时刷新受控目录并清理旧模式的托管层、保留用户 `app/`、`.git/`、IDE 与构建目录，失败时回滚。格式演进、兼容与显式迁移规则见 [ADR 0035](../adr/0035-format-compatibility-and-migration-contract.md) 与[升级与迁移指南](../development/migration-and-compatibility.md)，不兼容变更须分配新版本号：

| 格式 / 载体 | 版本 |
| --- | --- |
| `autosar-workbench-handoff`（`meta/handoff.json`） | v5 |
| `autosar-ecu-integration`（`meta/integration.json`） | v4（`formatVersion=4`） |
| `autosar-gendata-manifest`（`meta/gendata-manifest.json`） | v1 |
| `autosar-component-contract`（`contract.json` / `meta/contract.json`） | v2 |
| `autosar-build-target`（`target.json`） | v4 |
| `autosar-ecu-test-inputs`（`meta/verification-inputs.json`） | v2 |
| 受管构建目录标记（`.autra-build.json`） | `formatVersion=1`（`tool="autra"`） |
| 工程清单（`workbench-project.json` / `.autra`） | 写 2，读 1（无 `layers`）／2（保留 v2 未知顶层扩展字段） |
| 校验与检视报告（`autra-validation-report-v1` / `autra-project-inspect-v1`） | `formatVersion=1`（SARIF `2.1.0`） |
| ODX-D 诊断数据库导出（`.odx-d`） | ISO 22901-1 `ODX 2.2.0` |
| 扩展目录（`catalog.json`） / 主线 profile & targets | 1 / v1 |
| 主机批处理协议（`HostBatchV2` / `HostBatchV3`） | v2、v3 |

## HostBatch V2 / V3 协议与包身份

- **握手与帧格式**（[ADR 0028](../adr/archive/0028-r11-communication-contract.md)）：启动发布 `READY HostBatchV2|V3`，客户端须先发送 `PROTOCOL HostBatchV2|V3` 并收到 `PROTOCOL_OK` 方可 `BEGIN <epoch>`。帧格式为 `RX <channel> <STANDARD|EXTENDED> <fd> <id> <length> <hex_or_->`（支持 Classical 0–8B 与 FD 0–64B），`OUT` 输出 `epoch/sequence/ticket/pdu` 及完整线帧字段。
- **V3 扩展**：配置 CAN 通道的目标发布 `READY HostBatchV3`（兼容 V2 会话），额外支持 `COMM <ComMChannelId> FULL|NO`、`MODE <CanControllerId> BUS_OFF|BUS_OFF_HOLD|BUS_OFF_CLEAR`，并在 `COMMIT_OK` 前发布各通道 `NM_STATE ...` 行。
- **拒绝策略**：未握手、旧格式或仅篡改版本字符串但结构/签名不符的工程与交付包在打开或读取前明确拒绝。
