# 状态与所有权不变量

本篇属于[架构](README.md)，以下约束当前有效，修改相关代码时不得削弱。

## 配置与身份

1. **原字节是唯一配置权威**（[ADR 0003](../adr/0003-original-bytes-and-single-validated-plan.md)）：多文件 R24-11 ARXML 原字节与工程 manifest 是唯一持久配置；对象图与索引为可重建派生物，不序列化回 XML。未修改文件不重写，未支持但有效内容原样保留。
2. **稳定身份由后台分配**：`workspaceEpoch`、`sourceId`、`objectId`、`fieldId` 为不透明字符串（`objectId` 跨改名保持，删除不复用）；前台仅回显，不生成业务 ID。
3. **原子 ChangeSet 唯一入口**：`prepareChange` 只读返回影响与 `changeRevision`；`applyChange` 在串行 gate 内重核身份后原子发布，改名同步更新入站引用，无法确定影响或恶化约束即拒绝。
4. **安全保存**：经 `PreparedSave`（原文摘要、`create_new` staging、备份与恢复）与 manifest 同事务提交；外部修改或规则变化使旧确认失效；恢复失败保留备份与错误状态，不报 clean。
5. **规则身份**：`RuleSetIdentity={release,rulesVersion,sha256}` 绑定内置规则与模块定义（[ADR 0006](../adr/0006-builtin-rules-without-official-archives.md)），不可由设置或环境替换；扩展定义 `{catalogId,release,version,sha256}` 仅约束实际消费者。
6. **诊断分范围与状态**：分为 `source-safety`、`schema`、`definition`、`target-generation`，状态区分 `passed`/`failed`/`unsupported`/`not_run`。编辑保留未变的旧 definition 违规（含 `MULTIPLICITY_LOWER`），新增或恶化即拒绝；生成要求目标闭包全通过。

## 计划与生成

7. **唯一验证计划**：所有生成器仅消费私有不可变 `ValidatedIntegrationPlan`，不重解析 XML 或补默认关系；对象以完整路径＋实例关联，句柄与符号确定性分配，外部符号与产物恰有一个生产者。
8. **身份分层**：模板、profile、交接格式与 target 互不推导；组件身份为（类型路径，composition 原型路径），网络映射显式对齐信号/PDU/帧/通道边界。
9. **调度核定**：每个周期实体恰有一个调度调用者，同 OS event 下核定周期与相位一致；C 名字检查覆盖参数与函数体引用的运行时符号。
10. **生成确定性纯函数**：同输入生成同字节；普通生成不运行编译器、不读官方档案、不联网。

## 应用源码、预览与交付

11. **live 与 sealed 分离**（[ADR 0007](../adr/0007-live-and-sealed-application-source.md)）：live 源属用户，永不在生成器可写集内；`standalone-virtual-ecu` 交付包 `app/` 为不可变快照，被篡改快照一律拒绝；`config-only` 仅生成标准 AUTOSAR 配置与模板层，不要求初始化 live 应用源码且零包含主机仿真头/胶水。
12. **create-only 初始化**：仅创建尚不存在的 live 成员，已有文件绝不覆盖。
13. **预览确认失效**：绑定 ARXML、manifest、live C、规则与定义身份；任一变化使旧确认与旧 build/run 结果失效。
14. **目录所有权与交付边界拒绝**（[ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)）：`generated/`、`common/`、`bsw/`、`mcal/`、`os/`、`kernel/`、`integration/`、`inputs/`、`meta/` 和根目录的 `CMakeLists.txt`、`.clangd` 等交付文件由生成器管理（含 `standalone-virtual-ecu` ↔ `config-only` 同目录切换时清理旧模式受控层），用户 `app/`、`.git/`、IDE 与构建目录原位保留；拒绝写入无关目录、源内路径或符号链接/reparse point。交接元数据不写绝对路径、密钥或官方规范。
15. **ABI 与第三方身份审阅**：`core-assets` 构建期嵌入资产与 FreeRTOS 摘要；公开 ABI、布局与交付格式变化须审阅并写入 CHANGELOG，不以摘要重算替代契约审阅。

## 工作台状态

16. **双所有者**：后台 `Session` 与前台 reducer 各自唯一拥有状态，immutable snapshot + 序列化 staging 阻止过期发布；表面组件不持配置副本。
17. **长任务受管**：长任务走 `Operation` 串行 mutating gate；取消先使结果失效再等待 `ProcessOwner` 关闭进程树；解析校验不在 GUI 线程（单输入上限 50 MiB）。
18. **状态分层呈现**：已保存、已校验、已生成、已构建、主机已运行、目标已验证独立呈现，互不外推。
