# Det

本篇属于[标准与规范基线](README.md)。按 [ADR 0017](../adr/0017-requirement-disposition-in-tests-and-standards.md) 处置 R24-11 `SWS_DefaultErrorTracer` 的全部 50 条（含 2 条 obsolete）；编号来自固定 SpecificationsARXML。条款处置不等于完整 AUTOSAR／MISRA 符合或认证；通用义务另按 [BSW General：Det](bsw-general/det.md) 核算。

原文：`AUTOSAR_CP_SWS_DefaultErrorTracer.pdf`，SHA-256：`f5caa8cb8f2b9ef2e2578a96d940abb795fbf7dfc09a1899b0b81797c2835e1f`。接口依据第 20–28 页，VFB 服务依据第 28–31 页，初始化和报告顺序依据第 32–33 页时序图，ECUC 依据第 34–40 页及固定 MOD。

- 不适用（归属：R24-11 规范维护者已废弃的 transient-fault 服务与 callout）：SWS_Det_01003、00187。
- 不适用（归属：AUTOSAR Det 规范的上游需求映射）：SWS_Det_NA_00999。

## 集成边界

R24-11 的 DetNotification 可配置两类有序列表，DetErrorHook 与 DetReportRuntimeErrorCallout 均为 0..*。公开 ECU 仍只接纳一个 Ecu_DetRuntimeCallout，不接纳开发 hook、其他名称或重复选择。该提供者将选定的 CanTp 超时交给 ECU 回执。transient-fault 接口已废弃。

计划按配置记录中的顺序取出名称，检查 C 标识符、生产者冲突、跨列表大写段名冲突及 uint16 计数边界。两种交付都将 Det 模块的通用段模板与所选通知合成为唯一的 `generated/include/Det_MemMap.h`。START 开启独立的 `.text.det.<Cn>`，STOP 核对活动通知的序号后撤销属性。standalone-virtual-ecu 还从同一选择生成 Det_Externals.h、Det_Callouts.c、Ecu_RuntimeConfig.c 的两类表及 BSWMD 引用。config-only 的清单只纳入映射头，不引入这些主机文件。

内部测试将同一受控回执实现绑定到多个测试名称，检查两类通知的指针顺序、实际 C 调用、ELF 目标文件的独立段，以及跨名错配和嵌套拒绝。此证据仅覆盖生成机制，未提供可由用户注入的函数体，也不保证最终链接脚本保留输入段名。

## MISRA 源码记录

MISRA C:2012 Rule 8.2 的 `Det_ValidHooks` 诊断是误报。定义的参数 `hooks`、`count` 和 `Det_ErrorHookType` 的四个参数均具名。主文页 64–66／PDF 72–74、TC2.10／12 和 AMD3.63 支持该判断。固定 Cppcheck 2.21.0 错误解析了函数指针 typedef 外层参数。最小反例保留名字仍报告，换成普通对象数组不报告，真正无名的负对照仍报告。双平台四样本的两个程序均在 `bsw/diag/Det/src/Det.c:16:39` 报告。验收核对报告形状、规范化换行后的封存 `Det.c` 与 `Det.h` 字节，以及实际包含路径和编译条件。首个 include 为 `Det.h`，其回调 typedef 仅受头保护约束。声明、来源或编译条件变化时重评。原始报告仍保留。

## 私有开发报告状态的映射

`reporting_development`只由`Det_ReportError → Det_PlatformEnterDevelopmentReport`控制开发hooks的同线程递归边界。固定原件的`SWS_Det_00026`要求停止及防止递归，`00039`要求报告可重入；TLS是实现选择，不是SWS规定的设施。这个标记是已选择Det报告实现的数据，不能因其文件位于host目录或BSWMD过滤器漏列`Det_Host.c`就免除模块责任。

旧函数内static TLS虽然具有进程／线程存储期，却没有独立数据映射；外层CODE属性只映射函数。`SWS_MemMap_00003／00018`要求代码及数据按实际类别映射，`00023`（固定MemoryMapping页37）的说明要求需专用映射的函数static移到文件作用域，不能在函数体插入映射include。现将同一个`static __thread boolean`放入完整`DET_START_SEC_VAR_CLEARED_8`／STOP对：受控ELF使用`.tbss.det`，PE使用`.tls$DET`，沿用现有受控TLS目标策略。隐式零初始化、线程独立、首次TRUE／以后FALSE、从不复位及最终退出134保持；不增加对象或运行时状态。

这是实际的R8.9 Advisory文件作用域保留，不能把静态存储期本身当成块作用域不适用的理由。保留理由是该对象的数据映射与00023的函数体限制；普通once guard、把include挪进函数或让工具链隐式选段均不能同时保持该映射协议。现有模块描述补齐私有实现源及CODE、普通cleared、线程cleared和配置callout四类段；默认`Det_MemMap.h`按00033解析，不借另一模块的头冒充自己的默认头。

验证沿现有Det runtime并发入口增加实际私有状态观察：主线程首次进入后，两条真实线程仍各自首次进入成功、重复进入失败，主线程再次进入仍失败；原有runtime通知次数及公开递归／停止场景保持。目标文件另连接精确私有符号与TLS段，头文件的C／C++观察覆盖线程段配对、STOP撤销、嵌套、错配及多请求。结果按PR实际执行记账，不把线程级编译／行为观察外推完整loader／fiber语义或Windows运行。此处尚未增加批准表或MR12，逐处记录和复核仍归#58。

## MemMap 冲突的具体定位

以下技术定位绑定 `declaration-mapping-formatted-samples` 的实际交付字节，尚非批准表。R20.1／R20.5／D4.10 的有效类别、MISRA 修订依据及通用替代排除见 [MemMap 篇](memmap/README.md#misra-预处理布局)；原始报告保持。普通声明头仍有 once guard，可重入的对象仅是 `Det_MemMap.h` 的分派主体。

| 实际位置 | 实体、请求及必要性 |
| --- | --- |
| `runtime/bsw/diag/Det/include/Det.h`，`#include "Det_MemMap.h"` 第1／2次，行28／80 | Det 配置类型之后的公共 Init、Start、ReportRuntimeError、ReportError 原型；对应 `DET_START_SEC_CODE`／STOP。00003 同时要求声明与定义映射，不能以 Det.c 的属性代替头的协议。 |
| `runtime/bsw/diag/Det/src/Det.c`，同一指令第2–4次，行12／15／104 | 已发布配置指针的 cleared 段关闭，以及 hooks 校验、初始化与报告函数的 CODE 开闭。第一处 include 在本文件对象声明前，不列为 R20.1 违反。 |
| `runtime/bsw/diag/Det/src/Det_Platform.h`，同一指令第2次 | 私有首次／重复报告入口与不可返回的停止函数原型；开始处在本文件声明前，只有关闭处列为 R20.1。Det 在编译期采用这个平台接缝，主机实现由构建提供。 |
| `runtime/host/src/Det_Host.c`，同一指令第2–8次，行21／24／35／39／48／51／58 | 同一线程标记的 VAR_CLEARED_8 关闭、报告入口 CODE 对及分别受 Windows／非 Windows 条件围住的完整停止函数 CODE 对。R20.1 按预处理前布局判断，未选平台分支的物理 include 也不能销项；TLS 开始处在本文件声明之前。 |
| `generated/include/Det_Externals.h` 和 `generated/src/Det_Callouts.c` 各自第 2 次包含 | `Ecu_DetRuntimeCallout` 的原型和定义分别关闭其独立 `DET_*_ECU_DETRUNTIMECALLOUT_CODE`。定义经 Det 的 runtime hook 到 `Ecu_TargetReportTransportTimeout`，参数筛选无状态；00023 的 callout 说明及 BSW00135 要求独立 callout 类，不改成模块通用函数类。当前由 `integration/emit/ecu_config/det.rs` 生成，旧资产的行号不适用于新交付。 |

原样本共15个 R20.1 物理报告位置，在已完成 standard-ecu 中均归属 host-batch／probe。`Det_MemMap.h` 第7／15、22／34、41／49、56／64行的八个 START／STOP `#undef` 分别消费普通 cleared、线程 cleared、CODE、指定 callout 请求，直接连接00011；第19／20、38／39、53／54、68／69行的活动状态与属性撤销另按实现控制评估，不把这些内部名字说成 SWS 强制。

D4.10 的具体对象是该头首个 `@file` 及上述请求调用方：只包含一次会吞掉后续 STOP 和新段，失去00003的完整协议；移到函数体又违反00023。非法、多请求、嵌套及错配拒绝、STOP 后属性消失、目标文件 TLS 符号与独立线程首入／重入观察分别控制误配与共享状态风险。`reporting_development` 的 R8.9 保留理由仅限上节的数据映射与函数体限制。原授权来源、完整独立复核及最终注释对应仍须按 ADR0023 连接，此处没有新增 Approved 或 MR12，也不证明所有 provider、平台和配置符合。
