# CanTrcv

固定依据为 [AUTOSAR CP R24-11 CAN Transceiver Driver](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_CANTransceiverDriver.pdf)（模块 ID `70`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **运行时状态机**（`runtime/bsw/comm/CanTrcv/`）：纯 C99、零宿主机头，在 `Can_GeneralTypes.h` 补齐标准 `CanTrcv_TrcvModeType`、`CanTrcv_TrcvWakeupModeType`、`CanTrcv_TrcvWakeupReasonType`，提供 `CanTrcv_Init`、`CanTrcv_GetVersionInfo`、`CanTrcv_SetOpMode`、`CanTrcv_GetOpMode`、`CanTrcv_GetBusWuReason`、`CanTrcv_SetWakeupMode`、`CanTrcv_CheckWakeup`、`CanTrcv_MainFunction`；严格执行 `NORMAL`/`STANDBY`/`SLEEP` 合法转移规则，配置 `EcuM` 时在 `CANTRCV_STATE` 独占区外经 `EcuM_SetWakeupEvent` 上报唤醒事件。
- **宿主机唤醒激励桥接**（`runtime/host/include/CanTrcv_Host.h`、`runtime/host/src/CanTrcv_Host.c`）：经纯 C 回调入口 `CanTrcv_Cbk.h` 注入总线或引脚唤醒事件，`runtime/bsw/comm/CanTrcv/` 零 `*Host*` 头依赖。
- **ECUC 与代码生成**：支持 `CanTrcvGeneral` 与 `CanTrcvConfigSet/CanTrcvChannel`（含 `CanTrcvWakeupSourceRef` 联动 `EcuMWakeupSource`）；支持 `standalone-virtual-ecu` 与 `config-only` 双模式交付 `CanTrcv_Cfg.h`、`CanTrcv_PBcfg.c` 与 `SchM_CanTrcv.h`。

## 模式确认与唤醒

- `SWS_CanTrcv_00158、00161`。C 配置的 `mode_indication` 可绑定 CanIf 模式通知。每次成功请求在退出 CANTRCV_STATE 后确认一次，包括请求当前模式。非法跳转只报告错误。绑定通道由生成表将驱动通道号转换为 CanIf 抽象 ID，未绑定通道跳过通知。
- 可选虚拟链路探针在独占区外检查通信。失联时 Init 撤销配置，Set/Get 返回 E_NOT_OK，均经 Det_ReportRuntimeError 报告 CANTRCV_E_NO_TRCV_CONTROL（0x26），保留输出且不确认。外置模式由板级驱动检测通信故障。
- `SWS_CanTrcv_00093–00095、00111、00112、00146`。禁用期间仍锁存事件，重新启用时上报，CLEAR 清除锁存。轮询扫描所有启用总线唤醒的 STANDBY 和 SLEEP 通道，NORMAL 保留原因但不再触发周期上报。显式 CheckWakeup 检查锁存，已上报的事件在清除前仍可再次检查。`tests/c/test_cantrcv.c` 验证稀疏通道 ID、掩码和次数，`core/tests/fixtures/os/ecum_wdg_cantrcv_main.c` 验证生成的 EcuM 接收路径。

## 拒绝与未覆盖范围

- **选择性唤醒、电源控制与硬件访问引脚**：`CanTrcvHwPnSupport=true`、`CanTrcvControlsPowerSupply=true` 以 `TARGET_PARAMETER_UNSUPPORTED` 拒绝；`CanTrcvPartialNetwork`、`CanXLTrcvChannel`、`CanTrcvAccess`（DIO/SPI 硬件引脚）及多核分区引用未列入内置定义，按 `DEFINITION_UNKNOWN` 拒绝；物理收发器休眠唤醒电流留待 M5 实板取证。

## R24-11 条款核验（#1060）

按官方规格包的 TRACE 与 TRACEABLE-TABLE 核算。虚拟 ECU 行为见 `tests/c/test_cantrcv.c`，不外推到实板。配置测试见 `core/tests/it/integration/lin_stack.rs`。静态核对限于所列结构、类型及配置定义。服务表还包含同步性、重入性和错误语义，只有原型或部分路径证据时整表保留差距。

- 不适用（归属：规格本身列明不适用的上游要求）：`SWS_CanTrcv_NA_00999`。
- 已核对（CanTrcv.h 的配置结构、通道表指针与八个开发错误宏）：`SWS_CanTrcv_00050、00209`。
- 已核对（Can_GeneralTypes.h 的工作模式、唤醒控制和唤醒原因枚举及数值）：`SWS_CanTrcv_00163–00165`。
- 已核对（core/src/definitions/builtin_system_watchdog.rs 的 CanTrcv 定义布尔默认值、8 位索引、速率范围及两种初始模式，inspect/cantrcv.rs 解析对应字段）：`ECUC_CanTrcv_00096、00146–00148、00152、00153、00184`。
- 已核对（CanTrcv.h 与 builtin_system_watchdog.rs 均未发布仅供选择性唤醒使用的五个接口和 PartialNetwork 容器）：`SWS_CanTrcv_00175`。

### 选择性唤醒及实板边界

- 不适用（配置：ECUC_CanTrcv_00160）：`SWS_CanTrcv_00174、00177、00181–00184、00186–00203、00210、00211、00213–00217、00219–00222、00226`。虚拟通道拒绝硬件部分网络。包括过滤、标志位、PN 激活和专用诊断。
- 不适用（配置：ECUC_CanTrcv_00160）：`ECUC_CanTrcv_00161–00172、00181、00182`。虚拟通道拒绝硬件部分网络。包括过滤、标志位、PN 激活和专用诊断。
- 差距 #1102：`ECUC_CanTrcv_00097`。供电控制仅接受 false，配置语义未全部支持。
- 不适用（归属：收发器硬件供应商与板级集成，含 DIO、SPI、ICU、上电状态及硬件链路检测）：`SWS_CanTrcv_00016、00098、00099、00105、00116、00117、00167、00171–00173、00230、91004、91006`。
- 不适用（归属：收发器硬件供应商与板级集成，含 DIO、SPI、ICU、上电状态及硬件通信故障）：`ECUC_CanTrcv_00101、00144、00145、00149–00151、00157、00174–00176、00183、00185、00190、00191`。
- 不适用（归属：带 BUSERR 诊断标志的物理收发器和板级 DEM 映射）：`SWS_CanTrcv_00178、00204–00206、00218、00227–00229`。
- 不适用（归属：带 BUSERR 诊断标志的物理收发器和板级 DEM 映射）：`ECUC_CanTrcv_00187–00189`。
- 不适用（归属：多核 ECUC 分区集成，当前虚拟 ECU 无分区映射）：`SWS_CanTrcv_CONSTR_00235`。
- 不适用（归属：多核 ECUC 分区集成，当前虚拟 ECU 无分区映射）：`SWS_CanTrcv_00233、00234`。
- 不适用（归属：多核 ECUC 分区集成，当前虚拟 ECU 无分区映射）：`ECUC_CanTrcv_00193、00194`。

### 未闭合的义务

- 差距 #1102：`SWS_CanTrcv_00001、00002、00005、00007–00009、00013、00143`。服务表尚缺完整的调用约束、并发与错误返回证据。
- 差距 #1100：`SWS_CanTrcv_00055、00180`。尚未验证完整硬件状态图和集成初始化序列。
- 差距 #1102：`SWS_CanTrcv_91001–91003、91005`。未实现 DeInit、NOT_ACTIVE 及其前置状态错误处理。
- 差距 #1102：`SWS_CanTrcv_00223–00225`。缺 CheckWakeFlag 和对 CanIf 的确认。
- 差距 #1100：`SWS_CanTrcv_00090、00091`。尚缺实际硬件轮询和调度配置验证。
- 差距 #1102：`SWS_CanTrcv_00089`。唤醒模式错误码条文带 POINTER 后缀，尚未与开发错误表消歧。
- 差距 #1102：`SWS_CanTrcv_00064、00065、00084–00086`。文件布局、导入类型及 CanIf 等依赖接口表尚未全部覆盖。
- 差距 #1102：`SWS_CanTrcv_00231`。缺不支持的分区映射输入的端到端拒绝用例。
- 差距 #1102：`ECUC_CanTrcv_00090、00143、00154、00155、00160、00173、00177、00186、00192`。配置容器只实现预编译子集，成员、变体或依赖约束未全部验证。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/CanTrcv/include/CanTrcv_Version.h` 中 `CANTRCV_AR_RELEASE_REVISION_VERSION`、`CANTRCV_SW_MAJOR_VERSION`、`CANTRCV_SW_MINOR_VERSION`、`CANTRCV_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，CanTrcv 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/CanTrcv/include/CanTrcv_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，CanTrcv 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/CanTrcv/include/CanTrcv_MemMap.h` 中 `#undef CANTRCV_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef CANTRCV_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef CANTRCV_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef CANTRCV_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef CANTRCV_START_SEC_CODE`、`#undef CANTRCV_STOP_SEC_CODE` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
