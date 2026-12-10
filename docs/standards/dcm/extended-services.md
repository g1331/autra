# Dcm 扩展 UDS 服务

本篇属于 [Dcm R24-11 标准基线](README.md)。#773 PR-3a 选用物理 UDS-on-CAN、默认与扩展会话、同步 RTE 调用和 Dem 主存储。项目继续使用 HostBatchV2 与 autosar-ecu-integration-v4。直接构造 C 配置的调用方需要用新的 Dcm_ConfigType 和 Dcm_DspTypes.h 重新编译。原有单个四字节只读配置的 uds 指针为 NULL_PTR。多个定长 DID 或非四字节 DID 使用静态 ReadData 表，并保持 0x22 的格式和容量校验。

## 配置与接口

DcmDsdServiceTable 选择启用的服务与子功能，DcmDsp 提供各服务专属的实例配置。Core 解析全路径引用，按同一计划生成 C99 常量表、RTE 调用和静态容量。DcmDsl 的 Rx／Tx 线性容量与两个 N-SDU 长度一致，并受 uint16 和通信长度类型的共同表示范围限制。生成 C 的工作副本由 MainFunction 执行者独占。

| 契约 | 固定版次条款与本项目选择 |
| --- | --- |
| SecurityAccess | SWS_Dcm_00323/00324、00659/00660、01349、01397、01599、00685。配置 DcmDspSecurityLevel、SeedSize、KeySize、NumAttDelay 与 DelayTime；每个 SecurityAccess 端口的数组长度、方向、返回错误与 ECUC 行核对。同步 RTE 调用传递 DCM_INITIAL，应用在调用内给出结果。 |
| WriteDataByIdentifier | SWS_Dcm_00821/00822、00686、00794。DcmDspDidWrite 授权使用会话及安全等级引用；同步定长 WriteData 按 DataServices 连接解析。 |
| RoutineControl | SWS_Dcm_00400–00405、00690、01203/01204、91013。DcmDspStartRoutine、DcmDspStopRoutine、DcmDspRequestRoutineResults 选择操作，每个操作可引用独立的 DcmDspCommonAuthorization。配置支持零个或一个定长 opaque UINT8_N 输入和输出信号。生成适配器按配置的标准参数顺序调用 RTE。 |
| ReadDTCInformation／ClearDiagnosticInformation | SWS_Dcm_00247/00248、00293、00376–00378。DcmDemClientRef 解析到生成的 Dem 客户端。0x19 使用同一 filter snapshot 的计数与条目。0x14 等待 Dem_ClearDTC 的 NvM 完成结果，合法的 24 位未知 DTC 返回请求超范围。 |
| ControlDTCSetting | SWS_Dcm_00249、01399。配置扩展会话、子功能 01/02。Dcm 通过 Dem_EnableDTCSetting 和 Dem_DisableDTCSetting 控制报告。 |
| 开发错误与模块段 | DcmDevErrorDetect 可开启 Dcm_Init 的配置开发错误报告。Dcm 的状态、常量和代码使用模块 MemMap；导入的 Dem 与 Det 接口核对 R24-11 主次版本。 |

## 状态归属及验证

Dcm 在 DCM_STATE 内更新 TP 所有权、会话、安全等级、冷却和例程状态。应用、Dem、Det 和 TP 的调用均在独占区外进行；过期的应用完成不能提交新的安全等级或例程状态。安全访问的种子和解锁归当前连接。冷却在会话切换后继续，同一会话的第二个请求会等异步清除完成。

生成样本 host-uds 进入生成 C 的编译、clang-tidy 和 Cppcheck MISRA 流程。原生用例 `test_SWS_Dem_00061_uds_services_execute_over_generated_can_tp_and_survive_restart` 从 HostBatchV2 注入 CAN 帧，验证正负响应、DTC 抑制与恢复、Dem 持久化读取、清除 pending、写入失败及重启后状态。独立 NvM 持久化样例覆盖应用级 NvM 跨重启存储。测试应用中的种子和密钥仅作为确定性的测试数据。

## 显式省略

该剖面省略功能寻址、并行诊断服务、异步应用回调、应用级响应 pending、持久化尝试计数、启动安全延迟、用请求携带额外 seed 输入、变量长度／复合例程参数、DTC 选项记录、分页响应、secondary／mirror 诊断存储、DTC 快照及扩展记录。AUTOSAR 完整接口和目标平台时序需要独立评估。
