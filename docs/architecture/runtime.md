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
- **受控时间与单一所有者**（[ADR 0005](../adr/0005-controlled-host-targets.md)）：时间模式 `controlled_logical_ms`（uint64 逻辑 epoch，待内核/Counter/输出静止后再推进下一 1 ms tick，墙钟不推进汽车时间）。通信开放后唯一 Extended `Task_Ecu` 串行拥有应用与 BSW 状态；阻塞 I/O 留在宿主桥。
- **HostBatch 边界**（`Ecu_HostBatch` 解码 → `Ecu_HostBridge` 准入/推进/收据 → `Ecu_Target` owner）：每批上限 256 消息 / 1000 ms / 256 输出槽 / 5000 ms watchdog；同刻先注入输入再推进 tick，仅实际 `write/flush` 成功后提交 TxConfirmation；`COMMIT_OK` 要求 `Task_Ecu` 回到 Waiting 且队列排空。
- **8 阶段 bootstrap 与逆序退役**：`SchM` → `Det` → `Can` → `CanIf+BusSM` → `LSduR+PduR` → `Com+ComM+BswM` →（可选）`CanTp+Dcm` → `RTE` 与通信启动；失败即 `ShutdownOS(E_OS_STATE)` 并按已启动阶段逆序退役。
- **真实执行栈**：Windows 检测原生线程栈边界与保护页，Linux 使用独立 `mmap` 栈 + `PROT_NONE` guard；栈故障触发 `E_OS_STACKFAULT` 停机，不用 FreeRTOS 数组代替真实执行栈。

## 模块状态所有权

| 所有者 | 拥有状态（两模块不共享同一可变状态） |
| --- | --- |
| `Can` / `Fls`（MCAL） | 控制器模式、pending TX/RX、快照与确认 token；`Fls` 页/扇区作业状态（`FLS_STATE`） |
| `CanIf` / `LSduR` / `PduR` | controller/PDU mode 与路由过滤；`LSduR`/`PduR` 仅持 const 路由配置（无 Tx buffering） |
| `CanTp` / `Com` / `Dcm` | 连接状态与 Tx N-PDU 代次；信号/计时；诊断会话、请求/响应缓冲与 admission |
| `ComM` / `BswM` / `Det` / `CanSM` / `CanNm` / `Nm` | 通道请求与模式聚合；规则仲裁；runtime 报告；L1/L2 Bus-Off 恢复与 5 态网络管理（无 `CanSM` 旧工程兼容 `Ecu_HostBusSM`） |
| `Crc` / `Fee` / `NvM` / `Dem` / `EcuM` | 无状态 CRC；Fee 双 Bank 索引与作业；NvM 异步块台账与永久 RAM 映像；Dem 监测去抖与 DTC；启停编排 |
| `RTE` / `OS` / `ECU` / `App` | 接收端快照发布；任务与 OS 对象；批次 admission/ticket/输出队列；用户 live 算法 |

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

唯一主线为 `singlecore-ecu-v1`（见 [ADR 0028](../adr/archive/0028-r11-communication-contract.md) 与 [多组件剖面](../standards/multi-component-profile.md)）：支持多通道 Classical/FD CAN、11/29 位混合 ID、Intel/Motorola 信号布局、跨通道直通网关、`CanTp`/`Dcm` 诊断、`ComM`/`BswM`/`CanSM`/`CanNm`/`Nm` 与 `Crc`/`Fls`/`Fee`/`NvM`/`Dem`/`EcuM` 持久层；未配置标准 `CanSM` 的旧工程走 `Ecu_HostBusSM` 兼容路径；未支持的输入在生成前拒绝。
