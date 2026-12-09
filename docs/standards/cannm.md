# CanNm

固定依据为 [AUTOSAR CP R24-11 CAN Network Management](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_CANNetworkManagement.pdf)。选用 Classical CAN，按 ComM 通道独立计时和保存状态。

| 行为 | 实现与边界 |
| --- | --- |
| 五态生命周期 | Bus-Sleep、Repeat Message、Normal Operation、Ready Sleep、Prepare Bus-Sleep。CAN 收到休眠网络的 NM PDU 时通知上层决定唤醒。Prepare Bus-Sleep 收到 NM PDU 回到 Repeat Message。依据 §7.2、图 7.1。 |
| 接收与 Repeat Message Request | Network Mode 中有效接收和成功发送确认刷新 NM Timeout。Node Detection 启用时，Ready Sleep／Normal Operation 中收到 CBV bit 0 或本地 Repeat 请求进入 Repeat Message。本地请求置发送 CBV bit 0，离开 Repeat Message 时清除。 |
| 周期发送 | Nm 启用时按 `CanNmMsgCycleOffset` 和 `CanNmMsgCycleTime` 执行。停止或取消发送由 CanIf 确认路径归还 Tx 所有权。 |
| 被动模式 | `CanNmGlobalConfig/CanNmPassiveModeEnabled` 在整个 ECU 上生效（ECUC_CanNm_00010、§7.9.3）。被动配置无 Tx PDU，Repeat Message 计时到期后进入 Ready Sleep。 |

选定 PDU 必须覆盖整个 Classical CAN 帧，长度须与系统和 CanIf 相同。直连 Rx 的 CanNm 与 CanIf PDU ID 相同。活动通道的 Tx 确认 ID 可独立配置。立即发送次数只接受 0，并拒绝显式立即周期。用户数据接口、节点 ID 查询接口、PN/PNC、Car Wake-up、减载、显式通信控制、同步关闭、硬件唤醒验证和 MCU 时间证据留在 #774／#769 后续范围。

**下层连接差距。** #774 规定 `CANIF_UL_CANNM` 直连。SWS_CanNm_00512 的周期发送要求调用 `LSduR_CanNmTransmit`，图 9.1 与 9.2 的发送、确认和接收经 LSduR。选定主机配置直接调用 CanIf 发送并直接分派给 CanNm，保留该 R24-11 差距。CanNm 和 CanIf 均在释放自身独占区后调用对方。

## MISRA 源码记录

映射头按 [MemMap 协议](memmap/README.md#memmap-类别偏离)核对。以下记录标识必需契约位置，正式符合性仍取决于逐项复核。

| 规则 | 位置 | 机制 | 工程依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/include/CanNm_MemMap.h` 中 `#undef CANNM_START_SEC_CODE`、`#undef CANNM_STOP_SEC_CODE`、`#undef CANNM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef CANNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | 每次映射消费对应请求，SWS_MemMap_00011。 | 维护者 Umaru，ADR 0025 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/include/CanNm_MemMap.h` 中 `@file` | START 和 STOP 都要执行同一头的分派，SWS_BSW_00249 排除 MemMap 的整头 guard。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/include/CanNm_Version.h` 中 `CANNM_MODULE_ID` | SWS_BSW_00059／00256 的发布宏组。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
