# 维护与发布准备

## 依赖更新

依赖升级使用单独 PR，说明变更动机及平台影响。Python 更新 pyproject.toml 后执行 uv lock；UI 更新 package.json 后使用 npm 更新锁文件；Rust 更新根目录 workspace 唯一的 Cargo.lock。开发工具范围和受控 ECU 锁是不同契约，不能仅修改 README。

每次升级运行相关构建、lint 和测试、基础行为测试及受影响的专用验收。不要将不相关的包更新混入功能修改。

## CI 工作流

所有工作流都在 GitHub 托管 runner 上运行，仓库不使用自托管 runner。基础 checks 工作流包含离线接收兼容性：`native-delivery` 在 Linux 与 Windows 上用 Python 3.11 运行全部四个移动后的生成包；Extended 在两平台运行完整版本与样本矩阵（见[测试说明](../development/testing/native.md)）。网络隔离下的安装与离线验收目前没有自动入口。

官方对照工作流 acceptance 运行时从 autosar.org 下载官方档案并按 `core/resources/official.json` 的哈希校验，不属于必需检查；触发方式与失败的查看方法见[测试说明](../development/testing/official.md)。维护者需关注定时运行的失败通知。站点更换 TLS 证书链时，下载入口固定的中间证书指纹会失效：审阅新证书链后更新指纹，不能关闭证书校验。官方档案不能提交进仓库、作为 artifact 上传或输出到日志。

原生 GUI 场景由 Development checks 按路径调用 desktop 工作流，每个平台构建一次，供两个场景分片使用，并纳入 `CI required`；Extended 不重复自动执行，手动入口保留。上传场景结果目录；它不覆盖安装包的安装与离线验收。bundles 工作流见下节。

## 发行版本与双通道自动更新

工作台支持 `stable`（稳定版）和 `nightly`（每日构建）双发布通道，由 `.github/workflows/release.yml` 统一构建 Windows（`stable` 为 `nsis` + `msi`，`nightly` 因 MSI/WiX 版本号限制仅构建 `nsis`）与 Linux（`appimage` + `deb`）安装包并发布到 GitHub Releases：

- **稳定版（`stable`）**：推送 `v*` 标签（如 `v0.2.0`）或手动触发 `channel=stable` 时构建并发布为正式 Release（`latest`），客户端默认检测 `releases/latest/download/latest.json`。
- **每日构建（`nightly`）**：每天定时（UTC 20:00）检查 `master` 是否前进，有新提交时自动生成 `<major>.<minor>.<patch+1>-nightly.<YYYYMMDD>.<run_number>` 版本并滚动更新 `nightly` pre-release，客户端检测 `releases/download/nightly/latest.json`。

### 启用应用内签名更新（一次性配置）

1. 本地生成 minisign 密钥对：`npx @tauri-apps/cli signer generate -w ~/.tauri/autsaro.key`
2. 将私钥全文配置到仓库 Secret `TAURI_SIGNING_PRIVATE_KEY`（如设口令，再配置 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）。
3. 将公钥写入 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`。

未配置 `TAURI_SIGNING_PRIVATE_KEY` 时，`release.yml` 仍正常构建并发布各平台安装包，仅跳过 `.sig` 签名与 `latest.json` 生成；配置完成后自动启用完整签名更新。本地构建仍使用 `npm run tauri --prefix ui -- build`，产物位于 `target/release/bundle/`。

正式版本升级时需同步 `core/Cargo.toml`、`src-tauri/Cargo.toml`、`ui/package.json`、`pyproject.toml` 和 `src-tauri/tauri.conf.json`，并更新对应锁文件。

## 许可与分发

项目原创代码与文档采用 [Apache-2.0](../../LICENSE)，分发时附带 [NOTICE](../../NOTICE)。生成源码工程和桌面包携带这些文件，Python 分发包在许可目录包含它们。发布前按 [许可说明](licensing.md) 核对实际打包的第三方素材、技能、依赖、内核及其原始声明。

权利研究及待核事项见 docs/research/autosar-platform/open-source-rights.md。分发前需核对具体内容的授权与条款，官方规范档案不随源码包或安装包分发。
