# Pwm

固定依据为 [AUTOSAR CP R24-11 PWM Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_PWMDriver.pdf)（模块 ID `121`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时驱动**（`runtime/mcal/Pwm/`）：纯 C99、零宿主机头，提供 `Pwm_Init`、`Pwm_DeInit`、`Pwm_GetVersionInfo`、`Pwm_SetDutyCycle`、`Pwm_SetPeriodAndDuty`、`Pwm_SetOutputToIdle`、`Pwm_GetOutputState`；严格执行 `0x0000`–`0x8000` 占空比语义、`PWM_VARIABLE_PERIOD`/`PWM_FIXED_PERIOD` 周期变更约束、极性与空闲态输出推导，并在 `PWM_STATE` 独占区外上报 DET。
- **宿主机观测桥接**（`runtime/host/include/Pwm_Host.h`、`runtime/host/src/Pwm_Host.c`）：经纯 C 回调头 `Pwm_Cbk.h` 原子回读通道占空比、周期、空闲态与有效输出电平，`runtime/mcal/Pwm/` 零 `*Host*` 头依赖。
- **ECUC 与代码生成**：支持 `PwmGeneral`、`PwmConfigurationOfOptApiServices` 与 `PwmChannelConfigSet/PwmChannel`（联动 `McuClockReferencePoint` 计算默认周期 tick）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `Pwm_Cfg.h`、`Pwm_PBcfg.c` 与 `SchM_Pwm.h`。

## 拒绝与未覆盖范围

- **移相通道、边沿通知与低功耗**：`PwmNotificationSupported=true`、`PwmLowPowerStatesSupport=true`、`PwmPowerStateAsynchTransitionMode=true`、`PwmChannelClass=PWM_FIXED_PERIOD_SHIFTED` 与非空 `PwmNotification` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；多核分区与电源状态容器按 `DEFINITION_UNKNOWN` 拒绝；物理 PWM 定时器硬件通道与死区控制留待 M5 实板取证；`SWS_PWMDriver` 尚未导入全量 `requirements/*.json` 清单。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Pwm/include/Pwm_Version.h` 中 `PWM_AR_RELEASE_REVISION_VERSION`、`PWM_SW_MAJOR_VERSION`、`PWM_SW_MINOR_VERSION`、`PWM_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Pwm 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Pwm/include/Pwm_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Pwm 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Pwm/include/Pwm_MemMap.h` 中 `#undef PWM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef PWM_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef PWM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef PWM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef PWM_START_SEC_CODE`、`#undef PWM_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
