# BswM：仲裁与动作

本篇属于 [BswM](README.md)。条款来自固定 R24-11 原始 SpecificationsARXML；标记仅作用于同一格中紧随其后的编号。行为测试的 `Verifies:` 与这里的处置共同核算。

所选配置每个通道各有一个 IMMEDIATE 的 ComM 指示输入，只有 CDD 通道配置三条规则（NO／SILENT／FULL 各一），每条规则的 true 列表只含一个固定的 BswMUserCallout，行为为在调用者上下文执行。Dcm 0x28 使用固定的分向动作。其余仲裁特性（DEFERRED、事件、定时器、嵌套列表、TRIGGER、false 列表、其他动作）在生成前被拒绝，因此以配置条件处置。条款原文按固定 R24-11 SpecificationsARXML 核对。

Dcm 以模式低两位指定 Tx／Rx 停止方向，0–3 作用于普通通信，4–7 作用于 NM，8–11 同时作用于两者。两类输入分别保存最新值和待处理次数，避免后到的单类请求覆盖另一类。普通通信先操作 Tx 组 1，再操作 Rx 组 0，恢复接收时启用 Deadline Monitoring。NM 先控制接收，再按上次成功的发送状态决定是否调用 Nm。若禁发调用尚未返回就重启 BswM，同一网络的新请求会重新调用 Nm，即使请求恢复发送也不按初值跳过。上述固定绑定不开放通用动作容器。

| 对象／条件 | 处置 |
| --- | --- |
| IMMEDIATE 仲裁、端口取值与调用者上下文 | 已核对（ComM、Dcm 在调用者上下文按 IMMEDIATE 仲裁，BswM_Process 取最新端口值；runtime_contracts 的 comm_cdd_mode_demand_and_immediate_bswm_use_actual_lower_modes、bswm_actions_run_once_in_order_while_another_waits_outside_the_area）：SWS_BswM_00009、00013、00035、00059、00062、00281 |
| 输入期间到达的请求 | 已核对（当前处理者完成动作后，按端口处理推迟的输入，仲裁前取该端口最新指示值［SWS_BswM_00281］。test_bswm.c 检查 ComM 动作内的 Dcm 请求，bswm_parallel.c 分别检查同端口的重复输入和两个端口的不同模式）：SWS_BswM_00069 |
| 规则、动作列表与动作调用 | 已核对（mode.rs 校验每个 CDD 通道的三条 BswMRule，BswM_Process 调用 Ecu_BswMAction；单个 BswMActionListItem，Index 0 或省略的 Priority 按 0；生成动作确认 HostBusSM 在通知前已应用的实际模式）：SWS_BswM_00010、00012、00016、00017、00038、00040、00054、00147、00260、00277、SWS_BswM_CONSTR_00001 |
| 条件执行与首次评估 | 已核对（各 CDD 通道的三条规则均为 BSWM_CONDITION、BswMRuleInitState=BSWM_FALSE、无 false 列表；BswM_Init 不评估规则，首次指示命中的规则执行其 true 列表，未命中的规则无动作；mode_contract.c 的 NO／SILENT／FULL 序列）：SWS_BswM_00066、00115 |
| 表达式只引用当前输入 | 已核对（mode.rs 的 BswMArgumentRef 只接受 BswMModeCondition，BswMConditionType 只接受 BSWM_EQUALS 且引用同一 BswMModeRequestPort；Ecu_BswMAction 不保存上次结果）：SWS_BswM_00117 |
| BSWM_AND 求值 | 已核对（mode.rs 只接受 BSWM_AND 或省略运算符，单个 BswMModeCondition 参数；Ecu_BswMAction 的 switch 对匹配模式执行，其余规则为 false 且无 false 列表）：SWS_BswM_00245 |
| 初始模式值 | 已核对（mode.rs 要求 BswMModeInitValue 为 COMM_NO_COMMUNICATION，BswM_Init 将每个端口初始化为 NO。首次指示前不评估规则。BswMCompuScaleModeValue 不在内置 metadata 中）：SWS_BswM_00203 |
| DEFERRED 仲裁与主函数处理 | 不适用（配置：ECUC_BswM_00822）：SWS_BswM_00014、00060、00061、00068、00075、00282 |
| 事件请求端口与事件条件 | 不适用（配置：ECUC_BswM_00815）：SWS_BswM_00252、00253、00256 |
| 事件请求端口与 ClearEventRequest | 不适用（配置：ECUC_BswM_01052）：SWS_BswM_00193、00251、00254、00255、00257–00259、00278、00284、00285 |
| BSWM_TRIGGER 触发执行 | 不适用（配置：ECUC_BswM_00894）：SWS_BswM_00011、00023 |
| false 动作列表 | 不适用（配置：ECUC_BswM_00818）：SWS_BswM_00015、00116 |
| 嵌套动作列表与规则链接 | 不适用（配置：ECUC_BswM_00825）：SWS_BswM_00018、00019、00037、00067、00276 |
| 多条规则共享顶层动作列表 | 不适用（配置：ECUC_BswM_00817）：SWS_BswM_00223 |
| 多个顶层动作列表的优先级 | 不适用（配置：ECUC_BswM_01076）：SWS_BswM_00275 |
| AbortOnFail | 不适用（配置：ECUC_BswM_00902）：SWS_BswM_00055 |
| BSWM_AND 以外的逻辑运算符 | 不适用（配置：ECUC_BswM_00814）：SWS_BswM_00242–00244、00246–00248 |
| 未定义的模式条件 | 不适用（配置：ECUC_BswM_00932）：SWS_BswM_00064、00241 |
| 任意 BSW 函数调用动作 | 不适用（配置：ECUC_BswM_00843）：SWS_BswM_00039 |
| 定时器与等待功能 | 不适用（配置：ECUC_BswM_00856）：SWS_BswM_00220、00261–00265 |
| SW-C 模式请求、通知与端口 | 不适用（配置：ECUC_BswM_00856）：SWS_BswM_00189、00200、00201、00236 |
| 模式开关端口 | 不适用（配置：ECUC_BswM_00802）：SWS_BswM_00202、SWS_BswM_CONSTR_00006 |
| BswMCompuScaleModeValue 条件值 | 不适用（配置：ECUC_BswM_00816）：SWS_BswM_CONSTR_00002 |
| 多分区 BswM | 不适用（配置：ECUC_BswM_00895）：SWS_BswM_00320 |
| 通用 ECUC 的 RTE／PDU 组／Deadline Monitoring 动作 | 不适用（配置：ECUC_BswM_00826）：SWS_BswM_00271–00274、SWS_BswM_CONSTR_00003、00004 |
| EcuM 驱动初始化列表动作 | 不适用（配置：ECUC_BswM_00941）：SWS_BswM_00269 |
| EthIf 动作 | 不适用（配置：ECUC_BswM_01072）：SWS_BswM_00286 |
| J1939Dcm 广播状态掩码 | 不适用（配置：ECUC_BswM_00987）：SWS_BswM_00249、00250 |
| Sd 服务组动作 | 不适用（配置：ECUC_BswM_01047）：SWS_BswM_00280、SWS_BswM_CONSTR_00005 |
| Sd 控制规则、端口与接口 | 不适用（配置：ECUC_BswM_01093）：SWS_BswM_00287–00319、SWS_BSWM_91006–91018、SWS_BswM_CONSTR_00007 |
| 运行时错误 BSWM_E_ACTION_FAILED | 不适用（配置：ECUC_BswM_01050）：SWS_BswM_00238–00240 |
| 说明性条款 | 不适用（归属：SWS_BSWModeManager 附录，无实现义务）：SWS_BswM_NA_09999 |
