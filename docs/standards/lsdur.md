# LSduR

本篇属于[标准与规范基线](README.md)：条款处置的标记与核算方法见 [README §5](README.md#5-条款处置与核算)。

文档：`AUTOSAR_CP_SWS_LSduRouter.pdf`（`2cd776bc9d54dd8d7f12fa300f24bbf4b790560f9fe7cc9702d20c76b24fdd3a`，R24-11 DRAFT）。除 `CP_SWS_LSduR_91015／91016／91017` 外全部条目为 draft；按固定版本原文与 valid 条目同等处置，不宣称为成熟条款（[README §1](README.md#1-固定基线)）。

不适用（归属：AUTOSAR LSduR 规范的上游需求映射）：SWS_LSduR_NA。

CanNm 通过独立的上层模块标识和生成的 LSduR 路由调用 CanIf。下层接收句柄和发送确认句柄分别映射到 CanNm 的接收与发送服务。被动通道只注册接收路由，即时确认通道省略真实发送确认回调。配置约束和时序见 [CanNm](cannm.md)。

## 已知差距

- 正式供应方 vendor 身份尚未申请／分配；AR／SW 已发布不等于完整发布身份已闭合，LSduR BSWMD 的现有 0 不是正式分配值（#59）。
- `ECUC_LSduR_00004=true` 仍不在支持范围。R24-11 PDF p39 与 SpecificationsARXML 的 `CP_SWS_LSduR_91007` Syntax 均为按值 `Std_VersionInfoType versionInfo`，同条 out 栏却要求输出存储指针；`SWS_Std_00015` 将该类型定义为结构体。将来启用前须取得可核验的权威更正／说明并闭合真实 vendor 输出，不能改标准类型或用占位身份绕过（#59）。
- 生成 C 的 MISRA 诊断裁决与人工评估未完成（#58）。

BSWGeneral §6 p31 的 NA 追溯规则允许忽略被模块排除 SRS 所对应的通用义务，但不删除模块正文。`SWS_LSduR_NA` 的 SRS_BSW_00407 不使 91007 消失；00004 的 MOD 定义、PDF p51 图10.2／p53 与通用 00051／00236 支持当前预编译默认关闭选择。SRS_BSW_00003 未被排除，模块 00003 的头文件版本及仍适用的发布身份义务继续成立。关闭配置的可用性证据不裁定启用 API 的原型。

## MemMap 的具体责任

以下定位绑定 `58fb105a` 与四份 `direct-render-mapping-final-samples`；规则类别、修订与不可把内部宏名当SWS强制的限制见[MemMap篇](memmap/README.md#misra-预处理布局)。这是逐处技术记录，未新增批准表或MR12。自有实现／声明沿 `originalBswSources` 对应，四 profile 字节均与源码一致；映射头由MEMMAP producer保留模板后逐字输出到 `generated/include`，不是该映射中的直接原件身份。

下文路径和行号对应冻结版本。当前模块位于 `runtime/bsw/comm/LSduR/`。

| R20.1位置、请求和类别 | 实体与实际闭包 |
| --- | --- |
| `runtime/bsw/src/LSduR.c`，`#include "LSduR_MemMap.h"` 第2／3／4次，行16／18／154 | 第2次关闭唯一配置指针的 `VAR_CLEARED_UNSPECIFIED`；第3／4次为全部验证、配置快照和路由函数的CODE对。指针在LSDUR_STATE内仅首次发布，后续路由持有的是进程期不可变配置；不是借用调用者的临时路由副本。第一处在本文件声明之前，不列为R20.1。 |
| `runtime/bsw/include/LSduR.h`，同一指令第1／2次，行60／81 | 本头路由与配置类型之后的Init／GetConfigurationId原型使用 `LSDUR_CODE`；两处均在类型声明后。 |
| `runtime/bsw/include/LSduR_CanIf.h`／`LSduR_CanTp.h`／`LSduR_PduR.h`，各第2次，行44／20／20 | 关闭实际CanIf接收／确认／触发、CanTp发送和PduR发送原型。三个头首个请求前没有本文件C声明，不能因被包含的LSduR.h有类型就把其首处一并列为违反。 |
| `generated/include/LSduR_Cfg.h`，`#include "Rte_MemMap.h"` 第2次，前三profile行14、no-diagnostic行12 | 关闭 `LSduR_Config` 的extern，类别为 `RTE_LSduR_CONFIG_DATA_PREBUILD_UNSPECIFIED`。 |
| `generated/src/LSduR_PBcfg.c`，同一指令第2次，前三profile行55、no-diagnostic行43 | 同一配置类中的 `ls_rx`、`ls_tx` 和 `LSduR_Config` 已合成连续配对；两张表把实际CanIf句柄连接到PduR／CanTp及确认函数，初始化后不替换。 |

以上八个自有源码／头位置加两个生成配置位置，共十个物理位置，分别进入host-batch／probe，不按program重复计数。必要性连接固定 `SWS_MemMap_00003` 的声明／定义双侧映射和 `SWS_BSW_00006` 的实现包含责任；移除STOP、把全部include提前或依赖默认段均不保留该机制。SchM_LSduR的Enter／Exit属于共享RTE实现，不混入这里的LSDUR_CODE。

`LSduR_MemMap.h`四个关键词撤销位于模板行7／14／21／28，分别消费cleared与CODE的START／STOP；00011直接要求这四个请求撤销，内部active／属性撤销另按Advisory实现理由判断。D4.10对象是该头首个 `@file` 与实际多次请求：一次性guard会吞掉第二次STOP，函数内映射又违反00023。真实C/C++非法／嵌套／错配拒绝、段继承及STOP后清理控制误配风险；路由调用在独占区外、不可变配置生命周期及真实CAN/DID消费者控制实际借用风险。这些证据不替代当前Windows执行、provider或完整221项判断；后续累计复核与BSW00115逐处注释仍待完成。
