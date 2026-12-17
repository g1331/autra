# WdgIf

固定依据为 [AUTOSAR CP R24-11 Watchdog Interface](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_WatchdogInterface.pdf)（模块 ID `43`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **静态路由层**（`runtime/bsw/sys/WdgIf/`）：纯 C99、零宿主机头，发布 `WdgIf_ModeType`（`WDGIF_OFF_MODE`／`SLOW_MODE`／`FAST_MODE`），实现 `WdgIf_GetVersionInfo`、`WdgIf_SetMode`、`WdgIf_SetTriggerCondition` 按静态路由表分派至下层 `Wdg` 驱动，无效设备索引或空指针上报 `Det`。
- **ECUC 与代码生成**：支持 `WdgIfGeneral` 与 `WdgIfDevice`（`WdgIfDeviceIndex`、`WdgIfDriverRef`），双模式生成 `WdgIf_Cfg.h` 与 `WdgIf_PBcfg.c`。

## 拒绝与未覆盖范围

- **多驱动异构并发与条款清单**：当前绑定单实例 `Wdg` 虚拟驱动（多路设备可共享静态路由）；`SWS_WatchdogInterface` 尚未导入全量 `requirements/*.json` 逐条审计清单。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/sys/WdgIf/include/WdgIf_Version.h` 中 `WDGIF_AR_RELEASE_REVISION_VERSION`、`WDGIF_SW_MAJOR_VERSION`、`WDGIF_SW_MINOR_VERSION`、`WDGIF_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，WdgIf 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/sys/WdgIf/include/WdgIf_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，WdgIf 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/sys/WdgIf/include/WdgIf_MemMap.h` 中 `#undef WDGIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef WDGIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef WDGIF_START_SEC_CODE`、`#undef WDGIF_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
