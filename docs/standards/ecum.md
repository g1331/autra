# EcuM

固定依据为 [AUTOSAR CP R24-11 ECU State Manager](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_ECUStateManager.pdf)（模块 ID `10`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时状态机**（`runtime/bsw/sys/EcuM/`）：纯 C99、零宿主机头，提供 `EcuM_GetVersionInfo`、`EcuM_Init`、`EcuM_StartupTwo`、`EcuM_RequestRUN`、`EcuM_ReleaseRUN`、`EcuM_RequestPOST_RUN`、`EcuM_ReleasePOST_RUN`、`EcuM_SelectShutdownTarget`、`EcuM_GetShutdownTarget`、`EcuM_GoDownHaltPoll`、`EcuM_Shutdown`、`EcuM_SetWakeupEvent`、`EcuM_ValidateWakeupEvent`、`EcuM_GetPendingWakeupEvents`、`EcuM_GetValidatedWakeupEvents`、`EcuM_GetExpiredWakeupEvents`、`EcuM_ClearWakeupEvent`、`EcuM_GetState`、`EcuM_MainFunction`；按 [ADR 0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md) 在 `ECUM_STATE` 独占区外执行 `Det`、阶段钩子与 `ComM_EcuM_WakeUpIndication`。
- **ECUC 与代码生成**：支持 `EcuMGeneral`、`EcuMFlexGeneral`、`EcuMConfiguration`（`EcuMCommonConfiguration`、`EcuMDefaultShutdownTarget`、`EcuMSleepMode`、`EcuMWakeupSource`、`EcuMFlexConfiguration`、`EcuMFlexUserConfig`、`EcuMGoDownAllowedUsers`、`EcuMResetMode`、`EcuMShutdownCause`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `EcuM_Cfg.h`、`EcuM_PBcfg.c` 与 `SchM_EcuM.h`。无 `EcuM` 配置的既有工程保持原 `Ecu_Target`／持久化行为不变。

### 默认关机模式的产品兼容范围

R24-11 §10.1 的 `EcuMFlexConfiguration` 为 `0..1`。`ECUC_EcuM_00205` 和 `ECUC_EcuM_00106` 对两个默认模式引用都列出多重性 `1`，同时说明可忽略非当前目标的参数。内置定义保留 MOD 的 `lower = 1`；定义校验依据目标参数条件允许省略未使用的引用。选择 Reset 时必须引用本配置的复位模式，选择 Sleep 时必须引用本配置的休眠模式，Off 可省略两者。已填写的引用始终校验。分层操作允许删除条件引用，并按全部操作解析后的目标检查必填关系。缺少当前目标所需引用时，定义校验报告 `MULTIPLICITY_LOWER`，目标生成检查也拒绝该配置。

## 拒绝与未覆盖范围

- **闹钟、复位环路与可编程中断**：`EcuMAlarmClockPresent=true`、`EcuMResetLoopDetection=true`、`EcuMSetProgrammableInterrupts=true` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；多核分区引用（`EcuMPartitionRef`、`EcuMFlexEcucPartitionRef`）、`EcuMComMPNCRef`、`EcuMAlarmClock`、`EcuMSetClockAllowedUsers` 与 `EcuMDriverInitList*` 未列入内置定义，按 `DEFINITION_UNKNOWN` 拒绝。

## R24-11 条款核算

[官方目录](../../core/resources/requirements/SWS_ECUStateManager.json)按条目计数。运行证据见 `tests/c/test_ecum.c`。配置拒绝证据见 `core/tests/it/integration/system_profile.rs`。接口表核对声明、服务号与公开头，行为和配置限制另列。

ARXML 中部分 TRACE 只有上游引用，另对照同版 PDF 第 7.9 节主从核序列图。唤醒重启相关的空条目 `SWS_EcuM_04066` 缺完整验证，保留在差距中。

### 接口与静态配置

- 已核对（`runtime/bsw/sys/EcuM/include/EcuM.h` 定义配置结构及 32 位唤醒位图，低五位分别为电源、复位、内部复位和内外看门狗）：SWS_EcuM_04038, 04040。
- 已核对（`EcuM.h` 与 `src/EcuM.c` 对应版本、StartupTwo、RUN 请求、目标选择与读取、唤醒验证服务号 0x00、1A、03、06、09、14）：SWS_EcuM_02813, 02838, 04124, 02822, 02824, 02829。
- 已核对（`EcuM.c` 的 validation_timers 数组按唤醒源槽位独立分配）：SWS_EcuM_04004。
- 已核对（`core/src/definitions/builtin_system_watchdog.rs` 限定唤醒源 ID 为 5–31，`integration/emit/ecu_config/ecum.rs` 按 ID 左移生成掩码，另发布睡眠、复位模式和用户符号）：SWS_EcuM_02165, 02166, 02957，ECUC_EcuM_00151, 00132, 00173, 00146。
- 已核对（`builtin_system_watchdog.rs` 定义必填且默认关闭的开发错误开关及三种默认关机目标，`inspect/ecum.rs` 解析目标）：ECUC_EcuM_00108, 00107。

### 启动、关机与睡眠

- `EcuM_Init` 建立本地状态，StartupTwo 调用阶段钩子。缺完整 OS 前后启动顺序、复位原因翻译、默认目标流程、任务上下文与初始化错误路径证明。差距 #1101：SWS_EcuM_02411, 02623, 02684, 02181, 02603, 02934, 02932, 02806, 02980, 02601。
- 配置结构缺变体标识和一致性哈希，未验证全部 BSW 配置。DeterminePbConfiguration 声明在模块头，缺规定的 Externals 公开头。差距 #1101：SWS_EcuM_02796, 02798, 02799, 02801, 02794, 02795, 02906，ECUC_EcuM_00102。
- 未生成完整 Callout 文件、驱动初始化与恢复列表、逐项参数及 BswM 初始化回调。差距 #1101：SWS_EcuM_02990, 02559, 02730, 02562, 02561, 04142, 02905, 02907, 02923, 91001, 04114，ECUC_EcuM_00111, 00114, 00115, 00110, 00224, 00124, 00223, 00226。
- 阶段钩子未证明 OffPreOS、关机中唤醒、ShutdownOS 及其钩子的完整顺序，缺标准 GoOff 和复位、断电回调。差距 #1101：SWS_EcuM_03022, 02756, 03021, 04151, 04152, 02952, 02953, 04074, 04075, 02916, 02917, 02920, 04065，ECUC_EcuM_00230。
- 进入睡眠只记录目标与状态。缺唤醒源筛选、启停回调、OS 保留、轮询、RAM 校验、恢复与防丢事件协议。差距 #1101：SWS_EcuM_02389, 02951, 03020, 02963, 02539, 04066, 02572, 02188, 02918, 02546, 02919, 02928, 02921, 02987, 02922, 04084, 02924, 02925, 02926。
- 尚无完整复位目标集与别名、关机原因读写、上次关机目标及启动目标持久化接口。OFF 仍存储模式，空模式指针使整个读取失败。差距 #1101：SWS_EcuM_04005, 04006, 04007, 04008, 02185, 02788, 02825, 02156, 02336, 02337, 02157, 04050, 04051, 02835, 02247, 03000, 02836, 02979。

### 唤醒、状态和集成

- R24-11 §7.6.2（图 7.15 p.64、p.65）和 §7.6.4（图 7.16 p.67、p.68）由 BswM 根据各源结果决定恢复 RUN 或重新准备 SLEEP／OFF。当前运行时在本地处理从 SLEEP 进入的 WAKEUP。最后一个待验证源超时或被 `EcuM_ClearWakeupEvent` 清除后，`EcuM_MainFunction` 在有已验证事件时进入 RUN，否则回到 SLEEP。仅实际超时才在区外上报，随后复核状态。若仍处于 SLEEP，有 RUN 请求则进入 RUN，否则在区外调用休眠钩子。初始化预置的 RESET 也计入已验证位图，集成方应按 §8.3.5.3 的说明在进入休眠／关机前清除旧事件。见 `tests/c/test_ecum.c`。
- 运行时把验证超时作为唤醒检查超时上报。缺独立 CheckWakeup 计时与轮询钩子，重复 Set 会重装验证计时器，未按当前睡眠掩码过滤。差距 #1101：SWS_EcuM_04149, 04150, 91003, 91007, 04096, 91006, 04098, 02712, 04138。
- 即时源直接进入 validated，显式 Validate 只处理 pending 交集。未证明全位图并集、所有阶段下通信与非通信源差异、完整校验协议和 PNC 通知。差距 #1101：SWS_EcuM_04091, 02479, 02975, 01117, 04078, 02790, 02791, 04140，ECUC_EcuM_00228。
- 缺 BswM 唤醒、请求与状态通知，SetState、RTE 模式切换和完整状态枚举尚未实现。差距 #1101：SWS_EcuM_04003, 04082, 02976, 04079, 04115, 04116, 04117, 04118, 04144, 04119, 04143, 04121, 04122, 04123, 04120, 04041, 04044, 91005, 02664。
- 开发错误表、ErrorHook、OS 异常与必需和可选依赖表未闭合。差距 #1101：SWS_EcuM_04033, 04037, 04139, 04032, 02810, 02904, 02858, 02859。
- `EcuM.h` 的 Init、Shutdown、GoDown、请求释放与唤醒族重入约定未与接口表完全对齐，缺中断及无 OS 上下文证据和调度头契约。差距 #1101：SWS_EcuM_91002, 02811, 02812, 04127, 04128, 04129, 02827, 02828, 02830, 02831, 02826, 02172, 02807, 02532, 02589, 02171, 02345, 02837。
- 缺完整 RTE 内部行为、服务接口、模式组、用户端口及 `Rte_EcuM_Type.h` 类型交付。差距 #1101：SWS_EcuM_03018, 03011, 03012, 04130, 04131, 04132, 04133, 04107, 04108, 04111, 04110, 04135, 04112, 91004, 91008, 04045, 04101, 04136。

### 配置约束与归属

- 版本宏注释误引 MCU 模式引用编号。缺版本裁剪、主周期精度、应用模式、资源和默认模式引用及容器变体的完整证明。差距 #1101：ECUC_EcuM_00225, 00116, 00121, 00149, 00103, 00181, 00104, 00183, 00105, 00205, 00106。
- 睡眠与唤醒源容器可解析，但挂起、掩码、检查时间、校验时间、轮询、ComM 映射和复位原因引用仍缺生成到运行的完整证据。差距 #1101：ECUC_EcuM_00131, 00136, 00152, 00150, 00208, 00148, 00153, 00101, 00128。
- Flex 模式处理、授权用户、复位模式及原因的容器与引用缺完整多重性、生成和拒绝用例。差距 #1101：ECUC_EcuM_00168, 00221, 00167, 00201, 00206, 00207, 00172, 00175, 00176。
- 不适用（配置：ECUC_EcuM_00199）：SWS_EcuM_04002, 04069, 04086, 04087, 04088, 04070, 04071, 04072, 04073, 04089, 04009, 04010, 03019, 04055, 04056, 04057, 04058, 04059, 04060, 04061, 04062, 04063, 04064, 04105, 04109, 03017, 04113, 04102，ECUC_EcuM_00199, 00200, 00184, 00186, 00188, 00195, 00197, 00198。
- 不适用（配置：ECUC_EcuM_00171）：ECUC_EcuM_00171。
- 不适用（配置：ECUC_EcuM_00210）：ECUC_EcuM_00210。
- 不适用（归属：集成方负责的驱动重启块装配）：SWS_EcuM_02947。
- 不适用（归属：目标 MCU 停机、硬件复位与电源模式映射）：SWS_EcuM_02960, 02863, 02961, 04001, 02958，ECUC_EcuM_00133, 00204。
- 不适用（归属：多核资源、分区、主从核启动、关机与睡眠同步，含 R24-11 第 7.9 节的序列图）：SWS_EcuM_03010, 04147, 04092, 04011, 04012, 04146, 04093, 04014, 04015, 04016, 04145, 04017, 04018, 04020, 04022, 04023, 04024, 04025, 04026, 04027, 04028, 04029, 04030, 04094, 04095，ECUC_EcuM_00229, 00217, 00203。
- 不适用（归属：官方文档自身排除的上游需求集合）：SWS_EcuM_NA_00000。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/sys/EcuM/include/EcuM_Version.h` 中 `ECUM_AR_RELEASE_REVISION_VERSION`、`ECUM_SW_MAJOR_VERSION`、`ECUM_SW_MINOR_VERSION`、`ECUM_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，EcuM 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/sys/EcuM/include/EcuM_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，EcuM 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/sys/EcuM/include/EcuM_MemMap.h` 中 `#undef ECUM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef ECUM_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef ECUM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef ECUM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef ECUM_START_SEC_CODE`、`#undef ECUM_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
