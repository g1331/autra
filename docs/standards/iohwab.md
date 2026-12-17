# IoHwAb

固定依据为 [AUTOSAR CP R24-11 I/O Hardware Abstraction](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_IOHardwareAbstraction.pdf)（模块 ID `254`）；因官方 R24-11 MOD ARXML 未定义标准 `IoHwAb` ECUC 容器，其配置表以受控厂商扩展形式提供并在 `official` 对照测试中显式登记。

## 已支持边界

- **运行时抽象层**（`runtime/bsw/io/IoHwAb/`）：纯 C99、零宿主机头，具备独立 `IoHwAb_Version.h` 与 `IoHwAb_MemMap.h`，提供 `IoHwAb_Init`、`IoHwAb_DeInit`、`IoHwAb_GetVersionInfo`、`IoHwAb_ReadDigital`、`IoHwAb_WriteDigital`、`IoHwAb_ReadAnalog`、`IoHwAb_SetPwmDuty`、`IoHwAb_SetPwmPeriodAndDuty`、`IoHwAb_SetPwmOutputToIdle`；通过配置表内强类型下层 MCAL 函数钩子按需解耦 `Dio`/`Adc`/`Pwm`，并在 `IOHWAB_STATE` 独占区外调用下层驱动与 DET（无跨模块持锁）。
- **ECUC 与 RTE 端到端闭环**：支持逻辑数字（含方向校验与 `IoHwAbActiveLow` 极性反相）、模拟（按 ADC 组与通道索引提取）与 PWM 执行器信号映射；应用 SWC 可经标准 `SERVICE-SW-COMPONENT-TYPE` + `SWC-BSW-MAPPING` + `PORT-DEFINED-ARGUMENT-VALUE` 同步 C/S 端口直调 `IoHwAb_*`，也可经可选 `IoHwAbRtePortName` 绑定的 S/R 端口由生成物 `IoHwAb_MainFunction` 周期同步；支持 `standalone-virtual-ecu` 与 `config-only` 双交付模式。

## 拒绝与未覆盖范围

- **未覆盖项**：不实现物理传感器标定曲线、诊断开路/短路检测或 ICU/OCU/SPI 复杂外设桥接（留待后续阶段）；未关联到有效底层 `DioChannel`/`AdcGroup`/`PwmChannel` 或方向/类型不匹配的 `IoHwAbRtePortName` 均在计划检查阶段显式拒绝；`SWS_IOHardwareAbstraction` 尚未导入全量 `requirements/*.json` 清单。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/io/IoHwAb/include/IoHwAb_Version.h` 中 `IOHWAB_AR_RELEASE_REVISION_VERSION`、`IOHWAB_SW_MAJOR_VERSION`、`IOHWAB_SW_MINOR_VERSION`、`IOHWAB_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，IoHwAb 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/io/IoHwAb/include/IoHwAb_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，IoHwAb 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/io/IoHwAb/include/IoHwAb_MemMap.h` 中 `#undef IOHWAB_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef IOHWAB_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef IOHWAB_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef IOHWAB_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef IOHWAB_START_SEC_CODE`、`#undef IOHWAB_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
