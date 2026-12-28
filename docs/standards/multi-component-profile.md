# 多组件剖面的已核定义务

本篇属于[标准与规范基线](README.md)。

当前主线 `singlecore-ecu-v1` 统一承接单 SWC 与多组件工程。支持范围以当前验证计划与模块契约为准；范围外输入在生成前明确拒绝，无关有效内容原样保留。

| 维度 | 当前支持范围 | 生成前拒绝与边界 |
| --- | --- | --- |
| 组合与实例 | 一个 ECU Extract、一个 ECU；Application SWC 可声明多实例，以只读 `Rte_Instance` 句柄区分接收状态；一个类型保留一个应用源槽和一组 Runnable 符号；嵌套组合按唯一同向委派链展平至原子实例（[ADR 0037](../adr/0037-rte-multiple-instantiation.md)、[0038](../adr/0038-rte-delegation.md)） | 递归组合、同一子组合类型重复实例化、PR 端口、接口转换、委派网络映射与服务组件委派；多实例网络映射、BSW 服务、PIM、标定和 Mock_Rte 等不在当前范围 |
| 类型与本地 S/R | 显式非排队 S/R 与 `QueuedReceiverComSpec` 接收端独立 FIFO；复制和丢失记录在 RTE 区内完成，区外通知成功接收的任务；应用类型映射逐项核对；初值、首次发布、未连接和超时语义见 [RTE 通信](rte/communication.md) | 缺类型映射、接口不一致、本地与网络双 producer；严格未连接检查下没有 mayBeUnconnected 的未连接 R 端口 |
| 网络 S/R 与 COM | `IMMEDIATE`，8/16/32 位有符号/无符号、BOOLEAN/FLOAT32/UINT8_N、Intel/Motorola；`ComSignalGroup` 原子组访问、DIRECT/MIXED、MDT、Rx deadline 联动 Dem；COM→RTE 接收通知，COM_STOPPED 按真实 COM 状态返回 | DEFERRED、COM TP、动态信号及不支持的 group 变体；网络信号能力不自动扩大本地应用类型范围 |
| 同步 C/S | 同任务直接调用；显式任务映射服务采用单客户端、深度一请求/响应，只允许同核可立即抢占调用者的独立高优先级任务（[ADR 0036](../adr/0036-rte-task-dispatch-and-local-queues.md)、[C/S 合同](rte/client-server.md)） | 异步、调用环、并发 Runnable、无法证明抢占前提的跨任务调用；无效 OUT/INOUT 指针不修改输出 |
| 调度 | 通用单核抢占 SC1 OS：Basic/Extended Task、Cat1/Cat2 ISR、多 Counter/Alarm/ScheduleTable；`Task_Ecu` 保留 BSW 周期与输入邮箱唯一 owner；应用 TimingEvent/DataReceivedEvent 可映射独立任务，按任务内 position 执行；周期与相位须匹配 OS 时间源 | 非并发 Runnable 的多个触发源跨任务、同任务位置重复、不可区分来源的 Basic 激活；依赖 owner 的普通读写和直接服务不能移出 owner（[执行与配置](rte/execution.md)） |
| 分区 | 唯一 EcucPartition ID0、CoreId0，覆盖根下所有叶实例 | 多核、多分区、OsApplication 与 IOC |
| 诊断 | 完整 Dcm→PduR→CanTp 路由，Classical/FD N-PDU、物理连接与 `0x7DF` 功能接收、BS > 0 多帧流控；可选 UDS `0x11`、`0x28`、`0x19 04` 等服务，准确服务与会话约束见 [Dcm](dcm/README.md) | 半条路由、诊断路由选为 network-only；实际复位、引导及完整 ISO 符合性不由主机报文证明 |
| CAN 与路由 | 11/29 位 Classical/FD、多 controller/通道；CanIfTxBuffer、Range/Mask、标准 CDD 直通与 PduR/LSduR 一对一 IF/TP、PDUR_DIRECT 网关；controller/HOH 与方向内 CanIf 句柄从 0 连续 | 多驱动、一网络多 controller、动态 ID 及未接纳的 metadata 组合 |
| 网络管理 | 标准 CanSM 分派与 L1/L2 Bus-Off 恢复；ComM/BswM/Nm；CanNm 与 OSEK 2.5.3 OsekNm 按通道独立共存；未配置 CanSM 的旧工程保留 CDD Ecu_HostBusSM 路径 | 不把 CAN_SM 分派当成拒绝项；OsekNm 为伴随规范模块，不计入 R24-11 模块覆盖 |
| LIN、系统与 I/O | LinIf/LinSM/LinTrcv/Lin 与 LDF 调度；EcuM 启停、WdgM/WdgIf/Wdg、CanTrcv、Gpt 硬件 Counter 接缝、IoHwAb/Dio/Adc/Pwm；NvM→MemIf→Fee→MemAcc→Fls + Crc | 虚拟驱动及软件探针不证明收发器、看门狗复位、Flash RWW 或电流特性 |
| E2E / FiM / Xcp | E2E P01/P02/P05 与 E2E_SM、Com 保护；FiM 联动 Dem/RTE；Xcp on CAN RAM 读写与 A2L 导出 | E2E 不构成 ASIL 声明；FiM 未交付后构建标定/测量；Xcp 不支持 DAQ/STIM、Flash 编程和安全解锁，详见各[模块标准篇](README.md) |
| 名字 | 所有已交付 runtime 模块的内存 scope、C 标识符、文件名和 include guard 统一检查 | 与生成符号或模块名冲突时报告 CONTRACT_NAME_COLLISION 等诊断 |

ECUC metadata 的数值范围通过不等于配置语义合法；非等值 ID（如 controller 7／9）的模块向量只检验命名空间机制，不是合法 source profile 的验收证据。

## RTE 生成输入

新工程的 Rte ECUC 包含必填的 RteGeneration、RteBswGeneral 与初始化策略。当前模板选择 compatibility、source SWC、measurement/calibration/bypass/tracing 关闭，SchM 版本 API=false；INIT 使用 AT_DATA_DECLARATION，CLEARED 使用 NONE。每个已配置 OsTask 的 OsMemoryMappingCodeLocationRef 指向 SECTION-TYPE=CODE、shortName=CODE 的 SwAddrMethod。省略这些必填输入会在生成前拒绝；旧工程须补齐后重新预览和生成，已有封存包不改写。

严格未连接检查的外部开关写在 Rte module 的 ADMIN-DATA 中；省略时为 false。它是来源快照的一部分，修改后旧预览失效：

```xml
<ADMIN-DATA>
  <SDGS>
    <SDG GID="Autsaro.RteGeneration">
      <SD GID="strictUnconnectedRPortCheck">true</SD>
    </SDG>
  </SDGS>
</ADMIN-DATA>
```

RPort 的 MAY-BE-UNCONNECTED=true 是该严格检查的例外。strictInitialValuesCheck 与 strictConfigurationCheck 当前只接受 true，默认也为 true；非严格补全模式见 #212，不把 false 静默当成 true。未知、重复、放在非 Rte module 的选项均拒绝。

RTE 配置版本来自同一 ADMIN-DATA 中 DOC-REVISIONS 的最新 DATE 与 REVISION-LABEL；没有可解析版本时生成 BSWMD 的 SW-VERSION=0.0.0。工具摘要继续标识生成器自身，两种身份分别保留。

`RteGeneration/RteCodeVendorId` 必须显式提供一个 0..65535 整数，无默认值。生成器把该代码使用方输入传至 RTE BSWMD 的 `RteHostImplementation/VENDOR-ID`，并在独立契约包 `contract.json` 的 generation 中保留；不据此核实正式分配资格，也不将它作为其他模块或工具供应方的身份。模板显式 0 保持为 0；修改后重新预览/生成，不改写旧封存包。
