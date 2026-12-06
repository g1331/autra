# 生成 C 的静态检查

安装 Cppcheck **2.21.0** 和同版 addons。检查入口校验程序版本及三个 MISRA addon 文件的 SHA-256；CI 从官方 `2.21.0` 标签（提交 `e73bf44c3e49686b7495fab352d03a6c6075516b`）构建开放版，不需要商业许可证。本地用同一方式构建，`CPPCHECK` 指向带有 `cfg`、`addons` 的程序：

```powershell
git clone -c core.autocrlf=false -c core.eol=lf --depth 1 --branch 2.21.0 https://github.com/cppcheck-opensource/cppcheck.git build/cppcheck-source
cmake -S build/cppcheck-source -B build/cppcheck-build -DCMAKE_BUILD_TYPE=Release -DUSE_MATCHCOMPILER=OFF -DBUILD_GUI=OFF -DBUILD_TESTING=OFF
cmake --build build/cppcheck-build --config Release --target cppcheck --parallel
$env:CPPCHECK = "$PWD/build/cppcheck-build/bin/cppcheck"
```

克隆时保留 LF：该仓库按 `text=auto` 检出，Windows 默认会把 addon 转成 CRLF，摘要校验随之失败。Visual Studio 等多配置生成器把程序放在 `bin/Release/`。CMake 也可通过 `uvx --from cmake cmake` 运行。`CPPCHECK_ADDON_DIR` 可单独指定 addon 目录；`AUTOSAR_CC` 指定目标 GCC。

```powershell
$env:AUTOSAR_C_ANALYSIS_SAMPLES = "$PWD/build/c-analysis-samples"
cargo test --locked -p autosar-config-core --test it -- c_analysis::
uv run --locked python -B -m unittest discover -s tests/python/native -p test_c_analysis.py
uv run --locked python -m autosar_tooling c-check --target windows-x64-controlled-v1 --project build/c-analysis-samples/standard-ecu --output-directory build/c-analysis-results/standard-ecu
```

Linux 使用 `linux-x64-controlled-v1` 和对应主机 GCC。共享主机需要串行窗口时，任务局部设置 `CARGO_BUILD_JOBS=1`，将 c-check 的编译器探针限制为串行。WSL 的结果目录应放在 Linux 文件系统中；未启用 Unix 元数据的 Windows 挂载目录无法满足受管进程日志的私有目录权限要求。生成目录必须不存在，结果目录必须新建或为空，并与封存工程分离。分析在副本上应用原有内核补丁，并从封存构建清单和补充 C 文件选出扫描输入。

四样本同时选择实际支持的通信类型分支：`standard-ecu`／`user-application` 使用 EcuC 的 `PduIdTypeEnum=UINT16`、`PduLengthTypeEnum=UINT16`；`component-pipeline` 使用 `UINT8`／`UINT32`，保留移动交付包后的导入往返；`no-diagnostic` 使用 `UINT8`／`UINT8`，保留无应用 DID 和诊断路由的配置。`c_analysis` 测试目标 固定每个样本的配置预期，`native` 的同名模块用交付 include 路径编译并运行 `ComStack_Types.h` 消费者，按独立数值核对宽度、无符号值域和 `PduInfoType.SduLength`；设置 `AUTOSAR_C_ANALYSIS_SAMPLES` 时复用已生成样本，未设置时在临时目录重新生成。正常 `c-check` 继续扫描这些头经 CanIf／CanTp／PduR／Com／Dcm 等 TU 进入的真实程序；不向交付程序加入测试定义或模板骨架。这覆盖可构建配置的 ID 8／16 位与长度 8／16／32 位分支，不代表所有合法配置组合均已分析。Dcm 配置容量独立于通信长度类型，初始化检查可表示性；CanTp 先解码完整首帧长度再转换。无诊断样本仍编译交付中的 Dcm TU。样本参数改变会改变 plan／分析身份，旧配置的 CI 工件不能作为严格可比较基线。

Cppcheck 使用目标平台模型及项目头文件。按[官方建议](https://cppcheck.sourceforge.io/manual.html)，不直接解析编译器的标准库头文件；GCC 按可用 CPU 数以最多四个并发任务逐个验证真实头文件与 C99 语法，并提取代码引用的系统宏和标准整数常量宏的实际后缀。Windows 的 `setvbuf` 参数模型使用该编译器头文件中的三个实际模式值，非法模式仍会报告。Linux 的 glibc 动态实时信号值由有限分析模型补齐；GCC 在同一 C99 参数下校验函数原型，动态值保留实际函数调用，模型不匹配即失败。其他 Windows／POSIX 接口仍取决于分析器的库模型，未知符号或解析失败保持失败。

每个样本对 HostBatch 与 probe 共用的目标 TU 运行一次 Cppcheck exhaustive CTU 检查，命令、退出码与 TU 清单记为 `target`，工件位于结果根目录。R8.7 等 CTU 规则按该集合的可见引用判断。基准树按同一范围重扫，新增目标诊断照常阻断。

结果含 `summary.json`、原始 `diagnostics.xml`、进程日志和 `compile_commands.json`。固定内核的诊断标记为 `adopted`，保留原始诊断；落在生产补丁新增或改动行上的诊断标记为 `patched`，属于本项目代码，不计为采用代码。准备阶段核对每个补丁实际改变了它选中的内核文件。项目规则检查直接动态内存调用，以及普通 BSW 中的直接主机线程创建；宏展开与 typedef 可以检测，间接函数指针等路径尚未覆盖。项目规则不会冒充完整 MISRA 指令。按 [ADR 0030](../../adr/0030-host-simulation-layer-outside-misra-scope.md)，`integration/`、`os/src/host/` 和 `kernel/portable/` 下的仿真 `.c` 不进入 MISRA 编译数据库。目标 TU 仍解析实际包含的头文件，集成接缝头取目标 TU 的 `-MD` 闭包和矩阵并集。SARIF 跳过范围外的主机位置，原始诊断继续按位置标注。内核位置沿用已验证的 hunk 行归属。主机仿真代码仍运行 `-Wall -Wextra -Werror`、clang-tidy、`test_clang_build.py`、sanitizer 与原生行为测试。

主机锁边界测试使用 `uv run --locked python -B -m unittest discover -s tests/python/native -p test_host_boundaries.py`，通过测试构建替换平台调用，验证锁忙／锁错误及必要终止点，不向交付源码增加故障 hook。同一入口的 `HostIoTests` 链接实际 OS 与平台输出实现，检查有界字段、部分写、零进展、断管和终止报告回退；Linux 另检查 EINTR、既有 pending SIGPIPE 的保留，以及正常／终止路径的信号调用前 `errno` 清零；替换调用在成功后留下非零值，下一调用必须自行清零。HostBatch／probe 的确认顺序、字节输入及读错误由 core 原生 `integration::protocol::` 从生成可执行入口验证。OS 资源获取和栈保证故障注入仅编译到显式测试构建（`OS_HOST_FAILURE_TESTS`）；生产 HostBatch／probe 不读取 `AUTOSAR_OS_FAIL_RESOURCE` 或 `AUTOSAR_OS_BAD_GUARANTEE`。

生成的 C 与运行时源码使用同一 `.clang-format`：emitter 直接写出该排版（规则在 `core/src/integration/c_layout.rs`），生成时不调用格式化工具（ADR 0014）。生成样本后，`uv run --locked python -B -m unittest discover -s tests/python/native -p test_generated_format.py` 用 uv 固定的 clang-format 检查样本中除 `kernel/`（FreeRTOS）和 `app/`（用户源码）外的 C 与头文件，必需 CI 在两个平台的 `c-analysis-prepare` 中运行。过长函数头的断行由 clang-format 按惩罚值择优，emitter 只复现常见选择，超长的用户名称可能排版不同。

运行时头与源码会原样交付；增删注释、宏或函数也可能改变相邻未改动行的宏对齐和空行。这类修改须重新生成受影响样本并运行上述整份格式检查，不能用 `quality` 的改动行检查代替。

同一批样本还用 clang-tidy 按[C 编码规范](../c-coding-standard.md#自动检查)与基线比较：`uv run --locked python -m autosar_tooling quality --scope runtime --c-samples build/c-analysis-samples`，必需 CI 在 Linux 的 `c-analysis-prepare` 中运行。

clang 作为第二编译器检查同一批样本：`uv run --locked python -B -m unittest discover -s tests/python/native -p test_clang_build.py` 把样本内核按 `target.json` 打上补丁，再用样本自身的编译选项（含 `-Werror`）分别以正式与 test 模式（`-DECU_TARGET_TESTS -DOS_HOST_FAILURE_TESTS`）编译除 `kernel/`、`app/` 外的全部编译单元，另开启 `-Wshadow`、`-Wmissing-prototypes`、`-Wstrict-prototypes`、`-Wcast-qual`、`-Wextra-semi`、`-Wformat=2`、`-Wdocumentation`。与 MISRA 重复的诊断不加入（如 `-Wunused-macros`、`-Wvla`、`-Wsign-conversion`、`-Wcomma`、`-Wswitch-enum`）。`-Wdocumentation` 的存量警告按 C 规范源码基线逐项比较：只对这一组用 `-Wno-error=documentation` 保留警告输出，再拒绝新增或修好未移除的条目；其他编译错误仍失败。`void` 函数使用 `@par Return`／`None.`，AUTOSAR 强制无名的 role 参数使用按位置和方向说明的 `@par Parameters`；写法与校验见 C 编码规范。现存文档诊断仍随模块回填从基线删除，新增代码不能增加警告。clang 取自 `AUTOSAR_CLANG` 或 PATH，必需 CI 在 Linux 的 `c-analysis-prepare` 中运行；它只编译不链接，不替代受锁定的 GCC 构建。

生成上述样本后，`uv run --locked python -B -m unittest discover -s tests/python/native -p test_ecu_build_modes.py` 通过封存工程的离线 CLI 实际构建 HostBatch、probe 和 test 三种模式，分别运行正常、非法资源参数、首次资源失败及栈保证失败场景。构建输出位于临时 Git 仓库内，覆盖内核选择补丁不能受外层仓库路径影响的回归。正式构建应完成正常协议，test 模式应拒绝故障；运行前将 `AUTOSAR_CC`、`AUTOSAR_OBJDUMP`、`AUTOSAR_GIT` 设置为目标 GCC、objdump、git 的绝对路径；直接调用构建 API 的内核身份反例也读取这组环境，不能只依赖 PATH。

`uv run --locked python -B -m unittest discover -s tests/python/native -p test_cmake_build.py` 用交付工程生成的 `CMakeLists.txt` 以 Ninja 构建 `user-application` 样本，核对每个编译单元、编译选项和 include 顺序与 `target.json` 一致，检查两个程序的受检段，并与 `ecu-tool` 构建的程序比较运行输出；构建后封存清单不变。CMake 与 Ninja 来自 uv 的 `build` 依赖组，也可用 `CMAKE`／`NINJA` 指定。

固定 addon 的 R21.8 仍报告 `getenv`，与修订基线不一致；返回摘要的 `knownCheckerLimitations` 标明此缺口，原始诊断保留。它也没有在该 checker 的终止函数清单中列出 `_Exit`／`quick_exit`，不能据此作完整规则覆盖声明。

固定 `misra_13_5` 的递归计数只处理赋值及自增减，没有检查函数调用或 volatile 读取。最小对照中，逻辑 RHS 的 volatile 读取及修改持久对象的函数调用均漏报，直接赋值则有报告。按 [BSW General 的持续副作用核查](../../standards/bsw-general/README.md#逻辑右侧的持续副作用)追到实际类型、宏展开和被调函数；不得因 R13.5 零报告或 C99 编译成功省略这些人工义务，原始结果照常保留。

名称及链接检查也存在具体缺口：固定R5.1只比较外部变量名字，R5.5从原始指令收集宏并只比较变量／具名scope，R5.7不交叉比较其他namespace，R8.8不检查内部函数的全部static声明。摘要的knownCheckerLimitations记录这些边界；人工核查须连接实际TU、宏定义时序、标准头范围、真实tag／typedef关系及当前编译器／linker，而非从可用checker或零报告推出通过。该元数据不改写原始诊断和人工状态，也不允许新旧coverage或分析身份不同的工件强行比较。

真实诊断、工具缺失、版本错误、超时、编译／解析失败和扫描不完整均返回非零。无诊断只说明这些自动检查通过；221 项规则／指令中的人工评估仍需根据需求、设计、授权规范和偏离审批完成，不会声明“完整符合 MISRA”。

CI 工具 prepare 与两树生成独立并行，每侧扫描仅依赖共享工具与本侧生成，Windows 共用分析器。各入口基准均为实际 checkout 第一父提交，PR 检出测试合并提交。双方共用 PR 样本配置、依赖与驱动，源码及生成器来自各自树；生成／扫描失败或不可比均阻断。

PR 和 `master` 推送的 `c-analysis-gates` 比较双树范围内的原始诊断。改写诊断行算新增，Git 改名回接路径。`gate.json.inScopeNew` 有新增即阻断。指纹及处置保留在[项目验收报告](source-acceptance.md)，手动分析和发版仍严格核对。

基准复用同 SHA、完整身份一致的 master 原件，否则现场扫描。门和验收每轮重算。`gate.json` 记双树身份、差集和基准来源。八份门回执进入 `CI required`，上游跳过、取消、失败或样本漏重均阻断。文档选择见 [CI](README.md#ci)。

验收报告 accepted／blocked／error，执行 error 阻断。原始退出码、`passed=false` 和 221 项状态保留。工具和编译产物可缓存。当前树每轮扫描，工件留存 14 天。完整验收门见 [#482](https://github.com/g1331/autsaro/issues/482)。

正常摘要的`coverage.manualAssessment`仅汇总[既有66项人工记录](../../standards/os/native-facilities/storage-interrupts.md#人工评估的配置与证据范围)，按实际`automaticChecker`与155项分开；`retained`不是满足，未评估项继续计入unclassified。它不评估当前source seal，也不改写221项`assessment=not_assessed`或`completeCompliance=false`。`misra-manual-assessment-v1`绑定解析器原始字节、五篇记录全文原始字节和固定路径选集摘要；analysisCode另含解析器的规范化文本摘要。两层换行身份分别保留，coverage或任一分析身份变化仍明确拒绝旧基线。跨平台换行反例须用原始字节显式建立LF和CRLF两个输入，再断言结论相同、摘要不同；不能假定checkout为LF，或把已为CRLF的输入再写成CRLF当作变化。

正常 ECU 检查另由 `c_retention.py` 按原始诊断索引、位置和程序集合关联[既有 159 键](../../standards/rte/generated-retention/README.md)。固定 cohort、目标、完整声明／宏形态、标记及局部转换的所属函数共同决定 `record_matched`；无位置和未知项继续 `unmatched`。`generatedRetention` 仍只报告形态关联，不是批准。其当前输入适用性、正式义务与独立 `projectAcceptance` 由[项目源码验收](source-acceptance.md)处理；不从目录名或 `scope.profile=ecu` 推断样本。原 native 消费者与反例复用同一解析器，不能借新摘要扩大批准键。

## 改动生成 C 时的比较

- 重组生成代码后按 ADR 0014 比较主线样本时，在改动前后分别用 `AUTOSAR_C_ANALYSIS_SAMPLES` 生成全部样本逐文件比较。规则集身份与 `integration.json` 的生成器摘要按 core 实现源码字节计算，任何源码改动都会改变各元数据文件和 `tools/ecu-tool.py` 中的哈希：元数据把 64 位十六进制哈希归一化后比较，生成的 C、头文件与 README 必须原样相同，其余差异逐项归因。
- 交付包新增不参与编译的 C 文件（如组件骨架）时，核对 `c-check` 的补充单元：它把封存清单中构建闭包之外的 `.c` 并入每个程序分析，与应用重复的定义会在应用源上产生 8.6 等跨单元误报。不属于任何程序的文件应明确排除并加用例，再按“规则＋文件＋行”与基线比较。
- 对复制源码应用带文件选择的 Git 补丁时，隔离外层仓库发现，并验证预期文件实际改变；零退出码不证明选中补丁已应用。

## 与 master CI 基线比较

每次仍完整运行本地分析。可用已完成的 master `Development checks` 工件省去在本机重算未修改基线的那次扫描；先用 `gh run list --branch master --workflow checks.yml` 选择对应提交的成功运行，再下载**完整**分析工件，例如 Linux 标准 ECU：

```bash
gh run download <run-id> --name c-analysis-linux-x64-controlled-v1-standard-ecu --dir build/c-baseline
uv run --locked python -m autosar_tooling c-check --target linux-x64-controlled-v1 --project build/c-analysis-samples/standard-ecu --output-directory build/c-analysis-results/standard-ecu --baseline build/c-baseline/standard-ecu
```

其他样本按同样方式下载 `c-analysis-<target>-<group>`，各次下载和分析使用新的目录。工件保留 14 天。`c-analysis-summaries-*` 只有摘要，没有诊断对应的源码文本，不能单独用于比较。

`--baseline` 指向含 `summary.json` 和 `project/` 的样本目录。完整本地扫描后，入口核对 Cppcheck 版本、源码 revision 与三个 addon 摘要、checker coverage、目标、样本的完整 `target.json` 与生成计划和全部 TU／程序范围，以及基线源清单摘要。`semanticIdentity.version=4` 另核对实际 GCC 目标与数值 release、完整预定义行、include 搜索序列及 CPATH／C_INCLUDE_PATH、有效 builtin／逐 TU 宏定义、平台模型头／库内容、实际显式加载的 Cppcheck std／POSIX 或 Windows cfg、按正常查找顺序隐式加载的 std.cfg、实际 addon runner 及其 cppcheck／cppcheckdata 辅助文件，以及项目分析驱动、addon 和直接构建／进程辅助源码（含 POSIX launch 与 Windows Job）的内容摘要。文本摘要统一换行；预定义与宏定义排序，安装路径、结果目录、并发数及编译器／Cppcheck 二进制载体摘要仅作追溯，不决定等价。相同目标、版本、有效输入和分析代码可跨主机比较；版本字符串单独相同不足以证明等价，改变这些内容需要同配置重新扫描基线。驱动源码使用保守字节身份，注释变化也可能要求新基线。

缺失、旧版本或不完整语义身份明确拒绝，旧工件保持原样；SDK 来源另外按实际 TU 的带行标记预处理、活动宏定义、所选安装包版本及原头摘要保存于现有摘要；`semanticIdentity.sdk` 封存搜索空间库存与打开头的来源输入（见 [SDK 比较身份](sdk-comparison-identity.md)），`analysisCode` 包含 `c_sdk.py`。包外／未知／修改过的头及多义宏明确保留未分类或未解析状态，不能按路径前缀当作 SDK。受支持 CI 的八份结果要求来源完整，Windows 目标 TU 中参与分析的等待宏保留 R7.2 及对应原头证据；这不改写原始分析状态。来源责任和回退见 [SDK 原头来源类别](../../standards/os/sdk.md#sdk-原头来源类别)。正常入口在扫描前捕获身份并在扫描后检查内容未变化。隐式路径按固定版本的实际规则及程序工作目录解析，不能由 CPPCHECK_ADDON_DIR 推定 runner；隐式 cppcheck.cfg 额外引入 addon、suppression 或 safety 覆盖时明确拒绝，纯展示元数据不影响等价。任何身份不同、工件缺失或分析不完整都明确拒绝：在对应基线检出，用相同配置和工具通过正常 c-check 命令本地计算基线。配置本身改变时也需重新确定可比较的同配置基线，不能强行接受不相符的 CI 样本。

生成计划的 `runtimeSources` 同时保存交付源码与生成器／模板摘要。由 `originalBswSources` 定位到直接交付的 runtime C／头文件条目，分别核对实际字节、原始封存记录和元数据身份后，允许源码摘要随整改变化；原始到交付路径绑定、成员集合及其他生成计划字段仍须相等。没有直接交付来源的生成器／模板摘要不放宽。当前输入与分析副本、基线各自的 seal 必须匹配各自 summary，不能修改旧摘要或来源映射来追认比较；比较器自身代码身份的变化也照常要求匹配的实际分析。

比较按每个诊断位置的“规则＋相对文件＋源码行文本＋程序名称”计数，先逐程序分别计算新增与移除，再汇总为位置计数。源码移动和程序列表顺序变化不算新增。旧的双程序基线需要用当前驱动重扫。完整条目保存在现有 `summary.json` 的 `comparison.new`／`removed`。本地扫描与基线比较各自保留事实：零新增不改变 `passed=false`，现存违规仍返回非零；身份拒绝也返回非零。它不是扫描通过缓存，不减少样本、规则或比较粒度。严格源码门按 [ADR 0026](../../adr/0026-project-source-acceptance-preserves-raw-analysis.md) 分离原始分析与项目验收，分阶段启用见 ADR 0027，不回退门与实际阻断证据由 [#55](https://github.com/g1331/autsaro/issues/55) 承接。
