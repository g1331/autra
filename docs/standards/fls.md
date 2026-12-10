# Fls

本篇属于[标准与规范基线](README.md)。接口依据为 [AUTOSAR CP R24-11 Specification of Flash Driver，文档 25](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_FlashDriver.pdf)，SHA-256 为 `f293048f9c8d3371ca841d34846ac5ce1af6080fcb12667f304d166d0aa0e1d2`。该版将文档标为 obsolete。本实现为 #800 选定的主机持久化路径提供 Fls 兼容接口。

## 所选服务

| 范围 | 处置 |
| --- | --- |
| 类型与初始化 | 已核对（地址和长度为字节，初始化选择一份只读配置）：SWS_Fls_00368、00369、00370、00249。使用单实例、均匀扇区与页；容量、页／扇区整除关系、两种模式的处理配额均在初始化时检查。 |
| 擦除、编程、读取、比较 | 已核对（服务签名与异步接纳）：SWS_Fls_00250、00251、00256、00257。起始地址和长度按服务校验。Compare 数据不相等置 `MEMIF_BLOCK_INCONSISTENT`（SWS_Fls_00200），与存储操作失败区分。 |
| 作业推进与通知 | 已核对（空闲轮询、按配置限制每周期字节数、每周期至多一个扇区）：SWS_Fls_00039、00040、00196。编程步进也不会跨过当前页边界。接纳后为 `MEMIF_BUSY`／`MEMIF_JOB_PENDING`。结束先发布结果、释放调用方缓冲区、退出 `FLS_STATE`，再调用配置的成功或失败通知。 |
| 取消、状态与模式 | 已核对（服务签名）：SWS_Fls_00252、00253、00254、00258。无在途步进时立即取消；有在途步进时，当前步进返回后才发布取消结果并触发失败通知。模式可在空闲时切换。 |
| 空白检查 | 已核对（服务签名与字节范围）：SWS_Fls_00371、00380、00381。内容不全为 `0xFF` 时置 `MEMIF_BLOCK_INCONSISTENT`。 |
| 接口检查 | Fls 自有版本头和重复包含的段映射头，与 Std、MemIf、Det、SchM 及 MemMap 发布主／次版本互检（SWS_BSW_00036）。非法参数／未初始化使用开发错误报告，忙和媒体操作失败使用运行时错误报告。 |

## 主机存储与所有权

调用方提供固定大小、独占的内存镜像，可选一个独占的原始字节文件路径；缓冲区和路径随配置借用。读、写和比较缓冲区在作业终止前有效，并与镜像区间分离。普通入口在提交时只保存请求；调用方需周期调用 `Fls_MainFunction`。生成工程提供驱动、文件适配及 SchM 互斥区，其调用方选择配置和调度时机。

新建镜像为 `0xFF`；已有文件的大小必须与配置容量相同。写入先检查当前批次中的所有目标位，拒绝没有擦除的 `0 → 1`，此前已完成的周期仍保留。擦除逐扇区恢复 `0xFF`。每步在文件写入成功后才更新内存镜像。若文件操作失败，当前作业报告失败，后续作业在 `Fls_Init` 重新加载镜像前被拒绝。

按 [ADR 0018](../adr/0018-per-module-exclusive-areas-without-cross-module-locking.md)，初始化和每次步进在 `FLS_STATE` 内取得独占的后端使用权、快照参数，退出后执行文件 I/O 或内存操作，再进入独占区结算。步进在途时仍为 `MEMIF_BUSY`／`MEMIF_JOB_PENDING`。并发的取消只登记请求，调用方须保留缓冲区，直到步进返回并发布 `MEMIF_JOB_CANCELED`。已提交的字节仍可读，失败通知只触发一次。此并发窗口内的主机取消允许先返回，保留 SWS_Fls_00230 同步取消要求的差距。

主机测试可在初始化完成后用 `Fls_HostInjectPowerLossAfterBytes(N)` 令写入或擦除累计提交恰好 N 字节后模拟断电。每个写入或擦除步进在短独占区内取得倒计时。它进行期间设置的新倒计时自下一次写入或擦除步进起生效。断电清除在途作业和初始化状态，不发完成通知。重新初始化时从文件恢复；使用纯内存时，同一镜像和尺寸需保留至重新初始化，借此保留撕裂结果。故障注入模拟字节撕裂，宿主机器真实掉电的持久性由文件系统和设备决定。Unity 用例检查镜像文件中的写入／擦除前缀和重新初始化。Linux 原生测试暂停实际文件调用，观察并发初始化拒绝、在途取消和新倒计时的生效顺序。

## 省略与后续范围

- R24-11 文档的外置硬件 ID、物理保护、IRQ／DMA、RAM 代码装载、超时监控、硬件擦写回读验证、多实例与 ECUC 生成留给对应目标和配置设计。
- `Fls_GetVersionInfo` 随正式供应方身份（#59）处理。当前受控主机配置固定启用 Cancel、Compare、BlankCheck、SetMode、状态与结果服务。
- Fee 的存储接入由 #800 第二阶段完成。当前持久化链路继续使用原 Fee 文件适配。
- MISRA 分析按 [ADR 0030](../adr/0030-host-simulation-layer-outside-misra-scope.md) 处理。Fls 和间接使用的头文件进入目标闭包，主机文件实现留在仿真层。检查结论限于已执行的目标、工具与规则。

## MISRA 记录

本表列出这三类必需契约在 Fls 中的源码位置与依据。[#58 的关闭记录](https://github.com/g1331/autra/issues/58#issuecomment-7474081366) 说明了旧人工台账的退役与 [ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md) 下的现行门禁。Fls 的逐处技术复核及认证级 221 项人工评估仍待完成。

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/mcal/include/Fls_Version.h` 中 `FLS_AR_RELEASE_REVISION_VERSION`、`FLS_SW_MAJOR_VERSION`、`FLS_SW_MINOR_VERSION`、`FLS_SW_PATCH_VERSION` | SWS_BSW_00059／00256 的固定发布字段，供首包含消费者检查。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Fls 技术复核待完成 |
| MISRA C:2012 Directive 4.10 | `runtime/mcal/include/Fls_MemMap.h` 中 `@file` | SWS_BSW_00249 排除段映射头的整头 guard。每个 START 和 STOP 都要重新处理，并检查嵌套、错配和未知请求。 | 维护者 原有决定见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md)，Fls 技术复核待完成 |
| MISRA C:2012 Rule 20.5 | `runtime/mcal/include/Fls_MemMap.h` 中 `#undef FLS_START_SEC_CODE`、`#undef FLS_STOP_SEC_CODE`、`#undef FLS_START_SEC_VAR_CLEARED_UNSPECIFIED`、`#undef FLS_STOP_SEC_VAR_CLEARED_UNSPECIFIED` | SWS_MemMap_00011 要求处理后撤销段请求，供下一次映射读取实际的新请求。 | 维护者 [ADR 0025 的 MemMap 类别记录](memmap/README.md#memmap-类别偏离)，基础边界见 [ADR 0023](../adr/0023-autosar-required-conflict-disposition.md) |
