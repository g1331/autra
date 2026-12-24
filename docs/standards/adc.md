# Adc

固定依据为 [AUTOSAR CP R24-11 ADC Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_ADCDriver.pdf)（模块 ID `123`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时驱动**（`runtime/mcal/Adc/`）：纯 C99、零宿主机头，提供 `Adc_Init`、`Adc_DeInit`、`Adc_GetVersionInfo`、`Adc_SetupResultBuffer`、`Adc_StartGroupConversion`、`Adc_StopGroupConversion`、`Adc_ReadGroup`、`Adc_GetGroupStatus`、`Adc_EnableGroupNotification`、`Adc_DisableGroupNotification`；实现 `ADC_IDLE`/`ADC_BUSY`/`ADC_COMPLETED`/`ADC_STREAM_COMPLETED` 组状态机、单次/连续转换与线性/环形流缓冲语义，在 `ADC_STATE` 独占区外调用 DET 与完成通知回调。
- **宿主机激励与完成触发桥接**（`runtime/host/include/Adc_Host.h`、`runtime/host/src/Adc_Host.c`）：经纯 C 回调头 `Adc_Cbk.h` 注入按通道模拟采样值并确定性完成一轮组采样，`runtime/mcal/Adc/` 零 `*Host*` 头依赖。
- **ECUC 与代码生成**：支持 `AdcGeneral`、`AdcPublishedInformation` 与 `AdcConfigSet/AdcHwUnit/{AdcChannel,AdcGroup}`；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `Adc_Cfg.h`、`Adc_PBcfg.c` 与 `SchM_Adc.h`。

## 拒绝与未覆盖范围

- **硬件触发、优先级队列、限值检查与低功耗**：`AdcEnableLimitCheck=true`、`AdcEnableQueuing=true`、`AdcHwTriggerApi=true`、`AdcLowPowerStatesSupport=true`、`AdcPowerStateAsynchTransitionMode=true`、`AdcPriorityImplementation != ADC_PRIORITY_NONE`、`AdcResultAlignment != ADC_ALIGN_RIGHT`、`AdcChannelValueSigned=true`、`AdcChannelLimitCheck=true`、`AdcGroupTriggSrc=ADC_TRIGG_SRC_HW` 及 `AdcGroupPriority`/`AdcGroupReplacement`/`AdcHwTrigSignal`/`AdcHwTrigTimer` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；多核分区与电源状态容器按 `DEFINITION_UNKNOWN` 拒绝；物理 ADC 校准与模拟噪声特性留待 M5 实板取证。

## R24-11 条款核验

核验对象是软件触发、无优先级、无排队、无符号右对齐的虚拟 ADC。转换由宿主显式推进。Adc.h 通知接口的注释沿用旧编号，以下按官方表 91003 和 91004 核对。单次、线性和环形用例见 `tests/c/test_adc.c`，生成与配置边界见 `core/tests/it/integration/io_mcal.rs`。

### 静态契约

- 已核对（runtime/mcal/Adc/include/Adc.h 引入 Std_Types.h，声明本档开发错误码，src/Adc.c 通过 Det_ReportError 上报，缓冲未初始化按 00424 使用 ADC_E_BUFFER_UNINIT）：SWS_Adc_00364, 00377, 91005。
- 已核对（Adc.h 的配置结构含组表，通道、组、无符号样本及样本计数为 uint16）：SWS_Adc_00505–00508, 00518。
- 已核对（Adc.h 定义四态枚举 0–3 以及触发、转换、缓冲和访问模式枚举 0–1）：SWS_Adc_00513–00515, 00519, 00528。
- 已核对（Adc.h 的初始化、反初始化、启动、停止、状态、版本原型与 Adc.c 服务号 0x00–0x03、0x09、0x0A 对应）：SWS_Adc_00365–00368, 00374, 00376。
- 已核对（Adc.h 的 Adc_GroupConfigType 每组共用一套转换参数和通知指针，emit/ecu_config/adc.rs 对通知符号生成 void 声明，缺省写 NULL_PTR）：SWS_Adc_00098, 00084, 00085。
- 已核对（core/src/definitions/builtin_io.rs 中的 General、PublishedInformation、ConfigSet、HwUnit、Channel 和 Group 容器层次，仅核对选定档位）：ECUC_Adc_00027, 00030, 00390, 00242, 00268, 00028。
- 已核对（core/src/definitions/builtin_io.rs 将组触发源和通道号声明为必填单值，通道号定义范围 0–1024，inspect/adc.rs 将虚拟通道限制为 0–63）：SWS_Adc_00279, ECUC_Adc_00392。
- 已核对（Adc.c 仅按组号查找状态，不追踪任务或 ISR 身份，也不检查同组调用者之间的顺序）：SWS_Adc_00415。
- 已核对（builtin_io.rs 定义 AdcChannelValueSigned，inspect/adc.rs 仅接收 false，与 Adc.h 的 uint16 样本一致）：ECUC_Adc_00410。

### 适用边界

- 不适用（归属：调用方保证缓冲容量、调用顺序、状态轮询及同组访问完整性）：SWS_Adc_00384, 00414, 00421, 00422, 00358, 00146, 00283, 00305, 00219。
- 不适用（归属：Post-build 变体的硬件初始化，本档使用生成的固定表）：SWS_Adc_00054。
- 不适用（归属：MCU、Port、启动代码和实板 ADC 寄存器、中断标志、诊断位）：SWS_Adc_00246–00250, 00110, 00078, 00122。
- 不适用（归属：硬件时钟、采样时间、参考电压和物理单元标识）：SWS_Adc_00509–00511, ECUC_Adc_00011, 00290, 00089, 00023, 00087, 00088, 00389。
- 不适用（归属：官方清单显式不适用）：SWS_Adc_NA_00460。
- 不适用（配置：ECUC_Adc_00457）：SWS_Adc_00475–00478, 00481–00498, 00526, 00527, ECUC_Adc_00457, 00459–00461。电源模式及其管理接口。
- 不适用（配置：ECUC_Adc_00458）：SWS_Adc_00499–00502, ECUC_Adc_00458。异步电源管理。
- 不适用（配置：ECUC_Adc_00452）：ECUC_Adc_00452, 00454–00456。通道限值和范围。
- 不适用（配置：ECUC_Adc_00453）：ECUC_Adc_00453。通道限值开关。
- 不适用（配置：ECUC_Adc_00393）：SWS_Adc_00288, 00310, 00345, 00430, 00311, 00312, 00289, 00339, 00332, 00417, 00348, 00427, 00436, 00516, 00523, ECUC_Adc_00287, 00435。硬件或混合优先级与抢占。
- 不适用（配置：ECUC_Adc_00391）：SWS_Adc_00335, 00437, 00438, ECUC_Adc_00391。无优先级时的请求队列。
- 不适用（配置：ECUC_Adc_00399）：SWS_Adc_00336, 00337, 00273, 00520, 00521, ECUC_Adc_00400, 00401。硬件触发源和定时器。
- 不适用（配置：ECUC_Adc_00408）：SWS_Adc_00114, 00144, 00432, 00120, 00265, 00321, 00349, 00353, 00128, 00136, 00281, 00297, 00425, 00116, 00429, 00145, 00157, 00361, 00121, 00266, 00129, 00137, 00282, 00304, 00298, ECUC_Adc_00408。启停硬件触发 API 及其错误处理。
- 不适用（配置：ECUC_Adc_00463）：ECUC_Adc_00463–00465, SWS_Adc_CONSTR_00001–00004。多分区子集和基数。

### 已知差距

- 差距 #1101：SWS_Adc_00280, 00346, 00426, 00338。启动只看本组状态，未按 HW Unit 仲裁。完成后直接重启只放行单次模式，连续线性满缓冲仍被拒绝。
- 差距 #1101：SWS_Adc_00112, 00241, 00388, 00433, 00530, 91006。忙碌和空闲错误走 Det_ReportError，未走 Det_ReportRuntimeError。DeInit 只检查 BUSY，未覆盖仍在转换的 COMPLETED。
- 差距 #1101：SWS_Adc_00382, 00375, 00214, 00387, 00216, 00326–00328, 00215, 00218, 00302。缺少 Adc_GetStreamLastPointer，包括结果位置、有效计数、状态转移和异常返回。
- 差距 #1101：SWS_Adc_00369。Adc_ReadGroup 按组引用顺序复制，未保证按通道号升序。现有升序样例无法区分两者。
- 差距 #1101：SWS_Adc_00329, 00221。连续单值模式若配置 LINEAR，读完会回到 IDLE。GetStreamLastPointer 对状态的影响也未实现。
- 差距 #1101：SWS_Adc_00060, 00104, 00082。回调只在 STREAM_COMPLETED 分支触发，流式首轮 COMPLETED 无回调，也未实现约定的 IoHwAb 分组通知入口。
- 差距 #1101：SWS_Adc_00100, 00101, 00228, 00259, 00260, 00359, ECUC_Adc_00404, 00406, 00105, 00394, 00409。生成的服务开关未控制 Adc.h 和 Adc.c 的 API 可用性。
- 差距 #1101：SWS_Adc_91000, 91003, 91004。缓冲设置及通知开关调用直接同步修改状态，未证实表中的异步契约。
- 差距 #1101：SWS_Adc_00140, 00413, 00503, 00226。ADC_STATE 保护结果和状态，但未证实并发重入、快照一致性及状态读取所需的原子指令。
- 差距 #1101：SWS_Adc_00056, 00111。adc_reset_groups 清空所有槽。未验证仅初始化已配置资源及反初始化后通知确实停用。
- 差距 #1101：SWS_Adc_00320, 00512, 00517, 00522, 00525, ECUC_Adc_00411, 00412, 00019。最大分辨率可填到 63 位，样本固定 uint16。首通道固定标志读后丢弃，缺少分辨率、组定义、优先级实现、对齐类型。
- 差距 #1101：SWS_Adc_00099。emit/ecu_config/adc.rs 只生成组符号，通道数组直接使用整数。
- 差距 #1101：ECUC_Adc_00462。仅验证固定配置，尚未覆盖模块表中 Post-build 变体。
- 差距 #1101：SWS_Adc_00380。单次单值已覆盖，但检查器也允许单次流式多样本，完成首轮后仍可继续采样。
- 差距 #1101：ECUC_Adc_00393, 00444。只允许禁用优先级和右对齐，未提供标准枚举的其他选项。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Adc/include/Adc_Version.h` 中 `ADC_AR_RELEASE_REVISION_VERSION`、`ADC_SW_MAJOR_VERSION`、`ADC_SW_MINOR_VERSION`、`ADC_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Adc 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Adc/include/Adc_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Adc 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Adc/include/Adc_MemMap.h` 中 `#undef ADC_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef ADC_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef ADC_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef ADC_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef ADC_START_SEC_CODE`、`#undef ADC_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
