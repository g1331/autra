# 模糊测试

[`fuzz/`](../../../fuzz/) 为独立 cargo-fuzz 工程（自带 `Cargo.lock`，不进入产品依赖），覆盖两类不可信输入边界：

| 目标 | 入口与不变式 |
| --- | --- |
| `project_import` | `Workspace::open` / `open_project_manifest` → 投影 → `build_plan_native` → 校验；断言无 panic/越界 |
| `definition_extension` | `DefinitionCatalog::accept_extension`；断言无 panic/越界 |
| `cantp_receive` | 交付 `CanTp.c` 公开接口；断言接收指示/超时收敛/N_Ar/填充字节/关停隔离（`SWS_CanTp_00057/00075/00079/00080/00200/00273/00318/00347` 等） |
| `dcm_request` | 交付 `Dcm.c` 公开接口；断言缓冲限/重试/NRC 0x11/P2ServerMax/S3Server 复位与 `7E 00` 收敛（`SWS_Dcm_00024/00084/00118/00241/00444/01374` 等） |

`fuzz/c/` 驱动随 `fuzz/build.rs` 以 clang + ASan/UBSan（`-fno-sanitize-recover=all`）编译，复用内置生成的 `Rte_Dcm_Type.h`/`Rte_Type.h`。

## 运行、回归与局限

- **本地运行**：Linux x86_64 + clang + `fuzz/rust-toolchain.toml` nightly，新输入写入 `build/fuzz-corpus/<target>` 保持已提交语料稳定；语料不得包含官方档案字节。
- **崩溃转回归**：`cargo fuzz tmin` 最小化后放入 `fuzz/regressions/<target>/crash-<sha1>`。提交的 `corpus/` 与 `regressions/` 由常规 Rust 测试（`just test-fuzz`）与原生 C 重放（`fuzz/c/replay.c`，并在 Linux ASan/UBSan 任务运行）覆盖；`extended.yml` 每日对各目标运行 900s。
- **局限**：仅验证 Linux x86_64 单线程调用序列（并发交由原生线程测试与 TSan）；未触发失败不代表完整规范符合性。
