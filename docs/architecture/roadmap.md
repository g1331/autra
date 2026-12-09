# 产品与技术路线

本文件汇总 Autra 的阶段里程碑与长期演进方向，具体任务与进度统一在 GitHub Issues 和 Milestones 跟踪。

整体推进遵循 **AUTOSAR 核心能力 > 开放仿真与工作台体验 > 工程链与外置 SDK 契约 > 真车规 MCU 实证** 的优先级：先把 CAN 通信深度、诊断存储、网络管理与多任务地基做实，打通开放标准虚拟总线与零硬件裸机架构探针，再落地无头自动化与外置芯片 SDK 交付契约，最终在真实车规 MCU 开发板上完成物理层端到端取证。

## 五阶段演进路线

| 阶段 | 状态 | 核心交付与重点方向 |
| --- | --- | --- |
| **M1（v0.1.0）** | 已完成 | 统一配置工作台、双通道 CAN / CAN FD 与 DBC 导入导出、10 个核心 BSW 模块、单核 FreeRTOS SC1 调度、零硬件交互式虚拟 ECU 测试台、`.autra` 工程与双通道 OTA（`stable` / `nightly`） |
| **M2（v0.2.0）** | 进行中 | **已合入 `master`**：实用级 UDS 诊断服务（`0x10` / `0x3E` / `0x22` / `0x2E` / `0x27` / `0x31` / `0x19` / `0x14` / `0x85`）、4 页签诊断视图与 5 页签测试台 UDS 控制台、`Dem` 故障事件与 ISO 14229-1 8-bit DTC 状态解析、`NvM` / `Fee` / `Crc` 掉电持久存储（`host-emulated-nv-store` 热重启与冷复位）、无损 DBC 差量对比合入（`#785`）、步进撤销重做（`Ctrl+Z` / `Ctrl+Shift+Z`）、一键 Toolchain Doctor（`#786`）、版本化 Nightly 发布与实时进度 OTA；**收口中**：`CanSM` / `CanNm` 网络管理与 Bus-Off 恢复（`#774`）、`clang-tidy` 豁免基线清零（`#788`） |
| **M3（v0.3.0）** | 规划中 | **量产级 CAN 通信深化、多任务地基、开放虚拟总线与零硬件裸机探针**（暂缓 `LIN`、`IoHwAb` 与重型多通道波形示波器）：OS/并发排雷与 C 研发流提效（`#349`、`#364`、`#559`、`#473`、`#530`、`#829`–`#832`）、通用多任务 SC1 OS（`#198`）与多组件/多实例 RTE（`#212`）；量产级 CAN 通信深化（`#821`）；聚焦式内置测试台＋Linux `SocketCAN` / Windows `python-can` 虚拟总线桥接（`#822`）；`arm-none-eabi-gcc` + `QEMU Cortex-M` / `Renode` 零硬件裸机探针与异步虚拟 `Fls` 抽离（`#823`、`#800`） |
| **M4（v0.4.0）** | 规划中 | **车企工程链、外置芯片 SDK 交付契约与兼容回归**：`autra-cli` 无头校验/生成与结构化报告（`#770`）、`Config-Only / GenData` 纯配置交付（`#771`）、可选导出的 `app/` SWC 单元测试支架（状态型 `Mock_Rte` + 原版 `Unity` + `CTest`，`#828`）、多源外部复杂 ARXML/DBC 兼容回归集与稳定版格式迁移策略（`LIN`、`IoHwAb`、标准 `ODX-D` `#787` 按真实工程需求排期推进） |
| **M5（v1.0.0）** | 规划中 | **真车规 MCU 开发板物理层实证与正式版发布**：在已验通的裸机接缝上接入真实车规 MCU 开发板，完成物理 CAN 收发器、硬件中断抢占、片上 Data Flash 与休眠唤醒电流端到端取证，并完成 Windows / Linux 正式代码签名与稳定版发布 |

## 各阶段核心目标

### M1（v0.1.0，已完成）

- **统一配置工作台**：内置 CP / FO R24-11 规则集与模块定义，支持 ARXML 与 DBC 导入导出、架构全景导航与专家参数树双向同步、差异预览及 `.autra` 工程管理。
- **核心通信、诊断与单核运行时**：交付 10 个核心 BSW 模块、双通道 CAN / CAN FD（最高 64 字节）与跨通道直通 I-PDU 网关、基于定制 FreeRTOS 内核的单核 SC1 调度及 ARTI 追踪。
- **零硬件交互式虚拟 ECU 与交付**：生成标准 `CMakeLists.txt + Ninja + ctest` 离线工程包（目录所有权保护用户 `app/`），工作台内置交互式虚拟 ECU 测试台支持 CAN 信号激励与 UDS 诊断收发；桌面端提供 `stable` / `nightly` 双通道发布与应用内 OTA 更新。

### M2（v0.2.0，进行中）

- **已合入 `master`**：
  - **UDS 诊断与掉电持久存储**：落地完整 UDS 服务族（`0x10` / `0x3E` / `0x22` / `0x2E` / `0x27` / `0x31` / `0x19` / `0x14` / `0x85`）、`Dem` 故障事件管理与 ISO 14229-1 8-bit DTC 状态解析、`NvM` / `Fee` / `Crc` 掉电持久存储链路（`host-emulated-nv-store` 验证热重启与冷复位），以及 4 页签诊断视图与 5 页签测试台 UDS 控制台。
  - **高频工程体验与交付升级**：完成无损 DBC 差量对比合入（`#785`）、工程步进撤销重做（`Ctrl+Z` / `Ctrl+Shift+Z`）、一键 Toolchain Doctor 环境自检与 C99 编译冒烟（`#786`）、版本化 Nightly 发布及带实时进度的应用内 OTA 更新。
- **M2 剩余收口项**：
  - **网络管理与总线恢复**：补齐 `CanSM` / `CanNm` 网络管理状态机与 Bus-Off 恢复闭环（`#774`）。
  - **静态分析基线清零**：实现 `clang-tidy` 豁免基线清零（`#788`）。

### M3（v0.3.0）— 量产级 CAN 通信深化、多任务地基、开放虚拟总线与零硬件裸机探针

本阶段暂缓 `LIN`、`IoHwAb` 与重型多通道波形示波器，集中资源把 CAN 通信核心、多任务运行时、开放总线生态与裸机架构可达性做深做实：

- **OS / 并发排雷与多任务地基 + C 研发流提效**：
  - 先清零既有主机 OS / 并发 / 时序隐患（`#349`、`#364`、`#559`、`#473`、`#530`），收敛构建期资产自动扫描与跨版本工程兼容（`#829` 为 `runtime/` 建立独立 `CMake + Unity + CTest` 纯 C 单测与 `clangd` 零红线导航，以及 `#830`、`#831`、`#832`）。
  - 在清零并发与构建债务后，落地通用多任务 SC1 OS（`#198`）与多组件/多实例 RTE（`#212`）。
- **CAN 通信深度优先于新总线（`#821`）**：
  - `ComSignalGroup` 整帧原子读写、`DataReceivedEvent` 事件触发与 `QueuedReceiverComSpec`（`Rte_Receive` FIFO 队列防止高频覆盖）。
  - `Com` `DIRECT / MIXED` 发送模式、`ComTxIPduUnusedAreasDefault`（可配 `0xFF` 未使用位填 1）、`ComIPduCallout`、`ComTxConfirmation` 联动以及标准 `E2E`（Rolling Counter / CRC 保护）。
  - `Com` Rx Deadline 接收超时监控联动 `Dem` 节点丢失 DTC。
  - `CanIf` Range/Mask 范围过滤、标准 CDD 原始帧直通接口，以及在已有工程内中途增量新增 CAN 通道并导入 DBC。
- **测试台边界与开放标准虚拟总线（`#822`）**：
  - 桌面内置测试台聚焦高频即开即用刚需（报文/信号监控、结构化 UDS 诊断台、OS/NM/DTC 运行状态快照、一键故障注入开关与轻量 `.asc` / JSONL 帧日志重放），不重造重型连续波形示波器与复杂图形化剧本编辑器。
  - 开放标准虚拟总线与脚本桥接：Linux 原生对接 `SocketCAN`（`vcan0` 及物理 USB-CAN `can0`），Windows 提供兼容 `python-can` 的标准帧套接字桥接，无缝联动 `python-can + pytest`、SavvyCAN、Wireshark 及虚实节点对联。
- **M3 尾声零硬件裸机架构探针（`#823` + `#800`）**：
  - 引入 `arm-none-eabi-gcc` 与裸机链接脚本，交叉编译 Cortex-M `.elf` / `.map`（验证零宿主头文件泄漏、32 位对齐与静态 RAM/Flash 占用预算）。
  - 在 CI 中运行 `QEMU Cortex-M` / `Renode` 指令级仿真固件，验证真实 `SysTick` / `PendSV` / NVIC 中断抢占嵌套与 `SchM` 独占区保护。
  - 抽离标准异步虚拟 `Fls` 扇区擦写状态机（`#800`），彻底解除 `bsw/` 层 `Fee` 对宿主文件接缝的依赖，并定型「Autra 开源核 + 外置芯片原厂 SDK / MCAL 目录」编译接缝。
  - **软件探针边界声明**：软件仿真不替代硬件物理证据；物理 CAN 错误帧与硬件 Bus-Off、片上 Data Flash RWW 总线停顿以及收发器引脚休眠唤醒电流留待 M5 实物开发板取证。

### M4（v0.4.0）— 车企工程链、外置芯片 SDK 交付契约与兼容回归

- 基于 M3 裸机探针验通的外置 SDK / MCAL 边界，落地 `autra-cli` 无头校验/生成与结构化报告（`#770`），以及 `Config-Only / GenData` 纯配置交付（`#771`）。
- 提供可选导出的 `app/` 应用层 SWC 单元测试支架（状态型 `Mock_Rte` + 原版 `Unity` + `CTest`，`#828`）。
- 建立多源外部复杂 ARXML / DBC 兼容回归集与面向稳定版的格式迁移策略；`LIN`、`IoHwAb` 与标准 `ODX-D` 导出（`#787`）按真实工程需求排期推进。

### M5（v1.0.0）— 真车规 MCU 开发板物理层实证与正式版发布

- 在已验通的裸机接缝上接入真实车规 MCU 开发板，完成物理 CAN 收发器、硬件中断抢占、片上 Data Flash 与休眠唤醒电流端到端取证。
- 补齐 Windows / Linux 正式代码签名与跨平台稳定版发布。

## 平台与合规边界

- **平台支持范围**：当前聚焦 **Windows 与 Linux 双平台**（原生主机目标、离线 CMake 工程交付与桌面工作台），**暂不支持 macOS**。
- **MISRA 与合规边界**：PR CI 中的单树 Cppcheck MISRA 0 未豁免告警（[ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)）仅作为工程静态门禁，**不等同于 MISRA C:2012 全部 221 项官方认证级符合性宣称**（[ADR 0008](../adr/0008-misra-baseline-and-no-deviation.md)）。
- **主机验证边界**：当前主机验证证据适用于受控 Windows / Linux 虚拟 ECU 与数据通路验证，不直接等同于真实 MCU 硬实时、功能安全或官方符合性认证。
- 架构不变量见 [架构总览](README.md) 与 [主线交付说明](mainline.md)，产品范围见 [PRODUCT.zh-CN.md](../../PRODUCT.zh-CN.md)。
