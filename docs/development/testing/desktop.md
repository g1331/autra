# 桌面场景与端到端测试

桌面测试通过真实 Tauri 窗口、原生对话框与未修改的 IPC 通道验证工作台核心用户旅程。

## 运行前提

- 先构建前端产物与桌面二进制（`npm --prefix ui run build`、`cargo build --locked -p autosar-config-desktop`）。
- Linux 无头环境使用 `xvfb-run` 启动显示服务；Windows 在独立桌面会话中运行。
- 详细依赖安装见 [开发环境](../environment.md)。

## 常用命令

```sh
# 桌面后端单元测试
cargo test --locked --profile dev -p autosar-config-desktop

# 确认 Rust 与 TypeScript IPC 绑定同步
npm --prefix ui run ipc:check

# 运行桌面测试基础设施单元测试
node --test tests/desktop/unit/*.test.mjs

# 运行桌面端到端核心旅程（按文件或全量，需构建 --features native-webdriver）
node --test tests/desktop/startup-and-shell.test.mjs
node --test tests/desktop/project-and-editing.test.mjs
node --test tests/desktop/integration-and-delivery.test.mjs
node --test tests/desktop/process-tree.test.mjs
```

## UI 变更截图规范

涉及工作台布局、交互或视觉变更的 PR 必须在 PR 正文附上改动前（Before）与改动后（After）的对比截图：
- 使用表格并排呈现 `| Before | After |`。
- 截图托管于外部链接（如 GitHub PR 附件或 unlisted Gist），**不提交进仓库源码树**。
- 视觉 token 与布局基线见 [DESIGN.zh-CN.md](../../../DESIGN.zh-CN.md) 与 [交互规格](../../architecture/design/EXPERIENCE/README.md)。
