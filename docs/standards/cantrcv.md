# CanTrcv

固定依据为 [AUTOSAR CP R24-11 CAN Transceiver Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_CANTransceiverDriver.pdf)（模块 ID `70`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时状态机**（`runtime/bsw/comm/CanTrcv/`）：纯 C99、零宿主机头，在 `Can_GeneralTypes.h` 补齐标准 `CanTrcv_TrcvModeType`、`CanTrcv_TrcvWakeupModeType`、`CanTrcv_TrcvWakeupReasonType`，提供 `CanTrcv_Init`、`CanTrcv_GetVersionInfo`、`CanTrcv_SetOpMode`、`CanTrcv_GetOpMode`、`CanTrcv_GetBusWuReason`、`CanTrcv_SetWakeupMode`、`CanTrcv_CheckWakeup`、`CanTrcv_MainFunction`；严格执行 `NORMAL`/`STANDBY`/`SLEEP` 合法转移规则，配置 `EcuM` 时在 `CANTRCV_STATE` 独占区外经 `EcuM_SetWakeupEvent` 上报唤醒事件。
- **宿主机唤醒激励桥接**（`runtime/host/include/CanTrcv_Host.h`、`runtime/host/src/CanTrcv_Host.c`）：经纯 C 回调入口 `CanTrcv_Cbk.h` 注入总线或引脚唤醒事件，`runtime/bsw/comm/CanTrcv/` 零 `*Host*` 头依赖。
- **ECUC 与代码生成**：支持 `CanTrcvGeneral` 与 `CanTrcvConfigSet/CanTrcvChannel`（含 `CanTrcvWakeupSourceRef` 联动 `EcuMWakeupSource`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `CanTrcv_Cfg.h`、`CanTrcv_PBcfg.c` 与 `SchM_CanTrcv.h`。

## 拒绝与未覆盖范围

- **选择性唤醒、电源控制与硬件访问引脚**：`CanTrcvHwPnSupport=true`、`CanTrcvControlsPowerSupply=true` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；`CanTrcvPartialNetwork`、`CanXLTrcvChannel`、`CanTrcvAccess`（DIO/SPI 硬件引脚）及多核分区引用未列入内置定义，按 `DEFINITION_UNKNOWN` 拒绝；物理收发器休眠唤醒电流留待 M5 实板取证；`SWS_CANTransceiverDriver` 尚未导入全量 `requirements/*.json` 清单。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/CanTrcv/include/CanTrcv_Version.h` 中 `CANTRCV_AR_RELEASE_REVISION_VERSION`、`CANTRCV_SW_MAJOR_VERSION`、`CANTRCV_SW_MINOR_VERSION`、`CANTRCV_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，CanTrcv 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/CanTrcv/include/CanTrcv_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，CanTrcv 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/CanTrcv/include/CanTrcv_MemMap.h` 中 `#undef CANTRCV_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef CANTRCV_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef CANTRCV_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef CANTRCV_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef CANTRCV_START_SEC_CODE`、`#undef CANTRCV_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
