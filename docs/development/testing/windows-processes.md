# Windows 进程

## Bash 脚本测试

Python 测试执行 Actions 的 Bash 脚本时，Windows 显式选择
`Path(os.environ['ProgramFiles']) / 'Git/bin/bash.exe'`；裸 `bash` 会启动系统 WSL 入口。
沿用 `test_core_build_dependencies.py` 的 `--noprofile --norc -eo pipefail` 调用，
传给 Bash 的路径使用 `as_posix()` 并正确引用，用含空格的临时目录检查路径传递。
失败断言附 shell 路径、返回码和 stdout／stderr，便于区分启动失败与脚本行为失败。

## 崩溃转储（按需排障）

按 [ADR 0034](../../adr/0034-engineering-simplification-and-fast-ci.md)，Windows WER LocalDumps 与 ETW 采集不再常驻 CI 作业（原 `windows_etw` 诊断脚本已退役）；需要复现或排查 Windows 进程崩溃与句柄残留时，可按本节约定按需配置 [WER LocalDumps](https://learn.microsoft.com/en-us/windows/win32/wer/collecting-user-mode-dumps)：
完整转储写入临时目录的 `native-crash-dumps`，最多保留 3 份。退出回调崩溃的控制程序完整转储约 10 MB，采用 `DumpType=2` 保留异常 CONTEXT、
全部线程栈和进程内存。

交付运行时保持原 `SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX` 策略。
stack 测试夹具在 OS 初始化后的 `StartupHook` 中清除抑制位，并通过
`WerSetFlags(WER_FAULT_REPORTING_NO_UI)` 显式选择无交互采集；独立 restart 测试入口自行设置。
[`SEM_NOGPFAULTERRORBOX`](https://learn.microsoft.com/en-us/windows/win32/api/errhandlingapi/nf-errhandlingapi-seterrormode)
会抑制 WER，因此由这些测试夹具选择性清除。`WerSetFlags`／`WerGetFlags` 由现有 Kernel32 提供，
无需额外导入库；固定 MinGW 的实际退出程序已核对导入表。

故意崩溃的探针在进程内保持 `SEM_NOGPFAULTERRORBOX`：`port-restart.exe` 的 `unhandled`、`foreign`
模式与 stack 夹具的 `unrelated` 场景以预期的未处理异常结束，若进入 WER 会写约 10 MB 完整转储，
转储耗时还会超过测试的 10 秒期限（#543）。LocalDumps 的全局配置保持不变，新增故意崩溃的
探针沿用同一做法。

自然复发后先保存同一作业的 dump 与现有失败现场，使用 Windows SDK 的 x64 `cdb`：

```text
cdb -z <file.dmp> -c ".symfix; .reload; .ecxr; .exr -1; ~*k; q"
```

按异常码、指令地址、访问地址、线程和模块偏移关联 stderr 与 `windows-job.jsonl`；
MinGW 程序同时保存对应二进制，用 `addr2line` 解析项目帧。正常 `ExitProcess`／
`TerminateProcess` 退出及受管超时终止按各自契约处理；LocalDumps 采集未处理崩溃。

生产构建原样运行时，可另用预先附加的 ProcDump（`-ma -e -x`）采集；该路线本次未接入。

## Job 成员取证

supervisor 启动须收到期限内的认证就绪响应。Windows Job 归零与进程退出可能有窗口，
检查已关闭须按创建时间排除 PID 复用并有界等待退出事件；按父 PID 归属时要求子进程创建
不早于父进程。root exit=0 不证明整树退出；诊断先保存清理前的成员身份、归属、退出与
CPU 采样，随即释放观察句柄；写入失败不得阻断清理。`windows-job.jsonl` 随 owned capture
保存阶段与完整结果；查询错误或截断标为不完整。

Rust 外层与 Python 进程监督层使用 `windows-job-v2`
记录：`assigned`、`root_exited`、`before_stop`、`stopped`、`result`。正常成功只暂存记录；
非零退出、超时、成员回收或 OrphanedMembers 才写完整 `windows-job.jsonl`。
按需排查时可通过设置 `AUTOSAR_JOB_EVIDENCE_DIRECTORY` 另存失败记录，避免测试成功后删除主动反例现场。

### 系统进程快照取证

清理前仍有成员时，Rust 外层与 Python 进程监督层各调用一次 `NtQuerySystemInformation(SystemProcessInformation)`，
按 PID＋创建时间匹配，将父 PID、镜像和线程状态写入成员的 `system_snapshot`。
`state=5` 的 `wait_reason` 是采样时的等待原因；其他状态保存空值。
该查询不打开成员句柄，缓冲区固定为 16 MiB，查询失败保存 `system_snapshot_error`。
原 `image_error` 保留；系统快照提供的镜像与进程句柄查询各自标明来源。

读取失败现场时：

1. 在对应 capture 的 `before_stop` 找到活动成员的 PID＋`created_100ns`、wait 与 membership，
   再读 `system_snapshot` 的镜像、父 PID、线程状态和等待原因。
2. 结合 `before_stop`、`stopped` 与成员退出码对比清理前后的成员驻留、等待状态与退出结果（离散快照不包含内核级事件时间线，无法重建线程结束与进程对象 signaled 之间的精细先后顺序）。
   查询错误和顺序采样的窗口都保留在报告中；归属和完成判定仍由原 Job 逻辑执行。

Python 的三层 orphan 反例（`test_windows_orphan_identity_survives_image_access_denial`）通过注入镜像 API 拒绝访问验证：清理前报告仍经 `system_snapshot` 保留子进程身份、镜像、父 PID 和线程等待原因；Rust 的三层 orphan 反例同步在真实孤儿树上断言相同的 `system_snapshot` 成员字段（未单独注入镜像 API 拒绝访问）。普通成功路径不落完整报告。

### Console host 收尾窗口

`CREATE_NO_WINDOW` 创建的命令会得到一个隐藏 console，由根进程的后代 `conhost.exe` 承载，该
进程也属于命令的 Job。最后一个客户端退出后 console host 立即退出（实测约 3 ms），但进程对象的
收尾与 Job 活动计数的下降可能滞后：一次 CI 工件（`windows-job-evidence`，ETW 共 1619 个 console
host）中 p50 为 2.6 ms，p99 为 6.5 ms，滞后超过 100 ms 的只有同一段 ProcessStop 事件间隔内的
四个样本（398–404 ms），其中两个导致 Job 在 200 ms 记账宽限届满时仍有成员，被判为
`orphaned_members`（#412、#414）。

200 ms 宽限是根进程退出后的轮询窗口，判定依据是“观察到 Job 为空”：观察时刻受调度影响，可能
晚于宽限和命令期限，这条原有路径不做绝对期限检查，本次修复保持不变。
`tests/python/process/test_windows_console_host.py` 与 Rust 的
`the_accounting_grace_is_a_fixed_window_after_the_root_exit` 固定了这一现状。下面新增的 host
额外等待则受命令绝对期限与 5 s 上限约束。

宽限届满后，Rust `ProcessTree::hosts_finished` 与 Python
`WindowsJob._hosts_finished` 只在以下条件同时成立时继续等待：

- 剩余成员全部是此前记录的 `GetSystemDirectoryW` 所返回目录下的 `conhost.exe`；读不到系统目录时
  不识别任何 host。身份按 PID＋创建时间记录。#414 的 Windows protocol 现场中，根退出时镜像查询
  已拒绝访问，因此等待根退出的每次轮询、首次观察到根退出及宽限期内都记录可读取的宿主身份。
- 这些 host 的 `GetExitCodeProcess` 已不是 `STILL_ACTIVE`。

等待上限取 5 s，与 `stop` 在 `TerminateJobObject` 后等待成员离开的既有预算一致，并受命令的绝对
期限约束。每次观察后先对照期限与上限，晚于它们才第一次看到 Job 清空也判失败。其他成员、仍在
运行的 host、不可读的成员列表或超过上限，仍按 `orphaned_members` 处理。Python 在分类过程中抛出
异常时同样先关闭 Job 再向上传播。

Python 的 `tests/python/process/test_windows_console_host.py` 用模拟 Job 与时钟在各平台覆盖等待
规则；Windows 作业另验证真实 console host 被识别。真实泄漏的后代由既有 parent-first 反例保持失败。
