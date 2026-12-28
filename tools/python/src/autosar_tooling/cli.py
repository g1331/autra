"""Developer tooling entry points."""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import tempfile
from pathlib import Path


def test_native() -> int:
    from autosar_tooling import ROOT

    env = {**os.environ, "AUTOSAR_PYTHON": sys.executable, "PYTHONUTF8": "1"}
    if os.name == "nt":
        # Use one absolute spelling for Rust, Python, and native build tooling,
        # even when the inherited TEMP or TMP uses a Windows 8.3 alias.
        temp = str(Path(tempfile.gettempdir()).resolve())
        env.update(TEMP=temp, TMP=temp)
    result = subprocess.run(
        [
            "cargo",
            "test",
            "--locked",
            "-p",
            "autosar-config-core",
            "--features",
            "native-tests",
            "--lib",
            "--test",
            "native",
        ],
        cwd=ROOT,
        env=env,
        check=False,
    )
    return result.returncode


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("test-native", help="Run the native Rust tests with the project's Python")
    preflight = commands.add_parser("preflight", help="Run checks selected by the local diff")
    base = preflight.add_mutually_exclusive_group()
    base.add_argument("revision", nargs="?", help="Base revision (also accepted by just)")
    base.add_argument(
        "--base", help="Compare from the fork with this revision (default: origin/master)"
    )
    preflight.add_argument("--dry-run", action="store_true")
    preflight.add_argument("--with-ui-review", action="store_true")
    quality = commands.add_parser("quality", help="Check source hygiene and incremental formatting")
    baseline = quality.add_mutually_exclusive_group()
    baseline.add_argument("--base")
    baseline.add_argument("--merge-base")
    quality.add_argument("--all-format", action="store_true")
    quality.add_argument(
        "--scope",
        choices=("ui", "tooling", "core", "desktop", "runtime", "all"),
        default="all",
    )
    quality.add_argument("--c-samples", type=Path)
    quick_check = quality.add_mutually_exclusive_group()
    quick_check.add_argument("--commit-msg", type=Path, help="Check only this commit-msg hook file")
    quick_check.add_argument(
        "--pr-title", metavar="TITLE", help="Check only this English Conventional Commits PR title"
    )
    quality.add_argument("--commit-head", default="HEAD")
    c_check = commands.add_parser(
        "c-check", help="Run single-tree Cppcheck + MISRA C:2012 analysis"
    )
    c_check.add_argument("--project", type=Path, action="append", default=[])
    c_check.add_argument(
        "--samples-dir", type=Path, help="Analyze every generated sample subdirectory"
    )
    c_check.add_argument("--sarif", type=Path, help="Optional SARIF 2.1.0 output path")
    c_check.add_argument("--jobs", type=int, help="Parallel Cppcheck worker count")
    c_check.add_argument(
        "--list-deviations", action="store_true", help="Print inline suppression summary table"
    )
    commands.add_parser(
        "fetch-official", help="Download and verify the pinned official development archives"
    )
    requirement = commands.add_parser(
        "requirements",
        help="List a specification's undisposed official requirement IDs and stale ID citations",
    )
    requirement.add_argument(
        "document",
        nargs="?",
        help="Specification document name, such as SWS_CANInterface; without it, check every committed catalog offline",
    )
    requirement.add_argument(
        "--check-gaps-github",
        action="store_true",
        help="Check all gap issues online via gh (default: offline)",
    )
    mode = requirement.add_mutually_exclusive_group()
    mode.add_argument(
        "--stale-only",
        action="store_true",
        help="Fail only on stale citations, for a module whose rework is still open",
    )
    mode.add_argument(
        "--update",
        action="store_true",
        help="Write the document's catalog from the archive, registering it for the required check",
    )
    requirement.add_argument(
        "--module",
        help="Module abbreviation, such as CanIf, to account SWS_BSWGeneral for; with --update, register the module for the required check",
    )
    coverage = commands.add_parser(
        "coverage",
        help="Draw the architecture diagrams with each delivered module's requirement accounting",
    )
    coverage.add_argument(
        "--output",
        type=Path,
        required=True,
        help="Directory for architecture.svg and architecture-full.svg",
    )
    baremetal = commands.add_parser(
        "baremetal",
        help="Run bare-metal Cortex-M cross-compilation, static memory budget, host-header leak, and QEMU preemption gates",
    )
    baremetal.add_argument("baremetal_args", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if args.command == "preflight":
        from autosar_tooling.preflight import main as run_preflight

        return run_preflight(
            args.base or args.revision or "origin/master", args.dry_run, args.with_ui_review
        )
    if args.command == "test-native":
        return test_native()
    if args.command == "baremetal":
        from autosar_tooling.baremetal import main as run_baremetal

        return run_baremetal(args.baremetal_args)
    if args.command == "coverage":
        from autosar_tooling.coverage import generate

        return generate(args.output)
    if args.command == "c-check":
        from autosar_tooling.c_check import check

        projects = list(args.project)
        if args.samples_dir is not None:
            projects.extend(
                sorted(p for p in args.samples_dir.iterdir() if (p / "CMakeLists.txt").is_file())
            )
        if not args.list_deviations and not projects:
            parser.error("c-check requires --project, --samples-dir, or --list-deviations")
        return check(
            projects, sarif_path=args.sarif, jobs=args.jobs, list_deviations=args.list_deviations
        )
    if args.command == "fetch-official":
        from autosar_tooling.official import fetch

        return fetch()
    if args.command == "requirements":
        from autosar_tooling import requirements

        if args.document and args.check_gaps_github:
            parser.error("--check-gaps-github checks all catalogs; omit the document")
        if args.document:
            return requirements.check(
                args.document, stale_only=args.stale_only, update=args.update, module=args.module
            )
        if args.stale_only or args.update or args.module:
            parser.error("--stale-only, --update and --module require a document")
        return requirements.check_all(check_gaps_github=args.check_gaps_github)
    if args.command == "quality":
        from autosar_tooling.quality import main as check_quality

        options = (
            (["--base", args.base] if args.base else [])
            + (["--merge-base", args.merge_base] if args.merge_base else [])
            + (["--all-format"] if args.all_format else [])
        )
        if args.c_samples:
            options += ["--c-samples", str(args.c_samples)]
        if args.pr_title is not None:
            options.append(f"--pr-title={args.pr_title}")
        if args.commit_msg:
            options += ["--commit-msg", str(args.commit_msg)]
        options += ["--commit-head", args.commit_head]
        return check_quality([*options, "--scope", args.scope])
    return 1
