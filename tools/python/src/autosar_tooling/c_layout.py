"""Check physical C sections before preprocessing, including inactive branches."""

import re
from pathlib import Path

from autosar_tooling.c_standard import Token, include_scope, is_comment, lex

SECTIONS = (
    "Includes",
    "Version Checks",
    "Private Macros",
    "Private Types",
    "Private Data",
    "Public Data",
    "Private Functions",
    "Public Functions & Callbacks",
)
# Match the emitter in core/src/integration/emit/c_layout.rs.
BANNERS = {
    f"/* === {title} {'=' * (67 - len(title))} */": index
    for index, title in enumerate(SECTIONS)
}
CONDITIONAL = re.compile(r"#\s*(?:if|ifdef|ifndef|elif|else|endif)\b")
MAPPING = re.compile(r"#\s*define\s+\w+_(START|STOP)_SEC_(\w+)\b")


def section_errors(path: str, source: str, *, banners: bool = False) -> list[str]:
    errors: list[str] = []

    def report(token: Token, message: str) -> None:
        line = source.count("\n", 0, token.start) + 1
        errors.append(f"{path}:{line}: {message}")

    section = -1
    heading = None
    previous_error = None
    has_include_section = False
    has_content = False
    variable_section = False
    for token in lex(source):
        text = token.text.strip()
        if is_comment(token):
            if banners and re.match(r"/\*\s*=+", text):
                if heading is not None and not has_content:
                    report(heading, f"empty {SECTIONS[section]} section")
                start = source.rfind("\n", 0, token.start) + 1
                end = source.find("\n", token.end)
                line = source[start:] if end == -1 else source[start:end]
                index = BANNERS.get(line)
                if index is None:
                    report(token, "expected a canonical 78-column C section banner")
                    continue
                if index <= section or (heading is None and index != 0):
                    report(token, f"{SECTIONS[index]} section is out of order")
                section, heading, has_content = index, token, False
                has_include_section |= index == 0
            continue

        include = include_scope(text) if text.startswith("#") else None
        memmap = include is not None and include.endswith(('_MemMap.h"', "_MemMap.h>"))
        if include and not memmap and banners:
            if section != 0:
                report(token, "ordinary include outside the Includes section")
            if previous_error is not None:
                report(previous_error, "#error before the last ordinary include")
                previous_error = None
        elif re.match(r"#\s*error\b", text):
            previous_error = token

        mapping = MAPPING.match(text)
        if mapping:
            variable_section = mapping[1] == "START" and mapping[2].startswith("VAR_")
        if variable_section and text == "typedef":
            report(token, "typedef inside a MemMap variable section")

        conditional = CONDITIONAL.match(text)
        if section == 0 and not ((include and not memmap) or conditional):
            report(token, "Includes accepts only ordinary includes and their conditional guards")
        if not (mapping or memmap or conditional):
            has_content = True

    if heading is not None and not has_content:
        report(heading, f"empty {SECTIONS[section]} section")
    if banners and not has_include_section:
        errors.append(f"{path}:1: missing canonical Includes section")
    return errors


def runtime_errors(root: Path) -> list[str]:
    runtime = root / "runtime"
    implementations = {
        path
        for layer in ("bsw", "mcal", "ecu", "host")
        for path in (runtime / layer / "src").glob("*.c")
    }
    return [
        error
        for path in sorted(runtime.rglob("*"))
        if path.suffix in {".c", ".h"}
        for error in section_errors(
            path.relative_to(root).as_posix(),
            path.read_text(encoding="utf-8"),
            banners=path in implementations,
        )
    ]


def generated_errors(samples: Path) -> list[str]:
    return [
        error
        for project in sorted(samples.iterdir())
        if (project / "target.json").is_file()
        for directory in ("generated", "integration")
        for path in sorted((project / directory).rglob("*"))
        if path.suffix in {".c", ".h"}
        for error in section_errors(
            path.relative_to(samples).as_posix(),
            path.read_text(encoding="utf-8"),
            banners=path.parent == project / "generated/src" and path.suffix == ".c",
        )
    ]
