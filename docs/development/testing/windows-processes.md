# Windows 进程

## Bash 调用与崩溃转储

- Python 测试运行脚本时，Windows 必须显式选用 `Path(os.environ['ProgramFiles']) / 'Git/bin/bash.exe'`（裸 `bash` 会误启 WSL），传参用 `as_posix()` 与 `--noprofile --norc -eo pipefail`。
- 交付运行时保持 `SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX`；仅 stack/restart 正常取证夹具在初始化后清除抑制位并设 `WerSetFlags(WER_FAULT_REPORTING_NO_UI)`。故意崩溃探针（如 `port-restart.exe` `unhandled`/`foreign`）保留抑制位，避免写 ~10 MB WER 转储触发 10s 超时。
- WER LocalDumps（`DumpType=2`，最多 3 份）仅按需排查配置，不常驻 CI（[ADR 0034](../../adr/0034-engineering-simplification-and-fast-ci.md)）。

## Job 成员取证与 `conhost.exe` 收尾窗口

- **Job 归零与 `windows-job-v2`**：`root exit=0` 不代表整树退出；父子归属按 PID＋`created_100ns` 校验防 PID 复用；正常路径仅暂存生命周期，仅在非零退出、超时或 `orphaned_members` 时写完整 `windows-job.jsonl`（可用 `AUTOSAR_JOB_EVIDENCE_DIRECTORY` 保留排查现场）。
- **清理前系统快照**：清理时仍有残留成员，调用一次 `NtQuerySystemInformation(SystemProcessInformation)`（16 MiB 缓冲）按 PID＋创建时间记录父 PID、镜像与 `state=5` 的 `wait_reason` 至 `system_snapshot`（不打开成员句柄，拒绝访问时仍可取证）。
- **`conhost.exe` 200 ms 宽限与 5 s 有界等待**：`CREATE_NO_WINDOW` 会产生受管 `conhost.exe` 后代，其从 Job 计数消退可能滞后至 ~400 ms。200 ms 记账宽限后，仅当全部剩余成员均为此前按 `GetSystemDirectoryW` + PID + 创建时间识别的 `conhost.exe` 且 `GetExitCodeProcess != STILL_ACTIVE` 时，才额外等待至多 5 s（受命令绝对期限约束）；其余情况一律判为 `orphaned_members`。
