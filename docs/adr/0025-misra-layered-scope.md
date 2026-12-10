# 0025. MISRA 适用分层与类别偏离

## 背景

逐处重复记录同模式构造（如每个 `<Mip>_MemMap.h` 包含与工具链/SDK 头文件定义）造成大量机械文档膨胀，且固定 `R15.5` 单出口与 BSW 早返回防护代码冲突。依据 `MISRA Compliance:2020` §4.2 / §5.1 / §6，项目确立分层责任与类别偏离规则。

## 决策与不变量

### 1. 四层适用范围（主机仿真层由 [ADR 0030](0030-host-simulation-layer-outside-misra-scope.md) 移出）

| 层 | 范围与代码 | 处置 |
| --- | --- | --- |
| 自有目标代码 | BSW、MCAL、OS 核心、生成 C 与项目内核功能补丁 | 221 项评估 + `R15.5` GRP；偏离限 [ADR 0023](0023-autosar-required-conflict-disposition.md) 必需冲突与 MemMap 类别 |
| 主机仿真层 | `runtime/host/`、`runtime/ecu/`、`runtime/os/src/host/`（未编入目标） | 按 [ADR 0030](0030-host-simulation-layer-outside-misra-scope.md) 移出 MISRA 范围，原主机类别记录转历史 |
| 工具链 / SDK | glibc、libgcc、Windows SDK/CRT 原头 | 采用代码：保留原头不修改分叉，由供应方负责；自有调用闭包仍须评估 |
| 固定 FreeRTOS 内核 | 上游 V11.3.1 原件 | 采用代码：引用上游说明，不改原件；项目补丁按所属 hunk 分别归类 |

### 2. 类别记录

- **类别偏离共用依据**：[MemMap R20.1／R20.5](../standards/memmap/README.md#memmap-类别偏离) 等同模式实例在模块标准篇用稳定标题登记共用理由、模式与风险控制，源码内保留简短技术注释，不逐处重写必要性；Mandatory 仍禁止偏离。
- **单树门禁化衔接**：旧 `checker-obligations` 批处理摘要模式已由 [ADR 0034](0034-engineering-simplification-and-fast-ci.md) 改为单树 `cppcheck --addon=misra --inline-suppr` 零告警与行内 `cppcheck-suppress` 机制。

## GRP：指南重分类计划

`R15.5`（单出口，原 Advisory）对自有目标代码重分类为 **Disapplied**，允许参数校验与错误路径就近早返回（仍须保证资源清理与输出安全）；其余 220 项维持固定基线类别。

## 否决与后果

- 否决修改或分叉 SDK/内核原件来迎合扫描，以及为同模式 MemMap/SDK 实例维护冗余逐行审批台账。

## 状态

已接受（2026-10-27）；主机仿真层部分由 [ADR 0030](0030-host-simulation-layer-outside-misra-scope.md) 修订，门禁形态由 [ADR 0034](0034-engineering-simplification-and-fast-ci.md) 修订。
