# Wdg

固定依据为 [AUTOSAR CP R24-11 Watchdog Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_WatchdogDriver.pdf)（模块 ID `102`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时驱动**（`runtime/mcal/Wdg/`）：纯 C99、零宿主机头，提供 `Wdg_Init`、`Wdg_SetMode`、`Wdg_SetTriggerCondition`、`Wdg_GetVersionInfo`，按 [ADR 0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md) 在 `WDG_STATE` 独占区外报告 `Det` 开发错误；`timeout = 0` 或倒计时归零立即锁存复位标志。
- **宿主机虚拟看门狗桥接**（`runtime/host/include/Wdg_Host.h`）：提供 `Wdg_HostAdvanceMs` 与 `Wdg_HostGetState`，确定性推进并观测工作模式、剩余倒计时、喂狗次数与超时复位标志。
- **ECUC 与代码生成**：支持 `WdgGeneral`、`WdgPublishedInformation` 与 `WdgSettingsConfig`（含 `WdgSettingsOff`／`Slow`／`Fast`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `Wdg_Cfg.h`、`Wdg_PBcfg.c` 与 `SchM_Wdg.h`。

## 拒绝与未覆盖范围

- **外部硬件看门狗与多核分区**：`WdgExternalConfiguration`（SPI/DIO/I2C 外部看门狗）与 `WdgEcucPartitionRef` 未列入内置定义，按 `DEFINITION_UNKNOWN` 拒绝；物理芯片看门狗复位引脚留待 M5 实板取证；`SWS_WatchdogDriver` 尚未导入全量 `requirements/*.json` 清单。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Wdg/include/Wdg_Version.h` 中 `WDG_AR_RELEASE_REVISION_VERSION`、`WDG_SW_MAJOR_VERSION`、`WDG_SW_MINOR_VERSION`、`WDG_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Wdg 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Wdg/include/Wdg_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Wdg 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Wdg/include/Wdg_MemMap.h` 中 `#undef WDG_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef WDG_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef WDG_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef WDG_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef WDG_START_SEC_CODE`、`#undef WDG_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
