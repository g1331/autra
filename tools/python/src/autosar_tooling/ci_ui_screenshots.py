"""Enforce external Before / After screenshot evidence on visual UI pull requests."""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import subprocess
import sys
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any
from urllib import error as urllib_error
from urllib import request as urllib_request
from urllib.parse import urlsplit

from autosar_tooling.ci_selection import git_diff_rows

VISUAL_UI_EXACT_PATHS = frozenset({"ui/index.html"})
VISUAL_UI_SRC_SUFFIXES = frozenset({".tsx", ".css", ".scss", ".svg"})
VISUAL_UI_PUBLIC_SUFFIXES = frozenset({".svg", ".png", ".jpg", ".jpeg", ".webp", ".ico"})
VISUAL_UI_EXCLUDED_PREFIXES = (
    "ui/src/ipc/",
    "ui/src/i18n/",
    "ui/tests/",
)

_HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.DOTALL)
_INLINE_CODE_RE = re.compile(r"(`+)(?:(?!\1).)*?\1", re.DOTALL)
_MD_INLINE_IMAGE_RE = re.compile(
    r"""(?<!\\)!\[[^\]]*\]\(\s*(?:<([^>\s]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)"""
)
_MD_REF_IMAGE_RE = re.compile(r"(?<!\\)!\[([^\]]*)\]\[([^\]]*)\]")
_MD_LINK_DEF_RE = re.compile(
    r"""(?m)^[ \t]{0,3}\[([^\]]+)\]:[ \t]*(?:<([^>\s]+)>|(\S+))"""
)
_HTML_IMG_TAG_RE = re.compile(r"<img\b[^>]*>", re.IGNORECASE | re.DOTALL)
_HTML_SRC_ATTR_RE = re.compile(
    r"""\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')""", re.IGNORECASE
)
_EXEMPTION_LINE_RE = re.compile(
    r"^[ \t]*(?:[-*][ \t]+)?UI-Screenshot[ \t]*:[ \t]*exempt\b(.*)$",
    re.IGNORECASE,
)
_EXEMPTION_PARENS_RE = re.compile(r"^\((.+)\)$|^（(.+)）$")
_EXEMPTION_SEPARATOR_RE = re.compile(r"^(?:—|–|--|-|:)[ \t]*(.+)$")
_PLACEHOLDER_REASON_TOKENS = frozenset({
    "tbd",
    "todo",
    "n/a",
    "na",
    "none",
    "reason",
    "specific reason",
    "无",
    "待补",
    "待补充",
    "待填写",
    "具体原因",
})
_HAS_WORD_CHAR_RE = re.compile(r"[A-Za-z0-9\u4e00-\u9fff]")


@dataclass(frozen=True)
class ScreenshotCheckResult:
    """Evaluation outcome for a pull request's UI screenshot gate."""

    passed: bool
    status: str
    visual_paths: tuple[str, ...]
    image_urls: tuple[str, ...] = ()
    exemption_reason: str | None = None


def is_visual_ui_path(path: str) -> bool:
    """Return True when `path` is a visual/layout UI source or asset file."""
    normalized = path.replace("\\", "/").lstrip("./")
    if not normalized or normalized.endswith(".md"):
        return False
    if normalized.startswith(VISUAL_UI_EXCLUDED_PREFIXES):
        return False
    if normalized in VISUAL_UI_EXACT_PATHS:
        return True

    posix = PurePosixPath(normalized)
    suffix = posix.suffix.lower()
    if normalized.startswith("ui/src/"):
        lowered_name = posix.name.lower()
        if ".test." in lowered_name or ".spec." in lowered_name:
            return False
        return suffix in VISUAL_UI_SRC_SUFFIXES
    if normalized.startswith("ui/public/"):
        return suffix in VISUAL_UI_PUBLIC_SUFFIXES
    return False


def visual_ui_paths(rows: Iterable[dict[str, Any] | str] | None) -> list[str]:
    """Return sorted unique visual UI paths from git diff rows or path strings."""
    if not rows:
        return []
    matched: set[str] = set()
    for row in rows:
        candidates = (
            (row,)
            if isinstance(row, str)
            else (row.get("filename"), row.get("previous_filename"))
        )
        for path in candidates:
            if isinstance(path, str) and is_visual_ui_path(path):
                matched.add(path.replace("\\", "/").lstrip("./"))
    return sorted(matched)


def has_visual_ui_changes(rows: Iterable[dict[str, Any] | str] | None) -> bool:
    """Return True when changed rows include at least one visual UI path."""
    return bool(visual_ui_paths(rows))


def _strip_comments_and_fences(body: str) -> str:
    """Remove HTML comments and fenced code blocks while keeping line structure."""
    text = body.replace("\r\n", "\n").replace("\r", "\n")
    text = _HTML_COMMENT_RE.sub(lambda m: "\n" * m.group(0).count("\n"), text)
    kept: list[str] = []
    fence_char: str | None = None
    fence_len = 0
    for line in text.splitlines():
        stripped = line.lstrip(" ")
        if fence_char is None:
            marker = re.match(r"(`{3,}|~{3,})", stripped)
            if marker:
                fence_char = marker.group(1)[0]
                fence_len = len(marker.group(1))
                kept.append("")
                continue
            kept.append(line)
        else:
            if re.fullmatch(re.escape(fence_char) + "{" + str(fence_len) + r",}[ \t]*", stripped):
                fence_char = None
                fence_len = 0
            kept.append("")
    return "\n".join(kept)


def _is_valid_external_https_url(url: str) -> bool:
    """Accept external HTTPS URLs; reject relative paths, local /tmp paths, HTTP, and placeholders."""
    candidate = url.strip()
    if not candidate or "..." in candidate or "<" in candidate or ">" in candidate:
        return False
    parsed = urlsplit(candidate)
    if parsed.scheme.lower() != "https":
        return False
    host = (parsed.hostname or "").lower()
    if not host or "." not in host:
        return False
    return not (host in {"localhost", "127.0.0.1", "0.0.0.0"} or host.endswith(".local"))


def find_external_image_urls(body: str | None) -> list[str]:
    """Extract valid external HTTPS image URLs embedded in Markdown or HTML `<img>` tags."""
    if not body:
        return []
    cleaned = _strip_comments_and_fences(body)
    no_inline_code = _INLINE_CODE_RE.sub(" ", cleaned)

    found: list[str] = []
    seen: set[str] = set()

    def record(raw_url: str | None) -> None:
        if not raw_url:
            return
        url = raw_url.strip()
        if _is_valid_external_https_url(url) and url not in seen:
            seen.add(url)
            found.append(url)

    for match in _MD_INLINE_IMAGE_RE.finditer(no_inline_code):
        record(match.group(1) or match.group(2))

    link_defs: dict[str, str] = {}
    for match in _MD_LINK_DEF_RE.finditer(no_inline_code):
        label = " ".join(match.group(1).strip().lower().split())
        link_defs.setdefault(label, match.group(2) or match.group(3))
    for match in _MD_REF_IMAGE_RE.finditer(no_inline_code):
        label = " ".join((match.group(2) or match.group(1)).strip().lower().split())
        if label in link_defs:
            record(link_defs[label])

    for tag in _HTML_IMG_TAG_RE.finditer(no_inline_code):
        for attr in _HTML_SRC_ATTR_RE.finditer(tag.group(0)):
            record(attr.group(1) or attr.group(2))

    return found


def _is_valid_exemption_reason(reason: str) -> bool:
    cleaned = reason.strip()
    if not cleaned:
        return False
    if cleaned.startswith("<") and cleaned.endswith(">"):
        return False
    if cleaned.lower() in _PLACEHOLDER_REASON_TOKENS:
        return False
    return bool(_HAS_WORD_CHAR_RE.search(cleaned))


def find_exemption_reason(body: str | None) -> str | None:
    """Return the first non-empty `UI-Screenshot: exempt` reason on its own line, or None."""
    if not body:
        return None
    cleaned = _strip_comments_and_fences(body)
    for line in cleaned.splitlines():
        match = _EXEMPTION_LINE_RE.match(line)
        if not match:
            continue
        tail = match.group(1).strip()
        if not tail:
            continue
        parens = _EXEMPTION_PARENS_RE.fullmatch(tail)
        if parens:
            reason = (parens.group(1) or parens.group(2) or "").strip()
        else:
            sep = _EXEMPTION_SEPARATOR_RE.fullmatch(tail)
            if not sep:
                continue
            reason = sep.group(1).strip()
        if _is_valid_exemption_reason(reason):
            return reason
    return None


def evaluate_pr_screenshots(
    rows: Iterable[dict[str, Any] | str] | None,
    pr_body: str | None,
) -> ScreenshotCheckResult:
    """Check whether a PR touching visual UI files includes external screenshots or a valid exemption."""
    matched = tuple(visual_ui_paths(rows))
    if not matched:
        return ScreenshotCheckResult(passed=True, status="not_applicable", visual_paths=())

    urls = tuple(find_external_image_urls(pr_body))
    if urls:
        return ScreenshotCheckResult(
            passed=True,
            status="screenshots_present",
            visual_paths=matched,
            image_urls=urls,
        )

    reason = find_exemption_reason(pr_body)
    if reason is not None:
        return ScreenshotCheckResult(
            passed=True,
            status="exempt",
            visual_paths=matched,
            exemption_reason=reason,
        )

    return ScreenshotCheckResult(passed=False, status="missing_evidence", visual_paths=matched)


def format_failure_message(result: ScreenshotCheckResult) -> str:
    """Format a friendly bilingual failure message with remediation instructions."""
    shown = list(result.visual_paths[:10])
    extra = len(result.visual_paths) - len(shown)
    file_lines = [f"  - {path}" for path in shown]
    if extra > 0:
        file_lines.append(f"  - ... and {extra} more visual UI file(s)")
    files_block = "\n".join(file_lines)
    return (
        "UI PR screenshot check failed / UI 变更 PR 对比截图检查未通过\n\n"
        "Detected visual UI changes in this pull request:\n"
        f"{files_block}\n\n"
        "PR 正文缺少外部托管的 HTTPS 对比截图，也未声明纯逻辑豁免（不接受相对路径或本地 /tmp 路径，"
        "请勿将截图二进制文件提交进仓库）。请任选以下一种方式修复：\n\n"
        "1. 补充双主题 Before / After 外部托管对比截图（推荐：用无头 Chromium 截深浅双主题图，"
        "上传至公开或私有 GitHub Gist 后在 PR 正文内嵌 `https://gist.githubusercontent.com/.../raw/...`）：\n"
        "   | 主题 | Before | After |\n"
        "   | --- | --- | --- |\n"
        "   | 深色 | ![深色修改前](https://gist.githubusercontent.com/<user>/<id>/raw/<rev>/before-dark.png) | "
        "![深色修改后](https://gist.githubusercontent.com/<user>/<id>/raw/<rev>/after-dark.png) |\n"
        "   | 浅色 | ![浅色修改前](https://gist.githubusercontent.com/<user>/<id>/raw/<rev>/before-light.png) | "
        "![浅色修改后](https://gist.githubusercontent.com/<user>/<id>/raw/<rev>/after-light.png) |\n\n"
        "2. 若确属无视觉变化的纯逻辑重构（仅触及 .tsx），请在 PR 正文单行注明非空豁免理由：\n"
        "   UI-Screenshot: exempt (<具体原因 / specific reason>)\n\n"
        "提示 / Note: 编辑 PR 正文保存后，在 GitHub Actions 页面点击 Re-run failed jobs 即可实时拉取最新正文、"
        "仅重跑本项检查并在十几秒内转绿，无需重新触发全量构建或推送空提交。\n"
        "Guidance: see ui/AGENTS.md (rule 4) and .github/PULL_REQUEST_TEMPLATE.md."
    )


def changed_rows_from_git(base_ref: str = "HEAD^1", head_ref: str = "HEAD") -> list[dict[str, str]]:
    """Return renamed-aware git diff rows between `base_ref` and `head_ref`."""
    diff = subprocess.run(
        ["git", "diff", "--find-renames", "--name-status", "-z", base_ref, head_ref, "--"],
        capture_output=True,
        check=False,
    )
    if diff.returncode != 0:
        detail = diff.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"git diff {base_ref}..{head_ref} failed: {detail}")
    return git_diff_rows(diff.stdout)


@dataclass(frozen=True)
class PullRequestEventInfo:
    """Parsed pull-request metadata from a GitHub Actions event payload."""

    is_pull_request: bool
    body: str = ""
    number: int | None = None
    repository: str | None = None


def read_pr_event_info(event_path: Path) -> PullRequestEventInfo:
    """Read pull-request metadata from a GitHub Actions event payload JSON file."""
    payload = json.loads(event_path.read_text(encoding="utf-8"))
    pull_request = payload.get("pull_request")
    if not isinstance(pull_request, dict):
        return PullRequestEventInfo(is_pull_request=False)
    body = pull_request.get("body")
    number = pull_request.get("number")
    repo_obj = payload.get("repository")
    repository = repo_obj.get("full_name") if isinstance(repo_obj, dict) else None
    return PullRequestEventInfo(
        is_pull_request=True,
        body=body if isinstance(body, str) else "",
        number=number if isinstance(number, int) and not isinstance(number, bool) else None,
        repository=repository if isinstance(repository, str) and "/" in repository else None,
    )


def read_pr_body_from_event(event_path: Path) -> tuple[bool, str]:
    """Read `(is_pull_request, pr_body)` from a GitHub Actions event payload JSON file."""
    info = read_pr_event_info(event_path)
    return info.is_pull_request, info.body


def fetch_live_pr_body(
    repository: str,
    pr_number: int,
    token: str,
    *,
    api_url: str = "https://api.github.com",
    timeout: int = 15,
) -> str:
    """Fetch the current PR description via the GitHub REST API so failed-job reruns see edits."""
    base = api_url.rstrip("/")
    parsed = urlsplit(base)
    if parsed.scheme.lower() != "https" or not parsed.netloc:
        raise ValueError(f"Unsupported GitHub API URL: {api_url!r}")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
        raise ValueError(f"Invalid GitHub repository slug: {repository!r}")
    if pr_number <= 0:
        raise ValueError(f"Invalid pull request number: {pr_number!r}")

    url = f"{base}/repos/{repository}/pulls/{pr_number}"
    req = urllib_request.Request(
        url,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "autra-ci-ui-screenshots",
        },
        method="GET",
    )
    with urllib_request.urlopen(req, timeout=timeout) as response:
        payload = json.loads(response.read().decode("utf-8"))
    if not isinstance(payload, dict):
        raise TypeError("Unexpected GitHub pull request API payload")
    body = payload.get("body")
    return body if isinstance(body, str) else ""


def _write_step_summary(result: ScreenshotCheckResult) -> None:
    destination = os.environ.get("GITHUB_STEP_SUMMARY")
    if not destination:
        return
    with Path(destination).open("a", encoding="utf-8") as output:
        output.write("### UI PR screenshot check\n\n")
        if result.status == "not_applicable":
            output.write("No visual UI files changed; screenshot evidence not required.\n\n")
        elif result.status == "screenshots_present":
            output.write(
                f"Passed: found {len(result.image_urls)} external HTTPS screenshot image(s) "
                f"for {len(result.visual_paths)} visual UI file(s).\n\n"
            )
        elif result.status == "exempt":
            output.write(
                f"Passed via non-visual exemption: `{html.escape(result.exemption_reason or '')}`\n\n"
            )
        else:
            output.write("Failed: visual UI changes require external HTTPS Before / After screenshots ")
            output.write("or a non-empty `UI-Screenshot: exempt (<reason>)` line in the PR body.\n\n")
            output.writelines(f"- `{html.escape(path)}`\n" for path in result.visual_paths[:10])
            if len(result.visual_paths) > 10:
                output.write(f"- ... and {len(result.visual_paths) - 10} more\n")
            output.write("\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--event-path",
        type=Path,
        default=Path(os.environ["GITHUB_EVENT_PATH"]) if os.environ.get("GITHUB_EVENT_PATH") else None,
        help="Path to the GitHub Actions event payload JSON file.",
    )
    parser.add_argument(
        "--body",
        help="Explicit PR body text (overrides --event-path when provided).",
    )
    parser.add_argument(
        "--file",
        dest="files",
        action="append",
        help="Explicit changed file path (repeatable; overrides git diff when provided).",
    )
    parser.add_argument("--base-ref", default="HEAD^1", help="Git base ref for PR diff.")
    parser.add_argument("--head-ref", default="HEAD", help="Git head ref for PR diff.")
    args = parser.parse_args(argv)

    if args.body is not None:
        is_pr = True
        pr_body = args.body
    elif args.event_path is not None:
        event_info = read_pr_event_info(args.event_path)
        is_pr = event_info.is_pull_request
        pr_body = event_info.body
        if is_pr:
            token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
            repository = os.environ.get("GITHUB_REPOSITORY") or event_info.repository
            api_url = os.environ.get("GITHUB_API_URL") or "https://api.github.com"
            if token and repository and event_info.number is not None:
                try:
                    pr_body = fetch_live_pr_body(
                        repository,
                        event_info.number,
                        token,
                        api_url=api_url,
                    )
                except (
                    urllib_error.URLError,
                    OSError,
                    TypeError,
                    ValueError,
                    json.JSONDecodeError,
                ) as exc:
                    print(
                        f"Warning: could not fetch live PR #{event_info.number} body from GitHub API "
                        f"({exc}); falling back to event payload snapshot.",
                        file=sys.stderr,
                    )
    else:
        print("UI PR screenshot check skipped: no pull request event payload provided.")
        return 0

    if not is_pr:
        print("UI PR screenshot check skipped: event is not a pull request.")
        return 0

    rows: Iterable[dict[str, Any] | str]
    if args.files is not None:
        rows = args.files
    else:
        rows = changed_rows_from_git(args.base_ref, args.head_ref)

    result = evaluate_pr_screenshots(rows, pr_body)
    _write_step_summary(result)

    if result.passed:
        if result.status == "not_applicable":
            print("UI PR screenshot check passed: no visual UI files changed.")
        elif result.status == "screenshots_present":
            print(
                f"UI PR screenshot check passed: found {len(result.image_urls)} "
                f"external HTTPS image(s) for {len(result.visual_paths)} visual UI file(s)."
            )
        else:
            print(f"UI PR screenshot check passed via exemption: {result.exemption_reason}")
        return 0

    print(format_failure_message(result), file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
