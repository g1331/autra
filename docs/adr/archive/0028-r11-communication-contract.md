# 0028. R11 通信身份、FD 剖面与主机记录契约

> 状态：已归档施工单（2026-11-14）。协议与运行时边界已合入 [runtime.md](../../architecture/runtime.md)、[targets-and-delivery.md](../../architecture/targets-and-delivery.md) 与 [runtime/README.md](../../../runtime/README.md)。

## 核心契约决定（CP R24-11）

1. **总线匹配键与句柄域**：Rx 路由以物理通道路径、driver/controller 引用、HRH、ID 格式（`STANDARD`/`EXTENDED`）、裸 ID 及帧类型接受策略（`_CAN`/`_NO_FD_CAN`/`_FD_CAN`）联合消歧；Tx 从 CanIf Tx PDU handle 反查 buffer→HTH→controller，确认归还原 `swPduHandle`。同一通道支持 11/29 位混合 ID，禁止全局裸 ID 判重或按低 11 位过滤。
2. **多通道拓扑与连续编号**：driver 内 controller 自 0 连续、HRH/HTH 共用连续编号；CanIf 抽象 controller 自 0 连续并显式引用 driver controller（支持错位映射）；表容量按实际配置静态生成，不硬编码通道上限。
3. **CAN FD 与长度/填充剖面**：`Can_IdType` 高两位编码标准/扩展与 Classical/FD；长度以字节表示，仅在总线编码边界转换为 CAN_DL（0..8 或 12/16/20/24/32/48/64），驱动按 `CanFdPaddingValue` 补齐、CanTp 在调用 LSduR 前按 `CanTpPaddingByte` 补齐。CAN XL 与 TTCAN 在生成前拒绝。
4. **软件过滤与 `HostBatchV2` 协议**：BasicCAN HRH 采用精确 ID 列表（`range/mask` 在生成前明确拒绝）；`HostBatchV2` 在 `BEGIN` 前强制 `PROTOCOL HostBatchV2` / `PROTOCOL_OK HostBatchV2` 握手，输入记录 `RX <channel> <format> <fd> <id> <length> <data>` 与 `MODE <channel> <mode>`，输出记录 `OUT epoch=… sequence=… ticket=… pdu=… channel=… format=… fd=… id=… length=… data=…`。旧格式按 [ADR 0011](0011-no-backward-compatibility-before-stable.md) 明确拒绝，按 [ADR 0009](../0009-standard-private-and-host-interface-separation.md) 保持主机适配边界。
