"""Documentation gates reject independent negative and boundary fixtures."""

import json
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from autosar_tooling import documentation as docs
from autosar_tooling import quality


class DocumentationTests(unittest.TestCase):
    def fixture(self, files):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        for name, text in files.items():
            target = root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text, encoding="utf-8")
        return root, [Path(name) for name in files]

    def test_links_check_targets_anchors_references_images_and_html(self):
        root, paths = self.fixture(
            {
                "README.md": '[title](docs/page.md#中文-code--value)\n[again][ref]\n[ref]: docs/page.md#same-1\n![asset](a%20b.png)\n<a href="docs/page.md#manual">x</a>\n[dir](docs/)\n',
                "docs/page.md": '# 中文 `Code` & Value\n# Same\n# Same\n<a id="manual"></a>\n',
                "a b.png": "",
            }
        )
        self.assertEqual(docs.link_errors(root, paths), [])
        (root / "README.md").write_text(
            '[bad](missing.md)\n[bad](docs/page.md#absent)\n[x][undefined]\n<img src="missing.png">\n',
            encoding="utf-8",
        )
        errors = docs.link_errors(root, paths)
        self.assertEqual(len(errors), 4, errors)
        for number, error in enumerate(errors, 1):
            self.assertTrue(error.startswith(f"README.md:{number}:"), errors)
        self.assertIn("missing link anchor", errors[1])

    def test_code_external_and_excluded_snapshots_do_not_create_links(self):
        root, paths = self.fixture(
            {
                "README.md": "```md\n[example](missing.md)\n```\n`[example](missing.md)`\n<!-- [example](missing.md) -->\n[web](https://example.com/no) [mail](mailto:x@y)\n",
                "third_party/upstream.md": "[old](missing.md)",
            }
        )
        self.assertEqual(docs.link_errors(root, paths), [])

    def test_deleted_untracked_ignored_and_outside_targets(self):
        root, paths = self.fixture(
            {
                "README.md": "[gone](gone.md)\n[out](../../outside)\n",
                "gone.md": "# Was here",
            }
        )
        (root / "gone.md").unlink()
        errors = docs.link_errors(root, paths)
        self.assertEqual(len(errors), 2)
        self.assertIn("missing link target", errors[0])
        self.assertIn("leaves repository", errors[1])
        (root / "gone.md").write_text("# Local ignored copy", encoding="utf-8")
        self.assertEqual(len(docs.link_errors(root, [Path("README.md")])), 2)

    def test_duplicate_setext_explicit_and_unicode_anchors(self):
        self.assertEqual(
            docs.anchors('# A\n# A\n# A-1\n标题\n====\n<a name="manual"></a>'),
            {"a", "a-1", "a-1-1", "标题", "manual"},
        )

    def test_list_continuation_is_prose_but_relative_code_indentation_is_not(self):
        root, paths = self.fixture(
            {
                "README.md": "1.  Parent\n\n    [child](missing.md)\n\n        [code](ignored.md)\n\n    - Nested\n\n      [nested](also-missing.md)\n\n          [code](ignored.md)\n"
            }
        )
        errors = docs.link_errors(root, paths)
        self.assertEqual(len(errors), 2, errors)
        self.assertIn("README.md:3: missing link target: missing.md", errors)
        self.assertIn("README.md:9: missing link target: also-missing.md", errors)
        root.joinpath("README.md").write_text(
            "    [code](ignored.md)\n", encoding="utf-8"
        )
        self.assertEqual(docs.link_errors(root, paths), [])

    def test_list_fenced_example_is_code(self):
        root, paths = self.fixture(
            {
                "README.md": "- ```md\n  [code](ignored.md)\n  ```\n\n  [prose](missing.md)\n"
            }
        )
        self.assertEqual(
            docs.link_errors(root, paths),
            ["README.md:5: missing link target: missing.md"],
        )

    def test_heading_inline_formatting_preserves_text_and_rejects_wrong_slug(self):
        root, paths = self.fixture(
            {
                "README.md": "# _Hello_\n# `<thing>`\n# `snake_case`\n# snake_case\n```md\n# Hidden\n```\n[jump](#hello) [jump](#thing) [jump](#snake_case) [jump](#snake_case-1)\n"
            }
        )
        self.assertEqual(docs.link_errors(root, paths), [])
        with root.joinpath("README.md").open("a", encoding="utf-8") as output:
            output.write("[bad](#_hello_) [bad](#hidden)\n")
        errors = docs.link_errors(root, paths)
        self.assertEqual(len(errors), 2, errors)
        self.assertIn("missing link anchor: #_hello_", errors[0])
        self.assertIn("missing link anchor: #hidden", errors[1])

    def test_markdown_destination_escapes_are_decoded_but_html_is_literal(self):
        root, paths = self.fixture(
            {
                "README.md": r"[jump](file\(v1\).md)"
                + "\n"
                + r"[jump][ref]"
                + "\n"
                + r"[ref]: file\(v1\).md"
                + "\n",
                "file(v1).md": "# File",
            }
        )
        self.assertEqual(docs.link_errors(root, paths), [])
        self.assertEqual(
            list(docs.links(r'<a href="file\(v1\).md">literal</a>')),
            [(1, r"file\(v1\).md")],
        )

    def test_links_handle_nested_brackets_and_adversarial_input_in_linear_time(self):
        self.assertEqual(
            list(docs.links("[outer [inner]](docs/page.md \"title\")\n[ok](a(1).md)\n")),
            [(1, "docs/page.md"), (2, "a(1).md")],
        )
        adversarial_inputs = [
            "[[a]" * 5000,
            "[" * 5000 + "]" * 5000,
            "[" * 5000 + "]" * 5000 + "(unclosed",
            "[a](" * 5000,
            "<a " * 5000,
            "<a " * 5000 + ">",
            '<a href="' + "<a " * 5000 + ">",
            '<a x="' * 5000 + ">",
        ]
        for payload in adversarial_inputs:
            with self.subTest(prefix=payload[:16]):
                started = time.perf_counter()
                self.assertEqual(list(docs.links(payload)), [])
                elapsed_ms = (time.perf_counter() - started) * 1000.0
                self.assertLess(elapsed_ms, 500.0)

    def test_links_cover_nested_images_multiline_targets_quoted_html_and_escapes(self):
        root, paths = self.fixture(
            {
                "README.md": (
                    "[![preview](missing.png)](https://example.org)\n"
                    "[link](\nmissing-multiline.md\n)\n"
                    '[titled](\n<missing-angled.md>\n"line 1"\n)\n'
                    '<a href="missing>file.md">html</a>\n'
                    "[anchor][escaped\\[bracket]\n"
                    "[escaped\\[bracket]: missing-ref.md\n"
                    '[escaped-quote](missing-title.md "a \\"quote\\" here")\n'
                ),
            }
        )
        self.assertEqual(
            list(docs.links((root / "README.md").read_text(encoding="utf-8"))),
            [
                (1, "https://example.org"),
                (1, "missing.png"),
                (2, "missing-multiline.md"),
                (5, "missing-angled.md"),
                (9, "missing>file.md"),
                (10, "missing-ref.md"),
                (12, "missing-title.md"),
            ],
        )
        errors = docs.link_errors(root, paths)
        self.assertEqual(len(errors), 6, errors)
        self.assertIn("README.md:1: missing link target: missing.png", errors[0])
        self.assertIn("README.md:2: missing link target: missing-multiline.md", errors[1])
        self.assertIn("README.md:5: missing link target: missing-angled.md", errors[2])
        self.assertIn("README.md:9: missing link target: missing>file.md", errors[3])
        self.assertIn("README.md:10: missing link target: missing-ref.md", errors[4])
        self.assertIn("README.md:12: missing link target: missing-title.md", errors[5])

    def test_escaped_opening_bracket_is_not_treated_as_link(self):
        self.assertEqual(list(docs.links(r"\[not-a-link](missing.md)")), [])
        self.assertEqual(list(docs.links(r"\\[is-a-link](ok.md)")), [(1, "ok.md")])
        self.assertEqual(
            list(docs.links(r"[escaped\]label](ok.md)")), [(1, "ok.md")]
        )

    def test_bilingual_only_public_root_pairs_and_all_change_kinds(self):
        english, chinese = Path("README.md"), Path("README.zh-CN.md")
        known = {english, chinese, Path("CONTRIBUTING.md"), Path("CONTRIBUTING.zh-CN.md"), Path("CHANGELOG.md"), Path("docs/a.md")}
        self.assertEqual(docs.bilingual_errors({english, chinese}, known), [])
        self.assertEqual(
            docs.bilingual_errors({Path("CONTRIBUTING.md"), Path("CHANGELOG.md"), Path("docs/a.md")}, known), []
        )
        for changed, partner in ((english, chinese), (chinese, english)):
            self.assertEqual(
                docs.bilingual_errors({changed}, known),
                [f"{changed}: bilingual document must change together with {partner}"],
            )

    def test_changelog_added_lines_only_groups_suffix_and_continuations(self):
        source = "# Changelog\n## Unreleased\n- legacy\n### Added\n- New tool (#174)\n  continued\n### Other\n- Bad group (#2)\n### Fixed\n- No number\n## 1.0\n- No group (#3)\n"
        self.assertEqual(docs.changelog_errors(source, {5}), [])
        errors = docs.changelog_errors(source, {5, 6, 8, 10, 12})
        self.assertEqual([int(error.split(":")[1]) for error in errors], [6, 8, 10, 12])
        for group in ("Breaking", "Added", "Changed", "Fixed"):
            self.assertEqual(
                docs.changelog_errors(f"### {group}\n- Entry (#123)\n", {1, 2}), []
            )
        self.assertTrue(docs.changelog_errors("### Added\n- Entry (#1).\n", {2}))

    def test_official_manifest_names_patterns_and_non_explanations(self):
        root, paths = self.fixture(
            {
                "core/resources/official.json": json.dumps(
                    [{"path": "downloads/custom.zip"}]
                ),
                "elsewhere/custom.zip": "",
                "elsewhere/AUTOSAR_CP_SWS_Test.pdf": "",
                "AUTOSAR_FO_test.ZIP": "",
                "AUTOSAR_AP_Test.pdf": "",
                "docs/official/cache.xml": "",
                "docs/official/README.md": "# Instructions",
                "runtime/test.pdf": "",
            }
        )
        errors = docs.official_errors(root, paths)
        self.assertEqual(len(errors), 5, errors)
        self.assertTrue(
            all("must remain outside version control" in error for error in errors)
        )

    def test_real_git_baseline_includes_committed_staged_pending_deleted_and_untracked(
        self,
    ):
        root, _ = self.fixture(
            {
                "README.md": "# Hello\n",
                "README.zh-CN.md": "# 你好\n",
                "CHANGELOG.md": "# Changelog\n- old\n",
                "core/resources/official.json": "[]",
            }
        )

        def git(*args):
            return subprocess.check_output(
                ["git", "-c", "user.name=t", "-c", "user.email=t@t", *args],
                cwd=root,
                text=True,
            ).strip()

        git("init", "--quiet")
        git("add", ".")
        git("commit", "--quiet", "-m", "base")
        base = git("rev-parse", "HEAD")
        (root / "README.md").write_text("# Updated\n", encoding="utf-8")
        git("add", "README.md")
        git("commit", "--quiet", "-m", "topic")
        with patch.object(quality, "ROOT", root):
            self.assertEqual(len(docs.check(base)), 1)
            (root / "README.zh-CN.md").write_text("# 更新\n", encoding="utf-8")
            self.assertEqual(docs.check(base), [])
            (root / "CHANGELOG.md").write_text(
                "# Changelog\n- old\n### Fixed\n- Good (#174)\n", encoding="utf-8"
            )
            self.assertEqual(docs.check(base), [])
            (root / "AUTOSAR_CP_Test.pdf").write_text("not committed yet", encoding="utf-8")
            self.assertEqual(len(docs.check(base)), 1)
            (root / "AUTOSAR_CP_Test.pdf").unlink()
            (root / "README.zh-CN.md").unlink()
            self.assertEqual(docs.check(base), [])
            (root / "README.md").write_text("# Hello\n", encoding="utf-8")
            # Deleting only the Chinese half cannot erase the known baseline pair.
            self.assertEqual(len(docs.check(base)), 1)


if __name__ == "__main__":
    unittest.main()
