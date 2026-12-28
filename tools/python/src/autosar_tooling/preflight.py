"""Plan and run local checks for committed and pending changes."""

from __future__ import annotations

import os
import shlex
import shutil
import subprocess
import sys
import time
from collections import deque
from dataclasses import dataclass
from pathlib import Path

from autosar_tooling import ROOT
from autosar_tooling.ci_selection import select_changes
from autosar_tooling.ci_ui_screenshots import has_visual_ui_changes


def changed_files(base: str, root: Path = ROOT) -> set[str]:
    def git(*args: str) -> bytes:
        result = subprocess.run(["git", *args], cwd=root, capture_output=True, check=False)
        if result.returncode:
            raise ValueError(result.stderr.decode(errors="replace").strip() or "no common ancestor")
        return result.stdout

    try:
        fork = git("merge-base", "--", base, "HEAD").decode().strip()
    except ValueError as error:
        raise ValueError(
            f"No merge base with {base}. Fetch the base or set --base. {error}"
        ) from error

    # Compare each layer separately so a pending revert cannot mask a committed change.
    # Disabling rename detection retains both names as a deletion and an addition.
    diff = ("diff", "--name-only", "--no-renames", "-z")
    data = (
        git(*diff, fork, "HEAD", "--")
        + git(*diff, "--cached", "--")
        + git(*diff, "--")
        + git("ls-files", "--others", "--exclude-standard", "-z")
    )
    return set(os.fsdecode(data).split("\0")) - {""}


@dataclass(frozen=True)
class Check:
    domain: str
    name: str
    command: tuple[str, ...] = ()
    skip: str = ""
    requires: str = ""


def plan(files: set[str], base: str, with_ui_review: bool = False) -> list[Check]:
    python = ("uv", "run", "--locked", "python", "-X", "utf8")
    quality = (*python, "-m", "autosar_tooling", "quality", "--scope")
    checks = [Check("quality", "quality", (*quality, "all", "--merge-base", base))]
    if not files:
        return checks
    areas = select_changes([{"filename": path} for path in files])
    if areas["python"]:
        ruff = ("uv", "run", "--locked", "ruff")
        targets = ("tools", "tests/python", "scripts", "core/tests/fixtures")
        # Explicit top-level files keep process and native suites out of local feedback.
        tests = sorted(
            p.relative_to(ROOT).as_posix() for p in (ROOT / "tests/python").glob("test_*.py")
        )
        if not tests:
            raise ValueError("No top-level Python tests found")
        checks.extend(
            [
                Check("python", "ruff check", (*ruff, "check", *targets)),
                Check("python", "ruff format", (*ruff, "format", "--check", *targets)),
                Check("python", "Python tests", (*python, "-B", "-m", "unittest", *tests)),
            ]
        )
    if areas["core"]:
        checks.append(Check("rust", "cargo fmt", ("cargo", "fmt", "--all", "--", "--check")))
        # Match CI's non-desktop packages and feature sets.
        packages = {
            "autosar-config-core": ("--features", "ipc-types,native-tests,verification-metrics"),
            "autra-cli": (),
        }
        if any(path.startswith("core-assets/") for path in files):
            packages["autosar-config-assets"] = ()
        for package, features in packages.items():
            clippy = ("cargo", "clippy", "--locked", "-p", package, "--all-targets", *features)
            checks.append(Check("rust", f"clippy {package}", (*clippy, "--", "-D", "warnings")))
            checks.append(
                Check("rust", f"test {package}", ("cargo", "test", "--locked", "-p", package))
            )
    npm_test = ("npm", "test", "--prefix", "ui")
    if "core/src/messages.json" in files:
        missing = "" if (ROOT / "ui/node_modules").is_dir() else "missing ui/node_modules"
        checks.append(
            Check("ui", "vocabulary", (*npm_test, "--", "tests/vocabulary.test.mjs"), missing)
        )
    if areas["ui"]:
        for script in ("format:check", "lint", "test", "build"):
            command = npm_test if script == "test" else ("npm", "run", script, "--prefix", "ui")
            checks.append(Check("ui", f"UI {script}", command))
        if has_visual_ui_changes(files):
            hint = "" if with_ui_review else "use --with-ui-review to run ui:review"
            checks.append(
                Check("ui", "ui:review", ("npm", "run", "ui:review", "--prefix", "ui"), hint)
            )
    if areas["c_unit"]:
        checks.append(Check("runtime", "runtime quality", (*quality, "runtime")))
        missing = [tool for tool in ("cmake", "ninja", "ctest") if not shutil.which(tool)]
        if not any(shutil.which(cc) for cc in ("cc", "gcc", "clang", "cl")) and not os.getenv("CC"):
            missing.append("C compiler")
        if missing:
            checks.append(Check("runtime", "C tests", skip="missing " + ", ".join(missing)))
        else:
            checks.extend(
                [
                    Check(
                        "runtime", "C configure", ("cmake", "-S", "tests/c", "--preset", "default")
                    ),
                    Check(
                        "runtime",
                        "C build",
                        ("cmake", "--build", "build/c-tests"),
                        requires="C configure",
                    ),
                    Check(
                        "runtime",
                        "C tests",
                        ("ctest", "--test-dir", "build/c-tests", "--output-on-failure"),
                        requires="C build",
                    ),
                ]
            )
    if areas["workflows"]:
        for command in (("actionlint",), ("zizmor", ".github")):
            tool = command[0]
            checks.append(
                Check("workflows", tool, command, "" if shutil.which(tool) else "not installed")
            )
    return checks


def execute(checks: list[Check], dry_run: bool = False) -> int:
    print("Domains:", ", ".join(dict.fromkeys(check.domain for check in checks)))
    passed = set()
    skipped = failed = status = 0
    for check in checks:
        reason = check.skip
        if not dry_run and check.requires and check.requires not in passed:
            reason = f"{check.requires} did not pass"
        if reason:
            print(f"[SKIP] {check.name} ({reason})")
            skipped += 1
            continue
        if dry_run:
            print(f"[PLAN] {check.name}: {shlex.join(check.command)}")
            continue
        start = time.monotonic()
        try:
            with subprocess.Popen(
                check.command,
                cwd=ROOT,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
            ) as process:
                tail = deque(process.stdout, maxlen=40)
                code = process.wait()
        except OSError as error:
            tail = [str(error)]
            code = 127
        if code:
            print(f"[FAIL] {check.name} (exit {code})")
            if tail:
                print("".join(tail).rstrip())
            failed += 1
            status = status or (code if code > 0 else 128 - code)
        else:
            print(f"[PASS] {check.name} ({time.monotonic() - start:.1f}s)")
            passed.add(check.name)
    if not dry_run:
        print(f"{len(passed)} passed, {skipped} skipped, {failed} failed")
    return status


def main(base: str, dry_run: bool, with_ui_review: bool) -> int:
    try:
        checks = plan(changed_files(base), base, with_ui_review)
    except (OSError, ValueError) as error:
        print(f"preflight: {error}", file=sys.stderr)
        return 2
    return execute(checks, dry_run)
