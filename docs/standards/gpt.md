# Gpt

固定依据为 [AUTOSAR CP R24-11 GPT Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_GPTDriver.pdf)（模块 ID `100`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时驱动**（`runtime/mcal/Gpt/`）：纯 C99、零宿主机头（适配裸机 Cortex-M 交叉编译），提供 `Gpt_GetVersionInfo`、`Gpt_Init`、`Gpt_DeInit`、`Gpt_GetTimeElapsed`、`Gpt_GetTimeRemaining`、`Gpt_StartTimer`、`Gpt_StopTimer`、`Gpt_EnableNotification`、`Gpt_DisableNotification`、`Gpt_SetMode`；按 `SWS_Gpt_91000`／`91001` 报告 DET 开发与运行时错误；按 [ADR 0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md) 在 `GPT_STATE` 独占区外调用 `Det` 与通道通知回调。
- **宿主机确定性时钟桥接**（`runtime/host/include/Gpt_Host.h`）：提供纯整数 `Gpt_HostAdvanceTicks` 与 `Gpt_HostAdvanceNanoseconds` 推进入口，支持多频率通道与亚毫秒余数精确累积。
- **ECUC 与代码生成**：支持 `GptChannelConfigSet`／`GptChannelConfiguration`（`GptChannelId`、`GptChannelMode`、`GptChannelTickFrequency`、`GptChannelTickValueMax`、`GptEnableWakeup`、`GptNotification`、`GptChannelClkSrcRef`）、`GptConfigurationOfOptApiServices` 与 `GptDriverConfiguration`／`GptClockReferencePoint`；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `Gpt_Cfg.h`（含 `GptConf_GptChannelConfiguration_*`）与 `Gpt_PBcfg.c`；支持 `OsCounter/OsDriver/OsGptChannelRef` 硬件计数器绑定。

## 拒绝与未覆盖范围

- **唤醒与预定义定时器**：`GptEnableWakeup=true`、`GptWakeupFunctionalityApi=true`、`GptReportWakeupSource=true`、`GptPredefTimer100us32bitEnable=true`、`GptPredefTimer1usEnablingGrade != GPT_PREDEF_TIMER_1US_DISABLED` 在所属容器以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；`GptWakeupConfiguration` 及多核分区引用（`GptChannelEcucPartitionRef`、`GptEcucPartitionRef`、`GptKernelEcucPartitionRef`）未列入内置定义，按 `DEFINITION_UNKNOWN`／`REFERENCE_UNRESOLVED` 拒绝。
- **条款清单**：`SWS_GPTDriver` 尚未导入全量 `core/resources/requirements/SWS_GPTDriver.json` 逐条审计清单；本模块当前聚焦 OS 硬件计数器绑定与核心通道生命周期，唤醒源、预定义定时器、真实 MCU 硬件外设寄存器及全量条款核算留待后续专门审计。

## MISRA 记录

本表列出 GPT 公开头与内存映射协议的固定类别记录；现行门禁边界见 [ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)。

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Gpt/include/Gpt_Version.h` 中 `GPT_AR_RELEASE_REVISION_VERSION`、`GPT_SW_MAJOR_VERSION`、`GPT_SW_MINOR_VERSION`、`GPT_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Gpt 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Gpt/include/Gpt_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Gpt 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Gpt/include/Gpt_MemMap.h` 中 `#undef GPT_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef GPT_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef GPT_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef GPT_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef GPT_START_SEC_CODE`、`#undef GPT_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
