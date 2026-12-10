# 0024. 受控 Linux 平台三处标准头违反的有界保留

> 状态：历史记录（2026-10-25）。[ADR 0030](../0030-host-simulation-layer-outside-misra-scope.md)（2026-11-14）已将主机仿真层整体移出 MISRA 合规范围，以下三处位于 `os/src/host/linux/` 的实例不再被验收消费，仅保留历史记录。

## 历史决定

- 经维护者明确批准，对 `linux-x64-controlled-v1` 的 `Os_HostLinux.c`（`<signal.h>` R21.5、`<time.h>` R21.10）与 `Os_StackLinux.c`（`<signal.h>` R21.5）三处平台标准头包含作有界保留。
- 该保留属于项目平台层取舍，不构成 MISRA 合法偏离或符合性批准，也不解除范围外或目标代码的约束；独立只读技术复核未发现新增问题。
