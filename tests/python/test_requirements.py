"""Regression tests for inline requirement dispositions."""

import time
import unittest

from autosar_tooling import requirements


class InlineRequirementsTests(unittest.TestCase):
    prefixes = frozenset({"SWS_DEMO_", "SWS_DEMO_CONSTR_", "CONSTR_", "ECUC_DEMO_"})

    def scan(self, source, path="tests/demo.c", prefixes=None):
        return requirements.scan(source, path, prefixes or self.prefixes)

    def test_definition_identifiers_are_verified_once(self):
        for path, source in [
            ("tests/c/demo.c", "static void test_SWS_Demo_00001_sws_demo_00002(void) {}"),
            ("core/tests/demo.rs", "fn test_SWS_Demo_00001_sws_demo_00002() {}"),
            ("core/tests/demo.rs", "#[test]\n#[ignore]\nfn checks_SWS_Demo_00001_SWS_Demo_00002() {}"),
            ("tests/python/demo.py", "    def test_SWS_Demo_00001_sws_demo_00002(self):\n        pass"),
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
            [("SWS_DEMO_00001", None), ("SWS_DEMO_00002", None), ("SWS_DEMO_00003", None), ("SWS_DEMO_00001", None)],
        )

    def test_definition_and_helper_identifiers_are_checked_for_staleness(self):
        specification = requirements.Specification({}, frozenset())
        found = self.scan("void test_SWS_Demo_99999_bad(void) {}\nvoid helper_SWS_Demo_99998(void) {}")
        _, _, stale, _ = requirements.account(specification, found)
        self.assertEqual([(item.identifier, item.line) for item in stale], [("SWS_DEMO_99999", 1), ("SWS_DEMO_99998", 2)])

    def test_rust_declarations_and_raw_strings_are_not_test_definitions(self):
        found = self.scan(
            "trait Fixture {\n    fn test_SWS_Demo_00001();\n}\n"
            'const EXAMPLE: &str = r#"\nfn test_SWS_Demo_00002() {}\n"#;\n',
            "core/tests/demo.rs",
        )
        self.assertEqual([(item.identifier, item.category) for item in found.citations],
                         [("SWS_DEMO_00001", None), ("SWS_DEMO_00002", None)])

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
            [(item.identifier, item.module, item.interior) for item in found.citations if item.category == "configuration"],
            [
                ("SWS_DEMO_00001", None, False), ("SWS_DEMO_00002", "Demo", False),
                ("SWS_DEMO_00004", "Demo", False), ("SWS_DEMO_00005", "Demo", True),
                ("SWS_DEMO_00006", "Demo", False), ("SWS_DEMO_00008", "Demo", False),
            ],
        )
        self.assertEqual(found.conditions, [
            requirements.Condition("core/tests/demo.rs", 1, ("ECUC_DEMO_00010",)),
            requirements.Condition("core/tests/demo.rs", 2, ("ECUC_DEMO_00011", "ECUC_DEMO_00012")),
        ])

    def test_inline_configuration_needs_the_rejection_test_and_its_parameter(self):
        identifier = "SWS_DEMO_00001"
        specification = requirements.Specification({identifier: (identifier, "valid")}, frozenset())
        path = "tests/demo.c"
        good = self.scan("// Rejects[Demo]: ECUC_Demo_00010 => SWS_Other_00010, SWS_Demo_00001", path, {"SWS_DEMO_"})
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
                [("SWS_DEMO_00001", "verified")],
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
                (
                    "#[test] #[ignore] #[allow(unused)]\n"
                    "fn checks_SWS_Demo_00001() {}\n"
                ),
                [("SWS_DEMO_00001", "verified")],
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
                (
                    "#[test]\n"
                    "const NOT_A_FN: usize = 1;\n"
                    "fn helper_SWS_Demo_00001() {}\n"
                ),
                [("SWS_DEMO_00001", None)],
            ),
        ]
        for source, expected in cases:
            with self.subTest(source=source):
                found = self.scan(source, "core/tests/demo.rs")
                self.assertEqual([(item.identifier, item.category) for item in found.citations], expected)

    def test_rust_test_definition_scan_is_linear_on_adversarial_attribute_input(self):
        adversarial_cases = [
            ("#[test]" + "]#[" * 25_000 + "\nfn helper_SWS_Demo_00001() {}\n", [("SWS_DEMO_00001", None)]),
            ("#[test]\n" + "]#[" * 25_000 + "\nfn helper_SWS_Demo_00001() {}\n", [("SWS_DEMO_00001", None)]),
            ("#[test]" + "#[a]" * 10_000 + "\nfn checks_SWS_Demo_00001() {}\n", [("SWS_DEMO_00001", "verified")]),
            ("#[test]\n" + "#[" * 10_000 + "\n// SWS_Demo_00001\n", [("SWS_DEMO_00001", None)]),
        ]
        for source, expected in adversarial_cases:
            with self.subTest(prefix=source[:24]):
                started = time.monotonic()
                found = self.scan(source, "core/tests/demo.rs")
                elapsed = time.monotonic() - started
                self.assertLess(elapsed, 1.0, f"adversarial Rust scan took {elapsed:.3f}s")
                self.assertEqual([(item.identifier, item.category) for item in found.citations], expected)
