"""Real host C fault injection, without adding hooks to delivery code."""

from __future__ import annotations

import os
import platform
import shutil
import tempfile
import unittest
from pathlib import Path

from autosar_tooling import ROOT
from autosar_tooling.process.process import OwnedProcess, ProcessSpec


class HostIoTests(unittest.TestCase):
    """Use the actual native adapter and full OS link, including syscall refusal seams."""

    @unittest.skipUnless(platform.system() == "Linux", "glibc assertion receipts are Linux-only")
    def test_arti_invalid_switch_selectors_retain_fatal_guards(self):
        import os_suites

        for name, scenario, selector in [
            (None, None, None),
            ("Os_ArtiTask", "reject-task", 99),
            ("Os_ArtiService", "reject-service", 255),
        ]:
            with (
                self.subTest(function=name),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                if name is not None:
                    source = target / "src/Os_Arti.c"
                    text = source.read_text(encoding="utf-8")
                    start = text.index("OS_MEMMAP void\n" + name + "(")
                    end = text.index("\n}\n", start) + 2
                    body = text[start:end]
                    guard = "if (valid == FALSE)\n    {\n        assert(0);\n    }"
                    self.assertEqual(body.count(guard), 1)
                    source.write_text(
                        text[:start]
                        + body.replace(guard, "if (valid == FALSE) { (void)0; }")
                        + text[end:],
                        encoding="utf-8",
                    )
                with os_suites.native_session(directory, "arti-switch-guard"):
                    binary, _ = os_suites.build(
                        directory, "arti.c", ("OS_ARTI_TESTS",), target=target
                    )
                    if name is None:
                        observations = os_suites.check_arti(binary)
                        self.assertEqual(len(observations), 11)
                        print("arti-switch control normal=9 rejected=2 SIGABRT", flush=True)
                    else:
                        result = os_suites.execute(binary, scenario)
                        self.assertEqual(result["exit"], 91, result)
                        self.assertEqual(result["stdout"], "", result)
                        self.assertEqual(
                            result["stderr"],
                            f"arti_reject function={name} selector={selector}",
                            result,
                        )
                        print(f"arti-switch removed={name} exit=91 assertion-bypassed", flush=True)

    def test_rejected_kernel_state_preserves_output_and_critical_cleanup(self):
        import os_suites

        anchor = "OS_MEMMAP void\nOs_BackendGuardService(void)\n{"
        observer = "\n    extern void Os_StateGuardObserved(void);\n    Os_StateGuardObserved();"
        variants = [
            ("control", None, None, ""),
            (
                "success-status",
                "status = E_OS_STATE;",
                "status = E_OK;",
                "STATE_REJECTION result=0 output=99 queries=1 guards=3 enter=1 exit=1",
            ),
            (
                "changed-output",
                "status = E_OS_STATE;",
                "*state = SUSPENDED; status = E_OS_STATE;",
                "STATE_REJECTION result=7 output=3 queries=1 guards=2 enter=1 exit=1",
            ),
            (
                "missing-release",
                "taskEXIT_CRITICAL();",
                "(void)0;",
                "STATE_REJECTION result=7 output=99 queries=1 guards=2 enter=1 exit=0",
            ),
            (
                "extra-guard",
                "if (status == E_OK)\n            {\n                Os_BackendGuardService();\n            }",
                "Os_BackendGuardService();",
                "STATE_REJECTION result=7 output=99 queries=1 guards=3 enter=1 exit=1",
            ),
        ]
        for name, old, new, error in variants:
            with (
                self.subTest(variant=name),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                lifecycle = target / "src/Os_Lifecycle.c"
                lifecycle_text = lifecycle.read_text(encoding="utf-8")
                self.assertEqual(lifecycle_text.count(anchor), 1)
                lifecycle.write_text(
                    lifecycle_text.replace(anchor, anchor + observer), encoding="utf-8"
                )
                if old is not None:
                    source = target / "src/Os_TaskQueue.c"
                    text = source.read_text(encoding="utf-8")
                    start = text.index("OS_MEMMAP StatusType\nOs_BackendState(")
                    end = text.index("\n}\n", start) + 3
                    body = text[start:end]
                    self.assertEqual(body.count(old), 1)
                    text = text[:start] + body.replace(old, new) + text[end:]
                    source.write_text(text, encoding="utf-8")
                shutil.copyfile(
                    ROOT / "tests/fixtures/os_state_switch.c", target / "tests/os_state_switch.c"
                )
                with os_suites.native_session(directory, "state-switch-" + name):
                    binary, _ = os_suites.build(
                        directory,
                        "os_state_switch.c",
                        target=target,
                        link_flags=tuple(
                            "-Wl,--wrap=" + function
                            for function in (
                                "eTaskGetState",
                                "vPortEnterCritical",
                                "vPortExitCritical",
                            )
                        ),
                    )
                    if old is None:
                        self.assertGreater(len(os_suites.check_lifecycle(binary)), 3)
                        result = os_suites.execute(binary, "invalid-arti-state")
                        self.assertIn(
                            "ARTI_STATE_QUERY eDeleted", result["stderr"].splitlines(), result
                        )
                        self.assertEqual(result["exit"], 7, result)
                        self.assertRegex(
                            result["stdout"], r"(?m)^lifecycle=Closed state=Failed reason=7\b"
                        )
                    else:
                        result = os_suites.execute(binary, "normal")
                        self.assertEqual(result["exit"], 63, result)
                        self.assertEqual(result["stdout"], "", result)
                        self.assertEqual(result["stderr"], error, result)

    def test_native_bytes_and_record_completion(self):
        import os_suites

        with tempfile.TemporaryDirectory() as temporary, os_suites.host_target():
            directory = Path(temporary)
            target = None
            if os.name == "nt":
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                # Redirect only the selected production TUs after platform declarations.
                for relative in (
                    "src/host/windows/Os_HostWindows.c",
                    "src/host/windows/Os_Stack.c",
                ):
                    source = target / relative
                    text = source.read_text(encoding="utf-8")
                    text = text.replace(
                        '#include "Os_HostIo.h"',
                        '#include "Os_HostIo.h"\n'
                        "BOOL WINAPI HostIoWriteFile(HANDLE, LPCVOID, DWORD, LPDWORD, LPOVERLAPPED);\n"
                        "#define WriteFile HostIoWriteFile",
                    )
                    source.write_text(text, encoding="utf-8")
            with os_suites.native_session(directory, "host-io"):
                binary, _ = os_suites.build(
                    directory,
                    str(ROOT / "tests/fixtures/host_io.c"),
                    target=target,
                    link_flags=()
                    if os.name == "nt"
                    else tuple(
                        f"-Wl,--wrap={name}"
                        for name in (
                            "write",
                            "sigemptyset",
                            "sigaddset",
                            "sigpending",
                            "sigismember",
                        )
                    ),
                )
                expected = {
                    "format": b"zero=0 max=18446744073709551615 hex=ffffffffffffffff fault=000000A5\x00\r\n",
                    "capacity": b"",
                    "hex-width": b"",
                    "hex-value": b"",
                    "hex-case": b"",
                    "broken-pipe": b"",
                    "partial": b"abcdef",
                    "zero": b"",
                    "partial-error": b"ab",
                }
                if os.name != "nt":
                    expected.update(
                        {"interrupted": b"abcdef", "pending-pipe": b"", "errno-sequence": b"abcdef"}
                    )
                for case, output in expected.items():
                    with self.subTest(case=case):
                        result = OwnedProcess(
                            ProcessSpec.seconds(
                                [str(binary), case],
                                directory,
                                10,
                                directory,
                                case,
                            )
                        ).wait()
                        actual = result.stdout.read_bytes()
                        self.assertEqual(
                            result.exit_code, 0, (case, actual, result.stderr.read_bytes())
                        )
                        self.assertEqual(actual, output, case)

                fault = (
                    b"FATAL state=Failed reason=13 controllers_exhausted=1\nFAULT role=S "
                    + (b"exception=" if os.name == "nt" else b"signal=")
                    + b"00000000 captured=1 record_complete=1\n"
                )
                fatal_cases = ("fatal-partial", "fatal-zero", "fatal-broken-pipe")
                if os.name != "nt":
                    fatal_cases += ("fatal-interrupted", "fatal-errno")
                for case in fatal_cases:
                    with self.subTest(case=case):
                        result = OwnedProcess(
                            ProcessSpec.seconds(
                                [str(binary), case],
                                directory,
                                10,
                                directory,
                                case,
                            )
                        ).wait()
                        output, errors = result.stdout.read_bytes(), result.stderr.read_bytes()
                        self.assertEqual(result.exit_code, 13, (case, output, errors))
                        self.assertEqual(
                            output,
                            fault
                            if case in ("fatal-partial", "fatal-interrupted", "fatal-errno")
                            else b"",
                            case,
                        )
                        self.assertEqual(
                            errors, fault if case == "fatal-broken-pipe" else b"", case
                        )
