"""Offline contracts for the DBC corpus benchmark and its isolated workflow."""

import io
import json
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import yaml
from autosar_tooling import ROOT

from scripts import benchmark_opendbc as bench


class BenchmarkTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.corpus = self.root / "synthetic"
        self.corpus.mkdir()
        self.projects = []

    def stub(self, command, **kwargs):
        binary, action, path, *flags = command
        self.assertEqual(binary, "fake-autra")
        self.assertLessEqual(kwargs["timeout"], 15)
        self.assertGreater(kwargs["timeout"], 0)
        path = Path(path)
        code = 0
        if action == "validate":
            if flags == ["--format", "json"] and path.stem == "legacy":
                return subprocess.CompletedProcess(command, 2, b"", b"unknown option '--format'")
            self.assertEqual(flags, ["--json"] if path.stem == "legacy" else ["--format", "json"])
            self.assertTrue(path.is_file())
            code = int(path.stem == "invalid")
            data = {"summary": {"errorCount": code, "warningCount": int(path.stem == "warn")}}
        else:
            self.assertEqual(flags[-1], "--json")
            self.assertEqual(action, "import-dbc")
            stats = {"frames": 1, "signals": 5}
            data = {"stats": stats, "diagnostics": [{"message": "private payload"}]}
            if flags[0] == "--check":
                if path.stem == "malformed":
                    data["stats"] = {}
                    return subprocess.CompletedProcess(command, 1, json.dumps(data).encode())
                code = int(path.stem == "conflict")
                if path.stem == "empty":
                    stats.update(frames=0, signals=0)
            else:
                self.assertEqual(flags[0], "--out")
                if path.stem == "timeout":
                    raise subprocess.TimeoutExpired(command, 15)
                if path.stem == "crash":
                    return subprocess.CompletedProcess(command, -11, b"")
                if path.stem in {"empty", "malformed"}:
                    code = 1
                else:
                    project = Path(flags[1]) / path.with_suffix(".autra").name
                    project.parent.mkdir()
                    project.touch()
                    self.projects.append(project)
                    skipped = {"under": 1, "over": 3}.get(path.stem, 2)
                    stats.update(importedSignalCount=3, skippedSignalCount=skipped)
                    data.update(written=True, project=str(project))
        return subprocess.CompletedProcess(command, code, json.dumps(data).encode())

    def invoke(self, names, *options):
        for name in names:
            path = self.corpus / name
            path.parent.mkdir(exist_ok=True)
            path.write_text("synthetic", encoding="utf-8")
        output = self.root / "nested/json/results.json"
        md = self.root / "nested/md/results.md"
        stdout = io.StringIO()
        with patch.object(bench.subprocess, "run", self.stub), redirect_stdout(stdout):
            code = bench.main(
                [
                    "--autra-bin",
                    "fake-autra",
                    "--corpus-dir",
                    str(self.corpus),
                    "--json-out",
                    str(output),
                    "--markdown-out",
                    str(md),
                    *options,
                ]
            )
        self.assertEqual(stdout.getvalue(), md.read_text(encoding="utf-8"))
        raw = output.read_text(encoding="utf-8")
        self.assertNotIn("private payload", raw)
        self.assertTrue(all(not p.parent.parent.exists() for p in self.projects))
        return code, json.loads(raw), stdout.getvalue()

    def test_three_stages_and_reports(self):
        names = ["z/warn.dbc", "empty.dbc", "conflict.dbc", "invalid.dbc"]
        code, report, md = self.invoke(
            [*names, "ignore.txt"], "--min-pass-count", "2", "--max-validation-errors", "1"
        )
        self.assertEqual(code, 0)
        self.assertEqual([r["file"] for r in report["files"]], sorted(names))
        s = report["summary"]
        self.assertEqual((s["conflict_free"], s["conflicts"], s["templates"]), (2, 1, 1))
        self.assertEqual(s["imports"]["all"]["rate"], 0.75)
        self.assertEqual(s["imports"]["non_template"]["total"], 3)
        self.assertEqual(s["imports"]["clean"]["passed"], 2)
        self.assertEqual(s["validation"], {"passed": 2, "clean": 1, "errors": 1, "warnings": 1})
        self.assertEqual(
            s["signal_counts"], {"signals": 15, "retained": 9, "skipped": 6, "closed": True}
        )
        self.assertIn("| all | 3/4 | 75.00% |", md)
        self.assertIn("retained: 9", md)
        self.assertEqual(len(self.projects), 3)
        self.assertEqual(len(report["timings"]["validate"]["top5"]), 3)

    def test_validation_failure_trips_default_error_limit(self):
        code, report, _ = self.invoke(["invalid.dbc"])
        self.assertEqual(code, 1)
        self.assertEqual(report["failed_thresholds"], ["max-validation-errors"])

    def test_minimum_requires_validation_even_when_errors_are_allowed(self):
        code, report, _ = self.invoke(
            ["invalid.dbc"], "--min-pass-count", "1", "--max-validation-errors", "1"
        )
        self.assertEqual(report["summary"]["imports"]["all"]["passed"], 1)
        self.assertEqual(code, 1)
        self.assertEqual(report["failed_thresholds"], ["min-pass-count"])

    def test_check_counts_exclude_later_rejections_and_crashes(self):
        code, report, md = self.invoke(["legacy.dbc", "malformed.dbc", "empty.dbc", "crash.dbc"])
        self.assertEqual(code, 0)
        s = report["summary"]
        self.assertEqual(s["rejected"], 1)
        self.assertIn("rejected: 1", md)
        self.assertEqual(s["validation"]["passed"], 1)
        categories = (
            "conflict_free",
            "conflicts",
            "templates",
            "rejected",
            "check_crashes",
            "check_timeouts",
        )
        self.assertEqual(sum(s[key] for key in categories), s["total"])

    def test_signal_mismatches_do_not_cancel_across_files(self):
        _, report, md = self.invoke(["under.dbc", "over.dbc"])
        self.assertFalse(report["summary"]["signal_counts"]["closed"])
        self.assertIn("balanced per file: False", md)

    def test_fetch_limits_discovery_to_corpus_subtree(self):
        (self.root / "fixture.dbc").touch()
        directory = self.root / "opendbc/dbc"
        directory.mkdir(parents=True)
        (directory / "input.dbc").touch()
        with patch.object(bench.subprocess, "check_output", return_value="abc\n") as git:
            root, commit = bench.fetch(self.root, bench.UPSTREAM, bench.REVISION)
        self.assertEqual(commit, "abc")
        self.assertEqual(bench.discover(root), ["input.dbc"])
        fetch = git.call_args_list[1].args[0]
        self.assertIn("--depth=1", fetch)
        self.assertEqual(fetch[-3:], ["--", bench.UPSTREAM, bench.REVISION])

    def test_thresholds_and_slowest_files(self):
        names = ["timeout.dbc", "crash.dbc"] + [f"{n}.dbc" for n in range(5)]
        code, report, md = self.invoke(
            names, "--min-pass-count", "6", "--max-timeouts", "0", "--max-crashes", "0"
        )
        self.assertEqual(code, 1)
        self.assertEqual(
            report["failed_thresholds"], ["min-pass-count", "max-timeouts", "max-crashes"]
        )
        self.assertIn("crashes: 1 · timeouts: 1", md)
        for timing in report["timings"].values():
            self.assertEqual(len(timing["top5"]), 5)
            self.assertEqual(timing["slowest"], timing["top5"][0])
            self.assertGreaterEqual(timing["process_seconds"], timing["slowest"]["seconds"])

    def test_interrupted_fetch_cleans_partial_checkout(self):
        with (
            patch.object(bench, "fetch", side_effect=KeyboardInterrupt) as fetch,
            self.assertRaises(KeyboardInterrupt),
        ):
            bench.main([])
        directory, url, ref = fetch.call_args.args
        self.assertFalse(directory.exists())
        self.assertEqual(url, "https://github.com/commaai/opendbc.git")
        self.assertEqual(ref, "38bf7e4dfdb7c31ef66bec2af7ef30f3ddf01331")

    def test_workflow_is_isolated_and_only_publishes_reports(self):
        workflows = ROOT / ".github/workflows"
        workflow = yaml.safe_load((workflows / "dbc-corpus-stress.yml").read_text(encoding="utf-8"))
        # PyYAML reads unquoted on as True.
        self.assertEqual(set(workflow[True]), {"schedule", "workflow_dispatch"})
        self.assertEqual(workflow["permissions"], {"contents": "read"})
        self.assertTrue(workflow["concurrency"]["cancel-in-progress"])
        steps = workflow["jobs"]["benchmark"]["steps"]
        actions = [step for step in steps if "uses" in step]
        reference = (workflows / "checks.yml").read_text(encoding="utf-8")
        for step in actions:
            self.assertRegex(step["uses"], r"@[0-9a-f]{40}$")
            self.assertIn(step["uses"], reference)
        checkout, upload = actions
        self.assertIs(checkout["with"]["persist-credentials"], False)
        self.assertEqual(upload["with"]["path"].splitlines(), ["benchmark.json", "benchmark.md"])
        commands = "\n".join(step.get("run", "") for step in steps)
        self.assertEqual(upload["with"]["if-no-files-found"], "warn")
        self.assertNotIn("${{", commands)
        self.assertIn(
            "--min-pass-count 96 --max-validation-errors 0 --max-timeouts 0 --max-crashes 0",
            commands,
        )
        self.assertIn("$GITHUB_STEP_SUMMARY", commands)
