"""Check physical C sections before preprocessing, including inactive branches."""

import re
from pathlib import Path

from autosar_tooling.c_standard import (
    Token,
    include_scope,
    is_comment,
    lex,
    strip_comments_and_splices,
)

SOURCE_SECTIONS = (
    "Includes",
    "Version Checks",
    "Private Macros",
    "Private Types",
    "Private Data",
    "Public Data",
    "Private Functions",
    "Public Functions & Callbacks",
)
PUBLIC_HEADER_SECTIONS = (
    "Includes",
    "Version Checks",
    "Public Macros",
    "Public Types",
    "Public Data",
    "Public Functions & Callbacks",
)
PRIVATE_HEADER_SECTIONS = (
    "Includes",
    "Version Checks",
    "Private Macros",
    "Private Types",
    "Private Data",
    "Private Functions",
)
CONDITIONAL = re.compile(r"#\s*(?:if|ifdef|ifndef|elif|else|endif)\b")
ERROR = re.compile(r"#\s*error\b")
MAPPING = re.compile(r"#\s*define\s+(\w+)_(START|STOP)_SEC_(\w+)\b")
LINKAGE = re.compile(r'#ifdef __cplusplus\n(?:extern "C" \{|\})\n#endif\b')


def section_errors(path: str, source: str, *, banners: bool = False) -> list[str]:
    errors: list[str] = []

    def report(token: Token, message: str) -> None:
        line = source.count("\n", 0, token.start) + 1
        errors.append(f"{path}:{line}: {message}")

    header_path = Path(path)
    header = header_path.suffix == ".h"
    mapping_header = header_path.name.endswith("_MemMap.h")
    sections = SOURCE_SECTIONS
    linkage_end = 0
    if header:
        sections = PRIVATE_HEADER_SECTIONS if header_path.parent.name == "src" else PUBLIC_HEADER_SECTIONS
    # Match the emitter in core/src/integration/emit/c_layout.rs.
    canonical = {
        f"/* === {title} {'=' * (67 - len(title))} */": index
        for index, title in enumerate(sections)
    }
    section = -1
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
            if banners and re.match(r"/\*\s*=+", text):
                if heading is not None and not has_content:
                    report(heading, f"empty {sections[section]} section")
                start = source.rfind("\n", 0, token.start) + 1
                end = source.find("\n", token.end)
                line = source[start:] if end == -1 else source[start:end]
                index = canonical.get(line)
                if index is None:
                    report(token, "expected a canonical 78-column C section banner")
                    continue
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
                report(token, "ordinary include outside the Includes section")
            if previous_error is not None:
                report(previous_error, "#error before the last ordinary include")
                previous_error = None
        error = ERROR.match(text)
        if error:
            previous_error = token
            if banners and header and section != 1 and "AUTOSAR release" in text:
                report(token, "#error outside the Version Checks section")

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
            report(token, "Includes accepts only ordinary includes and their conditional guards")
        if header and section == 1 and not (error or conditional):
            report(token, "Version Checks accepts only #error and conditional guards")
        if not (mapping or memmap or conditional):
            has_content = True

    if heading is not None and not has_content:
        report(heading, f"empty {sections[section]} section")
    if banners and header and heading is None:
        errors.append(f"{path}:1: missing canonical C header section banner")
    if banners and not header and not has_include_section:
        errors.append(f"{path}:1: missing canonical Includes section")
    return errors


def interface_header(path: Path) -> bool:
    return path.suffix == ".h" and not path.name.endswith(("_MemMap.h", "_Version.h"))


def runtime_errors(root: Path) -> list[str]:
    runtime = root / "runtime"
    layers = {"bsw", "mcal", "ecu", "host"}
    return [
        error
        for path in sorted(runtime.rglob("*"))
        if path.is_file() and path.suffix in {".c", ".h"}
        for error in section_errors(
            path.relative_to(root).as_posix(),
            path.read_text(encoding="utf-8"),
            banners=(
                path.relative_to(runtime).parts[0] in layers
                and (interface_header(path) or (path.parent.name == "src" and path.parent.parent.parent == runtime and path.suffix == ".c"))
            ),
        )
    ]


def generated_errors(samples: Path) -> list[str]:
    return [
        error
        for project in sorted(samples.iterdir())
        if (project / "target.json").is_file()
        for directory in ("generated", "integration", "bsw", "mcal", "os")
        for path in sorted((project / directory).rglob("*"))
        if path.is_file() and path.suffix in {".c", ".h"}
        for error in section_errors(
            path.relative_to(samples).as_posix(),
            path.read_text(encoding="utf-8"),
            banners=(
                path.parent == project / "generated/src" and path.suffix == ".c"
                or path.parent == project / "generated/include" and interface_header(path)
            ),
        )
    ]
