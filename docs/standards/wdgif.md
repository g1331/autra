# WdgIf

固定依据为 [AUTOSAR CP R24-11 Watchdog Interface](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_WatchdogInterface.pdf)（模块 ID `43`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **静态路由层**（`runtime/bsw/sys/WdgIf/`）：纯 C99、零宿主机头，发布 `WdgIf_ModeType`（`WDGIF_OFF_MODE`／`SLOW_MODE`／`FAST_MODE`），实现 `WdgIf_GetVersionInfo`、`WdgIf_SetMode`、`WdgIf_SetTriggerCondition` 按静态路由表分派至下层 `Wdg` 驱动，无效设备索引或空指针上报 `Det`。
- **ECUC 与代码生成**：支持 `WdgIfGeneral` 与 `WdgIfDevice`（`WdgIfDeviceIndex`、`WdgIfDriverRef`），双模式生成 `WdgIf_Cfg.h` 与 `WdgIf_PBcfg.c`。

## 拒绝与未覆盖范围

- **多驱动异构并发**：当前绑定单实例 `Wdg` 虚拟驱动（多路设备可共享静态路由）。

## R24-11 条款核算

[官方目录](../../core/resources/requirements/SWS_WatchdogInterface.json)按条目计数。运行证据见 `tests/c/test_wdg_stack.c`。接口表核对声明、服务号与公开头，行为和配置限制另列。

### 路由与声明

- 已核对（`WdgIf.h` 定义设备与指针错误 0x01、0x03，经 `WdgIf_Types.h` 引入三种模式及标准类型）：SWS_WdgIf_00006, 00041, 00061。
- 已核对（`WdgIf.h` 与 `WdgIf.c` 的版本查询服务 0x03，`Det.h` 提供开发错误接口）：SWS_WdgIf_00046, 00048。
- 已核对（`emit/ecu_config/watchdog.rs` 将 `Wdg.h` 的两个驱动入口绑定到设备表）：SWS_WdgIf_00047。
- `WdgIf.h` 将两个写接口声明为不同设备可重入，官方表列为不可重入。差距 #1059：SWS_WdgIf_00042, 00044。
- `inspect/watchdog.rs` 仅查重并排序，允许稀疏索引。单设备仍走 `wdgif_find_device`，多设备线性查找的效率未验证。差距 #1059：SWS_WdgIf_00013, 00018, 00019, 00020。

### 配置

- 已核对（`core/src/definitions/builtin_system_watchdog.rs` 中一个 General、至少一个 Device，DET 布尔值默认关闭，设备索引为 0–255，引用唯一 WdgGeneral；`watchdog.rs` 生成设备符号）：ECUC_WdgIf_00001, 00002, 00005, 00006, 00007。
- 尚未证明只接受预编译变体。版本开关未裁剪 API，生成注释将版本开关误标为设备索引编号。差距 #1059：ECUC_WdgIf_00033, 00003。
- 不适用（归属：官方文档自身排除的上游需求集合）：SWS_WdgIf_NA_00999。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/sys/WdgIf/include/WdgIf_Version.h` 中 `WDGIF_AR_RELEASE_REVISION_VERSION`、`WDGIF_SW_MAJOR_VERSION`、`WDGIF_SW_MINOR_VERSION`、`WDGIF_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，WdgIf 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/sys/WdgIf/include/WdgIf_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，WdgIf 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/sys/WdgIf/include/WdgIf_MemMap.h` 中 `#undef WDGIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef WDGIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef WDGIF_START_SEC_CODE`、`#undef WDGIF_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
