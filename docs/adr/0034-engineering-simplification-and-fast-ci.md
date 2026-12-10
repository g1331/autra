# 0034. 工程提效、高速 CI、CMake 交付与单树 MISRA 基线

## 背景

在进入 R7/R8 与 R30 阶段前，CI 并发撞穿 GitHub 配额，双树 `HEAD^1` C 分析与 2.5 MB 指纹表、四套重叠封存清单、构建期重复 `git apply` 与硬编码本机环境变量严重拖慢开发迭代。

## 决策与不变量

1. **CI 三层分流**：PR 层按路径并行运行轻量 Linux 作业（`CI required` 为唯一必需门）；`master` 合并后以 `concurrency: { group: checks-master, cancel-in-progress: true }` 运行 Windows 原生、桌面双平台与 E2E；Nightly 运行覆盖率、Fuzz、Sanitizers 与官方对照。workflow 校验交给 `actionlint`/`zizmor`。
2. **双通道发版与桌面 OTA**：GitHub Releases 区分 `stable`（`v*`）与 `nightly` 通道，桌面端接入 `tauri-plugin-updater` 直连静态 `latest.json`（零自建服务端，离线静默）。
3. **CMake 为唯一构建入口**：交付包统一使用 `CMakeLists.txt + Ninja + ctest` 按所有权目录构建，退役包内私有串行构建与多重重叠封存清单。
4. **FreeRTOS 补丁直接合入源码**：生产补丁直接合入 `third_party/freertos/`（保留上游提交元数据与 `patches/` 归档仅用于升级对照），消除构建期 `git apply`。
5. **单树 MISRA 零告警**：C 静态分析直接消费 CMake `compile_commands.json`，运行 `clang -Werror`、`clang-tidy` 与固定版本 `cppcheck --addon=misra --inline-suppr --error-exitcode=1`；合理偏差写在源码行内 `cppcheck-suppress`，退役双树 `HEAD^1` 扫描与哈希指纹表。
6. **零环境变量本地上手**：`libxml`/`zip` 移入 `official-oracles` 可选 feature，`core-assets` 承载运行时与内核源码，原生工具默认从 `PATH` 自动发现，日常入口收敛至 `justfile`。
7. **文档与模块去重**：保持文档低冗余高信噪比与单一事实来源；按 AUTOSAR 模块边界拆分过大模块。

## 保留的不可妥协底线

- 配置解析与生成保持确定性与拒绝非法输入；C 代码持续通过编译器 `-Werror`、`clang-tidy`、`cppcheck --addon=misra`、Sanitizers 与行为测试；用户 `app/` 不被重生成覆盖；官方 AUTOSAR 文件严禁入库。

## 否决与后果

- 取代 [0026](archive/0026-project-source-acceptance-preserves-raw-analysis.md)、[0027](archive/0027-misra-compliance-track.md)、[0032](archive/0032-pr-checks-and-master-validation.md)、[0033](archive/0033-c-diagnostic-fingerprints.md)；修订 [0004](0004-freertos-kernel-with-own-os-semantics.md)、[0016](0016-generated-project-layout-by-ownership.md)、[0025](0025-misra-layered-scope.md)。

## 状态

已接受，实施中。
