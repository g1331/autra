# CanNm

固定依据为 [AUTOSAR CP R24-11 CAN Network Management](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_CANNetworkManagement.pdf)。

选用 0x28 的主动通道开启 CanNmComControlEnabled。BswM 通过 Nm 调用 CanNm 的发送开关。禁发暂停周期发送和网络超时，重复消息状态的计时继续。恢复后在下一主周期重新发送。**NM 禁收是本项目的集成策略**。CanNm_SetRxDisabled 在 CanNm_RxIndication 入口按通道阻止新帧触发唤醒、重复消息或超时刷新。标准发送开关不提供禁收语义，未增加私有 ECUC 参数。

- 已核对（CanNm_Control 与 CanNm_NetworkStep，主动 CAN 通道）：SWS_CanNm_00170、00172–00174、00176–00179、00215、00216、00262、00264、00295。
- 不适用（归属：AUTOSAR 上游需求映射）：SWS_CanNm_NA_00000–00009。
- 不适用（归属：服务调用方的初始化前置条件）：SWS_CanNm_00254、00256、00259、00261、00263、00265、00267、00269–00279、00281、00339、00345。
- 差距 #202：SWS_CanNm_00283、00285。仍需验证目标中断上下文与多控制器回调重入。

启用全局 PN 且配置了消息超时时，每次请求发送启动通道的确认计时器（`SWS_CanNm_00064`），收到确认即停止（`SWS_CanNm_00065`）。`test_confirmation_stops_shared_timer` 用两次快速发送和一次确认锁定该行为。尚未确认的请求数用于匹配后续回调，不延长计时。

## 生成配置与调用顺序

所选网络使用 Classical CAN 和 1 至 8 字节等长 NM PDU。每个通道有一个 ComM 句柄、一个或多个接收句柄，主动配置另有一个发送句柄。生成器核对物理通道、控制器、帧长度和句柄唯一性。两种交付都生成预编译配置表、接口开关、SchM 头及模块描述。独立虚拟 ECU 先初始化 CanIf、LSduR 和 PduR，再执行 CanNm_Init 和 Nm_Init。仅生成配置时由集成方按此顺序启动并实现独占区。

- 发送经过 LSduR_CanNmTransmit 和 CanIf_Transmit。确认、接收和 TriggerTransmit 由 LSduR 按下层句柄映射回 CanNm。即时确认按下层接受请求处理，路由不再注册确认回调。被动配置不生成发送路由。重复消息阶段的立即发送按成功接收的请求计数，拒绝时下一拍重试。正常运行时有效接收可以用减载周期重启发送计时。
- 接收先校验长度、元数据和 PN 条件，再逐帧更新缓存。Bus-Sleep 收到有效帧立即通知 Nm 并报告运行错误。用户数据占用节点号、控制位和 PN 向量之外的字节。直接设置与 Com 供数互斥，Com 模式经 PduR 取数并回传确认。取数失败保留最近一次成功取到的字节。错误句柄、未接收和短缓冲区不改写输出。
- 远端休眠以正常运行期间的静默时间判定。收到帧或进入重复消息状态时取消已发布的休眠指示。协调位按变化通知，设置本端 ReadySleep 或请求总线同步会触发单次发送。Car Wake-up 按配置的字节、位和可选节点号过滤，回调可读取当前帧。[Nm 整车唤醒](nm.md#预编译接口与整车唤醒) 与普通接收流程独立。此处验证总线级行为，跨总线协调簇和硬件选择唤醒不在交付范围。
- [静态 PN](nm.md#静态局部网络) 使用末尾一个字节。CanSM 确认 PN 可用后，CanNm 按 PNI、保持唤醒选项和 Nm 返回的相关性过滤。拒绝动态学习、同步 PNC 关闭、被动 PN、无匹配掩码及计时基准不一致的配置。未绑定的状态变化、逐帧上报、重复消息指示、维持 Prepare Bus-Sleep 和版本查询开关在规划阶段拒绝。
- CANNM_STATE 只保护状态与拷贝。向其他模块发起调用前退出独占区。CanNmDevErrorDetect 只控制开发错误报告，运行错误仍由 Det 接收。CanNm_DeInit 要求所有通道均处于 Bus-Sleep。

生成与拒绝用例见 `core/tests/it/integration/nm.rs`，状态机、回调和错误路径见 `tests/c/test_cannm.c`，原生链路见 `core/tests/native/integration/nm.rs` 和 `testbench.rs`。所选配置的验证不涵盖目标中断重入、完整供应商身份或整套 AUTOSAR 与 MISRA 符合性。

## MISRA 源码记录

映射头按 [MemMap 协议](memmap/README.md#memmap-类别偏离)核对。以下记录标识必需契约位置，正式符合性仍取决于逐项复核。

| 规则 | 位置 | 机制 | 工程依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/CanNm/include/CanNm_MemMap.h` 中 `#undef CANNM_START_SEC_CODE`、`#undef CANNM_STOP_SEC_CODE`、`#undef CANNM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef CANNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | 每次映射消费对应请求，SWS_MemMap_00011。 | 维护者 Umaru，ADR 0025 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/CanNm/include/CanNm_MemMap.h` 中 `@file` | START 和 STOP 都要执行同一头的分派，SWS_BSW_00249 排除 MemMap 的整头 guard。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/CanNm/include/CanNm_Version.h` 中 `CANNM_MODULE_ID` | SWS_BSW_00059／00256 的发布宏组。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
