# 0004. OS 采用固定 FreeRTOS 内核＋自有 AUTOSAR OS 语义（单核 SC1）

## 背景

原有轮询 `Os_Advance` 仅推进虚拟时间，无法满足 R24-11 OS 契约；自研内核风险过高。候选对比否决了 TOPPERS ATK2-SC1（缺原生 Windows 端口）、Trampoline（GPL v2 且缺原生 Windows OS 目标）、ERIKA3（缺完整合法包）和商业 OS。FreeRTOS V11.3.1（MIT）具备 Windows 端口，但实验证明不能仅靠薄封装满足同级抢占恢复、资源优先级与真实执行栈检查。

## 决策与不变量

1. OS 目标为**单核 SC1**（参考配置 Extended Status）；SC1 验收覆盖全部一致性类（`BCC1/BCC2/ECC1/ECC2`）、2 个调度表与 8 个软件 Counter，不缩减为示例配置实际对象。
2. 采用固定源码 FreeRTOS Kernel（V11.3.1，`054e14f3397023aa83813a65aa065fc4597d481b`）加产品维护的有限单核策略补丁，作为唯一调度与上下文切换所有者；自有层实现 AUTOSAR OS 语义（激活 FIFO、Terminate/Chain、事件、资源 ceiling、Counter/Alarm/ScheduleTable、Hook、ARTI），经唯一 backend 驱动内核。
3. RTE/BSW/应用仅调用声明的标准 OS 接口，不直接依赖 FreeRTOS；Rust 核心从同一计划生成 OS 配置与 `FreeRTOSConfig`。
4. 内核源码与补丁按摘要固定；每个声明 SC1 的目标须验证真实执行栈故障处理，不能用 FreeRTOS 栈高水位代替。
5. **停止条件**：若出现无法保留完整激活请求规范顺序、需第二个独立 runnable 选择器、需重写内核 SMP/上下文切换、无法满足真实栈故障契约、补丁无法逐项复验或来源许可权利不闭合任一项，须重开路线选型。

## 否决与后果

- 否决薄 API 封装与 GPL 内核，承担长期维护少量内核补丁的成本，换取 MIT 许可与原生 Windows/Linux 支持。
- 主机行为不提供硬实时保证；MCU 端口与硬件实时证据在目标阶段独立取证。

## 状态

已接受（2026-09-28）；补丁交付方式由 [ADR 0034](0034-engineering-simplification-and-fast-ci.md) 修订为直接合入 `third_party/freertos/`。
