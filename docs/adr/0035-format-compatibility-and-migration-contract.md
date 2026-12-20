# 0035. 稳定版前工程格式、交付契约、版本兼容与迁移策略

## 背景

[ADR 0011](archive/0011-no-backward-compatibility-before-stable.md) 在早期采用“稳定版前不承诺向后兼容、旧格式显式拒绝”，并约定在 `v1.0.0` 前确立正式兼容与迁移契约。随着 `.autra` 清单、双交付模式（`standalone-virtual-ecu` / `config-only`）、CLI 报告、`ODX-D` 导出与 `HostBatchV2`/`V3` 协议稳定，需统一盘点全部持久化与交付契约面，确立无损读取、显式迁移、拒绝诊断与变更门禁。

## 契约面盘点与当前基线版本

以下版本标识以当前代码为唯一事实来源：

| 契约面 | 载体 / 路径 | 当前版本 / 标识 | 兼容与拒绝边界 |
| --- | --- | --- | --- |
| 工程清单 | `<Name>.autra`、`workbench-project.json` | 写 `formatVersion: 2`，读 `1`（无 `layers`）与 `2`；`declaredRelease: "R24-11"`、`profileHint: "singlecore-ecu-v1"` / `"unrecognized"` | 目录打开优先唯一 `*.autra`，回退 `workbench-project.json`；v2 顶层未知字段留存 `extra`；`inputs`/`applicationInputs`/`layers` 严格 `deny_unknown_fields`；`delivery.mode` 缺省回退 `standalone-virtual-ecu` |
| 交付模式 | 清单 `delivery.mode`、`meta/integration.json` `deliveryMode` | `standalone-virtual-ecu`（默认）、`config-only` | 同目录切换刷新受控层并清理旧模式残留，保留 `app/`、`.git/`、IDE 与构建目录 |
| 组件契约 | `meta/contract.json`（及根 `contract.json`） | `format: "autosar-component-contract-v2"` | 记录 profile、源输入、规则与扩展定义身份、符号与声明归属 |
| 集成元数据 | `meta/integration.json` | `format: "autosar-ecu-integration-v4"`、`plan.formatVersion: 4` | 构建/复验校验 `format`、`plan.formatVersion` 与 `plan.profile`，不匹配拒绝 |
| GenData 清单 | `meta/gendata-manifest.json`（仅 `config-only`） | `format: "autosar-gendata-manifest-v1"` | 列出标准配置 `includeDirs`/`sources`/`headers`/`memmapHeaders`/`descriptions`/`templates` 与 SHA-256 |
| 显式交接包 | `meta/handoff.json` + `inputs/workbench-project.json` | `format: "autosar-workbench-handoff-v5"` | 先验校验 `format`、`target.json`（`autosar-build-target-v4`）、规则/扩展身份与 `inputSnapshots` SHA-256，仅导入新空目录 |
| 辅助交付元数据 | `target.json`、`meta/verification-inputs.json`、`.autra-build.json`、`catalog.json` | `autosar-build-target-v4`、`autosar-ecu-test-inputs-v2`、`formatVersion: 1`（`tool: "autra"`）、`formatVersion: 1`（`release: "R24-11"`） | 前两项仅 `standalone-virtual-ecu` 产出；`.autra-build.json` 保护受管构建缓存；`catalog.json` 校验成员 SHA-256 |
| 校验与检视报告 | `autra validate <project>` / 桌面报告、`autra inspect <project> --json`、ODX-D | `autra-validation-report-v1`（`formatVersion: 1`）、SARIF `2.1.0`、`autra-project-inspect-v1`（`formatVersion: 1`）、ISO 22901-1 `ODX 2.2.0` | HTML 自包含零外链；JSON/SARIF 携带 `autraVersion`、`ruleSetIdentity`、`definitionFingerprint` 与输入 SHA-256 |
| 主机仿真协议 | `ecu_host_batch` 标准输入/输出 | `HostBatchV2`、`HostBatchV3` | 须先 `PROTOCOL HostBatchV2|V3` → `PROTOCOL_OK`；含 CAN 通道目标发布 `READY HostBatchV3` 并兼容 V2 会话，新增 `COMM`、`BUS_OFF_HOLD`/`BUS_OFF_CLEAR` 与 `NM_STATE` |

## 决策与兼容规则

1. **`v0.x` 阶段（`v1.0.0` 前）**：
   - 无损只读兼容既有历史清单（`workbench-project.json`、`formatVersion: 1` 无 `layers`、缺省 `delivery.mode`）；不提供静默自动升级器，也不承诺跨主版本旧交接包复验。
   - 用户 R24-11 `.arxml` 原字节始终是长期权威配置（[ADR 0003](0003-original-bytes-and-single-validated-plan.md)），任何版本均可重新导入新建工程。
2. **`v1.0.0+` 稳定版演进**：
   - 次版本与补丁（`v1.x.y`）仅允许加性兼容演进：新增字段可选且具兼容默认值，顶层未知字段经 `ProjectManifest.extra` 原样保留。
   - 破坏性结构、语义或协议变更必须递增 `formatVersion` 或 `*-vN` 标识，禁止原地复用旧标识改语义；废弃受支持旧格式前须至少提前一个次版本在 `CHANGELOG.md` 与迁移指南公布退出路径。
3. **显式迁移与保护边界（绝不静默覆写）**：
   - 打开 `formatVersion: 1` 或 `workbench-project.json` 仅在内存按当前结构解释，磁盘原文件字节 100% 不变。
   - 显式升级为 `<Name>.autra`（`formatVersion: 2`）走两条安全路径：工作台「另存为工程」（`preview_save_as_project` 预览确认后原子写入新空目录，原目录完整保留），或编辑后经红绿 Diff 预览与 `PreparedSave`（原文摘要校验、暂存、备份与回滚）提交；分层基座升级走 `BaseUpgradePreview` 显式冲突决议。
   - 交付刷新与 `standalone-virtual-ecu` ↔ `config-only` 同目录切换须先验校验目录归属锚点（缺清单以 `backend.generation.output_inventory_missing` 拒绝），旧受控层移入 `.autosar-config-backup-layers-*`（收敛保留最近 1 份，失败回滚），绝不触碰用户 `app/`、`.git/`、IDE 或外部构建目录。
4. **不支持版本与非法输入的显式拒绝**：
   - 所有拒绝发生在写盘前，保证原文件零改动，并返回 `core/src/messages.json` 结构化错误键与双语引导：
     - 过旧（`formatVersion: 0`）、未来（`formatVersion: 3`/`99`）、未识别 `schemaVersion` 或 `formatVersion: 1` 带 `layers` → `backend.arxml.project.format_version_unsupported`（含 `version` 参数，提示升级或重建导入 ARXML）；
     - JSON 语法错、`inputs`/`applicationInputs`/`layers` 未知字段或非法 `delivery.mode` → `backend.arxml.project.manifest_schema_invalid`（含 `detail`）；
     - 不支持 `profileHint` → `backend.arxml.project.profile_unsupported`；不支持 `declaredRelease` 或空输入 → `backend.arxml.project.manifest_release_or_inputs_invalid`；多 `.autra` 歧义 → `backend.arxml.project.multiple_autra_manifests`；
     - 不支持 `meta/handoff.json` 格式 → `backend.project.handoff_format_unsupported`（期望 `autosar-workbench-handoff-v5`）；缺显式交接清单 → `backend.delivery.explicit_handoff_required`；目标/档案/规则不兼容 → `backend.delivery.native_identity_unsupported`；`meta/integration.json` 版本错 → `backend.integration.handoff.integration_format_unsupported`；扩展目录版本错 → `backend.definitions.extension.catalog_header_requirements`。
5. **公开契约破坏性变更流程与门禁**：
   - 变更必须同时完成：（1）新增或修订 ADR；（2）在 `CHANGELOG.md` 的 `### Breaking` 记录影响方与处置；（3）在 `core/tests/fixtures/format-compat/` 与 `core/tests/it/format_compat.rs` 留存历史夹具与显式拒绝测试（验证错误键与原文件字节零改动）；（4）同步更新[目标、工具链与交付](../architecture/targets-and-delivery.md)与[升级与迁移指南](../development/migration-and-compatibility.md)，通过 `cargo test --workspace`、`just lint` 与 `just quality`。

## 后果

- 演进并取代 [ADR 0011](archive/0011-no-backward-compatibility-before-stable.md) 的过渡规则，修订 [ADR 0016](0016-generated-project-layout-by-ownership.md) 与 [ADR 0034](0034-engineering-simplification-and-fast-ci.md) 的交付契约治理部分。
- 跨版本打开工程与交接包获得确定性保障：兼容版本无损只读加载，不兼容版本写前明确报错并引导升级或导入原始 ARXML，杜绝静默损坏。

## 状态

已接受，实施中。
