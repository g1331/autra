"""Tests for scripts/publish_coverage.py GitHub Pages portal and report assembly."""

from __future__ import annotations

import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path
from unittest import mock
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = ROOT / "scripts/publish_coverage.py"


def _load_publish_coverage():
    spec = importlib.util.spec_from_file_location("publish_coverage_under_test", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


publish_coverage = _load_publish_coverage()


class _HtmlLinkInspector(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.anchors: list[str] = []
        self.images: list[str] = []
        self.links: list[tuple[str, str]] = []
        self.scripts: list[dict[str, str | None]] = []
        self.styles: list[str] = []
        self._in_style = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = dict(attrs)
        if tag == "a" and attr_map.get("href"):
            self.anchors.append(attr_map["href"])
        elif tag == "img" and attr_map.get("src"):
            self.images.append(attr_map["src"])
        elif tag == "link" and attr_map.get("href"):
            self.links.append((attr_map.get("rel") or "", attr_map["href"]))
        elif tag == "script":
            self.scripts.append(attr_map)
        elif tag == "style":
            self._in_style = True

    def handle_endtag(self, tag: str) -> None:
        if tag == "style":
            self._in_style = False

    def handle_data(self, data: str) -> None:
        if self._in_style:
            self.styles.append(data)


def _write_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")


def _write_html(path: Path, title: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"<!DOCTYPE html><html><title>{title}</title><body>ok</body></html>\n", encoding="utf-8")


def _populate_c_report(reports: Path) -> None:
    c_dir = reports / "coverage-c-linux"
    _write_html(c_dir / "index.html", "C coverage")
    _write_json(
        c_dir / "coverage-summary.json",
        {
            "line_total": 26673,
            "line_covered": 20149,
            "line_percent": 75.5,
            "branch_total": 17959,
            "branch_covered": 9810,
            "branch_percent": 54.6,
            "function_total": 2546,
            "function_covered": 2040,
            "function_percent": 80.1,
        },
    )
    (c_dir / "gcov-warnings.txt").write_text("warning\n", encoding="utf-8")


def _populate_rust_report(reports: Path) -> None:
    rust_core = reports / "coverage-rust-linux/core"
    _write_html(rust_core / "html/index.html", "Rust core coverage")
    _write_json(
        rust_core / "coverage.json",
        {
            "data": [
                {
                    "totals": {
                        "lines": {"count": 50217, "covered": 42621, "percent": 84.8736},
                        "regions": {"count": 74047, "covered": 62167, "percent": 83.9561},
                        "functions": {"count": 4255, "covered": 3355, "percent": 78.8484},
                    }
                }
            ]
        },
    )


def _populate_ui_report(reports: Path) -> None:
    ui_dir = reports / "coverage-ui-linux"
    _write_html(ui_dir / "index.html", "UI coverage")
    _write_json(
        ui_dir / "coverage-summary.json",
        {
            "total": {
                "lines": {"total": 6424, "covered": 5204, "pct": 81},
                "branches": {"total": 8256, "covered": 5951, "pct": 72.08},
                "functions": {"total": 1858, "covered": 1274, "pct": 68.56},
            }
        },
    )
    (ui_dir / "lcov.info").write_text("end_of_record\n", encoding="utf-8")


def _populate_python_report(reports: Path) -> None:
    py_dir = reports / "coverage-python-linux"
    _write_html(py_dir / "html/index.html", "Python coverage")
    _write_json(
        py_dir / "coverage.json",
        {
            "totals": {
                "covered_lines": 3708,
                "num_statements": 4850,
                "percent_covered": 74.4162,
                "percent_covered_display": "74",
                "percent_statements_covered": 76.4536,
                "covered_branches": 1391,
                "num_branches": 2002,
                "percent_branches_covered": 69.4805,
            }
        },
    )


def _populate_all_reports(reports: Path) -> None:
    _populate_c_report(reports)
    _populate_rust_report(reports)
    _populate_ui_report(reports)
    _populate_python_report(reports)


class PublishCoverageTests(unittest.TestCase):
    GITHUB_ENV_KEYS = (
        "GITHUB_REPOSITORY",
        "GITHUB_REF_NAME",
        "GITHUB_SHA",
        "GITHUB_RUN_ID",
        "GITHUB_SERVER_URL",
    )

    def setUp(self) -> None:
        env_patcher = mock.patch.dict(os.environ, {}, clear=False)
        env_patcher.start()
        self.addCleanup(env_patcher.stop)
        for key in self.GITHUB_ENV_KEYS:
            os.environ.pop(key, None)

        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.scratch = Path(scratch.name)
        self.reports = self.scratch / "reports"
        self.reports.mkdir()

    def _assert_relative_target_exists(self, base_dir: Path, target: str) -> None:
        self.assertFalse(target.startswith("/"), f"unexpected root-absolute path: {target}")
        self.assertNotIn("#", target, f"unencoded fragment separator in relative target: {target}")
        decoded_target = unquote(target)
        resolved = (base_dir / decoded_target).resolve()
        if decoded_target.endswith("/"):
            self.assertTrue((resolved / "index.html").is_file(), f"missing index.html for relative directory {target}")
        else:
            self.assertTrue(resolved.is_file(), f"missing relative asset {target}")

    def _inspect_and_verify_html(self, html_path: Path, *, allow_external_hosts: tuple[str, ...] = ("https://github.com/g1331/autra",)) -> _HtmlLinkInspector:
        content = html_path.read_text(encoding="utf-8")
        self.assertTrue(content.startswith("<!DOCTYPE html>"))
        self.assertIn('<meta charset="utf-8">', content)
        self.assertIn('data-theme="dark"', content)

        inspector = _HtmlLinkInspector()
        inspector.feed(content)

        # Zero external scripts, stylesheets, or remote image/font assets.
        self.assertEqual(inspector.scripts, [])
        for rel, href in inspector.links:
            self.assertNotIn("stylesheet", rel.lower())
            self.assertFalse(href.startswith(("http://", "https://", "//")), f"external link asset: {href}")
        for src in inspector.images:
            self.assertFalse(src.startswith(("http://", "https://", "//")), f"external image asset: {src}")
            self._assert_relative_target_exists(html_path.parent, src)
        css_text = "\n".join(inspector.styles)
        self.assertIsNone(re.search(r"https?://", css_text), "CSS must not reference external http(s) resources")
        self.assertNotIn("@import", css_text)

        for href in inspector.anchors:
            if href.startswith(("http://", "https://")):
                self.assertTrue(
                    any(href.startswith(prefix) for prefix in allow_external_hosts),
                    f"unexpected external anchor target: {href}",
                )
            else:
                self._assert_relative_target_exists(html_path.parent, href)
        return inspector

    def test_ci_layout_writes_root_portal_badges_redirect_and_valid_links(self) -> None:
        _populate_all_reports(self.reports)
        site = self.scratch / "site"
        site.mkdir()
        (site / "architecture.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg"></svg>\n', encoding="utf-8")
        (site / "architecture-full.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg"></svg>\n', encoding="utf-8")

        env = {
            "GITHUB_REPOSITORY": "g1331/autra",
            "GITHUB_REF_NAME": "master",
            "GITHUB_SHA": "86f2bc8f4e340d79144fc2978a520dcbf6778ddb",
            "GITHUB_RUN_ID": "48260600500",
            "GITHUB_SERVER_URL": "https://github.com",
        }
        with mock.patch.dict(os.environ, env, clear=False):
            index_path = publish_coverage.assemble(
                self.reports,
                site / "coverage",
                built_at="2026-12-09 08:33 UTC",
            )

        self.assertEqual(index_path, site / "index.html")
        self.assertTrue(index_path.is_file())
        self.assertTrue((site / "coverage/index.html").is_file())

        content = index_path.read_text(encoding="utf-8")
        for token in ("#16171a", "#1c1d21", "#2b2d33", "#3b74e8", "#e8e9ec", "#8b909c"):
            self.assertIn(token, content)
        self.assertIn("flex-shrink: 1;", content)
        for expected in (
            "75.5%",
            "20,149 / 26,673",
            "54.6%",
            "84.87%",
            "42,621 / 50,217",
            "81%",
            "5,204 / 6,424",
            "74%",
            "3,708 / 4,850",
            "86f2bc8",
            "2026-12-09 08:33 UTC",
        ):
            self.assertIn(expected, content)

        inspector = self._inspect_and_verify_html(index_path)
        for target in ("coverage/c/", "coverage/rust/", "coverage/ui/", "coverage/python/"):
            self.assertIn(target, inspector.anchors)
        self.assertIn("architecture.svg", inspector.images)
        self.assertIn("architecture.svg", inspector.anchors)
        self.assertIn("architecture-full.svg", inspector.anchors)
        self.assertIn("https://github.com/g1331/autra", inspector.anchors)
        self.assertIn("https://github.com/g1331/autra/releases", inspector.anchors)
        self.assertIn(
            "https://github.com/g1331/autra/commit/86f2bc8f4e340d79144fc2978a520dcbf6778ddb",
            inspector.anchors,
        )
        self.assertIn("https://github.com/g1331/autra/actions/runs/48260600500", inspector.anchors)

        redirect_inspector = self._inspect_and_verify_html(site / "coverage/index.html")
        self.assertIn("../", redirect_inspector.anchors)
        for slug in ("c/", "rust/", "ui/", "python/"):
            self.assertIn(slug, redirect_inspector.anchors)

        # Badges preserved and diagnostic files excluded from published HTML trees.
        for badge in ("c-lines.svg", "c-branches.svg", "rust-core.svg", "ui-lines.svg", "python.svg"):
            self.assertTrue((site / "coverage" / badge).is_file(), f"missing badge {badge}")
        self.assertFalse((site / "coverage/c/coverage-summary.json").exists())
        self.assertFalse((site / "coverage/c/gcov-warnings.txt").exists())
        self.assertFalse((site / "coverage/ui/lcov.info").exists())

    def test_missing_architecture_diagrams_degrade_without_broken_links(self) -> None:
        _populate_all_reports(self.reports)
        site = self.scratch / "site-no-diagrams"

        index_path = publish_coverage.assemble(
            self.reports,
            site / "coverage",
            built_at="2026-12-09 08:33 UTC",
        )

        inspector = self._inspect_and_verify_html(index_path)
        self.assertEqual(inspector.images, [])
        self.assertNotIn("architecture.svg", inspector.anchors)
        self.assertNotIn("architecture-full.svg", inspector.anchors)
        self.assertIn("were not included in this build", index_path.read_text(encoding="utf-8"))

    def test_partial_build_marks_missing_suites_unavailable_without_fake_numbers(self) -> None:
        _populate_c_report(self.reports)
        _populate_python_report(self.reports)
        site = self.scratch / "site-partial"

        index_path = publish_coverage.assemble(
            self.reports,
            site / "coverage",
            allow_partial=True,
            built_at="2026-12-09 08:33 UTC",
        )

        inspector = self._inspect_and_verify_html(index_path)
        self.assertIn("coverage/c/", inspector.anchors)
        self.assertIn("coverage/python/", inspector.anchors)
        self.assertNotIn("coverage/rust/", inspector.anchors)
        self.assertNotIn("coverage/ui/", inspector.anchors)

        content = index_path.read_text(encoding="utf-8")
        self.assertEqual(content.count("Unavailable"), 2)
        self.assertIn("75.5%", content)
        self.assertIn("74%", content)
        self.assertNotIn("0.0%", content)

        self.assertTrue((site / "coverage/c-lines.svg").is_file())
        self.assertTrue((site / "coverage/c-branches.svg").is_file())
        self.assertTrue((site / "coverage/python.svg").is_file())
        self.assertFalse((site / "coverage/rust-core.svg").exists())
        self.assertFalse((site / "coverage/ui-lines.svg").exists())

        redirect_inspector = self._inspect_and_verify_html(site / "coverage/index.html")
        self.assertIn("c/", redirect_inspector.anchors)
        self.assertIn("python/", redirect_inspector.anchors)
        self.assertNotIn("rust/", redirect_inspector.anchors)
        self.assertNotIn("ui/", redirect_inspector.anchors)

    def test_strict_default_fails_without_mutating_existing_output(self) -> None:
        _populate_c_report(self.reports)
        site = self.scratch / "site-existing"
        output = site / "coverage"
        sentinel_index = site / "index.html"
        sentinel_c = output / "c/index.html"
        sentinel_badge = output / "c-lines.svg"
        _write_html(sentinel_index, "previous portal")
        _write_html(sentinel_c, "previous C report")
        sentinel_badge.parent.mkdir(parents=True, exist_ok=True)
        sentinel_badge.write_text("<svg>previous</svg>\n", encoding="utf-8")

        with self.assertRaises(FileNotFoundError):
            publish_coverage.assemble(self.reports, output)

        self.assertIn("previous portal", sentinel_index.read_text(encoding="utf-8"))
        self.assertIn("previous C report", sentinel_c.read_text(encoding="utf-8"))
        self.assertEqual(sentinel_badge.read_text(encoding="utf-8"), "<svg>previous</svg>\n")

    def test_partial_rebuild_removes_stale_suite_directory_and_badges(self) -> None:
        _populate_all_reports(self.reports)
        site = self.scratch / "site-rebuild"
        output = site / "coverage"
        publish_coverage.assemble(self.reports, output, built_at="2026-12-09 08:00 UTC")
        self.assertTrue((output / "rust/index.html").is_file())
        self.assertTrue((output / "rust-core.svg").is_file())
        self.assertTrue((output / "ui/index.html").is_file())
        self.assertTrue((output / "ui-lines.svg").is_file())

        partial_reports = self.scratch / "reports-partial"
        partial_reports.mkdir()
        _populate_c_report(partial_reports)
        _populate_python_report(partial_reports)
        index_path = publish_coverage.assemble(
            partial_reports,
            output,
            allow_partial=True,
            built_at="2026-12-09 09:00 UTC",
        )

        self.assertFalse((output / "rust").exists())
        self.assertFalse((output / "rust-core.svg").exists())
        self.assertFalse((output / "ui").exists())
        self.assertFalse((output / "ui-lines.svg").exists())
        self.assertTrue((output / "c/index.html").is_file())
        self.assertTrue((output / "python/index.html").is_file())
        self._inspect_and_verify_html(index_path)

    def test_non_default_github_repository_env_links_to_fork(self) -> None:
        _populate_all_reports(self.reports)
        site = self.scratch / "site-fork"
        env = {
            "GITHUB_REPOSITORY": "example/autra",
            "GITHUB_SHA": "1234567890abcdef",
            "GITHUB_RUN_ID": "999",
            "GITHUB_SERVER_URL": "https://github.com",
        }
        with mock.patch.dict(os.environ, env, clear=False):
            index_path = publish_coverage.assemble(
                self.reports,
                site / "coverage",
                built_at="2026-12-09 08:33 UTC",
            )

        inspector = self._inspect_and_verify_html(
            index_path,
            allow_external_hosts=("https://github.com/example/autra",),
        )
        self.assertIn("https://github.com/example/autra", inspector.anchors)
        self.assertIn("https://github.com/example/autra/releases", inspector.anchors)
        self.assertIn("https://github.com/example/autra/commit/1234567890abcdef", inspector.anchors)
        self.assertIn("https://github.com/example/autra/actions/runs/999", inspector.anchors)

    def test_custom_site_root_url_encodes_special_path_segments(self) -> None:
        _populate_all_reports(self.reports)
        site = self.scratch / "site-encoded"
        output = site / "reports#v1" / "cov data"

        index_path = publish_coverage.assemble(
            self.reports,
            output,
            site_root=site,
            built_at="2026-12-09 08:33 UTC",
        )

        inspector = self._inspect_and_verify_html(index_path)
        for slug in ("c", "rust", "ui", "python"):
            self.assertIn(f"reports%23v1/cov%20data/{slug}/", inspector.anchors)
        redirect_inspector = self._inspect_and_verify_html(output / "index.html")
        self.assertIn("../../", redirect_inspector.anchors)

    def test_non_coverage_output_writes_portal_in_output_directory(self) -> None:
        _populate_all_reports(self.reports)
        portal_dir = self.scratch / "portal"

        index_path = publish_coverage.assemble(
            self.reports,
            portal_dir,
            built_at="2026-12-09 08:33 UTC",
        )

        self.assertEqual(index_path, portal_dir / "index.html")
        self.assertFalse((self.scratch / "index.html").exists())
        inspector = self._inspect_and_verify_html(index_path)
        for target in ("c/", "rust/", "ui/", "python/"):
            self.assertIn(target, inspector.anchors)

    def test_metadata_sanitization_and_html_escaping(self) -> None:
        _populate_all_reports(self.reports)
        site = self.scratch / "site-sanitized"

        index_path = publish_coverage.assemble(
            self.reports,
            site / "coverage",
            ref_name='<script>alert("x")</script>',
            commit="not-a-valid-sha",
            built_at='2026-12-09 <"UTC">',
            run_url="javascript:alert(1)",
        )

        content = index_path.read_text(encoding="utf-8")
        self.assertNotIn("<script>", content)
        self.assertIn("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;", content)
        self.assertIn("2026-12-09 &lt;&quot;UTC&quot;&gt;", content)
        self.assertNotIn("javascript:", content)
        self.assertNotIn("not-a-valid-sha", content)
        self._inspect_and_verify_html(index_path)

    def test_cli_invocation_end_to_end(self) -> None:
        _populate_all_reports(self.reports)
        site = self.scratch / "cli-site"
        env = {
            **os.environ,
            "GITHUB_REPOSITORY": "g1331/autra",
            "GITHUB_SHA": "abcdef1234567890",
            "GITHUB_REF_NAME": "master",
        }
        result = subprocess.run(
            [
                sys.executable,
                str(SCRIPT_PATH),
                str(self.reports),
                str(site / "coverage"),
                "--built-at",
                "2026-12-09 08:33 UTC",
            ],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue((site / "index.html").is_file())
        self.assertIn("abcdef1", (site / "index.html").read_text(encoding="utf-8"))
        self._inspect_and_verify_html(site / "index.html")


if __name__ == "__main__":
    unittest.main()
