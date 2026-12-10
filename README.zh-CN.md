<div align="center">
  <img src="ui/public/logo-app.png" width="112" alt="Autra">
  <h1>Autra</h1>
  <p><strong>Classic AUTOSAR R24-11 车控基础软件栈、可视化配置工具与交互式虚拟 ECU 工作台。</strong></p>
  <p>
    <a href="README.md">English</a> · <strong>简体中文</strong>
  </p>
  <p>
    <a href="https://github.com/g1331/autra/releases"><img src="https://img.shields.io/github/v/release/g1331/autra?label=Release&color=2563eb" alt="GitHub Release"></a>
    <a href="https://github.com/g1331/autra/releases/tag/nightly"><img src="https://img.shields.io/badge/Nightly-Windows%20%7C%20Linux-0f766e" alt="Nightly 每日构建"></a>
    <a href="https://github.com/g1331/autra/actions/workflows/checks.yml?query=branch%3Amaster"><img src="https://github.com/g1331/autra/actions/workflows/checks.yml/badge.svg?branch=master" alt="master 分支开发检查"></a>
    <img src="https://img.shields.io/badge/Classic%20AUTOSAR-R24--11-334155" alt="Classic AUTOSAR R24-11">
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-475569" alt="License Apache-2.0"></a>
  </p>
  <p>
    <a href="#为什么选择-autra">核心特性</a> ·
    <a href="#界面与功能画廊">功能画廊</a> ·
    <a href="#3-分钟快速上手">快速上手</a> ·
    <a href="#能力边界与架构总览">能力边界</a> ·
    <a href="#文档导航">文档导航</a> ·
    <a href="#许可证">许可证</a>
  </p>
</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-architecture-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-architecture-light.png">
  <img src="docs/images/autra-architecture-light.png" width="100%" alt="Autra 交互式分层架构全景画布：展示应用层 SWC、RTE、Classic AUTOSAR BSW 模块与虚拟主机运行时的实时信号通路高亮">
</picture>

<br>

**Autra** 将自有 **Classic AUTOSAR R24-11** C99 基础软件栈与桌面工程工作台融为一体，覆盖可视化配置、`.dbc`／`.arxml` 双向流转、独立 `CMake` 工程交付以及工作台内 **交互式虚拟 ECU 运行与 UDS 诊断测试台**。日常配置、校验与 C99 源码生成完全离线运行，无需官方 AUTOSAR XSD／MOD 受控档案或预装编译器。

---

## 为什么选择 Autra

- **交互式分层架构全景导航** — 通过可交互的 `Application SWCs → RTE → BSW → Virtual Host Runtime` 分层架构画布快速定位链路，悬停即可点亮实时信号与诊断通路；所有高频业务视图与底层标准 AUTOSAR ECUC／ARXML 模型保持单一事实来源双向同步。
- **无损 DBC 差量对比合入与按通道导出** — 支持多通道 `.dbc` 导入、ECU 节点选择与冲突预检；收到上游矩阵增量变更时，支持无损差量对比与合入，保留既有 AUTOSAR 扩展配置，并可按通道导出干净 `.dbc`。
- **8／64 字节信号位图、4 页签诊断视图与步进撤销重做** — 在居中主舞台行内编辑 Classical CAN 与 CAN FD（最高 64 字节）信号布局并实时检查位域重叠与 DLC 越界；通过 4 页签诊断视图配置 DID、安全访问、`Dem` 故障与 `NvM` 存储块，支持 `Ctrl+Z`／`Ctrl+Shift+Z` 步进撤销重做，保存前提供红绿高亮 Git Diff 与业务语义摘要。
- **独立 C99／CMake 交付与一键 Toolchain Doctor** — 一键生成零 Python 依赖的离线 `CMakeLists.txt + Ninja + CTest` 工程包，目录所有权隔离保护 `app/` 用户源码；内置 **Toolchain Doctor** 一键检查本地编译器、Ninja 与 C99 编译冒烟状态。
- **确定性虚拟 ECU（Host SIL）— 真协议栈运行，而非前端 Mock**：
  - **真 C99 协议栈 + 真 FreeRTOS SC1 内核与独立任务栈水位监测** — 直接通过 `CMake + Ninja` 编译运行生成的 C99 `Com / PduR / LSduR / CanIf / CanTp / CanSM / CanNm / Nm / ComM / Dcm / Dem / NvM / Fee / Fls / Crc` 协议栈与 FreeRTOS 任务，配套原生执行栈保护页、水位监测、纯 C `Unity` 单元测试（`just test-c`）与全目录 `clangd` 编译数据库。
  - **毫秒级确定性受控逻辑时钟** — 完全解耦宿主 OS 墙钟抖动，让多帧 ISO-TP、`S3Server` 会话超时、`0x27` 安全锁死/冷却、`CanSM` L1/L2 Bus-Off 恢复、`CanNm` 休眠唤醒定时与故障去抖阈值跨机稳定复现，并可在数毫秒内快进数秒虚拟窗口。
  - **严格 `SchM` 独占区违规检测与双 Bank `Fee → Fls` 掉电持久化** — 在主机侧直接捕获持锁跨模块调用与重入隐患，并通过 `host-emulated-nv-store` 在双 Bank `Fee` 与异步虚拟 NOR `Fls` 之上验证 `ShutdownOS -> Dem_Shutdown -> NvM_WriteAll()` 热重启与冷复位差异。

---

## 界面与功能画廊

以下全部界面图均由当前版本工作台的浅色／深色双主题实拍导出，并随您的 GitHub 外观主题自动切换。

### 可视化通信矩阵与 8／64 字节信号位图

支持多通道 Classical CAN 与 CAN FD（最高 64 字节）报文矩阵、11／29 位混合 ID、Intel／Motorola 字节序标记、尾部空闲字节折叠、跨通道 `PduR` 网关查看以及按通道导出 DBC。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-communication-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-communication-light.png">
  <img src="docs/images/autra-communication-light.png" width="100%" alt="Autra 通信矩阵与 64 字节信号位图：展示 CAN FD 与 Classical CAN 报文列表、行内信号编辑表以及多字节彩色信号位图网格">
</picture>

### 交互式虚拟 ECU 运行与 UDS 诊断测试台

在工作台内直接编译并运行生成的 C99 + FreeRTOS SC1 确定性虚拟 ECU——在毫秒级确定性受控逻辑时钟下执行真实协议栈，并启用严格 `SchM` 独占区违规检测与任务栈监测。支持信号滑块与物理值激励、实时编码负载预览、虚拟时间步进与快进、跨通道网关转发观测、控制器模式切换，以及 5 页签 UDS 控制台（`0x10`／`0x3E`／`0x22`／`0x2E`／`0x27`／`0x31`／`0x19`／`0x14`／`0x85`）、ISO 14229-1 8-bit DTC 状态解析与 `host-emulated-nv-store` 热重启/冷复位持久化验证。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-testbench-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-testbench-light.png">
  <img src="docs/images/autra-testbench-light.png" width="100%" alt="Autra 交互式虚拟 ECU 测试台：展示运行中状态、信号滑块与编码预览、UDS 快捷诊断按钮以及实时 CAN 与 UDS 总线报文流">
</picture>

### Git 风格保存差异预览与业务语义摘要

每次保存均经由非破坏性差异预览窗口：支持 Unified／Split 双视图、红绿行内词级高亮与结构化业务语义摘要切换，未修改文件保持原字节不变。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-diff-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-diff-light.png">
  <img src="docs/images/autra-diff-light.png" width="100%" alt="Autra Git 风格保存差异预览窗口：展示红绿高亮 ARXML 差异、词级变更标注与业务语义摘要切换">
</picture>

---

## 3 分钟快速上手

### 下载桌面安装包

预编译桌面安装包无需安装 Rust、Node 或 Python（Windows 需系统内置 WebView2；Linux 需 WebKitGTK 4.1、Ayatana AppIndicator 与 `libxml2`）。

| 通道 | 支持平台 | 更新方式 | 下载入口 |
| --- | --- | --- | --- |
| **Nightly** *（最新体验版）* | Windows（`NSIS`）、Linux（`AppImage`／`deb`） | 版本化发布 + 带实时进度的签名 OTA（`nightly` 通道） | [下载 Nightly 最新版](https://github.com/g1331/autra/releases/tag/nightly) |
| **Releases** *（正式版通道）* | Windows（`NSIS`／`MSI`）、Linux（`AppImage`／`deb`） | 带实时进度的签名 OTA（`stable` 通道） | [查看全部 Releases](https://github.com/g1331/autra/releases) |

### 4 步极速闭环路径

1. **新建或导入** — 在欢迎页选择内置标准 ECU 模板、导入或差量合入 `.dbc` 通信矩阵（选择目标 ECU 节点），或打开多文件 `.arxml` 工程。
2. **可视化配置** — 从交互式架构画布直达通信、4 页签诊断与调度视图，行内编辑 CAN／CAN FD 信号位图、DID、安全访问、`Dem` 与 `NvM` 参数，支持 `Ctrl+Z`／`Ctrl+Shift+Z` 步进撤销重做，并在 Git 风格保存差异中确认改动。
3. **环境自检与生成** — 运行一键 **Toolchain Doctor** 核验本地编译器、Ninja 与 C99 编译冒烟，再生成独立离线 `C99 + CMake + Ninja + CTest` 工程包；重复生成仅刷新生成器目录并保留 `app/` 下的用户源码。
4. **确定性虚拟运行与诊断** — 打开 **交互式测试台**，一键构建并启动确定性虚拟 ECU，激励 CAN／CAN FD 信号、快进逻辑时钟、验证 UDS `0x10`–`0x85` 诊断服务，并测试 `Dem`／`NvM` 热重启与冷复位掉电持久化。

### 从源码构建

先按 [环境配置指南](docs/development/environment.md) 准备本地平台依赖（工具链版本要求见 [贡献指南](CONTRIBUTING.zh-CN.md)），随后执行：

```sh
# 安装前端依赖并启动浏览器界面预览
npm ci --prefix ui
npm run dev --prefix ui

# 启动完整 Tauri 桌面工作台（开发 / 打包发布）
npm run tauri --prefix ui -- dev
npm run tauri --prefix ui -- build
```

---

## 能力边界与架构总览

Autra 严守 **“所见即真实已验证能力”** 原则，如实区分当前已落地范围与后续规划。

### 当前已实测能力（`master` 基线 · Classic AUTOSAR R24-11）

| 领域 | 当前已验证支持 |
| --- | --- |
| **核心协议栈（19 个 BSW / MCAL + RTE）** | 自有 C99 Classic AUTOSAR R24-11 运行时，累计交付 **19 个 BSW / MCAL 模块 + RTE**：`Os`（定制 FreeRTOS SC1 单核，含原生执行栈保护与水位监测）、`BswM`、`Det`、`Dcm`、`Dem`、`NvM`、`Fee`（硬件无关双 Bank）、`Fls`（异步虚拟 NOR）、`Crc`、`Com`、`PduR`、`LSduR`、`ComM`、`Nm`、`CanIf`、`CanTp`、`CanSM`、`CanNm` 与 `Can`，配套宿主启动／下电适配模块 `Ecu_Target` 及 `RTE / SchM`（严格独占区违规检测） |
| **CAN / CAN FD 与网络管理** | 主机多路 CAN 通道、11／29 位混合 ID、Classical CAN 与 CAN FD 数据通路（最高 64 字节填充）、8／16／32 位有符号／无符号 Intel 与 Motorola 信号布局、跨通道直通 `PduR / LSduR` I-PDU 网关，以及 `CanSM / CanNm / Nm / ComM` 网络管理与 L1/L2 Bus-Off 恢复 |
| **DBC 与 ARXML** | 多文件 `.arxml` 导入、分层基座／项目覆盖／变体配置、Git 风格差异预览与保字节保存、无损 DBC 差量对比合入（`#785`）与按通道 `.dbc` 导出、工作区步进撤销重做（`Ctrl+Z`／`Ctrl+Shift+Z`） |
| **诊断与掉电持久存储** | 物理 Classical DoCAN UDS 服务（`0x10`／`0x3E`／`0x22`／`0x2E`／`0x27`／`0x31`／`0x19`／`0x14`／`0x85`）与完整 ISO 14229-1 NRC、`Dem` 故障事件管理与 8-bit DTC 状态解析、`NvM / Fee / Fls / Crc` 双 Bank 虚拟 NOR 掉电持久化（`host-emulated-nv-store` `ShutdownOS -> Dem_Shutdown -> NvM_WriteAll()` 热重启与冷复位），配套 4 页签诊断视图与 5 页签测试台 UDS 控制台 |
| **确定性虚拟 ECU（Host SIL）与 C 研发流** | 离线独立 `CMakeLists.txt + Ninja + CTest` C99 工程包（接收方无需 Python）、纯 C `Unity` 单元测试支架（`just test-c`）与全目录 `clangd` 编译数据库，以及工作台内确定性虚拟 ECU（`HostBatchV2`／`HostBatchV3`）：真 C99 协议栈 + 真 FreeRTOS SC1 内核、毫秒级确定性受控逻辑时钟、严格 `SchM` 独占区违规检测与掉电镜像持久化 |
| **工作台体验与发布** | 现代 IDE 壳层（四档深色／浅色主题、全局缩放、克制动效、标签拖拽与状态栏通知中心）、简体中文／English 独立语言切换、交互式架构全景导航、一键 Toolchain Doctor（`#786`）、版本化 Nightly / Stable 发布及带实时进度的签名 OTA 更新 |

### 演进路线（M2–M5）

| 里程碑 | 状态 | 核心范围与重点方向 |
| --- | --- | --- |
| **M2（`v0.2.0`）** | 已完成（主干已合入，待封板发版） | 实用级 UDS 服务族（`0x10`／`0x3E`／`0x22`／`0x2E`／`0x27`／`0x31`／`0x19`／`0x14`／`0x85`）、4 页签诊断视图与 5 页签测试台 UDS 控制台、`Dem` DTC 状态解析；硬件无关双 Bank `Fee` + 异步虚拟 NOR `Fls` + `NvM`／`Crc` 持久化与 `runtime/mcal/` 分层（`#800`）；`CanSM`／`CanNm`／`Nm` 网络管理与 L1/L2 Bus-Off 恢复（`#774`，累计交付 **19 个 BSW / MCAL 模块 + RTE**）；无损 DBC 差量合入（`#785`）、步进撤销重做、Toolchain Doctor（`#786`）、版本化 Nightly 与实时进度 OTA；现代 IDE 四档色阶壳层、全局缩放、克制动效、标签拖拽与状态栏通知中心（`#824`–`#826`、`#853`、`#855`、`#857`）；`clang-tidy` 存量基线清零（`#788`）、纯 C `Unity` 单测与全目录 `clangd`（`#829`–`#831`、`#849`、`#858`） |
| **M3（`v0.3.0`）** | 规划中 | **多任务地基、量产级 CAN / 诊断深化与图形化组件装配**：清零主机并发与时序隐患（`#349`、`#364`、`#559`、`#473`、`#530`），落地通用多任务抢占 SC1 OS（`#198`）、多组件/多实例事件触发 RTE（`#212`）与 C 分区/单一状态事实源治理（`#865`、`#868`、`#869`）；量产级 CAN 深化（`#821`：`ComSignalGroup`、`QueuedReceiverComSpec`、`DIRECT/MIXED`、标准 `E2E`、Rx Deadline 联动 `Dem`、`CanTp` `0x7DF` 与 `BS > 0`、`CanIf` Range/Mask 与 CDD 直通、工程内增量新增 CAN 通道导入 DBC）；量产诊断深化与 Bootloader 交接（`#871`：`Dem` 冻结帧与老化、`0x28`、`0x10 02 / 0x11`、主动 UDS Client）；原位 SWS 条款核销补账（`#868`）；工作台图形化多 SWC 端口连线与网关装配（`#872`） |
| **M4（`v0.4.0`）** | 规划中 | **约 30 个车规 MCU 核心模块 — LIN / 看门狗 / I/O 外设栈、开放虚拟总线、CLI 工程链与裸机 SDK 契约**：补齐 `LIN + LDF`（`LinIf` / `LinSM` / `LinTrcv` / `Lin`）、标准 `EcuM`、`WdgM` / `WdgIf`、`CanTrcv`、`IoHwAb` 及 `Dio` / `Adc` / `Pwm` / `Wdg` 虚拟桩与外置 MCAL 接缝（`#873`）；Linux `SocketCAN` / Windows `python-can` 实时虚拟总线桥接与轻量故障开关台（`#822`）；`autra-cli` 无头校验/生成（`#770`）、`Config-Only / GenData` 纯配置交付（`#771`）、可选 `app/` SWC 单测支架（`#828`）、标准 `ODX-D` 导出（`#787`）、外置芯片 SDK / MCAL 导入校验向导、多源 ARXML/DBC 兼容回归（`#64`）与 `arm-none-eabi-gcc` + `QEMU Cortex-M` / `Renode` 裸机门禁（`#823`） |
| **M5（`v1.0.0`）** | 规划中 | **真车规 MCU 全模块物理层实证与正式版发布**：在 M4 验通的裸机与外置芯片 SDK 接缝上，将约 30 个核心模块工程烧录至真实车规 MCU 开发板，完成物理 CAN / LIN 收发器、硬件 Bus-Off 恢复、片上 Data Flash 擦写、硬件看门狗复位、休眠唤醒电流与硬实时中断端到端取证（`#170`、`#200`、`#202`），并完成 Windows / Linux 正式代码签名与 `v1.0.0` 稳定版发布（`#67`、`#69`） |

### 条款核算与实时测试覆盖率

<p>
  <a href="https://g1331.github.io/autra/coverage/c/"><img src="https://g1331.github.io/autra/coverage/c-lines.svg" alt="C 行覆盖率"></a>
  <a href="https://g1331.github.io/autra/coverage/c/"><img src="https://g1331.github.io/autra/coverage/c-branches.svg" alt="C 分支覆盖率"></a>
  <a href="https://g1331.github.io/autra/coverage/rust/"><img src="https://g1331.github.io/autra/coverage/rust-core.svg" alt="Rust core 行覆盖率"></a>
  <a href="https://g1331.github.io/autra/coverage/ui/"><img src="https://g1331.github.io/autra/coverage/ui-lines.svg" alt="UI 行覆盖率"></a>
  <a href="https://g1331.github.io/autra/coverage/python/"><img src="https://g1331.github.io/autra/coverage/python.svg" alt="Python 语句与分支覆盖率"></a>
</p>

<a href="https://g1331.github.io/autra/architecture.svg"><img src="https://g1331.github.io/autra/architecture.svg" width="100%" alt="AUTOSAR R24-11 分层视图与各模块条款核算环"></a>

每个环覆盖对应模块 R24-11 SWS 的全部条目（已核对、已知差距、尚未核对以及当前所支持配置以外的条目）。该图由 `master` 分支条款核算自动生成，**不代表**官方符合性认证结论。

### 边界与独立声明

- **主机确定性仿真（Host SIL）边界**：当前运行目标为受控 Windows 与 Linux 主机环境。主机确定性虚拟 ECU 仅验证协议行为、状态机逻辑与受控逻辑时序，**不提供**物理 MCU 电气特性、硬件中断延迟、硬实时保证、功能安全认证或官方 AUTOSAR 符合性认证；主机 CAN FD 验证证据不外推到真实 MCU 或 CAN FD 诊断。macOS 原生虚拟 ECU 构建与 IPC 尚未验证。
- **不含受控档案与编译器**：Autra **不随包分发**官方 AUTOSAR XSD／MOD 受控资源或宿主 C 编译器工具链。日常配置、编辑与 C99 源码生成可完全离线使用；执行本机 ECU 编译与虚拟运行需由用户自行提供对应宿主工具链（`CMake`、`Ninja` 与 C 编译器）。
- **商标声明**：Autra 为独立开源项目，不使用 AUTOSAR 官方商标。
- **参与方式**：本项目由维护者主导开发，不接受未经邀请的外部 Pull Request；欢迎通过 GitHub Issues 报告缺陷或提出建议，安全漏洞请按 [安全报告指南](SECURITY.zh-CN.md) 提交。

---

## 文档导航

| 文档 | 说明 |
| --- | --- |
| [产品基线](PRODUCT.zh-CN.md) | 稳定产品事实、核心原则与能力边界 |
| [架构总览](docs/architecture/README.md) 与 [ADR](docs/adr/) | 系统架构、目录所有权不变量与关键设计决策 |
| [产品与技术路线](docs/architecture/roadmap.md) | 阶段目标与长期演进方向 |
| [主机运行时说明](runtime/README.md) | C99 运行接口、CAN／CAN FD 数据通路与诊断限制 |
| [受控 OS 目标](runtime/os/README.md) | 定制 FreeRTOS SC1 内核、补丁与平台范围 |
| [标准基线](docs/standards/README.md) | 固定 R24-11 规范版次与模块义务索引 |
| [环境配置指南](docs/development/environment.md) | 本地开发前置依赖与平台配置 |
| [测试与验证指南](docs/development/testing/README.md) | 分层测试体系、质量门禁、原生验证与[覆盖率报告](docs/development/testing/coverage.md) |
| [发布与 OTA 说明](docs/development/releasing.md) | `stable`／`nightly` 双通道 CI 发行与签名更新 |
| [界面设计规范](DESIGN.zh-CN.md) | 桌面工作台视觉体系与组件规范 |
| [贡献指南](CONTRIBUTING.zh-CN.md) | 提交流程、版本基线与仓库规范 |
| [官方规范资料入口](docs/official/README.md) | 可选官方对照测试的本地档案存放与限制说明 |

---

## 许可证

项目原创源码与文档采用 [Apache-2.0](LICENSE) 许可，版权声明见 [NOTICE](NOTICE)。第三方组件保留各自原有许可证；用户配置与应用代码的许可由其权利人自行决定。生成的 ECU 工程包附带项目许可证与声明，分发范围与合规细则详见 [许可说明](docs/development/licensing.md)。
