# Dem

本篇属于[标准与规范基线](README.md)。依据为 [AUTOSAR CP R24-11 Diagnostic Event Manager，文档 19](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_DiagnosticEventManager.pdf)。官方 PDF SHA-256 为 `c482ae6398c454029efd7e5474d3713938b2761dd70c98696ce3c501e9eeef98`。

## 所选配置

预编译 UDS 主存储，单个 Dcm 客户端、每个 DTC 一个监测事件，事件可仅用于监测。生成器解析 ECUC 全路径引用，生成 C99 静态表、计数阈值和 NvM 永久块。每个事件占两字节，保存 pendingDTC、confirmedDTC、testFailedSinceLastClear、testNotCompletedSinceLastClear 以及确认周期数。ROM 默认值为零，解码后恢复初始未完成状态。NvM 已有镜像布局身份同时覆盖 Dem 块号、事件与 DTC 对应关系、确认阈值。

| 范围 | R24-11 条款处置 |
| --- | --- |
| 初始化、关闭和调度 | 已核对（`Dem_PreInit`、`Dem_Init`、`Dem_Shutdown`、`Dem_MainFunction` 的公开接口与调用阶段）：SWS_Dem_00179、SWS_Dem_00181、SWS_Dem_00182、SWS_Dem_00266。 |
| 报告与读状态 | 已核对（`Dem_SetEventStatus`、`Dem_GetEventUdsStatus`，通过可配置计数的典型状态变化）：SWS_Dem_00183、SWS_Dem_91008。 |
| 周期与独立使能条件 | 已核对（`Dem_RestartOperationCycle`、`Dem_SetEnableCondition`；同时提供本项目约定的显式周期启停入口）：SWS_Dem_00194、SWS_Dem_00201。 |
| 按状态读取 DTC | 已核对（`Dem_SetDTCFilter`、`Dem_GetNumberOfFilteredDTC`、`Dem_GetNextFilteredDTC`、`Dem_GetDTCStatusAvailabilityMask`，主存储状态掩码剖面）：SWS_Dem_00208、SWS_Dem_00214、SWS_Dem_00215、SWS_Dem_00213。 |
| 选择、清除和存储控制 | 已核对（`Dem_SelectDTC`、`Dem_ClearDTC`、`Dem_DisableDTCSetting`、`Dem_EnableDTCSetting`，单客户端主存储）：SWS_Dem_91016、SWS_Dem_00665、SWS_Dem_00242、SWS_Dem_00243。 |
| 开发错误 | 已核对（`Det_ReportError`：未初始化、错误数据、空指针、未配置客户端或格式）：SWS_Dem_00173。 |
| 模块段和版本 | 模块 54，实例 0。独立 `Dem_Version.h`、`Dem_MemMap.h`，按 SWS_BSW_00036 校验导入的主次版本。所有状态由 `DEM_STATE` 保护，释放后调用 Det、NvM 或镜像提交。 |

`IMMEDIATE_AT_FIRST_OCCURRENCE` 在首次确认后调度 `NvM_WriteBlock`，作业成功后原子提交 host-emulated-nv-store 镜像。`DURING_SHUTDOWN` 在优雅关机阶段由 `Dem_Shutdown` 将状态写入永久 RAM，再由 `NvM_WriteAll` 统一提交。调度中即时写入只包含已获即时存储资格的状态和清除操作，延迟存储事件的变化留在 RAM 中。清除调用返回 `DEM_PENDING`，待同一 NvM 路径确认已提交后返回 `E_OK` 或 `DEM_CLEAR_MEMORY_ERROR`。

```mermaid
flowchart LR
    App["应用监测、周期与使能条件"] --> Rte["RTE C/S"] --> Dem["Dem 状态"]
    Dcm["Dcm 客户端"] -->|查询、清除| Dem
    Dem -->|首次确认或清除| Write["NvM_WriteBlock"]
    Stop["优雅关机，Rte_Stop 已完成"] --> Shutdown["Dem_Shutdown"] --> All["NvM_WriteAll"]
    Write --> Fee["Fee"]
    All --> Fee --> Store["主机持久镜像"]
    Store -->|启动恢复| Read["NvM_ReadAll"] --> Init["Dem_Init"]
```

## 显式省略

本阶段限定主存储、UDS 24 位 DTC、状态掩码、单 DTC 或全部 DTC 选择。省略 OBD、J1939、事件组合、老化和位移、冻结帧、扩展记录、严重度及故障检测计数过滤、事件数据回调、镜像和用户自定义事件存储区、永久 OBD 存储、真实 Flash 驱动和完整后构建变体。Dcm 通过标准 Dem_Dcm 接口接入 `0x19`、`0x14` 和 `0x85`。主机持久状态不作为 MCU Flash 合规证据。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/include/Dem_Version.h` 中 `DEM_AR_RELEASE_REVISION_VERSION`、`DEM_SW_MAJOR_VERSION`、`DEM_SW_MINOR_VERSION`、`DEM_SW_PATCH_VERSION` | 公开发布固定版本身份，依据 SWS_BSW_00059／00256。 | 维护者 原用户决定，ADR 0023 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/include/Dem_MemMap.h` 中 `@file` | SWS_MemMap_00003／00011 要求逐次处理同一头的 START／STOP，拒绝未知请求、嵌套和错配。 | 维护者 原用户决定，ADR 0023 |
