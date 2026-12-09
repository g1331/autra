# Runtime C99 开发指南

先读 [C 编码规范](../docs/development/c-coding-standard.md)、[misra-c2012](../.agents/skills/misra-c2012/SKILL.md)、[标准基线](../docs/standards/README.md) 与 [验证、调查与审查](../docs/development/testing/verification-and-review.md)。

## 硬红线

1. **BSW 模块基线**：新增或重构 BSW 模块横向对齐 `CanIf / Com / Dcm`，具备独立 `<Mip>_MemMap.h` 与 `<Mip>_Version.h`、`SWS_BSW_00036` 版本互检、`Det_ReportError`，以及 `docs/standards/<mod>.md`（含显式省略清单）。
2. **禁止主机耦合**：`runtime/bsw/` 严禁新增 `#include "*Host*"`（由 `quality` 只减不增白名单守门）。
3. **状态机约束注释**：`.c` 内部承载状态机的枚举／结构体若含非自解释字段（如裸布尔状态位、条件有效字段），须配简短行尾 `/**< ... */` 约束注释。
4. **交付资产同步**：增删交付文件须同步登记 [assets.json](contracts/assets.json) 并通过 `uv run --locked python -m autosar_tooling assets check`。

## 必跑验证

```sh
cargo test --locked -p autosar-config-core --features native-tests --test native
uv run --locked python -m autosar_tooling quality --scope runtime --merge-base origin/master
```
