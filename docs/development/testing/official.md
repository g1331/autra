# 官方对照

`official` 二进制把内置规则、模块定义和生成的 OS 描述与 R24-11 官方 XSD、ECUC MOD 及建模示例档案比较。档案受 AUTOSAR 条款限制，不入库、不随产品分发；这三份档案与条款核算用的 `AUTOSAR_CP_MOD_SpecificationsARXML.zip` 的地址、默认位置、环境变量和 SHA-256 登记在 `core/resources/official.json`。本机用下面的命令下载到登记位置（已设置 `AUTOSAR_XSD_ARCHIVE`／`AUTOSAR_MOD_ARCHIVE`／`AUTOSAR_SAMPLE_ARCHIVE`／`AUTOSAR_SPECIFICATIONS_ARCHIVE` 时下载到它们指向的位置）：

```powershell
uv run --locked python -m autosar_tooling fetch-official
```

已存在的文件只校验、不覆盖，哈希不一致即失败；新下载的文件哈希不一致时丢弃。`www.autosar.org` 在 TLS 握手中不发送中间证书（Windows 的 Schannel curl 同样不会自动补全），命令从证书 AIA 地址取得 Starfield Secure Certificate Authority - G2，校验固定指纹后与系统信任库一起使用，不关闭证书校验。站点更换证书后指纹校验会失败，需审阅新证书链后再更新 `autosar_tooling/official.py` 中的固定值。

档案和中间证书都只从登记的 URL 获取，收到 HTTP 重定向即失败。连接拒绝、连接重置、套接字超时或临时 DNS 故障最多尝试 3 次，两次重试分别等待 1 秒和 2 秒，每次仍使用 60 秒套接字超时。HTTP、TLS 和哈希校验失败立即退出。网络失败日志记录 URL、尝试次数和原始异常，并在适用时附 URL 主机的 DNS 查询结果。DNS 地址可用来比对故障现场，实际 TCP 对端还取决于 runner 的代理和出站网络。

CI 中的 `Official archive comparison`（`acceptance.yml`）在 GitHub 托管的 `ubuntu-24.04` 与 `windows-2025-vs2026` runner 上运行 `fetch-official`、`cargo test --locked -p autosar-config-core --features official-oracles --test official --no-fail-fast` 和条款处置核算（见[标准基线 §5](../../standards/README.md#5-条款处置与核算)）：`core/resources/requirements/` 中已提交清单的文档从档案做完整检查，并核对清单与档案一致；其余被引用的文档只检查失效引用，列表在工作流的 `Requirement dispositions` 步骤中。档案按 `official.json` 的哈希存入本仓库的 Actions 缓存，不作为 artifact 上传，日志只记录路径和哈希。触发方式：

- 手动运行（`workflow_dispatch`）；
- 由 [`Extended checks`](README.md#ci-分层总览)（`extended.yml`）调用：每日定时（UTC 19:00）全量运行、手动全量运行，或被复用调用且修改了 `core/src/definitions*`、`core/src/schema.rs`、`core/src/rules*`、`core/resources/official.json`、`core/resources/requirements/`、`core/tests/official/`、`docs/standards/`、下载或核算入口或该工作流时执行。

未登记文档的测试编号引用变化只在上述触发条件下检查，模块整改 PR 应在本地运行核算。

修改 `core/tests/fixtures/echo-application` 等登记了字节摘要的夹具时，同步其 `manifest.json`，并在本地运行 `official` 套件。官方样例只在内置规则覆盖范围内断言，用能证伪的具体诊断（如跨文件 `UNRESOLVED_REF`）证明目标性质，不以“无 Error”代替。

站点长期不可用（停服、证书或访问限制）时的备用来源：维护者的私有仓库 `g1331/autsaro-official-specs` 按版本 Release（如 `R24-11`）保存同一批官方文件及官方清单，`specs.py verify|restore` 校验与还原；只读凭据已登记为本仓库的 Actions secret `OFFICIAL_SPECS_TOKEN`。目前没有接入工作流；需要切换时改 `acceptance.yml` 的下载步骤，哈希仍按 `official.json` 校验。

官方对照工作流独立于 `CI required`。外部站点不可用时，合并仍由必需检查决定，PR 上可单独查看对照结果。清单过期由官方对照工作流发现。下载、证书或哈希失败时，`Download and verify official archives` 步骤标注 `Official archives unavailable` 并停止对照。测试失败标注 `Official comparison failed`，核算失败标注 `Requirement dispositions failed`。

`CI required` 的 `quality` 任务运行 `uv run --locked python -m autosar_tooling requirements`，按已提交的清单离线核算条款处置。仅修改 `docs/standards/` 的 PR 也会运行此检查。本地可直接运行同一命令，并按[最小有效反馈](feedback.md)运行 `just check` 和 `uv run --locked python -m autosar_tooling quality --scope all --merge-base origin/master`。
