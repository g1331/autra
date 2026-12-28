"""Run the Linux native C tests and render LLVM line and branch coverage."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import defaultdict
from dataclasses import dataclass, field
from functools import cache
from html import escape
from pathlib import Path

from autosar_tooling.c_runtime import module_directories, module_sources

ROOT = Path(__file__).resolve().parents[4]
UNITY_FLAGS = "-O0 -g -fprofile-instr-generate -fcoverage-mapping -fprofile-update=atomic"
# Select whole behavioral suites so new cases in them are measured automatically.
NATIVE_SUITES = ("runtime_contracts::", "host::", "integration::")
NATIVE_SKIPS = (
    # These verify ABI declarations and sanitizer builds rather than normal execution.
    "integration::release_contracts::",
    "integration::sealed_sanitizers::",
    # The SIGSTOP capture self-test reruns protocol cases already selected above.
    "integration::protocol::capture::",
)


def run_tests(scratch: Path, profiles: Path) -> int:
    native = scratch / "native"
    native.mkdir()
    env = {
        **os.environ,
        "AUTOSAR_CC": shutil.which("clang-18") or "/usr/bin/clang-18",
        "AUTOSAR_OBJDUMP": os.environ.get("AUTOSAR_OBJDUMP")
        or shutil.which("objdump")
        or "/usr/bin/objdump",
        "AUTOSAR_NM": os.environ.get("AUTOSAR_NM") or shutil.which("nm") or "/usr/bin/nm",
        "AUTOSAR_GIT": os.environ.get("AUTOSAR_GIT", "/usr/bin/git"),
        "AUTOSAR_PYTHON": sys.executable,
        "AUTOSAR_C_COVERAGE": "1",
        "AUTOSAR_OS_OUTPUT_DIRECTORY": str(scratch / "os"),
        "AUTOSAR_OS_SHARD": "0/1",
        "TMPDIR": str(native),
        "LLVM_PROFILE_FILE": str(profiles / "%p-%m.profraw"),
    }
    env.pop("AUTOSAR_SANITIZE", None)
    cargo = [
        "cargo",
        "test",
        "--locked",
        "-p",
        "autosar-config-core",
        "--features",
        "native-tests",
        "--test",
        "native",
        "--no-fail-fast",
    ]
    skips = [argument for suite in NATIVE_SKIPS for argument in ("--skip", suite)]
    native_status = subprocess.run(
        [*cargo, "--", *NATIVE_SUITES, *skips], cwd=ROOT, env=env, check=False
    )
    os_status = subprocess.run(
        [
            sys.executable,
            "-B",
            "-m",
            "unittest",
            "discover",
            "-s",
            "tests/python/native",
            "-p",
            "test_os_suites.py",
        ],
        cwd=ROOT,
        env=env,
        check=False,
    )
    host_lock_status = subprocess.run(
        [
            sys.executable,
            "-B",
            "-m",
            "unittest",
            "discover",
            "-s",
            "tests/python/native",
            "-p",
            "test_host_boundaries.py",
            "-k",
            "test_production_fatal_stops_without_signal_handler_or_crt_cleanup",
        ],
        cwd=ROOT,
        env=env,
        check=False,
    )
    # Run every registered Unity target, including the separate CanIf driver-double suite.
    unity_build = scratch / "unity"
    unity_commands = [
        [
            "cmake",
            "-S",
            "tests/c",
            "-B",
            str(unity_build),
            "-G",
            "Ninja",
            f"-DCMAKE_C_COMPILER={env['AUTOSAR_CC']}",
            f"-DCMAKE_C_FLAGS={UNITY_FLAGS}",
            "-DCMAKE_BUILD_TYPE=Debug",
        ],
        ["cmake", "--build", str(unity_build)],
        ["ctest", "--test-dir", str(unity_build), "--output-on-failure"],
    ]
    unity_status = 0
    for command in unity_commands:
        unity_status = subprocess.run(command, cwd=ROOT, env=env, check=False).returncode
        if unity_status:
            break
    return (
        native_status.returncode
        or os_status.returncode
        or host_lock_status.returncode
        or unity_status
    )


def runtime_path(relative: Path) -> Path:
    _, family, *rest = relative.parts
    if family == "os" and rest[:2] == ["src", "host"]:
        return Path("runtime", "host", "os", *rest[2:])
    return relative


def require_runtime_module_coverage(executed: set[str]) -> None:
    expected = {
        runtime_path(source.relative_to(ROOT)).as_posix()
        for source in module_sources(ROOT / "runtime")
    }
    if missing := sorted(expected - executed):
        raise ValueError("No executed C coverage for runtime modules: " + ", ".join(missing))


@cache
def original_sources(project: Path) -> dict[str, str]:
    metadata = json.loads((project / "meta/integration.json").read_text(encoding="utf-8"))
    return {delivered: original for original, delivered in metadata["originalBswSources"].items()}


def flat_runtime_source(source: Path, relative: Path) -> Path | None:
    if len(relative.parts) != 2 or relative.parts[0] not in {"src", "include"}:
        return None
    # The independent chain consumers copy module, common and host files into flat directories.
    kind, name = relative.parts
    runtime = ROOT / "runtime"
    directories = [
        *module_directories(runtime, kind),
        runtime / "common" / kind,
        runtime / "host" / kind,
    ]
    contents = source.read_bytes()
    matches = [
        directory / name
        for directory in directories
        if (directory / name).is_file() and (directory / name).read_bytes() == contents
    ]
    return runtime_path(matches[0].relative_to(ROOT)) if len(matches) == 1 else None


def report_source(source: Path, scratch: Path) -> Path | None:
    if source.is_relative_to(ROOT / "runtime"):
        relative = source.relative_to(ROOT)
        return runtime_path(relative) if {"src", "include"}.intersection(relative.parts) else None
    if not source.is_relative_to(scratch / "native"):
        return None
    project = next(
        (parent for parent in source.parents if (parent / "meta/integration.json").is_file()), None
    )
    if project is None:
        # Independent consumers put emitted files at their original paths in Scratch.
        _, *relative_parts = source.relative_to(scratch / "native").parts
        relative = Path(*relative_parts)
        if not relative.is_relative_to("generated"):
            return flat_runtime_source(source, relative)
    else:
        relative = source.relative_to(project)
        if original := original_sources(project).get(relative.as_posix()):
            original = Path(original)
            # Only exact delivered copies contribute to the repository source totals.
            if (
                original.parts[0] == "runtime"
                and source.read_bytes() == (ROOT / original).read_bytes()
            ):
                return runtime_path(original)
            return None
    if not relative.is_relative_to("generated") or not {"src", "include"}.intersection(
        relative.parts
    ):
        return None
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    return Path("generated", *relative.parts[1:-1], relative.stem, digest, relative.name)


def coverage_builds(scratch: Path, profiles: Path):
    # %m is a runtime signature, not a unique key for different macro builds.
    # Match raw profiles to the linked ELF, including same-named os_harness targets.
    groups = defaultdict(list)
    for raw in sorted(profiles.glob("*.profraw")):
        if not raw.stat().st_size:  # _exit or a signal before the runtime wrote counters
            continue
        info = subprocess.check_output(["llvm-profdata-18", "show", "--binary-ids", raw], text=True)
        ids = re.findall(r"^[0-9a-f]+$", info.partition("Binary IDs:")[2], re.MULTILINE)
        if len(ids) != 1:
            raise ValueError(f"Expected one ELF build ID in {raw}")
        groups[ids[0]].append(raw)
    for binary in sorted(scratch.rglob("*")):
        if not binary.is_file() or not os.access(binary, os.X_OK):
            continue
        with binary.open("rb") as stream:
            if stream.read(4) != b"\x7fELF":
                continue
        notes = subprocess.check_output(
            ["readelf", "-n", binary], text=True, env={**os.environ, "LC_ALL": "C"}
        )
        match = re.search(r"Build ID: ([0-9a-f]+)", notes)
        if match and match[1] in groups:
            yield binary, match[1], groups.pop(match[1])
    if groups:
        raise ValueError(
            f"Missing coverage binaries for profiles: {[paths[0].name for paths in groups.values()]}"
        )


def collect(
    binary: Path, raws: list[Path], merged: Path, *, profdata="llvm-profdata-18", cov="llvm-cov-18"
):
    subprocess.run([profdata, "merge", "-sparse", "-j=1", "-o", merged, *raws], check=True)
    # Never pass multiple objects: LLVM 18 can discard a function with a different hash.
    command = [cov, "export", binary, f"-instr-profile={merged}", "-num-threads=1"]
    # Use LLVM's own line iterator (including multi-line and skipped regions).
    lines = defaultdict(dict)
    for record in subprocess.check_output(
        [*command, "-format=lcov"], encoding="utf-8"
    ).splitlines():
        if record.startswith("SF:"):
            source = record[3:]
        elif record.startswith("DA:"):
            number, count = record[3:].split(",")[:2]
            lines[source][int(number)] = int(count) > 0
    data = json.loads(subprocess.check_output(command))["data"][0]
    return lines, data["functions"]


@cache
def macro_source(name: str) -> str:
    # Different *_Cfg.h definitions can share both a basename and coordinates.
    path = Path(name)
    return f"{path.name}@{hashlib.sha256(path.read_bytes()).hexdigest()}"


def branch_outcomes(function: dict):
    # File IDs are local to a function. Walk expansion regions back to the
    # invocation, preserving nested call sites without using those IDs as keys.
    names = function["filenames"]
    parents = {region[6]: region for region in function["regions"] if region[7] == 1}
    occurrences = defaultdict(int)
    for branch in function["branches"]:
        file_id = branch[6]
        span = tuple(branch[:4])
        expansion = []
        while file_id in parents:
            parent = parents[file_id]
            expansion.append((macro_source(names[file_id]), span))
            file_id = parent[5]
            span = tuple(parent[:4])
        # Retain repeated conditions at the same span, independently of
        # unrelated branches enabled elsewhere in the translation unit.
        location = (span, tuple(reversed(expansion)), branch[8])
        ordinal = occurrences[location]
        occurrences[location] += 1
        for side, count in zip(("true", "false"), branch[4:6], strict=True):
            yield names[file_id], (*location, ordinal, side), count > 0


@dataclass
class Coverage:
    lines: dict[int, bool] = field(default_factory=dict)
    branches: dict[tuple, bool] = field(default_factory=dict)
    gaps: dict[str, list[str]] = field(default_factory=dict)

    def include(self, target: str, variant: "Coverage") -> None:
        for number, hit in variant.lines.items():
            self.lines[number] = self.lines.get(number, False) or hit
        for key, hit in variant.branches.items():
            self.branches[key] = self.branches.get(key, False) or hit
        missing = [str(number) for number, hit in variant.lines.items() if not hit]
        missing.extend(branch_label(key) for key, hit in variant.branches.items() if not hit)
        if missing:
            self.gaps[target] = missing


def branch_label(key: tuple) -> str:
    span, expansion, kind, ordinal, side = key
    label = f"{span[0]}:{span[1]}-{span[2]}:{span[3]}"
    for name, region in expansion:
        label += f" → {name}:{region[0]}:{region[1]}-{region[2]}:{region[3]}"
    return f"{label} [{kind}.{ordinal}] {side}"


def target_coverage(lines: dict, functions: list) -> dict[str, Coverage]:
    files = defaultdict(Coverage)
    for name, counts in lines.items():
        files[name].lines = counts
    for function in functions:
        for name, key, hit in branch_outcomes(function):
            branches = files[name].branches
            branches[key] = branches.get(key, False) or hit
    return files


def summarize(files) -> dict:
    totals = {}
    for metric, attribute in (("line", "lines"), ("branch", "branches")):
        counts = [getattr(file, attribute) for file in files]
        total = sum(map(len, counts))
        covered = sum(sum(entries.values()) for entries in counts)
        totals.update(
            {
                f"{metric}_total": total,
                f"{metric}_covered": covered,
                f"{metric}_percent": 100 * covered / total if total else 0,
            }
        )
    return totals


def ratios(totals: dict) -> str:
    return " · ".join(
        f"{label} {totals[metric + '_covered']}/{totals[metric + '_total']} "
        f"({totals[metric + '_percent']:.2f}%)"
        for metric, label in (("line", "Lines"), ("branch", "Branches"))
    )


PAGE = """<!doctype html><meta charset="utf-8"><title>C source coverage</title>
<style>body{font:16px system-ui;margin:2rem;color:#142536}a{color:#075684}
pre{line-height:1.5}summary{cursor:pointer}details{overflow-wrap:anywhere}
.hit{background:#dbf5e6}.miss{background:#ffe1da}td{padding:.25rem 1rem}</style>"""


def write_report(output: Path, records: dict, sources: dict) -> None:
    index = [PAGE, "<h1>Clang 18 · C source coverage</h1>"]
    summary = {}
    details = {}
    for section in ("runtime", "generated"):
        files = {path: records[path] for path in sorted(records) if path.parts[0] == section}
        summary[section] = summarize(files.values())
        index.append(
            f"<h2>{section}/ · {len(files)} files</h2><p>{ratios(summary[section])}</p><table>"
        )
        for path, file in files.items():
            name = escape(path.as_posix())
            link = f"source-{len(details)}.html"
            index.append(
                f'<tr><td><a href="{link}">{name}</a></td><td>{ratios(summarize([file]))}</td></tr>'
            )
            branches = {branch_label(key): hit for key, hit in sorted(file.branches.items())}
            details[path.as_posix()] = {
                "lines": file.lines,
                "branches": branches,
                "gaps": file.gaps,
            }
            page = [
                PAGE,
                '<a href="index.html">All files</a>',
                f"<h2>{name}</h2>",
                "<details><summary>Uncovered lines and outcomes by executable</summary>",
            ]
            for target, gaps in file.gaps.items():
                page.append(f"<p><b>{escape(target)}</b> {escape(', '.join(gaps))}</p>")
            page.append("</details><pre>")
            outcomes = defaultdict(list)
            for key, hit in sorted(file.branches.items()):
                outcomes[key[0][0]].append((branch_label(key), hit))
            for number, line in enumerate(
                sources[path].read_text(encoding="utf-8").splitlines(), 1
            ):
                color = {True: "hit", False: "miss", None: ""}[file.lines.get(number)]
                page.append(
                    f'<span class="{color}" id="L{number}">{number:5}  {escape(line)}</span>'
                )
                for label, hit in outcomes[number]:
                    page.append(
                        f'       <span class="{"hit" if hit else "miss"}">{escape(label)}</span>'
                    )
            page.append("</pre>")
            (output / link).write_text("\n".join(page), encoding="utf-8")
        index.append("</table>")
    (output / "index.html").write_text("\n".join(index), encoding="utf-8")
    (output / "coverage-summary.json").write_text(json.dumps(summary), encoding="utf-8")
    (output / "coverage.json").write_text(json.dumps(details), encoding="utf-8")


def render(scratch: Path, profiles: Path, output: Path) -> None:
    unity = scratch / "unity"
    listing = subprocess.check_output(["ctest", "--test-dir", unity, "--show-only=json-v1"])
    pending = {Path(test["command"][0]).resolve() for test in json.loads(listing)["tests"]}
    if not pending:
        raise ValueError("No registered Unity targets")
    records = defaultdict(Coverage)
    sources = {}
    executed = set()
    sealed_host_batch_ran = False
    fatal_ran = False
    for binary, build_id, raws in coverage_builds(scratch, profiles):
        target = f"{binary.relative_to(scratch)} ({build_id[:12]})"
        for name, variant in target_coverage(
            *collect(binary, raws, profiles / "merged.profdata")
        ).items():
            source = Path(name).resolve()
            relative = report_source(source, scratch)
            if relative is None:
                continue
            sources[relative] = source
            records[relative].include(target, variant)
            if any(variant.lines.values()):
                executed.add(relative.as_posix())
                if relative.parts[0] == "runtime":
                    pending.discard(binary)
                if relative.name == "Ecu_HostBatch.c" and source.is_relative_to(scratch):
                    sealed_host_batch_ran = True
                if binary.name == "production-lock" and relative.name == "Can_HostLock.c":
                    fatal_ran = True
    if pending:
        raise ValueError(f"No executed runtime coverage for Unity targets: {sorted(pending)}")
    require_runtime_module_coverage(executed)
    for prefix in ("runtime/os/", "runtime/host/", "generated/", "runtime/ecu/src/"):
        if not any(path.startswith(prefix) for path in executed):
            raise ValueError(f"No executed C coverage recorded for {prefix}")
    if not sealed_host_batch_ran:
        raise ValueError("No executed C coverage recorded for the sealed HostBatch")
    if not fatal_ran:
        raise ValueError("No executed C coverage recorded for fatal production locks")
    write_report(output, records, sources)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "build/coverage/c")
    args = parser.parse_args()
    if sys.platform != "linux":
        parser.error("C coverage requires the Linux Clang 18 toolchain")
    output = args.output.resolve()
    output.mkdir(parents=True)
    with tempfile.TemporaryDirectory(prefix="autsaro-cov-") as directory:
        scratch = Path(directory).resolve() / "build"
        scratch.mkdir()
        profiles = scratch.parent / "profiles"
        profiles.mkdir()
        status = run_tests(scratch, profiles)
        render(scratch, profiles, output)
        return status


if __name__ == "__main__":
    raise SystemExit(main())
