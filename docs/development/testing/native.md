# 进程与原生行为测试

原生测试覆盖交付包离线编译（CMake + Ninja + CTest）、虚拟 ECU 主机协议（`HostBatchV2`/`V3`）、OS/BSW/RTE 运行时行为与有界进程监督。

## 纯 C BSW 单元测试

- 根目录运行 `just test-c`（Debug 构建 `tests/c/`，链接 BSW、MCAL 模块与 `third_party/unity/`，夹具在 `tests/c/fixtures/`）；单套件过滤：`ctest --test-dir build/c-tests -V -R '^cantp$'`。
- `build/c-tests/compile_commands.json` 同时供 IDE（`.vscode/`、CLion `tests/c/CMakePresets.json`）与 `clangd --check=...` 跳转分析（根目录 `.clangd` 关闭 `UnusedIncludes`）；全量运行时编译检查：`cmake --build build/c-tests --target runtime_ide_index`。

## 交付包离线构建与所有权

生成工程自带 `CMakeLists.txt`（提供 `autra_ecu` 对象库并注册 `ecu_probe` CTest）。接收方仅需 GCC + CMake + Ninja（零 Python/Git/Rust/Node）。在工程根目录运行：

```sh
cmake -S . -B build -G Ninja -DCMAKE_EXPORT_COMPILE_COMMANDS=ON -DCMAKE_C_COMPILER=gcc
cmake --build build
ctest --test-dir build --output-on-failure
```

生成的 `.clangd` 指向 `build/compile_commands.json`，生成的 `.gitignore` 忽略 `build/`。

- `generated/`、`common/`、`bsw/`、`mcal/`、`os/`、`kernel/`、`integration/`、`inputs/`、`meta/` 由生成器管理；`app/` 归用户所有并在重生成时保留。
- 旧交付包可能在 `common/` 留有用户文件或构建目录。若旧资产清单未登记该层，生成器会保留原目录并拒绝原位重生成。此时可生成到新的输出目录。
- 拒绝源内构建（in-source build），拒绝写入非 Autra 交付目录或符号链接目录。

## Sanitizers 与 OS 测试

- 运行套件：`just test-native`、`uv run --locked python -B -m unittest discover -s tests/python/native`、`uv run --locked python -B -m unittest discover -s tests/python/process`。
- Linux 下可通过 `AUTOSAR_SANITIZE=address,undefined` 或 `AUTOSAR_SANITIZE=thread` 将 sanitizer 参数透传至原生 CMake 构建。
- Windows 进程与 Job Object 见 [Windows 进程](windows-processes.md)；并发锁约定见 [运行时架构 · 独占区协议](../../architecture/runtime.md#独占区协议)。
