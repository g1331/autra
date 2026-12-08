"""Linux native C sharding and parallel C analysis runner for CI."""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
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

# Run `--lib` unfiltered once in the fastest native shard so the other shards
# avoid compiling and linking the lib unit-test harness.
LINUX_LIB_SHARD = "projects"


def linux_shard_commands(shard: str) -> list[tuple[str, list[str]]]:
    """Return the ordered Cargo test commands for one Linux native shard."""
    if shard not in LINUX_NATIVE_GROUPS:
        valid = ", ".join(LINUX_SHARDS)
        raise ValueError(f"Unknown Linux native shard {shard!r}; expected one of: {valid}")

    base = [
        "cargo",
        "test",
        "--locked",
        "-p",
        "autosar-config-core",
        "--features",
        "native-tests",
    ]
    plan: list[tuple[str, list[str]]] = []
    if shard == LINUX_LIB_SHARD:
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


def run_linux_shard(shard: str) -> int:
    """Execute every Cargo command assigned to `shard` without hiding later suites."""
    exit_code = 0
    started_all = time.monotonic()
    for label, command in linux_shard_commands(shard):
        print(f"=== [{shard}] {label}: {' '.join(command)} ===", flush=True)
        started = time.monotonic()
        result = subprocess.run(command, cwd=ROOT, check=False)
        elapsed = time.monotonic() - started
        print(
            f"=== [{shard}] {label} finished in {elapsed:.1f}s (exit={result.returncode}) ===",
            flush=True,
        )
        if result.returncode != 0 and exit_code == 0:
            exit_code = result.returncode
    total = time.monotonic() - started_all
    print(f"=== [{shard}] shard total: {total:.1f}s (exit={exit_code}) ===", flush=True)
    return exit_code


def analysis_lanes(
    samples_dir: str,
    sarif_path: str,
    python: str | None = None,
) -> list[tuple[str, list[tuple[str, list[str]]]]]:
    """Group the 7 read-only C analysis checks into 3 concurrent CPU-balanced lanes.

    Each check operates read-only on `samples_dir` and uses its own temporary
    scratch directories; only `c-check` writes `sarif_path`.
    """
    interpreter = python or sys.executable
    return [
        (
            "clang-tidy",
            [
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
            ],
        ),
        (
            "cppcheck",
            [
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
            ],
        ),
        (
            "clang-and-cmake",
            [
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
            ],
        ),
    ]


def run_c_analysis(samples_dir: str, sarif_path: str) -> int:
    """Run all 7 C analysis checks across concurrent lanes with non-interleaved logs."""
    resolved_samples = str(Path(samples_dir).resolve())
    env = {**os.environ, "AUTOSAR_C_ANALYSIS_SAMPLES": resolved_samples}
    lanes = analysis_lanes(resolved_samples, sarif_path)
    print_lock = threading.Lock()
    results_lock = threading.Lock()
    summary: list[tuple[str, str, int, float]] = []
    started_all = time.monotonic()

    def run_lane(lane_name: str, checks: list[tuple[str, list[str]]]) -> None:
        for name, command in checks:
            started = time.monotonic()
            completed = subprocess.run(
                command,
                cwd=ROOT,
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                check=False,
            )
            elapsed = time.monotonic() - started
            with results_lock:
                summary.append((lane_name, name, completed.returncode, elapsed))
            with print_lock:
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

    with ThreadPoolExecutor(max_workers=len(lanes)) as pool:
        futures = [pool.submit(run_lane, lane_name, checks) for lane_name, checks in lanes]
        for future in futures:
            future.result()

    total_wall = time.monotonic() - started_all
    total_cpu_sum = sum(elapsed for _, _, _, elapsed in summary)
    print("\n=== C analysis timing summary ===", flush=True)
    for lane_name, name, code, elapsed in sorted(summary, key=lambda row: (row[0], row[1])):
        status = "PASS" if code == 0 else f"FAIL({code})"
        print(f"  [{lane_name:15s}] {name:24s} {status:8s} {elapsed:6.1f}s", flush=True)
    print(
        f"  Wall clock: {total_wall:.1f}s (sum of individual checks: {total_cpu_sum:.1f}s)",
        flush=True,
    )
    failed = [code for _, _, code, _ in summary if code != 0]
    return failed[0] if failed else 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m autosar_tooling.ci_native",
        description="Run Linux native C shards and parallel C analysis checks.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    shard_cmd = sub.add_parser("run-shard", help="Run one Linux native Cargo test shard")
    shard_cmd.add_argument("shard", choices=LINUX_SHARDS)

    analysis_cmd = sub.add_parser(
        "run-analysis", help="Run the 7 C analysis checks across concurrent lanes"
    )
    analysis_cmd.add_argument(
        "--samples-dir",
        default=os.environ.get("AUTOSAR_C_ANALYSIS_SAMPLES", "build/c-analysis-samples"),
    )
    analysis_cmd.add_argument("--sarif", default="build/cppcheck.sarif")

    args = parser.parse_args(argv)
    if args.command == "run-shard":
        return run_linux_shard(args.shard)
    return run_c_analysis(args.samples_dir, args.sarif)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    raise SystemExit(main())
