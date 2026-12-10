# 进程与原生行为测试

原生测试覆盖交付包离线编译（CMake + Ninja + CTest）、虚拟 ECU 主机协议（HostBatchV2）、OS／BSW／RTE 运行时行为以及有界进程监督。

## 纯 C BSW 单元测试

在仓库根目录运行 `just test-c`。准备 CMake 3.20 或更新版本、Ninja 和 C 编译器。Linux 使用 GCC 或 Clang，Windows 使用 MinGW-w64 GCC。没有 just 时执行同一组命令：

```sh
cmake -S tests/c -B build/c-tests -G Ninja -DCMAKE_BUILD_TYPE=Debug
cmake --build build/c-tests
ctest --test-dir build/c-tests --output-on-failure
```

每个测试程序链接 `runtime/bsw/src/` 中被测的模块和原版 Unity。CRC 用例校验标准向量、分段续算和空分段，CanTp 用例校验首帧、流控、末帧填充和等待超时。用 `ctest --test-dir build/c-tests -V -R '^cantp$'` 查看单个套件的全部断言结果。单测只需 C 工具链，ARXML 生成、ECU 集成和并发行为通过 `just test-native` 验证。

参考配置和调度声明位于 `tests/c/fixtures/`。BSW 新增源文件会自动加入编译，新增生成头依赖时同步更新夹具。夹具对应一套用于开发的固定配置，测试目录、构建目录和 Unity 源码都在 ECU 包的运行时资产扫描范围之外。

### clangd 跳转

CMake 配置时即生成 `build/c-tests/compile_commands.json`，覆盖 `runtime/{bsw,mcal,ecu,host,os}` 的运行时源码，OS 使用当前 Linux 或 Windows 的端口。日常 `just test-c` 构建并运行 Unity 用例。要单独检查全量运行时编译，可执行 `cmake --build build/c-tests --target runtime_ide_index`。

在 VS Code 打开仓库根目录并安装工作区推荐的 clangd 和 CMake Tools 扩展。`.vscode/` 会在打开时配置 `tests/c`，并让 clangd 读取同一个编译数据库。在 CLion 打开 `tests/c/CMakeLists.txt` 作为项目，使用 `tests/c/CMakePresets.json` 中的 `default` 预设。预设需要 CMake 3.21+、Ninja，以及 PATH 中的 C 编译器（Windows 使用 MinGW-w64）。

根目录 `.clangd` 关闭了 `UnusedIncludes`，保留编译器和 clang-tidy 诊断。可在命令行复查头文件解析：

```sh
clangd --check=runtime/bsw/include/CanTp.h
```

### 单步调试

`just test-c` 默认使用 Debug 构建。用 `gdb build/c-tests/test_cantp` 启动后输入 `break CanTp_Transmit` 和 `run`。用 LLDB 时执行 `lldb build/c-tests/test_cantp`，输入 `breakpoint set -n CanTp_Transmit` 和 `run`。

在 VS Code 的「运行和调试」中选择 C/C++ 的 GDB 启动配置或 CodeLLDB 的启动配置，将程序路径设为 `${workspaceFolder}/build/c-tests/test_cantp`，工作目录设为 `${workspaceFolder}`。Windows 上程序名加 `.exe`，GDB 使用与 MinGW-w64 编译器配套的版本。在 `CanTp_Transmit` 打断点后按 F5 即可从测试程序进入 BSW。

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
- 拒绝在源码目录内执行构建，也拒绝向非 Autra 交付目录或符号链接目录写入。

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
