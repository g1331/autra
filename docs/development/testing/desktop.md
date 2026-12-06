# 桌面场景

`tests/desktop/*.test.mjs` 通过 Tauri 官方 `tauri-driver` 与平台 WebDriver 驱动真实应用和 IPC，由 Node 内置的 `node:test` 运行。每个文件启动独立的应用会话，使用私有的配置、主目录和临时目录，文件之间没有顺序依赖；场景只使用内置规则，共用辅助位于 `tests/desktop/support/`。

先构建验证版应用（前端打包进程序，不需要开发服务器）并安装 `tauri-driver`：

```powershell
npm run tauri --prefix ui -- build --debug --no-bundle --features native-webdriver -- --profile desktop-test
cargo install tauri-driver --version 2.1.0 --locked
# Linux（私有 display）：
node --test --test-concurrency=2 "tests/desktop/*.test.mjs"
# Windows（专用会话）：
node --test --test-concurrency=1 "tests/desktop/*.test.mjs"
```

运行前把 `AUTOSAR_DESKTOP_APP` 设为构建出的 `target/desktop-test/autosar-config-desktop`（Windows 带 `.exe`）的绝对路径。Node 24 的 `--test` 不接受目录，glob 加引号后由 Node 展开；也可只传单个文件，或用 `--test-name-pattern` 选择检查。`desktop-test` 继承 dev，保留 debug assertions 和 overflow checks，并优化 core；依赖继续采用 dev 配置，构建产物和缓存与普通开发构建分开。`native-webdriver` 只用于验证构建：提供计数器、受管失败和延迟注入，并在 Windows 上通过 WebView2 API 转交 msedgedriver 的启动参数（WebView2 在提权进程中忽略 `WEBVIEW2_*` 环境变量，GitHub 托管 runner 以管理员身份运行）。发行构建不包含这些能力。

人工解析延迟只由 responsiveness 的取消场景显式启用，其他场景不注入延迟。`session.json` 记录每个会话的 display、两个 driver 端口及配置／数据／缓存目录，用于核对并行隔离。

`AUTOSAR_DESKTOP_RESULTS` 指定结果目录，默认使用系统临时目录。每个文件在其中新建私有目录，保存各项检查的截图、`ipc.jsonl`、逐请求证据 `webdriver.jsonl`（按会话内 `id` 配对的 `started`／`completed`／`failed`，包含完整求值表达式、时间和失败原文；请求发出前即落盘，响应体解析失败也保留终态）和会话关闭后的 `process-tree.json`；失败时另存 `failure.png` 与页面文本 `failure.txt`。启动失败也在清理前保存 `startup-failure.json`（原始错误、同步页面上下文与进程树）及可取得的 `startup-failure.png`，Windows 另存 `windows-versions.json`；driver stdout／stderr 分别保存为 `driver.stdout.log`／`driver.stderr.log`，包括代理连接错误；每个流按字节顺序写入，正常关闭等待输出完成，写入或流错误在自有进程清理后报告，附日志路径并保留底层错误。故障断言不匹配时保留原始异常，避免覆盖其路径、错误码及调用栈。验证构建的 `AUTOSAR_NATIVE_REQUEST` 记录 projection／capabilities 命令进入和返回；返回标记位于 Tauri 响应序列化之前，不能视为页面已收到。启动就绪条件使用同步脚本探测，避免 Chromium 将导航中止异步脚本映射为 `script timeout`；错误仍直接失败，不重试。`owned-execution.test.mjs` 还需要用 `AUTOSAR_CC`、`AUTOSAR_OBJDUMP`、`AUTOSAR_GIT`、`AUTOSAR_PYTHON` 声明受控 GCC、binutils、Git 与受支持 Python 的绝对路径；应用环境仍剥除这些变量，由场景通过真实的“执行工具”设置填写，未声明时该文件失败。

异步求值将完整 JSON 结果封装为文本交给 WebDriver，在 Node 端解码，避免大型投影在 native driver 中再次展开为对象树；源字节、字段和深比较仍保留完整值。序列化异常也通过同一错误回调结束请求。

页面求值在 `window.__AUTOSAR_DESKTOP_EVALUATION__` 保留当前编号及 entered／resolved／rejected／callback 阶段，可用只读 observer 同步取证；callback 标记表示向 WebDriver 交出结果，不代表驱动完成序列化或传输。原生 transport 不被替换。页面条件采样写入 `dom-queries.jsonl`，包含完整查询、发出／页面采样／收到时间、返回值及同次 DOM 的活动操作和编辑器状态。失败时，在截图前保留最后采样 `failure-query.json`、随后读取的 `failure-capabilities.json` 与现场进程树 `failure-processes.json`；Linux 另存每个所属进程的线程状态、内存映射及应用、WebKitWebDriver、WebKit WebProcess 的全线程 GDB backtrace（需安装 `gdb`）。每次调试器采集另存 `failure-debugger-<pid>.json`（开始／结束时间、退出结果和采集后进程状态），关闭自动加载和 debuginfod，并在原 20 秒期限用 SIGKILL 结束调试器，避免符号下载／初始化或调试器信号处理拖住采集。关闭所属 Linux 进程组时，在 SIGTERM 后发送 SIGCONT，使调试器遗留的停止态应用能接收终止信号；仍须通过原 15 秒进程身份消失断言。采集错误原样保留，`failure-capture.json` 标明各项采集结果；后续截图不能替代最后查询的现场。每个会话的 `host-start.json`／`host-end.json` 记录宿主 uptime、可用 CPU 数、空闲内存及并行桌面／编译进程，失败另存 `host-failure.json`；时序结论须结合这些现场，不把争用下的失败归因为产品缺陷或计作通过。

- Linux：需要 `WebKitWebDriver`（Debian／Ubuntu 软件包 `webkit2gtk-driver`）、`Xvfb`、`dbus-daemon`、`xsettingsd`、`xdotool` 与 `xclip`。每个会话使用私有 Xvfb display 和不激活服务的私有 D-Bus，原生文件选择框也在该 display 中操作，不触及正在使用的桌面，可在开发机直接运行。D-Bus socket 放在独立的短私有临时目录中，避免长结果目录或场景名超过 Unix 地址长度；正常关闭及启动失败都清理已登记的私有进程和目录。
- Windows：需要与 Edge／WebView2 版本一致的 `msedgedriver` 位于 PATH 中。会话显示真实窗口、读取会话剪贴板并操作原生文件选择框，因此只在 GitHub Actions、Windows Sandbox 或设置了 `AUTOSAR_DESKTOP_DEDICATED_SESSION=1` 的专用会话中启动，否则直接拒绝；不得在日常桌面运行。各会话共用桌面与剪贴板，必须串行运行。
- macOS：`tauri-driver` 不支持 WKWebView，不运行桌面场景。

transport 请求中止或响应体解析失败后，会话保留首个错误并拒绝后续请求，避免在仍执行旧命令的 driver 上排队诊断和关闭操作；WebDriver 返回的正常协议错误仍可继续诊断。关闭会话时先清理所属进程，再断言应用进程树已全部退出并保存证据，最后传播关闭错误，残留时列出 pid、名称和命令行；按 Ctrl-C 或取消 CI 也会结束私有 display 与 driver 进程组。

Linux 的 responsiveness 与 standard-delivery 场景自动启用请求取证，沿用会话目录与 `desktop-ubuntu-24.04-*` 工件：

- `transport-headers.pcap` 保存两个已登记 loopback 端口的 512 字节包快照；`tcpdump.stderr.log` 保存最终捕获／丢包计数。它用于定位两跳请求与响应头，完整响应内容仍由原有断言验证。
- `page-lifecycle.jsonl` 通过独立 loopback beacon 保存 evaluation 的 entered／resolved／callback 阶段；每次 evaluation 内的 `sample.sequence` 在页面事件发生点同步递增，按它核对阶段顺序，文件行序反映 beacon 接收顺序。原生 projection／capabilities 日志中的 `evaluation` 来自该次调用的取证 header，进入与返回仍按原生 `id` 配对。测试保留原生 invoke 函数与 payload。
- `webkit-boundaries.stdout.log` 保存 Automation sequence、UIProcess 命令／响应、WebProcess 命令 token／frame／callback，以及 driver handler 的解析长度、编码与根类型。`prefixHex` 是有界 Latin1／UTF16 存储前缀，含 `autosar-evaluation` 标记；根类型 0–6 依次为 null、boolean、double、integer、string、object、array。存储长度与 Node 收到的 UTF-8 字节数分别记录。
- `interval-threads.jsonl` 每秒保存所属进程与 Node 的线程身份、读取起止时间、状态、wchan、CPU ticks 和 minor／major faults，并给出同一线程 start time 下相邻读取的增量；`request-intervals.jsonl` 记录请求区间与 Node body 收到的长度。采样跨越请求边界时，按实际读取区间解释增量。
- `probe-status.jsonl`、`probe-owners.jsonl`、`probe-maps.jsonl` 与 `probe-capture.json` 保存探针启动／退出、ELF 身份、进程归属、映射和采集错误。权限不足、内核限制或未知 WebKit build 会显式留下 unavailable；保留其余取证并在分析中指出缺少的阶段。

边界探针复用已验证的 WebKitGTK 2.52.6 x86_64 指令位置，挂载前核对 driver／library 的完整 ELF build ID 和每个指令守卫；升级 WebKit 后须按匹配源码重新核对位置并运行控制用例。uprobe 只读取已登记会话的进程，随会话清理；它避免 GDB 在每次成功请求上停止所有线程。需要 `tcpdump`、`bpftrace`、`readelf`，普通用户通过无交互 sudo 启动采集，CI 在既有桌面作业安装这些工具。

下一次超时先从 `webdriver.jsonl` 的 failed evaluation 找到两个标记前缀，再按 Automation sequence／WebProcess token／frame／callback／driver handler 串联该次请求，结合原生命令和页面阶段确定最后已观察到的边界；随后只解释该请求等待区间内的线程增量及已有失败栈。缺少某阶段时先检查探针状态、stderr 与丢包，保留未观察到的事实。`process-tree.test.mjs` 的 controlled native response timeout 用例仅在自己的 fetch 包装中扣留已完成的真实原生响应，等待该请求的线程采样后抛出 TimeoutError，验证失败前落盘和正常所属进程退出；正常场景没有这项注入。控制用例先读取明确的采集可用状态：ready 时验证完整边界、两跳及丢包；unavailable 时验证原因、其余请求／页面／线程证据与清理。缺少可用状态记录仍报错，避免把工件丢失误认作预期降级。

同一台 Linux 机器可以在不同工作树中并行运行多个场景。手动中止或清理时只结束自己启动并记下的进程或进程组（如用 `setsid` 启动后 `kill -- -<pgid>`），不要按名称或命令行匹配（`pkill -f`、`killall`），否则会连带结束其他工作树正在运行的场景。

在沙箱或容器外执行的会话，须在执行会话的同一宿主 PID 命名空间核对进程退出；另一命名空间的 `/proc` 看不到目标 PID，不能证明它已退出。归因时记录每次进程／线程读取的实际时间，集合入口时间不能代表所有后续读取；缺页次数和 CPU 时间是生命周期累计量，只有同一请求区间的增量及对应栈才能说明该次等待中的活动。

`desktop.yml` 在 GitHub 托管的 `ubuntu-24.04` 与 `windows-2025-vs2026` 上各构建一次验证版，将应用、资源与 tauri-driver 上传为工件，再按 workflow 的 `matrix.include` 在每个平台运行两个场景分片。Windows 将原来较短的启动与进程场景和交付场景安排在同一台 runner，复用工具安装。每个文件只属于一个分片，Python 开发测试检查全量覆盖。Linux 分片内文件并发数为 2，Windows 为 1；文件内有状态的检查保持顺序。每个分片都保留自己的结果工件 14 天，任一分片失败或取消都会使 master 的 `Post-merge checks result` 失败。每次 master push 由 [`Development checks`](README.md#ci) 调用完整场景。Extended 不重复自动运行桌面；手动 Extended 仍运行全量。手动运行 `desktop.yml` 可在 `scenarios` 中填写以空格分隔的场景文件或 glob，只运行受影响的场景，默认全部。这些场景验证开发构建的界面与 IPC，不提供安装包、无源码 checkout 或断网环境的验收证据。

## 编写场景

- 主动刷新页面使用 WebDriver `POST /session/{id}/refresh` 并等待导航响应，再查询新文档的 timeOrigin、公开界面与原生 transport。不要用定时 `location.reload()` 后立即探测脚本：脚本及其返回的 Promise 可能跨越旧 frame 的 unload；`execute/sync` 本身不能等待尚未开始的定时导航。导航错误直接失败，不能通过重试掩盖。
- 原生交互按真实异步操作边界同步：对话框出现后等待其可操作且获得焦点，再测试键盘；保存配置后同时核对界面控件解除忙态，不能把 capability 值已更新当作界面动作已完成；对话框关闭后等待后台事务完成，再发起后续 IPC。不能用弱化并发拒绝或固定延时掩盖操作竞态。
- 需要显示对象行的非空工程场景，导入后等待工程树发布对象行再读取完整原生投影。工作区标签页先于异步对象投影出现，操作状态消失也不代表对象树已接纳结果；过早读取会与界面的完整投影请求重叠。虚拟化场景只检查已挂载对象行，完整内容和末端对象仍由原生投影及键盘断言核对。
- 大型工程树按完整逻辑树检查内容和滚动范围，按视口检查挂载行数；使用真实 Home／End、父子方向键和搜索验证离屏对象可达，不把当前 DOM 行数当成工程对象总数。
- 场景按 IPC 错误的消息 key 判断后端错误，不匹配界面翻译文本。
- Windows 上 msedgedriver 的参数只能经上述 WebView2 API 转交，不要另设 `WEBVIEW2_USER_DATA_FOLDER`。改写应用的 `USERPROFILE` 时须提供 `Desktop`，否则 Shell 会在原生选择框之外再弹出“位置不可用”；场景遇到选择框以外的原生对话框应失败并报告其文字，不能静默关闭。

## 必需门禁的证据条件

#91 的门禁提升仍须先取得两个平台连续至少五次正常触发、无重试的完整成功运行，场景阶段目标为每个平台不超过 15 分钟。保留原有场景与断言，不通过手动重跑矩阵构造连续成功记录。文档改动导致的 skipped desktop 和绿色汇总不计入执行序列；失败、取消和后续成功的重试均保留，不能从序列中删掉失败。

核查每次运行的 commit、触发事件和 `run_attempt`，再从各分片的实际日志核对文件名单、执行／失败／跳过数量及 Node 场景耗时。构建依赖、验证版应用构建、分片准备、场景步骤和排队分别计时；并行分片的平台场景关键路径取最慢分片，不把所有分片相加，也不把构建到末片结束的墙钟时间称为场景耗时。部分选择的手动运行不能代替全量证据。jobs、日志或工件不可读时保留证据缺口，不凭汇总成功提升门禁。

Development checks 复用 `desktop.yml` 的共享构建和分片，在 master 的 `Post-merge checks result` 汇总。Extended 的手动入口保留。#311 的历史请求归因须依其自身出口判断，后续绿色运行不构成其根因修复证明。

## R11 参考配置验收

两份 R24-11 工程共用组合与数据类型基座。项目覆盖层提供 ECU Extract、ECUC、应用接口与 BSW 调度，并分别选择控制器的 FD 位速率切换设置。跨项目语义差异核对第四路 CAN 网络的新增与 FD 控制器属性的变化。桌面从 `platform` 切换到 `commissioned` 时，应显示发送初值变化，保存重开后由第一个周期帧验证生效。

| 工程 | 物理 CAN 通道 | HOH | CanIf Rx／Tx PDU | 周期输出 | 事件输出 |
| --- | ---: | ---: | ---: | --- | --- |
| `two-bus` | 2 | 7 | 7／5 | 两路 Classical CAN，主路初值 17 | 两条跨通道路由，一条转发 12 字节 FD |
| `four-bus` | 4 | 17 | 12／5 | 扩展 ID FD，初值 −33 | 三条跨通道路由，其中一条转发 12 字节 FD |

两份工程都覆盖标准／扩展 ID，8 位无符号、16 位有符号、32 位无符号信号与 Intel／Motorola 字节序。周期发送走 COM，事件发送由收到配置内网关 PDU 触发。表中的规模用于验收。

### 本地重放

按[本篇开头的桌面场景配置](#桌面场景)构建应用并声明工具，在仓库根目录运行。将 `AUTOSAR_R11_PROJECTS` 指向一个新的绝对路径，以便保留未编辑的输入工程。

```sh
export CARGO_BUILD_JOBS=2
export AUTOSAR_R11_PROJECTS="$(mktemp -d)"
cargo test --locked -p autosar-config-core --test it -- r11_reference::
node --test tests/desktop/r11-reference.test.mjs
uv run --locked python -m autosar_tooling requirements
uv run --locked python -m autosar_tooling assets check
uv run --locked python -m autosar_tooling quality --scope all --merge-base origin/master
```

GitHub 的 `Desktop acceptance` 入口在 Linux 和 Windows 分别从本次提交准备输入并执行同一场景。可以通过 `scenarios` 只选 `tests/desktop/r11-reference.test.mjs`。在两平台结果工件的 `r11-reference-*` 目录中查看 IPC、已保存工程、封存包和接收端的 `build.log`、`host-batch.log`。

Windows 作业从已安装的 WebView2 Runtime 读取版本，核对 EdgeDriver 的前三段版本号。runner 自带的驱动不匹配时，从微软下载对应版本，核对后放到测试进程的 PATH 上。复核 Windows 日志时核对两项版本及原生会话启动结果。

Linux 作业从 Ubuntu 固定快照单独提取目标锁定的 `objdump`，校验安装包与可执行文件摘要，并把绝对路径传给接收端。系统 binutils 仍由 runner 管理。更新目标锁时同步核对工作流的快照、软件包和摘要。

### 复核

- 在两份工程上比较变体，核对初值从 0 分别变为 17 与 −33。非法变体分别改变 Motorola 起始位和有符号信号位宽，验证预览拒绝、选择和保存字节保持原值。
- 把桌面导出的包交给独立接收端。包内 `ecu-tool.py` 在外部目录校验文件清单、摘要和工具约束，然后用声明的 GCC／binutils 编译。接收端只用标准库 Python 与声明的本机工具，执行 ECU 的 HostBatchV2 入口。
- 核对[独立向量](../../../tests/desktop/support/r11_receiver.py)的周期帧、路由帧和四字节应用读回。两份工程都先在错误通道送入同 ID、格式及长度的 FD 帧，验证无转发，再验证正确通道只向指定目的通道转发。向配置为 4 字节的 Classical COM PDU 送入 3 字节数据，检查拒绝、应用数据保留和后续合法输入。逐帧比较通道、ID 类型、FD 标志、长度、数据和发送时刻。
- 核对 `requirements` 输出，涉及模块的未处置条目与失效引用均为 0。处置中登记的规范缺口仍按各模块的范围记录。

主机 CAN FD 证据仅覆盖两份配置的主机数据通路、跨通道路由和已验证的 CanTp 传输向量，不外推到 MCU 或 CAN FD 诊断。
