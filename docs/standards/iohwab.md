# IoHwAb

固定依据为 [AUTOSAR CP R24-11 I/O Hardware Abstraction](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_IOHardwareAbstraction.pdf)（模块 ID `254`）；因官方 R24-11 MOD ARXML 未定义标准 `IoHwAb` ECUC 容器，其配置表以受控厂商扩展形式提供并在 `official` 对照测试中显式登记。

## 已支持边界

- **运行时抽象层**（`runtime/bsw/io/IoHwAb/`）：纯 C99、零宿主机头，具备独立 `IoHwAb_Version.h` 与 `IoHwAb_MemMap.h`，提供 `IoHwAb_Init`、`IoHwAb_DeInit`、`IoHwAb_GetVersionInfo`、`IoHwAb_ReadDigital`、`IoHwAb_WriteDigital`、`IoHwAb_ReadAnalog`、`IoHwAb_SetPwmDuty`、`IoHwAb_SetPwmPeriodAndDuty`、`IoHwAb_SetPwmOutputToIdle`；通过配置表内强类型下层 MCAL 函数钩子按需解耦 `Dio`/`Adc`/`Pwm`，并在 `IOHWAB_STATE` 独占区外调用下层驱动与 DET（无跨模块持锁）。
- **ECUC 与 RTE 端到端闭环**：支持逻辑数字（含方向校验与 `IoHwAbActiveLow` 极性反相）、模拟（按 ADC 组与通道索引提取）与 PWM 执行器信号映射；应用 SWC 可经标准 `SERVICE-SW-COMPONENT-TYPE` + `SWC-BSW-MAPPING` + `PORT-DEFINED-ARGUMENT-VALUE` 同步 C/S 端口直调 `IoHwAb_*`，也可经可选 `IoHwAbRtePortName` 绑定的 S/R 端口由生成物 `IoHwAb_MainFunction` 周期同步；支持 `standalone-virtual-ecu` 与 `config-only` 双交付模式。

## 拒绝与未覆盖范围

- **未覆盖项**：不实现物理传感器标定曲线、诊断开路/短路检测或 ICU/OCU/SPI 复杂外设桥接（留待后续阶段）；未关联到有效底层 `DioChannel`/`AdcGroup`/`PwmChannel` 或方向/类型不匹配的 `IoHwAbRtePortName` 均在计划检查阶段显式拒绝。

## R24-11 条款核验

核验对象是当前生成的单实例服务组件及其同步 MCAL 钩子。RTE 端口调用和初始化见 `core/tests/it/integration/io_mcal.rs` 与 `tests/c/test_iohwab.c`。生成的调用能工作，仍需单独核对组件类型和生命周期。

### 静态契约

- 已核对（runtime/bsw/io/IoHwAb/include/IoHwAb.h 定义 IoHwAb_ConfigType、非重入 Init 原型，src/IoHwAb.c 的初始化服务号为 0x01）：SWS_IoHwAb_00157, 00119。
- 已核对（IoHwAb.h 定义厂商开发错误 0x01–0x06，IoHwAb.c 的 iohwab_report_det 使用 Det.h 的 Det_ReportError，未选择可选唤醒接口）：SWS_IoHwAb_91001, 91004。
- 已核对（IoHwAb.c 的读写路径只分派驱动、返回状态及报告 DET，未设置恢复策略或替代值）：SWS_IoHwAb_00039。

### 适用边界

- 不适用（归属：规范自身对文件结构和不适用项的说明）：SWS_IoHwAb_00097, SWS_IoHwAb_NA_00999。
- 不适用（归属：实板电气信号、防护和板载通信器件集成）：SWS_IoHwAb_00038, 00063, 00079。
- 不适用（归属：中断上下文及其回调路由和执行顺序，本档只做同步调用与周期同步）：SWS_IoHwAb_00032–00034, 00143。
- 不适用（归属：分别初始化多台封装外设，本档只有一个配置实例）：SWS_IoHwAb_00060。
- 不适用（归属：ICU、GPT、OCU 通知接入，当前信号映射不含这些设备）：SWS_IoHwAb_00123, 00106, 00124, 00107, 00155, 00156。
- 不适用（配置：ECUC_Pwm_00133）：SWS_IoHwAb_00122, 00105。PWM 边沿通知。
- 不适用（配置：ECUC_Pwm_00142）：SWS_IoHwAb_91002。PWM 电源就绪回调。
- 不适用（配置：ECUC_Adc_00457）：SWS_IoHwAb_00154。ADC 电源就绪回调。
- 不适用（归属：板级电源模式及其准备、切换 callout）：SWS_IoHwAb_00146, 00147, 00149–00153。

### 已知差距

- 差距 #1064：SWS_IoHwAb_00001, 00025, 00112。样例使用 SERVICE-SW-COMPONENT-TYPE，未按 ECU 抽象组件模板建模，文件名也未携带组件实例和引用。
- 差距 #1064：SWS_IoHwAb_00078, 91003, 91005。IoHwAb.h 仅用基础整数类型包装三类驱动的部分接口，缺少完整导入类型及必需接口，例如 ADC 流指针和 DIO 端口访问。
- 差距 #1064：SWS_IoHwAb_00019, 00021。映射表支持有效电平反相，缺少滤波、消抖、数据寿命和输出延迟属性。
- 差距 #1064：SWS_IoHwAb_00035–00037, 00044, 00061。生成的 Ecu_RuntimeConfig.c 直接调用初始化。未证实 EcuM 独占管理、可配置顺序及完整 BSWMD 入口和调度实体。
- 差距 #1064：SWS_IoHwAb_00158, 00102, 00120。Init 校验要求非空配置，未建立规定的 IDLE 和 JOB_OK 状态。版本接口服务号为 0x03，规范为 0x10。
- 差距 #1064：SWS_IoHwAb_00104, 00121。ADC 支持组通知，但 IoHwAb 未提供分组完成回调。
- 差距 #1064：SWS_IoHwAb_00135, 00136, 00138–00140, 00142。缺少 DCM 信号锁定、调整、物理值读取及各自的编译开关。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/io/IoHwAb/include/IoHwAb_Version.h` 中 `IOHWAB_AR_RELEASE_REVISION_VERSION`、`IOHWAB_SW_MAJOR_VERSION`、`IOHWAB_SW_MINOR_VERSION`、`IOHWAB_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，IoHwAb 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/io/IoHwAb/include/IoHwAb_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，IoHwAb 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/io/IoHwAb/include/IoHwAb_MemMap.h` 中 `#undef IOHWAB_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef IOHWAB_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef IOHWAB_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef IOHWAB_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef IOHWAB_START_SEC_CODE`、`#undef IOHWAB_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
