"""Source provenance checks for the LLVM coverage report."""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from subprocess import CompletedProcess
from unittest.mock import patch

from autosar_tooling import c_coverage, c_coverage_local
from autosar_tooling.c_coverage import ROOT, report_source
from autosar_tooling.c_runtime import module_sources


class CoverageSourceTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.scratch = Path(scratch.name).resolve()

    def copy_source(self, original: str, destination: str, suffix: bytes = b"") -> Path:
        path = self.scratch / destination
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes((ROOT / original).read_bytes() + suffix)
        return path

    def test_flat_bsw_mcal_and_host_copies_map_to_the_runtime(self):
        for original, relative, report in (
            ("runtime/bsw/mem/Crc/src/Crc.c", "src/Crc.c", "runtime/bsw/mem/Crc/src/Crc.c"),
            ("runtime/mcal/Can/src/Can.c", "src/Can.c", "runtime/mcal/Can/src/Can.c"),
            (
                "runtime/host/src/Can_HostLock.c",
                "src/Can_HostLock.c",
                "runtime/host/src/Can_HostLock.c",
            ),
            ("runtime/mcal/Can/include/Can.h", "include/Can.h", "runtime/mcal/Can/include/Can.h"),
        ):
            with self.subTest(original=original):
                path = self.copy_source(original, f"native/chain/{relative}")
                self.assertEqual(report_source(path, self.scratch), Path(report))

    def test_flat_runtime_names_do_not_admit_different_bytes(self):
        path = self.copy_source("runtime/mcal/Can/src/Can.c", "native/chain/src/Can.c", b"\n")
        self.assertIsNone(report_source(path, self.scratch))

    def test_copies_outside_the_flat_layout_remain_excluded(self):
        for destination in (
            "native/chain/third_party/src/Can.c",
            "native/chain/mutation/src/Can.c",
            "native/chain/Can.c",
            "other/chain/src/Can.c",
        ):
            with self.subTest(destination=destination):
                path = self.copy_source("runtime/mcal/Can/src/Can.c", destination)
                self.assertIsNone(report_source(path, self.scratch))

    def test_delivered_sources_still_require_matching_bytes(self):
        metadata = self.scratch / "native/delivery/meta/integration.json"
        metadata.parent.mkdir(parents=True)
        metadata.write_text(
            '{"originalBswSources": {"runtime/mcal/Can/src/Can.c": "mcal/Can/src/Can.c"}}',
            encoding="utf-8",
        )
        path = self.copy_source("runtime/mcal/Can/src/Can.c", "native/delivery/mcal/Can/src/Can.c")
        self.assertEqual(report_source(path, self.scratch), Path("runtime/mcal/Can/src/Can.c"))
        with path.open("ab") as original:
            original.write(b"\n")
        self.assertIsNone(report_source(path, self.scratch))

    def test_generated_schm_uses_content_identity_and_excludes_the_mutation(self):
        directory = self.scratch / "native/schm"
        source = directory / "generated/src/SchM_Main.c"
        source.parent.mkdir(parents=True)
        source.write_text("void SchM_Init(void) {}\n", encoding="utf-8")
        first = report_source(source, self.scratch)
        self.assertIsNotNone(first)
        source.write_text("void SchM_Init(void) { return; }\n", encoding="utf-8")
        second = report_source(source, self.scratch)
        self.assertIsNotNone(second)
        self.assertNotEqual(first, second)
        mutation = directory / "schm-refusal.c"
        source.rename(mutation)
        self.assertIsNone(report_source(mutation, self.scratch))

    def test_os_test_harness_is_not_runtime(self):
        self.assertIsNone(report_source(ROOT / "runtime/os/tests/lifecycle.c", self.scratch))

    def test_nested_macro_identity_uses_call_sites_not_local_file_ids(self):
        outer = self.scratch / "outer.h"
        inner = self.scratch / "inner.h"
        outer.write_text("#define OUTER(x) INNER(x)", encoding="utf-8")
        inner.write_text("#define INNER(x) ((x) > 0)", encoding="utf-8")

        def variant(offset, call, count):
            return {
                "filenames": ["unit.c", *(["unused.h"] * offset), str(outer), str(inner)],
                "regions": [
                    [call, 4, call, 8, count, 0, 1 + offset, 1],
                    [3, 8, 3, 12, count, 1 + offset, 2 + offset, 1],
                ],
                "branches": [[1, 2, 1, 7, count, 1 - count, 2 + offset, 0, 4]],
            }

        files = c_coverage.target_coverage(
            {}, [variant(0, 4, 1), variant(1, 4, 0), variant(0, 7, 0)]
        )
        self.assertEqual(len(files["unit.c"].branches), 4)
        self.assertEqual(sum(files["unit.c"].branches.values()), 3)
        other = self.scratch / "variant/inner.h"
        other.parent.mkdir()
        other.write_text("#define INNER(x) ((x) < 0)", encoding="utf-8")
        changed = variant(0, 4, 0)
        changed["filenames"][-1] = str(other)
        files = c_coverage.target_coverage({}, [variant(0, 4, 1), changed])
        self.assertEqual(len(files["unit.c"].branches), 4)

    def test_range_layout_and_direction_survive_source_union(self):
        combined = c_coverage.Coverage()
        for target, lines, branches in (
            ("a", {4: True, 5: False}, [(4, 1, 0), (4, 0, 0)]),
            ("b", {4: False, 5: True, 6: False}, [(4, 0, 1), (8, 0, 1)]),
        ):
            function = {
                "filenames": ["unit.c"],
                "regions": [],
                "branches": [
                    [4, column, 4, column + 2, yes, no, 0, 0, 4] for column, yes, no in branches
                ],
            }
            variant = c_coverage.target_coverage({"unit.c": lines}, [function])["unit.c"]
            combined.include(target, variant)
        self.assertEqual(combined.lines, {4: True, 5: True, 6: False})
        self.assertEqual(len(combined.branches), 6)
        self.assertEqual(sum(combined.branches.values()), 3)
        self.assertIn("5", combined.gaps["a"])
        self.assertIn("4", combined.gaps["b"])

    @unittest.skipUnless(sys.platform == "linux", "ELF profiling requires Linux")
    def test_two_real_macro_builds_export_independently(self):
        for tool in ("clang-18", "llvm-profdata-18", "llvm-cov-18", "readelf"):
            if not shutil.which(tool):
                self.skipTest(f"{tool} is not installed")
        resource = subprocess.check_output(["clang-18", "-print-resource-dir"], text=True).strip()
        if not list(Path(resource).glob("lib/linux/libclang_rt.profile-*.a")):
            self.skipTest("Clang profile runtime is not installed")
        source = self.scratch / "unit.c"
        source.write_text(
            "#define TEST(x) ((x) > 1)\nint main(int argc, char **argv) {\n"
            "#ifdef EXTRA\n if (argc == 3) return 1;\n#endif\n"
            " if (TEST(argc)) return 0;\n return 0;\n}\n",
            encoding="utf-8",
        )
        for name, defines, args in (("one", [], []), ("two", ["-DEXTRA"], ["arg"])):
            binary = self.scratch / name
            subprocess.run(
                [
                    "clang-18",
                    "-fprofile-instr-generate",
                    "-fcoverage-mapping",
                    *defines,
                    source,
                    "-o",
                    binary,
                ],
                check=True,
            )
            subprocess.run(
                [binary, *args],
                check=True,
                env={**os.environ, "LLVM_PROFILE_FILE": str(self.scratch / "%p-%m.profraw")},
            )
        builds = list(c_coverage.coverage_builds(self.scratch, self.scratch))
        self.assertEqual(len(builds), 2)
        combined = c_coverage.Coverage()
        for binary, _, profiles in builds:
            files = c_coverage.target_coverage(
                *c_coverage.collect(binary, profiles, self.scratch / "merged")
            )
            combined.include(binary.name, files[str(source)])
        self.assertTrue(combined.lines[4])
        self.assertTrue(combined.lines[7])
        self.assertEqual(len(combined.branches), 4)
        self.assertEqual(sum(combined.branches.values()), 3)

    def test_report_separates_generated_and_preserves_unity_and_fatal_guards(self):
        first = self.copy_source("runtime/mcal/Can/src/Can.c", "native/chain-a/src/Can.c")
        second = self.copy_source("runtime/mcal/Can/src/Can.c", "native/chain-b/src/Can.c")
        host = self.copy_source(
            "runtime/ecu/src/Ecu_HostBatch.c", "native/delivery/integration/src/Ecu_HostBatch.c"
        )
        metadata = self.scratch / "native/delivery/meta/integration.json"
        metadata.parent.mkdir()
        metadata.write_text(
            json.dumps(
                {
                    "originalBswSources": {
                        "runtime/ecu/src/Ecu_HostBatch.c": "integration/src/Ecu_HostBatch.c",
                    }
                }
            ),
            encoding="utf-8",
        )
        generated = self.scratch / "native/delivery/generated/src/SchM_Main.c"
        generated.parent.mkdir(parents=True)
        generated.write_text("void SchM_Init(void) {}\n", encoding="utf-8")
        unity = self.scratch / "unity/test_can"
        inputs = {
            unity: {first: {1: True, 2: False}},
            self.scratch / "production-lock": {ROOT / "runtime/host/src/Can_HostLock.c": {1: True}},
            self.scratch / "native/test": {
                **{
                    source: {1: True}
                    for source in module_sources(ROOT / "runtime")
                    if source.name != "Can.c"
                },
                second: {1: False, 2: True},
                ROOT / "runtime/os/src/Os.c": {1: True},
                ROOT / "runtime/host/src/Can_HostLock.c": {1: True},
                host: {1: True},
                generated: {1: True, 2: False},
            },
        }
        listing = {"tests": [{"command": [str(unity)]}]}
        with (
            patch.object(c_coverage.subprocess, "check_output", return_value=json.dumps(listing)),
            patch.object(
                c_coverage, "coverage_builds", return_value=[(p, p.name, []) for p in inputs]
            ),
            patch.object(c_coverage, "collect", side_effect=lambda p, *_: (inputs[p], [])),
        ):
            c_coverage.render(self.scratch, self.scratch, self.scratch)
            summary = json.loads(
                (self.scratch / "coverage-summary.json").read_text(encoding="utf-8")
            )
            index = (self.scratch / "index.html").read_text(encoding="utf-8")
            self.assertIn("generated/ · 1 files", index)
            self.assertEqual(index.count("runtime/mcal/Can/src/Can.c"), 1)
            self.assertEqual(summary["runtime"]["line_percent"], 100)
            self.assertEqual(summary["generated"]["line_percent"], 50)
            details = json.loads((self.scratch / "coverage.json").read_text(encoding="utf-8"))
            self.assertEqual(details["runtime/mcal/Can/src/Can.c"]["lines"], {"1": True, "2": True})
            for target, message in (
                (unity, "Unity"),
                (self.scratch / "production-lock", "fatal production"),
            ):
                original = inputs[target]
                inputs[target] = {}
                with self.assertRaisesRegex(ValueError, message):
                    c_coverage.render(self.scratch, self.scratch, self.scratch)
                inputs[target] = original
            inputs[self.scratch / "native/test"][generated] = {1: False}
            with self.assertRaisesRegex(ValueError, "generated/"):
                c_coverage.render(self.scratch, self.scratch, self.scratch)

    def test_each_bsw_and_mcal_module_requires_executed_lines(self):
        modules = {
            source.relative_to(ROOT).as_posix() for source in module_sources(ROOT / "runtime")
        }
        self.assertEqual(len(modules), 50)
        self.assertIn("runtime/bsw/comm/OsekNm/src/OsekNm.c", modules)
        for source in ("E2E", "E2E_P01", "E2E_P02", "E2E_P05", "E2E_SM"):
            self.assertIn(f"runtime/bsw/lib/E2E/src/{source}.c", modules)
        for routine in ("8", "8H2F", "16", "16ARC", "32", "32P4", "32P76", "64"):
            self.assertIn(f"runtime/bsw/mem/Crc/src/Crc_CalculateCRC{routine}.c", modules)
        self.assertIn("runtime/bsw/mem/MemIf/src/MemIf.c", modules)
        self.assertIn("runtime/bsw/mem/MemAcc/src/MemAcc.c", modules)
        self.assertIn("runtime/bsw/diag/Dem/src/Dem.c", modules)
        self.assertIn("runtime/bsw/diag/FiM/src/FiM.c", modules)
        self.assertIn("runtime/bsw/diag/Xcp/src/Xcp.c", modules)
        self.assertIn("runtime/mcal/Fls/src/Fls.c", modules)
        self.assertIn("runtime/mcal/Gpt/src/Gpt.c", modules)
        self.assertIn("runtime/bsw/sys/EcuM/src/EcuM.c", modules)
        self.assertIn("runtime/bsw/sys/WdgM/src/WdgM.c", modules)
        self.assertIn("runtime/bsw/sys/WdgIf/src/WdgIf.c", modules)
        self.assertIn("runtime/mcal/Wdg/src/Wdg.c", modules)
        self.assertIn("runtime/bsw/comm/CanTrcv/src/CanTrcv.c", modules)
        self.assertIn("runtime/mcal/Dio/src/Dio.c", modules)
        self.assertIn("runtime/mcal/Adc/src/Adc.c", modules)
        self.assertIn("runtime/mcal/Pwm/src/Pwm.c", modules)
        self.assertIn("runtime/bsw/io/IoHwAb/src/IoHwAb.c", modules)
        self.assertIn("runtime/mcal/Lin/src/Lin.c", modules)
        self.assertIn("runtime/bsw/comm/LinTrcv/src/LinTrcv.c", modules)
        self.assertIn("runtime/bsw/comm/LinIf/src/LinIf.c", modules)
        self.assertIn("runtime/bsw/comm/LinSM/src/LinSM.c", modules)
        c_coverage.require_runtime_module_coverage(modules)
        for module in sorted(modules):
            with self.subTest(module=module), self.assertRaisesRegex(ValueError, re.escape(module)):
                c_coverage.require_runtime_module_coverage(modules - {module})

    def test_local_lcov_unions_targets_and_keeps_both_branch_outcomes(self):
        source = ROOT / "runtime/bsw/io/IoHwAb/src/IoHwAb.c"
        key = ((7, 2, 7, 8), (), 4, 0)
        file = c_coverage.Coverage()
        file.include("a", c_coverage.Coverage({7: False}, {(*key, "true"): False}))
        file.include(
            "b",
            c_coverage.Coverage(
                {7: True, 8: False}, {(*key, "true"): True, (*key, "false"): False}
            ),
        )
        rows = c_coverage_local.lcov({source: file}).splitlines()
        self.assertEqual(rows[:5], [f"SF:{source.as_posix()}", "DA:7,1", "DA:8,0", "LF:2", "LH:1"])
        self.assertEqual(
            rows[5:], ["BRDA:7,0,0,0", "BRDA:7,0,1,1", "BRF:2", "BRH:1", "end_of_record"]
        )

    def test_local_empty_run_clears_stale_report_and_restores_normal_tests(self):
        report = self.scratch / "lcov.info"
        report.touch()
        (self.scratch / "test_a.exe.123.profraw").touch()
        with (
            patch.object(c_coverage_local, "llvm_tools", return_value=("clang", "profdata", "cov")),
            patch.object(subprocess, "run"),
        ):
            c_coverage_local.prepare(self.scratch)
            self.assertTrue((self.scratch / "active").exists())
            with self.assertRaisesRegex(SystemExit, "No runtime coverage"):
                c_coverage_local.report(self.scratch)
        self.assertFalse(report.exists())
        self.assertFalse((self.scratch / "active").exists())

    def test_full_export_restores_host_paths_and_keeps_generated_files_in_html_only(self):
        source = self.scratch / "runtime/os/src/host/linux/Os_Port.c"
        source.parent.mkdir(parents=True)
        source.touch()
        data = {
            "lines": {"9": True, "10": False},
            "branches": {"9:2-9:8 [4.0] true": True, "9:2-9:8 [4.0] false": False},
        }
        report = self.scratch / "coverage.json"
        report.write_text(
            json.dumps({"runtime/host/os/linux/Os_Port.c": data, "generated/src/demo.c": data}),
            encoding="utf-8",
        )
        output = self.scratch / "build/c-tests/coverage/lcov.info"
        with patch.object(c_coverage_local, "ROOT", self.scratch):
            c_coverage_local.export(self.scratch)
            rows = output.read_text(encoding="utf-8").splitlines()
            self.assertEqual(
                rows,
                [
                    f"SF:{source.as_posix()}",
                    "DA:9,1",
                    "DA:10,0",
                    "LF:2",
                    "LH:1",
                    "BRDA:9,0,0,1",
                    "BRDA:9,0,1,0",
                    "BRF:2",
                    "BRH:1",
                    "end_of_record",
                ],
            )
            source.unlink()
            with self.assertRaises(KeyError):
                c_coverage_local.export(self.scratch)
            self.assertFalse(output.exists())

    def test_default_entry_runs_behavioral_native_suites_and_instrumented_unity(self):
        with patch.object(
            c_coverage.subprocess, "run", return_value=CompletedProcess([], 0)
        ) as run:
            status = c_coverage.run_tests(self.scratch, self.scratch / "profiles")
        self.assertEqual(status, 0)
        cargo, _, host_lock, configure, build, ctest = [call.args[0] for call in run.call_args_list]
        self.assertEqual(
            cargo[cargo.index("--") + 1 :],
            [
                "runtime_contracts::",
                "host::",
                "integration::",
                "--skip",
                "integration::release_contracts::",
                "--skip",
                "integration::sealed_sanitizers::",
                "--skip",
                "integration::protocol::capture::",
            ],
        )
        for call in run.call_args_list:
            env = call.kwargs["env"]
            self.assertEqual(Path(env["AUTOSAR_CC"]).name, "clang-18")
            self.assertTrue(env["LLVM_PROFILE_FILE"].endswith("%p-%m.profraw"))
        self.assertEqual(
            host_lock[-4:],
            [
                "-p",
                "test_host_boundaries.py",
                "-k",
                "test_production_fatal_stops_without_signal_handler_or_crt_cleanup",
            ],
        )
        self.assertIn(
            "-DCMAKE_C_FLAGS=-O0 -g -fprofile-instr-generate -fcoverage-mapping -fprofile-update=atomic",
            configure,
        )
        self.assertEqual(build[:2], ["cmake", "--build"])
        self.assertEqual(ctest[:2], ["ctest", "--test-dir"])
