# 裸机 Cortex-M 交叉编译预算与 QEMU 中断抢占探针

本指南说明 Autra 在纯软件 / Linux CI 环境中运行的裸机 ARM Cortex-M4/M7 架构探针：包括 `arm-none-eabi-gcc` 交叉编译、零 POSIX / Win32 宿主机头泄漏核验、模块级与整包静态 Flash / RAM 预算门禁，以及基于 QEMU Cortex-M 的真实硬件中断嵌套抢占与栈边界实测。整体目标与交付契约见 [目标、工具链与交付](../architecture/targets-and-delivery.md) 与 [外置芯片 SDK 与 Config-Only 编译接缝指南](external-sdk-and-config-only-seam.md)。

## 1. 目标选型与两层编链边界

探针资产统一位于 `tests/baremetal/cortex-m/`，不混入 `runtime/` 主机交付打包闭包，也不引入任何闭源芯片原厂 SDK：

| 项目 | 约定 |
| --- | --- |
| 目标架构 | 默认 `cortex-m4`（`-mcpu=cortex-m4 -mthumb -mfloat-abi=soft -std=c99 -Wall -Wextra -Werror -Os`），支持通过 `-DAUTRA_ARM_CPU=cortex-m7` 切换至 Cortex-M7，以及通过 `--profile s32k144`（或 `--fpu fpv4-sp-d16 --float-abi hard`）验证 Cortex-M4F 硬浮点预算（`512 KiB PFlash` / `60 KiB` 连续 SRAM，不含独立 `4 KiB FlexRAM`，`.data` 双计 Flash 加载与 SRAM 运行时） |
| QEMU 仿真机型 | `mps2-an386`（Cortex-M4，CMSDK APB UART0 @ `0x40004000`）；`cortex-m7` 交叉编译与预算对等校验对应 `mps2-an500` |
| 链接脚本窗口（`mps2_an386.ld`） | `FLASH 512 KiB @ 0x00000000`、`RAM 128 KiB @ 0x20000000`（含 4 KiB 8 字节对齐 MSP 栈 `.stack`），映射 `.isr_vector`、`.text`/`.rte_code`/`.os_code`、`.rodata`/`.data.rel.ro`、`.data`、`.bss`/`.os_vec` |
| 全量协议栈预算闭包（`autra_bsw_mcal_stack`） | 交叉编译全部 30 个 BSW 模块（含 `OsekNm`，源码 `runtime/bsw/*/*/src/*.c`）与 8 个 MCAL 模块（源码 `runtime/mcal/*/src/*.c`），由 CMake 暂存 `runtime/common/include/`（排除 x64 `Platform_Types.h`）并强制解析至 32 位裸机 `Platform_Types.h`（`CPU_TYPE_32`） |
| Config-Only 联编闭包（`autra_gendata_archive` + `autra_target_cortex_m` + `autra_baremetal_probe.elf`） | 由 `core` 实时导出 `standard-ecu` Config-Only 产物，复用 `autra_gendata.cmake` 接缝、通用 Apache-2.0 目标端口 `runtime/ports/cortex-m/`（统一 `PRIMASK` 嵌套 34 个模块 `SchM` 独占区与 `SWS_Os_00425` `ShutdownOS` 停机）与裸机探针桩（freestanding `memcpy`/`memset`/`memcmp`、`Det_Platform*`、`Fls_HostSector*` RAM 桩）编链为可运行的 `.elf` 与 `.map` |
| OS 边界说明 | `runtime/os/src/*.c` 当前绑定宿主机 `Os_HostTypes.h` 与仅含 Posix / MinGW 端口的 `third_party/freertos/`；通用 Cortex-M 中断屏蔽与 `ShutdownOS` 停机实现由 `runtime/ports/cortex-m/` 提供，裸机探针在 `tests/baremetal/cortex-m/src/cortex_m_port.c` 补充最小 NVIC / `SysTick` / `PendSV` 调度核心 |

## 2. 零宿主机头泄漏与静态 Flash / RAM 预算门禁

预算策略由 `tests/baremetal/cortex-m/budget.json`（`autra-baremetal-budget-policy-v1`）声明，由 `tools/python/src/autosar_tooling/baremetal.py` 执行三类机械核验并输出 JSON 报告与 GitHub Actions Step Summary 表格：

1. **零宿主机头文件依赖核验**：对 Ninja 编译依赖图（`ninja -t deps` 实际打开的传递头）及目标源码/头文件执行静态扫描，拒绝任何 POSIX（如 `pthread.h`、`unistd.h`、`sys/mman.h`、`sys/socket.h` 等）、Win32（如 `windows.h`、`synchapi.h`）以及 Autra 主机仿真/FreeRTOS 宿主头（如 `Os_Host.h`、`Os_HostLinux.h`、`FreeRTOS.h`、`Ecu_HostBatch.h`）。
2. **模块级与总计静态内存预算**：解析 `arm-none-eabi-size -A`（覆盖全部 30 个 BSW、8 个 MCAL 与 `autra_gendata` 共 39 个必选预算项）与 GNU LD `.map`（校验 `.elf` 与 `.map` 字节一致），按行业嵌入式口径统计：
   - **Flash** = `.isr_vector` + `.text*`/`.rte_code*`/`.os_code*` + `.rodata*`/`.data.rel.ro*` + `.data`
   - **RAM** = `.data` + `.bss*`/`.os_vec*`（链接镜像另单独报告 4 KiB 预留 MSP `.stack`）
3. **默认预算上限**（留有常规演进余量，防误引入重型 libc / stdio 或静态缓冲膨胀）：
   - 全量核心栈总计：Flash ≤ 192 KiB（`196608 B`）、RAM ≤ 48 KiB（`49152 B`）
   - 裸机探针镜像（`autra_baremetal_probe.elf`）：Flash ≤ 128 KiB（`131072 B`）、RAM ≤ 32 KiB（`32768 B`），且 `RAM + .stack` ≤ 目标 128 KiB 容量
   - 单模块默认上限：Flash ≤ 24 KiB、RAM ≤ 8 KiB（`Com`/`Dcm`/`Dem`/`autra_gendata` 按复杂度配置专项上限）

`budget.json` 与 `budget_s32k144.json` 的 `requiredModules` 精确列表相同，均为：

```text
Adc, BswM, Can, CanIf, CanNm, CanSM, CanTp, CanTrcv, Com, ComM,
Crc, Dcm, Dem, Det, Dio, E2E, EcuM, Fee, FiM, Fls, Gpt, IoHwAb,
LSduR, Lin, LinIf, LinSM, LinTrcv, MemAcc, MemIf, Nm, NvM, OsekNm,
PduR, Pwm, Wdg, WdgIf, WdgM, Xcp, autra_gendata
```

此 39 项不含宿主 `Os`，也不把 `autra_gendata` 当作标准模块；R24-11 的 38 模块统计含 Os、不含 OsekNm，口径见[运行时目录](../../runtime/README.md)。`s32k144` 预算面向 `FRDM-A-S32K144` 迎板参考，使用 512 KiB PFlash / 60 KiB 连续 SRAM 容量；它与默认 QEMU 128 KiB RAM 窗口分别核算，均不代表物理板卡已验证。

## 3. QEMU Cortex-M 硬件中断抢占与栈边界门禁

在 `qemu-system-arm -M mps2-an386 -cpu cortex-m4 -nographic -monitor none -serial stdio -semihosting-config enable=on,target=native` 下运行 `autra_baremetal_probe.elf`（Python runner 附 15 秒硬超时），顺序执行 8 项结构化断言并通过 UART0 输出结果、经 ARM semihosting `SYS_EXIT`（`bkpt #0xAB`）返回确定性退出码（0 成功 / 非 0 失败）：

| 断言 | 验证内容 |
| --- | --- |
| `SYSTICK_PENDSV` | 真实 `SysTick`（`0xE000E010`）定时触发并置位 `ICSR.PENDSVSET`，驱动最低优先级 `PendSV` 在双任务 8 字节对齐 `PSP` 栈之间完成真实上下文切换（核验 `CONTROL.SPSEL == 1`、节拍数与切换次数） |
| `NVIC_BASEPRI_PREEMPT` | 在运行中的 `PSP` 任务期间经 `NVIC->ISPR` 触发高优先级外部中断 `IRQ0`（`0x40`），实证真实硬件 **ISR2 抢占 Task**（`IPSR == 16`）；随后置 `BASEPRI = 0x60`，实证同级 `IRQ1`（`0x60`）保持屏蔽而更高优先级 `IRQ0`（`0x40`）仍立即抢占，清零 `BASEPRI` 后 `IRQ1` 立即执行 |
| `SCHM_PRIMASK_PRESERVE` | 外层已置 `PRIMASK = 1`（及非嵌套 `DisableAllInterrupts`／`EnableAllInterrupts`）时嵌套进出 `SchM`，实证最外层退出后保持 `PRIMASK == 1` 且挂起的 Cat1（`0x20`）／Cat2（`0x60`）中断不提前触发；同时验证空栈 `SchM_Exit` 不下溢解掩以及 `SuspendOSInterrupts` 不降低更严格的既有 `BASEPRI` |
| `SCHM_REVERSE_NESTING` | 覆盖三层逆序嵌套（`Det -> Com -> CanIf`）、非 LIFO 交错退出（`Enter A -> Enter B -> Exit A -> Exit B`）以及 `SchM_Enter -> SuspendAllInterrupts -> SchM_Exit -> ResumeAllInterrupts` 统一所有权交错，实证在最外层退出前 Cat1／Cat2 中断始终保持屏蔽 |
| `SCHM_CAT1_CAT2_ISR_MUTEX` | 实证 Task 持 `SchM` 期间同时互斥阻塞 Cat1（`0x20`）与 Cat2（`0x60`）中断，以及 Cat2 持 `SchM` 期间阻塞 Cat1、出区后 Cat1 立即抢占 Cat2 且共享状态零撕裂（`torn=0`） |
| `BSW_SMOKE` | 在 Cortex-M4 裸机指令流中直接运行已链接的 `Det_Init` 与 `Crc_CalculateCRC8` / `Crc_CalculateCRC32` 标准测试向量 |
| `STACK_BOUNDARY` | 启动前在 MSP（4 KiB）与 Task A / Task B 的 PSP（各 2 KiB）栈底预填 `0xA55A5AA5` canary 与全栈 watermark，结束时核验三段栈底 64 字节 canary 完好且实测高水位字节数满足 `0 < used < total` |
| `OS_SHUTDOWN_HALT` | 末尾调用 `ShutdownOS(E_OS_STATE)`，在 `ShutdownHook` 内故意重新开中断（`PRIMASK = 0`）后返回，实证 `Os_Implementation_ShutdownOS` 强制重新关中断（`PRIMASK = 1`）、停止 SysTick 并进入真实 `wfi` 死循环至少两轮迭代（期间挂起 Cat1／Cat2 均不触发，且永不返回调用方） |

## 4. 本地与 CI 运行方式

GitHub Actions 独立作业 `baremetal-probe-linux`（`ubuntu-24.04`）会在相关代码变更及 `master` 推送时自动安装 `gcc-arm-none-eabi`、`binutils-arm-none-eabi`、`libnewlib-arm-none-eabi`、`qemu-system-arm` 与 `ninja-build` 并执行全套门禁。

```sh
# 无 ARM 工具链的宿主机：运行静态头泄漏扫描与预算/探针解析单元测试
uv run --locked python -X utf8 -m autosar_tooling baremetal scan-headers
uv run --locked python -B -m unittest tests/python/test_baremetal.py tests/python/test_ci_selection.py

# 已安装 arm-none-eabi-gcc 与 qemu-system-arm 的 Linux 环境：复跑完整裸机探针
AUTOSAR_BAREMETAL_GENDATA_DIR=/tmp/autra-gendata \
  cargo test --locked -p autosar-config-core --test it -- delivery_modes::baremetal_config_only_export --exact
uv run --locked python -m autosar_tooling baremetal run \
  --gendata-dir /tmp/autra-gendata \
  --build-dir /tmp/autra-baremetal-m4 \
  --cpu cortex-m4 \
  --machine mps2-an386
```

## 5. 最小 CAN 自回环 Config-Only 夹具

厂商中立输入位于 `tests/baremetal/cortex-m/fixtures/can-loopback-ecu/`，基于 `standard-ecu` 的单核 SC1 最小通信与诊断栈，将应用发送 ID 对齐接收 ID，并采用标准 CAN/CanSM 通道替换主机 CDD BusSM（NM 为 NONE）；目录仅包含 `.autra` manifest 与标准 ARXML，无需应用 C 源码或芯片 SDK。

| 控制器 | 帧用途 | 标准 11 位 CAN ID（十进制） | 载荷 |
| --- | --- | --- | --- |
| 0 | `TxValue` / `RxValue` 应用回环 | `0x320`（800） | 4 B |
| 0 | 诊断物理请求 | `0x700`（1792） | 8 B |
| 0 | 诊断物理响应 | `0x708`（1800） | 8 B |

在仓库根目录运行：

```sh
autra validate tests/baremetal/cortex-m/fixtures/can-loopback-ecu/
autra generate tests/baremetal/cortex-m/fixtures/can-loopback-ecu/ \
  --mode config-only --out out/can-loopback-gendata
```

Linux 回归入口 `cargo test --locked -p autra-cli can_loopback` 实时校验与生成该夹具，以 GCC C99（`-Wall -Wextra -Werror`）链接真实生成表、RTE 与通信 BSW。软件 CAN 桩捕获 `0x320` / `0x11223344`，触发发送确认并将同帧送回接收入口，最终由 `Rte_Read_EchoApplication_RxValue_Value` 读回原值。该测试验证配置及软件通路；目标 MCU 工程仍须配置控制器内部回环模式并完成实物验证。

## 6. 诚实能力边界声明

- 本探针与 CI 门禁**仅验证裸机 ARMv7-M（Cortex-M4 / M7）指令集 ABI、零 POSIX / Win32 宿主机头泄漏、静态 Flash / RAM 预算、NVIC / `BASEPRI` 硬件中断嵌套抢占、SchM 独占区嵌套保护及 MSP / PSP 栈边界，不宣称任何物理开发板已实测支持**。
- **物理 CAN 错误帧与硬件 Bus-Off、片上 Data Flash RWW 总线停顿，以及收发器引脚休眠唤醒电流留待 M5 实物开发板取证**。
