# Crc

本篇属于[标准与规范基线](README.md)。依据为 [AUTOSAR CP R24-11 CRC Routines，文档 16](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_CRCLibrary.pdf)。

## 所选配置与条款处置

| 范围 | 处置 |
| --- | --- |
| CRC8 SAE-J1850 | 已核对（Crc_CalculateCRC8 的签名与多项式）：SWS_Crc_00031、SWS_Crc_00073 |
| CRC8H2F | 已核对（Crc_CalculateCRC8H2F 的签名与多项式）：SWS_Crc_00043、SWS_Crc_00075 |
| CRC16 CCITT-FALSE | 已核对（Crc_CalculateCRC16 的签名与多项式）：SWS_Crc_00019、SWS_Crc_00077 |
| CRC32 IEEE 802.3 | 已核对（Crc_CalculateCRC32 的签名与多项式）：SWS_Crc_00020、SWS_Crc_00081 |
| 分段与向量 | `nvm_application.c` 在主机 ECU 上检查四种算法的固定向量，并比较分段 CRC32 和期望值。 |
| 错误检测 | §7.6.1 无开发错误，§8.3 将有效参数交由调用方保证。非空数据范围须可读，计算服务不依赖 DET。 |
| 版本与映射 | 独立 `Crc_Version.h` 和 `Crc_MemMap.h`，按 SWS_BSW_00036 检查导入的主／次版本。 |

当前计算使用逐位软件算法。NvM 选择 CRC8、CRC16 或 CRC32，并在块尾存入小端校验值。CRC8H2F 作为独立库接口交付。持久化镜像保留既有 CRC32 布局校验，见 [Fee](fee.md)。

## 省略与后续范围

本阶段省略 `Crc_GetVersionInfo`、`Crc_CalculateCRC16ARC`、`Crc_CalculateCRC32P4`、`Crc_CalculateCRC32P76`、`Crc_CalculateCRC64` 及查表／硬件后端。扩展时按所需算法核对 §7 与 §8 的配置、固定向量和分段计算。版本 API 启用前须确定正式供应方身份（#59）。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/include/Crc_Version.h` 中 `CRC_MODULE_ID`、`CRC_AR_RELEASE_REVISION_VERSION`、`CRC_SW_MAJOR_VERSION`、`CRC_SW_MINOR_VERSION`、`CRC_SW_PATCH_VERSION` | 发布固定模块与版本身份。所选计算 API 无需读取这些宏。依据为 SWS_BSW_00059／00256。 | 维护者 原用户决定，ADR 0023 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/include/Crc_MemMap.h` 中 `@file` | SWS_MemMap_00003／00011 需要逐次处理同一头的 START／STOP。 仅接收 Crc 的段请求，拒绝嵌套、错配与未知请求。 | 维护者 原用户决定，ADR 0023 |
