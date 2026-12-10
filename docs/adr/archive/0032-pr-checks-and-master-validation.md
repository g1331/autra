# 0032. PR 必需检查与 master 合并后验证

> 状态：已被 [ADR 0034](../0034-engineering-simplification-and-fast-ci.md) 取代（原记录于 2026-11）。

## 历史决定

- 为避免托管 runner 并发撞穿配额，将重矩阵（Windows 原生、Windows OS、Sanitizers、桌面 E2E、Extended 矩阵）从 PR 移至 `master` push 后执行，保留按路径选择的 Linux 核心检查与 `CI required` 作为 PR 唯一必需门禁。
- 后续由 [ADR 0034](../0034-engineering-simplification-and-fast-ci.md) 进一步简化为 PR 轻量 5 作业并行、`master` 串行并发组及 Nightly 分流。
