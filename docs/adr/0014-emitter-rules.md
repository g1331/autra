# 0014. Emitter 规则

## 背景

早期生成逻辑混用 `.c.in` 模板、字符串拼接与对已生成 C 的二次 `.replace()` 修补，导致同一文件归属不清、配置语义分散，且大量 `unwrap`/`panic` 以崩溃代替诊断。

## 决策与不变量

1. **单文件单生成方**：生成前登记输出路径与 emitter，多个 emitter 写入同一路径在生成前拒绝；跨模块汇总内容（MemMap、SchM 声明、类型）在计划阶段收口。
2. **不回读、不修补已生成 C**：emitter 只消费 `ValidatedIntegrationPlan`，禁止在已生成文本上搜索替换或追加。
3. **不 panic**：无法满足的配置条件返回定位到源对象的 `PlanDiagnostic`；生成与集成模块对 `unwrap_used`、`expect_used`、`panic` 执行 Clippy deny。
4. **结构调整不改产物**：重构 emitter 时须重生成代表性样本比对产物；不引入通用 pass manager 或第二套持久中间模型。

## 否决与后果

- 否决模板二次文本补丁和 `panic` 捷径，确保每个输出文件责任单一、配置错误可定位。

## 状态

已接受（2026-10-11），已实施。
