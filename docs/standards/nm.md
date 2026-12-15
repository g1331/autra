# Nm

固定依据为 [AUTOSAR CP R24-11 Network Management Interface](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_NetworkManagementInterface.pdf)。

- 不适用（归属：AUTOSAR Nm 规范的上游需求映射）：SWS_Nm_NA_00999。
- 不适用（归属：AUTOSAR Nm 规范的实现方式说明）：SWS_Nm_00091。该条允许选择宏实现。
- 差距 #202：SWS_Nm_00028。回调的目标中断入口仍需实测。
- 差距 #876：SWS_Nm_00117、00247、00274–00276、00283。补齐标准类型头及导入类型，裁决初始化指针契约。
- 差距 #876：SWS_Nm_00037–00040、00130、00132、00166、00289、00495–00498。补齐 PDU、节点标识及重复请求接口，在 Nm 边界拒绝被动通道的主动请求。
- 差距 #876：ECUC_Nm_00196、00198、00199、00201、00203、00243、00245。补齐全局配置、计数、DET、链接期变体及分区引用。
- 差距 #876：SWS_Nm_00055、00243、00484–00486。补齐可配置的协调器和 DET 开关，以及真实分区绑定与跨分区调用。

## 诊断通信控制

- 已核对（communication_control_and_restart_plan）：ECUC_Nm_00200、00210、SWS_Nm_00134、00136。选用 0x28 时，同时要求 NmGlobalFeatures 下的 NmComControlEnabled 和 CanNmComControlEnabled，关闭任一开关均拒绝生成。
- 已核对（test_SWS_Nm_00282_dispatch_uses_the_configured_handle、communication_control_bus_and_programming_restart）：SWS_Nm_00033、00034、00491–00492。BswM 传入已校验的网络句柄，Nm 校验句柄后转发给 CanNm，错误句柄走 Nm_Check。
- 只允许 ComM FULL 主动网络启用 0x28，被动网络不能生成此接口。

## MISRA 源码记录

| 规则 | 位置 | 机制 | 工程依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/comm/Nm/include/Nm_MemMap.h` 中 `#undef NM_START_SEC_CODE`、`#undef NM_STOP_SEC_CODE`、`#undef NM_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef NM_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | 按 [MemMap 协议](memmap/README.md#memmap-类别偏离)消费每次映射请求。 | 维护者 Umaru，ADR 0025 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/comm/Nm/include/Nm_MemMap.h` 中 `@file` | START 和 STOP 都要执行同一头的分派，SWS_BSW_00249 排除 MemMap 的整头 guard。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/comm/Nm/include/Nm_Version.h` 中 `NM_MODULE_ID` | SWS_BSW_00059／00256 的发布宏组。 | 维护者 Umaru，ADR 0023，技术复核待完成 |
