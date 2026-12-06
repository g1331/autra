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

- 目标、工具链、内核、补丁和许可逐项固定版本与摘要，不在构建时取浮动版本。错误宿主或工具身份不符明确失败，不降级到其他编译器。
- **证据按层取得，不互相借用：**浏览器／mock、原生 Tauri／IPC、安装包、离线接收者、主机 ECU 行为、MCU 实时性／ISR／内存段各自取证；未运行记为未执行，失败记为失败。Windows 结果不代替 Linux，主机结果不代替 MCU。
- macOS 原生构建、bundle 与 IPC 未验证。Windows MSI、Linux deb／AppImage 按各自平台配置，安装包验收独立于 build／test。
- 首个硬件候选为 FRDM-A-S32K344，**尚非已验证目标**。供应商 RTD 所标 AUTOSAR 版次若不同于 R24-11，须显式检查 ECUC、配置结构、公开接口与生成物的转换边界；驱动许可与再分发条件单独记录。
- AP（Adaptive Platform）只保留版次与平台边界，未取得真实 AP 工件与运行样本前不合并 CP／AP 模型。

## 交付与离线接收

交付工程按目录所有权包含生成源码（`generated/`）、受信运行时资产（`bsw/`、`os/`、`kernel/`、`integration/`）、用户输入快照（`inputs/`、`meta/`）、用户自维护应用目录（`app/`）、`target.json` 与标准 `CMakeLists.txt`。`CMakeLists.txt` 默认导出 `compile_commands.json` 并注册 `ecu_probe` 的 CTest 用例。接收方仅需 C 编译器、CMake 和 Ninja 即可在源码外目录完成编译与 `ctest`，无需 Python、Git、Rust、Node 或源码仓库；重新生成时自动保留 `app/` 下用户改动。详见 [runtime/README.md](../../runtime/README.md)。

当前交接格式为 `autosar-workbench-handoff-v5`。它封存工程清单 v2、规则身份、原始配置成员和启用及未启用的应用源码。旧 `autosar-workbench-handoff-v4`、`autosar-workbench-handoff-v3`、`autosar-workbench-handoff-v2`、`autosar-host-handoff-v1` 与 `autosar-ecu-handoff-v1` 在导入时拒绝，其 ARXML 源文件可导入新工程。

只有持久化、交付或协议格式带版本。格式的结构或取值域变化时版本加一，版本号不回收；旧版本按身份明确拒绝，不迁移。模板 ID、生成方 ID 和消息键等内部标识不带版本。

| 格式 | 载体 | 版本 |
| --- | --- | --- |
| `autosar-workbench-handoff` | 包内 `meta/handoff.json`、`target.json` 的 `nativeDelivery` | v5 |
| 所有权台账 `formatVersion` | 包内 `meta/workbench-ownership.json` | 3 |
| `autosar-ecu-integration`；计划描述 `formatVersion` | 包内 `meta/integration.json` | v3；3 |
| `autosar-component-contract` | 组件契约包 `contract.json`、ECU 包 `meta/contract.json` | v2 |
| `autosar-asset-inventory` | `runtime/contracts/assets.json` 及包内 `meta/assets.json` | v2 |
| `autosar-workbench-build-tool-inventory` | 包内 `tools/build-tool-inventory.json` | v2 |
| `autosar-build-target` | 包内 `target.json` | v4 |
| `autosar-ecu-test-inputs` | 包内 `meta/verification-inputs.json` | v2 |
| `autosar-os-generation-timing` | 包内 `meta/os-generation-timing.json` | v1 |
| 工程清单 `formatVersion` | 用户工程 `workbench-project.json` | 1 |
| 扩展目录 `formatVersion` | 外部 `catalog.json` | 1 |
| profile `singlecore-ecu-v1`；target `windows-x64-controlled-v1`、`linux-x64-controlled-v1` | 工程、设置、交付包 | v1 |
| `HostBatchV2` | 主机批处理协议 | v2 |

## HostBatch V2 记录与包身份

[ADR 0028](../adr/0028-r11-communication-contract.md) 规定首个改变通信身份取值域的
实施包同时迁移 HostBatch 输入输出、验证输入和包内 ecu-tool。HostBatchV2 在 BEGIN 前
要求显式版本握手，帧包含 channel、STANDARD／EXTENDED、FD、裸 ID、字节 length 和 payload；
OUT 保留 epoch／sequence／ticket／PDU，并记录完整线帧。当前接纳 channel 0 和 Classical CAN 帧。
验证输入保存端点的方向、句柄、格式和物理通道路径，oracle 按完整输出集合和确认核对。
客户端收到 `READY HostBatchV2` 后发送 `PROTOCOL HostBatchV2`，收到
`PROTOCOL_OK HostBatchV2` 后用 `BEGIN <epoch>` 开始批次。例如
`RX 0 EXTENDED 0 536870911 2 a1b2` 表示通道 0 上的两字节扩展帧，以 `COMMIT` 提交。
ID 用十进制，数据用小写十六进制，零长度数据用 `-`。

旧记录、旧包及只改版本字符串的伪新包由协议、真实结构、可信成员和 seal 检查明确拒绝，
提示从原 ARXML 重新生成，原件保留。既有工具／资产清单格式维持，成员字节摘要随实际交付更新。
