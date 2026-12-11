# 0016. 生成工程按所有权布局并提供 CMake 描述

## 背景

早期封存工程混放静态 BSW、生成配置与用户代码，构建强依赖包内私有脚本，重生成易污染用户目录且审阅边界不清。

## 决策与不变量

1. 交付工程按所有权分目录，保持标准文件名：
   - `common/include/`、`bsw/<group>/<module>/{include,src}/`、`mcal/<module>/{include,src}/`、`os/`、`kernel/`：静态运行时与受控内核；
   - `generated/{include,src}/`：全部配置生成物（`*_Cfg.h`、`*_PBcfg.c`、`Rte*`、`SchM_*`、`*_MemMap.h` 等），每次生成整体重写；
   - `generated/templates/`：SWC 骨架（不编译）；
   - `app/<SWC>/`：用户代码目录（按 [ADR 0007](0007-live-and-sealed-application-source.md) 保护，重生成不覆盖）；
   - `integration/`、`inputs/`、`meta/`：平台/主机适配、原始 ARXML 输入与元数据。
2. `CMakeLists.txt + Ninja + ctest` 为唯一标准构建入口（依 [ADR 0034](0034-engineering-simplification-and-fast-ci.md) 退役包内私有串行构建器）。
3. 主机目标 MemMap 头由生成方统一产出至 `generated/`；接入 MCU 目标时由集成层显式覆盖，不手改生成文件。

## 否决与后果

- 否决混放静态源码与生成文件及维护两套构建描述，使重新生成的审阅范围清晰可控。

## 状态

已接受（2026-10-11），已实施；构建入口由 [ADR 0034](0034-engineering-simplification-and-fast-ci.md) 统一为 CMake。
