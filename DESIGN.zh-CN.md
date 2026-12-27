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

统一工程工作台视觉规范（[设计索引](docs/architecture/design/README.md)、[Components](docs/architecture/design/components.md)、[Identity](docs/architecture/design/identity.md)）。

## Colors & 4-Tier Surface Hierarchy

浅/深主题通过 `data-theme` 成组切换（前置 YAML 无前缀为浅色，`dark-` 为深色）：

- **Primary / Selection**：`primary` 钴蓝仅用于唯一主行动与键盘焦点（品牌珊瑚红仅保留在 Logo，不铺入控件）；`selection` 中性灰面层标示树与列表选中，激活标签与主舞台共用 `canvas` 无缝连通（禁止蓝色粗底条）。
- **对象与结果语义**：`blue` 通信（Com/PduR/CanIf/CanTp/Can/CanSM/ComM/Nm、帧/PDU/信号）、`gold` 诊断（Dcm/Dem/FiM）、`purple` 应用（组件/端口/接口/类型）、`teal` 其余 BSW/系统（Os/EcuM/BswM/Rte/NvM 等）；`success`/`warning`/`error` 配各自 `-bg`，不与对象色混用。
- **四级表面明暗色阶**：
  - **L0 (`shell`)**：顶栏、岛间外缘留白与无顶边线 24px 底状态栏；
  - **L1 (`well` / `surface`)**：`well` 为标签底槽/底部工具条/左导航轨微凹面，`surface` 为左合一圆角岛、右侧辅助抽屉岛、表头与架构列底；
  - **L2 (`canvas`)**：中央主工作区浮岛与激活文档标签；
  - **L3 (`card` / `control` / `overlay`)**：模块卡、测试台子面板与浮层（`overlay` 另加 `1px line` 边框），`input` 保持内凹边界；`border-strong` 在两套主题对比度 `>= 3:1`（WCAG 1.4.11）。

## Typography & Shapes

- **字体与字重**：UI 使用系统无衬线栈（Segoe UI / Microsoft YaHei / system-ui / PingFang SC / Noto Sans CJK SC），标识符与数值使用等宽字体（`tabular-nums`）；仅用字重 `400` 与 `600`（启用 `font-synthesis: weight`，不合成斜体）。层级：`headline (24px)`、`title (19px，对话框 18px)`、`section (14px，检查器对象名 15px)`、`body (13px)`、`compact/hint (12px)`、`label (11px 最小)`、`code (12px)`。
- **形状与图标**：圆角取 `rounded`；描边 SVG 1.6 线宽圆端点（工具轨 19px、按钮/工具栏 16px、行内 14px），不用字符冒充图标。

## Layout & 3+1 Stage Widths

- **外壳尺寸**：单层融合顶栏 `40px`（左品牌/菜单/单行面包屑，中 4 段进度条 `配置→校验→生成→运行`，右脏态胶囊、`Cmd/Ctrl+K`、三联开关与设置）；左导航轨 `46px ↔ 186px` 与工程树收拢于 `.left-sidebar-island`；底面板折叠 `30px` / 展开 `196–230px`；右抽屉默认隐藏、按需滑出 `320px`。最小窗口 `1080×720`（`1080–1250px` 自动收起左轨至 `46px`）；表头内距 `7–9px 10px`、表行 `5–11px 10px`。
- **3+1 档自适应主舞台宽度**（定义于 `ui/src/shared/ui/base.css`）：
  - `.stage-fluid`（`--stage-width-fluid: 2240px`，内距 `clamp(16px, 1.5vw, 26px) clamp(20px, 2.2vw, 36px)`）：架构全景、通信矩阵与位图、诊断表、组件/OS 调度、双栏测试台、源码查看器；
  - `.stage-wide`（`--stage-width-wide: 1680px`，内距 `20px clamp(20px, 2vw, 32px)`）：集成总览、集成交付（内层表单 `--stage-width-form: 720px`）；
  - `.stage-reading`（`--stage-width-reading: 1040px`，表单 `720px`）：起始页与设置；
  - `.stage-full`（`max-width: none`）：ECUC 专家树表区（长说明限 `max-width: 72ch`）。
- **架构全景容器查询**：`.arch-stage` 声明 `container-type: inline-size; container-name: arch-stage` 与 `min-height: 100%`（配合 `.document-content { overflow: auto }`）；`.arch-canvas-wrap` 限制 `max-height: 1040px`，BSW 四列比例 `1.05fr 0.88fr 2.55fr 0.92fr`，按 `< 1360px` / `≥ 1360px && h ≥ 840px` / `≥ 1800px && h ≥ 1040px` 自适应密度；对话框宽度分 `480px` / `720px` / `960–1100px`（`<= 96vw`）。

## Motion

全站禁止弹簧过冲（`y <= 1`）且单次过渡 `<= 180ms`（token 定义于 `ui/src/shared/ui/base.css`）：

- **时长与曲线**：`--motion-instant: 95ms`、`--motion-overlay: 145ms`、`--motion-panel: 165ms`、`--motion-reorder: 140ms`、`--motion-view: 95ms`（起始 `opacity: 0.45`）；入场 `--motion-ease-out: cubic-bezier(0.22, 1, 0.36, 1)`，退出 `--motion-ease-exit: cubic-bezier(0.4, 0, 1, 1)`。
- **双轨降级**：所有新增动效必须引用 `--motion-*` 并同步兼容 `@media (prefers-reduced-motion: reduce)` 与 `:root[data-reduced-motion='true']` 零延时降级；拖拽分割线（`.panel-resizing`）、行内编辑与滚轮滚动保持 `0ms`。

## UI Redlines

- **禁止原生 `<select>`**：全站下拉统一使用基于 `radix-ui` 的 `SelectField`（配 `autra-overlay-in/out` 与 `transform-origin`），禁止零动画裸浮层。
- **折叠与提示原语**：非虚拟化折叠区复用 `<Disclosure>` / `<CollapsiblePanel>`（CSS Grid `0fr → 1fr` + 单旋转箭头 + `aria-hidden` + `inert`），禁止 `{open && ...}` 硬切、原生 `<details>` 与 `::details-content`；所有 `<Tooltip>` 共享根级 `<TooltipProvider>`，禁止局部新建 `Tooltip.Provider`。
- **防折行与防越界**：所有角标、按钮、面包屑与进度条项强制 `white-space: nowrap; flex-shrink: 0`；截断的面包屑段与单行长标识符左容器加 `min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap` 并通过 `title`/tooltip 展示完整文本（表格列保底：字节序 `≥ 132px`、符号类型 `≥ 108px`、允许会话 `≥ 172px`）。
- **视觉克制**：禁止暗底彩色渐变、发光描边、毛玻璃、套娃圆角卡片与“正常/就绪”彩色药丸；不在正常界面输出负向自证或教学口水文案。
- **极简文案与反说教红线**：
  - **控件、结构与数值自解释优先**：禁止放置纯复述标题的常驻副标题，禁止在卡片或表单中常驻展开多行说明书式描述段落；
  - **零内部策略与维护者黑话泄漏**：终端用户界面（含可见的共享消息与运行状态行）严禁出现许可证/仓管/路线图/实现黑话（如 `Apache-2.0`、`SPDX`、`工程仓`、`协议栈核`、`闭源商业`、`主机胶水`、`接缝 / seam`、`M5 实物板卡` 等）；
  - **常驻说明硬上限**：确需常驻的说明文案必须满足 `<= 1` 句（禁用分号拆多句）、`<= 28` 中文码点 / `<= 110` 英文码点，且在 `1080×720` 与 `1440×900` 视口下最多渲染 `1` 行（标注 `data-copy-role="standing"`，禁止 `text-overflow: ellipsis` 或小于 `11px` 字号作弊）；补充细节统一收纳至键盘可聚焦的 `?` 提示（悬停 / Tab 聚焦 / `Esc` 关闭）或 `<Disclosure>` 分组折叠区；
  - **风险确认不隐藏**：删除、解绑、重置持久数据、外部修改冲突与工程替换等确认弹窗必须直白保留目标对象、数量、覆盖/保留范围、可撤销性与失败后果，不得收入 `?`。
