# Fls

固定依据为 [AUTOSAR CP R24-11 Flash Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_FlashDriver.pdf)。该版将 Fls 标为 obsolete。主机沿用 Fls 兼容接口，经周期函数推进虚拟扇区作业。Fls 在发布结果后调用已配置的对应完成或错误通知。生成配置将两个回调均设为 `NULL_PTR`，上层通过 `Fls_GetJobResult` 轮询结果。

- 不适用（归属：AUTOSAR 上游需求映射）：SWS_Fls_NA_00366。
- 不适用（归属：集成方提供周期调度）：SWS_Fls_00038。
- 差距 #823：SWS_Fls_00001–00003、00014、00048、00086、00088、00104–00106、00137–00144、00154、00196、00205–00215、00232–00234、00345、00346、00385–00390。核对外置 Flash、控制器寄存器与保护、访问代码装载、硬件并行和中断。
- 差距 #892：SWS_Fls_00004、00310–00319、00361、91001。核对忙和硬件故障的分类、错误码与 DET 路径。
- 差距 #892：SWS_Fls_00015、00191、00249、00268。补齐初始化参数错误、硬件初始化和重复调用契约。
- 差距 #892：SWS_Fls_00033、00147、00183、00229、00230、00252、00335、00336、00356。主机步进在途时，`Fls_Cancel` 可先返回。调用方须保持作业缓冲区有效且不得复用，直到当前步进返回并发布 `MEMIF_JOB_CANCELED`。补齐同步取消、回调与状态证据。
- 差距 #892：SWS_Fls_00022、00039、00055、00056、00235、00255、00269、00272、00359、00360、00362。补齐作业结束和失败通知、读取／写入验证、超时与调度契约。
- 差距 #892：SWS_Fls_00020、00021、00023–00030、00034–00036、00065、00066、00097–00100、00110、00145、00146、00150–00153、00155–00167、00184–00187、00193、00216–00218、00223、00236、00240–00248、00250、00251、00253、00254、00256–00263、00273、00327–00334、00337–00344、00347–00349、00358、00363–00383。补齐公开类型、参数拒绝、可选 API 开关和各作业结果的验证。
- 差距 #892：ECUC_Fls_00001–00323、SWS_Fls_00352–00355。当前几何和处理配额由主机配置给出。补齐 Fls ECUC 变体、配置消费和发布信息。

## MISRA 记录

本表列出这三类必需契约在 Fls 中的源码位置与依据。[#58 的关闭记录](https://github.com/g1331/autra/issues/58#issuecomment-7474081366) 说明了旧人工台账的退役与 [ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md) 下的现行门禁。Fls 的逐处技术复核及认证级 221 项人工评估仍待完成。

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Fls/include/Fls_Version.h` 中 `FLS_AR_RELEASE_REVISION_VERSION`、`FLS_SW_MAJOR_VERSION`、`FLS_SW_MINOR_VERSION`、`FLS_SW_PATCH_VERSION` | SWS_BSW_00059／00256 的固定发布字段，供首包含消费者检查。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Fls 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Fls/include/Fls_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 guard。每个 START 和 STOP 都要重新处理，并检查嵌套、错配和未知请求。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Fls 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Fls/include/Fls_MemMap.h` 中 `#undef FLS_START_SEC_CODE`、`#undef FLS_STOP_SEC_CODE`、`#undef FLS_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef FLS_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | SWS_MemMap_00011 要求处理后撤销段请求，供下一次映射读取实际的新请求。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
