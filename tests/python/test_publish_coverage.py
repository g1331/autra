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
from contextlib import nullcontext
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
    path.write_text(
        f"<!DOCTYPE html><html><title>{title}</title><body>ok</body></html>\n", encoding="utf-8"
    )


def _populate_c_report(reports: Path) -> None:
    c_dir = reports / "coverage-c-linux"
    _write_html(c_dir / "index.html", "C coverage")
    _write_json(
        c_dir / "coverage-summary.json",
        {
            "runtime": {
                "line_total": 26673,
                "line_covered": 25472,
                "line_percent": 95.5,
                "branch_total": 17959,
                "branch_covered": 15193,
                "branch_percent": 84.6,
            },
            "generated": {"line_percent": 1.0, "branch_percent": 0.0},
        },
    )
    (c_dir / "gcov-warnings.txt").write_text("warning\n", encoding="utf-8")


def _populate_rust_report(reports: Path) -> None:
    rust = reports / "coverage-rust-linux"
    _write_html(rust / "html/index.html", "Rust workspace coverage")
    _write_json(
        rust / "coverage.json",
        {
            "data": [
                {
                    "files": [
                        {
                            "filename": "/checkout/core/src/lib.rs",
                            "summary": {
                                "lines": {"count": 100, "covered": 90},
                                "functions": {"count": 10, "covered": 9},
                            },
                        },
                        {
                            "filename": "/checkout/src-tauri/src/main.rs",
                            "summary": {
                                "lines": {"count": 200, "covered": 80},
                                "functions": {"count": 20, "covered": 10},
                            },
                        },
                        {
                            "filename": "/checkout/src-tauri/src/commands.rs",
                            "summary": {
                                "lines": {"count": 100, "covered": 70},
                                "functions": {"count": 5, "covered": 5},
                            },
                        },
                    ]
                }
            ]
        },
    )
    _write_json(
        rust / "core/coverage.json",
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


FOOTPRINT = "coverage-baremetal-linux/s32k144.json"


def _populate_all_reports(reports: Path) -> None:
    _populate_c_report(reports)
    _populate_rust_report(reports)
    _populate_ui_report(reports)
    _populate_python_report(reports)
    limits = {"flashLimitBytes": 4096, "ramLimitBytes": 1024, "passed": True}
    _write_json(
        reports / FOOTPRINT,
        {
            "schema": "autra-baremetal-budget-report-v1",
            "profile": "s32k144",
            "scenario": "StandardEcu",
            "machine": "s32k144",
            "cpu": "cortex-m4",
            "floatAbi": "hard",
            "fpu": "fpv4-sp-d16",
            "passed": True,
            "budget": {
                "passed": True,
                "missingModules": [],
                "stackTotals": {**limits, "flashBytes": 1234, "ramBytes": 300},
                "firmwareTotals": {
                    **limits,
                    "flashBytes": 876,
                    "ramBytes": 200,
                    "stackBytes": 2048,
                    "flashCapacityBytes": 524288,
                    "ramCapacityBytes": 61440,
                },
                "modules": [
                    {**limits, "name": "autra_gendata", "flashBytes": 210, "ramBytes": 256},
                    {**limits, "name": 'Can<&"', "flashBytes": 1024, "ramBytes": 44},
                ],
            },
        },
    )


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
            self.assertTrue(
                (resolved / "index.html").is_file(),
                f"missing index.html for relative directory {target}",
            )
        else:
            self.assertTrue(resolved.is_file(), f"missing relative asset {target}")

    def _inspect_and_verify_html(
        self,
        html_path: Path,
        *,
        allow_external_hosts: tuple[str, ...] = ("https://github.com/g1331/autra",),
    ) -> _HtmlLinkInspector:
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
            self.assertFalse(
                href.startswith(("http://", "https://", "//")), f"external link asset: {href}"
            )
        for src in inspector.images:
            self.assertFalse(
                src.startswith(("http://", "https://", "//")), f"external image asset: {src}"
            )
            self._assert_relative_target_exists(html_path.parent, src)
        css_text = "\n".join(inspector.styles)
        self.assertIsNone(
            re.search(r"https?://", css_text), "CSS must not reference external http(s) resources"
        )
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
        (site / "architecture.svg").write_text(
            '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n', encoding="utf-8"
        )
        (site / "architecture-full.svg").write_text(
            '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n', encoding="utf-8"
        )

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
            "95.5%",
            "25,472 / 26,673",
            "84.6%",
            "84.87%",
            "42,621 / 50,217",
            "81%",
            "5,204 / 6,424",
            "74%",
            "3,708 / 4,850",
            "86f2bc8",
            "2026-12-09 08:33 UTC",
            "entire R24-11 SWS document",
            "in-scope share",
            'href="architecture.svg">Open delivered stack SVG</a>',
        ):
            self.assertIn(expected, content)
        for stale in ("#868", "#886", "Open CAN stack SVG", "Newly landed M2 modules"):
            self.assertNotIn(stale, content)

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
        for badge in (
            "c-lines.svg",
            "c-branches.svg",
            "rust-core.svg",
            "ui-lines.svg",
            "python.svg",
        ):
            self.assertTrue((site / "coverage" / badge).is_file(), f"missing badge {badge}")
        self.assertFalse((site / "coverage/c/coverage-summary.json").exists())
        self.assertFalse((site / "coverage/c/gcov-warnings.txt").exists())
        self.assertFalse((site / "coverage/ui/lcov.info").exists())

    def test_footprint_reports_badge_and_sort_orders(self) -> None:
        _populate_all_reports(self.reports)
        site = self.scratch / "site"
        index = publish_coverage.assemble(self.reports, site / "coverage", commit="123456789abcd")
        self.assertIn("footprint/", self._inspect_and_verify_html(index).anchors)
        page = site / "footprint/index.html"
        self.assertIn("summary.json", self._inspect_and_verify_html(page).anchors)
        content = page.read_text(encoding="utf-8")
        for text in (
            "arm-none-eabi-gcc",
            "cortex-m4 / fpv4-sp-d16 / hard / -Os",
            "512 KiB PFlash / 60 KiB contiguous SRAM",
            "123456789abcd",
            "2,048 B reserved stack",
            "Linked probe",
            "1,234",
            "25.0%",
        ):
            self.assertIn(text, content)
        flash, ram = content.split('<div class="ram">')
        escaped = "Can&lt;&amp;&quot;"
        self.assertLess(flash.index(escaped), flash.index("autra_gendata"))
        self.assertLess(ram.index("autra_gendata"), ram.index(escaped))
        summary = json.loads(page.with_name("summary.json").read_text(encoding="utf-8"))
        self.assertEqual(summary["commit"], "123456789abcd")
        self.assertEqual(
            summary["budget"], publish_coverage.read_json(self.reports / FOOTPRINT)["budget"]
        )
        badge = page.with_name("badge-s32k144.svg")
        self.assertIn("Flash 1,234 B · SRAM 300 B", badge.read_text(encoding="utf-8"))
        publish_coverage._write_svg_badge(site, "escaped", 'A<&"', 'B<&"', "#444")
        self.assertIn(
            'aria-label="A&lt;&amp;&quot;: B&lt;&amp;&quot;"',
            (site / "escaped.svg").read_text(encoding="utf-8"),
        )

    def test_missing_footprint_strict_and_partial_rebuild(self) -> None:
        _populate_all_reports(self.reports)
        self.assertEqual(self._run_ratchet().returncode, 0)
        site = self.scratch / "site"
        (self.reports / FOOTPRINT).unlink()
        strict = self._run_ratchet()
        self.assertEqual(strict.returncode, 2)
        self.assertIn("s32k144.json", strict.stderr)
        self.assertTrue((site / "footprint/index.html").exists())
        self.assertEqual(self._run_ratchet("--allow-partial").returncode, 0)
        self.assertNotIn("footprint/", self._inspect_and_verify_html(site / "index.html").anchors)
        self.assertFalse(any((site / "footprint").iterdir()))

    def test_invalid_footprint_is_never_published(self) -> None:
        _populate_all_reports(self.reports)
        report = publish_coverage.read_json(self.reports / FOOTPRINT)
        for fields in (
            {"profile": "other"},
            {"passed": False},
            {"budget": {**report["budget"], "modules": []}},
        ):
            with self.subTest(fields=fields):
                _write_json(self.reports / FOOTPRINT, {**report, **fields})
                with self.assertRaisesRegex(ValueError, "s32k144.json"):
                    publish_coverage.assemble(
                        self.reports, self.scratch / "site/coverage", allow_partial=True
                    )
                self.assertFalse((self.scratch / "site").exists())

    def test_snapshot_requires_all_footprint_assets_before_reuse_and_publication(self) -> None:
        workflow = (ROOT / ".github/workflows/test-coverage.yml").read_text(encoding="utf-8")
        restore, jobs = workflow.split("  rust:\n", 1)
        self.assertIn("reused: ${{ steps.save.outcome == 'success' }}", restore)
        self.assertIn("if: steps.restore.outputs.complete == 'true'", restore)
        self.assertIn("continue-on-error: true", restore.split("id: save")[0])
        self.assertIn(
            "baremetal:\n    needs: restore\n    if: needs.restore.outputs.reused != 'true'", jobs
        )
        self.assertIn("needs.baremetal.result == 'success'", jobs)
        self.assertIn("tar -cf ../snapshot.tar index.html coverage footprint", jobs)
        for step in (restore, jobs):
            self.assertIn("footprint/{index.html,summary.json,badge-s32k144.svg}", step)

    def test_missing_architecture_diagrams_degrade_without_broken_links(self) -> None:
        _populate_all_reports(self.reports)
        site = self.scratch / "site-no-diagrams"

        index_path = publish_coverage.assemble(
            self.reports,
            site / "coverage",
            built_at="2026-12-09 08:33 UTC",
        )

        inspector = self._inspect_and_verify_html(index_path)
        self.assertEqual(inspector.images, ["footprint/badge-s32k144.svg"])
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
        self.assertIn("95.5%", content)
        self.assertIn("74%", content)
        self.assertNotRegex(content, r"(?<![\d.])0\.0%")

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

    def test_portal_brand_and_both_favicons_use_the_canonical_svg(self) -> None:
        source = (ROOT / "ui/public/logo-app.svg").read_text(encoding="utf-8")
        self.assertIn("M 64.00 48.56", source)
        self.assertIn("M 86.97 67.28", source)
        site = self.scratch / "site"
        updated_svg = source.replace("#FF9500", "#FFA000")
        self.assertNotEqual(updated_svg, source)
        logo = self.scratch / "logo-app.svg"
        logo.write_text(updated_svg, encoding="utf-8")
        for svg, asset in (
            (source, nullcontext()),
            (updated_svg, mock.patch.object(publish_coverage, "BRAND_LOGO_PATH", logo)),
        ):
            with self.subTest(updated=svg != source), asset:
                index = publish_coverage.assemble(
                    self.reports, site / "coverage", allow_partial=True
                )
                portal = index.read_text(encoding="utf-8")
                self.assertIn(f'<span class="brand-mark" aria-hidden="true">{svg}</span>', portal)
                self.assertNotIn("M16 6L25 25", portal)
                for page in (portal, (site / "coverage/index.html").read_text(encoding="utf-8")):
                    inspector = _HtmlLinkInspector()
                    inspector.feed(page)
                    icons = [unquote(href) for rel, href in inspector.links if rel == "icon"]
                    self.assertEqual(icons, [f"data:image/svg+xml,{svg}"])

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

    def _run_ratchet(self, *options: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [
                sys.executable,
                "-B",
                str(SCRIPT_PATH),
                str(self.reports),
                str(self.scratch / "site/coverage"),
                *options,
            ],
            env={**os.environ, "GITHUB_STEP_SUMMARY": str(self.scratch / "summary.md")},
            capture_output=True,
            text=True,
            check=False,
        )

    def _edit_summary(self, relative_path: str, *keys: str | int, value: float) -> None:
        path = self.reports / relative_path
        payload = json.loads(path.read_text(encoding="utf-8"))
        node = payload
        for key in keys[:-1]:
            node = node[key]
        node[keys[-1]] = value
        _write_json(path, payload)

    def test_all_suites_pass_at_or_above_default_floors(self) -> None:
        _populate_all_reports(self.reports)
        self._edit_summary(
            "coverage-c-linux/coverage-summary.json", "runtime", "line_percent", value=89.0
        )
        self._edit_summary(
            "coverage-c-linux/coverage-summary.json", "runtime", "branch_percent", value=74.5
        )
        self._edit_summary(
            "coverage-ui-linux/coverage-summary.json", "total", "branches", "pct", value=72.0
        )

        result = self._run_ratchet("--check-thresholds")

        self.assertEqual(result.returncode, 0, result.stderr)
        portal = (self.scratch / "site/index.html").read_text(encoding="utf-8")
        self.assertIn("Desktop (src-tauri)", portal)
        self.assertIn("<dt>Desktop lines</dt><dd><span>50.00%</span>", portal)
        self.assertIn("<dt>Desktop functions</dt><dd><span>60.00%</span>", portal)
        self.assertIn(
            "Rust workspace coverage",
            (self.scratch / "site/coverage/rust/index.html").read_text(encoding="utf-8"),
        )
        for floor in (89.0, 83.0, 80.0, 73.0):
            self.assertIn(f"Ratchet floor: ≥ {floor:.1f}%", portal)
        self.assertFalse((self.scratch / "summary.md").exists())

    def test_generated_c_cannot_mask_a_runtime_regression_or_change_badges(self) -> None:
        _populate_c_report(self.reports)
        path = "coverage-c-linux/coverage-summary.json"
        for metric in ("line_percent", "branch_percent"):
            self._edit_summary(path, "generated", metric, value=100.0)
        self._edit_summary(path, "runtime", "branch_percent", value=48.0)
        result = self._run_ratchet("--allow-partial")
        self.assertEqual(result.returncode, 1)
        self.assertIn("| c | branch_percent | actual 48.0%", result.stderr)
        for metric, expected in (("lines", "95.5"), ("branches", "48.0")):
            badge = self.scratch / f"site/coverage/c-{metric}.svg"
            self.assertIn(f"C {metric}: {expected}%", badge.read_text(encoding="utf-8"))

    def test_failed_floors_report_every_regression_and_keep_html(self) -> None:
        _populate_all_reports(self.reports)
        self._edit_summary(
            "coverage-c-linux/coverage-summary.json", "runtime", "line_percent", value=88.0
        )
        self._edit_summary(
            "coverage-c-linux/coverage-summary.json", "runtime", "branch_percent", value=73.5
        )
        self._edit_summary(
            "coverage-rust-linux/core/coverage.json",
            "data",
            0,
            "totals",
            "lines",
            "percent",
            value=82.0,
        )
        self._edit_summary(
            "coverage-rust-linux/core/coverage.json",
            "data",
            0,
            "totals",
            "functions",
            "percent",
            value=77.0,
        )
        self._edit_summary(
            "coverage-ui-linux/coverage-summary.json", "total", "lines", "pct", value=79.0
        )
        self._edit_summary(
            "coverage-ui-linux/coverage-summary.json", "total", "branches", "pct", value=71.0
        )
        # The combined display string rounds differently. Use the numeric measurement.
        self._edit_summary(
            "coverage-python-linux/coverage.json", "totals", "percent_covered", value=72.99
        )
        self._edit_summary(
            "coverage-python-linux/coverage.json", "totals", "percent_branches_covered", value=67.0
        )
        summary_path = self.scratch / "summary.md"
        summary_path.write_text("Existing summary\n", encoding="utf-8")

        result = self._run_ratchet()

        self.assertEqual(result.returncode, 1, result.stderr)
        summary = summary_path.read_text(encoding="utf-8")
        self.assertEqual(summary, f"Existing summary\n\n{result.stderr}")
        for diagnostic in (
            "| c | line_percent | actual 88.0% < floor 89.0% (delta -1.0 pp)",
            "| c | branch_percent | actual 73.5% < floor 74.5% (delta -1.0 pp)",
            "| rust | lines_percent | actual 82.0% < floor 83.0% (delta -1.0 pp)",
            "| rust | functions_percent | actual 77.0% < floor 78.0% (delta -1.0 pp)",
            "| ui | lines_percent | actual 79.0% < floor 80.0% (delta -1.0 pp)",
            "| ui | branches_percent | actual 71.0% < floor 72.0% (delta -1.0 pp)",
            "| python | combined_percent | actual 72.99% < floor 73.0% (delta -0.01 pp)",
            "| python | branches_percent | actual 67.0% < floor 68.0% (delta -1.0 pp)",
        ):
            self.assertIn(diagnostic, result.stderr)
        site = self.scratch / "site"
        inspector = self._inspect_and_verify_html(site / "index.html")
        for slug in ("c", "rust", "ui", "python"):
            self.assertIn(f"coverage/{slug}/", inspector.anchors)

    def test_partial_checks_available_suite_and_supports_opt_out(self) -> None:
        _populate_c_report(self.reports)
        self.assertEqual(self._run_ratchet("--allow-partial").returncode, 0)
        self._edit_summary(
            "coverage-c-linux/coverage-summary.json", "runtime", "branch_percent", value=47.0
        )

        result = self._run_ratchet("--allow-partial")

        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("| c | branch_percent | actual 47.0% < floor 74.5%", result.stderr)
        for slug in ("rust", "ui", "python"):
            self.assertNotIn(f"| {slug} |", result.stderr)
        portal = (self.scratch / "site/index.html").read_text(encoding="utf-8")
        self.assertEqual(portal.count('class="suite-card is-unavailable"'), 3)

        result = self._run_ratchet("--allow-partial", "--no-check-thresholds")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(
            "Ratchet floor: ≥ 89.0%", (self.scratch / "site/index.html").read_text(encoding="utf-8")
        )

    def test_threshold_override_applies_to_comparison_and_card(self) -> None:
        _populate_c_report(self.reports)
        path = self.scratch / "thresholds.json"
        _write_json(
            path,
            {**publish_coverage.COVERAGE_FLOORS, "c": {"branch_percent": 49, "line_percent": 96}},
        )

        result = self._run_ratchet("--allow-partial", "--thresholds", str(path))

        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("| c | line_percent | actual 95.5% < floor 96.0%", result.stderr)
        self.assertIn(
            "Ratchet floor: ≥ 96.0%", (self.scratch / "site/index.html").read_text(encoding="utf-8")
        )

    def test_invalid_threshold_config_fails_before_output_even_in_partial_mode(self) -> None:
        defaults = publish_coverage.COVERAGE_FLOORS
        cases = [
            ([], "must be a JSON object"),
            ({**defaults, "typo_suite": {}}, "typo_suite"),
            ({**defaults, "ui": {"lines_percent": 85, "typo_metric": 80}}, "typo_metric"),
            ({**defaults, "rust": {"lines_percent": 83}}, "functions_percent"),
            *[
                (
                    {**defaults, "ui": {"lines_percent": value, "branches_percent": 72}},
                    "ui / lines_percent",
                )
                for value in (-1, 101, float("inf"), float("nan"), True, "80")
            ],
        ]
        path = self.scratch / "thresholds.json"
        for config, diagnostic in cases:
            with self.subTest(config=config):
                _write_json(path, config)
                result = self._run_ratchet("--allow-partial", "--thresholds", str(path))
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertIn(str(path), result.stderr)
                self.assertIn(diagnostic, result.stderr)
                self.assertFalse((self.scratch / "site").exists())

    def test_available_suite_cannot_silently_omit_a_gated_metric(self) -> None:
        _populate_ui_report(self.reports)
        path = self.reports / "coverage-ui-linux/coverage-summary.json"
        payload = json.loads(path.read_text(encoding="utf-8"))
        del payload["total"]["branches"]
        _write_json(path, payload)

        result = self._run_ratchet("--allow-partial")

        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn("ui / branches_percent", result.stderr)
        self.assertFalse((self.scratch / "site").exists())


if __name__ == "__main__":
    unittest.main()
