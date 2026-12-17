# Adc

固定依据为 [AUTOSAR CP R24-11 ADC Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_ADCDriver.pdf)（模块 ID `123`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时驱动**（`runtime/mcal/Adc/`）：纯 C99、零宿主机头，提供 `Adc_Init`、`Adc_DeInit`、`Adc_GetVersionInfo`、`Adc_SetupResultBuffer`、`Adc_StartGroupConversion`、`Adc_StopGroupConversion`、`Adc_ReadGroup`、`Adc_GetGroupStatus`、`Adc_EnableGroupNotification`、`Adc_DisableGroupNotification`；严格执行 `ADC_IDLE`/`ADC_BUSY`/`ADC_COMPLETED`/`ADC_STREAM_COMPLETED` 组状态机、单次/连续转换与线性/环形流缓冲语义，在 `ADC_STATE` 独占区外调用 DET 与完成通知回调。
- **宿主机激励与完成触发桥接**（`runtime/host/include/Adc_Host.h`、`runtime/host/src/Adc_Host.c`）：经纯 C 回调头 `Adc_Cbk.h` 注入按通道模拟采样值并确定性完成一轮组采样，`runtime/mcal/Adc/` 零 `*Host*` 头依赖。
- **ECUC 与代码生成**：支持 `AdcGeneral`、`AdcPublishedInformation` 与 `AdcConfigSet/AdcHwUnit/{AdcChannel,AdcGroup}`；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `Adc_Cfg.h`、`Adc_PBcfg.c` 与 `SchM_Adc.h`。

## 拒绝与未覆盖范围

- **硬件触发、优先级队列、限值检查与低功耗**：`AdcEnableLimitCheck=true`、`AdcEnableQueuing=true`、`AdcHwTriggerApi=true`、`AdcLowPowerStatesSupport=true`、`AdcPowerStateAsynchTransitionMode=true`、`AdcPriorityImplementation != ADC_PRIORITY_NONE`、`AdcResultAlignment != ADC_ALIGN_RIGHT`、`AdcChannelValueSigned=true`、`AdcChannelLimitCheck=true`、`AdcGroupTriggSrc=ADC_TRIGG_SRC_HW` 及 `AdcGroupPriority`/`AdcGroupReplacement`/`AdcHwTrigSignal`/`AdcHwTrigTimer` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；多核分区与电源状态容器按 `DEFINITION_UNKNOWN` 拒绝；物理 ADC 校准与模拟噪声特性留待 M5 实板取证；`SWS_ADCDriver` 尚未导入全量 `requirements/*.json` 清单。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Adc/include/Adc_Version.h` 中 `ADC_AR_RELEASE_REVISION_VERSION`、`ADC_SW_MAJOR_VERSION`、`ADC_SW_MINOR_VERSION`、`ADC_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Adc 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Adc/include/Adc_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Adc 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Adc/include/Adc_MemMap.h` 中 `#undef ADC_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef ADC_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef ADC_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef ADC_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef ADC_START_SEC_CODE`、`#undef ADC_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
