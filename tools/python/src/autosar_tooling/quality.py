"""Check source hygiene, changed-line formatting, C headers and clang-tidy, document sizes and paired tool versions."""

from __future__ import annotations

import argparse
import ast
import difflib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import tomllib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from autosar_tooling import ROOT, freertos
from autosar_tooling.c_runtime import module_directories, public_include_directories
from autosar_tooling.process import ProcessSpec, run_bounded

SOURCE_SUFFIXES = {".c", ".h", ".rs", ".ts", ".tsx", ".css", ".py", ".mjs"}
FORMAT_SUFFIXES = {".py", ".c", ".h", ".rs", ".ts", ".tsx", ".css", ".mjs"}
SOURCE_ROOTS = (
    "core/",
    "core-assets/",
    "cli/",
    "src-tauri/",
    "runtime/",
    "fuzz/",
    "ui/src/",
    "ui/tests/",
    "tools/",
    "tests/",
    "scripts/",
)
RUST_ARGUMENT_COUNT_LINT = re.compile(rb"\btoo_many_arguments\b")
HUNK = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@", re.MULTILINE)
# ADR 0034 / #862: keep AGENTS.md and active ADRs concise (<= 8 KiB) so agents do not
# truncate project guidance or accumulate implementation specs; ordinary Markdown
# documents allow up to 64 KiB before splitting.
AGENTS_LIMIT = 8 * 1024
ACTIVE_ADR_LIMIT = 8 * 1024
DOCUMENT_LIMIT = 64 * 1024
DOCUMENT_SIZE_EXEMPT = (
    "CHANGELOG.md",
    "docs/adr/archive/",
    "third_party/",
)
# UI test & hotspot file-size ratchet limits (Issue #1339).
UI_TEST_MAX_LINES = 1500
UI_INDEX_HTML_MAX_LINES = 250
UI_HOTSPOT_TARGET_LINES = 1500
UI_SIZE_BASELINE_REL_PATH = Path("tools/python/src/autosar_tooling/ui_size_baseline.json")
# Production Rust source single-file line-count ratchet limits.
RUST_SOURCE_MAX_LINES = 1500
RUST_SOURCE_SIZE_ROOTS = ("core/src", "src-tauri/src", "cli/src")
RUST_SIZE_BASELINE_REL_PATH = Path("tools/python/src/autosar_tooling/rust_size_baseline.json")
# One LLVM release provides both; PyPI publishes them as separate projects, sometimes days apart.
PAIRED_TOOLS = ("clang-format", "clang-tidy")
UI_ARCH_MODEL_PATH = Path("ui/src/features/views/model/overview.ts")
UI_ARCH_NON_RUNTIME_MODULES = frozenset({"RTE", "EcuM", "CDD"})
UI_I18N_DIR = Path("ui/src/i18n")
UI_I18N_ISSUE_REF = re.compile(r"\bIssue\s*#\d+", re.IGNORECASE)
BACKEND_MESSAGES_PATH = Path("core/src/messages.json")
CLI_ARGS_PATH = Path("cli/src/args.rs")
INTERNAL_PROTOCOL_NAMES = re.compile(
    r"\b(?:HostBatch(?:V\d+)?|ecu_host_batch|host-emulated-nv-store)\b",
    re.IGNORECASE | re.ASCII,
)
README_INTERNAL_NAMES = INTERNAL_PROTOCOL_NAMES
README_LINK_STRIP = re.compile(
    r"\[[^\]]*\]\([^)]+\)|<a\b[^>]*>[^<]*</a>|href=(?:\"[^\"]*\"|'[^']*')",
    re.IGNORECASE,
)
README_BARE_ISSUE_REF = re.compile(r"(?<![A-Za-z0-9_/])#\d{1,5}(?![A-Za-z0-9_-])")
BSW_VERSION_HEADER_PATH = Path("runtime/common/include/Autra_Version.h")
COMM_SOURCE_PATH = Path("runtime/bsw/comm/ComM/src/ComM.c")
SEMVER_CORE = re.compile(r"^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$")
LEGACY_VERSION_HEADER_EXEMPT = {
    "tools/python/src/autosar_tooling/quality.py",
    "tests/python/test_quality.py",
    "CHANGELOG.md",
}
LEGACY_VERSION_HEADER_EXEMPT_PREFIXES = (
    "docs/adr/",
    "third_party/",
)
LEGACY_VERSION_HEADER_BASENAME = "autsaro" + "_version.h"
LEGACY_VERSION_HEADER_PATTERN = re.compile(
    r"(?i:"
    + "autsaro"
    + r"_version\.h)|\b"
    + "AUTSARO"
    + r"_VERSION_H\b|\b"
    + "AUTSARO"
    + r"_SW_|\b"
    + "AUTSARO"
    + r"_SOFTWARE_VERSION\b"
)

COMMIT_TITLE = re.compile(
    r"(?:feat|fix|docs|test|refactor|perf|build|ci|chore)"
    r"(?:\([^\s()]+\))?(?P<breaking>!)?: \S[^\r\n]*"
)
ISSUE_CLOSING_REFERENCE = re.compile(
    r"\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)\b(?:[ \t]*:)?[ \t]*"
    r"(?:(?:[\w-]+/[\w.-]+)?#[0-9]+|https?://github\.com/[\w-]+/[\w.-]+/issues/[0-9]+)\b",
    re.IGNORECASE | re.ASCII,
)
GIT_REVERT = re.compile(
    r'^Revert "[^\n]+"\n\nThis reverts commit [0-9a-f]{40}'
    r"(?:\.|, reversing\nchanges made to [0-9a-f]{40}\.)(?:\n|$)"
)
GIT_SCISSORS = "# ------------------------ >8 ------------------------"
TEXT_LEAK_EXEMPT = {
    "tools/python/src/autosar_tooling/quality.py",
    "tests/python/test_quality.py",
}
# Split literal tokens so this gate definition itself does not trip external text scanners.
TEXT_LEAK_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    # Reject personal Linux /home/<name>/ and macOS /Users/<name>/ home paths while allowing
    # generic <user> placeholders and verified synthetic test fixture usernames (user, alice).
    (
        "host home path",
        re.compile(r"(?<![A-Za-z0-9._-])/home/(?!(?:<[^>]+>|user|alice)/)[A-Za-z0-9._-]+/"),
    ),
    (
        "host home path",
        re.compile(r"(?<![A-Za-z0-9._-])/Users/(?!(?:<[^>]+>|user|alice|Shared)/)[A-Za-z0-9._-]+/"),
    ),
    ("local workspace path", re.compile(r"(?i:/\." + "orca/)")),
    ("local workspace path", re.compile(r"(?i:/\." + "t3/)")),
    ("local workspace path", re.compile(r"(?i:/\." + "ket" + "tu/)")),
    ("local workspace URI", re.compile(r"(?i:ket" + "tu://)")),
    # Reject personal Windows user profile paths (raw or JSON-escaped) while allowing generic
    # <user> placeholders and the synthetic unit-test fixture username ("alice") in core/src/target.rs.
    (
        "Windows user profile path",
        re.compile(r"(?i:C:(?:\\|/)+Users(?:\\|/)+(?![\\/]|(?:<[^>]+>|alice|user)(?:\\|/)))"),
    ),
    # ASCII boundaries also catch names adjacent to Chinese prose, without matching identifiers.
    (
        "internal orchestration handle",
        re.compile(r"(?ai:\b(?:No" + r"lan|Mi" + r"ra|Ow" + r"en)\b)"),
    ),
    # Match assigned roles, not worker threads, worker_id fields or instructions to review a file.
    (
        "internal orchestration role label",
        re.compile(
            r"(?a:\b(?i:worker|reviewer)(?:[ \t]+#?|[-_#])[A-Z0-9]\d*\b"
            r"|评审员?[ \t]*[A-Z0-9]\d*[：:]|\[(?i:worker|reviewer|评审)\])"
        ),
    ),
    ("internal orchestration session ID", re.compile(r"(?i:orca_" + "session_id:)")),
    ("internal orchestration worker ID", re.compile(r"(?i:struct" + "worker_)")),
    ("colloquial metaphor in docs", re.compile("违章" + "抓拍")),
    ("colloquial metaphor in docs", re.compile("量产" + "全血")),
    ("colloquial metaphor in docs", re.compile("黄金" + "模块")),
)
TEXT_LEAK_COMBINED = re.compile(
    "|".join(f"(?:{pattern.pattern})" for _, pattern in TEXT_LEAK_RULES),
)


def strip_commit_msg_comments(message: str) -> str:
    """Strip Git verbose diff (from the scissors line onward) and `#` comment lines."""
    kept: list[str] = []
    for line in message.splitlines():
        if line == GIT_SCISSORS:
            break
        if line.startswith("#"):
            continue
        kept.append(line)
    return "\n".join(kept)


def find_text_leaks(text: str) -> list[tuple[int, str]]:
    """Return (1-based line number, rule label) pairs for forbidden host paths or internal handles."""
    if not TEXT_LEAK_COMBINED.search(text):
        return []
    hits: list[tuple[int, str]] = []
    for number, line in enumerate(text.splitlines(), 1):
        if not TEXT_LEAK_COMBINED.search(line):
            continue
        for label, pattern in TEXT_LEAK_RULES:
            if pattern.search(line):
                hits.append((number, label))
    return hits


def text_leak_errors(paths: list[Path] | None = None) -> list[str]:
    """Scan tracked and non-ignored text files for forbidden host paths and internal handles."""
    errors = []
    for path in repository_paths() if paths is None else paths:
        name = path.as_posix()
        if name in TEXT_LEAK_EXEMPT:
            continue
        full = ROOT / path
        if not full.is_file():
            continue
        data = full.read_bytes()
        if b"\x00" in data[:8192]:
            continue
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            continue
        for number, label in find_text_leaks(text):
            errors.append(
                f"{name}:{number}: forbidden {label} in tracked file; "
                "remove personal host paths and internal orchestration handles"
            )
    return errors


def commit_message_errors(message: str, identity: str, *, merge: bool = False) -> list[str]:
    """Apply Conventional Commits title rules and text-leak checks to a stored commit or commit-msg file."""
    title = message.split("\n", 1)[0]
    prefix = f"commit {identity} ({title!r})"
    return _title_errors(
        title, prefix, commit=message, exempt=merge or bool(GIT_REVERT.match(message))
    )


def pr_title_errors(title: str) -> list[str]:
    """Check a PR title without requiring a commit body for breaking changes."""
    return _title_errors(title, "PR title")


def _title_errors(
    title: str, prefix: str, *, commit: str | None = None, exempt: bool = False
) -> list[str]:
    message = title if commit is None else commit
    errors = [
        f"{prefix}: line {number} contains forbidden {label}; "
        "remove personal host paths and internal orchestration handles"
        for number, label in find_text_leaks(message)
    ]
    if exempt:
        return errors
    if not title.isascii() or not title.isprintable():
        errors.append(f"{prefix}: use English with printable ASCII characters only")
    if ISSUE_CLOSING_REFERENCE.search(message):
        errors.append(f"{prefix}: put issue-closing keywords in the PR body only; use Refs #N here")
    match = COMMIT_TITLE.fullmatch(title)
    if match is None:
        errors.append(
            f"{prefix}: expected Conventional Commits title "
            "<type>[(<scope>)][!]: <description>; "
            "type must be feat, fix, docs, test, refactor, perf, build, ci or chore"
        )
    elif (
        commit is not None
        and match["breaking"]
        and not re.search(r"^BREAKING CHANGE: \S", message, re.MULTILINE)
    ):
        errors.append(f"{prefix}: ! requires a BREAKING CHANGE: footer")
    return errors


def commit_range_errors(base: str, head: str = "HEAD") -> list[str]:
    # The existing first-push source baseline is the empty tree, with no old commits.
    kind = run(["git", "cat-file", "-t", base])
    if kind.returncode:
        raise RuntimeError(kind.stderr.strip())
    revisions = [head] if kind.stdout.strip() == "tree" else [f"{base}..{head}"]
    result = run(["git", "log", "--format=%H%x00%P%x00%B%x00", *revisions, "--"])
    if result.returncode:
        raise RuntimeError(result.stderr.strip())
    fields = result.stdout.split("\0")
    errors = []
    for index in range(0, len(fields) - 1, 3):
        sha, parents, message = fields[index : index + 3]
        errors.extend(
            commit_message_errors(
                message,
                sha.strip()[:8],
                merge=len(parents.split()) > 1,
            )
        )
    return errors


def _capture(
    command: list[str], *, input_text: str | None = None, timeout: int = 60
) -> subprocess.CompletedProcess[bytes]:
    try:
        result = subprocess.run(
            command,
            cwd=ROOT,
            input=input_text.encode("utf-8") if input_text is not None else None,
            capture_output=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise RuntimeError(
            f"quality: argv={command!r} cwd={ROOT} status=timeout exit_code=None\n"
            f"stdout:\n{(error.stdout or b'')[-8192:].decode('utf-8', errors='replace')}\n"
            f"stderr:\n{(error.stderr or b'')[-8192:].decode('utf-8', errors='replace')}"
        ) from error
    if result.returncode:
        result.stderr = (
            f"quality: argv={command!r} cwd={ROOT} status=exited exit_code={result.returncode}\n"
            f"stdout:\n{result.stdout[-8192:].decode('utf-8', errors='replace')}\n"
            f"stderr:\n{result.stderr[-8192:].decode('utf-8', errors='replace')}"
        ).encode()
    return result


def run(
    command: list[str], *, input_text: str | None = None, timeout: int = 60
) -> subprocess.CompletedProcess[str]:
    result = _capture(command, input_text=input_text, timeout=timeout)
    return subprocess.CompletedProcess(
        result.args,
        result.returncode,
        result.stdout.decode("utf-8", errors="replace").replace("\r\n", "\n"),
        result.stderr.decode("utf-8", errors="replace").replace("\r\n", "\n"),
    )


def repository_paths(*, untracked_only: bool = False) -> list[Path]:
    """List index and non-ignored untracked paths; consumers read working-tree bytes."""
    command = ["git", "ls-files", "-z"]
    if untracked_only:
        command.extend(["--others", "--exclude-standard"])
    else:
        command.extend(["--cached", "--others", "--exclude-standard"])
    result = _capture(command)
    if result.returncode:
        raise RuntimeError(result.stderr.decode("utf-8", errors="replace"))
    return [Path(value.decode("utf-8")) for value in result.stdout.split(b"\0") if value]


def source_paths(*, untracked_only: bool = False) -> list[Path]:
    paths = repository_paths(untracked_only=untracked_only)
    return sorted(
        (
            path
            for path in paths
            if path.suffix in SOURCE_SUFFIXES
            and (
                path.as_posix().startswith(SOURCE_ROOTS)
                or path.as_posix() in ("ui/vite.config.ts", "ui/vitest.config.ts")
            )
            and (ROOT / path).is_file()
        ),
        key=lambda path: path.as_posix(),
    )


def hygiene_errors(path: Path) -> list[str]:
    data = (ROOT / path).read_bytes()
    name = path.as_posix()
    errors = []
    if data.startswith(b"\xef\xbb\xbf"):
        errors.append(f"{name}: UTF-8 BOM is not allowed")
    try:
        data.decode("utf-8")
    except UnicodeDecodeError as error:
        errors.append(f"{name}: invalid UTF-8 at byte {error.start}")
        return errors
    if data and not data.endswith(b"\n"):
        errors.append(f"{name}: missing final newline")
    for number, line in enumerate(data.splitlines(), 1):
        if line.endswith((b" ", b"\t")):
            errors.append(f"{name}:{number}: trailing whitespace")
        if b"\t" in line:
            errors.append(f"{name}:{number}: tab character")
        # Keep the lint name out of Rust source so allow, expect and cfg_attr
        # cannot bypass Clippy's argument limit, even in an inactive target.
        if path.suffix == ".rs" and RUST_ARGUMENT_COUNT_LINT.search(line):
            errors.append(f"{name}:{number}: keep Clippy's argument limit enabled")
    if path.suffix == ".py":
        try:
            ast.parse(data, filename=name)
        except SyntaxError as error:
            errors.append(f"{name}:{error.lineno}: Python syntax error: {error.msg}")
    return errors


def document_size_errors(paths: list[Path] | None = None) -> list[str]:
    errors = []
    for path in repository_paths() if paths is None else paths:
        name = path.as_posix()
        if (
            path.suffix != ".md"
            or name.startswith(DOCUMENT_SIZE_EXEMPT)
            or not (ROOT / path).is_file()
        ):
            continue
        # A Windows checkout with CRLF line ends measures the same as the repository.
        size = len((ROOT / path).read_bytes().replace(b"\r\n", b"\n"))
        if name == "AGENTS.md":
            limit = AGENTS_LIMIT
        elif name.startswith("docs/adr/"):
            limit = ACTIVE_ADR_LIMIT
        else:
            limit = DOCUMENT_LIMIT
        if size > limit:
            errors.append(
                f"{name}: {size} bytes exceeds the {limit}-byte document limit; "
                "trim or split it into focused sub-documents"
            )
    return errors


def _count_lines(path: Path) -> int:
    # Normalize CRLF so Windows and Linux checkouts count identical lines.
    return len(path.read_bytes().replace(b"\r\n", b"\n").splitlines())


def _load_ui_size_baseline(base: Path) -> dict[str, dict[str, int]]:
    local = base / UI_SIZE_BASELINE_REL_PATH
    source = local if local.is_file() else ROOT / UI_SIZE_BASELINE_REL_PATH
    data = json.loads(source.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise TypeError(f"{UI_SIZE_BASELINE_REL_PATH.as_posix()}: expected JSON object")
    ui_tests = data.get("ui_tests")
    hotspots = data.get("hotspots")
    if not isinstance(ui_tests, dict) or not isinstance(hotspots, dict):
        raise TypeError(
            f"{UI_SIZE_BASELINE_REL_PATH.as_posix()}: expected 'ui_tests' and 'hotspots' objects"
        )
    return {"ui_tests": ui_tests, "hotspots": hotspots}


def ui_file_size_errors(
    root: Path | None = None,
    *,
    baseline: dict[str, dict[str, int]] | None = None,
) -> list[str]:
    """Enforce line-count caps and non-increasing ratchets for UI tests, index.html, and hotspots."""
    base = ROOT if root is None else root
    errors: list[str] = []
    baseline_name = UI_SIZE_BASELINE_REL_PATH.as_posix()

    try:
        loaded = _load_ui_size_baseline(base) if baseline is None else baseline
    except (OSError, TypeError, ValueError, json.JSONDecodeError) as error:
        return [f"{baseline_name}: failed to load UI size ratchet baseline: {error}"]

    ui_tests_baseline = loaded.get("ui_tests", {})
    hotspots_baseline = loaded.get("hotspots", {})
    if not isinstance(ui_tests_baseline, dict) or not isinstance(hotspots_baseline, dict):
        return [f"{baseline_name}: 'ui_tests' and 'hotspots' must be JSON objects"]

    # 1. Hard cap on ui/index.html to prevent inline pre-paint script bloat.
    index_html = base / "ui" / "index.html"
    if index_html.is_file():
        index_lines = _count_lines(index_html)
        if index_lines > UI_INDEX_HTML_MAX_LINES:
            errors.append(
                f"ui/index.html: {index_lines} lines exceeds the "
                f"{UI_INDEX_HTML_MAX_LINES}-line limit; trim the pre-paint script"
            )

    # 2. Hard cap on all non-baselined UI test files under ui/tests/.
    ui_tests_dir = base / "ui" / "tests"
    if ui_tests_dir.is_dir():
        test_files = sorted(
            path
            for path in ui_tests_dir.rglob("*.test.*")
            if path.is_file() and path.name.endswith((".test.mjs", ".test.ts"))
        )
        for path in test_files:
            rel = path.relative_to(base).as_posix()
            if rel in ui_tests_baseline:
                continue
            lines = _count_lines(path)
            if lines > UI_TEST_MAX_LINES:
                errors.append(
                    f"{rel}: {lines} lines exceeds the {UI_TEST_MAX_LINES}-line UI test limit; "
                    "split tests or extract shared fixtures under ui/tests/support/"
                )

    # 3. Monotonic ratchet on baselined oversized UI test files and hotspots.
    for rel in sorted(set(ui_tests_baseline) & set(hotspots_baseline)):
        errors.append(
            f"{rel}: listed in both 'ui_tests' and 'hotspots' in {baseline_name}; keep one entry"
        )

    for section, entries, target_limit, label in (
        ("ui_tests", ui_tests_baseline, UI_TEST_MAX_LINES, "UI test"),
        ("hotspots", hotspots_baseline, UI_HOTSPOT_TARGET_LINES, "hotspot"),
    ):
        for rel, cap in sorted(entries.items()):
            if not isinstance(cap, int) or isinstance(cap, bool) or cap <= target_limit:
                errors.append(
                    f"{rel}: invalid ratchet cap {cap!r} in {baseline_name} ({section}); "
                    f"expected an integer > {target_limit}"
                )
                continue
            target = base / rel
            if not target.is_file():
                errors.append(
                    f"{rel}: stale entry in {baseline_name} (file no longer exists); "
                    "remove it from the ratchet baseline"
                )
                continue
            lines = _count_lines(target)
            if lines > cap:
                errors.append(
                    f"{rel}: {lines} lines exceeds {label} ratchet baseline of {cap} lines "
                    f"(+{lines - cap}); reduce size or split instead of growing this file"
                )
            elif lines <= target_limit:
                errors.append(
                    f"{rel}: {lines} lines is now within the {target_limit}-line target; "
                    f"remove it from {baseline_name} to tighten the ratchet"
                )

    return errors


def _load_rust_size_baseline(base: Path) -> dict[str, int]:
    local = base / RUST_SIZE_BASELINE_REL_PATH
    source = local if local.is_file() else ROOT / RUST_SIZE_BASELINE_REL_PATH
    data = json.loads(source.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise TypeError(f"{RUST_SIZE_BASELINE_REL_PATH.as_posix()}: expected JSON object")
    rust_sources = data.get("rust_sources")
    if not isinstance(rust_sources, dict):
        raise TypeError(f"{RUST_SIZE_BASELINE_REL_PATH.as_posix()}: expected 'rust_sources' object")
    return rust_sources


def rust_file_size_errors(
    root: Path | None = None,
    *,
    baseline: dict[str, int] | None = None,
) -> list[str]:
    """Enforce the 1,500-line hard cap and non-increasing ratchet on production Rust sources."""
    base = ROOT if root is None else root
    errors: list[str] = []
    baseline_name = RUST_SIZE_BASELINE_REL_PATH.as_posix()

    try:
        rust_baseline = _load_rust_size_baseline(base) if baseline is None else baseline
    except (OSError, TypeError, ValueError, json.JSONDecodeError) as error:
        return [f"{baseline_name}: failed to load Rust size ratchet baseline: {error}"]

    if not isinstance(rust_baseline, dict):
        return [f"{baseline_name}: 'rust_sources' must be a JSON object"]

    # 1. Hard cap on all new or non-baselined production Rust source files.
    for root_rel in RUST_SOURCE_SIZE_ROOTS:
        src_dir = base / root_rel
        if not src_dir.is_dir():
            continue
        for path in sorted(p for p in src_dir.rglob("*.rs") if p.is_file()):
            rel = path.relative_to(base).as_posix()
            if rel in rust_baseline:
                continue
            lines = _count_lines(path)
            if lines > RUST_SOURCE_MAX_LINES:
                errors.append(
                    f"{rel}: {lines} lines exceeds the {RUST_SOURCE_MAX_LINES}-line Rust source limit; "
                    "split into focused submodules"
                )

    # 2. Monotonic ratchet on baselined legacy oversized production Rust files.
    valid_prefixes = tuple(f"{prefix}/" for prefix in RUST_SOURCE_SIZE_ROOTS)
    for rel, cap in sorted(rust_baseline.items()):
        if not rel.startswith(valid_prefixes) or not rel.endswith(".rs"):
            errors.append(
                f"{rel}: out-of-scope entry in {baseline_name}; "
                f"expected a .rs file under {', '.join(RUST_SOURCE_SIZE_ROOTS)}"
            )
            continue
        if not isinstance(cap, int) or isinstance(cap, bool) or cap <= RUST_SOURCE_MAX_LINES:
            errors.append(
                f"{rel}: invalid ratchet cap {cap!r} in {baseline_name}; "
                f"expected an integer > {RUST_SOURCE_MAX_LINES}"
            )
            continue
        target = base / rel
        if not target.is_file():
            errors.append(
                f"{rel}: stale entry in {baseline_name} (file no longer exists); "
                "remove it from the ratchet baseline"
            )
            continue
        lines = _count_lines(target)
        if lines > cap:
            errors.append(
                f"{rel}: {lines} lines exceeds Rust source ratchet baseline of {cap} lines "
                f"(+{lines - cap}); reduce size or split instead of growing this file"
            )
        elif lines <= RUST_SOURCE_MAX_LINES:
            errors.append(
                f"{rel}: {lines} lines is now within the {RUST_SOURCE_MAX_LINES}-line target; "
                f"remove it from {baseline_name} to tighten the ratchet"
            )

    return errors


def markdown_badge_errors(paths: list[Path] | None = None) -> list[str]:
    """Reject GitHub workflow badge paths served from the Shields domain."""
    errors = []
    malformed = "img.shields.io/" + "actions/workflows/"
    for path in repository_paths() if paths is None else paths:
        if path.suffix.lower() != ".md" or not (ROOT / path).is_file():
            continue
        for number, line in enumerate((ROOT / path).read_text(encoding="utf-8").splitlines(), 1):
            if malformed in line:
                errors.append(
                    f"{path.as_posix()}:{number}: malformed workflow badge URL; "
                    "use github.com/<owner>/<repo>/actions/workflows/<workflow>/badge.svg"
                )
    return errors


def paired_tool_errors(lock: Path | None = None) -> list[str]:
    packages = tomllib.loads((lock or ROOT / "uv.lock").read_text(encoding="utf-8"))["package"]
    versions = {
        package["name"]: package["version"]
        for package in packages
        if package["name"] in PAIRED_TOOLS
    }
    if len(versions) == len(PAIRED_TOOLS) and len(set(versions.values())) == 1:
        return []
    found = ", ".join(f"{name} {versions.get(name, 'missing')}" for name in PAIRED_TOOLS)
    return [
        f"uv.lock: {found}; upgrade clang-format and clang-tidy together to the same LLVM release"
    ]


def _extract_ui_arch_modules(source: str) -> dict[str, bool] | None:
    """Parse top-level entries of `const modules: Record<string, ArchModuleNode> = { ... }`."""
    match = re.search(
        r"const\s+modules\s*:\s*Record<\s*string\s*,\s*ArchModuleNode\s*>\s*=\s*\{",
        source,
    )
    if match is None:
        return None
    brace_depth = 1
    paren_depth = 0
    bracket_depth = 0
    in_quote: str | None = None
    in_line_comment = False
    in_block_comment = False
    index = match.end()
    entry_start = index
    entries: list[str] = []
    length = len(source)
    while index < length and brace_depth > 0:
        char = source[index]
        nxt = source[index + 1] if index + 1 < length else ""
        if in_line_comment:
            if char == "\n":
                in_line_comment = False
            index += 1
            continue
        if in_block_comment:
            if char == "*" and nxt == "/":
                in_block_comment = False
                index += 2
            else:
                index += 1
            continue
        if in_quote is not None:
            if char == "\\":
                index += 2
                continue
            if char == in_quote:
                in_quote = None
            index += 1
            continue
        if char == "/" and nxt == "/":
            in_line_comment = True
            index += 2
            continue
        if char == "/" and nxt == "*":
            in_block_comment = True
            index += 2
            continue
        if char in ("'", '"', "`"):
            in_quote = char
            index += 1
            continue
        if char == "{":
            brace_depth += 1
        elif char == "}":
            brace_depth -= 1
            if brace_depth == 0:
                entries.append(source[entry_start:index])
                break
        elif char == "(":
            paren_depth += 1
        elif char == ")":
            paren_depth = max(0, paren_depth - 1)
        elif char == "[":
            bracket_depth += 1
        elif char == "]":
            bracket_depth = max(0, bracket_depth - 1)
        elif char == "," and brace_depth == 1 and paren_depth == 0 and bracket_depth == 0:
            entries.append(source[entry_start:index])
            entry_start = index + 1
        index += 1
    if brace_depth != 0:
        return None
    result: dict[str, bool] = {}
    for raw in entries:
        chunk = re.sub(r"^(?:\s*//[^\n]*\n)*", "", raw).strip()
        entry_match = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\s*:(.*)$", chunk, re.DOTALL)
        if entry_match is None:
            continue
        mod_id, body = entry_match.group(1), entry_match.group(2)
        result[mod_id] = bool(re.search(r"\bplanned\s*:\s*true\b", body))
    return result


def module_capability_errors(
    root: Path | None = None,
    *,
    bsw_modules: list | None = None,
    substitutes: dict[str, str] | None = None,
    companion_modules: frozenset[str] | None = None,
) -> list[str]:
    """Verify runtime C modules, coverage.py inventory, and UI ArchitectureCanvas stay in sync."""
    from autosar_tooling import coverage

    base = ROOT if root is None else root
    errors: list[str] = []
    runtime = base / "runtime"
    os_file = runtime / "os/src/Os.c"
    delivered_runtime = {
        source.stem
        for directory in module_directories(runtime, "src")
        for source in directory.glob("*.c")
        if source.stem.casefold() == directory.parent.name.casefold() and source.is_file()
    }
    if os_file.is_file():
        delivered_runtime.add("Os")

    modules_table = coverage.BSW if bsw_modules is None else bsw_modules
    sub_map = coverage.SUBSTITUTES if substitutes is None else substitutes
    companions = (
        (coverage.COMPANION_MODULES if bsw_modules is None else frozenset())
        if companion_modules is None
        else companion_modules
    )
    coverage_delivered = {item.label for item in modules_table if item.status == coverage.DELIVERED}
    expected_delivered = coverage_delivered | companions
    missing_in_coverage = sorted(delivered_runtime - expected_delivered)
    if missing_in_coverage:
        errors.append(
            "tools/python/src/autosar_tooling/coverage.py: delivered runtime modules missing "
            f"from coverage.BSW DELIVERED or COMPANION_MODULES set: {', '.join(missing_in_coverage)}"
        )
    missing_in_runtime = sorted(expected_delivered - delivered_runtime)
    if missing_in_runtime:
        errors.append(
            "tools/python/src/autosar_tooling/coverage.py: modules marked DELIVERED or COMPANION have no "
            f"runtime C source under runtime/bsw, runtime/mcal or runtime/os: {', '.join(missing_in_runtime)}"
        )
    for item in modules_table:
        if item.status != coverage.SUBSTITUTE:
            continue
        substitute_name = sub_map.get(item.label)
        if not substitute_name or not (
            (base / "runtime" / "ecu" / "src" / f"{substitute_name}.c").is_file()
            or (base / "runtime" / "host" / "src" / f"{substitute_name}.c").is_file()
        ):
            errors.append(
                f"tools/python/src/autosar_tooling/coverage.py: substitute module {item.label} "
                f"is missing runtime C implementation ({substitute_name or 'unmapped'})"
            )

    model_path = base / UI_ARCH_MODEL_PATH
    if not model_path.is_file():
        errors.append(f"{UI_ARCH_MODEL_PATH.as_posix()}: architecture view model is missing")
        return errors
    arch_modules = _extract_ui_arch_modules(model_path.read_text(encoding="utf-8"))
    if not arch_modules:
        errors.append(
            f"{UI_ARCH_MODEL_PATH.as_posix()}: could not parse ArchModuleNode map in buildArchitectureModel"
        )
        return errors
    for mod_id in sorted(delivered_runtime - arch_modules.keys()):
        errors.append(f"{UI_ARCH_MODEL_PATH.as_posix()}: missing delivered runtime module {mod_id}")
    for mod_id, is_planned in sorted(arch_modules.items()):
        if mod_id in delivered_runtime and is_planned:
            errors.append(
                f"{UI_ARCH_MODEL_PATH.as_posix()}: delivered runtime module {mod_id} "
                "must not be marked planned: true"
            )
        elif (
            mod_id not in delivered_runtime
            and mod_id not in UI_ARCH_NON_RUNTIME_MODULES
            and not is_planned
        ):
            errors.append(
                f"{UI_ARCH_MODEL_PATH.as_posix()}: undelivered module {mod_id} "
                "must be marked planned: true"
            )
    return errors


def ui_i18n_issue_leak_errors(root: Path | None = None) -> list[str]:
    """Forbid internal tracker references (`Issue #<n>`) in end-user UI i18n bundles."""
    base = ROOT if root is None else root
    i18n_dir = base / UI_I18N_DIR
    if not i18n_dir.is_dir():
        return [f"{UI_I18N_DIR.as_posix()}: UI i18n directory is missing"]
    errors: list[str] = []
    for path in sorted(i18n_dir.rglob("*.ts*")):
        if not path.is_file():
            continue
        rel = path.relative_to(base).as_posix()
        for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if UI_I18N_ISSUE_REF.search(line):
                errors.append(
                    f"{rel}:{lineno}: forbidden internal issue reference in UI i18n; "
                    "describe product capability directly instead"
                )
    return errors


def backend_message_leak_errors(root: Path | None = None) -> list[str]:
    """Forbid internal host protocol or binary names in end-user backend messages."""
    base = ROOT if root is None else root
    path = base / BACKEND_MESSAGES_PATH
    if not path.is_file():
        return [f"{BACKEND_MESSAGES_PATH.as_posix()}: backend messages bundle is missing"]
    rel = BACKEND_MESSAGES_PATH.as_posix()
    errors: list[str] = []
    for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        for match in INTERNAL_PROTOCOL_NAMES.finditer(line):
            errors.append(
                f"{rel}:{lineno}: forbidden internal name {match[0]}; "
                "describe user-visible behavior directly instead"
            )
    return errors


def cli_help_leak_errors(root: Path | None = None) -> list[str]:
    """Forbid internal host protocol or binary names in user-facing CLI help definitions."""
    base = ROOT if root is None else root
    path = base / CLI_ARGS_PATH
    if not path.is_file():
        return [f"{CLI_ARGS_PATH.as_posix()}: CLI argument definitions are missing"]
    rel = CLI_ARGS_PATH.as_posix()
    errors: list[str] = []
    for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        for match in INTERNAL_PROTOCOL_NAMES.finditer(line):
            errors.append(
                f"{rel}:{lineno}: forbidden internal name {match[0]}; "
                "describe user-visible CLI behavior directly instead"
            )
    return errors


def readme_internal_name_errors(root: Path | None = None) -> list[str]:
    """Keep implementation names out of the two public repository READMEs."""
    base = ROOT if root is None else root
    errors: list[str] = []
    for name in ("README.md", "README.zh-CN.md"):
        path = base / name
        if not path.is_file():
            errors.append(f"{name}: public README is missing")
            continue
        for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            for match in README_INTERNAL_NAMES.finditer(line):
                errors.append(
                    f"{name}:{lineno}: forbidden internal name {match[0]}; "
                    "describe product capability directly instead"
                )
    return errors


def readme_bare_issue_errors(root: Path | None = None) -> list[str]:
    """Forbid unlinked bare `#NNN` internal issue numbers in the public repository READMEs."""
    base = ROOT if root is None else root
    errors: list[str] = []
    for name in ("README.md", "README.zh-CN.md"):
        path = base / name
        if not path.is_file():
            errors.append(f"{name}: public README is missing")
            continue
        in_fence = False
        for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if line.lstrip().startswith("```"):
                in_fence = not in_fence
                continue
            if in_fence:
                continue
            stripped = README_LINK_STRIP.sub(" ", line)
            for match in README_BARE_ISSUE_REF.finditer(stripped):
                errors.append(
                    f"{name}:{lineno}: forbidden bare issue reference {match[0]}; "
                    "describe product capability directly or link explicitly"
                )
    return errors


def _read_c_sw_version(path: Path, prefix: str, rel: str) -> tuple[str | None, list[str]]:
    """Read literal uint8 MAJOR/MINOR/PATCH U-suffixed macros from a C source or header."""
    if not path.is_file():
        return None, [f"{rel}: missing version file"]
    source = path.read_text(encoding="utf-8")
    values: list[str] = []
    errors: list[str] = []
    for part in ("MAJOR", "MINOR", "PATCH"):
        macro = f"{prefix}_SW_{part}_VERSION"
        definitions = [
            tokens
            for line in source.splitlines()
            if len(tokens := line.split()) >= 2 and tokens[0] == "#define" and tokens[1] == macro
        ]
        parsed: int | None = None
        if len(definitions) == 1 and len(definitions[0]) == 3:
            raw = definitions[0][2]
            if raw.endswith("U"):
                digits = raw[:-1]
                if (
                    digits.isascii()
                    and digits.isdigit()
                    and (len(digits) == 1 or not digits.startswith("0"))
                ):
                    candidate = int(digits)
                    if 0 <= candidate <= 255:
                        parsed = candidate
        if parsed is None:
            errors.append(f"{rel}: {macro}: expected one literal uint8 definition with U suffix")
        else:
            values.append(str(parsed))
    if errors:
        return None, errors
    return ".".join(values), []


def bsw_version_sync_errors(root: Path | None = None) -> list[str]:
    """Ensure BSW software version owner and ComM snapshot match the repository release baseline."""
    base = ROOT if root is None else root
    errors: list[str] = []

    tauri_rel = "src-tauri/tauri.conf.json"
    tauri_path = base / tauri_rel
    if not tauri_path.is_file():
        return [f"{tauri_rel}: missing release version anchor"]
    try:
        tauri_data = json.loads(tauri_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        return [f"{tauri_rel}: invalid JSON: {error}"]
    expected = tauri_data.get("version") if isinstance(tauri_data, dict) else None
    if not isinstance(expected, str) or SEMVER_CORE.fullmatch(expected) is None:
        return [f"{tauri_rel}: expected a numeric X.Y.Z version string (found {expected!r})"]

    manifest_specs: tuple[tuple[str, str, tuple[str, ...]], ...] = (
        ("core/Cargo.toml", "toml", ("package", "version")),
        ("cli/Cargo.toml", "toml", ("package", "version")),
        ("src-tauri/Cargo.toml", "toml", ("package", "version")),
        ("ui/package.json", "json", ("version",)),
        ("pyproject.toml", "toml", ("project", "version")),
    )
    for rel, kind, keys in manifest_specs:
        path = base / rel
        if not path.is_file():
            errors.append(f"{rel}: missing release manifest")
            continue
        try:
            data = (
                tomllib.loads(path.read_text(encoding="utf-8"))
                if kind == "toml"
                else json.loads(path.read_text(encoding="utf-8"))
            )
        except (tomllib.TOMLDecodeError, json.JSONDecodeError) as error:
            errors.append(f"{rel}: invalid {kind.upper()}: {error}")
            continue
        current: object = data
        for key in keys:
            current = current.get(key) if isinstance(current, dict) else None
        if current != expected:
            errors.append(
                f"{rel}: version {current!r} does not match {tauri_rel} ({expected!r}); "
                "synchronize all release version files per docs/development/releasing.md"
            )

    for rel, prefix, label in (
        (BSW_VERSION_HEADER_PATH.as_posix(), "AUTRA", "BSW software version owner"),
        (COMM_SOURCE_PATH.as_posix(), "COMM_C", "ComM source software snapshot"),
    ):
        actual, parse_errors = _read_c_sw_version(base / rel, prefix, rel)
        errors.extend(parse_errors)
        if actual is not None and actual != expected:
            errors.append(
                f"{rel}: {prefix}_SW_* version {actual!r} does not match {tauri_rel} ({expected!r}); "
                f"synchronize {label} per docs/development/releasing.md"
            )
    return errors


def legacy_version_header_errors(
    paths: list[Path] | None = None, *, root: Path | None = None
) -> list[str]:
    """Block reintroduction of the retired legacy BSW version header or macro prefix."""
    base = ROOT if root is None else root
    errors: list[str] = []
    for path in repository_paths() if paths is None else paths:
        name = path.as_posix()
        if name in LEGACY_VERSION_HEADER_EXEMPT or name.startswith(
            LEGACY_VERSION_HEADER_EXEMPT_PREFIXES
        ):
            continue
        if path.name.lower() == LEGACY_VERSION_HEADER_BASENAME:
            errors.append(
                f"{name}: forbidden retired BSW version header; "
                "use runtime/common/include/Autra_Version.h"
            )
            continue
        full = base / path
        if not full.is_file():
            continue
        data = full.read_bytes()
        if b"\x00" in data[:8192]:
            continue
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            continue
        if not LEGACY_VERSION_HEADER_PATTERN.search(text):
            continue
        for lineno, line in enumerate(text.splitlines(), 1):
            for match in LEGACY_VERSION_HEADER_PATTERN.finditer(line):
                errors.append(
                    f"{name}:{lineno}: forbidden legacy version token {match[0]}; "
                    "use Autra_Version.h and AUTRA_SW_* instead"
                )
    return errors


def clippy_config_errors(root: Path | None = None) -> list[str]:
    """Ensure core/clippy.toml preserves all workspace guardrails from root clippy.toml."""
    base = ROOT if root is None else root
    root_path = base / "clippy.toml"
    core_path = base / "core" / "clippy.toml"
    errors: list[str] = []
    for path in (root_path, core_path):
        if not path.is_file():
            errors.append(f"{path.relative_to(base).as_posix()}: missing clippy.toml")
    if errors:
        return errors
    try:
        root_cfg = tomllib.loads(root_path.read_text(encoding="utf-8"))
        core_cfg = tomllib.loads(core_path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as error:
        return [f"clippy.toml: invalid TOML syntax: {error}"]

    for key, value in sorted(root_cfg.items()):
        if key.startswith("allow-") and key.endswith("-in-tests") and core_cfg.get(key) != value:
            errors.append(
                f"core/clippy.toml: must preserve root clippy.toml flag {key} = {value!r} "
                f"(found {core_cfg.get(key)!r})"
            )

    root_idents = set(root_cfg.get("doc-valid-idents", []))
    core_idents = set(core_cfg.get("doc-valid-idents", []))
    missing_idents = sorted(root_idents - core_idents)
    if missing_idents:
        errors.append(
            "core/clippy.toml: missing root clippy.toml doc-valid-idents: "
            + ", ".join(missing_idents)
        )

    for section in ("disallowed-methods", "disallowed-macros"):
        root_paths = {
            entry["path"]
            for entry in root_cfg.get(section, [])
            if isinstance(entry, dict) and "path" in entry
        }
        core_paths = {
            entry["path"]
            for entry in core_cfg.get(section, [])
            if isinstance(entry, dict) and "path" in entry
        }
        missing_paths = sorted(root_paths - core_paths)
        if missing_paths:
            errors.append(
                f"core/clippy.toml: missing root clippy.toml {section} path(s): "
                + ", ".join(missing_paths)
            )
    return errors


def resolve_ci_baseline(
    *,
    pull_request: bool,
    base_revision: str = "",
    commit_head: str = "HEAD",
) -> tuple[str, str]:
    """Resolve the `(base, commit_head)` pair for CI `quality` checks.

    On `pull_request` runs, GitHub Actions checks out a synthetic merge commit
    (`refs/pull/<n>/merge`) where `HEAD^1` is the live target branch commit
    (matching the `changes` job diff) and `HEAD^2` is the PR head commit. Using
    `HEAD^1` avoids diffing against a stale `pull_request.base.sha` when the
    target branch advances after PR creation, while `HEAD^1..HEAD^2` still
    evaluates every PR commit.
    """
    resolved_head = commit_head or "HEAD"
    if pull_request:
        parent1 = run(["git", "rev-parse", "--verify", "HEAD^1^{commit}"])
        parent2 = run(["git", "rev-parse", "--verify", "HEAD^2^{commit}"])
        if parent1.returncode == 0 and parent2.returncode == 0:
            head_sha = parent2.stdout.strip()
            expected_head = run(["git", "rev-parse", "--verify", f"{resolved_head}^{{commit}}"])
            if resolved_head == "HEAD" or (
                expected_head.returncode == 0 and expected_head.stdout.strip() == head_sha
            ):
                return parent1.stdout.strip(), head_sha

    base = base_revision.strip()
    if not base or set(base) == {"0"}:
        empty = run(["git", "hash-object", "-w", "-t", "tree", "--stdin"], input_text="")
        if empty.returncode:
            raise RuntimeError(empty.stderr.strip())
        return empty.stdout.strip(), resolved_head

    verified = run(["git", "rev-parse", "--verify", f"{base}^{{commit}}"])
    if verified.returncode:
        raise RuntimeError(verified.stderr.strip())
    return verified.stdout.strip(), resolved_head


def changed_files(base: str) -> set[Path]:
    """Return paths modified relative to base in a single git diff invocation."""
    result = run(["git", "diff", "--no-ext-diff", "--name-only", "-z", base])
    if result.returncode:
        raise RuntimeError(result.stderr.strip())
    return {Path(name) for name in result.stdout.split("\0") if name}


def renamed_sources(base: str) -> dict[Path, Path]:
    """Map each path renamed since base to its old path."""
    result = run(["git", "diff", "--no-ext-diff", "-M", "--name-status", "-z", base])
    if result.returncode:
        raise RuntimeError(result.stderr.strip())
    fields = result.stdout.split("\0")
    renamed = {}
    index = 0
    while index < len(fields) - 1:
        status = fields[index]
        if status.startswith(("R", "C")):
            renamed[Path(fields[index + 2])] = Path(fields[index + 1])
            index += 3
        else:
            index += 2
    return renamed


def changed_lines(
    path: Path, base: str, untracked: set[Path], renamed: dict[Path, Path] | None = None
) -> set[int]:
    if path in untracked:
        return set(range(1, len((ROOT / path).read_text(encoding="utf-8").splitlines()) + 1))
    # Naming the old path lets git pair a renamed file, so only its edited lines count.
    old = [renamed[path].as_posix()] if renamed and path in renamed else []
    result = run(
        [
            "git",
            "diff",
            "--no-ext-diff",
            "--no-color",
            "-M",
            "--unified=0",
            base,
            "--",
            path.as_posix(),
            *old,
        ]
    )
    if result.returncode:
        raise RuntimeError(result.stderr.strip())
    lines = set()
    for match in HUNK.finditer(result.stdout):
        start = int(match.group(1))
        count = int(match.group(2) or "1")
        lines.update(range(start, start + count))
    return lines


def _fixed_rte_attributes(source: str) -> set[str]:
    """Expand literal scope/segment pairs in memmap.rs, skipping project names."""
    names = {
        f"RTE_{scope}_SEC_{segment}"
        for scope, segment in re.findall(r'\("(\w+)"\.into\(\), "(\w+)"\)', source)
    }
    for scopes, segment in re.findall(
        r'for scope in \[([^]]+)\]\s*\{\s*sections\.push\(\(scope\.into\(\), "(\w+)"\)\)', source
    ):
        names.update(f"RTE_{scope}_SEC_{segment}" for scope in re.findall(r'"(\w+)"', scopes))
    return names


def _inline_attributes(root: Path) -> set[str]:
    """Follow compiler attributes through the runtime's MemMap and TLS aliases."""
    definitions = []
    sections = set()
    values = set()
    runtime = root / "runtime"
    integration = root / "core/src/integration"
    emit = integration / "emit"
    for path in [
        *runtime.rglob("*.[ch]"),
        *runtime.rglob("*.h.in"),
        *emit.rglob("*.rs"),
        *(integration / "inspect").glob("*.rs"),
    ]:
        source = path.read_text(encoding="utf-8")
        if path.suffix == ".rs":
            source = re.split(r"#\[cfg\(test\)\]\s*mod \w+", source, maxsplit=1)[0]
            # Standalone test helpers may precede production emitters. Match their
            # closing brace at the rustfmt indentation of the cfg attribute.
            source = re.sub(
                r"^([ \t]*)#\[cfg\(test\)\]\s*(?:#\[[^\n]+\]\s*)*"
                r"(?:pub(?:\([^)]*\))?\s+)?fn\s+\w+[^{]*\{(?:[^\n]*\}$|.*?^\1\}$)",
                "",
                source,
                flags=re.MULTILINE | re.DOTALL,
            )
            source = source.replace(r"\n", "\n")
        source = re.sub(r"/\*.*?\*/|//[^\n]*", "", source, flags=re.DOTALL)
        for enum in re.findall(r"\benum\s*\w*\s*\{([^{}]*)\}", source):
            values.update(re.findall(r"(?:^|,)\s*(\w+)", enum))
        if path == emit / "memmap.rs":
            sections.update(_fixed_rte_attributes(source))
        sections.update(re.findall(r"\b[A-Z]\w*_SEC_\w+\b", source))
        definitions.extend(
            re.findall(
                r"^[ \t]*#[ \t]*define[ \t]+(\w+)(?:\([^)]*\))?[ \t]+(.+)$",
                source.replace("\\\n", " "),
                re.MULTILINE,
            )
        )

    attributes = set()
    for name, body in definitions:
        if re.search(
            r"\b(?:__attribute__|__declspec|__thread|_Thread_local|__forceinline)\b", body
        ):
            attributes.add(name)
        elif re.match(r"[\s(]*(?:\(\s*\w+\s*\)[\s(]*)?\d", body):
            values.add(name)
    while True:
        aliases = {
            name for name, body in definitions if body.split("(", 1)[0].strip() in attributes
        }
        constants = {name for name, body in definitions if body.strip(" ()") in values}
        if aliases <= attributes and constants <= values:
            return {
                name
                for name in attributes | (sections - values)
                if not re.search(r"(?:^|_)(?:START|STOP)_SEC_", name)
            }
        attributes.update(aliases)
        values.update(constants)


def clang_format_attribute_macro_errors(root: Path = ROOT) -> list[str]:
    config_path = root / ".clang-format"
    if not config_path.is_file():
        return [".clang-format: missing AttributeMacros configuration"]
    config = config_path.read_text(encoding="utf-8")
    block = re.search(r"^AttributeMacros:[ \t]*\n((?:[ \t]+- [^\n]+\n?)*)", config, re.MULTILINE)
    names = re.findall(r"^[ \t]+- (\w+)", block[1], re.MULTILINE) if block else []
    prefix = ".clang-format: AttributeMacros"
    expected = _inline_attributes(root)
    registered = set(names)
    errors = [f"{prefix} missing {name}" for name in sorted(expected - registered)]
    errors.extend(f"{prefix} unexpected {name}" for name in sorted(registered - expected))
    errors.extend(
        f"{prefix} duplicate {name}" for name in sorted(registered) if names.count(name) > 1
    )
    if names != sorted(names):
        errors.append(f"{prefix} must be sorted")
    return errors


def clang_format() -> str | None:
    return shutil.which("clang-format")


def ruff() -> str | None:
    return shutil.which("ruff")


def formatted_source(path: Path, source: str) -> str:
    if path.suffix == ".rs":
        with tempfile.TemporaryDirectory() as temporary:
            target = Path(temporary) / path.name
            target.write_text(source, encoding="utf-8", newline="\n")
            result = run(
                [
                    "rustfmt",
                    "--edition",
                    "2024",
                    "--config",
                    "skip_children=true",
                    str(target),
                ]
            )
            if result.returncode:
                raise RuntimeError(result.stderr.strip())
            return target.read_text(encoding="utf-8")
    if path.suffix in {".c", ".h"}:
        formatter = clang_format()
        if formatter is None:
            raise RuntimeError("clang-format is missing; run uv sync --locked")
        command = [formatter, "--style=file", f"--assume-filename={path.as_posix()}"]
    elif path.suffix == ".py":
        formatter = ruff()
        if formatter is None:
            raise RuntimeError("ruff is missing; run uv sync --locked")
        command = [formatter, "format", "--stdin-filename", path.as_posix(), "-"]
    else:
        prettier = ROOT / "ui" / "node_modules" / "prettier" / "bin" / "prettier.cjs"
        if not prettier.is_file():
            raise RuntimeError("Prettier is missing; run npm ci --prefix ui")
        command = [
            "node",
            str(prettier),
            "--stdin-filepath",
            path.as_posix(),
            "--config",
            "ui/.prettierrc.json",
        ]
    result = run(command, input_text=source)
    if result.returncode:
        raise RuntimeError(result.stderr.strip())
    return result.stdout


def changed_format_errors(path: Path, source: str, formatted: str, changed: set[int]) -> list[str]:
    before = source.replace("\r\n", "\n").splitlines()
    after = formatted.replace("\r\n", "\n").splitlines()
    errors = []
    for tag, first, end, _, _ in difflib.SequenceMatcher(
        None, before, after, autojunk=False
    ).get_opcodes():
        if tag == "equal":
            continue
        affected = set(range(first + 1, end + 1)) if first != end else {first, first + 1}
        if affected & changed:
            errors.append(
                f"{path.as_posix()}:{first + 1}: format differs from configured formatter"
            )
    return errors


# Public headers include ComStack_Cfg.h and SchM_<Mip>.h, which a generated project provides;
# the independent bsw-contracts fixture stands in. Os_Host.h selects the private host header of
# the checking platform. The sources also need generated configuration headers, so they are
# compiled with generated projects (c-check, native, clang-tidy below).
CONFIGURATION = ROOT / "core" / "tests" / "fixtures" / "bsw-contracts"
PUBLIC_INCLUDES = [
    *public_include_directories(ROOT / "runtime"),
    *(ROOT / "runtime" / name / "include" for name in ("host", "ecu", "os")),
]
OS_PRIVATE = [
    ROOT / "runtime/os/src",
    ROOT / "runtime/os/src/host/common",
    ROOT / "runtime/os/src/host" / ("windows" if os.name == "nt" else "linux"),
]


def public_headers() -> list[Path]:
    return sorted(header for directory in PUBLIC_INCLUDES for header in directory.rglob("*.h"))


def header_unit(header: Path) -> tuple[str, list[str]]:
    """Return a translation unit that uses the header the way its users do."""
    if header.name.endswith("_MemMap.h"):
        # A section protocol is a repeated-include TU, not a standalone empty header.
        prefix = header.name.removesuffix("_MemMap.h").upper()
        source = (
            f'#define {prefix}_START_SEC_CODE\n#include "{header.name}"\n'
            f"{prefix}_SEC_CODE void quality_section(void) {{}}\n"
            f'#define {prefix}_STOP_SEC_CODE\n#include "{header.name}"\n'
        )
        return source, []
    # A header of macros only would otherwise leave an empty, non-ISO translation unit.
    return "typedef int quality_unit;\n", ["-include", str(header)]


def c_syntax_errors() -> list[str]:
    compiler = os.environ.get("AUTOSAR_CC", "gcc")
    errors = []
    for header in public_headers():
        source, forced_header = header_unit(header)
        result = run(
            [
                compiler,
                "-std=c99",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-pedantic",
                "-fsyntax-only",
                *(f"-I{directory}" for directory in (*PUBLIC_INCLUDES, *OS_PRIVATE, CONFIGURATION)),
                "-I",
                str(header.parent),
                *forced_header,
                "-x",
                "c",
                "-",
            ],
            input_text=source,
        )
        if result.returncode:
            name = header.relative_to(ROOT).as_posix()
            errors.append(f"{name}: public header is not self-contained:\n{result.stderr.strip()}")
    return errors


def file_header_errors(path: Path) -> list[str]:
    """Runtime C files open with the standardized pure-ASCII AUTRA file header banner."""
    from autosar_tooling import c_layout

    source = (ROOT / path).read_text(encoding="utf-8", errors="replace")
    return c_layout.file_banner_errors(path.as_posix(), source, generated=False)


# Runtime sources need the generated configuration headers. The FreeRTOS
# kernel and the user application keep their own style.
CLANG_TIDY_CONFIG = ROOT / ".clang-tidy"
CLANG_TIDY_FOREIGN = ("kernel/", "app/")
# Generated names come from the RTE/BSW patterns and configured short names, not from authors.
CLANG_TIDY_RUNTIME_ONLY = {"readability-identifier-naming"}
CLANG_TIDY_LINE = re.compile(r"^(.+?):(\d+):(\d+): (warning|error): (.*?) \[([\w.,-]+)\]$")


def clang_tidy_in_scope(relative: str, rule: str, original: bool) -> bool:
    return not relative.startswith(CLANG_TIDY_FOREIGN) and (
        original or rule not in CLANG_TIDY_RUNTIME_ONLY
    )


def clang_tidy_message(row: dict) -> str:
    return (
        f"{row['file']}:{row['line']}:{row.get('column', 1)}: "
        f"clang-tidy finding [{row['rule']}]: {row['message']}"
    )


def clang_tidy_project(project: Path, tidy: str, *, report: list[dict] | None = None) -> set[str]:
    project = project.resolve()
    target = json.loads((project / "target.json").read_text(encoding="utf-8"))
    if not str(target.get("target", "")).startswith("linux-"):
        raise RuntimeError(f"{project.name}: clang-tidy requires Linux samples")
    integration = json.loads((project / "meta" / "integration.json").read_text(encoding="utf-8"))
    origins = {copy: source for source, copy in integration["originalBswSources"].items()}
    findings: set[str] = set()
    with tempfile.TemporaryDirectory() as temporary:
        scratch = Path(temporary)
        includes = [f"-I{project / name}" for name in target["includePaths"]]
        units = [
            name
            for name in (*target["sources"], *target["entries"].values())
            if not name.startswith(CLANG_TIDY_FOREIGN)
        ]
        # Schedule the largest translation units first so the 4-worker pool avoids tail stalls.
        units.sort(
            key=lambda name: -(project / name).stat().st_size if (project / name).is_file() else 0
        )
        database = [
            {
                "directory": str(project),
                "file": str(project / name),
                "arguments": [
                    "clang",
                    *target["compilerFlags"],
                    *includes,
                    "-c",
                    str(project / name),
                ],
            }
            for name in units
        ]
        (scratch / "compile_commands.json").write_text(json.dumps(database), encoding="utf-8")

        def analyze(name: str) -> subprocess.CompletedProcess[str]:
            return run(
                [
                    tidy,
                    "--quiet",
                    f"--config-file={CLANG_TIDY_CONFIG}",
                    "-p",
                    str(scratch),
                    str(project / name),
                ],
                timeout=600,
            )

        with ThreadPoolExecutor(max_workers=os.cpu_count() or 2) as pool:
            results = list(pool.map(analyze, units))
        for name, result in zip(units, results):
            matches = [CLANG_TIDY_LINE.match(line) for line in result.stdout.splitlines()]
            for match in filter(None, matches):
                try:
                    relative = Path(match[1]).resolve().relative_to(project).as_posix()
                except ValueError:
                    continue
                origin = origins.get(relative)
                for rule in match[6].split(","):
                    row = {
                        "rule": rule,
                        "file": origin or relative,
                        "line": int(match[2]),
                        "column": int(match[3]),
                        "message": match[5],
                        "sample": project.name,
                    }
                    if report is not None:
                        report.append(row)
                    if clang_tidy_in_scope(relative, rule, origin is not None):
                        findings.add(clang_tidy_message(row))
            if result.returncode or any(match and match[4] == "error" for match in matches):
                raise RuntimeError(
                    f"{project.name}: clang-tidy could not analyze {name}:\n{result.stdout}{result.stderr}"
                )
    return findings


def clang_tidy_errors(samples: Path) -> list[str]:
    tidy = shutil.which("clang-tidy")
    if tidy is None:
        raise RuntimeError("clang-tidy is missing; run uv sync --locked")
    projects = sorted(path for path in samples.iterdir() if (path / "target.json").is_file())
    if not projects:
        raise RuntimeError(f"No generated samples in {samples}")
    findings: set[str] = set()
    report_path = os.environ.get("AUTOSAR_CLANG_TIDY_REPORT")
    report: list[dict] = []
    try:
        for project in projects:
            findings.update(
                clang_tidy_project(project, tidy, report=report if report_path else None)
            )
    finally:
        if report_path:
            destination = Path(report_path)
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_text(
                json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
    return sorted(findings)


def fuzz_clang_tidy_errors() -> list[str]:
    """Analyze the handwritten fuzz drivers with their CMake compile commands."""
    tidy = shutil.which("clang-tidy")
    if tidy is None:
        raise RuntimeError("clang-tidy is missing; run uv sync --locked")
    with tempfile.TemporaryDirectory() as scratch:
        configure = run(["cmake", "-S", "tests/c", "-B", scratch, "-G", "Ninja"])
        if configure.returncode:
            raise RuntimeError(f"Cannot configure the fuzz compile database:\n{configure.stderr}")
        units = sorted((ROOT / "fuzz/c").glob("*.c"))
        # The generated-sample gate owns runtime headers. This gate owns fuzz/c/.
        errors = []
        for unit in units:
            result = run(
                [
                    tidy,
                    "--quiet",
                    r"--header-filter=(^|[/\\])fuzz[/\\]c[/\\]",
                    "--warnings-as-errors=*",
                    "-p",
                    scratch,
                    str(unit),
                ],
                timeout=600,
            )
            if result.returncode:
                errors.append(f"Fuzz clang-tidy check failed:\n{result.stderr}")
    return errors


def scoped_paths(scope: str) -> list[Path]:
    prefixes = {
        "ui": ("ui/",),
        "tooling": ("tools/", "tests/python/", "tests/desktop/", "scripts/"),
        "core": ("core/", "core-assets/", "cli/"),
        "desktop": ("src-tauri/", "core/", "core-assets/", "cli/"),
        "runtime": ("runtime/", "fuzz/c/"),
        "all": (*SOURCE_ROOTS, "ui/vite.config.ts", "ui/vitest.config.ts"),
    }[scope]
    return [path for path in source_paths() if path.as_posix().startswith(prefixes)]


def check_line_endings(root: Path = ROOT) -> None:
    """Check fixed checkout bytes, including CRLF exceptions, through Git attributes."""
    git = shutil.which("git")
    if git is None:
        raise ValueError("Asset line endings require Git on PATH")
    with tempfile.TemporaryDirectory() as temporary:
        logs = Path(temporary)
        paths = run_bounded(
            ProcessSpec.seconds(
                [git, "ls-files", "-z"],
                root,
                30,
                logs,
                "assets: tracked-files",
            )
        ).stdout.read_bytes()
        input_file = logs / "paths.bin"
        input_file.write_bytes(paths)
        attributes = (
            run_bounded(
                ProcessSpec.seconds(
                    [git, "check-attr", "-z", "--stdin", "text", "eol"],
                    root,
                    30,
                    logs,
                    "assets: line-ending-attributes",
                    stdin_file=input_file,
                )
            )
            .stdout.read_bytes()
            .split(b"\0")
        )
    for index in range(0, len(attributes) - 1, 6):
        name, _, text, _, _, value = attributes[index : index + 6]
        if text == b"unset" or value not in (b"lf", b"crlf"):
            continue
        relative = name.decode("utf-8")
        path = root / relative
        if not path.is_file():
            continue
        contents = path.read_bytes()
        invalid = (
            b"\r" in contents
            if value == b"lf"
            else (
                b"\n" in contents.replace(b"\r\n", b"") or b"\r" in contents.replace(b"\r\n", b"")
            )
        )
        if invalid:
            raise ValueError(f"Line endings violate eol={value.decode()}: {relative}")


def check_unity_manifest(root: Path) -> None:
    vendor = "third_party/unity"
    manifest_path = f"{vendor}/source-manifest.json"
    manifest = json.loads((root / manifest_path).read_text(encoding="utf-8"))
    files = manifest.get("files") if isinstance(manifest, dict) else None
    if not isinstance(files, dict) or files.keys() != {
        "LICENSE.txt",
        "src/unity.c",
        "src/unity.h",
        "src/unity_internals.h",
    }:
        raise ValueError(f"{manifest_path}: expected the Unity license and all three source files")
    for relative, expected in files.items():
        path = f"{vendor}/{relative}"
        if freertos.digest(root, path) != expected:
            raise ValueError(f"Modified upstream source: {path}; restore the pinned Unity bytes")


def check(
    base: str,
    *,
    all_format: bool = False,
    scope: str = "all",
    c_samples: Path | None = None,
    commit_head: str = "HEAD",
) -> list[str]:
    errors = commit_range_errors(base, commit_head)
    if scope in {"all", "runtime"}:
        try:
            freertos.check(ROOT)
        except ValueError as error:
            errors.append(str(error))
    if scope == "all":
        try:
            check_unity_manifest(ROOT)
        except (OSError, ValueError) as error:
            errors.append(str(error))
    untracked = set(source_paths(untracked_only=True))
    renamed = {} if all_format else renamed_sources(base)
    modified = set() if all_format else (changed_files(base) | untracked | set(renamed))
    changed_c = False
    checked = 0
    for path in scoped_paths(scope):
        if not all_format and path not in modified:
            continue
        path_errors = hygiene_errors(path)
        errors.extend(path_errors)
        if path.suffix in {".c", ".h"} and path.as_posix().startswith("runtime/"):
            errors.extend(file_header_errors(path))
        if any("invalid UTF-8" in error for error in path_errors):
            continue
        changed = (
            set(range(1, len((ROOT / path).read_text(encoding="utf-8").splitlines()) + 1))
            if all_format
            else changed_lines(path, base, untracked, renamed)
        )
        if path.suffix in {".c", ".h"} and changed:
            changed_c = True
        if path.suffix not in FORMAT_SUFFIXES or not changed:
            continue
        checked += 1
        source = (ROOT / path).read_text(encoding="utf-8")
        try:
            formatted = formatted_source(path, source)
        except (OSError, RuntimeError) as error:
            errors.append(f"{path.as_posix()}: formatter failed: {error}")
            continue
        errors.extend(changed_format_errors(path, source, formatted, changed))
    if scope in {"all", "runtime", "core"} or changed_c or all_format:
        errors.extend(clang_format_attribute_macro_errors(ROOT))
    if changed_c or scope == "runtime" or all_format:
        errors.extend(c_syntax_errors())
    if scope in {"all", "runtime", "core"} or c_samples is not None or all_format:
        from autosar_tooling import c_layout

        if scope in {"all", "runtime"} or c_samples is not None or all_format:
            errors.extend(c_layout.runtime_errors(ROOT))
        errors.extend(c_layout.template_audit_errors(ROOT))
        if c_samples is not None:
            errors.extend(c_layout.generated_errors(c_samples))
    if changed_c or scope == "runtime" or c_samples is not None or all_format:
        from autosar_tooling.c_standard import (
            baseline_errors,
            deviation_findings,
            generated_findings,
            runtime_findings,
        )

        coding = runtime_findings()
        coding.update(deviation_findings())
        if c_samples is not None:
            coding |= generated_findings(c_samples)
        errors.extend(baseline_errors(coding, generated=c_samples is not None))
    bsw_checked = changed_c or scope in {"all", "runtime"} or c_samples is not None or all_format
    bsw_errors: list[str] = []
    if bsw_checked:
        from autosar_tooling.c_standard import (
            bsw_host_include_errors,
            bsw_module_header_errors,
        )

        bsw_errors = bsw_host_include_errors(ROOT) + bsw_module_header_errors(ROOT)
        errors.extend(bsw_errors)
    tidy = clang_tidy_errors(c_samples) if c_samples is not None else []
    errors.extend(tidy)
    fuzz_tidy_status = "not requested"
    if scope in {"all", "runtime"} and (
        all_format
        or any(
            path.as_posix().startswith("fuzz/c/")
            or path.as_posix() in {".clang-tidy", "tests/c/CMakeLists.txt"}
            for path in modified
        )
    ):
        fuzz_tidy = fuzz_clang_tidy_errors()
        fuzz_tidy_status = "failed" if fuzz_tidy else "clean"
        errors.extend(fuzz_tidy)
    badges = markdown_badge_errors()
    errors.extend(badges)
    oversized = document_size_errors()
    errors.extend(oversized)
    ui_sizes = ui_file_size_errors()
    errors.extend(ui_sizes)
    rust_sizes = rust_file_size_errors()
    errors.extend(rust_sizes)
    from autosar_tooling import documentation

    documents = documentation.check(base, all_links=all_format)
    errors.extend(documents)
    leaks = text_leak_errors()
    errors.extend(leaks)
    i18n_leaks = ui_i18n_issue_leak_errors()
    errors.extend(i18n_leaks)
    backend_message_leaks = backend_message_leak_errors()
    errors.extend(backend_message_leaks)
    cli_help_leaks = cli_help_leak_errors()
    errors.extend(cli_help_leaks)
    readme_leaks = readme_internal_name_errors()
    errors.extend(readme_leaks)
    readme_issue_leaks = readme_bare_issue_errors()
    errors.extend(readme_issue_leaks)
    module_drift = module_capability_errors()
    errors.extend(module_drift)
    version_sync = bsw_version_sync_errors()
    errors.extend(version_sync)
    legacy_version = legacy_version_header_errors()
    errors.extend(legacy_version)
    clippy_drift = clippy_config_errors()
    errors.extend(clippy_drift)
    paired = paired_tool_errors()
    errors.extend(paired)
    print(
        f"Quality scope={scope} baseline={base}; formatted files checked={checked}; C syntax={'checked' if changed_c or scope == 'runtime' or all_format else 'not requested'}; clang-tidy={f'{len(tidy)} findings' if c_samples is not None else 'not requested'}; "
        f"fuzz clang-tidy={fuzz_tidy_status}; "
        f"bsw gates={f'{len(bsw_errors)} issues' if bsw_checked else 'not requested'}; oversized documents={len(oversized)}; ui size ratchet={len(ui_sizes)}; rust size ratchet={len(rust_sizes)}; malformed workflow badges={len(badges)}; documentation={len(documents)}; text leaks={len(leaks)}; i18n issue leaks={len(i18n_leaks)}; backend message leaks={len(backend_message_leaks)}; cli help leaks={len(cli_help_leaks)}; README internal names={len(readme_leaks)}; README bare issues={len(readme_issue_leaks)}; module ssot={len(module_drift)}; bsw version sync={len(version_sync)}; legacy version headers={len(legacy_version)}; clippy config={len(clippy_drift)}; paired tool versions={'mismatched' if paired else 'equal'}"
    )
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    baseline = parser.add_mutually_exclusive_group()
    baseline.add_argument(
        "--base",
        help="Compare working-tree source lines against this commit (default: HEAD for pending edits)",
    )
    baseline.add_argument(
        "--merge-base",
        metavar="BRANCH",
        help="Compare against the commit where HEAD forked from BRANCH, as a pull request into it does",
    )
    parser.add_argument(
        "--all-format",
        action="store_true",
        help="Audit formatting of all source files, including legacy code",
    )
    parser.add_argument(
        "--scope",
        choices=("ui", "tooling", "core", "desktop", "runtime", "all"),
        default="all",
    )
    parser.add_argument(
        "--c-samples",
        type=Path,
        help="Also run clang-tidy over these generated Linux samples and require zero in-scope findings",
    )
    parser.add_argument("--commit-head", default="HEAD", help="Commit range end (PR head in CI)")
    quick_check = parser.add_mutually_exclusive_group()
    quick_check.add_argument("--commit-msg", type=Path, help="Check only this commit-msg hook file")
    quick_check.add_argument(
        "--pr-title", metavar="TITLE", help="Check only this English Conventional Commits PR title"
    )
    arguments = parser.parse_args(argv)
    if arguments.pr_title is not None:
        errors = pr_title_errors(arguments.pr_title)
        for error in errors:
            print(error, file=sys.stderr)
        return int(bool(errors))
    if arguments.commit_msg:
        try:
            message = strip_commit_msg_comments(arguments.commit_msg.read_text(encoding="utf-8"))
            merge_head = run(["git", "rev-parse", "--git-path", "MERGE_HEAD"])
            if merge_head.returncode:
                raise RuntimeError(merge_head.stderr.strip())
            errors = commit_message_errors(
                message,
                str(arguments.commit_msg),
                merge=(ROOT / merge_head.stdout.strip()).is_file(),
            )
        except (OSError, RuntimeError) as error:
            print(f"Commit message check could not run: {error}", file=sys.stderr)
            return 2
        for error in errors:
            print(error, file=sys.stderr)
        return int(bool(errors))
    base = arguments.base or "HEAD"
    if arguments.merge_base:
        revision = arguments.merge_base
        if (
            revision.startswith("base=")
            and run(
                ["git", "rev-parse", "--verify", "--end-of-options", f"{revision}^{{commit}}"]
            ).returncode
        ):
            revision = revision.removeprefix("base=")
        fork = run(["git", "merge-base", "HEAD", revision])
        if fork.returncode:
            print(
                f"No merge base with {arguments.merge_base}: {fork.stderr.strip()}",
                file=sys.stderr,
            )
            return 2
        base = fork.stdout.strip()
    revision = run(["git", "rev-parse", "--verify", f"{base}^{{tree}}"])
    if revision.returncode:
        print(
            f"Invalid format baseline {base}: {revision.stderr.strip()}",
            file=sys.stderr,
        )
        return 2
    try:
        errors = check(
            base,
            all_format=arguments.all_format,
            scope=arguments.scope,
            c_samples=arguments.c_samples,
            commit_head=arguments.commit_head,
        )
    except (OSError, RuntimeError) as error:
        print(f"Quality check could not run: {error}", file=sys.stderr)
        return 2
    for error in errors[:30]:
        print(error, file=sys.stderr)
    if len(errors) > 30:
        print(f"... {len(errors) - 30} more issues", file=sys.stderr)
    if errors:
        return 1
    print("Requested source checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
