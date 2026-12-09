"""Offline repository documentation contracts, used by quality."""

from __future__ import annotations

import html
import json
import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

EXCLUDED = ("docs/project/archive/", "third_party/")
BILINGUAL_ROOT_PAIRS = {
    "README.md", "README.zh-CN.md",
    "SECURITY.md", "SECURITY.zh-CN.md",
}


def prose(source: str, *, mask_inline: bool = True) -> str:
    """Mask code and comments while preserving line numbers."""
    source = re.sub(
        r"<!--.*?-->", lambda m: "\n" * m[0].count("\n"), source, flags=re.DOTALL
    )
    lines = source.splitlines(keepends=True)
    fence = None
    list_indents: list[int] = []
    for index, line in enumerate(lines):
        expanded = line.expandtabs(4)
        indent = len(expanded) - len(expanded.lstrip())
        item = None
        if expanded.strip() and fence is None:
            while list_indents and indent < list_indents[-1]:
                list_indents.pop()
            item = re.match(r" *(?:[-+*]|\d{1,9}[.)])( +)(?=\S)", expanded)
            if item:
                list_indents.append(item.end())
        # List content is indented relative to its marker, not to the document.
        content = (
            expanded[list_indents[-1] :]
            if list_indents and indent >= list_indents[-1]
            else expanded
        )
        if item:
            content = expanded[item.end() :]
        marker = re.match(r" {0,3}(`{3,}|~{3,})", content)
        if marker and fence is None:
            fence = marker[1]
        elif fence and re.match(
            r" {0,3}" + re.escape(fence[0]) + "{" + str(len(fence)) + r",}\s*$", content
        ):
            fence = None
            lines[index] = "\n"
            continue
        if fence or content.startswith("    "):
            lines[index] = "\n"
    if not mask_inline:
        return "".join(lines)
    return re.sub(
        r"(`+).*?\1",
        lambda m: "".join("\n" if c == "\n" else " " for c in m[0]),
        "".join(lines),
    )


def anchors(source: str) -> set[str]:
    # Inline code contributes its text to a heading, even though links inside it do not.
    source = prose(source, mask_inline=False)
    source = re.sub(
        r"(`+)(.*?)\1", lambda m: html.escape(m[2]).replace("_", "&#95;"), source
    )
    result = set(re.findall(r"""\b(?:id|name)=["']([^"']+)["']""", source))
    counts: dict[str, int] = {}
    lines = source.splitlines()
    for index, line in enumerate(lines):
        heading = re.match(r" {0,3}#{1,6}\s+(.+?)(?:\s+#+)?\s*$", line)
        title = heading[1] if heading else None
        if (
            index + 1 < len(lines)
            and re.fullmatch(r" {0,3}(?:=+|-+)\s*", lines[index + 1])
            and line.strip()
        ):
            title = line.strip()
        if title is None:
            continue
        title = re.sub(r"!?\[([^\]]+)\]\([^)]*\)", r"\1", title)
        title = re.sub(r"(?<!\w)(_+)(.+?)\1(?!\w)", r"\2", title)
        title = html.unescape(re.sub(r"<[^>]*>", "", title)).lower()
        slug = "".join(c for c in title if c.isalnum() or c in "_ -").replace(" ", "-")
        candidate = slug
        while candidate in counts:
            counts[slug] = counts.get(slug, 0) + 1
            candidate = f"{slug}-{counts[slug]}"
        counts[candidate] = 0
        result.add(candidate)
    return result


_LINK_TOKEN_RE = re.compile(r"!?\[|<(?:a|img)\b", re.IGNORECASE)
_HTML_ATTR_RE = re.compile(
    r"""\b(?:href|src)\s*=\s*(?:"([^"]+)"|'([^']+)')""", re.IGNORECASE
)
_LINK_DEF_RE = re.compile(
    r"(?m)^ {0,3}\[((?:[^\]\\\n]|\\.)+)\]:\s*(<[^>\n]+>|\S+)"
)
_MARKDOWN_ESCAPE_RE = re.compile(
    r"\\([!\"#$%&'()*+,\-./:;<=>?@\[\\\]\^_`{|}~])"
)


def _line_brackets(source: str, start: int, end: int) -> dict[int, int]:
    """Pair balanced unescaped brackets within one line."""
    matching: dict[int, int] = {}
    stack: list[int] = []
    idx = start
    while idx < end:
        ch = source[idx]
        if ch == "\\":
            idx += 2
            continue
        if ch == "[":
            stack.append(idx)
        elif ch == "]" and stack:
            matching[stack.pop()] = idx
        idx += 1
    return matching


def _skip_link_ws(source: str, pos: int, limit: int) -> int | None:
    """Advance past optional inline-link whitespace, rejecting blank lines."""
    saw_newline = False
    while pos < limit and source[pos] in " \t\r\n":
        if source[pos] == "\n":
            if saw_newline:
                return None
            saw_newline = True
        pos += 1
    return pos


def _parse_quoted_title(source: str, pos: int, limit: int) -> int | None:
    """Parse an optional escaped title string starting at its opening quote."""
    quote = source[pos]
    pos += 1
    saw_newline = False
    while pos < limit:
        ch = source[pos]
        if ch == "\\":
            if pos + 1 >= limit:
                return None
            saw_newline = False
            pos += 2
            continue
        if ch == quote:
            return pos + 1
        if ch == "\n":
            if saw_newline:
                return None
            saw_newline = True
        elif ch not in " \t\r":
            saw_newline = False
        pos += 1
    return None


def _parse_inline_destination(
    source: str,
    paren_start: int,
    limit: int,
    last_paren: int,
) -> tuple[str, int] | None:
    """Parse ``(dest ["title"])`` linearly across single or multiple lines."""
    if paren_start >= last_paren:
        return None
    pos = _skip_link_ws(source, paren_start + 1, limit)
    if pos is None or pos >= limit:
        return None
    if source[pos] == "<":
        scan = pos + 1
        while scan < limit:
            ch = source[scan]
            if ch == "\\":
                if scan + 1 >= limit:
                    return None
                scan += 2
                continue
            if ch == ">":
                break
            if ch in "<\n":
                return None
            scan += 1
        else:
            return None
        target = source[pos : scan + 1]
        pos = scan + 1
    else:
        dest_start = pos
        while pos < limit:
            ch = source[pos]
            if ch == "\\":
                if pos + 1 >= limit:
                    return None
                pos += 2
            elif ch == "(":
                inner = pos + 1
                while inner < limit and source[inner] not in "()\n":
                    if source[inner] == "\\":
                        if inner + 1 >= limit:
                            return None
                        inner += 2
                        continue
                    inner += 1
                if inner >= limit or source[inner] != ")":
                    return None
                pos = inner + 1
            elif ch == ")" or ch.isspace():
                break
            else:
                pos += 1
        target = source[dest_start:pos]
    ws_start = pos
    pos = _skip_link_ws(source, pos, limit)
    if pos is None:
        return None
    if pos > ws_start and pos < limit and source[pos] in ('"', "'"):
        title_end = _parse_quoted_title(source, pos, limit)
        if title_end is None:
            return None
        pos = _skip_link_ws(source, title_end, limit)
        if pos is None:
            return None
    if pos < limit and source[pos] == ")":
        return target, pos + 1
    return None


def _find_html_tag_end(source: str, start: int, limit: int, last_gt: int) -> int | None:
    """Locate the closing ``>`` of an HTML tag in linear time while respecting quotes."""
    if start > last_gt:
        return None
    quote: str | None = None
    saw_newline = False
    pos = start
    while pos < limit:
        ch = source[pos]
        if quote is not None:
            if ch == quote:
                quote = None
            elif ch == "\n":
                if saw_newline:
                    return None
                saw_newline = True
            elif ch not in " \t\r":
                saw_newline = False
        elif ch in ('"', "'"):
            quote = ch
            saw_newline = False
        elif ch == ">":
            return pos
        elif ch == "<":
            return None
        elif ch == "\n":
            if saw_newline:
                return None
            saw_newline = True
        elif ch not in " \t\r":
            saw_newline = False
        pos += 1
    return None


def links(source: str):
    source = prose(source)
    definitions = {}
    for match in _LINK_DEF_RE.finditer(source):
        definitions[" ".join(match[1].lower().split())] = match[2].strip("<>")
    has_bracket_def = any("[" in key for key in definitions)
    last_gt = source.rfind(">")
    last_paren = source.rfind(")")
    n = len(source)
    line_no = 1
    line_cursor = 0
    line_end = -1
    matching: dict[int, int] = {}
    resume_stack: list[tuple[int, int]] = []
    pos = 0

    def advance_past_label(open_idx: int, close_idx: int, after_link: int) -> int:
        label_slice = source[open_idx + 1 : close_idx]
        if "[" in label_slice or "<" in label_slice:
            resume_stack.append((close_idx, after_link))
            return open_idx + 1
        return after_link

    while pos < n:
        while resume_stack and pos >= resume_stack[-1][0]:
            _, skip_to = resume_stack.pop()
            pos = max(pos, skip_to)
        if pos >= n:
            break
        match = _LINK_TOKEN_RE.search(source, pos)
        if match is None:
            break
        start = match.start()
        while resume_stack and start >= resume_stack[-1][0]:
            _, skip_to = resume_stack.pop()
            pos = max(pos, skip_to)
        if pos > start:
            continue

        line_no += source.count("\n", line_cursor, start)
        line_cursor = start
        scan_limit = resume_stack[-1][0] if resume_stack else n

        if match[0].startswith("<"):
            gt = _find_html_tag_end(source, match.end(), scan_limit, last_gt)
            if gt is not None:
                attr = _HTML_ATTR_RE.search(source, match.end(), gt)
                if attr is not None:
                    raw_attr = attr[1] if attr[1] is not None else attr[2]
                    yield line_no, html.unescape(raw_attr.strip("<>"))
                    pos = gt + 1
                    continue
            pos = match.end()
            continue

        open_pos = match.end() - 1
        if open_pos >= line_end:
            line_start = source.rfind("\n", 0, open_pos) + 1
            newline = source.find("\n", open_pos)
            line_end = newline if newline != -1 else n
            matching = _line_brackets(source, line_start, line_end)

        close_pos = matching.get(open_pos)
        if close_pos is None:
            pos = open_pos + 1
            continue

        if close_pos + 1 < scan_limit and source[close_pos + 1] == "(":
            parsed = _parse_inline_destination(
                source, close_pos + 1, scan_limit, last_paren
            )
            if parsed is not None:
                target, next_pos = parsed
                target = _MARKDOWN_ESCAPE_RE.sub(r"\1", target)
                yield line_no, html.unescape(target.strip("<>"))
                pos = advance_past_label(open_pos, close_pos, next_pos)
                continue

        label = source[open_pos + 1 : close_pos]
        if label:
            if close_pos + 1 < min(line_end, scan_limit) and source[close_pos + 1] == "[":
                ref_close = matching.get(close_pos + 1)
                if ref_close is not None:
                    ref = source[close_pos + 2 : ref_close]
                    key = " ".join((ref or label).lower().split())
                    target = definitions.get(key)
                    if target is None:
                        yield line_no, None
                    else:
                        target = _MARKDOWN_ESCAPE_RE.sub(r"\1", target)
                        yield line_no, html.unescape(target.strip("<>"))
                    pos = advance_past_label(open_pos, close_pos, ref_close + 1)
                    continue
            is_definition = (
                open_pos - line_start <= 3
                and not source[line_start:open_pos].strip()
                and close_pos + 1 < line_end
                and source[close_pos + 1] == ":"
            )
            if (
                not is_definition
                and definitions
                and (has_bracket_def or "[" not in label)
            ):
                key = " ".join(label.lower().split())
                target = definitions.get(key)
                if target is not None:
                    target = _MARKDOWN_ESCAPE_RE.sub(r"\1", target)
                    yield line_no, html.unescape(target.strip("<>"))
                    pos = advance_past_label(open_pos, close_pos, close_pos + 1)
                    continue

        pos = open_pos + 1


def link_errors(root: Path, paths: list[Path]) -> list[str]:
    errors = []
    available = {path.as_posix() for path in paths if (root / path).exists()}
    directories = {parent.as_posix() for path in paths for parent in path.parents}
    cache = {}
    for path in paths:
        if (
            path.suffix.lower() != ".md"
            or path.as_posix().startswith(EXCLUDED)
            or not (root / path).is_file()
        ):
            continue
        for line, target in links((root / path).read_text(encoding="utf-8")):
            prefix = f"{path.as_posix()}:{line}: "
            if target is None:
                errors.append(prefix + "undefined Markdown reference")
                continue
            url = urlsplit(target)
            if url.scheme or url.netloc or not target:
                continue
            name = unquote(url.path)
            destination = (
                (root / name.lstrip("/"))
                if name.startswith("/")
                else (root / path.parent / name if name else root / path)
            )
            try:
                relative = destination.resolve().relative_to(root.resolve()).as_posix()
            except ValueError:
                errors.append(prefix + f"link leaves repository: {target}")
                continue
            if relative not in available and relative not in directories:
                errors.append(prefix + f"missing link target: {target}")
                continue
            if url.fragment and destination.suffix.lower() in {".md", ".html", ".htm"}:
                if relative not in cache:
                    cache[relative] = anchors(destination.read_text(encoding="utf-8"))
                if unquote(url.fragment) not in cache[relative]:
                    errors.append(prefix + f"missing link anchor: {target}")
    return errors


def bilingual_errors(changed: set[Path], known: set[Path]) -> list[str]:
    """Require paired updates only for public root entrypoints (README and SECURITY)."""
    errors = []
    for path in sorted(changed):
        if path.parent != Path(".") or path.name not in BILINGUAL_ROOT_PAIRS:
            continue
        partner = (
            Path(path.name.removesuffix(".zh-CN.md") + ".md")
            if path.name.endswith(".zh-CN.md")
            else Path(path.stem + ".zh-CN.md")
        )
        if (
            partner in known or path.name.endswith(".zh-CN.md")
        ) and partner not in changed:
            errors.append(
                f"{path}: bilingual document must change together with {partner}"
            )
    return errors


def changelog_errors(source: str, added: set[int]) -> list[str]:
    errors = []
    group = None
    for number, line in enumerate(source.splitlines(), 1):
        if line.startswith("## "):
            group = None
        if line.startswith("### "):
            group = line[4:].strip()
        if number not in added or not line.strip() or line.startswith("#"):
            continue
        if group not in {"Breaking", "Added", "Changed", "Fixed"} or not re.fullmatch(
            r"- \S.* \(#\d+\)", line
        ):
            errors.append(
                f"CHANGELOG.md:{number}: use a single-line entry ending in (#N) under Breaking/Added/Changed/Fixed"
            )
    return errors


def official_errors(root: Path, paths: list[Path]) -> list[str]:
    manifest = json.loads(
        (root / "core/resources/official.json").read_text(encoding="utf-8")
    )
    names = {Path(item["path"]).name.casefold() for item in manifest}
    errors = []
    for path in paths:
        name = path.as_posix()
        if not (root / path).is_file():
            continue
        if (
            path.name.casefold() in names
            or re.fullmatch(
                r"AUTOSAR_(?:CP|FO|AP)_.*\.(?:pdf|zip)", path.name, re.IGNORECASE
            )
            or (name.startswith("docs/official/") and path.suffix.lower() != ".md")
        ):
            errors.append(
                f"{name}: official AUTOSAR files must remain outside version control"
            )
    return errors


def check(base: str, *, all_links: bool = False) -> list[str]:
    from autosar_tooling import quality

    root = quality.ROOT
    paths = quality.repository_paths()
    result = quality.run(
        ["git", "diff", "--no-ext-diff", "--name-only", "--no-renames", "-z", base]
    )
    original = quality.run(["git", "ls-tree", "-r", "--name-only", "-z", base])
    if result.returncode or original.returncode:
        raise RuntimeError(result.stderr + original.stderr)
    changed = {Path(name) for name in result.stdout.split("\0") if name}
    untracked = set(quality.repository_paths(untracked_only=True))
    changed |= untracked
    known = set(paths) | {Path(name) for name in original.stdout.split("\0") if name}
    errors: list[str] = []
    if all_links or any(path.suffix.lower() == ".md" for path in changed):
        errors.extend(link_errors(root, paths))
    errors.extend(bilingual_errors(changed, known))
    errors.extend(official_errors(root, paths))
    return errors
