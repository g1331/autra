# 0005. 受控主机目标 Windows／Linux 与证据边界

## 背景

宿主机线程调度和墙钟不可控，若与 RTOS tick 混用或让宿主线程直接改写 BSW，行为将不可复现；若将主机结果外推至 MCU，会夸大产品能力。

## 决策与不变量

1. 受控执行目标为 `windows-x64-controlled-v1`（Windows GCC）与 `linux-x64-controlled-v1`（Linux GCC）；宿主或工具不可用时明确失败。
2. 时间模式为 `controlled_logical_ms`（uint64 逻辑 epoch）：控制面逐个请求 1 ms tick，待内核计数、Counter、周期工作与输出到达静止点后推进下一 tick；墙钟 timer 不驱动汽车 tick。
3. 主机输入以有界批次（`HostBatch`）进入并赋全局单调序号，同刻先注入再推进 tick；阻塞 I/O 留在宿主桥，不进入被调度任务。
4. 通信开放后由唯一 owner task 串行执行应用与 BSW；宿主线程、模拟 ISR 与内核隐藏任务仅提交已复制记录或触发事件。
5. 主机接口/行为、Windows/Linux 平台行为与 MCU 实时/ISR/段放置证据各自独立，互不替代。

## 否决与后果

- 否决墙钟自由推进与跨平台结果互相推定；在双宿主平台提供确定性可复现行为，目标硬件支持在取得板卡与工具链后再独立取证。

## 状态

已接受（2026-09／2026-10）。
