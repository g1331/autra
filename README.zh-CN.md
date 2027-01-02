<div align="center">
  <img src="ui/public/logo-app.png" width="112" alt="Autra">
  <h1>Autra</h1>
  <p><strong>Classic AUTOSAR R24-11 车控基础软件栈（38 个 BSW / MCAL 模块 + RTE）、可视化配置工作台、无头 CLI 与交互式虚拟 ECU 平台。</strong></p>
  <p>
    <a href="README.md">English</a> · <strong>简体中文</strong>
  </p>
  <p>
    <a href="https://github.com/g1331/autra/releases"><img src="https://img.shields.io/github/v/release/g1331/autra?label=Release&color=2563eb" alt="GitHub Release"></a>
    <a href="https://github.com/g1331/autra/releases"><img src="https://img.shields.io/badge/Nightly-Windows%20%7C%20Linux-0f766e" alt="Nightly 每日构建"></a>
    <a href="https://github.com/g1331/autra/actions/workflows/checks.yml?query=branch%3Amaster"><img src="https://github.com/g1331/autra/actions/workflows/checks.yml/badge.svg?branch=master" alt="master 分支 CI 开发检查"></a>
    <a href="https://g1331.github.io/autra/footprint/"><img src="https://g1331.github.io/autra/footprint/badge-s32k144.svg" alt="S32K144 整包 Flash 与静态 SRAM 占用"></a>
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
  <img src="docs/images/autra-architecture-light.png" width="100%" alt="现代主题下的 Autra 工作台，项目树收起，Classic AUTOSAR 五层架构完整可见">
</picture>

<br>

**Autra** 将自有 **Classic AUTOSAR R24-11** C99 基础软件栈（**38 个 BSW / MCAL 模块 + RTE**）与桌面工程工作台、`autra` 无头命令行工具融为一体，覆盖可视化配置与多 SWC 装配、`.dbc`／`.ldf`／`.arxml` 双向流转、独立或 Config-Only `CMake` 工程交付，以及工作台内 **交互式虚拟 ECU 测试台与开放虚拟总线桥接**。日常配置、校验与 C99 源码生成完全离线运行，无需官方 AUTOSAR XSD／MOD 受控档案或预装编译器。

---

## 为什么选择 Autra

- **38 模块交互式分层架构全景、首日开箱体验与图形化多 SWC 装配** — 内置一键演示 ECU 与两步新建向导，数秒进入可运行工作流；沿 `Application SWCs → RTE → BSW → MCAL → Virtual Host Runtime` 架构画布（涵盖 `E2E`、`FiM` 与 `Xcp`）即时点亮 CAN、LIN、五层存储、看门狗与 I/O 链路，通过全模块智能 Problems 路由一键直达问题位置，并在主从分栏工作台内完成多 SWC / 多实例端口连线、Runnable 任务事件往返编排与跨通道网关映射，与底层标准 AUTOSAR ECUC／ARXML 保持单一事实来源双向同步。
- **CAN / CAN FD、LIN + LDF 与端到端保护（`E2E`）** — 支持多通道 `.dbc` 导入、ECU 节点选择、无损差量对比合入与按通道导出，并在工作台与 CLI 中自动识别 `.dbc`／`.ldf` 遗留编码（`GB18030`／`Windows-1252`／UTF-8）；内置 LIN 通道／报文／调度表可视化工作台（`LinIf / LinSM / LinTrcv / Lin`）与独立 `E2E` 端到端保护库（`P01`／`P02`／`P05` + `E2E_SM`）。
- **8／64 字节信号位图、深度诊断（`Dem`/`FiM`）、标定（`Xcp` + A2L）与虚拟滚动差异预览** — 行内编辑 Classical CAN 与 CAN FD（最高 64 字节）信号布局并实时检测重叠与 DLC 越界；支持 DID、安全访问、`Dem` 冻结帧（`0x19 04`）与老化、`FiM` 功能抑制联动 `Dem`、`0x28` 通信控制、`0x10 02 / 0x11` 编程会话交接、`Xcp` on CAN 在线标定与 A2L 导出、`NvM` 存储块及 `ODX-D` 导出；内置虚拟滚动代码／ARXML 查看器、步进撤销重做（`Ctrl+Z`／`Ctrl+Shift+Z`）与可折叠 Git 风格 ARXML 差异预览。
- **无头 `autra` CLI、外置芯片 SDK 接缝与标准 Allman C99 代码生成** — 通过 `autra` 命令（打包于 `autra-cli` 压缩包）在 CI 中执行无头校验、检视、DBC／LDF 导入（`import-dbc`、`import-ldf`）、DBC／ODX-D 导出（`export-dbc`／`export-odx`）、HTML／JSON／SARIF 报告与 `autra sdk-check`；交付统一 AUTRA 文件头横幅与 120 列 Allman C99 风格的独立离线 `CMakeLists.txt + Ninja + CTest` 工程包（配置 `Xcp` 时随交接包一并生成 A2L 标定文件，保留 `app/` 与可选 `app/` SWC 单测支架）及 `Config-Only / GenData`（`autra_gendata.cmake`）外置芯片 SDK 编译接缝，并引入 `arm-none-eabi-gcc` Cortex-M 裸机预算与 `QEMU Cortex-M` 中断抢占 CI 门禁。
- **确定性虚拟 ECU（Host SIL）与开放虚拟总线桥接 — 真协议栈运行，而非前端 Mock**：
  - **38 模块真 C99 协议栈 + 多任务抢占 FreeRTOS SC1 内核** — 直接通过 `CMake + Ninja` 编译运行生成的 C99 完整运行时（`Os`、`EcuM`、`BswM`、`Det`、`WdgM`、`WdgIf`、`FiM`、`Dcm`、`Dem`、`Xcp`、`NvM`、`MemIf`、`Fee`、`MemAcc`、`Fls`、`Crc`、`E2E`、`Com`、`PduR`、`LSduR`、`ComM`、`Nm`、`CanIf`、`CanTp`、`CanSM`、`CanNm`、`CanTrcv`、`LinIf`、`LinSM`、`LinTrcv`、`IoHwAb`、`Can`、`Lin`、`Dio`、`Adc`、`Gpt`、`Pwm`、`Wdg` 及 `RTE / SchM`），支持 Cat1/Cat2 ISR、多软硬件 Counter、任务栈保护页、纯 C `Unity` 单测（`just test-c`）与全目录 `clangd` 编译数据库。
  - **毫秒级确定性逻辑时钟 + 实时流式虚拟总线桥** — 确定性仿真完全解耦宿主墙钟抖动，稳定复现多帧 ISO-TP、`S3Server`、`0x27` 冷却、`CanSM` L1/L2 Bus-Off 恢复、`CanNm` 休眠唤醒、`WdgM` 监督与故障去抖；同时支持 Linux `SocketCAN` 与 Windows `python-can` 实时流式桥接、故障注入开关及 `.asc`／JSONL 帧日志回放。
  - **严格 `SchM` 独占区防护与五层存储链 `NvM → MemIf → Fee → MemAcc → Fls + Crc`** — 在主机侧直接捕获持锁跨模块调用与重入隐患，在双 Bank `Fee` 与异步虚拟 NOR `Fls` 上验证 `ShutdownOS -> Dem_Shutdown -> NvM_WriteAll()` 热重启与冷复位掉电持久化差异。

---

## 界面与功能画廊

工作台内置 5 套主题预设，默认使用现代（Modern）并跟随系统明暗模式。以下截图使用示例工程数据，在 Chromium 中以 1440 × 900 实拍，随 GitHub 外观切换现代浅色与深色。

### 38 模块交互式分层架构全景

架构画布默认收起项目树，应用层 SWC、RTE 与 BSW 调度器、BSW、MCAL 和虚拟主机运行时五层同屏可见。悬停在模块上可高亮关联路径，点击即可跳转。Classic AUTOSAR R24-11 的 38 个 BSW/MCAL 模块按功能分布在系统栏（`Os`、`EcuM`、`BswM`、`Det`、`Dem`、`FiM`、`Xcp`、`WdgM`、`WdgIf`）、存储栏（`NvM`、`MemIf`、`Fee`、`MemAcc`、`Crc`）、通信与诊断栏（`Com`、`E2E`、`Dcm`、`PduR`、`LSduR`、`ComM`、`Nm`、`CanSM`、`CanNm`、`CanTp`、`CanIf`、`CanTrcv`、`LinSM`、`LinIf`、`LinTrcv`）、I/O 栏（`IoHwAb`，旁附归属应用侧、不计入 38 个已交付模块的 `CDD` 占位入口）及 MCAL 驱动层（`Wdg`、`Gpt`、`Fls`、`Can`、`Lin`、`Dio`、`Adc`、`Pwm`）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-architecture-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-architecture-light.png">
  <img src="docs/images/autra-architecture-light.png" width="100%" alt="VehicleEcu 画布中的应用层 SWC、RTE、BSW、MCAL 和虚拟主机运行时">
</picture>

### 可视化通信矩阵与 8／64 字节信号位图

配置多通道 Classical CAN、CAN FD 和 LIN，查看跨通道 `PduR` 网关路由，无损合入 DBC 差量并按通道导出 DBC。选择 RX 或 TX 报文后，可行内编辑信号，核对 11／29 位 CAN ID 和 Intel／Motorola 字节序，配置 `ComSignalGroup` 与超时监控。64 字节 CAN FD 位图可一屏显示全部 512 位。选中字节后，按 `b7` 至 `b0` 位尺读取绝对位号，也可折叠尾部空闲字节。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-communication-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-communication-light.png">
  <img src="docs/images/autra-communication-light.png" width="100%" alt="RX 和 TX 报文、64 字节 CAN FD 位图与第 0 字节的 b7 至 b0 位尺">
</picture>

### 交互式虚拟 ECU 运行与 UDS 诊断测试台

在工作台中编译并运行 C99 + FreeRTOS SC1 虚拟 ECU。编译后的 BSW/MCAL 协议栈按毫秒级确定性逻辑时钟执行，启用 `SchM` 独占区保护和任务栈监测。左侧导航轨的绿点实时指示 ECU 正在运行。可激励 CAN／LIN 信号并预览编码载荷，步进或快进虚拟时间，通过 `SocketCAN`／`python-can` 桥接外部总线，观察跨通道网关转发。在总线监视器中固定参考帧，再选中当前帧，双游标对齐离散事件并显示有符号时间差（±Δt）。还可使用 5 页签 UDS 控制台（`0x10`–`0x85`，含 `0x28`、`0x19 04` 冻结帧及 `0x10 02 / 0x11`），对比热重启与模拟掉电冷复位后的虚拟 NOR 持久化结果。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-testbench-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-testbench-light.png">
  <img src="docs/images/autra-testbench-light.png" width="100%" alt="运行中的虚拟 ECU，双游标标出固定的参考帧、选中的当前帧及有符号时间差">
</picture>

### 源码交付与 Git 风格差异预览

导出 ECU 交接包前，可在树形或列表视图中核对新增（`A`）、修改（`M`）、删除（`D`）和保留（`P`）的文件。可通过虚拟滚动浏览完整源码，或在统一与左右对照视图中查看红色删除行、绿色新增行和行内词级高亮，未改动的上下文可折叠。保存配置前还可单独查看非破坏性的 Git 风格 ARXML 差异预览和业务语义摘要，未修改文件逐字节保持原样。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/autra-diff-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/autra-diff-light.png">
  <img src="docs/images/autra-diff-light.png" width="100%" alt="交付预览中的 A、M、D、P 文件标记与 Com_PBcfg.c 红绿差异">
</picture>

---

## 3 分钟快速上手

### 下载桌面安装包与 `autra` CLI

预编译桌面安装包与 `autra-cli` 压缩包均无需安装 Rust、Node 或 Python（Windows 桌面端需系统内置 WebView2；Linux 桌面端需 WebKitGTK 4.1、Ayatana AppIndicator 与 `libxml2`）。

| 通道 | 支持平台 | 更新方式 | 下载入口 |
| --- | --- | --- | --- |
| **Nightly** *（最新体验版）* | Windows（`NSIS`）、Linux（`AppImage`／`deb`）、`autra-cli` 压缩包 | 版本化发布 + 带实时进度的签名 OTA（`nightly` 通道） | [下载 Nightly 最新版](https://github.com/g1331/autra/releases) |
| **Releases** *（正式版通道）* | Windows（`NSIS`／`MSI`）、Linux（`AppImage`／`deb`）、`autra-cli` 压缩包 | 带实时进度的签名 OTA（`stable` 通道） | [查看全部 Releases](https://github.com/g1331/autra/releases) |

### 4 步极速闭环路径

1. **新建或导入** — 在欢迎页一键打开内置演示 ECU 或经两步新建向导启动工程、导入或差量合入 `.dbc`／`.ldf` 通信输入（自动识别遗留编码），或打开多文件 `.arxml` 工程（亦可在 CI 中用 `autra validate` 无头校验）。
2. **可视化配置与装配** — 从 38 模块架构画布（含 `E2E`、`FiM` 与 `Xcp`）直达通信、LIN、诊断、存储与调度视图，图形化完成多 SWC 端口连线、主从分栏 Runnable 编排与网关映射，支持 `Ctrl+Z`／`Ctrl+Shift+Z` 步进撤销重做，并在可折叠 Git 风格保存差异中确认改动。
3. **环境自检与生成** — 运行 **Toolchain Doctor**（外置芯片 SDK 场景可用 `autra sdk-check`），再交付独立离线 `C99 + CMake + Ninja + CTest` 工程包或 `Config-Only / GenData` 纯配置输出；重复生成保护 `app/` 用户源码。
4. **确定性虚拟运行与诊断** — 打开 **交互式测试台**，编译并启动确定性虚拟 ECU，激励 CAN／LIN 信号、按需连接 `SocketCAN`／`python-can`、验证 UDS `0x10`–`0x85` 诊断服务，并测试五层存储热重启与冷复位掉电持久化。

### 从源码构建

先按 [环境配置指南](docs/development/environment.md) 准备本地平台依赖（工具链版本要求见 [贡献指南](CONTRIBUTING.zh-CN.md)），再安装一次前端依赖：

```sh
npm ci --prefix ui
```

- **浏览器前端预览（仅界面）** — 在 `http://127.0.0.1:1420` 启动 Vite（`strictPort: true`）：

  ```sh
  npm run dev --prefix ui
  ```

- **完整 Tauri 桌面工作台联调与打包** — `src-tauri/tauri.conf.json` 的 `beforeDevCommand` 会自动启动 `npm --prefix ../ui run dev` 并复用同一固定端口 `1420`（`strictPort: true`）。启动桌面联调（`npm run tauri --prefix ui -- dev` 或 `cargo tauri dev`）前请先停掉独立的浏览器预览进程，避免撞端口冲突：

  ```sh
  npm run tauri --prefix ui -- dev
  npm run tauri --prefix ui -- build
  ```

- **无头 CLI**（可执行命令为 `autra`，Cargo 包名为 `autra-cli`）：

  ```sh
  cargo run --locked -p autra-cli -- --version
  ```

---

## 能力边界与架构总览

Autra 严守 **“所见即真实已验证能力”** 原则，如实区分当前已落地范围与后续规划。

### 当前已实测能力（`v0.5.0` 基线 + `v0.6.0` 核心能力 · Classic AUTOSAR R24-11）

| 领域 | 当前已验证支持 |
| --- | --- |
| **核心协议栈（38 个 BSW / MCAL + RTE）** | 自有 C99 Classic AUTOSAR R24-11 运行时，累计交付 **38 个 BSW / MCAL 模块 + RTE**：系统服务（`Os` 多任务抢占 FreeRTOS SC1 内核、Cat1/Cat2 ISR、多 Counter/Alarm/ScheduleTable 与执行栈保护、`EcuM`、`BswM`、`Det`、`WdgM`、`WdgIf`、`FiM`）；诊断与标定（`Dcm`、`Dem`、`Xcp` on CAN + A2L 导出）；五层存储与校验库（`NvM`、`MemIf`、`Fee`、`MemAcc`、`Fls`、`Crc`、`E2E` `P01`/`P02`/`P05` + `E2E_SM`）；通信与 CAN（`Com`、`PduR`、`LSduR`、`ComM`、`Nm`、`CanIf`、`CanTp`、`CanSM`、`CanNm`、`CanTrcv`、`Can`）；LIN（`LinIf`、`LinSM`、`LinTrcv`、`Lin`）；I/O 与外设 MCAL（`IoHwAb`、`Dio`、`Adc`、`Gpt` 含 `Os` 硬件 Counter 绑定、`Pwm`、`Wdg`）；以及多 SWC / 多实例事件触发 `RTE / SchM` |
| **CAN / CAN FD、LIN、`E2E` 与网络管理** | 多路 Classical CAN 与 CAN FD（最高 64 字节、`ComSignalGroup`、`BOOLEAN`/`FLOAT32`/`UINT8_N`、`QueuedReceiverComSpec`、`DIRECT/MIXED` 发送、`MDT`、Rx Deadline 联动 `Dem`、独立 `E2E` 库 `P01`/`P02`/`P05` + `E2E_SM` 委托 `Com` 保护、`CanIf` 发送缓冲／Range-Mask 过滤／CDD 直通、`CanTp` `0x7DF` 与 `BS > 0`、跨通道 `PduR / LSduR` 网关）、`CanSM` L1/L2 Bus-Off 恢复、`CanNm / Nm / ComM / CanTrcv`、`LinIf / LinSM / LinTrcv / Lin` 全栈与 `.ldf` 导入／调度表工作台；另含独立于 123 项 R24-11 SWS 清单之外的洁净室伴随 **OSEK Direct NM 2.5.3（`OsekNm` / ISO 17356-5）** C99 运行时、`/AUTOSAR_Autra/EcucDefs/OsekNm` 伴随 Schema、基于 R24-11 `NmGenericBusNmConfig` 的 `CanNm + OsekNm` 按通道双 BusNm 共存、网络管理面板配置器与架构画布伴随卡片 |
| **DBC、LDF、ARXML 与图形化装配** | 多文件 `.arxml` 导入、分层基座／项目覆盖／变体配置、可折叠 Git 风格差异预览／虚拟滚动查看器与保字节保存、无损 `.dbc` 差量对比合入与按通道导出、`.ldf` 导入与 `GB18030`／`Windows-1252`／UTF-8 编码自动检测、主从分栏任务／事件与图形化多 SWC 端口连线（支持 Runnable 往返编排）及网关装配，以及工作区步进撤销重做（`Ctrl+Z`／`Ctrl+Shift+Z`） |
| **诊断深化、`FiM`、`Xcp` 与五层掉电持久存储** | 物理与功能寻址 DoCAN UDS（`0x10`／`0x11`／`0x14`／`0x19` 含 `0x19 04` 冻结帧／`0x22`／`0x27`／`0x28`／`0x2E`／`0x31`／`0x3E`／`0x85`）与 ISO 14229-1 NRC、主动 UDS Client、`Dem` DTC 状态解析与老化、`FiM` 功能抑制管理（联动 `Dem` 与 RTE）、`Xcp` on CAN 白名单在线标定与 A2L 导出、`ODX-D` 导出，以及五层存储链 `NvM → MemIf → Fee → MemAcc → Fls + Crc` 热重启／冷复位掉电持久化 |
| **确定性 SIL、开放虚拟总线与裸机门禁** | 工作台内确定性虚拟 ECU（真 C99 协议栈 + FreeRTOS SC1 内核、毫秒级逻辑时钟、严格 `SchM` 防护）、Linux `SocketCAN`／Windows `python-can` 实时流式虚拟总线桥与故障注入开关及 `.asc`／JSONL 日志回放、统一 AUTRA 文件头横幅与 120 列 Allman C99 规范代码、纯 C `Unity` 单测（`just test-c`），以及 `arm-none-eabi-gcc` Cortex-M 裸机预算与 `QEMU Cortex-M` 硬件中断抢占 CI 门禁 |
| **无头 `autra` CLI、外置 SDK 接缝与工作台体验** | `autra` 无头 CLI（`validate`、`inspect`、`generate`、`export-dbc`、`export-odx`、`import-dbc`、`import-ldf`、`sdk-check`、HTML／JSON／SARIF 报告）、独立离线 `CMake + Ninja + CTest` 与 `Config-Only / GenData`（`autra_gendata.cmake`）双模式交付及可选 `app/` SWC 单测支架、外置芯片 SDK／MCAL 导入校验向导、首日一键演示 ECU 与两步新建向导、Sticky-Scroll 对象树、全模块智能 Problems 路由、四档深浅主题 IDE 壳层、全局缩放、标签拖拽、通知中心、中英双语、Toolchain Doctor 与签名 OTA |

### 演进路线（M1–M5）

| 里程碑 | 状态 | 核心范围与重点方向 |
| --- | --- | --- |
| **M1（`v0.1.0`）** | 已发布 | 统一配置工作台、双通道 CAN／CAN FD 与 DBC 往返、首批 10 个 BSW 模块、单核 FreeRTOS SC1、交互式虚拟 ECU 测试台、`.autra` 工程与双通道 OTA |
| **M2（`v0.2.0`）** | 已发布 | 实用级 UDS（`0x10`–`0x85`）、`Dem` DTC 解析、双 Bank `Fee` + 虚拟 NOR `Fls` + `NvM`／`Crc`、`CanSM`／`CanNm`／`Nm` 与 L1/L2 Bus-Off 恢复（**19 个 BSW / MCAL + RTE**）、无损 DBC 差量合入、Undo/Redo、Toolchain Doctor、四档色阶 IDE 壳层与零 `clang-tidy` 基线 |
| **M3 + M4（`v0.4.0`）** | 已发布 | **主线核心功能闭环（35 个 BSW / MCAL + RTE）**：多任务抢占 SC1 OS（ISR1/2、多 Counter/Alarm/ScheduleTable）、多 SWC / 多实例事件触发 RTE 与图形化端口／网关装配；CAN 与 UDS 深度能力（`ComSignalGroup`、`QueuedReceiverComSpec`、`DIRECT/MIXED`、Rx Deadline → `Dem`、`CanTp` `0x7DF`/`BS > 0`、`CanIf` Range/Mask 与 CDD、`Dem` 冻结帧与老化、`0x28`、`0x10 02 / 0x11`、主动 UDS Client、`ODX-D`）；`LIN + LDF`（`LinIf`/`LinSM`/`LinTrcv`/`Lin`）、标准 `EcuM`、`WdgM`/`WdgIf`/`Wdg`、`CanTrcv`、`Gpt`、`IoHwAb`/`Dio`/`Adc`/`Pwm` 与五层存储链（`NvM → MemIf → Fee → MemAcc → Fls + Crc`）；开放虚拟总线桥接（`SocketCAN`／`python-can`）；`autra` 无头 CLI、`Config-Only / GenData` 与外置芯片 SDK 接缝、`app/` SWC 单测支架及 `arm-none-eabi-gcc` + `QEMU Cortex-M` 裸机门禁 |
| **`v0.5.0`** | 已发布 | **38 模块扩展、首日开箱体验与全站 UI 精雕**：新增独立 `E2E`（`P01`/`P02`/`P05` + `E2E_SM`）、`FiM` 功能抑制（联动 `Dem` 与 RTE）与 `Xcp` on CAN + A2L 导出（**38 个 BSW / MCAL + RTE**）；落地一键演示 ECU 与两步新建向导、虚拟滚动代码／ARXML 预览与可折叠 Git 差异、IDE 壳层精雕（Sticky-Scroll 树、清爽底部抽屉、零冗余装饰色条）、DBC／LDF 编码自动检测、全模块智能 Problems 路由与 Runnable 往返编排，以及统一 AUTRA C 头文件横幅与 120 列 Allman C99 规范格式 |
| **`v0.6.0`** | 核心已在 `master` 落地 | **伴随协议栈与双 BusNm 共存**：交付洁净室伴随 **OSEK Direct NM 2.5.3（`OsekNm` / ISO 17356-5）** C99 运行时、`/AUTOSAR_Autra/EcucDefs/OsekNm` 伴随 Schema、基于 R24-11 `NmGenericBusNmConfig` 的双 BusNm（`CanNm + OsekNm`）按通道共存、网络管理面板配置器与架构画布伴随卡片（独立于 123 项 R24-11 SWS 清单之外核算，R24-11 已交付口径保持 **38 / 123 个 BSW / MCAL + RTE**） |
| **`v0.7.0`** | 规划中 | **平台无关纯 C99 静态 AUTOSAR OS 内核**：构建平台无关纯 C99 静态 AUTOSAR OS 核心与两级薄移植层（`Processor` / `Mcu`），平滑替代定制 FreeRTOS 内核与主机模拟层，让主机与车规 MCU 共享同一核心状态机 |
| **`v0.8.0`** | 进行中 | **全模块用户工作流交互跃迁**：告别传统 ARXML 表格套壳，落地一键 DBC 工程蓝图、一跳聚焦 SWC 拓扑与受限 Rx 信号到 SWC 原子建链、虚拟 ECU 历史 Trace 内联信号解码、全局 IDE 快捷键与各核心配置模块任务导向编排 |
| **M5（`v1.0.0`）** | 规划中 | **真车规 MCU 全模块物理层实证与正式分发**：在 `v0.4.0` / `v0.5.0` 验通的裸机与外置芯片 SDK 接缝上，将 38 个核心模块工程烧录至真实车规 MCU 开发板，完成物理 CAN／LIN 收发器、硬件级 Bus-Off 恢复、片上 Data Flash 擦写、硬件看门狗复位、休眠唤醒电流与硬实时中断端到端取证，并完成 Windows／Linux 正式代码签名与 `v1.0.0` 正式版发布 |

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

关于 Classic AUTOSAR R24-11 全部 123 个 BSW / MCAL 模块的完整边界归类（当前 `master` **38 个已交付**、**7 个 `v1.0.0` 核心规划**、**51 个 `v1.x+` 生态扩展**——含 CAN XL、位域与标准内存库、按需 MBD 数学库及后置 ISO 15118 充电栈——以及 **27 个明确不做／芯片原厂边界**；伴随规范 `OsekNm` 独立于 123 项 R24-11 SWS 清单之外核算），请参阅 [完整 R24-11 SWS 模块矩阵](https://g1331.github.io/autra/architecture-full.svg) 与 [产品与技术路线](docs/architecture/roadmap.md)。

### 边界与独立声明

- **主机仿真与软件门禁边界**：当前运行目标为受控 Windows 与 Linux 主机环境，并配套 `arm-none-eabi-gcc`／`QEMU Cortex-M` 软件裸机门禁。主机确定性虚拟 ECU、开放虚拟总线桥与 QEMU 运行仅验证协议行为、状态机逻辑、受控逻辑时序与 Cortex-M 中断抢占，**不替代**物理 MCU 电气特性、片上 Flash RWW 总线停顿、硬件看门狗复位、低功耗休眠唤醒电流、功能安全认证或官方 AUTOSAR 符合性认证。macOS 原生虚拟 ECU 构建与 IPC 尚未验证。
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
| [主机运行时说明](runtime/README.md) | C99 运行接口、CAN／CAN FD／LIN 数据通路与诊断限制 |
| [受控 OS 目标](runtime/os/README.md) | 定制 FreeRTOS SC1 内核、补丁与平台范围 |
| [标准基线](docs/standards/README.md) | 固定 R24-11 规范版次与模块义务索引 |
| [环境配置指南](docs/development/environment.md) | 本地开发前置依赖与平台配置 |
| [测试与验证指南](docs/development/testing/README.md) | 分层测试体系、质量门禁、原生验证与[覆盖率报告](docs/development/testing/coverage.md) |
| [发布与 OTA 说明](docs/development/releasing.md) | `stable`／`nightly` 双通道 CI 发行与签名更新 |
| [升级与迁移指南](docs/development/migration-and-compatibility.md) | 升级前备份检查、历史工程格式兼容、版本拒绝排查与双模式交付切换边界 |
| [外置芯片 SDK 与 Config-Only 编译接缝指南](docs/development/external-sdk-and-config-only-seam.md) | Apache-2.0 协议栈核与商业芯片 SDK 隔离、`autra_gendata.cmake` 接缝、`autra sdk-check` 与能力边界声明 |
| [界面设计规范](DESIGN.zh-CN.md) | 桌面工作台视觉体系与组件规范 |
| [贡献指南](CONTRIBUTING.zh-CN.md) | 提交流程、版本基线与仓库规范 |
| [官方规范资料入口](docs/official/README.md) | 可选官方对照测试的本地档案存放与限制说明 |

---

## 许可证

项目原创源码与文档采用 [Apache-2.0](LICENSE) 许可，版权声明见 [NOTICE](NOTICE)。第三方组件保留各自原有许可证；用户配置与应用代码的许可由其权利人自行决定。生成的 ECU 工程包附带项目许可证与声明，分发范围与合规细则详见 [许可说明](docs/development/licensing.md)。
