"""Single-tree Cppcheck + MISRA C:2012 gate over CMake compile_commands.json (ADR 0034)."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

from autosar_tooling import ROOT

EXCLUDED_PREFIXES = ("integration/", "os/src/host/", "kernel/")
PROJECT_SUPPRESSIONS = (
    "missingIncludeSystem",
    "checkersReport",
    "misra-c2012-20.1",
    "misra-c2012-20.5:*_MemMap.h",
    "misra-c2012-2.3",
    "misra-c2012-2.4",
    "misra-c2012-2.5",
    "misra-c2012-8.7",
)
SUPPRESS_PATTERN = re.compile(
    r"cppcheck-suppress\s+([A-Za-z0-9_.-]+)(?:\s*;\s*(.*?))?(?:\*/|$)", re.DOTALL
)


def find_cppcheck() -> tuple[Path, Path]:
    """Locate the Cppcheck executable and its misra.py addon."""
    raw = os.environ.get("CPPCHECK") or shutil.which("cppcheck")
    if not raw:
        raise FileNotFoundError("cppcheck not found; install Cppcheck 2.21.0 or set CPPCHECK")
    binary = Path(raw).resolve(strict=True)
    candidates = []
    if env_dir := os.environ.get("CPPCHECK_ADDON_DIR"):
        candidates.append(Path(env_dir) / "misra.py")
    candidates.extend(
        [
            binary.parent / "addons" / "misra.py",
            binary.parent.parent / "share" / "cppcheck" / "addons" / "misra.py",
            *sorted((binary.parent.parent / "share").glob("cppcheck*/addons/misra.py")),
        ]
    )
    for candidate in candidates:
        if candidate.is_file():
            return binary, candidate.resolve()
    raise FileNotFoundError(f"misra.py addon not found next to {binary}; set CPPCHECK_ADDON_DIR")


def filter_compile_commands(db_path: Path, project_root: Path, output_path: Path) -> int:
    """Keep only owned target TUs (exclude host simulation and third-party kernel per ADR 0030)."""
    root = project_root.resolve()
    entries = json.loads(db_path.read_text(encoding="utf-8"))
    kept = []
    for entry in entries:
        relative = Path(entry["file"]).resolve().relative_to(root).as_posix()
        if not relative.startswith(EXCLUDED_PREFIXES):
            kept.append(entry)
    output_path.write_text(json.dumps(kept, indent=2) + "\n", encoding="utf-8")
    return len(kept)


def parse_xml(xml_path: Path, project_root: Path, sample_name: str = "") -> list[dict]:
    """Parse Cppcheck XML diagnostics restricted to owned project files."""
    root = project_root.resolve()
    tree = ET.parse(xml_path)
    results = []
    for error in tree.findall(".//error"):
        locations = error.findall("location")
        if not locations:
            continue
        raw_file = locations[0].attrib.get("file", "")
        try:
            rel = Path(raw_file).resolve().relative_to(root).as_posix()
        except ValueError:
            continue
        if rel.startswith(EXCLUDED_PREFIXES):
            continue
        results.append(
            {
                "sample": sample_name,
                "rule": error.attrib["id"],
                "severity": error.attrib.get("severity", "warning"),
                "file": rel,
                "line": int(locations[0].attrib.get("line", "1") or "1"),
                "column": int(locations[0].attrib.get("column", "1") or "1"),
                "message": error.attrib.get("msg", error.attrib["id"]),
            }
        )
    return results


def analyze_project(
    project: Path,
    *,
    platform: str | None = None,
    jobs: int | None = None,
    compile_commands: Path | None = None,
) -> list[dict]:
    """Run Cppcheck + MISRA + project addon on one generated ECU project."""
    binary, misra = find_cppcheck()
    project = project.resolve(strict=True)
    target_platform = platform or ("win64" if os.name == "nt" else "unix64")
    worker_count = jobs or min(4, os.cpu_count() or 2)
    with tempfile.TemporaryDirectory(prefix="autsaro-c-check-") as tmp:
        scratch = Path(tmp)
        if compile_commands is None:
            cmake = os.environ.get("CMAKE") or shutil.which("cmake")
            ninja = os.environ.get("NINJA") or shutil.which("ninja")
            cc = os.environ.get("AUTOSAR_CC") or shutil.which("gcc") or shutil.which("cc")
            if not cmake or not ninja or not cc:
                raise FileNotFoundError("cmake, ninja and a C compiler are required for c-check")
            build_dir = scratch / "cmake"
            subprocess.run(
                [
                    cmake,
                    "-S",
                    str(project),
                    "-B",
                    str(build_dir),
                    "-G",
                    "Ninja",
                    f"-DCMAKE_MAKE_PROGRAM={ninja}",
                    f"-DCMAKE_C_COMPILER={cc}",
                    "-DCMAKE_EXPORT_COMPILE_COMMANDS=ON",
                ],
                check=True,
                capture_output=True,
                text=True,
            )
            compile_commands = build_dir / "compile_commands.json"
        filtered_db = scratch / "compile_commands.json"
        if filter_compile_commands(compile_commands, project, filtered_db) == 0:
            raise ValueError(f"{project}: no owned translation units in {compile_commands}")
        addon_cfg = scratch / "c_addon.json"
        addon_cfg.write_text(
            json.dumps(
                {
                    "script": str(Path(__file__).with_name("c_addon.py").resolve()),
                    "args": [f"--data-directory={misra.parent}", f"--source-root={project}"],
                }
            ),
            encoding="utf-8",
        )
        xml_out = scratch / "cppcheck.xml"
        cppcheck_build = scratch / "cppcheck-build"
        cppcheck_build.mkdir()
        cmd = [
            str(binary),
            f"--project={filtered_db}",
            f"--cppcheck-build-dir={cppcheck_build}",
            "--std=c99",
            f"--platform={target_platform}",
            "--enable=warning,style,performance,portability",
            "--inline-suppr",
            "--error-exitcode=1",
            f"--addon={misra}",
            f"--addon={addon_cfg}",
            *(f"-i{project / prefix.rstrip('/')}" for prefix in EXCLUDED_PREFIXES),
            *(f"--suppress={item}" for item in PROJECT_SUPPRESSIONS),
            "--xml",
            f"--output-file={xml_out}",
            f"-j{worker_count}",
        ]
        result = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if result.returncode not in (0, 1) or not xml_out.is_file():
            raise RuntimeError(f"cppcheck failed ({result.returncode}): {result.stderr.strip()}")
        return parse_xml(xml_out, project, sample_name=project.name)


def collect_deviations(root: Path = ROOT) -> list[dict]:
    """Summarize all inline cppcheck-suppress annotations in runtime and Rust C emitters."""
    records = []
    scan_roots = (root / "runtime", root / "core/src/integration")
    for base in scan_roots:
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file() or path.suffix not in {".c", ".h", ".rs"}:
                continue
            text = path.read_text(encoding="utf-8", errors="replace")
            for match in SUPPRESS_PATTERN.finditer(text):
                line = text.count("\n", 0, match.start()) + 1
                rationale = re.sub(r"(?:\\n|\n)\s*\*?\s*", " ", (match.group(2) or "").strip())
                records.append(
                    {
                        "file": path.relative_to(root).as_posix(),
                        "line": line,
                        "rule": match.group(1),
                        "rationale": rationale,
                    }
                )
    return records


def to_sarif(findings: list[dict]) -> dict:
    """Serialize findings as a single-run SARIF 2.1.0 report."""
    results = [
        {
            "ruleId": item["rule"],
            "level": "error" if item.get("severity") == "error" else "warning",
            "message": {"text": item["message"]},
            "locations": [
                {
                    "physicalLocation": {
                        "artifactLocation": {
                            "uri": quote(item["file"], safe="/"),
                            "uriBaseId": "%SRCROOT%",
                        },
                        "region": {"startLine": max(1, int(item["line"]))},
                    }
                }
            ],
        }
        for item in findings
    ]
    return {
        "version": "2.1.0",
        "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
        "runs": [{"tool": {"driver": {"name": "Cppcheck / MISRA"}}, "results": results}],
    }


def _project_source_bytes(project: Path) -> int:
    """Estimate project C source weight for largest-first scheduling."""
    if not project.is_dir():
        return 0
    try:
        return sum(path.stat().st_size for path in project.rglob("*.c") if path.is_file())
    except OSError:
        return 0


def check(
    projects: list[Path],
    *,
    sarif_path: Path | None = None,
    jobs: int | None = None,
    list_deviations: bool = False,
) -> int:
    """CLI entry point: inspect inline deviations or verify 0 unsuppressed findings."""
    if list_deviations:
        print("| File | Line | Rule | Rationale |\n| --- | ---: | --- | --- |")
        for row in collect_deviations():
            print(f"| `{row['file']}` | {row['line']} | `{row['rule']}` | {row['rationale']} |")
        return 0
    all_findings: list[dict] = []
    total_jobs = max(1, jobs if jobs is not None else min(4, os.cpu_count() or 2))
    project_workers = min(total_jobs, len(projects))
    if project_workers > 1:
        per_project_jobs = max(1, total_jobs // project_workers)
        scheduled = sorted(
            range(len(projects)),
            key=lambda idx: (-_project_source_bytes(projects[idx]), idx),
        )
        results_by_index: list[list[dict]] = [[] for _ in projects]
        with ThreadPoolExecutor(max_workers=project_workers) as pool:
            futures = {
                idx: pool.submit(analyze_project, projects[idx], jobs=per_project_jobs)
                for idx in scheduled
            }
            for idx in range(len(projects)):
                results_by_index[idx] = futures[idx].result()
        for project, items in zip(projects, results_by_index):
            all_findings.extend(items)
            print(f"c-check {project.name}: {len(items)} finding(s)")
    else:
        for project in projects:
            items = analyze_project(project, jobs=jobs)
            all_findings.extend(items)
            print(f"c-check {project.name}: {len(items)} finding(s)")
    if sarif_path is not None:
        sarif_path.parent.mkdir(parents=True, exist_ok=True)
        sarif_path.write_text(json.dumps(to_sarif(all_findings), indent=2) + "\n", encoding="utf-8")
    for item in all_findings:
        prefix = f"[{item['sample']}] " if item.get("sample") else ""
        print(
            f"{prefix}{item['file']}:{item['line']}: {item['rule']}: {item['message']}",
            file=sys.stderr,
        )
    return 1 if all_findings else 0
