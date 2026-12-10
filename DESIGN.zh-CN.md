---
name: Autra
description: 炭黑钴蓝／瑞士纸白双主题、单色克制与 Islands 工程工作台视觉基线
colors:
  shell: '#e4e7ec'
  well: '#ecedf1'
  surface: '#eff1f5'
  canvas: '#ffffff'
  card: '#f7f8fa'
  overlay: '#ffffff'
  control: '#ffffff'
  input: '#ffffff'
  hover: '#e2e6ed'
  active: '#d7dce5'
  line: '#d8dde6'
  border-control: '#c5cbd6'
  border-strong: '#767d8a'
  text-primary: '#16181d'
  text-secondary: '#565d6a'
  text-muted: '#707786'
  primary: '#2762d9'
  primary-hover: '#1f55c4'
  primary-text: '#ffffff'
  selection: '#dfe4ec'
  selection-text: '#16181d'
  blue: '#2762d9'
  teal: '#0f766e'
  purple: '#6d28d9'
  gold: '#9a5b13'
  success: '#1f7f4f'
  warning: '#b36b12'
  error: '#c73838'
  error-bg: '#fdf0f0'
  warning-bg: '#fdf6e9'
  success-bg: '#edf7f1'
  dark-shell: '#121316'
  dark-well: '#16171b'
  dark-surface: '#17181c'
  dark-canvas: '#1f2127'
  dark-card: '#252830'
  dark-overlay: '#24272f'
  dark-control: '#272a32'
  dark-input: '#141519'
  dark-hover: '#2a2d36'
  dark-active: '#323642'
  dark-line: '#2d3039'
  dark-border-control: '#3a3e4a'
  dark-border-strong: '#6e7482'
  dark-text-primary: '#eceef2'
  dark-text-secondary: '#989da8'
  dark-text-muted: '#767b87'
  dark-primary: '#3b74e8'
  dark-primary-hover: '#4b82f0'
  dark-primary-text: '#ffffff'
  dark-selection: '#2c303b'
  dark-selection-text: '#f2f4f8'
  dark-blue: '#5c92f7'
  dark-teal: '#56b8c4'
  dark-purple: '#a78bfa'
  dark-gold: '#d49a3a'
  dark-success: '#3ea872'
  dark-warning: '#d49a3a'
  dark-error: '#e05d5d'
  dark-error-bg: '#2c1d1f'
  dark-warning-bg: '#2b2419'
  dark-success-bg: '#1a2922'
typography:
  headline:
    fontFamily: &ui "'Segoe UI Variable', 'Segoe UI', 'Microsoft YaHei', system-ui, 'PingFang SC', 'Noto Sans CJK SC', 'Source Han Sans SC', sans-serif"
    fontSize: '24px'
    fontWeight: 600
    letterSpacing: '-0.025em'
  title:
    fontFamily: *ui
    fontSize: '19px'
    fontWeight: 600
    letterSpacing: '-0.015em'
  section:
    fontFamily: *ui
    fontSize: '14px'
    fontWeight: 600
  body:
    fontFamily: *ui
    fontSize: '13px'
    fontWeight: 400
  compact:
    fontFamily: *ui
    fontSize: '12px'
    fontWeight: 400
  hint:
    fontFamily: *ui
    fontSize: '12px'
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: *ui
    fontSize: '11px'
    fontWeight: 400
    lineHeight: '20px'
  code:
    fontFamily: "'Cascadia Code', Consolas, 'Courier New', monospace"
    fontSize: '12px'
    fontWeight: 400
rounded:
  control: '5px'
  tag: '3px'
  menu: '6px'
  dialog: '9px'
spacing:
  gap: '8px'
  panel: '16px'
  editor: '20px'
  dialog-inline: '24px'
components:
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.primary-text}'
    rounded: '{rounded.control}'
    padding: '5px 10px'
    typography: '{typography.body}'
  button-secondary:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.text-primary}'
    rounded: '{rounded.control}'
    padding: '5px 10px'
  button-ghost:
    textColor: '{colors.text-primary}'
    rounded: '{rounded.control}'
    padding: '5px 10px'
  button-icon:
    textColor: '{colors.text-primary}'
    rounded: '{rounded.control}'
    size: '28px'
  button-danger:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.error}'
    rounded: '{rounded.control}'
    padding: '5px 10px'
  input:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.text-primary}'
    rounded: '{rounded.control}'
    padding: '7px 9px'
  checkbox:
    backgroundColor: '{colors.canvas}'
    rounded: '{rounded.tag}'
    size: '16px'
  role-tag:
    backgroundColor: '{colors.shell}'
    textColor: '{colors.text-secondary}'
    rounded: '{rounded.tag}'
    padding: '0 6px'
    typography: '{typography.label}'
  tree-selected:
    backgroundColor: '{colors.selection}'
    textColor: '{colors.selection-text}'
    padding: '4px 8px'
    typography: '{typography.compact}'
  inspector:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.text-primary}'
    padding: '{spacing.panel}'
    width: '290px'
  object-table:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.text-primary}'
    typography: '{typography.compact}'
  editor-tab-active:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.text-primary}'
    padding: '7px 13px'
  menu:
    backgroundColor: '{colors.overlay}'
    textColor: '{colors.text-primary}'
    rounded: '{rounded.menu}'
    padding: '5px'
  dialog:
    backgroundColor: '{colors.overlay}'
    textColor: '{colors.text-primary}'
    rounded: '{rounded.dialog}'
---

# Design System: Autra

## Overview

**Creative North Star: "统一工程工作台"**

以用户固定的 JetBrains 菜单、侧栏与底部工具窗口秩序，结合 ChatGPT 式中性浅深主题，形成安静、连续、可扫描的工程界面。品牌表达落在对象角色、精确对齐和少量主行动上，不采用营销式展示字体或巨型标题。

2026-10-03，用户确认本轮界面与透明珊瑚 A 图标“暂时定稿”，作为后续实施的暂定设计基线；这不是正式软件已实施、已验收或已发布的记录。根 DESIGN.md 是后续实现的唯一可变视觉权威；日期目录的同名文件是本轮冻结导出。正式应用尚未迁移，原型与新图标均不表示生产软件已更新。

**Key Characteristics:**

- 浅深主题共享层级与密度。
- 工程树、对象表、检查器保持一致的选中语言。
- 语义色区分对象类别、选择与结果，不铺满工作区。
- 原生系统字体服务中文任务与工程标识符。

交互、状态与任务契约见 [EXPERIENCE](docs/architecture/design/EXPERIENCE/README.md)，本文不重复功能规格。可独立阅读的部分（如 [Components](docs/architecture/design/components.md)）见 [设计索引](docs/architecture/design/README.md)。

## Colors

浅色采用纸白与浅灰，深色采用石墨面层；前置 YAML 中无前缀 token 为浅色，`dark-` 同名 token 为深色。运行时以 `data-theme` 成组切换，不混用两组。`colors.text-primary`、`colors.selection` 是跨规格稳定引用；深色消费方映射到对应 `dark-` token。

### Primary

- **单一交互钴蓝**：`primary`／`primary-text` 仅用于唯一主行动与键盘焦点；品牌珊瑚红严格保留在应用 Logo 图形本身，与工作区交互控件彻底解耦，避免与错误/警告色冲突。全站文档标签、底部工具条与侧栏子标签均不使用蓝色粗底条，改用无缝表面连通与中性选中面表达激活态。
- **单色选中面**：`selection`／`selection-text` 采用中性灰白面层标示侧栏、工程树与列表的选中项，保持 95% 工作区单色克制，不再大面积染蓝；`blue` 用于链接与焦点轮廓。

### Secondary

- **对象角色**：按对象类别指定，依据 ECUC 模块或元素种类：`blue` 为通信（Com、PduR、CanIf、CanTp、Can、CanSM、ComM、Nm；帧、PDU、信号），`gold` 为诊断（Dcm、Dem、FiM），`purple` 为应用（组件类型、原型、端口、接口、数据类型），`teal` 为其余 BSW 与系统模块（Os、EcuM、BswM、Rte、NvM 等）。包保持中性。颜色只用于树图标和角色标签，正文仍使用中性文字。
- **结果语义**：`success`、`warning`、`error` 分别配 `success-bg`、`warning-bg`、`error-bg`；用于提示、问题和差异行，不与对象色交换意义。

### Neutral

- **四级表面明暗色阶（4-Tier Contrast Hierarchy）**：
  - **L0 一体底壳（`shell`）**：顶栏、岛间外缘留白与无顶边线的底状态栏共用，构成连续环绕外框底座；
  - **L1 凹陷槽与侧栏浮岛（`well` / `surface`）**：`well` 用于文档标签底槽、底部工具条与左导航轨微凹面，`surface` 用于左侧合一独立圆角岛（包裹左导航轨与工程树，内部零接缝）、右侧辅助抽屉岛、表头与架构列底；
  - **L2 抬升主舞台（`canvas`）**：中央主工作区浮岛与激活文档标签共用，使激活标签自然打断 1px 槽底线并与下方内容区物理连通；
  - **L3 舞台内卡片与控件（`card` / `control` / `overlay`）**：架构模块卡、测试台子面板、摘要条及菜单/对话框浮层；`input` 保持内凹边界以区分文本输入区。
  - 深色主题下从 L0 (`#121316`) → L1 (`#16171b` / `#17181c`) → L2 (`#1f2127`) → L3 (`#252830`) 逐级变亮；浅色主题以冷灰 L0 (`#e4e7ec`) → 浅灰 L1 (`#ecedf1` / `#eff1f5`) 衬托纯白 L2 主舞台 (`#ffffff`) 与 L3 内层卡片 (`#f7f8fa`)。`hover` 为悬停反馈，`active` 为按下反馈。
- `text-primary` 表示任务主体，`text-secondary` 表示路径与说明，`text-muted` 表示弱元信息。`line` 用于分隔线以及按钮、面板、菜单和对话框的边界；`border-strong` 用于输入框、下拉框、复选框边界和滚动条滑块，两套主题下与所有背景的对比度都不低于 3:1（WCAG 1.4.11）。

**The Role Before Decoration Rule.** 对象色、选择色和状态色各司其职；同一种对象在树、表和检查器中保持同一角色，状态不能只靠颜色表达。

### Identity

身份资产与 UI 语义色分离。A 图形、浅深变体与资产规则见 [Identity](docs/architecture/design/identity.md)。

## Typography

**Body Font:** 宿主 UI 字体：Windows 上为 Segoe UI 与 Microsoft YaHei，其他平台为 `system-ui`，中文回退 PingFang SC、Noto Sans CJK SC 或 Source Han Sans SC，最终 sans-serif。
**Label/Mono Font:** UI 标签沿用正文字体；工程标识符及源码使用 Cascadia Code、Consolas、Courier New 与 monospace。
**Weights:** 只用 400 与 600，`strong` 为 600。`font-synthesis: weight` 让没有粗体的回退字体（如 Linux 上的文泉驿正黑）合成粗体，中文不会比相邻的拉丁字母更细；不合成斜体。需要强调时强调整个短语，不只加粗其中的拉丁字母。

### Hierarchy

- **Headline**：起始页标题，权重与紧缩字距见 token。
- **Title**：编辑区标题；对话框标题使用 18px 变体。
- **Section**：分区标题，对话框与帮助内的标题也用它；检查器对象名使用 15px。
- **Body**：默认控件与任务文字。
- **Compact / Hint**：树、表、字段说明；Hint 的行高用于连续说明。
- **Label**：角色标签、计数与状态元信息；11px 是最小字号。
- **Code**：等宽标识符；数值采用 tabular-nums，日志和预览可按阅读需要增加行高。

未设置全局固定行高，不捏造统一比例尺或展示字体 token；正文尺寸的稳定引用为 `typography.body.fontSize`。

**The Native Operate Type Rule.** 系统 UI 字体用于任务与控件，等宽字体用于标识符、数值和源码；不把工程界面改造成营销展示页。

## Layout

M1 基线采用**“左侧可折叠轻导航轨 + 中央宽阔主舞台 + 按需滑出右侧辅助抽屉”**的 Islands 工程布局，取消常驻右侧属性检查器，将核心编辑视觉重心 100% 收拢在中央主舞台。

- **固定壳层尺寸与一体环绕结构**：单层融合顶栏 40px（左：品牌与菜单 + 严格单行面包屑；中：4 段式阶段进度条 `配置 → 校验 → 生成 → 运行`；右：仅脏态平滑浮现的保存/差异预览胶囊、`Cmd/Ctrl+K` 紧凑命令框、「左工程树 / 底面板 / 右抽屉」三联布局开关与设置入口）；顶栏、岛间外缘留白与去掉顶边线的 24px 底状态栏构成完整 L0 底座；左侧导航轨（46px / 186px）与工程树收拢在单一无接缝 8px 圆角岛 `.left-sidebar-island` 内，工程树收起时平滑退化为紧凑导航圆角岛；底部可折叠工具面板折叠态 30px（最右侧常驻对称 `⌃ / ⌄` 开关）/ 展开态 196–230px；右侧辅助抽屉默认完全隐藏，按需滑出 320px 独立圆角岛。
- **3+1 档自适应主舞台宽度**：不再全站共用单一固定宽度上限，按视图信息密度与扫描习惯采用 3+1 档语义容器（token 定义在 `ui/src/shared/ui/base.css`，由 `Workspace.css` 统一提供）：
  - **Tier A — `.stage-fluid`（`--stage-width-fluid: 2240px`，内距 `clamp(16px, 1.5vw, 26px) clamp(20px, 2.2vw, 36px)`）**：架构全景、通信矩阵与位图、双栏交互测试台、源码查看器。1080p 与 2K @ 125%（2048px）下充分利用主舞台宽度，2560×1440 下保留均衡两侧呼吸边距，超宽带鱼屏封顶 2240px。
  - **Tier B — `.stage-wide`（`--stage-width-wide: 1680px`，内距 `20px clamp(20px, 2vw, 32px)`）**：诊断配置表、组件与 OS 调度、集成与交付。让 6–8 列工程表在 1080p / 2K 下零横向滚动展开，同时控制左右眼动扫视距离；内部路径输入表单保持 `--stage-width-form: 720px` 上限。
  - **Tier C — `.stage-reading`（`--stage-width-reading: 1040px`，内层单列表单 `--stage-width-form: 720px`）**：起始页与设置偏好项，防止宽屏下把单行输入框与开关行拉成过长横条。
  - **Tier D — `.stage-full`（`max-width: none`）**：标准底层模块参数树（ECUC 专家通道）左树右表工作区，长段字段说明文字限制在 `max-width: 72ch`。
- **架构全景容器查询与纵向弹性**：`.arch-stage` 声明 `container-type: inline-size; container-name: arch-stage` 与 `min-height: 100%`（配合外层 `.document-content { overflow: auto }` 保障 1080×720 / 1280×800 紧凑窗口平滑滚动、无裁切卡片）；`.arch-canvas-wrap` 采用 `flex: 1 1 auto; min-height: min-content; max-height: 1040px` 防超高分辨率屏幕纵向拉散且不裁切超长画布与连线，BSW Stack 四列比例为 `1.05fr 0.88fr 2.55fr 0.92fr`，并按容器宽度 + 视口高度三档（紧凑 `< 1360px` / 宽屏舒适 `≥ 1360px && h ≥ 840px` / 2K 舒展 `≥ 1800px && h ≥ 1040px`）自适应卡片密度与字号，宽屏展开左树或右抽屉时自动平滑降档。
- **对话框与间距**：面板内距引用 `spacing.panel`，控件间距引用 `spacing.gap`，编辑区和对话框内距引用各自 token。对话框宽度分三档且不超过 96vw：确认 480px，表单/向导 720px，Git Diff 保存预览与源码生成预览 960–1100px。
- **防折行与防越界硬约束**：
  - 所有状态角标（如 `1 错误`）、角色标签、按钮、顶栏面包屑段与进度条项强制 `white-space: nowrap; flex-shrink: 0;`；窄屏下面包屑仅对中间/当前活动段优雅省略（`text-overflow: ellipsis` + hover 完整提示），严禁折成两行。
  - 所有卡片、列表项、侧栏树节点、抽屉引用行与命令面板行的左侧长标识/标题容器必须设置 `min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;`（配合 `title` 查看全称），右侧徽章或操作区设置 `flex-shrink: 0` 并与容器右内边距保持明确间距，严禁任何元素越界或压住父容器圆角边框。
  - 活体架构图的通信服务层采用“启用主模块（`Com / Dcm / CanSM`）与 M2 规划模块（`ComM / CanNm`）”分行排布，确保每个模块卡片具备充足最小宽度；数据表格与自定义下拉触发器必须预留保底列宽（如字节序 `≥ 132px`、符号类型 `≥ 108px`、允许会话 `≥ 172px`），杜绝值文本被硬截断。

窗口最小为 1080×720；紧凑区间（1080–1250px）自动收起左导航轨至 46px 图标态，表格保留横向滚动容器。低于 1080px（仅浏览器评审）不再适配；这不是移动产品能力声明。

表头内距 7–9px 10px、表行 5–11px 10px。密度服务比较与定位，不把每条数据改成独立卡片。

## Elevation & Depth

**The Flat Workspace Rule.** 固定工作区依靠中性面层和细边界分区；阴影仅表达菜单、对话框与覆盖式侧面板的前后关系。

### Shadow Vocabulary

- **菜单浮层**（`0 8px 24px rgb(0 0 0 / 0.14)`）：临时菜单。
- **模态对话框**（`0 20px 70px rgb(0 0 0 / 0.25)`）：差异与设置；背景遮罩为 `rgb(0 0 0 / 0.28)`。

深色背景上阴影不可见，因此两套主题下菜单和对话框都在 `overlay` 底上另加 1px `line` 边框。

激活文档标签采用主舞台同色 `canvas` 直接覆盖底部 1px 槽线，与下方主舞台物理连通，不使用蓝色粗底条；底部工具栏与侧栏子标签同步采用中性表面／分段胶囊激活态。

### Motion

工作台动效采用克制工业基线（token 定义在 `ui/src/shared/ui/base.css`），全站禁止弹簧过冲（贝塞尔曲线 `y <= 1`）且单次过渡不超过 `180ms`：

- **时长与曲线**：`--motion-instant: 95ms`（浮层／弹窗退场、Tooltip 隐藏）、`--motion-overlay: 145ms`（下拉框、Popover、菜单轴向舒展入场）、`--motion-panel: 165ms`（左导航轨、工程树、右侧辅助抽屉、底部工具窗与内部折叠面板开合）、`--motion-reorder: 140ms`（标签页重排让位、对话框与通知卡片入场）、`--motion-view: 95ms`（子视图／设置分类切换原地微淡入，起始 `opacity: 0.45` 避免深色闪黑）；入场曲线 `--motion-ease-out: cubic-bezier(0.22, 1, 0.36, 1)`，退出曲线 `--motion-ease-exit: cubic-bezier(0.4, 0, 1, 1)`。
- **浮层统一接入**：所有新增下拉框、气泡（Popover）、菜单须使用 `SelectField` 或 Radix Content 并挂载 `autra-overlay-in / out`（含四向 `--overlay-shift-x / y`）与精确 `transform-origin`，禁止零动画裸浮层；对话框与命令面板通过 `useAnimatedDismiss` 受控播放 `data-state="closed"` 退场动画，执行跳转命令时 0ms 直通卸载防叠影。
- **折叠统一复用原语**：页面内部任何非虚拟化折叠区须复用 `<Disclosure>` 或 `<CollapsiblePanel>`（纯 CSS Grid `0fr → 1fr` + 单旋转箭头 + 收起态 `aria-hidden="true"` 与 `inert`），禁止裸写 `{open && ...}` 硬切、禁止原生 `<details>` 与两枚箭头图标硬换、禁止依赖 WebKitGTK 未支持的 `::details-content`；虚拟滚动工程树保持平铺定位，采用单一旋转箭头与手动展开时的轻量子节点淡入，滚轮滚动 0 动画。
- **禁止局部嵌套 `Tooltip.Provider`**：所有提示统一使用 `<Tooltip>` 共享根级 `<TooltipProvider delayDuration={450} skipDelayDuration={300}>`（单测孤立渲染时自动回退本地 Provider），严禁在业务组件内自行新建 `Tooltip.Provider`。
- **零延迟与无折行护栏**：拖拽面板分割线（`.panel-resizing`）期间强制关闭面板过渡，确保 1:1 跟手；高频编辑微交互（表格筛选、行内输入、`focus-visible` 焦点环、位图点击、ECU 实时报文追加）保持 `0ms` 即时响应；导航轨展开／收起保持图标水平坐标零跳变；工程树与辅助抽屉采用外层裁切 + 内层定宽避免过渡期文字折行（`<= 1280px` 覆层抽屉走 GPU `translateX`）；工作区文档标签栏支持 Pointer Events 水平拖拽重排（`6px` 阈值、边缘自动滚屏）、滚轮横向平移、隐藏原生滚动条与 18px 边缘渐隐遮罩。
- **双轨减少动态效果强制兼容**：所有新增动效必须引用 `--motion-*` CSS 变量并同步覆盖 `@media (prefers-reduced-motion: reduce)` 与 `:root[data-reduced-motion='true']`，确保系统设置与应用设置同步零延时降级。

## Shapes

输入和按钮采用轻微圆角，标签与复选框更紧凑，菜单与对话框采用各自容器圆角；值以 `rounded` 为准。结构标签页保持直角，工作区用 1px 中性边界衔接。图标使用内联描边 SVG、1.6 描边、圆端点，工具轨 19px，工具栏和按钮 16px，行内（树、标签关闭、字段）14px；窗口标题栏按钮遵循平台字形。不以字符字形冒充图标。应用身份图标独立遵循其 SVG 几何，不套用控件圆角。

## Components

按钮、标签、容器、输入、导航以及配置编辑器（树、表格、检查器）的规则见 [Components](docs/architecture/design/components.md)，只使用上文的 token。

## Do's and Don'ts

### Do:

- **Do** 使用同一套主题角色映射，深色模式同时替换背景、文字、边界、选择和状态色。
- **Do** 全站下拉选择统一基于仓库已有的 `radix-ui`（Radix Select）按自有 token 封装自定义浮层，保持浅/深主题、圆角、悬停与键盘焦点完全一致。
- **Do** 对所有长标识符容器加 `min-width: 0` 与省略号截断，对右侧角标加 `flex-shrink: 0; white-space: nowrap`，防止任何越界或压边框。
- **Do** 使用正文、紧凑文字与等宽文字的既定层级，并保留可见键盘焦点；以对象标签、图标和文字共同表达语义，保持主行动稀少且上下文明确。

### Don't:

- **Don't** 在任何页面、表格行内编辑或对话框中使用浏览器原生 `<select>` 弹出系统默认下拉框。
- **Don't** 将 logo 珊瑚品牌色铺到主按钮或工作区装饰中，也不与状态色混用。
- **Don't** 在面板或状态容器上使用暗底彩色渐变、发光描边、毛玻璃重叠或营销展示字体。
- **Don't** 进行套娃卡片嵌套（岛内再套圆角大框与虚线子卡），也不要为正常/就绪状态堆砌彩色小药丸标签——正常即沉默，颜色只属于异常、已修改和唯一焦点。
- **Don't** 在正常界面中输出“无需 XXX”“仅作用于…”等负向自证、重构对比或教学口水文案；只安静呈现客观事实、数据与状态。
