# MemIf

固定依据为 [AUTOSAR CP R24-11 Memory Abstraction Interface](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_MemoryAbstractionInterface.pdf)（模块 ID `22`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **纯 C99 静态设备路由层**（`runtime/bsw/mem/MemIf/`，零宿主机头）：发布 `MemIf_ConfigType`、`MemIf_DeviceConfigType` 与标准服务 `MemIf_Read`、`MemIf_Write`、`MemIf_Cancel`、`MemIf_GetStatus`（支持 `MEMIF_BROADCAST_ID = 0xFFu`，按 `UNINIT > BUSY > BUSY_INTERNAL > IDLE` 汇聚多设备状态）、`MemIf_GetJobResult`、`MemIf_InvalidateBlock`、`MemIf_EraseImmediateBlock`。
- **DET 校验**：`MEMIF_DEV_ERROR_DETECT == STD_ON` 时校验设备索引越界（`MEMIF_E_PARAM_DEVICE = 0x01u`）与空指针（`MEMIF_E_PARAM_POINTER = 0x02u`）；无独占区与周期主函数。
- **ECUC 与双模式生成**：支持 `MemIfGeneral`（`MemIfDevErrorDetect`、`MemIfNumberOfDevices`、`MemIfVersionInfoApi`），在 `standalone-virtual-ecu` 与 `config-only` 双模式下生成 `MemIf_Cfg.h` 与 `MemIf_PBcfg.c`；兼容既有仅配置 `NvM` + 空 `Fee` 的工程并自动合成单设备路由表。

## 拒绝与未覆盖范围

- **版本信息与多设备边界**：正式供应方 Vendor ID 归 `#59`，配置 `MemIfVersionInfoApi = true` 在生成前显式拒绝；当前单 `Fee` 剖面拒绝 `MemIfNumberOfDevices != 1`；`SWS_MemoryAbstractionInterface` 逐条核算见下文。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/mem/MemIf/include/MemIf_Version.h` 中 `MEMIF_AR_RELEASE_REVISION_VERSION`、`MEMIF_SW_MAJOR_VERSION`、`MEMIF_SW_MINOR_VERSION`、`MEMIF_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，MemIf 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/mem/MemIf/include/MemIf_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，MemIf 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/mem/MemIf/include/MemIf_MemMap.h` 中 `#undef MEMIF_START_SEC_CODE`、`#undef MEMIF_STOP_SEC_CODE`、`#undef MEMIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef MEMIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |

## R24-11 条款核算

Unity 的双设备替身只验证运行时分派与越界返回。生成链限定一个 Fee，版本服务及设备数拒绝见 `core/tests/it/integration/persistence.rs`。

- 已核对（MemIf.h 错误码、MemIf_Types.h 的状态与作业结果枚举、Std_Types.h 导入）：SWS_MemIf_00006、00010、00037、00064、00065。
- 已核对（MemIf.c 按设备表取函数指针，MemIf_PBcfg.c 绑定所选 Fee 的七个服务）：SWS_MemIf_00020、00047。未交付 Ea。
- 已核对（inspect/persistence.rs 读取唯一 MemIfGeneral 及 DET 开关）：ECUC_MemIf_00025、00034、00035。
- 不适用（归属：规范自身列出的排除项）：SWS_MemIf_NA_00999。
- 差距 #1068：SWS_MemIf_00011、00018、00019。服务表与头文件用 uint16，未满足正文 uint8 表述；单设备仍查表及检查索引，未改为忽略索引的宏。
- 差距 #1068：SWS_MemIf_00035。广播返回值优先级有测试，但 MemIf.c 在首个 UNINIT 提前退出，未逐一调用剩余设备。
