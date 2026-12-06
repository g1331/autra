# 生成 C 与运行时的静态检查

运行时与生成 C 代码统一执行**单树 0 未豁免告警**策略，直接消费 CMake 生成的 `compile_commands.json`（[ADR 0034](../../adr/0034-engineering-simplification-and-fast-ci.md)）。

## 检查工具与范围

| 工具 | 检查目标 | 门禁要求 |
| --- | --- | --- |
| Clang + `clang-tidy` | 交付样例包的编译与静态分析 | 0 编译告警、0 `clang-tidy` 告警 |
| `clang-format` | `runtime/` 及生成 C 文件格式 | 与仓库 `.clang-format` 一致 |
| Cppcheck 2.21.0 (`--addon=misra`) | 范围内 BSW / OS / 生成 C（排除 `integration/`、`os/src/host/`、`kernel/`） | 0 未豁免 MISRA 告警，并附加 `dynamicAllocation` 与 `hostThreadInBsw` 规则 |

## 行内 MISRA 豁免约定

合理由来的 MISRA 偏离直接写在对应 C 源码行上方，采用独立注释块格式并注明规则号与理由：

```c
/* cppcheck-suppress misra-c2012-11.5 ; MR12 RULE 11.5 — typed host context pointer */
```

- 不再维护外部哈希映射表或双树 `HEAD^1` 基线对比。
- 豁免清单可随时通过 `--list-deviations` 汇总审阅。

## 本地运行方式

```sh
# 1. 生成 4 套完整 ECU 样例包
AUTOSAR_C_ANALYSIS_SAMPLES=/tmp/c-samples \
  cargo test --locked -p autosar-config-core --test it -- 'c_analysis::'

# 2. 对样例包运行单树 Cppcheck MISRA 检查（可选输出 SARIF 2.1.0）
uv run --locked python -m autosar_tooling c-check \
  --samples-dir /tmp/c-samples \
  --sarif /tmp/misra.sarif

# 3. 导出所有行内 MISRA 偏离清单
uv run --locked python -m autosar_tooling c-check \
  --samples-dir /tmp/c-samples --list-deviations

# 4. 运行 C 分析、格式与 Clang 集成测试
AUTOSAR_C_ANALYSIS_SAMPLES=/tmp/c-samples \
  uv run --locked python -B -m unittest discover -s tests/python/native -p 'test_c_analysis.py'
```

## 相关说明

- C99 编码约定见 [C 编码规范](../c-coding-standard.md)。
- MISRA 分层范围与主机仿真层边界见 [ADR 0025](../../adr/0025-misra-layered-scope.md) 与 [ADR 0030](../../adr/0030-host-simulation-layer-outside-misra-scope.md)。
