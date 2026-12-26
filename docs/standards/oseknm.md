# OsekNm

`OsekNm` 是面向 **OSEK/VDX Direct Network Management 2.5.3（ISO 17356-5）** 的伴随通信模块，在 AUTOSAR CP R24-11 `Nm` 接口下以通用总线网络管理提供者（`NM_BUSNM_GENERICNM`）运行于 Classical CAN 通道。模块遵循洁净室规范设计，保持 `/AUTOSAR/EcucDefs/*` 100% 纯 R24-11 定义与 `coverage.py` 的 **38 / 123** R24-11 标准模块核算口径不变。

## 1. 标准基线与伴随模块边界

- **协议基线**：OSEK/VDX Direct Network Management 2.5.3（ISO 17356-5），模块 ID `2048u`（`OSEKNM_MODULE_ID`），C99 纯运行时位于 `runtime/bsw/comm/OsekNm/`。
- **ECUC 命名空间与通道选择**：
  - 通道级 BusNm 选择遵循 R24-11 标准路径 `/AUTOSAR/EcucDefs/Nm/NmChannelConfig/NmBusType/NmGenericBusNmConfig`，要求 `NmGenericBusNmPrefix = "OsekNm"` 且 `NmGenericBusNmShutdownTime == OsekNmWaitBusSleepTime`。
  - 伴随模块配置定义位于 `/AUTOSAR_Autra/EcucDefs/OsekNm`（`OsekNmGlobalConfig` 与 `OsekNmChannelConfig`），不污染 `/AUTOSAR/EcucDefs/*`，在官方 MOD 对照测试中仅精确豁免该伴随子树。
- **构建级隔离**：通过 `Bsw_ProfileConfig.h` 中的 `ECU_OSEKNM_ENABLED` 与 `ECU_CANNM_ENABLED` 独立门控，保证无 NM、仅 `CanNm`、仅 `OsekNm` 及混合双栈工程互不引入冗余符号。

## 2. 8 状态机与 AUTOSAR `Nm` 状态映射

运行时维持独立 `NMTwbsNormal` 与 `NMTwbsLimpHome` 状态，确保 `T_WaitBusSleep` 期间被本地请求或远端帧唤醒时分别返回 `NMReset → NMNormal` 或 `NMLimpHome`。

| OSEK NM 2.5.3 状态 | 内部枚举（`OsekNm_InternalStateType`） | `Nm_StateType`（`OsekNm_GetState`） | `Nm_ModeType` |
| --- | --- | --- | --- |
| `NMOff`（未初始化） | `OSEKNM_STATE_OFF` | `NM_STATE_UNINIT` | `NM_MODE_BUS_SLEEP` |
| `NMBusSleep` | `OSEKNM_STATE_BUS_SLEEP` | `NM_STATE_BUS_SLEEP` | `NM_MODE_BUS_SLEEP` |
| `NMNormal`（经 `NMInit`/`NMReset` 进入） | `OSEKNM_STATE_NORMAL` | `NM_STATE_NORMAL_OPERATION` | `NM_MODE_NETWORK` |
| `NMNormalPrepSleep` | `OSEKNM_STATE_NORMAL_PREP_SLEEP` | `NM_STATE_READY_SLEEP` | `NM_MODE_NETWORK` |
| `NMTwbsNormal` | `OSEKNM_STATE_WAIT_BUS_SLEEP` | `NM_STATE_PREPARE_BUS_SLEEP` | `NM_MODE_PREPARE_BUS_SLEEP` |
| `NMLimpHome` | `OSEKNM_STATE_LIMPHOME` | `NM_STATE_NORMAL_OPERATION` | `NM_MODE_NETWORK` |
| `NMLimpHomePrepSleep` | `OSEKNM_STATE_LIMPHOME_PREP_SLEEP` | `NM_STATE_READY_SLEEP` | `NM_MODE_NETWORK` |
| `NMTwbsLimpHome` | `OSEKNM_STATE_WAIT_BUS_SLEEP_LH` | `NM_STATE_PREPARE_BUS_SLEEP` | `NM_MODE_PREPARE_BUS_SLEEP` |

全部定时器（`T_Typ`、`T_Max`、`T_Error`、`T_WaitBusSleep`）按 `OsekNmMainFunctionPeriod == schedule.counter_tick_ms` 换算为整数主周期拍数，规划阶段强制校验 `0 < T_Typ < T_Max`、`T_Error > 0`、`T_WaitBusSleep > 0` 以及 `RX_LIMIT` / `TX_LIMIT` 范围 `1..255`（默认 `4` / `8`）。

## 3. 帧格式、逻辑环与协同休眠

### 3.1 帧格式与 CAN ID 规则

仅支持 Classical CAN（11 位标准帧或 29 位扩展帧）。发送固定 CAN ID 为 `TxCanId = BaseId + LocalNodeId`（8 字节）；接收接受 DLC `2..8` 字节（短帧尾部由 `OsekNmUserDataInitValue` 补齐至 8 字节，默认 `0xFF`），非法 DLC（`< 2` 或 `> 8`）与自回环帧（`SourceNodeId == LocalNodeId`）静默丢弃。

| 字节 | 字段 | 编码与语义 |
| --- | --- | --- |
| `0` | Destination Node ID（`dest`） | `Ring` 帧携带逻辑后继 `L`；`Alive` 与 `LimpHome` 帧携带本节点 `R` |
| `1` | OpCode（`opcode`） | 类型位（`& 0x07u`）：`0x01u` = `Alive`、`0x02u` = `Ring`、`0x04u` = `LimpHome`；休眠标志（`& 0x30u`）：`0x10u` = `Sleep.Ind`、`0x20u` = `Sleep.Ack`；保留位发送置 `0`、接收忽略 |
| `2..7` | User Data（6 字节） | 经 `OsekNm_SetUserData` / `OsekNm_GetUserData` 读写，初始化为 `OsekNmUserDataInitValue` |

### 3.2 模距逻辑环与漏节点修复

设本节点 `R`、逻辑后继 `L`、收到帧源节点 `S`、目标节点 `D`，使用无符号 8 位环距离 `RingDist(a, b) = (uint8)((256u + b - a) & 0xFFu)`：

- **`DetermineLogicalSuccessor(R, L, S)`**：收到有效 `Alive` 或 `Ring`（`S != R`）时，若 `L == R` 或 `RingDist(R, S) < RingDist(R, L)`，更新 `L = S`。
- **`IsNodeSkipped(R, S, D)`**：收到 `Ring`（`S != R` 且 `D != R`）时，若 `D == S`（对端认为环内仅剩自己）或 `RingDist(S, R) < RingDist(S, D)`，判定本节点被跳过；处于 `NMNormal` 且主动可发时立即广播 `Alive(dest = R)` 重新入环。

### 3.3 协同休眠与 `LimpHome` 恢复

- **多节点协同休眠**：本端调用 `OsekNm_NetworkRelease` 后置位休眠意愿；在自身发出或参与一轮带 `Sleep.Ind` 的令牌传递且整环无节点拒绝后，令牌持有者发送 `Ring(Sleep.Ind | Sleep.Ack)`，确认成功（或收到对端 `Sleep.Ack`）后进入 `NMTwbsNormal` 并上报 `Nm_PrepareBusSleepMode`，静默满 `T_WaitBusSleep` 后进入 `NMBusSleep` 并上报 `Nm_BusSleepMode`。发送 `Sleep.Ack` 被下层拒绝时保留 `T_Max` 看门狗保护，不会在未发包的情况下静默进入休眠；任意对端撤回 `Sleep.Ind` 或发出 `Alive` 时立即取消休眠协商。
- **单节点无死锁休眠（`L == R`）**：环内仅本节点时，释放网络后在 `T_Typ` 到期自发 `Ring(dest = R, RING | SLEEP_IND | SLEEP_ACK)` 并受发送确认门控进入 `NMTwbsNormal → NMBusSleep`。
- **`LimpHome` 生命周期与恢复**：`NMReset` 计数超过 `RX_LIMIT` / `TX_LIMIT` 或收到 `OsekNm_BusOff` 回调时进入 `NMLimpHome`（若已释放网络则进入 `NMLimpHomePrepSleep`），每 `T_Error` 重试发送 `LimpHome` 帧。恢复要求当前 `LimpHome` 帧获得真实发送确认（排除 `CanSM` 被动模式 `TX_OFFLINE_ACTIVE` 同步假确认）且收到有效对端 NM 帧（不依赖 Tx/Rx 先后顺序），满足后经 `NMReset` 重新入环；在 `LimpHomePrepSleep` 下支持无对端超时与对端 `Sleep.Ack` 进入 `NMTwbsLimpHome → NMBusSleep`。

## 4. `CanIf` / `LSduR` 元数据过滤与双 BusNm 共存

- **零改 `CanIf` 范围／掩码过滤**：每个 `OsekNm` 接收通道使用 1 条 `CanIfRxPduCfg`（配置 `CanIfRxPduCanIdRange` 或对齐连续低位通配 `CanIfRxPduCanIdMask`，且 `CanIfRxPduDataLengthCheck` 关闭或长度为 `0`），关联携带 4 字节 `CAN_ID_32` 元数据的全局 `Pdu`（要求 `CanIfMetaDataSupport = true`）。`CanIf` 透传的 4 字节 `MetaDataPtr` 在 `OsekNm_RxIndication` 内按字节安全拷贝解码 `SourceNodeId`（不直接强转指针），并在规划阶段校验同 HRH 及主机跨 HRH 路由不重叠。
- **双栈共存与 Bus-Off 分发**：同一 ECU 内不同 `ComMChannel` 可同时绑定 `CanNm`（`NmStandardBusNmConfig`）与 `OsekNm`（`NmGenericBusNmConfig`）。`Nm` 按通道查表分发至对应提供者；`CanSM` 保持纯 R24-11，不感知 `OsekNm`，由生成的 `CanIf_PBcfg.c` Bus-Off 包装函数依次回调 `CanSM_ControllerBusOff` 与 `OsekNm_BusOff`。
- **被动唤醒与并发协议**：`NMBusSleep` 收到有效帧仅上报 `Nm_NetworkStartIndication`，由 `ComM` 仲裁 `CommunicationAllowed` 后调用 `PassiveStartUp` / `NetworkRequest`。全部内部状态变更位于第 34 号独占区 `OSEKNM_STATE`（`SchM_Enter_OsekNm_OSEKNM_STATE` / `SchM_Exit_OsekNm_OSEKNM_STATE`）内，对 `LSduR_OsekNmTransmit`、`Nm_*` 与 `Det_*` 的跨模块调用严格置于独占区之外。

## 5. 支持范围、显式边界与验证入口

- **明确不支持项（规划阶段显式拒绝）**：
  - CAN FD 帧与双模 FD 接收类型（仅 Classical CAN）。
  - 局部网络（Partial Networking：`NmPnEnabled`、`NmPnEraCalcEnabled`、`NmPncBitVectorLength`、`NmPnFilterMaskByte`）。
  - UDS `0x28`（`CommunicationControl`）作用于 `OsekNm` 通道：`OsekNmComControlEnabled = true` 在配置检验阶段以 `NM_CONFIGURATION` 显式拒绝（与 `uds.rs` 的 `0x28` 单通道 `CanNm` 边界一致），防止静默接受无效开关。
  - `OsekNmVersionInfoApi = true`（缺少正式注册 AUTOSAR Vendor ID，规划阶段拒绝）。
  - 未在 `Nm.h` 中声明的可选回调 `Nm_StateChangeNotification` 与 `Nm_PduRxIndication`（保持与 `CanNm` 一致的查询接口 `GetState` / `GetPduData` / `GetNodeIdentifier`）。
- **验证入口与裸机验证边界**：
  - 纯 C 状态机与边界单测见 `tests/c/test_oseknm.c` 与 `tests/c/test_nm.c`；配置校验与拒绝用例见 `core/tests/it/integration/nm.rs`；三节点逻辑环、休眠协商、Bus-Off 恢复与 `CanNm + OsekNm` 双栈共存主机 SIL 见 `core/tests/native/integration/nm.rs`。
  - 生成代码（`OsekNm_PBcfg.c`、`OsekNm_Cfg.h`、`CanIf_PBcfg.c`）受严格 C99 / MISRA / `clang-tidy` / `Cppcheck` 静态检查，并在外部 R4.4 / R21-11 Config-Only 集成构建与三节点主机 SIL 中验证。
  - **裸机生成配置与预算**。设置 `AUTOSAR_BAREMETAL_OSEKNM_DIR` 后，`delivery_modes::baremetal_config_only_export` 从单通道 ECUC 计划导出 Config-Only 的 `OsekNm`、`Nm`、`CanSM`、`CanIf` 和 `LSduR` 的 `*_PBcfg.c` 及配套头文件。探针另从同一计划的完整 `Ecu_RuntimeConfig.c` 取出 `ComM` 映射段。CI 的 `baremetal run --oseknm` 用 `arm-none-eabi-gcc -std=c99 -Os -Wall -Wextra -Werror` 在 Cortex-M4、Cortex-M7 和 S32K144（M4F 硬浮点）上编译、链接，沿用每个目标的主机头文件检查、模块和镜像 Flash/RAM 预算。
  - **Cortex-M4 行为验证**。QEMU `mps2-an386` 分别运行原有 `StandardEcu` 抢占探针和 `OsekNm` 镜像。后者使用同步 CAN 测试驱动，检查初始化、网络请求与 `Nm_NetworkMode`、本机 `0x401` 的 8 字节 Alive、对端 `0x402` 经 `CanIf` 和 `LSduR` 传递的 `CAN_ID_32` 元数据、发往节点 2 的 Ring，以及释放后 Sleep.Ind / Sleep.Ack、`Nm_PrepareBusSleepMode` 和等待 15 个主函数周期后的 `Nm_BusSleepMode`。M7 和 S32K144 仅编译、链接和检查预算。实板 CAN 总线、收发器和物理休眠功耗不在验证范围内。

## MISRA 源码记录

映射头按 [MemMap 协议](memmap/README.md#memmap-类别偏离)核对。以下记录标识必需契约位置，正式符合性仍取决于逐项复核。

| 规则 | 位置 | 机制 | 工程依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/OsekNm/include/OsekNm_MemMap.h` 中 `#undef OSEKNM_START_SEC_CODE`、`#undef OSEKNM_STOP_SEC_CODE`、`#undef OSEKNM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef OSEKNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | 每次映射消费对应请求，SWS_MemMap_00011。 | Approved by maintainers, ADR 0025 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/OsekNm/include/OsekNm_MemMap.h` 中 `@file` | START 和 STOP 都要执行同一头的分派，SWS_BSW_00249 排除 MemMap 的整头 guard。 | Approved by maintainers, ADR 0023 |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/OsekNm/include/OsekNm_Version.h` 中 `OSEKNM_MODULE_ID` | SWS_BSW_00059／00256 的发布宏组。 | Approved by maintainers, ADR 0023 |
