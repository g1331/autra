# UI 前端开发指南

先读 [DESIGN.zh-CN.md](../DESIGN.zh-CN.md)、[ADR 0019 交互原语](../docs/adr/0019-workbench-interactive-primitives.md)（其中旧版保留原生 `<select>` 的条目已由 DESIGN.zh-CN.md 取代，全站统一禁用原生 `<select>`）与 [桌面测试](../docs/development/testing/desktop.md)。

## 硬红线

1. **禁止原生 `<select>`**：下拉与选单统一使用工作台交互原语与自有样式 token，不使用浏览器原生 `<select>`。
2. **布局防挤占折行**：禁止角标与顶栏折行、禁止字段名截断、禁止长标识符把右侧徽章或按钮顶出越界。
3. **Diff 预览与无假脏**：保存／变更预览明确区分红绿增删改；等价数值改写（进制、前导零、等效小数）不得触发假脏标记。
4. **PR 对比截图**：涉及布局、交互或视觉变更的 PR 须附外部托管 Before / After 对比截图，截图不得入库。
5. **动态交互视频核验**：涉及过渡动效、面板／抽屉展开收起或拖拽重排的 UI 变更，须通过 Playwright `recordVideo` 与 `ffmpeg` 导出至 `/tmp/*.mp4` 与 `/tmp/*.gif`（24–30 fps）并慢放抽帧核查（导航轨图标零横向跳变、过渡期文字零折行、拖拽分割线零迟滞、`prefers-reduced-motion` 0ms 回退），严禁将 `.gif` / `.mp4` / `.webm` 等二进制媒体文件提交进 Git。

## 必跑验证

```sh
npm --prefix ui run lint && npm --prefix ui run test && npm --prefix ui run build
```
