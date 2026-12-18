# MemAcc

固定依据为 [AUTOSAR CP R24-11 Memory Access](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_MemoryAccess.pdf)（模块 ID `41`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **纯 C99 地址区段与下层驱动仲裁层**（`runtime/bsw/mem/MemAcc/`，零宿主机头）：发布 `MemAcc_GeneralTypes.h`、`MemAcc_MemApi.h`、`MemAcc.h`，实现 `MemAcc_Init`、`MemAcc_DeInit`、`MemAcc_Cancel`、`MemAcc_GetJobStatus`、`MemAcc_GetJobResult`、`MemAcc_GetProcessedLength`、`MemAcc_GetMemoryInfo`、`MemAcc_GetJobInfo`、`MemAcc_Read`、`MemAcc_Write`、`MemAcc_Erase`、`MemAcc_Compare`（受 `MEMACC_COMPARE_API` 开关控制）、`MemAcc_BlankCheck`、`MemAcc_RequestLock`、`MemAcc_ReleaseLock`、`MemAcc_ActivateMem`、`MemAcc_DeactivateMem`、`MemAcc_HwSpecificService` 与 `MemAcc_MainFunction`。
- **独占区与通知顺序**：独占区 `MEMACC_STATE` 保护内部状态；下层驱动调用与 `job_end_notification` 上层回调均在释放 `MEMACC_STATE` 后执行（ADR 0018）。支持按 `MemAccAddressAreaPriority` 仲裁多地址区段作业、逻辑到物理地址换算、扇区／页对齐检查与擦写重试计数。
- **ECUC 与双模式生成**：支持 `MemAccGeneral`、`MemAccAddressAreaConfiguration` 与 `MemAccSubAddressAreaConfiguration`，绑定主机兼容 `Fls` 驱动或自定义 `MemAcc_MemDriverType`，双模式生成 `MemAcc_Cfg.h`、`MemAcc_PBcfg.c` 与 `SchM_MemAcc.h`；兼容既有仅配置 `NvM` + 空 `Fee` 的工程。

## 拒绝与未覆盖范围

- **显式拒绝集合**：拒绝 `MemAcc64BitSupport = true`、`MemAccSynchronizationGroupConfiguration`、`MemAccPublicCddHeaderFile`、突发擦写（`MemAccUseEraseBurst`/`MemAccUseWriteBurst`）与非 `VARIANT-PRE-COMPILE` 变体。
- **范围说明**：`SWS_MemoryAccess` 暂未导入全量 `requirements/*.json` 逐条审计清单；物理 Flash 硬件擦写／中断／保护与断电验证归 `#823`。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/mem/MemAcc/include/MemAcc_Version.h` 中 `MEMACC_AR_RELEASE_REVISION_VERSION`、`MEMACC_SW_MAJOR_VERSION`、`MEMACC_SW_MINOR_VERSION`、`MEMACC_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，MemAcc 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/mem/MemAcc/include/MemAcc_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，MemAcc 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/mem/MemAcc/include/MemAcc_MemMap.h` 中 `#undef MEMACC_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef MEMACC_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef MEMACC_START_SEC_CODE`、`#undef MEMACC_STOP_SEC_CODE`、`#undef MEMACC_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef MEMACC_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
