# 主线收敛与新基线（目标，实施中）

本篇属于[架构](README.md)：标注“目标（实施中）”的内容尚未在 `master` 落地，其余描述当前代码；决定的背景与取舍见 [ADR](../adr/)。

以下方向已决定，正在按可独立验证的 PR 分阶段实施；完成前当前代码仍是[架构](README.md)其他各篇所述状态。

## 单一生成主线

新生成的工程全部走同一条 ECU 主线，单组件是 SWC 数为 1 的特例，不按组件数分派链路（[ADR 0010](../adr/0010-single-generation-mainline.md)）。主线按职责命名，不再称 multi。主线已拥有全部 BSW 来源：程序闭包只取自主线运行时目录（`runtime/bsw` 与 `runtime/mcal`），producer 身份与实际字节一致；已按配置选装 `Crc / Fee / NvM / EcuM` 主机持久层，Dem 与 Security 暂不在主线程序中。不同 target 独立选择，不同时链接互斥的 OS／RTE／BSW producer；`host-batch`、`probe`、`test` 的实际程序闭包分别核验。

## 稳定版本前不保留兼容

仅接受当前格式与主线 profile（`singlecore-ecu-v1`）的工程与交付包；旧格式或未知身份在打开时**明确拒绝**，不静默误解析、不迁移、不改写摘要（[ADR 0011](../adr/0011-no-backward-compatibility-before-stable.md)）。用户的 R24-11 ARXML 源文件仍是合法输入，可导入新工程。契约变化仍须 ABI／第三方身份审阅并写入 CHANGELOG；新增标准必填依赖时官方定义保持严格，保留新配置拒绝反例。稳定版本后的兼容策略另定。

## 删除的平行实现（已完成，#33）

- 外部 XSD／MOD 校验模式：设置项、`schema_zip` 状态与全部 `*_legacy` 链路删除；`schema.rs` 的 XSD 校验只作为测试与 acceptance 中检验内置规则的官方对照（[ADR 0012](../adr/0012-remove-external-xsd-mod-mode.md)）。
- 帧／信号 host 链路：两个模板、“主机运行”页、`core/src/host/`、`generator/render.rs`、`arxml/host_profile.rs`、`package_host_reference` 删除（[ADR 0013](../adr/0013-remove-frame-signal-host-chain.md)）。
- **后续演进：**“在工作台内运行生成的 ECU”已基于主线 host-batch 契约重建为交互式虚拟 ECU 测试台（[#65](https://github.com/g1331/autra/issues/65)，已在 `v0.1.0` 交付），与交付包的 `CMake + Ninja + CTest`、`ecu_host_batch`（`HostBatchV2`）及原生测试并行使用。

删除前，旧链路中有价值的独立预期（协议、OS 时序、输入预期）先迁到主线并通过；只验证旧链路内部行为的测试才删除。

## Emitter 规则

（[ADR 0014](../adr/0014-emitter-rules.md)）以下规则已实施（#37）；emitter 按模块组织随各模块整理推进。

- 每个输出文件只有一个登记的生成方：ECU 工程的生成文件与运行时资产登记到 `integration/outputs.rs` 的输出表，两个生成方写同一路径、或留给 emitter 的模板未被渲染，都在写出文件前拒绝。MemMap 段、SchM 声明、类型补充等跨模块内容在计划阶段汇总后交给该文件的生成方。
- emitter 只消费计划，不回读、查找替换或追加其他 emitter 已生成的 C 文本；决定配置／接口的最终文本替换移入结构化计划字段。纯占位模板渲染可保留；受信模板（如 `Os_Cfg.h`）只经 `outputs::render` 按锚点渲染一次，锚点缺失时报告诊断。
- emitter 不 panic；计划无法保证的前提返回 `PlanDiagnostic` 并定位源对象。生成与集成模块的模块属性 deny clippy `unwrap_used`、`expect_used`、`panic` 及 `core/clippy.toml` 列出的文本修补与文件嵌入；其余模块启用默认规则集，遗留告警以 `#[expect]` 基线标记，只减不增。
- 重组 emitter 时用重新生成主线样本逐字节比较证明不变，有意差异逐项审阅。
- 生成 C 的名字检查覆盖参数与函数体实际引用的运行时函数、宏和状态名，不只检查全局 producer；用有效来源改名向量验证生成前拒绝与实际编译。
- 按 OS event bit 分派多个实体时，在可信计划核定同一事件的触发周期与相位一致性，不能用每条 mapping 单独合法代替整个调度关系合法。

## 仓库组织

（[ADR 0015](../adr/0015-repository-code-organization.md)、[ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)）根 workspace、`core-assets`、`runtime/bsw`、按职责命名、编号检查与格式版本表均已实施。

```
Cargo.toml            # 虚拟 manifest：members = ["core-assets", "core", "src-tauri"]，resolver = "3"，唯一 Cargo.lock 与 target
core-assets/          # 独立资产 crate：构建期校验并嵌入 runtime/ 与 third_party/freertos/
core/
  build.rs            # 只写 OUT_DIR（版本、官方资源常量与双语消息模板）
  resources/          # 产品内置资源（模板 ARXML 等），产品代码不引用测试目录
  src/{arxml,definitions,rules,integration,generator,execution}/
  tests/
    it/main.rs        # 普通集成测试，一个二进制，内部按能力分模块
    native/main.rs    # required-features = ["native-tests"]
    official/main.rs  # required-features = ["official-oracles"]
    support/  fixtures/<能力>/
src-tauri/            # 位置与名称不变，作为 workspace 成员
runtime/
  bsw/include/        # 标准公共头与 <Mip>_MemMap.h
  bsw/src/            # <Mip>.c 与私有头 <Mip>_Internal.h
  os/  ecu/  host/    # host 只放主机适配，不改标准头
third_party/freertos/ # 直接合入生产补丁的固定 FreeRTOS V11.3.1 内核
tools/python/src/  tests/python/  tests/desktop/
```

- 产品代码、测试、fixture、工具、bin、目录名、测试名与读者文档不出现开发计划编号，由 `quality` 检查强制。目录和模块按职责命名，不用 multi、legacy、new 等相对词。标准模块文件、头文件和内存段名称按 SWS BSW General 与 RTE 保持不变。
- 仓库工具分为三类：统一开发 CLI（`autosar_tooling`：`quality`、`c-check`、`requirements`、`assets`、`verify`、`fetch-official`、`coverage`）、透明快捷入口 `justfile`，以及放在 `cargo test`／`unittest`／`vitest`／`node:test`／`ctest` 中的测试。交付包不再内嵌 Python 构建脚本；桌面端到端使用 Tauri 官方 WebDriver 与 runner 级隔离。
- 只有持久化或交付格式带版本并登记在格式版本表中；模板 ID 等内部标识不带版本。
- 不为未稳定的边界拆 crate，不建只有一两个模块的分层空目录，不让 `build.rs` 写源码树。

## 生成工程布局（已实施，#38）

（[ADR 0016](../adr/0016-generated-project-layout-by-ownership.md)、[ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)）

```
<工程>/
  bsw/{include,src}/        静态 BSW 公共头、实现与私有头，由生成器管理
  integration/{include,src}/ 主机适配与 ECU 执行 adapter、两个 main
  os/  kernel/              静态 OS 适配与已合入补丁的固定 FreeRTOS 内核
  generated/{include,src}/  全部配置生成物：*_Cfg.h、*_PBcfg.c、Rte*、SchM_*、*_MemMap.h、Os_Cfg.h、Ecu 配置；每次生成整体重写
  generated/descriptions/   Host_Implementation.arxml、Os_Arti.arxml、Os_Service.arxml
  generated/templates/      SWC 骨架（与 live 初始化种子同源），不参与编译
  app/<SWC>/                用户代码目录（用户拥有，重复生成时自动保留）
  inputs/                   原始 ARXML 与工程清单快照
  meta/                     交接与集成元数据（handoff.json、integration.json、contract.json、verification-inputs.json）
  CMakeLists.txt  target.json   标准离线构建入口（CMake + Ninja + CTest）与目标元数据
```

文件归属严格按目录层划分（`bsw/`、`mcal/`、`os/`、`kernel/`、`integration/` 源自运行时与内核资产，`generated/` 源自配置 emitter，`inputs/` 与 `meta/` 为输入与包元数据，`app/` 归用户所有）。`{Mip}_MemMap.h`（`[SWS_MemMap_00032]`）和 RTE 生成头（`[SWS_Rte_07501]`、`[SWS_Rte_07120]`）由生成方交付。所有 include 目录中的头文件名不区分大小写唯一（`[SWS_BSW_00171]`），生成 `target.json` 时检查。向已有交付目录重新生成时，逐层替换生成器所属目录和根文件，失败时回滚已替换层。输出根目录、`app/`、`.git/`、IDE 设置、构建目录及已有 `.gitignore` 保留原位。向无关目录或经受控层符号链接写入会被拒绝。`CMakeLists.txt` 是唯一标准离线构建与 `ctest` 入口，默认导出 `compile_commands.json`，支持 `build/`、`cmake-build-debug/` 等独立构建子目录，接收方无需 Python、Git、Rust、Node 或源码仓库，并由 CI 在 Linux 与 Windows 双平台验证。主机目标的 MemMap 头归入 `generated/`；接入 MCU 时由集成层显式配置覆盖，不手改生成文件。SWC 的 `{componentTypeName}_MemMap.h`（`[SWS_MemMap_00029]`）随 RTE 段约定一起由 [#51](https://github.com/g1331/autra/issues/51) 承接。

交接格式 v5 使用 `meta/handoff.json` 保存成员与快照身份。工作台按当前规则校验兼容包，工程清单读取 v1 和 v2。详见[交付与离线接收](targets-and-delivery.md#交付与离线接收)。

## CI 与源码门禁

按 [ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)，PR 必需检查（`.github/workflows/checks.yml`）按改动路径并行启动 Linux 作业，并在非文档改动触及 C 运行时、主机层、代码生成/模板、原生测试基础设施或工作流入口时（`c_native_windows`）以 `ccache` 加速运行 Windows 原生 C 的 `integration` 冒烟分片，统一汇聚为 `CI required`；其中 `c-analysis-linux` 直接消费 CMake 导出的 `compile_commands.json`，执行 Clang `-Werror`、`clang-tidy`、单树 Cppcheck 2.21.0 `--addon=misra --inline-suppr` 0 未豁免告警检查与离线 CMake 交付验证（见[生成 C 的静态检查](../development/testing/generated-c.md)），`c-native-linux` 按 4 分片并行执行原生 C99 测试。`master` 合并后执行完整 4 分片 `native-windows`（`protocol`/`projects`/`integration`/`rest`）、双平台原生 OS 套件（`native-os`）与桌面端到端验收；覆盖率、模糊测试、官方对照与扩展矩阵按每日定时与手动触发在 `extended.yml` 和 `test-coverage.yml` 运行。
