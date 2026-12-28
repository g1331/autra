"""Real host C fault injection, without adding hooks to delivery code."""

from __future__ import annotations

import os
import platform
import re
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from autosar_tooling import ROOT


@unittest.skipUnless(platform.system() == "Linux", "Linux native facilities")
class NativeFacilitySyncTests(unittest.TestCase):
    errno_functions = (
        "clock_gettime",
        "sysconf",
        "mmap",
        "mprotect",
        "munmap",
        "eventfd",
        "nanosleep",
        "sigaddset",
        "sigaction",
        "pthread_create",
        "sigemptyset",
        "sigfillset",
    )

    def test_native_futex_errors_and_expected_wake_outcomes(self):
        import os_suites

        injected = "futex injected mode={mode} call={call} result={result}\n"
        park_error = "".join(
            injected.format(mode="park-error", call=i, result=result)
            for i, result in enumerate((0, -11, -4, -110, -14), 1)
        )
        controls = (
            ("wake-empty", 0, "futex completed mode=wake-empty calls=1 result=0\n", ""),
            ("wait-mismatch", 0, "futex completed mode=wait-mismatch calls=1 result=-11\n", ""),
            ("wait-timeout", 0, "futex completed mode=wait-timeout calls=1 result=-110\n", ""),
            (
                "wait-interrupted",
                0,
                "futex completed mode=wait-interrupted calls=1 result=-4\n",
                injected.format(mode="wait-interrupted", call=1, result=-4),
            ),
            ("wake-error", 1, "", injected.format(mode="wake-error", call=1, result=-22)),
            ("wait-error", 1, "", injected.format(mode="wait-error", call=1, result=-14)),
            ("park-error", 13, "", park_error),
        )
        for variant in ("control", "wake-unchecked", "wait-unchecked", "park-unchecked"):
            with (
                self.subTest(variant=variant),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                native = target / "src/host/linux/Os_LinuxNative.c"
                text = native.read_text(encoding="utf-8")
                declaration = "OS_MEMMAP static long\nnative_call("
                self.assertEqual(text.count(declaration), 1)
                text = text.replace(declaration, "OS_MEMMAP long\nOs_TestRealNativeCall(")
                anchor = "OS_MEMMAP int\nOs_LinuxFutexWait("
                self.assertEqual(text.count(anchor), 1)
                text = text.replace(
                    anchor,
                    "extern long Os_TestNativeCall(long number, const volatile void *first, "
                    "long second, long third, const void *fourth);\n"
                    "#define native_call Os_TestNativeCall\n" + anchor,
                )
                if variant == "wake-unchecked":
                    self.assertEqual(text.count("if (result < 0)"), 1)
                    text = text.replace("if (result < 0)", "(void)result;\n    if (0)")
                native.write_text(text, encoding="utf-8")
                for filename, before, after, selected in (
                    (
                        "Os_HostLinux.c",
                        "OS_MEMMAP static void\nfutex_wait(",
                        "OS_MEMMAP void\nOs_TestFutexWait(",
                        "wait-unchecked",
                    ),
                    (
                        "Os_StackLinux.c",
                        "OS_MEMMAP static void\nfault_park_forever(",
                        "OS_MEMMAP void\nOs_TestFutexPark(",
                        "park-unchecked",
                    ),
                ):
                    source = target / "src/host/linux" / filename
                    text = source.read_text(encoding="utf-8")
                    self.assertEqual(text.count(before), 1)
                    text = text.replace(before, after)
                    old_name = (
                        "futex_wait(" if selected == "wait-unchecked" else "fault_park_forever("
                    )
                    new_name = (
                        "Os_TestFutexWait(" if selected == "wait-unchecked" else "Os_TestFutexPark("
                    )
                    text = text.replace(old_name, new_name)
                    if variant == selected:
                        pattern = (
                            r"if \(\(result != 0\)\s*&&\s*\(result != -EAGAIN\)\s*&&\s*"
                            r"\(result != -EINTR\)\s*&&\s*\(result != -ETIMEDOUT\)\)\s*\{"
                        )
                        start = text.index(after)
                        end = text.index("\n}", start) + 2
                        body = text[start:end]
                        matches = list(re.finditer(pattern, body, re.DOTALL))
                        self.assertEqual(len(matches), 1)
                        changed = body.replace(
                            matches[0].group(), "(void)result;\n        if (0) {"
                        )
                        text = text[:start] + changed + text[end:]
                    source.write_text(text, encoding="utf-8")
                cases = (
                    controls
                    if variant == "control"
                    else {
                        "wake-unchecked": (
                            (
                                "wake-error",
                                51,
                                "",
                                injected.format(mode="wake-error", call=1, result=-22)
                                + "futex rejected stage=wake-error-returned calls=1\n",
                            ),
                        ),
                        "wait-unchecked": (
                            (
                                "wait-error",
                                52,
                                "",
                                injected.format(mode="wait-error", call=1, result=-14)
                                + "futex rejected stage=wait-error-returned calls=1\n",
                            ),
                        ),
                        "park-unchecked": (
                            (
                                "park-error",
                                54,
                                "",
                                park_error + "futex rejected stage=unexpected-retry calls=6\n",
                            ),
                        ),
                    }[variant]
                )
                with os_suites.native_session(directory, "native-futex-errors"):
                    binary, _ = os_suites.build(
                        directory,
                        str(ROOT / "tests/fixtures/os_native_futex_errors.c"),
                        target=target,
                    )
                    for scenario, code, output, error in cases:
                        with self.subTest(scenario=scenario):
                            result = os_suites.run_native([str(binary), scenario], timeout=10)
                            self.assertEqual(result.returncode, code, result)
                            self.assertEqual(result.stdout, output, result)
                            self.assertEqual(result.stderr, error, result)
                            print(
                                f"futex variant={variant} scenario={scenario} exit={result.returncode}",
                                flush=True,
                            )

    def test_finite_host_actor_restores_previous_altstack(self):
        self._finite_actor_altstack(mutants=False)

    def test_finite_host_actor_altstack_mutants(self):
        self._finite_actor_altstack(mutants=True)

    def _finite_actor_altstack(self, *, mutants):
        import os_suites

        variants = (
            ("control", None, None),
            ("omit-query", "Os_LinuxAltStack(NULL, &previous)", "0"),
            ("omit-restore", "Os_LinuxAltStack(&previous, NULL)", "0"),
            (
                "damage-state",
                "Os_LinuxAltStack(&previous, NULL)",
                "(previous.ss_size ^= 1u, Os_LinuxAltStack(&previous, NULL))",
            ),
            (
                "ignore-query",
                "Os_LinuxAltStack(NULL, &previous) != 0",
                "(Os_LinuxAltStack(NULL, &previous), 0)",
            ),
            (
                "ignore-restore",
                "Os_LinuxAltStack(&previous, NULL) != 0",
                "(Os_LinuxAltStack(&previous, NULL), 0)",
            ),
        )
        for name, before, after in variants[1:] if mutants else variants[:1]:
            with (
                self.subTest(variant=name),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                if before is not None:
                    source = target / "src/host/linux/Os_HostLinux.c"
                    text = source.read_text(encoding="utf-8")
                    replacements = before if isinstance(before, tuple) else ((before, after),)
                    for old, new in replacements:
                        self.assertEqual(text.count(old), 1)
                        text = text.replace(old, new)
                    source.write_text(text, encoding="utf-8")
                cases = {
                    "control": (
                        ("normal", 0, ""),
                        ("observer", 0, ""),
                        ("query-error", 1, "altstack_injected query\n"),
                        ("restore-error", 1, "altstack_injected restore\n"),
                    ),
                    "omit-query": (("normal", 21, "altstack_rejected stage=0 reason=sequence\n"),),
                    "omit-restore": (
                        ("normal", 24, "altstack_rejected stage=3 reason=completion-state\n"),
                    ),
                    "damage-state": (
                        ("normal", 23, "altstack_rejected stage=3 reason=restoration\n"),
                    ),
                    "ignore-query": (
                        (
                            "query-error",
                            21,
                            "altstack_injected query\naltstack_rejected stage=0 reason=sequence\n",
                        ),
                    ),
                    "ignore-restore": (
                        (
                            "restore-error",
                            24,
                            "altstack_injected restore\naltstack_rejected stage=3 reason=completion-state\n",
                        ),
                    ),
                }[name]
                with os_suites.native_session(directory, "altstack-" + name):
                    binary, _ = os_suites.build(
                        directory,
                        str(ROOT / "tests/fixtures/os_native_altstack.c"),
                        target=target,
                        link_flags=("-Wl,--wrap=Os_LinuxAltStack",),
                    )
                    for scenario, code, stderr in cases:
                        result = os_suites.run_native([str(binary), scenario], timeout=10)
                        self.assertEqual(result.returncode, code, result)
                        stdout = (
                            (
                                f"altstack actor={scenario} stage={0 if scenario == 'observer' else 4} "
                                "joined=1 closed=1\n"
                            )
                            if code == 0
                            else ""
                        )
                        self.assertEqual(result.stdout, stdout, result)
                        self.assertEqual(result.stderr, stderr, result)

    def test_unwinder_initialization_precedes_native_threads(self):
        import os_suites

        variants = (
            ("control", None, None, None, "normal", 0),
            ("failure", None, None, None, "error", 7),
            (
                "omit",
                "src/Os_Lifecycle.c",
                "if (Os_PortRestartPrepare() == 0)",
                "if (0)",
                "normal",
                81,
            ),
            (
                "skip-provider",
                "src/host/linux/Os_PortRestart.c",
                "_Unwind_Backtrace(&prepare_trace, NULL)",
                "((void)&prepare_trace, _URC_END_OF_STACK)",
                "normal",
                81,
            ),
            (
                "ignore-failure",
                "src/Os_Lifecycle.c",
                "if (Os_PortRestartPrepare() == 0)",
                "if ((Os_PortRestartPrepare(), 0))",
                "error",
                82,
            ),
        )
        for name, source, before, after, scenario, code in variants:
            with (
                self.subTest(variant=name),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = os_suites.TARGET
                if source is not None:
                    target = directory / "target"
                    shutil.copytree(os_suites.TARGET, target)
                    path = target / source
                    text = path.read_text(encoding="utf-8")
                    self.assertEqual(text.count(before), 1)
                    path.write_text(text.replace(before, after), encoding="utf-8")
                output = directory / "output"
                output.mkdir(mode=0o700)
                with os_suites.native_session(directory, "unwind-prepare"):
                    binary, _ = os_suites.build(
                        output,
                        str(ROOT / "tests/fixtures/os_unwind_prepare.c"),
                        target=target,
                        link_flags=(
                            "-Wl,--wrap=_Unwind_Backtrace",
                            "-Wl,--wrap=pthread_create",
                            "-Wl,--wrap=StartupHook",
                        ),
                    )
                    result = os_suites.run_native([str(binary), scenario], timeout=10)
                self.assertEqual(result.returncode, code, result)
                if code == 0:
                    self.assertRegex(
                        result.stderr,
                        r"\AUNWIND_PREPARE ready trace_calls=1 frames=[1-9][0-9]* before_threads=1\n\Z",
                    )
                    self.assertIn("lifecycle=Closed state=Ready reason=0", result.stdout)
                    self.assertIn("trace=ISRAD ", result.stdout)
                elif code == 7:
                    self.assertEqual(result.stderr, "UNWIND_PREPARE injected_failure\n")
                    self.assertIn("lifecycle=Closed state=Failed reason=7", result.stdout)
                    self.assertNotIn("state=Ready", result.stdout)
                else:
                    self.assertEqual(result.stdout, "")
                    expected = (
                        "UNWIND_PREPARE thread_before_trace trace_calls=0 frames=0\n"
                        if code == 81
                        else "UNWIND_PREPARE injected_failure\n"
                        "UNWIND_PREPARE thread_after_failed_trace trace_calls=1 frames=0\n"
                    )
                    self.assertEqual(result.stderr, expected)
                print(
                    f"unwind-prepare variant={name} exit={result.returncode} {result.stderr}",
                    end="",
                    flush=True,
                )

    def test_mutex_initial_owner_and_capacity_mutations(self):
        import os_suites

        for name, before, after, refused in (
            (
                "unowned",
                "}\n            else if (owner != 0)\n            {",
                "}\n            else if (owner == 0)\n            {",
                28,
            ),
            ("capacity", "if (held_depth < 32u)\n    {", "if (held_depth < 31u)\n    {", 27),
        ):
            with (
                self.subTest(mutant=name),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                source = target / "src/host/linux/Os_HostLinux.c"
                text = source.read_text(encoding="utf-8")
                self.assertEqual(text.count(before), 1)
                source.write_text(text.replace(before, after), encoding="utf-8")
                with os_suites.native_session(directory, "mutex-boundaries"):
                    binary, _ = os_suites.build(
                        directory,
                        str(ROOT / "tests/fixtures/os_native_facilities.c"),
                        target=target,
                    )
                    result = os_suites.run_native([str(binary), "owned-capacity"], timeout=10)
                    self.assertEqual(result.returncode, refused, result)
                    self.assertEqual(result.stdout, "", result)
                    self.assertEqual(result.stderr, "", result)

    def test_suspend_generation_wrap_preserves_context_and_terminal_stop(self):
        import os_suites

        for scenario in (
            "initial",
            "wrap",
            "wrap-mutant",
            "wrap-handler-mutant",
            "wrap-resume-mutant",
            "stop",
            "stop-mutant",
        ):
            with (
                self.subTest(scenario=scenario),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                source = target / "src/host/linux/Os_HostLinux.c"
                text = source.read_text(encoding="utf-8")
                if scenario.startswith("wrap"):
                    # Seed only the test copy; exercise real signals across the reserved stop value.
                    for field in ("requested", "acknowledged", "resumed"):
                        text, hits = re.subn(
                            rf"thread->{field}\s*=\s*0;", f"thread->{field} = INT32_MAX - 2;", text
                        )
                        self.assertEqual(hits, 1)
                if scenario == "wrap-mutant":
                    old = "generation = (previous == (INT32_MAX - 1)) ? 1 : (previous + 1);"
                    self.assertEqual(text.count(old), 1)
                    text = text.replace(old, "generation = previous + 1;")
                elif scenario == "wrap-handler-mutant":
                    old = "if (generation != __atomic_load_n(&thread->acknowledged, __ATOMIC_ACQUIRE))"
                    self.assertEqual(text.count(old), 1)
                    text = text.replace(old, old.replace(" != ", " > "))
                elif scenario == "wrap-resume-mutant":
                    old = "if (resumed == generation)"
                    self.assertEqual(text.count(old), 1)
                    text = text.replace(old, "if (resumed >= generation)")
                fixture_text = (ROOT / "core/tests/fixtures/os/os_signal_lifecycle.c").read_text(
                    encoding="utf-8"
                )
                if scenario.startswith("stop"):
                    # Deterministically publish stop immediately before the competing request CAS.
                    matches = list(
                        re.finditer(
                            r"(?m)^\s*if \(__atomic_compare_exchange_n\(\s*&thread->requested,\s*"
                            r"&previous,\s*generation,\s*false,\s*__ATOMIC_SEQ_CST,\s*__ATOMIC_SEQ_CST\)\)\s*\{",
                            text,
                        )
                    )
                    self.assertEqual(len(matches), 1)
                    cas = matches[0].group()
                    replacement = (
                        cas
                        if scenario == "stop"
                        else (
                            "    __atomic_store_n(&thread->requested, generation, __ATOMIC_RELEASE);\n    if (1) {"
                        )
                    )
                    text = text.replace(
                        cas, "    (void)Os_HostStopActor(thread, 2000u);\n" + replacement
                    )
                    pauses = list(
                        re.finditer(
                            r"(?m)^    if \(SuspendThread\(thread\) != 0u \|\| SuspendThread\(thread\) != 1u \|\|\s*"
                            r"valid_context\(thread, &paused\) == 0\) \{",
                            fixture_text,
                        )
                    )
                    self.assertEqual(len(pauses), 1)
                    first_pause = pauses[0].group()
                    fixture_text = fixture_text.replace(
                        first_pause,
                        (
                            "    if (SuspendThread(thread) != UINT32_MAX || SuspendThread(thread) != UINT32_MAX ||\n"
                            "        ResumeThread(thread) != UINT32_MAX || valid_context(thread, &stopped) == 0) {\n"
                            '        return 16;\n    }\n    puts("concurrent stop preserved");\n    return 0;\n'
                            + first_pause
                        ),
                    )
                source.write_text(text, encoding="utf-8")
                fixture = directory / "signal-lifecycle.c"
                fixture.write_text(
                    fixture_text
                    + "\nvoid StartupHook(void) {}\nvoid ShutdownHook(StatusType reason) { (void)reason; }\n",
                    encoding="utf-8",
                )
                with os_suites.native_session(directory, "park-generation"):
                    binary, _ = os_suites.build(
                        directory,
                        str(fixture),
                        target=target,
                        link_flags=("-Wl,--wrap=pthread_detach",),
                    )
                    result = os_suites.run_native([str(binary)], timeout=10)
                    self.assertEqual(
                        result.returncode,
                        {
                            "wrap-mutant": 14,
                            "wrap-handler-mutant": 5,
                            "wrap-resume-mutant": 17,
                            "stop-mutant": 16,
                        }.get(scenario, 0),
                        result,
                    )
                    self.assertEqual(result.stderr, "", result)
                    expected = {
                        "wrap-mutant": "",
                        "wrap-handler-mutant": "",
                        "wrap-resume-mutant": "",
                        "stop-mutant": "",
                        "stop": "concurrent stop preserved\n",
                    }.get(
                        scenario,
                        "suspend=acknowledged resume=progress context=preserved "
                        "terminal=irreversible running=stopped closed=detached\n",
                    )
                    self.assertEqual(result.stdout, expected, result)

    def test_event_wait_delivers_suspend_queued_before_poll(self):
        import os_suites

        bounded = "const DWORD length = (count <= OS_HOST_HANDLES) ? count : OS_HOST_HANDLES;"
        for mutant in (False, True):
            with (
                self.subTest(mutant=mutant),
                tempfile.TemporaryDirectory() as temporary,
                patch.dict(os.environ, {"AUTOSAR_SANITIZE": "thread"}),
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                if mutant:
                    source = target / "src/host/linux/Os_HostLinux.c"
                    text = source.read_text(encoding="utf-8")
                    self.assertEqual(text.count(bounded), 1)
                    source.write_text(
                        text.replace(bounded, "const DWORD length = count;"), encoding="utf-8"
                    )
                with os_suites.native_session(directory, "event-suspend"):
                    binary, _ = os_suites.build(
                        directory,
                        str(ROOT / "tests/fixtures/os_event_suspend.c"),
                        target=target,
                        link_flags=tuple(
                            f"-Wl,--wrap={symbol}"
                            for symbol in (
                                "poll",
                                "__poll_chk",
                                "pthread_kill",
                            )
                        ),
                    )
                    result = os_suites.run_native(
                        ["setarch", "x86_64", "-R", str(binary)],
                        timeout=10,
                    )
                    self.assertEqual(result.returncode, 52 if mutant else 0, result)
                    self.assertEqual(
                        result.stdout,
                        ""
                        if mutant
                        else (
                            "event_suspend signal=delivered-before-poll acknowledgement=observed\n"
                        ),
                        result,
                    )
                    self.assertEqual(
                        result.stderr,
                        ("event_suspend_rejected stage=52\n" if mutant else ""),
                        result,
                    )

    def test_mutex_wait_observes_suspend_before_and_during_registration(self):
        import os_suites

        publication = (
            "        __atomic_store_n(&thread->mutex_wait_address, "
            "&mutex->mutex_generation, __ATOMIC_SEQ_CST);"
        )
        signal = "result                  = (pthread_kill(pthread_self(), signal_number) == 0) ? -EINTR : -EINVAL;"
        budget = "if ((result == 0) && (acknowledged != acknowledged_before))"
        variants = (
            (
                "control",
                None,
                None,
                (
                    "before-register",
                    "before-wait",
                    "during-wait",
                    "elapsed",
                    "signal-error",
                    "stop",
                    "stop-before-wait",
                    "stop-held",
                ),
                0,
            ),
            ("missing-publication", publication, "        (void)mutex;", ("before-wait",), 52),
            (
                "missing-invalidation",
                "(void)advance_mutex_epoch(address, false);",
                "(void)address;",
                ("before-wait",),
                52,
            ),
            ("missing-request-check", signal, "(void)signal_number;", ("before-register",), 52),
            (
                "missing-stop-invalidation",
                "        invalidate_mutex_wait(thread);",
                "        (void)thread;",
                ("stop-before-wait",),
                52,
            ),
            (
                "missing-held-stop",
                "((held_depth == 0u) || (requested == INT32_MAX))",
                "(held_depth == 0u)",
                ("stop-held",),
                23,
            ),
            (
                "masked-stop",
                "(requested == INT32_MAX) ? (SIGRTMIN + 1) : SIGRTMIN",
                "SIGRTMIN",
                ("stop-held",),
                68,
            ),
            ("stale-budget", budget, "(void)acknowledged_before; if (false)", ("elapsed",), 64),
            (
                "ignored-signal-error",
                signal,
                "(void)pthread_kill(pthread_self(), signal_number); result = -EINTR;",
                ("signal-error",),
                62,
            ),
        )
        for name, before, after, scenarios, expected in variants:
            with (
                self.subTest(variant=name),
                tempfile.TemporaryDirectory() as temporary,
                patch.dict(os.environ, {"AUTOSAR_SANITIZE": "thread"}),
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                source = target / "src/host/linux/Os_HostLinux.c"
                text = source.read_text(encoding="utf-8")
                if name == "missing-stop-invalidation":
                    start = text.index("OS_MEMMAP int\nOs_HostStopActor(")
                    prefix, text = text[:start], text[start:]
                else:
                    prefix = ""
                if before is not None:
                    self.assertEqual(text.count(before), 1)
                    text = text.replace(before, after)
                text = prefix + text
                marker = "OS_MEMMAP static int\ninterruptible_mutex_wait("
                self.assertEqual(text.count(marker), 1)
                text = text.replace(
                    marker,
                    (
                        "void fixture_before_mutex_registration(volatile int32_t *address);\n"
                        + marker
                    ),
                )
                self.assertEqual(text.count(publication), 0 if name == "missing-publication" else 1)
                hook = "        fixture_before_mutex_registration(&mutex->mutex_generation);\n"
                # The test hook fixes the scheduling window without changing the production ABI.
                anchor = "    if (thread != NULL)\n    {\n"
                start = text.index(marker)
                end = text.index("/* Take the generation", start)
                prefix, tail, suffix = text[:start], text[start:end], text[end:]
                self.assertEqual(tail.count(anchor), 1)
                source.write_text(
                    prefix + tail.replace(anchor, anchor + hook) + suffix, encoding="utf-8"
                )
                with os_suites.native_session(directory, "mutex-suspend"):
                    binary, _ = os_suites.build(
                        directory,
                        str(ROOT / "tests/fixtures/os_mutex_suspend.c"),
                        target=target,
                        link_flags=tuple(
                            f"-Wl,--wrap={symbol}"
                            for symbol in (
                                "Os_LinuxFutexWait",
                                "Os_LinuxFutexWake",
                                "pthread_kill",
                                "clock_gettime",
                                "poll",
                                "__poll_chk",
                            )
                        ),
                    )
                    for scenario in scenarios:
                        result = os_suites.run_native(
                            ["setarch", "x86_64", "-R", str(binary), scenario],
                            timeout=10,
                        )
                        self.assertEqual(result.returncode, expected, result)
                        self.assertEqual(
                            result.stdout,
                            (
                                f"mutex_suspend scenario={scenario} requests=observed cache=reused\n"
                                if expected == 0
                                else ""
                            ),
                            result,
                        )
                        self.assertEqual(
                            result.stderr,
                            (f"mutex_suspend_rejected stage={expected}\n" if expected else ""),
                            result,
                        )

    def test_finite_wait_deadline_survives_pause_before_native_wait(self):
        import os_suites

        native_poll = "poll(descriptors, total, (deadline >= 0) ? -1 : timeout)"
        variants = (
            ("control", ("single", "any", "mutex"), 0),
            ("relative-events", ("single", "any"), 54),
            ("relative-kernel-timer", ("single", "any"), 55),
            ("missing-mutex-invalidation", ("mutex",), 56),
            ("reset-after-poll", ("single", "any"), 57),
        )
        for sanitizer in ("", "thread"):
            for name, modes, expected in variants:
                with (
                    self.subTest(sanitizer=sanitizer, variant=name),
                    tempfile.TemporaryDirectory() as temporary,
                    patch.dict(os.environ, {"AUTOSAR_SANITIZE": sanitizer}),
                    os_suites.host_target(),
                ):
                    directory = Path(temporary)
                    target = directory / "target"
                    shutil.copytree(os_suites.TARGET, target)
                    source = target / "src/host/linux/Os_HostLinux.c"
                    text = source.read_text(encoding="utf-8")
                    if name == "relative-events":
                        self.assertEqual(text.count(native_poll), 1)
                        text = text.replace(native_poll, "poll(descriptors, length, timeout)")
                    elif name == "relative-kernel-timer":
                        old = "timerfd_settime(descriptor, TFD_TIMER_ABSTIME, &expiry, NULL)"
                        self.assertEqual(text.count(old), 1)
                        text = text.replace(old, old.replace("TFD_TIMER_ABSTIME", "0"))
                    elif name == "reset-after-poll":
                        old = "const uint64_t after = monotonic_ms();"
                        self.assertEqual(text.count(old), 1)
                        text = text.replace(
                            old, old + "\n                end = after + milliseconds;"
                        )
                    elif name == "missing-mutex-invalidation":
                        begin = text.index("OS_MEMMAP DWORD\nSuspendThread(")
                        end = text.index("OS_MEMMAP DWORD\nResumeThread(", begin)
                        body = text[begin:end]
                        old = "invalidate_mutex_wait(thread);"
                        self.assertEqual(body.count(old), 1)
                        text = text[:begin] + body.replace(old, "(void)thread;") + text[end:]
                    source.write_text(text, encoding="utf-8")
                    with os_suites.native_session(directory, "finite-deadline"):
                        binary, _ = os_suites.build(
                            directory,
                            str(ROOT / "tests/fixtures/os_event_deadline.c"),
                            target=target,
                            link_flags=("-Wl,--wrap=poll", "-Wl,--wrap=Os_LinuxFutexWait"),
                        )
                        for mode in modes:
                            with self.subTest(mode=mode):
                                command = ["setarch", "x86_64", "-R"] if sanitizer else []
                                result = os_suites.run_native(
                                    [*command, str(binary), mode], timeout=10
                                )
                                self.assertEqual(result.returncode, expected, result)
                                if expected == 0:
                                    self.assertRegex(
                                        result.stdout,
                                        (
                                            rf"\Adeadline mode={mode} result=258 after_resume_ms=\d+ "
                                            r"paused_ms=\d+ budget_ms=200\n\Z"
                                        ),
                                        result,
                                    )
                                else:
                                    self.assertEqual(result.stdout, "", result)
                                self.assertEqual(
                                    result.stderr,
                                    (
                                        ""
                                        if expected == 0
                                        else f"deadline_rejected stage={expected}\n"
                                    ),
                                    result,
                                )

    def test_mutex_unlock_wakes_before_and_during_native_wait(self):
        import os_suites

        snapshot = (
            "        const int32_t generation = "
            "__atomic_load_n(&handle->mutex_generation, __ATOMIC_SEQ_CST);\n"
            "        outcome                  = try_wait_mutex(handle);"
        )
        variants = (
            ("control", None, None, ("before-wait", "during-wait", "wait-error"), 0),
            (
                "missing-generation",
                "const bool waiting = advance_mutex_epoch(&mutex->mutex_generation, true);",
                "const bool waiting = false;",
                ("before-wait",),
                52,
            ),
            (
                "unconditional-wake",
                "if (waiting)\n                    {",
                "if (waiting || (released == 0))\n                    {",
                ("before-wait",),
                41,
            ),
            (
                "missing-wake",
                "Os_LinuxFutexWake(&mutex->mutex_generation);",
                "(void)mutex;",
                ("during-wait",),
                52,
            ),
            (
                "late-snapshot",
                snapshot,
                (
                    "        outcome = try_wait_mutex(handle);\n"
                    "        const int32_t generation = "
                    "__atomic_load_n(&handle->mutex_generation, __ATOMIC_SEQ_CST);"
                ),
                ("before-wait",),
                52,
            ),
        )
        for name, before, after, scenarios, expected in variants:
            with (
                self.subTest(variant=name),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                if before is not None:
                    source = target / "src/host/linux/Os_HostLinux.c"
                    text = source.read_text(encoding="utf-8")
                    replacements = before if isinstance(before, tuple) else ((before, after),)
                    for old, new in replacements:
                        self.assertEqual(text.count(old), 1)
                        text = text.replace(old, new)
                    source.write_text(text, encoding="utf-8")
                with os_suites.native_session(directory, "mutex-wakeup"):
                    binary, _ = os_suites.build(
                        directory,
                        str(ROOT / "tests/fixtures/os_mutex_wakeup.c"),
                        target=target,
                        link_flags=tuple(
                            f"-Wl,--wrap={symbol}"
                            for symbol in (
                                "pthread_mutex_trylock",
                                "Os_LinuxFutexWait",
                                "Os_LinuxFutexWake",
                            )
                        ),
                    )
                    for scenario in scenarios:
                        result = os_suites.run_native([str(binary), scenario], timeout=10)
                        self.assertEqual(result.returncode, expected, result)
                        self.assertEqual(
                            result.stdout,
                            (
                                f"mutex_wakeup scenario={scenario} acquisition=observed masks=restored\n"
                                if name == "control"
                                else ""
                            ),
                            result,
                        )
                        self.assertEqual(
                            result.stderr,
                            ("" if expected == 0 else f"mutex_wakeup_rejected stage={expected}\n"),
                            result,
                        )

    def test_native_handle_errors_and_resource_reuse(self):
        import os_suites

        with tempfile.TemporaryDirectory() as temporary, os_suites.host_target():
            directory = Path(temporary)
            with os_suites.native_session(directory, "event-errors"):
                binary, _ = os_suites.build(
                    directory,
                    str(ROOT / "tests/fixtures/os_event_errors.c"),
                    link_flags=tuple(
                        f"-Wl,--wrap={name}"
                        for name in (
                            "poll",
                            "read",
                            "__poll_chk",
                            "__read_chk",
                            "write",
                            "close",
                            "pthread_mutex_destroy",
                            "clock_gettime",
                            "timerfd_create",
                            "timerfd_settime",
                        )
                    ),
                )
                for scenario in ("fortify-read", "fortify-poll"):
                    with self.subTest(scenario=scenario):
                        result = os_suites.run_native([str(binary), scenario], timeout=10)
                        self.assertEqual(result.returncode, -6, result)
                        self.assertEqual(result.stdout, "", result)
                        self.assertIn("buffer overflow detected", result.stderr, result)
                for scenario in (
                    "deadline-create-error",
                    "deadline-arm-error",
                    "deadline-close-error",
                    "deadline-close-interrupted",
                    "deadline-poll-invalid",
                    "deadline-poll-hangup",
                    "deadline-poll-error",
                    "event-order",
                    "poll-deadline",
                    "any-poll-deadline",
                    "any-poll-error",
                    "any-poll-error-infinite",
                    "any-poll-invalid",
                    "any-poll-hangup",
                    "any-poll-revents-error",
                    "any-poll-interrupted",
                    "any-wait-read-error",
                    "any-wait-read-interrupted",
                    "any-wait-read-empty",
                    "any-wait-read-zero",
                    "any-wait-read-short",
                    "poll-error",
                    "poll-error-infinite",
                    "poll-invalid",
                    "poll-hangup",
                    "poll-revents-error",
                    "poll-interrupted",
                    "read-error",
                    "read-zero",
                    "read-short",
                    "read-interrupted",
                    "wait-read-error",
                    "wait-read-interrupted",
                    "wait-read-empty",
                    "wait-read-zero",
                    "wait-read-short",
                    "write-error",
                    "write-interrupted",
                    "mutex-reuse",
                    "mutex-close-error",
                    "event-close-error-reuse",
                    "close-interrupted",
                    "clock-single-normal",
                    "clock-any-normal",
                    "clock-all-normal",
                    "clock-any-initial",
                    "clock-all-initial",
                    "clock-single-later",
                    "clock-any-later",
                    "clock-all-later",
                ):
                    with self.subTest(scenario=scenario):
                        result = os_suites.run_native([str(binary), scenario], timeout=10)
                        self.assertEqual(result.returncode, 0, result)
                        self.assertEqual(
                            result.stdout, "event success/reset/failure/interruption observed\n"
                        )
                        self.assertEqual(result.stderr, "")

    def test_concurrent_event_construction_and_rollback(self):
        import os_suites

        with tempfile.TemporaryDirectory() as temporary, os_suites.host_target():
            directory = Path(temporary)
            with os_suites.native_session(directory, "native-event-release"):
                binary, _ = os_suites.build(
                    directory,
                    str(ROOT / "tests/fixtures/os_native_event_release.c"),
                    link_flags=("-Wl,--wrap=eventfd",),
                )
                for scenario in ("success", "failure"):
                    with self.subTest(scenario=scenario):
                        result = os_suites.run_native([str(binary), scenario], timeout=10)
                        self.assertEqual(result.returncode, 0, result)
                        self.assertEqual(
                            result.stdout,
                            "concurrent native event construction and failure reuse observed\n",
                        )
                        self.assertEqual(result.stderr, "")

    def test_sleep_remainder_protocol_and_mutations(self):
        import os_suites

        call = "status = nanosleep(&pause_time, &pause_time);"
        loop = "} while ((status != 0) && (errno == EINTR));"
        trace = "sleep_request call=1 sec=1 nsec=250000000 errno=0\n"
        for mutation in (
            "control",
            "original-request",
            "discard-remainder",
            "no-retry",
            "wrong-error",
        ):
            with (
                self.subTest(mutation=mutation),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                source = target / "src/host/linux/Os_HostLinux.c"
                text = source.read_text(encoding="utf-8")
                self.assertEqual(text.count(call), 1)
                self.assertEqual(text.count(loop), 1)
                if mutation == "original-request":
                    text = text.replace(
                        call, "pause_time.tv_sec = 1; pause_time.tv_nsec = 250000000L; " + call
                    )
                elif mutation == "discard-remainder":
                    text = text.replace(call, "status = nanosleep(&pause_time, NULL);")
                elif mutation == "no-retry":
                    text = text.replace(loop, "} while (0); (void)status;")
                elif mutation == "wrong-error":
                    text = text.replace(loop, "} while ((status != 0) && (errno != 0));")
                source.write_text(text, encoding="utf-8")
                with os_suites.native_session(directory, "sleep-protocol"):
                    binary, _ = os_suites.build(
                        directory,
                        str(ROOT / "tests/fixtures/os_native_errno.c"),
                        target=target,
                        link_flags=tuple(f"-Wl,--wrap={name}" for name in self.errno_functions),
                    )
                    cases = (
                        ("sleep-remainder", "sleep-success", "sleep-error")
                        if mutation == "control"
                        else ("sleep-error" if mutation == "wrong-error" else "sleep-remainder",)
                    )
                    for case in cases:
                        result = os_suites.run_native([str(binary), case], timeout=10)
                        if mutation == "control":
                            kind = {"sleep-remainder": 1, "sleep-success": 2, "sleep-error": 3}[
                                case
                            ]
                            calls = 3 if kind == 1 else 1
                            self.assertEqual(result.returncode, 0, result)
                            self.assertEqual(
                                result.stdout, f"sleep_protocol case={kind} calls={calls}\n"
                            )
                            self.assertEqual(
                                result.stderr,
                                trace
                                + (
                                    "sleep_request call=2 sec=0 nsec=750000000 errno=0\n"
                                    "sleep_request call=3 sec=0 nsec=250000000 errno=0\n"
                                    if kind == 1
                                    else ""
                                ),
                            )
                        else:
                            self.assertEqual(result.stdout, "", result)
                            code, tail = {
                                "original-request": (
                                    91,
                                    "sleep_request call=2 sec=1 nsec=250000000 errno=0\nsleep_request_mismatch call=2\n",
                                ),
                                "discard-remainder": (
                                    91,
                                    "sleep_request call=2 sec=1 nsec=250000000 errno=0\nsleep_request_mismatch call=2\n",
                                ),
                                "no-retry": (92, "sleep_count expected=3 actual=1\n"),
                                "wrong-error": (
                                    93,
                                    "sleep_request call=2 sec=1 nsec=250000000 errno=0\nsleep_extra_call case=3 call=2\n",
                                ),
                            }[mutation]
                            self.assertEqual(result.returncode, code, result)
                            self.assertEqual(result.stderr, trace + tail, result)

    def test_native_errno_across_initialization_wait_and_cleanup(self):
        import os_suites

        with tempfile.TemporaryDirectory() as temporary, os_suites.host_target():
            directory = Path(temporary)
            with os_suites.native_session(directory, "native-errno"):
                binary, _ = os_suites.build(
                    directory,
                    str(ROOT / "tests/fixtures/os_native_errno.c"),
                    link_flags=tuple(f"-Wl,--wrap={name}" for name in self.errno_functions),
                )
                for scenario in ("normal", "sleep-interrupted", "protect-error", "create-error"):
                    with self.subTest(scenario=scenario):
                        result = os_suites.run_native([str(binary), scenario], timeout=10)
                        self.assertEqual(result.returncode, 0, result)
                        self.assertEqual(
                            result.stdout,
                            "native errno initialized across signal, clock, sleep, mapping, event and cleanup calls\n",
                        )
                        self.assertEqual(result.stderr, "")
                for scenario in ("protect-rollback-error", "create-rollback-error"):
                    with self.subTest(scenario=scenario):
                        result = os_suites.run_native([str(binary), scenario], timeout=10)
                        self.assertEqual(result.returncode, 1, result)
                        self.assertEqual(result.stdout, "", result)
                        self.assertEqual(
                            result.stderr, f"rollback_munmap_failed stage={scenario}\n", result
                        )

    def test_signal_context_reads_only_kernel_control_fields(self):
        import os_suites

        prefix = (
            "const size_t    prefix = offsetof(struct ucontext, uc_sigmask) + sizeof(uint64_t);"
        )
        sp_extent = "offsetof(struct ucontext, uc_mcontext.rsp) + sizeof(kernel.uc_mcontext.rsp)"
        variants = (
            ("control", None, None, 0, ""),
            (
                "user-mask",
                prefix,
                "const size_t prefix = sizeof(struct ucontext);",
                41,
                "frame-copy rejected capture\n",
            ),
            (
                "user-tail",
                "(void)memcpy((void *)&kernel, source, prefix);",
                "(void)memcpy((void *)&kernel, source, sizeof(ucontext_t));",
                41,
                "frame-copy rejected capture\n",
            ),
            ("sp-tail", sp_extent, "sizeof(kernel)", 42, "frame-copy rejected sp\n"),
        )
        for name, before, after, code, error in variants:
            with (
                self.subTest(variant=name),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                source = target / "src/host/linux/Os_LinuxNative.c"
                text = source.read_text(encoding="utf-8")
                if before is not None:
                    self.assertEqual(text.count(before), 1)
                    text = text.replace(before, after)
                include = "#include <string.h>"
                self.assertEqual(text.count(include), 1)
                text = text.replace(
                    include,
                    include + "\n"
                    "void *Os_TestNativeCopy(void *destination, const void *source, "
                    "size_t length, size_t capacity, int moving);\n"
                    "#define memcpy(d, s, n) Os_TestNativeCopy((d), (s), (n), __builtin_object_size((d), 0), 0)\n"
                    "#define memmove(d, s, n) Os_TestNativeCopy((d), (s), (n), __builtin_object_size((d), 0), 1)\n",
                )
                source.write_text(text, encoding="utf-8")
                with os_suites.native_session(directory, "signal-frame-projection"):
                    binary, _ = os_suites.build(
                        directory,
                        str(ROOT / "tests/fixtures/os_native_facilities.c"),
                        target=target,
                    )
                    result = os_suites.run_native([str(binary), "frame-copies"], timeout=10)
                self.assertEqual(result.returncode, code, result)
                self.assertEqual(result.stderr, error, result)
                self.assertEqual(
                    result.stdout,
                    "native facilities futex=2 mapping=1 mutex_owner=1 recursion=2 error=classified context=signal+self\n"
                    if code == 0
                    else "",
                    result,
                )
                print(
                    f"signal-frame variant={name} exit={result.returncode} {result.stderr}",
                    end="",
                    flush=True,
                )

    def test_signal_context_content_mutants(self):
        import os_suites

        for name, before, after, code, stage in (
            (
                "rsp",
                "destination->Rsp          = kernel.uc_mcontext.rsp;",
                "destination->Rsp = 0u;",
                9,
                "rsp",
            ),
            (
                "flags",
                "destination->ContextFlags = CONTEXT_CONTROL;",
                "destination->ContextFlags = 0u;",
                9,
                "flags",
            ),
            ("signal-sp", "return kernel.uc_mcontext.rsp;", "return 0u;", 9, "signal-sp"),
            ("fp-content", "sizeof(snapshot.__fpregs_mem));", "1u);", 9, "fp"),
            (
                "fp-owner",
                "void *copied = &destination->native.__fpregs_mem;",
                "void *copied = kernel.uc_mcontext.fpstate;",
                11,
                "fp-owner",
            ),
            (
                "self-copy",
                "if (kernel.uc_mcontext.fpstate != NULL)\n    {",
                "destination->native = snapshot;\n    if (kernel.uc_mcontext.fpstate != NULL)\n    {",
                10,
                "self-copy",
            ),
            (
                "absent-fp",
                "unsigned char  *native   = (unsigned char *)&snapshot;",
                (
                    "unsigned char  *native   = (unsigned char *)&snapshot;\n"
                    "    (void)memset(&snapshot.__fpregs_mem, 0xa5, sizeof(snapshot.__fpregs_mem));"
                ),
                45,
                "absent-fp",
            ),
        ):
            with (
                self.subTest(variant=name),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                source = target / "src/host/linux/Os_LinuxNative.c"
                text = source.read_text(encoding="utf-8")
                self.assertEqual(text.count(before), 1)
                source.write_text(text.replace(before, after), encoding="utf-8")
                with os_suites.native_session(directory, "signal-context-content"):
                    binary, _ = os_suites.build(
                        directory,
                        str(ROOT / "tests/fixtures/os_native_facilities.c"),
                        target=target,
                    )
                    result = os_suites.run_native([str(binary), "normal"], timeout=10)
                self.assertEqual(result.returncode, code, result)
                self.assertEqual(result.stdout, "", result)
                self.assertEqual(result.stderr, f"native-context rejected {stage}\n", result)
                print(
                    f"signal-content variant={name} exit={result.returncode} {result.stderr}",
                    end="",
                    flush=True,
                )

    def test_kernel_calls_native_mutex_and_stack_capacity(self):
        import os_suites

        with tempfile.TemporaryDirectory() as temporary, os_suites.host_target():
            directory = Path(temporary)
            target = directory / "target"
            shutil.copytree(os_suites.TARGET, target)
            source = target / "src/host/linux/Os_HostLinux.c"
            text = source.read_text(encoding="utf-8")
            text = text.replace(
                '#include "Os_LinuxNative.h"',
                '#include "Os_LinuxNative.h"\n'
                "int Os_FacilityTryLock(pthread_mutex_t *);\n"
                "#define pthread_mutex_trylock Os_FacilityTryLock",
            )
            source.write_text(text, encoding="utf-8")
            with os_suites.native_session(directory, "native-facilities"):
                binary, _ = os_suites.build(
                    directory,
                    str(ROOT / "tests/fixtures/os_native_facilities.c"),
                    target=target,
                )
                for scenario in ("normal", "error"):
                    result = os_suites.run_native([str(binary), scenario], timeout=10)
                    self.assertEqual(result.returncode, 0, result)
                    self.assertEqual(
                        result.stdout,
                        "native facilities futex=2 mapping=1 mutex_owner=1 recursion=2 error=classified context=signal+self\n",
                    )
                    self.assertEqual(result.stderr, "")
                for scenario, receipt in (
                    (
                        "owned-capacity",
                        "native mutex initially-owned depth=32 overflow=rejected mask=restored\n",
                    ),
                    (
                        "actor-id",
                        "native actor identity=published completion=joined-once ended=rejected\n",
                    ),
                ):
                    with self.subTest(scenario=scenario):
                        result = os_suites.run_native([str(binary), scenario], timeout=10)
                        self.assertEqual(result.returncode, 0, result)
                        self.assertEqual(result.stdout, receipt)
                        self.assertEqual(result.stderr, "")
                if not os.environ.get("AUTOSAR_SANITIZE"):
                    depth = os_suites.run_native([str(binary), "depth"], timeout=15)
                    self.assertEqual(depth.returncode, 0, depth)
                    self.assertIn("native-stack depth=50000 completed", depth.stdout)
                    self.assertEqual(depth.stderr, "")
                    print(depth.stdout, end="", flush=True)
                    cet = os_suites.run_native([str(binary), "cet-depth"], timeout=15)
                    if cet.returncode == 77:
                        print(cet.stdout, end="", flush=True)
                    else:
                        self.assertEqual(cet.returncode, 0, cet)
                        self.assertIn("native-stack CET status=1 result=0", cet.stdout)
                        self.assertIn("native-stack depth=50000 completed", cet.stdout)
                        self.assertEqual(cet.stderr, "")
                        self.assertGreaterEqual(
                            int(cet.stdout.split(" shadow=", 1)[1].split()[0]), 50001 * 8
                        )
                        print(cet.stdout, end="", flush=True)
                        # Confirm the capacity repair on the same hardware and execution stack.
                        mutant_target = directory / "small-shadow-target"
                        shutil.copytree(target, mutant_target)
                        host = mutant_target / "src/host/linux/Os_HostLinux.c"
                        source = host.read_text(encoding="utf-8")
                        selected = (
                            "(reserve > OS_HOST_DEFAULT_STACK) ? reserve : OS_HOST_DEFAULT_STACK"
                        )
                        self.assertEqual(source.count(selected), 1)
                        host.write_text(
                            source.replace(selected, "((void)reserve, OS_HOST_DEFAULT_STACK)"),
                            encoding="utf-8",
                        )
                        mutant_output = directory / "small-shadow-output"
                        mutant_output.mkdir(mode=0o700)
                        mutant, _ = os_suites.build(
                            mutant_output,
                            str(ROOT / "tests/fixtures/os_native_facilities.c"),
                            target=mutant_target,
                        )
                        small = os_suites.run_native([str(mutant), "cet-depth"], timeout=15)
                        self.assertIn("native-stack CET status=1 result=0", small.stdout)
                        shadow = int(small.stdout.split(" shadow=", 1)[1].split()[0])
                        if small.returncode == 0:
                            # Legacy clone allocates from RLIMIT_STACK instead of pthread size.
                            self.assertIn("native-stack depth=50000 completed", small.stdout)
                            self.assertGreaterEqual(shadow, 50001 * 8)
                            print(
                                "native-stack capacity mutation not_assessed: kernel already supplies sufficient shadow stack",
                                flush=True,
                            )
                        else:
                            self.assertEqual(small.returncode, -11, small)
                            self.assertLess(shadow, 50001 * 8)
                            self.assertNotIn("native-stack depth=50000 completed", small.stdout)
                            print(
                                f"native-stack capacity mutation exit={small.returncode} {small.stdout}",
                                end="",
                                flush=True,
                            )

    def test_native_thread_lifecycle(self):
        import os_suites

        with tempfile.TemporaryDirectory() as temporary, os_suites.host_target():
            directory = Path(temporary)
            with os_suites.native_session(directory, "thread-lifecycle"):
                binary, _ = os_suites.build(
                    directory,
                    str(ROOT / "tests/fixtures/os_native_thread_lifecycle.c"),
                    link_flags=tuple(
                        f"-Wl,--wrap={name}"
                        for name in (
                            "Os_StackRegister",
                            "Os_LinuxThreadId",
                            "pthread_create",
                            "pthread_join",
                            "pthread_detach",
                        )
                    ),
                )
                for scenario in (
                    "registered-normal",
                    "registration-error",
                    "identity-error",
                    "context-error",
                    "close-live",
                    "close-ended",
                    "join-error",
                    "detach-error",
                    "concurrent-wait",
                ):
                    with self.subTest(scenario=scenario):
                        result = os_suites.run_native([str(binary), scenario], timeout=10)
                        fatal = scenario in {
                            "registration-error",
                            "identity-error",
                            "context-error",
                        }
                        self.assertEqual(result.returncode, 1 if fatal else 0, result)
                        expected = {
                            "registration-error": "registration_rejected role=H\n",
                            "identity-error": "identity_requested\n",
                            "context-error": "actor_context_rejected\n",
                            "join-error": "join_rejected attempt=1\n",
                            "detach-error": "detach_rejected attempt=1\n",
                        }.get(scenario, "")
                        self.assertEqual(result.stderr, expected, result)
                        self.assertEqual(
                            result.stdout,
                            ""
                            if fatal
                            else (
                                "registered_actor entry=completed identity=published\n"
                                if scenario == "registered-normal"
                                else f"thread_lifecycle scenario={scenario} ownership=retained completion=observed\n"
                            ),
                            result,
                        )
            mutations = (
                (
                    "context",
                    "if (thread == NULL)\n    {\n        ExitProcess(1u);\n    }\n    current_thread = thread;",
                    "if (thread == NULL)\n    {\n        thread = &host_handles[0];\n    }\n    current_thread = thread;",
                    (("context-error", 0, "actor_context_rejected\n"),),
                ),
                (
                    "registration",
                    "if (registered == 0)\n    {\n        ExitProcess(1u);",
                    "if (registered == 0)\n    {\n        result = UINT32_MAX;",
                    (("registration-error", 5, "registration_rejected role=H\n"),),
                ),
                (
                    "identity",
                    (
                        (
                            "/* The actor owns its callback context and may already be running. */\n        ExitProcess(1u);",
                            "return 0u;",
                        ),
                        (
                            "*id = wait_actor_id(thread);",
                            "*id = wait_actor_id(thread);\n        if (*id == 0u) {\n            return NULL;\n        }",
                        ),
                    ),
                    None,
                    (
                        (
                            "identity-error",
                            4,
                            "identity_requested\ncreation_returned_null\n",
                        ),
                    ),
                ),
                (
                    "early-close",
                    "closed = 0;\n        if (InterlockedCompareExchange(&thread->ended",
                    "closed = 1;\n        if (InterlockedCompareExchange(&thread->ended",
                    (
                        ("close-live", 50, "thread_state_rejected stage=live-close\n"),
                        (
                            "close-ended",
                            52,
                            "thread_state_rejected stage=ended-close\n",
                        ),
                    ),
                ),
                (
                    "failed-join",
                    "(void)InterlockedExchange(&handle->joined, 0);",
                    "(void)handle;",
                    (
                        (
                            "join-error",
                            51,
                            "join_rejected attempt=1\nthread_state_rejected stage=join-completion\n",
                        ),
                    ),
                ),
                (
                    "early-join",
                    "InterlockedCompareExchange(&handle->joined, 2, 0)",
                    "InterlockedExchange(&handle->joined, 1)",
                    (
                        (
                            "concurrent-wait",
                            54,
                            "thread_state_rejected stage=concurrent-completion\n",
                        ),
                    ),
                ),
                (
                    "failed-detach",
                    "(void)InterlockedExchange(&thread->joined, 0);",
                    "(void)thread;",
                    (
                        (
                            "detach-error",
                            53,
                            "detach_rejected attempt=1\nthread_state_rejected stage=detach-completion\n",
                        ),
                    ),
                ),
            )
            for name, before, after, scenarios in mutations:
                with self.subTest(mutation=name):
                    changed = directory / name
                    changed.mkdir(mode=0o700)
                    target = changed / "target"
                    shutil.copytree(os_suites.TARGET, target)
                    source = target / "src/host/linux/Os_HostLinux.c"
                    text = source.read_text(encoding="utf-8")
                    replacements = before if isinstance(before, tuple) else ((before, after),)
                    for old, new in replacements:
                        self.assertEqual(text.count(old), 1)
                        text = text.replace(old, new)
                    source.write_text(text, encoding="utf-8")
                    with os_suites.native_session(changed, "thread-lifecycle-mutation"):
                        binary, _ = os_suites.build(
                            changed,
                            str(ROOT / "tests/fixtures/os_native_thread_lifecycle.c"),
                            target=target,
                            link_flags=tuple(
                                f"-Wl,--wrap={name}"
                                for name in (
                                    "Os_StackRegister",
                                    "Os_LinuxThreadId",
                                    "pthread_create",
                                    "pthread_join",
                                    "pthread_detach",
                                )
                            ),
                        )
                        for scenario, code, errors in scenarios:
                            result = os_suites.run_native([str(binary), scenario], timeout=10)
                            self.assertEqual(
                                (result.returncode, result.stdout, result.stderr),
                                (
                                    code,
                                    "registered_actor entry=completed identity=published\n"
                                    if name == "context"
                                    else "",
                                    errors,
                                ),
                                result,
                            )
