# MISRA C:2012 C99 与 AUTOSAR 高频陷阱速查

本速查聚焦静态分析器（`cppcheck` MISRA、`clang-tidy`、`c_standard.py`）易漏报、晚报或与 AUTOSAR 契约交汇的高频边界，不复述工具已自动拦截的基础语法规则。

## 基线与原文边界

- **固定基线**：**MISRA C:2012 Third Edition（March 2013）+ AMD1–AMD4 + TC1–TC2**，语言目标为 **C99**（MISRA 支持 C11/C18 不构成升级编译标准的授权；`R8.1`/`R17.3` 仅适用 C90，C99 按 `R1.1` 及声明约束核查）。
- **无尘室与不重分发**：仓库仅在 `references/baseline-index.json` 保存 221 项（200 Rules + 21 Directives）编号、有效类别、引入版次与公开参考链接，严禁复制、翻译或打包受许可限制的 MISRA 原文或 headline 文本入库。
- **原文与身份定位**：授权原文位于仓库外受控目录 `MISRA/C-2012/`（经 [官方资料入口](../../../../docs/official/README.md) 定位，7 份 PDF 按 `SHA256SUMS` 校验）。偏离程序依 AMD2.4/2.5 适用 **MISRA Compliance:2020 §4**。
- **缺失处置**：无法读取对应原文或未完成人工调用闭包评估时，结论保持 `not_assessed`，不得凭模型记忆、厂商覆盖表或部分扫描结果宣称完整符合；已有行为、编译与工具检查照常推进。

## AUTOSAR 架构模式与偏离处置

- **分层范围与角色**（[ADR 0030](../../../../docs/adr/0030-host-simulation-layer-outside-misra-scope.md)、[ADR 0025](../../../../docs/adr/0025-misra-layered-scope.md)）：
  - `runtime/bsw/`、`runtime/mcal/`、目标通用 `runtime/os/` 与生成 C（含 `core/src/integration/emit/`）须完整评估；Rust 生成器批量输出不自动获得 AGC 降级。
  - 纯主机仿真层（`runtime/host/`、`runtime/ecu/`、`runtime/os/src/host/`）在 MISRA 范围外，但仍须满足 C99 编译与 `clang-tidy`；同时编译进目标的源码仍在范围内。
  - 第三方采用代码（`third_party/freertos/`）不改上游原件；仓库自有补丁（`runtime/os/patches/`）视为自有代码。
  - `R15.5`（单出口）在项目内为 **Disapplied**。
- **MemMap 重复包含协议（D4.10 / R20.1 / R20.5）**：
  - `<Mip>_MemMap.h` 通过 `#undef` 切换内存段，有意不使用全文件 include guard。不可为了迎合静态扫描为其加普通 header guard。
  - 每个 BSW/MCAL 模块须拥有独立的 `<Mip>_MemMap.h`（不借用 `Rte_MemMap.h`），且源文件中 `START_SEC_*` 与 `STOP_SEC_*` 必须严格成对闭合；`#include "<Mip>_MemMap.h"` 之前的声明仅限非对象/非代码类型辅助。
- **版本与发布信息宏（R2.5 / R2.3 / R8.7）**：
  - `<Mip>_Version.h` 与 `SWS_BSW_00059`/`00036` 版本互检宏按模块级偏离处置（见对应 `docs/standards/<mod>.md`），不可为消除 `R2.5` 删去标准要求发布的版本宏。
- **独占区（SchM / ADR 0018）**：
  - 每个模块只进入自身的独占区（`SchM_Enter_<Mip>_*` / `SchM_Exit_<Mip>_*`）；持锁期间不得调用其他模块 API、上层回调或阻塞平台接口，不得嵌套。
  - 需要跨越调用边界的值按“入区前准备调用方自有输入 → 区内快照并更新模块共享状态 → 出区后发布或传递外部回调”执行（如 `Com` 的错误通知快照在区外回调）。
- **冲突与偏离记录（[ADR 0023](../../../../docs/adr/0023-autosar-required-conflict-disposition.md)、`SWS_BSW_00115`）**：
  - **Mandatory**：不允许偏离；无法消除则如实保留阻塞。
  - **Required 与 AUTOSAR 必需契约冲突**（典型如 `SWS_Rte_06705` 无名 role 参数与 `R8.2`、`SWS_Rte_01150` 与 `R5.6`）：优先核对固定 SWS 全文、风险控制与作用域隔离，采用行内 `/* cppcheck-suppress misra-c2012-X.Y ; MR12 RULE X.Y VIOLATION: ... */` 并同步记录在 `docs/standards/`。不可通过吞错、无依据强转或扩大全局 suppression 掩盖诊断。

## 高频 C99 陷阱与静态检查盲区

| 规则 | 类别 | 静态工具盲区 / 常见误踩 | 正确做法 |
| --- | --- | --- | --- |
| `R10.1`–`R10.8` | Required | 窄无符号类型（`uint8`/`uint16`）在移位、算术和位运算中先提升为有符号 `int`；算完再强转不能消除前序溢出或有符号移位 | 先显式转为目标宽无符号类型（如 `(uint32)val << shift`）再运算；无符号字面量带 `u`/`U` 后缀；不把 `UINT8_C` 等当成免提升保证 |
| `R13.5` / `R13.6` | Required | `&&` / `\|\|` 右侧含调用或自增（如 `ok && Check()`）时短路跳过副作用；`R13.6`（Required）禁止 `sizeof` 操作数含副作用或 VLA | 把有副作用的判断拆成独立语句后再组合布尔结果；`sizeof` 仅用于纯类型或静态对象 |
| `R8.13` / `R11.8` | Advisory / Required | 只读指针参数未加 `const` 在跨 TU 或通过函数指针赋值时易被漏报；强转去掉 `const`/`volatile`/`_Atomic` 触发未定义行为 | 只读指针与指向常量表的指针一律标 `const`；不强转去除限定符，接口需要写权限时显式修改契约 |
| `R11.3` / `R11.5` | Required / Advisory | `void *` 转具体对象指针或不同对象指针强转导致对齐与严格别名破坏 | 优先传递类型化指针；仅在主机回调边界用 `void *` 上下文并在单点恢复原类型，配合字节序显式拆装代替结构体指针强转 |
| `R18.1` | Required | 先对指针自减/越界再比较边界（如队列回绕先 `ptr -= itemSize` 再判 `< head`）即已形成越界指针 | 先判断指针是否等于基址/尾后，再决定回绕到尾元素还是减步长；仅允许指向数组元素或 one-past-end（且不可解引用后者） |
| `R16.1`–`R16.4` / `R15.7` | Required | `switch` 缺少 `default` 分支（含全枚举覆盖情况）、隐式 fall-through 或 `if / else if` 链缺少结尾 `else` | 每个 `switch` 必须有独立 `default`（防御性处理并设错误状态）及显式 `break`/`return`；非 `switch` 多分支末端补齐带约束注释的 `else` |
| `R17.2` / `R14.3` | Required | 静态分析难以判定跨函数间接递归（含回调环）及运行期实测不可达条件 | 禁止直接或间接递归（除受控 OS 同步嵌套已按 ADR 0025 核准路径外）；所有循环须具备显式有界计数器与单调推进条件 |
| `R17.7` / `D4.7` | Required | 仅写 `(void)func()` 吞掉失败返回值仍违反 `D4.7`；或把内部错误静默当成功 | 所有非 `void` 返回必须检查并传播错误或触发受控停机；确实不可能失败时仅在有界证据下加 `(void)` 与原因注释 |
| `R8.2` | Required | 函数指针 `typedef`（如回调表、RTE 接口）省略形参名，或无参函数写成 `void f()`（在 C99 中是不定参数声明而非无参原型） | 无参原型一律写 `(void)`；所有函数声明与函数指针 `typedef` 均带完整参数名（`SWS_Rte_06705` 显式要求无名 role 参数的生成豁免除外） |
| `R18.8` / `D4.12` / `R21.3` | Required | C99 变长数组（VLA）与动态内存分配（含启动期一次性 `malloc`）均被禁止 | 一律使用由配置生成固定上界的静态数组或调用方缓冲区；配置零元素时生成器避免生成零长度 C 数组 |

## 修订易错点速查（AMD1–AMD4 / TC1–TC2）

- **类别升级/易混项**：`R13.6`（`sizeof` 副作用）为 **Required**；`R17.5`（数组形参最小实参数）为 **Required**；`R7.6`（小整数宏）为 **Required**（忽略 AMD4.65 附录笔误）；`R21.11`（`<tgmath.h>`）为 **Advisory**，`R21.12`（`<fenv.h>`）为 **Required**。
- **标准库修订**：`R21.8`（AMD2.81 整项替换）覆盖 `abort`/`exit`/`_Exit`/`quick_exit`（`getenv` 已移除）；`R21.21` 单独覆盖 `system`；`R21.6` 覆盖全部标准 I/O 与内存格式化（如 `snprintf`）；`R21.4` 同时禁止引入 `<setjmp.h>`。
- **合法构造误报防范**：`R9.2`/`R9.3`/`R11.9` 允许 `{0}` 与规范的指定初始化聚合；`R19.1` 允许完全相同对象上的兼容类型赋值与 `memmove`；`R3.1`（AMD4）允许注释内的 URI `//`。
