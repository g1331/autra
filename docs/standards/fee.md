# Fee

固定依据为 [AUTOSAR CP R24-11 Flash EEPROM Emulation](https://www.autosar.org/fileadmin/standards/R24-11/CP/AUTOSAR_CP_SWS_FlashEEPROMEmulation.pdf)。主机通过 Fls 轮询，在双 Bank 中保存记录。启动扫描重建索引，记录提交页和 Bank 激活页决定断电后哪一份数据可见。

- 不适用（归属：AUTOSAR 上游需求映射）：SWS_Fee_NA_00999。
- 差距 #892：SWS_Fee_00052–00056、00095、00104、00105、00142、00187、00194。接通 MemAcc 读写、空白检查、比较与结束通知，并验证上层回调。
- 差距 #892：SWS_Fee_00005–00009、00049、00071、00076、00100–00103、00153、00154、00195、00196。补齐地址换算、块一致性、擦写寿命、传输对齐及立即块约束。
- 差距 #892：SWS_Fee_00066–00068、00080、00081、00089、00094、00124、00127、00141、00146、00164、00166、00184。补齐取消和立即块擦除，包括忙和未初始化时的行为。
- 差距 #892：SWS_Fee_00010、91002。核对完整的 DET 错误值及诊断路径。
- 差距 #892：SWS_Fee_00016、00023–00034、00036、00057、00084–00088、00090–00093、00097、00122、00123、00126、00133、00134、00136、00138、00144、00147、00155、00157–00159、00162、00163、00168–00174、00188、00192。补齐标准 API 表及其未验证分支。未找到记录目前也返回 BLOCK_INVALID，规范将其归为 BLOCK_INCONSISTENT。
- 差距 #892：ECUC_Fee_00039–00157。补齐 Fee 块与设备参数、可选 API 和发布信息。

## MISRA 记录

| 规则 | 适用位置 | 理由与控制 | 依据 |
| --- | --- | --- | --- |
| MISRA C:2012 Rule 2.5 | `runtime/bsw/mem/Fee/include/Fee_Version.h` 中 `FEE_AR_RELEASE_REVISION_VERSION`、`FEE_SW_MAJOR_VERSION`、`FEE_SW_MINOR_VERSION`、`FEE_SW_PATCH_VERSION` | 发布固定版本身份。所选配置省略版本查询。依据为 SWS_BSW_00059／00256。 | 维护者 原用户决定，ADR 0023 |
| MISRA C:2012 Directive 4.10 | `runtime/bsw/mem/Fee/include/Fee_MemMap.h` 中 `@file` | SWS_MemMap_00003／00011 需要逐次处理同一头的 START／STOP。 仅接收 Fee 的段请求，拒绝嵌套、错配与未知请求。 | 维护者 原用户决定，ADR 0023 |
