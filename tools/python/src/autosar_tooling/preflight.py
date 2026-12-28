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
from tempfile import TemporaryDirectory

from autosar_tooling import ROOT
from autosar_tooling.ci_selection import (
    DESKTOP_FILES,
    DESKTOP_RUST_PREFIXES,
    is_documentation,
    select_changes,
)
from autosar_tooling.ci_ui_screenshots import has_visual_ui_changes

C_BUILD = "<temp-build-dir>"
MESSAGES = "core/src/messages.json"


def changed_files(base: str, root: Path | None = None) -> set[str]:
    root = ROOT if root is None else root

    def git(*args: str) -> bytes:
        result = subprocess.run(["git", *args], cwd=root, capture_output=True, check=False)
        if result.returncode:
            detail = result.stderr.decode(errors="replace").strip()
            if args[0] == "merge-base" and result.returncode == 1:
                detail = detail or "no common ancestor"
            raise ValueError(detail or f"git {args[0]} exited with {result.returncode}")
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
    return set(data.decode("utf-8", errors="surrogateescape").split("\0")) - {""}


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
    rows = [{"filename": path} for path in files]
    areas = select_changes(rows)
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
    # UI and desktop harness changes also select desktop CI, but need no local Rust build.
    desktop_rust = any(
        path in DESKTOP_FILES
        or (path.startswith(DESKTOP_RUST_PREFIXES) and not is_documentation(path))
        for path in files
    )
    if areas["core"] or desktop_rust:
        checks.append(Check("rust", "cargo fmt", ("cargo", "fmt", "--all", "--", "--check")))
        # Match CI's package-specific Clippy features and test profiles.
        packages = {}
        if areas["core"]:
            packages["autosar-config-core"] = (
                "--features",
                "ipc-types,native-tests,verification-metrics",
            )
            packages["autra-cli"] = ()
            if any(path.startswith("core-assets/") for path in files):
                packages["autosar-config-assets"] = ()
        if desktop_rust:
            packages["autosar-config-desktop"] = ()
        for package, features in packages.items():
            clippy = ("cargo", "clippy", "--locked", "-p", package, "--all-targets", *features)
            profile = ("--profile", "dev") if package == "autosar-config-desktop" else ()
            test = ("cargo", "test", "--locked", *profile, "-p", package)
            checks.append(Check("rust", f"clippy {package}", (*clippy, "--", "-D", "warnings")))
            checks.append(Check("rust", f"test {package}", test))
    if areas["dependencies"]:
        skip = "" if shutil.which("cargo-deny") else "missing cargo-deny"
        checks.append(
            Check("dependencies", "cargo deny", ("cargo", "deny", "--locked", "check"), skip)
        )
    if any(path.startswith("tests/desktop/") for path in files):
        skip = "" if shutil.which("node") else "missing node"
        command = ("node", "--test", "tests/desktop/unit/*.test.mjs")
        checks.append(Check("desktop", "desktop unit tests", command, skip))
    npm_test = ("npm", "test", "--prefix", "ui")
    # CI counts the shared dictionary as a UI input. Only a full UI run
    # for another input already includes the vocabulary test.
    full_ui = areas["ui"]
    if MESSAGES in files:
        other = [row for row in rows if row["filename"] != MESSAGES]
        full_ui = bool(other) and select_changes(other)["ui"]
    missing = "" if (ROOT / "ui/node_modules").is_dir() else "missing ui/node_modules"
    if desktop_rust:
        checks.append(
            Check("ui", "ipc:check", ("npm", "run", "ipc:check", "--prefix", "ui"), missing)
        )
    if MESSAGES in files and not full_ui:
        checks.append(
            Check("ui", "vocabulary", (*npm_test, "--", "tests/vocabulary.test.mjs"), missing)
        )
    if full_ui:
        for script in ("format:check", "lint", "test", "build"):
            command = npm_test if script == "test" else ("npm", "run", script, "--prefix", "ui")
            checks.append(Check("ui", f"UI {script}", command))
        if has_visual_ui_changes(files):
            hint = "" if with_ui_review else "use --with-ui-review to run ui:review"
            checks.append(
                Check("ui", "ui:review", ("npm", "run", "ui:review", "--prefix", "ui"), hint)
            )
    if areas["c_unit"]:
        checks.append(
            Check("runtime", "runtime quality", (*quality, "runtime", "--merge-base", base))
        )
        missing = [tool for tool in ("cmake", "ninja", "ctest") if not shutil.which(tool)]
        if not any(shutil.which(cc) for cc in ("cc", "gcc", "clang", "cl")) and not os.getenv("CC"):
            missing.append("C compiler")
        if missing:
            checks.append(Check("runtime", "C tests", skip="missing " + ", ".join(missing)))
        else:
            checks.extend(
                [
                    Check(
                        "runtime",
                        "C configure",
                        (
                            "cmake",
                            "-S",
                            "tests/c",
                            "-B",
                            C_BUILD,
                            "-G",
                            "Ninja",
                            "-DCMAKE_BUILD_TYPE=Debug",
                        ),
                    ),
                    Check(
                        "runtime",
                        "C build",
                        ("cmake", "--build", C_BUILD),
                        requires="C configure",
                    ),
                    Check(
                        "runtime",
                        "C tests",
                        ("ctest", "--test-dir", C_BUILD, "--output-on-failure"),
                        requires="C build",
                    ),
                ]
            )
    if areas["workflows"]:
        for command in (("actionlint",), ("zizmor", ".github")):
            tool = command[0]
            checks.append(
                Check(
                    "workflows",
                    tool,
                    command,
                    "" if shutil.which(tool) else "not installed (optional workflows group)",
                )
            )
    return checks


def execute(checks: list[Check], dry_run: bool = False) -> int:
    if not dry_run and any(C_BUILD in check.command for check in checks):
        with TemporaryDirectory(prefix="autra-preflight-c-") as directory:
            return _execute(checks, dry_run, directory)
    return _execute(checks, dry_run)


def _execute(checks: list[Check], dry_run: bool, build_dir: str = C_BUILD) -> int:
    print("Domains:", ", ".join(dict.fromkeys(check.domain for check in checks)))
    passed = set()
    skipped = failed = status = 0
    ui_blocked = False
    for check in checks:
        if ui_blocked and check.domain == "ui":
            continue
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
        if check.domain == "ui" and not (ROOT / "ui/node_modules").is_dir():
            print("[FAIL] UI dependencies (exit 1) missing ui/node_modules, run npm ci --prefix ui")
            status = status or 1
            failed += 1
            ui_blocked = True
            continue
        start = time.monotonic()
        try:
            command = check.command
            if check.domain == "runtime" and C_BUILD in command:
                command = tuple(build_dir if arg == C_BUILD else arg for arg in command)
            resolved = (shutil.which(command[0]) or command[0], *command[1:])
            with subprocess.Popen(
                resolved,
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
        # As in quality, prefer a literal ref named base=... when one exists.
        if (
            base.startswith("base=")
            and subprocess.run(
                [
                    "git",
                    "rev-parse",
                    "--verify",
                    "--quiet",
                    "--end-of-options",
                    f"{base}^{{commit}}",
                ],
                cwd=ROOT,
                capture_output=True,
                check=False,
            ).returncode
        ):
            base = base.removeprefix("base=")
        checks = plan(changed_files(base), base, with_ui_review)
    except (OSError, ValueError) as error:
        print(f"preflight: {error}", file=sys.stderr)
        return 2
    return execute(checks, dry_run)
