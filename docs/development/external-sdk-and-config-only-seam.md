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
  - `AUTRA_EXTERNAL_CANTRCV`（默认 `OFF`）独立于 CAN MCAL。开启时两个目标都排除 `generated/cantrcv/include/`（CanTrcv_Cfg.h、SchM_CanTrcv.h、SchM_CanTrcv_Type.h、CanTrcv_MemMap.h），对象目标排除 `generated/src/CanTrcv_PBcfg.c`。固件提供 `CanTrcv.h`、配置、驱动、初始化和调度，勿链接虚拟 CanTrcv.c。SDK 探测到 CanTrcv.h 会自动选用外部模式。
  - `AUTRA_EXTERNAL_COMSTACK_CFG`（默认 `OFF`）：设为 `ON` 时排除 `generated/platform/include/`（`ComStack_Cfg.h`），由外置芯片 SDK 独占提供 `ComStack_Cfg.h` 与 `ComStack_Types.h`，确保外置 MCAL 与 Autra BSW/`GenData` 使用完全一致的 `PduLengthType` 位宽（如 32-bit `uint32`），避免同名头文件遮蔽导致静默 ABI 分裂；
  - `AUTRA_EXTERNAL_OS`（默认 `OFF`）：设为 `ON` 时排除 `generated/os/include/`（`Os_Cfg.h`、`Os_Counter.h`、`Rte_Os.h`）并从 `autra_gendata` 源码中省略 `generated/src/Rte_OsService.c`，防止大小写不敏感文件系统上的 `Os_cfg.h` 误命中以及 64-bit `TimeInMicrosecondsType` 与外置目标 OS 32-bit `TickRefType` 的类型冲突；
  - `AUTRA_EXTERNAL_MCAL_AR_MINOR`（默认空，严格 `4.10`）：显式设为 `4`（R4.4）或 `7`（R21-11 `4.7`）时，在 `autra_gendata`（`PUBLIC`）与 `autra_gendata_headers`（`INTERFACE`）上传递 `AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION=4U` 或 `7U`，仅在外置平台、CAN MCAL 与收发器边界头文件（`Platform_Types.h`、`Std_Types.h`、`Os.h`、`Can_GeneralTypes.h`、`Can.h`、`Can_Cfg.h`、`CanTrcv.h`）以及 `CanIf_Can.h` / `CanIf_CanTrcv.h` / `CanIf_Cbk.h` 的边界发布宏（`CANIF_CAN_AR_RELEASE_MINOR_VERSION`、`CANIF_CANTRCV_AR_RELEASE_MINOR_VERSION`、`CANIF_CBK_AR_RELEASE_MINOR_VERSION`）上精确接受对应次版本（`4.4` 与 `4.7` 严格互斥）；空值继续强制 R24-11 `4.10`，其他任何非 `4`/`7` 取值在 CMake 配置阶段即拒绝，且所有 Autra 内部 BSW 互检（含 `CanIf.h` 的 `CANIF_AR_RELEASE_MINOR_VERSION`）保持严格 `4.10`。
- 导出的目标：
  - `autra_gendata_headers`（`INTERFACE`）：优先搜索 `generated/include`（分别按 `AUTRA_EXTERNAL_CAN_MCAL=OFF`、`AUTRA_EXTERNAL_COMSTACK_CFG=OFF`、`AUTRA_EXTERNAL_OS=OFF`、`AUTRA_EXTERNAL_CANTRCV=OFF` 附带 `generated/mcal/include`、`generated/platform/include`、`generated/os/include`、`generated/cantrcv/include`）。接入 SDK 时，SDK 和 BSW 回退目录按此顺序作为 `SYSTEM` 目录传递。单独提供 BSW 目录时保留普通头文件检查；
  - `autra_gendata`（`OBJECT`）：编译全部 `generated/src/*.c`（含 `CanIf_PBcfg.c`、`LSduR_PBcfg.c`、`PduR_PBcfg.c`、`Com_PBcfg.c`、`Rte.c`、`SchM_Main.c` 及已启用模块 `*_PBcfg.c`；`AUTRA_EXTERNAL_OS=ON` 时自动省略 `Rte_OsService.c`，`AUTRA_EXTERNAL_CANTRCV=ON` 时省略 `CanTrcv_PBcfg.c`）。GNU、Clang 和 AppleClang 默认使用 `-std=c99 -Wall -Wextra -Werror`，MSVC 使用 C11，其他编译器沿用工具链设置。

绑定收发器后，CanIf_PBcfg.c 经标准 CanTrcv.h 绑定 SetOpMode/GetOpMode，传入 CanTrcvChannelId。外部驱动须将通道反查为 CanIfTrcvId，达到目标后经 CanIf_CanTrcv.h 或 CanIf_Cbk.h 调用 CanIf_TrcvModeIndication。CANIF_CANTRCV_AR_RELEASE_* 与 CANIF_CAN_AR_RELEASE_* 使用相同版本选择。E_OK 仅代表受理。LISTEN、GOACTIVE 等中间状态禁止报告 NORMAL。同通道请求应串行化并丢弃失效完成事件。

### 最小外部工程接入示例

```cmake
set(AUTRA_EXTERNAL_SDK_DIR "/path/to/vendor-chip-sdk")
set(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS
  "${AUTRA_EXTERNAL_SDK_DIR}/include"
  "${AUTRA_EXTERNAL_SDK_DIR}/mcal/Can/include"
)
# 当外置原厂 MCAL 提供自有 Can_Cfg.h / Can.h / Can.c、ComStack_Cfg.h 与目标 Os.h 时
# （例如 AUTOSAR R4.4 设为 "4"，AUTOSAR R21-11 4.7 设为 "7"）：
set(AUTRA_EXTERNAL_CAN_MCAL ON CACHE BOOL "" FORCE)
# 外置收发器驱动提供 CanTrcv.h 时开启
set(AUTRA_EXTERNAL_CANTRCV ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_COMSTACK_CFG ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_OS ON CACHE BOOL "" FORCE)
set(AUTRA_EXTERNAL_MCAL_AR_MINOR "7" CACHE STRING "" FORCE)

# 将 gendata 替换为导出的 GenData 根目录相对当前 CMake 文件的路径。
include("${CMAKE_CURRENT_LIST_DIR}/gendata/autra_gendata.cmake")
target_link_libraries(my_ecu_firmware PRIVATE autra_gendata)
```

- 最小裸机 Cortex-M 无外部完整 RTOS 时的 opt-in `Os.h` 接缝：若目标固件使用 `AUTRA_EXTERNAL_OS=ON` 且没有完整外置 RTOS 提供 `Os.h`，可在引入 `runtime/ports/cortex-m/autra_target_cortex_m.cmake` 前开启 `AUTRA_CORTEXM_PROVIDE_OS_HEADER=ON`（默认 `OFF`，且依赖 `AUTRA_CORTEXM_PROVIDE_OS_WRAPPERS=ON`），并通过导出的 `autra_target_cortex_m_os_header` `INTERFACE` 目标为 `Config-Only` `SchM_Main.c`（例如含 `Dcm` 模式切换调用 `SuspendAllInterrupts()` / `ResumeAllInterrupts()` 的工程）提供位于隔离子目录 `runtime/ports/cortex-m/include/os-wrappers/Os.h` 的标准中断控制与 `ShutdownOS` 声明，无需混入 Autra 宿主 `runtime/os/include/` 或任何原厂空操作（NOP）OS 桩：

```cmake
set(AUTRA_CORTEXM_PROVIDE_OS_HEADER ON CACHE BOOL "" FORCE)
target_link_libraries(autra_gendata PUBLIC autra_target_cortex_m_os_header)
target_link_libraries(autra_gendata_headers INTERFACE autra_target_cortex_m_os_header)
```

或使用 `add_subdirectory(<path-to-gendata> autra_gendata)` 接入同一组变量与目标。

## 2.1 冻结的最小可链接 CAN 外置 MCAL 供应方清单

当外部固件工程将 Autra `Config-Only`（`GenData`）与 Apache-2.0 CAN BSW 协议栈链接至外置标准 AUTOSAR R4.4 / R21-11 (`4.7`) / R24-11 (`4.10`) `Can` MCAL 驱动时，文件归属与头依赖冻结如下：

| 供应方 | 提供的源码 / 头文件 | 说明与边界约束 |
| --- | --- | --- |
| **Autra `GenData` (`Config-Only`)** | `generated/include/`: `Bsw_ProfileConfig.h`、`CanIf_Cfg.h`、`LSduR_Cfg.h`、`PduR_Cfg.h`、`Com_Cfg.h`、`Com_PBcfg.h`、`CanSM_Cfg.h`、`ComM_Cfg.h`、`BswM_Cfg.h`、`Rte*.h`、`SchM_*.h`、`*_MemMap.h`<br>`generated/mcal/include/`: `Can_Cfg.h`、`Can_MemMap.h`、`SchM_Can.h`（`AUTRA_EXTERNAL_CAN_MCAL=ON` 时排除）<br>`generated/platform/include/`: `ComStack_Cfg.h`（`AUTRA_EXTERNAL_COMSTACK_CFG=ON` 时排除）<br>`generated/os/include/`: `Os_Cfg.h`、`Os_Counter.h`、`Rte_Os.h`（`AUTRA_EXTERNAL_OS=ON` 时与 `Rte_OsService.c` 一并排除）<br>`generated/cantrcv/include/` 的四个回退头（`AUTRA_EXTERNAL_CANTRCV=ON` 时与 `CanTrcv_PBcfg.c` 一并排除）<br>`generated/src/`: `CanIf_PBcfg.c`、`LSduR_PBcfg.c`、`PduR_PBcfg.c`、`Com_PBcfg.c`、`CanSM_PBcfg.c`、`Rte.c`、`SchM_Main.c` | `Bsw_ProfileConfig.h` 仅包含纯 BSW 容量与功能开关，零主机/虚拟 CAN 宏；未启用诊断传输时 `PduR_PBcfg.c`/`LSduR_PBcfg.c` 不包含 `CanTp`/`Dcm` 头；不涉及 OS 调用时 `SchM_Main.c` 与 `Rte.c` 不引入冗余 `#include "Os.h"` |
| **Autra `runtime/common`（排除平台基础头与生成模板）** | `Autra_Version.h`、`Autra_CanHelpers.h`、`ComStack_Types.h`（仅在外部 SDK 未自带时）、`ComStack_Version.h`、`MemMap_Compiler.h`、`MemMap_Version.h`、`Rte_Version.h` | 排除 Autra 的 `Platform_Types.h`、`Std_Types.h`、`Compiler.h`（由外置 SDK 提供）以及 `Rte_ComM_Type.h`、`Rte_Dcm_Type.h`（由 `generated/include/` 提供）；当外部 SDK 提供 `ComStack_Cfg.h`/`ComStack_Types.h` 时由外部 SDK 单一持有，严禁与 Autra 副本混用。`Autra_CanHelpers.h` 承载全部 CAN ID / FD DLC 辅助逻辑，不再要求外置 `Can_GeneralTypes.h` 提供任何非标准宏 |
| **Autra `runtime/bsw`（CAN 协议栈核）** | `CanIf`（含 `CanIf_Can.h`、`CanIf_CanTrcv.h` 与 R4.4 兼容 `CanIf_Cbk.h`）、`LSduR`、`PduR`、`Com`（含 `Com_Internal.h`）、`CanSM`、`ComM`（含 `ComM_Internal.h`）、`BswM`、`Det`；可选 `CanTp`（不依赖外部 `ComStack_Cfg.h` 定义 `COMSTACK_PDU_LENGTH_MAX`）、`CanTrcv`、`Dcm`、`Crc`、`E2E`；仅头文件依赖：`Dem_Types.h` + `Dem_Version.h`（供 `CanSM.h` 引用，不启用 `Dem` 时无需编译 `Dem.c`） | `CanIf_Can.h`、`CanIf_CanTrcv.h` 与 `CanIf_Cbk.h` 统一转发至 `CanIf.h` 并分别发布 `CANIF_CAN_AR_RELEASE_*`、`CANIF_CANTRCV_AR_RELEASE_*` 与 `CANIF_CBK_AR_RELEASE_*`（默认 `4.10.0`，在 `AUTRA_EXTERNAL_MCAL_AR_MINOR=4`/`7` 下发布精确 `4.4.0`/`4.7.0`）；内部 BSW 间 `SWS_BSW_00036` 版本检查（含 `CanIf.h`）始终保持严格 `4.10` |
| **外置原厂 MCAL / 芯片 SDK（位于仓库外）** | `Platform_Types.h`、`Compiler.h`、`Std_Types.h`（提供 `STATUSTYPEDEFINED` 保护的 `StatusType`）、`ComStack_Cfg.h` + `ComStack_Types.h`（与全栈共享同一 `PduLengthType` ABI）、`Can_GeneralTypes.h`、`Can.h`、`Can_Cfg.h`（导出标准 `TPS_ECUC_02108` `CanConf_CanController_*` 与 `CanConf_CanHardwareObject_*`）、`Can.c`、`CanTrcv.h` 及对应驱动（`AUTRA_EXTERNAL_CANTRCV=ON` 时）、目标 `Os.h` + 真实目标临界区（如 `runtime/ports/cortex-m/`） + `Det_Platform*` + 启动/链接脚本 | 必须声明标准版本宏（R24-11 `4.10`；或在 `AUTRA_EXTERNAL_MCAL_AR_MINOR=4`/`7` 下精确 `4.4`/`4.7`，支持 `STD_AR_RELEASE_*` 与 `CAN_GENERALTYPES_AR_RELEASE_*` 别名，且 `4.4` 与 `4.7` 严格互斥）。切勿将 Autra 主机 `runtime/os/include/` 或原厂空操作（NOP）OS 桩混入目标固件。若外置多实例 CAN 驱动采用带供应商/中缀的符号（`Can_<VendorId>_<Infix>_*`），应在目标固件的硬件侧极薄适配层中将标准 `Can.h` / `Can_Cfg.h` / `Can_Write` 转发至对应原厂实例，保持 Autra `runtime/` 与 `core/` 100% 供应商中立 |

## 3. 无头 CLI 探测与校验（`autra sdk-check`）

```sh
# 探测指定外置 SDK 目录对当前工程启用模块的头文件、启动文件、链接脚本与本地工具链就绪度
autra sdk-check path/to/project.autra --sdk-dir /path/to/vendor-chip-sdk

# 输出机器可读 JSON（schema: autra-external-sdk-probe-v1）
autra sdk-check path/to/project.autra --sdk-dir /path/to/vendor-chip-sdk --json

# 同步执行一次隔离的 Config-Only GenData CMake C99 编译接缝校验
# 自动识别外部 SDK 提供的 Can_Cfg.h / CanTrcv.h / ComStack_Cfg.h / Os.h / Os_Cfg.h 隔离开关，
# 并从标准 *_AR_RELEASE_*_VERSION 宏识别 R4.4 (4.4) / R21-11 (4.7) / R24-11 (4.10)
autra sdk-check path/to/project.autra --sdk-dir /path/to/vendor-chip-sdk --verify-build

# 可选：显式覆盖外部 MCAL AUTOSAR 次版本接缝（4=R4.4，7=R21-11 4.7，10=严格 R24-11 4.10）
autra sdk-check path/to/project.autra --sdk-dir /path/to/vendor-chip-sdk --external-mcal-ar-minor 7 --verify-build
```

- 探测安全边界：限制目录深度（12 层）与扫描条目上限（20,000 条），跳过全部符号链接与 Windows 重解析点以防死循环；若达到上限，报告中通过 `truncated: true` 明确提示。
- 本机工具链探测（`cmake`、主机 `cc`、`arm-none-eabi-gcc`）缺席时仅如实回报未安装，不阻断目录探测。
- 退出码：`0` 就绪（且 `--verify-build` 通过）；`1` 缺失必选头文件或编译接缝失败；`2` 参数错误；`3` 工程加载或目录不可读。

## 4. 桌面工作台交付视图向导

在工作台 **源码交付** 视图中切换至 `config-only`（纯配置层）交付模式后，即可直接使用「外置芯片 SDK / MCAL 编译接缝」向导：

1. 通过原生目录选择器或路径输入关联本地外置 SDK 目录（支持随时清除本机绑定）；
2. 点击 **探测外置 SDK** 即时查看按工程实际启用模块区分的必选/可选标准 MCAL 与平台头文件（`Platform_Types.h`、`Compiler.h`、`Can.h`、`CanTrcv.h`、`Fls.h`、`Dio.h`、`Gpt.h`、`Mcu.h`、`Port.h`、`Wdg.h`、`Lin.h` 等）、启动文件、链接脚本、CMake 入口与本机工具链状态；
3. 一键复制生成的 CMake 集成片段，或点击 **一键 Config-Only 编译校验** 在隔离临时目录中执行真实 CMake + C99 编译并回显完整编译器日志。

## 5. 诚实能力边界声明

- 本接缝、目录探测与一键 `Config-Only` 编译校验**仅验证目录结构、标准头文件契约与 C99 编译集成接缝，不宣称任何物理 MCU 开发板已实测支持**。
- 裸机 `arm-none-eabi-gcc` 交叉编译静态 RAM / Flash 预算基线与 QEMU Cortex-M 中断抢占门禁见 [裸机 Cortex-M 交叉编译预算与 QEMU 中断抢占探针](baremetal-probe-and-budget.md)。
- **物理 CAN 错误帧与硬件 Bus-Off、片上 Data Flash RWW 总线停顿，以及收发器引脚休眠唤醒电流留待 M5 实物开发板取证**。
