# 桌面场景与端到端测试

桌面测试通过真实 Tauri 窗口、原生对话框与未修改 IPC 验证核心旅程（前置：构建前端与 `--features native-webdriver` 桌面二进制；Linux 无头用 `xvfb-run`，Windows 用隔离桌面会话）。

- 后端与 IPC：`just test-desktop`、`just ipc-check`、`node --test tests/desktop/unit/*.test.mjs`
- 端到端旅程：`node --test tests/desktop/{startup-and-shell,project-and-editing,integration-and-delivery,process-tree}.test.mjs`

## UI 变更截图规范

涉及布局、交互或视觉变更的 PR 须附 `| Before | After |` 外部托管对比截图（严禁将图片／视频提交进仓库）；视觉与组件基线见 [DESIGN.zh-CN.md](../../../DESIGN.zh-CN.md) 与 [Components](../../architecture/design/components.md)。
