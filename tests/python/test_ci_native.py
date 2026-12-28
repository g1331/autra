"""Unit tests for Linux/Windows native sharding and C analysis orchestration."""

from __future__ import annotations

import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

from autosar_tooling import ROOT, ci_native


def _parse_libtest_filters(command: list[str]) -> tuple[list[str], list[str]]:
    """Extract positional substring filters and `--skip` filters after `--`."""
    args = command[command.index("--") + 1 :] if "--" in command else []
    filters: list[str] = []
    skips: list[str] = []
    index = 0
    while index < len(args):
        if args[index] == "--skip":
            skips.append(args[index + 1])
            index += 2
        else:
            filters.append(args[index])
            index += 1
    return filters, skips


def _matches_libtest(test_name: str, filters: list[str], skips: list[str]) -> bool:
    included = True if not filters else any(token in test_name for token in filters)
    excluded = any(token in test_name for token in skips)
    return included and not excluded


class PrebuiltTests(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(mock.patch.dict(os.environ, GITHUB_SHA="a" * 40))
        self.manifest = self.directory / "manifest.json"
        self.names = ci_native._binary_names()
        for name in self.names.values():
            (self.directory / name).touch()
        self.data = {
            "sha": "a" * 40,
            "platform": sys.platform,
            "CARGO_MANIFEST_DIR": str(ROOT / "core"),
            "executables": self.names,
        }
        self.manifest.write_text(json.dumps(self.data), encoding="utf-8")

    def test_exact_cargo_targets_only_and_no_ambiguity(self):
        lib = {
            "reason": "compiler-artifact",
            "package_id": "core",
            "target": {"name": "autosar_config_core", "kind": ["lib"]},
            "profile": {"test": True},
            "executable": "lib-path",
        }
        native = dict(lib, target={"name": "native", "kind": ["test"]}, executable="native-path")

        def parse(*rows):
            return ci_native._executables("\n".join(map(json.dumps, rows)), "core")

        self.assertEqual(
            parse(
                {"reason": "build-finished"},
                dict(lib, package_id="other"),
                dict(native, profile={"test": False}),
                dict(native, executable=None),
                dict(native, target={"name": "native", "kind": ["bin"]}),
                dict(native, target={"name": "other", "kind": ["test"]}),
                lib,
                native,
            ),
            {"lib": Path("lib-path"), "native": Path("native-path")},
        )
        for rows in ((lib,), (native,), (lib, native, lib), (lib, native, native)):
            with self.assertRaises(ValueError):
                parse(*rows)

    def test_all_prebuilt_matrices_preserve_libtest_arguments_and_lib_owner(self):
        for shards, planner, owner in (
            (ci_native.LINUX_SHARDS, ci_native.linux_shard_commands, "projects"),
            (
                ci_native.WINDOWS_PR_SHARDS,
                ci_native.windows_shard_commands,
                "integration-generated",
            ),
            (
                ci_native.WINDOWS_PUSH_SHARDS,
                ci_native.windows_shard_commands,
                "integration-generated",
            ),
        ):
            owners = []
            for shard in shards:
                cargo = planner(shard)
                direct = ci_native._prebuilt_plan(self.manifest, cargo)
                expected = []
                for label, cmd in cargo:
                    if "--no-run" in cmd:
                        continue
                    suite = "lib" if "--lib" in cmd else "native"
                    args = cmd[cmd.index("--") + 1 :] if "--" in cmd else []
                    expected.append((label, [str(self.directory / self.names[suite]), *args]))
                self.assertEqual(direct, expected, shard)
                owners.extend(shard for label, _ in direct if label == "lib")
            self.assertEqual(owners, [owner])

    def test_mismatch_or_missing_binary_stops_before_any_test(self):
        with mock.patch.object(subprocess, "run") as run:
            for key in self.data:
                invalid = {**self.data, key: "wrong"}
                self.manifest.write_text(json.dumps(invalid), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, key):
                    ci_native.run_linux_shard("projects", self.manifest)
            self.manifest.write_text(json.dumps(self.data), encoding="utf-8")
            (self.directory / self.names["native"]).unlink()
            with self.assertRaisesRegex(ValueError, "Missing"):
                ci_native.run_linux_shard("projects", self.manifest)
            run.assert_not_called()

    def test_prebuilt_lib_failure_still_runs_native_in_core(self):
        with (
            mock.patch.object(
                subprocess,
                "run",
                side_effect=[
                    subprocess.CompletedProcess([], 101),
                    subprocess.CompletedProcess([], 0),
                ],
            ) as run,
            redirect_stdout(io.StringIO()),
        ):
            rc = ci_native.main(
                ["run-shard", "projects", "--prebuilt-manifest", str(self.manifest)]
            )
        self.assertEqual(rc, 101)
        self.assertEqual(
            [Path(call.args[0][0]).name for call in run.call_args_list],
            [self.names["lib"], self.names["native"]],
        )
        for call in run.call_args_list:
            self.assertEqual(call.kwargs["cwd"], ROOT / "core")
            self.assertEqual(call.kwargs["env"]["CARGO_MANIFEST_DIR"], str(ROOT / "core"))
            if sys.platform == "linux":
                self.assertTrue(os.access(call.args[0][0], os.X_OK))


class CiNativeTests(unittest.TestCase):
    def test_linux_shards_partition_native_and_lib_suites_exactly_once(self):
        lib_shards = [
            shard
            for shard in ci_native.LINUX_SHARDS
            if any(label == "lib" for label, _ in ci_native.linux_shard_commands(shard))
        ]
        self.assertEqual(lib_shards, [ci_native.LINUX_LIB_SHARD])
        lib_plan = dict(ci_native.linux_shard_commands(ci_native.LINUX_LIB_SHARD))
        self.assertIn("--no-run", lib_plan["build"])
        self.assertIn("--lib", lib_plan["build"])
        self.assertIn("--test", lib_plan["build"])
        # `--lib` must run unfiltered so every unit test in autosar-config-core is covered.
        self.assertNotIn("--", lib_plan["lib"])
        self.assertIn("--features", lib_plan["lib"])
        self.assertIn("native-tests", lib_plan["lib"])

        native_specs = {}
        for shard in ci_native.LINUX_SHARDS:
            native_cmds = [
                cmd
                for label, cmd in ci_native.linux_shard_commands(shard)
                if label.startswith("native:")
            ]
            self.assertEqual(len(native_cmds), 1, shard)
            native_specs[shard] = _parse_libtest_filters(native_cmds[0])

        sample_tests = [
            "c_analysis::generated_analysis_samples_use_selected_types_and_mapped_can_state",
            "c_analysis::generated_lsdur_off_consumers_and_startup",
            "delivery::builtin_standard_template_generates_builds_and_passes_reference_verifier",
            "host::host_batch_codec_keeps_boundaries_numeric_sequence_and_recovery",
            "links::contract_generation_refuses_a_linked_output_directory",
            "runtime_contracts::can_driver_follows_its_standard_contract",
            "sanitizers::sanitizer_lane_reports_deliberate_faults",
            "integration::dispatch::generated_cycle_preserves_event_groups_order_and_flush_failures",
            "integration::generated_c::dcm_services_call_real_apis_and_preserve_outputs",
            "integration::os::counter_service_native",
            "integration::protocol::host_batch_fd_is_verified_by_the_moved_packages_own_tool",
            "integration::protocol::capture::timing_failure_automatically_preserves_budget_and_first_close",
            "integration::release_contracts::direct_external_headers_refuse_only_missing_or_wrong_major_minor",
            "integration::sealed_projects::sealed_project_builds_and_runs_production_owner",
            "integration::sealed_sanitizers::sealed_probe_and_test_modes_preserve_closure_and_runtime_protocol",
            "integration::single_component::uint8_diagnostic_delivery_builds_and_runs_independent_oracles",
            "integration::symbolic_names::symbolic_handles_compile_link_and_run_renamed_nondefault_mapping",
            "integration::testbench::virtual_ecu_session_roundtrips_can_signals_uds_and_clean_stop",
            # Future hypothetical modules must land in `rest` automatically.
            "integration::dem::future_event_memory_test",
            "future_module::future_test",
        ]
        for test_name in sample_tests:
            owners = [
                shard
                for shard, (filters, skips) in native_specs.items()
                if _matches_libtest(test_name, filters, skips)
            ]
            self.assertEqual(len(owners), 1, f"{test_name} matched shards: {owners}")

    def test_unknown_shard_raises_value_error(self):
        with self.assertRaises(ValueError):
            ci_native.linux_shard_commands("nonexistent")
        with self.assertRaises(ValueError):
            ci_native.windows_shard_commands("nonexistent")

    def test_windows_shards_partition_pr_and_push_suites_disjointly_with_full_parity(self):
        # `--lib` must run unfiltered exactly once in WINDOWS_LIB_SHARD (included on PR and push).
        self.assertIn(ci_native.WINDOWS_LIB_SHARD, ci_native.WINDOWS_PR_SHARDS)
        self.assertIn(ci_native.WINDOWS_LIB_SHARD, ci_native.WINDOWS_PUSH_SHARDS)
        lib_shards = [
            shard
            for shard in ci_native.WINDOWS_PUSH_SHARDS
            if any(label == "lib" for label, _ in ci_native.windows_shard_commands(shard))
        ]
        self.assertEqual(lib_shards, [ci_native.WINDOWS_LIB_SHARD])
        lib_plan = dict(ci_native.windows_shard_commands(ci_native.WINDOWS_LIB_SHARD))
        self.assertIn("--no-run", lib_plan["build"])
        self.assertIn("--lib", lib_plan["build"])
        self.assertIn("--test", lib_plan["build"])
        self.assertNotIn("--", lib_plan["lib"])
        self.assertIn("--features", lib_plan["lib"])
        self.assertIn("native-tests", lib_plan["lib"])

        native_specs = {}
        for shard in ci_native.WINDOWS_PUSH_SHARDS:
            native_cmds = [
                cmd
                for label, cmd in ci_native.windows_shard_commands(shard)
                if label.startswith("native:")
            ]
            self.assertEqual(len(native_cmds), 1, shard)
            native_specs[shard] = _parse_libtest_filters(native_cmds[0])

        # Enumerate every actual module in core/tests/native/{main,integration}.rs plus future ones.
        main_mods = re.findall(
            r"^mod\s+([A-Za-z0-9_]+);",
            (ROOT / "core/tests/native/main.rs").read_text(encoding="utf-8"),
            re.MULTILINE,
        )
        integration_mods = re.findall(
            r"^mod\s+([A-Za-z0-9_]+);",
            (ROOT / "core/tests/native/integration.rs").read_text(encoding="utf-8"),
            re.MULTILINE,
        )
        self.assertGreater(len(integration_mods), 10)
        all_tests = [
            f"{mod}::sample_test" for mod in main_mods if mod not in {"support", "integration"}
        ]
        all_tests.extend(f"integration::{mod}::sample_test" for mod in integration_mods)
        all_tests.extend(
            [
                "integration::protocol::capture::timing_failure_preserves_budget",
                "integration::protocol::scheduling::schedule_table_test",
                "integration::future_module::future_test",
                "future_top_module::future_test",
            ]
        )

        # Legacy single-shard PR scope: `integration::` + `links::`, excluding protocol & projects.
        legacy_pr_filters = ["integration::", "links::"]
        legacy_pr_skips = [
            "integration::protocol::",
            "integration::release_contracts::",
            "integration::sealed_projects::",
            "integration::single_component::",
        ]

        for test_name in all_tests:
            pr_owners = [
                shard
                for shard in ci_native.WINDOWS_PR_SHARDS
                if _matches_libtest(test_name, *native_specs[shard])
            ]
            in_legacy_pr = _matches_libtest(test_name, legacy_pr_filters, legacy_pr_skips)
            if in_legacy_pr:
                self.assertEqual(
                    len(pr_owners),
                    1,
                    f"PR scope test {test_name} matched PR shards: {pr_owners}",
                )
            else:
                self.assertEqual(
                    pr_owners,
                    [],
                    f"Non-PR-scope test {test_name} leaked into PR shards: {pr_owners}",
                )

            push_owners = [
                shard
                for shard in ci_native.WINDOWS_PUSH_SHARDS
                if _matches_libtest(test_name, *native_specs[shard])
            ]
            self.assertEqual(
                len(push_owners),
                1,
                f"Push scope test {test_name} matched push shards: {push_owners}",
            )

        # Ensure every PR shard owns at least one real integration module (no empty shard),
        # and verify `integration::uds::` is assigned to the balanced second shard.
        for shard in ci_native.WINDOWS_PR_SHARDS:
            owned = [
                test_name
                for test_name in all_tests
                if _matches_libtest(test_name, *native_specs[shard])
            ]
            self.assertGreater(len(owned), 0, f"PR shard {shard} matched zero tests")
        self.assertTrue(
            _matches_libtest(
                "integration::uds::sample_test", *native_specs["integration-os-nm-uds"]
            )
        )
        self.assertFalse(
            _matches_libtest("integration::uds::sample_test", *native_specs["integration-rest"])
        )

    def test_run_windows_shard_runs_native_even_after_lib_failure_but_stops_on_build_failure(self):
        seen: list[list[str]] = []

        def fake_run(cmd, **_kwargs):
            seen.append(cmd)
            code = 101 if "--lib" in cmd and "--no-run" not in cmd else 0
            return subprocess.CompletedProcess(cmd, code)

        buf = io.StringIO()
        with (
            mock.patch.object(ci_native.subprocess, "run", side_effect=fake_run),
            redirect_stdout(buf),
        ):
            rc = ci_native.run_windows_shard(ci_native.WINDOWS_LIB_SHARD)

        self.assertEqual(rc, 101)
        self.assertEqual(len(seen), 3)
        self.assertIn("--no-run", seen[0])
        self.assertIn("--lib", seen[1])
        self.assertIn("--test", seen[2])

        seen.clear()

        def fail_build(cmd, **_kwargs):
            seen.append(cmd)
            return subprocess.CompletedProcess(cmd, 101)

        with (
            mock.patch.object(ci_native.subprocess, "run", side_effect=fail_build),
            redirect_stdout(buf),
        ):
            rc = ci_native.run_windows_shard(ci_native.WINDOWS_LIB_SHARD)

        self.assertEqual(rc, 101)
        self.assertEqual(len(seen), 1)
        self.assertIn("--no-run", seen[0])

    def test_checks_workflow_matrices_and_required_mapping_match_ci_definitions(self):
        workflow = (ROOT / ".github/workflows/checks.yml").read_text(encoding="utf-8")

        linux_match = re.search(r"shard:\s*\[([^\]]+)\]", workflow)
        self.assertIsNotNone(linux_match)
        linux_shards = tuple(item.strip() for item in linux_match.group(1).split(","))
        self.assertEqual(linux_shards, ci_native.LINUX_SHARDS)

        win_match = re.search(
            r"fromJSON\(github\.event_name == 'pull_request' &&\s*'(\[[^\']+\])'\s*\|\|\s*'(\[[^\']+\])'\)",
            workflow,
        )
        self.assertIsNotNone(win_match)
        self.assertEqual(tuple(json.loads(win_match.group(1))), ci_native.WINDOWS_PR_SHARDS)
        self.assertEqual(tuple(json.loads(win_match.group(2))), ci_native.WINDOWS_PUSH_SHARDS)

        required_needs = re.search(r"name: CI required\s+needs:\s*\[([^\]]+)\]", workflow)
        self.assertIsNotNone(required_needs)
        needs_set = {item.strip() for item in required_needs.group(1).split(",")}
        for job_id in ("core-windows", "desktop-windows", "native-windows"):
            self.assertIn(job_id, needs_set)
        for entry in (
            "'core-windows': 'core_windows'",
            "'desktop-windows': 'desktop_windows'",
            "'native-windows': 'c_native_windows'",
        ):
            self.assertIn(entry, workflow)

    def test_run_linux_shard_runs_native_even_after_lib_failure_but_stops_on_build_failure(self):
        seen: list[list[str]] = []

        def fake_run(cmd, **_kwargs):
            seen.append(cmd)
            code = 101 if "--lib" in cmd and "--no-run" not in cmd else 0
            return subprocess.CompletedProcess(cmd, code)

        buf = io.StringIO()
        with (
            mock.patch.object(ci_native.subprocess, "run", side_effect=fake_run),
            redirect_stdout(buf),
        ):
            rc = ci_native.run_linux_shard(ci_native.LINUX_LIB_SHARD)

        self.assertEqual(rc, 101)
        self.assertEqual(len(seen), 3)
        self.assertIn("--no-run", seen[0])
        self.assertIn("--lib", seen[1])
        self.assertIn("--test", seen[2])

        seen.clear()

        def fail_build(cmd, **_kwargs):
            seen.append(cmd)
            return subprocess.CompletedProcess(cmd, 101)

        with (
            mock.patch.object(ci_native.subprocess, "run", side_effect=fail_build),
            redirect_stdout(buf),
        ):
            rc = ci_native.run_linux_shard(ci_native.LINUX_LIB_SHARD)

        self.assertEqual(rc, 101)
        self.assertEqual(len(seen), 1)
        self.assertIn("--no-run", seen[0])


class CAnalysisSplitTests(unittest.TestCase):
    def test_analysis_checks_include_all_seven_checks_without_duplicates(self):
        checks = ci_native.analysis_checks(
            "/tmp/samples", "build/cppcheck.sarif", python=sys.executable
        )
        names = [name for name, _ in checks]
        self.assertEqual(len(names), 7)
        self.assertEqual(len(set(names)), 7)
        joined = [" ".join(cmd) for _, cmd in checks]
        for expected in (
            "quality --scope runtime --c-samples /tmp/samples",
            "c-check --samples-dir /tmp/samples --sarif build/cppcheck.sarif",
            "test_c_analysis.py",
            "test_generated_format.py",
            "test_clang_build.py",
            "test_cmake_build.py",
            "test_offline_delivery.py",
        ):
            self.assertTrue(any(expected in line for line in joined), expected)

    def test_analysis_groups_partition_the_ordered_commands(self):
        def checks(group):
            return ci_native.analysis_checks("samples", "report.sarif", group=group)

        full = checks("all")
        self.assertEqual(full, ci_native.analysis_checks("samples", "report.sarif"))
        self.assertEqual(
            [name for name, _ in full],
            [
                "test_generated_format",
                "test_clang_build",
                "quality:runtime",
                "c-check:misra",
                "test_c_analysis",
                "test_cmake_build",
                "test_offline_delivery",
            ],
        )
        runtime, other = checks("runtime"), checks("clang-misra")
        self.assertEqual(runtime, [full[2]])
        self.assertEqual(other, full[:2] + full[3:])
        self.assertCountEqual(runtime + other, full)
        self.assertTrue(set(dict(runtime)).isdisjoint(dict(other)))

    def test_analysis_rejects_unknown_group_and_missing_samples_before_launch(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            mock.patch.object(ci_native.subprocess, "run") as run,
        ):
            with redirect_stderr(io.StringIO()) as errors, self.assertRaises(SystemExit) as failure:
                ci_native.main(["run-analysis", "--group", "unknown"])
            self.assertEqual(failure.exception.code, 2)
            self.assertIn("unknown", errors.getvalue())
            missing = str(Path(tmp) / "missing")
            with redirect_stderr(io.StringIO()) as errors:
                self.assertEqual(ci_native.main(["run-analysis", "--samples-dir", missing]), 1)
            self.assertIn("Missing C analysis samples directory", errors.getvalue())
            run.assert_not_called()

    @mock.patch.dict(os.environ, {"AUTOSAR_C_CHECK_ALREADY_RUN": "1"})
    def test_clang_misra_only_reuses_a_successful_local_check(self):
        for code in (0, 17):

            def fake_run(cmd, code=code, **kwargs):
                return subprocess.CompletedProcess(cmd, code if "c-check" in cmd else 0, stdout="")

            with (
                self.subTest(code=code),
                redirect_stdout(io.StringIO()),
                mock.patch.object(ci_native.subprocess, "run", side_effect=fake_run) as run,
            ):
                rc = ci_native.main(
                    ["run-analysis", "--group", "clang-misra", "--samples-dir", str(ROOT)]
                )
                self.assertEqual(rc, code)
                calls = run.call_args_list
                expected = ci_native.analysis_checks(
                    str(ROOT), "build/cppcheck.sarif", group="clang-misra"
                )
                self.assertEqual([call.args[0] for call in calls], [cmd for _, cmd in expected])
                self.assertEqual(
                    [call.kwargs["env"].get("AUTOSAR_C_CHECK_ALREADY_RUN") for call in calls],
                    [None, None, None, "1" if code == 0 else None, None, None],
                )

    def test_run_c_analysis_runs_all_checks_and_propagates_failure(self):
        def fake_run(cmd, **_kwargs):
            failing = "test_clang_build.py" in cmd
            return subprocess.CompletedProcess(
                cmd,
                1 if failing else 0,
                stdout="boom\n" if failing else "ok\n",
            )

        buf = io.StringIO()
        with (
            mock.patch.object(ci_native.subprocess, "run", side_effect=fake_run),
            redirect_stdout(buf),
        ):
            rc = ci_native.run_c_analysis(str(ROOT), "build/cppcheck.sarif")

        output = buf.getvalue()
        self.assertEqual(rc, 1)
        self.assertIn("::error::C analysis check failed: test_clang_build", output)
        self.assertIn("boom", output)
        self.assertIn("::group::[PASS] test_offline_delivery", output)
        self.assertIn("=== C analysis timing summary ===", output)

    def test_run_c_analysis_marks_c_check_already_run_only_for_test_c_analysis(self):
        seen_env: list[tuple[list[str], str | None]] = []

        def fake_run(cmd, **kwargs):
            env = kwargs.get("env", {})
            seen_env.append((cmd, env.get("AUTOSAR_C_CHECK_ALREADY_RUN")))
            return subprocess.CompletedProcess(cmd, 0, stdout="ok\n")

        buf = io.StringIO()
        with (
            mock.patch.object(ci_native.subprocess, "run", side_effect=fake_run),
            redirect_stdout(buf),
        ):
            rc = ci_native.run_c_analysis(str(ROOT), "build/cppcheck.sarif")

        self.assertEqual(rc, 0)
        self.assertEqual(len(seen_env), 7)
        c_check_idx = next(i for i, (cmd, _) in enumerate(seen_env) if "c-check" in cmd)
        test_c_idx = next(i for i, (cmd, _) in enumerate(seen_env) if "test_c_analysis.py" in cmd)
        self.assertLess(c_check_idx, test_c_idx)
        for idx, (_, flag) in enumerate(seen_env):
            if idx == test_c_idx:
                self.assertEqual(flag, "1")
            else:
                self.assertIsNone(flag)


if __name__ == "__main__":
    unittest.main()
