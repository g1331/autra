# 外置芯片 SDK / MCAL 集成与 Config-Only 编译接缝指南

本指南说明 Autra **Apache-2.0 开源协议栈核 + 本地外置芯片原厂 SDK / MCAL 驱动目录**的工程隔离契约、`Config-Only`（`GenData`）CMake 编译接缝用法、`autra sdk-check` 无头探测命令以及桌面工作台校验向导的诚实能力边界。双模式交付与目录所有权不变量见 [目标、工具链与交付](../architecture/targets-and-delivery.md) 与 [ADR 0035](../adr/0035-format-compatibility-and-migration-contract.md)。

## 1. 隔离契约与工程清单绑定

- **闭源商业 SDK 绝不入开源仓**：芯片原厂 MCAL / 驱动包（如 S32K3 RTD、iLLD、STM32Cube、TI MCAL 等）始终保存在本机或团队独立目录中，Autra 不会将外置 SDK 文件复制到 `.autra` 工程目录或交付仓库内。
- **可选清单字段（ADR 0035 100% 向后兼容）**：可在 `.autra` 的 `delivery` 节点下声明可选 `externalSdk` 绑定（省略时既有工程行为与序列化字节完全不变）：

```json
{
  "delivery": {
    "mode": "config-only",
    "externalSdk": {
      "path": "../vendor/s32k3-mcal-sdk",
      "label": "S32K3 RTD",
      "chipFamily": "Cortex-M7"
    }
  }
}
```

- 桌面工作台若仅在本机设置外置 SDK 目录，路径保存在用户本机配置中，不会污染团队共享的工程清单。

## 2. Config-Only (`GenData`) CMake 编译接缝

以 `config-only` 模式生成的产物包含 `CMakeLists.txt` 与可独立复用的 `autra_gendata.cmake`（零 POSIX / Win32 宿主头依赖，零 FreeRTOS / 主机仿真胶水）：

- 暴露的输入变量：
  - `AUTRA_EXTERNAL_SDK_DIR`：外置芯片 SDK 根目录；
  - `AUTRA_EXTERNAL_SDK_INCLUDE_DIRS`：分号分隔的外置 SDK 头目录列表（相对路径自动基于 `AUTRA_EXTERNAL_SDK_DIR` 解析，优先于 `AUTRA_BSW_INCLUDE_DIRS`）；
  - `AUTRA_GENDATA_WERROR` 默认开启。外部工程可用 `-DAUTRA_GENDATA_WERROR=OFF` 关闭 GenData 目标的 `-Werror`，保留 `-Wall -Wextra`；
  - `AUTRA_BSW_INCLUDE_DIRS`：分号分隔的外部标准 BSW / OS / Common 头目录（与既往独立静态分析入口完全兼容）；
  - `AUTRA_EXTERNAL_CAN_MCAL`（默认 `OFF`）：设为 `ON` 时排除 `generated/mcal/include/`（`Can_Cfg.h`、`Can_MemMap.h`、`SchM_Can.h`），防止 Autra 的 CAN MCAL 回退头遮蔽外置原厂 CAN MCAL 的同名头文件；
  - `AUTRA_EXTERNAL_MCAL_AR_MINOR`（默认空，严格 `4.10`）：显式设为 `4` 时，在 `autra_gendata`（`PUBLIC`）与 `autra_gendata_headers`（`INTERFACE`）上传递 `AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION=4U`，仅在外置平台/CAN MCAL 边界头文件（`Platform_Types.h`、`Std_Types.h`、`Os.h`、`Can_GeneralTypes.h`、`Can.h`、`Can_Cfg.h`）上精确接受 AUTOSAR R4.4（`4.4`）；空值继续强制 R24-11 `4.10`，其他任何非 `4` 取值在 CMake 配置阶段即拒绝，且所有 Autra 内部 BSW 互检保持严格 `4.10`。
- 导出的目标：
  - `autra_gendata_headers`（`INTERFACE`）：优先搜索 `generated/include`（当 `AUTRA_EXTERNAL_CAN_MCAL=OFF` 时附带 `generated/mcal/include`）。接入 SDK 时，SDK 和 BSW 回退目录按此顺序作为 `SYSTEM` 目录传递。单独提供 BSW 目录时保留普通头文件检查；
  - `autra_gendata`（`OBJECT`）：编译全部 `generated/src/*.c`（含 `CanIf_PBcfg.c`、`LSduR_PBcfg.c`、`PduR_PBcfg.c`、`Com_PBcfg.c`、`Rte.c`、`SchM_Main.c` 及已启用模块 `*_PBcfg.c`）。GNU、Clang 和 AppleClang 默认使用 `-std=c99 -Wall -Wextra -Werror`，MSVC 使用 C11，其他编译器沿用工具链设置。

### 最小外部工程接入示例

```cmake
set(AUTRA_EXTERNAL_SDK_DIR "/path/to/vendor-chip-sdk")
set(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS
  "${AUTRA_EXTERNAL_SDK_DIR}/include"
  "${AUTRA_EXTERNAL_SDK_DIR}/mcal/Can/include"
)
# 当外置原厂 MCAL 提供自有 Can_Cfg.h / Can.h / Can.c（如 AUTOSAR R4.4 MCAL）时：
set(AUTRA_EXTERNAL_CAN_MCAL ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_MCAL_AR_MINOR "4" CACHE STRING "" FORCE)

# 将 gendata 替换为导出的 GenData 根目录相对当前 CMake 文件的路径。
include("${CMAKE_CURRENT_LIST_DIR}/gendata/autra_gendata.cmake")
target_link_libraries(my_ecu_firmware PRIVATE autra_gendata)
```

或使用 `add_subdirectory(<path-to-gendata> autra_gendata)` 接入同一组变量与目标。

## 2.1 冻结的最小可链接 CAN 外置 MCAL 供应方清单

当外部固件工程将 Autra `Config-Only`（`GenData`）与 Apache-2.0 CAN BSW 协议栈链接至外置标准 AUTOSAR R4.4 / R24-11 `Can` MCAL 驱动时，文件归属与头依赖冻结如下：

| 供应方 | 提供的源码 / 头文件 | 说明与边界约束 |
| --- | --- | --- |
| **Autra `GenData` (`Config-Only`)** | `generated/include/`: `Bsw_ProfileConfig.h`、`ComStack_Cfg.h`、`Os_Cfg.h`、`CanIf_Cfg.h`、`LSduR_Cfg.h`、`PduR_Cfg.h`、`Com_Cfg.h`、`Com_PBcfg.h`、`CanSM_Cfg.h`、`ComM_Cfg.h`、`BswM_Cfg.h`、`Rte*.h`、`SchM_*.h`、`*_MemMap.h`<br>`generated/src/`: `CanIf_PBcfg.c`、`LSduR_PBcfg.c`、`PduR_PBcfg.c`、`Com_PBcfg.c`、`CanSM_PBcfg.c`、`Rte.c`、`SchM_Main.c` | `Bsw_ProfileConfig.h` 仅包含纯 BSW 容量与功能开关，零主机/虚拟 CAN 宏；启用 `AUTRA_EXTERNAL_CAN_MCAL=ON` 后排除 `generated/mcal/include/`（`Can_Cfg.h`、`Can_MemMap.h`、`SchM_Can.h`），由外置 MCAL 独占提供。未启用诊断传输时 `PduR_PBcfg.c`/`LSduR_PBcfg.c` 不包含 `CanTp`/`Dcm` 头 |
| **Autra `runtime/common`（排除平台基础头与生成模板）** | `Autra_Version.h`、`Autra_CanHelpers.h`、`ComStack_Types.h`、`ComStack_Version.h`、`MemMap_Compiler.h`、`MemMap_Version.h`、`Rte_Version.h` | 排除 Autra 的 `Platform_Types.h`、`Std_Types.h`、`Compiler.h`（由外置 SDK 提供）以及 `Rte_ComM_Type.h`、`Rte_Dcm_Type.h`（由 `generated/include/` 提供）。`Autra_CanHelpers.h` 承载全部 CAN ID / FD DLC 辅助逻辑，不再要求外置 `Can_GeneralTypes.h` 提供任何非标准宏 |
| **Autra `runtime/bsw`（CAN 协议栈核）** | `CanIf`（含 `CanIf_Can.h` 与 R4.4 兼容 `CanIf_Cbk.h`）、`LSduR`、`PduR`、`Com`（含 `Com_Internal.h`）、`CanSM`、`ComM`（含 `ComM_Internal.h`）、`BswM`、`Det`；可选 `CanTp`、`CanTrcv`、`Dcm`、`Crc`、`E2E`；仅头文件依赖：`Dem_Types.h` + `Dem_Version.h`（供 `CanSM.h` 引用，不启用 `Dem` 时无需编译 `Dem.c`） | `CanIf_Can.h`（R24-11）与 `CanIf_Cbk.h`（R4.4）统一转发至 `CanIf.h`，无重复声明；内部 BSW 间 `SWS_BSW_00036` 版本检查始终保持严格 `4.10` |
| **外置原厂 MCAL / 芯片 SDK（位于仓库外）** | `Platform_Types.h`、`Compiler.h`、`Std_Types.h`、`Can_GeneralTypes.h`、`Can.h`、`Can_Cfg.h`（导出标准 `TPS_ECUC_02108` `CanConf_CanController_*` 与 `CanConf_CanHardwareObject_*`）、`Can.c`、目标 `Os.h` + `SchM_Enter/Exit_*` + `Det_Platform*` + 启动/链接脚本 | 必须声明标准版本宏（R24-11 `4.10`；或在 `AUTRA_EXTERNAL_MCAL_AR_MINOR=4` 下精确 `4.4`，支持 R4.4 `STD_AR_RELEASE_*` 与 `CAN_GENERALTYPES_AR_RELEASE_*`）。缺失版本宏或非预期次版本（如 `4.3`、`4.5`）均触发编译期 `#error` 拒绝 |

## 3. 无头 CLI 探测与校验（`autra sdk-check`）

```sh
# 探测指定外置 SDK 目录对当前工程启用模块的头文件、启动文件、链接脚本与本地工具链就绪度
autra sdk-check path/to/project.autra --sdk-dir /path/to/vendor-chip-sdk

# 输出机器可读 JSON（schema: autra-external-sdk-probe-v1）
autra sdk-check path/to/project.autra --sdk-dir /path/to/vendor-chip-sdk --json

# 同步执行一次隔离的 Config-Only GenData CMake C99 编译接缝校验
autra sdk-check path/to/project.autra --sdk-dir /path/to/vendor-chip-sdk --verify-build
```

- 探测安全边界：限制目录深度（12 层）与扫描条目上限（20,000 条），跳过全部符号链接与 Windows 重解析点以防死循环；若达到上限，报告中通过 `truncated: true` 明确提示。
- 本机工具链探测（`cmake`、主机 `cc`、`arm-none-eabi-gcc`）缺席时仅如实回报未安装，不阻断目录探测。
- 退出码：`0` 就绪（且 `--verify-build` 通过）；`1` 缺失必选头文件或编译接缝失败；`2` 参数错误；`3` 工程加载或目录不可读。

## 4. 桌面工作台交付视图向导

在工作台 **源码交付** 视图中切换至 `config-only`（纯配置层）交付模式后，即可直接使用「外置芯片 SDK / MCAL 编译接缝」向导：

1. 通过原生目录选择器或路径输入关联本地外置 SDK 目录（支持随时清除本机绑定）；
2. 点击 **探测外置 SDK** 即时查看按工程实际启用模块区分的必选/可选标准 MCAL 与平台头文件（`Platform_Types.h`、`Compiler.h`、`Can.h`、`Fls.h`、`Dio.h`、`Gpt.h`、`Mcu.h`、`Port.h`、`Wdg.h`、`Lin.h` 等）、启动文件、链接脚本、CMake 入口与本机工具链状态；
3. 一键复制生成的 CMake 集成片段，或点击 **一键 Config-Only 编译校验** 在隔离临时目录中执行真实 CMake + C99 编译并回显完整编译器日志。

## 5. 诚实能力边界声明

- 本接缝、目录探测与一键 `Config-Only` 编译校验**仅验证目录结构、标准头文件契约与 C99 编译集成接缝，不宣称任何物理 MCU 开发板已实测支持**。
- 裸机 `arm-none-eabi-gcc` 交叉编译静态 RAM / Flash 预算基线与 QEMU Cortex-M 中断抢占门禁见 [裸机 Cortex-M 交叉编译预算与 QEMU 中断抢占探针](baremetal-probe-and-budget.md)。
- **物理 CAN 错误帧与硬件 Bus-Off、片上 Data Flash RWW 总线停顿，以及收发器引脚休眠唤醒电流留待 M5 实物开发板取证**。
