# 主机 ECU C99 运行时

本目录提供随主线 ECU 工程（`singlecore-ecu-v1`）交付的 C99 运行时，Cargo 构建期自动嵌入全部资产（见[交付资产](../docs/development/assets.md)）：

- `common/include/`：跨模块公共类型、版本和接口头；
- `bsw/comm/`（14）：`CanIf`、`CanNm`、`CanSM`、`CanTp`、`CanTrcv`、`Com`、`ComM`、`LSduR`、`LinIf`、`LinSM`、`LinTrcv`、`Nm`、`OsekNm`、`PduR`；
- `bsw/diag/`（5）：`Dcm`、`Dem`、`Det`、`FiM`、`Xcp`；
- `bsw/io/`（1）：`IoHwAb`；`bsw/lib/`（1）：`E2E`；
- `bsw/mem/`（5）：`Crc`、`Fee`、`MemAcc`、`MemIf`、`NvM`；
- `bsw/sys/`（4）：`BswM`、`EcuM`、`WdgIf`、`WdgM`；
- `mcal/`（8）：`Adc`、`Can`、`Dio`、`Fls`、`Gpt`、`Lin`、`Pwm`、`Wdg` 驱动；
- `host/`：主机适配层（`Can_Host*`、`Can_HostLock*`、`Det_Host*`、`Fls_HostSector.c`、`Fls_HostStore.c`、`SchM_*_Host.c`、`Ecu_HostBusSM*`、`Ecu_Status*`）；
- `ecu/`：主机执行 adapter、`Ecu_Target`、`HostBatchV2`/`V3`、`ecu_probe` 与配置模板；
- `ports/cortex-m/`：目标中立交付的 Cortex-M 中断屏蔽、SchM 与停机接缝；
- `os/`：`Os` 语义层、ARTI 追踪与 Windows / Linux 端口，受控 OS 目标（见 [os/README.md](os/README.md)）。

目录合计 30 个 BSW（含 OSEK 2.5.3 伴随模块 `OsekNm`）与 8 个 MCAL；另有 `Os` 和生成 RTE。R24-11 的 38 模块核算包含 `Os`、不含 `OsekNm`，与物理目录计数分别使用（见[路线图](../docs/architecture/roadmap.md)）。

每个 BSW 和 MCAL 模块有独立的 `include/` 和 `src/`。构建系统注册各模块头文件目录，C 源码继续使用 `#include "Module.h"`。

交付工程保留 `common/`、`bsw/`、`mcal/`、`os/` 布局，`host/` 与 `ecu/` 进入 `integration/`，由 emitter 提供的 MemMap、SchM、RTE 类型头和配置进入 `generated/`（见[交付工程布局](../docs/architecture/mainline.md)）。验证限于主机行为，不含完整 AUTOSAR/ISO 符合性或实机硬件验证。

## 构建与验证

- **离线构建**：交付工程以 `CMakeLists.txt`（默认导出 `compile_commands.json` 并注册 `ecu_probe` CTest）作为唯一构建入口，仅需 C 编译器 + CMake + Ninja（零 Python/Git/Rust/Node，FreeRTOS 补丁已合入 `third_party/freertos/`）；禁止源内构建，重生成保留 `app/`。交接格式为 `autosar-workbench-handoff-v5`，旧格式工程/包在打开时拒绝。
- **仓库测试**：`just test-c`（纯 C Unity + CTest）与 `just test-native`（原生 C99 集成回归）；详见[测试说明](../docs/development/testing/README.md)。

## 显式策略与执行边界

`Ecu_Config.h` 与 `generated/src/Ecu_Config.c` 定义业务常量；`Ecu_ProfileLimits.h` 定义 `ECU_MAX_PDU_PAYLOAD`（当前 64 字节）。

| 领域 | 边界与契约 |
| --- | --- |
| 发送确认与调度 | 仅在 native sink 实际 `write/flush` 成功后经 mailbox 在 owner 上确认；同 epoch 先注入 RX 再检查 deadline；`Os_IntegrationOnWaiting` 在静默点发收据，私有 `OS_*_TESTS`/`ECU_TARGET_TESTS` 仅进测试构建 |
| CanIf / CanTp | CanIf 按 `controller`、HRH、11/29 位 ID 格式、`_CAN`/`_NO_FD_CAN`/`_FD_CAN` 精确列表及 Range/Mask 范围过滤，支持 `CanIfTxBuffer` 发送软件缓冲与标准 CDD 原始帧直通；CanTp 支持 Classical（补齐 8B）与 FD（12/16/20/24/32/48/64B，`RX_DL` 首帧 `≤8` 取 `8` 否则取首帧 `CAN_DL`），支持 `0x7DF` 功能寻址接收与 `BS > 0` 多帧流控，`WFTmax=0` 的 WAIT 终止当前传输 |
| COM / PduR / LSduR | COM 支持 8/16/32 位有符号/无符号、`BOOLEAN` / `FLOAT32` / `UINT8_N` 信号类型与 Intel/Motorola 位布局，支持 `ComSignalGroup` 原子组读写，COM→RTE 通知驱动 `QueuedReceiverComSpec` 接收端 FIFO；PduR/LSduR 支持一对一 IF/TP 与 `PDUR_DIRECT` 跨通道网关；COM 触发/周期发送非 `E_OK` 时在 `COM_STATE` 外同步发布类型化 observer（4096 条只追加，`COM_TX_REJECT` / `COM_TX_REJECT_INCOMPLETE` / `COM_TX_REJECT_END` 输出至 stderr） |
| Dcm / UDS | SID 支持 `0x10 / 0x11 / 0x28 / 0x3E / 0x22 / 0x2E / 0x27 / 0x31 / 0x19 / 0x14 / 0x85`（其余返回 unsupported-service NRC）；`ReadData` DID 数量按 `DcmDspMaxDidToRead` 配置（省略时无数量限制），响应容量先验校验返回 NRC 0x14，内部 `0xF186` 返回当前会话；P2/P2* 参考 50/5000 ms；按配置使用 Classical 或 FD N-PDU；可选 `0x19 04` 读取 Dem 冻结帧，`0x28` 在正响应确认或本地抑制后发布通信模式；`0x10 02 / 0x11` 支持重启交接记录，实际复位/引导由集成方执行（[Dcm](../docs/standards/dcm/README.md)） |
| 网络管理与持久层 | `ComM`/`BswM`/`CanSM`/`CanNm`/`Nm`/`OsekNm`（L1/L2 Bus-Off 恢复、CanNm 5 态 NM 与 OsekNm 逻辑环，按通道选择 BusNm，无 `CanSM` 旧工程走 `Ecu_HostBusSM`）；`NvM → MemIf → Fee → MemAcc → Fls` 加 `Crc`，由 `EcuM` 编排启停；Fee 双 Bank 扇区轮换与掉电恢复，`--nv-store` 原子保存 `host_fee_image.bin` |
| LIN / 系统与 I/O | `LinIf`/`LinSM`/`LinTrcv`/`Lin` 调度与休眠唤醒；`EcuM` 启停与唤醒编排、`WdgM`/`WdgIf`/`Wdg` 监督栈、`Gpt` Counter 接缝、`IoHwAb`/`Dio`/`Adc`/`Pwm` 虚拟 I/O；主机桩不提供物理电气或复位证据 |
| E2E / FiM / Xcp | `E2E` 提供 P01/P02/P05 与 E2E_SM，状态由调用方持有，Com 在区外调用保护/校验；`FiM` 联动 Dem 监测状态与 RTE 功能权限；`Xcp` on CAN 支持逻辑 RAM 白名单读写及 A2L 导出，帧长 8 或 FD 12 字节，不支持 DAQ/STIM、Flash 编程或安全解锁（[E2E](../docs/standards/e2e.md)、[FiM](../docs/standards/fim.md)、[Xcp](../docs/standards/xcp.md)） |

## HostBatchV2 / HostBatchV3 协议

握手：`READY HostBatchV2|V3` → 客户端发送 `PROTOCOL HostBatchV2|V3` → 收到 `PROTOCOL_OK HostBatchV2|V3` 后方可执行 `BEGIN <epoch>` … `COMMIT`：

- **帧输入 / 输出字段（`RX` 与 `OUT`）**：
  - `RX <channel> <format> <fd> <id> <length> <data>`：`channel` 为通信通道索引，`format` 为 `STANDARD` 或 `EXTENDED`，`fd` 为 `0`（Classical `0–8` 字节）或 `1`（FD 合法线帧长度 `0–8, 12, 16, 20, 24, 32, 48, 64` 字节，按 `Autra_CanIsWireLength` 校验），`id` 为十进制裸数值，`length` 为线帧字节数，`data` 为 `length×2` 小写十六进制（0 字节用 `-`）。
  - `OUT epoch=<n> sequence=<n> ticket=<n> pdu=<id> channel=<id> format=<STANDARD|EXTENDED> fd=<0|1> id=<dec> length=<n> data=<hex_or_->`：记录 `CanFdPaddingValue` 填充后的实际线帧。
- **控制与状态命令（与帧字段独立）**：
  - `MODE <CanControllerId> <mode>`：按 `CanControllerId` 切换控制器或故障模式（V2 支持 `STOPPED|OFFLINE|BUS_OFF|STARTED`；V3 支持 `STOPPED|OFFLINE|STARTED|BUS_OFF|BUS_OFF_HOLD|BUS_OFF_CLEAR`）。
  - `COMM <ComMChannelId> FULL|NO`（仅 V3）：请求 ComM 通道通信模式；V3 批次在 `COMMIT_OK` 前发布 `NM_STATE epoch=<n> batch=<n> channel=<id> controller=<id> comm_state=<n> comm_mode=<n> cansm=<n> cannm=<n> bor_count=<n>`。
- **`ecu_probe`**：随记录报告 `channel`，对 FD 控制器同时输出 `brs` 与 `data_bitrate`（bit/s）。

## CAN 驱动、MemMap 与 Det 边界

- **头内定义与主机接缝**：`Can_SetMode`、`Can_GetMode`、`Can_TransmitPdu`、`Ecu_StatusName`、`Ecu_HostBatchInitialize` 为类型检查头内定义；标准调用方包含 `Can.h`，主机注入与模式控制经 `Can_Host.h`。
- **控制器行为与限制**：`Can_IdType` 高两位编码标准/扩展与 Classical/FD；`CanSetBaudrateApi` 不提供；发送槽占用返回 `CAN_BUSY`，`STOP`/`BUS_OFF`/`DeInit` 仅取消本控制器未确认工作；shadow overrun 在 `Can_MainFunction_Read` 报告 `Det_ReportRuntimeError(80, 0, 0x08, 0x01)`。虚拟控制器不模拟位级仲裁与真实总线位时序，**主机 CAN FD 与诊断传输证据不外推至实机 MCU 物理行为或 ISO 符合性**。
- **MemMap 与版本**：`Can.c` 通过 `Can_MemMap.h` 映射 `.text`/`.bss`；`<Mip>_Version.h` 检查直接外部头 major/minor 一致（`CAN_MODULE_ID=80`，软件版本由 `Autra_Version.h` 统一提供（当前 `0.5.0`），MOD `DOC-REVISION 4.10.0`，vendor ID 暂未分配）。
- **Det 配置与停机**：须显式配置 `DetVersionInfoApi=false`、`DetForwardToDlt=false` 与 `DetReportRuntimeErrorCallout=Ecu_DetRuntimeCallout`；`Det_ReportError` 在调用开发 hook 后终止受控主机进程，全部通知均在模块独占区外执行。

## 许可证

原创运行时、工具与生成模板采用 [Apache-2.0](../LICENSE)（附 `NOTICE`），FreeRTOS 保留 MIT 声明（见[许可说明](../docs/development/licensing.md)）。
