"""Normalize and validate Tauri updater latest.json URLs after publishing a GitHub Release.

This module uses only the Python standard library so it can be executed directly
with ``python3`` inside ``.github/workflows/release.yml`` without installing
third-party packages, while remaining directly importable for unit tests.
"""

from __future__ import annotations

import argparse
import copy
import json
import re
import subprocess
import sys
import tempfile
import urllib.parse
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any

UPDATER_MANIFEST_NAME = "latest.json"
REPO_PATTERN = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
RELEASE_ID_PATTERN = re.compile(r"^[0-9]+$")
CommandRunner = Callable[..., subprocess.CompletedProcess[str]]


def _validate_repo_and_tag(repo: str, tag: str) -> None:
    if not isinstance(repo, str) or not REPO_PATTERN.fullmatch(repo):
        raise ValueError(f"Invalid GitHub repository identifier: {repo!r}")
    if (
        not isinstance(tag, str)
        or not tag
        or tag.strip() != tag
        or any(ch.isspace() for ch in tag)
        or any(bad in tag for bad in ("/", "?", "#", ".."))
        or tag.lower().startswith("untagged-")
    ):
        raise ValueError(f"Invalid release tag: {tag!r}")


def flatten_assets(payload: Any) -> list[dict[str, Any]]:
    """Flatten asset JSON from either a single list or ``gh api --paginate --slurp`` pages."""
    if not isinstance(payload, list):
        raise TypeError("Expected GitHub release assets JSON to be a list")
    assets: list[dict[str, Any]] = []
    for item in payload:
        if isinstance(item, list):
            for nested in item:
                if not isinstance(nested, dict):
                    raise TypeError("Expected each release asset entry to be a JSON object")
                assets.append(nested)
        elif isinstance(item, dict):
            assets.append(item)
        else:
            raise TypeError("Expected each release asset entry to be a JSON object")
    return assets


def validate_public_asset_url(
    url: str,
    *,
    repo: str,
    tag: str,
    platform: str | None = None,
) -> str:
    """Assert that a rewritten updater download URL is a public release asset URL."""
    _validate_repo_and_tag(repo, tag)
    label = f"Platform {platform!r}: " if platform is not None else ""
    if not isinstance(url, str) or not url:
        raise ValueError(f"{label}asset URL must be a non-empty string")
    parsed = urllib.parse.urlsplit(url)
    hostname = (parsed.hostname or "").lower()
    if hostname == "api.github.com":
        raise ValueError(f"{label}asset URL must not reference api.github.com: {url!r}")
    if parsed.scheme != "https" or parsed.netloc != "github.com":
        raise ValueError(f"{label}asset URL must use https://github.com: {url!r}")
    if parsed.query or parsed.fragment or url.endswith(("?", "#")):
        raise ValueError(f"{label}asset URL must not contain query or fragment: {url!r}")
    if "/untagged-" in parsed.path.lower():
        raise ValueError(f"{label}asset URL must not reference a draft untagged release: {url!r}")
    expected_prefix = f"https://github.com/{repo}/releases/download/{tag}/"
    expected_path_prefix = f"/{repo}/releases/download/{tag}/"
    if not parsed.path.startswith(expected_path_prefix):
        raise ValueError(f"{label}asset URL must start with {expected_prefix!r}, got {url!r}")
    filename = parsed.path[len(expected_path_prefix) :]
    if not filename or "/" in filename or filename in (".", ".."):
        raise ValueError(f"{label}asset URL must end with a single asset filename: {url!r}")
    return url


def _build_asset_lookups(
    assets: Sequence[Mapping[str, Any]],
) -> tuple[dict[str, str], set[str], dict[str, str]]:
    by_api_url: dict[str, str] = {}
    by_public_url: set[str] = set()
    by_filename: dict[str, str] = {}

    for asset in assets:
        if not isinstance(asset, Mapping):
            continue
        name = asset.get("name")
        if name == UPDATER_MANIFEST_NAME:
            continue
        browser_url = asset.get("browser_download_url")
        if not isinstance(browser_url, str) or not browser_url:
            continue
        api_url = asset.get("url")
        if isinstance(api_url, str) and api_url:
            by_api_url[api_url] = browser_url
        by_public_url.add(browser_url)
        if isinstance(name, str) and name:
            by_filename.setdefault(name, browser_url)
        path_basename = urllib.parse.urlsplit(browser_url).path.rsplit("/", 1)[-1]
        if path_basename:
            by_filename.setdefault(path_basename, browser_url)
            decoded_basename = urllib.parse.unquote(path_basename)
            if decoded_basename:
                by_filename.setdefault(decoded_basename, browser_url)

    return by_api_url, by_public_url, by_filename


def _resolve_platform_url(
    raw_url: str,
    *,
    repo: str,
    by_api_url: Mapping[str, str],
    by_public_url: set[str],
    by_filename: Mapping[str, str],
) -> str | None:
    if raw_url in by_api_url:
        return by_api_url[raw_url]
    if raw_url in by_public_url:
        return raw_url

    parsed = urllib.parse.urlsplit(raw_url)
    download_prefix = f"/{repo}/releases/download/"
    if (
        parsed.scheme == "https"
        and parsed.netloc.lower() == "github.com"
        and parsed.path.startswith(download_prefix)
    ):
        segment = parsed.path.rsplit("/", 1)[-1]
        if segment in by_filename:
            return by_filename[segment]
        decoded = urllib.parse.unquote(segment)
        if decoded in by_filename:
            return by_filename[decoded]

    return None


def rewrite_updater_manifest(
    manifest: Mapping[str, Any],
    assets: Sequence[Mapping[str, Any]],
    *,
    repo: str,
    tag: str,
) -> dict[str, Any]:
    """Return a copy of ``latest.json`` with only ``platforms[*].url`` rewritten and validated."""
    _validate_repo_and_tag(repo, tag)
    if not isinstance(manifest, Mapping):
        raise TypeError("Updater manifest must be a JSON object")
    platforms = manifest.get("platforms")
    if not isinstance(platforms, Mapping) or not platforms:
        raise ValueError("Updater manifest must contain a non-empty 'platforms' object")

    by_api_url, by_public_url, by_filename = _build_asset_lookups(assets)
    rewritten: dict[str, Any] = copy.deepcopy(dict(manifest))
    rewritten_platforms = rewritten["platforms"]

    for platform, entry in rewritten_platforms.items():
        if not isinstance(entry, dict):
            raise TypeError(f"Platform {platform!r} entry must be a JSON object")
        raw_url = entry.get("url")
        if not isinstance(raw_url, str) or not raw_url:
            raise ValueError(f"Platform {platform!r} is missing a non-empty 'url' field")
        resolved = _resolve_platform_url(
            raw_url,
            repo=repo,
            by_api_url=by_api_url,
            by_public_url=by_public_url,
            by_filename=by_filename,
        )
        if resolved is None:
            raise ValueError(
                f"Platform {platform!r}: URL {raw_url!r} could not be mapped to any published asset in {repo}@{tag}"
            )
        entry["url"] = validate_public_asset_url(
            resolved,
            repo=repo,
            tag=tag,
            platform=str(platform),
        )

    return rewritten


def validate_updater_manifest(
    manifest: Mapping[str, Any],
    *,
    repo: str,
    tag: str,
) -> dict[str, Any]:
    """Validate that every platform URL in ``latest.json`` points strictly to ``repo@tag``."""
    _validate_repo_and_tag(repo, tag)
    if not isinstance(manifest, Mapping):
        raise TypeError("Updater manifest must be a JSON object")
    platforms = manifest.get("platforms")
    if not isinstance(platforms, Mapping) or not platforms:
        raise ValueError("Updater manifest must contain a non-empty 'platforms' object")

    for platform, entry in platforms.items():
        if not isinstance(entry, Mapping):
            raise TypeError(f"Platform {platform!r} entry must be a JSON object")
        url = entry.get("url")
        if not isinstance(url, str) or not url:
            raise ValueError(f"Platform {platform!r} is missing a non-empty 'url' field")
        validate_public_asset_url(
            url,
            repo=repo,
            tag=tag,
            platform=str(platform),
        )

    return copy.deepcopy(dict(manifest))


def fetch_release_assets(
    repo: str,
    release_id: str,
    *,
    runner: CommandRunner = subprocess.run,
) -> list[dict[str, Any]]:
    """Fetch all assets for a GitHub Release via ``gh api``."""
    _validate_repo_and_tag(repo, "placeholder")
    if not RELEASE_ID_PATTERN.fullmatch(release_id):
        raise ValueError(f"Invalid GitHub release ID: {release_id!r}")
    completed = runner(
        [
            "gh",
            "api",
            "--paginate",
            "--slurp",
            f"repos/{repo}/releases/{release_id}/assets?per_page=100",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return flatten_assets(json.loads(completed.stdout))


def download_release_asset(
    repo: str,
    asset_id: int | str,
    *,
    runner: CommandRunner = subprocess.run,
) -> str:
    """Download a GitHub Release asset directly via ``gh api`` octet-stream."""
    asset_id_str = str(asset_id)
    if not RELEASE_ID_PATTERN.fullmatch(asset_id_str):
        raise ValueError(f"Invalid GitHub release asset ID: {asset_id!r}")
    completed = runner(
        [
            "gh",
            "api",
            "-H",
            "Accept: application/octet-stream",
            f"repos/{repo}/releases/assets/{asset_id_str}",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return completed.stdout


def upload_release_asset(
    repo: str,
    tag: str,
    asset_path: Path,
    *,
    runner: CommandRunner = subprocess.run,
) -> None:
    """Overwrite a release asset on the published GitHub Release."""
    _validate_repo_and_tag(repo, tag)
    runner(
        ["gh", "release", "upload", tag, str(asset_path), "--repo", repo, "--clobber"],
        capture_output=True,
        text=True,
        check=True,
    )


def normalize_release_updater_manifest(
    *,
    repo: str,
    release_id: str,
    tag: str,
    runner: CommandRunner = subprocess.run,
) -> bool:
    """Download, rewrite, validate, and re-upload ``latest.json`` for a published release.

    Returns ``True`` if ``latest.json`` was found, validated, and uploaded; ``False``
    if the release has no ``latest.json`` asset (e.g. an unsigned build).
    """
    _validate_repo_and_tag(repo, tag)
    if not RELEASE_ID_PATTERN.fullmatch(release_id):
        raise ValueError(f"Invalid GitHub release ID: {release_id!r}")

    assets = fetch_release_assets(repo, release_id, runner=runner)
    latest_asset = next(
        (asset for asset in assets if asset.get("name") == UPDATER_MANIFEST_NAME),
        None,
    )
    if latest_asset is None:
        print(
            f"No {UPDATER_MANIFEST_NAME} asset found on release {release_id} (tag {tag}); "
            "skipping updater manifest normalization (expected for unsigned builds)."
        )
        return False

    latest_asset_id = latest_asset.get("id")
    if latest_asset_id is None:
        raise ValueError(
            f"Release {release_id} {UPDATER_MANIFEST_NAME} asset is missing an 'id' field"
        )

    raw_manifest = download_release_asset(repo, latest_asset_id, runner=runner)
    original = json.loads(raw_manifest)
    rewritten = rewrite_updater_manifest(original, assets, repo=repo, tag=tag)

    # tauri-action's releaseId path can leave notes empty even when the draft
    # has a changelog. This runs before the versioned asset is copied to nightly.
    notes = rewritten.get("notes")
    if not isinstance(notes, str) or not notes.strip():
        release = runner(
            ["gh", "api", f"repos/{repo}/releases/{release_id}"],
            capture_output=True,
            text=True,
            check=True,
        )
        body = json.loads(release.stdout).get("body")
        if isinstance(body, str) and body.strip():
            rewritten["notes"] = body

    for platform, entry in rewritten["platforms"].items():
        old_url = original["platforms"][platform]["url"]
        new_url = entry["url"]
        action = "unchanged" if old_url == new_url else f"rewritten from {old_url}"
        print(f"Updater manifest [{platform}]: {new_url} ({action})")

    with tempfile.TemporaryDirectory(prefix="autra-latest-json-") as temp_dir:
        output_path = Path(temp_dir) / UPDATER_MANIFEST_NAME
        output_path.write_text(
            json.dumps(rewritten, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        upload_release_asset(repo, tag, output_path, runner=runner)

    print(f"Uploaded validated {UPDATER_MANIFEST_NAME} to {repo}@{tag}.")
    return True


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Normalize and validate Tauri latest.json asset URLs for a published GitHub Release.",
    )
    parser.add_argument("--repo", required=True, help="GitHub repository in OWNER/REPO format")
    parser.add_argument("--release-id", required=True, help="Published GitHub Release numeric ID")
    parser.add_argument("--tag", required=True, help="Published GitHub Release tag name")
    args = parser.parse_args(argv)

    try:
        normalize_release_updater_manifest(
            repo=args.repo,
            release_id=args.release_id,
            tag=args.tag,
        )
    except subprocess.CalledProcessError as error:
        stderr = (error.stderr or "").strip()
        stdout = (error.stdout or "").strip()
        details = stderr or stdout or f"exit status {error.returncode}"
        print(f"Command {error.cmd!r} failed: {details}", file=sys.stderr)
        return 1
    except (TypeError, ValueError, json.JSONDecodeError, OSError) as error:
        print(f"Failed to normalize updater manifest: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
