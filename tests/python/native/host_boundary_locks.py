"""Real host C fault injection, without adding hooks to delivery code."""

from __future__ import annotations

import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

from autosar_tooling import ROOT
from autosar_tooling.c_runtime import public_include_directories
from autosar_tooling.process.process import OwnedProcess, ProcessSpec


class HostBoundaryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        coverage = sys.platform == "linux" and os.environ.get("AUTOSAR_C_COVERAGE") == "1"
        # Coverage owns TMPDIR and collects the binary after this test process exits.
        temporary = tempfile.TemporaryDirectory(prefix="host-lock-", delete=not coverage)
        if not coverage:
            cls.addClassCleanup(temporary.cleanup)
        cls.directory = Path(temporary.name)
        requested = os.environ.get("AUTOSAR_CC") or shutil.which("gcc")
        if not requested or not Path(requested).is_file():
            raise RuntimeError("Host boundary tests require the native GCC")
        cls.compiler = str(Path(requested).resolve())
        # The lock fixture needs only the generated policy type. Compile against the real execution ABI.
        generated = cls.directory / "generated"
        generated.mkdir()
        (generated / "Ecu_Config.h").write_text(
            '#ifndef ECU_CONFIG_H\n#define ECU_CONFIG_H\n#include "Std_Types.h"\n'
            "typedef enum { ECU_TX_SYNCHRONOUS = 0, ECU_TX_QUEUED = 1 } EcuTxConfirmation;\n"
            "typedef struct { EcuTxConfirmation tx_confirmation; } EcuPolicyConfig;\n"
            "extern const EcuPolicyConfig Ecu_Policy;\n#endif\n",
            encoding="utf-8",
        )
        cls.flags = [
            "-std=c99",
            "-O1",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-pedantic",
            "-I" + str(ROOT / "runtime/bsw/diag/Det/src"),
            *("-I" + str(path) for path in public_include_directories(ROOT / "runtime")),
            "-I" + str(ROOT / "runtime/mcal/Can/src"),
            "-I" + str(ROOT / "runtime/host/src"),
            "-I" + str(ROOT / "runtime/host/include"),
            "-I" + str(ROOT / "runtime/ecu/src"),
            # The mainline CAN headers use the generated ComStack_Cfg.h widths.
            "-I" + str(ROOT / "core/tests/fixtures/bsw-contracts"),
            "-I" + str(generated),
        ]
        suffix = ".exe" if os.name == "nt" else ""
        cls.lock = cls.directory / ("lock" + suffix)
        cls.production_lock = cls.directory / ("production-lock" + suffix)
        header = ROOT / "tests/fixtures/host_lock_faults.h"
        obj = cls.directory / "lock.o"
        result = cls.execute(
            [
                cls.compiler,
                *cls.flags,
                "-include",
                str(header),
                "-c",
                str(ROOT / "runtime/host/src/Can_HostLock.c"),
                "-o",
                str(obj),
            ],
            "compile-lock",
        )
        if not result.success:
            raise RuntimeError(result.stderr.read_text(encoding="utf-8", errors="replace"))
        sources = [ROOT / "runtime/mcal/Can/src/Can.c", ROOT / "runtime/bsw/diag/Det/src/Det.c"]
        sources += [
            ROOT / "runtime/host/src" / name
            for name in ("Can_Host.c", "Det_Host.c", "SchM_CanIf_Host.c")
        ]
        sources.append(ROOT / "core/tests/fixtures/bsw-contracts/execution_sink.c")
        result = cls.execute(
            [
                cls.compiler,
                *cls.flags,
                str(obj),
                str(ROOT / "tests/fixtures/host_lock_faults.c"),
                *(str(path) for path in sources),
                *([] if os.name == "nt" else ["-pthread"]),
                "-o",
                str(cls.lock),
            ],
            "link-lock",
        )
        if not result.success:
            raise RuntimeError(result.stderr.read_text(encoding="utf-8", errors="replace"))

        coverage_flags = []
        if coverage:
            coverage_flags = [
                "-fprofile-instr-generate",
                "-fprofile-update=atomic",
                "-fcoverage-mapping",
                "-DAUTOSAR_GCOV_FATAL_EXIT",
                "-Wl,--wrap=_exit",
                str(ROOT / "core/tests/fixtures/os/gcov_exit.c"),
            ]
        result = cls.execute(
            [
                cls.compiler,
                *cls.flags,
                *coverage_flags,
                str(ROOT / "runtime/host/src/Can_HostLock.c"),
                str(ROOT / "tests/fixtures/host_lock_faults.c"),
                *(str(path) for path in sources),
                *([] if os.name == "nt" else ["-pthread"]),
                "-o",
                str(cls.production_lock),
            ],
            "production-lock",
        )
        if not result.success:
            raise RuntimeError(result.stderr.read_text(encoding="utf-8", errors="replace"))

    def test_all_production_locks_serialize_real_threads(self):
        result = self.execute([str(self.production_lock), "parallel"], "parallel")
        self.assertTrue(result.success, result.stderr.read_text(encoding="utf-8"))

    def test_production_fatal_stops_without_signal_handler_or_crt_cleanup(self):
        for case in (
            "nest-strict",
            "nest-same",
            "nest-driver",
            "exit-driver",
            "exit-area",
            "exit-wrong",
            "exit-other-thread",
            "exit-driver-as-area",
            "exit-area-as-driver",
            "invalid-enter",
            "negative-enter",
            "invalid-exit",
            "negative-exit",
        ):
            with self.subTest(case=case):
                result = self.execute([str(self.production_lock), case], "production-" + case)
                self.assertEqual(result.exit_code, 134, result.stdout.read_text(encoding="utf-8"))
                self.assertEqual(result.stdout.read_bytes(), b"")
                self.assertEqual(result.stderr.read_bytes(), b"")

    @classmethod
    def execute(cls, argv, stage):
        return OwnedProcess(
            ProcessSpec.seconds(argv, cls.directory, 60, cls.directory, stage)
        ).wait()

    def test_public_status_names_and_unknown_fallback(self):
        binary = self.directory / ("status-names.exe" if os.name == "nt" else "status-names")
        result = self.execute(
            [
                self.compiler,
                *self.flags,
                str(ROOT / "tests/fixtures/host_status_names.c"),
                "-o",
                str(binary),
            ],
            "status-names-build",
        )
        self.assertEqual(
            result.exit_code,
            0,
            (result.stdout.read_text(encoding="utf-8"), result.stderr.read_text(encoding="utf-8")),
        )
        result = self.execute([str(binary)], "status-names-run")
        self.assertEqual(
            result.exit_code,
            0,
            (result.stdout.read_text(encoding="utf-8"), result.stderr.read_text(encoding="utf-8")),
        )
        self.assertEqual(result.stderr.read_text(encoding="utf-8"), "")
        self.assertEqual(
            result.stdout.read_text(encoding="utf-8").splitlines(),
            [
                "OK",
                "CONFIG",
                "SIGNAL_ID",
                "SIGNAL_VALUE",
                "DIRECTION",
                "FRAME_ID",
                "FRAME_DLC",
                "CONTROLLER",
                "TIME",
                "TP_SEQUENCE",
                "TP_TIMEOUT",
                "TP_LENGTH",
                "TP_FLOW",
                "TP_BUSY",
                "IO",
                "NVM",
                "CAN_BUSY",
                "INTERNAL",
            ],
        )

    def test_driver_lock_and_areas_admit_sequential_use(self):
        result = self.execute([str(self.lock), "normal"], "normal")
        self.assertTrue(result.success, result.stdout.read_text(encoding="utf-8"))

    @unittest.skipUnless(os.name == "nt", "Windows self-termination refusal")
    def test_refused_self_termination_selects_trap_without_returning(self):
        result = self.execute([str(self.lock), "terminate-refused"], "terminate-refused")
        self.assertEqual(result.exit_code, 92, result.stdout.read_text(encoding="utf-8"))
        self.assertIn("LOCK_TRAP", result.stdout.read_text(encoding="utf-8"))

    def test_invalid_owners_and_areas_are_fatal(self):
        for case in (
            "nest-strict",
            "nest-same",
            "nest-driver",
            "exit-driver",
            "exit-area",
            "exit-wrong",
            "exit-other-thread",
            "exit-driver-as-area",
            "exit-area-as-driver",
            "invalid-enter",
            "negative-enter",
            "invalid-exit",
            "negative-exit",
        ):
            with self.subTest(case=case):
                result = self.execute([str(self.lock), case], case)
                output = result.stdout.read_text(encoding="utf-8")
                self.assertEqual(result.exit_code, 91, output)
                self.assertIn("LOCK_FATAL", output)
                self.assertNotIn("UNEXPECTED_LOCK", output)
                self.assertNotIn("UNEXPECTED_UNLOCK", output)

    def test_void_lock_failures_select_fatal_policy_and_never_return(self):
        cases = (
            ["once", "mutex-init"] if os.name == "nt" else ["once", "mutex-init", "lock", "unlock"]
        )
        # The driver lock and a module area are separate instances of the helper.
        for case, instance in (
            (case, instance) for case in cases for instance in ("fatal", "area")
        ):
            with self.subTest(case=case, instance=instance):
                result = self.execute([str(self.lock), case, instance], case + "-" + instance)
                output = result.stdout.read_text(encoding="utf-8")
                self.assertEqual(result.exit_code, 91, output)
                self.assertIn("LOCK_FATAL", output)
                self.assertNotIn("UNEXPECTED_UNLOCK", output)
