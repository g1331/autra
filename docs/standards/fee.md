# Fee

本篇属于[标准与规范基线](README.md)。依据为 [AUTOSAR CP R24-11 Flash EEPROM Emulation，文档 286](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_FlashEEPROMEmulation.pdf)。

## 所选配置与条款处置

| 范围 | 处置 |
| --- | --- |
| 初始化、状态与进度 | 已核对（主机装载镜像后完成初始化，完成前为 UNINIT）：SWS_Fee_00168、SWS_Fee_00034；已核对（空闲／请求执行中）：SWS_Fee_00128、SWS_Fee_00129；已核对（调度入口处理已接纳作业）：SWS_Fee_00057 |
| 开发错误 | SWS_Fee_00010 定义错误值。模块 21、实例 0。Read `0x02` 检查未初始化、块号、偏移、缓冲区及范围（SWS_Fee_00122、SWS_Fee_00134–00137）；Write `0x03` 检查未初始化、块号及缓冲区（SWS_Fee_00123、SWS_Fee_00138、SWS_Fee_00139）；InvalidateBlock `0x07` 检查未初始化及块号（SWS_Fee_00126、SWS_Fee_00140）；GetJobResult `0x06` 检查未初始化（SWS_Fee_00125）。Init `0x00` 对本配置必需的表指针使用同一指针错误码。 |
| 忙与拒绝 | 请求执行中使用运行时错误 FEE_E_BUSY（SWS_Fee_00133、SWS_Fee_00144、SWS_Fee_00145）。拒绝路径不覆盖现有状态或作业结果（SWS_Fee_00162–00163、SWS_Fee_00165）。 |
| 版本与映射 | 独立 `Fee_Version.h` 和 `Fee_MemMap.h`，按 SWS_BSW_00036 检查导入的主／次版本。 |

读操作保留非零长度约束。偏移必须落在逻辑块内，长度检查用剩余区间避免加法溢出。开发错误在释放 FEE_STATE 后交给 DET，受控 ECU 按 Det 的停止策略退出。

## 主机边界与省略

Fee 只接纳一个异步作业。主机提供者操作已装载的镜像，逻辑槽以有效位区分可读数据和失效数据。正常 ECU 关闭经 NvM WriteAll，再由主机控制层提交完整镜像。Linux 与 Windows 用同目录临时文件替换镜像，读取时检查格式版本、大小和布局标识。替换前发生故障时保留已提交的旧镜像，主机测试覆盖这一场景及重启恢复。Linux 上替换成功后，目录 `fsync` 失败仍会导致提交返回失败，此时旧镜像的保留已无保证。片上 Flash 的擦写时序、磨损均衡、空白检查、掉电原子性及 MemAcc 集成待真实目标阶段验证。

本阶段省略 `Fee_Cancel`、`Fee_EraseImmediateBlock`、`Fee_GetVersionInfo` 和 `Fee_JobEndNotification`。作业由轮询完成。历史接口 `Fee_SetMode` 与 `Fee_JobErrorNotification` 未交付，R24-11 的 Fee API 表已移除这两个入口。#800 承接剩余的 Fee 主机包含边界。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/include/Fee_Version.h` 中 `FEE_AR_RELEASE_REVISION_VERSION`、`FEE_SW_MAJOR_VERSION`、`FEE_SW_MINOR_VERSION`、`FEE_SW_PATCH_VERSION` | 发布固定版本身份。所选配置省略版本查询。依据为 SWS_BSW_00059／00256。 | 维护者 原用户决定，ADR 0023 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/include/Fee_MemMap.h` 中 `@file` | SWS_MemMap_00003／00011 需要逐次处理同一头的 START／STOP。 仅接收 Fee 的段请求，拒绝嵌套、错配与未知请求。 | 维护者 原用户决定，ADR 0023 |
