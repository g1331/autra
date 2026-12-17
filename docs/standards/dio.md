# Dio

固定依据为 [AUTOSAR CP R24-11 DIO Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_DIODriver.pdf)（模块 ID `120`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时驱动**（`runtime/mcal/Dio/`）：纯 C99、零宿主机头，按 R24-11 `SWS_DIODriver` 保持无 `Dio_Init` 预编译配置契约（`extern const Dio_ConfigType Dio_Config`），提供 `Dio_GetVersionInfo`、`Dio_ReadChannel`、`Dio_WriteChannel`、`Dio_FlipChannel`、`Dio_ReadPort`、`Dio_WritePort`、`Dio_ReadChannelGroup`、`Dio_WriteChannelGroup`；实现 `DIO_E_PARAM_INVALID_CHANNEL_ID`（`0x0A`）、`DIO_E_PARAM_INVALID_PORT_ID`（`0x14`）、`DIO_E_PARAM_INVALID_GROUP`（`0x1F`）、`DIO_E_PARAM_POINTER`（`0x20`）开发错误检查，并在 `DIO_STATE` 独占区外上报 DET。
- **宿主机激励与观测桥接**（`runtime/host/include/Dio_Host.h`、`runtime/host/src/Dio_Host.c`）：经纯 C 回调头 `Dio_Cbk.h` 注入引脚与端口电平并回读当前锁存状态，`runtime/mcal/Dio/` 零 `*Host*` 头依赖。
- **ECUC 与代码生成**：支持 `DioGeneral` 与 `DioConfig/DioPort`（`DioPortId`、`DioChannel/DioChannelId`、`DioChannelGroup/DioChannelGroupIdentification|DioPortMask|DioPortOffset`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `Dio_Cfg.h`、`Dio_PBcfg.c` 与 `SchM_Dio.h`。

## 拒绝与未覆盖范围

- **掩码写端口与多核分区**：`DioMaskedWritePortApi=true` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；多核分区引用（`DioEcucPartitionRef`、`DioPortEcucPartitionRef`、`DioChannelEcucPartitionRef`、`DioChannelGroupEcucPartitionRef`）未列入内置定义，按 `DEFINITION_UNKNOWN` 拒绝；物理芯片引脚电气特性与寄存器映射留待 M5 实板取证；`SWS_DIODriver` 尚未导入全量 `requirements/*.json` 清单。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Dio/include/Dio_Version.h` 中 `DIO_AR_RELEASE_REVISION_VERSION`、`DIO_SW_MAJOR_VERSION`、`DIO_SW_MINOR_VERSION`、`DIO_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Dio 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Dio/include/Dio_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Dio 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Dio/include/Dio_MemMap.h` 中 `#undef DIO_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef DIO_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef DIO_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef DIO_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef DIO_START_SEC_CODE`、`#undef DIO_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
