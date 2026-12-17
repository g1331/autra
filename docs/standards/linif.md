# LinIf

固定依据为 [AUTOSAR CP R24-11 LIN Interface](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_LINInterface.pdf)（模块 ID `62`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **主节点调度与帧路由**（`runtime/bsw/comm/LinIf/`）：纯 C99、零宿主机头，提供 `LinIf_Init`、`LinIf_GetVersionInfo`、`LinIf_MainFunction`、`LinIf_MainFunctionChannel`、`LinIf_ScheduleRequest`、`LinIf_GotoSleep`、`LinIf_Wakeup`、`LinIf_Transmit` 及 `LinIf_{Set,Get}Trcv*` 收发器代理接口；支持 `NULL_SCHEDULE`（0）与业务调度表（`RUN_CONTINUOUS` / `RUN_ONCE`）按时隙倒计时切换推进、无条件帧 Tx/Rx 经标准 `PduR_LinIf.{h}`（`PduR_LinIfRxIndication`、`PduR_LinIfTxConfirmation`、`PduR_LinIfTriggerTransmit`）对接 `PduR`/`Com`，以及基础诊断主请求 `0x3C`（MRF）与从响应 `0x3D`（SRF）调度收发与路由钩子；全部下层/上层/DET 调用严格位于 `LINIF_STATE` 独占区之外。
- **ECUC 与代码生成**：支持 `LinIfGeneral`、`LinIfGlobalConfig/LinIfChannel`（含 `LinIfNodeType/LinIfMaster`、`LinIfFrame`、`LinIfScheduleTable/LinIfEntry`、`LinIfTransceiverDrvConfig`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `LinIf_Cfg.h`、`LinIf_PBcfg.c` 与 `SchM_LinIf.h`。

## 拒绝与未覆盖范围

- **从节点、偶发/事件触发帧与完整 LinTp**：`LinIfSlave`、`LinIfTpSupported=true`、`LinIfBusMirroringSupported=true`、`LinIfMultipleDriversSupported=true`、`LinIfMultipleTrcvDriverSupported=true`、`LinIfNcOptionalRequestSupported=true`、`EVENT_TRIGGERED`/`SPORADIC` 及节点配置帧类型均以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；完整 LinTp 多帧分段重组与从节点响应错误位管理不在本阶段范围内；`SWS_LINInterface` 尚未导入全量 `requirements/*.json` 清单。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/LinIf/include/LinIf_Version.h` 中 `LINIF_AR_RELEASE_REVISION_VERSION`、`LINIF_SW_MAJOR_VERSION`、`LINIF_SW_MINOR_VERSION`、`LINIF_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，LinIf 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/LinIf/include/LinIf_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，LinIf 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/LinIf/include/LinIf_MemMap.h` 中 `#undef LINIF_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LINIF_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LINIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LINIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LINIF_START_SEC_CODE`、`#undef LINIF_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
