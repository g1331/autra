# BSW General：Can

本篇属于 [BSW General](README.md)，标记与核算方法见[标准与规范基线 §5](../README.md#5-条款处置与核算)。

`SWS_BSWGeneral` 的全部 150 条对 Can 单独处置，标记带 `[Can]`。由测试验证的条目见 `core/tests/fixtures/bsw-contracts/can_contract.c`（`SWS_BSW_00037` 未初始化时主函数直接返回、`00071` Init 结束时控制器为 STOPPED、`00186` 输入指针为 const、`00219`／`00222` 以 uint8 向 Det 报告运行时错误）与 `can_callback_lifetime.c`（`00134` 独占区只保护模块数据）。Can 属于 MCAL，主机实现对应受控主机目标；只能在真实控制器上成立的义务由 #170 交给 R10。“配置”类的依据与 [Can](../can.md) 篇相同，对应参数在生成前被拒绝。

| 分组 | 依据 | 处置 |
| --- | --- | --- |
| 命名与文件 | 模块缩写与实现前缀为 `Can`，文件按 `<Mip>[_<Ie>]` 命名，文件名区分大小写且互不只差大小写 | 已核对（源码）[Can]：SWS_BSW_00101、00102、00103、00170、00171 |
| 导入与导出 | 只包含所需头文件；`Can.h` 只导出标准服务，主机输出、注入与测试控制在 `Can_Host.h` 中（ADR 0009） | 已核对（源码）[Can]：SWS_BSW_00104、00105 |
| 实现源文件 | `Can.c` 经 `Can_Internal.h` 包含 `Can.h`，并包含 `Can_MemMap.h` 与 `SchM_Can.h`；内部函数与数据为 static；不向 Dem 报告；调用的 CanIf 回调与 Det 服务经 `CanIf.h`、`Det.h` 声明 | 已核对（源码）[Can]：SWS_BSW_00004、00060、00005、00006、00007、00008、00010、00129、00130、00131 |
| 中断 | 所有事件配置为 POLLING，中断处理配置被拒绝；不实现 ISR 或中断框架。Can 是依赖目标的 MCAL 模块，不属于平台无关模块 | 已核对（源码）[Can]：SWS_BSW_00017、00181、00016、00021、00019、00018、00043、00068、00137、00167、00041、00065、00182、00119 |
| 配置源文件 | 只有预编译参数，没有 link-time 或 post-build 配置源文件；控制器选项生成在 `Ecu_ProfileConfig.h` 的宏中，`Can_ConfigType` 生成在 `Ecu_RuntimeConfig.c` 的只读结构中，实现经配置指针访问 | 已核对（生成样本）[Can]：SWS_BSW_00013、00014、00015、00063、00184、00056、00057、00160、00117 |
| 实现头文件 | `Can.h` 声明全部标准 API，带 include 保护并直接包含 `Std_Types.h`；主函数声明在 `SchM_Can.h`；模块不是 AUTOSAR Service，不提供 callout | 已核对（源码）[Can]：SWS_BSW_00020、00110、00023、00024、00048、00254、00210、00249、00025、00069、00040、00180、00218、00238、00135、00136 |
| 编码约束 | 只用 AUTOSAR 整数类型；不直接用编译器关键字；编译开关与定义值比较；宏按 `CAN_` 大写命名，类型按 `Can_<Tn>Type` 命名；没有外部链接的全局量；直接事件路径调用内部函数而不调用调度函数；除 SchM 区外不使用 OS 服务 | 已核对（源码）[Can]：SWS_BSW_00120、00142、00121、00123、00124、00146、00127、00133、00138、00257、00147 |
| C 标准 | 交付源码与契约夹具以 `-std=c99 -pedantic -Werror` 编译，外部标识符在 31 个字符以内 | 已核对（构建）[Can]：SWS_BSW_00234 |
| 配置方式 | 由工具从 ECUC 生成人可读的 C 配置，只提供 VARIANT-PRE-COMPILE；可选功能不实现，对应参数只接受 `false`；参数名沿用 ECUC 定义 | 已核对（配置模型）[Can]：SWS_BSW_00116、00029、00126、00237、00157、00183 |
| 配置指针 | 只有生成的启动序列把配置指针传给 `Can_Init` | 已核对（生成样本）[Can]：SWS_BSW_00158 |
| 调度函数 | `Can_MainFunction_Read`、`Write`、`BusOff`、`Wakeup`、`Mode` 无参数、返回 void，不进入等待 | 已核对（源码）[Can]：SWS_BSW_00153、00154、00156 |
| 初始化与 De-Init | 启动序列调用一次 `Can_Init`；只有已到达该阶段的关闭流程先停止控制器、再调用一次 `Can_DeInit`；DeInit 在区内一次性回到未初始化状态 | 已核对（生成样本）[Can]：SWS_BSW_00230、00231、00232、00233；已核对（源码）[Can]：SWS_BSW_00072 |
| 回调形式 | Can 不提供回调函数 | 已核对（规范原文）[Can]：SWS_BSW_00172、00173 |
| 多分区 | 主线只有一个分区，分区引用被拒绝 | 已核对（配置模型）[Can]：SWS_BSW_00190、00191、00192 |
| 错误分类与专有错误 | 分类定义与文档格式，没有实现义务；实现没有专有错误，`CAN_E_DATALOST` 按 `<MIP>_E_<EN>` 命名 | 已核对（规范原文）[Can]：SWS_BSW_00144、00209、00073、00125 |
| 开发错误开关 | `CanDevErrorDetect` 只接受 false，实现不检测也不报告开发错误 | 已核对（源码）[Can]：SWS_BSW_00042 |
| 生产错误 | Can SWS 没有定义生产错误 | 已核对（规范原文）[Can]：SWS_BSW_00204、00205、00143、00046、00066、00206、00207、00208 |
| metadata | Can 不引用全局 PDU，`Can_PduType` 不携带 metadata | 已核对（规范原文）[Can]：SWS_BSW_00239、00240、00241、00242 |
| 版本信息 API | `CanVersionInfoApi` 在预编译期配置、只接受默认值 `false` | 已核对（配置模型）[Can]：SWS_BSW_00051、00236；不适用（配置：ECUC_Can_00106=true）[Can]：SWS_BSW_00064、00052、00164 |
| 初始化调用方 |  | 不适用（归属：EcuM 角色——主线没有 EcuM，生成的 `Ecu_StackBootstrap` 承担启动与关闭顺序）[Can]：SWS_BSW_00150、00152 |
| 跨模块版本检查与发布信息 |  | 已核对（`Can.h`／`Can.c` 及 `release_contracts::direct_external_headers_refuse_only_missing_or_wrong_major_minor`）[Can]：SWS_BSW_00036；release 4.10.0 已发布，正式 vendor 身份仍为差距 #59[Can]：SWS_BSW_00059、00161、00256；已核对（[软件发行政策](README.md#软件发行版本)、`Autsaro_Version.h` 及 `shared_software_owner_propagates_independent_component_upgrades`）[Can]：SWS_BSW_00162 |
| MISRA |  | 差距 #58[Can]：SWS_BSW_00115 |
| 交付描述 Can 00001 | 已核对（artifacts::files 从交付公开头补齐真实入口，保留计划所选动态入口；descriptions::module_descriptions_include_delivered_public_entries_and_manuals 与固定 XSD oracle 检查实际交付 BSWMD）[Can]：SWS_BSW_00001 |
| 交付描述 Can 00002 | 已核对（module_documentation::module 交付 modules/Can/README.md、API 与配置分页；descriptions::module_descriptions_include_delivered_public_entries_and_manuals 检查导航、封面、历史、文件、资源、集成、限制与实例入口）[Can]：SWS_BSW_00002 |
| 交付描述 Can 00038 | 已核对（artifacts::exclusive_area 与 validate_areas 核对 Can 所选区域、实际 SchM Enter/Exit 声明及调用；mismatched_schm_declarations_and_calls_are_rejected_before_delivery 检查错配拒绝）[Can]：SWS_BSW_00038 |
| 交付描述 Can 00061 | 已核对（module_documentation 复用 DefinitionCatalog 的说明、按类型区分的值域／引用目标、单位及默认值和 PlanDescription 的值／引用；Can 三类轮询周期换算为整数毫秒后等于 OS counter tick 和对应映射周期，见 can_runtime::period 与 CAN_POLLING_TIMEBASE；禁用功能复用 native_configuration::DISABLED_FEATURES；selected_configuration_manual_tracks_the_validated_input_value 检查连贯配置变化）[Can]：SWS_BSW_00061 |
| 交付描述 Can 00054 | 已核对（module_documentation 从同一 schedule.entities 交付任务、位置、周期与触发源，说明同任务到期项按 position 执行；无独立计划项不虚构调度顺序）[Can]：SWS_BSW_00054 |
| 交付描述 Can 00003 | 已核对（随包模块手册指向实际 target.json 的目标、编译器版本／选项与库；控制目标为 x64 主机，不虚构 MCU 厂商、系列、型号或掩膜版本）[Can]：SWS_BSW_00003 |
| Symbolic Name Value | Can_Cfg.h 唯一导出所选配置符号；生成配置从实际提供方的配置头导入，symbolic_handles_compile_link_and_run_renamed_nondefault_mapping 编译、链接并运行。已核对（生成头与真实消费者）[Can]：SWS_BSW_00200 |
| 硬件寄存器 | 并发访问与只写一次寄存器只在真实控制器上存在 | 差距 #170[Can]：SWS_BSW_00179、00188 |
| 开发错误 |  | 不适用（配置：ECUC_Can_00064=true）[Can]：SWS_BSW_00255、00201、00203、00045、00243、00049、00212、00050 |
| 安全事件 |  | 不适用（配置：ECUC_Can_00496=true）[Can]：SWS_BSW_00244、00250、00251、00252、00253、00258 |
| post-build 多变体 |  | 不适用（配置：ECUC_Can_00489 声明 VARIANT-POST-BUILD）[Can]：SWS_BSW_00226、00227、00228 |

## Can 映射头的必需重复处理

Can实现的CODE由`integration/include/Can_Host.h、integration/src/Can_Host.c、generated/include/SchM_Can.h、bsw/include/Can.h、bsw/src/Can.c、bsw/src/Can_Internal.h`消费；VAR_CLEARED_UNSPECIFIED由`bsw/src/Can.c`消费。这些具体请求与声明／定义的归属沿本模块及对应标准篇核查；不是仅凭头名推定角色。固定MemoryMapping00003／00011／00023（PDF36、41、37）要求完整开闭、撤销请求且不在函数体内包含头。整头guard会吞掉STOP／后续class，保留已处理关键词也违反00011；固定属性仍单独保护，每次检查嵌套／错配及请求／属性撤销。

D4.10为Required（主文32–33／PDF40–41，TC2.2无映射例外），R20.5为Advisory（158／166）；AMD2追加C11不改变当前C99适用性。记录绑定cf5d6fa1的字面指令；本次仅增注释，全部C／预处理token保持。原3ea747fe..9204ed30的请求／头闭包复核及后续对应模块声明映射复核为技术依据；C／C++实际配对、消费、属性撤销和无效／多请求拒绝收据按原head保留。改变类别、前缀、目标、实体或条件须重评。

| MISRA 条目 | 源码范围 | 必需性与风险控制 | 原授权与技术处置 |
| --- | --- | --- | --- |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/include/Can_MemMap.h` 中 `@file` | 00003／00011需逐次处理START／STOP；固定属性guard不遮蔽分派主体。 | 维护者 人类，2026-10-17条件授权；ADR0023；2026-10-27逐处评估，非MISRA符合性批准 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/include/Can_MemMap.h` 中 `#undef CAN_START_SEC_CODE`、`#undef CAN_STOP_SEC_CODE`、`#undef CAN_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef CAN_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | 00011要求消费这些请求；保留class／active校验及STOP属性清理。 | 维护者 人类，2026-10-17条件授权；ADR0023；2026-10-27逐处评估，非MISRA符合性批准 |

原授权见[#58决定](https://github.com/g1331/autra/issues/58#issuecomment-6232975641)。SWS_BSW_00115就近技术注释与上列指令／文件主体对应；内部active／属性清理和R20.1不随之获准。共享源注释不声称新Windows执行、MISRA合法偏离或整体符合；原始诊断、not_assessed、strict refusal及其余00115差距保留。
