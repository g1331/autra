# 运行时架构

本篇属于[架构](README.md)，描述当前运行时分层、调度所有权、独占区并发与主机终止/重启边界。

## 分层与接口分离

```mermaid
flowchart LR
  App[应用 SWC] --> RTE[生成 RTE] --> API[标准 BSW 公开接口] --> State[模块私有状态]
  State --> Port[执行适配端口] --> Host[Windows / Linux 原语]
  RTE --> SchM[生成 SchM] --> OS[自有 OS 语义层] --> Backend[唯一 backend] --> Kernel[FreeRTOS 内核]
  State --> SchM
```

- **标准/私有/主机严格分离**（[ADR 0009](../adr/0009-standard-private-and-host-interface-separation.md)）：标准名称接口满足标准签名与语义，私有状态（`<Mip>_Internal.h`）与主机注入/输出适配不侵入标准公开头；`runtime/bsw/` 禁止引入主机头或直接调用 FreeRTOS/平台线程 API。
- **测试控制隔离**：`OS_*_TESTS`、`ECU_TARGET_TESTS` 与 `--control-source` 仅编入测试构建，生产 `HostBatch` 拒绝混入。

## 调度、时间与执行所有者

- **唯一调度 backend**（[ADR 0004](../adr/0004-freertos-kernel-with-own-os-semantics.md)）：单核 SC1（参考配置 Extended Status）。FreeRTOS 内核独占 ready 队列、抢占与上下文切换；自有 OS 层管理激活 FIFO、事件、资源 ceiling、Counter/Alarm/ScheduleTable、Hook 与 ARTI。
- **受控时间与单一所有者**（[ADR 0005](../adr/0005-controlled-host-targets.md)）：时间模式 `controlled_logical_ms`（uint64 逻辑 epoch，待内核/Counter/输出静止后再推进下一 1 ms tick，墙钟不推进汽车时间）。通信开放后 Extended `Task_Ecu` 保留 BSW 周期与输入邮箱唯一 owner；应用 Runnable 按实例、事件、任务和位置映射，可在独立 Basic/Extended Task 上执行（[ADR 0036](../adr/0036-rte-task-dispatch-and-local-queues.md)）。阻塞 I/O 留在宿主桥。
- **应用任务分派**：周期由 Alarm/ScheduleTable 提供；Extended Task 读取并清除事件快照后按位置评估，Basic Task 每次激活执行同一可区分来源的有序序列。非并发 Runnable 的多个触发源须留在同一任务。本地队列归接收实例，RTE 区内复制、区外通知；同步任务服务限单客户端、深度一、独立高优先级任务可立即抢占调用者。依赖 owner 的普通读写与直接服务仍在 owner 上执行。
- **HostBatch 边界**（`Ecu_HostBatch` 解码 → `Ecu_HostBridge` 准入/推进/收据 → `Ecu_Target` owner）：每批上限 256 消息 / 1000 ms / 256 输出槽 / 5000 ms watchdog；同刻先注入输入再推进 tick，仅实际 `write/flush` 成功后提交 TxConfirmation；`COMMIT_OK` 要求 `Task_Ecu` 回到 Waiting 且队列排空。
- **8 阶段 bootstrap 与逆序退役**：`SchM` → `Det/EcuM` → MCAL 与 I/O → `CanIf/CanSM/LinIf/LinSM` → `LSduR/PduR/Xcp/CanNm/OsekNm/Nm` → `Com/ComM/BswM/WdgM` →（可选）`CanTp/Dcm` → `RTE` 与通信启动。具体调用按配置裁剪；有持久层时先完成 prepare，由 EcuM 编排存储启动，再在 owner 上继续 bootstrap。失败即 `ShutdownOS(E_OS_STATE)`，按已开始阶段逆序退役。
- **真实执行栈**：Windows 检测原生线程栈边界与保护页，Linux 使用独立 `mmap` 栈 + `PROT_NONE` guard；栈故障触发 `E_OS_STACKFAULT` 停机，不用 FreeRTOS 数组代替真实执行栈。

## 模块状态所有权

| 所有者 | 拥有状态（两模块不共享同一可变状态） |
| --- | --- |
| `Can` / `Fls`（MCAL） | 控制器模式、pending TX/RX、快照与确认 token；Flash 页/扇区异步作业 |
| `Adc` / `Dio` / `Pwm` / `Gpt` / `Lin` / `Wdg`（MCAL） | ADC 组与结果、数字通道值、PWM 占空比/周期、定时器通道与通知、LIN 帧/通道状态、看门狗模式与触发条件 |
| `CanIf` / `LSduR` / `PduR` | CanIf controller/PDU mode、过滤与 Tx 软件缓冲；LSduR/PduR 持 const 路由配置，不拥有 CanIf 的缓冲 |
| `CanTp` / `Com` / `Dcm` | TP 连接与 Tx N-PDU 代次；信号/组影子缓冲与计时；诊断会话、缓冲、admission、通信控制与重启交接 |
| `ComM` / `BswM` / `Det` | 通道请求与模式聚合；规则仲裁；开发/运行时报告 |
| `CanSM` / `CanNm` / `Nm` / `OsekNm` | Bus-Off 恢复；CanNm 5 态状态机；Nm 协调与 BusNm 分派；OsekNm 逻辑环、令牌、休眠与 LimpHome 状态 |
| `CanTrcv` / `LinTrcv` / `LinIf` / `LinSM` | 收发器模式/唤醒；LIN 调度表、帧请求与通道状态；LIN 模式转换 |
| `Crc` / `MemIf` / `MemAcc` / `Fee` / `NvM` | Crc 无状态计算，MemIf 配置分派；MemAcc 作业准入/完成；Fee 双 Bank 索引/作业；NvM 异步块台账与永久 RAM 映像 |
| `Dem` / `FiM` | Dem 去抖、DTC、冻结帧与老化；FiM 持功能权限/可用性及抑制计数，区外读取 Dem |
| `EcuM` / `WdgIf` / `WdgM` / `IoHwAb` | EcuM 启停、唤醒与持久层编排；WdgIf 配置分派；WdgM 监督实体/检查点；IoHwAb 只读信号映射配置，I/O 状态归下层驱动 |
| `E2E` / `Xcp` | E2E 无可变全局状态，Profile/SM 状态由调用方逐通道持有，Com 管理自身保护快照；Xcp 持会话、响应台账与逻辑 RAM 白名单对象 |
| `RTE` / `Os` / `ECU` / `App` | RTE 逐实例接收快照/FIFO、只读 CDS 与任务服务请求/响应；Os 任务、事件、资源、时间对象与 ARTI 追踪；ECU 批次 admission/ticket/输出队列；App 用户算法 |

以上覆盖 `runtime/bsw/` 的 30 个模块（含 `OsekNm`）、`runtime/mcal/` 的 8 个模块及 `runtime/os/`；ARTI 是 OS 追踪支撑，生成 RTE 与集成胶水分别列出。模块状态归属不等于全部应用只在同一任务执行。

## 独占区协议

遵循 [ADR 0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md)：每个有可变状态的模块仅进入自身 `<MODULE>_STATE`，**持区期间严禁调用其他模块、`Det`、回调或平台 API，且区不嵌套、不重入**（主机 `Can_HostLock.c` 检测跨区/同区嵌套并立即终止进程）。

- **区外并发保障**：原由共享锁承担的语义改由模块协议保证——占用后调用、调用后结算（Tx 台账 + 取消代数、`lower_pending`、`DCM_TRANSMITTING`）、单飞有序冲刷发布、迟到事件按电平重算并核对初始化状态。
- **真忙语义**：不以 try-lock 报告 `CAN_BUSY`；驱动在 `TxConfirmation` 返回前仍占用发送槽，上层不在确认回调内直接复用同 N-PDU 发下一帧。
- **窗口验证**：测试通过线程握手在 `SchM_Exit_*` 后、消费者前暂停，验证重入取消与结果恰一次收敛。

## 主机终止、流协议与激活重启

### 锁失败、流 I/O 与终止（`134` 退出契约）

- `Can_Fatal` 与 `Det_PlatformHalt` 直接调用平台进程停止（Linux `_exit(134)`、Windows `TerminateProcess(..., 134)` / trap 回退），不调用 `abort()` 或 CRT 清理（规避 `R21.8` 并防止损坏锁状态执行析构），集成方以退出码 **134** 识别故障；`Det_ReportError` 在全部开发 hook 顺序返回后停止。
- `Os_HostIo.h`、`HostBatch` 与 `probe` 直接操作原生句柄/fd（不走 stdio 缓冲与 CRT 文本转换），Linux 仅屏蔽调用线程 `SIGPIPE`；`report_and_exit` 输出失败会将原本成功的退出转为 `E_OS_STATE`。

### 激活重启（E4-HOST-RESTART）

- Task 首次经 `native_task_start` 注册真实执行栈进入 `Os_PortTaskLoop`；正常终止或 `ChainTask` 在结算 FIFO/资源/`PostTaskHook`/ARTI 并退出 critical 后调用 `Os_PortRestart`（Linux 使用 DWARF personality + `libgcc` unwind 恢复非易失寄存器与硬件 shadow stack；Windows 使用专用异常码 + `RtlUnwindEx`），不重建线程/TCB/物理栈；所有被遍历单元启用 `-fexceptions`。
- `Os_LinuxNative` 通过系统 UAPI 直接调用 futex/gettid/sigaltstack（去除 `_XOPEN_SOURCE`/`_GNU_SOURCE`/`_WIN32_WINNT` 等特征宏）；平台异常与重启均不使用 `<setjmp.h>`（`R21.4`）。

## 当前支持剖面与边界

唯一主线为 `singlecore-ecu-v1`：支持多通道 Classical/FD CAN 及诊断、LIN、标准网络管理与 OsekNm 伴随栈、五层存储、EcuM、看门狗、I/O、E2E、FiM 与 Xcp。多实例/委派与单核应用任务映射遵守 [ADR 0036–0038](../adr/0036-rte-task-dispatch-and-local-queues.md) 及[多组件剖面](../standards/multi-component-profile.md)；未配置标准 CanSM 的旧工程保留 Ecu_HostBusSM 路径。未支持输入在生成前拒绝，主机与裸机软件探针不替代物理板卡证据。
