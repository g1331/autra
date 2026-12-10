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
