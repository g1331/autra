# EcuM

固定依据为 [AUTOSAR CP R24-11 ECU State Manager](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_ECUStateManager.pdf)（模块 ID `10`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时状态机**（`runtime/bsw/sys/EcuM/`）：纯 C99、零宿主机头，提供 `EcuM_GetVersionInfo`、`EcuM_Init`、`EcuM_StartupTwo`、`EcuM_RequestRUN`、`EcuM_ReleaseRUN`、`EcuM_RequestPOST_RUN`、`EcuM_ReleasePOST_RUN`、`EcuM_SelectShutdownTarget`、`EcuM_GetShutdownTarget`、`EcuM_GoDownHaltPoll`、`EcuM_Shutdown`、`EcuM_SetWakeupEvent`、`EcuM_ValidateWakeupEvent`、`EcuM_GetPendingWakeupEvents`、`EcuM_GetValidatedWakeupEvents`、`EcuM_GetExpiredWakeupEvents`、`EcuM_ClearWakeupEvent`、`EcuM_GetState`、`EcuM_MainFunction`；按 [ADR 0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md) 在 `ECUM_STATE` 独占区外执行 `Det`、阶段钩子与 `ComM_EcuM_WakeUpIndication`。
- **ECUC 与代码生成**：支持 `EcuMGeneral`、`EcuMFlexGeneral`、`EcuMConfiguration`（`EcuMCommonConfiguration`、`EcuMDefaultShutdownTarget`、`EcuMSleepMode`、`EcuMWakeupSource`、`EcuMFlexConfiguration`、`EcuMFlexUserConfig`、`EcuMGoDownAllowedUsers`、`EcuMResetMode`、`EcuMShutdownCause`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `EcuM_Cfg.h`、`EcuM_PBcfg.c` 与 `SchM_EcuM.h`。无 `EcuM` 配置的既有工程保持原 `Ecu_Target`／持久化行为不变。

## 拒绝与未覆盖范围

- **闹钟、复位环路与可编程中断**：`EcuMAlarmClockPresent=true`、`EcuMResetLoopDetection=true`、`EcuMSetProgrammableInterrupts=true` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；多核分区引用（`EcuMPartitionRef`、`EcuMFlexEcucPartitionRef`）、`EcuMComMPNCRef`、`EcuMAlarmClock`、`EcuMSetClockAllowedUsers` 与 `EcuMDriverInitList*` 未列入内置定义，按 `DEFINITION_UNKNOWN` 拒绝。
- **条款清单**：`SWS_ECUStateManager` 尚未导入全量 `core/resources/requirements/SWS_ECUStateManager.json` 逐条审计清单；物理 MCU 睡眠/唤醒硬件电源管理留待 M5 实板取证。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/sys/EcuM/include/EcuM_Version.h` 中 `ECUM_AR_RELEASE_REVISION_VERSION`、`ECUM_SW_MAJOR_VERSION`、`ECUM_SW_MINOR_VERSION`、`ECUM_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，EcuM 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/sys/EcuM/include/EcuM_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，EcuM 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/sys/EcuM/include/EcuM_MemMap.h` 中 `#undef ECUM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef ECUM_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef ECUM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef ECUM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef ECUM_START_SEC_CODE`、`#undef ECUM_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
