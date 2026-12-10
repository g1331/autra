# 目标、工具链与交付

**规划边界：**按 [ADR 0022](../adr/0022-reference-ecu-before-mcu.md)，主机功能与[交互式主机仿真](roadmap.md)先独立发展，真实 MCU 接入可以后移。通用驱动接口、设备／存储模型和软件恢复在前序实现；目标阶段负责具体芯片／板卡绑定与真实证据。以下当前目标及交付能力不由该规划扩展推定。

本篇属于[架构](README.md)：标注“目标（实施中）”的内容尚未在 `master` 落地，其余描述当前代码；决定的背景与取舍见 [ADR](../adr/)。

## 目标与工具链边界

| 项 | 当前固定值 |
| --- | --- |
| 主机目标 | `windows-x64-controlled-v1`（MinGW-w64 GCC，PE/TLS）；`linux-x64-controlled-v1`（GCC/Clang，ELF／pthread） |
| 工具链发现 | 默认从 `PATH` 自动发现 `gcc`/`clang`、`cmake`、`ninja`、`ctest`（可按需以环境变量覆盖） |
| 内核 | FreeRTOS V11.3.1（MIT），定制补丁已直接合入 `third_party/freertos/`，构建期零 `git apply` |
| 工作台 | Rust 由 `rust-toolchain.toml` 固定；npm／Cargo／uv 锁文件 |
| C 分析 | Cppcheck 2.21.0 `--addon=misra --inline-suppr` 单树 0 未豁免告警，见 [测试说明](../development/testing/generated-c.md) |

- 目标、内核源码与许可均在仓库内固定版本与摘要，不在构建时拉取浮动版本。原生工具链从 `PATH` 自动发现并校验可用性与目标 ABI（不再锁死宿主机编译器二进制 SHA-256），错误宿主或工具不可用时明确失败。
- **证据按层取得，不互相借用：**浏览器／mock、原生 Tauri／IPC、安装包、离线接收者、主机 ECU 行为、MCU 实时性／ISR／内存段各自取证；未运行记为未执行，失败记为失败。Windows 结果不代替 Linux，主机结果不代替 MCU。
- macOS 原生构建、bundle 与 IPC 未验证。Windows（`nsis` + `msi`，nightly 仅 `nsis`）与 Linux（`deb` + `AppImage`）由 `.github/workflows/release.yml` 统一构建发布，但网络隔离下的安装包验收独立于 build／test。
- 首个硬件候选为 FRDM-A-S32K344，**尚非已验证目标**。供应商 RTD 所标 AUTOSAR 版次若不同于 R24-11，须显式检查 ECUC、配置结构、公开接口与生成物的转换边界；驱动许可与再分发条件单独记录。
- AP（Adaptive Platform）只保留版次与平台边界，未取得真实 AP 工件与运行样本前不合并 CP／AP 模型。

## 交付与离线接收

交付工程按目录所有权包含生成源码（`generated/`）、受信运行时资产（`bsw/`、`mcal/`、`os/`、`kernel/`、`integration/`）、用户输入快照（`inputs/`、`meta/`）、用户自维护应用目录（`app/`）、`target.json` 与标准 `CMakeLists.txt`。`CMakeLists.txt` 默认导出 `compile_commands.json` 并注册 `ecu_probe` 的 CTest 用例。接收方仅需 C 编译器、CMake 和 Ninja 即可在独立构建目录完成编译与 `ctest`，无需 Python、Git、Rust、Node 或源码仓库。可在交付根目录下用 `cmake -S . -B build -G Ninja` 配置，IDE 也可使用 `cmake-build-debug/`；CMake 拒绝将构建目录设为源码根、生成器管理的目录或 `app/`，也拒绝在这些受控目录下构建。详见 [runtime/README.md](../../runtime/README.md)。

重生成时保留交付根目录，逐层替换生成器管理的文件与目录，并移除其中的过期工件。发布失败时恢复已替换的层。已有 `app/` 源码和 `.gitignore` 保持原位，`.git/`、IDE 设置、构建树及其他用户目录由用户维护。缺少 `.gitignore` 时，交付默认忽略 `build*/`、`cmake-build-*/` 和 `.cache/`。实现描述保留在 `generated/descriptions/` 的 ARXML 文件中，模块说明见[仓库标准文档](../standards/bsw-general/README.md)。

`core-assets` 构建时扫描运行时源码目录，从 OS 主机端口路径推导目标归属，并按路径排序嵌入资产字节和 SHA-256。FreeRTOS 内核、端口和许可证文件按各自的固定清单核验。详见[交付资产](../development/assets.md)。

当前交接格式为 `autosar-workbench-handoff-v5`，交接元数据以 `meta/handoff.json` 为准。旧 v5 包的 `target.json` 可能包含一份重复字段，导入时读取独立的交接元数据。生产者版本和规则表摘要用于追溯。导入校验成员路径、快照摘要（含 `app/`）及扩展定义，再用当前工作台规则重建计划。未知交接格式可通过原始 ARXML 建立新工程。

工程清单支持 v1 和 v2。v1 原有的 ARXML 成员、应用槽位及扩展接受声明按 v2 结构读入，新增可选字段使用缺省值。打开保留原件，重新写出清单时使用当前格式。v2 的未知顶层扩展字段会保留，未知格式版本会明确拒绝。

持久化、交付或协议格式的结构或取值域发生不兼容变化时分配新版本号。模板 ID、生成方 ID 和消息键等内部标识保持稳定。

| 格式 | 载体 | 版本 |
| --- | --- | --- |
| `autosar-workbench-handoff` | 包内 `meta/handoff.json` | v5 |
| `autosar-ecu-integration`；计划描述 `formatVersion` | 包内 `meta/integration.json` | v4；4 |
| `autosar-component-contract` | 组件契约包 `contract.json`、ECU 包 `meta/contract.json` | v2 |
| `autosar-build-target` | 包内 `target.json` | v4 |
| `autosar-ecu-test-inputs` | 包内 `meta/verification-inputs.json` | v2 |
| 工程清单 `formatVersion` | 用户工程 `workbench-project.json` 或 `.autra` 清单 | 写入 2，读取 1／2 |
| 扩展目录 `formatVersion` | 外部 `catalog.json` | 1 |
| profile `singlecore-ecu-v1`；target `windows-x64-controlled-v1`、`linux-x64-controlled-v1` | 工程、设置、交付包 | v1 |
| `HostBatchV2`、`HostBatchV3` | 主机批处理协议 | v2、v3 |

## HostBatch V2 记录与包身份

[ADR 0028](../adr/0028-r11-communication-contract.md) 定义了 `HostBatchV2` 协议与包身份契约。`HostBatchV2` 在 `BEGIN` 前要求显式版本握手，帧包含 `channel`、`STANDARD`／`EXTENDED`、`fd`、裸 ID、字节长度和 payload；`OUT` 保留 `epoch`／`sequence`／`ticket`／`PDU`，并记录完整线帧。当前接纳配置范围内的多路 CAN 通道、11／29 位混合 ID 以及 Classical（`fd=0`，0–8 字节）与 CAN FD（`fd=1`，最高 64 字节）帧；验证输入（`meta/verification-inputs.json`）保存端点的方向、句柄、格式和物理通道路径，oracle 按完整输出集合和确认核对。
客户端收到 `READY HostBatchV2` 后发送 `PROTOCOL HostBatchV2`，收到
`PROTOCOL_OK HostBatchV2` 后用 `BEGIN <epoch>` 开始批次。例如
`RX 0 EXTENDED 0 536870911 2 a1b2` 表示通道 0 上的两字节扩展帧，以 `COMMIT` 提交。
ID 用十进制，数据用小写十六进制，零长度数据用 `-`。

配置 CAN 通道的目标发布 `READY HostBatchV3`，接受 `PROTOCOL HostBatchV3` 和 `PROTOCOL HostBatchV2`。V3 保留 V2 帧格式，并在批次内接受 `COMM <ComMChannelId> FULL|NO` 和 `MODE <CanControllerId> BUS_OFF|BUS_OFF_HOLD|BUS_OFF_CLEAR`。`COMM` 使用配置中专属于该通道的 ComM 用户，`MODE` 使用驱动控制器 ID。每个 V3 成功批次在 `COMMIT_OK` 前为各 CAN 网络发布一行 `NM_STATE epoch=<n> batch=<n> channel=<id> controller=<id> comm_state=<n> comm_mode=<n> cansm=<n> cannm=<n> bor_count=<n>`。状态值使用 ComM、CanSM 和 Nm 类型的数值，CAN/NONE 通道的 `cannm` 为 `0`。V2 会话继续使用原有的回执和命令。

旧记录、旧包及只改版本字符串的伪新包由协议、真实结构与目录所有权／交接身份检查明确拒绝，
提示从原 ARXML 重新生成，原件保留。
