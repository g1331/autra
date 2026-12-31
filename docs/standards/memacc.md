# MemAcc

固定依据为 [AUTOSAR CP R24-11 Memory Access](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_MemoryAccess.pdf)（模块 ID `41`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。

## 已支持边界

- **纯 C99 地址区段与下层驱动仲裁层**（`runtime/bsw/mem/MemAcc/`，零宿主机头）：发布 `MemAcc_GeneralTypes.h`、`MemAcc_MemApi.h`、`MemAcc.h`，实现 `MemAcc_Init`、`MemAcc_DeInit`、`MemAcc_Cancel`、`MemAcc_GetJobStatus`、`MemAcc_GetJobResult`、`MemAcc_GetProcessedLength`、`MemAcc_GetMemoryInfo`、`MemAcc_GetJobInfo`、`MemAcc_Read`、`MemAcc_Write`、`MemAcc_Erase`、`MemAcc_Compare`（受 `MEMACC_COMPARE_API` 开关控制）、`MemAcc_BlankCheck`、`MemAcc_RequestLock`、`MemAcc_ReleaseLock`、`MemAcc_ActivateMem`、`MemAcc_DeactivateMem`、`MemAcc_HwSpecificService` 与 `MemAcc_MainFunction`。
- **独占区与通知顺序**：独占区 `MEMACC_STATE` 保护内部状态；下层驱动调用与 `job_end_notification` 上层回调均在释放 `MEMACC_STATE` 后执行（ADR 0018）。支持按 `MemAccAddressAreaPriority` 仲裁多地址区段作业、逻辑到物理地址换算、扇区／页对齐检查与擦写重试计数。
- **ECUC 与双模式生成**：支持 `MemAccGeneral`、`MemAccAddressAreaConfiguration` 与 `MemAccSubAddressAreaConfiguration`，绑定主机兼容 `Fls` 驱动或自定义 `MemAcc_MemDriverType`，双模式生成 `MemAcc_Cfg.h`、`MemAcc_PBcfg.c` 与 `SchM_MemAcc.h`；兼容既有仅配置 `NvM` + 空 `Fee` 的工程。

## 拒绝与未覆盖范围

- **显式拒绝集合**：拒绝 `MemAcc64BitSupport = true`、`MemAccSynchronizationGroupConfiguration`、`MemAccPublicCddHeaderFile`、突发擦写（`MemAccUseEraseBurst`/`MemAccUseWriteBurst`）与非 `VARIANT-PRE-COMPILE` 变体。
- **范围说明**：`SWS_MemoryAccess` 逐项处置见下文；物理 Flash 硬件擦写／中断／保护与断电验证归 `#1100`，`MemAcc` 其余 R24-11 规范缺口归 `#1103`。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/mem/MemAcc/include/MemAcc_Version.h` 中 `MEMACC_AR_RELEASE_REVISION_VERSION`、`MEMACC_SW_MAJOR_VERSION`、`MEMACC_SW_MINOR_VERSION`、`MEMACC_SW_PATCH_VERSION` | SWS_BSW_00059／00256 要求发布的固定版本标识宏。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，MemAcc 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/mem/MemAcc/include/MemAcc_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 include guard；每次包含校验唯一段请求与嵌套／错配。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，MemAcc 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/bsw/mem/MemAcc/include/MemAcc_MemMap.h` 中 `#undef MEMACC_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef MEMACC_STOP_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef MEMACC_START_SEC_CODE`、`#undef MEMACC_STOP_SEC_CODE`、`#undef MEMACC_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED`、`#undef MEMACC_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED` | SWS_MemMap_00011 要求消费段请求后撤销宏以便下一次段切换。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |

## R24-11 条款核算

运行时定位于 `runtime/bsw/mem/MemAcc/`。Unity 用 Fls 镜像与函数表替身核验队列、地址换算、回调、重试与结果；双区域争用只证明已入队请求的选择顺序。64 位、突发及同步组的拒绝由 `core/tests/it/integration/persistence.rs` 对实际输入变异。

### 地址区与驱动

- 已核对（inspect/persistence.rs 按子区读取扇区数、偏移、逻辑起点与重试次数，生成配置每子区单一扇区尺寸）：SWS_MemAcc_00079、ECUC_MemAcc_00013–00016、00020、00021。
- 已核对（inspect/persistence.rs 解析通用开关、周期合法性、区域 ID、优先级与对齐参数）：ECUC_MemAcc_00001、00002、00004、00005、00010–00012、00025。周期检查不证明实际调度周期。
- 已核对（MemAcc.c 的 memacc_issue_driver 按子区分派，memacc_poll_lower 轮询活动驱动，独立于物理寄存器）：SWS_MemAcc_00083、00084、00098。
- 已核对（memacc_enqueue 与 MainFunction 消耗擦除重试计数，memacc_alignment_ok 检查读偏移与长度，memacc_map_mem_result 区分 ECC 及默认失败）：SWS_MemAcc_00005、00107–00109、00125。
- 差距 #1103：SWS_MemAcc_00002、00078、00080、ECUC_MemAcc_00023、00028。SectorBatchRef 仅查引用存在，缺完整静态几何及唯一上层归属证明，CDD 头被拒绝，缺独立拒绝测试。
- 差距 #1103：SWS_MemAcc_00003、00012、00101、00127。memacc_find_sub_area 要求整个请求落在一个子区，未按跨设备、最大读长、页或扇区拆分。
- 差距 #1103：SWS_MemAcc_00007、00024、00115、00116。单一 active_area 串行调度，未支持挂起恢复；锁按区域而非驱动共享，忙时拒绝而不等候。

### 服务与错误

- R24-11 §8.3.2.8 的锁请求受理后，GetJobInfo 返回本次锁定范围、对应子区的硬件与实例标识，物理地址按子区起点换算。释放后保留最近作业信息（§8.3.1.8）。锁不向下层提交数据作业，GetProcessedLength 从受理起保持 0（§8.3.1.7）。挂起期间 GetJobResult 仍返回上次完成结果（§8.3.1.4），授锁后为 MEMACC_OK，排队时取消为 MEMACC_CANCELED（§7.3.4.2）。见 `tests/c/test_memacc.c`。
- 已核对（MemAcc.c 的 memacc_prepare_cancel 空闲分支及各查询入口检查初始化、区域、输出指针）：SWS_MemAcc_00029–00031、00033–00042、00117、00124。
- 已核对（memacc_enqueue 共用范围、空指针、状态和区域检查，错误在退出 MEMACC_STATE 后报告）：SWS_MemAcc_00046、00048–00050、00052–00054、00056–00065。
- 已核对（HwSpecificService、RequestLock、ReleaseLock 及激活与停用入口的 DET 分支，MemAcc.h 错误码表）：SWS_MemAcc_00066–00068、00070–00073、00076、00077、00088、00090、00093、00099、10038。
- 已核对（MemAcc.h 声明及 MemAcc.c 同名入口的初始化、周期处理、取消、锁及通知接口，Det_ReportError 可选依赖）：SWS_MemAcc_10015、10017、10018、10029–10031、10035、10041。接口核对不覆盖下列间接驱动行为。
- 差距 #1103：SWS_MemAcc_00025、00085、00089、00111、00121–00123、10033、10034、10036、10037。Fls 适配和自有函数表未实现标准 Mem 全部调用模式与初始化链，激活忽略 HeaderAddress，停用只看 hw_issued。
- 差距 #1103：SWS_MemAcc_00028。活动作业的取消会请求下层取消，缺等待正常完成的证明。
- 差距 #1103：SWS_MemAcc_00027、10016。缺 GetVersionInfo 入口及其空指针检查。

### 类型

- 已核对（MemAcc_GeneralTypes.h 及 MemAcc.h 的 32 位地址与长度、区域和硬件标识、数据、配置、状态与作业分类）：SWS_MemAcc_00082、10000–10002、10004、10007、10009–10011。
- 差距 #1103：SWS_MemAcc_10012、10013、10039。GetMemoryInfo 用字节长度填 MaxOffset，规范为长度减一，且用 ReadPageSize 代替 MinReadSize。JobInfo 的 MemResult 返回合并结果而非底层 MemJobResult，JobResult 缺 MEMACC_MEM_SERVICE_NOT_AVAIL。Unity 核验所选接口行为，现有 MaxOffset 断言保留为实现现状。
- 已核对（MemAcc_MemApi.h 的驱动标量、结果、读写擦除与查询函数指针及 GeneralTypes 的锁通知）：SWS_MemAcc_10008、91001–91007、91010、91011、91013、91014、91016、91020、91021。
- 差距 #1103：SWS_MemAcc_10014、91000、91008、91009、91012、91018、91022。自有驱动表缺二进制头、标准配置、初始化与挂起恢复类型及服务不可用扩展返回值。
