# 产品与技术路线

本文件汇总 Autra 的阶段里程碑与长期演进方向，具体任务与进度统一在 GitHub Issues 和 Milestones 跟踪。

整体推进遵循 **AUTOSAR 核心能力 > 工作台装配与开放仿真 > 外设栈、工程链与外置 SDK 契约 > 真车规 MCU 实证** 的优先级：先将多任务地基、量产全血 CAN / 诊断能力与图形化 SWC / 网关装配做实，再补齐车身 LIN、看门狗、标准系统与 I/O 外设栈（覆盖约 30 个主流单/双核车规 MCU 黄金模块），打通开放虚拟总线、无头 CLI 工程链与裸机仿真门禁，最终在真实车规 MCU 开发板上完成全模块物理层端到端取证。

## 五阶段演进路线

| 阶段 | 状态 | 核心交付与重点方向 |
| --- | --- | --- |
| **M1（v0.1.0）** | 已完成 | 统一配置工作台、双通道 CAN / CAN FD 与 DBC 导入导出、10 个核心 BSW 模块、单核 FreeRTOS SC1 调度、零硬件交互式虚拟 ECU 测试台、`.autra` 工程与双通道 OTA（`stable` / `nightly`） |
| **M2（v0.2.0）** | 已完成（主干已合入，待封板发版） | 实用级 UDS 诊断服务族（`0x10` / `0x3E` / `0x22` / `0x2E` / `0x27` / `0x31` / `0x19` / `0x14` / `0x85`）、4 页签诊断视图与 5 页签测试台 UDS 控制台、`Dem` 故障事件与 ISO 14229-1 8-bit DTC 状态解析；硬件无关双 Bank `Fee` + 标准异步虚拟 NOR `Fls` + `NvM` / `Crc` 掉电持久存储与 `runtime/mcal/` 分层（`#800`）；`CanSM` / `CanNm` / `Nm` 网络管理与 L1/L2 Bus-Off 恢复（`#774`，累计交付 **19 个 BSW / MCAL 模块 + RTE**）；无损 DBC 差量对比合入（`#785`）、步进撤销重做、Toolchain Doctor（`#786`）、版本化 Nightly 与实时进度 OTA；现代 IDE 四档色阶壳层、全局缩放、克制动效、标签拖拽与状态栏通知中心（`#824` / `#825` / `#826` / `#853` / `#855` / `#857`）；`clang-tidy` 存量基线清零（`#788`）、纯 C `Unity` 单测与全目录 `clangd` 编译数据库（`#829` / `#830` / `#831` / `#849` / `#858`） |
| **M3（v0.3.0）** | 规划中 | **多任务地基、量产全血 CAN / 诊断深化与图形化组件装配**：清零主机并发与时序隐患（`#349`、`#364`、`#559`、`#473`、`#530`），落地通用多任务抢占 SC1 OS（`#198`）、多组件/多实例事件触发 RTE（`#212`）与 C 分区/单一状态事实源治理（`#865`、`#868`、`#869`）；量产全血 CAN 通信深化与早期裁剪项解锁（`#821`）；量产诊断深化与 Bootloader 交接（`#871`）；原位 SWS 条款核销补账（`#868`）；工作台图形化多 SWC 端口连线与网关映射装配（`#872`） |
| **M4（v0.4.0）** | 规划中 | **LIN / 看门狗 / I/O 外设栈、开放虚拟总线、CLI 工程链与裸机 SDK 契约**：补齐 `LinIf` / `LinSM` / `LinTrcv` / `Lin`、标准 `EcuM`、`WdgM` / `WdgIf`、`CanTrcv`、`IoHwAb` 及 `Dio` / `Adc` / `Pwm` / `Wdg` 虚拟桩与外置 MCAL 接缝（`#873`，核心模块集扩展至约 30 个车规 MCU 黄金模块）；Linux `SocketCAN` / Windows `python-can` 实时流式虚拟总线桥与轻量故障开关台（`#822`）；`autra-cli` 无头校验/生成（`#770`）、`Config-Only / GenData`（`#771`）、`app/` SWC 单测支架（`#828`）、`ODX-D` 导出（`#787`）、外置芯片 SDK / MCAL 导入校验向导、多源 ARXML/DBC 兼容回归与 `arm-none-eabi-gcc` + `QEMU Cortex-M` / `Renode` 裸机门禁（`#823`、`#64`） |
| **M5（v1.0.0）** | 规划中 | **真车规 MCU 全模块物理层实证与正式分发**：在已验通的裸机与外置芯片 SDK 接缝上，将约 30 个黄金模块工程烧录至真实车规 MCU 开发板，完成物理 CAN / LIN 收发器、硬件级 Bus-Off 恢复、片上 Data Flash 擦写、硬件看门狗复位、低功耗休眠唤醒电流与硬实时中断端到端取证（`#170`、`#200`、`#202`）；完成 Windows / Linux 正式代码签名、Windows 11 原生窗口体验打磨与 `v1.0.0` 正式版发布（`#67`、`#69`） |

## 各阶段核心目标

### M1（v0.1.0，已完成）

- **统一配置工作台**：内置 CP / FO R24-11 规则集与模块定义，支持 ARXML 与 DBC 导入导出、架构全景导航与专家参数树双向同步、差异预览及 `.autra` 工程管理。
- **核心通信、诊断与单核运行时**：交付 10 个核心 BSW 模块、双通道 CAN / CAN FD（最高 64 字节）与跨通道直通 I-PDU 网关、基于定制 FreeRTOS 内核的单核 SC1 调度及 ARTI 追踪。
- **零硬件交互式虚拟 ECU 与交付**：生成标准 `CMakeLists.txt + Ninja + ctest` 离线工程包（目录所有权保护用户 `app/`），工作台内置交互式虚拟 ECU 测试台支持 CAN 信号激励与 UDS 诊断收发；桌面端提供 `stable` / `nightly` 双通道发布与应用内 OTA 更新。

### M2（v0.2.0，已完成，主干已合入，待封板发版）

- **UDS 诊断与掉电持久存储**：落地完整 UDS 服务族（`0x10` / `0x3E` / `0x22` / `0x2E` / `0x27` / `0x31` / `0x19` / `0x14` / `0x85`）、`Dem` 故障事件管理与 ISO 14229-1 8-bit DTC 状态解析，以及 4 页签诊断视图与 5 页签测试台 UDS 控制台；交付硬件无关双 Bank `Fee` + 标准异步虚拟 NOR `Fls` + `NvM` / `Crc` 掉电持久存储链路与 `runtime/mcal/` 分层（`#800`，`host-emulated-nv-store` 验证热重启与冷复位）。
- **网络管理与总线恢复**：补齐 `CanSM` / `CanNm` / `Nm` 网络管理状态机与 L1/L2 Bus-Off 恢复闭环（`#774`），累计交付 **19 个 BSW / MCAL 模块 + RTE**。
- **现代 IDE 壳层与高频工程体验**：落地四档色阶壳层、全局缩放、克制动效、标签拖拽与状态栏通知中心（`#824` / `#825` / `#826` / `#853` / `#855` / `#857`）；完成无损 DBC 差量对比合入（`#785`）、工程步进撤销重做（`Ctrl+Z` / `Ctrl+Shift+Z`）、一键 Toolchain Doctor 环境自检与 C99 编译冒烟（`#786`）、版本化 Nightly 发布及带实时进度的应用内 OTA 更新。
- **C 研发流与静态分析基线**：实现 `clang-tidy` 存量基线清零（`#788`）；建立 `runtime/` 独立 `CMake + Unity + CTest` 纯 C 单测、全目录 `clangd` 编译数据库与跨平台 Windows / Linux 工程验证收口（`#829` / `#830` / `#831` / `#849` / `#858`）。

### M3（v0.3.0）— 多任务地基、量产全血 CAN / 诊断深化与图形化组件装配

- **OS / 并发排雷与多任务底座**：
  - 清零既有主机并发与时序隐患（`#349`、`#364`、`#559`、`#473`、`#530`），落地通用多任务抢占 SC1 OS（`#198`）与多组件/多实例事件触发 RTE（`#212`）。
  - 推进 C 分区骨架与单一状态事实源治理（`#865`、`#868`、`#869`）。
- **量产全血 CAN 通信深化与早期裁剪项解锁（`#821`）**：
  - 解锁早期在 `docs/standards/` 中列为“当前支持配置之外”的实车高频能力：`Com` `BOOLEAN` / `FLOAT32` / `UINT8_N` 信号类型、`ComSignalGroup` 整帧原子读写、`DataReceivedEvent` + `QueuedReceiverComSpec` FIFO 队列接收、`DIRECT / MIXED` 发送模式与 `MDT` 最小发送间隔、`ComTxIPduUnusedAreasDefault`（可配 `0xFF` 填 1）、`ComIPduCallout` / `ComTxConfirmation` 与标准 `E2E`（Profile 1/2/5 Rolling Counter + CRC）、Rx Deadline 超时监控联动 `Dem` DTC。
  - 解锁 `CanTp` `0x7DF` 功能寻址广播接收与多帧流控 `BS > 0`；解锁 `CanIfTxBuffer` 发送软件缓冲、Range/Mask 范围过滤与标准 CDD 原始帧直通接口。
  - 收敛工程内「导入 / 更新 DBC」统一流，支持工程中途增量新增第 N 路 CAN 通道并导入对应 DBC。
- **量产诊断深化与 Bootloader 交接（`#871`）**：
  - 落地 `Dem` 冻结帧环境快照（`0x19 04`）与故障老化（Aging）、UDS `0x28`（`CommunicationControl` 联动启停收发）、`0x10 02 / 0x11` 编程会话重启交接契约，以及 `CanTp` 主动 UDS Client 动态寻址分包收发。
- **原位 SWS 条款核销补账（`#868`）**：
  - 基于测试原位追踪机制补齐 `CanSM`、`CanNm`、`Nm`、`Dem`、`NvM`、`Fee`、`Crc`、`Fls` 等模块的标准条款核销与 `core/resources/requirements/SWS_*.json` 门禁。
- **工作台图形化组件与网关装配（`#872`）**：
  - 主舞台可视化多 SWC 端口连线装配、Runnable 任务/事件绑定与跨通道报文/信号网关映射（100% 落为确定性 ARXML 并接入步进 Undo/Redo）。

### M4（v0.4.0）— LIN / 看门狗 / I/O 外设栈、开放虚拟总线、CLI 工程链与裸机 SDK 契约

- **车身 LIN + 看门狗 + 标准系统与 I/O 外设栈（`#873`，将核心模块集扩展至约 30 个主流单/双核车规 MCU 黄金模块）**：
  - `LinIf + LinSM + LinTrcv + Lin` 协议栈与 LDF 导入/调度表可视化配置。
  - 标准 `EcuM`（替换宿主 `Ecu_Target` 轻量替身）、`WdgM + WdgIf` 看门狗监督栈、`CanTrcv` 收发器状态机。
  - `IoHwAb` 与 `Dio` / `Adc` / `Pwm` / `Wdg` 标准虚拟桩及外置芯片 MCAL 接缝。
- **开放虚拟总线桥接与轻量故障开关台（`#822`）**：
  - 在保留确定性回合制的同时提供实时流式仿真桥，Linux 原生对接 `SocketCAN`（`vcan0` / `can0`），Windows 提供兼容 `python-can` 的标准帧桥接，无缝联动 `python-can + pytest`、SavvyCAN、Wireshark 及虚实节点对联。
  - 内置轻量状态快照、一键故障注入开关与 `.asc` / JSONL 帧日志重放（不重造重型连续模拟波形示波器）。
- **无头 CLI、外置芯片 SDK 导入向导与裸机仿真门禁（`#770`、`#771`、`#823`、`#828`、`#787`、`#64`）**：
  - 落地 `autra-cli` 无头校验/生成与 HTML / JSON / SARIF 报告（`#770`）、`Config-Only / GenData` 纯配置交付（`#771`）、可选导出的 `app/` SWC 单测支架（状态型 `Mock_Rte` + 原版 `Unity` + `CTest`，`#828`）、标准 `ODX-D` 诊断数据库导出（`#787`），以及多源外部复杂 ARXML / DBC 兼容回归集与面向稳定版的格式迁移策略（`#64`）。
  - 提供**工作台外置芯片原厂 SDK / MCAL 导入与编译校验向导**，定型「Autra 开源核 + 外置芯片原厂 SDK / MCAL 目录」编译接缝。
  - 引入 `arm-none-eabi-gcc`（`.elf` / `.map` 静态 RAM / Flash 预算与零宿主头文件泄漏门禁）+ `QEMU Cortex-M` / `Renode` 硬件中断抢占（`SysTick` / `PendSV` / NVIC 与 `SchM` 独占区保护）CI 门禁（`#823`）。
  - **软件仿真边界声明**：软件仿真不替代硬件物理证据；物理 CAN / LIN 收发器错误帧与硬件 Bus-Off、片上 Data Flash RWW 总线停顿、硬件看门狗复位与低功耗休眠唤醒电流留待 M5 实物开发板取证。

### M5（v1.0.0）— 真车规 MCU 全模块物理层实证与正式分发

- 在已验通的裸机与外置芯片 SDK 接缝上，将约 30 个黄金模块工程烧录至真实车规 MCU 开发板，完成物理 CAN / LIN 收发器、硬件级 Bus-Off 恢复、片上 Data Flash 擦写、硬件看门狗复位、低功耗休眠唤醒电流与硬实时中断端到端取证（`#170`、`#200`、`#202`）。
- 完成 Windows / Linux 正式代码签名、Windows 11 原生窗口体验打磨与 `v1.0.0` 正式版发布（`#67`、`#69`）。

## 平台与合规边界

- **平台支持范围**：当前聚焦 **Windows 与 Linux 双平台**（原生主机目标、离线 CMake 工程交付与桌面工作台），**暂不支持 macOS**。
- **MISRA 与合规边界**：PR CI 中的单树 Cppcheck MISRA 0 未豁免告警（[ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)）仅作为工程静态门禁，**不等同于 MISRA C:2012 全部 221 项官方认证级符合性宣称**（[ADR 0008](../adr/0008-misra-baseline-and-no-deviation.md)）。
- **主机验证边界**：当前主机验证证据适用于受控 Windows / Linux 虚拟 ECU 与数据通路验证，不直接等同于真实 MCU 硬实时、功能安全或官方符合性认证。
- 架构不变量见 [架构总览](README.md) 与 [主线交付说明](mainline.md)，产品范围见 [PRODUCT.zh-CN.md](../../PRODUCT.zh-CN.md)。
