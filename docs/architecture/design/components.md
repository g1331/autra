# Components

本篇属于[设计系统](README.md)。取值来自根目录 [DESIGN.zh-CN.md](../../../DESIGN.zh-CN.md) 的 token，行为来自[交互规格](EXPERIENCE/README.md)。

## Buttons

克制、可扫描。主按钮用单一钴蓝主色与白色文字，权重 600，仅保留给唯一主行动；品牌珊瑚红只留给应用 Logo，不铺到按钮。次按钮采用 `control` 底与 `border-control` 边界，高度 26px、5px 圆角。幽灵按钮透明，用于菜单、标签条和行内操作；图标按钮见方紧凑，带 14–16px 单色图标与提示。危险按钮用于破坏性确认：`control` 底、`error` 文字与边框，悬停用 `error-bg`。不可用命令保留焦点并在动作组下方列出原因。键盘焦点为 2px `blue` 轮廓。

## Shared Primitives

`ui/src/shared/ui/Primitives.tsx` 提供统一工程原语，取代散落的原生标签与卡片套娃：

- **`KeyValueList` / `KeyValueRow`**：单像素水平分隔线的对齐表单与属性列表，用于设置页与检查器。
- **`CopyInline`**：等宽截断显示（如 SHA-256 或长路径）配不折行行内复制按钮。
- **`Disclosure`**：带语义 `aria-expanded` 与描边箭头的轻量折叠行，取代原生 `<details>` 三角。
- **`FileQueue`**：多文件 ARXML 导入队列（文件名、路径、单行移除），取代多行路径文本框。

## Chips

角色标签采用 shell 底、tag 圆角与小字号；类别只改变文字色。标签不是主按钮，也不将对象类别误写成验证结果。

## Cards / Containers

固定工程面板采用 surface、细边界与面板内距，中心编辑器用 canvas；不是装饰卡片。临时菜单和模态层才使用 Elevation 的阴影与对应圆角。

## Inputs / Fields

画布底、`border-strong` 边界与 control 圆角；内距见 input token。下拉框去掉原生外观，与输入框一致，并绘制 text-secondary 色的箭头。复选框自绘，16px、tag 圆角、`border-strong` 边界；勾选时为 `blue` 填充与画布色勾。插入符使用 primary，占位文字用 muted；禁用输入用 shell 底与 secondary 文字。焦点沿用按钮轮廓，错误上下文使用带文字的语义提示，不编造未出现的输入错误边框。

## Navigation

单层 36px 融合顶栏、左工具轨、Islands 双面层面板与平贴下划线标签保持精密工程密度。侧栏与树选中态采用中性单色 `selection` 底，不对圆角导航胶囊叠加内侧竖条；表格选中行与已修改/冲突行在起始边使用 2px 语义竖条（Git gutter 风格）。所有标签遵循键盘标签模式：一个 Tab 停靠点、方向键、Home、End。

## Configuration Editor

编辑模型由 [ADR 0020](../../adr/0020-module-container-editing-model.md) 决定：左侧模块 → 容器树，中心容器视图，检查器用于阅读。

- **树的分组**是第一层树行，标签用 section 字重，成员数用 label 字号，不给图标着色。模块与对象图标用其对象角色色。行尾元数据（`small`）以图标加数字显示错误数与警告数（`error`／`warning`），其后是 text-secondary 的“已修改”圆点；计数不取代行名。
- **容器视图**自上而下为标题（名称用 title 字号，角色标签，text-secondary 等宽路径）、子容器表、参数网格，用 section 标题分隔，不做卡片。两张表都遵循下方的表格规则。
- **参数网格**中值列紧跟参数名并占最大宽度；单位、默认值、范围与多重性用紧凑 text-secondary，数值与标识符用等宽字体。值单元格是表格密度的输入框（内距 4px 8px，control 圆角），只在悬停、聚焦或出错时显示边框，使一列值读起来像文字。有说明的参数在名称后带帮助开关（图标按钮，`aria-expanded`），展开后在名称下方以 text-secondary 内联显示说明，未展开时每个参数仍占一行，不挤密集网格。整数的另一种进制与类型提示放在值右侧，用 label 字号。未应用的单元格起始边为 `warning` 竖条并带“未应用”字样；与默认值不同的值带 text-secondary 的“非默认”标记；错误用 `error` 文字与图标，消息在悬停和聚焦时显示。
- **表格**采用紧凑字号、surface 表头（9px 10px）和逐行细分隔；行内距 11px 10px，参数网格因输入框决定行高改为 6px 10px。选中行用 selection 加起始边 2px 竖条，悬停用 hover，选中优先于悬停。可排序表头以图标和 `aria-sort` 表示排序方向。
- **检查器**采用同一对象色和 panel 内距，不另建配色世界。参数说明紧跟参数名，位于定义信息之前，无说明时不留空栏；定义信息以紧凑字号的“标签／值”成对呈现，长路径换行且可选取。
- **问题表**位于底部工具窗口，列为严重度图标与文字、模块、对象或参数、消息、文件。筛选位于表上方同一行：严重度为按下式切换按钮，模块为下拉框，另有文字筛选。定位后焦点移到编辑区，被定位的行保持选中。
