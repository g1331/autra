# 0026. 项目源码验收与原始分析结果分离

> 状态：已被 [ADR 0034](../0034-engineering-simplification-and-fast-ci.md) 取代（原记录于 2026-11-06）。

## 历史决定

- 在旧双树诊断框架下，将分析器原始结果（`passed`/`error`/221 项评估）与项目验收门禁分开判定，避免保留合法 MemMap 构造（R20.1/R20.5）时被原始通过率阻塞；同时要求未知/新增/过期处置仍阻断严格门禁，并保持原始诊断完整可追溯。
- 当前已由 [ADR 0034](../0034-engineering-simplification-and-fast-ci.md) 的单树 `cppcheck --addon=misra --inline-suppr` 零未豁免告警门禁取代。
