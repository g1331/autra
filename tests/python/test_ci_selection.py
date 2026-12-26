"""Unit tests for changed-input classification in autosar_tooling.ci_selection."""

import json
import os
import subprocess
import sys
import unittest

import yaml
from autosar_tooling import ROOT
from autosar_tooling.ci_selection import git_diff_rows, is_documentation, select_changes
from autosar_tooling.ci_ui_screenshots import has_visual_ui_changes


class CiSelectionTests(unittest.TestCase):
    def test_git_diff_rows_decodes_modifications_and_renames(self):
        raw = b"M\x00core/src/lib.rs\x00R100\x00old.py\x00new.py\x00A\x00docs/a.md\x00D\x00x.c\x00"
        self.assertEqual(
            git_diff_rows(raw),
            [
                {"filename": "core/src/lib.rs", "status": "modified"},
                {"filename": "new.py", "status": "renamed", "previous_filename": "old.py"},
                {"filename": "docs/a.md", "status": "added"},
                {"filename": "x.c", "status": "removed"},
            ],
        )

    def test_docs_only_skips_all_heavy_jobs(self):
        selected = select_changes([
            {"filename": "README.md", "status": "modified"},
            {"filename": "docs/adr/0034-example.md", "status": "added"},
            {"filename": ".agents/skills/misra-c2012/SKILL.md", "status": "modified"},
            {"filename": "runtime/AGENTS.md", "status": "modified"},
            {"filename": "runtime/README.md", "status": "modified"},
            {"filename": "ui/README.md", "status": "modified"},
        ])
        self.assertEqual(
            selected,
            {
                "python": False,
                "core": False,
                "core_windows": False,
                "ui": False,
                "desktop": False,
                "desktop_windows": False,
                "c_native": False,
                "c_native_windows": False,
                "c_unit": False,
                "baremetal": False,
                "workflows": False,
                "dependencies": False,
            },
        )
        self.assertFalse(is_documentation("docs/official/sample.zip"))
        self.assertFalse(is_documentation("docs/official/README.md"))
        self.assertFalse(is_documentation("third_party/freertos/LICENSE.md"))
        self.assertTrue(is_documentation("runtime/AGENTS.md"))
        self.assertTrue(is_documentation("runtime/README.md"))
        self.assertTrue(is_documentation("ui/AGENTS.md"))

    def test_ui_test_inputs_run_ui_without_screenshots(self):
        for path in (
            "core/src/messages.json",
            "DESIGN.zh-CN.md",
            "src-tauri/capabilities/default.json",
            "ui/AGENTS.md",
            ".node-version",
        ):
            with self.subTest(path=path):
                rows = [{"filename": path, "status": "modified"}]
                selected = select_changes(rows)
                self.assertTrue(selected["ui"])
                if path.endswith(".md"):
                    self.assertFalse(selected["desktop"])
                self.assertFalse(has_visual_ui_changes(rows))

    def test_third_party_markdown_asset_is_not_skipped_as_docs(self):
        selected = select_changes([{"filename": "third_party/freertos/LICENSE.md", "status": "modified"}])
        self.assertTrue(selected["core"])
        self.assertTrue(selected["c_native"])
        self.assertTrue(selected["c_native_windows"])
        self.assertTrue(selected["c_unit"])

    def test_runtime_c_change_runs_core_and_native_without_desktop_or_ui(self):
        for path in ("runtime/mcal/Can/src/Can.c", "runtime/common/include/Std_Types.h"):
            with self.subTest(path=path):
                selected = select_changes([{"filename": path, "status": "modified"}])
                self.assertTrue(selected["core"])
                self.assertTrue(selected["c_native"])
                self.assertTrue(selected["c_native_windows"])
                self.assertTrue(selected["baremetal"])
                self.assertFalse(selected["ui"])
                self.assertFalse(selected["desktop"])
                self.assertFalse(selected["python"])
                self.assertTrue(selected["c_unit"])

    def test_baremetal_probe_and_budget_changes_select_baremetal_job(self):
        for path in (
            "tests/baremetal/cortex-m/CMakeLists.txt",
            "tests/baremetal/cortex-m/budget.json",
            "tests/baremetal/cortex-m/src/probe_main.c",
            "runtime/ports/cortex-m/src/Target_CortexM_SchM.c",
            "runtime/ports/cortex-m/include/Target_CortexM_Os.h",
            "tools/python/src/autosar_tooling/baremetal.py",
            "runtime/bsw/comm/Com/src/Com.c",
            "core/src/prepared.rs",
            "core/tests/it/delivery_modes.rs",
            "core/tests/support/nm.rs",
            ".github/workflows/checks.yml",
        ):
            with self.subTest(path=path):
                selected = select_changes([{"filename": path, "status": "modified"}])
                self.assertTrue(selected["baremetal"])

        for path in ("ui/src/App.tsx", "docs/development/baremetal-probe-and-budget.md"):
            with self.subTest(skipped_path=path):
                selected = select_changes([{"filename": path, "status": "modified"}])
                self.assertFalse(selected["baremetal"])

    def test_standalone_c_changes_select_the_pure_c_job(self):
        for path in (
            ".clangd",
            "tests/c/CMakeLists.txt",
            "tests/c/CMakePresets.json",
            "tests/c/fixtures/Com_Cfg.h",
            "third_party/unity/README.md",
            "third_party/unity/source-manifest.json",
            "third_party/unity/src/unity.c",
            "justfile",
        ):
            with self.subTest(path=path):
                selected = select_changes([{"filename": path, "status": "modified"}])
                self.assertTrue(selected["c_unit"])
                self.assertFalse(selected["core"])
                self.assertFalse(selected["c_native"])
                self.assertFalse(selected["c_native_windows"])

    def test_core_assets_and_narrow_windows_native_selection(self):
        assets_selected = select_changes([{"filename": "core-assets/build.rs", "status": "modified"}])
        self.assertTrue(assets_selected["core"])
        self.assertTrue(assets_selected["c_native"])
        self.assertTrue(assets_selected["c_native_windows"])

        for path in (
            "core/src/arxml/mod.rs",
            "core/src/dbc/import.rs",
            "core/src/model.rs",
        ):
            with self.subTest(non_windows_path=path):
                selected = select_changes([{"filename": path, "status": "modified"}])
                self.assertTrue(selected["core"])
                self.assertTrue(selected["c_native"])
                self.assertFalse(selected["c_native_windows"])

        for path in (
            "core/Cargo.toml",
            "core-assets/Cargo.toml",
            "core/src/integration/emit/handoff.rs",
            "core/src/generator/delivery.rs",
            "core/src/prepared.rs",
            "core/tests/fixtures/bsw-contracts/generated_bswm_failure.c",
            "core/tests/native/main.rs",
            "core/tests/support/tooling.rs",
            "tests/python/native/test_os_suites.py",
            ".github/actions/native-analysis-compiler/action.yml",
            ".github/workflows/checks.yml",
            "tools/python/src/autosar_tooling/ci_native.py",
            "tools/python/src/autosar_tooling/c_runtime.py",
            "Cargo.lock",
        ):
            with self.subTest(windows_path=path):
                selected = select_changes([{"filename": path, "status": "modified"}])
                self.assertTrue(selected["c_native_windows"])

    def test_fuzz_drivers_select_the_pure_c_job(self):
        selected = select_changes([{"filename": "fuzz/c/replay.c", "status": "modified"}])
        self.assertTrue(selected["c_unit"])

    def test_cli_changes_select_core_and_windows_core_without_windows_desktop(self):
        selected = select_changes([{"filename": "cli/src/main.rs", "status": "modified"}])
        self.assertTrue(selected["core"])
        self.assertTrue(selected["core_windows"])
        self.assertFalse(selected["desktop"])
        self.assertFalse(selected["desktop_windows"])
        self.assertFalse(selected["ui"])

    def test_windows_core_covers_core_runtime_and_python_without_windows_desktop(self):
        for path in (
            "core/tests/it/workspace.rs",
            "core-assets/build.rs",
            "cli/src/main.rs",
            "runtime/mcal/Can/src/Can.c",
            "third_party/freertos/LICENSE.md",
            "tools/python/src/autosar_tooling/cli.py",
            "tests/python/test_documentation.py",
            "pyproject.toml",
            "uv.lock",
            ".python-version",
        ):
            with self.subTest(path=path):
                selected = select_changes([{"filename": path, "status": "modified"}])
                self.assertTrue(selected["core_windows"])
                self.assertFalse(selected["desktop"])
                self.assertFalse(selected["desktop_windows"])

    def test_shared_windows_harness_and_workspace_files_select_both_windows_jobs(self):
        for path in (
            "justfile",
            ".gitattributes",
            ".github/workflows/checks.yml",
            ".github/actions/core-build-dependencies/action.yml",
            ".github/actions/native-analysis-compiler/action.yml",
            "Cargo.toml",
            "Cargo.lock",
            "rust-toolchain.toml",
            "core/src/prepared.rs",
            "core/src/project_model.rs",
            "core/src/messages.json",
        ):
            with self.subTest(path=path):
                selected = select_changes([{"filename": path, "status": "modified"}])
                self.assertTrue(selected["core_windows"])
                self.assertTrue(selected["desktop_windows"])

    def test_ui_change_runs_ui_and_desktop_without_core_or_native(self):
        for path in ("ui/src/App.tsx", "ui/src/i18n/actions.ts"):
            with self.subTest(path=path):
                selected = select_changes([{"filename": path, "status": "modified"}])
                self.assertTrue(selected["ui"])
                self.assertTrue(selected["desktop"])
                self.assertTrue(selected["desktop_windows"])
                self.assertFalse(selected["core"])
                self.assertFalse(selected["core_windows"])
                self.assertFalse(selected["c_native"])
                self.assertFalse(selected["c_native_windows"])
                self.assertFalse(selected["python"])

    def test_desktop_harness_and_tauri_changes_run_desktop_without_windows_core(self):
        for path in (
            "src-tauri/src/workbench.rs",
            "tests/desktop/support/workbench.mjs",
            "tests/desktop/unit/ui-labels.test.mjs",
        ):
            with self.subTest(path=path):
                selected = select_changes([{"filename": path, "status": "modified"}])
                self.assertTrue(selected["desktop"])
                self.assertTrue(selected["desktop_windows"])
                self.assertFalse(selected["core"])
                self.assertFalse(selected["core_windows"])
                self.assertFalse(selected["c_native"])

    def test_python_and_workflow_changes_select_their_areas(self):
        selected = select_changes([
            {"filename": "tools/python/src/autosar_tooling/quality.py", "status": "modified"},
            {"filename": ".github/workflows/checks.yml", "status": "modified"},
        ])
        self.assertTrue(selected["python"])
        self.assertTrue(selected["workflows"])
        self.assertTrue(selected["c_native"])
        self.assertFalse(selected["core"])
        self.assertFalse(selected["ui"])
        self.assertFalse(selected["desktop"])

    def test_checks_workflow_and_native_actions_enable_c_native(self):
        for path in (
            ".github/workflows/checks.yml",
            ".github/actions/core-build-dependencies/action.yml",
            ".github/actions/native-analysis-compiler/action.yml",
            "tools/python/src/autosar_tooling/ci_native.py",
            "tools/python/src/autosar_tooling/c_runtime.py",
        ):
            with self.subTest(path=path):
                selected = select_changes([{"filename": path, "status": "modified"}])
                self.assertTrue(selected["c_native"])
        for path in (
            ".github/workflows/labels.yml",
            "tools/python/src/autosar_tooling/cli.py",
        ):
            with self.subTest(path=path):
                selected = select_changes([{"filename": path, "status": "modified"}])
                self.assertFalse(selected["c_native"])

    def test_parallel_analysis_jobs_share_one_export_and_require_both_groups(self):
        jobs = yaml.safe_load((ROOT / ".github/workflows/checks.yml").read_text(encoding="utf-8"))["jobs"]
        producer = "c-analysis-samples-linux"
        groups = {"c-analysis-runtime-linux": "runtime", "c-analysis-misra-linux": "clang-misra"}
        required = jobs["required"]
        self.assertEqual(required["if"], "${{ always() }}")
        for name in (producer, *groups):
            self.assertEqual(jobs[name]["if"], "needs.changes.outputs.c_native == 'true'")
            self.assertIn(name, required["needs"])
        export = jobs[producer]
        self.assertEqual(str(export).count("c_analysis::"), 1)
        self.assertNotIn("cppcheck", str(export).lower())
        self.assertNotIn("sarif", str(export).lower())
        upload = next(step for step in export["steps"] if "upload-artifact@" in step.get("uses", ""))
        self.assertEqual(upload["with"]["name"], export["outputs"]["archive"])
        self.assertEqual(upload["with"]["retention-days"], 1)
        for name, group in groups.items():
            job = jobs[name]
            self.assertEqual(job["needs"], ["changes", producer])
            self.assertIs(job["strategy"]["fail-fast"], False)
            self.assertNotIn("cargo test", str(job))
            download = next(step for step in job["steps"] if "download-artifact@" in step.get("uses", ""))
            self.assertEqual(download["with"]["name"], "${{ needs.c-analysis-samples-linux.outputs.archive }}")
            commands = [step["run"] for step in job["steps"] if "run-analysis" in step.get("run", "")]
            self.assertEqual(len(commands), 1)
            self.assertIn(f"--group {group} ", commands[0])
            self.assertEqual("cppcheck" in str(job).lower(), group == "clang-misra")
            self.assertEqual("sarif" in str(job).lower(), group == "clang-misra")
            reports = [step["with"]["path"] for step in job["steps"] if "upload-artifact@" in step.get("uses", "")]
            self.assertEqual(reports, ["build/cppcheck.sarif"] if group == "clang-misra" else [])

    def test_required_rejects_failed_cancelled_or_skipped_selected_analysis(self):
        jobs = yaml.safe_load((ROOT / ".github/workflows/checks.yml").read_text(encoding="utf-8"))["jobs"]
        required = jobs["required"]
        results = {name: {"result": "success"} for name in required["needs"]}
        for name in ("c-analysis-samples-linux", "c-analysis-runtime-linux", "c-analysis-misra-linux"):
            for selected, result in (("true", "failure"), ("true", "cancelled"), ("true", "skipped"), ("false", "skipped")):
                with self.subTest(job=name, selected=selected, result=result):
                    results["changes"]["outputs"] = {"c_native": selected}
                    results[name]["result"] = result
                    gate = subprocess.run(
                        [sys.executable, "-c", required["steps"][0]["run"]],
                        env={**os.environ, "RESULTS": json.dumps(results), "DRAFT": "false"},
                        capture_output=True, text=True, check=False,
                    )
                    if selected == "true":
                        self.assertNotEqual(gate.returncode, 0)
                        self.assertIn(f"'{name}': '{result}'", gate.stderr)
                    else:
                        self.assertEqual(gate.returncode, 0, gate.stderr)
                    results[name]["result"] = "success"

    def test_lockfile_change_enables_dependency_checks(self):
        selected = select_changes([{"filename": "uv.lock", "status": "modified"}])
        self.assertTrue(selected["dependencies"])
        self.assertTrue(selected["python"])

    def test_missing_or_empty_input_falls_back_to_all_areas(self):
        for rows in (None, []):
            self.assertTrue(all(select_changes(rows).values()))

    def test_non_pr_push_selects_full_suite(self):
        selected = select_changes(
            [{"filename": "README.md", "status": "modified"}],
            pull_request=False,
        )
        self.assertTrue(all(selected.values()))


if __name__ == "__main__":
    unittest.main()
