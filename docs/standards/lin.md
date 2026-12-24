# Lin

固定依据为 [AUTOSAR CP R24-11 LIN Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_LINDriver.pdf)（模块 ID `82`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时协议与驱动**（`runtime/mcal/Lin/`）：纯 C99、零宿主机头，在 `Lin_GeneralTypes.h` 定义标准 `Lin_FramePidType`、`Lin_FrameCsModelType`、`Lin_FrameResponseType`、`Lin_FrameDlType`、`Lin_PduType`、`Lin_StatusType`、`Lin_SlaveErrorType` 及 `LinTrcv_*` 类型，提供 `Lin_Init`、`Lin_GetVersionInfo`、`Lin_SendFrame`、`Lin_GoToSleep`、`Lin_GoToSleepInternal`、`Lin_Wakeup`、`Lin_WakeupInternal`、`Lin_GetStatus`、`Lin_CheckWakeup`；实现 LIN 2.1 / 2.2 受保护标识符（PID）奇偶校验位（P0/P1）与 Classic / Enhanced 校验和计算与核验；配置 `EcuM` 时在 `LIN_STATE` 独占区外经 `EcuM_SetWakeupEvent` 上报唤醒事件。
- **宿主机虚拟 LIN 总线桥接**（`runtime/host/include/Lin_Host.h`、`runtime/host/src/Lin_Host.c`）：经纯 C 回调入口 `Lin_Cbk.h` 观测主节点发送帧、按帧 ID 注入模拟从节点响应（含坏校验和故障注入）及注入睡眠唤醒脉冲，`runtime/mcal/Lin/` 零 `*Host*` 头依赖。
- **ECUC 与代码生成**：支持 `LinGeneral` 与 `LinGlobalConfig/LinChannel`（含 `LinClockRef` 绑定 `McuClockReferencePoint` 及可选 `LinChannelEcuMWakeupSource` 绑定 `EcuMWakeupSource`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `Lin_Cfg.h`、`Lin_PBcfg.c` 与 `SchM_Lin.h`。

## 拒绝与未覆盖范围

- **从节点与硬件波形**：`LinNodeType=SLAVE` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；多核分区引用与 `LinDemEventParameterRefs` 未列入当前支持范围；物理 LIN 显性/隐性电平波形、从节点自动波特率同步与总线短路保护留待 M5 实板取证。

## R24-11 条款核验（#1060）

按官方规格包的 TRACE 与 TRACEABLE-TABLE 核算。虚拟 ECU 行为见 `tests/c/test_lin.c`，不外推到实板。配置测试见 `core/tests/it/integration/lin_stack.rs`。静态核对限于所列结构、类型及配置定义。服务表还包含同步性、重入性和错误语义，只有原型或部分路径证据时整表保留差距。

- 不适用（归属：规格本身列明不适用的上游要求）：`SWS_Lin_NA_00999`。
- 已核对（Lin.h 配置结构与五个 DET 宏，Lin.c 内部状态和辅助函数具有文件作用域）：`SWS_Lin_00048、00207、00227`。
- 已核对（Lin_GeneralTypes.h 定义 uint8 PID 和长度、校验与方向枚举、PDU 五字段及状态和从节点错误值）：`SWS_Lin_00228–00233、91140`。
- 已核对（Lin.h 在唯一支持的主节点档位声明发送、休眠及状态查询，inspect/lin.rs 拒绝 SLAVE）：`SWS_Lin_00287–00289`。
- 已核对（Lin_PduType 同时携带 PID、Cs 和 Dl，Lin_ChannelConfigType 与 emit/ecu_config/lin.rs 的 ch.baudrate 提供静态速率）：`SWS_Lin_00014、00015`。
- 已核对（core/src/definitions/builtin_lin.rs 的 lin 定义两个默认关闭的开关、索引、超时、1000 至 20000 的速率及必选 Mcu 时钟引用）：`ECUC_Lin_00066、00067、00093、00094、00179、00180`。

### 节点和硬件边界

- 不适用（配置：ECUC_Lin_00191）：`SWS_Lin_00271–00277、00280–00286`。仅主节点。排除从节点接收报头、响应处理和指示回调。
- 不适用（归属：实板 UART、寄存器、中断、低功耗和唤醒脉冲时序）：`SWS_Lin_00008、00013、00017、00026、00029、00032、00037、00039、00043、00045、00063、00097、00155–00157、00176、00177、00201、00209、00220–00223、00246`。
- 不适用（归属：实板硬件超时与 DEM 事件映射）：`SWS_Lin_00058、00290`。
- 不适用（归属：实板硬件超时与 DEM 事件映射）：`ECUC_Lin_00188、00189`。
- 不适用（归属：调用方的初始化顺序、发送前置状态和缓冲区保持）：`SWS_Lin_00106、00194、00210`。
- 不适用（归属：规范对代码文件布局不作规定）：`SWS_Lin_00268`。
- 不适用（归属：多核 ECUC 分区集成，当前虚拟 ECU 无分区映射）：`SWS_Lin_CONSTR_00278、00279、00291`。
- 不适用（归属：多核 ECUC 分区集成，当前虚拟 ECU 无分区映射）：`ECUC_Lin_00192、00193`。

### 未闭合的义务

- 差距 #1102：`SWS_Lin_00006、00160、00161、00166–00169、00191、00256`。服务表尚缺完整的调用约束、并发与错误返回证据。
- 差距 #1102：`SWS_Lin_00084、00099、00105、00145、00146、00150、00171、00190、00225`。Lin_Init 将通道置为 OPERATIONAL，缺初始休眠、重复初始化及完整配置检查。
- 差距 #1102：`SWS_Lin_00033、00074、00184、00255、00257、00262–00264、00266`。睡眠立即生效，未实现 SLEEP_PENDING 和失败发送分支。独立通道、同态请求及内部唤醒无脉冲仍缺证据。
- 差距 #1102：`SWS_Lin_00107、00129、00133、00137、00141、00195、00258`。未初始化路径没有启用 DET。
- 差距 #1102：`SWS_Lin_00098`。CheckWakeup 未调用 LinIf_WakeupConfirmation。
- 差距 #1102：`SWS_Lin_00018、00021、00027、00028、00192、00193、00200、00238–00240`。虚拟帧同步完成，无法证明帧中止、收发并行、逐字节回读和完整错误处理。忽略响应路径不返回 TX_OK。
- 差距 #1102：`SWS_Lin_00053、00060、00211`。缺复制时机和跨帧接收数据一致性验证。
- 差距 #1102：`SWS_Lin_00005、00054、00055、00226、00234、00235、00245`。Lin.h 另有计算辅助接口，类型头保护宏拼写不同，依赖表及 ISO 和通用规范未全核验。
- 差距 #1102：`SWS_Lin_00224、00269`。缺静态依赖与不支持分区映射的完整拒绝验证。
- 差距 #1102：`ECUC_Lin_00069、00181–00185、00190、00191`。配置容器只实现预编译子集，成员、变体或依赖约束未全部验证。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.3 | `runtime/mcal/Lin/include/Lin_GeneralTypes.h` 中 `Lin_SlaveErrorType` | SWS_Lin_91140 要求在公共共享类型头 `Lin_GeneralTypes.h` 中发布的标准枚举。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Lin 技术复核待完成 |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/Lin/include/Lin_Version.h` 中 `LIN_AR_RELEASE_REVISION_VERSION`、`LIN_SW_MAJOR_VERSION`、`LIN_SW_MINOR_VERSION`、`LIN_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Lin 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/Lin/include/Lin_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Lin 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/Lin/include/Lin_MemMap.h` 中 `#undef LIN_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LIN_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LIN_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LIN_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LIN_START_SEC_CODE`、`#undef LIN_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
