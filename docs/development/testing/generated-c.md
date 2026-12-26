# 生成 C 与运行时的静态检查

运行时与生成 C 消费样本的交付编译配置与 CMake 编译数据库，执行**单树 0 未豁免告警**（[ADR 0034](../../adr/0034-engineering-simplification-and-fast-ci.md)）。范围外边界见 [ADR 0025](../../adr/0025-misra-layered-scope.md) 与 [ADR 0030](../../adr/0030-host-simulation-layer-outside-misra-scope.md)。

| 工具 | 门禁要求 |
| --- | --- |
| Clang + `clang-tidy` | 0 编译告警、0 范围内 `clang-tidy` 告警（`quality --c-samples`） |
| `clang-format` | 改动行与 `.clang-format` 一致 |
| Cppcheck 2.21.0 (`--addon=misra --inline-suppr`) | 范围内（排除 `integration/`、`os/src/host/`、`kernel/`）0 未豁免告警，附加 `dynamicAllocation` 与 `hostThreadInBsw` |

## 行内豁免与本地运行

合理 MISRA 偏离写于违规行上方独立注释，可通过 `--list-deviations` 汇总导出审阅：

```c
/* cppcheck-suppress misra-c2012-11.5 ; MR12 RULE 11.5 — typed host context pointer */
```

```sh
AUTOSAR_C_ANALYSIS_SAMPLES=/tmp/c-samples cargo test --locked -p autosar-config-core --test it -- 'c_analysis::'
uv run --locked python -m autosar_tooling c-check --samples-dir /tmp/c-samples --sarif /tmp/misra.sarif
uv run --locked python -m autosar_tooling c-check --samples-dir /tmp/c-samples --list-deviations
uv run --locked python -m autosar_tooling.ci_native run-analysis --samples-dir /tmp/c-samples --sarif /tmp/misra.sarif
```

`run-analysis` 默认按原顺序执行全部 7 项检查（`--group all`）。CI 由 `linux-it-export` 按需导出 C 样本和裸机 GenData，共用一次集成测试构建。`c-analysis-linux` 的两个矩阵作业按导出作业的 `suffix` 下载同一份样本，先核对 `manifest.sha` 与当前提交，再分别解包，组内串行执行。复查单组时可在上述命令后追加对应参数。

- 运行时组使用 `--group runtime`，只运行 `quality:runtime`。
- Clang 与 MISRA 组使用 `--group clang-misra`，运行其余 6 项并上传 SARIF。仅当本次 Cppcheck 成功时，后续 `test_c_analysis` 才跳过重复的全样本检查，仍执行变异测试。
