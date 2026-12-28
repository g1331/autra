# 架构

本目录记录 Autra（车控基础软件与虚拟 ECU 工作台）的现行架构与所有权不变量；决定理由见 [ADR](../adr/)，标准义务与处置见 [docs/standards/](../standards/README.md)，运行时细节见 [runtime/README.md](../../runtime/README.md) 与 [runtime/os/README.md](../../runtime/os/README.md)。

## 索引与职责

| 文档 | 内容 |
| --- | --- |
| [状态与所有权不变量](invariants.md) | 配置权威、计划/生成、应用源码、交付与工作台状态 18 条不变量 |
| [运行时架构](runtime.md) | 接口分离、调度与时间模型、模块状态所有权、独占区与主机终止/重启边界 |
| [目标、工具链与交付](targets-and-delivery.md) | 主机目标、格式版本表、离线 CMake 交付与 `HostBatchV2/V3` 协议 |
| [主线收敛与新基线](mainline.md) | 单一生成主线、Emitter 规则、仓库/交付目录布局与 CI 门禁 |
| [产品与技术路线](roadmap.md) | `v0.1.0`–`v1.0.0` 里程碑与演进边界 |

```mermaid
flowchart LR
  ARXML[ARXML 原字节与清单] --> WS[Workspace: 派生图与原子编辑]
  RULES[内置规则与扩展定义] --> WS
  WS --> PLAN[私有不可变 ValidatedIntegrationPlan]
  PLAN --> EMIT[模块 Emitter]
  LIVE[用户 live 源码] --> SNAP[应用快照]
  ASSETS[core-assets 运行时与内核] --> PREP[按目录所有权交付包]
  EMIT --> PREP
  SNAP --> PREP
  PREP --> CMAKE[CMake + Ninja + CTest / HostBatch]
```

## 已知差距与未验证范围

- 单树 Cppcheck `--addon=misra --inline-suppr` 零未豁免告警不等同于 221 项完整人工符合性评估（[ADR 0008](../adr/0008-misra-baseline-and-no-deviation.md)）。
- 各模块 R24-11 SWS 全文审计未全部完结，详见 [标准基线](../standards/README.md)。
- 已支持 Application SWC 同类型多实例、嵌套组合与唯一同向委派链，仍受单核、单分区及任务上下文约束；异步 C/S、跨核和范围外输入在生成前拒绝（见[多组件剖面](../standards/multi-component-profile.md)）。
- CanTp / Dcm 已支持按配置使用 Classical CAN 或 CAN FD N-PDU；主机传输证据不代表物理 MCU、硬实时、功能安全或完整 ISO 符合性。

## ADR 索引

### 现行有效（`docs/adr/`）

| 编号 | 决定 |
| --- | --- |
| [0001](../adr/0001-planning-in-github-issues-and-docs.md) | 规划与跟踪从 BMad 迁至 GitHub Issues 与 `docs/` |
| [0002](../adr/0002-fixed-standard-baseline-r24-11.md) | 固定标准基线 CP／FO R24-11 与 C99 |
| [0003](../adr/0003-original-bytes-and-single-validated-plan.md) | ARXML 原字节权威与唯一私有验证计划 |
| [0004](../adr/0004-freertos-kernel-with-own-os-semantics.md) | OS 采用固定 FreeRTOS 内核＋自有 AUTOSAR OS 语义（SC1） |
| [0005](../adr/0005-controlled-host-targets.md) | 受控主机目标 Windows／Linux 与证据边界 |
| [0006](../adr/0006-builtin-rules-without-official-archives.md) | 内置规则与产品模块定义，日常不需官方档案 |
| [0007](../adr/0007-live-and-sealed-application-source.md) | 用户应用源 live／sealed 所有权 |
| [0008](../adr/0008-misra-baseline-and-no-deviation.md) | MISRA C:2012 修订基线与偏离审批边界 |
| [0009](../adr/0009-standard-private-and-host-interface-separation.md) | 标准公共面、模块私有状态与主机适配分离 |
| [0010](../adr/0010-single-generation-mainline.md) | 单一生成主线 |
| [0014](../adr/0014-emitter-rules.md) | Emitter 单生成方、不回读与不 panic 规则 |
| [0015](../adr/0015-repository-code-organization.md) | 仓库代码组织与去编号命名 |
| [0016](../adr/0016-generated-project-layout-by-ownership.md) | 生成工程按所有权布局与 CMake 构建 |
| [0017](../adr/0017-requirement-disposition-in-tests-and-standards.md) | 在测试中记录条款处置并离线核算 |
| [0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md) | 独占区按模块划分，持区不调用其他模块 |
| [0021](../adr/0021-incomplete-configuration-editing.md) | 自动补齐必需结构并允许保存不完整配置 |
| [0022](../adr/0022-reference-ecu-before-mcu.md) | 先扩大主机工程能力，再接入真实 MCU |
| [0023](../adr/0023-autosar-required-conflict-disposition.md) | AUTOSAR 必需契约冲突的有界处置 |
| [0025](../adr/0025-misra-layered-scope.md) | MISRA 适用分层、类别偏离与 R15.5 GRP |
| [0030](../adr/0030-host-simulation-layer-outside-misra-scope.md) | 主机仿真层移出 MISRA 合规范围 |
| [0034](../adr/0034-engineering-simplification-and-fast-ci.md) | 工程提效、高速 CI、CMake 交付与单树 MISRA 基线 |
| [0035](../adr/0035-format-compatibility-and-migration-contract.md) | 稳定版前工程格式、交付契约、版本兼容与迁移策略 |
| [0036](../adr/0036-rte-task-dispatch-and-local-queues.md) | 单核应用任务映射、本地队列与受约束同步服务分派 |
| [0037](../adr/0037-rte-multiple-instantiation.md) | Application SWC 多实例与只读实例句柄 ABI |
| [0038](../adr/0038-rte-delegation.md) | 嵌套组合、委派展平与原子实例边界 |

### 已归档（`docs/adr/archive/`）

| 编号 | 归档原因 |
| --- | --- |
| [0011](../adr/archive/0011-no-backward-compatibility-before-stable.md) / [0012](../adr/archive/0012-remove-external-xsd-mod-mode.md) / [0013](../adr/archive/0013-remove-frame-signal-host-chain.md) | 历史移除记录与兼容策略，已实施 |
| [0019](../adr/archive/0019-workbench-interactive-primitives.md) / [0020](../adr/archive/0020-module-container-editing-model.md) / [0028](../adr/archive/0028-r11-communication-contract.md) / [0029](../adr/archive/0029-project-variant-contract.md) | 已吸收进现行代码与架构文档的阶段施工单 |
| [0024](../adr/archive/0024-bounded-linux-platform-retention.md) / [0026](../adr/archive/0026-project-source-acceptance-preserves-raw-analysis.md) / [0027](../adr/archive/0027-misra-compliance-track.md) / [0031](../adr/archive/0031-intermittent-failure-exit-policy.md) / [0032](../adr/archive/0032-pr-checks-and-master-validation.md) / [0033](../adr/archive/0033-c-diagnostic-fingerprints.md) | 已被 0030 / 0034 取代或历史出口记录 |
