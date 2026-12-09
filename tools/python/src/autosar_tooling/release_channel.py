"""Immutable versioned nightly release planning, OTA feed syncing, and retention pruning.

This module uses only the Python standard library so it can be executed directly
with ``python3`` inside ``.github/workflows/release.yml`` without installing
third-party packages, while remaining directly importable for unit tests.
"""

from __future__ import annotations

import argparse
import datetime
import importlib.util
import json
import re
import subprocess
import sys
import tempfile
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any

try:
    from autosar_tooling import release_updater as _release_updater
except ImportError:
    _updater_spec = importlib.util.spec_from_file_location(
        "release_updater",
        Path(__file__).with_name("release_updater.py"),
    )
    if _updater_spec is None or _updater_spec.loader is None:
        raise ImportError("Unable to load sibling release_updater module") from None
    _release_updater = importlib.util.module_from_spec(_updater_spec)
    _updater_spec.loader.exec_module(_release_updater)

UPDATER_MANIFEST_NAME = _release_updater.UPDATER_MANIFEST_NAME
REPO_PATTERN = _release_updater.REPO_PATTERN
RELEASE_ID_PATTERN = _release_updater.RELEASE_ID_PATTERN
CommandRunner = Callable[..., subprocess.CompletedProcess[str]]

NIGHTLY_FEED_TAG = "nightly"
NIGHTLY_FEED_NAME = "Autra Nightly Update Feed"
NIGHTLY_FEED_BODY = (
    "This pre-release serves solely as the OTA update metadata feed (`latest.json`) "
    "for Autra desktop clients on the `nightly` channel.\n\n"
    "- Do not delete this release or its `nightly` tag; installed clients check "
    "`releases/download/nightly/latest.json` for updates.\n"
    "- Do not download installers from this entry. Download versioned nightly "
    "installers and view changelogs from the immutable `Autra Nightly <version>` "
    "releases listed above."
)
DEFAULT_NIGHTLY_RETENTION = 15

IMMUTABLE_NIGHTLY_TAG_RE = re.compile(r"^v\d+\.\d+\.\d+-nightly\.\d{8}\.\d+$")
STABLE_BASE_VERSION_RE = re.compile(r"^(\d+)\.(\d+)\.(\d+)(?:$|[+-])")
STABLE_TAG_RE = re.compile(r"^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$")
COMMIT_SHA_RE = re.compile(r"^[0-9a-fA-F]{40}$")
RUN_NUMBER_RE = re.compile(r"^\d+$")
OUTPUT_KEY_RE = re.compile(r"^[A-Za-z0-9_-]+$")
_EPOCH_MIN = datetime.datetime.min.replace(tzinfo=datetime.UTC)


def _validate_repo(repo: str) -> None:
    if not isinstance(repo, str) or not REPO_PATTERN.fullmatch(repo):
        raise ValueError(f"Invalid GitHub repository identifier: {repo!r}")


def _validate_release_id(release_id: str | int) -> str:
    value = str(release_id)
    if not RELEASE_ID_PATTERN.fullmatch(value):
        raise ValueError(f"Invalid GitHub release ID: {release_id!r}")
    return value


def _validate_commit_sha(commit_sha: str) -> str:
    if not isinstance(commit_sha, str) or not COMMIT_SHA_RE.fullmatch(commit_sha.strip()):
        raise ValueError(f"Invalid 40-character Git commit SHA: {commit_sha!r}")
    return commit_sha.strip().lower()


def is_immutable_nightly_tag(tag: Any) -> bool:
    """Return True only for immutable versioned nightly tags ``vX.Y.Z-nightly.YYYYMMDD.N``."""
    return isinstance(tag, str) and IMMUTABLE_NIGHTLY_TAG_RE.fullmatch(tag) is not None


def is_stable_release_tag(tag: Any) -> bool:
    """Return True for stable ``v*`` tags, strictly excluding ``nightly`` and ``v*-nightly.*``."""
    if not isinstance(tag, str) or tag == NIGHTLY_FEED_TAG:
        return False
    if is_immutable_nightly_tag(tag) or "-nightly." in tag:
        return False
    return STABLE_TAG_RE.fullmatch(tag) is not None


def build_nightly_version(
    base_version: str,
    run_number: str | int,
    *,
    now: datetime.datetime | None = None,
) -> tuple[str, str]:
    """Compute ``(version, tag)`` for an immutable nightly build from ``tauri.conf.json`` version."""
    if not isinstance(base_version, str):
        raise TypeError(f"Unsupported base version in tauri.conf.json: {base_version!r}")
    match = STABLE_BASE_VERSION_RE.match(base_version.strip())
    if match is None:
        raise ValueError(f"Unsupported base version in tauri.conf.json: {base_version!r}")

    if isinstance(run_number, bool):
        raise TypeError(f"Invalid run number: {run_number!r}")
    run_number_str = str(run_number).strip()
    if not RUN_NUMBER_RE.fullmatch(run_number_str):
        raise ValueError(f"Invalid run number: {run_number!r}")

    timestamp = now if now is not None else datetime.datetime.now(datetime.UTC)
    if timestamp.tzinfo is None:
        timestamp = timestamp.replace(tzinfo=datetime.UTC)
    else:
        timestamp = timestamp.astimezone(datetime.UTC)

    major, minor, patch = (int(group) for group in match.groups())
    stamp = timestamp.strftime("%Y%m%d")
    version = f"{major}.{minor}.{patch + 1}-nightly.{stamp}.{run_number_str}"
    tag = f"v{version}"
    if not is_immutable_nightly_tag(tag):
        raise ValueError(f"Generated nightly tag failed validation: {tag!r}")
    return version, tag


def flatten_pages(payload: Any, *, label: str = "GitHub API response") -> list[dict[str, Any]]:
    """Flatten JSON from either a single list or ``gh api --paginate --slurp`` pages."""
    if not isinstance(payload, list):
        raise TypeError(f"Expected {label} JSON to be a list")
    items: list[dict[str, Any]] = []
    for entry in payload:
        if isinstance(entry, list):
            for nested in entry:
                if not isinstance(nested, dict):
                    raise TypeError(f"Expected each {label} entry to be a JSON object")
                items.append(nested)
        elif isinstance(entry, dict):
            items.append(entry)
        else:
            raise TypeError(f"Expected each {label} entry to be a JSON object")
    return items


def _parse_iso_timestamp(value: Any) -> datetime.datetime:
    if not isinstance(value, str) or not value.strip():
        return _EPOCH_MIN
    normalized = value.strip()
    if normalized.endswith("Z"):
        normalized = normalized[:-1] + "+00:00"
    try:
        parsed = datetime.datetime.fromisoformat(normalized)
    except ValueError:
        return _EPOCH_MIN
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=datetime.UTC)
    return parsed.astimezone(datetime.UTC)


def release_sort_key(release: Mapping[str, Any]) -> tuple[datetime.datetime, int, str]:
    """Deterministic sort key ordering releases by published timestamp, numeric ID, then tag."""
    timestamp = _parse_iso_timestamp(release.get("published_at") or release.get("created_at"))
    raw_id = release.get("id")
    release_id = int(raw_id) if isinstance(raw_id, int) and not isinstance(raw_id, bool) else 0
    tag_name = str(release.get("tag_name") or "")
    return (timestamp, release_id, tag_name)


def list_published_immutable_nightlies(
    releases: Sequence[Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """Return published immutable ``v*-nightly.*`` pre-releases newest-first."""
    matched: list[dict[str, Any]] = []
    for release in releases:
        if not isinstance(release, Mapping):
            continue
        if bool(release.get("draft", False)):
            continue
        if not bool(release.get("prerelease", False)):
            continue
        if not is_immutable_nightly_tag(release.get("tag_name")):
            continue
        matched.append(dict(release))
    matched.sort(key=release_sort_key, reverse=True)
    return matched


def list_published_stable_releases(
    releases: Sequence[Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """Return published stable ``v*`` releases newest-first, excluding nightly and pre-releases."""
    matched: list[dict[str, Any]] = []
    for release in releases:
        if not isinstance(release, Mapping):
            continue
        if bool(release.get("draft", False)):
            continue
        if bool(release.get("prerelease", False)):
            continue
        if not is_stable_release_tag(release.get("tag_name")):
            continue
        matched.append(dict(release))
    matched.sort(key=release_sort_key, reverse=True)
    return matched


def select_previous_tag(releases: Sequence[Mapping[str, Any]]) -> str | None:
    """Choose the incremental changelog baseline tag for the next nightly release.

    Prefers the most recent published immutable ``v*-nightly.*`` pre-release,
    falling back to the most recent published ``v*`` stable release. Never
    selects a draft release or the fixed ``nightly`` OTA feed pointer tag.
    """
    nightlies = list_published_immutable_nightlies(releases)
    if nightlies:
        return str(nightlies[0]["tag_name"])
    stables = list_published_stable_releases(releases)
    if stables:
        return str(stables[0]["tag_name"])
    return None


def select_nightlies_to_prune(
    releases: Sequence[Mapping[str, Any]],
    *,
    keep: int = DEFAULT_NIGHTLY_RETENTION,
    protect_tag: str | None = None,
) -> list[dict[str, Any]]:
    """Return published immutable nightly releases beyond the newest ``keep`` entries."""
    if isinstance(keep, bool) or not isinstance(keep, int) or keep < 1:
        raise ValueError(f"Retention keep count must be an integer >= 1, got {keep!r}")
    if protect_tag is not None and protect_tag != "" and not is_immutable_nightly_tag(protect_tag):
        raise ValueError(f"Protected tag must be an immutable nightly tag, got {protect_tag!r}")

    published = list_published_immutable_nightlies(releases)
    if len(published) <= keep:
        return []

    kept = list(published[:keep])
    prunable = list(published[keep:])
    if protect_tag:
        protected_index = next(
            (idx for idx, rel in enumerate(prunable) if rel.get("tag_name") == protect_tag),
            None,
        )
        if protected_index is not None:
            protected = prunable.pop(protected_index)
            demoted = kept.pop()
            kept.append(protected)
            prunable.insert(0, demoted)
    return prunable


def format_nightly_release_body(
    *,
    version: str,
    commit_sha: str,
    generated_notes: str = "",
    previous_tag: str = "",
) -> str:
    """Format the immutable nightly release body with version/SHA header and incremental notes."""
    sha = _validate_commit_sha(commit_sha)
    short_sha = sha[:7]
    if previous_tag:
        header = (
            f"Automated nightly build from `{short_sha}` (`{version}`), "
            f"compared against `{previous_tag}`."
        )
    else:
        header = f"Automated nightly build from `{short_sha}` (`{version}`)."
    notes = generated_notes.strip()
    if notes:
        return f"{header}\n\n{notes}"
    return header


def plan_release(
    *,
    event: str,
    ref_name: str,
    input_channel: str,
    run_number: str | int,
    base_version: str,
    commit_sha: str,
    releases: Sequence[Mapping[str, Any]] = (),
    latest_nightly_commit_sha: str | None = None,
    now: datetime.datetime | None = None,
) -> dict[str, str]:
    """Determine channel, tag, version, release name, skip flag, and previous changelog tag."""
    sha = _validate_commit_sha(commit_sha)
    short_sha = sha[:7]
    normalized_input_channel = (input_channel or "").strip()

    if event == "push":
        if not is_stable_release_tag(ref_name):
            raise ValueError(
                f"Push tag {ref_name!r} is not a valid stable release tag "
                "(nightly tags must not trigger stable releases)"
            )
        tag = ref_name
        version = ref_name.removeprefix("v")
        return {
            "should_release": "true",
            "channel": "stable",
            "tag": tag,
            "version": version,
            "commit_sha": sha,
            "short_sha": short_sha,
            "release_name": f"Autra {tag}",
            "prerelease": "false",
            "previous_tag": "",
        }

    if event == "workflow_dispatch" and normalized_input_channel == "stable":
        version = base_version.strip()
        tag = f"v{version}"
        if not is_stable_release_tag(tag):
            raise ValueError(f"Base version {base_version!r} does not form a valid stable tag")
        return {
            "should_release": "true",
            "channel": "stable",
            "tag": tag,
            "version": version,
            "commit_sha": sha,
            "short_sha": short_sha,
            "release_name": f"Autra {tag}",
            "prerelease": "false",
            "previous_tag": "",
        }

    if event == "schedule" or (
        event == "workflow_dispatch" and normalized_input_channel in ("", "nightly")
    ):
        version, tag = build_nightly_version(base_version, run_number, now=now)
        previous_tag = select_previous_tag(releases) or ""
        should_release = True
        if event == "schedule" and latest_nightly_commit_sha is not None:
            latest_sha = _validate_commit_sha(latest_nightly_commit_sha)
            if latest_sha == sha:
                should_release = False
        return {
            "should_release": "true" if should_release else "false",
            "channel": "nightly",
            "tag": tag,
            "version": version,
            "commit_sha": sha,
            "short_sha": short_sha,
            "release_name": f"Autra Nightly {version} ({short_sha})",
            "prerelease": "true",
            "previous_tag": previous_tag,
        }

    raise ValueError(
        f"Unsupported release trigger: event={event!r}, input_channel={input_channel!r}"
    )


def write_github_outputs(output_path: Path, values: Mapping[str, str]) -> None:
    """Append single-line ``key=value`` pairs to ``GITHUB_OUTPUT``."""
    lines: list[str] = []
    for key, value in values.items():
        if not OUTPUT_KEY_RE.fullmatch(key):
            raise ValueError(f"Invalid GitHub output key: {key!r}")
        if not isinstance(value, str) or "\n" in value or "\r" in value:
            raise ValueError(f"GitHub output {key!r} must be a single-line string")
        lines.append(f"{key}={value}\n")
    with output_path.open("a", encoding="utf-8") as handle:
        handle.writelines(lines)


def _is_not_found_error(error: subprocess.CalledProcessError) -> bool:
    combined = f"{error.stdout or ''}\n{error.stderr or ''}".lower()
    return (
        "http 404" in combined
        or "404 not found" in combined
        or "reference does not exist" in combined
    )


def fetch_releases(
    repo: str,
    *,
    runner: CommandRunner = subprocess.run,
) -> list[dict[str, Any]]:
    """Fetch all GitHub Releases (including drafts and pre-releases) via ``gh api``."""
    _validate_repo(repo)
    completed = runner(
        ["gh", "api", "--paginate", "--slurp", f"repos/{repo}/releases?per_page=100"],
        capture_output=True,
        text=True,
        check=True,
    )
    return flatten_pages(json.loads(completed.stdout), label="GitHub releases")


def resolve_release_commit_sha(
    repo: str,
    release: Mapping[str, Any],
    *,
    runner: CommandRunner = subprocess.run,
) -> str | None:
    """Resolve the 40-char commit SHA referenced by a published GitHub Release."""
    _validate_repo(repo)
    tag = release.get("tag_name")
    if isinstance(tag, str) and tag and not any(ch.isspace() for ch in tag):
        completed = runner(
            ["gh", "api", f"repos/{repo}/commits/{tag}", "--jq", ".sha"],
            capture_output=True,
            text=True,
            check=False,
        )
        if completed.returncode == 0:
            candidate = (completed.stdout or "").strip()
            if COMMIT_SHA_RE.fullmatch(candidate):
                return candidate.lower()

    target = release.get("target_commitish")
    if isinstance(target, str) and COMMIT_SHA_RE.fullmatch(target.strip()):
        return target.strip().lower()
    return None


def generate_release_notes(
    repo: str,
    *,
    tag: str,
    commit_sha: str,
    previous_tag: str | None = None,
    runner: CommandRunner = subprocess.run,
) -> str:
    """Generate incremental GitHub release notes relative to ``previous_tag``."""
    _validate_repo(repo)
    _release_updater._validate_repo_and_tag(repo, tag)
    sha = _validate_commit_sha(commit_sha)
    payload: dict[str, str] = {
        "tag_name": tag,
        "target_commitish": sha,
    }
    if previous_tag:
        if previous_tag == NIGHTLY_FEED_TAG:
            raise ValueError(
                f"previous_tag_name must never be the {NIGHTLY_FEED_TAG!r} OTA pointer tag"
            )
        _release_updater._validate_repo_and_tag(repo, previous_tag)
        payload["previous_tag_name"] = previous_tag

    completed = runner(
        ["gh", "api", "--method", "POST", f"repos/{repo}/releases/generate-notes", "--input", "-"],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        check=True,
    )
    data = json.loads(completed.stdout)
    body = data.get("body")
    return body if isinstance(body, str) else ""


def create_draft_release(
    repo: str,
    *,
    channel: str,
    tag: str,
    version: str,
    commit_sha: str,
    release_name: str,
    prerelease: bool,
    previous_tag: str = "",
    runner: CommandRunner = subprocess.run,
) -> str:
    """Create a Draft GitHub Release without touching any existing release or tag."""
    _validate_repo(repo)
    sha = _validate_commit_sha(commit_sha)
    if channel == "nightly":
        if not is_immutable_nightly_tag(tag):
            raise ValueError(f"Nightly release must use an immutable versioned tag, got {tag!r}")
        if not prerelease:
            raise ValueError("Nightly release must be marked as prerelease=True")
        if previous_tag == NIGHTLY_FEED_TAG:
            raise ValueError(
                f"Nightly previous_tag must never be the {NIGHTLY_FEED_TAG!r} OTA pointer tag"
            )
        notes = generate_release_notes(
            repo,
            tag=tag,
            commit_sha=sha,
            previous_tag=previous_tag or None,
            runner=runner,
        )
        body = format_nightly_release_body(
            version=version,
            commit_sha=sha,
            generated_notes=notes,
            previous_tag=previous_tag,
        )
        generate_notes_flag = False
    elif channel == "stable":
        if not is_stable_release_tag(tag):
            raise ValueError(f"Stable release must use a stable v* tag, got {tag!r}")
        if prerelease:
            raise ValueError("Stable release must be marked as prerelease=False")
        body = f"Release `{version}` built from `{sha[:12]}`."
        generate_notes_flag = True
    else:
        raise ValueError(f"Unsupported release channel: {channel!r}")

    payload = {
        "tag_name": tag,
        "target_commitish": sha,
        "name": release_name,
        "body": body,
        "draft": True,
        "prerelease": prerelease,
        "generate_release_notes": generate_notes_flag,
    }
    completed = runner(
        ["gh", "api", "--method", "POST", f"repos/{repo}/releases", "--input", "-"],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        check=True,
    )
    created = json.loads(completed.stdout)
    return _validate_release_id(created["id"])


def publish_draft_release(
    repo: str,
    *,
    release_id: str,
    channel: str,
    runner: CommandRunner = subprocess.run,
) -> None:
    """Publish a prepared Draft GitHub Release after all platform builds succeed."""
    _validate_repo(repo)
    rel_id = _validate_release_id(release_id)
    if channel not in ("nightly", "stable"):
        raise ValueError(f"Unsupported release channel: {channel!r}")

    payload = {
        "draft": False,
        "make_latest": "true" if channel == "stable" else "false",
    }
    runner(
        ["gh", "api", "--method", "PATCH", f"repos/{repo}/releases/{rel_id}", "--input", "-"],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        check=True,
    )


def ensure_nightly_feed_release(
    repo: str,
    *,
    commit_sha: str,
    runner: CommandRunner = subprocess.run,
) -> dict[str, Any]:
    """Ensure the fixed ``nightly`` OTA feed pre-release exists without deleting or re-tagging it."""
    _validate_repo(repo)
    sha = _validate_commit_sha(commit_sha)
    releases = fetch_releases(repo, runner=runner)
    feed_matches = [rel for rel in releases if rel.get("tag_name") == NIGHTLY_FEED_TAG]
    existing = next((rel for rel in feed_matches if not bool(rel.get("draft", False))), None)
    if existing is None and feed_matches:
        existing = feed_matches[0]

    if existing is not None:
        feed_id = _validate_release_id(existing["id"])
        needs_update = (
            existing.get("name") != NIGHTLY_FEED_NAME
            or (existing.get("body") or "") != NIGHTLY_FEED_BODY
            or bool(existing.get("draft", False))
            or not bool(existing.get("prerelease", False))
        )
        if not needs_update:
            return existing
        patch_payload = {
            "name": NIGHTLY_FEED_NAME,
            "body": NIGHTLY_FEED_BODY,
            "draft": False,
            "prerelease": True,
            "make_latest": "false",
        }
        completed = runner(
            ["gh", "api", "--method", "PATCH", f"repos/{repo}/releases/{feed_id}", "--input", "-"],
            input=json.dumps(patch_payload),
            capture_output=True,
            text=True,
            check=True,
        )
        return json.loads(completed.stdout)

    create_payload = {
        "tag_name": NIGHTLY_FEED_TAG,
        "target_commitish": sha,
        "name": NIGHTLY_FEED_NAME,
        "body": NIGHTLY_FEED_BODY,
        "draft": False,
        "prerelease": True,
        "make_latest": "false",
        "generate_release_notes": False,
    }
    completed = runner(
        ["gh", "api", "--method", "POST", f"repos/{repo}/releases", "--input", "-"],
        input=json.dumps(create_payload),
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(completed.stdout)


def delete_release_asset(
    repo: str,
    asset_id: int | str,
    *,
    runner: CommandRunner = subprocess.run,
) -> bool:
    """Delete a GitHub Release asset by ID, skipping idempotently on HTTP 404."""
    _validate_repo(repo)
    aid = _validate_release_id(asset_id)
    try:
        runner(
            ["gh", "api", "--method", "DELETE", f"repos/{repo}/releases/assets/{aid}"],
            capture_output=True,
            text=True,
            check=True,
        )
        return True
    except subprocess.CalledProcessError as error:
        if _is_not_found_error(error):
            return False
        raise


def sync_nightly_update_feed(
    repo: str,
    *,
    source_release_id: str,
    source_tag: str,
    commit_sha: str,
    runner: CommandRunner = subprocess.run,
) -> bool:
    """Sync validated ``latest.json`` from an immutable nightly release to the ``nightly`` feed.

    Uploads the validated ``latest.json`` before deleting any legacy non-manifest
    assets on ``nightly`` so clients never observe a broken manifest window during
    migration or on transient upload failure, then re-verifies that ``nightly``
    contains only ``latest.json`` with all URLs pointing strictly to ``source_tag``.
    """
    _validate_repo(repo)
    src_id = _validate_release_id(source_release_id)
    sha = _validate_commit_sha(commit_sha)
    if not is_immutable_nightly_tag(source_tag):
        raise ValueError(
            f"Nightly update feed source tag must be an immutable nightly tag, got {source_tag!r}"
        )

    source_assets = _release_updater.fetch_release_assets(repo, src_id, runner=runner)
    source_manifest_asset = next(
        (asset for asset in source_assets if asset.get("name") == UPDATER_MANIFEST_NAME),
        None,
    )
    if source_manifest_asset is None:
        print(
            f"No {UPDATER_MANIFEST_NAME} asset found on immutable nightly release {src_id} "
            f"(tag {source_tag}); skipping {NIGHTLY_FEED_TAG!r} OTA feed update "
            "(expected for unsigned builds)."
        )
        return False

    source_manifest_id = source_manifest_asset.get("id")
    if source_manifest_id is None:
        raise ValueError(
            f"Source release {src_id} {UPDATER_MANIFEST_NAME} asset is missing an 'id' field"
        )

    raw_manifest = _release_updater.download_release_asset(
        repo, source_manifest_id, runner=runner
    )
    validated_manifest = _release_updater.validate_updater_manifest(
        json.loads(raw_manifest),
        repo=repo,
        tag=source_tag,
    )

    feed_release = ensure_nightly_feed_release(repo, commit_sha=sha, runner=runner)
    feed_id = _validate_release_id(feed_release["id"])

    with tempfile.TemporaryDirectory(prefix="autra-nightly-feed-") as temp_dir:
        manifest_path = Path(temp_dir) / UPDATER_MANIFEST_NAME
        manifest_path.write_text(
            json.dumps(validated_manifest, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        _release_updater.upload_release_asset(repo, NIGHTLY_FEED_TAG, manifest_path, runner=runner)

    feed_assets = _release_updater.fetch_release_assets(repo, feed_id, runner=runner)
    removed_assets: list[str] = []
    for asset in feed_assets:
        name = str(asset.get("name") or "")
        if name == UPDATER_MANIFEST_NAME:
            continue
        asset_id = asset.get("id")
        if asset_id is None:
            raise ValueError(f"Feed release {feed_id} asset {name!r} is missing an 'id' field")
        if delete_release_asset(repo, asset_id, runner=runner):
            removed_assets.append(name)

    verified_assets = _release_updater.fetch_release_assets(repo, feed_id, runner=runner)
    verified_names = [str(asset.get("name") or "") for asset in verified_assets]
    if verified_names != [UPDATER_MANIFEST_NAME]:
        raise ValueError(
            f"{NIGHTLY_FEED_TAG!r} OTA feed release must contain only [{UPDATER_MANIFEST_NAME!r}], "
            f"found {verified_names!r}"
        )

    verified_manifest_id = verified_assets[0].get("id")
    if verified_manifest_id is None:
        raise ValueError(
            f"Feed release {feed_id} {UPDATER_MANIFEST_NAME} asset is missing an 'id' field"
        )
    uploaded_raw = _release_updater.download_release_asset(
        repo, verified_manifest_id, runner=runner
    )
    uploaded_manifest = _release_updater.validate_updater_manifest(
        json.loads(uploaded_raw),
        repo=repo,
        tag=source_tag,
    )
    if uploaded_manifest != validated_manifest:
        raise ValueError(
            f"Uploaded {NIGHTLY_FEED_TAG!r} {UPDATER_MANIFEST_NAME} does not match "
            f"the validated manifest from {source_tag}"
        )

    if removed_assets:
        print(
            f"Cleaned {len(removed_assets)} legacy asset(s) from {NIGHTLY_FEED_TAG!r} feed: "
            + ", ".join(removed_assets)
        )
    print(
        f"Synced and verified {NIGHTLY_FEED_TAG!r} OTA feed {UPDATER_MANIFEST_NAME} "
        f"-> {repo}@{source_tag}."
    )
    return True


def prune_old_nightly_releases(
    repo: str,
    *,
    keep: int = DEFAULT_NIGHTLY_RETENTION,
    protect_tag: str | None = None,
    runner: CommandRunner = subprocess.run,
) -> list[str]:
    """Delete published immutable nightly releases and remote Git tags beyond ``keep``."""
    _validate_repo(repo)
    releases = fetch_releases(repo, runner=runner)
    to_prune = select_nightlies_to_prune(releases, keep=keep, protect_tag=protect_tag)
    pruned_tags: list[str] = []

    for release in to_prune:
        tag = str(release["tag_name"])
        rel_id = _validate_release_id(release["id"])
        if not is_immutable_nightly_tag(tag):
            raise ValueError(f"Refusing to prune non-nightly tag: {tag!r}")

        try:
            runner(
                ["gh", "api", "--method", "DELETE", f"repos/{repo}/releases/{rel_id}"],
                capture_output=True,
                text=True,
                check=True,
            )
        except subprocess.CalledProcessError as error:
            if not _is_not_found_error(error):
                raise
            print(f"Release {rel_id} ({tag}) already absent; continuing.")

        try:
            runner(
                ["gh", "api", "--method", "DELETE", f"repos/{repo}/git/refs/tags/{tag}"],
                capture_output=True,
                text=True,
                check=True,
            )
        except subprocess.CalledProcessError as error:
            if not _is_not_found_error(error):
                raise
            print(f"Tag {tag} already absent; continuing.")

        pruned_tags.append(tag)
        print(f"Pruned old nightly release and tag: {tag}")

    if not pruned_tags:
        print(f"No old immutable nightly releases to prune (retention limit: {keep}).")
    return pruned_tags


def _read_head_commit_sha(*, runner: CommandRunner = subprocess.run) -> str:
    completed = runner(
        ["git", "rev-parse", "HEAD"],
        capture_output=True,
        text=True,
        check=True,
    )
    return _validate_commit_sha(completed.stdout.strip())


def _parse_bool_flag(raw: str) -> bool:
    normalized = raw.strip().lower()
    if normalized == "true":
        return True
    if normalized == "false":
        return False
    raise ValueError(f"Expected 'true' or 'false', got {raw!r}")


def _cmd_plan(args: argparse.Namespace) -> int:
    commit_sha = (
        _validate_commit_sha(args.commit_sha)
        if args.commit_sha
        else _read_head_commit_sha()
    )
    tauri_conf = json.loads(Path(args.tauri_conf).read_text(encoding="utf-8"))
    base_version = tauri_conf["version"]

    is_nightly = args.event == "schedule" or (
        args.event == "workflow_dispatch" and (args.input_channel or "").strip() in ("", "nightly")
    )
    releases: list[dict[str, Any]] = []
    latest_nightly_sha: str | None = None
    if is_nightly:
        releases = fetch_releases(args.repo)
        if args.event == "schedule":
            published_nightlies = list_published_immutable_nightlies(releases)
            if published_nightlies:
                latest_nightly_sha = resolve_release_commit_sha(args.repo, published_nightlies[0])

    plan = plan_release(
        event=args.event,
        ref_name=args.ref_name,
        input_channel=args.input_channel,
        run_number=args.run_number,
        base_version=base_version,
        commit_sha=commit_sha,
        releases=releases,
        latest_nightly_commit_sha=latest_nightly_sha,
    )
    if args.github_output:
        write_github_outputs(Path(args.github_output), plan)
    print(json.dumps(plan, indent=2))
    return 0


def _cmd_create_draft(args: argparse.Namespace) -> int:
    release_id = create_draft_release(
        args.repo,
        channel=args.channel,
        tag=args.tag,
        version=args.version,
        commit_sha=args.commit_sha,
        release_name=args.release_name,
        prerelease=_parse_bool_flag(args.prerelease),
        previous_tag=args.previous_tag or "",
    )
    if args.github_output:
        write_github_outputs(Path(args.github_output), {"release_id": release_id})
    print(f"Created draft release {release_id} for {args.repo}@{args.tag}.")
    return 0


def _cmd_publish_draft(args: argparse.Namespace) -> int:
    publish_draft_release(
        args.repo,
        release_id=args.release_id,
        channel=args.channel,
    )
    print(f"Published release {args.release_id} on channel {args.channel}.")
    return 0


def _cmd_sync_nightly_feed(args: argparse.Namespace) -> int:
    sync_nightly_update_feed(
        args.repo,
        source_release_id=args.source_release_id,
        source_tag=args.source_tag,
        commit_sha=args.commit_sha,
    )
    return 0


def _cmd_prune_nightlies(args: argparse.Namespace) -> int:
    prune_old_nightly_releases(
        args.repo,
        keep=args.keep,
        protect_tag=args.protect_tag or None,
    )
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Manage immutable versioned nightly releases, OTA feed pointer, and retention.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    plan_parser = subparsers.add_parser("plan", help="Plan release channel, version, tag, and skip")
    plan_parser.add_argument("--repo", required=True)
    plan_parser.add_argument("--event", required=True)
    plan_parser.add_argument("--ref-name", default="")
    plan_parser.add_argument("--input-channel", default="")
    plan_parser.add_argument("--run-number", required=True)
    plan_parser.add_argument("--tauri-conf", default="src-tauri/tauri.conf.json")
    plan_parser.add_argument("--commit-sha", default="")
    plan_parser.add_argument("--github-output", default="")
    plan_parser.set_defaults(handler=_cmd_plan)

    draft_parser = subparsers.add_parser("create-draft", help="Create a draft GitHub Release")
    draft_parser.add_argument("--repo", required=True)
    draft_parser.add_argument("--channel", required=True, choices=("nightly", "stable"))
    draft_parser.add_argument("--tag", required=True)
    draft_parser.add_argument("--version", required=True)
    draft_parser.add_argument("--commit-sha", required=True)
    draft_parser.add_argument("--release-name", required=True)
    draft_parser.add_argument("--prerelease", required=True)
    draft_parser.add_argument("--previous-tag", default="")
    draft_parser.add_argument("--github-output", default="")
    draft_parser.set_defaults(handler=_cmd_create_draft)

    publish_parser = subparsers.add_parser("publish-draft", help="Publish a draft GitHub Release")
    publish_parser.add_argument("--repo", required=True)
    publish_parser.add_argument("--release-id", required=True)
    publish_parser.add_argument("--channel", required=True, choices=("nightly", "stable"))
    publish_parser.set_defaults(handler=_cmd_publish_draft)

    feed_parser = subparsers.add_parser(
        "sync-nightly-feed",
        help="Sync validated latest.json from an immutable nightly release to the nightly feed",
    )
    feed_parser.add_argument("--repo", required=True)
    feed_parser.add_argument("--source-release-id", required=True)
    feed_parser.add_argument("--source-tag", required=True)
    feed_parser.add_argument("--commit-sha", required=True)
    feed_parser.set_defaults(handler=_cmd_sync_nightly_feed)

    prune_parser = subparsers.add_parser(
        "prune-nightlies",
        help="Prune old published immutable nightly releases and their remote tags",
    )
    prune_parser.add_argument("--repo", required=True)
    prune_parser.add_argument("--keep", type=int, default=DEFAULT_NIGHTLY_RETENTION)
    prune_parser.add_argument("--protect-tag", default="")
    prune_parser.set_defaults(handler=_cmd_prune_nightlies)

    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.handler(args))
    except subprocess.CalledProcessError as error:
        stderr = (error.stderr or "").strip()
        stdout = (error.stdout or "").strip()
        details = stderr or stdout or f"exit status {error.returncode}"
        print(f"Command {error.cmd!r} failed: {details}", file=sys.stderr)
        return 1
    except (TypeError, ValueError, KeyError, json.JSONDecodeError, OSError) as error:
        print(f"Release channel command {args.command!r} failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
