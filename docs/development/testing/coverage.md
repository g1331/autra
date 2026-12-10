# 覆盖率报告

覆盖率用于定位未执行路径。`Coverage reports` 工作流为四套报告设置覆盖率下限，单凭行覆盖率相同仍无法判断测试能否删除。先准备[平台依赖](../environment.md)，从仓库根目录运行：

```powershell
cargo install cargo-llvm-cov --version 0.9.1 --locked
rustup component add llvm-tools-preview
npm ci --prefix ui
npm run build --prefix ui
cargo llvm-cov clean --workspace
cargo llvm-cov --locked --workspace --no-fail-fast --no-report
cargo llvm-cov report --html --output-dir build/coverage/rust
cargo llvm-cov report --json --output-path build/coverage/rust/coverage.json
npm run test:coverage --prefix ui
uv sync --locked --group coverage
uv run --locked --group coverage coverage run -m unittest discover -s tests/python
uv run --locked --group coverage coverage html
uv run --locked --group coverage coverage json
```

HTML 入口分别是 `build/coverage/rust/html/index.html`、`build/coverage/ui/index.html`、`build/coverage/python/html/index.html`；同目录的 JSON 用于按文件查看未执行行，UI 另有 `lcov.info`。输出位于已忽略的 `build/`，不提交报告。Rust 每次独立测量先显式清理旧测量数据（`--no-report` 会保留数据用于后续报告，不能依赖隐式清理）；Python 与 Vitest 默认覆盖上次结果，避免把不同版本的执行混在一起。

Rust 报告统计行、区域和函数。Linux 工作流运行 core 与 src-tauri 默认测试，再使用 `native-tests` 驱动真实虚拟 ECU，测量 testbench 的 CAN、UDS 和网络管理路径。在本地复现工作流口径时，先准备[原生工具](native.md)，然后在默认测试后、生成报告前运行下列命令。

```bash
cargo llvm-cov test --locked -p autosar-config-core --features native-tests \
  --test native --no-report -- integration::testbench::
```

原生测试的 Rust 计数与默认测试合并。生成 C 运行时由 GCC 单独测量，Rust 报告也不包含 doctest、`official-oracles` 或真实 GUI 流程。

V8 插桩入口将并发 worker 限为 2，避免多个 jsdom 工作台测试与插桩转换同时争用资源；测试集合、断言和期限与普通测试相同。V8 测量 `ui/src` 的 TS／TSX，显式包含未导入文件；Python 测量 `tools/python/src` 的包，启用分支覆盖并包含未导入模块，普通 discover 不递归运行独立的 native／process 套件。测试辅助、第三方依赖及构建生成文件不作为产品分母；内联 Rust 单测仍受 LLVM 的源码映射影响。

## 运行时与生成 C

在 Linux 上准备 GCC 与 binutils（CI 中 C 覆盖率使用 GCC 13，见[原生测试](native.md)），从仓库根目录运行：

```bash
uv run --locked --group coverage python -m autosar_tooling.c_coverage
```

打开 `build/coverage/c/index.html` 查看行、分支覆盖率和标注后的源码。相邻的 `coverage.json` 保留逐行计数和分支结果，`coverage-summary.json` 保存 HTML 使用的汇总。重复测量时用 `--output` 指定一个新目录。测量使用临时构建目录和独立计数目录，不读取以前的计数。

测量运行 Cargo 的运行时契约、主机及集成行为测试，覆盖网络管理、Dem、UDS 和持久化等原生路径，同时运行 Python 的 OS suites 和主机锁生产终止测试。插桩的封存工程继续使用其交付 CMake。测试链接包装在 OS 与 HostBatch 成功退出、DET 契约与主机锁测试以 134 退出前调用 `__gcov_dump`，然后调用原 `_exit`。其他错误退出或外部强制终止时可能丢失计数。

采集也在临时目录用 `-O0 -g --coverage` 构建并通过 CTest 运行 `tests/c/`。Unity 只贡献实际链接并写出计数的运行时对象。采集检查每个 BSW 和 MCAL 实现文件至少有一行执行记录，缺少执行记录时列出文件并使测量失败。

报告按 BSW、MCAL、OS、主机层及 ECU 支撑代码分组。采集器按交付元数据识别运行时副本，并把独立消费者平铺的 `src/`、`include/` 文件与 BSW、MCAL、host 原件比对。两类运行时副本都须与仓库原件字节一致才归入对应分组。分母来自实际插桩的自有 C 和含可执行代码的头文件，排除 FreeRTOS、测试夹具和应用源码。生成文件按路径与内容摘要区分。gcovr 先按每个独立构建读取分支，源码和分支布局一致时才合并计数。一个源文件出现多个布局时，每种布局各有源代码页，并各自计入汇总。

GCC 13 偶尔输出负计数。gcovr 会逐处告警并继续生成报告，在日志和工件中的 `gcov-warnings.txt` 保留源码位置与原始数值。分诊拒绝或错误分支前，先核对对应位置是否有计数告警。

## 覆盖率下限

Rust、UI 和 Python 的下限沿用初始测量。C 下限取自补齐原生和 Unity 采集后的 GCC 13 实测，预留约 2.0 个百分点。默认值由 [`scripts/publish_coverage.py`](../../../scripts/publish_coverage.py) 中的 `COVERAGE_FLOORS` 统一维护。门户卡片在主指标下方显示对应的 `Ratchet floor`，发布脚本检查表中的全部指标。[初始覆盖率运行](https://github.com/g1331/autra/actions/runs/48447367455)

| 套件 | 主指标下限（基线实测） | 第二项指标下限（基线实测） |
| --- | --- | --- |
| C 运行时与生成 C | 行 71.0%（73.0%） | 分支 49.2%（51.2%） |
| Rust Core | 行 83.0%（85.87%） | 函数 78.0%（80.67%） |
| TypeScript UI | 行 80.0%（82.65%） | 分支 72.0%（74.6%） |
| Python 工具 | 语句与分支合计 73.0%（75.6%） | 分支 68.0%（70.6%） |

在本地可下载一次工作流运行的工件，再用同一入口组装门户和检查下限。例如，从仓库根目录在 Bash 中运行：

```bash
gh run download 48447367455 -R g1331/autra -p 'coverage-*-linux' -D build/coverage/ratchet/reports
python3 scripts/publish_coverage.py build/coverage/ratchet/reports build/coverage/ratchet/site/coverage --no-check-thresholds
```

默认要求四份报告齐全。`--allow-partial` 为缺失报告显示 `Unavailable`，并检查其余报告。`--no-check-thresholds` 仅用于生成门户，卡片仍显示配置下限。`--thresholds PATH` 可替换整张下限表，JSON 必须使用 `COVERAGE_FLOORS` 的套件和指标键，每项为 0 到 100 之间的有限数值。

脚本按源报告中的数值比较，等于下限即通过。只要有指标低于下限，脚本会先写出门户、HTML 报告和徽章，再输出套件、指标、实测值、下限和差值，返回退出码 1。GitHub Actions 也将这张表写入运行摘要。覆盖率稳定提升后应提高对应下限。删除大块遗留或样板代码确实改变覆盖率时，允许在 PR 中用测量结果和明确理由说明下调。

## 工作流与发布

独立的 `Coverage reports`（`test-coverage.yml`）在每日定时（UTC 19:30）及手动运行时检查 `master` 的四套 Linux 报告。在其他分支手动运行时检查 Rust Core、UI 和 Python。工作流独立于 PR 和 `CI required`。各测试作业继续上传可渲染的报告，工件保留 14 天。下限检查失败时，可从失败运行下载 `coverage-portal` 工件，打开 `index.html` 查看该次报告。

`master` 上的四份报告和架构图均生成成功且下限检查通过后，工作流将同次运行的 HTML 与徽章部署到 GitHub Pages。某项失败时，Pages 保留上次成功发布的内容。Rust 卡片链接到完整工作区报告，显示 Core 以及 Desktop（`src-tauri/`）各自的覆盖率。徽章和 Rust 下限继续使用 Core 数据。UI 徽章取 Vitest 汇总 JSON 的行覆盖率，Python 徽章取 coverage.py 合计语句和分支后显示的百分比，C 的两枚徽章取 gcovr 汇总 JSON 的行、分支覆盖率。
