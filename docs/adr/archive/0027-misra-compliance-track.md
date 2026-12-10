# 0027. MISRA 人工评估合规线与 Epic 9 出口

> 状态：已被 [ADR 0034](../0034-engineering-simplification-and-fast-ci.md) 取代（原记录于 2026-11-13）。

## 历史决定

- 将 221 项 MISRA 人工逐条评估移出功能里程碑阻塞路径，改为并行推进；日常 PR 与 `master` 门禁采用“完整扫描 + 范围内诊断不回退（第一父提交差集对比）”，并保持 Mandatory 不可偏离与新增诊断必清。
- 当前已由 [ADR 0034](../0034-engineering-simplification-and-fast-ci.md) 简化为单树 CMake `compile_commands.json` + 源码行内 `cppcheck-suppress` 零告警门禁。
