"""Keep compiled CodeQL analysis outside the daily CI path."""

import unittest

import yaml
from autosar_tooling import ROOT


class CodeqlWorkflowTests(unittest.TestCase):
    def test_c_cpp_is_weekly_or_manual_with_separate_results(self):
        workflow = yaml.safe_load(
            (ROOT / ".github/workflows/codeql.yml").read_text(encoding="utf-8")
        )
        job = workflow["jobs"]["c-cpp-weekly"]
        self.assertEqual(
            job["if"],
            "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'",
        )
        self.assertEqual(job["permissions"], {"contents": "read", "security-events": "write"})
        self.assertEqual(job["steps"][-1]["with"]["category"], "/language:c-cpp-weekly")
        init = job["steps"][1]["with"]
        self.assertEqual(
            init,
            {
                "languages": "c-cpp",
                "build-mode": "manual",
                "queries": "security-and-quality",
            },
        )
        self.assertIn("--target bsw_reference runtime_ide_index", job["steps"][2]["run"])
        daily = workflow["jobs"]["analyze"]
        self.assertEqual(
            daily["strategy"]["matrix"]["language"],
            ["javascript-typescript", "python", "actions", "rust"],
        )
        self.assertEqual(daily["steps"][1]["with"]["build-mode"], "none")
        self.assertEqual(daily["steps"][-1]["with"]["category"], "/language:${{ matrix.language }}")
        for weekly_step, daily_step in zip(
            (job["steps"][0], job["steps"][1], job["steps"][-1]),
            daily["steps"],
            strict=True,
        ):
            self.assertEqual(weekly_step["uses"], daily_step["uses"])
