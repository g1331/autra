"""Unit tests for Tauri updater latest.json URL normalization and validation."""

from __future__ import annotations

import copy
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

from autosar_tooling.release_updater import (
    flatten_assets,
    normalize_release_updater_manifest,
    rewrite_updater_manifest,
    validate_public_asset_url,
    validate_updater_manifest,
)

REPO = "g1331/autra"
SCRIPT_PATH = (
    Path(__file__).resolve().parents[2]
    / "tools"
    / "python"
    / "src"
    / "autosar_tooling"
    / "release_updater.py"
)


def _sample_assets(tag: str = "nightly") -> list[dict]:
    base = f"https://github.com/{REPO}/releases/download/{tag}"
    return [
        {
            "id": 845249939,
            "name": "Autra_0.1.1-nightly.20261207.8_x64-setup.exe",
            "url": f"https://api.github.com/repos/{REPO}/releases/assets/845249939",
            "browser_download_url": f"{base}/Autra_0.1.1-nightly.20261207.8_x64-setup.exe",
        },
        {
            "id": 845256518,
            "name": "Autra_0.1.1-nightly.20261207.8_amd64.AppImage",
            "url": f"https://api.github.com/repos/{REPO}/releases/assets/845256518",
            "browser_download_url": f"{base}/Autra_0.1.1-nightly.20261207.8_amd64.AppImage",
        },
        {
            "id": 845256376,
            "name": "Autra_0.1.1-nightly.20261207.8_amd64.deb",
            "url": f"https://api.github.com/repos/{REPO}/releases/assets/845256376",
            "browser_download_url": f"{base}/Autra_0.1.1-nightly.20261207.8_amd64.deb",
        },
        {
            "id": 845284656,
            "name": "latest.json",
            "url": f"https://api.github.com/repos/{REPO}/releases/assets/845284656",
            "browser_download_url": f"{base}/latest.json",
        },
    ]


class ReleaseUpdaterRewriteTests(unittest.TestCase):
    def test_rewrites_api_untagged_and_passthrough_urls_while_preserving_all_other_fields(self):
        assets = _sample_assets("nightly")
        original = {
            "version": "0.1.1-nightly.20261207.8",
            "notes": "Nightly notes",
            "pub_date": "2026-12-07T11:32:18.727Z",
            "extra_top_level": {"keep": True},
            "platforms": {
                "windows-x86_64": {
                    "signature": "SIG-WIN-EXACT",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/845249939",
                },
                "linux-x86_64": {
                    "signature": "SIG-LINUX-UNTAGGED",
                    "url": (
                        f"https://github.com/{REPO}/releases/download/"
                        "untagged-0123456789abcdef/Autra_0.1.1-nightly.20261207.8_amd64.AppImage"
                    ),
                },
                "linux-x86_64-deb": {
                    "signature": "SIG-LINUX-PASSTHROUGH",
                    "url": (
                        f"https://github.com/{REPO}/releases/download/nightly/"
                        "Autra_0.1.1-nightly.20261207.8_amd64.deb"
                    ),
                    "extra_platform_field": 42,
                },
            },
        }
        snapshot = copy.deepcopy(original)

        rewritten = rewrite_updater_manifest(original, assets, repo=REPO, tag="nightly")

        # Input manifest must never be mutated.
        self.assertEqual(original, snapshot)

        # Non-URL metadata and signatures must remain bit-for-bit identical.
        self.assertEqual(rewritten["version"], original["version"])
        self.assertEqual(rewritten["notes"], original["notes"])
        self.assertEqual(rewritten["pub_date"], original["pub_date"])
        self.assertEqual(rewritten["extra_top_level"], original["extra_top_level"])
        self.assertEqual(
            rewritten["platforms"]["windows-x86_64"]["signature"],
            "SIG-WIN-EXACT",
        )
        self.assertEqual(
            rewritten["platforms"]["linux-x86_64"]["signature"],
            "SIG-LINUX-UNTAGGED",
        )
        self.assertEqual(
            rewritten["platforms"]["linux-x86_64-deb"]["signature"],
            "SIG-LINUX-PASSTHROUGH",
        )
        self.assertEqual(
            rewritten["platforms"]["linux-x86_64-deb"]["extra_platform_field"],
            42,
        )

        # All platform URLs must be normalized to public release download URLs.
        self.assertEqual(
            rewritten["platforms"]["windows-x86_64"]["url"],
            f"https://github.com/{REPO}/releases/download/nightly/Autra_0.1.1-nightly.20261207.8_x64-setup.exe",
        )
        self.assertEqual(
            rewritten["platforms"]["linux-x86_64"]["url"],
            f"https://github.com/{REPO}/releases/download/nightly/Autra_0.1.1-nightly.20261207.8_amd64.AppImage",
        )
        self.assertEqual(
            rewritten["platforms"]["linux-x86_64-deb"]["url"],
            f"https://github.com/{REPO}/releases/download/nightly/Autra_0.1.1-nightly.20261207.8_amd64.deb",
        )

    def test_supports_stable_tag_and_percent_encoded_fallback_filename(self):
        tag = "v0.2.0"
        assets = [
            {
                "id": 1001,
                "name": "Autra 0.2.0_x64-setup.exe",
                "url": f"https://api.github.com/repos/{REPO}/releases/assets/1001",
                "browser_download_url": (
                    f"https://github.com/{REPO}/releases/download/{tag}/Autra%200.2.0_x64-setup.exe"
                ),
            }
        ]
        manifest = {
            "version": "0.2.0",
            "notes": "Stable release",
            "pub_date": "2026-12-08T00:00:00Z",
            "platforms": {
                "windows-x86_64": {
                    "signature": "SIG-STABLE",
                    "url": (
                        f"https://github.com/{REPO}/releases/download/"
                        "untagged-deadbeef/Autra%200.2.0_x64-setup.exe"
                    ),
                }
            },
        }

        rewritten = rewrite_updater_manifest(manifest, assets, repo=REPO, tag=tag)
        self.assertEqual(
            rewritten["platforms"]["windows-x86_64"]["url"],
            f"https://github.com/{REPO}/releases/download/{tag}/Autra%200.2.0_x64-setup.exe",
        )
        self.assertEqual(rewritten["platforms"]["windows-x86_64"]["signature"], "SIG-STABLE")

    def test_supports_stable_bilingual_msi_nsis_and_linux_release_assets(self):
        tag = "v0.1.0"
        base = f"https://github.com/{REPO}/releases/download/{tag}"
        asset_specs = [
            (9001, "Autra_0.1.0_x64-setup.exe"),
            (9002, "Autra_0.1.0_x64-setup.exe.sig"),
            (9003, "Autra_0.1.0_x64_zh-CN.msi"),
            (9004, "Autra_0.1.0_x64_zh-CN.msi.sig"),
            (9005, "Autra_0.1.0_x64_en-US.msi"),
            (9006, "Autra_0.1.0_x64_en-US.msi.sig"),
            (9007, "Autra_0.1.0_amd64.AppImage"),
            (9008, "Autra_0.1.0_amd64.AppImage.sig"),
            (9009, "Autra_0.1.0_amd64.deb"),
            (9010, "Autra_0.1.0_amd64.deb.sig"),
            (9011, "latest.json"),
        ]
        assets = [
            {
                "id": asset_id,
                "name": filename,
                "url": f"https://api.github.com/repos/{REPO}/releases/assets/{asset_id}",
                "browser_download_url": f"{base}/{filename}",
            }
            for asset_id, filename in asset_specs
        ]
        manifest = {
            "version": "0.1.0",
            "notes": "",
            "pub_date": "2026-12-08T08:00:00Z",
            "platforms": {
                "windows-x86_64": {
                    "signature": "SIG-WIN-NSIS",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/9001",
                },
                "windows-x86_64-nsis": {
                    "signature": "SIG-WIN-NSIS",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/9001",
                },
                "windows-x86_64-msi": {
                    "signature": "SIG-WIN-MSI-EN-US",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/9005",
                },
                "linux-x86_64": {
                    "signature": "SIG-LINUX-APPIMAGE",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/9007",
                },
                "linux-x86_64-appimage": {
                    "signature": "SIG-LINUX-APPIMAGE",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/9007",
                },
                "linux-x86_64-deb": {
                    "signature": "SIG-LINUX-DEB",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/9009",
                },
            },
        }

        rewritten = rewrite_updater_manifest(manifest, assets, repo=REPO, tag=tag)

        self.assertEqual(
            rewritten["platforms"]["windows-x86_64"],
            {"signature": "SIG-WIN-NSIS", "url": f"{base}/Autra_0.1.0_x64-setup.exe"},
        )
        self.assertEqual(
            rewritten["platforms"]["windows-x86_64-nsis"],
            {"signature": "SIG-WIN-NSIS", "url": f"{base}/Autra_0.1.0_x64-setup.exe"},
        )
        self.assertEqual(
            rewritten["platforms"]["windows-x86_64-msi"],
            {"signature": "SIG-WIN-MSI-EN-US", "url": f"{base}/Autra_0.1.0_x64_en-US.msi"},
        )
        self.assertEqual(
            rewritten["platforms"]["linux-x86_64"],
            {"signature": "SIG-LINUX-APPIMAGE", "url": f"{base}/Autra_0.1.0_amd64.AppImage"},
        )
        self.assertEqual(
            rewritten["platforms"]["linux-x86_64-appimage"],
            {"signature": "SIG-LINUX-APPIMAGE", "url": f"{base}/Autra_0.1.0_amd64.AppImage"},
        )
        self.assertEqual(
            rewritten["platforms"]["linux-x86_64-deb"],
            {"signature": "SIG-LINUX-DEB", "url": f"{base}/Autra_0.1.0_amd64.deb"},
        )

        # Also verify untagged fallback distinguishes zh-CN vs en-US MSI cleanly.
        zh_msi_manifest = {
            "version": "0.1.0",
            "platforms": {
                "windows-x86_64-msi": {
                    "signature": "SIG-WIN-MSI-ZH-CN",
                    "url": (
                        f"https://github.com/{REPO}/releases/download/"
                        "untagged-abcdef0123456789/Autra_0.1.0_x64_zh-CN.msi"
                    ),
                }
            },
        }
        rewritten_zh = rewrite_updater_manifest(zh_msi_manifest, assets, repo=REPO, tag=tag)
        self.assertEqual(
            rewritten_zh["platforms"]["windows-x86_64-msi"],
            {"signature": "SIG-WIN-MSI-ZH-CN", "url": f"{base}/Autra_0.1.0_x64_zh-CN.msi"},
        )

    def test_raises_when_api_asset_id_is_missing_from_release(self):
        manifest = {
            "version": "0.1.1",
            "platforms": {
                "windows-x86_64": {
                    "signature": "SIG",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/999999999",
                }
            },
        }
        with self.assertRaisesRegex(ValueError, "could not be mapped"):
            rewrite_updater_manifest(manifest, _sample_assets("nightly"), repo=REPO, tag="nightly")

    def test_raises_when_untagged_filename_is_missing_from_release(self):
        manifest = {
            "version": "0.1.1",
            "platforms": {
                "linux-x86_64": {
                    "signature": "SIG",
                    "url": f"https://github.com/{REPO}/releases/download/untagged-abc/missing.AppImage",
                }
            },
        }
        with self.assertRaisesRegex(ValueError, "could not be mapped"):
            rewrite_updater_manifest(manifest, _sample_assets("nightly"), repo=REPO, tag="nightly")

    def test_raises_when_resolved_asset_still_uses_untagged_or_api_url(self):
        still_draft_assets = [
            {
                "id": 123,
                "name": "Autra_0.1.1_amd64.AppImage",
                "url": f"https://api.github.com/repos/{REPO}/releases/assets/123",
                "browser_download_url": (
                    f"https://github.com/{REPO}/releases/download/untagged-abc123/Autra_0.1.1_amd64.AppImage"
                ),
            }
        ]
        manifest = {
            "version": "0.1.1",
            "platforms": {
                "linux-x86_64": {
                    "signature": "SIG",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/123",
                }
            },
        }
        with self.assertRaisesRegex(ValueError, "untagged"):
            rewrite_updater_manifest(manifest, still_draft_assets, repo=REPO, tag="nightly")

    def test_raises_on_foreign_host_even_if_filename_matches(self):
        manifest = {
            "version": "0.1.1",
            "platforms": {
                "linux-x86_64": {
                    "signature": "SIG",
                    "url": "https://evil.example.com/Autra_0.1.1-nightly.20261207.8_amd64.AppImage",
                }
            },
        }
        with self.assertRaisesRegex(ValueError, "could not be mapped"):
            rewrite_updater_manifest(manifest, _sample_assets("nightly"), repo=REPO, tag="nightly")

    def test_raises_when_platform_points_to_latest_json_itself(self):
        manifest = {
            "version": "0.1.1",
            "platforms": {
                "linux-x86_64": {
                    "signature": "SIG",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/845284656",
                }
            },
        }
        with self.assertRaisesRegex(ValueError, "could not be mapped"):
            rewrite_updater_manifest(manifest, _sample_assets("nightly"), repo=REPO, tag="nightly")

    def test_validate_public_asset_url_rejects_invalid_urls(self):
        invalid_urls = [
            f"https://api.github.com/repos/{REPO}/releases/assets/123",
            "https://evil.example/?x=api.github.com",
            f"https://api.github.com.evil.example/{REPO}/releases/download/nightly/app.AppImage",
            f"https://user:pass@github.com/{REPO}/releases/download/nightly/app.AppImage",
            f"https://github.com:443/{REPO}/releases/download/nightly/app.AppImage",
            f"http://github.com/{REPO}/releases/download/nightly/app.AppImage",
            f"https://github.com/{REPO}/releases/download/untagged-abc/app.AppImage",
            f"https://github.com/{REPO}/releases/download/v0.1.0/app.AppImage",
            "https://github.com/other/repo/releases/download/nightly/app.AppImage",
            f"https://github.com/{REPO}/releases/download/nightly/",
            f"https://github.com/{REPO}/releases/download/nightly/nested/app.AppImage",
            f"https://github.com/{REPO}/releases/download/nightly/app.AppImage?token=1",
            f"https://github.com/{REPO}/releases/download/nightly/app.AppImage#frag",
            f"https://github.com/{REPO}/releases/download/nightly/app.AppImage?",
            f"https://github.com/{REPO}/releases/download/nightly/app.AppImage#",
        ]
        for url in invalid_urls:
            with self.subTest(url=url), self.assertRaises(ValueError):
                validate_public_asset_url(url, repo=REPO, tag="nightly")

    def test_flatten_assets_accepts_slurped_pages_and_flat_lists(self):
        page1 = [{"id": 1, "name": "a"}]
        page2 = [{"id": 2, "name": "b"}]
        self.assertEqual(
            flatten_assets([page1, page2]), [{"id": 1, "name": "a"}, {"id": 2, "name": "b"}]
        )
        self.assertEqual(flatten_assets(page1), [{"id": 1, "name": "a"}])

    def test_validate_updater_manifest_accepts_immutable_tag_and_rejects_mismatched_tag(self):
        immutable_tag = "v0.1.1-nightly.20261209.42"
        base = f"https://github.com/{REPO}/releases/download/{immutable_tag}"
        manifest = {
            "version": "0.1.1-nightly.20261209.42",
            "platforms": {
                "windows-x86_64": {
                    "signature": "SIG-WIN",
                    "url": f"{base}/Autra_0.1.1-nightly.20261209.42_x64-setup.exe",
                },
                "linux-x86_64": {
                    "signature": "SIG-LINUX",
                    "url": f"{base}/Autra_0.1.1-nightly.20261209.42_amd64.AppImage",
                },
            },
        }
        validated = validate_updater_manifest(manifest, repo=REPO, tag=immutable_tag)
        self.assertEqual(validated, manifest)

        with self.assertRaises(ValueError):
            validate_updater_manifest(manifest, repo=REPO, tag="nightly")

        for bad_tag in ("untagged-abc", "v0.1.0/extra", "v0.1.0?q=1", "v0.1.0#frag", "../v0.1.0"):
            with self.subTest(bad_tag=bad_tag), self.assertRaises(ValueError):
                validate_public_asset_url(
                    f"https://github.com/{REPO}/releases/download/{bad_tag}/app.exe",
                    repo=REPO,
                    tag=bad_tag,
                )


class ReleaseUpdaterWorkflowOrchestrationTests(unittest.TestCase):
    def test_skips_cleanly_when_latest_json_is_absent(self):
        commands: list[list[str]] = []
        assets_without_manifest = [
            a for a in _sample_assets("nightly") if a["name"] != "latest.json"
        ]

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            commands.append(cmd)
            return subprocess.CompletedProcess(cmd, 0, json.dumps([assets_without_manifest]), "")

        updated = normalize_release_updater_manifest(
            repo=REPO,
            release_id="472194657",
            tag="nightly",
            runner=fake_runner,
        )
        self.assertFalse(updated)
        self.assertEqual(len(commands), 1)
        self.assertIn("repos/g1331/autra/releases/472194657/assets?per_page=100", commands[0])

    def test_preserves_existing_notes_when_rewriting_with_clobber(self):
        self._assert_normalized_notes("v0.2.0", "Release v0.2.0", None)

    def test_fills_empty_nightly_notes_from_versioned_release(self):
        self._assert_normalized_notes(
            "v0.1.1-nightly.20261211.23", "", "## What's Changed\n\n- 修复 Windows 快捷键"
        )

    def _assert_normalized_notes(self, tag: str, notes: str, release_body: str | None):
        commands: list[list[str]] = []
        uploaded_payload: dict | None = None
        assets = _sample_assets(tag)
        raw_manifest = {
            "version": "0.2.0",
            "notes": notes,
            "pub_date": "2026-12-07T12:00:00Z",
            "platforms": {
                "windows-x86_64": {
                    "signature": "SIG-WIN",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/845249939",
                },
                "linux-x86_64": {
                    "signature": "SIG-LINUX",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/845256518",
                },
            },
        }

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            nonlocal uploaded_payload
            commands.append(cmd)
            if cmd[:2] == ["gh", "api"] and "/assets?per_page=100" in cmd[-1]:
                return subprocess.CompletedProcess(cmd, 0, json.dumps([assets]), "")
            if cmd[:2] == ["gh", "api"] and "Accept: application/octet-stream" in cmd:
                return subprocess.CompletedProcess(cmd, 0, json.dumps(raw_manifest), "")
            if (
                cmd == ["gh", "api", f"repos/{REPO}/releases/472194657"]
                and release_body is not None
            ):
                return subprocess.CompletedProcess(cmd, 0, json.dumps({"body": release_body}), "")
            if cmd[:3] == ["gh", "release", "upload"]:
                upload_path = Path(cmd[4])
                self.assertEqual(upload_path.name, "latest.json")
                uploaded_payload = json.loads(upload_path.read_text(encoding="utf-8"))
                return subprocess.CompletedProcess(cmd, 0, "", "")
            raise AssertionError(f"Unexpected command: {cmd}")

        updated = normalize_release_updater_manifest(
            repo=REPO,
            release_id="472194657",
            tag=tag,
            runner=fake_runner,
        )
        self.assertTrue(updated)
        self.assertEqual(len(commands), 4 if release_body is not None else 3)
        self.assertEqual(
            commands[1],
            [
                "gh",
                "api",
                "-H",
                "Accept: application/octet-stream",
                f"repos/{REPO}/releases/assets/845284656",
            ],
        )
        self.assertEqual(commands[-1][:4], ["gh", "release", "upload", tag])
        self.assertIn("--clobber", commands[-1])
        self.assertIn(REPO, commands[-1])
        assert uploaded_payload is not None
        self.assertEqual(uploaded_payload["version"], "0.2.0")
        self.assertEqual(
            uploaded_payload["notes"], release_body if release_body is not None else notes
        )
        self.assertEqual(uploaded_payload["pub_date"], "2026-12-07T12:00:00Z")
        self.assertEqual(uploaded_payload["platforms"]["windows-x86_64"]["signature"], "SIG-WIN")
        self.assertEqual(
            uploaded_payload["platforms"]["windows-x86_64"]["url"],
            f"https://github.com/{REPO}/releases/download/{tag}/Autra_0.1.1-nightly.20261207.8_x64-setup.exe",
        )
        self.assertEqual(
            uploaded_payload["platforms"]["linux-x86_64"]["url"],
            f"https://github.com/{REPO}/releases/download/{tag}/Autra_0.1.1-nightly.20261207.8_amd64.AppImage",
        )

    def test_validation_failure_aborts_before_upload(self):
        commands: list[list[str]] = []
        assets = _sample_assets("nightly")
        broken_manifest = {
            "version": "0.1.1",
            "platforms": {
                "windows-x86_64": {
                    "signature": "SIG",
                    "url": f"https://api.github.com/repos/{REPO}/releases/assets/111111111",
                }
            },
        }

        def fake_runner(cmd: list[str], **_kwargs) -> subprocess.CompletedProcess[str]:
            commands.append(cmd)
            if "/assets?per_page=100" in cmd[-1]:
                return subprocess.CompletedProcess(cmd, 0, json.dumps([assets]), "")
            if "Accept: application/octet-stream" in cmd:
                return subprocess.CompletedProcess(cmd, 0, json.dumps(broken_manifest), "")
            raise AssertionError(f"Upload must not run on validation failure: {cmd}")

        with self.assertRaises(ValueError):
            normalize_release_updater_manifest(
                repo=REPO,
                release_id="472194657",
                tag="nightly",
                runner=fake_runner,
            )
        self.assertEqual(len(commands), 2)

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
        self.assertIn("--release-id", result.stdout)


if __name__ == "__main__":
    unittest.main()
