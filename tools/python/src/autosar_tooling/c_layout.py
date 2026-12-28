"""Check physical C file banners and sections before preprocessing, including inactive branches."""

import re
from pathlib import Path

from autosar_tooling.c_standard import (
    Token,
    include_scope,
    is_comment,
    lex,
    strip_comments_and_splices,
)

BANNER_RULE = " * " + "=" * 76
BANNER_SEPARATOR = " * " + "-" * 76
AUTRA_ART_LINES = (
    " *      ___     __  __  ______   ____     ___",
    " *     /   |   / / / / /_  __/  / __ \\   /   |",
    " *    / /| |  / / / /   / /    / /_/ /  / /| |",
    " *   / ___ | / /_/ /   / /    / _, _/  / ___ |",
)
RUNTIME_SUBTITLE_LINE = (
    " *  /_/  |_| \\____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime"
)
GENERATED_SUBTITLE_LINE = (
    " *  /_/  |_| \\____/   /_/    /_/ |_|  /_/  |_|   AUTO-GENERATED  |  DO NOT EDIT"
)
RUNTIME_STANDARD_LINE = " *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012"
RUNTIME_LICENSE_LINE = " *  @license   SPDX-License-Identifier: Apache-2.0"
GENERATED_STANDARD_LINE = " *  @standard   AUTOSAR CP R24-11  |  MISRA C:2012"
GENERATOR_TAG = re.compile(r"^ \*  @generator  Autra v\d+\.\d+\.\d+\Z")
RUNTIME_FILE_TAG = re.compile(r"^ \*  @file      (\S+)\Z")
GENERATED_FILE_TAG = re.compile(r"^ \*  @file       (\S+)\Z")
RUNTIME_MODULE_TAG = re.compile(r"^ \*  @module    \S.*")
GENERATED_MODULE_TAG = re.compile(r"^ \*  @module     \S.*")
RUNTIME_BRIEF_TAG = re.compile(r"^ \*  @brief     \S.*")

SOURCE_SECTIONS = (
    "INCLUDES",
    "VERSION CHECKS",
    "PRIVATE MACROS",
    "PRIVATE TYPES",
    "PRIVATE DATA",
    "PUBLIC DATA",
    "PRIVATE FUNCTIONS",
    "PUBLIC API",
)
PUBLIC_HEADER_SECTIONS = (
    "INCLUDES",
    "VERSION CHECKS",
    "PUBLIC MACROS & CONSTANTS",
    "PUBLIC TYPES",
    "PUBLIC DATA",
    "PUBLIC API",
)
PRIVATE_HEADER_SECTIONS = (
    "INCLUDES",
    "VERSION CHECKS",
    "PRIVATE MACROS",
    "PRIVATE TYPES",
    "PRIVATE DATA",
    "PRIVATE FUNCTIONS",
)
SECTION_DIVIDER = re.compile(
    r"\A/\* ============================================================================\n"
    r" \*  \[(\d{2})\] ([A-Z0-9 &]+)\n"
    r" \* ============================================================================ \*/\Z"
)
LEGACY_SECTION_BANNER = re.compile(r"/\*\s*===\s+.+?===\s*\*/")
CONDITIONAL = re.compile(r"#\s*(?:if|ifdef|ifndef|elif|else|endif)\b")
ERROR = re.compile(r"#\s*error\b")
MAPPING = re.compile(r"#\s*define\s+(\w+)_(START|STOP)_SEC_(\w+)\b")
LINKAGE = re.compile(r'#ifdef __cplusplus\n(?:extern "C"\s*\{|\})\n#endif\b')


def _comment_misra_r3_1_errors(path: str, comment: str) -> list[str]:
    """Verify pure 7-bit ASCII and MISRA C:2012 Rule 3.1 safety inside a C block comment."""
    errors: list[str] = []
    if not comment.isascii():
        errors.append(f"{path}:1: C file header banner must be pure 7-bit ASCII")
    inner = comment[3:-2] if comment.startswith("/**") else comment[2:-2]
    if "//" in inner or "/*" in inner or "*/" in inner:
        errors.append(
            f"{path}:1: C file header banner violates MISRA C:2012 Rule 3.1 (nested comment sequence)"
        )
    if any(line.endswith("\\") for line in inner.splitlines()):
        errors.append(
            f"{path}:1: C file header banner has trailing backslash (MISRA C:2012 Rule 3.1)"
        )
    return errors


def file_banner_errors(path: str, source: str, *, generated: bool) -> list[str]:
    """Verify the standardized pure-ASCII AUTRA file header banner."""
    normalized = source.replace("\r\n", "\n")
    if not normalized.startswith("/**\n"):
        kind = "generated" if generated else "runtime"
        return [f"{path}:1: {kind} C file must open with the standardized AUTRA file header banner"]
    end = normalized.find("\n */\n")
    if end == -1:
        return [f"{path}:1: unclosed standardized AUTRA file header banner"]
    comment = normalized[: end + 4]
    errors = _comment_misra_r3_1_errors(path, comment)
    lines = comment.splitlines()
    expected_prefix = (
        "/**",
        BANNER_RULE,
        *AUTRA_ART_LINES,
        GENERATED_SUBTITLE_LINE if generated else RUNTIME_SUBTITLE_LINE,
        BANNER_SEPARATOR,
    )
    if (
        len(lines) < len(expected_prefix) + 2
        or tuple(lines[: len(expected_prefix)]) != expected_prefix
    ):
        kind = "AUTO-GENERATED  |  DO NOT EDIT" if generated else "Classic AUTOSAR R24-11 Runtime"
        errors.append(
            f"{path}:1: file header banner must match the exact pure-ASCII AUTRA {kind} banner"
        )
        return errors
    if lines[-2] != BANNER_RULE or lines[-1] != " */":
        errors.append(f"{path}:1: file header banner must close with 76 '=' rule and ' */'")
    meta_lines = lines[len(expected_prefix) : -2]
    expected_name = Path(path).name
    file_pattern = GENERATED_FILE_TAG if generated else RUNTIME_FILE_TAG
    module_pattern = GENERATED_MODULE_TAG if generated else RUNTIME_MODULE_TAG
    file_matches = [m[1] for line in meta_lines if (m := file_pattern.match(line))]
    if file_matches != [expected_name]:
        errors.append(f"{path}:1: file header banner must declare '@file' for {expected_name}")
    if not any(module_pattern.match(line) for line in meta_lines):
        errors.append(f"{path}:1: file header banner is missing '@module'")
    if generated:
        if not any(GENERATOR_TAG.match(line) for line in meta_lines):
            errors.append(
                f"{path}:1: generated C file header must declare '@generator  Autra v<version>'"
            )
        if GENERATED_STANDARD_LINE not in meta_lines:
            errors.append(
                f"{path}:1: generated C file header must declare '{GENERATED_STANDARD_LINE.strip()}'"
            )
    else:
        if not any(RUNTIME_BRIEF_TAG.match(line) for line in meta_lines):
            errors.append(f"{path}:1: runtime C file header is missing '@brief'")
        if RUNTIME_STANDARD_LINE not in meta_lines:
            errors.append(
                f"{path}:1: runtime C file header must declare '{RUNTIME_STANDARD_LINE.strip()}'"
            )
        if RUNTIME_LICENSE_LINE not in meta_lines:
            errors.append(
                f"{path}:1: runtime C file header must declare 'SPDX-License-Identifier: Apache-2.0'"
            )
    return errors


def section_errors(path: str, source: str, *, banners: bool = False) -> list[str]:
    errors: list[str] = []
    source = source.replace("\r\n", "\n")

    def report(token: Token, message: str) -> None:
        line = source.count("\n", 0, token.start) + 1
        errors.append(f"{path}:{line}: {message}")

    header_path = Path(path)
    header = header_path.suffix == ".h"
    mapping_header = header_path.name.endswith("_MemMap.h")
    sections = SOURCE_SECTIONS
    linkage_end = 0
    if header:
        sections = (
            PRIVATE_HEADER_SECTIONS if header_path.parent.name == "src" else PUBLIC_HEADER_SECTIONS
        )
    canonical = {title: index for index, title in enumerate(sections)}
    section = -1
    expected_number = 1
    heading = None
    previous_error = None
    has_include_section = False
    has_content = False
    active_sections: set[tuple[str, str]] = set()
    for token in lex(source):
        if token.start < linkage_end:
            continue
        if header and banners and (linkage := LINKAGE.match(source, token.start)):
            linkage_end = linkage.end()
            continue
        text = token.text.strip()
        if is_comment(token):
            if LEGACY_SECTION_BANNER.search(text):
                report(
                    token,
                    "legacy single-line section divider is forbidden; use 3-line numbered divider",
                )
                continue
            if banners and re.match(r"/\*\s*=+", text):
                if heading is not None and not has_content:
                    report(heading, f"empty {sections[section]} section")
                match = SECTION_DIVIDER.fullmatch(text)
                if match is None:
                    report(token, "expected a canonical 3-line numbered C section divider")
                    continue
                number = int(match[1])
                title = match[2]
                index = canonical.get(title)
                if index is None:
                    report(token, f"unknown section divider title '{title}'")
                    continue
                if number != expected_number:
                    report(
                        token,
                        f"expected section number [{expected_number:02d}], found [{number:02d}]",
                    )
                expected_number += 1
                if not source[token.end :].startswith("\n\n"):
                    report(token, "section divider must be followed by one blank line")
                if index <= section or (not header and heading is None and index != 0):
                    report(token, f"{sections[index]} section is out of order")
                section, heading, has_content = index, token, False
                has_include_section |= index == 0
            continue

        include = include_scope(text) if text.startswith("#") else None
        if text.startswith("#"):
            text = strip_comments_and_splices(text).strip()
        memmap = include is not None and include.endswith(('_MemMap.h"', "_MemMap.h>"))
        if include and not memmap and banners:
            if section != 0:
                report(token, "ordinary include outside the INCLUDES section")
            if previous_error is not None:
                report(previous_error, "#error before the last ordinary include")
                previous_error = None
        error = ERROR.match(text)
        if error:
            previous_error = token
            if banners and header and section != 1 and "AUTOSAR release" in text:
                report(token, "#error outside the VERSION CHECKS section")

        mapping = MAPPING.match(text)
        if mapping:
            owner, edge, segment = mapping.groups()
            if edge == "START":
                active_sections.add((owner, segment))
            else:
                active_sections.discard((owner, segment))
        # Mapping headers run while their callers switch the active section.
        if text == "typedef" and (active_sections or mapping_header):
            report(token, "typedef inside a MemMap section")
        if banners and header and text == "typedef" and section != 3:
            report(token, f"typedef outside the {sections[3]} section")

        conditional = CONDITIONAL.match(text)
        if section == 0 and not ((include and not memmap) or conditional):
            report(token, "INCLUDES accepts only ordinary includes and their conditional guards")
        if header and section == 1 and not (error or conditional):
            report(token, "VERSION CHECKS accepts only #error and conditional guards")
        if not (mapping or memmap or conditional):
            has_content = True

    if heading is not None and not has_content:
        report(heading, f"empty {sections[section]} section")
    if banners and header and heading is None:
        errors.append(f"{path}:1: missing canonical C header section divider")
    if banners and not header and not has_include_section:
        errors.append(f"{path}:1: missing canonical INCLUDES section")
    return errors


def interface_header(path: Path) -> bool:
    return path.suffix == ".h" and not path.name.endswith(("_MemMap.h", "_Version.h"))


def runtime_errors(root: Path) -> list[str]:
    runtime = root / "runtime"
    layers = {"common", "bsw", "mcal", "ecu", "host", "ports"}
    errors: list[str] = []
    for path in sorted(runtime.rglob("*")):
        if not path.is_file() or path.suffix not in {".c", ".h"}:
            continue
        rel = path.relative_to(root).as_posix()
        source = path.read_text(encoding="utf-8")
        errors.extend(file_banner_errors(rel, source, generated=False))
        errors.extend(
            section_errors(
                rel,
                source,
                banners=(
                    path.relative_to(runtime).parts[0] in layers
                    and (
                        interface_header(path)
                        or (path.parent.name == "src" and path.suffix == ".c")
                    )
                ),
            )
        )
    return errors


def template_audit_errors(root: Path) -> list[str]:
    """Verify Rust C emitters and runtime .in templates do not emit legacy single-line dividers."""
    errors: list[str] = []
    scan_paths: list[Path] = []
    emit_dir = root / "core/src/integration"
    if emit_dir.is_dir():
        scan_paths.extend(sorted(emit_dir.rglob("*.rs")))
    runtime_dir = root / "runtime"
    if runtime_dir.is_dir():
        scan_paths.extend(sorted(runtime_dir.rglob("*.in")))
    for path in scan_paths:
        if not path.is_file():
            continue
        rel = path.relative_to(root).as_posix()
        text = path.read_text(encoding="utf-8")
        for lineno, line in enumerate(text.splitlines(), 1):
            if LEGACY_SECTION_BANNER.search(line):
                errors.append(
                    f"{rel}:{lineno}: legacy single-line section divider in emitter/template; "
                    "use 3-line numbered divider"
                )
    return errors


def generated_errors(samples: Path) -> list[str]:
    errors: list[str] = []
    for project in sorted(samples.iterdir()):
        if not (project / "target.json").is_file():
            continue
        for directory in ("generated", "integration", "common", "bsw", "mcal", "os"):
            base = project / directory
            if not base.is_dir():
                continue
            for path in sorted(base.rglob("*")):
                if not path.is_file() or path.suffix not in {".c", ".h"}:
                    continue
                rel = path.relative_to(samples).as_posix()
                source = path.read_text(encoding="utf-8")
                if directory == "generated":
                    errors.extend(file_banner_errors(rel, source, generated=True))
                elif directory in {"common", "bsw", "mcal", "os"}:
                    errors.extend(file_banner_errors(rel, source, generated=False))
                errors.extend(
                    section_errors(
                        rel,
                        source,
                        banners=(
                            (path.parent == project / "generated/src" and path.suffix == ".c")
                            or (
                                path.parent == project / "generated/include"
                                and interface_header(path)
                            )
                        ),
                    )
                )
    return errors
