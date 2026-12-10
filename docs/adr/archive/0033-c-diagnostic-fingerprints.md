# 0033. C 分析处置按诊断指纹绑定

> 状态：已被 [ADR 0034](../0034-engineering-simplification-and-fast-ci.md) 取代。

## 历史决定

- 曾用 `c-diagnostic-fingerprints-v4` 规范 JSON SHA-256 与 SARIF `partialFingerprints` 绑定双树不回退门和跨 TU CTU 处置，避免绝对行号随搬行失效。
- 现已由 [ADR 0034](../0034-engineering-simplification-and-fast-ci.md) 退役双树扫描与指纹哈希表，改用 CMake `compile_commands.json` 单树 `cppcheck --addon=misra --inline-suppr` 零告警门禁。
