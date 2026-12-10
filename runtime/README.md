# 主机 ECU C99 运行时

本目录提供随主线 ECU 工程（`singlecore-ecu-v1`）交付的 C99 运行时：

- `bsw/`：`BswM`、`CanIf`、`CanNm`、`CanSM`、`CanTp`、`Com`、`ComM`、`Crc`、`Dcm`、`Dem`、`Det`、`Fee`、`LSduR`、`Nm`、`NvM`、`PduR` 16 个 BSW 模块源码及其公共头文件；
- `mcal/`：`Can` 与 `Fls` 驱动、公共接口及段映射；
- `host/`：主机适配层（`Can_Host*`、`Can_HostLock*`、`Det_Host*`、`Fls_HostSector.c`、`Fls_HostStore.c`、`SchM_*_Host.c`、`Ecu_HostBusSM*`、`Ecu_Status*`）；
- `ecu/`：主机执行 adapter、`Ecu_Target` 宿主启动／下电适配模块、`HostBatchV2`／`HostBatchV3` 与 `ecu_probe` 入口及配置模板；
- `os/`：受控 OS 目标（见 [os/README.md](os/README.md)）。

交付时 `bsw/` 和 `mcal/` 分别进入工程的同名目录，`host/` 与 `ecu/` 进入 `integration/`，`os/` 进入 `os/`；各模块的 `*_MemMap.h`、`SchM_*.h`、`Rte_*_Type.h` 与配置模板按配置渲染进入 `generated/`。工程布局见[生成工程布局](../docs/architecture/mainline.md#生成工程布局已实施38)。验证范围限于主机行为，尚未完成完整 AUTOSAR/ISO 一致性或真实芯片验证。

Cargo 在构建时扫描以上五个目录并嵌入交付资产。`os/src/host/linux/` 和 `os/src/host/windows/` 分别供对应目标使用。文件类型与验证入口见[交付资产](../docs/development/assets.md)。

Fls 提供按周期配额推进的异步虚拟 NOR Flash，可使用 RAM 或独占的主机镜像文件。配置、回调和掉电注入契约见 [Fls](../docs/standards/fls.md)。

## 构建与验证

生成工程的 `target.json`（`autosar-build-target-v4`）明确声明 `windows-x64-controlled-v1` 或 `linux-x64-controlled-v1`、源文件选集与 `entries`（`ecu_host_batch`、`ecu_probe`）；源码准备与预览不执行编译器。工程根目录的 `CMakeLists.txt` 是唯一标准离线构建与 `ctest` 入口，默认导出 `compile_commands.json` 并注册 `ecu_probe` 冒烟测试。

接收方仅需 C 编译器（GCC／Clang）、CMake 与 Ninja 即可在源码外目录完成编译与测试，**无需 Python、Git、Rust、Node 或源码仓库**（FreeRTOS 定制补丁已直接合入 `third_party/freertos/`，构建期零 `git apply`）：

```sh
cmake -S <generated-project-directory> -B <outside-build-directory> -G Ninja -DCMAKE_C_COMPILER=<gcc>
cmake --build <outside-build-directory> --parallel
ctest --test-dir <outside-build-directory> --output-on-failure
```

构建目录必须在工程源码树之外，重新生成时保留 `app/` 下用户代码并刷新生成器所属目录。交付包交接格式为 `autosar-workbench-handoff-v5`，不依赖官方 XSD/MOD，旧格式工程或交付包在打开时明确拒绝。

工作台已内置交互式虚拟 ECU 测试台（支持 `HostBatchV2` 与含网络管理状态的 `HostBatchV3` 协议），支持在桌面端直接编译、启停并收发 CAN／UDS 报文；仓库内纯 C `Unity` 单元测试（`CMake + Unity + CTest`）与原生 C99 集成回归可通过以下入口执行（详见[测试与 CI 体系](../docs/development/testing/README.md)与[发行说明](../docs/development/releasing.md)）：

```sh
just test-c
cargo test --locked -p autosar-config-core --features native-tests --test native
```

输入配置结构和容量上限见生成的 `generated/include/Ecu_Config.h`。验证结果限于已执行的主机用例，其他工程需单独复验；MCU、硬实时、ASIL 和完整标准符合性尚未验证。

## 显式 profile 策略与执行边界

`Ecu_Config.h` 定义业务策略，生成的 `generated/src/Ecu_Config.c` 提供 const 值；核心 BSW 不按操作系统或开发阶段宏选择语义。`Ecu_ProfileLimits.h` 显式提供 `ECU_MAX_PDU_PAYLOAD`，当前为 64 字节。

| 业务边界 | 行为 |
| --- | --- |
| 发送确认 | queued；native sink 实际 write/flush 成功后经 mailbox 在 owner 上确认；所属 epoch 的周期之前到达的确认在该周期之后按序提交 |
| 同 epoch 收帧与 deadline | 先处理该 epoch 的 RX，再检查 deadline |
| CanTp 长度与填充 | Classical 与 FD 分段及传输层填充（`CanTpPaddingByte`）；Classical 帧与 FC 补齐到 8 字节，FD 帧超 8 字节时补齐到下一个合法离散长度（12／16／20／24／32／48／64 字节）；`TX_DL` 取自 EcuC 发送数据 N-PDU 的 `PduLength`，首帧 `CAN_DL ≤ 8` 时 `RX_DL=8`，否则等于首帧 `CAN_DL` |
| WFTmax=0 的 WAIT | 终止当前传输，返回 flow error；后续完整请求可恢复 |
| 单请求 DID 数 | 最多 2 个 |
| 已配置 DID 会话 | default/extended，来自验证后的会话掩码 |
| SID dispatch | `0x10 / 0x3E / 0x22 / 0x2E / 0x27 / 0x31 / 0x19 / 0x14 / 0x85`；其余返回 unsupported-service NRC |
| P2/P2* | 来自验证后的 Dcm 会话参数；固定参考为 50/5000 ms |

ReadData 应用服务返回 `Std_ReturnType`，提供四个有效或替代字节并返回 `E_OK`；标准 C/S 接口声明 `E_NOT_OK=1`，保留 RTE 基础设施失败的返回语义，普通无 application error 的 C/S 服务仍返回 void。应用 DID 不可使用 F186，或 F400–F4E0／F800–F8E0 中每隔 0x20 的 availability 标识。后者由 Dcm 按已配置 DID 生成支持位图，不调用应用。

ReadData 保留请求顺序、重复 DID、`0xF186` 及不可读／unsupported DID 跳过；先验证格式、DID 数量和完整响应容量，再调用应用。容量不足返回 NRC 0x14 且不读取应用数据，RTE 失败不遮盖先发生的拒绝。Dcm 维护按配置生成的物理连接表，现有 UDS 服务沿接纳请求的连接返回响应；FD 控制器上接入现有诊断链路仍使用 Classical N-PDU，主机 CAN FD 证据不外推到真实 MCU 或 CAN FD 诊断。const Rx/Tx 表明确区分 CanIf 下层句柄、通道与 Com/CanTp 上层句柄，来自 canonical PDU 计划。配置重初始化不会将 Tx-only 帧当成 Rx 路由。

发送、时钟和诊断 admission/pending/process 由链接选中的 adapter 实现；queued 请求 ring 与 owner 操作属于 ECU adapter，不进入公共 Dcm 接口。`Os_IntegrationOnWaiting` 在原持锁 quiescence 点、完成收据发布前通知 ECU adapter；无 ECU consumer 的独立 OS harness 使用无观察者 adapter，不发布伪造的 ECU 收据。私有 `OS_*_TESTS`/`ECU_TARGET_TESTS` 仅用于对应测试构建，生产 HostBatch 拒绝混合控制源。

## 通信协议栈与 HostBatchV2 / HostBatchV3 边界

各模块按实际配置静态生成表与容量常量，不在运行期硬编码 4 路或 6 路通道上限（数量受标准 `uint8` 通道／控制器标识与句柄域约束）：

- **CanIf：** 按 `controller`、HRH、ID 宽度（11／29 位）、数值 ID 与 Classical／FD 接受策略（`_CAN`／`_NO_FD_CAN`／`_FD_CAN`）执行精确列表软件过滤与按通道路由；COM 路由按生成字节偏移完成逻辑 PDU 与 Frame 映射，诊断路由使用恒等映射；确认归还原请求句柄并按通道与生命周期代次隔离。
- **CanTp：** 支持 Classical 与 FD 分段、传输层填充及按物理通道独立映射的连接表；不同物理通道上的同值 CAN ID 保持独立 PDU 句柄与连接状态，共享 Tx N-PDU 的连接按确认顺序串行占用。
- **COM：** 支持非队列 S/R 的 8／16／32 位有符号／无符号整数、1–32 位网络宽度及 Intel（LE）／Motorola（BE）位布局；独立生成信号表与 PDU 表，单 I-PDU 可包含多个 `PENDING` 信号，未用位以 `ComTxIPduUnusedAreasDefault` 填充。
- **PduR／LSduR：** 除本地一对一 IF（Com↔LSduR）与 TP（Dcm↔CanTp）路由外，支持跨 CAN 通道的一对一直通 IF I-PDU 网关（`PDUR_DIRECT`）；按目标长度转发配置范围内的原始载荷，目标发送确认由 LSduR 归还 PduR 且与 COM／CanTp 路由隔离；PduR 与 LSduR 使用生成的实际路由计数。
- **ComM／BswM／CanSM／CanNm／Nm（及传统 Ecu_HostBusSM 兼容路径）：** 使用不可变的多通道配置表（`ComM_ConfigType`、`BswM_ConfigType`、`CanSM_ConfigType`、`CanNm_ConfigType`、`Nm_ConfigType`）；ComM 维护用户到通道的静态映射并聚合通道通信模式，CanSM 实现通道模式切换与 L1/L2 Bus-Off 恢复及可选 Dem 故障上报，CanNm／Nm 实现 5 态网络管理（`FULL`／`PASSIVE` 变体）与全通道休眠下电联动；未配置标准 `CanSM` 的旧工程继续走 `Ecu_HostBusSM` 兼容通道模式。
- **Crc／Fls／Fee／NvM／Ecu_Target：** 按配置启用持久层。Fee 通过标准 Fls 接口在两个 Bank 轮流追加、提交和搬移记录，启动扫描恢复逻辑块索引。BSW 源码不引用主机头文件。宿主 `Ecu_Target` 在启动和正常下电分别推进 `NvM_ReadAll` 和 `NvM_WriteAll`，同时轮询 `Fee` 与 `Fls`。主机 `--nv-store <目录>` 用 `host_fee_image.bin` 原子保存原始 Flash 镜像。
- **HostBatchV2／HostBatchV3 与 probe：** `HostBatchV2`／`HostBatchV3` 要求显式协议握手（`READY HostBatchV2|V3`／`PROTOCOL HostBatchV2|V3`），`RX`、`MODE` 与 `OUT` 记录携带配置的驱动 `channel`、ID 格式（`STANDARD`／`EXTENDED`）、`fd` 标志及 0–64 字节线帧长度与载荷，`HostBatchV3` 额外支持网络管理模式请求、Bus-Off 注入与通道状态查询；`ecu_probe` 输出随每条记录报告 `channel`，对 FD 控制器同时输出 `brs` 与 `data_bitrate`（bit/s）。

COM 的显式触发与周期发送在真实下层非 `E_OK` 返回后，同步向类型化 observer 交付原始 PDU/result；回调在 `COM_STATE` 外，不重试、不改变 Trigger 返回或下一周期。Tx 配置必须提供 observer，配置布局改变后须重新生成并整体重编。

ECU 使用 4096 条进程期只追加记录，复用既有原子操作支持 Task/ISR 并发写入。每槽独立发布，两个程序的唯一 native control 在循环与正常退出前输出 stderr `COM_TX_REJECT pdu=<十进制> result=<十进制>`；不等待未发布 writer，不重复交付。容量丢失或最终未发布记录输出 sticky `COM_TX_REJECT_INCOMPLETE`；最终 `COM_TX_REJECT_END count=<已交付数>` 只有与成功退出、完整数量且无 incomplete 联合成立时表示诊断完整。stdout HostBatchV2 与 transport 收据保持原义。输出失败沿既有 native 错误退出，异常结束不称完整。

## CAN 驱动边界

`Can_SetMode`、`Can_GetMode`、`Can_TransmitPdu`、`Ecu_StatusName` 与 `Ecu_HostBatchInitialize` 是类型检查的头内定义，不再提供原外部符号；全部消费者须重新生成并编译，不承诺跨 TU 函数地址或状态字符串地址相等。多通道主机控制与注入入口为 `Can_HostSetControllerMode`、`Can_HostInjectChannel`、`Can_HostTransmitTokenFor` 与 `Can_HostCompleteTransmitFor`。

标准调用方使用 `#include "Can.h"`；主机输出、状态注入和接收注入显式使用 `Can_Host.h`。`Can_CfgTypes.h` 的主机配置（`Can_ConfigType`）包含同步／排队输出 sink 与按配置静态生成的 `controllers`、`hardware`（HOH）表，标准允许目标自定布局。每个控制器独立保存标称速率、`data_bitrate`（为 0 时关闭 FD）、`brs`、收发快照、模式与确认状态，每个发送 HTH 独立保存 `CanFdPaddingValue`。Id 保持 R24-11 32 位编码（最高两位区分标准／扩展与 Classical／FD，支持同通道 11／29 位混合 ID）、HOH 保持 16 位，PDU 句柄／长度使用 `ComStack_Types.h`。`Can.h` 的服务都具有 R24-11 的公开签名并使用 AUTOSAR 类型；`CanSetBaudrateApi` 不提供，因此没有 `Can_SetBaudrate`。`Can_Write` 接纳 0–8 字节 Classical 或 0–64 字节 CAN FD 负载：FD 控制器保留格式位并按 HTH 的 `CanFdPaddingValue` 将非离散请求长度向上补齐到合法线帧长度（0–8、12、16、20、24、32、48、64 字节），Classical 控制器拒绝超过 8 字节并按 `SWS_Can_00486` 忽略 ≤ 8 字节请求的 FD 位；对应控制器发送槽占用时立即返回 `CAN_BUSY`。控制器状态机按控制器独立遵循规范图：STARTED 只能从 STOPPED 进入，STOPPED 可从任何已初始化状态进入（含自环），SLEEP 是逻辑睡眠；单控制器 STOP／BUS_OFF 仅取消该控制器未确认工作，通道彼此隔离。`SWS_CANDriver` 的条目已逐条处置（见 [Can](../docs/standards/can.md)）；尚缺已分配 vendor 身份、完整 MISRA 人工评估和硬件互操作证据，控制器硬件义务与 FD 位时序／采样点由后续 MCU 目标验收（#170），不声明完整标准 Can Driver。虚拟控制器不模拟位级仲裁、电气错误计数器和真实中断；**主机 CAN FD 证据限于主机数据通路、跨通道路由与 CanTp 传输向量，不外推到真实 MCU 或 CAN FD 诊断。**

`Can.c` 的 CODE 和 VAR_CLEARED_UNSPECIFIED 通过 `Can_MemMap.h` 显式映射至受控 GCC PE/ELF 的 `.text`／`.bss`，由链接器及进程装载器提供代码和清零存储；BSWMD 记录对应标记及头文件。重复 include 必须带单一合法 marker，禁止嵌套和错配。该映射不定义 MCU linker 布局。

`Can.c` 唯一管理发送、接收快照和生命周期；`Can_Host.h` 的 mode/transmit 头内定义调用三个既有 driver 操作声明，其余主机转发保留在 `Can_Host.c`。这些声明不暴露 driver 存储，标准 `Can.h` 仍不导入主机接缝。CanIf、CanTp、Dcm、ComM、BswM 与持久层使用各自独立的独占区。Dcm 在区外调用 PduR、ComM 与应用；单飞执行／发布协议保护回调、模式顺序与重启身份。driver 在调用 sink、CanIf 和 Det 前释放自己的锁，在途槽继续拒绝同 HTH 的新请求。STOP、BUS_OFF 和 DeInit 取消未确认工作；STOPPED／SLEEP 的 DeInit 同步清理，不等待模式通知。未初始化的主机业务被拒绝，主机 `Can_GetMode` 查询保留。已由平台接纳后发生的接收 shadow overrun 经私有接缝记录 overrun，并由实际 `Can_MainFunction_Read` 接收服务报告 `Det_ReportRuntimeError(80, 0, 0x08, 0x01)`（polling 在下一次 Read 消费，即时接收在检测后执行同一接收处理）；可重试的主机 BUSY 不报告丢帧。当前主机没有硬件 overwrite 事件源或 wakeup IRQ；两个模式轮询入口是同一消费路径的兼容别名。

`CanVersionInfoApi` 缺失（`MULTIPLICITY`）或为 true（`CAN_FEATURE_UNSUPPORTED`）时在生成前拒绝，`Can.h` 不声明 `Can_GetVersionInfo`，也不提供版本信息开关宏。`CAN_MODULE_ID` 为 80，软件版本与项目 `0.1.0` 一致。R24-11 MOD 的模块 DOC-REVISION 固定为 4.10.0；模块的 `_Version.h` 是所属公共／配置头的 release 来源，适用的直接外部头检查 major/minor，允许 revision 差异。MemMap 身份头不保护重复 START/STOP 处理。项目尚无已分配的 AUTOSAR vendor ID，正式供应方／代码使用方身份、软件版本政策与 API 启用仍由 #59 承接。ComM 源／头另校验 release 三分量一致，软件一致性仍待该政策。

## 错误报告

生成工程须包含显式 Det ECUC 配置：`DetGeneral/DetVersionInfoApi=false`，`DetForwardToDlt` 省略或为 false，`DetNotification/DetReportRuntimeErrorCallout=Ecu_DetRuntimeCallout`。内置模板已提供这些值。其他 hooks、版本 API、DLT 与非空 `DetConfigSet/DetModule` 在生成前拒绝；已有工程须补齐配置后重新生成。

BSW 通过 `Det_ReportRuntimeError` 报告运行时错误，配置通知按顺序执行，返回值始终为 `E_OK`；尚未初始化时不通知。开发错误通过 `Det_ReportError` 通知后停止，受控主机终止 ECU 进程。两个报告入口都在模块独占区外执行通知，标准头不包含主机故障控制。已选 callout 的声明在 `generated/include/Det_Externals.h`，定义在 `generated/src/Det_Callouts.c`；CanTp 超时仍由主机收据返回。配置、接口与验证边界见 [Det 标准说明](../docs/standards/det.md)。

## 许可证

项目原创运行时、工具及生成模板采用 [Apache-2.0](../LICENSE)。交付工程附带 LICENSE/NOTICE，FreeRTOS 保留独立 MIT 声明，用户配置与应用代码由其权利人决定许可。详见 [许可说明](../docs/development/licensing.md)。
