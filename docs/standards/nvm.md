# NvM

本篇属于[标准与规范基线](README.md)。依据为 [AUTOSAR CP R24-11 NVRAM Manager，文档 33](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_NVRAMManager.pdf)。

## 所选配置与条款处置

| 范围 | 处置 |
| --- | --- |
| 请求面 | 已核对（Init、GetErrorStatus、ReadBlock、WriteBlock、ReadAll、WriteAll 的公开签名）：SWS_NvM_00447、SWS_NvM_00451、SWS_NvM_00454、SWS_NvM_00455、SWS_NvM_00460、SWS_NvM_00461。块 0 查询多块请求状态。 |
| 开发错误 | 模块 20、实例 0。GetErrorStatus `0x04` 检查未初始化、块号和空结果指针（SWS_NvM_00610–00612）。ReadBlock `0x06` 和 WriteBlock `0x07` 检查未初始化、未配置块号及待处理块（SWS_NvM_00614、SWS_NvM_00615、SWS_NvM_00618–00620、SWS_NvM_00624）。ReadAll `0x0C` 和 WriteAll `0x0D` 检查未初始化（SWS_NvM_00646、SWS_NvM_00647）。 |
| 轮询与 CRC | 已核对（任务推进并轮询底层，先计算 CRC 再发写请求）：SWS_NvM_00256、SWS_NvM_00334、SWS_NvM_00346。 |
| 版本与映射 | 独立 `NvM_Version.h` 和 `NvM_MemMap.h`，按 SWS_BSW_00036 检查导入的主／次版本。 |

所选块都有永久 RAM，ReadBlock 和 WriteBlock 的空指针选择永久 RAM。SWS_NvM_00616／00622 的空地址错误条件只适用于同时缺少永久 RAM 和显式同步的配置。拒绝报告在释放 NVM_STATE 后执行，队列已满使用 SWS_NvM_00947／00948 的运行时错误。当前同一时刻最多处理一个单块或多块作业，并可在单块作业后保留一个多块请求。

## 主机边界与省略

使用单 Fee 设备、静态生成块表、NATIVE 或 REDUNDANT、固定 ROM 默认值和 8／16／32 位 CRC。读失败先尝试冗余副本，再从 ROM 恢复。显式写入成功后同步永久 RAM，供关机 WriteAll 使用。启动由 EcuM 装载主机镜像并轮询 ReadAll，正常关闭轮询 WriteAll 后才提交。镜像格式和失效模型见 [Fee](fee.md)。

本阶段省略数据集与索引 API、块保护与 RAM 状态 API、版本查询、取消／擦除／失效、RestoreBlockDefaults、PRAM 专用服务、ValidateAll、FirstInitAll 及底层完成回调。省略优先级队列、重试、显式同步、MemIf 广播和 Dem 事件。当前 ReadAll 遍历所有受支持块，WriteAll 写回永久 RAM，使用镜像布局标识代替标准保留配置块。推进 #773 的诊断存储集成时须核对 Dem 事件、请求队列与生命周期，真实 Flash 验收随目标平台进行。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/include/NvM_Version.h` 中 `NVM_AR_RELEASE_REVISION_VERSION`、`NVM_SW_MAJOR_VERSION`、`NVM_SW_MINOR_VERSION`、`NVM_SW_PATCH_VERSION` | 发布固定版本身份。所选配置省略版本查询。依据为 SWS_BSW_00059／00256。 | 维护者 原用户决定，ADR 0023 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/include/NvM_MemMap.h` 中 `@file` | SWS_MemMap_00003／00011 需要逐次处理同一头的 START／STOP。 仅接收 NvM 的段请求，拒绝嵌套、错配与未知请求。 | 维护者 原用户决定，ADR 0023 |
