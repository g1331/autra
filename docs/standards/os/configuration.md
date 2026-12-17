# OS：ECUC 配置与生成

本篇属于 [OS](README.md)。条款来自固定 R24-11 原始 SpecificationsARXML；标记仅作用于同一格中紧随其后的编号。

内置 metadata 保留官方定义的类型、默认值、范围和重数，R24-11 OsOS 的三个必填参数 OsLockTrustedFunctionCall、OsStackMonitoring、OsUseArti 与其余参数同样必填；官方重数为 0..1 的 OsScalabilityClass 由集成器要求显式给出。集成器另核对消费语义：未列入主线的容器与参数在内置目录中没有定义，按 `DEFINITION_UNKNOWN`／`REFERENCE_UNRESOLVED` 在源位置拒绝；已定义但取值超出所选剖面的参数按 `TARGET_PARAMETER_UNSUPPORTED` 在所属容器拒绝。每个拒绝都有注入该配置的测试（`os_configuration.rs`、`os.rs`），测试同时断言集成计划与普通校验报告同一文件和对象。

## ECUC_Os

| 对象／条件 | 处置 |
| --- | --- |
| Os 模块与 OsOS | 已核对（`builtin.rs` `operating_system()` 定义与 `configuration.rs` 的 `os_policies`：OsOS 唯一，OsStatus、OsScalabilityClass、OsStackMonitoring、OsUseArti、OsUseGetServiceId、OsUseParameterAccess、OsUseResScheduler、OsLockTrustedFunctionCall 逐一必填；OsStatus 生成 `Os_Cfg.h` 的 `OS_STATUS_EXTENDED`；OsUseGetServiceId／OsUseParameterAccess 两值均接受，分别生成 `OS_USE_GET_SERVICE_ID`／`OS_USE_PARAMETER_ACCESS`，由 `error_hook_access_switches_follow_the_configuration` 核对；OsStackMonitoring／OsUseArti 固定为 true，与运行时始终启用的栈检测和 ARTI hook 一致；OsLockTrustedFunctionCall 两值均接受，没有 trusted function 时不影响生成；缺项与错值由 `scheduler_configuration_rejections`、`os_policy_values_outside_the_profile_are_rejected` 拒绝）：ECUC_Os_00044、00046、00047、00048、00307、00396、00406、00410 |
| OsScalabilityClass | 已核对（`configuration.rs` 固定策略只接受 SC1；`os_policy_values_outside_the_profile_are_rejected` 拒绝 SC2–SC4）：ECUC_Os_00259 |
| OsUseResScheduler | 已核对（`configuration.rs` 要求显式布尔值；`ecu.rs` 为 true 时生成虚拟 RES_SCHEDULER，并忽略同名配置资源；原生 `scheduler_resource_runs` 运行四种取值）：ECUC_Os_00049 |
| OsHooks | 已核对（`configuration.rs` 固定策略：Error／Pre／Post／Startup／Shutdown hook 为 true，生成 `Os_Hooks.h` 回调；ProtectionHook 只接受 false）：ECUC_Os_00035、00036、00037、00038、00039、00040、00214 |
| OsAppMode | 已核对（`os_tasks.rs` 要求 OSDEFAULTAPPMODE，使用运行时的模式位 1，可配置一个使用模式位 2 的自定义模式。第三个模式以 `OS_APP_MODE_CAPACITY` 拒绝。`Os_Cfg.h` 发布自定义模式，ARTI 映射两个模式，原生测试分别启动两种模式。现有主机批处理仍调用 `StartOS(OSDEFAULTAPPMODE)`）：ECUC_Os_00022 |
| OsEvent | 已核对（`os_tasks.rs` 分配单比特 mask，省略 OsEventMask 时自动分配。无共同任务的事件可以复用同一位，共享任务的事件不得冲突。未被任何任务引用的事件以 `OS_OBJECT_UNUSED` 拒绝）：ECUC_Os_00033、00034 |
| 调度表同步 | 已核对（`configuration.rs` 固定策略：OsScheduleTableSync 只接受 OsScheduleTblSyncStrategy=NONE，IMPLICIT／EXPLICIT 由 `os_policy_values_outside_the_profile_are_rejected` 在所属容器拒绝；同步属于 SC2／SC4，见 [SC1 以外的能力](extensions.md)）：ECUC_Os_00063、00065 |
| OS-Application 及其访问授权 | 不适用（配置：ECUC_Os_00114）：ECUC_Os_00004、00020、00021、00031、00054、00077、00114、00115、00116、00124、00125、00213、00221、00230、00231、00234、00254、00392、00394、00395、00402、00408 |
| 多核 | 不适用（配置：ECUC_Os_01019）：ECUC_Os_01019 |
| 外设区域 | 不适用（配置：ECUC_Os_00397）：ECUC_Os_00397、00398、00399、00400、00401 |
| Spinlock | 不适用（配置：ECUC_Os_00258）：ECUC_Os_00258、01021、01022、01038 |
| 任务周期（只供 RTE 等计算时基的信息，OS 不消费） | 不适用（配置：ECUC_Os_00404）：ECUC_Os_00404 |
| 任务时间保护 | 不适用（配置：ECUC_Os_00325）：ECUC_Os_00082、00083、00084、00085、00086、00185、00325、00391 |
| 可调 expiry point | 不适用（配置：ECUC_Os_00068）：ECUC_Os_00068、00069、00070 |
| 显式同步精度 | 不适用（配置：ECUC_Os_00064）：ECUC_Os_00064 |
| IOC | 不适用（配置：ECUC_Os_01000）：ECUC_Os_00405、00407、01000、01001、01003、01005、01010、01012、01014、01015、01016、01017、01023、01024、01035、01036 |

## Task、Counter、Alarm 与 ScheduleTable

ECU 的 RTE 周期映射确定唯一所属任务，它在每个已配置模式自动启动，并保留不同的 I/O 与周期事件。其他任务在已登记的 `app/` 源码中定义 `TASK(OS_TASK_ID_<ShortName>)`，可按需引用一个或两个模式，也可以由应用显式激活。应用代码可使用 `Os_Cfg.h` 中的任务、应用模式、事件和资源宏。周期 RTE 组继续由系统软件计数器驱动，默认模式必须覆盖这些触发器。一个周期组仍要求首次触发和重复间隔与 RTE 周期一致。保留所属任务的 I/O 和周期事件，附加闹钟或过期点不得另行触发这些事件。

`sc1_tasks_modes_and_resource_links_are_validated_and_emitted` 核对验证计划和 ARTI 对象。原生测试 `sc1_tasks_and_resources_run_in_both_application_modes` 使用正常交付入口生成 ECU，经 CMake 构建，分别启动默认和自定义模式，检查 NON 调度点、两次 Basic 激活、Extended 事件唤醒、内部资源天花板以及链接资源共享锁。

| 对象／条件 | 处置 |
| --- | --- |
| OsTask | 已核对（`os_tasks.rs`：最多 16 个任务，无事件引用的为 Basic，激活上限 1–32。引用事件的为 Extended，激活上限为 1。相对优先级接受 0–4294967295，原值均在 1–30 时保留，否则按相对次序映射，等优先级映射相同。FULL、NON 和自动启动掩码进入 `Ecu_Config.c`，NON 禁止显式内部资源。超出容量、激活限制和重复引用在源位置拒绝）：ECUC_Os_00073、00074、00075、00076、00078、00080、00081 |
| OsCounter | 已核对（`os_timing.rs`：最多 8 个计数器。系统软件计数器由 RTE 触发器引用确定，周期为 1 ms。附加软件计数器由应用或闹钟递增。附加 HARDWARE 计数器沿用 `Os_TimeTick` 的内部 1 ms 定时器，`IncrementCounter` 拒绝硬件计数器。最大值和 TicksPerBase 为正的 32 位值，MinCycle 在 1 到最大值之间。已配置的 SecondsPerTick 必须为可表示的正整数纳秒，主机内部定时器固定为 1 ms。生成计数器配置、换算宏和适用的 OsService 端口）：ECUC_Os_00026、00027、00028、00029、00030、00255 |
| OsAlarm 及其自动启动与 SetEvent 动作 | 已核对（最多 16 个闹钟。支持手动启动或按应用模式 RELATIVE／ABSOLUTE 自动启动，CycleTime 为 0 时触发一次，非零周期在驱动计数器的 MinCycle 与最大值之间。SetEvent 的目标任务须引用该事件。RTE 周期闹钟仍须设置所属任务事件，且首次触发和周期都匹配映射）：ECUC_Os_00003、00005、00006、00009、00010、00011、00012、00013、00016、00017、00018 |
| OsScheduleTable 及其自动启动与 SetEvent 动作 | 已核对（最多 8 张表，每表最多 32 个过期点，每点最多 16 个动作。按 offset 排序，拒绝重复位置、间隔越界或超过表时长的点。支持单次和重复表及多模式 RELATIVE／ABSOLUTE 自动启动。重复表末点到表结束的间隔至少为 MinCycle，单次表可在末点停止。运行时在同一点先激活任务，再设置事件）：ECUC_Os_00053、00056、00057、00058、00059、00060、00061、00062、00141、00143、00144、00145、00335 |
| ActivateTask 闹钟动作 | 已核对（验证目标 task 引用，发射 `OS_ALARM_ACTIVATE` 并由原生任务入口观察）：ECUC_Os_00007、00008 |
| Alarm callback | 已核对（生成 C 代码段声明并绑定指定函数，应用提供 `ALARMCALLBACK(名称)` 函数定义。可选代码位置引用须指向与主机段一致的 CODE 方法）：ECUC_Os_00014、00087、00409 |
| IncrementCounter 闹钟动作 | 已核对（目标须为软件计数器，保留主机系统计数器的单一受控推进来源。运行时拒绝启动递增有环的配置，生成前报告所有成环闹钟）：ECUC_Os_00015、00302 |
| 调度表任务激活 | 已核对（验证每个过期点的任务引用并生成激活动作）：ECUC_Os_00066、00067 |
| 时间常量 | 已核对（OsTimeValue 以秒配置，用关联计数器的实际分辨率换算至最近 tick，恰好半 tick 向上舍入。拒绝零、负值、舍入后为零或超出最大值的配置，使用容器短名在 `Os_Cfg.h` 发布 tick 宏）：ECUC_Os_00002、00386 |
| GPT 通道驱动 | 已核对（`gpt.rs`、`os_timing.rs`、`ecu_config/gpt.rs`、`ecu.rs`：带 `OsDriver`／`OsGptChannelRef` 的 `HARDWARE` 计数器绑定至 `GptChannelConfiguration` 连续通道，校验通道唯一性、`GPT_CH_MODE_CONTINUOUS` 模式、`OsSecondsPerTick × GptChannelTickFrequency` 精确整数周期与 `GptChannelTickValueMax` 边界及 `GptNotification` 归属；生成 `Gpt_Cfg.h`／`Gpt_PBcfg.c` 与 `Os_GptNotification_<Counter>` 回调，推进 `Os_TargetAdvanceHardwareCounter` 并触发 Alarm／ScheduleTable；无 `OsDriver` 的硬件计数器继续使用 OS 内部 1 ms 定时器；非法与冲突配置由 `os_configuration.rs` 在源位置拒绝，原生 E2E 由 `os.rs` 实测）：ECUC_Os_00032、00371 |
| 配置资源 | 已核对（`os_tasks.rs` 和 `ecu.rs`：生成 STANDARD、INTERNAL、LINKED 描述。外部资源最多八个槽，保留 ID 7 给 RES_SCHEDULER，内部资源最多两个。链接链须到达 STANDARD 根，缺失链接、指向内部资源或形成环都报 `OS_RESOURCE_LINK`。链接组共享根锁，各名称保留各自的任务和 ISR 访问掩码。组内有 Cat2 ISR 时取其中最高 ISR 优先级作为天花板，否则取最高任务优先级。没有访问者的资源组拒绝生成）：ECUC_Os_00050、00051、00052、00252 |
| 任务资源引用 | 已核对（`OsTaskResourceRef` 驱动资源访问掩码和任务的内部资源 ID。每个 FULL 任务至多绑定一个 INTERNAL，内部资源天花板取绑定任务的最高映射优先级）：ECUC_Os_00079 |
| ISR 与外部资源引用 | 已核对（原生 `sc1_isrs_run_with_generated_entries_and_source_ids` 从生成配置启动两类 ISR，并通过 LINKED 资源验证共享天花板与逐名称访问）：ECUC_Os_00041、00042、00043 |
| ISR 周期属性 | 不适用（配置：ECUC_Os_00403）：ECUC_Os_00403 |
| ISR 时间保护 | 不适用（配置：ECUC_Os_00326）：ECUC_Os_00222、00223、00229、00326、00387、00388、00389、00390 |

## 主机 ISR 绑定

在所选 Os 中配置 `OsIsr` 和 `OsIsrCategory`。主机需要 `AutraIsrVector` 或 `AutraIsrSource`，两者同时出现时数值须相同。合法值为 2 到 31（0、1 归内核，30 归输入邮箱），同一向量只能绑定一个 ISR。`AutraIsrPriority` 为 1 到 31，数值越大越优先。三个 Autra 字段是主机目标参数。

应用在已登记的 `app/` 源码中用 `ISR(<ShortName>)` 定义处理函数。生成的 `OS_ISR_ID_<ShortName>` 表示向量，Cat2 执行时也作为 `GetISRID()` 的返回值及 `DisableInterruptSource`、`EnableInterruptSource`、`ClearPendingInterrupt` 的参数。`Os_Service.arxml` 发布 Cat2 的源 ID 常量。三项服务由 `Os.h` 提供。

只有 Cat2 可通过 `OsIsrResourceRef` 引用 STANDARD 或 LINKED 资源，虚拟调度器资源及其别名留给任务。任务持有 ISR 共享的资源时，天花板推迟相应优先级范围内的 Cat2 中断。

## 生成

生成器的一致性检查即定义校验与集成计划：任一错误都使生成入口得不到计划，因而不产出 OS。`SWS_Os_00850`、`SWS_Os_00851`（虚拟 RES_SCHEDULER）、`SWS_Os_00370`（`generated_counter_timebase_and_kernel_timer_configuration` 核对所选 Counter 的时间基、生成的换算函数与交付 FreeRTOS 的定时器开关）与 `SWS_Os_00393`（`OS_TICKS2<Unit>_<Counter>` 宏）由测试的 `Verifies:` 处置。

| 对象／条件 | 处置 |
| --- | --- |
| 读入与一致性检查 | 已核对（读入：`build_plan_native` 读取所选 ARXML 输入；一致性检查：定义校验与集成计划在生成前给出带对象位置的诊断，生成入口 `prepare_ecu_project_with_applications` 只接受已通过的 `ValidatedIntegrationPlan`；与等级不符的属性报错而非警告，比条款要求更严）：SWS_Os_00172、00173、00179、00320 |
| 服务保护与等级组合 | 不适用（配置：ECUC_Os_00259）：SWS_Os_00050、00328、00461 |
| 多核或 SC3／SC4 的 OS-Application 归属 | 不适用（配置：ECUC_Os_00114、ECUC_Os_00259）：SWS_Os_00177、00311、00343、00344、00361 |
| 时间保护组合 | 不适用（配置：ECUC_Os_00325）：SWS_Os_00045、00562 |
| 隐式同步时长 | 不适用（配置：ECUC_Os_00065）：SWS_Os_00440 |
| 规范附录 | 已核对（规范原文：附录列出不适用于本规范的上游需求，没有实现义务）：SWS_Os_NA_00767 |

`SWS_Os_00336／00815`的实际向量段／声明包装及#58责任见[OS核算](README.md#核算)；原[#191](https://github.com/g1331/autra/issues/191)已完成，不沿用旧未处置计数。

## C99 数组与回调类型

R17.6为Mandatory（主文印刷140／PDF148），R18.7为Required（印刷151／PDF159）；AMD2追加C11。当前四份callback-parameter工程与两目标补丁后内核中，没有static数组形参，也没有柔性数组成员。未写边界的声明已分别核对：fatal文本及生成配置表由字符串／初始化列表确定大小，都是完整对象；内核prvSearchForNameWithinSingleList的pcNameToQuery[]是函数参数，不是结构成员。生成Task表中的.entry等designator初始化结构元素，不是给外层数组指定下标；不能仅凭其中出现点号，就按R9.5的数组designator构造裁决。

R18.8为Required，AMD4.25–29将其明确到VLA；新增R18.10为Mandatory（AMD4.31，印刷17／PDF24），约束指向可变修改数组类型的指针。当前声明边界来自整数字面量、固定宏／枚举或非VLA类型的sizeof／对齐表达式：任务缓冲区为512个StackType_t，OS上限、协议容量及本机65536字节备用栈由固定定义决定，CAN_HOST_AREA_COUNT和OS_HOOK_ALARM是枚举常量。编译器实际宏收据确认当前容量；timers、registry、TLS及多核专属声明仍按各自关闭条件判断。没有发现运行值决定的数组声明或指向数组的可变修改指针；局部char条件数组的sizeof／offsetof布局约束是整数常量表达式，不是运行时VLA。此结论只覆盖已核声明、配置和生成来源，不覆盖SDK类型。

R17.13为Required（AMD3.38，印刷20–21／PDF28–29），适用当前C99。已核回调typedef均形成函数指针类型；配置中的const限定指针对象或返回对象，不限定函数类型本身。TaskFunction_t的声明宏同样形成函数指针；私有布局断言的typedef是字符数组。没有以指针对象的const或函数返回类型的const误报函数类型限定，也不从这项判断推导任意外部回调、SDK或其他类型规则已经满足。

R17.3为Mandatory，但主文仅适用C90（印刷138／PDF146）；AMD2的语言表没有为它追加C99／C11。当前真实编译命令为-std=c99，因此原始R17.3报告不能作为本配置的Mandatory违反或偏离记录。C99调用前声明的语言约束仍由R1.1及实际原型／包含链承担；严格C编译通过不替代R8.2命名、R8.4可见声明或跨目标ABI核查，既有62条标准ECU原始报告仍保留。

## 采用内核的私有条件定义

共同0024把定义／包含与真实消费者条件对齐，不改变配置值：tasks.c仅在configUSE_TIMERS==1时包含timers.h；三种分配来源标志受tskSTATIC_AND_DYNAMIC_ALLOCATION_POSSIBLE控制，五个状态字符受trace与stats-formatting共同条件控制。运行／待让出状态及idle属性只在多核时定义，affinity字节宽度还要求core-affinity；任务删除专用的RUNNING_OR_SCHEDULED_TO_YIELD在两种核心分支都受INCLUDE_vTaskDelete控制。queue.c的semaphore item length及mutex give timeout分别只在counting semaphore／recursive mutex启用时定义。每个条件对应现有消费者，保留相应功能启用时的原定义，而非用空引用消除R2.5。

公开版本、状态集合、旧API兼容别名及timers.h交付资产保留；没有通过关闭支持能力删掉全部未使用宏。未选择分支只完成源码对应核查，不能当作那些配置已执行。上游原始文件、函数类型、成员布局及运行操作不变；有序补丁、派生内核身份和封存交付物仍按新字节更新。原有条件排除报告和真实未使用公共定义分开处置，不能把加入guard当成Cppcheck原始诊断自动清零或完整R2.5通过。


条件整改也不消除公开头中已确认的30个生效但未使用定义：24个backward-compatibility别名，加上空FREERTOS_SYSTEM_CALL、configPRECONDITION_DEFINED、32位pdINTEGRITY_CHECK_VALUE及三个关闭registry时的空API宏。旧有逐定义审查与当前standard-ecu／user-application的56 TU宏记录相互对应，configENABLE_BACKWARD_COMPATIBILITY仍为1；TIMERS_H及所整改私有宏在这些真实TU中均不存在，而原始addon仍报告排除位置。为保留当前采用头的兼容名字、默认配置约定和可选完整性／registry接口，本轮保留这30处Advisory违反及理由；它们不是AUTOSAR强制项，也不因固定上游或没有消费者而成为误报。该判断不替其余未复评宏销项，不改变R2.5原始报告。

## 原生类型表示与封装

D4.6为Advisory（主文印刷28–29／PDF36–37；AMD2.23–25及适用性表）。Platform_Types的sint／uint精确宽度别名来自stdint，least系列仍明确为至少相应宽度，不能混同精确宽度；float32／float64对应当前工具链的4／8字节、24／53位有效尾数和128／1024最大指数记录。TC1明确plain char不是本指令的数值类型，因此文本指针与角色字符不需伪装成数值typedef；main的int返回与argc也有原文例外。

本机边界仍真实保留基本数值类型：例如Linux BOOL为int、syscall结果为long、pthread错误结果为int，备用信号栈存储使用long double取得原生对齐。这里不能仅因ABI宽度已知就宣布D4.6全部满足；原文对标准库／项目控制外接口的衔接给出取舍理由，当前保留原生签名和错误表示，避免把long double的存储大小误命名为浮点有效位数。汽车配置与数值数据继续使用既有宽度类型；本判断不扩大到整个SDK或所有数值声明。

D4.8同为Advisory（主文印刷30–31／PDF38–39），TC1澄清只有某类型在TU中的所有指针均不解引用时才触发隐藏要求。Linux `HANDLE` 在 `Os_HostLinuxTypes.h` 中指向不完整的 `struct Os_HostHandle`，完整定义只在 `Os_HostLinux.c`；Os_HostServices的创建／等待／关闭消费者只传递该指针，不取得字段或sizeof，符合这处封装目的。CONTEXT与公开配置对象则有实际完整对象存储／字段消费者，不能凭单个参数未解引用就批量判为应隐藏；其他结构／TU组合仍须按实际完整集合判断。


## 接口宏的实际词法角色

R20.7为Required（主文印刷159／PDF167；AMD2追加C11），只要求宏参数展开所得表达式有括号，不要求给非表达式参数套括号。已核Linux报告中的ALARMCALLBACK(identifier)展开为函数声明及定义头，端口portTASK_FUNCTION_PROTO／portTASK_FUNCTION的function、parameters分别处于函数和形参声明位置，均不是表达式；对应三处不能按缺括号判违反。另两处configINIT_TLS_BLOCK属于未进入实际include闭包的picolibc头，当前关闭runtime TLS的配置下不属于code；不能把这个条件裁决扩为启用TLS后也满足。

Os.h的TASK、OS_TASK_ENTRY、ISR、OS_ISR_ENTRY真实使用##，保留R20.10的Advisory违反（印刷162／PDF170）。实际Task／ISR ID是公共标量宏，入口函数在同一C名字空间须有不同名字；直接以identifier定义函数会遇到ID宏展开及名字冲突。经普通外层宏转交参数还会先展开ID，不能假定可以无损复用一次拼接。当前保留字面配置名到私有入口名的映射与既有ABI，不把具体Os_TaskEntry_／Os_IsrEntry_前缀说成SWS强制；技术理由与必要接口形状、后续独立复核分开记录，不冒称MISRA合法偏离。

R20.11／R20.12均为Required（印刷162–163／PDF170–171，AMD2追加C11）。上述四宏的identifier仅作为##操作数；当前Arti.h的四个文本参数只作#操作数，两个数值参数只作一次普通表达式展开；没有#参数紧接##，也没有同一参数在字符串化／拼接与普通展开之间混用。实际configASSERT只在if中求值x并传递文件／行，不字符串化x。该结论来自全部五个自有操作符宏的替换列表；当前标准工程生成目录及真实编译的补丁后内核未发现其他#／##宏，不替未核SDK及任意应用扩张通过。

## 自动与线程局部对象的借用

指针保存、嵌套恢复与 ErrorHook 的 OSEK 依据见[ErrorHook 参数存储期](native-facilities/error-context.md)。
