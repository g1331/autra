# 资产清单维护

`runtime/contracts/assets.json` 登记运行时交付范围、路径、角色、许可、目标、profile 与责任，不保存一方文件的 SHA-256。`core-assets/build.rs` 在构建期从实际检出字节计算并嵌入摘要；安装资源必须匹配构建时的来源，篡改仍报 `backend.resources.identity_differs`。

## 项目源码变更

~~~sh
uv run --locked python -m autosar_tooling assets check
~~~

`assets check` 核对运行时清单结构、文件存在性与上游固定身份。修改已有运行时源码不需要手工更新摘要；新增或调整运行时交付文件时，须在 `runtime/contracts/assets.json` 中登记元数据。构建脚本只写 `OUT_DIR` 并由 `core-assets` crate 嵌入校验摘要，不修改源码树。

BSW ABI、交付契约与第三方身份须单独审阅并将变化写入 CHANGELOG，不能用构建期摘要计算代替契约审阅。

项目原创资产使用 SPDX Apache-2.0；LICENSE 和 NOTICE 随工程交付。FreeRTOS 保留 MIT 与固定上游身份。

## 行尾与新 checkout

.gitattributes 固定实际交付字节；指定的运行时文件使用 CRLF，其余指定文件使用 LF。编辑 CRLF 文件时按字节保留换行，不全仓归一化。`git ls-files --eol` 可检查实际检出状态。

`tests/python/test_development.py` 的 AssetLineEndingTests 通过 Git 属性检查固定换行，并在违反 `eol=lf` 或 `eol=crlf` 时指出具体文件。用正常入口运行：

~~~sh
uv run --locked python -B -m unittest discover -s tests/python -p test_development.py
~~~

## 上游内核升级与补丁身份

FreeRTOS 升级是独立改动：核对来源、许可、上游 commit/tag 及 `third_party/freertos/` 中的两份 source manifest（`source-manifest.json`、`posix-source-manifest.json`），审阅补丁兼容性并完整执行原生消费者。

按 [ADR 0034](../adr/0034-engineering-simplification-and-fast-ci.md)，受控生产补丁已直接合入 `third_party/freertos/` 源码（`patches/` 归档仅用于上游升级对照），Cargo 构建与离线交付包构建均不依赖 `git` 或 `git apply`。`core-assets/build.rs` 直接校验并嵌入固定内核字节摘要，生成器将结果写入 `target.json`（`autosar-build-target-v4`）的 `kernelSha256`。

链接检查以所选包根／构建输出及内核根为边界，根本身和树内的 symlink／reparse point 仍拒绝；宿主祖先目录的系统别名（如 macOS `/var`、`/tmp`）不属于交付树。不要通过 resolve 树内成员或仅调整测试临时目录来绕过链接检查。
