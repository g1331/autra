# CanSM

固定依据为 [AUTOSAR CP R24-11 CAN State Manager](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_CANStateManager.pdf)。

- 不适用（归属：AUTOSAR 上游需求映射）：SWS_CanSM_NA_00001–00003。
- 差距 #873：SWS_CanSM_00399–00401、00413–00422、00436–00462、00472–00486、00607–00634。补齐 CanTrcv 的模式、唤醒标志和 PN 回调，并接通 EcuM 唤醒验证。
- 差距 #890：SWS_CanSM_00023、00062、00063、00182、00186、00282–00369、00371、00423、00425–00435、00464–00471、00487–00494、00499、00538–00541、00550–00560、00635、00638、00651、00658、00660、91001。补齐初始化收尾、DeInit、最新请求的守卫及 NO／SILENT 进入顺序。CanSM 当前先关 Tx 再通知 BswM，并在 SLEEP 确认后通知 NO。
- 差距 #890：SWS_CanSM_00064、00189–00235、00385–00398、00500、00510、00512、00600–00606、00653、00654、00656、00664、00666。补齐控制器确认失败后的限次重试、超时与 SILENT 下 Bus-Off 恢复。多控制器网络还需停掉同网络的其他控制器。
- 差距 #890：SWS_CanSM_00502–00507、00524–00535、00542、00543、00561–00570、00639–00642。实现波特率切换及其失败回退。
- 差距 #890：SWS_CanSM_00410–00412、00546、00576–00584、00636、00637、00644–00650、00655、00667–00670、91004。实现 Tx 超时恢复、附加 Bus-Off 延迟、ECU passive 以及控制器 PN 通知（草案）。
- 差距 #890：SWS_CanSM_00008、00243、00597、00598、91002、91003。补齐标准头、导入类型及上下层接口契约。
- 差距 #873：ECUC_CanSM_00137、00344。提供收发器引用与选择性唤醒配置。
- 差距 #890：ECUC_CanSM_00070–00133、00141–00343、00346–00352。补齐 CanSM ECUC 的组合、变体、可选功能和参数到实际运行的验证。

## MISRA 源码记录

映射头按 [MemMap 协议](memmap/README.md#memmap-类别偏离)检查消费顺序、段闭合和临时属性清理。下列是工程授权下的必需契约位置。工具和人工评估分别保留结果，正式符合性仍取决于逐项复核。

| 规则 | 位置 | 机制 | 工程依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/CanSM/include/CanSM_MemMap.h` 中 `#undef CANSM_START_SEC_CODE`、`#undef CANSM_STOP_SEC_CODE`、`#undef CANSM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef CANSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | 每次映射消费对应请求，SWS_MemMap_00011。 | 维护者 Umaru，ADR 0025 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/CanSM/include/CanSM_MemMap.h` 中 `@file` | START 和 STOP 都要执行同一头的分派，SWS_BSW_00249 排除 MemMap 的整头 guard。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/CanSM/include/CanSM_Version.h` 中 `CANSM_MODULE_ID` | SWS_BSW_00059／00256 的发布宏组。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
