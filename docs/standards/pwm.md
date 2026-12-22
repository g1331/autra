# Pwm

固定依据为 [AUTOSAR CP R24-11 PWM Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_PWMDriver.pdf)（模块 ID `121`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时驱动**（`runtime/mcal/Pwm/`）：纯 C99、零宿主机头，提供 `Pwm_Init`、`Pwm_DeInit`、`Pwm_GetVersionInfo`、`Pwm_SetDutyCycle`、`Pwm_SetPeriodAndDuty`、`Pwm_SetOutputToIdle`、`Pwm_GetOutputState`；实现 `0x0000`–`0x8000` 占空比语义、`PWM_VARIABLE_PERIOD`/`PWM_FIXED_PERIOD` 周期变更约束、极性与空闲态输出推导，并在 `PWM_STATE` 独占区外上报 DET。
- **宿主机观测桥接**（`runtime/host/include/Pwm_Host.h`、`runtime/host/src/Pwm_Host.c`）：经纯 C 回调头 `Pwm_Cbk.h` 原子回读通道占空比、周期、空闲态与有效输出电平，`runtime/mcal/Pwm/` 零 `*Host*` 头依赖。
- **ECUC 与代码生成**：支持 `PwmGeneral`、`PwmConfigurationOfOptApiServices` 与 `PwmChannelConfigSet/PwmChannel`（联动 `McuClockReferencePoint` 计算默认周期 tick）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `Pwm_Cfg.h`、`Pwm_PBcfg.c` 与 `SchM_Pwm.h`。

## 拒绝与未覆盖范围

- **移相通道、边沿通知与低功耗**：`PwmNotificationSupported=true`、`PwmLowPowerStatesSupport=true`、`PwmPowerStateAsynchTransitionMode=true`、`PwmChannelClass=PWM_FIXED_PERIOD_SHIFTED` 与非空 `PwmNotification` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；多核分区与电源状态容器按 `DEFINITION_UNKNOWN` 拒绝；物理 PWM 定时器硬件通道与死区控制留待 M5 实板取证。

## R24-11 条款核验

范围为虚拟通道的占空比、周期、空闲状态和瞬时电平。以 `tests/c/test_pwm.c` 回读的快照验证状态变化。硬件波形和中断需实板取证。API 表按公开签名和服务号核对，时序与开关单列。Pwm.h 的三个输出控制接口仍沿用旧编号，以下以官方表 91000–91002 为准。

### 静态契约

- 已核对（runtime/mcal/Pwm/src/Pwm.c 包含 Det.h 并经 Pwm_Cbk.h 引入 Pwm.h，后者包含 Std_Types.h，开发错误调用 Det_ReportError）：SWS_Pwm_50075, 00094, 00104。
- 已核对（Pwm.h 的通道号和占空比为 uint16，周期为 uint32 tick，通道类别枚举值为 0、1、2，Pwm_ConfigType 持有通道表）：SWS_Pwm_00058, 00070, 00106, 00107, 00110, 00111。
- 已核对（Pwm.h 的 Init、DeInit、GetOutputState、GetVersionInfo 原型和 Pwm.c 服务号 0x00、0x01、0x05、0x08）：SWS_Pwm_00095, 00096, 00100, 00103。
- 已核对（Pwm.h 在不含低功耗的配置中定义六个开发错误，对应 0x10–0x15）：SWS_Pwm_00201。
- 已核对（core/src/definitions/builtin_io.rs 定义 General、可选服务、通道配置集及其至少一个通道的层次）：ECUC_Pwm_00004, 00027, 00140, 00126。

### 适用边界

- 不适用（归属：规范范围、文件组织和显式不适用项）：SWS_Pwm_00001, 00065, SWS_Pwm_NA_00153。
- 不适用（归属：上层对同一通道的互斥和初始化调用顺序）：SWS_Pwm_00089, 00093, 00116。
- 不适用（归属：MCU 中断单元、实际波形调制与无毛刺切换）：SWS_Pwm_70075, 00016, 00018, 00020, 30009。
- 不适用（配置：ECUC_Pwm_00142）：SWS_Pwm_00165–00188, 00194–00197, 00199, 00200, 00202, 91005, ECUC_Pwm_00142, 00144–00146。低功耗状态、错误处理和就绪通知。
- 不适用（配置：ECUC_Pwm_00143）：ECUC_Pwm_00143。异步电源切换。
- 不适用（配置：ECUC_Pwm_00133）：SWS_Pwm_00052, 00012, 00109, 00023–00026, 00081, 00105, 10112, 20112, 10113, 20113, 10115, 20115, 30115, ECUC_Pwm_00133, 00123。边沿中断、通知开关及回调。
- 不适用（配置：ECUC_Pwm_00149）：ECUC_Pwm_00149–00151, SWS_Pwm_CONSTR_00001–00003。多分区子集和基数。

### 已知差距

- 差距 #1064：SWS_Pwm_00108。Pwm.h 将 PWM_LOW 编为 0、PWM_HIGH 编为 1，与官方表相反。用枚举名写的极性测试无法发现该差异。
- 差距 #1064：SWS_Pwm_00011。DeInit 写入空闲值后清除配置指针，宿主接口只返回 E_NOT_OK，缺少对最终电平的观测。
- 差距 #1064：SWS_Pwm_00017, 00076, ECUC_Pwm_00132, 00134。inspect/pwm.rs 读取两个周期末更新参数后即丢弃，Pwm.c 始终立即更新。
- 差距 #1064：SWS_Pwm_91000–91002。SetDutyCycle、SetPeriodAndDuty、SetOutputToIdle 原型与服务号存在，但未验证表中异步契约。
- 差距 #1064：SWS_Pwm_00150。周期为零时 pwm_compute_output 返回配置的空闲电平。若空闲电平和极性相同，结果与零占空比不同。
- 差距 #1064：SWS_Pwm_10080, 20080, 10082, 20082, 10083, 20083, 10084, 20084, 10085, 20085, ECUC_Pwm_00141, 00127–00130, 00135。生成器发出宏和配置字段，Pwm.h 与 Pwm.c 未按开关移除或禁用接口。
- 差距 #1064：SWS_Pwm_00117, 20002, 10051, 20051。GetVersionInfo 在初始化前仍可成功。固定周期和非法通道用例无法证明所有服务都上报并保持状态。
- 差距 #1064：SWS_Pwm_91006。Pwm.c 只有开发错误上报，未接入表中必需的 Det_ReportRuntimeError。
- 差距 #1064：SWS_Pwm_00088。有 PWM_STATE 独占区，未实测不同通道并发调用。
- 差距 #1064：ECUC_Pwm_00148, 00139。只有单套配置。PwmIndex 被解析，但未约束单实例为零，也未随配置改变 DET 实例号。
- 差距 #1064：SWS_Pwm_00062。缩减配置后只能观察到所选通道，未配置资源是否保持原值无法通过当前宿主接口确认。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Pwm/include/Pwm_Version.h` 中 `PWM_AR_RELEASE_REVISION_VERSION`、`PWM_SW_MAJOR_VERSION`、`PWM_SW_MINOR_VERSION`、`PWM_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Pwm 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Pwm/include/Pwm_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Pwm 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Pwm/include/Pwm_MemMap.h` 中 `#undef PWM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef PWM_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef PWM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef PWM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef PWM_START_SEC_CODE`、`#undef PWM_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
