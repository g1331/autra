# 0017. 在测试中记录条款处置

## 背景

将 R24-11 条款定位与处置全部手写进静态文档表格容易与真实测试脱节，使无效引用或被删测试长期遗留。

## 决策与不变量

1. 以 R24-11 `AUTOSAR_CP_MOD_SpecificationsARXML.zip` 为清单来源，固定档案 SHA-256 与各条款生命周期状态；`docs/standards/*.json` 保存离线可核算清单。
2. 测试即证据，使用可机器扫描的标记：
   - 单条款测试：`test_<编号>_<行为>`（C/Rust/Python 定义处）；
   - 多条款测试：`Verifies: <编号列表>`；
   - 配置拒绝测试：`Rejects: <ECUC 编号列表> => <受控条款列表>`（须走正常输入入口，删掉证据则条款重新变为未处置）；
   - 通用文档（如 `SWS_BSWGeneral`）按模块限定：`Verifies[CanIf]:`、`Rejects[CanIf]:` 或全模块 `[*]`。
3. `docs/standards/` 模块篇仅记录归属（`不适用（归属：…）`）、开放差距（`差距 #<Issue>：`）、规范冲突裁决与 MISRA 记录。
4. `autosar_tooling requirements` 在离线检查中验证无失效引用、无未处置条目且所有配置条件均有拒绝测试。

## 否决与后果

- 否决脱离可执行测试维护静态全量处置表，避免文档与测试覆盖漂移。

## 状态

已接受（2026-10-13），随 [#868](https://github.com/g1331/autra/issues/868) 修订并全面上线。
