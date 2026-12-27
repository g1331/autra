# Components

本篇属于[设计系统](README.md)，token 取值见 [DESIGN.zh-CN.md](../../../DESIGN.zh-CN.md)。

## 基础控件与共享原语

- **Buttons**：统一原语 `<Button>`（[INDEX.md](../../../ui/src/shared/ui/INDEX.md)）提供 `primary`（随主题切换，雾港默认深 `#f6c879 / #262014`、浅 `#895407 / #ffffff`，600 权）、`secondary`（`control` + `border-control`）、`ghost`（透明）与 `danger`（高强调实心玫红确认），高度 `24 / 28 / 32 px`（`sm / md / lg`）、`4 px` 圆角；`busy` 态保宽防抖，`disabledReason` 经 `aria-describedby` 与可聚焦提示暴露；键盘焦点为 `2 px` `--focus` 轮廓。
- **Shared Primitives**（`ui/src/shared/ui/Primitives.tsx`）：`KeyValueList`/`KeyValueRow`（1px 横分隔表单）、`CopyInline`（等宽截断 + 不折行复制）、`Disclosure`（`aria-expanded` + 单旋转箭头折叠）、`FileQueue`（多文件导入队列）。
- **Chips / Cards / Inputs**：角色标签用 `shell` 底 + `tag` 圆角（不把角色色当状态结果）；固定面板用 `surface`、主舞台用 `canvas`、仅浮层用阴影；输入框用 `canvas` + `border-strong`；自绘复选框 16px。
- **全站禁用原生 `<select>`**：所有下拉选择统一基于 `radix-ui` `Select` 按自有 token 封装（`overlay` 底、`1px line` 边框、`menu` 圆角、`shadow-menu`，支持视口翻转与键盘导航）。

## Navigation 与核心业务原语

- **外壳结构**：40px 融合顶栏（左品牌/菜单/单行面包屑，中 4 段阶段条 `配置→校验→生成→运行`，右脏态胶囊、`Cmd/Ctrl+K`、抽屉开关与主行动）+ 可折叠轻导航轨（46px ↔ 186px）+ Islands 主舞台 + 按需右侧抽屉（320px）。侧栏与树选中用单色 `selection`，表格修改/冲突行在起始边加 2px 语义竖条。长文本行左置 `min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap`，右侧徽章 `flex-shrink: 0`，严禁折行或越界。
- **Architecture Module Card**：左侧 2px 角色竖条（`blue`/`gold`/`purple`/`teal`），头部等宽模块名与状态指示，副行显示实时摘要；规划模块用低对比虚线卡与里程碑标签；悬停高亮端到端链路。
- **Signal Bit Grid**：按 `b7 → b0` 展示 8/64 字节位图，标示 `L`/`M` 与 `←`（Intel）/ `→`（Motorola）走向、重叠错误警示与 CAN FD 连续空白字节折叠。
- **Git Diff 预览**：按文件分组显示 `+N/-M`、双列行号与红绿行内高亮，支持切换“ARXML Diff ↔ 语义摘要”与“统一 ↔ 分栏”。

## Configuration Editor（[ADR 0020](../../adr/archive/0020-module-container-editing-model.md)）

- **树**：按 ECUC/AUTOSAR 类别分组（隐藏空组），节点尾部展示错误/警告计数与修改圆点。
- **容器视图与参数网格**：顶部名称/角色/路径，其下为子容器表与参数网格；参数网格直接行内编辑（Enter 单字段应用、Escape 撤回草稿），旁显另一进制、非默认/未应用标记及内联说明；只读属性与定义详情移至按需检查器。
- **表格与问题窗**：表头 `9px 10px`、普通行 `11px 10px`、参数行 `6px 10px`，选中用 `selection` + 2px 起始竖条；底部问题表支持严重度/模块/文字筛选与定位直达焦点单元格。
