# LinSM

固定依据为 [AUTOSAR CP R24-11 LIN State Manager](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_LINStateManager.pdf)（模块 ID `141`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **通信状态机与超时重试**（`runtime/bsw/comm/LinSM/`）：纯 C99、零宿主机头，提供 `LinSM_Init`、`LinSM_GetVersionInfo`、`LinSM_MainFunction`、`LinSM_RequestComMode`、`LinSM_GetCurrentComMode`、`LinSM_ScheduleRequest` 及 `LinSM_Cbk.h` 确认回调（`LinSM_WakeupConfirmation`、`LinSM_GotoSleepConfirmation`、`LinSM_ScheduleRequestConfirmation`）；实现 `LINSM_NO_COM` / `LINSM_FULL_COM` 状态转移、等待 `LinIf` 确认超时重试（`LinSMConfirmationTimeout`、`LinSMModeRequestRepetitionMax`）及运行时超时上报（`LINSM_E_CONFIRMATION_TIMEOUT`），并在 `LINSM_STATE` 独占区外与 `ComM`（`COMM_BUS_TYPE_LIN`、`ComM_BusSM_ModeIndication`）和 `BswM`（`BswM_LinSM_CurrentState`、`BswM_LinSM_CurrentSchedule`）联动。
- **ECUC 与代码生成**：支持 `LinSMGeneral` 与 `LinSMConfigSet/LinSMChannel/LinSMSchedule`；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `LinSM_Cfg.h`、`LinSM_PBcfg.c` 与 `SchM_LinSM.h`。

## 拒绝与未覆盖范围

- **从节点模式**：`LinSMNodeType=SLAVE` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；`LinSM_GotoSleepIndication` 从节点休眠指示路径不在当前主节点剖面内；`SWS_LINStateManager` 尚未导入全量 `requirements/*.json` 清单。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/LinSM/include/LinSM_Version.h` 中 `LINSM_AR_RELEASE_REVISION_VERSION`、`LINSM_SW_MAJOR_VERSION`、`LINSM_SW_MINOR_VERSION`、`LINSM_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，LinSM 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/LinSM/include/LinSM_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，LinSM 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/LinSM/include/LinSM_MemMap.h` 中 `#undef LINSM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LINSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LINSM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LINSM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LINSM_START_SEC_CODE`、`#undef LINSM_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
