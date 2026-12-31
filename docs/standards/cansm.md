# CanSM

固定依据为 [AUTOSAR CP R24-11 CAN State Manager](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_CANStateManager.pdf)。

- 不适用（归属：AUTOSAR 上游需求映射）：SWS_CanSM_NA_00001–00003。
- 差距 #1102：SWS_CanSM_00413–00415、00419–00422、00436–00462、00607–00634。尚缺 PN 唤醒标志请求、PN 可用性确认和 EcuM 唤醒验证状态机。
- 差距 #1102：ECUC_CanSM_00344。选择性唤醒配置未实现。

## 非 PN 网络的状态与时序

- `SWS_CanSM_00399–00401、00472–00479、00483–00486、00560`。可选的 CanSMTransceiverId 引用 CanIfTrcvCfg，生成器校验跨网络唯一性并以抽象 ID 绑定 `CanIf_SetTrcvMode`。控制器全部确认 SLEEP 后，依次等待收发器 NORMAL、STANDBY，再进入 NO。离开 NO 时先等 NORMAL，才请求控制器 STOPPED 和 STARTED。无绑定的生成配置按图 7.3 和 7.5 旁路。收发器 SLEEP 由集成层请求，不能完成 CanSM 的等待。
- `SWS_CanSM_00385、00416–00418、00470、00489、00493、00638`。先在独占区内登记目标，释放后调用下层。控制器通知与 CanIf 读回不一致时丢弃，真实唤醒仍可更新记录。收发器只接受当前请求的目标，重复通知不重置等待时间。非 PN 网络不发起唤醒标志检查，收到完成通知只检查初始化和 ID。回调不携带请求序号，无法区分同一 ID、同一目标的不同请求。
- `tests/c/test_cansm.c` 通过可延迟的 CanIf 测试绑定驱动真实 CanTrcv，覆盖同步回调、拒绝、晚到指示及进入 SLEEP 时锁存唤醒。总线关闭恢复沿用 `SWS_CanSM_00514、00515、00636、00653` 的 L1/L2 与额外延迟，关停时的迟到故障不取消控制器模式计时。生成路由由原生 HostBatch 及外置驱动测试验证，未覆盖实板。

`CanSM_Init` 清空请求与恢复计数，按图 7.1 直接进入 PRE_NOCOM。初次 SLEEP 确认前拒绝模式请求，不发出虚构的 ComM 通知。每个控制器独立记录已确认模式、目标与超时。请求失败在下一主周期重试，接受后缺少确认才等待配置的重复间隔。超过重复上限后由主函数向 Det 报告运行时错误 0x0A。所有网络完成 NO 后才允许 DeInit。

- 按图 7.3、7.5 和 7.7，无收发器时旁路收发器操作。进入 SILENT 时先通知 BswM，再逐个关闭 Tx，最后通知 ComM。进入 PRE_NOCOM 时先通知 BswM NO，等待全部 STOPPED 和 SLEEP 后写入 NO，仅在最新请求为 NO 时通知 ComM。
- 图 7.6 和 7.8 的恢复覆盖同网所有控制器。FULL 按连续故障数选择 L1 或 L2，叠加用户给出的主周期数，恢复发送后按 TxEnsured 或全网真实发送确认结束观察。SILENT 恢复保持禁止发送。ECU passive 用 TX_OFFLINE_ACTIVE 模拟上层发送确认，不伪造物理发送。
- 图 7.9 的发送超时执行 STOPPED、STARTED、ONLINE。图 7.10 先尝试直接改速，任一失败则停下全网、通知 ComM NO、重试改速并重启，出口重新判断最新模式请求。主机 Can 仅在 STOPPED 时接受配置表中的标称速率 ID，未建模物理总线时序。
- 配置生成拒绝重复收发器绑定、PNC 和未配对的延迟函数或头文件。集成方提供延迟函数及指定头文件。控制器 PN 草案仅通过隔离的 CanNm 测试替身验证转发，不提供生产 PN 功能。

## MISRA 源码记录

映射头按 [MemMap 协议](memmap/README.md#memmap-类别偏离)检查消费顺序、段闭合和临时属性清理。下列是工程授权下的必需契约位置。工具和人工评估分别保留结果，正式符合性仍取决于逐项复核。

| 规则 | 位置 | 机制 | 工程依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/CanSM/include/CanSM_MemMap.h` 中 `#undef CANSM_START_SEC_CODE`、`#undef CANSM_STOP_SEC_CODE`、`#undef CANSM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef CANSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | 每次映射消费对应请求，SWS_MemMap_00011。 | 维护者 Umaru，ADR 0025 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/CanSM/include/CanSM_MemMap.h` 中 `@file` | START 和 STOP 都要执行同一头的分派，SWS_BSW_00249 排除 MemMap 的整头 guard。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/CanSM/include/CanSM_Version.h` 中 `CANSM_MODULE_ID` | SWS_BSW_00059／00256 的发布宏组。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
