# Fls

固定依据为 [AUTOSAR CP R24-11 Flash Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_FlashDriver.pdf)（模块 ID `92`）。该版将 Fls 标为 obsolete；主机沿用受控 Fls 兼容入口并经 `MemAcc` 接入 `Fee`，通过周期函数推进虚拟 NOR 扇区作业，支持 `FLS_ERASE_VERIFICATION_ENABLED`／`FLS_WRITE_VERIFICATION_ENABLED`、全部可选 API 编译开关及 `Fls_Cancel` 同步结算与结束／错误通知回调。

- 不适用（归属：AUTOSAR 上游需求映射）：SWS_Fls_NA_00366。
- 不适用（归属：集成方提供周期调度）：SWS_Fls_00038。
- 不适用（配置：ECUC_Fls_00293 关闭版本信息 API，正式 Vendor ID 归 #59，生成器拒绝启用 `FlsVersionInfoApi = true`）：SWS_Fls_00363。
- 不适用（配置：ECUC_Fls_00322 关闭硬件超时监督，生成器拒绝启用 `FlsTimeoutSupervisionEnabled = true`）：SWS_Fls_00272、00359–00362。
- 已核对（Fls.c 与 Fls.h 的 release 检查、inspect/persistence.rs 按起点和扇区数验证连续区间与总长度）：SWS_Fls_00206、00208。范围限主机线性镜像。
- persistence.rs 以不整除的页大小验证静态拒绝。保护及按需装载选项的拒绝仅对应各自 ECUC 参数，不能证明实际 Flash 访问代码的耗时。
- 差距 #1100：SWS_Fls_00001–00003、00014、00048、00086、00088、00104–00106、00137–00144、00154、00196、00209、00211–00215、00232–00234、00345、00346、00385–00390。主机 Fls 镜像未证明外置 Flash、控制器寄存器与保护、访问代码装载、硬件并行和中断。

## MISRA 记录

本表列出这三类必需契约在 Fls 中的源码位置与依据。[#58 的关闭记录](https://github.com/g1331/autra/issues/58#issuecomment-7474081366) 说明了旧人工台账的退役与 [ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md) 下的现行门禁。Fls 的逐处技术复核及认证级 221 项人工评估仍待完成。

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Fls/include/Fls_Version.h` 中 `FLS_AR_RELEASE_REVISION_VERSION`、`FLS_SW_MAJOR_VERSION`、`FLS_SW_MINOR_VERSION`、`FLS_SW_PATCH_VERSION` | SWS_BSW_00059／00256 的固定发布字段，供首包含消费者检查。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Fls 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Fls/include/Fls_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 guard。每个 START 和 STOP 都要重新处理，并检查嵌套、错配和未知请求。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Fls 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Fls/include/Fls_MemMap.h` 中 `#undef FLS_START_SEC_CODE`、`#undef FLS_STOP_SEC_CODE`、`#undef FLS_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef FLS_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef FLS_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef FLS_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED` | SWS_MemMap_00011 要求处理后撤销段请求，供下一次映射读取实际的新请求。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
