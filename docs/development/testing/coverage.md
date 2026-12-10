# 覆盖率报告

`Coverage reports`（`test-coverage.yml`）每日在 Linux 上生成四套覆盖率报告与架构图并发布至 GitHub Pages（输出位于 `build/coverage/`，不入库）。

## 测量口径与不变式

- **Rust**：合并 `core`/`src-tauri` 默认测试与 `cargo llvm-cov test --locked -p autosar-config-core --features native-tests --test native --no-report -- integration::testbench::`；每次独立测量前须先 `cargo llvm-cov clean --workspace`；不含 doctest、`official-oracles` 与 GUI。
- **TypeScript UI**：V8 插桩将并发 worker 限为 2（防 jsdom 竞争），测量 `ui/src`（含未导入文件，排除测试辅助）。
- **Python**：测量 `tools/python/src` 分支覆盖（含未导入模块，普通 `discover` 不含 `native/`/`process/`）。
- **C 运行时与生成 C**（`uv run --locked --group coverage python -m autosar_tooling.c_coverage`）：以 GCC 13 `-O0 -g --coverage` 运行原生契约、OS suites 与 Unity `tests/c/`，要求每个 BSW/MCAL 实现文件至少有一行执行记录；插桩包装在正常/134 退出前调用 `__gcov_dump` 再 `_exit`。排除 FreeRTOS、测试夹具与 `app/`；GCC 13 偶发负计数告警保存于 `gcov-warnings.txt`，分诊前须先核对。

## 覆盖率棘轮下限（`scripts/publish_coverage.py` `COVERAGE_FLOORS`）

| 套件 | 主指标下限（基线） | 第二项指标下限（基线） |
| --- | --- | --- |
| C 运行时与生成 C | 行 71.0%（73.0%） | 分支 49.2%（51.2%） |
| Rust Core | 行 83.0%（85.87%） | 函数 78.0%（80.67%） |
| TypeScript UI | 行 80.0%（82.65%） | 分支 72.0%（74.6%） |
| Python 工具 | 语句+分支 73.0%（75.6%） | 分支 68.0%（70.6%） |

低于任一下限时脚本仍写出门户与报告，然后返回退出码 1（Pages 保留上次成功版本）；覆盖率稳定提升后应同步抬高下限，仅在删除大块旧代码时允许附测量结果与理由说明下调。
