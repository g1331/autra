# 桌面场景与端到端测试

桌面测试通过真实 Tauri 窗口、原生对话框与未修改 IPC 验证核心旅程（前置：构建前端与 `--features native-webdriver` 桌面二进制；Linux 无头用 `xvfb-run`，Windows 用隔离桌面会话）。

- 后端与 IPC：`just test-desktop`、`just ipc-check`、`node --test tests/desktop/unit/*.test.mjs`
- 端到端旅程：`node --test tests/desktop/{startup-and-shell,project-and-editing,integration-and-delivery,process-tree}.test.mjs`

## 轻量前端状态夹具库与视觉对比门禁

前端可在不编译 Rust/Tauri 二进制、零 Storybook 与零外部 SaaS 的前提下，基于 Vite + Mock IPC + 真实 Chromium 运行常驻核心视图状态夹具、几何硬断言、像素对比板与 3 条核心用户任务端到端剧本：

```sh
# 跑全量正交矩阵（8 主视图 × 24 核心状态 + 3 重型弹窗子状态，共 59 帧）与 3 条核心任务剧本
npm run ui:review --prefix ui

# 按视图过滤并基于已有基线目录计算 Before / After 像素差异
npm run ui:review --prefix ui -- --filter communication,testbench --base /tmp/autra-ui-review-<base>

# 仅运行 3 条核心用户任务端到端剧本（真实 Chromium，< 25s）
npm run ui:review --prefix ui -- --only-e2e
```

- **夹具位置**：`ui/tests/fixtures/ui-states/`，覆盖 8 主视图（`source-entry`、`architecture`、`communication`、`scheduling`、`diagnostics`、`system-io`、`delivery`、`testbench`）24 核心状态与 3 个重型弹窗子状态（`dbc-delta`、`export-handoff`、`event-binding`），与既有 28 弹窗 jsdom 门禁（`ui/tests/modal-geometry-and-runnable-roundtrip.test.mjs`）互补不重复。
- **正交采样**：全矩阵运行 `1080×720` 深色 `zh-CN` 与 `1440×900` 浅色 `en`；5 个旗舰视图（架构 38 模块、通信 64B CAN FD、多实例调度、Standalone 交付、运行态测试台）加跑 `1440×900` 深色 `zh-CN`。
- **硬失败断言（非零退出）**：
  1. 根容器、主舞台、弹窗、滚动区与提示条无非预期横向溢出（`scrollWidth <= clientWidth + 1`，显式 `data-allow-hscroll="true"` 豁免）；
  2. 可见主按钮、弹窗 footer 与底栏按钮不出视口，主要操作按钮无非预期 bbox 重叠；
  3. 0 条 `console.error` / `pageerror`、0 个原生 `<select>`、可见 `button[disabled]` 均具备 `title` / `aria-describedby` / Tooltip 说明；
  4. 测试台主监控区顶部位于首屏内（`rect.top < vh * 0.72`）。
- **产物与像素软阈值**：全部临时截图、差异图、`collage-changed.png`、`summary.json` 与单页自包含 `report.html` 输出至系统临时目录 `/tmp/autra-ui-review-<stamp>/`（绝不写入 Git 工作区）。`pixelmatch`（`threshold: 0.12`，冻结时钟/光标并启用 `reducedMotion: 'reduce'`）按 `< 0.15%` 忽略（绿）、`0.15%–2.0%` 提示（黄）、`> 2.0%` 人工核对（橙）分级展示且不阻断退出码。

## UI 变更截图规范

涉及布局、交互或视觉变更的 PR 须附 `| Before | After |` 外部托管对比截图（严禁将图片／视频提交进仓库）；视觉与组件基线见 [DESIGN.zh-CN.md](../../../DESIGN.zh-CN.md) 与 [Components](../../architecture/design/components.md)。
