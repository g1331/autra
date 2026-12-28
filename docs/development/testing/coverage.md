# 覆盖率报告

`Coverage reports`（`test-coverage.yml`）每日在 Linux 上生成四套覆盖率报告、S32K144 静态资源占用看板与架构图并发布至 GitHub Pages（输出位于 `build/coverage/`，不入库）。

master 推送变更发布工作流、门户脚本、绘图脚本 `coverage.py`、标准文档或条款目录时，沿用 Pages 并发组立即重绘两张图。只复用本工作流最近一次成功 master 运行的 `coverage-snapshot`。它包含根首页、完整的 `coverage/` 与 `footprint/` 目录和校验和，保留原测量提交与时间。首次发布、快照过期或恢复校验失败时重新执行覆盖率与裸机测量和阈值检查。上传 Pages 前再次检查首页、四份报告、资源占用页、JSON、徽章及架构图，任何缺失均停止发布。

## VS Code 本地 C 覆盖率

### 全量测量（与 CI 的 C 作业一致）

在仓库根目录打开 VS Code，执行 `CMake: Select Configure Preset`，选择 `ci-coverage`（Full C coverage）。若提示选择构建或测试预设，选同名项。在测试资源管理器对唯一的 `ci_c_coverage` 点击「运行测试并收集覆盖率」。切回 `default` 可以只跑选中的 Unity 测试。两种模式共用编辑器的 LCOV 文件，请勿同时运行。

Windows 使用 WSL 的 `Ubuntu-24.04` 发行版。宿主机需要 `python` 3.12+、CMake、Ninja 和 C 编译器。Linux 内需要 Git、rsync、uv、仓库固定的 Rust 工具链、构建工具及下文列出的 LLVM 18 依赖。首次运行需下载缺少的依赖。脚本复制工作树（含未忽略的新文件与未提交修改）到 Linux 临时目录，隔离 Windows 的环境和产物。通过 `RUST_TEST_THREADS` 控制外层并发，默认 2。

全量模式直接执行下文的 `autosar_tooling.c_coverage`，沿用原生契约、宿主、集成、OS、生产锁与 Unity 测试选择和完整性校验。VS Code 只显示能映射回工作区的运行时代码。打开 `build/c-coverage-full/report/index.html` 可查看生成代码和各目标未命中的分支。这里只运行 C 作业，不发布 Pages。

在 `tests/c` 下用命令行复现。任一步失败时停止并检查输出。

```sh
cmake --preset ci-coverage
cmake --build --preset ci-coverage --target coverage-prepare
ctest --preset ci-coverage -V
cmake --build --preset ci-coverage --target coverage-report
```

### 快速测量（选中的 Unity 测试）

在仓库根目录打开 VS Code，用 CMake Tools 的 `default` 预设配置 `tests/c`。在测试资源管理器中选择单项或全部 C 测试，点击「运行测试并收集覆盖率」。在测试覆盖率视图打开对应的 `runtime` 源文件查看行与分支。普通运行沿用原编译器。

需要 Python 3.12+（`python`）、CMake、Ninja 及同一套 Clang 18、llvm-profdata、llvm-cov 和 profile 运行库。Windows 可将 [LLVM MinGW 18.1.8 x64](https://github.com/mstorsjo/llvm-mingw/releases/download/20240619/llvm-mingw-20240619-ucrt-x86_64.zip) 解压到仓库的 `build/`，保留 `llvm-mingw-20240619-ucrt-x86_64/bin` 目录。也可在启动 VS Code 前设置 `AUTRA_LLVM_BIN` 指向工具目录。两者均未配置时从 PATH 查找。

命令行复现单项运行，去掉 `-R '^iohwab$'` 即可运行全部 Unity 测试。

```sh
cmake --build build/c-tests --target coverage-prepare
ctest --test-dir build/c-tests --output-on-failure -R '^iohwab$'
cmake --build build/c-tests --target coverage-report
```

准备阶段清掉上次报告和原始数据，在 `build/c-tests/coverage/` 单独构建插桩程序。报告阶段恢复普通测试入口，复用 CI 的逐目标合并逻辑生成 `lcov.info`。只统计本次所选 Unity 目标链接的运行时代码，行和分支的 0/1 表示未命中或命中。CI 还运行其他套件，两者的百分比不可直接比较。

同一构建目录一次只运行一轮测试。若中断导致报告阶段未执行，运行 `cmake --build build/c-tests --target coverage-reset` 恢复普通测试入口。

## 测量口径与不变式

- **Rust**：合并 `core`/`src-tauri` 默认测试与 `cargo llvm-cov test --locked -p autosar-config-core --features native-tests --test native --no-report -- integration::testbench::`；每次独立测量前须先 `cargo llvm-cov clean --workspace`；不含 doctest、`official-oracles` 与 GUI。
- **TypeScript UI**：V8 插桩将并发 worker 限为 2（防 jsdom 竞争），测量 `ui/src`（含未导入文件，排除测试辅助）。
- **Python**：测量 `tools/python/src` 分支覆盖（含未导入模块，普通 `discover` 不含 `native/`/`process/`）。
- **C 运行时与生成 C**（`uv run --locked --group coverage python -m autosar_tooling.c_coverage`）：仅 Linux 覆盖率使用 Clang 18。Ubuntu 24.04 需安装 `clang-18 llvm-18 libclang-rt-18-dev binutils`。原生契约、OS suites、生产锁异常退出与 Unity 均启用源码级插桩。测试包装器在指定的 `_exit` 路径调用 `__llvm_profile_write_file`；每个 Unity 目标、每个 BSW/MCAL 实现、封装交付的 HostBatch、生产锁和生成代码都必须有执行记录。

### C 源码合并与排障

每次运行写入独立的 `%p-%m.profraw`，通过 ELF Build ID 与可执行文件配对。逐目标运行 `llvm-profdata-18 merge` 与 `llvm-cov-18 export`，避免 LLVM 18 跨目标合并时因函数哈希不同丢掉宏变体。行号与执行状态取自 LCOV 的 `DA`，分支取自 JSON 函数记录。相同源码按行取并集；分支按源码区间、宏展开调用链、同区间内的分支类型与序号、真或假分别取并集。

徽章和门禁只读取 `coverage-summary.json` 的 `runtime`。交付副本须与仓库原件逐字节相同；排除 FreeRTOS、测试夹具和应用代码。`generated` 按相对路径与内容摘要单独统计。打开 `build/coverage/c/index.html`，从任一分区进入源码页，可展开各可执行文件仍未覆盖的行和分支结果，即使其他变体已经命中。

## 覆盖率棘轮下限（`scripts/publish_coverage.py` `COVERAGE_FLOORS`）

| 套件 | 主指标下限（基线） | 第二项指标下限（基线） |
| --- | --- | --- |
| C 手写运行时 | 行 89.0%（26,855 / 29,436，91.23%） | 分支 74.5%（11,394 / 14,882，76.56%） |
| Rust Core | 行 83.0%（85.87%） | 函数 78.0%（80.67%） |
| TypeScript UI | 行 80.0%（82.65%） | 分支 72.0%（74.6%） |
| Python 工具 | 语句+分支 73.0%（75.6%） | 分支 68.0%（70.6%） |

低于任一下限时脚本仍写出门户与报告，然后返回退出码 1（Pages 保留上次成功版本）；覆盖率稳定提升后应同步抬高下限，仅在删除大块旧代码时允许附测量结果与理由说明下调。
