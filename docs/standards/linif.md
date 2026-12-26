# LinIf

固定依据为 [AUTOSAR CP R24-11 LIN Interface](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_LINInterface.pdf)（模块 ID `62`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **主节点调度与帧路由**（`runtime/bsw/comm/LinIf/`）：纯 C99、零宿主机头，提供 `LinIf_Init`、`LinIf_GetVersionInfo`、`LinIf_MainFunction`、`LinIf_MainFunctionChannel`、`LinIf_ScheduleRequest`、`LinIf_GotoSleep`、`LinIf_Wakeup`、`LinIf_Transmit` 及 `LinIf_{Set,Get}Trcv*` 收发器代理接口；支持 `NULL_SCHEDULE`（0）与业务调度表（`RUN_CONTINUOUS` / `RUN_ONCE`）按时隙倒计时切换推进、无条件帧 Tx/Rx 经标准 `PduR_LinIf.{h}`（`PduR_LinIfRxIndication`、`PduR_LinIfTxConfirmation`、`PduR_LinIfTriggerTransmit`）对接 `PduR`/`Com`，以及基础诊断主请求 `0x3C`（MRF）与从响应 `0x3D`（SRF）调度收发与路由钩子；全部下层/上层/DET 调用严格位于 `LINIF_STATE` 独占区之外。
- **ECUC 与代码生成**：支持 `LinIfGeneral`、`LinIfGlobalConfig/LinIfChannel`（含 `LinIfNodeType/LinIfMaster`、`LinIfFrame`、`LinIfScheduleTable/LinIfEntry`、`LinIfTransceiverDrvConfig`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `LinIf_Cfg.h`、`LinIf_PBcfg.c` 与 `SchM_LinIf.h`。

## 拒绝与未覆盖范围

- **从节点、偶发/事件触发帧与完整 LinTp**：`LinIfSlave`、`LinIfTpSupported=true`、`LinIfBusMirroringSupported=true`、`LinIfMultipleDriversSupported=true`、`LinIfMultipleTrcvDriverSupported=true`、`LinIfNcOptionalRequestSupported=true`、`EVENT_TRIGGERED`/`SPORADIC` 及节点配置帧类型均以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；完整 LinTp 多帧分段重组与从节点响应错误位管理不在本阶段范围内。

## R24-11 条款核验（#1060）

按官方规格包的 TRACE 与 TRACEABLE-TABLE 核算。虚拟 ECU 行为见 `tests/c/test_linif.c`，不外推到实板。配置测试见 `core/tests/it/integration/lin_stack.rs`。静态核对限于所列结构、类型及配置定义。服务表还包含同步性、重入性和错误语义，只有原型或部分路径证据时整表保留差距。

- 不适用（归属：规格本身列明不适用的上游要求）：`SWS_LinIf_NA_99999`。
- 已核对（LinIf.h 引入 LinTrcv.h，emit/ecu_config/lin.rs 在 LinIf_PBcfg.c 包含 PduR_LinIf.h 和所选 LinSM_Cbk.h）：`SWS_LinIf_00497、00555`。
- 已核对（LinIf.h 的 uint8 调度句柄、零号空表、配置结构和主节点调度声明。LinIf.c 的通道状态包含 OPERATIONAL 和 SLEEP）：`SWS_LinIf_00197、00441、00442、00668、00858`。
- 已核对（LinIf.h 未发布禁用镜像时可省略的 EnableBusMirroring）：`SWS_LinIf_00875`。
- 已核对（core/src/definitions/builtin_lin.rs 的 lin_if 定义默认关闭的 DET 和版本开关、校验类型和调度运行方式，inspect/lin.rs 解析对应枚举）：`ECUC_LinIf_00005、00010、00034、00053`。

### 拒绝的配置和外部集成

- 不适用（配置：ECUC_LinIf_00657）：`SWS_LinIf_00838、00839、00869、00870、00872–00874、00876`。BusMirroringSupported 固定关闭。
- 不适用（配置：ECUC_LinIf_00017）：`SWS_LinIf_00012、00014、00029、00106、00176、00258、00259、00436、00463、00470、00471、00519、00588、00730–00732`。拒绝事件触发、偶发帧及碰撞解决表。
- 不适用（配置：ECUC_LinIf_00017）：`ECUC_LinIf_00007、00041、00042、00513`。拒绝事件触发、偶发帧及碰撞解决表。
- 不适用（配置：ECUC_LinIf_00017）：`SWS_LinIf_00309、00401、00404、00405、00409、00479、00709`。拒绝专用节点配置帧和 FREE 帧。
- 不适用（配置：ECUC_LinIf_00017）：`ECUC_LinIf_00012–00015`。拒绝专用节点配置帧和 FREE 帧。
- 不适用（配置：ECUC_LinIf_00649）：`SWS_LinIf_00733–00736、00738–00744、00747、00748、00750–00766、00846、00847、00856、00880、00888`。从节点报头、响应、指示、错误位及休眠状态机。
- 不适用（配置：ECUC_LinIf_00649）：`ECUC_LinIf_00647、00648、00652、00656`。从节点报头、响应、指示、错误位及休眠状态机。
- 不适用（配置：ECUC_LinIf_00649）：`SWS_LinIf_00767–00769、00771–00776、00778–00791、00809–00813、00816–00821、00823–00837、00840、00841、00857、00859–00862、00871、91002、91003`。从节点 NAD、PID 和节点配置服务。
- 不适用（配置：ECUC_LinIf_00649）：`ECUC_LinIf_00641–00646、00650、00651`。从节点 NAD、PID 和节点配置服务。
- 不适用（配置：ECUC_LinIf_00649）：`SWS_LinIf_00843–00845、00848–00850、00852、00853、00855、00863–00866、91004–91007`。从节点驱动回调及其参数检查。
- 不适用（配置：ECUC_LinIf_00045）：`SWS_LinIf_00062、00066、00314–00316、00319、00321–00323、00412、00414、00450、00483、00561、00641–00643、00646、00688、00707、00708、00710`。拒绝完整 LinTp。原始 MRF 和 SRF 钩子不提供 TP 会话、调度切换或分段。
- 不适用（配置：ECUC_LinIf_00045）：`SWS_LinIf_00068、00069、00073、00329、00330、00656–00658、00660–00662、00671–00673、00705、00796–00803`。TP 发送、缓冲区协作和 N_As、N_Cs 定时。
- 不适用（配置：ECUC_LinIf_00045）：`SWS_LinIf_00075、00076、00078–00081、00086、00612–00614、00617–00619、00621、00623、00648、00651–00653、00655、00664–00666、00674、00676、00677、00679、00680、00696、00697、00701、00792–00795、00804–00808、00877、00879`。TP 接收、序号、NAD、N_Cr、P2 和响应挂起处理。
- 不适用（配置：ECUC_LinIf_00045）：`SWS_LinIf_00320、00326、00350–00352、00355、00356、00413、00422、00426、00427、00433、00484、00501、00574、00576、00584、00586、00592、00616、00629、00639、00702、00878、00881–00885`。LinTp 类型、服务、专用诊断和 ECUC 容器。
- 不适用（配置：ECUC_LinIf_00045）：`ECUC_LinTp_00056、00060–00068、00070–00073、00425、00428、00511、00617、00622、00624、00625、00632–00645`。LinTp 类型、服务、专用诊断和 ECUC 容器。
- 不适用（归属：外部 CDD 回调集成，当前上层为 PduR 和 LinSM）：`SWS_LinIf_00669`。
- 不适用（归属：外部 CDD 回调集成，当前上层为 PduR 和 LinSM）：`ECUC_LinIf_00631、00637`。
- 不适用（归属：R24-11 draft 的 LSduR 路由集成，当前生成器绑定 PduR）：`SWS_LinIf_00889–00901`。
- 不适用（归属：Post-build 可交换配置的集成方，当前仅预编译）：`SWS_LinIf_00374`。

### 未闭合的义务

- 差距 #1102：`SWS_LinIf_00198、00201、00202、00204、00205、00340、00520–00522、00544、00545、00547、00550`。服务表尚缺完整的调用约束、并发与错误返回证据。
- 差距 #1102：`SWS_LinIf_00310、00313、00387、00462、00560、00681–00683、00685`。开关置真在构建前即被拒绝，不能证明多驱动、可选节点配置及 LinTp 可按需启用。
- 差距 #1102：`ECUC_LinIf_00655`。必填总线空闲超时有默认值，但未验证协议时间范围。
- 差距 #1102：`SWS_LinIf_00039、00043、00189、00248、00249、00381、00438、00439、00507、00887`。当前没有完整 ISO 节点互操作、状态图和初始化前后行为证明。
- 差距 #1102：`SWS_LinIf_00030、00036、00254、00465、00466、00728`。帧时限、接收忙、无响应以及发送失败的通知与运行时错误未全覆盖。
- 差距 #1102：`SWS_LinIf_00416–00418`。主节点仍须调度从节点间通信，缺独立的忽略响应路径证明。
- 差距 #1102：`ECUC_LinIf_00040`。主节点仍须调度从节点间通信，缺独立的忽略响应路径证明。
- 已核对（LinIf.c 在通道内保存被 RUN_ONCE 打断的连续表和下一项，test_linif.c 覆盖从头和断点恢复）：`ECUC_LinIf_00033`。
- 差距 #1102：`SWS_LinIf_00261、00727`。当前只在时隙边界切换，缺按收发完成状态提前切换和时间基准验证。
- 差距 #1102：`ECUC_LinIf_00640`。未支持按下一时间基准提前切换。
- 差距 #1102：`SWS_LinIf_00053、00286、00287、00293、00384、00473、00725、00726`。缺按通道短名生成的周期函数和任务分配证明。
- 差距 #1102：`SWS_LinIf_00113、00453–00455、00459、00460、00558、00597、00670、00699、00712`。睡眠立即确认，缺延迟查询状态、唤醒冲突和错误确认路径。
- 差距 #1102：`SWS_LinIf_00296、00378、00432、00503、00566、00713–00717、00720、00721`。缺 CheckWakeup、WakeupConfirmation、唤醒标志及内外唤醒选择。
- 差距 #1102：`SWS_LinIf_00341、00567、00700、00719`。Transmit 缓存普通和诊断帧，不检查空调度表。非法表号与休眠请求的 DET 码不同。
- 差距 #1102：`SWS_LinIf_00537、00551、00572、00596、00634–00637`。收发器代理始终可见，缺模式约束、通知控制和错误传递的完整验证。
- 差距 #1102：`ECUC_LinIf_00635`。收发器代理始终可见，缺模式约束、通知控制和错误传递的完整验证。
- 差距 #1102：`SWS_LinIf_00359、00360、00375、00376、00469、00729、00886`。错误表缺少部分宏，未见切表失败的 DEM 报告。依赖表和生产配置检查未全验证。
- 差距 #1102：`SWS_LinIf_00461、00722–00724`。上层接口固定绑定，缺按参数选择路由、确认目标和通道索引的完整验证。
- 差距 #1102：`ECUC_LinIf_00600–00602`。上层接口固定绑定，缺按参数选择路由、确认目标和通道索引的完整验证。
- 差距 #1102：`ECUC_LinIf_00003、00009、00011、00016、00017、00019–00021、00024–00027、00035–00037、00045–00047、00049–00051、00364–00367、00370、00512、00626、00629、00636、00638、00639、00649、00653、00654、00657`。配置容器只实现预编译子集，成员、变体或依赖约束未全部验证。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/LinIf/include/LinIf_Version.h` 中 `LINIF_AR_RELEASE_REVISION_VERSION`、`LINIF_SW_MAJOR_VERSION`、`LINIF_SW_MINOR_VERSION`、`LINIF_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，LinIf 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/LinIf/include/LinIf_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，LinIf 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/LinIf/include/LinIf_MemMap.h` 中 `#undef LINIF_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LINIF_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef LINIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LINIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef LINIF_START_SEC_CODE`、`#undef LINIF_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
