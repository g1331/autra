# CanNm

固定依据为 [AUTOSAR CP R24-11 CAN Network Management](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_CANNetworkManagement.pdf)。

选用 0x28 的主动通道开启 CanNmComControlEnabled。BswM 通过 Nm 调用 CanNm 的发送开关。禁发暂停周期发送和网络超时，重复消息状态的计时继续。恢复后在下一主周期重新发送。**NM 禁收是本项目的集成策略**。CanNm_SetRxDisabled 在 CanNm_RxIndication 入口按通道阻止新帧触发唤醒、重复消息或超时刷新。标准发送开关不提供禁收语义，未增加私有 ECUC 参数。

- 已核对（CanNm_Control 与 CanNm_NetworkStep，主动 CAN 通道）：SWS_CanNm_00170、00172–00174、00176–00179、00215、00216、00262、00264、00295。
- 不适用（归属：AUTOSAR 上游需求映射）：SWS_CanNm_NA_00000–00009。
- 不适用（归属：服务调用方的初始化前置条件）：SWS_CanNm_00254、00256、00259、00261、00263、00265、00267、00269–00279、00281、00339、00345。
- 差距 #202：SWS_CanNm_00283、00285。仍需验证目标中断上下文与多控制器回调重入。
- 差距 #890：SWS_CanNm_00127、00336。Bus-Sleep 的接收通知与 DET 报告延后到主函数，同一周期内多帧接收只触发一次。
- 差距 #890：SWS_CanNm_00228、00231、00253、00284、00305、00309、00312、00324–00326、00351、00512、91001。接通 LSduR 收发、确认及 TriggerTransmit，核对下层 ABI 和启动顺序。当前周期发送直调 CanIf。
- 差距 #890：SWS_CanNm_00025、00035、00037、00086、00132、00133、00138、00159、00160、00166、00217–00220、00222、00266、00268、00327–00333、00407、00450、00501、00510。补齐 PDU 缓存、节点查询、用户数据及 PduR 回调。
- 差距 #890：SWS_CanNm_00014、00023、00052、00069–00073、00088、00122、00156、00157、00175、00180、00238、00335、00401、00402。补齐发送开关、立即确认及立即重启、减载和主动唤醒位。
- 差距 #890：SWS_CanNm_00130、00149–00154、00181–00187、00226、00227、00249、00280、00282、00338、00340–00342、00348、00405、00406、00408。补齐网关同步、远端休眠、Car Wake-up 和同步协调位。
- 差距 #890：SWS_CanNm_00061、00066、00344、00346、00380–00385、00409–00446、00454–00500、00502–00504、00511、00513–00523、91004–91006。补齐 PN/PNC、学习、关闭请求、PN 发送计时及通知。
- 差距 #890：SWS_CanNm_00189–00195、00224、00244、00245、00257、00260、00316、00317、00352、00507、91002。补齐开发错误开关、被动变体的 API 可用性、DeInit 和完整错误表。
- 差距 #890：SWS_CanNm_00006、00033、00051、00060、00074–00085、00089、00101、00110、00112、00113、00116、00117、00119、00123、00128、00137、00146、00161、00202、00203、00208–00214、00221、00223、00237、00247、00255、00447。核对各状态的超时与发送门控、休眠重启、节点检测组合及配置对实际运行的影响。
- 差距 #890：ECUC_CanNm_00001–00028、00032–00056、00066–00097。补齐 CanNm ECUC 变体、定时、DET 开关、数据路由及配置消费的验证。

## MISRA 源码记录

映射头按 [MemMap 协议](memmap/README.md#memmap-类别偏离)核对。以下记录标识必需契约位置，正式符合性仍取决于逐项复核。

| 规则 | 位置 | 机制 | 工程依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/CanNm/include/CanNm_MemMap.h` 中 `#undef CANNM_START_SEC_CODE`、`#undef CANNM_STOP_SEC_CODE`、`#undef CANNM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef CANNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | 每次映射消费对应请求，SWS_MemMap_00011。 | 维护者 Umaru，ADR 0025 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/CanNm/include/CanNm_MemMap.h` 中 `@file` | START 和 STOP 都要执行同一头的分派，SWS_BSW_00249 排除 MemMap 的整头 guard。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/CanNm/include/CanNm_Version.h` 中 `CANNM_MODULE_ID` | SWS_BSW_00059／00256 的发布宏组。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
