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

## 周度 C/C++ CodeQL

[codeql.yml](../../../.github/workflows/codeql.yml) 的 `c-cpp-weekly` 作业仅在每周一 02:00 UTC 的 `schedule` 或 `workflow_dispatch` 运行；在 Actions 的 CodeQL 页面选择 Run workflow 可手动触发。现有 `javascript-typescript`、`python`、`actions`、`rust` 矩阵继续使用 `build-mode: none`，PR 与 `master` push 均不增加 C 编译或分析。

C/C++ 使用 `build-mode: manual` 与官方 `queries: security-and-quality`，在初始化后执行以下命令；全新构建目录不恢复编译缓存，以确保 CodeQL 捕获真实编译：

```sh
cmake -S tests/c -B build/codeql-c-cpp -G Ninja -DCMAKE_BUILD_TYPE=Debug
cmake --build build/codeql-c-cpp --target bsw_reference runtime_ide_index
```

`tests/c/CMakeLists.txt` 以 C99、`-Wall -Wextra -Werror` 编译 BSW、MCAL、ECU、宿主适配、OS 核心及 Linux 宿主实现；夹具配置来自 `tests/c/fixtures/`。范围限于这两个目标及其包含的头文件，不涵盖生成 ECU、Windows 分支或 Cortex-M 裸机端口，也不执行 Unity 测试或编译 FreeRTOS 内核。GitHub 托管的 Ubuntu runner 自带 GCC、CMake、Ninja，无需 Rust、Node 或桌面依赖。SARIF 使用独立 `/language:c-cpp-weekly` category；作业限时 30 分钟，仅授予 `contents: read` 与 `security-events: write`。

### MISRA 查询包评估边界与基线分级

已核对 [CodeQL Action v4.39.5 输入](https://github.com/github/codeql-action/blob/915412ff23e8b7659517e607487dbeae018f2934/init/action.yml) 中的 `queries` 与 `packs`：后者是单语言分析使用的逗号分隔 `scope/name@version` 列表。[Coding Standards 用户手册](https://github.com/github/codeql-coding-standards/blob/main/docs/user_manual.md) 确认官方包名为 `codeql/misra-c-coding-standards`，CLI 下载形式为 `codeql pack download codeql/misra-c-coding-standards@<version>`。本次未验证具体发布版的实际下载、查询编译及其与 Action 所选 CLI bundle 的兼容性，因此工作流仅启用标准安全与质量查询，不声明已运行 MISRA 查询包或获得完整合规证据。

后续启用 MISRA 包前，须固定发布版本，对照该版 `supported_codeql_configs.json`，在相同 runner 与 Action v4 上验证公开拉取、查询解析、数据库分析及独立 SARIF 上传，并核实查询套件选择的是项目的 MISRA C:2012 + AMD1–4 + TC1–2 基线（上游通用套件可能选择 C:2023）。验证通过后再配置 `packs`；不把未经实跑的包名或版本写入工作流。Refs #1099。

首次成功扫描作为待分诊基线，在 Code Scanning 按规则、位置及源码层记录：安全缺陷优先修复，质量告警按影响分级；宿主仿真层告警与范围内 BSW/MCAL 合规项分别审阅，不将宿主安全扫描范围等同于 MISRA 合规范围。后续新告警与既有基线分开跟踪，修复、误报关闭或风险接受均须保留技术依据及关联 Issue，不整批静默。启用 MISRA 包后沿用 [C 编码规范](../c-coding-standard.md) 的 Mandatory／Required／Advisory 与偏离政策；CodeQL 关闭记录与 Cppcheck 行内豁免分别审阅，不自动互认。现有 PR 的单树 0 未豁免告警门禁继续生效，周度结果先提供分诊证据，新增阻断政策须另行评审。
