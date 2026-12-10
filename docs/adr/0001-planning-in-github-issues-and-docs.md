# 0001. 规划与任务跟踪从 BMad 迁到 GitHub Issues 与 docs

## 背景

早期的 `_bmad-output/` 工件混合了有效约束、实施流水与 Epic/Story 编号，导致接手者需通读历史才能分辨现行规则，且编号渗入代码与交付身份。

## 决策与不变量

1. **现行架构与不变量**写在 `docs/architecture/`，随代码维护。
2. **重大决定**按 Nygard 格式写入 `docs/adr/NNNN-*.md`，一决一文；被取代时新增 ADR 并更新旧 ADR 状态，不改写历史正文。
3. **标准基线与模块义务**写在 `docs/standards/`。
4. **待办、缺陷与验收**使用 GitHub Issues、Milestones 与 PR；验证证据留 PR，不另建台账。
5. `_bmad-output/` 以 Git 标签 `planning-archive-2026-10` 封存后移出主线，BMad 代理技能一并移除。

## 否决与后果

- 否决继续维护 `_bmad-output/`：避免双轨状态源和代理工具耦合。
- 仅迁入 `docs/` 或 ADR 的约束继续有效；当前状态以代码、CI 与 GitHub Issues 为唯一准绳。

## 状态

已接受（2026-10）。
