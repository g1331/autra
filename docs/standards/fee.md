# Fee

本篇属于[标准与规范基线](README.md)。依据为 [AUTOSAR CP R24-11 Flash EEPROM Emulation，文档 286](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_FlashEEPROMEmulation.pdf)。

## 所选配置与条款处置

| 范围 | 处置 |
| --- | --- |
| 初始化、状态与进度 | 初始化前返回 UNINIT，启动扫描期间返回 BUSY_INTERNAL；扫描期间可接纳一个作业，接纳后返回 BUSY。对应 SWS_Fee_00168、SWS_Fee_00034、SWS_Fee_00074、SWS_Fee_00128–00129、SWS_Fee_00022、SWS_Fee_00025、SWS_Fee_00192。MainFunction 异步推进作业，对应 SWS_Fee_00057。 |
| 开发错误 | SWS_Fee_00010 定义错误值。模块 21、实例 0。Read `0x02` 检查未初始化、块号、偏移、缓冲区及范围（SWS_Fee_00122、SWS_Fee_00134–00137）；Write `0x03` 检查未初始化、块号及缓冲区（SWS_Fee_00123、SWS_Fee_00138、SWS_Fee_00139）；InvalidateBlock `0x07` 检查未初始化及块号（SWS_Fee_00126、SWS_Fee_00140）；GetJobResult `0x06` 检查未初始化（SWS_Fee_00125）。Init `0x00` 对本配置必需的表指针使用同一指针错误码。 |
| 忙与拒绝 | 请求执行中使用运行时错误 FEE_E_BUSY（SWS_Fee_00133、SWS_Fee_00144、SWS_Fee_00145）。拒绝路径不覆盖现有状态或作业结果（SWS_Fee_00162–00163、SWS_Fee_00165）。 |
| 版本与映射 | 独立 `Fee_Version.h` 和 `Fee_MemMap.h`，按 SWS_BSW_00036 检查导入的主／次版本。 |

读操作保留非零长度约束。偏移必须落在逻辑块内，长度检查用剩余区间避免加法溢出。开发错误在释放 FEE_STATE 后交给 DET，受控 ECU 按 Det 的停止策略退出。

## 双 Bank 布局与恢复

Fee 只通过 `Fls.h` 访问 Flash。配置描述两个等长、扇区对齐的 Bank，每条记录按页对齐。生成器按配置的全部逻辑块（含冗余副本）计算容量，容纳两轮完整记录、Bank 头和一个最大块的额外写入。索引和传输工作区按配置分配。接纳请求和发布结果使用 `FEE_STATE`，调用 Fls 和 Det 时已退出独占区。

- Bank 头和记录头都使用五个小端 32 位字，包含格式标识、两个字段及这两个字段各自的反码。Bank 头记录布局身份和世代号，记录头记录逻辑块号与长度，长度零表示失效。两个字段各自的反码便于拒绝撕裂头。
- 写入记录头和数据页之后单独写入全零提交页。完整提交页是记录可见的条件。启动按顺序重建每块的最新地址，跳过可确定长度的未提交记录。遇到长度不可判定的脏尾部，封存该 Bank 的剩余空间，下一次写入触发换 Bank。空白或已失效的块返回 `MEMIF_BLOCK_INVALID`。
- 已有有效记录时，先用 Fls 比较块内容。相同数据直接完成写请求，周期性保存和正常下电可复用原记录。
- 换 Bank 时先检查并按需擦除备用 Bank，写入接收头，复制仍有效且本次未被替换的块，再写入本次请求。全部记录提交后单独写入全零激活页。两个 Bank 都显示 ACTIVE 时，后继世代优先，旧 Bank 随后擦除。中途断电后，启动根据激活页和世代选择有效 Bank，并清理备用 Bank。
- Unity 通过实际 Fls 虚拟扇区逐字节切断写入／擦除，观察重启前后的逻辑块值。提交页或激活页最后一个字节已经写入时，重启可看到完整新版本，即使原作业来不及返回成功。

## 主机集成与省略

`--nv-store <目录>` 使用 `host_fee_image.bin` 保存 Fls 原始镜像。启动从该文件装载镜像，尺寸错误时从擦除态启动，旧格式或不兼容布局按未格式化处理，NvM 通过 ROM 默认值恢复。Linux 与 Windows 在正常 `NvM_WriteAll` 完成及 Dem 配置要求提交时，用同目录临时文件原子替换已保存的镜像。异常退出保留最近一次完成替换的镜像。Linux 上目录 `fsync` 在文件替换后失败会返回提交失败，此时文件可能已经更新。

本阶段省略 `Fee_Cancel`、`Fee_EraseImmediateBlock`、`Fee_GetVersionInfo`、`Fee_JobEndNotification` 和 MemAcc 集成。作业由轮询完成。片上 Flash 的擦写时序和硬件断电行为待真实目标验证。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/include/Fee_Version.h` 中 `FEE_AR_RELEASE_REVISION_VERSION`、`FEE_SW_MAJOR_VERSION`、`FEE_SW_MINOR_VERSION`、`FEE_SW_PATCH_VERSION` | 发布固定版本身份。所选配置省略版本查询。依据为 SWS_BSW_00059／00256。 | 维护者 原用户决定，ADR 0023 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/include/Fee_MemMap.h` 中 `@file` | SWS_MemMap_00003／00011 需要逐次处理同一头的 START／STOP。 仅接收 Fee 的段请求，拒绝嵌套、错配与未知请求。 | 维护者 原用户决定，ADR 0023 |
