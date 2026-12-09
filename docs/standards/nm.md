# Nm

固定依据为 [AUTOSAR CP R24-11 Network Management Interface](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_NetworkManagementInterface.pdf)。每个 `NmChannelConfig` 通过 `NmComMChannelRef` 与 ComM 和 CanNm 共享通道句柄，采用 `NM_BUSNM_CANNM`。Nm 被动参数与 CanNm 的 ECU 级开关一致（ECUC_Nm_00242）。CAN/NONE 与 CDD/NONE 通道无 Nm 映射。

Nm 分派主动请求、释放、被动启动和状态查询，并向 ComM 转发 Network Start、Network、Prepare Bus-Sleep 与 Bus-Sleep 通知。ComM 的 SILENT 阶段保持 CanIf 接收，最后关闭控制器。CanIf 报告 NM 发送失败时，经 Nm 转发给目标运行时跟踪。Nm 通道独立运行，高层通过现有主机协调关机入口复用 `Ecu_HostGoDown`。正常关闭按 `Dem_Shutdown`、`NvM_WriteAll` 和存储提交的顺序完成有界落盘。

选定配置范围为单 ECU 的独立 CAN 网络。集群 coordinator、同步 PNC 关闭、PNC 学习和动态映射、其他总线 Nm、远端睡眠 API、硬件 ECU 唤醒和睡眠目标路径属于 #774／#769 后续范围。

HostBatchV3 的 `COMM <ComMChannelId> FULL`／`NO` 使用配置中专属于该通道的 ComM 用户。`MODE <CanControllerId> BUS_OFF_HOLD` 在控制器每次重启后再次注入 Bus-Off，`BUS_OFF_CLEAR` 解除该控制。每个接受的批次在原回执前发布逐网络 `NM_STATE` 行，以批次编号和 epoch 关联。HostBatchV2 协商继续可用。

## MISRA 源码记录

| 规则 | 位置 | 机制 | 工程依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/include/Nm_MemMap.h` 中 `#undef NM_START_SEC_CODE`、`#undef NM_STOP_SEC_CODE`、`#undef NM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef NM_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | 按 [MemMap 协议](memmap/README.md#memmap-类别偏离)消费每次映射请求。 | 维护者 Umaru，ADR 0025 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/include/Nm_MemMap.h` 中 `@file` | START 和 STOP 都要执行同一头的分派，SWS_BSW_00249 排除 MemMap 的整头 guard。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/include/Nm_Version.h` 中 `NM_MODULE_ID` | SWS_BSW_00059／00256 的发布宏组。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
