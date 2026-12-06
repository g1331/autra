# 开发环境

Autsaro 支持**零环境变量**本地上手：常规构建与测试直接从 `PATH` 自动发现工具，不依赖私有配置文件或二进制哈希锁。

## 工具链要求

| 工具 | 用途 | 获取方式 |
| --- | --- | --- |
| Rust | 核心库与桌面后端 | 由 [rust-toolchain.toml](../../rust-toolchain.toml) 自动管理 |
| Node.js / npm | React 工作台界面 | 版本范围见 [ui/package.json](../../ui/package.json) |
| uv + Python | 质量检查、C 分析与工具测试 | 版本范围见 [pyproject.toml](../../pyproject.toml) |
| GCC 或 Clang | 原生 C99 与虚拟 ECU 编译 | 系统包管理器或 MSYS2 MinGW64，放入 `PATH` |
| CMake + Ninja | ECU 交付包编译与 `ctest` | 随 `uv sync --locked` 安装或系统包管理器提供 |
| just（可选） | 常用开发命令快捷入口 | 见根目录 [justfile](../../justfile) |

## 安装依赖

```sh
npm ci --prefix ui
uv sync --locked
```

Linux 桌面开发另需安装系统 WebView 与打包库：

```sh
sudo apt-get install -y build-essential pkg-config \
  libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev
```

## 常用开发命令

```sh
just --list                     # 查看全部常用命令
cargo test --locked -p autosar-config-core
npm --prefix ui run test
uv run --locked python -m autosar_tooling quality --scope all --merge-base origin/master
```

## 可选能力

- **官方 AUTOSAR 档案对照（`official-oracles`）**：常规核心开发无需安装 `libxml2` 或下载官方 ZIP。需要运行官方 XSD／MOD 对照测试时，启用 `--features official-oracles` 并按 [docs/official/README.md](../official/README.md) 放置档案。
- **自定义工具路径**：若同一主机安装了多套工具链，可通过 `AUTOSAR_CC`、`AUTOSAR_OBJDUMP`、`AUTOSAR_NM`、`CMAKE`、`NINJA` 或 `AUTOSAR_PYTHON` 显式覆盖 `PATH` 自动发现结果。
