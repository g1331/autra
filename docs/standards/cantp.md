# CanTp

本篇属于[标准与规范基线](README.md)：条款处置的标记与核算方法见 [README §5](README.md#5-条款处置与核算)。

文档：`AUTOSAR_CP_SWS_CANTransportLayer.pdf`（`7334d633b02c443aacbe0ca25e20c319e977104eeb4bf8e67ac0358cfea34a22`）。

物理 Rx 使用配置的 `CanTpBs`。非零时，每收满一块就按下一块的大小检查上层可用空间并重新发送流控，最后一块收齐后直接通知上层。功能 Rx 使用独立 N-PDU 和 N-SDU 句柄，仅接受带填充的 11-bit `0x7DF` 或固定 29-bit 功能 ID 的 Classical CAN 单帧。首帧报告无效寻址类型，未等待的 CF 和 FC 忽略。Dcm 主连接的物理响应及 FC 路由保持独立。动态 29-bit 源地址、额外地址字节和功能发送仍在当前配置之外。

## 主动诊断客户端

上层 CDD 通过 [PduR 的 TP 接口](pdur.md#主动诊断客户端) 发起请求。每个目标各占一个物理 `CanTpChannel`，内含一对 `CANTP_STANDARD` Rx／Tx N-SDU，二者采用相同的配置容量。客户端发送请求数据和响应 FC 时共用 Tx N-PDU，接收响应数据和请求 FC 时共用 Rx N-PDU。生成前校验两个 FC 引用、对应句柄、实际 CAN 通道、帧方向、填充和长度。每个目标独占数据和流控路由，Dcm 继续使用自己的物理和功能接收路由。

例如在 `active_client_switches_targets_and_isolates_inflight_transfers` 中，CDD 以发送句柄 22、23 分别选择目标 A、B。A 使用请求／响应 ID `0x720/0x728` 和接收句柄 12，B 使用 `0x730/0x738` 和接收句柄 13。两条通道分别维护序号、BS、STmin 和超时，允许交错传输。轮询策略、同一目标的请求与响应关联、P2/P2* 及迟到响应的业务判定由 CDD 负责。仅凭相同 CAN ID 无法辨别同一目标的新旧事务。

`CanTpTc` 按 Tx N-SDU 配置。启用时取消活动发送会终止本次传输并向上层报告一次 `E_NOT_OK`。已提交的 N-PDU 保留至下层确认，迟到确认只释放该资源。关闭、空闲或未知句柄返回 `E_NOT_OK`。Dcm 路径仍要求关闭发送取消。接收取消沿用已有的末帧等待限制。

- 不适用（归属：AUTOSAR CanTp 规范的上游需求映射）：SWS_CanTp_NA_00327。
- 差距 #1102：SWS_CanTp_00288。共享连接资源耗尽时的多 N-SDU 仲裁仍需覆盖。
- 差距 #202：SWS_CanTp_00235、00236。主机测试覆盖并发回调，目标中断入口仍需实测。

## Classical CAN 分段发送时序

R24-11 §3.1 [1] 未注明 ISO 15765-2 年份。按 SWS_CanTp_00033，本节对 8 字节填充、标准寻址的诊断传输采用 ISO 15765-2:2011 第二版原文（SHA-256 `d310a08fd3aeb3002f3ecf255bc1f43d314ce3bb2f2c40c92a4cff021a740938`）。验证范围仅含下列发送行为，不涵盖其他版次、CAN FD 专有规则或全部 ISO 推荐项。

- **跨块间隔**。按 ISO §8.3、§8.5.5.2、§8.5.5.5 表 15 和 SWS_CanTp_00282、00315，FF 后的首个 CF 无前序 CF。此后从上一 CF 确认计到下一 CF 交给 LSduR。块尾等 FC 的时间已经计入间隔，收到 CTS 时按新值补足剩余时间。WAIT 重装 N_Bs，忽略其 BS 和 STmin。SWS_CanTp_00067 约束本端接收时发出的 FC，不能据此假定对端的 CTS 参数不变。
- **保留值**。ISO §8.5.5.5 表 15、§8.5.5.6 规定遇到保留值 `0x80..0xF0` 或 `0xFA..0xFF` 时，本次分段消息余下的间隔使用 127 ms。下一个 N-SDU 重新取值。合法的 `0x7F` 不锁定，`0xF1..0xF9` 表示 100 至 900 µs。主函数周期为整数毫秒，非零间隔向上取整后多等一次调度，防止确认紧邻下一次主函数。1 ms 周期下 1 ms 和 127 ms 分别等 2 和 128 tick。
- **取数与发送**。ISO §8.7.1 表 16、图 8 步骤 4–8、12–15 把 N_Cs 从 CTS 指示或块内 CF 确认计至下一 CF 发送请求，包含间隔等待。块尾先计 N_Bs。ISO §8.7.2 表 17 没有独立的 N_Cs 超时，表 16 的性能目标为 `N_Cs + N_As < 0.9 × N_Cr timeout`。取数期限来自 ECUC_CanTp_00265、SWS_CanTp_00167、00086、00184、00280。首次请求在取数前启动计时，后续 CF 从上述起点计时，忙时逐周期重试，间隔等待和重试都不延长取数期限。到期仍无数据时只通知一次失败并按 SWS_CanTp_00229 报错。提前取得数据后保留在通道帧中，间隔满足才进入下层排队。

`cantp_contract.c` 用 1 ms 周期、10 tick 取数期限验证上述边界。持续忙时 STmin 为 0 或 3 ms 均在第 10 tick 失败。数据已就绪时可等完 127 ms。该短超时配置用于隔离状态转换，不证明整车配置满足表 16 的性能目标。SWS_CanTp_00057、00309、00316 及 ISO §8.5.4.2、§8.7.3 的反例覆盖非预期帧、溢出、超时和跨块序号回绕。取消与迟到确认分别按 SWS_CanTp_00248、00255、00256、00261、00263 检查通知次数和资源归还。

## 接收与共享下层时序

- **接收计时**。按 SWS_CanTp_00166、00312、00313 和 ISO 15765-2:2011 §8.7.1 图 8，FF 和非整包末帧的块尾 CF 在调用上层前启动 N_Br。FC(CTS) 确认和块内普通 CF 指示重载 N_Cr，拷贝时间计入期限。从为末帧启动 N_Cr 起，按 SWS_CanTp_00262 拒绝取消。整包末帧优先于块尾，在拷贝前停止 N_Cr。CF 入队时记录接收代次、有效长度和本帧触发的状态，即使其他通道正在回调也按指示时刻计时。拷贝前后核对代次，丢弃取消或超时后的旧结果。
- **缓冲区等待**。回调期间 N_Br 到期时保留轮询请求。返回后有足够空间就发 CTS，否则由最后一次查询决定。空间仍不足且未达 WFTmax 时发 WAIT，确认后重启 N_Br。用尽次数后中止并报告 CANTP_E_RX_COM（SWS_CanTp_00224、00341、00223、00229）。
- **槽位与确认**。数据帧和 FC 等待共享 Tx N-PDU 的本地上限分别沿用配置的 `n_as`、`n_ar`，排队到期按 SWS_CanTp_00352 报告本地错误 CANTP_E_COM。按 ISO §8.7.1 表 16、图 8，认领槽位准备调用 `LSduR_CanTpTransmit` 时才分别启动完整的 N_As、N_Ar，监督至确认。已下发帧超时后仍占用槽位，迟到确认仅归还资源（SWS_CanTp_00075、00310、00311）。评估表 16 的性能目标时仍需计入排队延迟。
- **短 CF**。当前配置启用填充。末帧含 PCI 所需长度不超过 8 字节且实收不足 8 字节时报告 CANTP_E_PADDING（SWS_CanTp_00346）。按 FF 确定 RX_DL，CAN FD 非末帧短于 RX_DL 或末帧短于剩余数据和 PCI 所需的 CAN_DL 时，除上述填充错误外，均中止并报告 CANTP_E_COM（SWS_CanTp_00350、00229）。

## MISRA 偏离

| 规则 | 范围 | 依据与风险控制 | 批准 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 8.7（advisory） | `runtime/bsw/comm/CanTp/src/CanTp.c` 中 `CanTp_CancelTransmit` 与 `CanTp_CancelReceive` 的定义 | `SWS_CanTp_00246／00257` 规定这两个 API 经 `CanTp.h` 以外部链接提供；未配置取消服务的程序没有模块调用它们，Cppcheck 因此报告只在一个翻译单元中引用。偏离只影响符号可见性：两个函数只在 `CANTP_STATE` 区内读写本模块数据，在区外报告 Det 与通知 PduR，行为由 `cantp_contract.c` 验证；原始诊断保留，不加 suppression | 维护者 Umaru，2026-10-15（#43） |

## MemMap 的具体责任

本节绑定 `58fb105a` 与四份 `direct-render-mapping-final-samples`；主文R20.1／R20.5的Advisory和D4.10的Required及修订、替代边界见[MemMap篇](memmap/README.md#misra-预处理布局)。以下不是批准表，未新增MR12，也不扩展上节既有R8.7记录。

下文路径和行号对应冻结版本。当前模块位于 `runtime/bsw/comm/CanTp/`。

| R20.1位置、请求与类别 | 具体实体与调用方 |
| --- | --- |
| `runtime/bsw/src/CanTp.c`，`#include "CanTp_MemMap.h"` 第2／3／4次，行167／176／929 | 第2次关闭配置指针、Tx／Rx通道、lower-owner／generation、接收队列和runner状态的cleared段；随后完整CODE对包围计时、收发状态推进和公开服务。首处行60在本文件enum／struct及对象之前，不列为R20.1；不能因类型定义位于该段内反向认定首处已有前置声明。 |
| `runtime/bsw/include/CanTp.h`，同一指令第1／2次，行59／145 | 本头配置类型后全部标准服务／回调原型使用 `CANTP_CODE`，两处都在本头声明后。 |
| `runtime/bsw/src/CanTp_Internal.h`，同一指令第2次，行14 | 关闭私有 `Ecu_CanTpReceptionBeforeMain` 原型，定义在CanTp.c同类CODE中；真实Ecu_Target输入处理在Can_MainFunction_Read前后提供pending／FALSE顺序提示，不提供新时钟或改变标准回调。首处在本文件声明前，不列为违反。 |
| `generated/include/SchM_CanTp.h`，`#include "CanTp_MemMap.h"` 第1／2次，行33／45 | 只包围 `CanTp_MainFunction` 原型，类别是 `CANTP_CODE`。此前Enter／Exit已经在另一个RTE_Rte_CODE对中声明，所以这两个CanTp include都位于本头声明后；不能把它们错连到独占区原型。 |
| `generated/src/Ecu_RuntimeConfig.c`，`RTE_CanTp_START/STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED` 后的Rte_MemMap包含 | 包围连接表和 `tp_config`，初始化／测试初始化分别传给 `CanTp_Init`。其他配置已在前面声明，因此开始和关闭两处都属于R20.1；不同scope不能并入前面的Com配置段。no-diagnostic没有该对象或请求，不虚构其计时及诊断执行证据。 |

前四行共八个CanTp源码／接口位置，三个诊断profile另有两个配置位置；SchM Enter／Exit关闭处属于RTE共享责任，不在八个数内。四profile实际target都编译CanTp.c，即使no-diagnostic未生成tp_config，也不能据此把该源和公共声明的物理位置排除；是否运行某条传输路径另按真实调用判断。`CanTp_Cfg.h`当前只有版本与symbolic常量，没有额外的配置extern或CanTp_PBcfg.c，不能沿其他模块的文件名模式补出不存在的配置文件。

这些对象／原型／定义分别连接固定00003的实际声明与定义机制，配置及生命周期角色来自当前所选传输链。隐式默认段、将全部include提前或仅保留定义侧映射都不能满足同一义务。00023要求映射不在函数体，不能把私有顺序入口的映射挪进函数来避免后置include。

CanTp_MemMap.h由MEMMAP producer保留模板并输出到generated/include。模板行7／14／21／28的四个关键词撤销直接对应00011；内部active／属性清理不被写成标准强制的名字。D4.10关联该头首个@file和cleared／CODE两类重复请求；一次性guard会吞掉STOP。真实C/C++请求拒绝、原型段继承与STOP后清理控制映射风险，真实N_Cr超时／恢复只支持实际诊断消费者，不扩到未选配置、SDK/provider或全部异步语义。后续逐处累计复核及最终BSW00115注释仍待完成，原raw诊断和221项状态保持。
