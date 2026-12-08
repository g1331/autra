# 0034. 工程提效、高速 CI、CMake 交付与单树 MISRA 基线

- 状态：已接受（实施中）
- 取代／修订：取代 [0026](archive/0026-project-source-acceptance-preserves-raw-analysis.md)、[0027](archive/0027-misra-compliance-track.md)、[0032](archive/0032-pr-checks-and-master-validation.md)、[0033](archive/0033-c-diagnostic-fingerprints.md)；修订 [0004](0004-freertos-kernel-with-own-os-semantics.md)、[0016](0016-generated-project-layout-by-ownership.md)、[0025](0025-misra-layered-scope.md)

## 背景

在完成 R11 通信基线、准备进入 R7/R18（诊断、Dem、NvM、Fee）与 R8（网络管理）前，开发与 CI 已被大量过度防御的元基础设施阻塞：

- 代码 PR 触发 38 个 runner 与约 70 份工件；`master` 每次 push 触发最多 79 个 runner，撞穿 GitHub 托管 20 并发配额，导致连续 PR 长时间排队。
- C 静态分析维护双树 `HEAD^1` 二次编译、6 趟 GCC 预处理、宿主机包管理器全盘头扫描与 2.5 MB 不可读哈希指纹表。
- 交付包在已有 `CMakeLists.txt` 之外叠加 4 套重叠封存清单，单次构建重复哈希同一批文件最多 10 遍；`core/build.rs` 每次修改 Rust 源码都重跑 30 次 `git apply` 并把 1.9 MiB 源码自打包进二进制自我验签。
- 本地开发依赖 `VCPKG_ROOT`/`LIBCLANG_PATH` 与 5 个硬性绝对路径 `AUTOSAR_*` 环境变量，并锁死宿主机编译器二进制 SHA-256。

## 决定

采用以下 7 条第一性原理工程基线，分阶段落地：

### 1. CI 分层与并发预算

- **PR 层（目标 3–5 分钟，约 5 个纯 Linux 并行作业）**：`lint`、`rust-core`、`ui`、`c-native-linux`、`desktop-linux` 全部按改动路径并行启动，取消人为 `needs:` 串行等待；`CI required` 仍作为唯一必需汇总检查。
- **`master` 合并后层**：运行 Windows 原生测试、Windows 桌面构建与双平台桌面 E2E，并启用 `concurrency: { group: checks-master, cancel-in-progress: true }`，避免连续合并占满 20 并发配额。
- **Nightly 层**：覆盖率（`test-coverage.yml`）、模糊测试、官方对照、Sanitizers 与次要 Python/macOS 矩阵（`extended.yml`）按每日定时与手动触发执行。
- **排障设施按需启用**：Windows ETW/`typeperf`、Linux `bpftrace`/ELF 偏移探针与自定义告警 Issue 机器人不再常驻 CI；workflow 校验交给 `actionlint`/`zizmor`，不再维护抓取 YAML 文本的单元测试。

### 2. 双通道发版与工作台桌面 OTA

- 将安装包构建从旧指纹门禁解绑，通过 GitHub Releases 区分 **`stable`**（`v*` tag）与 **`nightly`**（滚动预发布）双通道自动分发 Windows/Linux 可执行包。
- 桌面工作台接入 Tauri 官方 `tauri-plugin-updater`，客户端直连对应通道的静态 `latest.json`（零自建服务器、离线静默不报错、设置页可切换通道并一键升级重启）。

### 3. 交付包以标准 `CMakeLists.txt + Ninja + ctest` 为唯一构建入口

- 生成工程按清晰所有权分层（`bsw/`、`os/`、`kernel/`、`generated/`、`app/`），重新生成只覆盖非 `app/` 目录。
- 退役包内 Python 封存防篡改体系（4 套哈希清单 10 遍校验、`ecu_tools/` 串行构建器、山寨 `cached_compile.py` 与交接封存演练脚本）；原生测试统一走 CMake + Ninja 并行增量构建。

### 4. FreeRTOS 补丁直接合入 `third_party/freertos/`

- 将生产补丁直接合入 `third_party/freertos/` 源码（保留上游 V11.3.1 提交元数据与 `patches/` 归档仅用于上游升级对照），构建期彻底消除 `git apply` 与 `git` 依赖。

### 5. MISRA 回归源码行内 `cppcheck-suppress` + 单树 0 告警

- C 静态分析直接消费 CMake 导出的 `compile_commands.json`，运行 `clang -Werror`、`clang-tidy` 与固定版本 `cppcheck --addon=misra --inline-suppr --error-exitcode=1`（加轻量 `malloc`/直接建线程检查）。
- 合理偏差直接写在源码行旁注释中（与 `MR12` 依据合一），主机仿真层与未改动上游 `kernel/` 走标准排除路径，系统头用 `-isystem` 屏蔽。
- 退役双树 `HEAD^1` 扫描、加密指纹表、宿主机 `dpkg`/`pacman` 扫描、`c_acceptance`/`c_sdk`/`c_fingerprint`/`c_disposition`/`c_rename`/`c_preprocessor`/`c_baseline`/`c_gate`/`c_comparison`/`c_retention` 及 2.5 MB 哈希 JSON；发版/认证需要偏差台账时从源码注释导出。

### 6. 本地零环境变量上手与精简工具链

- `libxml` 与 `zip` 移入 `official-oracles` 可选 feature；删除 `core/build.rs` 中的源码自打包（1.9 MiB）与 `rules.rs` 运行时自我验签；将 `runtime/`/`third_party/freertos/` 抽入独立 `core-assets` crate。
- 废除 `runtime/os/toolchain*.json` 的精确二进制 SHA-256 锁，改为校验编译器可用性与目标/最低版本；原生工具默认从 `PATH` 自动发现，环境变量仅作可选覆盖。
- 退役 `dev.local.toml`、`doctor`/`diagnostics.py` 与厚重私有外壳 CLI，日常入口统一为标准生态命令与透明 `justfile`。

### 7. 清理非业务负担与面向 R7/R8 拆分

- 移除不再使用的 `impeccable` 技能及 `.codex/hooks.json`；精简 `quality.py`（消除逐文件 `git diff`、放宽文档 64 KiB、仅保留 `README`/`SECURITY` 双语同步、原型期不拦截 `CHANGELOG.md`）。
- 桌面 E2E 剥离 GCC 编译与 HostBatch 跑批，合并为 3–4 个核心 GUI/IPC 旅程（目标 3–5 分钟）。
- 按 AUTOSAR 模块边界拆分 `core/src/integration/` 上帝函数、`src-tauri/src/workbench.rs` 与 `runtime/os/src/Os_Backend.c`，并为文档确立短段落、正向表达、单一事实来源的写作规范。

## 保留的不可妥协底线

1. 配置解析与 C 生成保持确定性与拒绝非法输入。
2. 生成 C 与运行时继续通过 GCC/Clang `-Werror`、`clang-tidy`、`cppcheck --addon=misra`、Sanitizers 与真实行为测试。
3. 用户 `app/` 源码在重新生成时不被覆盖。
4. 官方 AUTOSAR PDF/ZIP 严禁入库（继续由自动检查拦截），第三方 FreeRTOS MIT 声明完整保留。

## 实施路线

按 4 个阶段、11 个独立 PR 顺序推进，每合入一个 PR `master` 保持绿色：

1. **阶段 0（CI 先行 + 双通道发版 OTA）**：PR 0.1 ADR/门禁减负/删 `impeccable` → PR 0.2 极简 5 作业 PR CI 与 Nightly 分流 → PR 0.3 `stable`/`nightly` 双通道发版与工作台 OTA。
2. **阶段 1（本地编译与零环境变量）**：PR 1.1 FreeRTOS 合源码、`core/build.rs` < 60 行、`libxml` 门控与 `PATH` 自动发现 → PR 1.2 合并测试二进制、删 `bindings.production.ts`、瘦身 `fuzz/corpus/` 与透明 `justfile`。
3. **阶段 2（CMake + 单树 MISRA + 文档重写）**：PR 2.1 交付包全面转向 CMake 并退役封存体系 → PR 2.2 行内 `cppcheck-suppress` + 0 告警并删除 ~2 万行元代码 → PR 2.3 文档收口、文风重写与 `messages.json` 减负（承接 #509）。
4. **阶段 3（R7/R8 结构扩容与 E2E 提速）**：PR 3.1 拆 `core/src/integration/` 与 `workbench.rs` → PR 3.2 桌面 E2E 压至 3–5 分钟 + `u64` 乐观锁 + 前端 slice store → PR 3.3 拆 `Os_Backend.c` 与运行时测试卫生。
