"""Native Cppcheck + MISRA C:2012 verification and mutation checks on generated samples."""

from __future__ import annotations

import os
import shutil
import tempfile
import unittest
from pathlib import Path

from autosar_tooling import c_check


class NativeCAnalysisTests(unittest.TestCase):
    def setUp(self):
        samples = os.environ.get("AUTOSAR_C_ANALYSIS_SAMPLES")
        if not samples:
            self.fail("Generate c_analysis samples and set AUTOSAR_C_ANALYSIS_SAMPLES first")
        self.samples = Path(samples)
        try:
            c_check.find_cppcheck()
        except FileNotFoundError as error:
            self.skipTest(str(error))

    def test_all_generated_samples_have_zero_unsuppressed_findings(self):
        projects = sorted(p for p in self.samples.iterdir() if (p / "CMakeLists.txt").is_file())
        self.assertGreaterEqual(len(projects), 4)
        if os.environ.get("AUTOSAR_C_CHECK_ALREADY_RUN") == "1":
            self.skipTest(
                "All generated samples were already verified by c-check:misra in this run"
            )
        for project in projects:
            with self.subTest(sample=project.name):
                findings = c_check.analyze_project(project)
                self.assertEqual(
                    findings, [], f"{project.name} reported unexpected findings: {findings}"
                )

    def test_injected_misra_violation_and_malloc_are_caught(self):
        source_sample = self.samples / "standard-ecu"
        with tempfile.TemporaryDirectory(prefix="autsaro-misra-mutant-") as tmp:
            mutant = Path(tmp) / "standard-ecu"
            shutil.copytree(source_sample, mutant)
            det = mutant / "bsw/diag/Det/src/Det.c"
            original = det.read_text(encoding="utf-8")

            # Mutation 1: unsuppressed MISRA Rule 15.1 (goto) + Dir 4.12 / Rule 21.3 (malloc).
            mutated = original.replace(
                "DET_SEC_CODE void\nDet_Start(void)\n{",
                "extern void *malloc(size_t size);\nDET_SEC_CODE void\nDet_Start(void)\n{\n"
                "    void *p = malloc(16u);\n    if (p == NULL) { goto done; }\n    done:\n    (void)p;\n",
                1,
            )
            self.assertNotEqual(mutated, original)
            det.write_text(mutated, encoding="utf-8")
            findings = c_check.analyze_project(mutant)
            rules = {item["rule"] for item in findings}
            self.assertIn("autsaro-dynamicAllocation", rules, findings)
            self.assertIn("misra-c2012-15.1", rules, findings)


if __name__ == "__main__":
    unittest.main()
