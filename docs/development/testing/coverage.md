# 覆盖率报告

`Coverage reports`（`test-coverage.yml`）每日在 Linux 上生成四套覆盖率报告与架构图并发布至 GitHub Pages（输出位于 `build/coverage/`，不入库）。

master 推送变更覆盖率绘图脚本 `coverage.py`、标准文档或条款目录时，沿用 Pages 并发组立即重绘两张图。只复用本工作流最近一次成功 master 运行的 `coverage-snapshot`。它包含根首页、完整 coverage 目录和校验和，保留原测量提交与时间。首次发布、快照过期或恢复校验失败时重新执行四套测量和阈值检查。上传 Pages 前再次检查首页、四份报告及架构图，任何缺失均停止发布。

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
