# Gpt

固定依据为 [AUTOSAR CP R24-11 GPT Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_GPTDriver.pdf)（模块 ID `100`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时驱动**（`runtime/mcal/Gpt/`）：纯 C99、零宿主机头（适配裸机 Cortex-M 交叉编译），提供 `Gpt_GetVersionInfo`、`Gpt_Init`、`Gpt_DeInit`、`Gpt_GetTimeElapsed`、`Gpt_GetTimeRemaining`、`Gpt_StartTimer`、`Gpt_StopTimer`、`Gpt_EnableNotification`、`Gpt_DisableNotification`、`Gpt_SetMode`；对已支持的服务报告 DET 开发与运行时错误；按 [ADR 0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md) 在 `GPT_STATE` 独占区外调用 `Det` 与通道通知回调。
- **宿主机确定性时钟桥接**（`runtime/host/include/Gpt_Host.h`）：提供纯整数 `Gpt_HostAdvanceTicks` 与 `Gpt_HostAdvanceNanoseconds` 推进入口，支持多频率通道与亚毫秒余数精确累积。
- **ECUC 与代码生成**：支持 `GptChannelConfigSet`／`GptChannelConfiguration`（`GptChannelId`、`GptChannelMode`、`GptChannelTickFrequency`、`GptChannelTickValueMax`、`GptEnableWakeup`、`GptNotification`、`GptChannelClkSrcRef`）、`GptConfigurationOfOptApiServices` 与 `GptDriverConfiguration`／`GptClockReferencePoint`；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `Gpt_Cfg.h`（含 `GptConf_GptChannelConfiguration_*`）与 `Gpt_PBcfg.c`；支持 `OsCounter/OsDriver/OsGptChannelRef` 硬件计数器绑定。

## 拒绝与未覆盖范围

- **唤醒与预定义定时器**：`GptEnableWakeup=true`、`GptWakeupFunctionalityApi=true`、`GptReportWakeupSource=true`、`GptPredefTimer100us32bitEnable=true`、`GptPredefTimer1usEnablingGrade != GPT_PREDEF_TIMER_1US_DISABLED` 在所属容器以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；`GptWakeupConfiguration` 及多核分区引用（`GptChannelEcucPartitionRef`、`GptEcucPartitionRef`、`GptKernelEcucPartitionRef`）未列入内置定义，按 `DEFINITION_UNKNOWN`／`REFERENCE_UNRESOLVED` 拒绝。

## R24-11 条款核算

[官方目录](../../core/resources/requirements/SWS_GPTDriver.json)按条目计数。运行证据见 `tests/c/test_gpt.c`。配置拒绝证据见 `core/tests/it/integration/os_configuration.rs`。接口表核对声明、服务号与公开头，行为和配置限制另列。

### 接口与静态配置

- 已核对（`runtime/mcal/Gpt/src/Gpt.c` 无条件包含 `Det.h`，忙通道经 Det_ReportRuntimeError 上报，`Gpt.h` 定义 BUSY 和 MODE）：SWS_Gpt_00375, 91001, 91002。
- 已核对（`Gpt.h` 声明配置结构、32 位通道与 tick 类型、NORMAL 和 SLEEP 枚举）：SWS_Gpt_00357, 00358, 00359, 00360。
- 已核对（`Gpt.h` 的版本、初始化、反初始化、读数、启停、通知和模式接口对应 `Gpt.c` 服务号 0x00 至 0x09）：SWS_Gpt_00279, 00280, 00281, 00282, 00283, 00284, 00285, 00286, 00287, 00288。
- 已核对（`Gpt.h` 的通道描述符持有 void 回调指针，`core/src/integration/emit/ecu_config/gpt.rs` 将用户符号写入通道表）：SWS_Gpt_00086。
- 已核对（`core/src/definitions/builtin.rs` 定义 32 位通道 ID 和两种通道模式，`gpt.rs` 发布通道符号并初始化模式）：ECUC_Gpt_00308, 00309。

### 主机可复现的差异与待验证项

- 连续模式要求周期为目标值加一。现有测试将目标值设为 5，推进 12 tick 后读到 2，说明按 5 取模。跨周期读数仍受影响。差距 #1101：SWS_Gpt_00186, 00361。
- 尚缺同通道查询和不同通道并发启停、通知切换的重入验证。差距 #1101：SWS_Gpt_00113, 00114, 00115, 00116, 00117, 00118。
- 尚未逐通道证明初始化覆盖范围、反初始化清理和所有开发错误均无副作用。开发错误表还缺预定义计时器参数码。差距 #1101：SWS_Gpt_00006, 00068, 00008, 00105, 00162, 00332, 91000。
- `Gpt_SetMode` 在唤醒开关关闭时仍公开，可选 API 的编译裁剪未完整验证。配置宏未证明运行时遵守开关。差距 #1101：SWS_Gpt_00255, 00201, 00194, 00195, 00196, 00199, 00200，ECUC_Gpt_00314, 00315, 00317, 00318, 00319, 00321。
- 缺完整导入与可选依赖表、回调声明覆盖、分区映射拒绝用例和 BSW 模块描述发布证据。差距 #1101：SWS_Gpt_00278, 00406, 00292, 00362, 00407, 00380。
- 生成器已处理 OS 绑定。模块变体、时钟引用、容器多重性、回调约束和全量取值域仍缺证据，尤其 64 位上限到 32 位 tick 的边界。差距 #1101：ECUC_Gpt_00336, 00183, 00329, 00330, 00269, 00184, 00331, 00332, 00312, 00333, 00193。

### 配置与归属

- 不适用（配置：ECUC_Gpt_00311、ECUC_Gpt_00320、ECUC_Gpt_00322）：SWS_Gpt_00258, 00153, 00341, 00159, 00157, 00155, 00202, 00215, 00229, 00160, 00158, 00156, 00203, 00230, 00216, 00321, 00322, 00323, 00324, 00325, 00326, 00327，ECUC_Gpt_00235, 00313, 00311, 00320, 00322。
- 不适用（配置：ECUC_Gpt_00334、ECUC_Gpt_00335）：SWS_Gpt_00382, 00383, 00384, 00385, 00386, 00389, 00390, 00391, 00392, 00393, 00395, 00396, 00397, 00398, 00399, 00400, 00401, 00402, 00403，ECUC_Gpt_00334, 00335。
- 不适用（归属：实板 IRQ、硬件自由运行与端口、MCU 及启动代码负责的寄存器初始化）：SWS_Gpt_00261, 00206, 00330, 00352, 00353, 00354, 00355, 00356。
- 不适用（归属：多配置集运行时选择后的外设归属）：SWS_Gpt_00308。
- 不适用（归属：多分区 ECU 的内核、通道和分区集合关系）：ECUC_Gpt_00337, 00338, 00339，SWS_Gpt_CONSTR_00001, 00002, 00003, 00004。
- 不适用（归属：官方文档自身排除的上游需求集合）：SWS_Gpt_NA_00381。

## MISRA 记录

本表列出 GPT 公开头与内存映射协议的固定类别记录；现行门禁边界见 [ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)。

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Gpt/include/Gpt_Version.h` 中 `GPT_AR_RELEASE_REVISION_VERSION`、`GPT_SW_MAJOR_VERSION`、`GPT_SW_MINOR_VERSION`、`GPT_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Gpt 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Gpt/include/Gpt_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Gpt 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Gpt/include/Gpt_MemMap.h` 中 `#undef GPT_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef GPT_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef GPT_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef GPT_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef GPT_START_SEC_CODE`、`#undef GPT_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
