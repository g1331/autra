# 进程与原生行为测试

原生测试覆盖交付包离线编译（CMake + Ninja + CTest）、虚拟 ECU 主机协议（HostBatchV2）、OS／BSW／RTE 运行时行为以及有界进程监督。

## 交付包离线构建与测试

每个生成的 ECU 交付包自带标准 `CMakeLists.txt`，默认开启 `CMAKE_EXPORT_COMPILE_COMMANDS=ON` 并注册 `ecu_probe` 的 CTest 用例。接收方仅需 C 编译器、CMake 和 Ninja，无需 Python、Git、Rust、Node 或源码仓库：

```sh
cmake -S <package-dir> -B <build-dir> -G Ninja -DCMAKE_C_COMPILER=gcc
cmake --build <build-dir> --parallel
ctest --test-dir <build-dir> --output-on-failure
```

目录所有权约束：
- `generated/`、`bsw/`、`os/`、`kernel/`、`integration/`、`inputs/`、`meta/` 由生成器管理，重新生成时刷新。
- `app/` 归用户所有，重新生成到同一目录时自动保留已有编辑及新增用户文件。
- 拒绝在源码目录内执行构建，也拒绝向非 Autsaro 交付目录或符号链接目录写入。

## 运行原生测试集

```sh
# Rust 原生集成测试（覆盖 HostBatchV2、CAN FD、OS、RTE、BSW 与目录所有权）
cargo test --locked -p autosar-config-core --features native-tests --test native

# CMake 闭合构建与零 Python 离线交付测试
AUTOSAR_C_ANALYSIS_SAMPLES=/tmp/c-samples \
  uv run --locked python -B -m unittest discover -s tests/python/native -p 'test_cmake_build.py'
AUTOSAR_C_ANALYSIS_SAMPLES=/tmp/c-samples \
  uv run --locked python -B -m unittest discover -s tests/python/native -p 'test_offline_delivery.py'

# 进程监督与限时回收测试
uv run --locked python -B -m unittest discover -s tests/python/process
```

## Sanitizers 与 OS 测试

- Linux 下可通过设置 `AUTOSAR_SANITIZE=address,undefined` 或 `AUTOSAR_SANITIZE=thread` 运行原生测试，自动向 `CMakeLists.txt` 透传对应 sanitizer 编译与链接参数。
- Windows 进程与 Job Object 细节见 [Windows 进程](windows-processes.md)。
- 独占区与跨模块并发协议见 [运行时架构 · 独占区协议](../../architecture/runtime.md#独占区协议)。
