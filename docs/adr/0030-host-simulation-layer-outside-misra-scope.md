# 0030. 主机仿真层移出 MISRA 合规范围

## 背景

`SWS_BSW_00115` 针对进入实机 ECU 的 BSW 代码；Linux/Windows 主机仿真适配仅在宿主机运行（POSIX 信号/线程、`VirtualQuery`、主机互斥锁等），不进入目标 ECU，继续按目标标准强求 MISRA 既产生大量无效清理补丁，也歪曲真实合规边界。

## 决策与不变量

**核心边界规则**：**凡是也会编译进目标的文件或头文件都留在 MISRA 范围内；仅在宿主机构建中出现的文件在范围外。** 判定只看文件路径与编译器包含闭包，不看符号名或注释。

| 源码位置 | 交付位置 | 范围与判定规则 |
| --- | --- | --- |
| `runtime/os/src/host/{common,linux,windows}/` | `os/src/host/` | **范围外**（平台选择目录，目标切换为 MCU port） |
| `third_party/freertos/portable/{MSVC-MingW,ThirdParty/GCC/Posix}/` | `kernel/portable/` | **范围外**（主机端口目录） |
| `runtime/host/`、`runtime/ecu/{src,include}/` | `integration/` | **按包含闭包逐文件判定**：`.c` 在范围外；被任一目标 TU 包含的公共接缝头（如 `Det_Platform.h`、`Can_Host.h`、`Ecu_Status.h`、`Fls_HostSector.h`、`Can_HostLock.h`）留在范围内，仅实现体在范围外 |
| `runtime/common/`、`runtime/bsw/`、`runtime/mcal/`、`runtime/os/{include,src}` 顶层（`Os.c`、`Os_Backend.c` 等）、生成 C、FreeRTOS 非 port 内核文件 | `common/`、`bsw/`、`mcal/`、`os/`、`generated/`、`kernel/` | **范围内**（目标翻译单元与头文件；FreeRTOS 上游原件按 [ADR 0025](0025-misra-layered-scope.md) 为采用代码，仅项目功能补丁 hunk 按自有代码评估） |

## 约束、内核补丁与对外表述

1. **禁止为消除 MISRA 修改 FreeRTOS 原件**：内核仅保留明确 AUTOSAR 语义的功能补丁（如 `0003`、`0008`、`0020`），不再新增纯 MISRA 清理补丁。
2. **范围外仍保持高质量工程门禁**：主机层继续执行 C99 `-Wall -Wextra -Werror`、`clang-tidy`、Sanitizers、原生行为测试与 AUTOSAR 标准接口语义检查（含标准名称签名、无吞错与边界检查），仅移出 MISRA 阻断。
3. **对外声明边界**：主机仿真包不宣称 MISRA 符合性；后续 R10 MCU port 与驱动进入范围后完整适用 `SWS_BSW_00115`。原主机类别记录（[ADR 0024](archive/0024-bounded-linux-platform-retention.md) 及动态设施/同步嵌套 ISR/主机地址等范围外实例）转历史留档，不再被验收消费。

## 否决与后果

- 否决按函数名/注释人工豁免或继续给 FreeRTOS 内核打几百 KB 纯 MISRA 改写补丁，确保未来升级内核与接入 MCU port 边界清晰。

## 状态

已接受（2026-11-14）；单树 MISRA 执行形态由 [ADR 0034](0034-engineering-simplification-and-fast-ci.md) 简化接续。
