# C 编码规范

适用于 `runtime/` 的 C99 源码、头文件及 emitter 生成 C（`third_party/` 与生成工程 `app/` 保持各自风格）。格式（`.clang-format`）、函数长度（≤ 85 行）、命名格式（`.clang-tidy`）、纯 7-bit ASCII 文件头横幅、3 行编号分区和公共头自包含由 `quality` 与 `clang-tidy` 自动强制，本篇只记录架构所有权、接口契约与非显而易见的边界。

## 格式与 C99 声明约定

- **布局与括号**：由仓库根目录 `.clang-format` 统一强制——采用 Allman 换行花括号（`extern "C"` 头体保持 0 缩进）、120 列行宽、4 空格零 Tab 缩进、函数定义返回类型独占一行（`BreakAfterReturnType: AllDefinitions`，原型声明保持紧凑）、禁止单行折叠函数或控制块；`switch` 内 `case` 缩进一级，`case` 分支仅在需要局部作用域等场景按需加 `{}`；指针 `*` 右对齐绑定标识符；连续非空行内的宏定义、变量声明、赋值及位域按列对齐（空行截断对齐，不跨块联动）。
- **对齐规则**：在 `AttributeMacros` 中按名称升序登记内联段属性、编译器属性及线程局部存储宏，声明按变量名对齐。`quality.py` 扫描运行时与生成器，检查漏登、重复和乱序，排除段开关与数值常量。组件名动态生成的段属性置于成组声明的类型前。
- **表与赋值**：等列结构体数组按列左对齐（`AlignArrayOfStructures: Left`）。`AlignConsecutiveAssignments: Consecutive` 仅对齐连续的普通赋值。`+=`、`|=` 等复合赋值中断对齐，避免短语句出现大段空白。
- **新增代码声明卫生**：优先按 MISRA C:2012 Rule 8.9 将变量声明在最窄 C99 块作用域内，并显式初始化（如 `NULL_PTR`、`0u`、`FALSE`）；确需声明未初始化变量时，置于同块已初始化声明之前，避免与连续初始化赋值对齐交错。

## BSW 实现可读性

以 `Xcp.c` 为例，评审时在自动布局和契约检查之外核对以下四点。

- DET 服务 ID、错误 ID、协议命令与响应 PID/SID、状态码和 NRC 一律用语义明确的 `#define`，包括值为 0 或 1 的编码。同值不同义要分别命名，例如 `XCP_CMD_CONNECT` 和 `XCP_PID_RES` 都是 `0xFFu`。
- 校验、状态更新、区外通知等阶段之间留一个空行。函数仍受 `LineThreshold` 的 85 行限制，过长时按职责提取辅助函数。
- 公开 API 的 Doxygen 契约放在 `.h`。在 `.c` 中只为不直观的约束或 SWS 依据写单行注释，不重复契约。
- 新增或重构的模块私有 `static` 辅助函数使用 `<Module>_Prv_<Action>`，例如 `Xcp_Prv_Transfer`。未涉及的旧函数保留原名。

## 所有权、分层与头文件边界

| 约束 | 依据 | 核心要求 |
| --- | --- | --- |
| MISRA 基线 | [ADR 0008](../adr/0008-misra-baseline-and-no-deviation.md) / [0023](../adr/0023-autosar-required-conflict-disposition.md) / [0025](../adr/0025-misra-layered-scope.md) / [0030](../adr/0030-host-simulation-layer-outside-misra-scope.md) | 固定 **MISRA C:2012 + AMD1–4 + TC1–2**、C99；单树检查见 [generated-c.md](testing/generated-c.md) |
| BSW 模块头隔离 | `SWS_BSW_00006` / `00103` / `00036`、`quality` | `runtime/bsw/` 禁止 `#include "*Host*"`；BSW 与 MCAL 模块必须拥有独立 `<Mip>_MemMap.h` 与 `<Mip>_Version.h`（不借用 `Rte_MemMap.h`），并执行 `SWS_BSW_00036` 版本互检 |
| 数据类型分层 | `SWS_BSW_00120`、Dir 4.6 | `runtime/bsw/`、`runtime/mcal/` 与 OS 模块核心使用 `Platform_Types.h` 的 AUTOSAR 类型（不用裸 `int`/`char`）；仅 `runtime/host/`、`runtime/ecu/` 及 OS 平台边界在调用原生 API 时转换 |
| 编译开关 | `SWS_BSW_00123` | 一律比较定义值（`#if (X == STD_ON)`），不用 `#ifdef` |
| 独占区协议 | [ADR 0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md) | 模块只进入自身 `<MODULE>_STATE`；持区期间严禁调用其他模块、`Det`、回调或平台 API；区不嵌套、不重入 |
| 命名与去编号 | [ADR 0015](../adr/0015-repository-code-organization.md) | 标准接口用规范原名；主机适配用 `<Mip>_Host<Name>`；禁止计划编号与 `multi`/`legacy`/`new` 词根 |

## 文件头横幅与编号分区

- **纯 7-bit ASCII 与 MISRA Rule 3.1**：文件头横幅与分区注释仅使用 7-bit ASCII 字符，单行不超过 80 列（分区底线 82 列以内），注释体内严禁出现 `//`、嵌套 `/*`、提前 `*/` 或行尾 `\`。
- **手写 `runtime/` 与生成 C 区分**：
  - `runtime/` 下所有手写 `.c`/`.h` 文件以 5 行斜体 `AUTRA` 标牌 + `Classic AUTOSAR R24-11 Runtime` 开篇，携带 `@file`、`@module`、`@brief`（可选 `@details`）、`@standard  AUTOSAR CP R24-11  |  MISRA C:2012` 与 `@license   SPDX-License-Identifier: Apache-2.0`。
  - `core/` 生成器产出的 `generated/` C/H 文件统一经 `c_layout` 助手输出 5 行斜体 `AUTRA` 标牌 + `AUTO-GENERATED  |  DO NOT EDIT`，携带 `@file`、`@module`、`@generator  Autra v<CARGO_PKG_VERSION>`（可选 `@project` / `@details`）与 `@standard   AUTOSAR CP R24-11  |  MISRA C:2012`。
- **3 行顺序编号分区**：使用非 Doxygen 的 3 行分隔框，框后紧跟 **1 个空行**，禁用旧式单行 `/* === ... === */` 分区；按文件实际存在的分区从 `[01]` 起顺序编号（`[01]`、`[02]`、…），保持规范顺序：
  - `.c`：`INCLUDES` → `VERSION CHECKS` → `PRIVATE MACROS` → `PRIVATE TYPES` → `PRIVATE DATA` → `PUBLIC DATA` → `PRIVATE FUNCTIONS` → `PUBLIC API`。
  - 公开 `.h`：`INCLUDES` → `VERSION CHECKS` → `PUBLIC MACROS & CONSTANTS` → `PUBLIC TYPES` → `PUBLIC DATA` → `PUBLIC API`；`src/` 下私有 `.h` 使用 `PRIVATE *` 序列。

## 接口契约与源码注释

- **公开头契约注释**：每个函数前写英文契约注释（含 `@param[in|out|in,out]`、`@return` 或 `void` 函数的 `@par Return\n * None.`，以及 `Preconditions / Context / Reentrancy / Ownership` 四项，不适用写 `None`）。
  - `SWS_Rte_06705` 规定的无名 role 参数保留无名签名，使用 `@par Parameters` 按 `1. [in] …` 编号说明，严禁为规避工具诊断而添加形参名。
  - 新增 `MR12` 说明并入现有契约注释内，不在契约块与声明之间插入独立注释块，以免断开 API 文档检查器关联。
- **类型、宏与状态约束**：实现自定义类型／枚举成员及 `.c` 内部状态机非自解释字段（裸布尔位、条件有效字段）说明单位、范围与约束。宜用简短行尾 `/**< ... */`，超过 120 列时用声明正上方的 `/** ... */`。文件作用域状态变量标明所属独占区与 `Init` 是否重置。
- **不复述与不泄密**：交付 C 源码注释只写原因、规范条款与不变式，不引用内部 ADR、Issue 编号或仓库路径；刻意空分支写明理由；非 `0/1` 魔数使用具名常量（`Det_Report*` 实参禁止数字 token）。
- **错误语义**：内部函数通过返回值报告失败；非 `void` 返回必须检查（确不失败时在有界依据下写 `(void)` 注释，禁止吞错）；无法恢复的主机错误走既定停机路径（如 `Os_BackendShutdown`、`Det_PlatformHalt`）。

## MemMap 与 Version 依据

- `<Mip>_MemMap.h` 按 `SWS_MemMap_00003/00011` 实现重复包含与 `#undef` 切换，**不可**加全文件 include guard；代码与变量成对包围 `START_SEC_*` / `STOP_SEC_*`，辅助类型置于映射段外。
- 普通依赖先放在 `Includes`，版本互检集中在 `Version Checks`。可选依赖的两处沿用同一配置条件。接口头文件在 `Includes` 导入共享的 `MemMap_Version.h`，在 `Version Checks` 独立核对各映射依赖。`*_MemMap.h` 和 `*_Version.h` 保持单用途布局。所有映射段都禁止 `typedef`。
- `<Mip>_Version.h` 独立声明模块版本发布宏（`SWS_BSW_00059`）与跨模块兼容检查，不可为消除 `R2.5` 删去标准要求发布的版本宏。

## MISRA 偏离注释

- `R15.5`（单出口）在本项目内为 **Disapplied**。

- 遵循 `SWS_BSW_00115`，在源码违规行上方紧邻写独立注释：
  `/* cppcheck-suppress misra-c2012-X.Y ; MR12 RULE X.Y VIOLATION: <技术理由与风险控制> */`
- **Mandatory 规则绝对禁止偏离**；主机仿真层依 [ADR 0030](../adr/0030-host-simulation-layer-outside-misra-scope.md) 在范围外；Required 冲突限 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) 已核实 AUTOSAR 必需契约，并在 `docs/standards/` 对应模块篇双向登记；类别偏离（如 [MemMap R20.1/R20.5](../standards/memmap/README.md#memmap-类别偏离)）沿 [ADR 0025](../adr/0025-misra-layered-scope.md) 共用依据（`D4.10` 仅限 `.h` 并入首个 `/** @file`）。
- 禁止为消除诊断删除标准段标记、缩小扫描范围、修改 `third_party/freertos/` 原件或增加无依据 suppression。
