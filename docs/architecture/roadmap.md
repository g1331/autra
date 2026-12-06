# 产品与技术路线

本文件汇总当前产品阶段与长期演进方向，具体任务与进度统一在 GitHub Issues 和 Milestones 跟踪。

## 当前已落地的核心主线

- **统一配置工作台**：支持内置 R24-11 规则集导入、编辑、校验与保存 ECUC／系统／组件 ARXML。
- **单核虚拟 ECU 交付**：输出标准 `CMakeLists.txt + Ninja + ctest` 离线工程包；目录所有权隔离保护用户 `app/` 目录，接收方无需 Python、Git、Rust、Node 或源码仓库即可构建与运行。
- **多通道 CAN／CAN FD 通信与诊断**：覆盖多路 CAN 通道、11／29 位混合 ID、Classical 与 CAN FD 数据通路（最高 64 字节填充）、8／16／32 位 Intel／Motorola 信号、跨通道直通 I-PDU 网关及 UDS 诊断（CanTp／Dcm／BswM／ComM／Det）。
- **单核 OS／RTE／ARTI 运行时**：基于直接合入 `third_party/freertos/` 的定制内核提供单核 SC1 调度、事件、报警、计数器与 ARTI 追踪。
- **双通道发行与桌面 OTA**：`stable`（`v*` 标签）与 `nightly`（每日滚动预发布）双通道发布，桌面工作台通过 `tauri-plugin-updater` 支持零自建服务器应用内更新。

## 后续演进方向

| 方向 | 重点内容 |
| --- | --- |
| 交互式主机仿真 | 面向工作台的实时 CAN 帧收发、信号观测与故障注入（见 [#65](https://github.com/g1331/autsaro/issues/65)） |
| 真实 MCU 与目标板支持 | 扩展至具体 MCU 目标平台、硬件 CAN 驱动与链接脚本交付 |
| 诊断与存储服务扩展 | 按实际需求逐步扩展 Dcm 服务族、Dem／NvM／EcuM／WdgM 等 BSW 模块 |
| 多核与安全等级演进 | 探索多核 OS 分区、时间保护与更高等级标准符合性证据 |

## 边界说明

- 当前主机验证证据适用于受控 Windows／Linux 虚拟 ECU 与数据通路验证，不直接等同于真实 MCU 硬实时、功能安全或官方符合性认证。
- 架构不变量见 [架构总览](README.md) 与 [主线交付说明](mainline.md)，产品范围见 [PRODUCT.zh-CN.md](../../PRODUCT.zh-CN.md)。
