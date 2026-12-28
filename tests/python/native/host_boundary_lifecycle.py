"""Real host C fault injection, without adding hooks to delivery code."""

from __future__ import annotations

import os
import platform
import re
import shutil
import signal
import tempfile
import time
import unittest
from pathlib import Path

from autosar_tooling import ROOT
from autosar_tooling.process.process import OwnedProcess, ProcessSpec


@unittest.skipUnless(platform.system() == "Linux", "Linux native facilities")
class NativeFacilityLifecycleTests(unittest.TestCase):
    def assert_nested_failure(self, result, expected):
        lines = result["stderr"].splitlines()
        self.assertEqual(len(lines), 2, result)
        self.assertEqual(lines[0], expected, result)
        self.assertRegex(
            lines[1],
            r"^nested_entry thread=(?P<thread>[1-9]\d*) owner_thread=(?P=thread) "
            r"depth=\d+ native_sp=0x[1-9a-f][0-9a-f]* outer_sp=0x[0-9a-f]+$",
            result,
        )

    def test_watchdog_capture_stops_before_delegation(self):
        fixtures = ROOT / "core/tests/fixtures/host-batch"
        observer = (fixtures / "linux_watchdog_capture.c").read_text(encoding="utf-8")
        variants = (
            ("control", observer, True, "P"),
            ("missing-stop", observer.replace("raise(SIGSTOP)", "0"), False, "PD"),
            (
                "missing-ptrace",
                observer.replace(
                    "prctl(PR_SET_PTRACER, (unsigned long)getppid(), 0UL, 0UL, 0UL)", "0"
                ),
                True,
                "",
            ),
        )
        compiler = os.environ.get("AUTOSAR_CC") or shutil.which("gcc")
        self.assertTrue(compiler)
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            for name, source, expected_stop, expected_output in variants:
                case = directory / name
                case.mkdir(mode=0o700)
                (case / "linux_watchdog_capture.c").write_text(source, encoding="utf-8")
                harness = case / "control.c"
                shutil.copyfile(fixtures / "linux_watchdog_capture_control.c", harness)
                binary = case / "control"
                built = OwnedProcess(
                    ProcessSpec.seconds(
                        [
                            str(Path(compiler).resolve()),
                            "-std=c99",
                            "-Wall",
                            "-Wextra",
                            "-Werror",
                            "-pedantic",
                            "-I" + str(ROOT / "runtime/os/include"),
                            "-I" + str(ROOT / "runtime/os/src"),
                            "-I" + str(ROOT / "runtime/common/include"),
                            str(harness),
                            "-Wl,--wrap=prctl",
                            "-o",
                            str(binary),
                        ],
                        case,
                        30,
                        case,
                        name,
                    )
                ).wait()
                self.assertTrue(built.success, built.stderr.read_text(encoding="utf-8"))
                for entry in (
                    "backend",
                    "request",
                    "abort",
                    "abort-zero",
                    "secondary",
                    "first-failure",
                    "other",
                ):
                    with self.subTest(variant=name, entry=entry):
                        process = OwnedProcess(
                            ProcessSpec.seconds([str(binary), entry], case, 10, case, entry)
                        )
                        try:
                            pid = int(process.registration["pid"])
                            wanted_stop = expected_stop and entry not in ("other", "secondary")
                            stops = 2 if wanted_stop and entry == "first-failure" else 1
                            for index in range(stops):
                                stopped = False
                                deadline = time.monotonic() + 5
                                while time.monotonic() < deadline:
                                    # Read the phase marker before state, so a stale first
                                    # stop cannot satisfy the second observation.
                                    output = Path(process.registration["stdout"]).read_text(
                                        encoding="utf-8"
                                    )
                                    try:
                                        status = Path(f"/proc/{pid}/status").read_text(
                                            encoding="utf-8"
                                        )
                                    except FileNotFoundError:
                                        break
                                    stopped = "\nState:\tT " in status
                                    if (
                                        stopped
                                        and (index == 0 or "R" in output)
                                        or "\nState:\tZ " in status
                                    ):
                                        break
                                    os.sched_yield()
                                output = Path(process.registration["stdout"]).read_text(
                                    encoding="utf-8"
                                )
                                self.assertEqual(stopped, wanted_stop)
                                if stopped:
                                    prefix = expected_output
                                    if index != 0:
                                        prefix += "R" + expected_output
                                    self.assertEqual(output, prefix)
                                    os.kill(pid, signal.SIGCONT)
                            result = process.wait()
                            self.assertEqual(result.exit_code, 77, result)
                            final_output = (
                                "PD"
                                if name != "missing-ptrace" and entry not in ("other", "secondary")
                                else "D"
                            )
                            if entry == "first-failure":
                                final_output = "PRPD" if name != "missing-ptrace" else "RD"
                            self.assertEqual(
                                result.stdout.read_text(encoding="utf-8"), final_output
                            )
                            # Both mutants violate the control's before-delegation observation.
                            if name != "control" and entry != "other":
                                self.assertFalse(stopped and output == "P")
                        finally:
                            if not process.finished:
                                process.cancel()

    def test_native_atomic_storage_constraints(self):
        import os_suites

        cases = (
            (
                "src/host/common/Os_HostTypes.h",
                (
                    (
                        "OS_ATOMIC32_WIDTH",
                        "typedef LONG Os_Atomic32Type;",
                        "typedef int64_t Os_Atomic32Type;",
                    ),
                    (
                        "OS_ATOMIC32_ALIGN",
                        "typedef LONG Os_Atomic32Type;",
                        "typedef LONG Os_Atomic32Type __attribute__((aligned(1)));",
                    ),
                    (
                        "OS_ATOMIC64_WIDTH",
                        "typedef uint64_t Os_Atomic64Type;",
                        "typedef uint32_t Os_Atomic64Type __attribute__((aligned(8)));",
                    ),
                    (
                        "OS_ATOMIC64_ALIGN",
                        "typedef uint64_t Os_Atomic64Type;",
                        "typedef uint64_t Os_Atomic64Type __attribute__((aligned(1)));",
                    ),
                ),
            ),
            (
                "include/Arti_Types.h",
                (
                    (
                        "ARTI_ATOMIC32_WIDTH",
                        "typedef int32_t Arti_Atomic32Type;",
                        "typedef int64_t Arti_Atomic32Type;",
                    ),
                ),
            ),
            (
                "src/host/linux/Os_HostLinuxTypes.h",
                (("OS_HOST_LONG_WIDTH", "typedef int32_t     LONG;", "typedef int64_t LONG;"),),
            ),
        )
        retained = os.environ.get("AUTOSAR_OS_OUTPUT_DIRECTORY")
        output = Path(retained) / "atomic-type-guards" if retained else None
        with (
            os_suites.host_target(),
            os_suites.retained_workspace(output) as directory,
            os_suites.native_session(directory, "atomic-type-guards"),
        ):
            flags = [
                os_suites.compiler(),
                "-std=c99",
                "-O1",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-pedantic",
                "-fexceptions",
                *([] if os.name == "nt" else ["-pthread"]),
                "-I" + str(os_suites.TARGET / "include"),
                "-I" + str(os_suites.TARGET / "src"),
                "-I" + str(os_suites.TARGET / "src/host/common"),
                *(
                    [
                        "-I"
                        + str(
                            os_suites.TARGET
                            / ("src/host/windows" if os.name == "nt" else "src/host/linux")
                        )
                    ]
                ),
                "-I" + str(ROOT / "runtime/common/include"),
            ]

            def compile_header(name, label, text):
                case = directory / label
                case.mkdir()
                header = case / name
                header.write_text(text, encoding="utf-8")
                source = case / "types.c"
                source.write_text(f'#include "{name}"\n', encoding="utf-8")
                return header, os_suites.run_native(
                    [*flags, "-c", str(source), "-o", str(case / "types.o")],
                    timeout=30,
                    env={"LC_ALL": "C"},
                )

            for relative, variants in cases:
                name = Path(relative).name
                original = (os_suites.TARGET / relative).read_text(encoding="utf-8")
                _, control = compile_header(name, name + "-control", original)
                self.assertEqual(control.returncode, 0, control)
                self.assertEqual(control.stderr, "", control)
                for guard, before, after in variants:
                    with self.subTest(guard=guard):
                        self.assertEqual(original.count(before), 1)
                        changed = original.replace(before, after)
                        pattern = re.compile(r"(?m)^[ \t]*" + guard + r"\s*=\s*[^,]+,")
                        matches = list(pattern.finditer(changed))
                        self.assertEqual(len(matches), 1)
                        match = matches[0]
                        first = changed.count("\n", 0, match.start()) + 1
                        last = changed.count("\n", 0, match.end()) + 1
                        header, rejected = compile_header(name, guard, changed)
                        self.assertNotEqual(rejected.returncode, 0, rejected)
                        diagnostics = rejected.stderr.replace("\\", "/")
                        lines = re.findall(
                            re.escape(header.as_posix()) + r":(\d+):\d+: error:", diagnostics
                        )
                        self.assertTrue(any(first <= int(line) <= last for line in lines), rejected)
                        self.assertIn("negative", diagnostics, rejected)
                        _, unchecked = compile_header(
                            name,
                            guard + "-disabled",
                            pattern.sub(f"    {guard} = 1,", changed),
                        )
                        self.assertEqual(unchecked.returncode, 0, unchecked)
                        self.assertEqual(unchecked.stderr, "", unchecked)
                        print(
                            f"atomic-guard={guard} invalid=rejected disabled=compiled", flush=True
                        )

    def test_startup_gate_failures_stop_before_continuation(self):
        import os_suites

        retained = os.environ.get("AUTOSAR_OS_OUTPUT_DIRECTORY")
        with os_suites.host_target():
            for operation in ("wait", "publish", "context"):
                for unchecked in (False, True):
                    output = (
                        Path(retained) / "startup-gates" / f"{operation}-{unchecked}"
                        if retained
                        else None
                    )
                    # Subtest failures must leave through the retaining context first.
                    with (
                        self.subTest(operation=operation, unchecked=unchecked),
                        os_suites.retained_workspace(output) as directory,
                    ):
                        target = directory / "target"
                        shutil.copytree(os_suites.TARGET, target)
                        source = target / "src/Os_Lifecycle.c"
                        text = source.read_text(encoding="utf-8")
                        stage = f"startup_gate_failure={operation}\n"
                        continued = f"startup_gate_continued={operation}\n"
                        return_type, arguments, unused, result = (
                            (
                                "DWORD",
                                "HANDLE gate, DWORD interval",
                                "(void)gate;\n    (void)interval;",
                                "WAIT_FAILED",
                            )
                            if operation == "wait"
                            else ("int", "HANDLE gate", "(void)gate;", "0")
                        )
                        helper = (
                            f"OS_MEMMAP static {return_type} startup_gate_failure({arguments})\n{{\n"
                            f"    {unused}\n"
                            f'    (void)Os_HostWriteBytes(1, "startup_gate_failure={operation}\\n", {len(stage)}u);\n'
                            f"    return {result};\n}}\n"
                            "OS_MEMMAP static void __attribute__((noreturn)) startup_gate_continued(void)\n{\n"
                            f'    (void)Os_HostWriteBytes(1, "startup_gate_continued={operation}\\n", {len(continued)}u);\n'
                            "    ExitProcess(91u);\n}\n"
                        )
                        if operation == "context":
                            helper = helper[helper.index("OS_MEMMAP static void") :]
                        anchor = "OS_MEMMAP static DWORD WINAPI\nnative_task_start(void *argument)"
                        self.assertEqual(text.count(anchor), 1)
                        text = text.replace(anchor, helper + anchor)
                        if operation == "context":
                            text = text.replace(
                                anchor + "\n{", anchor + "\n{\n    argument = NULL;"
                            )
                            old = (
                                "    if (start == NULL)\n    {\n"
                                "        ExitProcess(E_OS_STATE);\n    }\n"
                            )
                            new = old.replace(
                                "        ExitProcess(E_OS_STATE);",
                                f'        (void)Os_HostWriteBytes(1, "startup_gate_failure=context\\n", {len(stage)}u);\n'
                                "        ExitProcess(E_OS_STATE);",
                            )
                            fatal = "ExitProcess(E_OS_STATE);"
                        elif operation == "wait":
                            old = (
                                "    if (WaitForSingleObject(start->gate, INFINITE) != (DWORD)WAIT_OBJECT_0)\n    {\n"
                                "        ExitProcess(E_OS_STATE);\n    }\n"
                            )
                            new = old.replace("WaitForSingleObject", "startup_gate_failure")
                            fatal = "ExitProcess(E_OS_STATE);"
                        else:
                            old = (
                                "    ++task_thread_count;\n"
                                "    if (Os_HostSetEvent(start->gate) == 0)\n    {\n"
                                "        Os_BackendShutdown(E_OS_STATE);\n    }\n"
                            )
                            new = old.replace("Os_HostSetEvent", "startup_gate_failure")
                            fatal = "Os_BackendShutdown(E_OS_STATE);"
                        if unchecked:
                            self.assertEqual(new.count(fatal), 1)
                            new = new.replace(fatal, "(void)0;")
                        self.assertEqual(text.count(old), 1)
                        source.write_text(
                            text.replace(old, new + "    startup_gate_continued();\n"),
                            encoding="utf-8",
                        )
                        build = directory / "build"
                        build.mkdir()
                        with os_suites.native_session(directory, "startup-gate"):
                            binary, _ = os_suites.build(build, "native_stack.c", target=target)
                            observation = os_suites.execute(binary, "normal")
                        self.assertEqual(observation["exit"], 91 if unchecked else 7, observation)
                        self.assertEqual(
                            observation["stderr"],
                            (stage + (continued if unchecked else "")).strip(),
                            observation,
                        )
                        if unchecked or operation in {"wait", "context"}:
                            self.assertEqual(observation["stdout"], "", observation)
                        else:
                            self.assertIn(
                                "lifecycle=Closed state=Failed reason=7",
                                observation["stdout"],
                                observation,
                            )
                            self.assertIn(" threads=3 ", observation["stdout"], observation)
                        print(observation, flush=True)

    @unittest.skipUnless(platform.system() == "Linux", "Linux actor signal protocol")
    def test_startup_stop_waits_for_actor_initialization(self):
        import os_suites

        retained = os.environ.get("AUTOSAR_OS_OUTPUT_DIRECTORY")
        for unchecked in (False, True):
            output = Path(retained) / f"startup-stop-{unchecked}" if retained else None
            with (
                self.subTest(unchecked=unchecked),
                os_suites.host_target(),
                os_suites.retained_workspace(output) as directory,
            ):
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                source = target / "src/host/linux/Os_HostLinux.c"
                text = source.read_text(encoding="utf-8")

                def replace_once(before, after):
                    nonlocal text
                    self.assertEqual(text.count(before), 1)
                    text = text.replace(before, after)

                replace_once(
                    "OS_MEMMAP static void *\nactor_start(void *argument)",
                    "static HANDLE startup_actor;\n"
                    "static unsigned startup_created;\n"
                    "static int32_t startup_paused;\n"
                    "static int32_t startup_released;\n"
                    "OS_MEMMAP static void *\nactor_start(void *argument)",
                )
                # C and D are created first; hold the first Task before TLS publication.
                replace_once(
                    "    if (launch_actor(thread, reserve) != 0)\n    {",
                    "    if (++startup_created == 3u) {\n"
                    "        startup_actor = thread;\n    }\n"
                    "    if (launch_actor(thread, reserve) != 0)\n    {",
                )
                replace_once(
                    "    current_thread = thread;\n    OS_LINUX_STACK_START",
                    "    if (thread == startup_actor) {\n"
                    "        (void)InterlockedExchange(&startup_paused, 1);\n"
                    "        futex_wake(&startup_paused);\n"
                    "        while (InterlockedCompareExchange(&startup_released, 0, 0) == 0) {\n"
                    "            futex_wait(&startup_released, 0);\n        }\n    }\n"
                    "    current_thread = thread;\n    OS_LINUX_STACK_START",
                )
                replace_once(
                    "        (void)InterlockedExchange(&thread->requested, INT32_MAX);\n",
                    "        if (thread == startup_actor) {\n"
                    "            while (InterlockedCompareExchange(&startup_paused, 0, 0) == 0) {\n"
                    "                futex_wait(&startup_paused, 0);\n            }\n        }\n"
                    "        (void)InterlockedExchange(&thread->requested, INT32_MAX);\n",
                )
                replace_once(
                    "        if (pthread_kill(thread->thread, SIGRTMIN + 1) == 0)\n        {\n",
                    "        if (thread == startup_actor) {\n"
                    '            (void)Os_HostWriteBytes(1, "startup_stop=before_tls\\n", 24u);\n'
                    "        }\n"
                    "        if (pthread_kill(thread->thread, SIGRTMIN + 1) == 0)\n        {\n"
                    "            if (thread == startup_actor) {\n"
                    "                (void)InterlockedExchange(&startup_released, 1);\n"
                    "                futex_wake(&startup_released);\n            }\n",
                )
                replace_once(
                    "    if (thread == NULL)\n    {\n        _exit(1);\n    }",
                    "    if (thread == NULL)\n    {\n"
                    "        (void)Os_HostWriteBytes(1, "
                    '"startup_stop=tls_uninitialized\\n", 31u);\n'
                    "        _exit(1);\n    }",
                )
                replace_once(
                    "            if (pthread_sigmask(SIG_SETMASK, "
                    "&thread->startup_mask, NULL) != 0)\n            {\n"
                    "                ExitProcess(1u);\n            }\n",
                    "            if (pthread_sigmask(SIG_SETMASK, "
                    "&thread->startup_mask, NULL) != 0)\n            {\n"
                    "                ExitProcess(1u);\n            }\n"
                    "            sigset_t actual;\n"
                    "            if (pthread_sigmask(SIG_SETMASK, NULL, &actual) != 0 ||\n"
                    "                sigismember(&actual, SIGRTMIN) !=\n"
                    "                    sigismember(&thread->startup_mask, SIGRTMIN) ||\n"
                    "                sigismember(&actual, SIGRTMIN + 1) !=\n"
                    "                    sigismember(&thread->startup_mask, SIGRTMIN + 1)) {\n"
                    "                ExitProcess(92u);\n            }",
                )
                if unchecked:
                    replace_once(
                        "pthread_sigmask(SIG_BLOCK, &blocked, &thread->startup_mask)",
                        "pthread_sigmask(SIG_BLOCK, NULL, &thread->startup_mask)",
                    )
                source.write_text(text, encoding="utf-8")
                backend = target / "src/Os_Lifecycle.c"
                text = backend.read_text(encoding="utf-8")
                replace_once(
                    "    ++task_thread_count;\n    if (Os_HostSetEvent(start->gate) == 0)\n    {\n",
                    "    ++task_thread_count;\n    if (0 == 0)\n    {\n",
                )
                backend.write_text(text, encoding="utf-8")
                build = directory / "build"
                build.mkdir()
                with os_suites.native_session(directory, "startup-stop"):
                    binary, _ = os_suites.build(build, "native_stack.c", target=target)
                    observation = os_suites.execute(binary, "normal")
                self.assertEqual(observation["exit"], 1 if unchecked else 7, observation)
                self.assertEqual(
                    observation["stderr"],
                    "startup_stop=before_tls"
                    + ("\nstartup_stop=tls_uninitialized" if unchecked else ""),
                    observation,
                )
                if unchecked:
                    self.assertEqual(observation["stdout"], "", observation)
                else:
                    self.assertIn(
                        "lifecycle=Closed state=Failed reason=7",
                        observation["stdout"],
                        observation,
                    )
                    self.assertIn(" threads=3 ", observation["stdout"], observation)
                print(f"startup-stop unchecked={unchecked} {observation}", flush=True)

    def test_stack_fault_and_ordinary_close_publish_reason_atomically(self):
        import os_suites

        variants = (
            ("atomic", "ordinary-write")
            if os.environ.get("AUTOSAR_SANITIZE") == "thread"
            else ("atomic",)
        )
        retained = os.environ.get("AUTOSAR_OS_OUTPUT_DIRECTORY")
        with os_suites.host_target():
            for variant in variants:
                output = Path(retained) / "shutdown-reason" / variant if retained else None
                with (
                    self.subTest(variant=variant),
                    os_suites.retained_workspace(output) as directory,
                ):
                    target = directory / "target"
                    shutil.copytree(os_suites.TARGET, target)
                    source = target / "src/Os_Lifecycle.c"
                    text = source.read_text(encoding="utf-8")
                    anchor = "#include <string.h>\n"
                    self.assertEqual(text.count(anchor), 1)
                    text = text.replace(
                        anchor,
                        anchor + "void Os_TestBeforeReasonStore(StatusType value);\n"
                        "void Os_TestAfterReasonStore(StatusType value);\n",
                        1,
                    )
                    pattern = r"(?m)^( +)(\(void\)Os_HostAtomicExchange\(&shutdown_reason, (E_OS_STACKFAULT|error)\);)$"
                    self.assertEqual(len(re.findall(pattern, text)), 4)

                    def handshake(match, variant=variant):
                        indent, operation, value = match.groups()
                        if variant == "ordinary-write":
                            operation = "shutdown_reason = " + value + ";"
                        return (
                            indent
                            + "Os_TestBeforeReasonStore("
                            + value
                            + ");\n"
                            + indent
                            + operation
                            + "\n"
                            + indent
                            + "Os_TestAfterReasonStore("
                            + value
                            + ");"
                        )

                    source.write_text(re.sub(pattern, handshake, text), encoding="utf-8")
                    shutil.copy2(
                        ROOT / "tests/fixtures/os_shutdown_reason.c",
                        target / "tests/shutdown_reason.c",
                    )
                    build = directory / "build"
                    build.mkdir()
                    with os_suites.native_session(directory, "shutdown-reason"):
                        binary, _ = os_suites.build(
                            build, "shutdown_reason.c", ("OS_STACK_TESTS",), target=target
                        )
                        if variant == "atomic":
                            observation = os_suites.execute(binary, "reason-publication")
                            self.assertEqual(observation["exit"], 13, observation)
                            self.assertEqual(
                                observation["stderr"],
                                "reason_publication writers=2 fault=H",
                                observation,
                            )
                            self.assertIn(
                                "lifecycle=Closed state=Failed reason=13",
                                observation["stdout"],
                                observation,
                            )
                            self.assertIn("FAULT role=H ", observation["stdout"], observation)
                            self.assertNotIn(
                                "X",
                                observation["stdout"].split("trace=")[1].split()[0],
                                observation,
                            )
                        else:
                            with self.assertRaises(AssertionError) as rejected:
                                os_suites.execute(binary, "reason-publication")
                            observation = rejected.exception.args[0]
                            self.assertEqual(observation["exit"], 13, observation)
                            self.assertIn(
                                "WARNING: ThreadSanitizer: data race",
                                observation["stderr"],
                                observation,
                            )
                            self.assertIn("shutdown_reason", observation["stderr"], observation)
                            self.assertIn(
                                "Os_BackendRequestShutdown", observation["stderr"], observation
                            )
                            self.assertIn(
                                "Os_BackendSignalStackFault", observation["stderr"], observation
                            )
                    print(observation, flush=True)

    def test_controller_does_not_read_a_pending_first_fault_snapshot(self):
        import os_suites

        variants = (
            ("healthy-owner", "global-read")
            if os.environ.get("AUTOSAR_SANITIZE") == "thread"
            else ("healthy-owner",)
        )
        retained = os.environ.get("AUTOSAR_OS_OUTPUT_DIRECTORY")
        helpers = r"""
static volatile LONG snapshot_phase;
void Os_TestBeforeFirstSnapshot(void)
{
    __atomic_store_n(&snapshot_phase, 1, __ATOMIC_SEQ_CST);
    while (__atomic_load_n(&snapshot_phase, __ATOMIC_SEQ_CST) < 2) {}
}
void Os_TestAfterFirstSnapshot(void)
{
    while (__atomic_load_n(&snapshot_phase, __ATOMIC_SEQ_CST) < 3) {}
}
void Os_TestBeforeFaultReader(void)
{
    if (__atomic_load_n(&snapshot_phase, __ATOMIC_SEQ_CST) != 1) { ExitProcess(91u); }
    __atomic_store_n(&snapshot_phase, 2, __ATOMIC_SEQ_CST);
}
void Os_TestAfterFaultReader(void)
{
    const char stage[] = "fault_snapshot reader=healthy first_payload=pending\n";
    __atomic_store_n(&snapshot_phase, 3, __ATOMIC_SEQ_CST);
    if (Os_HostWriteBytes(1, stage, sizeof(stage) - 1u) == 0) { ExitProcess(92u); }
}
"""
        with os_suites.host_target():
            for variant in variants:
                output = Path(retained) / "fault-snapshot" / variant if retained else None
                with (
                    self.subTest(variant=variant),
                    os_suites.retained_workspace(output) as directory,
                ):
                    target = directory / "target"
                    shutil.copytree(os_suites.TARGET, target)
                    stack = target / "src/host/linux/Os_StackLinux.c"
                    text = stack.read_text(encoding="utf-8")
                    anchor = '#include "Os_Backend.h"\n'
                    self.assertEqual(text.count(anchor), 1)
                    text = text.replace(
                        anchor,
                        anchor
                        + "void Os_TestBeforeFirstSnapshot(void);\nvoid Os_TestAfterFirstSnapshot(void);\n",
                        1,
                    )
                    before = "        Os_Fault.thread_id     = record->thread_id;\n"
                    after = "        __atomic_store_n(&Os_Fault.published, 1, __ATOMIC_RELEASE);\n"
                    self.assertEqual((text.count(before), text.count(after)), (1, 1))
                    stack.write_text(
                        text.replace(
                            before, "        Os_TestBeforeFirstSnapshot();\n" + before
                        ).replace(after, "        Os_TestAfterFirstSnapshot();\n" + after),
                        encoding="utf-8",
                    )
                    backend = target / "src/Os_Lifecycle.c"
                    text = backend.read_text(encoding="utf-8")
                    anchor = "#include <string.h>\n"
                    self.assertEqual(text.count(anchor), 1)
                    text = text.replace(
                        anchor,
                        anchor
                        + "void Os_TestBeforeFaultReader(void);\nvoid Os_TestAfterFaultReader(void);\n",
                        1,
                    )
                    read = "                const LONG   healthy    = InterlockedCompareExchange(&controller_healthy[controller], 0, 0);\n"
                    self.assertEqual(text.count(read), 1)
                    if variant == "global-read":
                        replacement = "                const LONG healthy = (current->thread_id != Os_Fault.thread_id) ? 1 : 0;\n                (void)controller;\n"
                    else:
                        replacement = read
                    backend.write_text(
                        text.replace(
                            read,
                            "                Os_TestBeforeFaultReader();\n"
                            + replacement
                            + "                Os_TestAfterFaultReader();\n",
                            1,
                        ),
                        encoding="utf-8",
                    )
                    fixture = target / "tests/native_stack.c"
                    text = fixture.read_text(encoding="utf-8")
                    start = text.index("void\nOs_StackTestBeforeClose(void)")
                    stop = text.index("\nvoid\nStartupHook(void)", start)
                    # This case deliberately proceeds after the second local fault; the normal suite retains its count==2 oracle.
                    text = text[:start] + "void Os_StackTestBeforeClose(void) {}\n" + text[stop:]
                    old = "current->thread_id == Os_Fault.thread_id"
                    self.assertEqual(text.count(old), 1)
                    text = text.replace(old, "Os_StackThreadHasFault(current->thread_id) != 0", 1)
                    fixture.write_text(
                        '#include "Os_HostIo.h"\n' + text + helpers, encoding="utf-8"
                    )
                    build = directory / "build"
                    build.mkdir()
                    with os_suites.native_session(directory, "fault-snapshot"):
                        binary, _ = os_suites.build(build, "native_stack.c", target=target)
                        if variant == "healthy-owner":
                            observation = os_suites.execute(binary, "concurrent")
                            self.assertEqual(observation["exit"], 13, observation)
                            self.assertEqual(
                                observation["stderr"],
                                "fault_snapshot reader=healthy first_payload=pending",
                                observation,
                            )
                            self.assertIn("FAULT role=T ", observation["stdout"], observation)
                            self.assertIn("FAULT role=D ", observation["stdout"], observation)
                            self.assertIn(
                                "lifecycle=Closed state=Failed reason=13",
                                observation["stdout"],
                                observation,
                            )
                        else:
                            with self.assertRaises(AssertionError) as rejected:
                                os_suites.execute(binary, "concurrent")
                            observation = rejected.exception.args[0]
                            self.assertEqual(observation["exit"], 13, observation)
                            for evidence in (
                                "WARNING: ThreadSanitizer: data race",
                                "Os_Fault",
                                "publish_fault",
                                "Os_BackendShutdown",
                            ):
                                self.assertIn(evidence, observation["stderr"], observation)
                    print(observation, flush=True)

    def test_retired_interrupt_snapshot_drops_borrowed_parameters(self):
        import os_suites

        clear = "interrupt_frames[interrupt_depth].error = (Os_ErrorContextType){0};"
        for retained in (False, True):
            with (
                self.subTest(retained=retained),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                backend = target / "src/Os_IsrState.c"
                text = backend.read_text(encoding="utf-8")
                self.assertEqual(text.count(clear), 1)
                if retained:
                    text = text.replace(clear, "")
                anchor = "    current_interrupt                       = interrupt_frames[interrupt_depth].interrupt;\n}\n"
                self.assertEqual(text.count(anchor), 1)
                text = text.replace(
                    anchor,
                    anchor + "\nOS_MEMMAP const void *Os_TestRetiredErrorPointer(void)\n{\n"
                    "    return interrupt_frames[interrupt_depth].error.parameters.service_get_task_state.State;\n}\n",
                )
                backend.write_text(text, encoding="utf-8")
                fixture = target / "tests/nested_interrupts.c"
                text = fixture.read_text(encoding="utf-8")
                include = '#include "Os_Backend.h"'
                self.assertEqual(text.count(include), 1)
                text = text.replace(
                    include, include + "\nconst void *Os_TestRetiredErrorPointer(void);"
                )
                anchor = (
                    "check(OSErrorGetServiceId() == service && OSError_GetTaskState_TaskID() == 99u);\n"
                    "        check(OSError_GetTaskState_State() == &parent_state && parent_state == 77u);"
                )
                self.assertEqual(text.count(anchor), 1)
                observe = "check(Os_TestRetiredErrorPointer() == NULL);"
                text = text.replace(anchor, anchor + "\n        " + observe)
                line = next(
                    i for i, value in enumerate(text.splitlines(), 1) if value.strip() == observe
                )
                fixture.write_text(text, encoding="utf-8")
                with os_suites.native_session(directory, "retired-error-parameters"):
                    binary, _ = os_suites.build(directory, "nested_interrupts.c", target=target)
                    result = os_suites.execute(binary, "hook")
                self.assertEqual(result["exit"], 7 if retained else 0, result)
                if retained:
                    self.assert_nested_failure(
                        result,
                        f"nested assertion failed: {fixture}:{line} "
                        "invariant=Os_TestRetiredErrorPointer() == NULL reason=7",
                    )
                else:
                    self.assertEqual(result["stderr"], "", result)
                expected = (
                    "children=0 grandchildren=1 helpers=0 errors=1 depth=1 maximum=2 trace=APEG reason=7"
                    if retained
                    else "children=1 grandchildren=1 helpers=1 errors=1 depth=0 maximum=2 trace=APEGeCcpHB reason=0"
                )
                self.assertIn("nested scenario=hook " + expected, result["stdout"])
                print(f"retired-error retained={retained} exit={result['exit']}", flush=True)

    def test_error_hook_borrow_lifetime_controls(self):
        import os_suites

        for variant in ("control", "clear", "phase"):
            with (
                self.subTest(variant=variant),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                source = target / "src/Os_Error.c"
                text = source.read_text(encoding="utf-8")
                if variant == "clear":
                    anchor = "        os_error_parameters = empty_parameters;"
                    self.assertEqual(text.count(anchor), 1)
                    text = text.replace(anchor, "")
                elif variant == "phase":
                    anchor = "return (os_error_phase == OS_HOOK_ERROR) ? &os_error_parameters : &empty_parameters;"
                    self.assertEqual(text.count(anchor), 1)
                    text = text.replace(anchor, "return &os_error_parameters;")
                anchor = "#define OS_STOP_SEC_CODE"
                self.assertEqual(text.count(anchor), 1)
                text = text.replace(
                    anchor,
                    "OS_MEMMAP const void *Os_TestStoredErrorPointer(void) {\n"
                    "    return os_error_parameters.service_get_task_state.State;\n}\n" + anchor,
                )
                source.write_text(text, encoding="utf-8")
                fixture = target / "tests/error_hooks.c"
                text = fixture.read_text(encoding="utf-8")
                anchor = "static void\ncheck(bool condition)"
                self.assertEqual(text.count(anchor), 1)
                text = text.replace(
                    anchor,
                    "const void *Os_TestStoredErrorPointer(void);\n"
                    "static unsigned error_depth;\n"
                    "static TaskStateType *expected_state = &state;\n"
                    "static void borrow_check(bool condition, const char *stage) {\n"
                    "    if (!condition) {\n"
                    '        if (fprintf(stderr, "error_borrow rejected %s\\n", stage) < 0 || fflush(stderr) != 0) { ExitProcess(97u); }\n'
                    "        ExitProcess(73u);\n    }\n}\n" + anchor,
                )
                text = text.replace(
                    "OSError_GetTaskState_State() == &state",
                    "OSError_GetTaskState_State() == expected_state",
                )
                anchor = "void\nErrorHook(StatusType Error)\n{"
                self.assertEqual(text.count(anchor), 1)
                text = text.replace(
                    anchor, anchor + '\n    borrow_check(error_depth++ == 0u, "recursion");'
                )
                anchor = "    records[count++] = (Record){vector, Error, service, caller, checked, Os_StackCurrent()->role};"
                self.assertEqual(text.count(anchor), 1)
                text = text.replace(anchor, anchor + "\n    --error_depth;")
                anchor = "        case 4u:\n            result = GetTaskState(99u, &state);\n            break;"
                self.assertEqual(text.count(anchor), 1)
                text = text.replace(
                    anchor,
                    "        case 4u: {\n"
                    "            TaskStateType local_state = 99u;\n"
                    "            expected_state = &local_state;\n"
                    "            result = GetTaskState(99u, &local_state);\n"
                    '            borrow_check(local_state == 99u, "pointee");\n'
                    '            borrow_check(Os_TestStoredErrorPointer() == NULL, "clear");\n'
                    "            Os_ErrorContextType saved;\n"
                    "            Os_ErrorContextSave(&saved);\n"
                    "            const Os_ErrorContextType outside = {.phase = OS_HOOK_PRE,\n"
                    "                .service = OSServiceId_GetTaskState,\n"
                    "                .parameters = {.service_get_task_state = {99u, &local_state}}};\n"
                    "            Os_ErrorContextRestore(&outside);\n"
                    '            borrow_check(Os_ErrorParametersCurrent()->service_get_task_state.State == NULL, "phase");\n'
                    "            Os_ErrorContextRestore(&saved);\n"
                    "            expected_state = &state;\n"
                    "            break;\n        }",
                )
                fixture.write_text(text, encoding="utf-8")
                with os_suites.native_session(directory, "error-borrow-" + variant):
                    binary, _ = os_suites.build(directory, "error_hooks.c", target=target)
                    result = os_suites.execute(binary, "configured")
                self.assertEqual(result["exit"], 0 if variant == "control" else 73, result)
                if variant == "control":
                    self.assertIn(
                        "errors calls=31 service_access=1 parameter_access=1 configured=1 reason=0",
                        result["stdout"],
                        result,
                    )
                    self.assertEqual(result["stderr"], "", result)
                else:
                    self.assertEqual(result["stdout"], "", result)
                    self.assertEqual(result["stderr"], "error_borrow rejected " + variant, result)

    def test_nested_error_hook_restores_automatic_borrow(self):
        import os_suites

        for variant in ("control", "save", "restore", "recursion"):
            with (
                self.subTest(variant=variant),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                if variant in {"save", "restore", "recursion"}:
                    source = target / "src/Os_Error.c"
                    text = source.read_text(encoding="utf-8")
                    anchor = (
                        "context->parameters = os_error_parameters;"
                        if variant == "save"
                        else "os_error_parameters = context->parameters;"
                    )
                    replacement = anchor + (
                        "\n    context->parameters.service_get_task_state.State = NULL;"
                        if variant == "save"
                        else "\n    os_error_parameters.service_get_task_state.State = NULL;"
                    )
                    if variant == "recursion":
                        anchor, replacement = "(error_active == 0) && ", ""
                    self.assertEqual(text.count(anchor), 1)
                    source.write_text(text.replace(anchor, replacement), encoding="utf-8")
                fixture = target / "tests/nested_interrupts.c"
                text = fixture.read_text(encoding="utf-8")
                anchor = "static TaskStateType   parent_state = 77u; /**< Task-state output sentinel; fixture-owned, no Init reset. */"
                self.assertEqual(text.count(anchor), 1)
                text = text.replace(anchor, "static TaskStateType *expected_parent_state;")
                text = text.replace(
                    "== &parent_state && parent_state == 77u",
                    "== expected_parent_state && *expected_parent_state == 77u",
                )
                anchor = (
                    "        check(GetTaskState(99u, &parent_state) == 3u && parent_state == 77u);"
                )
                self.assertEqual(text.count(anchor), 1)
                text = text.replace(
                    anchor,
                    "        TaskStateType parent_state = 77u;\n"
                    "        expected_parent_state = &parent_state;\n" + anchor,
                )
                invariant = "OSError_GetTaskState_State() == expected_parent_state && *expected_parent_state == 77u"
                lines = [
                    i
                    for i, line in enumerate(text.splitlines(), 1)
                    if "check(" + invariant + ");" in line
                ]
                self.assertEqual(len(lines), 2)
                anchor = "void\nErrorHook(StatusType error)\n{"
                self.assertEqual(text.count(anchor), 1)
                text = text.replace(
                    anchor,
                    anchor + "\n    if (errors != 0u) {\n"
                    '        if (fprintf(stderr, "nested_error recursion\\n") < 0 || fflush(stderr) != 0) { ExitProcess(97u); }\n'
                    "        ExitProcess(73u);\n    }",
                )
                lines = [
                    i
                    for i, line in enumerate(text.splitlines(), 1)
                    if "check(" + invariant + ");" in line
                ]
                fixture.write_text(text, encoding="utf-8")
                with os_suites.native_session(directory, "nested-error-borrow-" + variant):
                    binary, _ = os_suites.build(directory, "nested_interrupts.c", target=target)
                    result = os_suites.execute(binary, "hook")
                self.assertEqual(
                    result["exit"], {"control": 0, "recursion": 73}.get(variant, 7), result
                )
                expected_error = (
                    ""
                    if variant == "control"
                    else "nested_error recursion"
                    if variant == "recursion"
                    else f"nested assertion failed: {fixture}:{lines[1]} invariant={invariant} reason=7"
                )
                if variant in {"save", "restore"}:
                    self.assert_nested_failure(result, expected_error)
                else:
                    self.assertEqual(result["stderr"], expected_error, result)
                if variant == "control":
                    self.assertIn("trace=APEGeCcpHB reason=0", result["stdout"], result)

    def test_disabled_error_parameter_access_retains_no_pointer_fields(self):
        import os_suites

        fields = (
            "service_get_task_id.TaskID",
            "service_get_task_state.State",
            "service_get_event.Event",
            "service_get_counter_value.Value",
            "service_get_elapsed_value.Value",
            "service_get_elapsed_value.ElapsedValue",
            "service_get_alarm_base.Info",
            "service_get_alarm.Tick",
            "service_get_schedule_table_status.ScheduleStatus",
        )
        for service_access, parameter_access, retained in (
            (1, 1, False),
            (0, 1, False),
            (1, 0, False),
            (0, 0, False),
            (1, 0, True),
        ):
            with (
                self.subTest(
                    service_access=service_access,
                    parameter_access=parameter_access,
                    retained=retained,
                ),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                fixture = target / "tests/error_hooks.c"
                text = fixture.read_text(encoding="utf-8")
                anchor = "void\nErrorHook(StatusType Error)\n{"
                self.assertEqual(text.count(anchor), 1)
                observations = (
                    "\n#if (OS_USE_PARAMETER_ACCESS == STD_OFF)\n"
                    "    const Os_ErrorParametersType *const captured = Os_ErrorParametersCurrent();\n"
                )
                for field in fields:
                    observations += (
                        f"    if (captured->{field} != NULL) {{\n"
                        f'        if (fprintf(stderr, "disabled_hook retained field={field}\\n") < 0) {{ ExitProcess(97u); }}\n'
                        "        if (fflush(stderr) != 0) { ExitProcess(97u); }\n"
                        "        ExitProcess(71u);\n    }\n"
                    )
                text = text.replace(anchor, anchor + observations + "#endif\n")
                fixture.write_text(text, encoding="utf-8")
                if retained:
                    source = target / "src/Os_Error.c"
                    text = source.read_text(encoding="utf-8")
                    selection = (
                        "const Os_ErrorParametersType *const sources[2] = {&empty_parameters, arguments};\n"
                        "        os_error_parameters                            = *sources[OS_USE_PARAMETER_ACCESS];"
                    )
                    self.assertEqual(text.count(selection), 1)
                    source.write_text(
                        text.replace(selection, "os_error_parameters = *arguments;"),
                        encoding="utf-8",
                    )
                with os_suites.native_session(directory, "disabled-error-parameters"):
                    binary, _ = os_suites.build(
                        directory,
                        "error_hooks.c",
                        target=target,
                        defines=(
                            f"OS_USE_GET_SERVICE_ID={service_access}",
                            f"OS_USE_PARAMETER_ACCESS={parameter_access}",
                        ),
                    )
                    if retained:
                        result = os_suites.execute(binary, "normal")
                        self.assertEqual(result["exit"], 71, result)
                        self.assertEqual(result["stdout"], "", result)
                        self.assertEqual(
                            result["stderr"],
                            "disabled_hook retained field=service_get_task_state.State",
                            result,
                        )
                    else:
                        observations = os_suites.check_error_hooks(
                            binary, service_access, parameter_access
                        )
                        self.assertEqual(len(observations), 2)
                print(
                    f"error-parameters service={service_access} access={parameter_access} retained={retained}",
                    flush=True,
                )
