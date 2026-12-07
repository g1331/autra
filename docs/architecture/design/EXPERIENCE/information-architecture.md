# Information Architecture

本篇属于[产品界面与交互基线](README.md)。视觉权威为根目录 [DESIGN.md](../../../../DESIGN.zh-CN.md)，行为权威为本规格。

## 单一壳层与焦点（M1 架构导航与居中主舞台基线）

固定区域按顺序为：单层 40px 融合顶栏（左：品牌与工程切换 + 严格单行面包屑；中：4 段式阶段进度条 `配置 → 校验 → 生成 → 运行`；右：`Cmd/Ctrl+K` 搜索、按需抽屉开关、主题切换与唯一主行动按钮）、左侧可折叠轻导航轨（46px 图标态 ↔ 186px 展开态）、中央宽阔主舞台、底部可折叠问题抽屉，以及默认完全隐藏的右侧按需辅助抽屉（320px）。无工程时显示三入口欢迎页；项目切换必须走保护性工程关闭流程。

- **招牌入口——活体分层架构全景（Architecture Canvas）**：打开工程后的默认首页及随时可一键呼出的鸟瞰视图（子视图内通过顶栏面包屑或非输入态按 `Esc` 回归）。按标准 Classic AUTOSAR 分层呈现：Application Layer (`SWCs`) → `RTE + BSW Scheduler` → System Services (`Os / EcuM / BswM / Det / Dem*`) + Memory Services (`NvM* / MemIf* / Fls*`) + Communication & Diagnostics (`Com / Dcm / CanSM / ComM* / CanNm*` → `PduR / CanTp / LSduR*` → `CanIf / CanTrcv` → `Can`) + `I/O HwAb* / CDD` → 底部 `Virtual Host Runtime`。
  - **活体工程指标**：每个已启用模块卡仅展示当前工程真实摘要（通道数、报文/信号数、UDS 服务/DID 数、任务数）与实时校验状态（正常为安静绿点，异常显式标示错误数），**绝不展示静态开发完成率百分比**。
  - **悬停数据通路联动高亮**：鼠标悬停任意已启用模块时，平滑点亮其端到端数据/调度链路（如悬停 `Dcm` 点亮 `SWC ↔ RTE ↔ Dcm ↔ PduR ↔ CanTp ↔ CanIf ↔ Can ↔ Virtual Host`，悬停 `Com` 点亮 `SWC ↔ RTE ↔ Com ↔ PduR ↔ CanIf ↔ Can`，悬停 `Os` 点亮调度链路），同时柔和降权非关联模块并在画布顶部条输出链路文字摘要。
  - **诚实规划态**：未启用或 M2 模块（带 `*` 项）以低调虚线灰阶卡标注 `M2`，点击仅在右侧帮助抽屉呈现路线图说明，绝不造假入口。
- **高频熟手直达机制**：点击已启用模块卡直接钻入对应居中业务主舞台；进入子视图后，顶栏提供严格单行面包屑（窄屏优雅省略）+ 同级视图下拉快捷切换 + 左侧轻导航轨直跳 + 全局 `Cmd/Ctrl+K` 命令面板（按模块、报文、信号、DID 与动作瞬时过滤），不强迫高频操作每次退回架构大图。
- **居中业务主舞台与双层双向同步专家通道**：日常高频配置收拢在 4 个居中主舞台——`通信与路由`、`诊断与 DID`、`组件与调度`、`交互测试台`；同时保留一键切入 `标准底层模块参数树 (ECUC / ADR 0020)` 的专家通道。业务视图与标准模块树共享同一份内存模型，任一侧修改参数实时双向同步，且共享同一草稿保护、实时校验与差异预览体系。
- **按需右侧辅助抽屉（取消常驻右侧属性岛）**：默认完全关闭以释放中央编辑空间；仅在用户点击顶栏「引用 / 差异 / 帮助」或从字段请求详情时滑出（320px），提供“引用关系（真实上下游可点击跳转）/ 改动差异（未保存 `Before → After` 清单与还原）/ 字段帮助（R24-11 定义路径与规则说明）”。关闭或按 `Esc` 收起不关闭对象、不丢草稿。
- **底部可折叠问题抽屉**：默认收起为 30px 状态摘要条（显示错误/警告计数、内置规则版本与当前目标），点击或校验触发阻断错误时展开。每条问题合并展示严重度、模块/对象、人话业务原因、影响范围与操作按钮（“定位字段”直接跳转并聚焦到对应编辑单元格，条件确定时附一键修正动作），原始错误码保留于可复制详情中。
- **标准底层模块树（专家通道内）**：延续 [ADR 0020](../../../adr/0020-module-container-editing-model.md) 分组结构（BSW 模块按模块名排序、应用组件、通信、类型等），仅显示有成员的组，节点标示错误/警告与修改状态；右侧为容器参数网格，行内编辑直接回写共享模型。

## 统一菜单

| 菜单        | 条目与路由                                                                                      | 不允许的隐式行为                                       |
| ----------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| File／文件  | 新建、导入 ARXML、导入主机交付包、重导入 ECU 交接包、切换工程、预览保存、设置                   | 不用“保存”直接跳过差异确认；导入不叠加到已打开工程     |
| Edit／编辑  | 应用当前参数、预览更改（多项与结构）、还原草稿；在当前对象下添加允许的子容器、改名、删除        | 不承诺全局 Undo/Redo 或复制粘贴对象；新建、删除只限定义允许的实例 |
| View／视图  | 工程树、检查器、工具窗口、对象／文件视图、主题入口                                              | 不改变工程剖面或数据                                   |
| Tools／工具 | 校验／标准输入检查、源码预览、确认生成、标准 ECU 显式编译预检、独立构建、适用主机验证、取消操作 | 生成不自动编译、预检不自动通过构建、验证不运行旧二进制 |
| Help／帮助  | 当前支持范围与依赖说明，链接现有产品／使用说明                                                  | 不宣称在线支持、授权服务、认证或客户成果               |

上下文操作条只展示当前剖面与文档适用动作。相同动作无论菜单、工具条或上下文入口都调用同一命令和前置条件；不可用项旁给原因及能解决它的入口，而非只给悬浮提示。

## 当前全部用户操作映射

下表的“方法”指现有 `useWorkbench` 公共方法或 UI 使用的状态 setter；拟新增纯界面行为单独说明。它记录当前软件到统一表面的映射，不是内置规则迁移已完成的证据。当前 `configureResources` 和外部资源门控仍存在；内置规则／扩展定义的后端契约与表面迁移属于后续 R5 实施，不能把旧方法当成内置规则配置接口。

| 当前用户操作（含参数选择）                            | 拟定统一表面                     | 现有控制器方法／处理器                                                                                                                |
| ----------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 切换起始来源、新建名称／目录、创建工程                | 起始页／File 新建                | `setSource`, `setProjectName`, `setProjectDirectory`, `chooseDirectory`, `createProject`                                              |
| 多文件选择、按行填写 ARXML 路径、导入                 | 起始页／File 导入 ARXML          | `chooseFiles`, `setImportPathText`, `setImportPaths`, `importProject`                                                                 |
| 导入可重建主机交付包                                  | 起始页／File 导入主机交付包      | `importHandoff`（选择目录后 `open_handoff_project`）                                                                                  |
| 切换工程／返回起始页                                  | File 切换工程                    | `startProject`, `confirmDiscard`（后端 `close_project`）                                                                              |
| 选择文件、帧、信号；切换现有工作页                    | 工程树／对象表／中心文档         | `choose`, `setPage`；文档标签为拟新增壳层                                                                                             |
| 打开帧／信号创建、填写并添加、取消创建                | Edit／树上下文／检查器           | `openCreator`, `setFrameInput`, `setSignalInput`, `addFrame`, `addSignal`, `setCreating(null)`                                        |
| 修改帧／信号字段、应用、还原                          | 对象检查器                       | `setDraft`, `updateSelected`；还原用 `draftFor(workspace, selection)`＋`setDraft`                                                     |
| 编辑 DoCAN／DID／写入／复位／安全选项                 | 诊断文档与检查器                 | `setDiagnosticDraft`, `configureDiagnostic`                                                                                           |
| DID 信号候选选择、添加、上移／下移／移除              | 诊断文档有序引用列表             | `setDiagnosticSignal`, `setDiagnosticDraft`（现有 EditorPage 本地列表处理器）                                                         |
| 还原诊断草稿、移除诊断配置                            | 诊断文档／Edit 上下文            | `setDiagnosticDraft(diagnosticFields(...))`, `setDiagnosticSignal`, `setDiagnosticError`, `clearDiagnostic`                           |
| 编辑／应用 DTC、选择监测帧、还原、移除                | 诊断文档故障记忆区               | `setDtcDraft`, `setDtcError`, `configureDtc`, `setDtcDraft(dtcFields(...))`, `clearDtc`                                               |
| CAN 配置预览保存、切换差异文件、关闭预览、确认保存    | File／保存差异对话框             | `saveProject`, `setPreviewPath`, `setSavePreview(null)`, `confirmSave`                                                                |
| 校验、查看问题、按对象／文件定位                      | Tools 校验／问题窗口             | `validateProject`, `choose`；现有 DiagnosticsPage 解析可定位目标                                                                      |
| 标准输入检查、CAN ID／周期草稿、应用并校验            | 标准输入文档／检查器             | `inspectIntegration`, `setIntegrationIds`, `setIntegrationPeriod`, `setIntegrationUnapplied`, `applyIntegration`                      |
| 标准输入还原、重开来源                                | 标准输入文档／File 上下文        | `restoreIntegrationDraft`, `reopenIntegration`                                                                                        |
| 标准输入保存预览、差异文件、确认保存                  | 同一保存差异表面                 | `previewIntegrationSave`, `setIntegrationPreviewPath`, `saveIntegration`；关闭用 `setIntegrationPreview(null)`                        |
| CAN 源码／可重建交付包输出目录选择及预览              | 源码交付文档／生成窗口           | `generateProject(false/true)` 内部 `chooseDirectory`                                                                                  |
| CAN 生成预览文件选择、关闭、确认写入                  | 生成预览／确认对话框             | `setGenerationPreviewPath`, `setGenerationPreview(null)`, `confirmGenerate`                                                           |
| 标准 ECU 输出目录、源码／交接种类、源码预览、确认生成 | 同一源码交付文档                 | `changeEcuOutput`, `chooseDirectory`, `setGenerationKind`, `previewEcu`, `generateEcu`；种类变化后调用 `changeEcuOutput` 清除旧结果   |
| 标准 ECU 显式编译预检                                 | Tools／构建窗口                  | `preflightEcu`（报告不等于构建结果）                                                                                                  |
| 选择 Windows／Linux 受控目标                          | 操作条／交付文档目标选择         | `changeTarget`；真实值 `windows-x64-controlled-v1`／`linux-x64-controlled-v1`                                                         |
| 输入／选择独立构建目录、构建 CAN 或标准 ECU           | 源码交付文档／构建窗口           | `changeEcuBuildDirectory`, `chooseDirectory`, `buildProject`／`buildEcu`                                                              |
| 选择对端工程目录与已有主机二进制、双 ECU 信号运行     | 主机验证窗口 CAN 页              | `chooseDirectory`, `setPeerDirectory`, `setPeerBinaryPath`, `chooseBinary`, `setVirtualResult(null)`, `runVirtual`                    |
| CAN 诊断独立测试                                      | 主机验证窗口诊断页               | `runDiagnostic`                                                                                                                       |
| 标准 ECU CAN／DID／N_Cr 主机行为验证                  | 主机验证窗口标准 ECU 页          | `verifyEcu`                                                                                                                           |
| 输入并重导入 ECU 交接目录                             | File 重导入 ECU 交接包／交付文档 | `setEcuImportDirectory`, `importHandoffDirectory`（同一 `open_handoff_project` 后端）                                                 |
| 打开设置、编辑／核对保存 XSD 与 MOD（当前旧流程）    | 历史“官方资源”；后续仅兼容／开发用途，非普通设置 | `setSettingsOpen`, `setResourceDraft`, `configureResources`（未迁移）                                                                 |
| 编辑／保存 compiler、objdump、Git、CPython 路径       | 设置／执行工具                   | `setToolDraft`, `configureTools`                                                                                                      |
| 关闭设置并还原未保存设置草稿                          | 设置关闭按钮                     | SettingsPage close 处理器：从 capabilities 恢复 `setResourceDraft`／`setToolDraft`，`setSettingsNotice('')`, `setSettingsOpen(false)` |
| 取消后台操作、确认保护性操作                          | 操作条取消／保护对话框           | `cancelOperation`, `resolveCatalogConfirmation`／`confirmDiscard`                                                                                  |

工程树／对象筛选、工具窗口展开、主题、标签生命周期、焦点管理与会话操作日志属于 PROPOSED，本地界面状态负责；不能以映射表中的 setter 暗示已有真实全文搜索、永久日志、草稿持久化或主题配置接口。
