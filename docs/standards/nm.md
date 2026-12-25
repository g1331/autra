# Nm

固定依据为 [AUTOSAR CP R24-11 Network Management Interface](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_NetworkManagementInterface.pdf)。

- 不适用（归属：AUTOSAR Nm 规范的上游需求映射）：SWS_Nm_NA_00999。
- 不适用（归属：AUTOSAR Nm 规范的实现方式说明）：SWS_Nm_00091。该条允许选择宏实现。
- 差距 #202：SWS_Nm_00028。回调的目标中断入口仍需实测。
- 差距 #1100：SWS_Nm_00484。共享地址空间的同步转发已用独立线程验证。生成目标仅接受一个核和一个分区，尚缺实际多分区 OS 部署与跨分区入口证据。

## 通用服务与配置

- R24-11 §5.2.1（第 19 页）未在冒号后列出文件名。交付检查覆盖 Nm.c、Nm.h、NmStack_types.h、Nm_Cfg.h 与 Nm_PBcfg.c。模式、状态及总线枚举由 NmStack_types.h 提供。Com 信号和 PNC 句柄只用于未选功能，测试从各自的标准头核对类型。
- 启动先初始化 CanNm，再调用 `Nm_Init(NULL_PTR)` 选择链接的 `Nm_Config`。非空入参不改变选择。config-only 由外部集成方提供模块头和启动调用。预编译目标校验 NmNumberOfChannels 与通道数相等。MOD 另允许链接期变体，当前目标拒绝该选择。
- NmDevErrorDetect 默认关闭。关闭后不包含 Det.h，不报告开发错误，仍安全拒绝错误参数。当前 OEM 超时跟踪也随该依赖关闭。被动通道允许 PassiveStartUp、状态和数据查询，拒绝主动请求、释放和 Repeat。节点标识启用时，读取以 CanNm 最近一次通过长度和接收策略检查的帧为准，读取失败保留输出。总线服务与配置裁剪见 [CanNm](cannm.md)。
- NmEcucPartitionRef 省略时取唯一通信分区，显式指定时必须匹配该分区。生成表将 Nm 和 ComM 内核、CanNm 通道绑定至该分区。分区适配器须提供当前分区和同步转发，返回前完成调用，不保留调用帧及输出地址。目的端复查归属，转发失败不在原分区重试。线程测试不证明目标隔离或中断上下文。发布身份与手册沿用 #59、#64。
- 已核对（oseknm_only_range_mask_and_extended_generate_complete_stack、dual_bus_nm_unites_cannm_and_oseknm_channels_in_one_ecu、nm_rejects_sleep_master_and_generic_bus_configuration、oseknm_rejects_invalid_configurations_and_validation_escapes、oseknm_three_node_ring_dropout_sleep_wakeup_busoff_and_peer_metadata_sil、dual_bus_nm_coexistence_isolates_cannm_and_oseknm_channels）：ECUC_Nm_00219、00225、00239。NmBusType 下的 NmGenericBusNmConfig 接受 NmGenericBusNmPrefix 为 OsekNm 的通用总线配置，在 Nm_PBcfg.c 中生成 NM_BUSNM_GENERICNM 并支持与 CanNm 通道共存；未知前缀和该通道上的局部网络均在生成前拒绝，NmGenericBusNmShutdownTime 须与 OsekNmWaitBusSleepTime 在主函数时基上一致。

## 静态局部网络

主动通道可配置一个字节的静态 PNC 向量和非零掩码。Nm_UpdateIRA 写入本通道的内部请求。发送指示读取未过滤的 IRA，并将匹配掩码的位并入全局 EIRA。接收指示将相关请求同时并入本通道 ERA 和全局 EIRA。Nm_MainFunction 按位独立重启或递减计时，变化时在 NM_STATE 外调用 ComM_Nm_UpdateERA 和 ComM_Nm_UpdateEIRA。ComM 依据本通道 ERA 与 EIRA 重叠的位保持需求。接收过滤由 Nm 执行，CanNm 保留对 PNI、PN 可用性及保持唤醒开关的判断。

生成器核对 CanSM、CanNm 和 Nm 的开关、字节位置、周期与调度实体。复位时间须大于消息周期且小于网络超时。只接受同一通信分区。动态映射、同步关闭和跨总线协调簇仍拒绝生成。

## 诊断通信控制

- 已核对（communication_control_and_restart_plan）：ECUC_Nm_00200、00210、SWS_Nm_00134、00136。选用 0x28 时，同时要求 NmGlobalFeatures 下的 NmComControlEnabled 和 CanNmComControlEnabled，关闭任一开关均拒绝生成。
- 已核对（test_SWS_Nm_00282_dispatch_uses_the_configured_handle、communication_control_bus_and_programming_restart）：SWS_Nm_00033、00034、00491–00492。BswM 传入已校验的网络句柄，Nm 校验句柄后转发给 CanNm，错误句柄由 Nm_Valid 拒绝。
- 只允许 ComM FULL 主动网络启用 0x28，被动网络不能生成此接口。

## MISRA 源码记录

| 规则 | 位置 | 机制 | 工程依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/Nm/include/Nm_MemMap.h` 中 `#undef NM_START_SEC_CODE`、`#undef NM_STOP_SEC_CODE`、`#undef NM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef NM_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | 按 [MemMap 协议](memmap/README.md#memmap-类别偏离)消费每次映射请求。 | 维护者 Umaru，ADR 0025 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/Nm/include/Nm_MemMap.h` 中 `@file` | START 和 STOP 都要执行同一头的分派，SWS_BSW_00249 排除 MemMap 的整头 guard。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/Nm/include/Nm_Version.h` 中 `NM_MODULE_ID` | SWS_BSW_00059／00256 的发布宏组。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
