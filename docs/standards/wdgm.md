# WdgM

固定依据为 [AUTOSAR CP R24-11 Watchdog Manager](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_WatchdogManager.pdf)（模块 ID `13`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时监督器**（`runtime/bsw/sys/WdgM/`）：纯 C99、零宿主机头，实现 Alive（参考周期计数上下限与可愈合容忍周期）、Deadline（基于 OS Counter 注入钩子的起止时间窗与周期超时检测）与 Logical（内部／外部合法转移图）三类监督，提供 `WdgM_Init`、`WdgM_DeInit`、`WdgM_GetVersionInfo`、`WdgM_SetMode`、`WdgM_GetMode`、`WdgM_CheckpointReached`、`WdgM_GetLocalStatus`、`WdgM_GetGlobalStatus`、`WdgM_PerformReset`、`WdgM_GetFirstExpiredSEID`、`WdgM_MainFunction`；按 [ADR 0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md) 在 `WDGM_STATE` 独占区外执行 `Det`、OS 计数器读取与 `WdgIf` 喂狗／停喂调用。
- **ECUC 与代码生成**：支持 `WdgMGeneral`（`WdgMSupervisedEntity`、`WdgMCheckpoint`、`WdgMInternalTransition`、`WdgMWatchdog`）与 `WdgMConfigSet`（`WdgMMode`、`WdgMLocalStatusParams`、`WdgMAliveSupervision`、`WdgMDeadlineSupervision`、`WdgMExternalLogicalSupervision`、`WdgMTrigger`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `WdgM_Cfg.h`、`WdgM_PBcfg.c` 与 `SchM_WdgM.h`。

## 拒绝与未覆盖范围

- **软件集群与多核分区**：`WdgMSwClusterSupport=ENABLE_SW_CLUSTER_SUPPORT` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；`WdgMBaseSocket`、`WdgMTransitionProxy`、`WdgMCrossClusterTransition` 与多核 `WdgMMainFunction` 分区引用未列入内置定义，按 `DEFINITION_UNKNOWN` 拒绝。

## R24-11 条款核算

[官方目录](../../core/resources/requirements/SWS_WatchdogManager.json)按条目计数。运行证据见 `tests/c/test_wdg_stack.c`。配置拒绝证据见 `core/tests/it/integration/system_profile.rs`。接口表核对声明、服务号与公开头，行为和配置限制另列。

### 接口、类型和配置结构

- 已核对（`runtime/bsw/sys/WdgM/include/WdgM.h` 中开发错误表、三个运行时错误码和 Init 接收的配置结构）：SWS_WdgM_00004, 00402, 00355。
- 已核对（`WdgM.h` 与 `src/WdgM.c` 对应的初始化、反初始化、版本、模式读写、状态查询、复位和首个过期实体服务）：SWS_WdgM_00151, 00261, 00153, 00154, 00168, 00169, 00175, 00264, 00346。
- 已核对（`core/src/definitions/builtin_system_watchdog.rs` 与 `emit/ecu_config/watchdog.rs` 定义和发布 16 位实体与检查点、8 位模式标识符）：ECUC_WdgM_00304, 00306, 00307。
- 已核对（`builtin_system_watchdog.rs` 中 Alive 期望数为 0–65535，周期为 1–65535，上下裕量和局部容忍为 8 位，全局容忍为 16 位）：ECUC_WdgM_00311, 00310, 00312, 00313, 00327, 00329。
- 已核对（`builtin_system_watchdog.rs` 的内部转移端点、Alive 和 Deadline 检查点均为必填单引用，Deadline 上下限为非负浮点数）：ECUC_WdgM_00350, 00351, 00309, 00315, 00316, 00317, 00318。
- 已核对（`builtin_system_watchdog.rs` 的初始模式、局部状态实体、设备及触发目标引用，以及触发值 1–65535 和三种模式；`watchdog.rs` 生成模式触发表）：SWS_WdgM_00181，ECUC_WdgM_00336, 00326, 00349, 00334, 00333, 00332。

### 监督与模式

- `WdgM.c` 在检查点路径即可直接置局部 EXPIRED。完整状态图、首次启停、所有实体的计数器初始化、未激活实体、多轮容忍与恢复仍缺逐周期证据。差距 #1101：SWS_WdgM_00406, 00407, 00409, 00410, 00200, 91006, 00268, 00269, 00202, 00204, 00300, 00291, 00209, 00018, 00325。
- 全局变量位于清零段，查询时才合成 DEACTIVATED。进入 EXPIRED 时计数置零，后续先递增再比较，与进入时递增的要求不同。完整状态图与零容忍路径仍需验证。差距 #1101：SWS_WdgM_91005, 00387, 00214, 00215, 00216, 00217, 00077, 00117, 00219, 00220, 00326。
- 已核对（`WdgM.c` 以单一文件静态变量 wdgm_global_status 代表整个监督域）：SWS_WdgM_00213。
- 现有 Alive 用例为单规则、零裕量。缺并行算法调度、独立容量、非对称裕量、未配置检查点和失效结果的完整证明。差距 #1101：SWS_WdgM_00413, 00063, 00414, 00085, 00098, 00074, 00115, 00083。
- 模拟 OS tick 已覆盖正常、过早和无终点超时。缺真实 OS 缩放、时间戳清理、重复起点、无起点、迟到和多规则隔离证据。差距 #1101：SWS_WdgM_00293, 00373, 00374, 00298, 00228, 00229, 00354, 00294, 00299, 00322。
- 逻辑图仅实测一条路径，内外图共享检查点、活动标志、前驱及终止后重新激活仍待验证。差距 #1101：SWS_WdgM_00366, 00271, 00296, 00295, 00246, 00274, 00252, 00273, 00331, 00297。
- SetMode 仅排除 STOPPED，EXPIRED 仍可切模。未证实多设备同时触发、所有状态下的切模准入与原子性、下层失败、禁止关闭、复位后不再更新及完整触发矩阵。差距 #1101：SWS_WdgM_00002, 00223, 00139, 00142, 00030, 00031, 00145, 00170, 00182, 00315, 00316, 00186, 00233。
- 首个过期实体保存在普通 RAM，缺双反码和复位后读取保证。立即复位、复位原因和 Dem 监督事件未形成闭环。差距 #1101：SWS_WdgM_00129, 00133, 00134, 00375, 00408, 00370, 00349, 00351，SWS_WdgM_CONSTR_06500，ECUC_WdgM_00339, 00353, 00362。

### 诊断、集成和配置限制

- 版本空指针实际报 PARAM_POINTER，条款指定 INV_POINTER。未初始化的全局查询会成功，主函数也缺对应错误。各服务 DET 开关两侧的完整拒绝行为待证。差距 #1101：SWS_WdgM_00256, 00176, 00039, 00389, 00390, 00010, 00388, 00392, 00395, 00394, 00396, 00397, 00401。
- `WdgM.h` 将检查点重入限制到不同实体，主函数公开位置、导入类型和上下游接口表未完整核实。差距 #1101：SWS_WdgM_00263, 00159, 00011, 00161, 00162。
- 类型在 `WdgM.h` 中，缺 `Rte_WdgM_Type.h`、监督服务端口、模式组及本地与全局状态变更通知。差距 #1101：SWS_WdgM_00356, 00357, 00358, 00359, 00360, 00333, 91004, 91001, 00146, 00147, 91003, 91002, 00334, 00335, 00336, 00148, 00149, 00197, 00150, 00198, 00199。
- 生成宏注释中的 DET、版本、立即复位、OFF 许可编号与目录不符。预编译开关、构建后配置及容器变体尚未逐项证实。差距 #1101：SWS_WdgM_00025, 00029, 00104，ECUC_WdgM_00001, 00300, 00301, 00302, 00340, 00363, 00337, 00335。
- 缺模式和实体唯一性、启用关系、图和计数器引用、重复 Alive 与 Deadline 拒绝的全套测试，含禁用集群时混入集群配置。差距 #1101：SWS_WdgM_00178, 00282, 00283，SWS_WdgM_CONSTR_06502, 06506, 00320, 06505, 06512, 06513, 06516。
- 容器层次已有模型，尚未确认全部多重性、符号引用及跨图选择引用约束。差距 #1101：ECUC_WdgM_00303, 00343, 00344, 00361, 00305, 00345, 00347, 00348, 00308, 00314, 00319, 00324, 00323, 00320, 00322, 00321, 00331, 00325。
- 单实例调度周期与主函数配置、实体关联缺少端到端证明。差距 #1101：ECUC_WdgM_00368, 00373, 00372, 00370, 00371。

### 配置与归属

- 不适用（配置：ECUC_WdgM_00365）：SWS_WdgM_00412, 00416, 00417，SWS_WdgM_CONSTR_06517, 06518, 06519，ECUC_WdgM_00365, 00376, 00375, 00374, 00364, 00377, 00367, 00366。
- 不适用（归属：调用方初始化顺序、非并发调用和 OS 任务隔离与访问授权）：SWS_WdgM_CONSTR_06510, 06511, 00275, 06514, 06515。
- 不适用（归属：多分区独立主函数和分区引用）：SWS_WdgM_00415，ECUC_WdgM_00369。
- 不适用（归属：官方文档自身排除的上游需求集合）：SWS_WdgM_NA_00345。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/sys/WdgM/include/WdgM_Version.h` 中 `WDGM_AR_RELEASE_REVISION_VERSION`、`WDGM_SW_MAJOR_VERSION`、`WDGM_SW_MINOR_VERSION`、`WDGM_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，WdgM 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/sys/WdgM/include/WdgM_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，WdgM 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/sys/WdgM/include/WdgM_MemMap.h` 中 `#undef WDGM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef WDGM_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef WDGM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef WDGM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef WDGM_START_SEC_CODE`、`#undef WDGM_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
