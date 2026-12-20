# 工程升级、格式兼容与迁移指南

本指南面向 Autra 工程与交付包使用者，说明跨版本升级前的备份检查、旧工程清单的无损兼容方式、遇到不兼容版本拒绝提示时的排查步骤，以及 `standalone-virtual-ecu` 与 `config-only`（纯 `GenData`）双向交付切换的保护边界。底层架构与公开契约治理规则见 [ADR 0035](../adr/0035-format-compatibility-and-migration-contract.md) 与[目标、工具链与交付](../architecture/targets-and-delivery.md)。

> **核心原则**：Autra 始终把您的 R24-11 `.arxml` 源文件原字节作为唯一配置权威，**绝不在打开工程或遇到不兼容格式时静默修改或覆写磁盘原文件**。

## 1. 升级前备份与检查清单

Cargo 包名和发行压缩包前缀均为 `autra-cli`，解压后的可执行文件为 `autra`（Windows 上为 `autra.exe`）。升级桌面端或 CLI 前，建议按以下顺序备份并记录基线。

1. **备份工程源码目录**
   - 若工程已纳入 Git 管理，确认 `git status` 为干净状态并打好 tag 或提交检查点。
   - 若未纳入 Git，直接完整复制工程根目录（包含 `<Name>.autra` 或 `workbench-project.json`、全部 `.arxml` 文件、`application/` 下的用户 C 源码以及 `.gitignore`）到独立备份位置。
2. **记录升级前的工程指纹与校验基线**（可选，推荐用于团队交接或 CI 回归）
   - 使用当前版本的 `autra` 导出工程检视摘要与校验报告。将下例中的工程路径换成实际路径，在备份目录中执行。
     ```sh
     project="/path/to/project.autra"
     autra inspect "$project" --json > pre-upgrade-inspect.json
     autra validate "$project" --format json --report "$PWD/pre-upgrade-validation.json"
     ```
   - 保留输出中的 `inputFingerprint`、`ruleSetIdentity`、`definitionFingerprint` 与诊断汇总，升级后重新运行同一命令即可核对变更范围。
3. **核对交付与构建目录边界**
   - 检查清单中的 `delivery.outputDir` 与 `delivery.buildDir`（若有配置），确认二者互不包含且不与工程源码根目录或 `application/`、`layers` 源子目录重叠。

## 2. 兼容旧工程清单（`workbench-project.json` / `formatVersion: 1` / 缺省 `delivery.mode`）

当前版本新建工程默认写入 `<Name>.autra`（`formatVersion: 2`）与 `.gitignore`，并同时提供对历史工程的无损读取支持：

| 历史形态 | 打开与读取行为 | 磁盘原文件是否改写 |
| --- | --- | --- |
| `workbench-project.json` 文件名 | 直接打开该文件或打开工程根目录均可正常识别；若目录同时存在唯一 `*.autra` 与 `workbench-project.json`，目录打开优先使用 `*.autra` | 否（只读打开） |
| `formatVersion: 1`（无 `layers` 字段的平面工程） | 打开时在内存中按 v2 语义加载，完整保留原有 `inputs`、`applicationInputs` 与 `acceptedExtensionDefinitions` | 否（打开、检视、校验、规划均不修改磁盘字节） |
| 缺省 `delivery` 或缺省 `delivery.mode` | 自动回退为默认交付模式 `standalone-virtual-ecu`；若设置了 `outputDir`/`buildDir` 则原样保留 | 否 |
| `formatVersion: 2` 包含更新次版本添加的顶层可选字段 | 通过 `ProjectManifest.extra` 原样保留，打开不拒绝，后续保存或初始化应用重写清单时不丢弃 | 仅在用户显式保存时写回，且保留未知顶层字段 |

### 如何显式升级为当前 `<Name>.autra` 格式

Autra **不提供静默原地改写的自动升级命令**。若希望将历史 `workbench-project.json`（`formatVersion: 1`）显式更新为当前 `<Name>.autra`（`formatVersion: 2`），请选用以下两种受保护路径之一：

1. **另存为新工程（推荐，原目录零改动）**：
   - 在桌面工作台打开旧工程，执行 **文件 → 另存为工程**，选择一个新的空目录。
   - 确认预览内容后，Autra 以原子方式在新目录生成 `<Name>.autra`（`formatVersion: 2`）、`.gitignore` 以及全部源成员副本；原工程目录保持完全不变，天然充当备份。
2. **编辑后经差异预览提交**：
   - 在桌面工作台完成常规配置编辑后，使用 **预览保存** 核对红绿 Git Diff 与业务语义摘要，确认后再提交。
   - 写入过程经 `PreparedSave`（原文摘要核对、`create_new` 暂存、备份与失败回滚）提交；若检测到外部修改，旧预览立即失效并拒绝覆写。
3. **分层工程基座升级**：
   - 分层工程（含 `layers`）升级上游基座时，通过工作台基座升级预览（`BaseUpgradePreview`）逐项核对冲突并显式选择保留项目层、采用基座或自定义操作，不静默覆盖已有项目层修改。

## 3. 遇到不兼容版本或拒绝提示如何排查

当工程清单、交接包、集成元数据或扩展定义目录的版本/结构不受当前 Autra 支持时，工具会在任何写盘之前明确拒绝，并保留磁盘原文件 100% 未改动。下表列出常见结构化错误键、触发原因与推荐处置方式：

| 结构化错误键 | 常见触发场景 | 推荐排查与处置 |
| --- | --- | --- |
| `backend.arxml.project.format_version_unsupported` | 清单声明了不受支持的 `formatVersion`（如过旧版本 `0`、更高版本 `3`/`99`、`formatVersion: 1` 误带 `layers`）或未识别的 `schemaVersion`（如 `schemaVersion: 99`） | 先用文本编辑器查看清单顶部版本号：若版本号高于 `2`，说明该工程由更新版 Autra 创建，请**升级 Autra** 后重试；若版本号为 `0` 或已退役历史格式，请在当前 Autra 中**新建工程并导入原有 `.arxml` 源文件**（原始 ARXML 不受影响） |
| `backend.arxml.project.manifest_schema_invalid` | 清单 JSON 语法损坏、`inputs`/`applicationInputs`/`layers` 中含未定义字段、或 `delivery.mode` 取值非法（非 `standalone-virtual-ecu` / `config-only`） | 查看错误信息附带的字段解析详情，修正对应字段或从备份恢复清单；无法修复时新建工程并导入原有 `.arxml` |
| `backend.arxml.project.profile_unsupported` | `profileHint` 不是受支持值（当前支持 `singlecore-ecu-v1` 或 `unrecognized`） | 核对是否打开了面向其他架构档案的工程；确认无误后需使用匹配版本的 Autra 或按当前档案重新导入 `.arxml` |
| `backend.arxml.project.manifest_release_or_inputs_invalid` | `declaredRelease` 不是 `"R24-11"`，或 `inputs` 数组为空 | Autra 当前固定支持 Classic AUTOSAR R24-11 且至少需要一个 `.arxml` 输入；核对清单内容后重新导入合法 R24-11 源文件 |
| `backend.arxml.project.multiple_autra_manifests` | 打开工程目录时，该目录下同时存在多个 `*.autra` 文件 | 直接选择并打开目标 `.autra` 文件路径，或清理多余清单文件后再按目录打开 |
| `backend.project.handoff_format_unsupported` | 导入交接包时，`meta/handoff.json` 的 `format` 不是 `"autosar-workbench-handoff-v5"`（过旧或更新版本生成） | 当前工作区与交接包原文件均未改动；请使用与当前版本一致的 Autra 重新导出显式交接包（`--handoff`），或直接从交接包内的 `inputs/` 提取原始 `.arxml` 重新导入 |
| `backend.delivery.explicit_handoff_required` | 尝试以交接包方式导入未携带 `meta/handoff.json` 的普通源码输出目录 | 重新生成时启用显式交接（桌面端勾选交接选项或 `autra generate <project> --out <dir> --handoff`），再交由接收方导入 |
| `backend.delivery.native_identity_unsupported` | 交接包 `target.json` 格式非 `autosar-build-target-v4`、`profileId` 不匹配或规则身份不兼容 | 确认发送方与接收方使用兼容的 Autra 版本，或在发送方重新生成交接包 |
| `backend.integration.handoff.integration_format_unsupported` | 对已有交付目录执行构建/复验时，`meta/integration.json` 的 `format` 非 `autosar-ecu-integration-v4` 或 `plan.formatVersion` 非 `4` | 从原始工程重新生成交付目录后再构建或复验；既有交付包仍可直接独立使用 `cmake` 编译，但工作台不会复验旧元数据版本 |
| `backend.definitions.extension.catalog_header_requirements` | 扩展定义目录 `catalog.json` 的 `formatVersion` 非 `1`、`release` 非 `R24-11` 或成员列表非法 | 使用符合 `formatVersion: 1` 与 `R24-11` 规范的扩展目录重新接受；若工程要求精确扩展版本，确认缓存中对应 SHA-256 目录完整 |
| `backend.generation.output_inventory_missing` | 向非空且缺少 Autra 交付清单锚点的目录生成输出 | 更换为空目录或已有合法 Autra 交付目录，避免误覆写无关业务目录 |

## 4. `standalone-virtual-ecu` ↔ `config-only` 交付切换与目录保护边界

同一工程无需改动 ARXML 配置，即可在桌面端交付视图、工程清单 `delivery.mode` 或 `autra generate <project> --out <dir> --mode <standalone-virtual-ecu|config-only>` 之间自由切换交付形态：

### 两种模式的受控产出差异

| 目录 / 文件 | `standalone-virtual-ecu`（默认） | `config-only`（纯 `GenData`） |
| --- | --- | --- |
| `generated/include/`、`generated/src/`、`generated/descriptions/` | 含标准配置 + 主机适配配置（`Ecu_Config.*`、`Ecu_RuntimeConfig.c` 等） | 仅含目标中立标准 AUTOSAR 配置（`*_Cfg.h`、`*_PBcfg.c`、`Rte*`、`SchM_*`、`*_MemMap.h`、`Os_Arti.arxml`），零主机头依赖 |
| `generated/templates/` | 不产出 | 产出参考 SW-C 入口骨架（不参与编译） |
| `common/`、`bsw/`、`mcal/`、`os/`、`kernel/`、`integration/` | 产出完整独立主机运行时与 FreeRTOS 内核 | **严格排除** |
| `target.json`、`.clangd`、`LICENSE`、`NOTICE`、`meta/verification-inputs.json` | 产出 | **严格排除** |
| `meta/contract.json`、`meta/integration.json` | 产出（`deliveryMode: "standalone-virtual-ecu"`） | 产出（`deliveryMode: "config-only"`，`originalBswSources: {}`） |
| `meta/gendata-manifest.json` | 不产出 | 产出（`autosar-gendata-manifest-v1`） |
| `inputs/`、`meta/handoff.json` | 启用 `--handoff` 时产出 | 启用 `--handoff` 时产出 |
| `CMakeLists.txt`、`README.md` | 独立构建与 `ecu_probe` CTest 入口 | 轻量 `add_subdirectory` 集成片段（导出 `autra_gendata_headers` / `autra_gendata`） |
| 本地 `application/<SWC>.c` 要求 | 必须先初始化应用源码，并可运行主机预检/构建/仿真 | **无需初始化**本地应用源码即可直接生成；不支持主机预检/构建/仿真 |

### 同目录双向切换的安全保护

1. **目录所有权识别**：向已存在的非空目录生成或切换模式前，Autra 会核验目录内是否存在受支持的交付清单锚点（`CMakeLists.txt` + `target.json`、`contract.json`、`meta/contract.json` 或 `meta/gendata-manifest.json`）；缺少锚点的无关非空目录一律以 `backend.generation.output_inventory_missing` 拒绝。
2. **受控层自动备份与残留清理**：
   - 从 `standalone-virtual-ecu` 切到 `config-only` 时，自动清理旧模式残留的 `kernel/`、`integration/`、`bsw/`、`mcal/`、`os/`、`common/`、`target.json`、`.clangd`、`LICENSE`、`NOTICE` 与 `meta/verification-inputs.json`；
   - 从 `config-only` 切回 `standalone-virtual-ecu` 时，自动清理 `meta/gendata-manifest.json` 并补全运行时与构建文件；
   - 刷新前旧受控层会原子移入同级 `.autosar-config-backup-layers-*` 备份目录（自动收敛最多保留最近 1 份），若中途写入失败自动回滚恢复。
3. **用户资产零触碰**：以下内容在任何重生成或模式切换中均**原位保留、绝不覆写**：
   - `app/` 下的用户应用源码；
   - `.git/` 版本控制目录；
   - `.vscode/`、`.idea/` 等 IDE 配置目录；
   - 外部构建目录（如 `build/`；若使用受管构建目录，则以 `.autra-build.json` 校验归属，非空无关目录一律以 `backend.generation.build_empty_output_required` 拒绝）。
4. **路径与链接安全**：一律拒绝符号链接、Windows 重解析点、`..` 路径穿越，以及输出目录与工程源码或保护子目录重叠的配置。

## 5. 当前持久化与交付契约版本速查

完整契约说明与 `v1.0.0+` 变更门禁见 [ADR 0035](../adr/0035-format-compatibility-and-migration-contract.md) 与[目标、工具链与交付](../architecture/targets-and-delivery.md#交付离线接收与格式版本表)：

- 工程清单：`<Name>.autra` / `workbench-project.json` — 写 `formatVersion: 2`，读 `1`（无 `layers`）/ `2`
- 交付与交接：`meta/handoff.json`（`autosar-workbench-handoff-v5`）、`meta/integration.json`（`autosar-ecu-integration-v4`，`plan.formatVersion: 4`）、`meta/contract.json`（`autosar-component-contract-v2`）、`meta/gendata-manifest.json`（`autosar-gendata-manifest-v1`）、`target.json`（`autosar-build-target-v4`）、`meta/verification-inputs.json`（`autosar-ecu-test-inputs-v2`）、`.autra-build.json`（`formatVersion: 1`）
- 扩展目录与报告：`catalog.json`（`formatVersion: 1`、`R24-11`）、校验报告（`autra-validation-report-v1` / SARIF `2.1.0`）、工程检视（`autra-project-inspect-v1`）、ODX-D 导出（ISO 22901-1 `ODX 2.2.0`）
- 主机仿真批处理协议：`HostBatchV2` / `HostBatchV3`（V3 向后兼容 V2 会话）
