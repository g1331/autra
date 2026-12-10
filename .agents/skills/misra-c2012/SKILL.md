---
name: misra-c2012
description: '本仓库 C 开发时主动使用：编写或修复 C 源码、头文件、运行时模块、Rust 中的 C 生成模板及生成 C 工件。任务即使只说实现功能或推进 story，只要实际涉及这些代码也适用。按 MISRA C:2012 修订基线提供全部 221 项编码与核查指导；纯 Rust/TypeScript 改动或规格工作簿不触发。'
---

# MISRA C:2012 编码

把 MISRA 约束用于设计和实现，交付符合接口契约、可构建且经过实际检查的 C 代码。本技能补充仓库开发流程，不替代 Issue 验收条件、测试规则或正式规范。

## 主动使用与基线

- 确认任务涉及 `runtime/`、生成 C 工件或 Rust 中的 C 生成逻辑时，在设计与编辑前阅读本技能与 [C99 与 AUTOSAR 高频陷阱速查](references/c99-autosar-traps.md)。纯 Rust/TypeScript 或规格工作簿任务不触发。
- **固定基线**：**MISRA C:2012 Third Edition + AMD1–AMD4 + TC1–TC2**，语言目标为 **C99**（不因 AMD 支持 C11/C18 而升级编译标准）。
- **无尘室边界**：禁止搜索、复制、翻译或向仓库提交受版权/许可限制的 MISRA 原文。完整 221 项编号、类别与新增版次由 [锁定目录](references/baseline-index.json) 校验；缺少授权原文时结论保留 `not_assessed`，照常完成编译、行为与静态分析验证。

## 实现与冲突处置

1. **定位生成来源与范围**：修改生成 C 须同步修复 `core/src/` 生成器并重新生成代表性工程验证；按 [ADR 0030](../../../docs/adr/0030-host-simulation-layer-outside-misra-scope.md) 与 [ADR 0025](../../../docs/adr/0025-misra-layered-scope.md) 区分 BSW/MCAL/生成代码、主机仿真层与第三方原件。
2. **避开静态工具盲区**：编写/审查前对照 [C99 与 AUTOSAR 高频陷阱速查](references/c99-autosar-traps.md)，重点把关窄整数提升（`R10.1–R10.8`）、短路副作用（`R13.5`）、`const` 与指针边界（`R8.13`/`R11.8`/`R18.1`）、`switch default` 与结尾 `else`（`R16.4`/`R15.7`）、无递归有界循环（`R17.2`）、原型参数名（`R8.2`）以及 `<Mip>_MemMap.h`/`_Version.h`/独占区协议。
3. **保留契约与原始诊断**：优先从根因消除违规；不得通过删减标准回调参数、吞错 `(void)`、扩大全局 suppression 或放宽检查掩盖诊断。
4. **有界冲突处置**：**Mandatory** 不允许偏离；**Required** 与固定版次 AUTOSAR 必需契约确有冲突时，按 [ADR 0023](../../../docs/adr/0023-autosar-required-conflict-disposition.md) 与 `SWS_BSW_00115` 使用行内 `/* cppcheck-suppress misra-c2012-X.Y ; MR12 ... */` 注释并在 `docs/standards/` 留档；**Advisory** 在可实施范围内遵守，非必要不改坏既有接口。

## 目录校验与检查

```sh
uv run --locked python -X utf8 .agents/skills/misra-c2012/scripts/catalog.py validate
uv run --locked python -X utf8 .agents/skills/misra-c2012/scripts/catalog.py query --id R10.8 --id R17.5
uv run --locked python -X utf8 .agents/skills/misra-c2012/scripts/catalog.py query --group libraries
```

常规 C 改动须在本地运行对应 `just quality`、`clang-tidy`（`quality --c-samples`）及目标编译/行为测试；结论仅覆盖实际检查过的配置与翻译单元，不从局部检查外推全量符合性。
