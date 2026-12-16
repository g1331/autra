# Crc

本篇属于[标准与规范基线](README.md)。依据为 [AUTOSAR CP R24-11 CRC Routines，文档 16](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_CRCLibrary.pdf) §7–10 和同版 ECUC MOD。

## 计算与配置

独立 Crc 模块使用预编译变体，包含一个 `CrcGeneral`。每个模式参数可出现 0 或 1 次。下表给出枚举前缀，后缀为 `_TABLE`（每字节查两次 16 项常量表）、`_RUNTIME`（逐位计算）或 `_HARDWARE`（保留官方枚举，当前目标在检查计划时拒绝）。仅草案参数在 MOD 中显式给出默认值。按 SWS §10 的默认选择，省略参数或未提供独立模块时使用 TABLE。各项独立写入 `Crc_Cfg.h`，Com 和 NvM 也使用这组配置。

| 参数 | 枚举前缀 | 正向多项式（十六进制） | 初值 / 末异或 | 输入和结果反射 |
| --- | --- | --- | --- | --- |
| Crc8Mode | CRC_8 | 1D | 全 1 / 全 1 | 否 |
| Crc8H2FMode | CRC_8H2F | 2F | 全 1 / 全 1 | 否 |
| Crc16Mode | CRC_16 | 1021 | 全 1 / 0 | 否 |
| Crc16ARCMode | CRC_16_ARC | 8005 | 0 / 0 | 是 |
| Crc32Mode | CRC_32 | 04C11DB7 | 全 1 / 全 1 | 是 |
| Crc32P4Mode | CRC_32P4 | F4ACFB13 | 全 1 / 全 1 | 是 |
| Crc32P76Mode（草案） | CRC_32P76 | 6938392D | 全 1 / 0 | 否 |
| Crc64Mode | CRC_64 | 42F0E1EBA9EA3693 | 全 1 / 全 1 | 是 |

首段忽略传入初值。续段传入上一段返回值，由例程撤销末异或。反射例程用反向多项式右移，寄存器始终保持反射方向。`tests/c/test_crc.c` 在两种软件模式下核对官方向量、Check 值、分段和空续段。

## 链接与发布

- 生成工程的 `autra_crc` 静态库按例程拆分归档成员。单独使用库时链接此目标。完整 ECU 的 Com、NvM 等还会引入各自引用的例程。`core/tests/native/integration/crc.rs` 用单一 CRC32P76 调用核对两种模式的结果、符号表及链接映射。
- `Crc_GetVersionInfo` 常供，官方没有版本开关。采用有类型的函数接口，保留函数地址并保证输出实参只求值一次。空指针直接返回，库不调用 Det。已核对（头宏为建议，采用函数以遵循 MISRA C:2012 D4.9）：SWS_Crc_00017。
- `Crc_Version.h` 和 BSWMD 发布模块 201、AR 4.10.0、项目软件版本。Vendor ID 为 0 占位，正式编号未分配，见 #59。
- 不适用（归属：AUTOSAR Crc 规范的上游需求映射）：SWS_Crc_NA_00051。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/mem/Crc/include/Crc_Version.h` 中 `CRC_MODULE_ID`、`CRC_AR_RELEASE_REVISION_VERSION`、`CRC_SW_MAJOR_VERSION`、`CRC_SW_MINOR_VERSION`、`CRC_SW_PATCH_VERSION` | 发布固定模块与版本身份。所选计算 API 无需读取这些宏。依据为 SWS_BSW_00059／00256。 | 维护者 原用户决定，ADR 0023 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/mem/Crc/include/Crc_MemMap.h` 中 `@file` | SWS_MemMap_00003／00011 需要逐次处理同一头的 START／STOP。 仅接收 Crc 的段请求，拒绝嵌套、错配与未知请求。 | 维护者 原用户决定，ADR 0023 |
