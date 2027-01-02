# 产品与技术路线

本文件汇总 Autra 的阶段里程碑与长期演进方向，具体任务与进度统一在 GitHub Issues 和 Milestones 跟踪。

整体推进遵循 **AUTOSAR 核心能力 > 工作台装配与开放仿真 > 外设栈、工程链与外置 SDK 契约 > 新手体验与界面精雕 > 真车规 MCU 实证** 的优先级：目前已在 `v0.5.0` 累计交付 **38 个 Classic AUTOSAR R24-11 BSW / MCAL 模块 + RTE**（在 `v0.4.0` 35 模块基线上新增 `E2E`、`FiM` 与 `Xcp` + A2L 导出），并在 `v0.6.0` 核心波次落地伴随 **OSEK Direct NM 2.5.3（`OsekNm`）** 模块及双 BusNm 共存工作台（独立于 123 项 R24-11 SWS 清单之外核算，不改变 R24-11 `38 / 123` 覆盖口径）；接下来将推进 `v0.8.0` 全模块用户工作流交互跃迁与 `v0.7.0` 平台无关纯 C99 静态 AUTOSAR OS 内核演进，并进入 M5（`v1.0.0`）真实车规 MCU 开发板全模块物理层端到端取证与正式分发。

## 演进路线总览

| 阶段 | 状态 | 核心交付与重点方向 |
| --- | --- | --- |
| **M1（v0.1.0）** | 已发布 | 统一配置工作台、双通道 CAN / CAN FD 与 DBC 导入导出、首批 10 个核心 BSW 模块、单核 FreeRTOS SC1 调度、零硬件交互式虚拟 ECU 测试台、`.autra` 工程与双通道 OTA（`stable` / `nightly`） |
| **M2（v0.2.0）** | 已发布 | 实用级 UDS 诊断服务族（`0x10` / `0x3E` / `0x22` / `0x2E` / `0x27` / `0x31` / `0x19` / `0x14` / `0x85`）、4 页签诊断视图与 5 页签测试台 UDS 控制台、`Dem` 故障事件与 ISO 14229-1 8-bit DTC 状态解析；硬件无关双 Bank `Fee` + 标准异步虚拟 NOR `Fls` + `NvM` / `Crc` 掉电持久存储与 `runtime/mcal/` 分层（`#800`）；`CanSM` / `CanNm` / `Nm` 网络管理与 L1/L2 Bus-Off 恢复（`#774`，累计交付 **19 个 BSW / MCAL 模块 + RTE**）；无损 DBC 差量对比合入（`#785`）、步进撤销重做、Toolchain Doctor（`#786`）、版本化 Nightly 与实时进度 OTA；现代 IDE 四档色阶壳层、全局缩放、克制动效、标签拖拽与状态栏通知中心；`clang-tidy` 存量基线清零、纯 C `Unity` 单测与全目录 `clangd` 编译数据库 |
| **M3 + M4（v0.4.0）** | 已发布 | **主线核心功能闭环（累计交付 35 个 BSW / MCAL 模块 + RTE）**：清零主机并发与时序隐患，落地通用多任务抢占 SC1 OS（Cat1/Cat2 ISR、多 Counter/Alarm/ScheduleTable）、多组件/多实例事件触发 RTE 与图形化多 SWC 端口/网关装配；量产级 CAN 与 UDS 深化（`ComSignalGroup`、`QueuedReceiverComSpec`、`DIRECT/MIXED`、Rx Deadline 联动 `Dem`、`CanTp` `0x7DF` 与 `BS > 0`、`CanIf` Range/Mask 与 CDD 直通、`Dem` 冻结帧与老化、`0x28`、`0x10 02 / 0x11`、主动 UDS Client、`ODX-D`）；补齐 `LinIf` / `LinSM` / `LinTrcv` / `Lin` + LDF 工作台、标准 `EcuM`、`WdgM` / `WdgIf` / `Wdg`、`CanTrcv`、`Gpt`（含 `Os` 硬件 Counter 绑定）、`IoHwAb` / `Dio` / `Adc` / `Pwm` 与五层存储链 `NvM → MemIf → Fee → MemAcc → Fls + Crc`；落地 Linux `SocketCAN` / Windows `python-can` 实时虚拟总线桥与轻量故障开关台、`autra` 无头 CLI（`autra-cli` 压缩包）、`Config-Only / GenData`（`autra_gendata.cmake`）、`app/` SWC 单测支架、外置芯片 SDK / MCAL 导入校验向导，以及 `arm-none-eabi-gcc` 裸机预算 + `QEMU Cortex-M` 硬件中断抢占 CI 门禁 |
| **v0.5.0** | 已发布 | **38 模块扩展、首日开箱体验与全站 UI 精雕**：新增独立 `E2E` 端到端保护库（`P01`/`P02`/`P05` + `E2E_SM`）、`FiM` 功能抑制管理（联动 `Dem` 与 RTE）及 `Xcp` on CAN 标定与 A2L 导出（累计交付 **38 个 BSW / MCAL 模块 + RTE**）；落地首日一键演示 ECU 与两步新建向导、虚拟滚动代码／ARXML 预览与折叠 Git 差异视图、IDE 壳层与树形导航精雕、DBC／LDF 编码自动检测、智能 Problems 路由与 Runnable 往返编排，以及统一 AUTRA C 头文件横幅与 Allman 120 列 C99 规范格式 |
| **v0.6.0** | 核心已在 `master` 落地 | **伴随协议栈与生态扩展**：交付洁净室 **OSEK Direct NM 2.5.3（`OsekNm` / ISO 17356-5）** C99 运行时、`/AUTOSAR_Autra/EcucDefs/OsekNm` 伴随 Schema、R24-11 `NmGenericBusNmConfig` 双 BusNm（`CanNm + OsekNm`）共存代码生成与三节点主机 SIL、工作台网络管理面板配置器及架构全景伴随卡片（`#1077`，独立于 123 项 R24-11 SWS 清单之外核算，保持 R24-11 **38 / 123** 清单独立） |
| **v0.7.0** | 规划中 | **平台无关纯 C99 静态 AUTOSAR OS 内核**：构建平台无关纯 C99 静态 AUTOSAR OS 核心与两级薄移植层（`Processor` / `Mcu`），平滑替代定制 FreeRTOS 内核与主机模拟层，使主机与真实车规 MCU 共用同一核心调度状态机 |
| **v0.8.0** | 进行中 | **全模块用户工作流交互跃迁**：告别传统 ARXML 表格套壳，落地一键 DBC 工程蓝图、一跳聚焦 SWC 拓扑与受限 Rx 信号到 SWC 原子建链、虚拟 ECU 历史 Trace 内联信号解码、全局 IDE 快捷键与各核心配置模块任务导向编排 |
| **M5（v1.0.0）** | 规划中 | **真车规 MCU 全模块物理层实证与正式分发**：在 `v0.4.0` / `v0.5.0` 验通的裸机与外置芯片 SDK 接缝上，将 38 个核心模块工程烧录至真实车规 MCU 开发板，完成物理 CAN / LIN 收发器、硬件级 Bus-Off 恢复、片上 Data Flash 擦写、硬件看门狗复位、低功耗休眠唤醒电流与硬实时中断端到端取证（`#170`、`#200`、`#202`）；完成 Windows / Linux 正式代码签名、Windows 11 原生窗口体验打磨与 `v1.0.0` 正式版发布（`#67`、`#69`） |

## 各阶段核心目标

### M1（v0.1.0，已发布）

- **统一配置工作台**：内置 CP / FO R24-11 规则集与模块定义，支持 ARXML 与 DBC 导入导出、架构全景导航与专家参数树双向同步、差异预览及 `.autra` 工程管理。
- **核心通信、诊断与单核运行时**：交付首批 10 个核心 BSW 模块、双通道 CAN / CAN FD（最高 64 字节）与跨通道直通 I-PDU 网关、基于定制 FreeRTOS 内核的单核 SC1 调度及 ARTI 追踪。
- **零硬件交互式虚拟 ECU 与交付**：生成标准 `CMakeLists.txt + Ninja + ctest` 离线工程包（目录所有权保护用户 `app/`），工作台内置交互式虚拟 ECU 测试台支持 CAN 信号激励与 UDS 诊断收发；桌面端提供 `stable` / `nightly` 双通道发布与应用内 OTA 更新。

### M2（v0.2.0，已发布）

- **UDS 诊断与掉电持久存储**：落地实用级 UDS 服务族（`0x10` / `0x3E` / `0x22` / `0x2E` / `0x27` / `0x31` / `0x19` / `0x14` / `0x85`）、`Dem` 故障事件管理与 ISO 14229-1 8-bit DTC 状态解析，以及 4 页签诊断视图与 5 页签测试台 UDS 控制台；交付硬件无关双 Bank `Fee` + 标准异步虚拟 NOR `Fls` + `NvM` / `Crc` 掉电持久存储链路与 `runtime/mcal/` 分层（`#800`，通过虚拟 NOR 镜像验证热重启与冷复位）。
- **网络管理与总线恢复**：补齐 `CanSM` / `CanNm` / `Nm` 网络管理状态机与 L1/L2 Bus-Off 恢复闭环（`#774`），累计交付 **19 个 BSW / MCAL 模块 + RTE**。
- **现代 IDE 壳层与高频工程体验**：落地四档色阶壳层、全局缩放、克制动效、标签拖拽与状态栏通知中心；完成无损 DBC 差量对比合入（`#785`）、工程步进撤销重做（`Ctrl+Z` / `Ctrl+Shift+Z`）、一键 Toolchain Doctor 环境自检与 C99 编译冒烟（`#786`）、版本化 Nightly 发布及带实时进度的应用内 OTA 更新。
- **C 研发流与静态分析基线**：实现 `clang-tidy` 存量基线清零（`#788`）；建立 `runtime/` 独立 `CMake + Unity + CTest` 纯 C 单测、全目录 `clangd` 编译数据库与跨平台 Windows / Linux 工程验证收口。

### M3 + M4（v0.4.0，已发布）— 35 模块主线核心闭环、开放虚拟总线、无头 CLI 与裸机 SDK 契约

- **OS / 并发排雷、多任务底座与图形化组件装配**：
  - 清零既有主机并发与时序隐患，落地通用多任务抢占 SC1 OS（Cat1/Cat2 ISR、多软硬件 Counter、Alarm 与 ScheduleTable，`#198`）、多组件/多实例事件触发 RTE（`#212`）与 C 分区/单一状态事实源治理。
  - 主舞台落地图形化多 SWC 端口连线装配、Runnable 任务/事件绑定与跨通道报文/信号网关映射（100% 落为确定性 ARXML 并接入步进 Undo/Redo，`#872`）。
- **量产级 CAN / 诊断深化与条款补账**：
  - 解锁 `Com` `BOOLEAN` / `FLOAT32` / `UINT8_N` 信号类型、`ComSignalGroup` 整帧原子读写、`DataReceivedEvent` + `QueuedReceiverComSpec` FIFO 队列接收、`DIRECT / MIXED` 发送模式与 `MDT`、`ComTxIPduUnusedAreasDefault`、Rx Deadline 监控联动 `Dem` DTC，`CanTp` `0x7DF` 功能寻址与 `BS > 0`，`CanIfTxBuffer` / Range-Mask 过滤与 CDD 直通，以及工程内增量新增 CAN 通道导入 DBC（`#821`）。
  - 落地 `Dem` 冻结帧环境快照（`0x19 04`）与老化、UDS `0x28`（`CommunicationControl`）、`0x10 02 / 0x11` 编程会话交接、主动 UDS Client 与 `ODX-D` 导出（`#871`、`#787`），并补齐原位 SWS 条款核销门禁（`#868`）。
- **LIN / 看门狗 / 标准系统 / I/O 外设与五层存储栈（累计交付 35 个 BSW / MCAL 模块 + RTE，`#873`）**：
  - 交付 `LinIf + LinSM + LinTrcv + Lin` 协议栈与 `.ldf` 导入／调度表可视化工作台。
  - 交付标准 `EcuM`、`WdgM + WdgIf + Wdg` 看门狗监督栈、`CanTrcv`、`Gpt`（含 `Os` 硬件 Counter 绑定）、`IoHwAb + Dio / Adc / Pwm` I/O 抽象与 MCAL 虚拟桩，以及完整五层存储链 `NvM → MemIf → Fee → MemAcc → Fls + Crc`。
- **开放虚拟总线桥接、无头 CLI、外置芯片 SDK 接缝与裸机仿真门禁**：
  - 在保留确定性回合制的同时提供实时流式虚拟总线桥（Linux 原生 `SocketCAN`、Windows `python-can` 帧桥接），配套轻量故障注入开关与 `.asc` / JSONL 帧日志回放（`#822`）。
  - 落地 `autra` 无头命令行工具（Cargo 包与发行归档名为 `autra-cli`，支持 `validate` / `inspect` / `generate` / `export-dbc` / `export-odx` / `sdk-check` 与 HTML / JSON / SARIF 报告，`#770`）、`Config-Only / GenData` 纯配置交付（`autra_gendata.cmake`，`#771`）、可选 `app/` SWC 单测支架（`#828`）、工作台外置芯片 SDK / MCAL 导入校验向导，以及多源 ARXML / DBC 兼容回归与迁移文档（`#64`）。
  - 引入 `arm-none-eabi-gcc`（`.elf` / `.map` 静态 RAM / Flash 预算与零宿主头文件泄漏门禁）+ `QEMU Cortex-M` 硬件中断抢占（`SysTick` / `PendSV` / NVIC 与 `SchM` 独占区保护）CI 门禁（`#823`）。
  - **软件仿真边界声明**：软件仿真与 QEMU 裸机门禁不替代物理硬件证据；物理 CAN / LIN 收发器错误帧与硬件 Bus-Off、片上 Data Flash RWW 总线停顿、硬件看门狗复位与低功耗休眠唤醒电流留待 M5 实物开发板取证。

### v0.5.0（已发布）— 38 模块扩展、首日开箱体验与全站 UI 精雕

- **新增 3 个核心 BSW 模块（累计交付 38 个 BSW / MCAL 模块 + RTE）**：交付独立 `E2E` 端到端保护库（Profile `P01`/`P02`/`P05` 与 `E2E_SM` 状态机并委托 `Com` 保护）、`FiM` 功能抑制管理（与 `Dem` 事件及 RTE 联动）以及 `Xcp` on CAN 在线标定协议栈与 A2L 文件导出。
- **首日上手体验与工作台全站 UI 精雕**：落地一键演示 ECU 与两步新建向导、架构画布四步引导、虚拟滚动代码／ARXML 查看器与可折叠 Git 差异预览、Sticky-Scroll 对象树与子树折叠开关、清爽底部抽屉与零冗余装饰色条、DBC／LDF 遗留编码自动检测（`GB18030`/`Windows-1252`）、覆盖全模块的智能 Problems 跳转路由，以及主从分栏任务／事件与 Runnable 往返编排。
- **C99 代码风格与测试工程收口**：全仓库运行时与生成 C 代码统一采用 AUTRA 标准文件头横幅、编号分段与 Allman 120 列格式化基线，集成纯 C `Unity` 单测与全量原生覆盖率工作流。

### v0.6.0（核心已在 `master` 落地）— 伴随协议栈与生态扩展

- **OSEK Direct NM 2.5.3（`OsekNm`）伴随模块与双 BusNm 共存（`#1077`）**：交付独立 `OsekNm` C99 运行时（8 状态机、逻辑环令牌传递、单/多节点协同休眠、`LimpHome` 故障恢复与 `CanIf`/`LSduR` `CAN_ID_32` 范围/掩码过滤），通过标准 R24-11 `NmGenericBusNmConfig` 与 `CanNm` 在同一 ECU 内按通道独立共存；同步补齐工作台 `CommunicationNmPanel` 寻址/时序配置校验、`ArchitectureCanvas` `OSEK 2.5.3` 伴随卡片与规范基线文档（[OsekNm](../standards/oseknm.md)），并保持 R24-11 `38 / 123` 模块核算口径不变。

### v0.7.0（规划中）— 平台无关纯 C99 静态 AUTOSAR OS 内核

- **平台无关纯 C99 静态内核**：以纯 C99 静态对象模型实现 AUTOSAR SC1 任务调度、计数器、告警、调度表与中断状态机，平滑替代定制 FreeRTOS 内核补丁栈与主机模拟层差异。
- **两级薄移植层（`Processor` / `Mcu`）**：MCU 侧按处理器架构（`Processor`）与芯片外设（`Mcu`）两级极薄抽象拆分，主机 SIL 与真实车规 MCU 共用同一套核心状态机，降低移植与长期维护成本。

### v0.8.0（进行中）— 全模块用户工作流交互跃迁

- **任务导向工作台编排与全局快捷键**：告别传统 ARXML 原始参数表格套壳，面向通信、装配、诊断、存储、系统调度与测试台等核心配置模块提供任务导向编排与统一 IDE 全局快捷键体验。
- **一键 DBC 蓝图、聚焦 SWC 拓扑与 Trace 内联解码**：落地一键 DBC 工程蓝图、一跳聚焦 SWC 拓扑视图与受限 Rx 信号到 SWC 原子建链，并在虚拟 ECU 历史 Trace 中内联解码信号工程值与帧上下文。

### M5（v1.0.0，规划中）— 真车规 MCU 全模块物理层实证与正式分发

- 在 `v0.4.0` / `v0.5.0` 验通的裸机与外置芯片 SDK 接缝上，将 38 个核心模块工程烧录至真实车规 MCU 开发板，完成物理 CAN / LIN 收发器、硬件级 Bus-Off 恢复、片上 Data Flash 擦写、硬件看门狗复位、低功耗休眠唤醒电流与硬实时中断端到端取证（`#170`、`#200`、`#202`）。
- 完成 Windows / Linux 正式代码签名、Windows 11 原生窗口体验打磨与 `v1.0.0` 正式版发布（`#67`、`#69`）。

## Classic AUTOSAR R24-11 123 模块覆盖与三档边界

Classic AUTOSAR R24-11 固定规范归档共包含 **123 个 BSW / MCAL 模块**（另含第 2 层 `RTE`、6 份跨层规范 `StdTypes`、`PlatformTypes`、`ComStackTypes`、`MemMap`、`ARTI`、`BSW General`，以及独立于 123 项清单之外核算的伴随规范 `OsekNm`）。为避免全景矩阵出现模糊灰块，仓库在 `tools/python/src/autosar_tooling/coverage.py` 与 `architecture-full.svg` 中将 123 个 BSW / MCAL 模块严格划分为以下四类，并由 Python 单元测试机械锁定 100% 闭合（**38 + 7 + 51 + 27 = 123**，0 未分类）：

| 类别 | `architecture-full.svg` 图例 | 数量 | 定位与演进边界 |
| --- | --- | ---: | --- |
| **已交付** | `delivered` | **38** | 当前 `v0.5.0` 已落地并纳入 R24-11 条款核算的 38 个 BSW / MCAL 模块（在 `v0.4.0` 35 模块基线上新增 `E2E`、`FiM`、`Xcp`）及 `RTE`（伴随规范 `OsekNm` 另行独立核算） |
| **核心规划（`v1.0.0` 前后）** | `planned (v1.0.0)` | **7** | 主线通用复用 BSW 与真实车规 MCU 开发板原厂 MCAL 接缝，围绕 `v1.0.0` 实板闭环补齐 |
| **`v1.x+` 生态扩展** | `planned (v1.x+)` | **51** | 车载以太网 / SOA、信息安全、时间同步、中阶 BSW / 存储扩展、商用车 SAE J1939 协议栈（`#1097`，排在 `OsekNm` 之后）、通用位域与标准内存库（`Bfx`、`Msfl`）、CAN XL 扩展，以及按需 MBD 数学库与后置 `ISO15118` 充电栈，在 `v1.0.0` 稳固后按生态需求分批推进 |
| **明确不做 / 原厂边界** | `out of scope` | **27** | 芯片原厂安全自检库、FlexRay 与 TTCAN / 无线以太网专用总线、V2X 车联网协议栈及软件集群，设计阶段明确划出核心运行时边界 |

### 1. 核心规划（`planned (v1.0.0)`，7 项）

- **主机通用 BSW（1 项）**：`IpduM`（多路复用 I-PDU 编解码与网关扩展，服务常见量产 CAN 报文复用场景）。
- **真板芯片原厂 MCAL 接缝（6 项）**：`Mcu`、`Port`、`Icu`、`Ocu`、`Spi`、`I2c`（配合外置芯片原厂 SDK / MCAL 接缝，在真实车规 MCU 实板阶段对齐时钟、引脚、输入捕获、输出比较及片外总线配置契约）。

### 2. `v1.x+` 生态扩展（`planned (v1.x+)`，51 项）

- **车载以太网 / SOA 生态（16 项，不含无线以太网 `WEth*`）**：`EthIf`、`EthSM`、`EthSwt`、`EthTrcv`、`TcpIp`、`SoAd`、`DoIP`、`Sd`、`SomeIpTp`、`SomeIpXf`、`UdpNm`、`EthTSyn`、`MACsec`、`1722Tp`、`DDS`、`Eth`。
- **信息安全栈（7 项）**：`SecOC`、`Csm`、`CryIf`、`Crypto`、`KeyM`、`IdsM`、`Firewall`。
- **时间同步与中阶扩展（13 项）**：`StbM`、`Tm`、`CanTSyn`（全局时间同步与时间服务）；`Dlt`（诊断日志与追踪）；`BulkNvM`、`Ea`、`Eep`、`Mem`（大容量非易失存储与外部 EEPROM / 通用存储驱动扩展）；`LdCom`、`Mirror`、`ComXf`、`E2EXf`（大数据通信、总线镜像与 Transformer 序列化扩展）；`McLib`（多核 BSW 辅助库）。
- **SAE J1939 商用车协议栈（5 项，`#1097`，位于 `OsekNm` 交付之后）**：`J1939Dcm`、`J1939Tp`、`J1939Nm`、`J1939Rm`、`J1939FSP`。
- **通用基础库与新一代 CAN XL 扩展（4 项，高确定性首批）**：`Bfx`（位域操作标准函数库）、`Msfl`（Memory Standard Function Library，标准内存函数库）、`CanXL`、`CanXLTrcv`（新一代 CAN XL 控制器与收发器驱动扩展）。
- **按需 / 后置扩展（6 项）**：`Efx`、`Ifl`、`Ifx`、`Mfl`、`Mfx`（5 个 MBD 数学与插值标准库，面向 Simulink / TargetLink 生态按需扩展）；`ISO15118`（电动汽车充电通信栈，后置于车载以太网与信息安全加密栈）。

### 3. 明确不做 / 原厂边界（`out of scope`，27 项）

- **芯片原厂安全自检（4 项）**：`HwTm`、`CorTst`、`FlsTst`、`RamTst`（芯片微架构强绑定的硬件安全自检库，属于芯片原厂安全包边界）。
- **FlexRay 全家桶（8 项）**：`FrIf`、`FrSM`、`FrNm`、`FrTp`、`FrArTp`、`FrTrcv`、`FrTSyn`、`Fr`（传统逐步退场总线，研发资源聚焦 CAN / LIN 与后续车载以太网）。
- **V2X 车联网协议栈（10 项）**：`V2xM`、`V2xBtp`、`V2xGn`、`V2xFac`、`V2xDm`、`CnV2xM`、`CnV2xMsg`、`CnV2xNet`、`CnV2xSec`、`CV2x`（垂直 V2X 通信协议栈，超出通用车控基础软件定位）。
- **TTCAN / 无线以太网专用总线（4 项）**：`TtcanIf`、`Ttcan`、`WEthTrcv`、`WEth`（小众或退场专用物理层，不纳入核心通用栈）。
- **软件集群（1 项）**：`SwCluC`（跨软件集群编排，超出当前单核 SC1 控制器定位）。

### 4. 跨层规范说明（`CROSS`，6 项，不计入 123 项 BSW / MCAL）

- `StdTypes`、`PlatformTypes`、`ComStackTypes`、`MemMap` 已交付并接入 R24-11 条款核算；
- `ARTI` 当前已在 `Os` 侧落地追踪钩子，跨 BSW 独立追踪归入 `v1.x+`；
- `BSW General`（`SWS_BSWGeneral`）按每个已交付 BSW 模块逐一核算（`per module`）。

## 平台与合规边界

- **平台支持范围**：当前聚焦 **Windows 与 Linux 双平台**（原生主机目标、离线 CMake 工程交付、`autra` CLI 与桌面工作台），`v1.0.0` 基线暂不包含 macOS 原生构建与 IPC；后续评估见下表。
- **MISRA 与合规边界**：PR CI 中的单树 Cppcheck MISRA 0 未豁免告警（[ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)）仅作为工程静态门禁，**不等同于 MISRA C:2012 全部 221 项官方认证级符合性宣称**（[ADR 0008](../adr/0008-misra-baseline-and-no-deviation.md)）。
- **主机与软件仿真边界**：当前主机验证与 QEMU 裸机门禁证据适用于受控 Windows / Linux 虚拟 ECU、数据通路与中断抢占验证，不直接等同于真实 MCU 物理电气特性、硬实时、功能安全或官方符合性认证。

## 当前基线约束与后续演进

以下是 `v1.0.0` 基线约束及 `v1.x+` / `v2.0` 的评估方向，不改变上述 `v0.6.0–v1.0.0` 交付范围，也不承诺具体版本支持。新增能力须先形成配置契约、拒绝边界、迁移方案与独立验证证据。

| 主题 | 当前 `v1.0.0` 基线约束 | `v1.x+` / `v2.0` 演进方向 |
| --- | --- | --- |
| 配置变体 | 当前接纳的预编译配置；`_PBcfg.c` 文件名不代表已交付 Post-Build 变体选择 | 评估 Post-Build / Link-Time 配置、变体身份与兼容迁移 |
| OS 与隔离 | 单核 SC1、单分区；不接纳多核 OS、IOC 或 SC3/SC4 输入 | 评估多核调度、IOC、内存/时间保护及 SC3–SC4，逐项建立隔离与硬件证据 |
| 标准版次 | 生成与条款核算固定 CP/FO R24-11；OsekNm 按独立伴随规范管理 | 评估工具层多标准版次解析、映射及迁移，保持每次生成的标准身份明确 |
| 主机平台 | 受控 Windows / Linux；macOS 原生构建与 IPC 未验证 | 评估 macOS 工具链、原生端口、签名与交付验收 |
| 跨文件 ARXML | 已支持多文件来源及分层 ECUC 模块/容器片段归并；通用跨文件 Splitable ARXML 对象合并与编辑不在当前基线 | 评估跨文件 Splitable 对象身份、引用解析与原字节编辑事务 |

长期保留以下非目标与架构红线：洁净室合规，不将官方规范档案或原厂闭源实现纳入开源交付；ARXML 原字节是唯一配置真相，派生模型与验证计划不形成第二权威；持模块独占区时不跨模块调用或获取其他模块锁；主机、QEMU、物理 MCU、硬实时、功能安全及认证证据严格分层；外置 SDK / MCAL 保持隔离，不被复制进核心运行时或由主机桩冒充硬件实现。

- 架构不变量见 [架构总览](README.md) 与 [主线交付说明](mainline.md)，产品范围见 [PRODUCT.zh-CN.md](../../PRODUCT.zh-CN.md)。
