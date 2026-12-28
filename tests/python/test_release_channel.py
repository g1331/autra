"""Unit tests for immutable nightly release planning, OTA feed sync, and retention pruning."""

from __future__ import annotations

import contextlib
import datetime
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from autosar_tooling.release_channel import (
    DEFAULT_NIGHTLY_RETENTION,
    NIGHTLY_FEED_NAME,
    NIGHTLY_FEED_TAG,
    build_nightly_version,
    check_nightly_feed_needs_heal,
    create_draft_release,
    detect_newer_nightly_feed_target,
    ensure_nightly_feed_release,
    extract_manifest_referenced_tags,
    format_nightly_feed_body,
    format_nightly_release_body,
    is_immutable_nightly_tag,
    is_stable_release_tag,
    list_published_immutable_nightlies,
    parse_immutable_nightly_tag,
    plan_release,
    plan_release_from_repo,
    prune_old_nightly_releases,
    publish_draft_release,
    resolve_release_commit_sha,
    select_nightlies_to_prune,
    select_previous_tag,
    sync_nightly_update_feed,
    write_github_outputs,
)
from autosar_tooling.release_channel import (
    main as release_channel_main,
)

REPO = "g1331/autra"
SHA_HEAD = "2bd95db91234567890abcdef1234567890abcdef"
SHA_PREV = "571850c81234567890abcdef1234567890abcdef"
SCRIPT_PATH = (
    Path(__file__).resolve().parents[2]
    / "tools"
    / "python"
    / "src"
    / "autosar_tooling"
    / "release_channel.py"
)
WORKFLOW_PATH = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "release.yml"


def _make_release(
    *,
    release_id: int,
    tag_name: str,
    published_at: str,
    draft: bool = False,
    prerelease: bool = True,
    target_commitish: str = SHA_PREV,
    name: str | None = None,
    body: str = "",
) -> dict:
    return {
        "id": release_id,
        "tag_name": tag_name,
        "name": name if name is not None else tag_name,
        "body": body,
        "draft": draft,
        "prerelease": prerelease,
        "created_at": published_at,
        "published_at": None if draft else published_at,
        "target_commitish": target_commitish,
    }


def _valid_manifest(tag: str, version: str = "0.1.1-nightly.20261209.42") -> dict:
    base = f"https://github.com/{REPO}/releases/download/{tag}"
    return {
        "version": version,
        "notes": "Nightly changelog",
        "pub_date": "2026-12-09T00:23:00Z",
        "platforms": {
            "windows-x86_64": {
                "signature": "SIG-WIN",
                "url": f"{base}/Autra_{version}_x64-setup.exe",
            },
            "linux-x86_64": {
                "signature": "SIG-LINUX",
                "url": f"{base}/Autra_{version}_amd64.AppImage",
            },
        },
    }


class TagAndVersionTests(unittest.TestCase):
    def test_build_nightly_version_converts_timezone_to_utc_and_increments_patch(self):
        cst = datetime.timezone(datetime.timedelta(hours=8))
        moment = datetime.datetime(2026, 12, 9, 0, 30, tzinfo=cst)  # 2026-12-08 16:30 UTC
        version, tag = build_nightly_version("0.1.0", 42, now=moment)
        self.assertEqual(version, "0.1.1-nightly.20261208.42")
        self.assertEqual(tag, "v0.1.1-nightly.20261208.42")
        self.assertTrue(is_immutable_nightly_tag(tag))

    def test_build_nightly_version_accepts_base_version_with_prerelease_suffix(self):
        moment = datetime.datetime(2026, 12, 9, 12, 23, tzinfo=datetime.UTC)
        version, tag = build_nightly_version("1.2.9-rc.1", "7", now=moment)
        self.assertEqual(version, "1.2.10-nightly.20261209.7")
        self.assertEqual(tag, "v1.2.10-nightly.20261209.7")

    def test_build_nightly_version_rejects_invalid_inputs(self):
        for bad_version in ("", "0.1", "v0.1.0", "0.1.0foo", "abc"):
            with self.subTest(bad_version=bad_version), self.assertRaises(ValueError):
                build_nightly_version(bad_version, 1)
        for bad_run in ("", "-1", "abc", "1.5"):
            with self.subTest(bad_run=bad_run), self.assertRaises(ValueError):
                build_nightly_version("0.1.0", bad_run)
        with self.assertRaises(TypeError):
            build_nightly_version("0.1.0", True)

    def test_tag_classifiers_strictly_distinguish_immutable_nightly_stable_and_pointer(self):
        self.assertTrue(is_immutable_nightly_tag("v0.1.1-nightly.20261209.42"))
        self.assertFalse(is_immutable_nightly_tag("nightly"))
        self.assertFalse(is_immutable_nightly_tag("v0.1.0"))
        self.assertFalse(is_immutable_nightly_tag("0.1.1-nightly.20261209.42"))
        self.assertFalse(is_immutable_nightly_tag("v0.1.1-nightly.2026120.42"))
        self.assertFalse(is_immutable_nightly_tag("v0.1.1-nightly.20261209.42.1"))
        self.assertFalse(is_immutable_nightly_tag("v0.1.1-nightly.20261209.abc"))

        self.assertTrue(is_stable_release_tag("v0.1.0"))
        self.assertTrue(is_stable_release_tag("v1.2.3"))
        self.assertFalse(is_stable_release_tag("nightly"))
        self.assertFalse(is_stable_release_tag("v0.1.1-nightly.20261209.42"))
        self.assertFalse(is_stable_release_tag("v0.1.1-nightly.custom"))
        self.assertFalse(is_stable_release_tag("0.1.0"))

    def test_parse_immutable_nightly_tag_orders_semver_date_and_numeric_run_number(self):
        self.assertEqual(
            parse_immutable_nightly_tag("v0.1.1-nightly.20261209.42"),
            (0, 1, 1, 20261209, 42),
        )
        self.assertIsNone(parse_immutable_nightly_tag("nightly"))
        self.assertIsNone(parse_immutable_nightly_tag("v0.1.0"))
        self.assertLess(
            parse_immutable_nightly_tag("v0.1.1-nightly.20261209.99"),
            parse_immutable_nightly_tag("v0.1.1-nightly.20261209.100"),
        )
        self.assertLess(
            parse_immutable_nightly_tag("v0.1.1-nightly.20261209.999"),
            parse_immutable_nightly_tag("v0.1.1-nightly.20261210.1"),
        )
        self.assertLess(
            parse_immutable_nightly_tag("v0.1.1-nightly.20261231.999"),
            parse_immutable_nightly_tag("v0.2.0-nightly.20261201.1"),
        )


class ReleasePlanningAndSelectionTests(unittest.TestCase):
    def test_first_nightly_without_prior_immutable_nightly_falls_back_to_stable_not_pointer(self):
        releases = [
            _make_release(
                release_id=10,
                tag_name="v0.1.0",
                published_at="2026-12-08T08:00:00Z",
                prerelease=False,
            ),
            _make_release(
                release_id=11,
                tag_name=NIGHTLY_FEED_TAG,
                published_at="2026-12-09T01:00:00Z",
                prerelease=True,
            ),
            _make_release(
                release_id=12,
                tag_name="v0.1.1-nightly.20261209.40",
                published_at="2026-12-09T02:00:00Z",
                draft=True,
                prerelease=True,
            ),
        ]
        self.assertEqual(list_published_immutable_nightlies(releases), [])
        self.assertEqual(select_previous_tag(releases), "v0.1.0")

    def test_previous_tag_prefers_newest_published_immutable_nightly_ignoring_drafts(self):
        releases = [
            _make_release(
                release_id=10,
                tag_name="v0.1.0",
                published_at="2026-12-08T08:00:00Z",
                prerelease=False,
            ),
            _make_release(
                release_id=11,
                tag_name="v0.1.1-nightly.20261208.15",
                published_at="2026-12-08T12:23:00Z",
                prerelease=True,
            ),
            _make_release(
                release_id=12,
                tag_name="v0.1.1-nightly.20261209.20",
                published_at="2026-12-09T00:23:00Z",
                prerelease=True,
            ),
            _make_release(
                release_id=13,
                tag_name="v0.1.1-nightly.20261209.21",
                published_at="2026-12-09T06:00:00Z",
                draft=True,
                prerelease=True,
            ),
            _make_release(
                release_id=14,
                tag_name=NIGHTLY_FEED_TAG,
                published_at="2026-12-09T10:00:00Z",
                prerelease=True,
            ),
        ]
        self.assertEqual(select_previous_tag(releases), "v0.1.1-nightly.20261209.20")

    def test_previous_tag_returns_none_when_only_pointer_and_drafts_exist(self):
        releases = [
            _make_release(
                release_id=1,
                tag_name=NIGHTLY_FEED_TAG,
                published_at="2026-12-08T06:00:00Z",
                prerelease=True,
            ),
            _make_release(
                release_id=2,
                tag_name="v0.1.0",
                published_at="2026-12-08T08:00:00Z",
                draft=True,
                prerelease=False,
            ),
        ]
        self.assertIsNone(select_previous_tag(releases))

    def test_schedule_skips_when_latest_published_nightly_matches_head_sha(self):
        now = datetime.datetime(2026, 12, 9, 12, 23, tzinfo=datetime.UTC)
        releases = [
            _make_release(
                release_id=20,
                tag_name="v0.1.1-nightly.20261209.41",
                published_at="2026-12-09T00:23:00Z",
                prerelease=True,
                target_commitish=SHA_HEAD,
            )
        ]
        plan = plan_release(
            event="schedule",
            ref_name="master",
            input_channel="",
            run_number=42,
            base_version="0.1.0",
            commit_sha=SHA_HEAD,
            releases=releases,
            latest_nightly_commit_sha=SHA_HEAD,
            now=now,
        )
        self.assertEqual(plan["should_release"], "false")
        self.assertEqual(plan["channel"], "nightly")
        self.assertEqual(plan["tag"], "v0.1.1-nightly.20261209.42")
        self.assertEqual(
            plan["release_name"], f"Autra Nightly 0.1.1-nightly.20261209.42 ({SHA_HEAD[:7]})"
        )
        self.assertEqual(plan["previous_tag"], "v0.1.1-nightly.20261209.41")

    def test_schedule_releases_when_head_advances_and_manual_dispatch_always_releases(self):
        now = datetime.datetime(2026, 12, 9, 12, 23, tzinfo=datetime.UTC)
        releases = [
            _make_release(
                release_id=20,
                tag_name="v0.1.1-nightly.20261209.41",
                published_at="2026-12-09T00:23:00Z",
                prerelease=True,
                target_commitish=SHA_PREV,
            )
        ]
        scheduled = plan_release(
            event="schedule",
            ref_name="master",
            input_channel="",
            run_number=42,
            base_version="0.1.0",
            commit_sha=SHA_HEAD,
            releases=releases,
            latest_nightly_commit_sha=SHA_PREV,
            now=now,
        )
        self.assertEqual(scheduled["should_release"], "true")

        dispatched = plan_release(
            event="workflow_dispatch",
            ref_name="master",
            input_channel="nightly",
            run_number=43,
            base_version="0.1.0",
            commit_sha=SHA_HEAD,
            releases=releases,
            latest_nightly_commit_sha=SHA_HEAD,
            now=now,
        )
        self.assertEqual(dispatched["should_release"], "true")

    def test_push_event_accepts_stable_tag_and_rejects_nightly_tags(self):
        stable = plan_release(
            event="push",
            ref_name="v0.2.0",
            input_channel="",
            run_number=50,
            base_version="0.2.0",
            commit_sha=SHA_HEAD,
        )
        self.assertEqual(stable["channel"], "stable")
        self.assertEqual(stable["tag"], "v0.2.0")
        self.assertEqual(stable["version"], "0.2.0")
        self.assertEqual(stable["prerelease"], "false")
        self.assertEqual(stable["release_name"], "Autra v0.2.0")
        self.assertEqual(stable["previous_tag"], "")

        for forbidden_tag in ("v0.1.1-nightly.20261209.42", "nightly", "v0.1.1-nightly.custom"):
            with self.subTest(forbidden_tag=forbidden_tag), self.assertRaises(ValueError):
                plan_release(
                    event="push",
                    ref_name=forbidden_tag,
                    input_channel="",
                    run_number=51,
                    base_version="0.1.0",
                    commit_sha=SHA_HEAD,
                )

    def test_resolve_release_commit_sha_prefers_commit_api_and_falls_back_to_target_commitish(self):
        release = _make_release(
            release_id=30,
            tag_name="v0.1.1-nightly.20261209.41",
            published_at="2026-12-09T00:23:00Z",
            target_commitish="master",
        )

        def ok_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            self.assertEqual(
                cmd,
                ["gh", "api", f"repos/{REPO}/commits/v0.1.1-nightly.20261209.41", "--jq", ".sha"],
            )
            return subprocess.CompletedProcess(cmd, 0, f"{SHA_HEAD}\n", "")

        self.assertEqual(resolve_release_commit_sha(REPO, release, runner=ok_runner), SHA_HEAD)

        release_with_sha = dict(release, target_commitish=SHA_PREV)

        def not_found_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            return subprocess.CompletedProcess(cmd, 1, "", "HTTP 404")

        self.assertEqual(
            resolve_release_commit_sha(REPO, release_with_sha, runner=not_found_runner), SHA_PREV
        )
        self.assertIsNone(resolve_release_commit_sha(REPO, release, runner=not_found_runner))


class DraftAndPublishOrchestrationTests(unittest.TestCase):
    def test_create_draft_nightly_generates_incremental_notes_without_destructive_calls(self):
        commands: list[tuple[list[str], str | None]] = []

        def fake_runner(cmd: list[str], **kwargs) -> subprocess.CompletedProcess[str]:
            commands.append((cmd, kwargs.get("input")))
            if cmd[-2:] == ["--input", "-"] and cmd[4].endswith("/releases/generate-notes"):
                return subprocess.CompletedProcess(
                    cmd,
                    0,
                    json.dumps({"name": "ignored", "body": "## What's Changed\n* feat: x (#1)"}),
                    "",
                )
            if cmd[-2:] == ["--input", "-"] and cmd[4].endswith("/releases"):
                return subprocess.CompletedProcess(cmd, 0, json.dumps({"id": 777001}), "")
            raise AssertionError(f"Unexpected command: {cmd}")

        release_id = create_draft_release(
            REPO,
            channel="nightly",
            tag="v0.1.1-nightly.20261209.42",
            version="0.1.1-nightly.20261209.42",
            commit_sha=SHA_HEAD,
            release_name=f"Autra Nightly 0.1.1-nightly.20261209.42 ({SHA_HEAD[:7]})",
            prerelease=True,
            previous_tag="v0.1.0",
            runner=fake_runner,
        )
        self.assertEqual(release_id, "777001")
        self.assertEqual(len(commands), 2)

        notes_payload = json.loads(commands[0][1] or "")
        self.assertEqual(
            notes_payload,
            {
                "tag_name": "v0.1.1-nightly.20261209.42",
                "target_commitish": SHA_HEAD,
                "previous_tag_name": "v0.1.0",
            },
        )

        create_payload = json.loads(commands[1][1] or "")
        self.assertTrue(create_payload["draft"])
        self.assertTrue(create_payload["prerelease"])
        self.assertFalse(create_payload["generate_release_notes"])
        self.assertEqual(create_payload["tag_name"], "v0.1.1-nightly.20261209.42")
        self.assertEqual(
            create_payload["body"],
            format_nightly_release_body(
                version="0.1.1-nightly.20261209.42",
                commit_sha=SHA_HEAD,
                generated_notes="## What's Changed\n* feat: x (#1)",
                previous_tag="v0.1.0",
            ),
        )

    def test_create_draft_rejects_pointer_as_tag_or_previous_tag(self):
        def fail_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            raise AssertionError(f"Must not run gh api on invalid input: {cmd}")

        with self.assertRaisesRegex(ValueError, "immutable"):
            create_draft_release(
                REPO,
                channel="nightly",
                tag=NIGHTLY_FEED_TAG,
                version="0.1.1-nightly.20261209.42",
                commit_sha=SHA_HEAD,
                release_name="Bad",
                prerelease=True,
                runner=fail_runner,
            )

        with self.assertRaisesRegex(ValueError, "pointer"):
            create_draft_release(
                REPO,
                channel="nightly",
                tag="v0.1.1-nightly.20261209.42",
                version="0.1.1-nightly.20261209.42",
                commit_sha=SHA_HEAD,
                release_name="Bad",
                prerelease=True,
                previous_tag=NIGHTLY_FEED_TAG,
                runner=fail_runner,
            )

    def test_publish_draft_sets_make_latest_only_for_stable(self):
        payloads: list[dict] = []

        def fake_runner(cmd: list[str], **kwargs) -> subprocess.CompletedProcess[str]:
            payloads.append(json.loads(kwargs["input"]))
            return subprocess.CompletedProcess(cmd, 0, "{}", "")

        publish_draft_release(REPO, release_id="101", channel="nightly", runner=fake_runner)
        publish_draft_release(REPO, release_id="102", channel="stable", runner=fake_runner)
        self.assertEqual(payloads[0], {"draft": False, "make_latest": "false"})
        self.assertEqual(payloads[1], {"draft": False, "make_latest": "true"})


class NightlyFeedPointerTests(unittest.TestCase):
    def test_format_nightly_feed_body_includes_direct_tag_and_releases_links(self):
        target_tag = "v0.2.1-nightly.20261214.50"
        body = format_nightly_feed_body(REPO, target_tag=target_tag)
        self.assertIn(f"https://github.com/{REPO}/releases/tag/{target_tag}", body)
        self.assertIn(f"https://github.com/{REPO}/releases", body)
        self.assertNotIn("listed above", body)

        fallback_body = format_nightly_feed_body(REPO)
        self.assertIn(f"https://github.com/{REPO}/releases", fallback_body)
        self.assertNotIn("listed above", fallback_body)

        for bad_tag in (NIGHTLY_FEED_TAG, "v0.2.0", "untagged-abc"):
            with self.subTest(bad_tag=bad_tag), self.assertRaises(ValueError):
                format_nightly_feed_body(REPO, target_tag=bad_tag)

    def test_ensure_nightly_feed_patches_legacy_release_without_deleting_or_retagging(self):
        commands: list[tuple[list[str], str | None]] = []
        target_tag = "v0.1.1-nightly.20261209.42"
        expected_body = format_nightly_feed_body(REPO, target_tag=target_tag)
        legacy_feed = _make_release(
            release_id=473311177,
            tag_name=NIGHTLY_FEED_TAG,
            published_at="2026-12-08T06:21:53Z",
            prerelease=True,
            name="Autra Nightly (0.1.1-nightly.20261208.14)",
            body="Old rolling body",
        )

        def fake_runner(cmd: list[str], **kwargs) -> subprocess.CompletedProcess[str]:
            commands.append((cmd, kwargs.get("input")))
            if "--paginate" in cmd:
                return subprocess.CompletedProcess(cmd, 0, json.dumps([[legacy_feed]]), "")
            if "--method" in cmd and "PATCH" in cmd:
                updated = dict(legacy_feed, name=NIGHTLY_FEED_NAME, body=expected_body)
                return subprocess.CompletedProcess(cmd, 0, json.dumps(updated), "")
            raise AssertionError(f"Unexpected command: {cmd}")

        result = ensure_nightly_feed_release(
            REPO, commit_sha=SHA_HEAD, target_tag=target_tag, runner=fake_runner
        )
        self.assertEqual(result["id"], 473311177)
        self.assertEqual(len(commands), 2)
        patch_payload = json.loads(commands[1][1] or "")
        self.assertEqual(
            patch_payload,
            {
                "name": NIGHTLY_FEED_NAME,
                "body": expected_body,
                "draft": False,
                "prerelease": True,
                "make_latest": "false",
            },
        )
        self.assertNotIn("target_commitish", patch_payload)
        for cmd, _ in commands:
            self.assertNotIn("DELETE", cmd)
            self.assertFalse(any("git/refs" in part for part in cmd))

    def test_ensure_nightly_feed_is_noop_when_metadata_already_matches(self):
        commands: list[list[str]] = []
        target_tag = "v0.1.1-nightly.20261209.42"
        clean_feed = _make_release(
            release_id=473311177,
            tag_name=NIGHTLY_FEED_TAG,
            published_at="2026-12-08T06:21:53Z",
            prerelease=True,
            name=NIGHTLY_FEED_NAME,
            body=format_nightly_feed_body(REPO, target_tag=target_tag),
        )

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            commands.append(cmd)
            return subprocess.CompletedProcess(cmd, 0, json.dumps([[clean_feed]]), "")

        result = ensure_nightly_feed_release(
            REPO, commit_sha=SHA_HEAD, target_tag=target_tag, runner=fake_runner
        )
        self.assertEqual(result["id"], 473311177)
        self.assertEqual(len(commands), 1)

    def test_ensure_nightly_feed_creates_once_on_fresh_repository(self):
        commands: list[tuple[list[str], str | None]] = []
        target_tag = "v0.1.1-nightly.20261209.42"
        expected_body = format_nightly_feed_body(REPO, target_tag=target_tag)

        def fake_runner(cmd: list[str], **kwargs) -> subprocess.CompletedProcess[str]:
            commands.append((cmd, kwargs.get("input")))
            if "--paginate" in cmd:
                return subprocess.CompletedProcess(cmd, 0, json.dumps([[]]), "")
            if "--method" in cmd and "POST" in cmd:
                return subprocess.CompletedProcess(
                    cmd,
                    0,
                    json.dumps({"id": 9991, "tag_name": NIGHTLY_FEED_TAG}),
                    "",
                )
            raise AssertionError(f"Unexpected command: {cmd}")

        result = ensure_nightly_feed_release(
            REPO, commit_sha=SHA_HEAD, target_tag=target_tag, runner=fake_runner
        )
        self.assertEqual(result["id"], 9991)
        payload = json.loads(commands[1][1] or "")
        self.assertEqual(payload["tag_name"], NIGHTLY_FEED_TAG)
        self.assertEqual(payload["name"], NIGHTLY_FEED_NAME)
        self.assertEqual(payload["body"], expected_body)
        self.assertFalse(payload["draft"])
        self.assertTrue(payload["prerelease"])
        self.assertEqual(payload["make_latest"], "false")
        self.assertFalse(payload["generate_release_notes"])

    def test_sync_nightly_feed_uploads_cleans_legacy_assets_and_revalidates(self):
        source_tag = "v0.1.1-nightly.20261209.42"
        source_manifest = _valid_manifest(source_tag)
        previous_manifest = _valid_manifest(
            "v0.1.1-nightly.20261208.14", "0.1.1-nightly.20261208.14"
        )
        feed_id = "473311177"
        source_id = "500001"
        events: list[str] = []
        feed_assets: list[dict] = [
            {"id": 1001, "name": "Autra_0.1.1-nightly.20261208.14_x64-setup.exe"},
            {"id": 1002, "name": "Autra_0.1.1-nightly.20261208.14_x64-setup.exe.sig"},
            {"id": 1003, "name": "Autra_0.1.1-nightly.20261208.14_amd64.AppImage"},
            {"id": 1004, "name": "Autra_0.1.1-nightly.20261208.14_amd64.deb"},
            {"id": 1005, "name": "latest.json"},
        ]
        uploaded_manifest_text = ""

        def fake_runner(cmd: list[str], **kwargs) -> subprocess.CompletedProcess[str]:
            nonlocal uploaded_manifest_text, feed_assets
            if cmd[-1] == f"repos/{REPO}/releases/{source_id}/assets?per_page=100":
                events.append("fetch-source-assets")
                return subprocess.CompletedProcess(
                    cmd,
                    0,
                    json.dumps([[{"id": 2001, "name": "latest.json"}]]),
                    "",
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/2001"):
                events.append("download-source-manifest")
                return subprocess.CompletedProcess(cmd, 0, json.dumps(source_manifest), "")
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/1005"):
                events.append("snapshot-existing-feed-manifest")
                return subprocess.CompletedProcess(cmd, 0, json.dumps(previous_manifest), "")
            if cmd[-1] == f"repos/{REPO}/releases?per_page=100":
                events.append("fetch-releases")
                feed = _make_release(
                    release_id=int(feed_id),
                    tag_name=NIGHTLY_FEED_TAG,
                    published_at="2026-12-08T06:21:53Z",
                    prerelease=True,
                    name="Autra Nightly (0.1.1-nightly.20261208.14)",
                    body="legacy",
                )
                return subprocess.CompletedProcess(cmd, 0, json.dumps([[feed]]), "")
            if cmd[:4] == ["gh", "api", "--method", "PATCH"] and cmd[4].endswith(
                f"/releases/{feed_id}"
            ):
                events.append("patch-feed-metadata")
                patch_body = json.loads(kwargs.get("input") or "")["body"]
                self.assertIn(f"https://github.com/{REPO}/releases/tag/{source_tag}", patch_body)
                self.assertIn(f"https://github.com/{REPO}/releases", patch_body)
                return subprocess.CompletedProcess(cmd, 0, json.dumps({"id": int(feed_id)}), "")
            if cmd[:4] == ["gh", "release", "upload", NIGHTLY_FEED_TAG]:
                events.append("upload-feed-manifest")
                self.assertIn("--clobber", cmd)
                uploaded_manifest_text = Path(cmd[4]).read_text(encoding="utf-8")
                feed_assets = [a for a in feed_assets if a["name"] != "latest.json"] + [
                    {"id": 3001, "name": "latest.json"}
                ]
                return subprocess.CompletedProcess(cmd, 0, "", "")
            if cmd[-1] == f"repos/{REPO}/releases/{feed_id}/assets?per_page=100":
                events.append("fetch-feed-assets")
                return subprocess.CompletedProcess(cmd, 0, json.dumps([list(feed_assets)]), "")
            if cmd[:4] == ["gh", "api", "--method", "DELETE"] and "/releases/assets/" in cmd[4]:
                deleted_id = int(cmd[4].rsplit("/", 1)[-1])
                events.append(f"delete-asset-{deleted_id}")
                feed_assets = [a for a in feed_assets if a["id"] != deleted_id]
                return subprocess.CompletedProcess(cmd, 0, "", "")
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/3001"):
                events.append("verify-download-feed-manifest")
                return subprocess.CompletedProcess(cmd, 0, uploaded_manifest_text, "")
            raise AssertionError(f"Unexpected command: {cmd}")

        synced = sync_nightly_update_feed(
            REPO,
            source_release_id=source_id,
            source_tag=source_tag,
            commit_sha=SHA_HEAD,
            runner=fake_runner,
        )
        self.assertTrue(synced)
        self.assertEqual([a["name"] for a in feed_assets], ["latest.json"])
        # Snapshot -> upload -> verify new manifest -> delete legacy assets -> verify clean asset list.
        self.assertLess(
            events.index("snapshot-existing-feed-manifest"), events.index("upload-feed-manifest")
        )
        self.assertLess(
            events.index("upload-feed-manifest"), events.index("verify-download-feed-manifest")
        )
        self.assertLess(
            events.index("verify-download-feed-manifest"), events.index("delete-asset-1001")
        )
        self.assertIn("delete-asset-1001", events)
        self.assertIn("delete-asset-1002", events)
        self.assertIn("delete-asset-1003", events)
        self.assertIn("delete-asset-1004", events)
        self.assertNotIn("delete-asset-1005", events)
        self.assertEqual(events[-1], "fetch-feed-assets")

    def test_sync_nightly_feed_restores_previous_manifest_on_upload_failure(self):
        source_tag = "v0.1.1-nightly.20261209.42"
        source_manifest = _valid_manifest(source_tag)
        previous_manifest_raw = json.dumps(
            _valid_manifest("v0.1.1-nightly.20261208.14", "0.1.1-nightly.20261208.14")
        )
        uploaded_payloads: list[tuple[str, str]] = []
        upload_attempt = 0

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            nonlocal upload_attempt
            if cmd[-1].endswith("/releases/500001/assets?per_page=100"):
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 2001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/2001"):
                return subprocess.CompletedProcess(cmd, 0, json.dumps(source_manifest), "")
            if cmd[-1].endswith("/releases?per_page=100"):
                feed = _make_release(
                    release_id=473311177,
                    tag_name=NIGHTLY_FEED_TAG,
                    published_at="2026-12-08T06:21:53Z",
                    prerelease=True,
                    name=NIGHTLY_FEED_NAME,
                    body=format_nightly_feed_body(REPO, target_tag=source_tag),
                )
                return subprocess.CompletedProcess(cmd, 0, json.dumps([[feed]]), "")
            if cmd[-1].endswith("/releases/473311177/assets?per_page=100"):
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 1005, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/1005"):
                return subprocess.CompletedProcess(cmd, 0, previous_manifest_raw, "")
            if cmd[:4] == ["gh", "release", "upload", NIGHTLY_FEED_TAG]:
                upload_attempt += 1
                path = Path(cmd[4])
                uploaded_payloads.append((path.name, path.read_text(encoding="utf-8")))
                if upload_attempt == 1:
                    raise subprocess.CalledProcessError(
                        1, cmd, output="", stderr="gh: HTTP 502 Bad Gateway after clobber delete"
                    )
                return subprocess.CompletedProcess(cmd, 0, "", "")
            raise AssertionError(f"Unexpected command: {cmd}")

        with self.assertRaises(subprocess.CalledProcessError):
            sync_nightly_update_feed(
                REPO,
                source_release_id="500001",
                source_tag=source_tag,
                commit_sha=SHA_HEAD,
                runner=fake_runner,
            )

        self.assertEqual(upload_attempt, 2)
        self.assertEqual(uploaded_payloads[0][0], "latest.json")
        self.assertEqual(uploaded_payloads[1], ("latest.json", previous_manifest_raw))

    def test_sync_nightly_feed_restores_previous_manifest_on_post_verification_failure(self):
        source_tag = "v0.1.1-nightly.20261209.42"
        source_manifest = _valid_manifest(source_tag)
        previous_manifest_raw = json.dumps(
            _valid_manifest("v0.1.1-nightly.20261208.14", "0.1.1-nightly.20261208.14")
        )
        uploaded_payloads: list[tuple[str, str]] = []
        deleted_assets: list[str] = []
        feed_fetch_count = 0

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            nonlocal feed_fetch_count
            if cmd[-1].endswith("/releases/500001/assets?per_page=100"):
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 2001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/2001"):
                return subprocess.CompletedProcess(cmd, 0, json.dumps(source_manifest), "")
            if cmd[-1].endswith("/releases?per_page=100"):
                feed = _make_release(
                    release_id=473311177,
                    tag_name=NIGHTLY_FEED_TAG,
                    published_at="2026-12-08T06:21:53Z",
                    prerelease=True,
                    name=NIGHTLY_FEED_NAME,
                    body=format_nightly_feed_body(REPO, target_tag=source_tag),
                )
                return subprocess.CompletedProcess(cmd, 0, json.dumps([[feed]]), "")
            if cmd[-1].endswith("/releases/473311177/assets?per_page=100"):
                feed_fetch_count += 1
                if feed_fetch_count == 1:
                    return subprocess.CompletedProcess(
                        cmd,
                        0,
                        json.dumps(
                            [
                                [
                                    {"id": 1001, "name": "legacy.exe"},
                                    {"id": 1005, "name": "latest.json"},
                                ]
                            ]
                        ),
                        "",
                    )
                return subprocess.CompletedProcess(
                    cmd,
                    0,
                    json.dumps(
                        [
                            [
                                {"id": 1001, "name": "legacy.exe"},
                                {"id": 3001, "name": "latest.json"},
                            ]
                        ]
                    ),
                    "",
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/1005"):
                return subprocess.CompletedProcess(cmd, 0, previous_manifest_raw, "")
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/3001"):
                # Corrupt/stale manifest read back after upload must trigger rollback.
                return subprocess.CompletedProcess(cmd, 0, previous_manifest_raw, "")
            if cmd[:4] == ["gh", "release", "upload", NIGHTLY_FEED_TAG]:
                path = Path(cmd[4])
                uploaded_payloads.append((path.name, path.read_text(encoding="utf-8")))
                return subprocess.CompletedProcess(cmd, 0, "", "")
            if cmd[:4] == ["gh", "api", "--method", "DELETE"]:
                deleted_assets.append(cmd[4])
                return subprocess.CompletedProcess(cmd, 0, "", "")
            raise AssertionError(f"Unexpected command: {cmd}")

        with self.assertRaises(ValueError):
            sync_nightly_update_feed(
                REPO,
                source_release_id="500001",
                source_tag=source_tag,
                commit_sha=SHA_HEAD,
                runner=fake_runner,
            )

        # Legacy asset was never deleted before verification failed, and previous snapshot was restored.
        self.assertEqual(deleted_assets, [])
        self.assertEqual(len(uploaded_payloads), 2)
        self.assertEqual(uploaded_payloads[1], ("latest.json", previous_manifest_raw))

    def test_sync_nightly_feed_rollback_failure_does_not_mask_original_error(self):
        source_tag = "v0.1.1-nightly.20261209.42"
        source_manifest = _valid_manifest(source_tag)
        previous_manifest_raw = json.dumps(
            _valid_manifest("v0.1.1-nightly.20261208.14", "0.1.1-nightly.20261208.14")
        )
        upload_attempt = 0

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            nonlocal upload_attempt
            if cmd[-1].endswith("/releases/500001/assets?per_page=100"):
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 2001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/2001"):
                return subprocess.CompletedProcess(cmd, 0, json.dumps(source_manifest), "")
            if cmd[-1].endswith("/releases?per_page=100"):
                feed = _make_release(
                    release_id=473311177,
                    tag_name=NIGHTLY_FEED_TAG,
                    published_at="2026-12-08T06:21:53Z",
                    prerelease=True,
                    name=NIGHTLY_FEED_NAME,
                    body=format_nightly_feed_body(REPO, target_tag=source_tag),
                )
                return subprocess.CompletedProcess(cmd, 0, json.dumps([[feed]]), "")
            if cmd[-1].endswith("/releases/473311177/assets?per_page=100"):
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 1005, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/1005"):
                return subprocess.CompletedProcess(cmd, 0, previous_manifest_raw, "")
            if cmd[:4] == ["gh", "release", "upload", NIGHTLY_FEED_TAG]:
                upload_attempt += 1
                if upload_attempt == 1:
                    raise subprocess.CalledProcessError(
                        1, cmd, output="", stderr="original upload error"
                    )
                raise subprocess.CalledProcessError(1, cmd, output="", stderr="rollback error")
            raise AssertionError(f"Unexpected command: {cmd}")

        with self.assertRaises(subprocess.CalledProcessError) as ctx:
            sync_nightly_update_feed(
                REPO,
                source_release_id="500001",
                source_tag=source_tag,
                commit_sha=SHA_HEAD,
                runner=fake_runner,
            )
        self.assertEqual(upload_attempt, 2)
        self.assertIn("original upload error", ctx.exception.stderr)

    def test_sync_nightly_feed_upload_failure_without_existing_manifest_skips_rollback(self):
        source_tag = "v0.1.1-nightly.20261209.42"
        source_manifest = _valid_manifest(source_tag)
        upload_attempt = 0

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            nonlocal upload_attempt
            if cmd[-1].endswith("/releases/500001/assets?per_page=100"):
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 2001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/2001"):
                return subprocess.CompletedProcess(cmd, 0, json.dumps(source_manifest), "")
            if cmd[-1].endswith("/releases?per_page=100"):
                feed = _make_release(
                    release_id=473311177,
                    tag_name=NIGHTLY_FEED_TAG,
                    published_at="2026-12-08T06:21:53Z",
                    prerelease=True,
                    name=NIGHTLY_FEED_NAME,
                    body=format_nightly_feed_body(REPO, target_tag=source_tag),
                )
                return subprocess.CompletedProcess(cmd, 0, json.dumps([[feed]]), "")
            if cmd[-1].endswith("/releases/473311177/assets?per_page=100"):
                return subprocess.CompletedProcess(cmd, 0, json.dumps([[]]), "")
            if cmd[:4] == ["gh", "release", "upload", NIGHTLY_FEED_TAG]:
                upload_attempt += 1
                raise subprocess.CalledProcessError(1, cmd, output="", stderr="upload failed")
            raise AssertionError(f"Unexpected command: {cmd}")

        with self.assertRaises(subprocess.CalledProcessError):
            sync_nightly_update_feed(
                REPO,
                source_release_id="500001",
                source_tag=source_tag,
                commit_sha=SHA_HEAD,
                runner=fake_runner,
            )
        self.assertEqual(upload_attempt, 1)

    def test_sync_nightly_feed_skips_unsigned_build_without_touching_pointer(self):
        commands: list[list[str]] = []

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            commands.append(cmd)
            return subprocess.CompletedProcess(
                cmd,
                0,
                json.dumps([[{"id": 1, "name": "Autra_0.1.1-nightly.20261209.42_amd64.deb"}]]),
                "",
            )

        synced = sync_nightly_update_feed(
            REPO,
            source_release_id="500001",
            source_tag="v0.1.1-nightly.20261209.42",
            commit_sha=SHA_HEAD,
            runner=fake_runner,
        )
        self.assertFalse(synced)
        self.assertEqual(len(commands), 1)

    def test_sync_nightly_feed_aborts_if_manifest_points_to_nightly_or_untagged(self):
        source_tag = "v0.1.1-nightly.20261209.42"
        for bad_tag in (NIGHTLY_FEED_TAG, "untagged-0123456789abcdef"):
            bad_manifest = _valid_manifest(bad_tag)
            commands: list[list[str]] = []

            def fake_runner(
                cmd: list[str],
                *,
                _manifest: dict = bad_manifest,
                _commands: list[list[str]] = commands,
                **_kwargs,
            ) -> subprocess.CompletedProcess[str]:
                _commands.append(cmd)
                if "/assets?per_page=100" in cmd[-1]:
                    return subprocess.CompletedProcess(
                        cmd, 0, json.dumps([[{"id": 2001, "name": "latest.json"}]]), ""
                    )
                if "Accept: application/octet-stream" in cmd:
                    return subprocess.CompletedProcess(cmd, 0, json.dumps(_manifest), "")
                raise AssertionError(f"Pointer must not be modified on invalid URL: {cmd}")

            with self.subTest(bad_tag=bad_tag), self.assertRaises(ValueError):
                sync_nightly_update_feed(
                    REPO,
                    source_release_id="500001",
                    source_tag=source_tag,
                    commit_sha=SHA_HEAD,
                    runner=fake_runner,
                )
            self.assertEqual(len(commands), 2)

    def test_sync_nightly_feed_rejects_non_immutable_source_tag(self):
        def fail_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            raise AssertionError(f"Should reject before calling gh: {cmd}")

        for bad_source in (NIGHTLY_FEED_TAG, "v0.1.0", "untagged-abc"):
            with self.subTest(bad_source=bad_source), self.assertRaises(ValueError):
                sync_nightly_update_feed(
                    REPO,
                    source_release_id="500001",
                    source_tag=bad_source,
                    commit_sha=SHA_HEAD,
                    runner=fail_runner,
                )

    def test_sync_nightly_feed_fails_post_check_if_stray_asset_remains(self):
        source_tag = "v0.1.1-nightly.20261209.42"
        source_manifest = _valid_manifest(source_tag)
        feed_fetch_count = 0

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            nonlocal feed_fetch_count
            if cmd[-1].endswith("/releases/500001/assets?per_page=100"):
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 2001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd:
                return subprocess.CompletedProcess(cmd, 0, json.dumps(source_manifest), "")
            if cmd[-1].endswith("/releases?per_page=100"):
                feed = _make_release(
                    release_id=473311177,
                    tag_name=NIGHTLY_FEED_TAG,
                    published_at="2026-12-08T06:21:53Z",
                    prerelease=True,
                    name=NIGHTLY_FEED_NAME,
                    body=format_nightly_feed_body(REPO, target_tag=source_tag),
                )
                return subprocess.CompletedProcess(cmd, 0, json.dumps([[feed]]), "")
            if cmd[:4] == ["gh", "release", "upload", NIGHTLY_FEED_TAG]:
                return subprocess.CompletedProcess(cmd, 0, "", "")
            if cmd[-1].endswith("/releases/473311177/assets?per_page=100"):
                feed_fetch_count += 1
                if feed_fetch_count in (1, 2):
                    return subprocess.CompletedProcess(
                        cmd, 0, json.dumps([[{"id": 3001, "name": "latest.json"}]]), ""
                    )
                # Simulate an unexpected stray asset appearing during post-verification.
                return subprocess.CompletedProcess(
                    cmd,
                    0,
                    json.dumps(
                        [
                            [
                                {"id": 3001, "name": "latest.json"},
                                {"id": 3002, "name": "stray.exe"},
                            ]
                        ]
                    ),
                    "",
                )
            raise AssertionError(f"Unexpected command: {cmd}")

        with self.assertRaisesRegex(ValueError, "must contain only"):
            sync_nightly_update_feed(
                REPO,
                source_release_id="500001",
                source_tag=source_tag,
                commit_sha=SHA_HEAD,
                runner=fake_runner,
            )

    def test_detect_newer_nightly_feed_target_compares_versions_and_pub_date_fallback(self):
        source_tag = "v0.1.1-nightly.20261209.99"
        source_manifest = _valid_manifest(source_tag, "0.1.1-nightly.20261209.99")

        # Newer numeric run number, newer date, and newer SemVer all block downgrade.
        for newer_tag in (
            "v0.1.1-nightly.20261209.100",
            "v0.1.1-nightly.20261210.1",
            "v0.2.0-nightly.20261201.1",
        ):
            with self.subTest(newer_tag=newer_tag):
                existing = _valid_manifest(newer_tag, newer_tag.removeprefix("v"))
                self.assertEqual(
                    detect_newer_nightly_feed_target(
                        json.dumps(existing),
                        repo=REPO,
                        source_tag=source_tag,
                        source_manifest=source_manifest,
                    ),
                    newer_tag,
                )

        # Older or equal version permits update/idempotent re-sync.
        for allowed_tag in ("v0.1.1-nightly.20261209.98", source_tag):
            with self.subTest(allowed_tag=allowed_tag):
                existing = _valid_manifest(allowed_tag, allowed_tag.removeprefix("v"))
                self.assertIsNone(
                    detect_newer_nightly_feed_target(
                        json.dumps(existing),
                        repo=REPO,
                        source_tag=source_tag,
                        source_manifest=source_manifest,
                    )
                )

        # Legacy pointer URL with newer immutable version still blocks downgrade.
        legacy_newer = _valid_manifest(NIGHTLY_FEED_TAG, "0.1.1-nightly.20261210.1")
        self.assertEqual(
            detect_newer_nightly_feed_target(
                json.dumps(legacy_newer),
                repo=REPO,
                source_tag=source_tag,
                source_manifest=source_manifest,
            ),
            "v0.1.1-nightly.20261210.1",
        )

        # Fallback to pub_date when existing manifest has no parseable immutable nightly version.
        custom_newer = {
            "version": "nightly-custom",
            "pub_date": "2026-12-10T00:00:00Z",
            "platforms": {},
        }
        self.assertEqual(
            detect_newer_nightly_feed_target(
                json.dumps(custom_newer),
                repo=REPO,
                source_tag=source_tag,
                source_manifest=source_manifest,
            ),
            "pub_date=2026-12-10T00:00:00Z",
        )

        # Corrupt JSON is treated as repairable, not newer.
        self.assertIsNone(
            detect_newer_nightly_feed_target(
                "{corrupt",
                repo=REPO,
                source_tag=source_tag,
                source_manifest=source_manifest,
            )
        )

    def test_sync_nightly_feed_skips_when_existing_pointer_is_newer(self):
        older_tag = "v0.1.1-nightly.20261209.42"
        newer_tag = "v0.1.1-nightly.20261210.50"
        older_manifest = _valid_manifest(older_tag, "0.1.1-nightly.20261209.42")
        newer_manifest = _valid_manifest(newer_tag, "0.1.1-nightly.20261210.50")
        mutating_commands: list[list[str]] = []

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            if cmd[-1].endswith("/releases/500001/assets?per_page=100"):
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 2001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/2001"):
                return subprocess.CompletedProcess(cmd, 0, json.dumps(older_manifest), "")
            if cmd[-1].endswith("/releases?per_page=100"):
                # Even if feed metadata differs from this older job's copy, must not PATCH.
                feed = _make_release(
                    release_id=473311177,
                    tag_name=NIGHTLY_FEED_TAG,
                    published_at="2026-12-10T00:23:00Z",
                    prerelease=True,
                    name=NIGHTLY_FEED_NAME,
                    body="Newer feed body from a newer workflow revision",
                )
                return subprocess.CompletedProcess(cmd, 0, json.dumps([[feed]]), "")
            if cmd[-1].endswith("/releases/473311177/assets?per_page=100"):
                return subprocess.CompletedProcess(
                    cmd,
                    0,
                    json.dumps([[{"id": 1005, "name": "latest.json"}]]),
                    "",
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/1005"):
                return subprocess.CompletedProcess(cmd, 0, json.dumps(newer_manifest), "")
            mutating_commands.append(cmd)
            raise AssertionError(f"Must not mutate feed when pointer is newer: {cmd}")

        stdout = io.StringIO()
        with contextlib.redirect_stdout(stdout):
            synced = sync_nightly_update_feed(
                REPO,
                source_release_id="500001",
                source_tag=older_tag,
                commit_sha=SHA_HEAD,
                runner=fake_runner,
            )

        self.assertFalse(synced)
        self.assertEqual(mutating_commands, [])
        self.assertIn("Skipping 'nightly' OTA feed update", stdout.getvalue())
        self.assertIn(newer_tag, stdout.getvalue())
        self.assertIn(older_tag, stdout.getvalue())

    def test_sync_nightly_feed_cli_writes_github_output_and_exits_zero_on_skip(self):
        for synced, expected_output in ((True, "updated=true\n"), (False, "updated=false\n")):
            with self.subTest(synced=synced), tempfile.TemporaryDirectory() as temp_dir:
                output_file = Path(temp_dir) / "github_output.txt"
                with mock.patch(
                    "autosar_tooling.release_channel.sync_nightly_update_feed",
                    return_value=synced,
                ):
                    rc = release_channel_main(
                        [
                            "sync-nightly-feed",
                            "--repo",
                            REPO,
                            "--source-release-id",
                            "500001",
                            "--source-tag",
                            "v0.1.1-nightly.20261209.42",
                            "--commit-sha",
                            SHA_HEAD,
                            "--github-output",
                            str(output_file),
                        ]
                    )
                self.assertEqual(rc, 0)
                self.assertEqual(output_file.read_text(encoding="utf-8"), expected_output)


class NightlyRetentionPruningTests(unittest.TestCase):
    def _build_mixed_releases(self, nightly_count: int) -> list[dict]:
        releases: list[dict] = [
            _make_release(
                release_id=1,
                tag_name="v0.1.0",
                published_at="2026-11-01T00:00:00Z",
                prerelease=False,
            ),
            _make_release(
                release_id=2,
                tag_name="v0.2.0",
                published_at="2026-12-01T00:00:00Z",
                prerelease=False,
            ),
            _make_release(
                release_id=3,
                tag_name=NIGHTLY_FEED_TAG,
                published_at="2026-11-15T00:00:00Z",
                prerelease=True,
            ),
            _make_release(
                release_id=4,
                tag_name="v0.1.1-nightly.20261220.999",
                published_at="2026-12-20T00:00:00Z",
                draft=True,
                prerelease=True,
            ),
            # Non-prerelease edge case must never be pruned either.
            _make_release(
                release_id=5,
                tag_name="v0.1.1-nightly.20261102.1",
                published_at="2026-11-02T00:00:00Z",
                draft=False,
                prerelease=False,
            ),
        ]
        for idx in range(1, nightly_count + 1):
            day = f"{idx:02d}"
            releases.append(
                _make_release(
                    release_id=100 + idx,
                    tag_name=f"v0.1.1-nightly.202612{day}.{idx}",
                    published_at=f"2026-12-{day}T00:23:00Z",
                    prerelease=True,
                )
            )
        return releases

    def test_boundary_at_15_prunes_nothing_and_16_prunes_only_oldest(self):
        self.assertEqual(DEFAULT_NIGHTLY_RETENTION, 15)
        at_limit = self._build_mixed_releases(15)
        self.assertEqual(select_nightlies_to_prune(at_limit, keep=15), [])

        over_limit = self._build_mixed_releases(16)
        prunable = select_nightlies_to_prune(over_limit, keep=15)
        self.assertEqual([r["tag_name"] for r in prunable], ["v0.1.1-nightly.20261201.1"])

    def test_protect_tag_keeps_newly_published_release_even_under_clock_skew(self):
        releases = self._build_mixed_releases(16)
        prunable = select_nightlies_to_prune(
            releases,
            keep=15,
            protect_tag="v0.1.1-nightly.20261201.1",
        )
        self.assertEqual([r["tag_name"] for r in prunable], ["v0.1.1-nightly.20261202.2"])

    def test_extract_manifest_referenced_tags_parses_urls_and_rejects_invalid_urls(self):
        tag = "v0.1.1-nightly.20261201.1"
        self.assertEqual(
            extract_manifest_referenced_tags(_valid_manifest(tag), repo=REPO),
            {tag},
        )
        for bad_url in (
            f"https://api.github.com/repos/{REPO}/releases/assets/123",
            "https://evil.example/g1331/autra/releases/download/v0.1.0/app.exe",
            f"https://github.com/{REPO}/releases/download/v0.1.0/nested/app.exe",
            f"https://github.com/{REPO}/releases/download/v0.1.0/app.exe?x=1",
        ):
            with self.subTest(bad_url=bad_url), self.assertRaises(ValueError):
                extract_manifest_referenced_tags(
                    {"platforms": {"linux-x86_64": {"url": bad_url}}},
                    repo=REPO,
                )

    def test_prune_deletes_excess_releases_and_tags_and_skips_404_idempotently(self):
        releases = self._build_mixed_releases(17)
        feed_manifest = _valid_manifest("v0.1.1-nightly.20261217.17")
        deleted_endpoints: list[str] = []

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            if cmd[-1] == f"repos/{REPO}/releases?per_page=100":
                return subprocess.CompletedProcess(cmd, 0, json.dumps([releases]), "")
            if cmd[-1] == f"repos/{REPO}/releases/3/assets?per_page=100":
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 9001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/9001"):
                return subprocess.CompletedProcess(cmd, 0, json.dumps(feed_manifest), "")
            if cmd[:4] == ["gh", "api", "--method", "DELETE"]:
                endpoint = cmd[4]
                deleted_endpoints.append(endpoint)
                # Simulate already-deleted release (404) and already-deleted git ref (422).
                if endpoint.endswith("/releases/101"):
                    raise subprocess.CalledProcessError(
                        1, cmd, output="", stderr="gh: Not Found (HTTP 404)"
                    )
                if endpoint.endswith("/git/refs/tags/v0.1.1-nightly.20261202.2"):
                    raise subprocess.CalledProcessError(
                        1, cmd, output="", stderr="gh: Reference does not exist (HTTP 422)"
                    )
                return subprocess.CompletedProcess(cmd, 0, "", "")
            raise AssertionError(f"Unexpected command: {cmd}")

        pruned = prune_old_nightly_releases(
            REPO,
            keep=15,
            protect_tag="v0.1.1-nightly.20261217.17",
            runner=fake_runner,
        )
        self.assertEqual(
            pruned,
            ["v0.1.1-nightly.20261202.2", "v0.1.1-nightly.20261201.1"],
        )
        self.assertEqual(
            deleted_endpoints,
            [
                f"repos/{REPO}/releases/102",
                f"repos/{REPO}/git/refs/tags/v0.1.1-nightly.20261202.2",
                f"repos/{REPO}/releases/101",
                f"repos/{REPO}/git/refs/tags/v0.1.1-nightly.20261201.1",
            ],
        )

    def test_prune_protects_tag_currently_referenced_by_nightly_feed_across_unsigned_streak(self):
        releases = self._build_mixed_releases(16)
        # Suppose builds #2..#16 were unsigned so the nightly OTA feed still points to #1.
        feed_manifest = _valid_manifest("v0.1.1-nightly.20261201.1", "0.1.1-nightly.20261201.1")
        deleted_endpoints: list[str] = []

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            if cmd[-1] == f"repos/{REPO}/releases?per_page=100":
                return subprocess.CompletedProcess(cmd, 0, json.dumps([releases]), "")
            if cmd[-1] == f"repos/{REPO}/releases/3/assets?per_page=100":
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 9001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/9001"):
                return subprocess.CompletedProcess(cmd, 0, json.dumps(feed_manifest), "")
            if cmd[:4] == ["gh", "api", "--method", "DELETE"]:
                deleted_endpoints.append(cmd[4])
                return subprocess.CompletedProcess(cmd, 0, "", "")
            raise AssertionError(f"Unexpected command: {cmd}")

        pruned = prune_old_nightly_releases(
            REPO,
            keep=15,
            protect_tag="v0.1.1-nightly.20261216.16",
            runner=fake_runner,
        )
        # Must protect both the current release (#16) and feed-referenced (#1), pruning #2 instead.
        self.assertEqual(pruned, ["v0.1.1-nightly.20261202.2"])
        self.assertEqual(
            deleted_endpoints,
            [
                f"repos/{REPO}/releases/102",
                f"repos/{REPO}/git/refs/tags/v0.1.1-nightly.20261202.2",
            ],
        )

    def test_prune_skips_conservatively_when_nightly_feed_cannot_be_read_or_parsed(self):
        releases = self._build_mixed_releases(17)

        for failure_mode in ("api_error", "corrupt_json"):
            deleted: list[str] = []

            def fake_runner(
                cmd: list[str],
                *,
                _mode: str = failure_mode,
                _deleted: list[str] = deleted,
                **_kwargs,
            ) -> subprocess.CompletedProcess[str]:
                if cmd[-1] == f"repos/{REPO}/releases?per_page=100":
                    return subprocess.CompletedProcess(cmd, 0, json.dumps([releases]), "")
                if cmd[-1] == f"repos/{REPO}/releases/3/assets?per_page=100":
                    if _mode == "api_error":
                        raise subprocess.CalledProcessError(1, cmd, output="", stderr="HTTP 503")
                    return subprocess.CompletedProcess(
                        cmd, 0, json.dumps([[{"id": 9001, "name": "latest.json"}]]), ""
                    )
                if "Accept: application/octet-stream" in cmd:
                    return subprocess.CompletedProcess(cmd, 0, "{not valid json", "")
                if cmd[:4] == ["gh", "api", "--method", "DELETE"]:
                    _deleted.append(cmd[4])
                    return subprocess.CompletedProcess(cmd, 0, "", "")
                raise AssertionError(f"Unexpected command: {cmd}")

            with self.subTest(failure_mode=failure_mode):
                pruned = prune_old_nightly_releases(
                    REPO,
                    keep=15,
                    protect_tag="v0.1.1-nightly.20261217.17",
                    runner=fake_runner,
                )
                self.assertEqual(pruned, [])
                self.assertEqual(deleted, [])

    def test_prune_propagates_non_404_api_errors(self):
        releases = self._build_mixed_releases(16)
        feed_manifest = _valid_manifest("v0.1.1-nightly.20261216.16")

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            if cmd[-1] == f"repos/{REPO}/releases?per_page=100":
                return subprocess.CompletedProcess(cmd, 0, json.dumps([releases]), "")
            if cmd[-1] == f"repos/{REPO}/releases/3/assets?per_page=100":
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 9001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/9001"):
                return subprocess.CompletedProcess(cmd, 0, json.dumps(feed_manifest), "")
            raise subprocess.CalledProcessError(
                1, cmd, output="", stderr="gh: Internal Server Error (HTTP 500)"
            )

        with self.assertRaises(subprocess.CalledProcessError):
            prune_old_nightly_releases(REPO, keep=15, runner=fake_runner)


class ScheduledFeedSelfHealTests(unittest.TestCase):
    def test_plan_emits_heal_feed_when_latest_nightly_matches_head_but_pointer_is_stale(self):
        latest_tag = "v0.1.1-nightly.20261209.41"
        stale_tag = "v0.1.1-nightly.20261208.40"
        latest_nightly = _make_release(
            release_id=200,
            tag_name=latest_tag,
            published_at="2026-12-09T00:23:00Z",
            prerelease=True,
            target_commitish=SHA_HEAD,
        )
        feed_release = _make_release(
            release_id=3,
            tag_name=NIGHTLY_FEED_TAG,
            published_at="2026-12-08T06:00:00Z",
            prerelease=True,
            name=NIGHTLY_FEED_NAME,
            body=format_nightly_feed_body(REPO, target_tag=latest_tag),
        )

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            if cmd[-1] == f"repos/{REPO}/releases?per_page=100":
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[latest_nightly, feed_release]]), ""
                )
            if cmd == ["gh", "api", f"repos/{REPO}/commits/{latest_tag}", "--jq", ".sha"]:
                return subprocess.CompletedProcess(cmd, 0, f"{SHA_HEAD}\n", "")
            if cmd[-1] == f"repos/{REPO}/releases/200/assets?per_page=100":
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 2001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/2001"):
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps(_valid_manifest(latest_tag)), ""
                )
            if cmd[-1] == f"repos/{REPO}/releases/3/assets?per_page=100":
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 3001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/3001"):
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps(_valid_manifest(stale_tag)), ""
                )
            raise AssertionError(f"Unexpected command: {cmd}")

        plan = plan_release_from_repo(
            REPO,
            event="schedule",
            ref_name="master",
            input_channel="",
            run_number=42,
            base_version="0.1.0",
            commit_sha=SHA_HEAD,
            now=datetime.datetime(2026, 12, 9, 12, 23, tzinfo=datetime.UTC),
            runner=fake_runner,
        )
        self.assertEqual(plan["should_release"], "false")
        self.assertEqual(plan["heal_feed"], "true")
        self.assertEqual(plan["heal_release_id"], "200")
        self.assertEqual(plan["heal_tag"], latest_tag)
        self.assertEqual(plan["heal_commit_sha"], SHA_HEAD)

    def test_check_nightly_feed_needs_heal_handles_unnormalized_source_healthy_and_unsigned(self):
        latest_tag = "v0.1.1-nightly.20261209.41"
        latest_nightly = _make_release(
            release_id=200,
            tag_name=latest_tag,
            published_at="2026-12-09T00:23:00Z",
            prerelease=True,
        )
        feed_release = _make_release(
            release_id=3,
            tag_name=NIGHTLY_FEED_TAG,
            published_at="2026-12-08T06:00:00Z",
            prerelease=True,
            name=NIGHTLY_FEED_NAME,
            body=format_nightly_feed_body(REPO, target_tag=latest_tag),
        )
        releases = [latest_nightly, feed_release]

        # 1. Source manifest still has api.github.com URL (interrupted before release_updater.py).
        unnormalized = {
            "version": "0.1.1-nightly.20261209.41",
            "platforms": {
                "linux-x86_64": {
                    "signature": "SIG",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/999",
                }
            },
        }

        def unnormalized_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            if cmd[-1] == f"repos/{REPO}/releases/200/assets?per_page=100":
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 2001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd and cmd[-1].endswith("/assets/2001"):
                return subprocess.CompletedProcess(cmd, 0, json.dumps(unnormalized), "")
            raise AssertionError(f"Unexpected command: {cmd}")

        self.assertTrue(
            check_nightly_feed_needs_heal(
                REPO, latest_nightly=latest_nightly, releases=releases, runner=unnormalized_runner
            )
        )

        # 2. Both source and feed are healthy and identical -> no heal needed.
        healthy = _valid_manifest(latest_tag)

        def healthy_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            if cmd[-1] == f"repos/{REPO}/releases/200/assets?per_page=100":
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 2001, "name": "latest.json"}]]), ""
                )
            if cmd[-1] == f"repos/{REPO}/releases/3/assets?per_page=100":
                return subprocess.CompletedProcess(
                    cmd, 0, json.dumps([[{"id": 3001, "name": "latest.json"}]]), ""
                )
            if "Accept: application/octet-stream" in cmd:
                return subprocess.CompletedProcess(cmd, 0, json.dumps(healthy), "")
            raise AssertionError(f"Unexpected command: {cmd}")

        self.assertFalse(
            check_nightly_feed_needs_heal(
                REPO, latest_nightly=latest_nightly, releases=releases, runner=healthy_runner
            )
        )

        # 3. Feed body missing direct link to latest_tag -> needs heal.
        stale_body_feed = dict(feed_release, body="Legacy body without direct nightly link")
        self.assertTrue(
            check_nightly_feed_needs_heal(
                REPO,
                latest_nightly=latest_nightly,
                releases=[latest_nightly, stale_body_feed],
                runner=healthy_runner,
            )
        )

        # 4. Unsigned nightly release (no latest.json) -> no heal needed.
        def unsigned_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            return subprocess.CompletedProcess(
                cmd, 0, json.dumps([[{"id": 2002, "name": "Autra.AppImage"}]]), ""
            )

        self.assertFalse(
            check_nightly_feed_needs_heal(
                REPO, latest_nightly=latest_nightly, releases=releases, runner=unsigned_runner
            )
        )


class StandaloneCliAndWorkflowContractTests(unittest.TestCase):
    def test_script_runs_standalone_without_pythonpath_or_third_party_packages(self):
        env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
        result = subprocess.run(
            [sys.executable, "-I", str(SCRIPT_PATH), "--help"],
            capture_output=True,
            text=True,
            env=env,
            check=False,
        )
        self.assertEqual(result.returncode, 0, msg=result.stderr)
        for subcommand in (
            "plan",
            "create-draft",
            "publish-draft",
            "sync-nightly-feed",
            "prune-nightlies",
        ):
            self.assertIn(subcommand, result.stdout)

    def test_write_github_outputs_rejects_multiline_injection(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            output_file = Path(temp_dir) / "github_output.txt"
            write_github_outputs(output_file, {"tag": "v0.1.1-nightly.20261209.42"})
            self.assertEqual(
                output_file.read_text(encoding="utf-8"),
                "tag=v0.1.1-nightly.20261209.42\n",
            )
            with self.assertRaises(ValueError):
                write_github_outputs(output_file, {"tag": "v0.1.0\nevil=true"})
            with self.assertRaises(ValueError):
                write_github_outputs(output_file, {"bad key": "value"})

    def test_release_workflow_excludes_nightly_tags_uses_twice_daily_cron_and_has_no_force_push(
        self,
    ):
        workflow_text = WORKFLOW_PATH.read_text(encoding="utf-8")
        self.assertIn("- 'v*.*.*'", workflow_text)
        self.assertIn("- '!v*-nightly.*'", workflow_text)
        self.assertIn("cron: '23 0,12 * * *'", workflow_text)
        self.assertNotIn("force=true", workflow_text)
        self.assertNotIn("git/refs/tags/", workflow_text)
        # Workflow tooling must be loaded from workflow revision via sparse-checkout in both jobs.
        self.assertEqual(workflow_text.count("path: .release-tooling"), 2)
        self.assertEqual(workflow_text.count("ref: ${{ github.sha }}"), 2)
        self.assertEqual(workflow_text.count("sparse-checkout-cone-mode: false"), 2)
        self.assertIn(
            "python3 .release-tooling/tools/python/src/autosar_tooling/release_channel.py plan",
            workflow_text,
        )
        self.assertIn(
            "python3 .release-tooling/tools/python/src/autosar_tooling/release_channel.py create-draft",
            workflow_text,
        )
        self.assertIn(
            "python3 .release-tooling/tools/python/src/autosar_tooling/release_channel.py sync-nightly-feed",
            workflow_text,
        )
        self.assertIn(
            "python3 .release-tooling/tools/python/src/autosar_tooling/release_channel.py prune-nightlies",
            workflow_text,
        )
        self.assertIn(
            "python3 .release-tooling/tools/python/src/autosar_tooling/release_updater.py",
            workflow_text,
        )
        # Feed self-heal steps run in prepare without triggering build when schedule skips rebuild.
        self.assertIn("if: steps.plan.outputs.heal_feed == 'true'", workflow_text)
        self.assertIn("HEAL_RELEASE_ID: ${{ steps.plan.outputs.heal_release_id }}", workflow_text)
        # Retention pruning runs only when sync-nightly-feed actually refreshed the pointer.
        self.assertIn(
            "if: steps.plan.outputs.heal_feed == 'true' && steps.heal-feed.outputs.updated == 'true'",
            workflow_text,
        )
        self.assertIn(
            "if: needs.prepare.outputs.channel == 'nightly' && steps.sync-feed.outputs.updated == 'true'",
            workflow_text,
        )


if __name__ == "__main__":
    unittest.main()
