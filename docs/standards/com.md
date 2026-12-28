# COM

本篇属于[标准与规范基线](README.md)：条款处置的标记与核算方法见 [README §5](README.md#5-条款处置与核算)。

文档：`AUTOSAR_CP_SWS_COM.pdf`（`8addd33ad1e625b4e9d01afc938131d424f7161f18075f44d2a5fcfa925c5190`）。draft 条目（`SWS_Com_00900／00903`、`91016–91021`、`ECUC_Com_10031`）与 valid 条目同等处置，不宣称为成熟条款（[README §1](README.md#1-固定基线)）。

## 所选配置

主线只接受 `VARIANT-PRE-COMPILE` 的 Com 配置。`ComGeneral` 的三个必选开关（安全事件、信号组数组 API、版本信息 API）均为 `false`，`ComSupportedIPduGroups` 默认为 1，启用 Dcm 0x28 时为 2（接收组 0、发送组 1）；可选 `ComRetryFailedTransmitRequests` 省略时为 `false`，其余 `ComGeneral` 参数不在所选目录中。

- S/R 支持 Intel／Motorola 整数、单比特 `BOOLEAN` 和 32 位 `FLOAT32`，浮点保留 IEEE 754 位模式。定长 `UINT8_N` 由 `ComSignalLength` 指定，要求字节对齐和 `OPAQUE` 端序，随逻辑 I-PDU 限于 64 字节。生成器按配置分配句柄和容量。仅接受恒等映射，越界整数发送返回 `E_NOT_OK` 并保留旧值。
- 按实际位集合验证两级映射。LE 起点 8、BE 起点 15 均从 Frame 第 1 字节开始（图 6.11／6.12）。PDU 未用位取 `ComTxIPduUnusedAreasDefault`。
- `ComSignalGroup` 支持映射到平坦结构体的成员，组可配置 `PENDING` 或发送侧 `TRIGGERED`。Tx 的 shadow buffer 与 I-PDU 分开提交。Rx 先确认全部组员在帧内，再更新组值并只登记一次通知。0 位宽、64 位整数、双精度、动态数组、更新位和数值转换在生成前拒绝。
- 全部 Rx I-PDU 属于唯一的 I-PDU group（句柄 0），在未配置更新位时共享各自 I-PDU 的计时器。接收期限见下文。
- Tx I-PDU 由 `Com_Init` 启动，不属于任何 group。只配置 `ComTxModeTrue`，`Com_SwitchIpduTxMode(…, FALSE)` 选中缺省的 NONE。生成配置不接受发送信号截止监控。
- RTE 按 `ComUserCbkHandleId` 区分信号或组。保留 `COM_RX_ACK`、`COM_RX_TOUT`，发送侧可选 `COM_TX_ACK`。在 `Rte/RteComUser/ComUserModuleCnf` 中配置 `Rte_COMCbkTAck` 并引用对应映射。应用按生成的 `Rte_Com.h` 实现 `Ecu_ComTxAcknowledged`，在确认上下文中接收句柄。
- 各有一个 `ComMainFunctionRx` 与 `ComMainFunctionTx`，生成为 `Com_MainFunctionRx_<名>`／`Com_MainFunctionTx_<名>`（声明在 `SchM_Com.h`），每个 I-PDU 由其 `ComIPduMainFunctionRef` 引用的主函数处理。

Com 只在自己的 `COM_STATE` 区内读写信号值、计时器与待送通知，离开该区后再调用 PduR 与用户回调（[ADR 0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md)）。接收与超时通知在区内登记，同一时刻只有一个上下文按登记顺序送达：立即或延迟处理由 I-PDU 配置选择。队列接收在独占区内保存各次完整接收的值。快照或接收 FIFO 已满时保留最早入队的帧，并将丢失状态交给 RTE。

## 接收截止监控

在接收侧的 `ComSignal` 或 `ComSignalGroup` 上以秒配置期限，按 `ComMainFunctionRx/ComMainRxTimeBase` 折算，要求整毫秒且为主函数周期的整数倍。非队列端口的 `aliveTimeout` 须与周期期限一致。仅支持省略动作或 `ComRxDataTimeoutAction=NONE`，保留初值或最近一次接收值。组只通过首成员登记一次通知，队列不插入超时样本。

| ComTimeout | ComFirstTimeout | 启用接收监控后的行为 |
| --- | --- | --- |
| 省略或 0 | 任意 | 忽略首次期限。全工程无有效周期时不分配倒计时数组。 |
| 0.25 | 省略或 0 | 首帧前静默不报错。首帧后每次接收重装 250 ms。 |
| 0.25 | 1 | 首帧前等待 1000 ms。收到帧或发生超时后重装 250 ms，持续断帧时重复通知。 |

同一 I-PDU 取最小正首次期限。为避免提前通知，生成器拒绝受监控对象混用零与正首次期限，也拒绝不同非零周期期限。停止组或禁用监控复位计时，再启动组或重新使能从首次期限开始。重复使能保持原计时进度。通过接收钩子后才重装计时器。

R24-11 通过 `ComUserCallbackType=COM_RX_TOUT` 和 `ComUserCallbackName=Rte_COMCbkRxTOut` 表达 `ComTimeoutNotification`。信号或组的 `ComUserCallbackRef` 同时引用接收和超时回调。可选的项目扩展引用 `AutraComTimeoutEventRef` 指向带 DTC 的 `DemEventParameter`，要求周期期限有效，且每个事件只绑定一个接收对象。回调在释放 `COM_STATE` 后按句柄分别向 Dem 报告 FAILED 或 PASSED，见 [Dem](dem.md)。未绑定时不生成上报调用。

`tests/c/test_com.c` 验证两种启动窗口、重复超时、组启停和锁外回读。`core/tests/native/integration/uds.rs` 用生成 ECU 的逻辑时钟、CAN 收帧和诊断请求验证端口状态、故障与恢复。

纯发送 ECU 可以保留空的接收组 0；不得存在未映射的接收 I-PDU。发送信号仍通过发送端口与发送 I-PDU 映射，不补建接收连接。

## 发送时序与保护

- `PERIODIC` 沿用每次 Tx 主函数发送一次的配置。默认工程不生成扩展表和定时器。`DIRECT` 在信号写入或组提交后最迟下个 Tx 主函数发起请求。`MIXED` 另按主函数周期的整数倍计时，同拍只发一次。`NONE` 只更新缓冲，仍允许显式发送。
- `ComTxModeNumberOfRepetitions` 为 N，N 大于 0 时必须配置 `ComTxModeRepetitionPeriod`。收到 N+1 次成功确认后发布一次通知。新事件替代旧序列，失败确认不计数。N 为 0 时只请求一次。
- `ComMinimumDelayTime` 与重发周期按秒配置，向上取整到 Tx 主函数调用次数。MDT 覆盖周期和重发，默认在交给 PduR 时开始计时，启用重试时仅在 PduR 同步接受后启动，成功确认只重装仍在运行的计时器。冷却期间合并请求，到期打包最新值。`Com_TriggerTransmit` 只复制缓冲内容。
- `ComIPduCallout` 使用 `Rte_Com.h` 声明的应用函数。Tx 在完成端序转换和填充后调用，允许原位修改数据。Rx 在解包、延迟入队和重置截止监控前调用。返回 `FALSE` 终止本次处理。

### 同步拒绝与确认

- `ECUC_Com_00780、SWS_Com_00773、00776、00828`。启用重试时每个 I-PDU 保留一个待重试标志。下层同步拒绝后，下一次 Tx 主函数重新读取当前信号、执行发送钩子并计算 E2E，拒绝不消耗保护计数。重试与到期请求合并，单独重试不改变周期和重复相位。切换到 NONE 仍保留重试，停止发送组清除重试。默认关闭时沿用紧凑周期路径或原有扩展策略。
- `SWS_Com_00124、00304、00305、00308、00392、00739、00774、00775、00835、00878–00880`。异步失败不发布 ACK、不触发拒绝重试、不重启或取消运行中的截止计时。运行时 C 策略可指定一个受监控的发送信号或组、首次和后续期限。DIRECT 多次发送的新请求清除旧期限，等 MDT 允许实际发送时才开始新计时。连续写入不消耗首次期限。该 C 策略以零首次期限表示沿用后续期限。同步拒绝照常启动监控，重试不延长首个窗口。超时清除重试、重复和 MDT，按配置调用取消与超时通知。NONE 与其他模式共存时停用监控。停止组的 TxErr 回调与发送超时通知用途不同。
- `tests/c/test_com.c` 通过实际 PduR 路由检测三种模式的帧内容、确认数、重试与计时。取消返回失败不影响超时通知（`SWS_Com_00708`）。该 C 策略未开放为生成端 Tx DM 或取消配置，未覆盖一个 I-PDU 内多发送期限的归并。

### E2E 配置

本项目在 `ComIPduCallout` 中保留以下生成器命名约定。它选择逻辑 I-PDU 的保护适配器，与普通应用钩子互斥。收发双方要使用相同的格式。字段依次为 Profile、十六进制 Data ID 或 ID 列表、CRC 字节偏移、计数器位偏移、允许的最大前进步数。偏移从逻辑 I-PDU 起点计，生成前检查长度、对齐和有效信号交叠。

| 配置示例 | 线上格式 |
| --- | --- |
| `E2E_P01_0123_0_8_1` | DataID BOTH，低字节在前，CRC8 SAE J1850 初值和最终异或均为零。计数器从 0 起，模 15。 |
| `E2E_P02_00112233445566778899aabbccddeeff_0_8_1` | 第 0 字节 CRC8H2F，第 1 字节低半字节计数器，先递增再选 16 个 ID 中的一个追加计算。示例列表仅作测试。 |
| `E2E_P05_0123_0_16_1` | CRC16 低字节在前，紧接 8 位计数器。CRC 输入跳过 CRC 字段，在数据之后附加两字节 Data ID。 |

以 R24-11 FO PRS E2EProtocol §6.5、§6.6、§6.8 和 CP SWS E2ELibrary §8.3 为依据。Com 直接调用[独立 E2E 库](e2e.md)，仅选用上述线上格式和逐帧增量窗。应用自行选择通信监督门限。P01、P02 以首个有效帧建立基准，P05 以 255 为初值。CRC 错误不推进计数器。重复或超窗帧不进入 COM 信号存储，P05 对 CRC 正确的超窗帧刷新序号基准。内部 `Ecu_ComCheckStatus` 可读最近的检查结果。

`tests/c/test_com.c` 检查 P01 规范表 6.6、6.7 向量、三种格式的故障注入及计时与重入。`generated_protected_mixed_frames_and_confirmation` 用生成工程验证路由、保护、回调与确认。

## 条款处置

由测试验证的条目见 `core/tests/fixtures/bsw-contracts/com_contract.c`、`com_chain_contract.c` 与 `rte_com_contract.c` 中的 `Verifies:`；拒绝测试见 `core/tests/it/integration/single_component.rs`。下表处置其余条目。“配置”类写明控制该义务的 ECUC 参数及主线不提供的取值（未写取值的参数整项不提供），这些配置在生成前被拒绝，每个参数都有带 `Rejects:` 标记的测试。

| 分组 | 处置与条目 |
| --- | --- |
| 总括与 ISO 17356 | 已核对（规范原文：总括条款，义务由本规范各条目展开并在本篇逐条处置）：SWS_Com_00010、00011、00012；已核对（源码：没有实现 ISO 17356-4 的可选特性）：SWS_Com_00013；已核对（配置模型：参数以 ECUC ARXML 提供）：SWS_Com_00006；已核对（规范原文：规范自身列出的不适用 SRS，没有实现义务）：SWS_Com_NA_00999 |
| 数据类型与端序 | 已核对（源码：`Com_Pack` 按 Intel／Motorola 位图发送，`Com_Unpack` 先解码并扩展有符号值再登记通知）：SWS_Com_00007、00008、00352；已核对（源码：初值进入存储时符号扩展）：SWS_Com_00723；已核对（带符号位布局）：SWS_Com_00674；不适用（配置：ECUC_Com_00127=FLOAT64／SINT64／UINT64／UINT8_DYN）：SWS_Com_00675。已选 `BOOLEAN`、`FLOAT32`、`UINT8_N` 的原位用例见 `tests/c/test_com.c` |
| 信号组 | 已核对（组员与独立信号共用端序处理，公开类型为 `Com_SignalGroupIdType`）：SWS_Com_00829、00821；不适用（配置：ECUC_Com_00560=TRIGGERED_ON_CHANGE 等）：SWS_Com_00769、00742、00743、00770；不适用（配置：ECUC_Com_00391、ECUC_Com_00314）：SWS_Com_00682、00683、00718、00557、00645、00860；不适用（配置：ECUC_Com_00412=REPLACE／SUBSTITUTE）：SWS_Com_00513、00876 |
| 信号组数组访问 | 不适用（配置：ECUC_Com_10002=true）：SWS_Com_00841、00842、00843、00848、00844、00845、00850、00846、00847、00849、00851、00852、00853、00854、00855、00856、00857 |
| 过滤与 TMS 计算 | 不适用（配置：ECUC_Com_00339）：SWS_Com_00694、00695、00602、00325、00380、00439、00764、00866、00273、00836、00132、00603、00604、00302、00303、00231、00793、00676、00678、00679、00763、00813、00245、00229、00495、00535；已核对（源码：没有过滤器，所有 I-PDU 的 TMS 恒为 true，只有 `Com_SwitchIpduTxMode` 显式改变发送模式）：SWS_Com_00677、00605 |
| 信号网关 | 已核对（源码：没有信号网关代码）：SWS_Com_00370；不适用（配置：ECUC_Com_00544）：SWS_Com_00377、00872、00873、00357、00360、00361、00383、00735、00833、00362、00701、00702、00703、00704、00705、00706、00359、00466、00539、00365、00384、00598；不适用（配置：ECUC_Com_10013）：SWS_Com_00400、00666、00890 |
| 初始化与位布局 | 已核对（`Com_Init` 按信号装入配置初值，`Com_Pack` 从配置填充字节生成未用位）：SWS_Com_00217、00015；已核对（`signals.rs` 使用实际占用位集合，检查交叠及 PDU、Frame 边界）：SWS_Com_00102、00785；已核对（配置模型：整数初值解析后按网络宽度校验）：SWS_Com_00790 |
| 传输属性与发送模式 | 不适用（配置：ECUC_Com_00560=TRIGGERED_ON_CHANGE 等）：SWS_Com_00767、00734、00768、00762；已核对（配置模型：仅 DIRECT／MIXED 可配 TRIGGERED）：SWS_Com_00238；已核对（配置模型：每个 Tx PDU 都有 ComTxModeTrue，FALSE 分支缺省为 NONE）：SWS_Com_00465、00497 |
| 显式模式切换 | 不适用（配置：ECUC_Com_00180）：SWS_Com_00881 |
| 无效值 | 不适用（配置：ECUC_Com_00391、ECUC_Com_00314）：SWS_Com_00099、00680、00681、00717、00642、00859 |
| I-PDU group | 已核对（配置模型：每个 Rx I-PDU 恰属于唯一的 group，group 只含 Rx I-PDU）：SWS_Com_00771、00871、00534 |
| 不属于 group 的 Tx I-PDU | 已核对（配置模型：Tx I-PDU 不属于任何 group，初始化后一直处于启动状态，没有停止、未写入信号或按内容选模式的情形）：SWS_Com_00223、00228、00334、00777、00800、00884 |
| 停止与截止监控 | 不适用（配置：ECUC_Com_10034=COM_TX_ERR）：SWS_Com_00479 |
| 接收截止监控 | 不适用（配置：ECUC_Com_00412=REPLACE／SUBSTITUTE）：SWS_Com_00470、00875、00744 |
| 发送截止监控 | 不适用（配置：ECUC_Com_00263、ECUC_Com_00183）：SWS_Com_00481、00445、00696、00835、00697、00115 |
| 最小发送间隔 | 不适用（配置：ECUC_Com_00183）：SWS_Com_00812；不适用（配置：ECUC_Com_00788=false）：SWS_Com_00789 |
| 解包 | 不适用（配置：ECUC_Com_00158=0）：SWS_Com_00870 |
| 更新位 | 不适用（配置：ECUC_Com_00257、ECUC_Com_00576）：SWS_Com_00117、00794、00292、00055、00059、00061、00801、00062、00577、00578、00324、00802、00067、00310 |
| 大型与 TP I-PDU | 不适用（配置：ECUC_Com_00761=TP）：SWS_Com_00662、00863、00838、00882、00760、00713、00714、00867、91015、00650、00725、00691、00654、00655、00657、00721、00818、00874、00692、00782、00693、00783 |
| 动态长度 | 不适用（配置：ECUC_Com_00127=UINT8_DYN）：SWS_Com_00753、00757、00832、00758、00627、00628、00629、00630、00690、00711、00712、00724、00754、00755、00756 |
| metadata | 不适用（配置：ECUC_Com_10004）：SWS_Com_00887、00888、91005、91006、91007、91008、91009、91010、91011、91012、00858、00862、00868、00891 |
| 开发错误 | 不适用（配置：ECUC_Com_00141）：SWS_Com_91014、00442、00670 |
| 安全事件 | 不适用（配置：ECUC_Com_10042=true）：SWS_Com_00900、00901、00902、00903 |
| 多核与主函数 | 已核对（生成样本：每个 I-PDU 由其 `ComIPduMainFunctionRef` 引用的主函数处理，引用不符时以 `COM_RX_GROUP` 拒绝）：SWS_Com_00885；已核对（生成样本：每个 `ComMainFunctionRx`／`Tx` 容器生成 `Com_MainFunctionRx_<名>`／`Com_MainFunctionTx_<名>`，声明在 `SchM_Com.h`）：SWS_Com_00398、00399；已核对（源码：未初始化时 `Ecu_ComMainFunctionTx` 直接返回）：SWS_Com_00665；不适用（配置：ECUC_Com_10020）：SWS_Com_00886、91013 |
| 类型与通用 API 约定 | 已核对（源码：`Com_ConfigType` 的内容由实现定义）：SWS_Com_00825；已核对（规范原文：不要求实现检查重入）：SWS_Com_00321 |
| 版本信息 | 不适用（配置：ECUC_Com_00438=true）：SWS_Com_00426 |
| 用户回调 | 不适用（配置：ECUC_Com_10034=COM_TX_ERR／COM_TX_TOUT／COM_INV）：SWS_Com_91017、91018、91021 |
| I-PDU callout | 已核对（接口约束：钩子中只允许显式发送、发送信号或组，应用负责避免递归）：SWS_Com_00381；不适用（配置：ECUC_Com_00761=TP）：SWS_Com_00720、00839；不适用（配置：ECUC_Com_00765）：SWS_Com_00766、00395 |
| post-build | 不适用（配置：ECUC_Com_00540 声明 VARIANT-POST-BUILD）：SWS_Com_00373 |
| 发送信号的归属 | 已核对（配置模型：唯一的 Com 用户是 RTE）：SWS_Com_00892 |
| 名字规则 | 已核对（所选 ComConfig 下 signal／IPdu／group 共享对象路径，Graph 重名拒绝、SHORT-NAME 标量语法与 composition 的 C 关键字拒绝；通知回调接纳 Rte_COMCbk／Rte_COMCbkRxTOut／Rte_COMCbkTAck，不与 Com_ 前缀相撞；symbolic_com_names_share_the_standard_short_name_namespace／symbolic_com_names_are_c_identifiers_before_prefixing）：SWS_Com_00401、00402、00732 |

### ECUC 参数

| 分组 | 处置与条目 |
| --- | --- |
| 模块与通用参数 | 已核对（配置模型：模块只接受 `VARIANT-PRE-COMPILE`，三个开关只接受 `false`，`ComSupportedIPduGroups` 按诊断配置接受 1 或 2）：ECUC_Com_00540、00541、10042、10002、00438、00710 |
| I-PDU、信号与 group | 已核对（配置模型与生成样本：`Ecu_RuntimeConfig.c` 的 Com 行取自这些容器与参数，取值超出所选配置时在生成前拒绝）：ECUC_Com_00337、00340、00493、00119、00761、00206、10012、00518、00711、00341、00184、00185、00344、00183、00412、00263、00259、00158、00157、00170、00127、00560、00002 |
| 句柄号 | 已核对（配置模型：省略时由生成器分配，显式值在生成前拒绝）：ECUC_Com_00165、00175 |
| 主函数 | 已核对（配置模型与生成样本：时基须等于 OS 中该主函数的调度周期，分区引用指向唯一的 `EcucPartition`）：ECUC_Com_10011、10018、10017、10014、10010、10019 |
| 发送参数 | 已核对（配置模型：仅接受 ComTxModeTrue，ComTxModeFalse 缺省）：ECUC_Com_00496、00351、00178、00455、00454 |
| Com 用户 | 已核对（配置模型：`ComUserModuleCnf` 只接受 `Rte/RteComUser` 下的定义位置，即该目的 URI 的唯一目的；头文件为 `Rte_Com.h`，回调类型与名字固定，每个接收信号恰有一个 `ComUserSignal`）：ECUC_Com_10039、10040、10030、10032、10028、10033、10035、10025、10038、10036、10034 |
| 未选的通用参数 | 不适用（配置：ECUC_Com_10000、ECUC_Com_00141、ECUC_Com_00788、ECUC_Com_10004、ECUC_Com_10001、ECUC_Com_00783、ECUC_Com_00782）：ECUC_Com_10000、00141、00788、10004、10001、00783、00782 |
| 安全事件 | 不适用（配置：ECUC_Com_10041）：ECUC_Com_10041、10043 |
| 信号网关与路由主函数 | 不适用（配置：ECUC_Com_00544、ECUC_Com_10013）：ECUC_Com_00544、00545、00548、00546、00549、00232、00257、00550、00551、00547、10013、10016、10015、10021 |
| 过滤器 | 不适用（配置：ECUC_Com_00339）：ECUC_Com_00339、00146、00235、00317、00318、00313、00312、00147 |
| 信号组 | 已核对（配置模型及 `com-group-queue` 生成样本：组、组员、I-PDU 引用和网络映射一致）：ECUC_Com_00345、00001、00520、00519；不适用（配置：ECUC_Com_10003=true）：ECUC_Com_10003 |
| I-PDU 的未选参数 | 不适用（配置：ECUC_Com_00709、ECUC_Com_00765、ECUC_Com_00576、ECUC_Com_10022）：ECUC_Com_00709、00765、00576、10022、10023、10024 |
| 定长信号长度 | 已核对（配置模型及 `com-group-queue` 生成样本：定长数组使用 `ComSignalLength`，标量忽略该值）：ECUC_Com_00437 |
| 信号的未选参数 | 不适用（配置：ECUC_Com_00314、ECUC_Com_00811、ECUC_Com_00391、ECUC_Com_10006）：ECUC_Com_00314、00811、00391、10006 |
| 发送模式的未选参数 | 不适用（配置：ECUC_Com_00180）：ECUC_Com_00180 |
| 发送前通知 | 不适用（配置：ECUC_Com_10020）：ECUC_Com_10020 |
| Com 中的用户模块与信号组用户 | 已核对（配置模型及 `com-group-queue` 生成样本：RTE 用户按信号组映射接收通知）：ECUC_Com_10027、10026；不适用（配置：ECUC_Com_10031）：ECUC_Com_10031、10029 |

## MISRA 偏离

### MemMap 的逐处责任

以下定位绑定 `8a26e3b0` 与四份 `complete-declarations-final-samples`，按物理位置计数，不是批准表。R20.1／R20.5／D4.10 的原文、修订及通用替代判断见 [MemMap 篇](memmap/README.md#misra-预处理布局)；`SWS_MemMap_00003`（页36）要求声明和定义分别完整映射，00011（页41）要求消费请求关键词，00023（页37）禁止把映射头移进函数。

下文路径和行号对应冻结版本。当前模块位于 `runtime/bsw/comm/Com/`。

| 位置、请求与 class | 实际实体与消费者 |
| --- | --- |
| `runtime/bsw/src/Com.c` 的 `#include "Com_MemMap.h"` 第2／3／4次，行54／63／443 | 关闭配置指针、信号值、接收期限、待发布通知及状态标志的 cleared 段，再开启／关闭八个私有 helper 和十八个服务／适配定义的 `COM_CODE`。对象受 COM_STATE 保护；发布器在区外调用通知，重新初始化不能提前清除仍在回调中的 publishing。第一处在对象前，不列为 R20.1。 |
| `runtime/bsw/include/Com.h`，同一指令第1／2次，行70／235 | 配置类型之后的十五个公开服务／回调原型，均为 `COM_CODE`。定义侧的段不替代声明侧的属性和完整请求对。 |
| `runtime/bsw/src/Com_Internal.h`，同一指令第2次，行13 | 关闭 `Ecu_ComReceptionBeforeMain`、`Ecu_ComMainFunctionRx/Tx` 三个私有适配原型的 `COM_CODE`；生成的周期包装器调用后两者，接收顺序适配调用前者。第一处在本文件声明前。 |
| `generated/include/SchM_Com.h` 的 `#include "Rte_MemMap.h"` 第3／4次，行33／54 | 两个已配置周期接口原型的 `RTE_Com_CODE`。第2次行30关闭的是共享 Enter/Exit 的 `RTE_Rte_CODE`，另沿 RTE 责任核对，不混算为 COM。 |
| `generated/src/Ecu_RuntimeConfig.c`，同一指令紧随四个 `RTE_Com` 请求 | 标准／用户样本行279／300开启／关闭配置对，行383／387为周期包装定义的 CODE 对；组件样本为281／302、385／389，无诊断样本为266／287、324／328。配置对包围 com_pdus、com_signals 和 com_config；Bootstrap 将其交给 Com_Init 并启动组及期限监测，周期包装器进入实际 Rx／Tx 实现。 |

上述共十二个真实 R20.1 位置；RuntimeConfig 的配置对已经合并，不再以旧逐对象开闭计数。其生成来源为 `ecu_config::config_data` 及实际主函数 emitter，SchM 原型来自同一配置选择；公共签名、对象顺序和回调地址保持。

`Com_MemMap.h` 的四个关键词撤销位于模板行7／14／21／28，连接00011；行18／19／32／33撤销内部 active／属性宏，属于选定实现的清理，不能冒充标准强制的宏名。模板由 MEMMAP producer 交付到 generated/include，不能因字节相同就称为直接原件映射。D4.10对应该可重入头及上述真实请求：一次性 guard 会吞掉 STOP，顶部一次性 include 或默认段不能保留同一配置与段继承。缺请求／多请求／错配拒绝、真实头部属性继承、版本边和正常 COM 下层消费者分别控制风险；这不等于 MISRA 允许条件或整体符合。最终逐处记录、累计复核及 BSW00115 注释仍须对应，当前不新增 Approved／MR12。

R21.15（AMD1，Required、C99，页6／PDF14；AMD2增加C11适用性）的复制实参类型核查覆盖 `Com_SendSignal`／`Com_ReceiveSignal`。`SWS_Com_00197／00198` 的 `const void *`／`void *` 接口沿用，生成 RTE 提供 DataTypeMap 对应的本地类型对象。复制的两端以 void 指针视图交给 `memcpy`，尺寸由配置确定的本地对象决定。Rx 先按网络宽度扩展，再以该本地类型写入调用方对象。

| 规则 | 范围 | 依据与风险控制 | 批准 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 8.7（advisory） | `runtime/bsw/comm/Com/src/Com.c` 中 `Com_InvalidateSignal` 与 `Com_SwitchIpduTxMode` 的定义 | `SWS_Com_00203／00784` 规定这两个 API 经 `Com.h` 以外部链接提供；所选程序没有模块调用它们，Cppcheck 因此报告只在一个翻译单元中引用。偏离只影响符号可见性：两个函数只在 `COM_STATE` 区内读写本模块数据，不调用其他模块，行为由 `com_chain_contract.c` 验证；原始诊断保留，不加 suppression | 维护者 Umaru，2026-10-14（#42） |
| MISRA C:2012 Rule 2.5（advisory） | `runtime/bsw/comm/Com/include/Com.h` 中的 `COM_BUSY` | `SWS_Com_00865` 规定该返回码；只有大型或 TP I-PDU 的缓冲被锁定时才返回，所选配置没有这类 I-PDU，因此没有代码引用它。它只是公开常量，已列入应用符号的保留名，不影响行为；原始诊断保留，不加 suppression | 维护者 Umaru，2026-10-14（#42） |

## 已知差距

- Com_Version.h 已发布规范与软件版本；正式供应商身份仍由 #59 承接。
- D4.7：Com_TriggerIPDUSend／Ecu_ComMainFunctionTx 在真实非E_OK返回后、COM_STATE外通知同次快照的类型化observer；ECU逐槽发布给两个正常程序与工具，保留返回和周期，重试由预编译开关选择。4096条容量、incomplete／END及输出失败合同与具体证据见[人工记录](os/native-facilities/storage-interrupts.md#人工评估的配置与证据范围)及[#399](https://github.com/g1331/autra/issues/399)。这不是标准COM错误callback或整体符合性声明。
- Com_Cfg.h 导出 ComSignal、ComIPdu 与 ComIPduGroup 符号；Tx 配置使用 PduR 提供的源句柄，Rx 回调映射使用 COM 提供的 PDU 句柄。
- 生成 C 的 MISRA 诊断裁决与人工评估未完成（#58）。

R21.2（Required；主文印刷166–167／PDF174–175，含TC1更正及AMD2适用性扩展）的自有名字核查发现Com_PduConfigType.signal复用C99库函数标识符；现改为signal_id并同步Com查找／重复配置检查。固定SWS_Com_00825原页99的Com_ConfigType元素为implementation specific，没有强制该成员拼写；生成配置仍为同顺序位置初始化，SignalId和PDU的映射、类型／布局及标准函数签名保持，旧具名成员访问须更新。这不批准库标识符保留或改写原始诊断。
