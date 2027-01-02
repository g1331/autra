# BswM

本篇属于[标准与规范基线](../README.md)。按 [ADR 0017](../../adr/0017-requirement-disposition-in-tests-and-standards.md) 处置 R24-11 `SWS_BSWModeManager` 的全部条目；核算包含已选实现、经配置拒绝证明的不适用项及明确的剩余差距，不表示完整 AUTOSAR 符合或认证。

原文为 `AUTOSAR_CP_SWS_BSWModeManager.pdf`，SHA-256：`a6ce38abd020c3aef91bc90ebc35243b888d05b899c36eba33a2305bfbe08ab3`；编号全集取自固定 SpecificationsARXML，而非 PDF 编号搜索。BSW 通用义务另按 [BswM 模块](../bsw-general/bswm.md) 核算。

## 已选配置与行为

每个 ComM 通道有一个 `BSWM_IMMEDIATE` 的 `BswMComMIndication` 输入，初值为 `COMM_NO_COMMUNICATION`。只有 CDD 通道配置 NO、SILENT、FULL 三条等值规则，每条 true 列表按 `BSWM_CONDITION` 执行一个确认实际模式的 `BswMUserCallout`。混合配置中，CanSM、LinSM 通道未绑定 CDD 规则，合法模式无需调用 HostBusSM。无 CDD 通道时动作与失败回调均为空。

CanSM 与 LinSM 可独立发布状态，LinSM 还可发布调度表。启用 Dcm CommunicationControl 时，生成器绑定单网络的 0x28 输入和固定的 Com／Nm 动作。独立 ECU 仅在 `BswMDcmEnabled` 打开时交付 `BswM_Dcm.h`。Config-Only 只交付生成文件，启用时由外部 BSW 提供该头。通用请求、DEFERRED、事件、定时器、TRIGGER、false 列表、嵌套列表、分区与 Det 未启用。

ComM 和 Dcm 共用一个仲裁处理者。按 [ADR 0018](../../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md)，`BSWM_STATE` 保护端口、待处理计数与处理权，区外执行动作。动作期间的 IMMEDIATE 请求由当前处理者在动作结束后继续仲裁，取对应输入的最新值（`SWS_BswM_00069`、`00281`）。Init 或 Deinit 清空待处理输入；已取得执行权的外部调用可以结束，旧结果不能写入新配置或触发后续失败通知。重启沿用在途处理者，避免新动作抢先执行。`BswM_MainFunction` 无 DEFERRED 工作。

HostBusSM 在通知 ComM 前已经应用方向。生成器按通道执行配置的实际模式核验调用。旧源 ARXML 仍可导入。生成前会在旧的 `Ecu_HostBusSM_ApplyMode` 调用处提示需要手动替换的完整值。当前模式无法读取或已和指示不一致时，生成动作返回 `E_NOT_OK`。BswM 在区外调用失败回调，请求 HostBusSM 在后续 ECU 周期重新读取并发布该通道的实际模式。这样，迟到的 NO 指示也不会把已经恢复到 FULL 的 CAN 方向写回 OFFLINE。失败回调独立于标准 Det 报告配置。

## 处置与证据

- [仲裁与动作](arbitration.md)：IMMEDIATE 仲裁、推迟输入、规则与动作列表、未选的仲裁特性。
- [公开接口与类型](interfaces.md)：初始化、反初始化、ComM 输入、主函数、类型与未选模块接口。
- [ECUC 配置与选择边界](configuration.md)：接纳的容器与参数、模块开关及生成前拒绝。

`tests/c/test_bswm.c` 验证 LinSM 初值、Dcm 推迟、反初始化及 Nm 调用期间跨线程重启；`lin_stack_main.c` 直接调用混合配置的生成动作。独立 C 消费者通过标准公开头验证规则与动作；真实线程握手在 BswM 退出 `BSWM_STATE` 后暂停，验证推迟输入的次序、反初始化与重启。配置测试要求集成计划与普通校验在源对象位置拒绝。

## MISRA 偏离

### MemMap 的逐处责任

以下绑定 `8a26e3b0` 和四份 `complete-declarations-final-samples`，不是批准表；[MemMap篇](../memmap/README.md#misra-预处理布局)给出R20.1／R20.5／D4.10及00003／00011／00023的原文、修订和替代边界。

下文路径和行号对应冻结版本。当前模块位于 `runtime/bsw/sys/BswM/`。

| 位置及请求 | 实体、class与实际闭包 |
| --- | --- |
| `runtime/bsw/src/BswM.c` 的 `#include "BswM_MemMap.h"` 第2／3／4次，行27／35／106 | 关闭配置指针、最新模式、推迟计数及processing的cleared段，再完整包围Init／Deinit／MainFunction、私有Process及ComM输入定义的 `BSWM_CODE`。BSWM_STATE保护数据；Process区外调用实际action，保留在途仲裁与推迟输入的次序。 |
| `runtime/bsw/include/BswM.h`，同一指令第1／2次，行37／60 | 类型之后的Init／Deinit原型，`BSWM_CODE`。 |
| `runtime/bsw/include/BswM_ComM.h`，同一指令第2次，行22 | 关闭 `BswM_ComM_CurrentMode` 的 `BSWM_CODE` 声明；实际ComM发布路径传入模式。 |
| `generated/include/SchM_BswM.h`，同一指令第2次，行22 | 关闭 `BswM_MainFunction` 的 `BSWM_CODE` 声明。当前全IMMEDIATE配置不调度它，不取消标准接口及映射责任；后面的Rte_MemMap两处属于共享Enter/Exit。 |
| `generated/src/Ecu_RuntimeConfig.c` 紧随 `RTE_BswM_START/STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED` 的 `#include "Rte_MemMap.h"` | 标准／用户行375／381、组件377／383、无诊断316／322，包围bswm_config。Bootstrap交给BswM_Init，其action地址进入实际Ecu_BswMAction，再到CDD BusSM；该action自身属于RTE_Ecu_CODE，不能混算为BswM实现CODE。 |

共九个物理R20.1位置；各头首次include若在其声明前，不重复计入。映射模板第7／14／21／28行的关键词undef连接00011，18／19／32／33行的内部清理另判。D4.10连接可重入映射头及真实请求，一次性guard吞掉STOP；顶部包含、默认段或函数体内包含不能同时保持00003／00023。真实头部段继承、请求拒绝、版本边及模式交错消费者提供风险控制，不构成规范豁免。当前仍须完成最终逐处复核及BSW00115对应，不新增Approved／MR12，不改写原始分析状态。

| 规则 | 范围 | 依据与风险控制 | 批准 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 8.7（advisory） | `runtime/bsw/sys/BswM/src/BswM.c` 中 `BswM_MainFunction` 的定义 | `SWS_BswM_00053` 规定该主函数以外部链接提供；所选配置全部输入为 IMMEDIATE，函数体为空，生成的调度不调用它，Cppcheck 因此报告只在一个翻译单元中引用。偏离只影响符号可见性，`mode_contract.c` 断言调用它不重复任何动作；原始诊断保留，不加 suppression | 维护者 Umaru，2026-10-15（#45） |
| MISRA C:2012 Rule 2.3（advisory） | `runtime/bsw/sys/BswM/include/BswM.h` 中的 `BswM_ModeType` 与 `BswM_UserType` | `SWS_BswM_00214`、`00216` 规定这两个类型经 `BswM.h` 提供；所选配置不提供使用它们的通用请求接口，因此没有声明引用它们。它们只是公开类型，尺寸由 `mode_contract.c` 断言，不影响行为；原始诊断保留，不加 suppression | 维护者 Umaru，2026-10-15（#45） |

## 剩余差距

版本检查由 #59、MISRA 人工评估由 #58 跟踪。
