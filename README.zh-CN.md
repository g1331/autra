<div align="center">
  <img src="ui/public/logo-app.png" width="112" alt="Autsaro 汽车图标">
  <h1>Autsaro</h1>
  <p>面向 AUTOSAR Classic 的配置与代码生成工作台</p>
  <p><sub>当前处于原型阶段，不具备生产可用性。</sub></p>
  <p>
    <a href="https://github.com/g1331/autsaro/actions/workflows/checks.yml?query=branch%3Amaster"><img src="https://github.com/g1331/autsaro/actions/workflows/checks.yml/badge.svg?branch=master" alt="master 分支的开发检查"></a>
    <a href="https://g1331.github.io/autsaro/coverage/c/"><img src="https://g1331.github.io/autsaro/coverage/c-lines.svg" alt="C 行覆盖率"></a>
    <a href="https://g1331.github.io/autsaro/coverage/c/"><img src="https://g1331.github.io/autsaro/coverage/c-branches.svg" alt="C 分支覆盖率"></a>
    <a href="https://g1331.github.io/autsaro/coverage/rust/"><img src="https://g1331.github.io/autsaro/coverage/rust-core.svg" alt="Rust core 行覆盖率"></a>
    <a href="https://g1331.github.io/autsaro/coverage/ui/"><img src="https://g1331.github.io/autsaro/coverage/ui-lines.svg" alt="UI 行覆盖率"></a>
    <a href="https://g1331.github.io/autsaro/coverage/python/"><img src="https://g1331.github.io/autsaro/coverage/python.svg" alt="Python 语句与分支覆盖率"></a>
  </p>
</div>

**简体中文** · [English](README.md)

[功能一览](#功能一览) · [能力范围](#当前支持) · [使用流程](#使用顺序) · [本地开发](#本地开发环境) · [验证](#代码质量检查) · [文档](#文档导航) · [许可](#许可证)

Autsaro 支持从内置模板创建 ECU 工程，或导入多份 ARXML；在同一工作区编辑配置、检查引用、预览保存差异，并生成独立 C99 源码工程。当前采用 AUTOSAR Classic R24-11。

日常配置与源码生成可离线使用，无需官方 XSD/MOD 或编译器。执行本机预检、构建和主机行为验证前，需要准备对应目标的工具链。

## 功能一览

<h3><img src="docs/images/icon-configuration.svg" width="22" alt=""> 配置编辑与引用检查</h3>

工程树按模块分组，采用统一单色技术图标并标出错误、警告与修改状态。未选定具体容器时，主工作区呈现 **信号通路概览**（`Com → PduR → CanIf → Can` 与诊断／系统模块）及 **CAN 报文矩阵**，点击节点或报文行即可定位到对应配置。选中容器后在参数表中直接编辑，支持按「全部／已修改／问题」筛选；按 Enter 应用单格或汇总为结构化待应用清单一起预览。检查器展示参数元信息与引用关系，不重复堆叠表格列；工程树与子容器行支持右键增删改名。

<a href="docs/images/workbench-configuration.png"><img src="docs/images/workbench-configuration.png" width="980" alt="CAN 配置工作区：左侧工程树、中间帧与信号表、右侧属性和引用检查器"></a>

多组件应用沿同一工程树和检查器编辑事件周期、组件实例引用及连接批次。创建各组件的应用源码前先预览初始化；后续生成读取用户源码形成快照，保留原工程中的源文件字节。

<a href="docs/images/workbench-component-editing-zh.png"><img src="docs/images/workbench-component-editing-zh.png" width="980" alt="多组件工程：已保存的定时事件、长对象名称和属性检查器中的周期"></a>

<table>
  <tr>
    <td width="50%" valign="top">
      <h3><img src="docs/images/icon-files.svg" width="22" alt=""> 多文件工程</h3>
      <p>在同一工程中组织应用、BSW、ECUC 与系统描述，查看各文件的来源角色。</p>
      <a href="docs/images/workbench-files.png"><img src="docs/images/workbench-files.png" width="480" alt="标准输入视图：七份 ARXML 文件及其来源角色"></a>
    </td>
    <td width="50%" valign="top">
      <h3><img src="docs/images/icon-validation.svg" width="22" alt=""> 校验与问题定位</h3>
      <p>结构、定义与生成检查的结果集中在一张问题表里，可以排序，也可以按严重度、模块和文本筛选。定位问题会直接聚焦到对应的参数格；被拒绝的修改会列出严重度、代码、消息、对象路径和来源文件。</p>
      <a href="docs/images/workbench-validation.png"><img src="docs/images/workbench-validation.png" width="480" alt="问题工具窗口：分域校验结果、基数错误与定位到真实来源操作"></a>
    </td>
  </tr>
</table>

## 当前支持

| 范围 | 支持内容 |
| --- | --- |
| 工程与 ARXML | 多文件导入、跨文件引用、内置模板、项目成员管理、分层基座／项目覆盖／变体与语义差异、安全保存 |
| 配置编辑 | 对象树、字段与引用检查、批量修改、实例结构、CAN 通道／FD／信号布局与变体编辑 |
| CAN 通信 | 主机多路 CAN 通道、11／29 位混合 ID、Classical 与 CAN FD 数据通路（64 字节填充）、8／16／32 位有符号／无符号及 Intel／Motorola 信号布局，以及跨通道直通 I-PDU 网关，经 Com、PduR、CanIf、CanTp 与 Can |
| 主机诊断 | 有限物理 Classical DoCAN：会话控制（0x10）、TesterPresent（0x3E）和 ReadDataByIdentifier（0x22，每次请求最多两个 DID），按接纳请求的物理连接返回 |
| 源码交付 | BSW、OS、RTE／应用接口、配置与独立 `CMakeLists.txt + Ninja + ctest` 离线工程包（接收方无需 Python） |

### AUTOSAR 模块覆盖

<a href="https://g1331.github.io/autsaro/architecture.svg"><img src="https://g1331.github.io/autsaro/architecture.svg" width="980" alt="AUTOSAR 分层视图：已交付的 CAN 协议栈，每个模块的环显示其 R24-11 条款的已核对比例，另标出主机替代实现与尚未提供的模块"></a>

每个环覆盖该模块 R24-11 SWS 的全部条目：已核对、已知差距、尚未核对，其余为所支持配置以外的条目。该图在 master 每次相关改动后由条款核算生成，不代表符合性结论。当前范围与演进方向见[产品与技术路线](docs/architecture/roadmap.md)。

诊断、主机 CAN FD 数据通路与多通道限制详见[运行时支持范围](runtime/README.md)。未支持的配置会保留为只读，或限制相关操作。保存和生成各有独立的检查条件。

当前运行目标为受控 Windows／Linux 主机环境，不提供真实 MCU、硬实时、功能安全或官方符合性认证；主机 CAN FD 验证证据不外推到真实 MCU 或 CAN FD 诊断。macOS 原生构建与 IPC 尚未验证，不提供本机虚拟 ECU。工作台可对已构建的 ECU 执行固定的主机验证，但暂不能交互式运行（[#65](https://github.com/g1331/autsaro/issues/65)）。

## 使用顺序

1. 在欢迎窗口从内置模板新建工程、从最近工程快速重新打开，或通过 ARXML 文件队列导入同一 ECU 的全部文件。
2. 在主工作台的信号通路与 CAN 报文矩阵中定位模块，或通过工程树检查参数与引用；批量修改先审阅整批影响，再应用。
3. 保存前查看文件差异并确认。预览不写磁盘；来源文件被外部修改后须重新导入。
4. 选择工程之外的目录交付源码。需要构建或主机验证时，再配置对应目标的工具链；构建目录与源码目录分开。

格式或档案不受支持的工程与交付包在打开时拒绝且不被修改；请重新创建工程并导入其 ARXML 文件。

未修改的来源文件保留原字节。重复生成时自动刷新生成器所属目录并保留 `app/` 下的用户源码，拒绝覆盖无关目录；应用与来源变化会使已有预检、生成确认和下游结果失效。

## 界面主题与语言

工作台采用炭黑钴蓝（深色）与瑞士纸白（浅色）双主题 Islands 布局。在“设置 → 外观”中可选择外观主题（跟随系统／浅色／深色）与界面语言（跟随系统／简体中文／English）；选择后即时预览，保存后在下次启动恢复，未保存关闭则恢复原选择。跟随系统时，中文环境使用简体中文，其他环境使用英文。

语言覆盖界面、操作反馈及软件自身的错误、校验说明和修复建议。AUTOSAR 标识符、用户对象名、路径、ARXML、生成源码和外部工具原始日志保持原文；切换语言不改变工程、字段草稿或校验／生成结果。操作系统提供的文件对话框控件使用系统语言。

本页提供完整[英文版本](README.md)。链接的技术文档保留各自原有语言。

## 本地开发环境

本项目由维护者主导开发，不接受未经邀请的外部 Pull Request；维护者和受邀协作者通过 PR 流程提交改动。欢迎通过 Issue 报告缺陷或提出需求；安全漏洞请按[安全报告指南](SECURITY.zh-CN.md)提交。

准备 Node 和 npm 后，在仓库根目录安装前端依赖并启动开发服务器。版本范围见 [贡献指南](CONTRIBUTING.zh-CN.md)。

~~~sh
npm ci --prefix ui
npm run dev --prefix ui
~~~

浏览器可开发界面和前端逻辑；完整文件操作及 IPC 使用桌面应用。Rust 核心和桌面开发需另准备 [平台依赖与本地配置](docs/development/environment.md)，随后运行 `npm run tauri --prefix ui -- dev`。

`.node-version` 和 `.python-version` 提供默认版本选择；支持范围由 [ui/package.json](ui/package.json) 和 [pyproject.toml](pyproject.toml) 声明，Rust 由 [rust-toolchain.toml](rust-toolchain.toml) 管理。依赖由 Cargo/npm/uv 锁文件固定。正常开发与严格原生验收的版本要求分别说明。官方 XSD/MOD/样例仅用于对应资源测试，不是 UI、内置配置测试或普通应用使用的前置条件。

## 代码质量检查

~~~sh
npm run test --prefix ui
npm run build --prefix ui
uv run --locked python -B -m unittest discover -s tests/python
cargo test --locked -p autosar-config-core
~~~

这些命令直接运行对应工具，失败会保留其诊断与退出状态。Python 工具先执行 `uv sync --locked`。增量格式检查使用 `autosar_tooling quality --base <基准提交>`，本地未指定基准时检查相对 HEAD 的待提交改动。`quality` 同时拒绝仓库路径和文本中的开发计划编号，决定记录、路线图和上游原样内容除外。

基础测试、官方对照、原生运行及 GUI/安装包验收分别执行，见 [测试指南](docs/development/testing/README.md)。完整资源与原生检查使用 `uv run --locked python -m autosar_tooling verify --scope all --base <基准提交>`；缺失或未运行的层不显示为通过。

覆盖率徽章链接到 master 最新发布的 Linux 报告。C 行与分支覆盖率统计 `runtime/{bsw,ecu,host,os}/{src,include}` 中实际插桩的项目自有代码和生成 C，排除 FreeRTOS 原件、应用源码和测试夹具。Rust 和 UI 分别显示 `core/` 和 `ui/src/` 的行覆盖率。Python 合计 `tools/python/src/` 的语句与分支覆盖率。测试集和测量细节见[覆盖率报告](docs/development/testing/coverage.md)。

## 构建与分发

在已准备平台依赖的原生宿主上运行：

```sh
npm run tauri --prefix ui -- build
```

产物位于 `target/release/bundle/`。Windows 配置 NSIS 与 MSI（`stable` 通道发布 NSIS + MSI，`nightly` 通道发布 NSIS），Linux 配置 deb／AppImage；macOS 配置 app／dmg，但原生验证与公证尚未完成。双通道 GitHub Releases（`stable`／`nightly`）与应用内签名 OTA 更新由 `.github/workflows/release.yml` 统一管理，详见[发行说明](docs/development/releasing.md)。

安装后的应用不需要 Rust、Node、npm 或 uv。Windows 需要 WebView2，Linux 需要 WebKitGTK 4.1、Ayatana AppIndicator 和 libxml2。安装包不包含官方规范档案或编译器；ECU 构建与主机验证另需对应工具链。

## 项目结构

| 路径 | 职责 |
| --- | --- |
| `core/` | Rust 配置模型、ARXML 解析、代码生成与主机验证 |
| `src-tauri/` | Tauri 桌面后端 |
| `ui/` | React／TypeScript 配置界面 |
| `runtime/` | 随生成工程交付的 C99 主机运行时 |
| `scripts/` | 官方资料收集 |
| `tools/python/src/` | 开发质量检查、MISRA C 分析与进程监督工具 |
| `tests/` | Python 测试与隔离桌面场景 |
| `docs/` | 规范资料入口与技术文档 |

## 文档导航

| 文档 | 用途 |
| --- | --- |
| [贡献指南](CONTRIBUTING.zh-CN.md) | 开发与提交流程 |
| [环境配置](docs/development/environment.md) | 零环境变量本地配置与可选能力 |
| [测试指南](docs/development/testing/README.md) | 本地检查、测试分层及 CI |
| [主机运行时](runtime/README.md) | 运行接口、通信与诊断范围 |
| [受控 OS 目标](runtime/os/README.md) | 内核、补丁、工具链与平台范围 |
| [规范资料入口](docs/official/README.md) | 本地规范档案的位置与分发限制 |
| [架构](docs/architecture/README.md)与 [ADR](docs/adr/) | 当前架构、所有权不变量与重要决定 |
| [标准基线](docs/standards/README.md) | 固定版次与模块义务索引 |
| [路线图](docs/architecture/roadmap.md) | 产品阶段与演进方向；任务见 GitHub Issues |
| [界面设计](DESIGN.zh-CN.md) | 视觉与组件规范 |

## 许可证

项目原创代码与文档采用 [Apache-2.0](LICENSE)，版权声明见 [NOTICE](NOTICE)。第三方组件保留各自许可证；用户配置与应用代码的许可由其权利人决定。生成工程附带项目许可证和声明，具体范围及分发要求见 [许可说明](docs/development/licensing.md)。
