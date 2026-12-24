# Wdg

固定依据为 [AUTOSAR CP R24-11 Watchdog Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_WatchdogDriver.pdf)（模块 ID `102`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时驱动**（`runtime/mcal/Wdg/`）：纯 C99、零宿主机头，提供 `Wdg_Init`、`Wdg_SetMode`、`Wdg_SetTriggerCondition`、`Wdg_GetVersionInfo`，按 [ADR 0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md) 在 `WDG_STATE` 独占区外报告 `Det` 开发错误；`timeout = 0` 或倒计时归零立即锁存复位标志。
- **宿主机虚拟看门狗桥接**（`runtime/host/include/Wdg_Host.h`）：提供 `Wdg_HostAdvanceMs` 与 `Wdg_HostGetState`，确定性推进并观测工作模式、剩余倒计时、喂狗次数与超时复位标志。
- **ECUC 与代码生成**：支持 `WdgGeneral`、`WdgPublishedInformation` 与 `WdgSettingsConfig`（含 `WdgSettingsOff`／`Slow`／`Fast`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `Wdg_Cfg.h`、`Wdg_PBcfg.c` 与 `SchM_Wdg.h`。

## 拒绝与未覆盖范围

- **外部硬件看门狗与多核分区**：`WdgExternalConfiguration`（SPI/DIO/I2C 外部看门狗）与 `WdgEcucPartitionRef` 未列入内置定义，按 `DEFINITION_UNKNOWN` 拒绝；物理芯片看门狗复位引脚留待 M5 实板取证。

## R24-11 条款核算

[官方目录](../../core/resources/requirements/SWS_WatchdogDriver.json)按条目计数。运行证据见 `tests/c/test_wdg_stack.c`。接口表核对声明、服务号与公开头，行为和配置限制另列。

### 驱动与配置

- 已核对（`runtime/mcal/Wdg/include/Wdg.h` 发布 0x10–0x15 错误码和含初始模式、超时上限的配置结构）：SWS_Wdg_00010, 00171。
- 已核对（`Wdg.h` 和 `src/Wdg.c` 的初始化、模式、触发、版本接口及服务号 0x00、0x01、0x03、0x04）：SWS_Wdg_00106, 00107, 00155, 00109。
- 已核对（`core/src/definitions/builtin_system_watchdog.rs` 定义三种默认模式及各一个硬件设置容器、发布信息和触发方式三选一）：ECUC_Wdg_00120, 00121, 00122, 00123, 00074, 00127。
- 已核对（`builtin_system_watchdog.rs` 定义必填 DET 与禁用许可布尔量、上限 65.535 秒的两个超时字段，`inspect/watchdog.rs` 转为毫秒）：ECUC_Wdg_00115, 00116, 00130, 00131。
- 尚未证明静态检查覆盖所有配置。索引宏、版本裁剪、多实例和通用容器的完整变体约束未闭合。差距 #1101：SWS_Wdg_00086，ECUC_Wdg_00073, 00114, 00117, 00119。
- `Wdg_PBcfg.c` 承载虚拟配置，尚未证明全部构建后参数分组与不同模式的独立配置。运行区选项缺少链接布局证据。差距 #1101：SWS_Wdg_00079, 00168, 00051，ECUC_Wdg_00082, 00147。

### 运行差距

- `Wdg.c` 只在从 OFF 恢复时装入初始超时。快慢切换未按新周期重算，毫秒倒计时也不区分模式，尚无周期服务及停喂时序证明。差距 #1101：SWS_Wdg_00144, 00134, 00135, 00145, 00139。
- 独占区和初始化标记不能证明 IDLE、BUSY 的检查、切换与异常返回，模式参数边界尚未逐项验证。差距 #1101：SWS_Wdg_00035, 00052, 00019, 00092, 00017, 00018。
- 禁止关闭时仅有本地错误处理，缺少模式失败、禁止关闭的 Dem 事件配置、导入和 FAILED／PASSED 报告。差距 #1101：SWS_Wdg_00025, 00173, 00016, 00026, 00178, 00179, 00180, 00181, 00182, 00183, 00105, 00111，ECUC_Wdg_00148, 00149, 00150。

### 归属

- 不适用（归属：外部看门狗驱动及其与片内驱动并存的实例命名和访问协议）：SWS_Wdg_00055, 00169, 00170, 00076, 00077, 00078, 00172，ECUC_Wdg_00112, 00113。
- 不适用（归属：目标 MCU 直接访问、寄存器、中断屏蔽和硬件激活码，需实板验证）：SWS_Wdg_00040, 00161, 00093, 00094, 00095, 00101。
- 不适用（归属：多核 ECU 分区映射）：ECUC_Wdg_00353。
- 不适用（归属：官方文档自身排除的上游需求集合）：SWS_Wdg_NA_00175。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Wdg/include/Wdg_Version.h` 中 `WDG_AR_RELEASE_REVISION_VERSION`、`WDG_SW_MAJOR_VERSION`、`WDG_SW_MINOR_VERSION`、`WDG_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Wdg 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Wdg/include/Wdg_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Wdg 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Wdg/include/Wdg_MemMap.h` 中 `#undef WDG_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef WDG_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef WDG_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef WDG_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef WDG_START_SEC_CODE`、`#undef WDG_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
