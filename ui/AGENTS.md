# UI 前端开发指南

先读 [DESIGN.zh-CN.md](../DESIGN.zh-CN.md)、[ADR 0019 交互原语](../docs/adr/archive/0019-workbench-interactive-primitives.md)（其中旧版保留原生 `<select>` 的条目已由 DESIGN.zh-CN.md 取代，全站统一禁用原生 `<select>`）与 [桌面测试](../docs/development/testing/desktop.md)。

## 硬红线

1. **禁止原生 `<select>`**：下拉与选单统一使用工作台交互原语与自有样式 token，不使用浏览器原生 `<select>`。
2. **布局防挤占折行**：禁止角标与顶栏折行、禁止字段名截断、禁止长标识符把右侧徽章或按钮顶出越界。
3. **Diff 预览与无假脏**：保存／变更预览明确区分红绿增删改；等价数值改写（进制、前导零、等效小数）不得触发假脏标记。
4. **PR 对比截图**：涉及布局、交互或视觉变更时，用 GitHub 原生附件在 PR 正文按 `| 主题 | Before | After |` 展示深浅双主题对比图。推荐用无头 Chromium 截取 PNG。全新页面或弹窗附双主题关键状态图。
   - 网页端将 PNG 拖入 GitHub PR 描述框，把生成的图片引用放入对应单元格。
   - 命令行使用 GitHub CLI v2.99.0 或更新版本。将正文 `pr.md` 和 PNG 放在同一目录，在表格中写相对路径，如 `![Before](./before-dark.png)`。在该目录运行 `gh pr create --body-file pr.md --attach ./before-dark.png --attach ./after-dark.png --attach ./before-light.png --attach ./after-light.png`。更新已有 PR 时改用 `gh pr edit`，正文文件须包含完整描述。
   - 每个文件指定一次 `--attach`，单次最多 50 个文件。`gh` 上传后会将对应路径改写为 `https://github.com/user-attachments/assets/...`。部分上传失败时 PR 仍可能已保存，请逐张确认图片可见。
   - 禁止为评审截图创建 GitHub Gist 或临时公开仓库，禁止将截图提交到 Git。仅保留本地路径无法展示截图。
   - 若触及 `.tsx` 但确属无视觉变化的纯逻辑重构，须在 PR 正文单行注明 `UI-Screenshot: exempt (<具体原因>)`。
   - 补齐正文并保存后，在 `UI PR screenshot check` 中点击 `Re-run failed jobs`，无需推送空提交。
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
