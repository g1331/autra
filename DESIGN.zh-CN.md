---
name: Autra
description: 方向 A「石墨珊瑚」精密车控工作台视觉基线（深色石墨／浅色暖纸双主题、语义 Token 与原语契约）
colors:
  shell: '#e6e3db'
  well: '#f1eee7'
  surface: '#f1eee7'
  canvas: '#fcfbf6'
  raised: '#eae7de'
  card: '#eae7de'
  overlay: '#eae7de'
  control: '#fcfbf6'
  input: '#fcfbf6'
  hover: '#e5e1d7'
  active: '#dbd6ca'
  line: '#d3d0c6'
  grid: '#e9e6dc'
  border-control: '#6e726b'
  border-strong: '#6e726b'
  text-primary: '#222321'
  text-secondary: '#535750'
  text-muted: '#5c6059'
  primary: '#ae3821'
  primary-hover: '#962f1b'
  primary-active: '#7f2716'
  primary-text: '#ffffff'
  selection: '#f8e3d8'
  selection-text: '#222321'
  focus: '#5f3ab5'
  danger: '#a71f48'
  danger-text: '#ffffff'
  direction-rx-fg: '#164ca9'
  direction-rx-bg: '#e0e6ed'
  direction-tx-fg: '#005d59'
  direction-tx-bg: '#dee8e3'
  info-fg: '#164ca9'
  info-bg: '#e0e6ed'
  data-teal-fg: '#005d59'
  data-teal-bg: '#dee8e3'
  success: '#12633f'
  success-bg: '#e0e9e0'
  warning: '#815300'
  warning-bg: '#ede7d8'
  error: '#a71f48'
  error-bg: '#f2e1e1'
  conflict-fg: '#a71f48'
  conflict-fill: '#e7d1d1'
  signal-wheat: '#815300'
  signal-lavender: '#634397'
  signal-terracotta: '#80442b'
  signal-slate: '#48596a'
  dark-shell: '#151616'
  dark-well: '#1b1c1c'
  dark-surface: '#1b1c1c'
  dark-canvas: '#222323'
  dark-raised: '#2c2d2d'
  dark-card: '#2c2d2d'
  dark-overlay: '#2c2d2d'
  dark-control: '#2c2d2d'
  dark-input: '#1b1c1c'
  dark-hover: '#343636'
  dark-active: '#3d3f3f'
  dark-line: '#414443'
  dark-grid: '#333635'
  dark-border-control: '#969b98'
  dark-border-strong: '#969b98'
  dark-text-primary: '#f5f2ea'
  dark-text-secondary: '#b9b9b4'
  dark-text-muted: '#a5a8a3'
  dark-primary: '#ff896e'
  dark-primary-hover: '#ff9d86'
  dark-primary-active: '#f27458'
  dark-primary-text: '#29160e'
  dark-selection: '#45332e'
  dark-selection-text: '#f5f2ea'
  dark-focus: '#ffd684'
  dark-danger: '#ffadbc'
  dark-danger-text: '#2e0b16'
  dark-direction-rx-fg: '#8cb6ff'
  dark-direction-rx-bg: '#2f353d'
  dark-direction-tx-fg: '#70ddda'
  dark-direction-tx-bg: '#2b3939'
  dark-info-fg: '#8cb6ff'
  dark-info-bg: '#2f353d'
  dark-data-teal-fg: '#70ddda'
  dark-data-teal-bg: '#2b3939'
  dark-success: '#96dfaf'
  dark-success-bg: '#303a34'
  dark-warning: '#f1ca7e'
  dark-warning-bg: '#3b372e'
  dark-error: '#ffadbc'
  dark-error-bg: '#3d3435'
  dark-conflict-fg: '#ffadbc'
  dark-conflict-fill: '#3b3032'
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
    backgroundColor: '{colors.control}'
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

# Design System: Autra · 方向 A「石墨珊瑚」

统一精密车控工程工作台视觉与交互规范（[设计索引](docs/architecture/design/README.md)、[Components](docs/architecture/design/components.md)、[Identity](docs/architecture/design/identity.md)、[共享原语索引](ui/src/shared/ui/INDEX.md)）。全部权威语义 Token 定义于 [base.css](ui/src/shared/ui/base.css)，业务 CSS 严禁复制裸色值。

## 方向 A「石墨珊瑚」色彩与四层工作面

深/浅双主题通过 `:root`（暖纸浅色）与 `:root[data-theme='dark']`（石墨深色）对称切换，满足 WCAG AA（普通正文与语义文字 ≥ 4.5:1，控件边界与焦点环 ≥ 3:1）：

| 角色 | 石墨深色（Dark） | 暖纸浅色（Light） | 约束 |
| --- | --- | --- | --- |
| `shell` / `well` | `#151616` / `#1b1c1c` | `#e6e3db` / `#f1eee7` | 外壳与凹槽层次，靠明度与留白区分 |
| `canvas` / `raised` | `#222323` / `#2c2d2d` | `#fcfbf6` / `#eae7de` | 暖纸浅色浮层刻意略深于画布以保持边界 |
| 正文 / 辅文 | `#f5f2ea` / `#b9b9b4` | `#222321` / `#535750` | 全表面对比度 ≥ 5.7:1 |
| 发丝线 / 必要控件边界 | `#414443` / `#969b98` | `#d3d0c6` / `#6e726b` | `1 px` 分隔线仅分组；必要控件边界 ≥ 3:1 |
| 珊瑚主行动 / 字色 | `#ff896e` / `#29160e` | `#ae3821` / `#ffffff` | 每屏最多一个实色主行动（含实心危险确认） |
| 选中底 / 键盘焦点 | `#45332e` / `#ffd684` | `#f8e3d8` / `#5f3ab5` | 独立 `2 px` 焦点环（`--focus`），选中靠底色与字重 |
| Rx 蓝 / Tx 青 | `#8cb6ff` / `#70ddda` | `#164ca9` / `#005d59` | 必须附 Rx/Tx 文字；与非方向 `--info-*` / `--data-teal-*` 独立 |
| 重叠冲突 / 通过态 | `#ffadbc` / `#96dfaf` | `#a71f48` / `#12633f` | 冲突配 14% sRGB 预混斜纹（`--conflict-hatch`）与叹号 |
| 信号受限四色 | 麦黄 `#f1ca7e` / 淡紫 `#ceb7ff` / 陶褐 `#edb996` / 灰蓝 `#b8c7d5` | 麦黄 `#815300` / 淡紫 `#634397` / 陶褐 `#80442b` / 灰蓝 `#48596a` | 仅作信号数据边界（10% 底 / 30% 色标 sRGB 预混），禁作按钮色 |

- **颜色混合边界**：所有 10% 信号底、12% 语义底、14% 故障斜纹、30% 色标填充仅在 `ui/src/shared/ui/base.css` 集中按 sRGB 预混；新文件与已迁移目录严禁使用裸 hex/rgb/hsl 或 `color-mix()`。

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

- **单一短索引**：[ui/src/shared/ui/INDEX.md](ui/src/shared/ui/INDEX.md)（严格 `< 60` 行）与 [ui/src/shared/ui/index.ts](ui/src/shared/ui/index.ts) 实际 TS 导出同步，由 `tsc` 消费测试校验，不维护独立 JSON 生成器。核心按钮原语 `<Button>` 为纯 `<button>` 实现，支持 `primary / secondary / ghost / danger`、`sm / md / lg`、默认 `type="button"`、`icon`、`busy`（`opacity: 0` 保宽且保留可访问名称、`--motion-spin` 转圈）、`disabledReason`（`aria-describedby` + 可聚焦提示）与 `ref` 透传。
- **80/20 机械门禁**：
  1. 单一 CSS AST 门禁（`ui/tests/css-tokens.test.mjs`）：校验全部 `var()` 供给、`:root[data-theme='dark']` 对称子集、分主题（浅/深有效图）别名无环、禁止业务层重定义全局 Token；严格规则默认覆盖全部 `ui/src/**/*.css`（含任何新文件，仅受控遗留清单暂豁免旧页），拦截裸色、`color-mix()`、越界圆角（含逻辑圆角与变量解析）、越界字号（含 `font` 简写、百分比与变量解析）及 `disable` 注释；
  2. 单一 ESLint 配置（`ui/eslint.config.mjs`）：全局覆盖全部 `ui/src/**/*.{ts,tsx}`（含 `src/main.tsx`）禁裸 `<select>`；严格规则默认覆盖全部 `ui/src/**/*.{ts,tsx}`（仅受控遗留清单暂豁免旧页，`Button.tsx` 仅豁免自身 `<button>`），禁止裸 `<button>`、仿按钮 `role="button"`、视觉内联 `style={{...}}`（含静态对象展开、引号键与未登记 CSS 变量，仅允许白名单布局变量）及禁用门禁注释；
  3. 渲染门禁（`npm --prefix ui run ui:review`）：在真实 Chromium 中校验溢出、视口裁剪、按钮重叠、禁用原因、常驻单行文案与核心 E2E 闭环。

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
