# 架构

本目录描述 Autra（车控基础软件与虚拟 ECU 工作台）的**当前**架构、仍然有效的所有权与状态不变量，以及规划或正在实施的方向。标注“目标”的内容尚未在 `master` 落地，不能当作现有能力；其余段落描述当前代码。重大决定的背景与取舍见 [ADR](../adr/)，各篇只给出结论并链接。

运行时细节、命令和标准条款不在本目录重复：

- 运行时与主机执行边界：[runtime/README.md](../../runtime/README.md)、[runtime/os/README.md](../../runtime/os/README.md)
- 标准输入计划的实现说明：[core/src/integration/README.md](../../core/src/integration/README.md)
- 标准基线、官方资料位置与模块义务索引：[standards/](../standards/README.md)
- 测试入口与前置条件：[development/testing/](../development/testing/README.md)；环境：[development/environment.md](../development/environment.md)
- 资产摘要、许可与发布：[assets.md](../development/assets.md)、[licensing.md](../development/licensing.md)、[releasing.md](../development/releasing.md)


## 文档索引

| 篇 | 内容 |
| --- | --- |
| [状态与所有权不变量](invariants.md) | 配置与身份、计划与生成、应用源码与交付、工作台状态 |
| [运行时架构](runtime.md) | 分层与接口分离、调度与执行所有者（含批次协议）、模块状态所有权、当前支持剖面 |
| [目标、工具链与交付](targets-and-delivery.md) | 受控主机目标与工具链边界、交付包与离线接收 |
| [主线收敛与新基线](mainline.md) | 单一生成主线、兼容策略、已删除的平行实现、Emitter 规则、仓库组织、生成工程布局、CI 门禁 |

## 系统组成

| 位置 | 职责 | 不负责 |
| --- | --- | --- |
| `core/` | Rust 核心：ARXML 解析与源安全、对象／引用图、内置规则与模块定义、跨模块校验、私有验证计划、C 生成、交付与交接、受管外部进程 | 界面状态；用户算法 |
| `runtime/mcal/` | Can 与 Fls 驱动、接口与段映射，交付至 `mcal/` | 上层 BSW、主机适配 |
| `core-assets/` | 构建期扫描并嵌入运行时资产，核验固定 FreeRTOS 源码 | 业务语义 |
| `src-tauri/` | 桌面后端：`AppState`／`Session`／`Operation`、IPC、设置、受管长任务 | 配置语义（只调用核心） |
| `ui/` | React 工作台：唯一 `useWorkbench` reducer、菜单／树／文档／检查器、预览与确认 | 业务身份、校验结论、配置副本 |
| `runtime/` | 随生成工程交付的 C99 运行时：自有 BSW、OS 语义层与 FreeRTOS backend、ECU 执行适配、主机适配与模板 | 配置解析；在构建时取浮动依赖 |
| `third_party/freertos/` | 固定 FreeRTOS 内核源码、来源摘要与 MIT 许可 | 汽车 OS 语义 |
| `tools/python/src/` | `autosar_tooling`（质量检查、MISRA C 分析、进程监督与开发 CLI） | 产品配置语义 |
| `tests/` | Python 普通／进程／原生测试与桌面测试 | — |
| `scripts/` | 官方资料收集与核验 | 产品运行依赖 |

部署形态是本地 Windows／Linux 桌面应用加离线 ECU 工程，没有云服务、账号、遥测或常驻代理。

## 数据流

```mermaid
flowchart LR
  ARXML[ARXML 原字节与工程 manifest] --> WS[Workspace：源文档、派生索引、原子变化]
  RULES[内置规则与产品模块定义] --> WS
  EXT[明确接纳的扩展定义] --> WS
  WS --> PLAN[私有不可变验证计划]
  PLAN --> EMIT[按模块的 emitter：类型、组件契约、RTE、SchM、OS、BSW 配置、构建清单]
  LIVE[用户 live 应用源] --> SNAP[应用快照]
  ASSETS[受信 runtime 资产与固定内核] --> PREP
  EMIT --> PREP[prepared 工程：预览、staging、所有权台账]
  SNAP --> PREP
  PREP --> PKG[目录所有权交付包：保留用户 app/]
  PKG --> CMAKE[标准 CMakeLists.txt + Ninja 构建]
  CMAKE --> VERIFY[CTest 与 HostBatchV2 验证：协议、调度与恢复]
```

| 阶段 | 唯一输入 → 输出 | 失败行为 |
| --- | --- | --- |
| 打开／编辑 | 源文件原字节 → Workspace（saved／current 字节、派生对象图、定义索引） | source-safety 失败拒绝打开；无法安全解释的内容只读，原字节保留 |
| 校验 | Workspace＋`RuleSetIdentity`＋`definitionFingerprint` → 分范围诊断 | 未覆盖为 `unsupported`，未执行为 `not_run`，不藏为通过 |
| 计划 | 已校验输入＋目标 → 私有 `ValidatedIntegrationPlan` | 全有或全无；失败不产生输出、不改变会话 |
| 生成 | 计划 → 源码工件（不运行编译器、不读官方档案） | 缺生产者／消费者、符号碰撞、调度矛盾在生成前拒绝，不落半套工程 |
| 准备与交付 | 预览字节＋应用快照＋受信资产 → 按目录所有权分层的离线工程（保留用户 `app/`） | 拒绝无关目录与符号链接；确认身份过期拒绝 |
| 构建／验证 | 交付工程＋`PATH` 自动发现工具链（`CMake + Ninja + CTest`） → 程序与行为证据 | 工具不可用、源内构建、目标不符或链接逃逸拒绝；未运行与失败分开 |

## 参考工程扩展与演进

按 [ADR 0022](../adr/0022-reference-ecu-before-mcu.md)，先完成主机功能与仿真演进，再按条件接入真实 MCU（详见[产品与技术路线](roadmap.md)）。已定义的配置、OS／RTE、驱动软件接口、存储／外设模型、故障恢复和工程工具在前序交付，目标阶段只做具体寄存器／向量／地址／引脚绑定与硬件取证。输入适配、基座／覆盖／变体进入同一校验／计划／生成链；仿真接缝不另建生成主线或 OS 调度所有者。

R11 通信基线（[ADR 0028](../adr/0028-r11-communication-contract.md)）已在当前 `master` 落地：涵盖多通道 CAN、11／29 位混合 ID、Classical 与 CAN FD 数据通路（最高 64 字节填充）、8／16／32 位 Intel／Motorola 信号布局、跨通道直通 I-PDU 网关及 `HostBatchV2` 协议。实现边界分别见[运行时架构](runtime.md#当前支持剖面与边界)和[交付架构](targets-and-delivery.md#hostbatch-v2-记录与包身份)。

多项目配置语义（[ADR 0029](../adr/0029-project-variant-contract.md)：基座引用、项目覆盖、功能变体与语义差异）与工作台内交互式虚拟 ECU 测试台（[#65](https://github.com/g1331/autra/issues/65)）已在 `v0.1.0` 落地；后续按[五阶段路线图](roadmap.md)依次推进实用级 UDS 诊断（`Dcm` / `Dem`）、掉电持久存储（`NvM` / `Fee`）、完整网络管理（`CanSM` / `CanNm` / `EcuM`）与桌面可视化仿真台架。

## 已知差距与未验证范围

- 生成 C 与范围内部件在 PR CI 已实现单树 Cppcheck 2.21.0 `--addon=misra --inline-suppr` 0 未豁免告警（[ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)），但单树静态检查不等同于 221 项 MISRA 完整人工评估或官方认证级符合性宣称（[ADR 0008](../adr/0008-misra-baseline-and-no-deviation.md)）。
- 各模块对 R24-11 SWS／ECUC／BSW General 的逐条全文审计未完成；已核定条款见[标准基线](../standards/README.md)。
- 完整 Nm／CanNm／CanSM、Dem／NvM／Fee、同类型多实例、嵌套组合／delegation、不同周期／offset、队列／mode／异步 C/S 与 CAN FD 诊断尚未支持，未支持输入在生成前拒绝（多通道 CAN、11／29 位混合 ID 与 Classical／CAN FD 数据通路已支持）。
- 桌面端与主机验证当前聚焦 Windows 与 Linux 双平台，暂不支持 macOS；MCU、硬实时、真实 ISR／段放置、功能安全与官方认证均未验证，不由主机结果推定。
- 工作台内交互式虚拟 ECU 测试台（[#65](https://github.com/g1331/autra/issues/65)）已基于主线交付；场景录制重放、故障注入、信号波形与任务时间线等进阶可视化仿真台架能力规划在 `v0.3.0` 演进。

## ADR 索引

### 现行有效

| 编号 | 决定 | 状态 |
| --- | --- | --- |
| [0001](../adr/0001-planning-in-github-issues-and-docs.md) | 规划与任务跟踪从 BMad 迁到 GitHub Issues 与 `docs/` | 已接受 |
| [0002](../adr/0002-fixed-standard-baseline-r24-11.md) | 固定标准基线 CP／FO R24-11 与 C99 | 已接受 |
| [0003](../adr/0003-original-bytes-and-single-validated-plan.md) | ARXML 原字节为配置权威，唯一私有验证计划 | 已接受 |
| [0004](../adr/0004-freertos-kernel-with-own-os-semantics.md) | OS：固定 FreeRTOS 内核＋自有 AUTOSAR OS 语义（SC1） | 已接受 |
| [0005](../adr/0005-controlled-host-targets.md) | 受控主机目标 Windows／Linux 与证据边界 | 已接受 |
| [0006](../adr/0006-builtin-rules-without-official-archives.md) | 内置规则与产品模块定义，日常使用不需官方档案 | 已接受 |
| [0007](../adr/0007-live-and-sealed-application-source.md) | 用户应用源 live／sealed 所有权 | 已接受 |
| [0008](../adr/0008-misra-baseline-and-no-deviation.md) | MISRA C:2012 修订基线与偏离审批 | 已接受，批准限制部分由 0023 承接 |
| [0009](../adr/0009-standard-private-and-host-interface-separation.md) | 标准公共面、模块私有状态与主机适配分离 | 已接受 |
| [0010](../adr/0010-single-generation-mainline.md) | 单一生成主线 | 已接受，实施中 |
| [0011](../adr/0011-no-backward-compatibility-before-stable.md) | 稳定版本前不保留向后兼容 | 已接受，实施中 |
| [0012](../adr/0012-remove-external-xsd-mod-mode.md) | 删除外部 XSD／MOD 校验模式，XSD 只作测试对照 | 已接受，已实施 |
| [0013](../adr/0013-remove-frame-signal-host-chain.md) | 删除帧／信号 host 链路与“主机运行”页 | 已接受，已实施 |
| [0014](../adr/0014-emitter-rules.md) | Emitter 规则 | 已接受，实施中 |
| [0015](../adr/0015-repository-code-organization.md) | 仓库代码组织 | 已接受，实施中 |
| [0016](../adr/0016-generated-project-layout-by-ownership.md) | 生成工程按所有权布局并提供 CMake | 已接受，已实施 |
| [0017](../adr/0017-requirement-disposition-in-tests-and-standards.md) | 条款处置写在测试与标准基线文档，核算结果现算 | 已接受，已实施 |
| [0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md) | 独占区按模块划分，持区期间不调用其他模块 | 已接受 |
| [0019](../adr/0019-workbench-interactive-primitives.md) | 工作台交互组件采用 Radix Primitives，外观由自有 token 决定 | 已接受，实施中 |
| [0020](../adr/0020-module-container-editing-model.md) | 配置编辑采用“模块 → 容器”树、容器参数视图与单字段直接应用 | 已接受 |
| [0021](../adr/0021-incomplete-configuration-editing.md) | 自动补齐必需结构，允许不完整配置应用与保存 | 已接受 |
| [0022](../adr/0022-reference-ecu-before-mcu.md) | 先扩大主机工程能力，再接入真实 MCU | 已接受，能力扩展待实施 |
| [0023](../adr/0023-autosar-required-conflict-disposition.md) | AUTOSAR 必需契约冲突的有界处置 | 已有决定补记，具体裁决待逐项执行 |
| [0025](../adr/0025-misra-layered-scope.md) | MISRA 适用分层与类别偏离 | 已被 0030、0034 修订 |
| [0028](../adr/0028-r11-communication-contract.md) | R11 通信身份、FD 剖面与主机记录契约 | 已接受 |
| [0029](../adr/0029-project-variant-contract.md) | 工程基座、项目覆盖、功能变体与语义差异契约 | 已接受 |
| [0030](../adr/0030-host-simulation-layer-outside-misra-scope.md) | 主机仿真层移出 MISRA 合规范围 | 已接受 |
| [0031](../adr/0031-intermittent-failure-exit-policy.md) | 无法复现的间歇失败离开阶段出口清单的条件 | 已接受 |
| [0034](../adr/0034-engineering-simplification-and-fast-ci.md) | 工程提效、高速 CI、CMake 交付与单树 MISRA 基线 | 已接受，已实施 |

### 已归档（`docs/adr/archive/`）

| 编号 | 决定 | 归档原因 |
| --- | --- | --- |
| [0024](../adr/archive/0024-bounded-linux-platform-retention.md) | 受控 Linux 三处标准头违反的有界平台保留 | 已由 0030 转为历史记录 |
| [0026](../adr/archive/0026-project-source-acceptance-preserves-raw-analysis.md) | 项目源码验收与原始分析分离 | 已被 0034 取代 |
| [0027](../adr/archive/0027-misra-compliance-track.md) | MISRA 合规线与不回退门 | 已被 0034 取代 |
| [0032](../adr/archive/0032-pr-checks-and-master-validation.md) | PR 必需检查与 master 合并后验证 | 已被 0034 取代 |
| [0033](../adr/archive/0033-c-diagnostic-fingerprints.md) | C 诊断指纹与处置登记 | 已被 0034 取代 |
