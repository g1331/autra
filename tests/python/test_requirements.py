"""Regression tests for inline requirement dispositions."""

import io
import json
import tempfile
import time
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from autosar_tooling import requirements


class InlineRequirementsTests(unittest.TestCase):
    prefixes = frozenset({"SWS_DEMO_", "SWS_DEMO_CONSTR_", "CONSTR_", "ECUC_DEMO_"})

    def scan(self, source, path="tests/demo.c", prefixes=None):
        return requirements.scan(source, path, prefixes or self.prefixes)

    def test_definition_identifiers_are_verified_once(self):
        for path, source in [
            ("tests/c/demo.c", "static void test_SWS_Demo_00001_sws_demo_00002(void) {}"),
            ("core/tests/demo.rs", "fn test_SWS_Demo_00001_sws_demo_00002() {}"),
            (
                "core/tests/demo.rs",
                "#[test]\n#[inline]\nfn checks_SWS_Demo_00001_SWS_Demo_00002() {}",
            ),
            (
                "tests/python/demo.py",
                "    def test_SWS_Demo_00001_sws_demo_00002(self):\n        pass",
            ),
        ]:
            with self.subTest(path=path, source=source):
                citations = self.scan(source, path).citations
                self.assertEqual(
                    [(item.identifier, item.category, item.module) for item in citations],
                    [("SWS_DEMO_00001", "verified", None), ("SWS_DEMO_00002", "verified", None)],
                )

    def test_calls_prototypes_helpers_and_commented_definitions_only_cite(self):
        citations = self.scan(
            "void test_SWS_Demo_00001(void);\n"
            "/*\nvoid test_SWS_Demo_00002(void) {}\n*/\n"
            "void helper_SWS_Demo_00003(void) { test_SWS_Demo_00001(); }\n"
            "void test_SWS_Demo_00001extra(void) {}"
        ).citations
        self.assertEqual(
            [(item.identifier, item.category) for item in citations],
            [
                ("SWS_DEMO_00001", None),
                ("SWS_DEMO_00002", None),
                ("SWS_DEMO_00003", None),
                ("SWS_DEMO_00001", None),
            ],
        )

    def test_definition_and_helper_identifiers_are_checked_for_staleness(self):
        specification = requirements.Specification({}, frozenset())
        found = self.scan(
            "void test_SWS_Demo_99999_bad(void) {}\nvoid helper_SWS_Demo_99998(void) {}"
        )
        _, _, stale, _ = requirements.account(specification, found)
        self.assertEqual(
            [(item.identifier, item.line) for item in stale],
            [("SWS_DEMO_99999", 1), ("SWS_DEMO_99998", 2)],
        )

    def test_rust_declarations_and_raw_strings_are_not_test_definitions(self):
        found = self.scan(
            "trait Fixture {\n    fn test_SWS_Demo_00001();\n}\n"
            'const EXAMPLE: &str = r#"\nfn test_SWS_Demo_00002() {}\n"#;\n',
            "core/tests/demo.rs",
        )
        self.assertEqual(
            [(item.identifier, item.category) for item in found.citations],
            [("SWS_DEMO_00001", None), ("SWS_DEMO_00002", None)],
        )

    def test_constraint_prefix_does_not_claim_a_module_constraint(self):
        source = "void test_SWS_Demo_CONSTR_00001_CONSTR_00002(void) {}"
        self.assertEqual(
            [item.identifier for item in self.scan(source).citations],
            ["SWS_DEMO_CONSTR_00001", "CONSTR_00002"],
        )
        self.assertEqual(
            [item.identifier for item in self.scan(source, prefixes={"CONSTR_"}).citations],
            ["CONSTR_00002"],
        )

    def test_inline_rejects_are_dispositions_and_rejection_evidence(self):
        found = self.scan(
            "// Rejects: ECUC_Demo_00010 => SWS_Demo_00001\n"
            "// Rejects[Demo]: `ECUC_Demo_00011`,\r\n"
            "// ECUC_Demo_00012 => `SWS_Demo_00002`,\r\n"
            "// SWS_Demo_00004–00006,\r\n"
            "// 00008\r\n"
            "// Rejects: ECUC_Demo_00013–00014\n",
            "core/tests/demo.rs",
        )
        self.assertEqual(found.rejected, {f"ECUC_DEMO_{number:05}" for number in range(10, 15)})
        self.assertEqual(
            [
                (item.identifier, item.module, item.interior)
                for item in found.citations
                if item.category == "configuration"
            ],
            [
                ("SWS_DEMO_00001", None, False),
                ("SWS_DEMO_00002", "Demo", False),
                ("SWS_DEMO_00004", "Demo", False),
                ("SWS_DEMO_00005", "Demo", True),
                ("SWS_DEMO_00006", "Demo", False),
                ("SWS_DEMO_00008", "Demo", False),
            ],
        )
        self.assertEqual(
            found.conditions,
            [
                requirements.Condition("core/tests/demo.rs", 1, ("ECUC_DEMO_00010",)),
                requirements.Condition(
                    "core/tests/demo.rs", 2, ("ECUC_DEMO_00011", "ECUC_DEMO_00012")
                ),
            ],
        )

    def test_inline_configuration_needs_the_rejection_test_and_its_parameter(self):
        identifier = "SWS_DEMO_00001"
        specification = requirements.Specification({identifier: (identifier, "valid")}, frozenset())
        path = "tests/demo.c"
        good = self.scan(
            "// Rejects[Demo]: ECUC_Demo_00010 => SWS_Other_00010, SWS_Demo_00001",
            path,
            {"SWS_DEMO_"},
        )
        self.assertEqual(requirements.account(specification, good, "Demo")[1:], ([], [], []))
        self.assertEqual(requirements.account(specification, good, "Other")[1], [identifier])
        removed = self.scan("", path)
        self.assertEqual(requirements.account(specification, removed, "Demo")[1], [identifier])
        missing = self.scan("\n// Rejects: => SWS_Demo_00001", path)
        self.assertEqual(
            requirements.account(specification, missing)[3],
            [(requirements.Condition(path, 2, ()), "names no ECUC parameter")],
        )

    def test_rust_multi_attribute_and_multiline_test_definitions(self):
        cases = [
            (
                (
                    "#[test]\n"
                    '#[should_panic(expected = "bad ]#[ input")]\n'
                    "#[ignore]\n"
                    '#[cfg(all(test, not(target_os = "macos")))]\n'
                    "#[allow(dead_code, clippy::all)]\n"
                    "fn checks_SWS_Demo_00001() {}\n"
                ),
                [("SWS_DEMO_00001", None)],
            ),
            (
                (
                    '#[cfg(feature = "native")]\n'
                    "#[test]\n"
                    "#[should_panic(\n"
                    '    expected = "invalid config"\n'
                    ")]\n"
                    "pub(crate) fn checks_SWS_Demo_00001() -> Result<(), ()> { Ok(()) }\n"
                ),
                [("SWS_DEMO_00001", "verified")],
            ),
            (
                ("#[test] #[ignore] #[allow(unused)]\nfn checks_SWS_Demo_00001() {}\n"),
                [("SWS_DEMO_00001", None)],
            ),
            (
                (
                    "#[cfg(test)]\n"
                    "mod tests {\n"
                    "    #[test]\n"
                    "    /// Doc comment between attribute and function.\n"
                    "    fn checks_SWS_Demo_00001() {}\n"
                    "}\n"
                ),
                [("SWS_DEMO_00001", "verified")],
            ),
            (
                ("#[test]\nconst NOT_A_FN: usize = 1;\nfn helper_SWS_Demo_00001() {}\n"),
                [("SWS_DEMO_00001", None)],
            ),
        ]
        for source, expected in cases:
            with self.subTest(source=source):
                found = self.scan(source, "core/tests/demo.rs")
                self.assertEqual(
                    [(item.identifier, item.category) for item in found.citations], expected
                )

    def test_rust_test_definition_scan_is_linear_on_adversarial_attribute_input(self):
        adversarial_cases = [
            (
                "#[test]" + "]#[" * 25_000 + "\nfn helper_SWS_Demo_00001() {}\n",
                [("SWS_DEMO_00001", None)],
            ),
            (
                "#[test]\n" + "]#[" * 25_000 + "\nfn helper_SWS_Demo_00001() {}\n",
                [("SWS_DEMO_00001", None)],
            ),
            (
                "#[test]" + "#[a]" * 10_000 + "\nfn checks_SWS_Demo_00001() {}\n",
                [("SWS_DEMO_00001", "verified")],
            ),
            ("#[test]\n" + "#[" * 10_000 + "\n// SWS_Demo_00001\n", [("SWS_DEMO_00001", None)]),
        ]
        for source, expected in adversarial_cases:
            with self.subTest(prefix=source[:24]):
                started = time.monotonic()
                found = self.scan(source, "core/tests/demo.rs")
                elapsed = time.monotonic() - started
                self.assertLess(elapsed, 1.0, f"adversarial Rust scan took {elapsed:.3f}s")
                self.assertEqual(
                    [(item.identifier, item.category) for item in found.citations], expected
                )

    def test_collect_skips_scanner_self_tests_but_scans_real_tests(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "docs/standards").mkdir(parents=True)
            (root / "core/tests").mkdir(parents=True)
            (root / "tests/python").mkdir(parents=True)
            (root / "tests/python/test_requirements.py").write_text(
                "CONSTR_00002\n", encoding="utf-8"
            )
            (root / "tests/python/test_development.py").write_text(
                "CONSTR_00002\n", encoding="utf-8"
            )
            (root / "tests/python/test_other.py").write_text(
                "# Verifies: CONSTR_00003\n", encoding="utf-8"
            )
            (root / "core/tests/demo.rs").write_text(
                "// Verifies: CONSTR_00004\n", encoding="utf-8"
            )
            found = requirements.collect(root, {"CONSTR_"})
            self.assertEqual(
                [(item.path, item.identifier, item.category) for item in found.citations],
                [
                    ("core/tests/demo.rs", "CONSTR_00004", "verified"),
                    ("tests/python/test_other.py", "CONSTR_00003", "verified"),
                ],
            )

    def test_ignored_markers_and_ignored_function_names_cannot_prove_requirements(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "core/tests/suite.rs"
            path.parent.mkdir(parents=True)
            for source in (
                '// Verifies: SWS_Demo_00001\n#[ignore = "later"]\n#[test]\nfn demo() {}',
                "#[test]\n// Rejects: ECUC_Demo_00002 => SWS_Demo_00001\n#[ignore]\nfn demo() {}",
                "#[test] #[ignore] fn demo() { // Verifies: SWS_Demo_00001\n}",
            ):
                path.write_text(source, encoding="utf-8")
                self.assertIn("ignored test", next(requirements.evidence_errors(root)))
                found = self.scan(source, "core/tests/suite.rs")
                self.assertFalse(found.rejected)
                self.assertFalse(any(c.category for c in found.citations))
            path.write_text(
                "#[ignore] fn old() {}\n// Verifies: SWS_Demo_00001\n#[test] fn ok() {}",
                encoding="utf-8",
            )
            self.assertEqual(list(requirements.evidence_errors(root)), [])

    def test_markers_must_be_in_reachable_suites(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for relative in (
                "core/tests/it/case.rs",
                "core/tests/fixtures/bsw-contracts/probe.c",
                "tests/c/demo.c",
                "tests/python/native/helper.py",
            ):
                path = root / relative
                path.parent.mkdir(parents=True)
                path.write_text("Rejects: ECUC_Demo_00001 => SWS_Demo_00001", encoding="utf-8")
            self.assertEqual(len(list(requirements.evidence_errors(root))), 4)
            (root / "core/tests/it/main.rs").write_text(
                'mod case;\nconst INPUT: &str = "probe.c";', encoding="utf-8"
            )
            (root / "tests/c/CMakeLists.txt").write_text(
                "add_executable(demo demo.c)\nadd_test(NAME demo COMMAND demo)", encoding="utf-8"
            )
            (root / "tests/python/native/test_suite.py").write_text(
                "import helper", encoding="utf-8"
            )
            self.assertEqual(list(requirements.evidence_errors(root)), [])
            (root / "core/tests/it/main.rs").write_text("// mod case;", encoding="utf-8")
            self.assertEqual(len(list(requirements.evidence_errors(root))), 2)

    def test_shared_review_counts_only_named_modules_and_splits_test_percentage(self):
        spec = requirements.Specification(
            {key: (key, "valid") for key in ["SWS_DEMO_00001", "SWS_DEMO_00002"]}, frozenset()
        )
        found = self.scan("已核对（demo.c）[A,B]：SWS_Demo_00001、00002", "docs/standards/demo.md")
        found.citations.extend(self.scan("// Verifies[A]: SWS_Demo_00001").citations)
        self.assertEqual(len(requirements.account(spec, found, "C")[1]), 2)
        self.assertEqual(requirements.account(spec, found, "B")[0]["inspected"], 2)
        with patch("builtins.print") as output:
            self.assertEqual(requirements.report("Demo", spec, found, False, "A"), 0)
        self.assertIn("verified 50.00%; inspected 50.00%", output.call_args.args[0])

    def test_github_gap_check_is_opt_in_and_deduplicated(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(requirements.subprocess, "run") as run,
        ):
            root = Path(directory)
            docs = root / requirements.STANDARDS
            docs.mkdir(parents=True)
            (docs / "demo.md").write_text(
                "差距 #7[A,B]：SWS_Demo_00001\n差距 #7：SWS_Demo_00002", encoding="utf-8"
            )
            with (
                patch.object(requirements, "check_catalogs", return_value=0),
                patch.object(requirements, "delivered_errors", return_value=[]),
            ):
                self.assertEqual(requirements.check_all(root), 0)
                run.assert_not_called()
                run.return_value.stdout = "open\n"
                self.assertEqual(requirements.check_all(root, check_gaps_github=True), 0)
                run.assert_called_once()
                run.return_value.stdout = "closed\n"
                self.assertIn("gap #7 is closed", next(requirements.github_gap_errors(root)))
                run.side_effect = OSError("offline")
                self.assertIn("cannot check #7", next(requirements.github_gap_errors(root)))

    def test_mutually_exclusive_disposition_overlaps_fail_reporting(self):
        item = "SWS_DEMO_00001"
        spec = requirements.Specification({item: (item, "valid")}, frozenset({"ECUC_DEMO_00010"}))
        sources_by_category = {
            "verified": ("tests/c/demo.c", "// Verifies: SWS_Demo_00001\n"),
            "inspected": ("docs/standards/demo.md", "已核对（demo.c）：SWS_Demo_00001\n"),
            "configuration": (
                "core/tests/demo.rs",
                "// Rejects: ECUC_Demo_00010 => SWS_Demo_00001\n",
            ),
            "owner": ("docs/standards/demo.md", "不适用（归属：集成方）：SWS_Demo_00001\n"),
            "gap": ("docs/standards/demo.md", "差距 #1102：SWS_Demo_00001\n"),
        }
        forbidden_pairs = [
            ("verified", "configuration"),
            ("verified", "owner"),
            ("verified", "gap"),
            ("inspected", "configuration"),
            ("inspected", "owner"),
            ("inspected", "gap"),
            ("configuration", "owner"),
            ("configuration", "gap"),
            ("owner", "gap"),
        ]
        for first, second in forbidden_pairs:
            with self.subTest(first=first, second=second):
                path_a, src_a = sources_by_category[first]
                path_b, src_b = sources_by_category[second]
                scan_a = self.scan(src_a, path_a)
                scan_b = self.scan(src_b, path_b)
                combined = requirements.Scan(
                    scan_a.citations + scan_b.citations,
                    scan_a.conditions + scan_b.conditions,
                    scan_a.rejected | scan_b.rejected,
                )
                conflicts = requirements.overlaps(spec, combined)
                self.assertEqual(len(conflicts), 1)
                self.assertEqual(conflicts[0].identifier, item)
                self.assertEqual(
                    [category for category, _ in conflicts[0].categories], [first, second]
                )
                output = io.StringIO()
                with redirect_stdout(output):
                    status = requirements.report("SWS_Demo", spec, combined, stale_only=False)
                self.assertEqual(status, 1)
                self.assertIn("0 stale citations", output.getvalue())
                self.assertIn("Overlapping mutually exclusive dispositions:", output.getvalue())
                self.assertIn(requirements.CATEGORIES[first], output.getvalue())
                self.assertIn(requirements.CATEGORIES[second], output.getvalue())

    def test_verified_and_inspected_deduplication_and_same_bucket_citations_pass(self):
        item = "SWS_DEMO_00001"
        spec = requirements.Specification({item: (item, "valid")}, frozenset({"ECUC_DEMO_00010"}))
        verified_scan = self.scan("// Verifies: SWS_Demo_00001\n", "tests/c/demo.c")
        inspected_scan = self.scan("已核对（demo.c）：SWS_Demo_00001\n", "docs/standards/demo.md")
        combined = requirements.Scan(verified_scan.citations + inspected_scan.citations, [], set())
        self.assertEqual(requirements.overlaps(spec, combined), [])
        output = io.StringIO()
        with redirect_stdout(output):
            status = requirements.report("SWS_Demo", spec, combined, stale_only=False)
        self.assertEqual(status, 0, output.getvalue())
        self.assertIn("verified 1, inspected 0", output.getvalue())

        # Same-bucket citations (both configuration: docs + Rejects:) must also pass.
        doc_cfg = self.scan(
            "不适用（配置：ECUC_Demo_00010）：SWS_Demo_00001\n", "docs/standards/demo.md"
        )
        test_cfg = self.scan(
            "// Rejects: ECUC_Demo_00010 => SWS_Demo_00001\n", "core/tests/demo.rs"
        )
        cfg_combined = requirements.Scan(
            doc_cfg.citations + test_cfg.citations,
            doc_cfg.conditions + test_cfg.conditions,
            doc_cfg.rejected | test_cfg.rejected,
        )
        self.assertEqual(requirements.overlaps(spec, cfg_combined), [])
        output = io.StringIO()
        with redirect_stdout(output):
            status = requirements.report("SWS_Demo", spec, cfg_combined, stale_only=False)
        self.assertEqual(status, 0, output.getvalue())

    def test_overlap_gate_respects_general_module_scope_and_blocks_check_catalogs(self):
        item = "SWS_DEMO_00001"
        spec = requirements.Specification({item: (item, "valid")}, frozenset())
        # Distinct modules on a general document do not conflict; wildcard + module conflict does.
        separate = requirements.Scan(
            self.scan("// Verifies[CanIf]: SWS_Demo_00001\n", "tests/c/a.c").citations
            + self.scan("差距 #1102[Fls]：SWS_Demo_00001\n", "docs/standards/a.md").citations,
            [],
            set(),
        )
        self.assertEqual(requirements.overlaps(spec, separate, "CanIf"), [])
        self.assertEqual(requirements.overlaps(spec, separate, "Fls"), [])

        wildcard_conflict = requirements.Scan(
            self.scan("// Verifies[*]: SWS_Demo_00001\n", "tests/c/a.c").citations
            + self.scan("差距 #1102[Fls]：SWS_Demo_00001\n", "docs/standards/a.md").citations,
            [],
            set(),
        )
        self.assertEqual(len(requirements.overlaps(spec, wildcard_conflict, "Fls")), 1)
        self.assertEqual(requirements.overlaps(spec, wildcard_conflict, "CanIf"), [])

        # End-to-end check_catalogs() returns non-zero when an overlap is injected.
        catalog_spec = requirements.Specification(
            {item: (item, "valid")}, frozenset({"ECUC_DEMO_00010"})
        )
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "core/resources/requirements").mkdir(parents=True)
            (root / "docs/standards").mkdir(parents=True)
            (root / "core/tests").mkdir(parents=True)
            (root / "tests").mkdir(parents=True)
            digest = "0" * 64
            (root / "core/resources/official.json").write_text(
                json.dumps(
                    [
                        {
                            "environment": requirements.ARCHIVE_VARIABLE,
                            "path": "a.zip",
                            "sha256": digest,
                        }
                    ]
                ),
                encoding="utf-8",
            )
            (root / "core/resources/requirements/SWS_Demo.json").write_text(
                requirements.serialize(catalog_spec, digest), encoding="utf-8"
            )
            (root / "core/tests/demo.rs").write_text(
                "// Verifies: SWS_Demo_00001\n// Rejects: ECUC_Demo_00010 => SWS_Demo_00001\n",
                encoding="utf-8",
            )
            output = io.StringIO()
            with redirect_stdout(output):
                status = requirements.check_catalogs(root)
            self.assertEqual(status, 1)
            self.assertIn("0 stale citations", output.getvalue())
            self.assertIn("Overlapping mutually exclusive dispositions:", output.getvalue())
            self.assertIn("SWS_DEMO_00001", output.getvalue())
