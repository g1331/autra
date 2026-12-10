# 受控主机 Automotive OS runtime

内核固定为 FreeRTOS V11.3.1（`054e14f3397023aa83813a65aa065fc4597d481b`），生产补丁已直接合入 `third_party/freertos/`（保留 MIT 许可与两份来源清单）。配置表计数与模块索引使用 `uint32`（`CounterType` 为 `uint32`，汽车 `TickType` 为 `uint64`，FreeRTOS `TickType_t` 为 `uint32`），任务名为 NUL 结尾 `const uint8` 字节串，仅在调用原生接口时转换指针。`CounterType` 与 `TimeInMicrosecondsType` 由 `Rte_Type.h` 唯一定义，`Rte_Os_Type.h` 包含该头；所选 Counter 转换宏参数只求值一次（`0..UINT32_MAX`，整数秒向下截断）。

## 核心机制与契约

- **调度与生命周期**：`Os_TargetConfigType` 静态配置 Task/资源/内部资源/Counter/Alarm/ScheduleTable/Hook 与逻辑中断，backend 由 FreeRTOS 决定 Running/抢占/切换，自有 OS 层维护激活 FIFO、事件与资源 ceiling。`StartOS(OSDEFAULTAPPMODE)` 成功后不返回；Task 意外返回触发 `MISSINGEND` 并清理遗留资源与屏蔽状态后再完成本次激活；支持 `EXTENDED` 与 `STANDARD` 配置，`ErrorHook` 不递归覆盖外层快照。
- **`RES_SCHEDULER` 与链接资源**：`OsUseResScheduler=true` 时生成全本核 Task 可访问、天花板为最高优先级的虚拟 `RES_SCHEDULER`（依 `SWS_Os_00850` 忽略同名显式资源）；`use_res_scheduler=0` 时同名配置资源按普通资源处理（`SWS_Os_00854`）；`linked` 资源解析至同一根资源并校验天花板、ISR 访问与无环（`SWS_Os_00855`）。
- **中断与服务绑定**：`TASK`/`ISR`/`ALARMCALLBACK` 经 `OS_TASK_ENTRY`/`OS_ISR_ENTRY` 绑定；嵌套 ISR 共用同一 S 线程原生栈并在 Cat2 退出清理泄漏屏蔽/资源；`Os_IsrConfigType.entries` 可选 32 槽表（保留槽 0/1、Cat1、无优先级及已配 mailbox 槽禁止绑定）。`Os.h` 内联 38 个 C99 服务（`TerminateTask`、`isOsStarted`、`NextScheduleTable` 保留外部定义）。
- **同步 Counter 服务**：`generated/include/Rte_Os.h`、`generated/src/Rte_OsService.c` 与 `Os_Service.arxml` 提供 `Rte_Call_OsService_GetCounterValue`/`GetElapsedValue`，输出单位为 tick（`SWS_Os_00560`）。
- **受控时间与栈安全**：采用 `controlled_logical_ms` 逐 ms 推进，墙钟不驱动汽车时间。Windows 由原生线程栈/保护页与 `VirtualQuery` 检验；Linux 为每个 Task/dispatcher/控制线程分配独立 `mmap` 栈 + 低端 `PROT_NONE` guard + `sigaltstack`（ASan 使用 fiber 生命周期，pthread 启动栈仅一次性切换），以 `SIGRTMIN`+代次 CAS（`1..INT32_MAX-1`，`INT32_MAX` 表示不可逆停止）与 `futex` 停放，`SIGRTMIN+1` 无锁故障停机。仅注册 guard 页内 `SIGSEGV`/`SIGBUS` 判定栈故障并 fail-closed，不在信号 handler 调用 Hook 或 stdio。

## MISRA 与原生平台边界（按源码位置）

- **副作用与布尔实参（`R13.5` / `R14.3` / `R10.3` / `R12.1`）**：Linux 异步调用与 `volatile` 读取（含 `linux/0002`）拆出 `&&`/`||` 右侧；故障桩在生产分支无恒假循环；`OS_RESOURCE_CREATE` 为私有宏（保证失败分支不求值创建表达式）且参数加括号（`R20.7`）；`__atomic_compare_exchange_n` 的 `weak` 实参传 `false`（`R10.3`）；`SuspendThread` 表达式加括号且单出口（`R12.1`/`R15.5`）。
- **已知固定工具误报（不修改原件、不加 suppression）**：Cppcheck 2.21.0 对 FreeRTOS 排除分支同名宏报告 47 处 `R5.5`、对 `prvCreateIdleTasks` 复制 `"IDLE"` 报告 `arrayIndexOutOfBounds`（经 GCC `-E -dD` 与 UBSan 证伪）、对匿名 `mmap(..., fd=-1)` 报告 `invalidFunctionArg`；这些误报保留原始诊断并由人工裁决记录，不改固定内核或模型。
- **回滚与上下文复制（`D4.7` / `D4.13` / `R21.15`）**：Linux `Os_HostCreateActor` 失败回滚检查 `munmap` 返回（失败即 `ExitProcess(1)`），join/detach/close 状态原子迁移防提前关闭；上下文与 FP 快照通过 `const void *`/unsigned-char 视图复制以符合 `R21.15` 与 `R11.3`。

## 构建、段映射与测试

```sh
uv run --locked python -B -m unittest discover -s tests/python/native -p test_os_suites.py
```

- `-k` 可筛选 27 个独立 C99 消费者套件（如 `stack`、`lifecycle`、`nested_interrupts`、`time`），Linux 单 harness 限时 10s。
- 两平台均将 `Os_InterruptVectorTable`（32 槽）链接至 256 字节可写 8 字节对齐 `.os_vec` 段；代码与常量通过成对 `Os_MemMap.h` 映射至只读 `.os_code`、`.rdata`/ro-reloc、`CLEARED` 与 `INIT`（`OS_MEMMAP` 仅在配对期间有效）。

## ARTI observation

交付工程包含 `generated/descriptions/Os_Arti.arxml` 描述真实 OS/Task/Cat2 ISR/栈/Counter/Alarm/ScheduleTable 与可选资源。`Os_Arti.h` 优先包含 `Arti.h` 并通过 `ARTI_TRACE` 发出 Task 转换、Cat2、5 个 OS Hook 与应用服务入口/返回事件（内存环形缓冲上限 4096 条 `Arti_Events`，零阻塞 I/O，溢出计入饱和计数器 `Arti_EventsDropped`；成功 `Terminate`/`Chain`/`StartOS`/`ShutdownOS` 不返回故无 Return 事件）。`Arti_Init` 在 actor 启动前运行；`Arti_GetVersionInfo` 报告版本 `1.0.0`、模块 ID `5`（BSWGeneral Appendix A.2）与未分配 vendor ID `0`，空指针触发 `ARTI_E_PARAM_POINTER`。
