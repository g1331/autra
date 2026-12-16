"""Unit tests for Linux native sharding and C analysis orchestration."""

from __future__ import annotations

import io
import subprocess
import sys
import unittest
from contextlib import redirect_stdout
from unittest import mock

from autosar_tooling import ci_native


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


class CiNativeTests(unittest.TestCase):
    def test_linux_shards_partition_native_and_lib_suites_exactly_once(self):
        lib_shards = [
            shard
            for shard in ci_native.LINUX_SHARDS
            if any(
                label == "lib"
                for label, _ in ci_native.linux_shard_commands(shard)
            )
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

    def test_run_linux_shard_runs_native_even_after_lib_failure_but_stops_on_build_failure(self):
        seen: list[list[str]] = []

        def fake_run(cmd, **_kwargs):
            seen.append(cmd)
            code = 101 if "--lib" in cmd and "--no-run" not in cmd else 0
            return subprocess.CompletedProcess(cmd, code)

        buf = io.StringIO()
        with mock.patch.object(ci_native.subprocess, "run", side_effect=fake_run), redirect_stdout(buf):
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

        with mock.patch.object(ci_native.subprocess, "run", side_effect=fail_build), redirect_stdout(buf):
            rc = ci_native.run_linux_shard(ci_native.LINUX_LIB_SHARD)

        self.assertEqual(rc, 101)
        self.assertEqual(len(seen), 1)
        self.assertIn("--no-run", seen[0])

    def test_analysis_checks_include_all_seven_checks_without_duplicates(self):
        checks = ci_native.analysis_checks("/tmp/samples", "build/cppcheck.sarif", python=sys.executable)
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

    def test_run_c_analysis_runs_all_checks_and_propagates_failure(self):
        def fake_run(cmd, **_kwargs):
            failing = "test_clang_build.py" in cmd
            return subprocess.CompletedProcess(
                cmd,
                1 if failing else 0,
                stdout="boom\n" if failing else "ok\n",
            )

        buf = io.StringIO()
        with mock.patch.object(ci_native.subprocess, "run", side_effect=fake_run), redirect_stdout(buf):
            rc = ci_native.run_c_analysis("build/c-analysis-samples", "build/cppcheck.sarif")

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
        with mock.patch.object(ci_native.subprocess, "run", side_effect=fake_run), redirect_stdout(buf):
            rc = ci_native.run_c_analysis("build/c-analysis-samples", "build/cppcheck.sarif")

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
