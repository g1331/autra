# 官方对照

`official` 测试二进制（`--features official-oracles`）将内置规则、模块定义与 OS 描述对照 R24-11 官方 XSD、ECUC MOD 及建模示例。档案地址与 SHA-256 登记于 `core/resources/official.json`，受许可限制严禁入库或作为 CI artifact 上传：

```sh
uv run --locked python -m autosar_tooling fetch-official
```

## 校验与工作流约束

- **不变量**：已存在档案仅校验哈希不覆盖；禁止 HTTP 重定向；最多 3 次传输重试（1s/2s 退避、60s 超时）；`www.autosar.org` 缺中间证书时由 `autosar_tooling/official.py` 校验固定 Starfield G2 指纹，站点换证须审阅后更新指纹，严禁关闭 TLS 校验。
- **夹具摘要**：改动 `core/tests/fixtures/echo-application` 等登记摘要的夹具时须同步更新 `manifest.json` 并运行 `official` 套件；用可证伪诊断（如 `UNRESOLVED_REF`）断言，不以“无 Error”代替。
- **CI 策略**：`acceptance.yml` 独立于 `CI required`（由 `extended.yml` 定时或改动规则/定义/标准文档时调用）；`CI required` 仅离线运行 `autosar_tooling requirements` 核算已提交清单。
