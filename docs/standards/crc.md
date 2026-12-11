# Crc

本篇属于[标准与规范基线](README.md)。依据为 [AUTOSAR CP R24-11 CRC Routines，文档 16](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_CRCLibrary.pdf)。

- 不适用（归属：AUTOSAR Crc 规范的上游需求映射）：SWS_Crc_NA_00051。
- 差距 #875：SWS_Crc_00013。生成工程只链接被调用的计算例程，仍需验证最终链接产物。
- 差距 #875：SWS_Crc_00056–00059、00061–00064、00067–00069、00071、00079、00080、00083–00092。缺 CRC-16/ARC、CRC32P4、CRC64 和草案 CRC32P76。
- 差距 #875：SWS_Crc_00011、00017、00021、00048、00050。版本服务和 BSWMD 发布仍待闭合，正式供应方身份另由分配方提供。
- 差距 #875：ECUC_Crc_00006、00025、00026、00030–00036。当前实现未消费独立 Crc 模块的配置。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/mem/Crc/include/Crc_Version.h` 中 `CRC_MODULE_ID`、`CRC_AR_RELEASE_REVISION_VERSION`、`CRC_SW_MAJOR_VERSION`、`CRC_SW_MINOR_VERSION`、`CRC_SW_PATCH_VERSION` | 发布固定模块与版本身份。所选计算 API 无需读取这些宏。依据为 SWS_BSW_00059／00256。 | 维护者 原用户决定，ADR 0023 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/mem/Crc/include/Crc_MemMap.h` 中 `@file` | SWS_MemMap_00003／00011 需要逐次处理同一头的 START／STOP。 仅接收 Crc 的段请求，拒绝嵌套、错配与未知请求。 | 维护者 原用户决定，ADR 0023 |
