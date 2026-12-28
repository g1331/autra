"""CMake Tools hooks for the selected Unity tests, independent of the CI gate."""

import argparse
import json
import os
import shutil
import subprocess
from collections import defaultdict
from collections.abc import Iterable
from pathlib import Path

from autosar_tooling.c_coverage import (
    ROOT,
    UNITY_FLAGS,
    Coverage,
    collect,
    ratios,
    runtime_path,
    summarize,
    target_coverage,
)


def llvm_tools():
    portable = ROOT / "build/llvm-mingw-20240619-ucrt-x86_64/bin"
    directory = os.environ.get("AUTRA_LLVM_BIN") or (str(portable) if portable.is_dir() else None)
    tools = []
    for name in ("clang", "llvm-profdata", "llvm-cov"):
        tool = shutil.which(name + "-18", path=directory) or shutil.which(name, path=directory)
        if not tool:
            raise SystemExit(f"Missing {name}. Set AUTRA_LLVM_BIN to the LLVM bin directory.")
        tools.append(tool)
    return tools


def prepare(build: Path) -> None:
    build.mkdir(parents=True, exist_ok=True)
    (build / "active").unlink(missing_ok=True)
    (build / "lcov.info").unlink(missing_ok=True)
    for raw in build.glob("test_*.*.profraw"):
        raw.unlink()
    clang, _, _ = llvm_tools()
    subprocess.run(
        [
            "cmake",
            "-S",
            ROOT / "tests/c",
            "-B",
            build,
            "-G",
            "Ninja",
            "-DAUTRA_COVERAGE_BUILD=ON",
            "-DCMAKE_BUILD_TYPE=Debug",
            f"-DCMAKE_C_COMPILER={clang}",
            f"-DCMAKE_C_FLAGS={UNITY_FLAGS}",
        ],
        check=True,
    )
    subprocess.run(["cmake", "--build", build], check=True)
    (build / "active").touch()


def lcov_record(path: Path, lines: dict[int, bool], branches: Iterable[tuple[int, bool]]) -> str:
    # The shared merger stores hit/miss, not invocation counts.
    rows = [f"SF:{path.as_posix()}"]
    for number, hit in sorted(lines.items()):
        rows.append(f"DA:{number},{int(hit)}")
    rows.extend([f"LF:{len(lines)}", f"LH:{sum(lines.values())}"])
    outcomes = list(branches)
    for index, (line, hit) in enumerate(outcomes):
        rows.append(f"BRDA:{line},0,{index},{int(hit)}")
    rows.extend([f"BRF:{len(outcomes)}", f"BRH:{sum(hit for _, hit in outcomes)}", "end_of_record"])
    return "\n".join(rows) + "\n"


def lcov(records: dict[Path, Coverage]) -> str:
    return "".join(
        lcov_record(
            path, file.lines, ((key[0][0], hit) for key, hit in sorted(file.branches.items()))
        )
        for path, file in sorted(records.items())
    )


def export(build: Path) -> None:
    """Map CI's logical runtime names back to files in the editor's checkout."""
    output = ROOT / "build/c-tests/coverage/lcov.info"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.unlink(missing_ok=True)
    sources = {
        runtime_path(path.relative_to(ROOT)).as_posix(): path
        for path in (ROOT / "runtime").rglob("*")
        if path.is_file()
    }
    records = []
    for name, data in json.loads((build / "coverage.json").read_text(encoding="utf-8")).items():
        if name.startswith("runtime/"):
            lines = {int(number): hit for number, hit in data["lines"].items()}
            branches = (
                (int(label.split(":", 1)[0]), hit) for label, hit in data["branches"].items()
            )
            records.append(lcov_record(sources[name], lines, branches))
    if not records:
        raise SystemExit("No runtime files in the full coverage report")
    output.write_text("".join(records), encoding="utf-8", newline="\n")
    print(f"{len(records)} runtime files. Full report: {build / 'index.html'}")


def report(build: Path) -> None:
    (build / "active").unlink()
    _, profdata, cov = llvm_tools()
    groups = defaultdict(list)
    for raw in build.glob("test_*.*.profraw"):
        groups[raw.with_suffix("").with_suffix("")].append(raw)
    records = defaultdict(Coverage)
    for binary, raws in groups.items():
        data = collect(binary, raws, build / "merged.profdata", profdata=profdata, cov=cov)
        for name, variant in target_coverage(*data).items():
            source = Path(name).resolve()
            if source.is_relative_to(ROOT / "runtime") and variant.lines:
                records[source].include(binary.name, variant)
    if not records:
        raise SystemExit("No runtime coverage recorded. Run coverage-prepare, then CTest.")
    (build / "lcov.info").write_text(lcov(records), encoding="utf-8", newline="\n")
    print(f"{len(groups)} Unity targets: {ratios(summarize(records.values()))}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    actions = {"prepare": prepare, "report": report, "export": export}
    parser.add_argument("action", choices=actions)
    parser.add_argument("build", type=Path)
    args = parser.parse_args()
    actions[args.action](args.build.resolve())
