"""Shared changed-input classification for fast PR CI and local verification (ADR 0034)."""

from __future__ import annotations

DOCUMENTATION_PREFIXES = (
    "docs/",
    ".github/ISSUE_TEMPLATE/",
)
DOCUMENTATION_FILES = {".github/PULL_REQUEST_TEMPLATE.md"}
NON_DOCUMENTATION_PREFIXES = ("docs/official/", "third_party/")
WORKFLOW_PREFIXES = (".github/",)
DEPENDENCY_FILES = {
    "Cargo.toml",
    "Cargo.lock",
    "deny.toml",
    "pyproject.toml",
    "uv.lock",
    "ui/package.json",
    "ui/package-lock.json",
}
PYTHON_PREFIXES = (
    "tools/",
    "tests/python/",
    "scripts/",
    ".github/workflows/",
    "ui/tests/",
)
PYTHON_FILES = {"pyproject.toml", "uv.lock", ".python-version", "ui/index.html"}
CORE_PREFIXES = ("core/", "core-assets/", "cli/", "runtime/", "third_party/freertos/", "fuzz/")
CORE_FILES = {"Cargo.toml", "Cargo.lock", "rust-toolchain.toml", "LICENSE", "NOTICE"}
C_UNIT_PREFIXES = ("tests/c/", "runtime/", "fuzz/c/", "third_party/unity/", "third_party/freertos/")
C_UNIT_FILES = {
    ".clangd",
    ".github/actions/native-analysis-compiler/action.yml",
    ".github/workflows/checks.yml",
    "justfile",
}
BAREMETAL_PREFIXES = (
    "runtime/bsw/",
    "runtime/mcal/",
    "runtime/common/",
    "runtime/ports/",
    "tests/baremetal/",
    "core/src/integration/",
    "core/src/generator/",
    ".github/actions/core-build-dependencies/",
)
BAREMETAL_FILES = {
    "Cargo.toml",
    "Cargo.lock",
    "rust-toolchain.toml",
    "core/Cargo.toml",
    "core-assets/Cargo.toml",
    "core/src/prepared.rs",
    "core/tests/it/delivery_modes.rs",
    "core/tests/support/nm.rs",
    ".github/workflows/checks.yml",
    "tools/python/src/autosar_tooling/baremetal.py",
    "tools/python/src/autosar_tooling/ci_selection.py",
    "tools/python/src/autosar_tooling/cli.py",
}
C_NATIVE_PREFIXES = (
    "core/",
    "core-assets/",
    "runtime/",
    "third_party/freertos/",
    "tests/python/native/",
    ".github/actions/",
)
C_NATIVE_FILES = CORE_FILES | {
    ".github/workflows/checks.yml",
    "tools/python/src/autosar_tooling/ci_native.py",
    "tools/python/src/autosar_tooling/c_check.py",
    "tools/python/src/autosar_tooling/c_addon.py",
    "tools/python/src/autosar_tooling/c_runtime.py",
}
C_NATIVE_WINDOWS_PREFIXES = (
    "runtime/",
    "third_party/freertos/",
    "core-assets/",
    "core/src/integration/",
    "core/src/generator/",
    "core/src/execution/",
    "core/tests/fixtures/",
    "core/tests/native/",
    "core/tests/support/",
    "tests/python/native/",
    ".github/actions/native-analysis-compiler/",
    ".github/actions/core-build-dependencies/",
)
C_NATIVE_WINDOWS_FILES = {
    "Cargo.toml",
    "Cargo.lock",
    "rust-toolchain.toml",
    "core/Cargo.toml",
    "core-assets/Cargo.toml",
    "core/src/prepared.rs",
    "core/src/integration.rs",
    "core/src/generator.rs",
    "core/src/execution.rs",
    "core/src/target.rs",
    "core/src/target_spec.rs",
    ".github/workflows/checks.yml",
    "tools/python/src/autosar_tooling/ci_native.py",
    "tools/python/src/autosar_tooling/c_runtime.py",
}
UI_PREFIXES = ("ui/",)
# UI tests also read these inputs directly, including two Markdown files.
UI_FILES = {
    ".node-version",
    "DESIGN.zh-CN.md",
    "core/src/messages.json",
    "src-tauri/capabilities/default.json",
    "ui/AGENTS.md",
}
# Desktop builds link core and IPC tests enable its ipc-types feature. Cover the
# crate's sources and build inputs, including re-exports, without core/tests/.
DESKTOP_RUST_PREFIXES = (
    "src-tauri/",
    "core/src/",
    "core/build_support/",
    "core/resources/templates/",
)
DESKTOP_CI_ONLY_PREFIXES = (*UI_PREFIXES, "tests/desktop/")
DESKTOP_FILES = {
    "Cargo.toml",
    "Cargo.lock",
    "rust-toolchain.toml",
    ".node-version",
    "core/Cargo.toml",
    "core/build.rs",
    "core/resources/official.json",
}
DESKTOP_WINDOWS_PREFIXES = (
    ".github/actions/core-build-dependencies/",
    ".github/actions/native-analysis-compiler/",
)
DESKTOP_WINDOWS_FILES = {
    ".gitattributes",
    "justfile",
    ".github/workflows/checks.yml",
}
CORE_WINDOWS_PREFIXES = (
    "core/",
    "core-assets/",
    "cli/",
    "runtime/",
    "third_party/freertos/",
    "tools/python/",
    "tests/python/",
    ".github/actions/core-build-dependencies/",
    ".github/actions/native-analysis-compiler/",
)
CORE_WINDOWS_FILES = {
    "Cargo.toml",
    "Cargo.lock",
    "rust-toolchain.toml",
    "pyproject.toml",
    "uv.lock",
    ".python-version",
    ".gitattributes",
    "justfile",
    ".github/workflows/checks.yml",
}


def git_diff_rows(data: bytes) -> list[dict]:
    """Decode git diff --find-renames --name-status -z, including both rename paths."""
    fields = iter(data.decode("utf-8", errors="surrogateescape").split("\0")[:-1])
    statuses = {"M": "modified", "A": "added", "D": "removed"}
    rows = []
    for status in fields:
        name = next(fields)
        if status.startswith("R"):
            rows.append({"filename": next(fields), "status": "renamed", "previous_filename": name})
        else:
            rows.append({"filename": name, "status": statuses.get(status, status)})
    return rows


def is_documentation(path: str) -> bool:
    if path.startswith(NON_DOCUMENTATION_PREFIXES):
        return False
    if path.startswith(DOCUMENTATION_PREFIXES) or path in DOCUMENTATION_FILES:
        return True
    return path.endswith(".md")


def is_desktop_rust_input(path: str) -> bool:
    matches = path in DESKTOP_FILES or path.startswith(DESKTOP_RUST_PREFIXES)
    return matches and not is_documentation(path)


def _matches(paths: list[str], prefixes: tuple[str, ...], exact: set[str] | None = None) -> bool:
    exact = exact or set()
    return any(path in exact or path.startswith(prefixes) for path in paths)


def select_changes(rows: list[dict] | None, *, pull_request: bool = True) -> dict[str, bool]:
    """Classify changed paths into independent PR/local check areas.

    Missing/empty lists fall back conservatively to all areas.
    """
    if not rows or len(rows) >= 3000:
        return {
            "python": True,
            "core": True,
            "core_windows": True,
            "ui": True,
            "desktop": True,
            "desktop_windows": True,
            "c_native": True,
            "c_native_windows": True,
            "c_unit": True,
            "baremetal": True,
            "workflows": True,
            "dependencies": True,
        }

    paths = [
        path for row in rows for path in (row.get("filename"), row.get("previous_filename")) if path
    ]
    if not paths:
        return select_changes(None, pull_request=pull_request)

    workflows = any(path.startswith(WORKFLOW_PREFIXES) for path in paths)
    dependencies = any(path in DEPENDENCY_FILES for path in paths)

    if not pull_request:
        return {
            "python": True,
            "core": True,
            "core_windows": True,
            "ui": True,
            "desktop": True,
            "desktop_windows": True,
            "c_native": True,
            "c_native_windows": True,
            "c_unit": True,
            "baremetal": True,
            "workflows": workflows or True,
            "dependencies": dependencies or True,
        }

    non_doc = [path for path in paths if not is_documentation(path)]
    ui = any(path in UI_FILES for path in paths) or _matches(non_doc, UI_PREFIXES)
    python = _matches(non_doc, PYTHON_PREFIXES, PYTHON_FILES) or any(
        path.endswith(".py") for path in paths
    )
    if not non_doc:
        return {
            "python": python,
            "core": False,
            "core_windows": False,
            "ui": ui,
            "desktop": False,
            "desktop_windows": False,
            "c_native": False,
            "c_native_windows": False,
            "c_unit": False,
            "baremetal": False,
            "workflows": workflows,
            "dependencies": dependencies,
        }

    desktop = any(is_desktop_rust_input(path) for path in non_doc) or _matches(
        non_doc, DESKTOP_CI_ONLY_PREFIXES
    )
    desktop_windows = desktop or _matches(non_doc, DESKTOP_WINDOWS_PREFIXES, DESKTOP_WINDOWS_FILES)
    core = _matches(non_doc, CORE_PREFIXES, CORE_FILES)
    core_windows = _matches(non_doc, CORE_WINDOWS_PREFIXES, CORE_WINDOWS_FILES)
    c_native = _matches(non_doc, C_NATIVE_PREFIXES, C_NATIVE_FILES)
    c_native_windows = _matches(non_doc, C_NATIVE_WINDOWS_PREFIXES, C_NATIVE_WINDOWS_FILES)
    c_unit = _matches(non_doc, C_UNIT_PREFIXES, C_UNIT_FILES)
    baremetal = _matches(non_doc, BAREMETAL_PREFIXES, BAREMETAL_FILES)

    # Unknown top-level code changes fall back safely to running core + python.
    known = (
        ui
        or desktop
        or core
        or c_native
        or c_native_windows
        or c_unit
        or baremetal
        or python
        or workflows
        or dependencies
    )
    if not known:
        core = True
        python = True

    return {
        "python": python,
        "core": core,
        "core_windows": core_windows,
        "ui": ui,
        "desktop": desktop,
        "desktop_windows": desktop_windows,
        "c_native": c_native,
        "c_native_windows": c_native_windows,
        "c_unit": c_unit,
        "baremetal": baremetal,
        "workflows": workflows,
        "dependencies": dependencies,
    }
