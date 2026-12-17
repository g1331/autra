# Lin

固定依据为 [AUTOSAR CP R24-11 LIN Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_LINDriver.pdf)（模块 ID `82`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时协议与驱动**（`runtime/mcal/Lin/`）：纯 C99、零宿主机头，在 `Lin_GeneralTypes.h` 定义标准 `Lin_FramePidType`、`Lin_FrameCsModelType`、`Lin_FrameResponseType`、`Lin_FrameDlType`、`Lin_PduType`、`Lin_StatusType`、`Lin_SlaveErrorType` 及 `LinTrcv_*` 类型，提供 `Lin_Init`、`Lin_GetVersionInfo`、`Lin_SendFrame`、`Lin_GoToSleep`、`Lin_GoToSleepInternal`、`Lin_Wakeup`、`Lin_WakeupInternal`、`Lin_GetStatus`、`Lin_CheckWakeup`；实现 LIN 2.1 / 2.2 受保护标识符（PID）奇偶校验位（P0/P1）与 Classic / Enhanced 校验和计算与核验；配置 `EcuM` 时在 `LIN_STATE` 独占区外经 `EcuM_SetWakeupEvent` 上报唤醒事件。
- **宿主机虚拟 LIN 总线桥接**（`runtime/host/include/Lin_Host.h`、`runtime/host/src/Lin_Host.c`）：经纯 C 回调入口 `Lin_Cbk.h` 观测主节点发送帧、按帧 ID 注入模拟从节点响应（含坏校验和故障注入）及注入睡眠唤醒脉冲，`runtime/mcal/Lin/` 零 `*Host*` 头依赖。
- **ECUC 与代码生成**：支持 `LinGeneral` 与 `LinGlobalConfig/LinChannel`（含 `LinClockRef` 绑定 `McuClockReferencePoint` 及可选 `LinChannelEcuMWakeupSource` 绑定 `EcuMWakeupSource`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `Lin_Cfg.h`、`Lin_PBcfg.c` 与 `SchM_Lin.h`。

## 拒绝与未覆盖范围

- **从节点与硬件波形**：`LinNodeType=SLAVE` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；多核分区引用与 `LinDemEventParameterRefs` 未列入当前支持范围；物理 LIN 显性/隐性电平波形、从节点自动波特率同步与总线短路保护留待 M5 实板取证；`SWS_LINDriver` 尚未导入全量 `requirements/*.json` 清单。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.3 | `runtime/mcal/Lin/include/Lin_GeneralTypes.h` 中 `Lin_SlaveErrorType` | SWS_Lin_91140 要求在公共共享类型头 `Lin_GeneralTypes.h` 中发布的标准枚举。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Lin 技术复核待完成 |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Lin/include/Lin_Version.h` 中 `LIN_AR_RELEASE_REVISION_VERSION`、`LIN_SW_MAJOR_VERSION`、`LIN_SW_MINOR_VERSION`、`LIN_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Lin 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Lin/include/Lin_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Lin 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Lin/include/Lin_MemMap.h` 中 `#undef LIN_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LIN_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LIN_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LIN_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LIN_START_SEC_CODE`、`#undef LIN_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
