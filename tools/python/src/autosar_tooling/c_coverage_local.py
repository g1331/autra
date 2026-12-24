"""CMake Tools hooks for the selected Unity tests, independent of the CI gate."""

import argparse
import os
import shutil
import subprocess
from collections import defaultdict
from pathlib import Path

from autosar_tooling.c_coverage import (
    ROOT,
    UNITY_FLAGS,
    Coverage,
    collect,
    ratios,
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
    subprocess.run([
        "cmake", "-S", ROOT / "tests/c", "-B", build, "-G", "Ninja",
        "-DAUTRA_COVERAGE_BUILD=ON", "-DCMAKE_BUILD_TYPE=Debug",
        f"-DCMAKE_C_COMPILER={clang}", f"-DCMAKE_C_FLAGS={UNITY_FLAGS}",
    ], check=True)
    subprocess.run(["cmake", "--build", build], check=True)
    (build / "active").touch()


def lcov(records: dict[Path, Coverage]) -> str:
    # The shared merger stores hit/miss, not invocation counts.
    rows = []
    for path, file in sorted(records.items()):
        rows.append(f"SF:{path.as_posix()}")
        for number, hit in sorted(file.lines.items()):
            rows.append(f"DA:{number},{int(hit)}")
        rows.extend([f"LF:{len(file.lines)}", f"LH:{sum(file.lines.values())}"])
        for index, (key, hit) in enumerate(sorted(file.branches.items())):
            rows.append(f"BRDA:{key[0][0]},0,{index},{int(hit)}")
        rows.extend([f"BRF:{len(file.branches)}", f"BRH:{sum(file.branches.values())}", "end_of_record"])
    return "\n".join(rows) + "\n"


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
    parser.add_argument("action", choices=("prepare", "report"))
    parser.add_argument("build", type=Path)
    args = parser.parse_args()
    (prepare if args.action == "prepare" else report)(args.build.resolve())
