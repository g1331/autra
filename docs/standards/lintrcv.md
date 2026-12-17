# LinTrcv

固定依据为 [AUTOSAR CP R24-11 LIN Transceiver Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_LINTransceiverDriver.pdf)（模块 ID `64`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时状态机**（`runtime/bsw/comm/LinTrcv/`）：纯 C99、零宿主机头，复用 `Lin_GeneralTypes.h` 中的标准 `LinTrcv_TrcvModeType`、`LinTrcv_TrcvWakeupModeType`、`LinTrcv_TrcvWakeupReasonType`，提供 `LinTrcv_Init`、`LinTrcv_GetVersionInfo`、`LinTrcv_SetOpMode`、`LinTrcv_GetOpMode`、`LinTrcv_GetBusWuReason`、`LinTrcv_SetWakeupMode`、`LinTrcv_CheckWakeup`；初始化进入 `LINTRCV_TRCV_MODE_SLEEP`，支持 `NORMAL`/`STANDBY`/`SLEEP` 切换，配置 `EcuM` 时在 `LINTRCV_STATE` 独占区外经 `EcuM_SetWakeupEvent` 上报唤醒事件。
- **宿主机唤醒激励桥接**（`runtime/host/include/LinTrcv_Host.h`、`runtime/host/src/LinTrcv_Host.c`）：经纯 C 回调入口 `LinTrcv_Cbk.h` 注入总线或引脚唤醒事件，`runtime/bsw/comm/LinTrcv/` 零 `*Host*` 头依赖。
- **ECUC 与代码生成**：支持 `LinTrcvGeneral` 与 `LinTrcvChannel`（含 `LinTrcvWakeupSourceRef` 联动 `EcuMWakeupSource`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `LinTrcv_Cfg.h`、`LinTrcv_PBcfg.c` 与 `SchM_LinTrcv.h`。

## 拒绝与未覆盖范围

- **硬件访问引脚与定时参数**：`LinTrcvAccess`（DIO/SPI 硬件引脚）、`LinTrcvIcuChannelRef`、`LinTrcvTimerType`/`LinTrcvWaitTime` 及多核分区引用未列入内置定义，按 `DEFINITION_UNKNOWN` 拒绝；物理收发器休眠唤醒电流留待 M5 实板取证；`SWS_LINTransceiverDriver` 尚未导入全量 `requirements/*.json` 清单。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/LinTrcv/include/LinTrcv_Version.h` 中 `LINTRCV_AR_RELEASE_REVISION_VERSION`、`LINTRCV_SW_MAJOR_VERSION`、`LINTRCV_SW_MINOR_VERSION`、`LINTRCV_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，LinTrcv 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/LinTrcv/include/LinTrcv_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，LinTrcv 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/LinTrcv/include/LinTrcv_MemMap.h` 中 `#undef LINTRCV_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LINTRCV_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LINTRCV_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LINTRCV_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LINTRCV_START_SEC_CODE`、`#undef LINTRCV_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
