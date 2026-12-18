# Fee

固定依据为 [AUTOSAR CP R24-11 Flash EEPROM Emulation](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_FlashEEPROMEmulation.pdf)（模块 ID `21`）与同版次官方 MOD ARXML（`AUTOSAR_CP_MOD_ECUConfigurationParameters.arxml`）。主机经 `MemIf -> Fee -> MemAcc -> Fls` 分层链在双 Bank 中保存记录；启动扫描重建索引，记录提交页与 Bank 激活页决定断电后哪一份数据可见；未写入块返回 `MEMIF_BLOCK_INCONSISTENT`，显式失效块返回 `MEMIF_BLOCK_INVALID` 并在 Bank 轮换后保持失效状态；支持 `Fee_Cancel`、`Fee_EraseImmediateBlock` 与 `Fee_MemAccJobEndNotification` 完成通知。

- 不适用（归属：AUTOSAR 上游需求映射）：SWS_Fee_NA_00999。
- 不适用（配置：ECUC_Fee_00115 关闭版本信息 API，正式 Vendor ID 归 #59，生成器拒绝启用 `FeeVersionInfoApi = true`）：SWS_Fee_00093、00147。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/mem/Fee/include/Fee_Version.h` 中 `FEE_AR_RELEASE_REVISION_VERSION`、`FEE_SW_MAJOR_VERSION`、`FEE_SW_MINOR_VERSION`、`FEE_SW_PATCH_VERSION` | 发布固定版本身份。所选配置省略版本查询。依据为 SWS_BSW_00059／00256。 | 维护者 原用户决定，ADR 0023 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/mem/Fee/include/Fee_MemMap.h` 中 `@file` | SWS_MemMap_00003／00011 需要逐次处理同一头的 START／STOP。 仅接收 Fee 的段请求，拒绝嵌套、错配与未知请求。 | 维护者 原用户决定，ADR 0023 |
