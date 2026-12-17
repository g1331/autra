# Dcm

本篇属于[标准与规范基线](../README.md)。按 [ADR 0017](../../adr/0017-requirement-disposition-in-tests-and-standards.md) 处置 R24-11 `SWS_DiagnosticCommunicationManager` 的全部条目；核算包含已选实现、经配置拒绝证明的不适用项及明确的剩余差距，不表示完整 AUTOSAR／ISO 符合或认证。

原文为 `AUTOSAR_CP_SWS_DiagnosticCommunicationManager.pdf`，SHA-256：`cf5aeee78fda6e5a25f982f04cb146ce4a75586de7ba41913d46b0cea1cc2407`；编号全集取自固定 SpecificationsARXML，而非 PDF 编号搜索。BSW 通用义务另按 [Dcm 模块](../bsw-general/dcm.md) 核算。

## 已选配置与行为

主线默认启用 DiagnosticSessionControl（0x10）、ReadDataByIdentifier（0x22）和 TesterPresent（0x3E）。默认／扩展会话使用物理 UDS-on-CAN 连接。0x10 在正响应成功确认后发布会话，抑制正响应时在本地完成。F186 返回当前会话。应用数据经同步 DataServices ReadData 读取。

### 通信控制与重启

可选 0x28 要求一个物理连接和一个主动 CAN 网络。DcmDspComControlAllChannel 指向该网络，子网 0 选择全部，F 选择接收网络，1 到 E 按 DcmDspComControlSpecificChannel 映射。未映射的子网、低半字节不在 1 到 3 的请求返回 0x31。服务和子功能分别按 DSD 引用检查会话（0x7F、0x7E）和安全等级（0x33）。只有正响应确认成功或本地抑制正响应后才发布 SchM 模式并调用 BswM。默认会话、S3 超时或转入不支持服务的会话会恢复通信。ComM 诊断请求不受应用组开关影响。参见 [CanNm 禁收策略](../cannm.md)。

编程会话使用 DcmDspSessionForBoot 选择 OEM 或供应商引导模式。RESPAPP 变体先答复，再提交交接记录。其他引导变体在重启后应答。硬复位和软复位按 DcmResponseToEcuReset 选择 BEFORE_RESET 或 AFTER_RESET。仅接受 DcmSendRespPendOnRestart 为 false 的同步存储配置。写入失败不发布 EXECUTE，尚未答复时返回 0x22。实际复位与引导程序由集成方执行。

Dcm_Externals.h 的 Set/Get 由集成方提供。共享保留 RAM 需在 Dcm_Init 之前有效，主机无目录时用进程内邮箱模拟。启用宿主持久化后，传入 `--nv-store <目录>`，独立的 `dcm_prog.bin` 经临时文件替换提交。版本 1 后依次是大端连接号、测试仪地址（各两字节）、SID、去除抑制位的子功能、ReprogrammingRequest、ApplUpdated、ResponseRequired 和校验字节（前十字节与 0xA5 异或）。仅 10 02 表示编程请求。启动查询不消费记录，匹配连接、测试仪和所选服务后请求 FullCom，待应答的记录在成功确认后清除。无待应答时直接清除。清除用全零记录。此宿主测试不模拟实际刷写、硬件保留段或 NvM 块布局。

ReadDTCInformation 可保留子功能 01、02，或同时启用 04。内部处理器接收 6 字节请求，按三字节 DTC 和记录号读取 Dem 主存储。0xFF 返回全部已存记录。已配置但为空时仅返回 59 04、DTC 和状态。长度错误返回 NRC 0x13，未知 DTC 或记录号返回 0x31，线性响应超容量返回 0x14。Dcm 选择 DTC 并调用 Dem_DisableDTCRecordUpdate 保护记录，再选择冻结帧、查询长度和状态、逐条读取。取得保护后，无论读取是否成功，Dcm 都调用 Dem_EnableDTCRecordUpdate 释放保护。

Dcm 按生成配置分配线性 Rx／Tx 和工作缓冲区。P2 约束等待 FullCom 的时间，P2* 约束 0x14 等待 Dem 确认 NvM 写入时的后续 pending 间隔。S3 使空闲扩展会话回到默认会话，并释放安全等级、使能 DTC 更新。传输失败后，已开始的 Dem 清除仍轮询到结束，释放 Dem 客户端供下一次请求使用。

| 可选 SID | 当前实现 |
| --- | --- |
| 0x27 SecurityAccess | 安全等级 N 对应 2N−1 请求种子、2N 提交密钥。应用经 SecurityAccess C/S 提供 GetSeed 和 CompareKey。每个等级独立计数和计时，达到阈值回 0x36，延时内回 0x37。已解锁等级返回全零种子。会话变化和 S3 回锁，冷却计时继续。 |
| 0x2E WriteDataByIdentifier | 以 DID 写入配置核对会话、安全等级及精确数据长度，并调用 DataServices WriteData。应用决定数据存储及是否与 NvM 结合。 |
| 0x31 RoutineControl | 支持 Start、Stop 和 RequestResults，逐操作核对授权条件与定长的输入／输出记录。成功启动后可查询结果，成功停止后可查询最终结果。未启动时 Stop／RequestResults 回 0x24。 |
| 0x19 ReadDTCInformation | 对 Dem 主存储按状态掩码计数和枚举，编码 availability mask、计数与 DTC 状态。列表超出线性缓冲区回 0x14。 |
| 0x14 ClearDiagnosticInformation | 选择单个 UDS DTC 或 FFFFFF，等待 Dem 持久化提交。发送 0x78 后保留请求，最终发送 0x54，写入失败发送 0x72。 |
| 0x85 ControlDTCSetting | 扩展会话中调用 Dem 关闭或打开 DTC 更新。切回默认会话或 S3 超时后恢复更新。 |

其余 SID 仍按原有 DSD 路径处理。扩展配置、接口及行为的条款处置见[扩展服务](extended-services.md)。

OBD mirror 为 false，且参考 ECU 的 DemOBDSupport 为 DEM_OBD_NO_OBD_SUPPORT。F4xx／F8xx 中每隔 0x20 的 availability DID 由 Dcm 返回已配置 DID 的位图，不调用应用；这些 DID 和 F186 不得被应用覆盖。普通 F4xx／F8xx 使用 UDS ReadData。F6xx 同样按 `SWS_Dcm_01197` 使用 UDS 接口；`SWS_Dcm_00482` 对 OBD $06 的要求须结合 no-OBD 配置与 `SWS_Dcm_91002` 中 Dem OBD 接口的可用条件阅读。生成前在 DemGeneral 拒绝三种 OBD-relevant ECU 声明；该选择不能依赖模板默认值。此结论只适用于 no-OBD、mirror=false。

## 处置与证据

- [传输、会话与服务](behaviour.md)：接收／发送、通信模式门控、请求身份、S3、DSD／DSP、未选服务。
- [公开接口与数据类型](interfaces.md)：标准签名、消息上下文、同步 ReadData 的返回契约、数组、RTE 模式及可选接口。
- [ECUC 配置与选择边界](configuration.md)：允许的来源、重数、时限、引用及生成前拒绝。

独立 C 消费者通过标准公开头编译／链接并验证服务与失败恢复；线程握手在 Dcm 独占区退出后暂停，验证应用非重入、发送身份与模式发布。实际生成的 SchM 另验证非 owner 上下文中的会话重置。配置测试同时要求集成计划与普通校验在源对象位置拒绝，不用另一个同码诊断代替。

## 剩余差距

### MemMap 的逐处责任

以下绑定 `8a26e3b0` 和四份 `complete-declarations-final-samples`，不是批准表。[MemMap篇](../memmap/README.md#misra-预处理布局)给出R20.1／R20.5／D4.10的原文和修订，以及00003完整声明／定义配对、00011消费关键词、00023禁止函数体内包含的必要性与替代边界。

下文路径和行号对应冻结版本。当前模块位于 `runtime/bsw/diag/Dcm/`。

| 位置及请求 | 实体、class与实际闭包 |
| --- | --- |
| `runtime/bsw/src/Dcm.c` 的 `#include "Dcm_MemMap.h"` 第2／3／4次，行140／148／768 | 关闭配置指针、Rx／Tx缓冲与游标、会话／期限／请求代次及执行／发布状态的cleared段，随后完整包围helper和服务定义的 `DCM_CODE`。DCM_STATE保护数据，应用ReadData及模式发布在区外执行；Init保留仍在途的executor与publisher，避免回调重入或旧模式覆盖新模式。 |
| `runtime/bsw/include/Dcm.h`，同一指令第1／2次，行85／211 | 类型之后的公开服务及TP回调原型，`DCM_CODE`。 |
| `runtime/bsw/include/Dcm_ComM.h`，同一指令第2次，行45 | 关闭NoCom／SilentCom／FullCom三个通知原型，`DCM_CODE`；ComM配置保存其真实地址。第一处在本文件声明前，不因被包含头提供类型而计入R20.1。 |
| `generated/include/SchM_Dcm.h`，同一指令第1／2次，行48／61 | 前有共享独占区声明，故两处均为R20.1；包围Dcm_MainFunction的 `DCM_CODE` 原型。该头Rte_MemMap行39关闭共享Enter/Exit，69／89及97／118包围会话／认证SchM接口的 `RTE_DcmService` 请求与 `RTE_CODE` 属性，分别沿RTE责任判断，不能混入Dcm实现CODE。 |
| `generated/src/Ecu_RuntimeConfig.c` 紧随六个 `RTE_Dcm` 请求的 `#include "Rte_MemMap.h"` | 标准／用户行324／327、329／346、736／742；组件326／329、331／348、750／756。分别包围Ecu_DcmAuthenticationMode私有原型、dcm_config及该callback定义，class依次为CODE、CONFIG_DATA_PREBUILD_UNSPECIFIED、CODE。Bootstrap将配置交给Dcm_Init，认证发布由配置地址到SchM开关；定义与声明的配对不能互相替代。无诊断profile没有这六处配置／callback。 |

四profile实际都交付并编译Dcm.c及上述头，故自身八个R20.1位置不因关闭诊断配置消失；三个诊断profile各另有六个配置／callback位置，共十四个。上述计数不含RTE服务侧段，也不按两个程序重复计数。生成位置来自原配置／callback emitter，没有对生成C作后处理。

`Dcm_MemMap.h`模板第7／14／21／28行撤销模块START／STOP关键词；18／19／32／33行的内部active／属性撤销另属实现清理，不借00011批量授权。MEMMAP producer交付的可重入主体连接D4.10与这些真实请求；一次性guard吞掉STOP，顶部include、默认段或函数体内include不能保留同一00003／00023合同。头部段继承、请求拒绝、版本边及真实诊断／取消／模式交错消费者提供风险控制，不补齐ISO原件或provider证明。最终逐处复核与BSW00115对应仍须完成，本节不新增Approved／MR12，不改变原始false／refusal／not_assessed。

ISO 14229／15765 的所选物理服务、计时、消息和NRC核对见 [behaviour.md](behaviour.md#跨标准原文与适用闭包)，原件收据由 #57 记录。MISRA固定七份正文已取得，221项人工评估仍由 #58 跟踪；静态分析的执行完整性、原始源码诊断与人工评估分别报告。版本检查由 #59 跟踪。`DCMServices` 通过类型化 C/S 与显式 SWC-BSW mapping 连接四个 Dcm API，接口与端口证据见 [interfaces.md](interfaces.md)。
