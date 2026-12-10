# 交付资产

`core-assets/build.rs` 递归扫描 `runtime/{bsw,mcal,host,ecu,os}`，按相对路径排序并嵌入文件字节及 SHA-256。扫描收录 `.c`、`.h`、`.cmake`、`CMakeLists.txt`、`ecu/templates/` 下的 `.c.in` 与 `.h.in`，以及随 OS 交付的 `os/README.md`。扫描跳过隐藏成员和 `tests/` 目录。

`runtime/os/src/host/linux/` 与 `runtime/os/src/host/windows/` 分别用于对应目标，其余运行时资产供两个目标选用。新增、删除、改名或编辑上述文件后，Cargo 会重新构建资产表。哪些源文件参与 CMake 编译仍由目标的源码配置决定。

项目原创资产使用 SPDX Apache-2.0，LICENSE 和 NOTICE 随工程交付。BSW ABI、交付契约与第三方身份须单独审阅并将变化写入 CHANGELOG。

```sh
cargo test --locked -p autosar-config-assets -p autosar-config-core
uv run --locked python -B -m unittest discover -s tests/python/native -p test_asset_build.py
uv run --locked python -m autosar_tooling quality --scope all
```

## 行尾与新 checkout

.gitattributes 固定实际交付字节；指定的运行时文件使用 CRLF，其余指定文件使用 LF。编辑 CRLF 文件时按字节保留换行，不全仓归一化。`git ls-files --eol` 可检查实际检出状态。

`tests/python/test_development.py` 的 AssetLineEndingTests 通过 Git 属性检查固定换行，并在违反 `eol=lf` 或 `eol=crlf` 时指出具体文件。用正常入口运行：

~~~sh
uv run --locked python -B -m unittest discover -s tests/python -p test_development.py
~~~

## 上游内核升级与补丁身份

FreeRTOS 升级是独立改动：核对来源、许可、上游 commit/tag 及 `third_party/freertos/` 中的两份 source manifest（`source-manifest.json`、`posix-source-manifest.json`），审阅补丁兼容性并完整执行原生消费者。

按 [ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)，受控生产补丁已直接合入 `third_party/freertos/` 源码（`patches/` 归档仅用于上游升级对照），Cargo 构建与离线交付包构建均不依赖 `git` 或 `git apply`。`core-assets/build.rs` 直接校验并嵌入补丁合入后的内核字节摘要，生成器将结果写入 `target.json`（`autosar-build-target-v4`）的 `kernelSha256`。`quality` 也核验来源清单列出的文件，并在清单声明补丁摘要时核验对应补丁。

链接检查以所选包根／构建输出及内核根为边界，根本身和树内的 symlink／reparse point 仍拒绝；宿主祖先目录的系统别名（如 macOS `/var`、`/tmp`）不属于交付树。不要通过 resolve 树内成员或仅调整测试临时目录来绕过链接检查。
