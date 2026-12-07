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
  <img src="docs/images/autra-architecture-light.png" width="100%" alt="Autra 活体分层架构全景画布：展示应用层 SWC、RTE、Classic AUTOSAR BSW 模块与虚拟主机运行时的实时信号通路高亮">
</picture>

<br>

**Autra** 将自有 **Classic AUTOSAR R24-11** C99 基础软件栈与桌面工程工作台融为一体，覆盖可视化配置、`.dbc`／`.arxml` 双向流转、独立 `CMake` 工程交付以及工作台内 **交互式虚拟 ECU 运行与 UDS 诊断测试台**。日常配置、校验与 C99 源码生成完全离线运行，无需官方 AUTOSAR XSD／MOD 受控档案或预装编译器。

---

## 为什么选择 Autra

- **活体分层架构全景导航** — 通过可交互的 `Application SWCs → RTE → BSW → Virtual Host Runtime` 分层架构画布 10 分钟上手，悬停即可点亮实时信号与诊断通路；所有高频业务视图与底层标准 AUTOSAR ECUC／ARXML 模型保持单一事实来源双向同步。
- **DBC 导入与按通道导出** — 无缝对接既有整车通信矩阵：支持多通道 `.dbc` 文件导入、ECU 节点选择与冲突预检，在工作台可视化编辑后，可按通道导出干净的 `.dbc` 文件。
- **居中 8／64 字节信号位图与 Git 风格差异预览** — 在居中宽阔主舞台中行内编辑 Classical CAN 与 CAN FD（最高 64 字节）帧与信号布局，实时检测位域重叠与 DLC 越界，并配齐诊断与调度视图；保存前提供红绿高亮 Git Diff 与业务语义摘要，确认后再写盘。
- **独立 C99／CMake 交付与交互式虚拟 ECU 测试台** — 一键生成零 Python 依赖的离线 `CMakeLists.txt + Ninja + CTest` 工程包，目录所有权隔离保护 `app/` 用户源码；并可直接在工作台内编译启动虚拟 ECU（`HostBatchV2`），实时激励 CAN／CAN FD 信号与交互式 UDS 诊断。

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

在工作台内直接编译并运行生成的 C99 + FreeRTOS SC1 虚拟 ECU。支持信号滑块与物理值激励、实时编码负载预览、虚拟时钟单步推进、跨通道网关转发观测、控制器模式切换，以及 `0x10`／`0x3E`／`0x22` UDS 快捷与自定义报文收发（完整呈现肯定响应与 ISO 14229-1 否定响应码）。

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
| **Nightly** *（最新体验版）* | Windows（`NSIS`）、Linux（`AppImage`／`deb`） | 应用内签名 OTA（`nightly` 通道） | [下载 Nightly 最新版](https://github.com/g1331/autra/releases/tag/nightly) |
| **Releases** *（正式版通道）* | Windows（`NSIS`／`MSI`）、Linux（`AppImage`／`deb`） | 应用内签名 OTA（`stable` 通道） | [查看全部 Releases](https://github.com/g1331/autra/releases) |

### 4 步极速闭环路径

1. **新建或导入** — 在欢迎页选择内置标准 ECU 模板、导入一份或多份 `.dbc` 通信矩阵（选择目标 ECU 节点），或打开多文件 `.arxml` 工程。
2. **可视化配置** — 从活体架构画布直达通信、诊断与调度视图，行内编辑 CAN／CAN FD 信号位图与参数，并在 Git 风格保存差异中确认改动。
3. **生成并构建** — 选择工程外目录生成独立离线 `C99 + CMake + Ninja + CTest` 工程包；重复生成仅刷新生成器目录并保留 `app/` 下的用户源码。
4. **测试台实时收发** — 打开 **交互式测试台**，一键构建并启动虚拟 ECU，激励 CAN／CAN FD 信号、观测网关转发，并交互验证 UDS `0x10`／`0x3E`／`0x22` 诊断服务。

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

### M1 已实测能力（Classic AUTOSAR R24-11）

| 领域 | 当前已验证支持 |
| --- | --- |
| **核心协议栈** | 自有 C99 Classic AUTOSAR R24-11 运行时：`Os`（定制 FreeRTOS SC1 单核）、`Rte`／`SchM`、`Com`、`PduR`、`CanIf`、`CanTp`、`Dcm`、`EcuM`、`BswM`、`Det` 及主机 `Can` 驱动 |
| **CAN 与 CAN FD** | 主机多路 CAN 通道、11／29 位混合 ID、Classical CAN 与 CAN FD 数据通路（最高 64 字节填充）、8／16／32 位有符号／无符号 Intel 与 Motorola 信号布局、跨通道直通 `PduR` I-PDU 网关 |
| **DBC 与 ARXML** | 多文件 `.arxml` 导入、分层基座／项目覆盖／变体配置、Git 风格差异预览与保字节保存、多通道 `.dbc` 导入（含 ECU 节点选择与冲突检查）与按通道 `.dbc` 导出 |
| **诊断（UDS / DoCAN）** | 有限物理 Classical DoCAN：`0x10` 会话控制、`0x3E` TesterPresent 与 `0x22` ReadDataByIdentifier（单次请求最多 2 个 DID，内置 `0xF186` 与完整 ISO 14229-1 NRC） |
| **交付与虚拟 ECU** | 离线独立 `CMakeLists.txt + Ninja + CTest` C99 工程包（接收方无需 Python）＋ 工作台内交互式虚拟 ECU 运行时（`HostBatchV2`），支持实时 CAN 激励与 UDS 交互测试 |
| **工作台体验** | 炭黑钴蓝（深色）与瑞士纸白（浅色）双主题、简体中文／English 独立语言切换、居中双栏壳层、活体架构全景导航及双通道签名 OTA 更新 |

### 后续规划路线（M2 预告）

| 规划方向 | 计划内容 *（M1 尚未启用）* |
| --- | --- |
| **M2-A · 诊断扩展与持久化存储** | 扩展 UDS 服务族（`0x2E` 写数据、`0x27` 安全访问、`0x31` 例程控制、`0x19` 读取 DTC、`0x14` 清除 DTC）、`Dem` 故障事件管理与 `NvM`／`MemIf`／`Fls` 掉电持久化存储 |
| **M2-B · 网络管理与总线生命周期** | 完整 AUTOSAR 总线网络管理与模式协调（`CanSM`、`ComM`、`CanNm`） |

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

- **主机运行边界**：当前运行目标为受控 Windows 与 Linux 主机环境，**不提供**真实 MCU 运行、硬实时保证、功能安全认证或官方 AUTOSAR 符合性认证；主机 CAN FD 验证证据不外推到真实 MCU 或 CAN FD 诊断。macOS 原生虚拟 ECU 构建与 IPC 尚未验证。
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
