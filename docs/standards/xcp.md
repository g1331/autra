# Xcp on CAN

## 选择与交付

依据 AUTOSAR CP R24-11 AUTOSAR_CP_SWS_XCP 第 7、8、9、10 章。模块 ID 212。单个 XcpConfig 选择一对 XcpRxPdu、XcpTxPdu，经各自的 PduRef 指向 EcuC 全局 PDU。每个方向必须有唯一的 CanIf 配置，系统描述中的 XCP-PDU、帧、触发、控制器与长度必须一致。使用同一物理通道和不同 CAN ID。XcpGeneral 必须开启 XcpOnCanEnabled，关闭 XcpFlashProgrammingEnabled。XcpDevErrorDetect 决定 Xcp_Cfg.h 中的 XCP_DEV_ERROR_DETECT，关闭后仍拒绝无效调用，但不向 DET 报告。XcpMaxCto 与 XcpMaxDto 等于固定帧长，支持 8 字节和 CAN FD 12 字节，未使用字节填零。

- SWS_Xcp_00813、00814、00863。CanIf 通过 LSduR、PduR 和 Xcp_CanIfRxIndication 调用 Xcp_RxIndication。响应从 PduR_XcpTransmit 经 LSduR 到 CanIf_Transmit，确认经 Xcp_CanIfTxConfirmation 回到 Xcp_TxConfirmation。上次请求尚未确认时不覆盖响应。拒发或负确认释放请求并断开，已写入的 RAM 不回滚。XCP_STATE 内只处理会话和 RAM，区外调用路由和 DET。
- ECUC_Xcp_00020、00100。XcpConfig 下的 AutraXcpMemoryRegion 是项目扩展（参数 AutraXcpAddress、AutraXcpSize、AutraXcpWritable）。短名 Gain 对应生成的字节数组 Xcp_Ram_Gain。AutraXcpAddress 为扩展号 0 的逻辑起始地址，AutraXcpSize 为字节数，AutraXcpWritable 区分只读测量和可读写标定。区域不允许重叠或回绕。应用通过 Xcp_Cfg.h 访问这些静态对象，并与协议栈使用相同的 SchM 独占区同步。对象在启动时清零，不提供持久化。
- Xcp_PBcfg.c 与 generated/Xcp.a2l 按同一地址顺序生成。A2L 使用 UBYTE 和字节粒度，MEASUREMENT 对应只读区，CHARACTERISTIC 对应可写区。CAN_ID_MASTER 是 ECU 接收 ID，CAN_ID_SLAVE 是 ECU 响应 ID。导出地址不能用作 CPU 指针。

## 协议范围与验证

支持 CONNECT、DISCONNECT、GET_STATUS、SYNCH、GET_COMM_MODE_INFO、GET_ID（类型 0）、SET_MTA、UPLOAD、SHORT_UPLOAD、DOWNLOAD、SHORT_DOWNLOAD。经典 CAN 的 8 字节请求头无法再容纳 SHORT_DOWNLOAD 数据，返回 ERR_OUT_OF_RANGE，主机可用 SET_MTA 和 DOWNLOAD。检查整个传输区间后才访问数组，越界或非法扩展号返回 ERR_OUT_OF_RANGE，只读区拒写并返回 ERR_ACCESS_DENIED。

暂缓 DAQ、STIM，不公告这两项资源。禁止 Flash 编程，PROGRAM 系列返回 ERR_CMD_UNKNOWN。未交付安全解锁、分页切换、分块传输、动态 DLC、其他传输层、周期调度、触发发送和传输模式控制。此配置用于受控标定环境，白名单不提供身份认证。

纯 C 边界见 tests/c/test_xcp.c，生成契约与主机报文回放分别见 core/tests/it/integration/xcp.rs 和 core/tests/native/integration/xcp.rs。检查结论限于所选配置，不表示完整符合性或新增偏离批准。

## MISRA 记录

| 规则 | 位置 | 依据 | 处置 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/diag/Xcp/include/Xcp_Version.h` 中 `XCP_AR_RELEASE_REVISION_VERSION`、`XCP_SW_MAJOR_VERSION`、`XCP_SW_MINOR_VERSION`、`XCP_SW_PATCH_VERSION` | 公开发布固定版本身份，依据 SWS_BSW_00059／00256。 | 维护者 按 ADR 0023 记录发布契约 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/diag/Xcp/include/Xcp_MemMap.h` 中 `@file` | SWS_MemMap_00003／00011 要求逐次处理同一头的 START／STOP，拒绝未知请求、嵌套和错配。 | 维护者 按 ADR 0023 记录发布契约 |

## R24-11 条款核算

仅核验上述 CAN 子集。主机回放检查 0x510 → 0x511 及实际内存读写，生成测试核对 IF_DATA 和 Flash 拒绝，Unity 验证错误确认 ID 不释放缓冲区。三者均不证明完整 ASAM 协议。

- 已核对（inspect/xcp.rs 的 inspect 与 endpoint 解析唯一配置、DET、CAN、方向、编号、全局 PDU 引用及长度与地址冲突检查）：SWS_Xcp_00103、00104、ECUC_Xcp_00001、00003、00006、00020、00100、00101、00103–00107、00182。
- 已核对（Xcp.h、Xcp_Types.h、Xcp_Init 保存只读配置地址及生成的 const 配置，PduR 在其下）：SWS_Xcp_00741、00801–00803、00845、00860。
- 已核对（Xcp.c 的 Xcp_Prv_Report、初始化和两个回调中的 0x02、0x03、0x04、0x12 分支，CanIf 包装转发到相同入口）：SWS_Xcp_00763、00832、00857、00867、00868。
- 不适用（归属：R24-11 标记 obsolete 的旧总线回调及直连路径）：SWS_Xcp_00701、00712、00714、00720、00734、00840–00843、00847、00859。
- 不适用（归属：接口表说明、空强制依赖表及规范自身排除清单）：SWS_Xcp_00836、91001、SWS_Xcp_NA_00999。
- 不适用（归属：初始化及回调调用上下文由 PduR 与调度集成方保证）：SWS_Xcp_00869。
- 差距 #1103：SWS_Xcp_00102、00501、00702、00742、SWS_Xcp_CONSTR_00861。未从网络描述自动推导全部配置，缺链接时文件及全变体支持；区分 CAN ID 未证明跨方向 PDU ID 唯一及 KeepLocalPduBuffer 约束。
- 差距 #1103：SWS_Xcp_00703、00710、00711、00716、00718、00761、00766、00854、ECUC_Xcp_00180。缺完整协议、交错与分块、性能参数、从站识别、旁路、解锁及恢复链。
- 差距 #1103：SWS_Xcp_00705–00707、00709、00768、ECUC_Xcp_00011–00013、00050–00067、00150–00154、00162、00164、00166–00174、00177–00179。未实现 DAQ/STIM、ODT、事件通道及时间戳。
- 差距 #1103：SWS_Xcp_00105、00719、00721–00733、00735–00740、00865、00866、ECUC_Xcp_00007–00009。FlexRay、Ethernet 和 CDD 无端点与传输实现。
- 差距 #1103：SWS_Xcp_00807、00823–00825、00835、00844、00846、00848–00850、00870、00871、ECUC_Xcp_00002、00014、00176、00183–00186。缺版本、周期、触发发送和 ComM 通道发送控制服务及相应错误处理。
- 差距 #1103：SWS_Xcp_00852、ECUC_Xcp_00187–00193。白名单 RAM 区不实现段与页切换。
