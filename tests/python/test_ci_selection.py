"""Unit tests for changed-input classification in autosar_tooling.ci_selection."""

import itertools
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

import yaml
from autosar_tooling import ROOT
from autosar_tooling.ci_selection import git_diff_rows, is_documentation, select_changes
from autosar_tooling.ci_ui_screenshots import has_visual_ui_changes


class CiSelectionTests(unittest.TestCase):
    def test_native_producers_follow_shard_selection_and_are_required(self):
        workflow = (ROOT / ".github/workflows/checks.yml").read_text(encoding="utf-8")
        jobs = dict(re.findall(r"^  ([\w-]+):\n(.*?)(?=^  [\w-]+:|\Z)", workflow, re.MULTILINE | re.DOTALL))
        required = jobs["required"]
        needs = re.search(r"needs: \[(.*?)\]", required).group(1).split(", ")
        for platform, shard, key in (
            ("linux", "c-native-linux", "c_native"),
            ("windows", "native-windows", "c_native_windows"),
        ):
            producer = f"native-build-{platform}"
            for job in (producer, shard):
                self.assertIn(f"if: needs.changes.outputs.{key} == 'true'", jobs[job])
                self.assertIn(job, needs)
                self.assertIn(f"'{job}': '{key}'", required)
            self.assertIn(f"needs: [changes, {producer}]", jobs[shard])
            self.assertIn(f"native-cargo-{platform}-", jobs[producer])
            self.assertIn("build-harness build/native-harness", jobs[producer])
            self.assertIn("steps.upload.outputs.artifact-id", jobs[producer])
            self.assertIn(f"needs.{producer}.outputs.artifact-id", jobs[shard])
            self.assertIn("--prebuilt-manifest build/native-harness/manifest.json", jobs[shard])
            self.assertNotIn("native-cargo-", jobs[shard])
            self.assertIn("ccache -z", jobs[shard])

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


class LinuxExportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        workflow = Path(__file__).resolve().parents[2] / ".github/workflows/checks.yml"
        cls.jobs = yaml.safe_load(workflow.read_text(encoding="utf-8"))["jobs"]
        cls.producer = cls.jobs["linux-it-export"]
        cls.exports = [s for s in cls.producer["steps"] if "cargo test" in s.get("run", "")]

    def test_selection_and_required_results(self):
        required = self.jobs["required"]
        self.assertIn("linux-it-export", required["needs"])
        self.assertEqual(self.producer["needs"], "changes")
        self.assertEqual(
            self.producer["if"],
            "needs.changes.outputs.c_native == 'true' || needs.changes.outputs.baremetal == 'true'",
        )
        for native, baremetal in itertools.product(("true", "false"), repeat=2):
            flags = {"c_native": native, "baremetal": baremetal}
            selected = "true" in flags.values()
            needs = {job: {"result": "success"} for job in required["needs"]}
            needs["changes"]["outputs"] = flags
            for job, flag in (
                ("c-analysis-linux", native),
                ("c-native-linux", native),
                ("baremetal-probe-linux", baremetal),
            ):
                if flag == "false":
                    needs[job]["result"] = "skipped"
            for result in ("success", "skipped", "failure", "cancelled"):
                with self.subTest(**flags, result=result):
                    needs["linux-it-export"]["result"] = result
                    gate = subprocess.run(
                        [sys.executable, "-c", required["steps"][0]["run"]],
                        env={
                            **os.environ,
                            "RESULTS": json.dumps(needs),
                            "DRAFT": "false",
                        },
                        check=False,
                        capture_output=True,
                        text=True,
                    )
                    expected = result == "success" or (result == "skipped" and not selected)
                    self.assertEqual(gate.returncode == 0, expected, gate.stderr)

    def test_export_and_consumer_contracts(self):
        steps = self.producer["steps"]
        caches = [s["with"] for s in steps if s.get("uses", "").startswith("actions/cache@")]
        self.assertEqual(len(caches), 1)
        self.assertTrue(caches[0]["key"].startswith("core-cargo-linux-"))
        samples, gendata = self.exports
        self.assertIn("--test it -- 'c_analysis::'", samples["run"])
        (analysis,) = [s for s in self.jobs["c-analysis-linux"]["steps"] if "run-analysis" in s.get("run", "")]
        self.assertEqual(
            samples["env"]["AUTOSAR_C_ANALYSIS_SAMPLES"],
            analysis["env"]["AUTOSAR_C_ANALYSIS_SAMPLES"],
        )
        self.assertIn('--samples-dir "$AUTOSAR_C_ANALYSIS_SAMPLES"', analysis["run"])
        self.assertIn(
            "--test it -- delivery_modes::baremetal_config_only_export --exact",
            gendata["run"],
        )
        self.assertEqual(
            gendata["env"],
            {
                "AUTOSAR_BAREMETAL_GENDATA_DIR": "${{ runner.temp }}/baremetal-gendata",
                "AUTOSAR_BAREMETAL_OSEKNM_DIR": "${{ runner.temp }}/oseknm-gendata",
            },
        )
        self.assertEqual(
            gendata["if"].split(" && ")[:2],
            ["!cancelled()", "steps.toolchain.outcome == 'success'"],
        )
        suffix = self.producer["outputs"]["suffix"]
        self.assertEqual(suffix, "${{ github.run_id }}-${{ github.run_attempt }}")
        for job, key, export in (
            ("c-analysis-linux", "c_native", samples),
            ("baremetal-probe-linux", "baremetal", gendata),
        ):
            consumer = self.jobs[job]
            self.assertEqual(consumer["needs"], ["changes", "linux-it-export"])
            self.assertEqual(consumer["if"], f"needs.changes.outputs.{key} == 'true'")
            self.assertEqual(export["if"].split(" && ")[-1], consumer["if"])
            self.assertNotRegex(str(consumer["steps"]), r"cargo test|cargo-linux|\.cargo/|rustup")
            upload = steps[steps.index(export) + 1]
            self.assertEqual(upload["if"], consumer["if"])
            self.assertEqual(upload["with"]["retention-days"], 1)
            (download,) = [s["with"] for s in consumer["steps"] if "download-artifact@" in s.get("uses", "")]
            self.assertEqual(
                download["name"].replace("${{ needs.linux-it-export.outputs.suffix }}", suffix),
                upload["with"]["name"],
            )
        probes = self.jobs["baremetal-probe-linux"]["steps"]
        for tree, option in (("baremetal", ""), ("oseknm", " --oseknm")):
            commands = "\n".join(
                s["run"]
                for s in probes
                if s.get("env", {}).get("GENDATA_DIR") == "${{ runner.temp }}/" + tree + "-gendata"
            )
            self.assertEqual(commands.count(f'baremetal run{option} --gendata-dir "$GENDATA_DIR"'), 3)
            for target in ("--cpu cortex-m4", "--cpu cortex-m7", "--profile s32k144"):
                self.assertEqual(commands.count(target), 1)

    @unittest.skipUnless(sys.platform == "linux", "Linux workflow uses GNU tar and Bash")
    def test_archive_round_trip_and_rejections(self):
        for export, job, files in (
            (
                self.exports[0],
                "c-analysis-linux",
                ["c-analysis-samples/standard-ecu/generated/include/E2E_MemMap.h"],
            ),
            (
                self.exports[1],
                "baremetal-probe-linux",
                [
                    "baremetal-gendata/autra_gendata.cmake",
                    "oseknm-gendata/generated/src/OsekNm_PBcfg.c",
                ],
            ),
        ):
            with self.subTest(job=job), tempfile.TemporaryDirectory() as tmp:
                source = Path(tmp) / "source"
                destination = Path(tmp) / "destination"
                root = source / "build" if job == "c-analysis-linux" else source
                for name in [
                    *files,
                    files[0].split("/")[0] + "/.hidden",
                    "target/debug/it",
                ]:
                    path = root / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(b"fixture")
                    path.chmod(0o660)
                env = {
                    **os.environ,
                    "RUNNER_TEMP": str(source),
                    "GITHUB_WORKSPACE": str(source),
                    "GITHUB_SHA": "abc",
                }
                bash = ["bash", "-eo", "pipefail", "-c"]
                # Exercise the actual packaging script with pre-generated fixtures.
                subprocess.run(
                    [*bash, "cargo() { return 0; }\n" + export["run"]],
                    env=env,
                    check=True,
                )
                (archive,) = source.glob("*.tar")
                with tarfile.open(archive) as bundle:
                    self.assertEqual(
                        {n.split("/")[0] for n in bundle.getnames()},
                        {"manifest.sha", *(n.split("/")[0] for n in files)},
                    )
                (unpack,) = [s["run"] for s in self.jobs[job]["steps"] if "tar -xpf" in s.get("run", "")]
                for index, case in enumerate(("wrong-sha", "manifest.sha", *files, "success")):
                    dest = destination / str(index)
                    env.update(RUNNER_TEMP=str(dest), GITHUB_WORKSPACE=str(dest))
                    (dest / "export").mkdir(parents=True)
                    downloaded = shutil.copy(archive, dest / "export")
                    if case in ("manifest.sha", *files):
                        subprocess.run(["tar", "--delete", "-f", downloaded, case], check=True)
                    env["GITHUB_SHA"] = "def" if case == "wrong-sha" else "abc"
                    result = subprocess.run(
                        [*bash, unpack],
                        env=env,
                        check=False,
                        capture_output=True,
                        text=True,
                    )
                    self.assertEqual(result.returncode == 0, case == "success", (case, result.stderr))
                    out = dest / "build" if job == "c-analysis-linux" else dest
                    if case in ("wrong-sha", "manifest.sha"):
                        self.assertFalse((out / files[0]).exists())
                for name in [*files, files[0].split("/")[0] + "/.hidden"]:
                    self.assertEqual((out / name).read_bytes(), b"fixture")
                    self.assertEqual((out / name).stat().st_mode & 0o777, 0o660)


class WindowsDesktopCacheTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        workflow = Path(__file__).resolve().parents[2] / ".github/workflows/checks.yml"
        cls.steps = yaml.safe_load(workflow.read_text(encoding="utf-8"))["jobs"]["desktop-windows"]["steps"]

    def test_restore_and_final_save_share_cargo_cache(self):
        restore, save = [s for s in self.steps if s.get("uses", "").startswith("actions/cache")]
        self.assertRegex(restore["uses"], r"^actions/cache/restore@[0-9a-f]{40}$")
        self.assertEqual(restore["id"], "desktop-cargo-cache")
        self.assertEqual(restore["with"]["path"].splitlines(), ["~/.cargo/registry", "~/.cargo/git", "target"])
        self.assertEqual(
            restore["with"]["key"],
            "desktop-cargo-windows-${{ hashFiles('rust-toolchain.toml', 'Cargo.lock', 'Cargo.toml', 'src-tauri/Cargo.toml') }}",
        )
        self.assertEqual(
            restore["with"]["restore-keys"].splitlines(),
            ["desktop-cargo-windows-", "core-cargo-windows-", "native-cargo-windows-"],
        )
        self.assertEqual(save["uses"], restore["uses"].replace("/restore@", "/save@"))
        self.assertEqual(save["with"]["path"], restore["with"]["path"])
        self.assertEqual(save["with"]["key"], "${{ steps.desktop-cargo-cache.outputs.cache-primary-key }}")
        self.assertIs(save, self.steps[-1])
        checks = self.steps[self.steps.index(restore) + 1 : -1]
        for prefix in (
            "just fmt", "git diff", "just ipc-check", "npm run build",
            "cargo test", "cargo build", "cargo clippy",
        ):
            with self.subTest(command=prefix):
                check, = [s for s in checks if s.get("run", "").startswith(prefix)]
                self.assertNotIn("if", check)
                self.assertNotIn("continue-on-error", check)

    def test_save_requires_default_branch_push_and_primary_miss(self):
        # Match only these comparisons, preserving the implicit success() guard.
        gate = re.fullmatch(
            r"github\.event_name == '([^']+)' && "
            r"\(github\.ref == '([^']+)' \|\| github\.ref == '([^']+)'\) && "
            r"steps\.desktop-cargo-cache\.outputs\.cache-hit != '([^']+)'",
            self.steps[-1]["if"],
        )
        self.assertIsNotNone(gate)
        required_event, first, second, exact_hit = gate.groups()
        master = "refs/heads/master"
        for event, ref, hit, expected in (
            ("push", master, "", True),
            ("push", "refs/heads/main", "false", True),
            ("push", master, "true", False),
            ("push", "refs/heads/topic", "", False),
            ("workflow_dispatch", master, "", False),
            ("pull_request", master, "", False),  # Isolate the event check regardless of fork status.
            ("pull_request", "refs/pull/1/merge", "", False),
        ):
            with self.subTest(event=event, ref=ref, hit=hit):
                allowed = event == required_event and ref in (first, second) and hit != exact_hit
                self.assertEqual(allowed, expected)


if __name__ == "__main__":
    unittest.main()
