# OsekNm

`OsekNm` 是面向 OSEK/VDX Direct Network Management 2.5.3（ISO 17356-5）的伴随通信模块，作为 AUTOSAR CP R24-11 `Nm` 接口下的通用总线网络管理提供者（`NM_BUSNM_GENERICNM`）运行于 Classical CAN 通道，不计入 R24-11 123 份 SWS 模块清单。

## 协议范围与约束

- **8 状态机**：`NMOff`、`NMBusSleep`、`NMNormal`、`NMNormalPrepSleep`、`NMTwbsNormal`、`NMLimpHome`、`NMLimpHomePrepSleep`、`NMTwbsLimpHome`（保持 `NMTwbsNormal` 与 `NMTwbsLimpHome` 分离，确保从 `NMTwbsLimpHome` 唤醒时回到 `NMLimpHome`）。
- **逻辑环与协同休眠**：支持 8 位无符号模距逻辑后继计算、`D == S` 显式漏节点处理、单节点 `L == R` 无死锁协同休眠、拒绝 `Sleep.Ack` 时的 `T_Max` 看门狗保护，以及 `LimpHome` 主动释放、无节点超时休眠与 `Rx/Tx` 对称恢复。
- **元数据与并发**：接收经 `CanIf` 范围/掩码路由透传的 4 字节 `CAN_ID_32` 元数据，校验对齐低位通配掩码及偏移范围并丢弃自回环与非法 DLC（`< 2` 或 `> 8`）；状态修改仅在 `OSEKNM_STATE` 独占区内执行，外部调用（`LSduR`、`Nm`、`Det`）严格位于区外。
- **显式省略**：不支持 CAN FD、局部网络（PN）及未声明的 `Nm_StateChangeNotification` / `Nm_PduRxIndication` 回调。

## MISRA 源码记录

映射头按 [MemMap 协议](memmap/README.md#memmap-类别偏离)核对。以下记录标识必需契约位置，正式符合性仍取决于逐项复核。

| 规则 | 位置 | 机制 | 工程依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/OsekNm/include/OsekNm_MemMap.h` 中 `#undef OSEKNM_START_SEC_CODE`、`#undef OSEKNM_STOP_SEC_CODE`、`#undef OSEKNM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef OSEKNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | 每次映射消费对应请求，SWS_MemMap_00011。 | Approved by maintainers, ADR 0025 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/OsekNm/include/OsekNm_MemMap.h` 中 `@file` | START 和 STOP 都要执行同一头的分派，SWS_BSW_00249 排除 MemMap 的整头 guard。 | Approved by maintainers, ADR 0023 |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/OsekNm/include/OsekNm_Version.h` 中 `OSEKNM_MODULE_ID` | SWS_BSW_00059／00256 的发布宏组。 | Approved by maintainers, ADR 0023 |
