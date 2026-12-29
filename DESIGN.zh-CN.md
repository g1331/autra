---
name: Autra
description: 精密车控工作台视觉基线（默认「现代」VS Code Modern＋跟随系统、5 套内置深浅主题、锁定工程语义色、自定义强调色与 JSON v1 契约）
colors:
  shell: '#f8f8f8'
  well: '#f8f8f8'
  surface: '#f8f8f8'
  canvas: '#ffffff'
  raised: '#f8f8f8'
  card: '#f8f8f8'
  overlay: '#f8f8f8'
  quick-input: '#f8f8f8'
  welcome-tile: '#f3f3f3'
  control: '#ffffff'
  input: '#ffffff'
  hover: '#f2f2f2'
  active: '#e8e8e8'
  line: '#e5e5e5'
  grid: '#f3f3f3'
  widget-line: '#e5e5e5'
  input-line: '#cecece'
  border-control: '#707070'
  border-strong: '#707070'
  text-primary: '#3b3b3b'
  text-secondary: '#616161'
  text-muted: '#616161'
  description: '#3b3b3b'
  placeholder: '#767676'
  primary: '#005fb8'
  primary-hover: '#0258a8'
  primary-active: '#004f99'
  primary-text: '#ffffff'
  accent-fg: '#005fb8'
  button-secondary: '#e5e5e5'
  button-secondary-hover: '#cccccc'
  selection: '#e8e8e8'
  selection-text: '#000000'
  selection-inactive: '#e4e6f1'
  focus-base: '#005fb8'
  focus: '#005fb8'
  danger: '#a71f48'
  danger-text: '#ffffff'
  direction-rx-fg: '#164ca9'
  direction-rx-bg: '#e3eaf5'
  direction-tx-fg: '#005d59'
  direction-tx-bg: '#e0eceb'
  info-fg: '#164ca9'
  info-bg: '#e3eaf5'
  data-teal-fg: '#005d59'
  data-teal-bg: '#e0eceb'
  success: '#12633f'
  success-bg: '#e3ece8'
  warning: '#855000'
  warning-bg: '#f0eae0'
  error: '#a71f48'
  error-bg: '#f4e4e9'
  conflict-fg: '#a71f48'
  conflict-fill: '#eddadf'
  signal-wheat: '#815300'
  signal-lavender: '#634397'
  signal-terracotta: '#80442b'
  signal-slate: '#48596a'
  dark-shell: '#181818'
  dark-well: '#181818'
  dark-surface: '#181818'
  dark-canvas: '#1f1f1f'
  dark-raised: '#202020'
  dark-card: '#202020'
  dark-overlay: '#202020'
  dark-quick-input: '#222222'
  dark-welcome-tile: '#2b2b2b'
  dark-control: '#313131'
  dark-input: '#313131'
  dark-hover: '#2a2d2e'
  dark-active: '#04395e'
  dark-line: '#2b2b2b'
  dark-grid: '#242424'
  dark-widget-line: '#313131'
  dark-input-line: '#3c3c3c'
  dark-border-control: '#868686'
  dark-border-strong: '#868686'
  dark-text-primary: '#cccccc'
  dark-text-secondary: '#a6a6a6'
  dark-text-muted: '#a6a6a6'
  dark-description: '#9d9d9d'
  dark-placeholder: '#989898'
  dark-primary: '#0078d4'
  dark-primary-hover: '#026ec1'
  dark-primary-active: '#005fa9'
  dark-primary-text: '#ffffff'
  dark-accent-fg: '#4daafc'
  dark-button-secondary: '#00000000'
  dark-button-secondary-hover: '#2b2b2b'
  dark-selection: '#04395e'
  dark-selection-text: '#ffffff'
  dark-selection-inactive: '#37373d'
  dark-focus-base: '#0078d4'
  dark-focus: '#2488db'
  dark-danger: '#ffadbc'
  dark-danger-text: '#2e0b16'
  dark-direction-rx-fg: '#8cb6ff'
  dark-direction-rx-bg: '#2c313a'
  dark-direction-tx-fg: '#70ddda'
  dark-direction-tx-bg: '#293635'
  dark-info-fg: '#8cb6ff'
  dark-info-bg: '#2c313a'
  dark-data-teal-fg: '#70ddda'
  dark-data-teal-bg: '#293635'
  dark-success: '#96dfaf'
  dark-success-bg: '#2d3630'
  dark-warning: '#ffd080'
  dark-warning-bg: '#3a342b'
  dark-error: '#ffadbc'
  dark-error-bg: '#3a3032'
  dark-conflict-fg: '#ffadbc'
  dark-conflict-fill: '#382d2f'
  dark-signal-wheat: '#f1ca7e'
  dark-signal-lavender: '#ceb7ff'
  dark-signal-terracotta: '#edb996'
  dark-signal-slate: '#b8c7d5'
typography:
  page:
    fontFamily: &ui "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, sans-serif"
    fontSize: '22px'
    lineHeight: '30px'
    fontWeight: 600
    letterSpacing: '-0.025em'
  title:
    fontFamily: *ui
    fontSize: '20px'
    lineHeight: '28px'
    fontWeight: 600
    letterSpacing: '-0.015em'
  section:
    fontFamily: *ui
    fontSize: '14px'
    lineHeight: '20px'
    fontWeight: 600
  body:
    fontFamily: *ui
    fontSize: '13px'
    lineHeight: '20px'
    fontWeight: 400
  compact:
    fontFamily: *ui
    fontSize: '12px'
    lineHeight: '16px'
    fontWeight: 400
  micro:
    fontFamily: *ui
    fontSize: '11px'
    lineHeight: '14px'
    fontWeight: 400
  code:
    fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, 'Courier New', monospace"
    fontSize: '12px'
    lineHeight: '16px'
    fontWeight: 400
rounded:
  data: '0px'
  control: '4px'
  overlay: '8px'
  round: '50%'
spacing:
  xs: '4px'
  sm: '8px'
  md: '12px'
  lg: '16px'
  xl: '20px'
  section: '24px'
  wide: '32px'
components:
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.primary-text}'
    rounded: '{rounded.control}'
    height: '24px / 28px / 32px'
  button-secondary:
    backgroundColor: '{colors.button-secondary}'
    textColor: '{colors.text-primary}'
    borderColor: '{colors.border-control}'
    rounded: '{rounded.control}'
  button-ghost:
    textColor: '{colors.text-primary}'
    rounded: '{rounded.control}'
  button-danger:
    backgroundColor: '{colors.danger}'
    textColor: '{colors.danger-text}'
    rounded: '{rounded.control}'
  select:
    backgroundColor: '{colors.input}'
    textColor: '{colors.text-primary}'
    rounded: '{rounded.control}'
  dialog:
    backgroundColor: '{colors.overlay}'
    textColor: '{colors.text-primary}'
    rounded: '{rounded.overlay}'
---

# Design System: Autra · 默认「现代」与多主题语义基线

统一精密车控工程工作台视觉与交互规范（[设计索引](docs/architecture/design/README.md)、[Components](docs/architecture/design/components.md)、[Identity](docs/architecture/design/identity.md)、[共享原语索引](ui/src/shared/ui/INDEX.md)）。全部权威语义 Token 定义于 [base.css](ui/src/shared/ui/base.css)，业务 CSS 严禁复制裸色值。

## 默认主题、五套内置预设与锁定工程色

工作台默认启用**现代（`modern`，对齐官方 VS Code Dark Modern / Light Modern）＋跟随系统（`system`）**，同时完整保留雾港（`harbor`）、岩蓝（`slate`）、素银（`mono`）、石墨珊瑚（`coral`）四套预设的独立 ID、深浅双色与自定义覆盖，并通过独立存储键 `autra.appearance.v2`（保留旧 `autra.appearance.v1` 原文供回退）实现可逆迁移。所有预设共享同一套布局、字号、间距、圆角与共享原语，仅通过 `:root` / `:root[data-theme='dark']` 及 `:root[data-theme-preset='harbor' | 'slate' | 'mono' | 'coral']` 覆写语义色槽，切换时不重新挂载页面、不丢失选中/焦点/滚动状态、不触碰工程文件与撤销栈。

全部 10 套（5 预设 × 深/浅）共 780 组同口径对比度组合及 Modern 394 组专项配对均满足未舍入 WCAG 2.2 AA 红线（普通文本、强调文字、按钮 3 态与工程色 ≥ `4.5:1`，必要控件边界与焦点 ≥ `3:1`）。`modern` 将实心按钮底（`--primary`）与链接/强调字/文字图标（`--accent-fg`）拆槽，并提供独立次按钮底（`--button-secondary` / `--button-secondary-hover`）、基础焦点（`--focus-base`）与 18 槽官方源码语法色（`--code-*`）；旧四套预设 `--accent-fg` 沿用原 `--primary`，保持零漂移：

| 预设 | 外壳 / 凹面 | 画布 / 浮层 | 正文 / 辅文 | 分隔 / 控件边界 | 主动作 / 字色 / 强调字 | 选中底 / 通用焦点 |
| --- | --- | --- | --- | --- | --- | --- |
| 现代深（默认，`modern`） | `#181818` / `#181818` | `#1F1F1F` / `#202020` | `#CCCCCC` / `#A6A6A6` | `#2B2B2B` / `#868686` | `#0078D4` / `#FFFFFF` / `#4DAAFC` | `#04395E` / `#2488DB` |
| 现代浅（默认，`modern`） | `#F8F8F8` / `#F8F8F8` | `#FFFFFF` / `#F8F8F8` | `#3B3B3B` / `#616161` | `#E5E5E5` / `#707070` | `#005FB8` / `#FFFFFF` / `#005FB8` | `#E8E8E8` / `#005FB8` |
| 雾港深 (`harbor`) | `#191F2B` / `#1E2532` | `#242B39` / `#2C3545` | `#E5EBF5` / `#B2BFD3` | `#3B475B` / `#8999B1` | `#F6C879` / `#262014` / `#F6C879` | `#313F54` / `#9CD8FF` |
| 雾港浅 (`harbor`) | `#E7ECF3` / `#F1F5FA` | `#FDFEFF` / `#E9EFF7` | `#182538` / `#48596E` | `#CFD8E5` / `#65758B` | `#895407` / `#FFFFFF` / `#895407` | `#DEEBFB` / `#195BB5` |
| 岩蓝深 (`slate`) | `#191B20` / `#20232A` | `#282C34` / `#303640` | `#E6EAF0` / `#B7C0CE` | `#414956` / `#949FAF` | `#82BDFF` / `#112235` / `#82BDFF` | `#2D4157` / `#C1ADFF` |
| 岩蓝浅 (`slate`) | `#E2E8F0` / `#EBF0F6` | `#F7F9FD` / `#E6EDF6` | `#182235` / `#46566C` | `#CBD4E1` / `#607188` | `#1559BB` / `#FFFFFF` / `#1559BB` | `#DFEAFE` / `#6B35B1` |
| 素银深 (`mono`) | `#101010` / `#181818` | `#202020` / `#2A2A2A` | `#F4F4F4` / `#BCBDBE` | `#3D3D3D` / `#929292` | `#EAEAEA` / `#191919` / `#EAEAEA` | `#373737` / `#ABD3FF` |
| 素银浅 (`mono`) | `#EBEBEB` / `#F6F6F6` | `#FFFFFF` / `#EEEEEE` | `#181818` / `#525252` | `#DADADA` / `#707070` | `#252525` / `#FFFFFF` / `#252525` | `#E5E5E5` / `#245FAC` |
| 石墨珊瑚深 (`coral`) | `#151616` / `#1B1C1C` | `#222323` / `#2C2D2D` | `#F5F2EA` / `#B9B9B4` | `#414443` / `#969B98` | `#FF896E` / `#29160E` / `#FF896E` | `#45332E` / `#FFD684` |
| 石墨珊瑚浅 (`coral`) | `#E6E3DB` / `#F1EEE7` | `#FCFBF6` / `#EAE7DE` | `#222321` / `#535750` | `#D3D0C6` / `#6E726B` | `#AE3821` / `#FFFFFF` / `#AE3821` | `#F8E3D8` / `#5F3AB5` |

**锁定工程语义色（全主题固定，禁止预设、自定义或 JSON 覆写）**：

| 模式 | Rx 蓝 / Tx 青 | 冲突 / 通过 / 警告 | 信号四色（麦黄 / 淡紫 / 陶褐 / 灰蓝） |
| --- | --- | --- | --- |
| 深色 | `#8CB6FF` / `#70DDDA` | `#FFADBC` / `#96DFAF` / `#FFD080` | `#F1CA7E` / `#CEB7FF` / `#EDB996` / `#B8C7D5` |
| 浅色 | `#164CA9` / `#005D59` | `#A71F48` / `#12633F` / `#855000` | `#815300` / `#634397` / `#80442B` / `#48596A` |

- **颜色混合边界**：所有 10% 信号底、12% 语义底、14% 故障斜纹、30% 色标填充仅在 `ui/src/shared/ui/base.css` 集中按 sRGB 预混；其余所有业务样式严禁使用裸 hex/rgb/hsl 或 `color-mix()`。

## 设置 → 外观、自定义强调色与 JSON v1

- **入口与持久化**：外观设置位于「设置 → 外观」（主顶栏不保留评审比色器），支持明暗模式（跟随系统 / 深色 / 浅色）、五张内置主题微缩预览卡（3+2 网格，窄屏 2 列，键盘 `Tab / Enter / Space` 可达）与本机用户偏好启动前预涂（独立存储键 `autra.appearance.v2`，保留 `autra.appearance.v1` 原文；绝不写入 `.autra` 工程目录；本机存储不可用时行内提示仅本次生效）。首次从未自定义旧版雾港升级时弹出一次性非模态提示「默认配色已更新」并支持一键「切回雾港」。
- **自定义主强调色**：按预设与深浅模式独立保存，提供 7 个快捷色点、选色器、`#RRGGBB` 输入框与「用原色」重置；`modern` 独立派生实心按钮字色、强调文字（`--accent-fg` ≥ `4.5:1`）与焦点环（`--focus` / `--focus-base` ≥ `3:1`），悬停/按下向远离按钮文字的端点混入 `8% / 16%`，旧四套沿用既有推导；实时展示主按钮文字、强调文字与键盘焦点实际对比度读数及锁定工程色预览。
- **恢复默认与撤销重置**：一键回到「现代 ＋ 跟随系统」并清空自定义覆盖，同时提供即时「撤销重置」恢复先前外观快照。
- **受控 JSON v1 导入/导出**：UTF-8 单文件 `.json`（`≤ 4096` 字节），根对象仅允许 4 个必需键（不泄漏本机 `presetSource`）：

```json
{"version":1,"base":"modern","dark":{"accent":"#0078D4","canvas":"#1F1F1F"},"light":{}}
```

  - `base` 仅限 `modern | harbor | slate | mono | coral`；`dark` / `light` 仅允许可选 `accent` 与 `canvas`（6 位 `#RRGGBB`），严格拒绝原型链键、额外字段、透明度/CSS/URL/脚本、布局字段、工程色覆写与任何低对比度深浅组合（导入绝不静默改色）。
  - 导入先在内存解析并校验深浅双模式，展示目标预设与色值预览，点击「应用导入」后仅替换目标预设的深浅覆盖（保留明暗模式与其他预设）；导出仅包含当前预设与有效覆盖，支持同版本无损往返。

## 五条工艺原则

1. **连续工作面**：外壳、凹面、画布、浮层靠明度与 `16 / 24 px` 留白分组；并列读数只留 `1 px` 发丝分隔线；去掉套娃卡片框与粗左色条，仅遮挡下层内容的浮层允许投影。
2. **工程读数对齐**：中文与名称可换行；ID、位偏移、时间戳与十六进制字节统一等宽字体，强制启用 `font-variant-numeric: tabular-nums` 且关闭编程连字（`font-variant-ligatures: none`）。
3. **动作跟随对象**：当前可交互界面最多一个高强调实色动作（主行动或高强调危险确认），纯浏览视图允许零个；次级切换与筛选使用次级或幽灵按钮。
4. **全帧与局部位尺联动**：通信矩阵以 8 列展示 64 B 总览、行基址与列偏移分离、选中字节 `b7..b0` 对齐绝对位号，冲突叠加玫红斜纹、叹号与位段。
5. **读数可追到记录**：虚拟 ECU 测试台优先给出帧 ID、时间与相对参考帧差值 `±Δt`，当前实线与参考虚线与报文记录一致，无采样区间留空不插值。

## 排版、几何刻度与 3+1 主舞台宽度

- **排版刻度**：`11/14 px`（状态栏、位号、短元数据）、`12/16 px`（密集表格与代码，保底 `240 px` 纯数据区完整显示 10 行）、`13/20 px`（正文）、`14/20 px`（小节）、`20/28 px` 或 `22/30 px`（页标题）；字重限定 `400 / 500 / 600`（启用 `font-synthesis: weight`）。
- **几何刻度**：圆角严格收敛 `0 / 4 / 8 px`（数据面 / 控件 / 浮层，`50%` 仅用于状态点与真实圆形）；间距刻度 `0 / 4 / 8 / 12 / 16 / 20 / 24 / 32 px`；新控件高度 `24 / 28 / 32 px`（`sm / md / lg`），最小命中区 `≥ 24 × 24 px`，描边图标 `16 px`（线宽 `1.6`）。
- **3+1 档自适应主舞台宽度**（定义于 `ui/src/shared/ui/base.css`）：
  - `.stage-fluid`（`--stage-width-fluid: 2240px`）：架构全景、通信矩阵与位图、诊断表、组件/OS 调度、测试台、源码查看器；
  - `.stage-wide`（`--stage-width-wide: 1680px`，内层表单 `--stage-width-form: 720px`）：集成总览与源码交付；
  - `.stage-reading`（`--stage-width-reading: 1040px`，表单 `720px`）：欢迎页与设置；
  - `.stage-full`（`max-width: none`）：ECUC 专家树表区（长说明限 `max-width: 72ch`）。

## 共享原语索引与防漂移门禁

- **Direction A 语义令牌**：从 [base.css](ui/src/shared/ui/base.css) 按用途取值。实心主操作、链接/文字强调、选中态和键盘焦点分别使用 `--primary`、`--accent-fg`、`--selection` 和 `--focus`（基础表面可用 `--focus-base`）。通信矩阵与测试台共用 `--direction-rx-*` 和 `--direction-tx-*`，工程色随明暗模式切换，不随自定义强调色改变。
- **工作台布局**：顶栏高 40 px，标签栏最小高度 35 px，底部工具与状态栏合并停靠，高 30 px。宽屏下项目树按上下文记忆选择，领域视图默认收起，配置视图默认显示对象树，源码视图默认显示文件树。
- **冻结的共享 API**：Wave 3 沿用 `shared/ui` 的七个原语 `Button`、`PageHeader`、`Section`、`Card`、`Badge`、`Banner` 和 `FilterBar`。新增界面直接复用这些原语。
- **单一短索引**：[ui/src/shared/ui/INDEX.md](ui/src/shared/ui/INDEX.md)（严格 `< 60` 行）与 [ui/src/shared/ui/index.ts](ui/src/shared/ui/index.ts) 实际 TS 导出同步，由 `tsc` 消费测试校验，不维护独立 JSON 生成器。核心按钮原语 `<Button>` 为纯 `<button>` 实现，支持 `primary / secondary / ghost / danger`、`sm / md / lg`、默认 `type="button"`、`icon`、`busy`（`opacity: 0` 保宽且保留可访问名称、`--motion-spin` 转圈）、`disabledReason`（`aria-describedby` + 可聚焦提示）与 `ref` 透传。
- **永久零遗留门禁（0 / 0）**：`LEGACY_UI_PRIMITIVE_ALLOWLIST.length` 和 `LEGACY_CSS_STRICT_ALLOWLIST.size` 必须始终为 0。由 `eslint-guardrails.test.mjs` 和 `css-tokens.test.mjs` 分别锁定，禁止新增页面豁免。
  1. 单一 CSS AST 门禁（`ui/tests/css-tokens.test.mjs`）：校验全部 `var()` 供给、10 套内置主题块对称子集、分主题（浅/深及各预设有效图）别名无环、禁止业务层重定义全局 Token 与文字/图标直接绑定 `--primary`；严格规则默认覆盖全部 `ui/src/**/*.css`（含新文件），拦截裸色、`color-mix()`、越界圆角（含逻辑圆角与变量解析）、越界字号（含 `font` 简写、百分比与变量解析）及 `disable` 注释；
  2. 单一 ESLint 配置（`ui/eslint.config.mjs`）：全局覆盖全部 `ui/src/**/*.{ts,tsx}`（含 `src/main.tsx`）禁裸 `<select>`；严格规则默认覆盖全部 `ui/src/**/*.{ts,tsx}`（`Button.tsx` 仅豁免自身 `<button>`），禁止裸 `<button>`、仿按钮 `role="button"`、视觉内联 `style={{...}}`（含静态对象展开、引号键与未登记 CSS 变量，仅允许白名单布局变量）及禁用门禁注释；
  3. 渲染门禁（`npm --prefix ui run ui:review`）：在真实 Chromium 中校验溢出、视口裁剪、按钮重叠、禁用原因和常驻单行文案。Wave 3 基线覆盖 102/102 个截图场景的硬断言，另验收 3 条核心 E2E 流程。

## Motion

全站禁止弹簧过冲（`y <= 1`）且单次过渡 `<= 180ms`（token 定义于 `ui/src/shared/ui/base.css`）：

- **时长与曲线**：`--motion-instant: 95ms`、`--motion-control: 120ms`、`--motion-overlay: 145ms`、`--motion-panel: 165ms`、`--motion-reorder: 140ms`、`--motion-view: 95ms`（起始 `opacity: 0.45`）；入场 `--motion-ease-out: cubic-bezier(0.22, 1, 0.36, 1)`，退出 `--motion-ease-exit: cubic-bezier(0.4, 0, 1, 1)`。
- **双轨降级**：所有新增动效必须引用 `--motion-*` 并同步兼容 `@media (prefers-reduced-motion: reduce)` 与 `:root[data-reduced-motion='true']` 零延时降级；拖拽分割线（`.panel-resizing`）、行内编辑与滚轮滚动保持 `0ms`。

## UI Redlines

- **禁止原生 `<select>`**：全站下拉统一使用基于 `radix-ui` 的 `SelectField`（配 `autra-overlay-in/out` 与 `transform-origin`），禁止零动画裸浮层。
- **折叠与提示原语**：非虚拟化折叠区复用 `<Disclosure>` / `<CollapsiblePanel>`（CSS Grid `0fr → 1fr` + 单旋转箭头 + `aria-hidden` + `inert`），禁止 `{open && ...}` 硬切、原生 `<details>` 与 `::details-content`；所有 `<Tooltip>` 共享根级 `<TooltipProvider>`，禁止局部新建 `Tooltip.Provider`。
- **防折行与防越界**：所有角标、按钮、面包屑与进度条项强制 `white-space: nowrap; flex-shrink: 0`；截断的面包屑段与单行长标识符左容器加 `min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap` 并通过 `title`/tooltip 展示完整文本（表格列保底：字节序 `≥ 132px`、符号类型 `≥ 108px`、允许会话 `≥ 172px`）。
- **视觉克制**：禁止暗底彩色渐变、发光描边、毛玻璃、套娃圆角卡片、装饰性 `3 px` 左色条与“正常/就绪”彩色药丸；不在正常界面输出负向自证或教学口水文案。
- **极简文案与反说教红线**：
  - 控件、结构与数值自解释优先，禁止复述标题的常驻副标题与说明书式段落；
  - 严禁向用户界面泄漏许可证、仓管、路线图或内部实现黑话；
  - 常驻说明须满足 `<= 1` 句、`<= 28` 中文码点 / `<= 110` 英文码点且单行无裁剪（标注 `data-copy-role="standing"`），补充细节收纳至键盘可聚焦的 `?` 提示或 `<Disclosure>`；
  - 删除、解绑、重置与外部冲突等风险确认保留完整对象、数量、范围与后果，不得隐藏。
