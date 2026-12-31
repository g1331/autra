"""Account one specification's official requirement IDs against their dispositions.

The official items are the TRACE and TRACEABLE-TABLE elements of the document in
AUTOSAR_CP_MOD_SpecificationsARXML.zip. Test function names and Verifies: mark verified
items, and Rejects: ECUC_... => SWS_... marks configuration exclusions (ADR 0017).
The standards documents record ownership and gaps, and can still account legacy
review and configuration markers. Every citation is checked for stale IDs.

SWS_BSWGeneral obligates every BSW module, so its items are accounted per module: a marker
disposes of them only with a module qualifier before its colon, Verifies[CanIf]: for one
module or Verifies[*]: for a check that covers every delivered module. Another module's
qualified disposition, or an unqualified one, disposes of nothing for the module accounted.

A completed module commits its document's catalog to core/resources/requirements: the
item IDs and life-cycle states, the IDs other documents define with the same prefixes,
and the archive's SHA-256, never specification text. The required checks account every
committed catalog without the archive; the acceptance run confirms each catalog still
matches the archive. A general document's catalog also lists the modules whose accounting is
complete; the required checks account each of them.
"""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
import zipfile
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from xml.etree import ElementTree

from autosar_tooling import ROOT, archive_path

ARCHIVE_VARIABLE = "AUTOSAR_SPECIFICATIONS_ARCHIVE"
# The standards baseline: an index and one document per module (ADR 0017).
STANDARDS = "docs/standards"
CATALOGS = "core/resources/requirements"
SOURCES = (STANDARDS, "core/tests", "tests")
# Unit tests for this scanner contain synthetic requirement IDs (such as CONSTR_00002).
SCANNER_SELF_TESTS = frozenset(
    {
        "tests/python/test_development.py",
        "tests/python/test_requirements.py",
    }
)
NAMESPACE = "{http://autosar.org/schema/r4.0}"
# Documents whose items apply to each BSW module; their markers carry a module qualifier.
GENERAL = frozenset({"SWS_BSWGeneral"})
EVERY_MODULE = "*"
MODULE = re.compile(r"[A-Za-z][A-Za-z0-9_]*")
QUALIFIER = rf"(?:\[(?P<module>{MODULE.pattern}|\*)\])?"
# A cited ID may continue with further numbers of the same width, e.g.
# "SWS_CANIF_00001／00003", "SWS_CANIF_00001, 00005" (also across a comment
# line break) or the range "SWS_CANIF_00907–00910".
CONTINUATION = re.compile(r"(?:\s*[,，、／/]\s*(?:(?://|\*|#)\s*)?|\s*([–-])\s*)(\d+)(?!\d)")
# Only the IDs right after a marker are disposed of; the group names are the categories.
# Tests prove behaviour and the standards documents record review, inapplicability and
# gaps, so each marker counts only in its own kind of source.
TEST_MARKER = re.compile(rf"(?P<verified>Verifies){QUALIFIER}:[ \t]*`?")
# A shared review may enumerate its exact scope, without binding future modules.
DOCUMENT_SCOPE = rf"(?:\[(?P<module>{MODULE.pattern}(?:,{MODULE.pattern})*|\*)\])?"
DOCUMENT_MARKER = re.compile(
    r"(?:(?P<inspected>已核对（[^）\n]+）)|(?P<configuration>不适用（配置[：:][ \t]*(?P<governing>[^）\n]+)）)"
    rf"|(?P<owner>不适用（归属[：:][ \t]*[^）\n]+）)|(?P<gap>差距[ \t]*#\d+)){DOCUMENT_SCOPE}[：:][ \t]*`?"
)
# A Rejects: test proves that the product refuses a configuration before generation.
REJECTS = re.compile(rf"Rejects{QUALIFIER}:[ \t]*`?")
PARAMETER = re.compile(r"(?<![A-Za-z0-9_])(ECUC_[A-Za-z0-9]+_)(\d+)(?![A-Za-z0-9_])", re.IGNORECASE)
# Between the full IDs after one marker: spaces or backticks on the same line, or a list
# separator that may continue on the next comment line (CRLF in a Windows checkout).
SEPARATOR = re.compile(r"`?(?:[ \t]*[,，、／/][ \t]*(?:\r?\n[ \t]*(?://|\*|#)?[ \t]*)?|[ \t]+)`?|`")
COMMENT_SPACE = r"[ \t]*(?:\r?\n[ \t]*(?://|\*|#)[ \t]*)?"
REJECTS_ARROW = re.compile(rf"`?{COMMENT_SPACE}=>{COMMENT_SPACE}`?")
# Match definitions in the test languages, excluding C prototypes and call sites.
# Rust test definitions are scanned linearly in `_rust_test_definition_spans` to
# handle multi-line / multi-attribute `#[test]` items without regex backtracking.
TEST_DEFINITION = {
    ".c": re.compile(
        r"(?m)^[ \t]*(?:static\s+)?void\s+(test_[A-Za-z0-9_]+)\s*\(\s*(?:void\s*)?\)\s*\{"
    ),
    ".py": re.compile(r"(?m)^[ \t]*(?:async[ \t]+)?def[ \t]+(test_[A-Za-z0-9_]+)[ \t]*\("),
}
RUST_FN_HEAD = re.compile(r"(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z0-9_]+)\s*\(")
DOUBLE_QUOTED = r'"(?:\\[\s\S]|[^"\\])*"'
QUOTED = DOUBLE_QUOTED + r"|'(?:\\[\s\S]|[^'\\])*'"
C_NON_CODE = re.compile(r"/\*[\s\S]*?\*/|//[^\n]*|" + QUOTED)
RUST_NON_CODE = re.compile(
    r"""r(?P<hashes>#*)"[\s\S]*?"(?P=hashes)|/\*[\s\S]*?\*/|//[^\n]*|'(?:\\.|[^'\\\n])'|"""
    + DOUBLE_QUOTED
)
PYTHON_NON_CODE = re.compile(r"""\x22{3}[\s\S]*?\x22{3}|'{3}[\s\S]*?'{3}|\#[^\n]*|""" + QUOTED)
NON_CODE = {".c": C_NON_CODE, ".rs": RUST_NON_CODE, ".py": PYTHON_NON_CODE}
CATEGORIES = {
    "verified": "verified",
    "inspected": "inspected",
    "configuration": "not applicable (configuration)",
    "owner": "not applicable (owner)",
    "gap": "gap",
}
# Mutually exclusive disposition buckets. Verified and inspected both represent
# in-scope compliance evidence (with verified superseding inspected); every other
# disposition must not overlap with that bucket or with any other disposition.
DISPOSITION_BUCKETS = {
    "verified": "implemented",
    "inspected": "implemented",
    "configuration": "configuration",
    "owner": "owner",
    "gap": "gap",
}


class RequirementError(Exception):
    pass


@dataclass(frozen=True)
class Overlap:
    """An official item disposed of across mutually exclusive buckets."""

    identifier: str
    categories: tuple[tuple[str, tuple[str, ...]], ...]


@dataclass(frozen=True)
class Citation:
    identifier: str
    path: str
    line: int
    # Numbers inside a range dispose of the items that exist; official numbering has gaps.
    interior: bool = False
    # One of CATEGORIES when the citation follows a disposition marker.
    category: str | None = None
    # The marker's module qualifier, EVERY_MODULE for a check that covers all modules.
    module: str | None = None


@dataclass(frozen=True)
class Condition:
    """A configuration-conditional 不适用 and the ECUC parameters its reason names."""

    path: str
    line: int
    parameters: tuple[str, ...]


@dataclass
class Scan:
    citations: list[Citation]
    conditions: list[Condition]
    rejected: set[str]


@dataclass(frozen=True)
class Specification:
    # Upper-case ID -> official spelling and life-cycle state ("valid" unless marked otherwise).
    items: dict[str, tuple[str, str]]
    # Upper-case IDs with the same prefixes defined by other documents of the archive.
    elsewhere: frozenset[str]


def prefix(identifier: str) -> str:
    return identifier.rstrip("0123456789")


def document_name(document: str) -> str:
    return document.removeprefix("AUTOSAR_CP_").removesuffix(".pdf").removesuffix(".arxml")


def load(archive: Path, document: str) -> Specification:
    name = document_name(document)
    with zipfile.ZipFile(archive) as bundle:
        members = [item for item in bundle.namelist() if item.endswith(f"/AUTOSAR_CP_{name}.arxml")]
        if len(members) != 1:
            raise RequirementError(
                f"{document}: no single AUTOSAR_CP_{name}.arxml in {archive.name}; use a document name such as SWS_CANInterface"
            )
        with bundle.open(members[0]) as source:
            root = ElementTree.parse(source).getroot()
        states = {
            reference.text: state.text.rsplit("/", 1)[-1]
            for info in root.iter(f"{NAMESPACE}LIFE-CYCLE-INFO")
            if (reference := info.find(f"{NAMESPACE}LC-OBJECT-REF")) is not None
            and (state := info.find(f"{NAMESPACE}LC-STATE-REF")) is not None
        }
        items = {}
        for tag in ("TRACE", "TRACEABLE-TABLE"):
            for element in root.iter(f"{NAMESPACE}{tag}"):
                identifier = element.findtext(f"{NAMESPACE}SHORT-NAME")
                items[identifier.upper()] = (identifier, states.get(identifier, "valid"))
        if not items:
            raise RequirementError(f"{members[0]} has no TRACE or TRACEABLE-TABLE items")
        # Another document can use the same prefix (TTCANInterface defines ECUC_CanIf_ items);
        # a citation of such an ID belongs to that document and is not stale.
        prefixes = "|".join(
            re.escape(item)
            for item in sorted({prefix(key) for key in items}, key=len, reverse=True)
        )
        defined = re.compile(
            rf"<SHORT-NAME>((?:{prefixes})\d+)</SHORT-NAME>".encode(), re.IGNORECASE
        )
        elsewhere = frozenset(
            match.decode().upper()
            for member in bundle.namelist()
            if member.endswith(".arxml") and member != members[0]
            for match in defined.findall(bundle.read(member))
        )
    return Specification(items, elsewhere)


def _rust_test_definition_spans(code: str) -> list[tuple[int, int]]:
    """Return name spans of Rust test function definitions in linear time.

    Expects `code` with comments and string literals already blanked to spaces
    while preserving newline offsets.
    """
    spans: list[tuple[int, int]] = []
    length = len(code)
    pos = 0
    has_test_attr = False

    while pos < length:
        while pos < length and code[pos].isspace():
            pos += 1
        if pos >= length:
            break

        if code.startswith("#[", pos):
            index = pos + 2
            depth = 1
            while index < length and depth > 0:
                char = code[index]
                if char == "[":
                    depth += 1
                elif char == "]":
                    depth -= 1
                index += 1
            if depth != 0:
                break
            if code[pos + 2 : index - 1].strip() == "test":
                has_test_attr = True
            pos = index
            continue

        if (fn_match := RUST_FN_HEAD.match(code, pos)) is not None:
            name = fn_match.group(1)
            is_test = has_test_attr or name.startswith("test_")
            has_test_attr = False
            index = fn_match.end()
            paren_depth = 1
            while index < length and paren_depth > 0:
                char = code[index]
                if char == "(":
                    paren_depth += 1
                elif char == ")":
                    paren_depth -= 1
                elif char in "{};":
                    break
                index += 1
            if paren_depth == 0:
                while index < length and code[index] not in "{};":
                    index += 1
                if index < length and code[index] == "{":
                    if is_test:
                        spans.append(fn_match.span(1))
                    pos = index + 1
                    continue
            pos = index
            continue

        has_test_attr = False
        newline = code.find("\n", pos)
        if newline == -1:
            break
        pos = newline + 1

    return spans


def _test_definition_spans(suffix: str, code: str) -> Iterable[tuple[int, int]]:
    if suffix == ".rs":
        return _rust_test_definition_spans(code)
    pattern = TEST_DEFINITION.get(suffix)
    if pattern is None:
        return ()
    return [definition.span(definition.lastindex) for definition in pattern.finditer(code)]


def scan(text: str, path: str, prefixes: Iterable[str]) -> Scan:
    """IDs with one of the prefixes, their disposition markers, and the Rejects: parameters."""
    # A few items have no number (SWS_LSduR_NA): their "prefix" is the whole ID, cited as a word.
    numbered = sorted((item for item in prefixes if item.endswith("_")), key=len, reverse=True)
    whole = sorted((item for item in prefixes if not item.endswith("_")), key=len, reverse=True)
    document = path.startswith(f"{STANDARDS}/")
    test = path.startswith(("tests/", "core/tests/"))
    alternatives = [re.escape(item) for item in numbered]
    # Follow mixed-module lists without emitting another catalog's IDs as citations.
    # This also consumes a module-specific constraint before a bare CONSTR_ can match.
    if test:
        alternatives.append(r"(?:CP_)?SWS_[A-Za-z0-9]+_(?:CONSTR_|NA_)?|ECUC_[A-Za-z0-9]+_")
    left = r"(?<![A-Za-z0-9_])" if not test else r"(?<![A-Za-z0-9])"
    right = r"(?!\d)" if not test else r"(?![A-Za-z0-9])"
    head = re.compile(rf"{left}({'|'.join(alternatives) or '(?!)'})(\d+){right}", re.IGNORECASE)
    groups = {}
    relevant = set()

    def numbered_ids(match: re.Match[str]) -> tuple[int, list[str], list[bool]]:
        stem, digits = match.group(1).upper(), match.group(2)
        width = len(digits)
        numbers = [(int(digits), False)]
        position = match.end()
        while (more := CONTINUATION.match(text, position)) and len(more.group(2)) == width:
            if more.group(1):
                numbers.extend(
                    (number, True) for number in range(numbers[-1][0] + 1, int(more.group(2)))
                )
            numbers.append((int(more.group(2)), False))
            position = more.end()
        return (
            position,
            [f"{stem}{number:0{width}d}" for number, _ in numbers],
            [interior for _, interior in numbers],
        )

    if whole:
        bare = re.compile(
            rf"(?<![A-Za-z0-9_])({'|'.join(map(re.escape, whole))})(?![A-Za-z0-9_])", re.IGNORECASE
        )
        for match in bare.finditer(text):
            groups[match.start()] = (match.end(), [match.group(1).upper()], [False])
            relevant.add(match.start())
    for match in head.finditer(text):
        if match.group(1).upper() in numbered:
            relevant.add(match.start())
        groups[match.start()] = numbered_ids(match)
    groups = dict(sorted(groups.items()))

    def line(position: int) -> int:
        return text.count("\n", 0, position) + 1

    categories, conditions, rejected = {}, [], set()
    if path.endswith(".rs") and "ignore" in text:
        for start, end in ignored_ranges(text):
            # Keep stale citations visible, but strip evidence from disabled tests.
            text = text[:start] + re.sub(r"[^\n]", " ", text[start:end]) + text[end:]

    def list_ids(position: int) -> list[int]:
        listed = []
        while position in groups:
            listed.append(position)
            if not (separator := SEPARATOR.match(text, groups[position][0])):
                break
            position = separator.end()
        return listed

    suffix = Path(path).suffix
    if test and relevant and suffix in NON_CODE:
        # Blank comments and strings without moving citation offsets.
        code = NON_CODE[suffix].sub(lambda match: re.sub(r"[^\n]", " ", match.group()), text)
        for start, end in _test_definition_spans(suffix, code):
            categories.update(
                dict.fromkeys((pos for pos in relevant if start <= pos < end), ("verified", None))
            )

    for marker in (DOCUMENT_MARKER if document else TEST_MARKER).finditer(text):
        category = next(name for name in CATEGORIES if marker.groupdict().get(name))
        listed = list_ids(marker.end())
        categories.update(dict.fromkeys(listed, (category, marker.group("module"))))
        if category == "configuration" and listed:
            parameters = tuple(
                item.group().upper() for item in PARAMETER.finditer(marker.group("governing"))
            )
            conditions.append(Condition(path, line(marker.start()), parameters))
    if not document:
        for marker in REJECTS.finditer(text):
            position = marker.end()
            parameters = []
            while parameter := PARAMETER.match(text, position):
                position, identifiers, _ = numbered_ids(parameter)
                parameters.extend(identifiers)
                if REJECTS_ARROW.match(text, position):
                    break
                if not (separator := SEPARATOR.match(text, position)):
                    break
                position = separator.end()
            rejected.update(parameters)
            if arrow := REJECTS_ARROW.match(text, position):
                listed = list_ids(arrow.end())
                if relevant.intersection(listed):
                    categories.update(
                        dict.fromkeys(listed, ("configuration", marker.group("module")))
                    )
                    conditions.append(Condition(path, line(marker.start()), tuple(parameters)))
    citations = [
        Citation(identifier, path, line(start), interior, category, module)
        for start, (_, identifiers, interiors) in groups.items()
        if start in relevant
        for category, scope in [categories.get(start, (None, None))]
        for module in (scope.split(",") if scope else [None])
        for identifier, interior in zip(identifiers, interiors, strict=True)
    ]
    return Scan(citations, conditions, rejected)


def collect(root: Path, prefixes: set[str]) -> Scan:
    found = Scan([], [], set())
    for source in SOURCES:
        location = root / source
        for path in sorted([location] if location.is_file() else location.rglob("*")):
            if path.is_file() and path.suffix != ".pyc":
                relative = path.relative_to(root).as_posix()
                if relative in SCANNER_SELF_TESTS:
                    continue
                text = path.read_bytes().decode("utf-8", errors="replace")
                part = scan(text, relative, prefixes)
                found.citations += part.citations
                found.conditions += part.conditions
                found.rejected |= part.rejected
    return found


def account(
    specification: Specification, found: Scan, module: str | None = None
) -> tuple[dict[str, int], list[str], list[Citation], list[tuple[Condition, str]]]:
    """Return the items per category, the undisposed items in ID order, the citations of IDs
    that exist nowhere, and each configuration condition without a rejection test. For a
    general document, only the dispositions qualified with the module or EVERY_MODULE count."""
    cited = found.citations
    disposals = [
        citation
        for citation in cited
        if citation.category and (module is None or citation.module in (module, EVERY_MODULE))
    ]
    by_category = {
        category: {item.identifier for item in disposals if item.category == category}
        & specification.items.keys()
        for category in CATEGORIES
    }
    # Static inspection is counted only where executable evidence is absent.
    by_category["inspected"] -= by_category["verified"]
    counts = {category: len(items) for category, items in by_category.items()}
    disposed = {citation.identifier for citation in disposals}
    undisposed = [
        specification.items[key][0] for key in sorted(specification.items.keys() - disposed)
    ]
    stale = [
        citation
        for citation in cited
        if not citation.interior
        and citation.identifier not in specification.items
        and citation.identifier not in specification.elsewhere
    ]
    unproven = [
        (condition, parameter)
        for condition in found.conditions
        for parameter in condition.parameters or ("names no ECUC parameter",)
        if parameter not in found.rejected
    ]
    return counts, undisposed, stale, unproven


def overlaps(specification: Specification, found: Scan, module: str | None = None) -> list[Overlap]:
    """Return official items disposed of across mutually exclusive buckets.

    A requirement may be both `verified` and `inspected` (deduplicated into
    `verified` during accounting), or cited multiple times in the same bucket,
    but cannot belong to two distinct buckets in `DISPOSITION_BUCKETS`.
    """
    by_item: dict[str, dict[str, set[str]]] = {}
    for citation in found.citations:
        if (
            not citation.category
            or citation.identifier not in specification.items
            or (module is not None and citation.module not in (module, EVERY_MODULE))
        ):
            continue
        by_item.setdefault(citation.identifier, {}).setdefault(citation.category, set()).add(
            f"{citation.path}:{citation.line}"
        )
    conflicts: list[Overlap] = []
    for key in sorted(by_item):
        per_category = by_item[key]
        if len({DISPOSITION_BUCKETS[category] for category in per_category}) <= 1:
            continue
        ordered = tuple(
            (category, tuple(sorted(per_category[category])))
            for category in CATEGORIES
            if category in per_category
        )
        conflicts.append(Overlap(specification.items[key][0], ordered))
    return conflicts


def serialize(specification: Specification, digest: str, modules: Iterable[str] = ()) -> str:
    """The committed catalog: IDs and life-cycle states only, never specification text, and
    for a general document the modules whose accounting is complete."""
    data = {
        "archive": digest,
        "items": dict(item for _, item in sorted(specification.items.items())),
        "elsewhere": sorted(specification.elsewhere),
    }
    if modules := sorted(modules):
        data["modules"] = modules
    return json.dumps(data, indent=2) + "\n"


def parse(text: str) -> tuple[Specification, str, list[str]]:
    """The specification, archive SHA-256 and registered modules of a committed catalog."""
    data = json.loads(text)
    items = {identifier.upper(): (identifier, state) for identifier, state in data["items"].items()}
    return (
        Specification(items, frozenset(item.upper() for item in data["elsewhere"])),
        data["archive"],
        list(data.get("modules", [])),
    )


def pinned(root: Path) -> dict:
    records = json.loads((root / "core/resources/official.json").read_text(encoding="utf-8"))
    return next(item for item in records if item["environment"] == ARCHIVE_VARIABLE)


def report(
    document: str,
    specification: Specification,
    found: Scan,
    stale_only: bool,
    module: str | None = None,
    *,
    totals: Counter | None = None,
) -> int:
    counts, undisposed, stale, unproven = account(specification, found, module)
    conflicts = overlaps(specification, found, module)
    if totals is not None:
        totals.update(counts)
        totals["items"] += len(specification.items)
    scope = (
        ""
        if module is None
        else " for every module"
        if module == EVERY_MODULE
        else f" for {module}"
    )
    print(
        f"{document}{scope}: {len(specification.items)} official items; "
        + ", ".join(f"{CATEGORIES[category]} {count}" for category, count in counts.items())
        + f", undisposed {len(undisposed)}; {len(stale)} stale citations"
        + "".join(
            f"; {kind} {counts[kind] / len(specification.items):.2%}"
            for kind in ("verified", "inspected")
        )
    )
    if undisposed and not stale_only:
        print("\nUndisposed items:")
        for identifier in undisposed:
            state = specification.items[identifier.upper()][1]
            print(f"  {identifier}" + ("" if state == "valid" else f" ({state})"))
    if stale:
        print("\nStale citations (not an official item of R24-11):")
        for citation in stale:
            print(f"  {citation.path}:{citation.line}: {citation.identifier}")
    if unproven and not stale_only:
        print("\nConfiguration conditions without a Rejects: test:")
        for condition, parameter in unproven:
            print(f"  {condition.path}:{condition.line}: {parameter}")
    if conflicts and not stale_only:
        print("\nOverlapping mutually exclusive dispositions:")
        for conflict in conflicts:
            details = ", ".join(
                f"{CATEGORIES[category]} ({', '.join(locations)})"
                for category, locations in conflict.categories
            )
            print(f"  {conflict.identifier}: {details}")
    return 1 if stale or ((undisposed or unproven or conflicts) and not stale_only) else 0


def check(
    document: str,
    root: Path = ROOT,
    stale_only: bool = False,
    update: bool = False,
    module: str | None = None,
) -> int:
    """Account a document from the archive. With update, write its catalog; otherwise an
    existing catalog must match the archive. A general document is accounted for the module,
    or for each module its catalog registers; update registers the module."""
    general = document_name(document) in GENERAL
    archive = archive_path(ARCHIVE_VARIABLE, pinned(root)["path"], root)
    try:
        if module is not None and (not general or not MODULE.fullmatch(module)):
            raise RequirementError(
                f"--module takes a module abbreviation such as CanIf and applies only to {', '.join(sorted(GENERAL))}"
            )
        if general and update and module is None:
            raise RequirementError(
                f"{document} is accounted per module; register one with --update --module <Mip>"
            )
        if not archive.is_file():
            raise RequirementError(
                f"{archive} is missing; run `python -m autosar_tooling fetch-official` or set {ARCHIVE_VARIABLE}"
            )
        specification = load(archive, document)
    except (RequirementError, zipfile.BadZipFile, ElementTree.ParseError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    catalog = root / CATALOGS / f"{document_name(document)}.json"
    registered = (
        parse(catalog.read_text(encoding="utf-8"))[2] if general and catalog.is_file() else []
    )
    status = 0
    if update or catalog.is_file():
        with archive.open("rb") as source:
            expected = serialize(
                specification,
                hashlib.file_digest(source, "sha256").hexdigest(),
                {*registered, *([module] if update and module else [])},
            )
        if update:
            catalog.parent.mkdir(parents=True, exist_ok=True)
            catalog.write_text(expected, encoding="utf-8", newline="\n")
            print(f"Wrote {CATALOGS}/{catalog.name}")
        elif catalog.read_text(encoding="utf-8") != expected:
            print(
                f"error: {CATALOGS}/{catalog.name} differs from {archive.name}; run `python -m autosar_tooling requirements --update {document_name(document)}`",
                file=sys.stderr,
            )
            status = 1
    found = collect(root, {prefix(key) for key in specification.items})
    if not general:
        return report(document, specification, found, stale_only) | status
    modules = [module] if module else registered
    if not modules and not stale_only:
        print(
            f"error: {document} is accounted per module; name one with --module <Mip>",
            file=sys.stderr,
        )
        return 1
    for item in modules or [EVERY_MODULE]:
        status |= report(document, specification, found, stale_only, item)
    return status


def check_catalogs(root: Path = ROOT) -> int:
    """Account every committed catalog completely, without the archive."""
    digest = pinned(root)["sha256"]
    catalogs = sorted((root / CATALOGS).glob("*.json"))
    if not catalogs:
        print(f"No requirement catalogs in {CATALOGS}.")
    status = 0
    totals = Counter()
    for path in catalogs:
        try:
            specification, source, modules = parse(path.read_text(encoding="utf-8"))
        except (ValueError, KeyError, TypeError, AttributeError) as error:
            print(
                f"error: {CATALOGS}/{path.name} is not a requirement catalog: {error!r}",
                file=sys.stderr,
            )
            status = 1
            continue
        if not specification.items:
            print(f"error: empty catalog {path.name}", file=sys.stderr)
            status = 1
            continue
        if source != digest:
            print(
                f"error: {CATALOGS}/{path.name} comes from archive {source}, but official.json pins {digest}; run `python -m autosar_tooling requirements --update {path.stem}`",
                file=sys.stderr,
            )
            status = 1
        found = collect(root, {prefix(key) for key in specification.items})
        if path.stem not in GENERAL:
            status |= report(path.stem, specification, found, stale_only=False, totals=totals)
            continue
        if not modules:
            print(f"error: {CATALOGS}/{path.name} registers no module", file=sys.stderr)
            status = 1
        for module in modules:
            status |= report(
                path.stem, specification, found, stale_only=False, module=module, totals=totals
            )
    if items := totals["items"]:
        print(
            f"Total across accounting scopes: {items} items; "
            + ", ".join(
                f"{kind} {totals[kind]} ({totals[kind] / items:.2%})"
                for kind in ("verified", "inspected")
            )
        )
    return status


def delivered_errors(root: Path) -> Iterable[str]:
    from autosar_tooling import coverage

    directory = root / CATALOGS
    general = directory / "SWS_BSWGeneral.json"
    registered = set()
    if general.is_file():
        registered.update(json.loads(general.read_text(encoding="utf-8"))["modules"])
    for module in coverage.TABLE:
        if module.status != coverage.DELIVERED:
            continue
        name = f"SWS_{module.document}.json"
        if not (directory / name).is_file():
            yield f"{module.label}: missing {name}"
        if module in coverage.BSW and module.label not in registered:
            yield f"{module.label}: missing from {general.name}"


def _test_sources(root: Path) -> set[Path]:
    """Follow Cargo integration roots, native C fixtures, CTest and unittest discovery."""
    core = root / "core/tests"
    pending = [*core.glob("*.rs"), *core.glob("*/main.rs")]
    linked = set()
    while pending:
        path = pending.pop()
        if path in linked or not path.is_file() or not path.is_relative_to(core):
            continue
        linked.add(path)
        source = path.read_text(encoding="utf-8")
        base = (
            path.parent
            if path.stem in {"main", "mod"} or path.parent == core
            else path.with_suffix("")
        )
        code = RUST_NON_CODE.sub(" ", source)
        for name in re.findall(r"\bmod\s+(\w+)\s*;", code):
            pending.extend([base / f"{name}.rs", base / name / "mod.rs"])
        literals = RUST_NON_CODE.sub(
            lambda m: " " if m.group().startswith("/") else m.group(), source
        )
        for relative in re.findall(
            r'#\[path\s*=\s*"([^"]+)"\]\s*(?:pub\s+)?mod\s+\w+\s*;', literals
        ):
            pending.append((path.parent / relative).resolve())
        for fixture in re.findall(r'"(?:[^"\n]*/)?([\w.-]+\.c)"', literals):
            linked.add(core / "fixtures/bsw-contracts" / fixture)

    suites = root / "tests/c"
    manifest = suites / "CMakeLists.txt"
    if manifest.is_file():
        cmake = re.sub(r"#[^\n]*", "", manifest.read_text(encoding="utf-8"))
        for target, args in re.findall(r"add_executable\(\s*(\S+)\s+([^)]*)\)", cmake):
            if re.search(r"add_test\([^)]*\bCOMMAND\s+" + re.escape(target) + r"(?=[\s)])", cmake):
                linked.update(
                    suites / name for name in re.findall(r"(?<![\w/])([\w.-]+\.c)\b", args)
                )

    for directory in (root / "tests/python", root / "tests/python/native"):
        pending = list(directory.glob("test*.py"))
        while pending:
            path = pending.pop()
            if path in linked or not path.is_file():
                continue
            linked.add(path)
            for name in re.findall(
                r"(?m)^\s*(?:from|import)\s+(\w+)", path.read_text(encoding="utf-8")
            ):
                pending.append(directory / f"{name}.py")
    return linked


def ignored_ranges(source: str) -> Iterable[tuple[int, int]]:
    """Include leading marker comments, attributes (in either order) and the test body."""
    code = RUST_NON_CODE.sub(lambda m: " " * len(m.group()), source)
    for match in re.finditer(r"#\s*\[\s*ignore\b", code):
        start = max(code.rfind("}", 0, match.start()), code.rfind(";", 0, match.start())) + 1
        depth = 0
        for brace in re.finditer(r"[{}]", code[match.end() :]):
            depth += 1 if brace.group() == "{" else -1
            if depth == 0:
                yield start, match.end() + brace.end()
                break


def evidence_errors(root: Path) -> Iterable[str]:
    linked = _test_sources(root)
    for folder in SOURCES[1:]:
        for path in sorted((root / folder).rglob("*")):
            relative = path.relative_to(root).as_posix()
            if not path.is_file() or relative in SCANNER_SELF_TESTS or path.suffix == ".pyc":
                continue
            source = path.read_bytes().decode("utf-8", errors="replace")
            if not (TEST_MARKER.search(source) or REJECTS.search(source)):
                continue
            if path not in linked:
                yield f"{relative}: requirement marker outside test suites"
            elif path.suffix == ".rs":
                for start, end in ignored_ranges(source):
                    if TEST_MARKER.search(source, start, end) or REJECTS.search(source, start, end):
                        line = source.count("\n", 0, start) + 1
                        yield f"{relative}:{line}: requirement marker on ignored test"


def github_gap_errors(root: Path) -> Iterable[str]:
    numbers = {}
    for path in sorted((root / STANDARDS).rglob("*.md")):
        for line, value in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            for marker in DOCUMENT_MARKER.finditer(value):
                if gap := marker.group("gap"):
                    numbers.setdefault(gap.split("#")[1], f"{path.relative_to(root)}:{line}")
    for number, location in numbers.items():
        try:
            result = subprocess.run(
                ["gh", "api", f"repos/g1331/autra/issues/{number}", "--jq", ".state"],
                capture_output=True,
                text=True,
                check=True,
                timeout=30,
            )
        except (OSError, subprocess.SubprocessError) as error:
            yield f"{location}: cannot check #{number}: {error}"
            return
        state = result.stdout.strip()
        if state != "open":
            yield f"{location}: gap #{number} is {state or 'unknown'}"


def check_all(root: Path = ROOT, *, check_gaps_github: bool = False) -> int:
    errors = list(evidence_errors(root))
    status = check_catalogs(root)
    if not status:
        errors.extend(delivered_errors(root))
    if check_gaps_github:
        errors.extend(github_gap_errors(root))
    for error in errors:
        print(f"error: {error}", file=sys.stderr)
    return status | int(bool(errors))
