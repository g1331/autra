"""Unit tests for the visual UI PR screenshot gate in autosar_tooling.ci_ui_screenshots."""

from __future__ import annotations

import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from typing import Self
from unittest.mock import patch
from urllib import error as urllib_error

from autosar_tooling import ROOT, ci_ui_screenshots
from autosar_tooling.ci_ui_screenshots import (
    evaluate_pr_screenshots,
    fetch_live_pr_body,
    find_exemption_reason,
    find_external_image_urls,
    format_failure_message,
    has_visual_ui_changes,
    is_visual_ui_path,
    main,
    visual_ui_paths,
)


class VisualUiPathSelectionTests(unittest.TestCase):
    def test_non_ui_changes_pass_without_screenshots(self):
        rows = [
            {"filename": "core/src/lib.rs", "status": "modified"},
            {"filename": "tools/python/src/autosar_tooling/ci_ui_screenshots.py", "status": "added"},
            {"filename": ".github/workflows/checks.yml", "status": "modified"},
            {"filename": ".github/PULL_REQUEST_TEMPLATE.md", "status": "modified"},
            {"filename": "ui/AGENTS.md", "status": "modified"},
        ]
        self.assertFalse(has_visual_ui_changes(rows))
        result = evaluate_pr_screenshots(rows, "")
        self.assertTrue(result.passed)
        self.assertEqual(result.status, "not_applicable")
        self.assertEqual(result.visual_paths, ())

    def test_excluded_ui_files_pass_without_screenshots(self):
        non_visual = [
            "ui/src/ipc/bindings.ts",
            "ui/src/ipc/native.ts",
            "ui/src/i18n/shell.ts",
            "ui/src/i18n/editors.ts",
            "ui/tests/layout.test.mjs",
            "ui/tests/support/select.mjs",
            "ui/src/app/state.ts",
            "ui/src/app/App.test.tsx",
            "ui/src/shared/ui/Dialog.spec.tsx",
            "ui/AGENTS.md",
            "ui/package.json",
            "ui/package-lock.json",
        ]
        for path in non_visual:
            with self.subTest(path=path):
                self.assertFalse(is_visual_ui_path(path))
        result = evaluate_pr_screenshots(non_visual, "Refactor bindings and tests only.")
        self.assertTrue(result.passed)
        self.assertEqual(result.status, "not_applicable")

    def test_visual_ui_files_and_renames_are_detected(self):
        visual = [
            "ui/src/app/App.tsx",
            "ui/src/styles.css",
            "ui/src/features/views/DomainViews.css",
            "ui/index.html",
            "ui/public/logo-app.svg",
            "ui/public/logo-workbench.png",
        ]
        for path in visual:
            with self.subTest(path=path):
                self.assertTrue(is_visual_ui_path(path))

        renamed_rows = [
            {
                "filename": "ui/src/app/legacy.ts",
                "previous_filename": "ui/src/app/LegacyPanel.tsx",
                "status": "renamed",
            }
        ]
        self.assertEqual(visual_ui_paths(renamed_rows), ["ui/src/app/LegacyPanel.tsx"])


class ExternalScreenshotEvidenceTests(unittest.TestCase):
    VISUAL_FILES = ({"filename": "ui/src/app/App.tsx", "status": "modified"},)

    def test_gist_dual_theme_markdown_table_passes(self):
        body = """
## 界面前后对比

| 主题 | Before | After |
| --- | --- | --- |
| 深色 | ![深色修改前](https://gist.githubusercontent.com/g1331/592d85fc144895d1377580db3b3b8cf3/raw/3c38ed8b/before-zh-dark.png) | ![深色修改后](https://gist.githubusercontent.com/g1331/592d85fc144895d1377580db3b3b8cf3/raw/91c13f75/after-zh-dark.png) |
| 浅色 | ![浅色修改前](https://gist.githubusercontent.com/g1331/592d85fc144895d1377580db3b3b8cf3/raw/160cbf02/before-zh-light.png) | ![浅色修改后](https://gist.githubusercontent.com/g1331/592d85fc144895d1377580db3b3b8cf3/raw/d3cde241/after-zh-light.png) |
"""
        result = evaluate_pr_screenshots(self.VISUAL_FILES, body)
        self.assertTrue(result.passed)
        self.assertEqual(result.status, "screenshots_present")
        self.assertEqual(len(result.image_urls), 4)

    def test_html_img_and_reference_markdown_images_pass(self):
        html_body = '<img width="800" alt="after" src="https://github.com/user-attachments/assets/abc-123" />'
        html_result = evaluate_pr_screenshots(["ui/src/styles.css"], html_body)
        self.assertTrue(html_result.passed)
        self.assertEqual(
            html_result.image_urls,
            ("https://github.com/user-attachments/assets/abc-123",),
        )

        ref_body = (
            "![After dark][after-dark]\n\n"
            "[after-dark]: https://gist.githubusercontent.com/example/1234/raw/abcd/after.png\n"
        )
        ref_result = evaluate_pr_screenshots(["ui/index.html"], ref_body)
        self.assertTrue(ref_result.passed)
        self.assertEqual(
            ref_result.image_urls,
            ("https://gist.githubusercontent.com/example/1234/raw/abcd/after.png",),
        )

    def test_missing_local_relative_http_or_commented_images_are_rejected(self):
        rejected_bodies = [
            ("empty body", ""),
            ("none body", None),
            ("local tmp markdown image", "![after](/tmp/after-dark.png)"),
            ("local tmp html img", '<img src="/tmp/after-dark.png" />'),
            ("relative markdown image", "![after](./docs/after.png)"),
            ("file url image", "![after](file:///tmp/after.png)"),
            ("http non-https image", "![after](http://example.com/after.png)"),
            ("localhost https image", "![after](https://localhost/after.png)"),
            ("plain gist hyperlink without image syntax", "[对比图](https://gist.github.com/example/1234)"),
            ("placeholder ellipsis url", "![after](https://gist.githubusercontent.com/.../raw/...)"),
            ("html commented image", "<!-- ![after](https://gist.githubusercontent.com/a/b/raw/c/d.png) -->"),
            ("inline code image example", "`![after](https://gist.githubusercontent.com/a/b/raw/c/d.png)`"),
            (
                "fenced code image example",
                "```markdown\n![after](https://gist.githubusercontent.com/a/b/raw/c/d.png)\n```",
            ),
        ]
        for label, body in rejected_bodies:
            with self.subTest(case=label):
                self.assertEqual(find_external_image_urls(body), [])
                result = evaluate_pr_screenshots(self.VISUAL_FILES, body)
                self.assertFalse(result.passed)
                self.assertEqual(result.status, "missing_evidence")


class ExemptionDeclarationTests(unittest.TestCase):
    VISUAL_FILES = ({"filename": "ui/src/app/App.tsx", "status": "modified"},)

    def test_valid_exemption_formats_pass(self):
        cases = [
            ("UI-Screenshot: exempt (pure logic refactor without DOM or style changes)", "pure logic refactor without DOM or style changes"),
            ("UI-Screenshot: exempt（仅拆分状态逻辑，无视觉变化）", "仅拆分状态逻辑，无视觉变化"),
            ("UI-Screenshot: exempt — extract pure callback helper from App.tsx", "extract pure callback helper from App.tsx"),
            ("UI-Screenshot: exempt - rename internal props only", "rename internal props only"),
            ("- UI-Screenshot: exempt: deduplicate event handlers", "deduplicate event handlers"),
        ]
        for line, expected_reason in cases:
            with self.subTest(line=line):
                body = f"## 变更摘要\n\n仅重构逻辑。\n\n{line}\n"
                self.assertEqual(find_exemption_reason(body), expected_reason)
                result = evaluate_pr_screenshots(self.VISUAL_FILES, body)
                self.assertTrue(result.passed)
                self.assertEqual(result.status, "exempt")
                self.assertEqual(result.exemption_reason, expected_reason)

    def test_empty_placeholder_or_commented_exemptions_are_rejected(self):
        rejected_bodies = [
            "UI-Screenshot: exempt",
            "UI-Screenshot: exempt ()",
            "UI-Screenshot: exempt (   )",
            "UI-Screenshot: exempt （ ）",
            "UI-Screenshot: exempt —",
            "UI-Screenshot: exempt —   ",
            "UI-Screenshot: exempt - ",
            "UI-Screenshot: exempt (<具体原因>)",
            "UI-Screenshot: exempt — <reason>",
            "UI-Screenshot: exempt (TBD)",
            "UI-Screenshot: exempt (N/A)",
            "UI-Screenshot: exempt (---)",
            "<!-- UI-Screenshot: exempt (pure logic refactor) -->",
            "`UI-Screenshot: exempt (pure logic refactor)`",
            "```\nUI-Screenshot: exempt (pure logic refactor)\n```",
            "若属纯逻辑重构请注明 `UI-Screenshot: exempt (pure logic refactor)`。",
        ]
        for body in rejected_bodies:
            with self.subTest(body=body):
                self.assertIsNone(find_exemption_reason(body))
                result = evaluate_pr_screenshots(self.VISUAL_FILES, body)
                self.assertFalse(result.passed)
                self.assertEqual(result.status, "missing_evidence")

    def test_unedited_repository_pr_template_is_rejected_for_visual_ui_changes(self):
        template = (ROOT / ".github/PULL_REQUEST_TEMPLATE.md").read_text(encoding="utf-8")
        result = evaluate_pr_screenshots(self.VISUAL_FILES, template)
        self.assertFalse(result.passed)
        self.assertEqual(result.status, "missing_evidence")


class CliAndMessageTests(unittest.TestCase):
    def test_failure_message_includes_files_gist_guidance_exemption_and_rerun_hint(self):
        result = evaluate_pr_screenshots(["ui/src/app/App.tsx", "ui/src/styles.css"], "")
        message = format_failure_message(result)
        self.assertIn("ui/src/app/App.tsx", message)
        self.assertIn("ui/src/styles.css", message)
        self.assertIn("gist.githubusercontent.com", message)
        self.assertIn("UI-Screenshot: exempt", message)
        self.assertIn("Re-run failed jobs", message)
        self.assertNotIn("pull_request: edited", message)

    def test_fetch_live_pr_body_calls_github_rest_api(self):
        captured: dict[str, object] = {}

        class _FakeResponse:
            def __init__(self, data: bytes) -> None:
                self._data = data

            def read(self) -> bytes:
                return self._data

            def __enter__(self) -> Self:
                return self

            def __exit__(self, *_args: object) -> None:
                return None

        def fake_urlopen(req, timeout=None):
            captured["url"] = req.full_url
            captured["auth"] = req.get_header("Authorization")
            captured["accept"] = req.get_header("Accept")
            captured["timeout"] = timeout
            return _FakeResponse(json.dumps({"body": "Updated live PR body"}).encode("utf-8"))

        with patch.object(ci_ui_screenshots.urllib_request, "urlopen", side_effect=fake_urlopen):
            body = fetch_live_pr_body("g1331/autra", 945, "secret-token")

        self.assertEqual(body, "Updated live PR body")
        self.assertEqual(captured["url"], "https://api.github.com/repos/g1331/autra/pulls/945")
        self.assertEqual(captured["auth"], "Bearer secret-token")
        self.assertEqual(captured["accept"], "application/vnd.github+json")
        self.assertEqual(captured["timeout"], 15)

        with patch.object(
            ci_ui_screenshots.urllib_request,
            "urlopen",
            return_value=_FakeResponse(json.dumps({"body": None}).encode("utf-8")),
        ):
            self.assertEqual(fetch_live_pr_body("g1331/autra", 945, "secret-token"), "")

        with self.assertRaises(ValueError):
            fetch_live_pr_body("g1331/autra", 945, "t", api_url="http://api.github.com")
        with self.assertRaises(ValueError):
            fetch_live_pr_body("invalid-repo", 945, "t")

    def test_cli_skips_non_pr_events_with_zero_exit(self):
        with tempfile.TemporaryDirectory() as directory:
            event_path = Path(directory) / "push.json"
            event_path.write_text(json.dumps({"ref": "refs/heads/master"}), encoding="utf-8")
            stdout = io.StringIO()
            with redirect_stdout(stdout):
                code = main(["--event-path", str(event_path), "--file", "ui/src/app/App.tsx"])
        self.assertEqual(code, 0)
        self.assertIn("not a pull request", stdout.getvalue())

    def test_cli_prefers_live_pr_body_on_failed_job_rerun(self):
        with tempfile.TemporaryDirectory() as directory:
            event_path = Path(directory) / "pr.json"
            # Event snapshot is frozen from initial open (missing screenshot).
            event_path.write_text(
                json.dumps({
                    "pull_request": {"number": 945, "body": "Initial body without screenshot"},
                    "repository": {"full_name": "g1331/autra"},
                }),
                encoding="utf-8",
            )
            stdout = io.StringIO()
            with (
                patch.dict(
                    os.environ,
                    {"GITHUB_TOKEN": "tok", "GITHUB_REPOSITORY": "g1331/autra"},
                    clear=False,
                ),
                patch.object(
                    ci_ui_screenshots,
                    "fetch_live_pr_body",
                    return_value="![After](https://gist.githubusercontent.com/a/b/raw/c/after.png)",
                ) as mock_fetch,
                redirect_stdout(stdout),
            ):
                code = main(["--event-path", str(event_path), "--file", "ui/src/app/App.tsx"])
            self.assertEqual(code, 0)
            mock_fetch.assert_called_once_with(
                "g1331/autra",
                945,
                "tok",
                api_url="https://api.github.com",
            )
            self.assertIn("passed", stdout.getvalue())

    def test_cli_falls_back_to_event_snapshot_when_live_api_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            event_path = Path(directory) / "pr.json"
            event_path.write_text(
                json.dumps({
                    "pull_request": {
                        "number": 945,
                        "body": "![After](https://gist.githubusercontent.com/a/b/raw/c/after.png)",
                    },
                    "repository": {"full_name": "g1331/autra"},
                }),
                encoding="utf-8",
            )
            stdout = io.StringIO()
            stderr = io.StringIO()
            with (
                patch.dict(
                    os.environ,
                    {"GITHUB_TOKEN": "tok", "GITHUB_REPOSITORY": "g1331/autra"},
                    clear=False,
                ),
                patch.object(
                    ci_ui_screenshots,
                    "fetch_live_pr_body",
                    side_effect=urllib_error.URLError("temporary network outage"),
                ),
                redirect_stdout(stdout),
                redirect_stderr(stderr),
            ):
                code = main(["--event-path", str(event_path), "--file", "ui/src/app/App.tsx"])
            self.assertEqual(code, 0)
            self.assertIn("falling back to event payload snapshot", stderr.getvalue())
            self.assertIn("passed", stdout.getvalue())

    def test_cli_validates_pr_event_json_and_writes_summary(self):
        with tempfile.TemporaryDirectory() as directory:
            event_path = Path(directory) / "pr.json"
            summary_path = Path(directory) / "summary.md"

            event_path.write_text(
                json.dumps({"pull_request": {"number": 999, "body": "No image here"}}),
                encoding="utf-8",
            )
            stderr = io.StringIO()
            with (
                patch.dict(
                    os.environ,
                    {"GITHUB_STEP_SUMMARY": str(summary_path), "GITHUB_TOKEN": "", "GH_TOKEN": ""},
                ),
                redirect_stderr(stderr),
            ):
                fail_code = main(["--event-path", str(event_path), "--file", "ui/src/styles.css"])
            self.assertEqual(fail_code, 1)
            self.assertIn("ui/src/styles.css", stderr.getvalue())
            self.assertIn("Failed:", summary_path.read_text(encoding="utf-8"))

            event_path.write_text(
                json.dumps({
                    "pull_request": {
                        "number": 999,
                        "body": "![After](https://gist.githubusercontent.com/a/b/raw/c/after.png)",
                    }
                }),
                encoding="utf-8",
            )
            stdout = io.StringIO()
            with (
                patch.dict(
                    os.environ,
                    {"GITHUB_STEP_SUMMARY": str(summary_path), "GITHUB_TOKEN": "", "GH_TOKEN": ""},
                ),
                redirect_stdout(stdout),
            ):
                pass_code = main(["--event-path", str(event_path), "--file", "ui/src/styles.css"])
            self.assertEqual(pass_code, 0)
            self.assertIn("passed", stdout.getvalue())


if __name__ == "__main__":
    unittest.main()
