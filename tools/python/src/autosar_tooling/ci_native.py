"""Linux/Windows native C sharding and C analysis orchestration for CI."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

from autosar_tooling import ROOT

LINUX_SHARDS = ("contracts", "protocol", "projects", "rest")

# Disjoint module-prefix partition over `cargo test --test native`.
# `rest` skips every explicit prefix so any newly added native test module is
# automatically included without editing the workflow.
LINUX_NATIVE_GROUPS: dict[str, tuple[str, ...]] = {
    "contracts": ("integration::release_contracts::",),
    "protocol": ("integration::protocol::",),
    "projects": ("integration::sealed_projects::", "integration::single_component::"),
    "rest": (),
}

# Run `--lib` unfiltered once in the `projects` shard so the other shards avoid
# compiling and linking the lib unit-test harness.
LINUX_LIB_SHARD = "projects"

# Disjoint Windows native C shard partition over `cargo test --test native`.
# Pull requests run the three balanced `WINDOWS_PR_SHARDS` covering all
# `integration::` + `links::` tests minus `protocol` and `projects`.
# Pushes to `master` run all six `WINDOWS_PUSH_SHARDS` for 100% coverage.
# `integration-rest` skips every explicit integration shard so newly added
# `integration::*` modules are covered automatically on PRs; `rest` skips
# `integration::` and `links::` so newly added top-level native modules are
# covered automatically on `master`.
WINDOWS_PR_SHARDS = ("integration-generated", "integration-os-nm-uds", "integration-rest")
WINDOWS_PUSH_SHARDS = (
    "protocol",
    "projects",
    *WINDOWS_PR_SHARDS,
    "rest",
)
WINDOWS_SHARDS = WINDOWS_PUSH_SHARDS
WINDOWS_EXPLICIT_GROUPS: dict[str, tuple[str, ...]] = {
    "protocol": ("integration::protocol::", "integration::release_contracts::"),
    "projects": ("integration::sealed_projects::", "integration::single_component::"),
    "integration-generated": ("integration::generated_c::",),
    "integration-os-nm-uds": ("integration::os::", "integration::nm::", "integration::uds::"),
}
WINDOWS_INTEGRATION_SCOPE = ("integration::", "links::")

# Run `--lib` unfiltered once in the lightest PR shard so `native-tests` lib
# unit tests (e.g. Windows Job Object tests) run on both PRs and `master`
# without compiling/linking the lib harness in the remaining shards.
WINDOWS_LIB_SHARD = "integration-generated"


def _native_cargo_base() -> list[str]:
    return [
        "cargo",
        "test",
        "--locked",
        "-p",
        "autosar-config-core",
        "--features",
        "native-tests",
    ]


def linux_shard_commands(shard: str) -> list[tuple[str, list[str]]]:
    """Return the ordered Cargo test commands for one Linux native shard."""
    if shard not in LINUX_NATIVE_GROUPS:
        valid = ", ".join(LINUX_SHARDS)
        raise ValueError(f"Unknown Linux native shard {shard!r}; expected one of: {valid}")

    base = _native_cargo_base()
    plan: list[tuple[str, list[str]]] = []
    if shard == LINUX_LIB_SHARD:
        # Compile both test binaries in one parallel Cargo invocation instead of serially.
        plan.append(("build", [*base, "--lib", "--test", "native", "--no-run"]))
        plan.append(("lib", [*base, "--lib", "--no-fail-fast"]))

    native_cmd = [*base, "--test", "native", "--no-fail-fast", "--"]
    if shard == "rest":
        for group_shard in LINUX_SHARDS:
            if group_shard == "rest":
                continue
            for prefix in LINUX_NATIVE_GROUPS[group_shard]:
                native_cmd.extend(["--skip", prefix])
    else:
        native_cmd.extend(LINUX_NATIVE_GROUPS[shard])
    plan.append((f"native:{shard}", native_cmd))
    return plan


def windows_shard_commands(shard: str) -> list[tuple[str, list[str]]]:
    """Return the ordered Cargo test commands for one Windows native shard."""
    if shard not in WINDOWS_SHARDS:
        valid = ", ".join(WINDOWS_SHARDS)
        raise ValueError(f"Unknown Windows native shard {shard!r}; expected one of: {valid}")

    base = _native_cargo_base()
    plan: list[tuple[str, list[str]]] = []
    if shard == WINDOWS_LIB_SHARD:
        plan.append(("build", [*base, "--lib", "--test", "native", "--no-run"]))
        plan.append(("lib", [*base, "--lib", "--no-fail-fast"]))

    native_cmd = [*base, "--test", "native", "--no-fail-fast", "--"]
    if shard == "rest":
        for prefix in WINDOWS_INTEGRATION_SCOPE:
            native_cmd.extend(["--skip", prefix])
    elif shard == "integration-rest":
        native_cmd.extend(WINDOWS_INTEGRATION_SCOPE)
        for prefixes in WINDOWS_EXPLICIT_GROUPS.values():
            for prefix in prefixes:
                native_cmd.extend(["--skip", prefix])
    else:
        native_cmd.extend(WINDOWS_EXPLICIT_GROUPS[shard])
    plan.append((f"native:{shard}", native_cmd))
    return plan


CORE = ROOT / "core"
HARNESS_TARGETS = {
    "lib": ("autosar_config_core", ["lib"]),
    "native": ("native", ["test"]),
}


def _checkout_sha() -> str:
    return (
        os.environ.get("GITHUB_SHA")
        or subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True
        ).strip()
    )


def _executables(stream: str, package_id: str) -> dict[str, Path]:
    found = {}
    for line in stream.splitlines():
        item = json.loads(line)
        if (
            item["reason"] != "compiler-artifact"
            or item["package_id"] != package_id
            or item["profile"]["test"] is not True
            or not item["executable"]
        ):
            continue
        target = item["target"]
        for suite, identity in HARNESS_TARGETS.items():
            if (target["name"], target["kind"]) == identity:
                if suite in found:
                    raise ValueError(f"Duplicate Cargo test executable for {suite}")
                found[suite] = Path(item["executable"])
    if found.keys() != HARNESS_TARGETS.keys():
        raise ValueError(
            f"Expected lib and native Cargo test executables, got {list(found)}"
        )
    return found


def _binary_names() -> dict[str, str]:
    suffix = ".exe" if sys.platform == "win32" else ""
    return {suite: suite + suffix for suite in HARNESS_TARGETS}


def build_harness(output: Path) -> None:
    package_id = subprocess.check_output(
        ["cargo", "pkgid", "--locked", "-p", "autosar-config-core"], cwd=ROOT, text=True
    ).strip()
    stream = subprocess.check_output(
        [
            *_native_cargo_base(),
            "--lib",
            "--test",
            "native",
            "--no-run",
            "--message-format=json-render-diagnostics",
        ],
        cwd=ROOT,
        encoding="utf-8",
    )
    binaries = _executables(stream, package_id)
    output.mkdir(parents=True)
    names = _binary_names()
    for suite, executable in binaries.items():
        shutil.copy(executable, output / names[suite])
    manifest = {
        "sha": _checkout_sha(),
        "platform": sys.platform,
        "CARGO_MANIFEST_DIR": str(CORE),
        "executables": names,
    }
    (output / "manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf-8"
    )


def _prebuilt_plan(
    manifest: Path, plan: list[tuple[str, list[str]]]
) -> list[tuple[str, list[str]]]:
    data = json.loads(manifest.read_text(encoding="utf-8"))
    names = _binary_names()
    for key, expected in (
        ("sha", _checkout_sha()),
        ("platform", sys.platform),
        ("CARGO_MANIFEST_DIR", str(CORE)),
        ("executables", names),
    ):
        if data.get(key) != expected:
            raise ValueError(f"Native manifest {key} mismatch: expected {expected!r}")
    paths = {}
    for suite, name in names.items():
        path = manifest.absolute().parent / name
        if not path.is_file() or path.is_symlink():
            raise ValueError(f"Missing or invalid native test binary: {path}")
        if sys.platform == "linux":
            path.chmod(path.stat().st_mode | 0o100)
        paths[suite] = str(path)

    # Cargo consumes everything up to the separator. Preserve libtest argv verbatim.
    commands = []
    for label, command in plan:
        if label != "build":
            args = command[command.index("--") + 1 :] if "--" in command else []
            commands.append((label, [paths[label.partition(":")[0]], *args]))
    return commands


def _run_shard_plan(
    shard: str, plan: list[tuple[str, list[str]]], manifest: Path | None = None
) -> int:
    """Execute every suite even when an earlier test suite fails."""
    cwd, env = ROOT, None
    if manifest is not None:
        plan = _prebuilt_plan(manifest, plan)
        cwd, env = CORE, {**os.environ, "CARGO_MANIFEST_DIR": str(CORE)}
    exit_code = 0
    started_all = time.monotonic()
    for label, command in plan:
        print(f"=== [{shard}] {label}: {' '.join(command)} ===", flush=True)
        started = time.monotonic()
        result = subprocess.run(command, cwd=cwd, env=env, check=False)
        elapsed = time.monotonic() - started
        print(
            f"=== [{shard}] {label} finished in {elapsed:.1f}s (exit={result.returncode}) ===",
            flush=True,
        )
        if result.returncode != 0:
            if label == "build":
                return result.returncode
            if exit_code == 0:
                exit_code = result.returncode
    total = time.monotonic() - started_all
    print(f"=== [{shard}] shard total: {total:.1f}s (exit={exit_code}) ===", flush=True)
    return exit_code


def run_linux_shard(shard: str, manifest: Path | None = None) -> int:
    """Execute every test suite assigned to Linux `shard`."""
    return _run_shard_plan(shard, linux_shard_commands(shard), manifest)


def run_windows_shard(shard: str, manifest: Path | None = None) -> int:
    """Execute every test suite assigned to Windows `shard`."""
    return _run_shard_plan(shard, windows_shard_commands(shard), manifest)


def analysis_checks(
    samples_dir: str,
    sarif_path: str,
    python: str | None = None,
    *,
    group: str = "all",
) -> list[tuple[str, list[str]]]:
    """Select from the 7 C analysis checks in deterministic order.

    Every heavy check (clang-tidy, cppcheck, clang, cmake/ninja) already saturates
    all runner vCPUs internally; running them sequentially avoids CPU/cache
    oversubscription (measured 135s sequential vs 179s oversubscribed on 4 vCPUs)
    and eliminates concurrent filesystem contention on generated sample trees.
    """
    interpreter = python or sys.executable
    checks = [
        (
            "test_generated_format",
            [
                interpreter,
                "-B",
                "-m",
                "unittest",
                "discover",
                "-s",
                "tests/python/native",
                "-p",
                "test_generated_format.py",
            ],
        ),
        (
            "test_clang_build",
            [
                interpreter,
                "-B",
                "-m",
                "unittest",
                "discover",
                "-s",
                "tests/python/native",
                "-p",
                "test_clang_build.py",
            ],
        ),
        (
            "quality:runtime",
            [
                interpreter,
                "-m",
                "autosar_tooling",
                "quality",
                "--scope",
                "runtime",
                "--c-samples",
                samples_dir,
            ],
        ),
        (
            "c-check:misra",
            [
                interpreter,
                "-m",
                "autosar_tooling",
                "c-check",
                "--samples-dir",
                samples_dir,
                "--sarif",
                sarif_path,
            ],
        ),
        (
            "test_c_analysis",
            [
                interpreter,
                "-B",
                "-m",
                "unittest",
                "discover",
                "-s",
                "tests/python/native",
                "-p",
                "test_c_analysis.py",
            ],
        ),
        (
            "test_cmake_build",
            [
                interpreter,
                "-B",
                "-m",
                "unittest",
                "discover",
                "-s",
                "tests/python/native",
                "-p",
                "test_cmake_build.py",
            ],
        ),
        (
            "test_offline_delivery",
            [
                interpreter,
                "-B",
                "-m",
                "unittest",
                "discover",
                "-s",
                "tests/python/native",
                "-p",
                "test_offline_delivery.py",
            ],
        ),
    ]
    if group == "all":
        return checks
    if group == "runtime":
        return [check for check in checks if check[0] == "quality:runtime"]
    if group == "clang-misra":
        return [check for check in checks if check[0] != "quality:runtime"]
    raise ValueError(f"Unknown C analysis group: {group}")


def run_c_analysis(samples_dir: str, sarif_path: str, group: str = "all") -> int:
    """Run one ordered group with grouped logs and a per-check timing summary."""
    samples = Path(samples_dir).resolve()
    if not samples.is_dir():
        print(f"Missing C analysis samples directory: {samples}", file=sys.stderr)
        return 1
    resolved_samples = str(samples)
    env = {**os.environ, "AUTOSAR_C_ANALYSIS_SAMPLES": resolved_samples}
    env.pop("AUTOSAR_C_CHECK_ALREADY_RUN", None)
    checks = analysis_checks(resolved_samples, sarif_path, group=group)
    summary: list[tuple[str, int, float]] = []
    started_all = time.monotonic()
    c_check_passed = False

    for name, command in checks:
        check_env = (
            {**env, "AUTOSAR_C_CHECK_ALREADY_RUN": "1"}
            if name == "test_c_analysis" and c_check_passed
            else env
        )
        started = time.monotonic()
        completed = subprocess.run(
            command,
            cwd=ROOT,
            env=check_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        if name == "c-check:misra":
            c_check_passed = completed.returncode == 0
        elapsed = time.monotonic() - started
        summary.append((name, completed.returncode, elapsed))
        if completed.returncode == 0:
            print(f"::group::[PASS] {name} ({elapsed:.1f}s)", flush=True)
            if completed.stdout:
                print(completed.stdout.rstrip("\n"), flush=True)
            print("::endgroup::", flush=True)
        else:
            print(
                f"::error::C analysis check failed: {name} "
                f"(exit={completed.returncode}, {elapsed:.1f}s)",
                flush=True,
            )
            print(
                f"=== [FAIL] {name} (exit={completed.returncode}, {elapsed:.1f}s) ===",
                flush=True,
            )
            if completed.stdout:
                print(completed.stdout.rstrip("\n"), flush=True)
            print(f"=== END {name} ===", flush=True)

    total_wall = time.monotonic() - started_all
    print("\n=== C analysis timing summary ===", flush=True)
    for name, code, elapsed in summary:
        status = "PASS" if code == 0 else f"FAIL({code})"
        print(f"  {name:24s} {status:8s} {elapsed:6.1f}s", flush=True)
    print(f"  Wall clock: {total_wall:.1f}s", flush=True)
    failed = [code for _, code, _ in summary if code != 0]
    return failed[0] if failed else 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m autosar_tooling.ci_native",
        description="Run Linux/Windows native C shards and C analysis checks.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    shard_cmd = sub.add_parser(
        "run-shard", help="Run one Linux native test shard"
    )
    shard_cmd.add_argument("shard", choices=LINUX_SHARDS)

    win_shard_cmd = sub.add_parser(
        "run-windows-shard",
        help="Run one Windows native test shard",
    )
    win_shard_cmd.add_argument("shard", choices=WINDOWS_SHARDS)

    for command in (shard_cmd, win_shard_cmd):
        command.add_argument("--prebuilt-manifest", type=Path)
    build_cmd = sub.add_parser(
        "build-harness", help="Package native Rust test executables"
    )
    build_cmd.add_argument("output", type=Path)

    analysis_cmd = sub.add_parser("run-analysis", help="Run C analysis checks")
    analysis_cmd.add_argument("--group", choices=("all", "runtime", "clang-misra"), default="all")
    analysis_cmd.add_argument(
        "--samples-dir",
        default=os.environ.get("AUTOSAR_C_ANALYSIS_SAMPLES", "build/c-analysis-samples"),
    )
    analysis_cmd.add_argument("--sarif", default="build/cppcheck.sarif")

    args = parser.parse_args(argv)
    if args.command == "build-harness":
        build_harness(args.output)
        return 0
    if args.command == "run-shard":
        return run_linux_shard(args.shard, args.prebuilt_manifest)
    if args.command == "run-windows-shard":
        return run_windows_shard(args.shard, args.prebuilt_manifest)
    return run_c_analysis(args.samples_dir, args.sarif, args.group)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    raise SystemExit(main())
