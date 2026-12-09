# CanSM

固定依据为 [AUTOSAR CP R24-11 CAN State Manager](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_CANStateManager.pdf)。配置通过 `CanSMManagerNetwork` 把一个 `ComMChannel` 绑定到一个 `CanIfCtrlCfg`。同一 ECU 可配置多个网络，控制器和恢复状态分别归属各自的网络。

| 行为 | 实现与边界 |
| --- | --- |
| No、Silent、Full Communication | ComM 请求由周期函数执行，按 CanIf 控制器指示完成 STOPPED、SLEEP 或 STARTED 切换。SILENT 保持接收并阻止发送。依据 §7.2、图 7.1、7.3、7.5、7.7。 |
| Bus-Off | CanIf 回调先关闭发送。CanSM 按序向 BswM 发布 `CANSM_BSWM_BUS_OFF`、向 ComM 发布 SILENT，并向配置的 Dem 事件提交 `DEM_EVENT_STATUS_PREFAILED`。依据 SWS_CanSM_00508／00521／00522、图 7.8。 |
| L1／L2 恢复 | 控制器重启且从最后一次 Bus-Off 起经过所选等待时间后恢复发送。连续次数达到阈值即选 L2。恢复发送后经过 TxEnsured 才清零并向配置的 Dem 事件报告 PASSED。依据 SWS_CanSM_00511／00514／00515／00496／00498。 |

计时以配置的 `CanSM_MainFunction` 周期为单位。配置校验拒绝多控制器归属、非整周期和 Tx confirmation polling。受控主机通过标准 CanIf 和逻辑时钟验证状态机。CAN 收发器、选择性唤醒、硬件 Bus-Off ISR、波特率切换、Icom、ECU passive Tx mode、控制器模式重试超时策略和目标时序属于后续目标范围，跟踪 #774 与 #769。HostBatch 的状态查询是项目接口。

本主机剖面在 CanIf 完成 Tx 关闭后发布 BswM 的 SILENT 状态，并在控制器确认 SLEEP 后发布 NO 状态。SWS_CanSM_00434／00541 和 00431 分别把 BswM 通知放在对应的发送门控和预休眠动作前。

## MISRA 源码记录

映射头按 [MemMap 协议](memmap/README.md#memmap-类别偏离)检查消费顺序、段闭合和临时属性清理。下列是工程授权下的必需契约位置。工具和人工评估分别保留结果，正式符合性仍取决于逐项复核。

| 规则 | 位置 | 机制 | 工程依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/include/CanSM_MemMap.h` 中 `#undef CANSM_START_SEC_CODE`、`#undef CANSM_STOP_SEC_CODE`、`#undef CANSM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef CANSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | 每次映射消费对应请求，SWS_MemMap_00011。 | 维护者 原用户决定，ADR 0025 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/include/CanSM_MemMap.h` 中 `@file` | START 和 STOP 都要执行同一头的分派，SWS_BSW_00249 排除 MemMap 的整头 guard。 | 维护者 原用户决定，ADR 0023，技术复核待完成 |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/include/CanSM_Version.h` 中 `CANSM_MODULE_ID` | SWS_BSW_00059／00256 的发布宏组。 | 维护者 原用户决定，ADR 0023，技术复核待完成 |
