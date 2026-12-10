# 0019. 工作台交互组件采用 Radix Primitives，外观由自有 token 决定

> 状态：已归档历史施工单（2026-10-17，[#241](https://github.com/g1331/autsaro/issues/241)）。已随 M1/M2 UI 落地；其中第 5 条早期保留原生 `<select>` 的决定已由 [DESIGN.zh-CN.md](../../../DESIGN.zh-CN.md) 取代，当前全站统一使用 Radix `Select` 原语并禁用原生 `<select>`。

## 决策

1. **复杂交互组件使用 `radix-ui` 无样式原语**（Menubar、DropdownMenu、ContextMenu、Dialog、AlertDialog、Popover、Tooltip、Select），不再手写焦点管理、键盘导航与视口碰撞翻转。
2. **命令面板使用 `cmdk`**，承载过滤、方向键选择与空状态并置于 Radix Dialog 中。
3. **外观完全由自有 CSS token 决定**：通过 `className` 与 `data-state`/`data-disabled`/`data-highlighted` 写样式；不引入 Tailwind，不引入带独立设计体系的组件库（如 MUI、Ant Design 或默认 shadcn/ui 外观）。
4. **不可用菜单项必须可读原因**：不使用 `disabled`（会移出 `RovingFocusGroup` 键盘导航），改用 `aria-disabled="true"` + `onSelect` `preventDefault()` + `aria-describedby` 关联原因。
5. **保留已合格的标签模式**：`Tabs` 按 WAI-ARIA 标签模式实现并支持 Delete 关闭。

## 后果

- 焦点与键盘规则由组件库保障，测试聚焦业务契约；Radix 弹层通过 Portal 挂到 `document.body`，端到端测试按可访问角色与名称定位元素。
