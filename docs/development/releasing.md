# 维护与发布准备

## 依赖更新

依赖升级使用单独 PR，说明变更动机及平台影响。Python 更新 pyproject.toml 后执行 uv lock；UI 更新 package.json 后使用 npm 更新锁文件；Rust 更新根目录 workspace 唯一的 Cargo.lock。开发工具范围和受控 ECU 锁是不同契约，不能仅修改 README。

每次升级运行相关构建、lint 和测试、基础行为测试及受影响的专用验收。不要将不相关的包更新混入功能修改。

## CI 工作流

所有工作流都在 GitHub 托管 runner 上运行，仓库不使用自托管 runner。工作流按反馈速度分层（[ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)）：

- **`Development checks`（`.github/workflows/checks.yml`）**：
  - **PR 层**：按改动路径在纯 Linux（`ubuntu-24.04`）并行启动 `lint`、`python`、`rust-core`、`ui`、`desktop-linux`、`c-analysis-linux` 与分片并行的 `c-native-linux` 作业，由 `CI required` 汇聚为唯一必需检查。其中 `c-analysis-linux` 覆盖 Clang 编译、`clang-tidy`、Cppcheck MISRA 单树 0 告警以及离线 `CMake + Ninja + CTest` 交付验证，`c-native-linux` 按 4 分片并行运行原生 C99 套件（见[原生测试](testing/native.md)与[生成 C 的静态检查](testing/generated-c.md)）。
  - **`master` 合并后层**：在 `master` 推送时开启 `cancel-in-progress: true`，自动运行 Windows 原生测试（`native-windows`）、双平台原生 OS 套件（`native-os`）、Windows 桌面构建与测试（`desktop-windows`）以及双平台桌面端到端场景（调用 `.github/workflows/desktop.yml`）。桌面端到端不纳入 PR 必需检查 `CI required`，每个平台构建一次后执行全部核心旅程并上传 `desktop-<os>` 结果目录；它不覆盖安装包的安装与离线验收。
- **`Extended checks`（`.github/workflows/extended.yml`）**：每日定时与手动触发，覆盖次要 Python／macOS 矩阵、Linux／Windows 四样本全量零 Python 离线 CMake 接收验证（`receiver`）、Bounded Fuzzing（`fuzz`），并调用官方对照与手动桌面验收。
- **`Official archive comparison`（`.github/workflows/acceptance.yml`）**：由 `extended.yml` 调用或手动触发，运行时从 `autosar.org` 下载官方档案并按 `core/resources/official.json` 的哈希校验，不属于必需检查；触发方式与失败查看方法见[官方对照](testing/official.md)。维护者需关注定时运行的失败通知；站点更换 TLS 证书链时，审阅新证书链后更新固定中间证书指纹，不能关闭证书校验。官方档案严禁提交进仓库、作为 artifact 上传或输出到日志。
- **`Coverage reports`（`.github/workflows/test-coverage.yml`）**：每日定时与手动触发，在 Linux 上生成覆盖率报告与架构图并发布至 GitHub Pages（见[覆盖率报告](testing/coverage.md)）。
- **`Release desktop bundles`（`.github/workflows/release.yml`）**：统一负责 `stable` 与 `nightly` 双通道桌面安装包构建、GitHub Releases 发布与签名 OTA 更新（见下节）。网络隔离下的安装与离线验收目前没有自动入口。

## 发行版本与双通道自动更新

工作台支持 `stable`（稳定版）和 `nightly`（每日构建）双发布通道，由 `.github/workflows/release.yml` 统一构建 Windows（`stable` 为 `nsis` + `msi`，`nightly` 因 MSI/WiX 版本号限制仅构建 `nsis`）与 Linux（`appimage` + `deb`）安装包并发布到 GitHub Releases：

- **稳定版（`stable`）**：推送 `v*.*.*` 标签（自动排除 `v*-nightly.*`）或手动触发 `channel=stable` 时构建并发布为正式 Release（`latest`），客户端默认检测 `releases/latest/download/latest.json`。
- **每日构建（`nightly`）**：采用不可变版本化 Pre-release 与独立轻量 OTA 更新指针，由 `tools/python/src/autosar_tooling/release_channel.py` 与 `release_updater.py` 协同执行：
  - **触发与去重**：每日早晚两次错峰巡检（`23 0,12 * * *`，UTC 00:23 / 12:23，北京时间 08:23 / 20:23）；定时触发前对比 `master` HEAD 与最近一个已发布（非 Draft）`v*-nightly.*` 对应的提交 SHA，无新提交时直接跳过（手动 `workflow_dispatch` 始终执行构建）。
  - **不可变版本与增量变更日志**：每次构建生成独立版本 `<major>.<minor>.<patch+1>-nightly.<YYYYMMDD>.<run_number>`、标签 `v<version>` 与标题 `Autra Nightly <version> (<short_sha>)`。`prepare` 阶段先创建 Draft Release 并以最近一个已发布 `v*-nightly.*`（若尚无则回退至最新已发布 `v*` 稳定版，绝不选用 `nightly` 指针）为基线调用 GitHub `releases/generate-notes` 生成增量 PR 变更清单；待 Linux 与 Windows 全部构建上传完成后再正式公开，避免构建期间出现 404 真空期。
  - **固定 `nightly` OTA 更新指针**：保留固定 `nightly` Pre-release（标题 `Autra Nightly Update Feed`）作为轻量更新索引，绝不删除重建或强推 `nightly` 标签。本次不可变 Nightly 公开且 `latest.json` 校验所有平台下载链接均指向本次不可变标签后，将 `latest.json` 以 `--clobber` 同步至 `nightly` 指针、清理其上任意历史非 `latest.json` 资产并再次校验，确保已安装的 `v0.1.0` 及旧版客户端通过 `releases/download/nightly/latest.json` 无缝发现并下载最新不可变版本。
  - **历史保留策略**：发布与指针更新成功后，按发布时间倒序仅扫描已发布的 `v*-nightly.*` Pre-release，默认保留最近 15 个版本，自动删除超出部分的旧 Nightly Release 及对应远程标签（绝不误删 `stable`、Draft 或 `nightly` 指针）。

### 启用应用内签名更新（一次性配置）

1. 本地生成 minisign 密钥对：`npx @tauri-apps/cli signer generate -w ~/.tauri/autra.key`
2. 将私钥全文配置到仓库 Secret `TAURI_SIGNING_PRIVATE_KEY`（如设口令，再配置 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）。
3. 将公钥写入 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`。

未配置 `TAURI_SIGNING_PRIVATE_KEY` 时，`release.yml` 仍正常构建并发布各平台安装包，仅跳过 `.sig` 签名与 `latest.json` 生成；配置完成后自动启用完整签名更新。本地构建仍使用 `npm run tauri --prefix ui -- build`，产物位于 `target/release/bundle/`。

正式版本升级时需同步 `core/Cargo.toml`、`src-tauri/Cargo.toml`、`ui/package.json`、`pyproject.toml` 和 `src-tauri/tauri.conf.json`，并更新对应锁文件。

## 许可与分发

项目原创代码与文档采用 [Apache-2.0](../../LICENSE)，分发时附带 [NOTICE](../../NOTICE)。生成源码工程和桌面包携带这些文件，Python 分发包在许可目录包含它们。发布前按 [许可说明](licensing.md) 核对实际打包的第三方素材、技能、依赖、内核及其原始声明。

历史权利调研记录保存在 Git 历史中。分发前需核对具体内容的授权与条款，官方规范档案不随源码包或安装包分发。
