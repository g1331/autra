# 0008. MISRA C:2012 修订基线与偏离审批

## 背景

C 运行时与生成 C 需要固定的编码规范基线，而静态工具仅能覆盖部分规则；若允许无依据 suppression 或以工具扫描通过替代符合性，将掩盖真实缺陷。

## 决策与不变量

1. 基线固定为 **MISRA C:2012 Third Edition + AMD1–AMD4 + TC1–TC2**（200 Rules + 21 Directives = 221 项），语言目标仍为 **C99**。
2. 工具可用、扫描完整、源码诊断与人工评估各自独立证明，不互相替代；原始诊断完整保留。
3. **Mandatory 规则禁止偏离**；偏离不作为默认出路，不降级规则、不批量加无依据 suppression、不缩小既有支持范围。
4. 修改 C 源码、头文件或生成模板时，须对受影响 profile 运行静态检查（`c-check` / `clang-tidy`）。

## 否决与后果

- 否决以“扫描运行成功”等同“源码符合”或通过改名/隐蔽抑制隐藏告警；审批流程由后继 [ADR 0023](0023-autosar-required-conflict-disposition.md) 与 [ADR 0025](0025-misra-layered-scope.md) 细化。

## 状态

已接受（2026-10）；偏离批准限制由 [ADR 0023](0023-autosar-required-conflict-disposition.md) 与 [ADR 0025](0025-misra-layered-scope.md) 承接，其余限制保持。
