# Dio

固定依据为 [AUTOSAR CP R24-11 DIO Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_DIODriver.pdf)（模块 ID `120`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时驱动**（`runtime/mcal/Dio/`）：纯 C99、零宿主机头，按 R24-11 `SWS_DIODriver` 保持无 `Dio_Init` 预编译配置契约（`extern const Dio_ConfigType Dio_Config`），提供 `Dio_GetVersionInfo`、`Dio_ReadChannel`、`Dio_WriteChannel`、`Dio_FlipChannel`、`Dio_ReadPort`、`Dio_WritePort`、`Dio_ReadChannelGroup`、`Dio_WriteChannelGroup`；实现 `DIO_E_PARAM_INVALID_CHANNEL_ID`（`0x0A`）、`DIO_E_PARAM_INVALID_PORT_ID`（`0x14`）、`DIO_E_PARAM_INVALID_GROUP`（`0x1F`）、`DIO_E_PARAM_POINTER`（`0x20`）开发错误检查，并在 `DIO_STATE` 独占区外上报 DET。
- **宿主机激励与观测桥接**（`runtime/host/include/Dio_Host.h`、`runtime/host/src/Dio_Host.c`）：经纯 C 回调头 `Dio_Cbk.h` 注入引脚与端口电平并回读当前锁存状态，`runtime/mcal/Dio/` 零 `*Host*` 头依赖。
- **ECUC 与代码生成**：支持 `DioGeneral` 与 `DioConfig/DioPort`（`DioPortId`、`DioChannel/DioChannelId`、`DioChannelGroup/DioChannelGroupIdentification|DioPortMask|DioPortOffset`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `Dio_Cfg.h`、`Dio_PBcfg.c` 与 `SchM_Dio.h`。

## 拒绝与未覆盖范围

- **掩码写端口与多核分区**：`DioMaskedWritePortApi=true` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；多核分区引用（`DioEcucPartitionRef`、`DioPortEcucPartitionRef`、`DioChannelEcucPartitionRef`、`DioChannelGroupEcucPartitionRef`）未列入内置定义，按 `DEFINITION_UNKNOWN` 拒绝；物理芯片引脚电气特性与寄存器映射留待 M5 实板取证。

## R24-11 条款核验

核验以 32 位虚拟端口的锁存值为准。Dio.h 开发错误表的旧注释未用于归类，按官方表 91001 核对。测试通过 `Dio_Host` 注入和回读电平，不据此推断真实引脚方向、电气行为或并发时序。

### 静态契约

- 已核对（runtime/mcal/Dio/include/Dio.h 不提供硬件初始化或端口配置入口，src/Dio.c 包含 Det.h 并通过 dio_report_det 调用 Det_ReportError）：SWS_Dio_00001, 00061, 00194, 00140。
- 已核对（Dio.h 引入 Std_Types.h 并定义四种开发错误值 0x0A、0x14、0x1F、0x20）：SWS_Dio_00131, 91001。
- 已核对（Dio.h 的通道号、端口号及端口值均为 uint32，Dio.c 使用 32 位端口）：SWS_Dio_00015, 00018, 00024, 00103, 00182, 00183, 00186。
- 已核对（Dio.h 的组结构含 mask、offset、port，Dio_LevelType 为 uint8，电平取 STD_LOW 和 STD_HIGH）：SWS_Dio_00021, 00023, 00184, 00185。
- 已核对（Dio.h 的八个标准原型和重入声明与 Dio.c 的服务号 0x00–0x05、0x12、0x11 对应）：SWS_Dio_00133–00139, 00190。
- 已核对（core/src/definitions/builtin_io.rs 声明预编译档的 General、Config、Port、Channel 和 ChannelGroup 层次，emit/ecu_config/dio.rs 输出预编译常量）：SWS_Dio_00129, ECUC_Dio_00154, 00141, 00144, 00146, 00148, 00152。
- 已核对（core/src/integration/inspect/dio.rs 按端口 ID 排序，以通道 ID 对 32 取余确定位号。位号和端口槽位均无独立配置项）：SWS_Dio_00180, 00181。

### 适用边界

- 不适用（归属：Port 驱动的初始化、方向配置以及调用方使用符号名的义务）：SWS_Dio_00102, 00127, 00002, 00017, 00020, 00022。
- 不适用（归属：物理 MCU 引脚、硬件寄存器分组、直接回读及方向切换锁存）：SWS_Dio_00063, 00128, 00053, 00083, 00109。
- 不适用（归属：混合端口宽度，虚拟端口统一为 32 位）：SWS_Dio_00104, 00105。
- 不适用（归属：官方清单标记为不适用）：SWS_Dio_NA_00195。
- 不适用（配置：ECUC_Dio_00155）：ECUC_Dio_00155。掩码写端口。
- 不适用（配置：ECUC_Dio_00156）：ECUC_Dio_00156–00159, SWS_Dio_00206–00211。分区映射及其子集和基数约束。

### 已知差距

- 差距 #1101：SWS_Dio_00004, 00012, 00029, 00035, 00040, 00064, 00070, 00079, 00108, 00192, 00193。Dio.c 的读写和翻转共享同一锁存值，配置没有输入方向字段，无法保持输入位或区分输入与输出。
- 差距 #1101：SWS_Dio_00005, 00060。访问由 DIO_STATE 独占区保护，现有测试只检查进出配对，未验证并发重入和读改写一致性。
- 差距 #1101：SWS_Dio_00056, 00114, ECUC_Dio_00150, 00151。inspect/dio.rs 只检查非零掩码与偏移界限，未校验连续性或最低置位。dio_valid_group 也未校验指针是否来自配置组。
- 差距 #1101：ECUC_Dio_00149。生成器只接受 C 标识符并自行构造取址表达式，未支持配置直接给出的地址表达式。
- 差距 #1101：ECUC_Dio_00153, 00143。Dio_Cfg.h 输出开关，Dio.c 仍无条件提供 FlipChannel 和 GetVersionInfo。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Dio/include/Dio_Version.h` 中 `DIO_AR_RELEASE_REVISION_VERSION`、`DIO_SW_MAJOR_VERSION`、`DIO_SW_MINOR_VERSION`、`DIO_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Dio 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Dio/include/Dio_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Dio 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Dio/include/Dio_MemMap.h` 中 `#undef DIO_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef DIO_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef DIO_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef DIO_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef DIO_START_SEC_CODE`、`#undef DIO_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
