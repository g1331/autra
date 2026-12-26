# 主线收敛与新基线

本篇属于[架构](README.md)，记录现行单一主线、Emitter 规则、仓库与交付目录布局及 CI 门禁基线；历史原因见 [ADR](../adr/)。

## 单一生成主线与兼容策略

- **单一 ECU 主线**（[ADR 0010](../adr/0010-single-generation-mainline.md)）：所有工程走同一规划与生成主线（单 SWC 是组件数为 1 的特例），主线拥有全部 `runtime/{bsw,mcal}` 源码；已移除外部 XSD/MOD 校验模式（[ADR 0012](../adr/archive/0012-remove-external-xsd-mod-mode.md)）与旧帧/信号 host 链路（[ADR 0013](../adr/archive/0013-remove-frame-signal-host-chain.md)）。
- **版本兼容与显式迁移**（[ADR 0035](../adr/0035-format-compatibility-and-migration-contract.md)，演进自 [ADR 0011](../adr/archive/0011-no-backward-compatibility-before-stable.md)）：无损只读兼容历史 `formatVersion: 1`（无 `layers`）与 `workbench-project.json` 清单及缺省 `delivery.mode`，不静默改写磁盘原文件；不支持的旧/未来格式版本与旧交接包在打开时明确拒绝并返回操作引导，用户的 R24-11 ARXML 原件始终可导入新建工程。操作步骤见[升级与迁移指南](../development/migration-and-compatibility.md)。

## Emitter 规则（[ADR 0014](../adr/0014-emitter-rules.md)）

- **单文件单生成方**：所有输出路径在 `integration/outputs.rs` 登记，多生成方冲突或未渲染模板在写盘前拒绝；跨模块汇总内容（MemMap、SchM 声明、类型）在计划阶段收口。
- **不回读、不修补、不 panic**：emitter 只消费 `ValidatedIntegrationPlan`，禁止对已生成 C 做字符串查找/替换；无法满足的前提返回 `PlanDiagnostic`（生成与集成模块 Clippy deny `unwrap_used`、`expect_used`、`panic`）。
- **调度与符号校验**：按 OS event bit 分派实体时核定周期与相位一致；C 名字检查覆盖函数体实际引用的运行时符号。

## 仓库与生成工程布局（[ADR 0015](../adr/0015-repository-code-organization.md) / [0016](../adr/0016-generated-project-layout-by-ownership.md) / [0034](../adr/0034-engineering-simplification-and-fast-ci.md)）

- **仓库**：根目录单一 Cargo workspace（`core-assets`、`core`、`src-tauri`），`core/tests` 收敛为 `it` / `native` / `official` 三个二进制；开发计划编号与 `multi`/`legacy`/`new` 禁止出现在产品代码、测试与文档中（`quality` 检查）。
- **交付工程布局**（按目录所有权分层，以 `CMakeLists.txt + Ninja + ctest` 为唯一构建入口）：
  - `common/include/`、`bsw/<group>/<module>/{include,src}`、`mcal/<module>/{include,src}`、`os/`、`kernel/`、`integration/`：静态运行时与已合入补丁的 FreeRTOS V11.3.1；
  - `generated/{include,src,descriptions,templates}/`：全量生成物（含 `*_MemMap.h`、`Rte*`、`SchM_*`、`*_Cfg.h`、`*_PBcfg.c`、`Os_Arti.arxml` 等），每次重生成整体刷新；
  - `app/<SWC>/`：用户源码（重生成原位保留）；
  - `inputs/`、`meta/`、`CMakeLists.txt`、`target.json`：输入快照、交接元数据与构建描述（禁止源内构建与符号链接写入）。

## CI 门禁

按 [ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)，PR 运行按路径并行的 Linux 作业与窄触发 `native-windows` 冒烟（汇总为 `CI required`）。`linux-it-export` 为 C 分析和裸机探针按需导出数据。`c-analysis-linux` 分两组并行对 CMake 编译数据库执行 Clang `-Werror`、`clang-tidy` 与单树 Cppcheck MISRA 0 告警；`master` push 跑完整跨平台原生与桌面 E2E；Nightly 运行覆盖率、Fuzz 与官方对照。
