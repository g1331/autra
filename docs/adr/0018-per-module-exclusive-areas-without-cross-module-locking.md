# 0018. 独占区按模块划分，持区期间不调用其他模块

## 背景

早先 BSW 的 SchM 独占区共享同一把递归互斥锁，且模块在持区期间跨层调用下层驱动、回调、OS 与 `Det`，既违背 `SWS_BSW_00134`（区仅保护模块内部数据），也会在未来 MCU（R10 关中断/OS Resource）引入不可预测的锁时长或锁序死锁。

## 决策与不变量

1. **按模块私有独占区**：每个有可变状态的模块（含仅持有配置指针的 `LSduR`/`PduR`）仅进入自身 `<MODULE>_STATE`（`SchM_Enter_<Module>_<MODULE>_STATE`），保护本模块私有数据。
2. **持区期间严禁外部调用**：区内只允许读写本模块变量、调用本模块 `static` 辅助函数并退出区；禁止调用任何其他模块 API（含 `Det_Report*`）、回调/callout、`SchM_Switch_*`、OS 或平台 API。固定范式：**入区快照并更新状态 → 出区 → 调用外部接口 → 需要时再入区结算**。
3. **区不嵌套、不重入**：不同时持两个区，同一区不重入（内部辅助函数预设已持锁，禁止区内置调本模块公开 API）。主机测试适配层运行时检测嵌套进入并立即失败。
4. **以模块协议替代共享锁隐含保证**：
   - **请求与确认归属**：预留/占用台账＋请求代次（如 CanIf Tx 台账、CanTp `lower_pending`、Dcm `DCM_TRANSMITTING`、ComM `bus_result`），迟到确认因台账无匹配占用即丢弃。
   - **有序发布**：单飞冲刷（区内登记期望值，仅单一上下文出区循环发布至稳定），确保跨线程与回调重入不乱序。
   - **迟到事件**：按电平触发从当前状态重算并核对初始化状态，保持幂等。
5. **集成声明**：BSWMD 仅为实际入区的入口声明 `canEnter`，并声明不可嵌套、持区有界且需任务/中断双上下文可用。

## 否决与后果

- 否决保留单把共享递归锁、带锁序的多模块嵌套锁（关中断时间仍覆盖整条链），以及在取消接口内排空在途回调（会在回调合法重入取消时死锁）。
- **主机仿真映射与目标端口的显式分层**：主机仿真适配层（`runtime/host/src/Can_HostLock.c`）有意保留“不同区嵌套立即失败”的严格单区检测作为主机侧架构守门偏离，以在全部原生 BSW 测试中机械保证第 2、3 条不变量；通用 Cortex-M 目标端口（`runtime/ports/cortex-m/`）通过统一的 `PRIMASK` 保存／恢复嵌套引擎完整满足 `SWS_Rte_07252`（不同区逆序嵌套）与 `SWS_Rte_07579`（Task／Category 1 ISR／Category 2 ISR 互斥），并与 `SuspendAllInterrupts`／`ResumeAllInterrupts` 共享单一嵌套所有权。
- 细化 [ADR 0009](0009-standard-private-and-host-interface-separation.md) 第 6 条；历史旧共享锁兼容不保留（[ADR 0011](archive/0011-no-backward-compatibility-before-stable.md)）。

## 状态

已接受（2026-10-14），已实施。
