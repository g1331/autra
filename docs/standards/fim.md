# Function Inhibition Manager（FiM）

依据 [Classic Platform R24-11，Document 82](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_FunctionInhibitionManager.pdf) 第 7、8、10 章。适用范围为单分区、预编译配置、独立 Dem 与 FiM。模块号 11，供应商号暂未分配，软件版本来自 Autra_Version.h。

## 配置和运行

- 选择活动 Dem 和 FiM 时启用 `DemTriggerFiMReports`，配置 FiM 主函数的 BSWMD 和 SchM 映射，周期与 `FiMMainFunctionPeriod` 一致。未选 FiM 的工程不需要 FiM 头、表、调用或调度项。配置交付模式由集成者提供启动与独占区。
- `FiMConfigSet` 中的 `FiMFID` 使用唯一 uint16 句柄。生成 `FiMConf_FiMFID_<短名>`。可选的 `FunctionInhibition` 服务端口 `Func_<短名>` 必须与同一功能的句柄一致。`FiMDevErrorDetect` 控制 Det 报告，关闭后依然保留失败返回与输出保护。每条 `FiMInhibitionConfiguration` 指定一个 FID 和一个掩码。可同时引用事件和 `FiMSummaryEvent`，后者仅可引用活动 Dem 的事件。生成器展开汇总并按事件、功能、掩码去重。同一功能的任一条件命中即抑制。
- NvM 读取完成后调用 `FiM_Init(NULL_PTR)`，随后 `Dem_Init` 在监测状态可读时调用 `FiM_DemInit`。首次计算完成前查询返回 E_NOT_OK，并将有效输出置 FALSE。启用通知时 Dem 在监测状态改变后释放 DEM_STATE 再通知。轮询模式由主函数重读。FiM 在 FIM_STATE 外读取 Dem，重新入区时丢弃已被新通知取代的读结果。不可读事件不贡献抑制。
- `FIM_LAST_FAILED` 检查 TF，`FIM_NOT_TESTED` 检查 TNCTOC，`FIM_TESTED` 检查 TNCTOC 清零，`FIM_TESTED_AND_FAILED` 同时要求 TF 置位与 TNCTOC 清零。可用性单独控制，恢复可用时仍需满足全部监测条件。
- 已核对（FiM.c 的句柄查找、可用性与独立计数，FiM_Types.h 的预编译配置和导入类型，FiM_Dem.h 与 Det 的调用）：SWS_Fim_00003、00015、00022、00027、00043、00044、00065、00066、00079–00081、00092。
- 已核对（生成器按配置上限检查输入事件、汇总事件、每组事件和抑制关系数量）：ECUC_FiM_00606–00609。

## 条款差距

- 差距 #1103：SWS_Fim_00008、00009。未交付后构建标定和测量接口。
- 差距 #1103：ECUC_FiM_00605、SWS_Fim_00098–00101。Dem 组件因果链与组件抑制未实现。
- 差距 #1103：ECUC_FiM_00613、00614、SWS_Fim_00109、00110、91001–91004。未交付 FID 状态变化回调。
- 差距 #1103：SWS_Fim_00107、00108。可用性控制只提供 C API，未交付控制端口。
- 不适用（归属：AUTOSAR 上游需求映射）：SWS_Fim_NA_00999。

## MISRA 记录

版本宏按 SWS_BSW_00059／00256 发布。FiM_MemMap.h 按 SWS_MemMap_00003／00011 重复包含并消费段请求，参见 ADR 0025。静态检查仅覆盖受测配置，不构成完整符合性结论。

| 规则 | 位置 | 依据 | 处置 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/diag/FiM/include/FiM_Version.h` 中 `FIM_AR_RELEASE_REVISION_VERSION`、`FIM_SW_MAJOR_VERSION`、`FIM_SW_MINOR_VERSION`、`FIM_SW_PATCH_VERSION` | 公开发布固定版本身份，依据 SWS_BSW_00059／00256。 | 维护者 原用户决定，ADR 0023 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/diag/FiM/include/FiM_MemMap.h` 中 `@file` | SWS_MemMap_00003／00011 要求逐次处理同一头的 START／STOP，拒绝未知请求、嵌套和错配。 | 维护者 原用户决定，ADR 0023 |
