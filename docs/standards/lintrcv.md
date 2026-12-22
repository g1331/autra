# LinTrcv

固定依据为 [AUTOSAR CP R24-11 LIN Transceiver Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_LINTransceiverDriver.pdf)（模块 ID `64`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时状态机**（`runtime/bsw/comm/LinTrcv/`）：纯 C99、零宿主机头，复用 `Lin_GeneralTypes.h` 中的标准 `LinTrcv_TrcvModeType`、`LinTrcv_TrcvWakeupModeType`、`LinTrcv_TrcvWakeupReasonType`，提供 `LinTrcv_Init`、`LinTrcv_GetVersionInfo`、`LinTrcv_SetOpMode`、`LinTrcv_GetOpMode`、`LinTrcv_GetBusWuReason`、`LinTrcv_SetWakeupMode`、`LinTrcv_CheckWakeup`；初始化进入 `LINTRCV_TRCV_MODE_SLEEP`，支持 `NORMAL`/`STANDBY`/`SLEEP` 切换，配置 `EcuM` 时在 `LINTRCV_STATE` 独占区外经 `EcuM_SetWakeupEvent` 上报唤醒事件。
- **宿主机唤醒激励桥接**（`runtime/host/include/LinTrcv_Host.h`、`runtime/host/src/LinTrcv_Host.c`）：经纯 C 回调入口 `LinTrcv_Cbk.h` 注入总线或引脚唤醒事件，`runtime/bsw/comm/LinTrcv/` 零 `*Host*` 头依赖。
- **ECUC 与代码生成**：支持 `LinTrcvGeneral` 与 `LinTrcvChannel`（含 `LinTrcvWakeupSourceRef` 联动 `EcuMWakeupSource`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `LinTrcv_Cfg.h`、`LinTrcv_PBcfg.c` 与 `SchM_LinTrcv.h`。

## 拒绝与未覆盖范围

- **硬件访问引脚与定时参数**：`LinTrcvAccess`（DIO/SPI 硬件引脚）、`LinTrcvIcuChannelRef`、`LinTrcvTimerType`/`LinTrcvWaitTime` 及多核分区引用未列入内置定义，按 `DEFINITION_UNKNOWN` 拒绝；物理收发器休眠唤醒电流留待 M5 实板取证。

## R24-11 条款核验（#1060）

按官方规格包的 TRACE 与 TRACEABLE-TABLE 核算。虚拟 ECU 行为见 `tests/c/test_lintrcv.c`，不外推到实板。静态核对限于所列结构、类型及配置定义。服务表还包含同步性、重入性和错误语义，只有原型或部分路径证据时整表保留差距。

- 不适用（归属：规格本身列明不适用的上游要求）：`SWS_LinTrcv_NA_00999`。
- 已核对（LinTrcv.h 的通道配置结构与六个开发错误宏，逐项比对错误值）：`SWS_LinTrcv_00050、00172`。
- 已核对（Lin_GeneralTypes.h 的工作模式、唤醒控制与七种唤醒原因枚举）：`SWS_LinTrcv_00168–00170`。
- 已核对（core/src/definitions/builtin_lin.rs 的 lin_trcv 定义布尔默认值、必填开关和 8 位索引，inspect/lin.rs 读取通道 ID，emit/ecu_config/lin.rs 生成符号名）：`ECUC_LinTrcv_00001、00003、00004、00006、00011、00107、00153`。

### 硬件和集成边界

- 不适用（归属：实板收发器供应商的多型号命名、MCAL 访问、通信故障和等待时序）：`SWS_LinTrcv_00016、00042、00070、00099、00112、00113、00122、00127、00138、00171`。
- 不适用（归属：实板收发器供应商的多型号命名、MCAL 访问、通信故障和等待时序）：`ECUC_LinTrcv_00009、00094、00102、00154–00156、00158–00160`。
- 不适用（归属：实板 ICU 通知通道）：`SWS_LinTrcv_00161–00163、00165`。
- 不适用（归属：实板 ICU 通知通道）：`ECUC_LinTrcv_00157`。
- 不适用（归属：禁用可选模式转移的硬件，虚拟器允许三个模式间全部转移）：`SWS_LinTrcv_00114、00115、00148、00149`。
- 不适用（归属：多核 ECUC 分区集成，当前虚拟 ECU 无分区映射）：`SWS_LinTrcv_00176–00178`。
- 不适用（归属：多核 ECUC 分区集成，当前虚拟 ECU 无分区映射）：`ECUC_LinTrcv_00162、00163`。

### 未闭合的义务

- 差距 #1060：`SWS_LinTrcv_00001、00002、00005、00007–00009、00012`。服务表尚缺完整的调用约束、并发与错误返回证据。
- 差距 #1060：`SWS_LinTrcv_00173`。Init 需要实际配置指针，未按空指针契约调用。
- 差距 #1060：`SWS_LinTrcv_00116、00123、00128、00139、00144`。未初始化时没有配置可读，DET 开关保持关闭。
- 差距 #1060：`SWS_LinTrcv_00135、00136`。禁用期间注入的事件未锁存，重新启用时也没有补报。
- 差距 #1060：`SWS_LinTrcv_00166、91002`。CheckWakeup 只有 EcuM 通知，缺 LinIf_WakeupConfirmation。
- 差距 #1060：`SWS_LinTrcv_00055、00111`。当前三模式测试不能证明完整状态图和不同能力设备的统一接口。
- 差距 #1060：`SWS_LinTrcv_00067、91001、91003`。Det.h 已接入，完整包含关系、导入类型和依赖接口表未覆盖。
- 差距 #1060：`SWS_LinTrcv_00174`。缺不支持的分区映射输入的端到端拒绝用例。
- 差距 #1060：`ECUC_LinTrcv_00012、00090、00091、00161`。配置容器只实现预编译子集，成员、变体或依赖约束未全部验证。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/LinTrcv/include/LinTrcv_Version.h` 中 `LINTRCV_AR_RELEASE_REVISION_VERSION`、`LINTRCV_SW_MAJOR_VERSION`、`LINTRCV_SW_MINOR_VERSION`、`LINTRCV_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，LinTrcv 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/LinTrcv/include/LinTrcv_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，LinTrcv 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/LinTrcv/include/LinTrcv_MemMap.h` 中 `#undef LINTRCV_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LINTRCV_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LINTRCV_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LINTRCV_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LINTRCV_START_SEC_CODE`、`#undef LINTRCV_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
