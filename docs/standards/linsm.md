# LinSM

固定依据为 [AUTOSAR CP R24-11 LIN State Manager](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_LINStateManager.pdf)（模块 ID `141`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **通信状态机与超时重试**（`runtime/bsw/comm/LinSM/`）：纯 C99、零宿主机头，提供 `LinSM_Init`、`LinSM_GetVersionInfo`、`LinSM_MainFunction`、`LinSM_RequestComMode`、`LinSM_GetCurrentComMode`、`LinSM_ScheduleRequest` 及 `LinSM_Cbk.h` 确认回调（`LinSM_WakeupConfirmation`、`LinSM_GotoSleepConfirmation`、`LinSM_ScheduleRequestConfirmation`）；实现 `LINSM_NO_COM` / `LINSM_FULL_COM` 状态转移、等待 `LinIf` 确认超时重试（`LinSMConfirmationTimeout`、`LinSMModeRequestRepetitionMax`）及运行时超时上报（`LINSM_E_CONFIRMATION_TIMEOUT`），并在 `LINSM_STATE` 独占区外与 `ComM`（`COMM_BUS_TYPE_LIN`、`ComM_BusSM_ModeIndication`）和 `BswM`（`BswM_LinSM_CurrentState`、`BswM_LinSM_CurrentSchedule`）联动。
- **ECUC 与代码生成**：支持 `LinSMGeneral` 与 `LinSMConfigSet/LinSMChannel/LinSMSchedule`；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `LinSM_Cfg.h`、`LinSM_PBcfg.c` 与 `SchM_LinSM.h`。

## 拒绝与未覆盖范围

- **从节点模式**：`LinSMNodeType=SLAVE` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；`LinSM_GotoSleepIndication` 从节点休眠指示路径不在当前主节点剖面内。

## R24-11 条款核验（#1060）

按官方规格包的 TRACE 与 TRACEABLE-TABLE 核算。虚拟 ECU 行为见 `tests/c/test_linsm.c`，不外推到实板。配置测试见 `core/tests/it/integration/lin_stack.rs`。静态核对限于所列结构、类型及配置定义。服务表还包含同步性、重入性和错误语义，只有原型或部分路径证据时整表保留差距。

- 不适用（归属：规格本身列明不适用的上游要求）：`SWS_LinSM_NA_00211`。
- 已核对（LinSM.c 依赖 LinIf 和 Det，无直接 Lin 驱动调用。生成器 emit/ecu_config/lin.rs 在 LinSM_PBcfg.c 包含 ComM.h 和 BswM_LinSM.h 并绑定通知函数）：`SWS_LinSM_00001、00002、00013、00086、00105、00196、00201`。
- 已核对（LinSM.h 的模式类型、配置结构、五个开发错误宏与确认超时错误宏）：`SWS_LinSM_00053、00220、00221、00224`。
- 已核对（LinSM.h 和 LinSM_Cbk.h 分别公开主节点调度请求和确认）：`SWS_LinSM_00241、00242`。
- 已核对（LinSM.c 的 linsm_config 区分初始化状态，linsm_states 数组逐网络存放 LinSM_ModeType）：`SWS_LinSM_00020、00022、00024、00026、00032、00173`。
- 已核对（core/src/definitions/builtin_lin.rs 的 lin_sm 定义版本和 DET 开关、8 位重试上限和默认关闭的覆盖开关）：`ECUC_LinSM_00140、00206、00208、00212`。
- 不适用（配置：ECUC_LinSM_00211）：`SWS_LinSM_00230–00237、00239、00240、00243、91000`。仅主节点，排除从节点的休眠指示、总线休眠通知与静默等待重试。
- 不适用（配置：ECUC_LinSM_00211）：`ECUC_LinSM_00210`。仅主节点，排除从节点的休眠指示、总线休眠通知与静默等待重试。

### 未闭合的义务

- 差距 #1102：`SWS_LinSM_00113、00117、00122、00126、00129、00132、00135、00155、00156`。服务表尚缺完整的调用约束、并发与错误返回证据。
- 差距 #1102：`SWS_LinSM_00005、00085、00138、00208、00219、00229、00305`。缺 DEM、ComM_BusSM.h 及完整导入和回调表证据。版本检查未逐依赖证伪。
- 差距 #1102：`SWS_LinSM_00043、00073、00151、00161、00166、00204`。缺启动前状态、初始化全部副作用与生产配置检查的断言。
- 差距 #1102：`SWS_LinSM_00116、00119、00125、00128、00131、00134、00137、00182`。未初始化时没有 DET 配置，GetCurrentComMode 未保证写回 NO_COM。版本查询为 void，无法同时返回 E_NOT_OK。
- 差距 #1102：`SWS_LinSM_00203、00205`。未见 LinSM 依据被动模式调用 LinIf_SetTrcvMode。
- 差距 #1102：`ECUC_LinSM_00202`。未见 LinSM 依据被动模式调用 LinIf_SetTrcvMode。
- 差距 #1102：`SWS_LinSM_00028、00035、00036、00046、00177、00301、00302、10208、10209`。休眠确认没有检查原状态及待处理请求，缺非预期确认、拒绝及重复请求的完整验证。
- 差距 #1102：`SWS_LinSM_00047、00164、00176、00178、00183、00202、00223`。请求立即转发，SILENT 返回 E_OK。缺请求保存、失败回退、重试计数和网络句柄贯通证据。
- 差距 #1102：`SWS_LinSM_00163、00165、00168、00207、00213、00214`。调度拒绝、超时及无请求确认时的 BswM 通知和覆盖策略未全部验证。
- 差距 #1102：`SWS_LinSM_00100、00157、00159、00304`。缺超时整除、下调用前启动计时、主节点持续唤醒与三类定时器的完整证明。
- 差距 #1102：`ECUC_LinSM_00001、00139、00141、00142、00144–00146、00149、00207、00209、00211`。配置容器只实现预编译子集，成员、变体或依赖约束未全部验证。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/LinSM/include/LinSM_Version.h` 中 `LINSM_AR_RELEASE_REVISION_VERSION`、`LINSM_SW_MAJOR_VERSION`、`LINSM_SW_MINOR_VERSION`、`LINSM_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，LinSM 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/LinSM/include/LinSM_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，LinSM 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/LinSM/include/LinSM_MemMap.h` 中 `#undef LINSM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LINSM_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LINSM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LINSM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LINSM_START_SEC_CODE`、`#undef LINSM_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
