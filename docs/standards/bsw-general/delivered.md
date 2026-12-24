# 新登记模块的 BSW 通用义务

按 [R24-11 基线](README.md) 分组。每行方括号内枚举实际核查的模块，新增模块不自动继承。源码路径和主头、回调头、映射头、文件名及保护宏的逐模块断言见 `tests/python/test_bsw_source_contracts.py`。审查限各模块同名 .c、include/ 公共头和对应的 [模块篇](../README.md)，不把单个服务的成功路径推及所有入口。

## 源码、配置与交付
- 已核对（runtime 下模块目录、同名实现和公共头采用无 vendorApiInfix 的模块前缀，头中声明服务入口）[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00101–00103、00048。
- 已核对（模块主头的 AUTOSAR release 互检与版本头，限主头直接依赖）[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00036。
- 已核对（模块篇列明 ECUC 输入，Core 生成可读 C 参数和头文件，限随工程编译的配置）[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00116、00157、00183。
- 差距 #1099[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00001、00002、00061、00117、00238。模块篇和主机工程不能替代完整 BSWMD、手册、配置约束及对象交付核验。
- 差距 #1103[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00010、00060、00104、00105、00110、00234。未完成所有翻译单元导入导出、声明位置、公共头内容及 C99 外部绑定审查。
- 差距 #1099[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00115、00120、00121、00123–00127、00129–00131、00142、00146、00186。尚无逐模块完整 MISRA 评估、布尔与原生类型、编译开关、命名、重复代码、全局存储与输入指针审查。
- 差距 #1103[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00029、00057、00158、00160、00200、00226–00228、00237。未证明所有开关及不同变体绑定、符号值和构建后指针契约。
- 不适用（归属：链接时和构建后独立配置集交付；所选主机工程仅编译一套表，PBcfg 文件名不代表可重绑定）[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00013–00015、00056、00063、00184。
- 已核对（主头直接包含 Std_Types.h）[Adc,Crc,Dio,E2E,EcuM,Gpt,IoHwAb,MemIf,Nm,Pwm,Xcp]：SWS_BSW_00024。
- 差距 #1103[CanTrcv,FiM,Lin,LinIf,LinSM,LinTrcv,MemAcc,Wdg,WdgIf,WdgM]：SWS_BSW_00024。主头经类型头等传递取得标准类型，未直接包含 Std_Types.h。
- 不适用（归属：应用 SWC 的服务接口与应用头；这里核算 BSW 内部 C 接口）[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00023、00025、00040、00069、00147、00180、00218。

## 调度、独占区与硬件
- 不适用（归属：下层驱动与目标集成方提供 ISR 和寄存器访问，模块自身不实现中断帧）[Crc,E2E,EcuM,FiM,IoHwAb,LinIf,LinSM,MemAcc,MemIf,Nm,WdgIf,WdgM,Xcp]：SWS_BSW_00003、00016–00019、00021、00041、00043、00065、00068、00137、00167、00179、00181、00182、00188。
- 差距 #1100[Adc,CanTrcv,Dio,Gpt,Lin,LinTrcv,Pwm,Wdg]：SWS_BSW_00003、00016–00019、00021、00041、00043、00065、00068、00137、00167、00179、00181、00182、00188。主机适配缺实际 MCU 支持清单、ISR 布局与时序、并发及一次写寄存器证明。
- 不适用（归属：具体硬件驱动的目标适配，不归平台独立层）[Adc,CanTrcv,Dio,Gpt,Lin,LinTrcv,Pwm,Wdg]：SWS_BSW_00119。
- 已核对（同名源通过模块 API 或配置表调用下层，不直接依赖处理器寄存器）[Crc,E2E,EcuM,FiM,IoHwAb,LinIf,LinSM,MemAcc,MemIf,Nm,WdgIf,WdgM,Xcp]：SWS_BSW_00119。
- 不适用（归属：本模块无独立周期主函数，周期驱动由调用者负责）[Adc,Crc,Dio,E2E,Gpt,IoHwAb,Lin,LinTrcv,MemIf,Pwm,Wdg,WdgIf,Xcp]：SWS_BSW_00007、00037、00054、00153、00154、00156。
- 已核对（同名源中无参数的 Mip_MainFunction 入口）[CanTrcv,EcuM,FiM,LinIf,LinSM,MemAcc,Nm,WdgM]：SWS_BSW_00153、00154。
- 差距 #1103[CanTrcv,EcuM,FiM,LinIf,LinSM,MemAcc,Nm,WdgM]：SWS_BSW_00007、00037、00054、00156。未完整证明调度头链接、未初始化行为、调用顺序和无等待路径。
- 差距 #1103[CanTrcv,EcuM,LinIf,LinSM,MemAcc,WdgM]：SWS_BSW_00210。主头直接声明 MainFunction。
- 已核对（主头无周期主函数声明）[Adc,Crc,Dio,E2E,FiM,Gpt,IoHwAb,Lin,LinTrcv,MemIf,Nm,Pwm,Wdg,WdgIf,Xcp]：SWS_BSW_00210。
- 不适用（归属：无本模块独占区，计算数据由调用方持有或只读表分派）[Crc,E2E,MemIf,WdgIf]：SWS_BSW_00038、00134。
- 差距 #1103[Adc,CanTrcv,Dio,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,Nm,Pwm,Wdg,WdgM,Xcp]：SWS_BSW_00038、00134。同名源使用 SchM_Enter，但缺全部独占区描述及跨模块调用边界的逐路径证明。
- 差距 #1103[Adc,CanTrcv,Dio,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,Nm,Pwm,Wdg,WdgM,Xcp]：SWS_BSW_00050、00071、00072、00133、00138、00150、00152、00230–00233、00257。尚缺调度调用方、OS 服务使用、初始化参数、初始化与反初始化后状态及重复调用的完整证明。
- 不适用（归属：所选计算库及静态路由无初始化状态、OS 或调度服务调用）[Crc,E2E,MemIf,WdgIf]：SWS_BSW_00050、00071、00072、00133、00138、00150、00152、00230–00233、00257。
- 不适用（归属：未部署跨分区实体，分区分配由系统集成方负责）[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00190–00192。

## 错误、版本与回调
- 已核对（同名实现存在 Det_ReportError 调用路径，限已检测的开发错误）[Adc,CanTrcv,Dio,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00045。
- 差距 #1103[Adc,CanTrcv,Dio,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00042、00049、00073、00201、00203、00212、00219、00222、00243、00255。未证明全部服务的开发错误使能、参数和空指针、初始化前检查、错误值与运行时报告。
- 不适用（归属：库函数通过返回值或调用方前置条件处理参数，无模块 DET 报告路径）[Crc,E2E]：SWS_BSW_00042、00045、00049、00073、00201、00203、00212、00219、00222、00243、00255。
- 不适用（归属：规范分类及文档表格格式）[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00144、00209。
- 差距 #1103[Adc,CanTrcv,Dio,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00008、00046、00066、00143、00204–00208。未完整核对生产事件、Dem 报告及监视回调配置。
- 不适用（归属：纯计算库无 Dem 生产事件监视器）[Crc,E2E]：SWS_BSW_00008、00046、00066、00143、00204–00208。
- 不适用（归属：本主机集成未绑定 IdsM，事件上下文与上报由安全集成方承接，00252 和 00253 已废止）[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00244、00250–00253、00258。
- 差距 #1103[LinIf,Nm,Xcp]：SWS_BSW_00239–00242。报文路径未证明 MetaData 顺序、分配、对齐与访问契约。
- 不适用（归属：不承载 PduInfo 元数据，相关义务归报文路径）[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinSM,LinTrcv,MemAcc,MemIf,Pwm,Wdg,WdgIf,WdgM]：SWS_BSW_00239–00242。
- 差距 #1103[Adc,CanTrcv,Dio,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00135、00136、00172、00173、00254。回调原型、返回值、外部头及独立段映射未逐一证明。
- 不适用（归属：所选算法库无可配置 callout 与上层回调）[Crc,E2E]：SWS_BSW_00135、00136、00172、00173、00254。
- 已核对（同名实现的 GetVersionInfo 同步填充单一 Std_VersionInfoType 输出参数，仅核对签名）[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,Pwm,Wdg,WdgIf,WdgM]：SWS_BSW_00052。
- 差距 #1099[MemAcc,MemIf,Nm,Xcp]：SWS_BSW_00052。未提供版本服务入口。
- 差距 #1099[Adc,CanTrcv,Crc,Dio,E2E,EcuM,FiM,Gpt,IoHwAb,Lin,LinIf,LinSM,LinTrcv,MemAcc,MemIf,Nm,Pwm,Wdg,WdgIf,WdgM,Xcp]：SWS_BSW_00051、00059、00064、00161、00162、00164、00236、00256。正式供应方身份、发布字段、版本递增历史、API 开关默认值及任意上下文重入性未全部证明。
