# UI 前端开发指南

先读 [DESIGN.zh-CN.md](../DESIGN.zh-CN.md)、[ADR 0019 交互原语](../docs/adr/archive/0019-workbench-interactive-primitives.md)（其中旧版保留原生 `<select>` 的条目已由 DESIGN.zh-CN.md 取代，全站统一禁用原生 `<select>`）与 [桌面测试](../docs/development/testing/desktop.md)。

## 硬红线

1. **禁止原生 `<select>`**：下拉与选单统一使用工作台交互原语与自有样式 token，不使用浏览器原生 `<select>`。
2. **布局防挤占折行**：禁止角标与顶栏折行、禁止字段名截断、禁止长标识符把右侧徽章或按钮顶出越界。
3. **Diff 预览与无假脏**：保存／变更预览明确区分红绿增删改；等价数值改写（进制、前导零、等效小数）不得触发假脏标记。
4. **PR 对比截图**：涉及布局、交互或视觉变更的 PR 须在 GitHub PR 正文内嵌外部托管的 Before / After 对比截图（由 CI 自动校验；补齐正文后点击 `Re-run failed jobs` 即可仅重跑本项检查转绿，无需重新触发全量构建）：
   - 推荐用无头 Chromium 截取深浅双主题关键画面，上传至公开或私有 GitHub Gist，并在 PR 正文引用 `https://gist.githubusercontent.com/.../raw/...` 原始图片链接，按 `| 主题 | Before | After |` 表格（参考 PR #928）呈现；全新页面或弹窗附深浅双主题关键状态图；
   - **严禁**将评审截图二进制文件提交进仓库，也严禁仅在本地 `/tmp` 留图而不在 PR 正文内嵌展示；
   - 若触及 `.tsx` 但确属无视觉变化的纯逻辑重构，须在 PR 正文单行注明 `UI-Screenshot: exempt (<具体原因>)` 方可放行。
5. **动态交互视频核验**：涉及过渡动效、面板／抽屉展开收起或拖拽重排的 UI 变更，须通过 Playwright `recordVideo` 与 `ffmpeg` 导出至 `/tmp/*.mp4` 与 `/tmp/*.gif`（24–30 fps）并慢放抽帧核查（导航轨图标零横向跳变、过渡期文字零折行、拖拽分割线零迟滞、`prefers-reduced-motion` 0ms 回退），严禁将 `.gif` / `.mp4` / `.webm` 等二进制媒体文件提交进 Git。
6. **浮层与动效原语统一**：
   - 新增下拉框、气泡（Popover）、菜单须使用 `SelectField` 或 Radix Content 并挂载 `autra-overlay-in / out` 与 `transform-origin`，禁止零动画裸浮层；
   - 页面内部非虚拟化折叠区须复用 `<Disclosure>` 或 `<CollapsiblePanel>`（CSS Grid `0fr → 1fr` + 单旋转箭头 + 收起态 `aria-hidden` 与 `inert`），禁止裸写 `{open && ...}` 硬切、禁止原生 `<details>` 与两枚箭头硬换、禁止依赖 WebKitGTK 未支持的 `::details-content`；
   - 所有提示统一使用 `<Tooltip>` 共享根级 `<TooltipProvider>`，严禁在业务组件内自行新建 `Tooltip.Provider`；
   - 所有新增动效须引用 `--motion-*` CSS 变量，并同时兼容 `prefers-reduced-motion: reduce` 与 `:root[data-reduced-motion='true']` 零延时降级。

## 必跑验证

```sh
npm --prefix ui run lint && npm --prefix ui run test && npm --prefix ui run build
```
