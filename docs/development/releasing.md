# 维护与发布准备

## 依赖更新

- 依赖升级使用单独 PR，同步锁文件（`Cargo.lock`、`ui/package-lock.json`、`uv.lock`），`clang-format` 与 `clang-tidy` 须保持同 LLVM 版本（`quality` 强制校验）。

## CI 分层（`.github/workflows/`）

所有工作流仅使用 GitHub 托管 runner（[ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)）：

- **`checks.yml`**：PR 按路径并行运行 Linux 轻量作业（`lint`、`python`、`rust-core`、`ui`、`desktop-linux`、`linux-it-export` 共享导出、`c-analysis-linux` 两组并行、`c-native-linux` 4 分片）、Windows 拆分作业（`core-windows`、`python-windows`、`desktop-windows`）及触及 C 链时的 3 分片 `native-windows`，汇总为 `CI required`，与 `Pull request title` 的 `Check PR title` 同为 `master` 分支保护所需的状态检查；`master` push 启用 `cancel-in-progress: true`，补跑完整 6 分片 Windows 原生、`native-os` 与双平台 E2E（`desktop.yml`）。
- **`extended.yml` / `acceptance.yml` / `test-coverage.yml`**：每日定时与手动触发，运行次要矩阵、离线 CMake `receiver`、Bounded Fuzzing、官方档案对照（见[官方对照](testing/official.md)）及覆盖率报告（见[覆盖率](testing/coverage.md)）。官网更换 TLS 证书链时须先核验新证书再更新 `official.py` 中间证书指纹，禁止关闭证书校验。

## 双通道发版与桌面 OTA（`release.yml`）

构建 Windows（`stable` 为 `nsis`+`msi`，`nightly` 因版本号约束仅 `nsis`）与 Linux（`appimage`+`deb`）：

- **`stable`**：推送 `v*.*.*` 标签（排除 `v*-nightly.*`）或手动 `channel=stable` 发布正式 Release（`latest`），客户端默认检测 `releases/latest/download/latest.json`。
- **`nightly`**：每日两次巡检（`23 0,12 * * *`），仅当 `master` HEAD 相对最近已发布 `v*-nightly.*` 有新提交时触发。生成不可变版本 `<major>.<minor>.<patch+1>-nightly.<YYYYMMDD>.<run_number>`，先以 Draft 收集双平台产物后公开，再校验并更新固定 `nightly` OTA 指针的 `latest.json`（绝不删除或强推 `nightly` 标签），滚动保留最近 15 个已发布 Nightly。
- **应用内签名更新**：配置仓库 Secret `TAURI_SIGNING_PRIVATE_KEY`（及可选口令）与 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`；未配置私钥时仅跳过 `.sig` 与 `latest.json`，照常构建安装包。

### 版本同步

正式升版时，以 `src-tauri/tauri.conf.json` 的数字版本 `X.Y.Z` 为准。`quality` 会核对以下版本，并拦截旧代号头文件回潮。

- Rust 包清单 `core/Cargo.toml`、`cli/Cargo.toml` 和 `src-tauri/Cargo.toml`。
- 前端和 Python 工具清单 `ui/package.json` 和 `pyproject.toml`。
- `runtime/common/include/Autra_Version.h` 的 `AUTRA_SW_*` 和 `runtime/bsw/comm/ComM/src/ComM.c` 的 `COMM_C_SW_*` 源端快照。

升版时还须同步提交 `Cargo.lock`、`ui/package-lock.json` 和 `uv.lock`。发版工作流在构建副本中将 Tauri 配置、上述三个 Rust 包及其 `Cargo.lock` 条目同步到本次发布版本。打包 CLI 前，`autra --version` 的输出去除首尾空白后必须等于 `autra <发布版本>`。

## 许可与分发

原创代码与文档采用 [Apache-2.0](../../LICENSE)（附 [NOTICE](../../NOTICE)），生成工程与桌面包须携带对应许可；官方 AUTOSAR 档案严禁随源码或安装包分发（见[许可说明](licensing.md)）。
