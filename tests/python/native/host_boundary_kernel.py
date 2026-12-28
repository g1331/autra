"""Real host C fault injection, without adding hooks to delivery code."""

from __future__ import annotations

import os
import platform
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from autosar_tooling import ROOT


@unittest.skipUnless(platform.system() in ("Linux", "Windows"), "native kernel object consumers")
class NativeKernelObjectTests(unittest.TestCase):
    def test_native_restart_rejects_wrong_pc_and_exported_continuation(self):
        import os_suites

        for mutation in ("wrong-pc", "exported-continuation"):
            with tempfile.TemporaryDirectory() as temporary, os_suites.host_target():
                directory = Path(temporary)
                target = directory / "target"
                shutil.copytree(os_suites.TARGET, target)
                source = target / (
                    "src/host/windows/Os_PortRestart.c"
                    if os.name == "nt"
                    else "src/host/linux/Os_PortRestart.c"
                )
                text = source.read_text(encoding="utf-8")
                if mutation == "exported-continuation":
                    before, after = (
                        (".scl 3; .type 32", ".scl 2; .type 32")
                        if os.name == "nt"
                        else (
                            ".local Os_PortRestartLanding",
                            ".global Os_PortRestartLanding",
                        )
                    )
                    self.assertEqual(text.count(before), 1)
                    text = text.replace(before, after)
                else:
                    before = "leaq Os_PortRestartLanding(%rip),%rax"
                    self.assertEqual(text.count(before), 1)
                    text = text.replace(before, "leaq Os_PortRestartRejected(%rip),%rax")
                    if os.name == "nt":
                        before = "ret\\n.seh_endproc\\n.text\\n"
                        after = (
                            "ret\\n.seh_endproc\\nOs_PortRestartRejected:\\nendbr64\\n"
                            "mov $93,%ecx\\ncall ExitProcess\\nud2\\n.text\\n"
                        )
                    else:
                        before = ".size Os_PortRestartAddress,.-Os_PortRestartAddress\\n.popsection"
                        after = (
                            ".size Os_PortRestartAddress,.-Os_PortRestartAddress\\n"
                            ".local Os_PortRestartRejected\\nOs_PortRestartRejected:\\nendbr64\\n"
                            "mov $93,%edi\\ncall _exit\\nud2\\n.popsection"
                        )
                    self.assertEqual(text.count(before), 1)
                    text = text.replace(before, after)
                source.write_text(text, encoding="utf-8")
                with (
                    patch.object(os_suites, "TARGET", target),
                    os_suites.native_session(directory, mutation),
                ):
                    if mutation == "wrong-pc":
                        with self.assertRaises(AssertionError) as caught:
                            os_suites.check_port_restart(directory)
                        result = caught.exception.args[0]
                        self.assertEqual(result.returncode, 93, result)
                        self.assertEqual(result.stdout, "")
                        self.assertEqual(result.stderr, "")
                    else:
                        with self.assertRaisesRegex(
                            ValueError,
                            r"(ELF OS entry is outside its code section|PE OS continuation must be local): Os_PortRestartLanding",
                        ):
                            os_suites.check_port_restart(directory)

    def _windows_port_inputs(
        self, directory: Path, mutant_kind: str | None, scenario_symbol: str, declarations: str
    ) -> tuple[Path, Path]:
        import os_suites

        target = directory / "target"
        kernel = directory / "kernel"
        shutil.copytree(os_suites.TARGET, target)
        shutil.copytree(os_suites.KERNEL, kernel)
        port = kernel / "portable/MSVC-MingW/port.c"
        port_text = port.read_text(encoding="utf-8")
        # Redirect only the adopted port, after real platform declarations.
        anchor = '#include "Os_Backend.h"\n'
        self.assertEqual(port_text.count(anchor), 1)
        port_text = port_text.replace(anchor, anchor + declarations, 1)
        if mutant_kind == "handoff":
            replacements = (
                (
                    "configASSERT( WaitForSingleObject( xObject, INFINITE ) == 0U );",
                    "( void ) WaitForSingleObject( xObject, INFINITE );",
                ),
                (
                    "configASSERT( ReleaseMutex( xMutex ) != 0 );",
                    "( void ) ReleaseMutex( xMutex );",
                ),
                (
                    "configASSERT( Os_HostSetEvent( xEvent ) != 0 );",
                    "( void ) Os_HostSetEvent( xEvent );",
                ),
                ("configASSERT( ResetEvent( xEvent ) != 0 );", "( void ) ResetEvent( xEvent );"),
                ("configASSERT( xWinApiResult == 0U );", "( void ) xWinApiResult;"),
            )
        elif mutant_kind == "thread-setup":
            replacements = (
                (
                    "configASSERT( SetThreadAffinityMask( xThreadState.pvThread, 0x01 ) != 0U );",
                    "( void ) SetThreadAffinityMask( xThreadState.pvThread, 0x01 );",
                ),
                (
                    "configASSERT( SetThreadPriorityBoost( xThreadState.pvThread, 1 ) != 0 );",
                    "( void ) SetThreadPriorityBoost( xThreadState.pvThread, 1 );",
                ),
                (
                    "configASSERT( SetThreadPriority( xThreadState.pvThread, portTASK_THREAD_PRIORITY ) != 0 );",
                    "( void ) SetThreadPriority( xThreadState.pvThread, portTASK_THREAD_PRIORITY );",
                ),
                (
                    (
                        "        if( ( lSuccess == pdPASS ) &&\n"
                        "            ( ( SetThreadPriorityBoost( pvHandle, 1 ) == 0 ) ||\n"
                        "              ( SetThreadAffinityMask( pvHandle, 0x01 ) == 0U ) ) )\n"
                        "        {\n"
                        "            lSuccess = pdFAIL;\n"
                        "        }"
                    ),
                    (
                        "        ( void ) SetThreadPriorityBoost( pvHandle, 1 );\n"
                        "        ( void ) SetThreadAffinityMask( pvHandle, 0x01 );"
                    ),
                ),
            )
        else:
            replacements = ()
        for before, after in replacements:
            self.assertEqual(
                port_text.count(before), 1, f"Missing expected Windows port guard: {before}"
            )
            port_text = port_text.replace(before, after, 1)
        port.write_text(port_text, encoding="utf-8")
        fixture = target / "tests/lifecycle.c"
        text = fixture.read_text(encoding="utf-8")
        entry = "int\nmain(int argc, char **argv)\n{"
        self.assertEqual(text.count(entry), 1)
        fixture.write_text(
            text.replace(
                entry,
                "extern const char *"
                + scenario_symbol
                + ";\n"
                + entry
                + "\n    "
                + scenario_symbol
                + ' = argc == 2 ? argv[1] : "normal";',
            ),
            encoding="utf-8",
        )
        return target, kernel

    @unittest.skipUnless(os.name == "nt", "Windows native handoff failures")
    def test_windows_port_native_handoff_errors_stop_the_os(self):
        import os_suites

        for mutant in (False, True):
            with tempfile.TemporaryDirectory() as temporary, os_suites.host_target():
                directory = Path(temporary)
                target, kernel = self._windows_port_inputs(
                    directory,
                    "handoff" if mutant else None,
                    "Os_HandoffScenario",
                    (
                        "DWORD WINAPI Os_TestWaitForSingleObject(HANDLE, DWORD);\n"
                        "DWORD WINAPI Os_TestWaitForMultipleObjects(DWORD, const HANDLE *, BOOL, DWORD);\n"
                        "BOOL WINAPI Os_TestReleaseMutex(HANDLE);\n"
                        "BOOL Os_TestSignalEvent(HANDLE);\n"
                        "BOOL WINAPI Os_TestResetEvent(HANDLE);\n"
                        "#define WaitForSingleObject Os_TestWaitForSingleObject\n"
                        "#define WaitForMultipleObjects Os_TestWaitForMultipleObjects\n"
                        "#define ReleaseMutex Os_TestReleaseMutex\n"
                        "#define Os_HostSetEvent Os_TestSignalEvent\n"
                        "#define ResetEvent Os_TestResetEvent\n"
                    ),
                )
                with os_suites.native_session(directory, "windows-native-handoff"):
                    binary, _ = os_suites.build(
                        directory,
                        "lifecycle.c",
                        target=target,
                        kernel=kernel,
                        extra_sources=(ROOT / "tests/fixtures/os_windows_native_handoff.c",),
                    )
                    for scenario in (
                        "normal",
                        "timeout",
                        "wait",
                        "release",
                        "signal",
                        "reset",
                        "wait-multiple",
                        "abandoned",
                    ):
                        with self.subTest(mutant=mutant, scenario=scenario):
                            result = os_suites.run_native([str(binary), scenario], timeout=10)
                            refused = scenario not in ("normal", "timeout")
                            self.assertEqual(result.stderr, "")
                            if refused:
                                self.assertIn("native handoff refused=" + scenario, result.stdout)
                                if mutant:
                                    self.assertIn(result.returncode, (0, 91), result)
                                else:
                                    self.assertEqual(
                                        result.returncode, 7, result
                                    )  # E_OS_STATE, not E_OS_STACKFAULT.
                                    self.assertIn(
                                        "lifecycle=Closed state=Failed reason=7", result.stdout
                                    )
                                    self.assertNotIn("native handoff continued", result.stdout)
                            else:
                                self.assertEqual(result.returncode, 0, result)
                                self.assertIn("state=Ready", result.stdout)
                                if scenario == "timeout":
                                    self.assertIn("native handoff timeout", result.stdout)

    @unittest.skipUnless(os.name == "nt", "Windows thread setup failures")
    def test_windows_port_thread_setup_failures_stop_before_ready(self):
        import os_suites

        for mutant in (False, True):
            with tempfile.TemporaryDirectory() as temporary, os_suites.host_target():
                directory = Path(temporary)
                target, kernel = self._windows_port_inputs(
                    directory,
                    "thread-setup" if mutant else None,
                    "Os_ThreadSetupScenario",
                    (
                        "DWORD_PTR WINAPI Os_TestSetThreadAffinityMask(HANDLE, DWORD_PTR);\n"
                        "BOOL WINAPI Os_TestSetThreadPriorityBoost(HANDLE, BOOL);\n"
                        "BOOL WINAPI Os_TestSetThreadPriority(HANDLE, int);\n"
                        "#define SetThreadAffinityMask Os_TestSetThreadAffinityMask\n"
                        "#define SetThreadPriorityBoost Os_TestSetThreadPriorityBoost\n"
                        "#define SetThreadPriority Os_TestSetThreadPriority\n"
                    ),
                )
                with os_suites.native_session(directory, "windows-thread-setup"):
                    binary, _ = os_suites.build(
                        directory,
                        "lifecycle.c",
                        target=target,
                        kernel=kernel,
                        extra_sources=(ROOT / "tests/fixtures/os_windows_thread_setup.c",),
                    )
                    for scenario in (
                        "normal",
                        "task-affinity",
                        "task-boost",
                        "task-priority",
                        "dispatcher-boost",
                        "dispatcher-affinity",
                    ):
                        with self.subTest(mutant=mutant, scenario=scenario):
                            result = os_suites.run_native([str(binary), scenario], timeout=10)
                            refused = scenario != "normal"
                            self.assertEqual(
                                result.returncode, 7 if refused and not mutant else 0, result
                            )
                            self.assertEqual(result.stderr, "")
                            if refused:
                                self.assertIn("native setup refused=" + scenario, result.stdout)
                                if not mutant:
                                    self.assertIn(
                                        "lifecycle=Closed state=Failed reason=7", result.stdout
                                    )
                            self.assertEqual(
                                "state=Ready" in result.stdout, not refused or mutant, result
                            )

    def test_static_kernel_object_types_and_queue_storage(self):
        import os_suites

        retained = os.environ.get("AUTOSAR_OS_OUTPUT_DIRECTORY")
        output = Path(retained) / "kernel-object-types" if retained else None
        with (
            os_suites.retained_workspace(output) as directory,
            os_suites.host_target(),
            os_suites.native_session(directory, "kernel-object-types"),
        ):
            binary, metadata = os_suites.build(
                directory,
                str(ROOT / "tests/fixtures/os_kernel_objects.c"),
            )
            result = os_suites.run_native([str(binary)], timeout=10)
            self.assertEqual(result.returncode, 0, result)
            self.assertEqual(
                result.stdout,
                "static task and queue types; task stack identity; bounded FIFO/front/overwrite/reset observed\n",
            )
            self.assertEqual(result.stderr, "")

            # Upstream headers expose optional APIs whose definitions require other configurations.
            unavailable = (
                "pvPortCalloc",
                "pvPortMalloc",
                "vPortDefineHeapRegions",
                "vPortFree",
                "vPortGetHeapStats",
                "vPortHeapResetState",
                "vPortInitialiseBlocks",
                "xPortGetFreeHeapSize",
                "xPortGetMinimumEverFreeHeapSize",
                "xPortResetHeapMinimumEverFreeHeapSize",
                "pvTaskIncrementMutexHeldCount",
                "uxTaskBasePriorityGet",
                "uxTaskBasePriorityGetFromISR",
                "vTaskDelay",
                "vTaskDelete",
                "vTaskPlaceOnEventListRestricted",
                "vTaskPriorityDisinheritAfterTimeout",
                "xTaskDelayUntil",
                "xTaskGetSchedulerState",
                "xTaskPeriodicDelay",
                "xTaskPriorityDisinherit",
                "xTaskPriorityInherit",
                "vQueueWaitForMessageRestricted",
                "xQueueCreateMutex",
                "xQueueCreateMutexStatic",
                "xQueueGiveMutexRecursive",
                "xQueueTakeMutexRecursive",
            )
            available = (
                "xTaskCreateStatic",
                "xQueueGenericCreateStatic",
                "uxTaskPriorityGet",
                "vTaskSuspend",
                "xTaskGetHandle",
                "xTaskGetTickCount",
                "xInsideInterrupt",
            )
            optional_types = ("HeapRegion_t", "HeapStats_t")
            command = metadata["command"]
            self.assertEqual(command[-2], "-o")
            flags = [
                argument
                for argument in command[:-2]
                if not argument.endswith(".c") and not argument.startswith("-l")
            ]
            probe = directory / "kernel-declarations.c"
            expressions = [
                *(f"&{name}" for name in (*available, *unavailable)),
                *(f"sizeof({name})" for name in optional_types),
            ]
            probe.write_text(
                '#include "FreeRTOS.h"\n#include "task.h"\n#include "queue.h"\n'
                "int main(void)\n{\n"
                + "".join(f"    (void){expression};\n" for expression in expressions)
                + "    return 0;\n}\n",
                encoding="utf-8",
            )
            compiled = os_suites.run_native([*flags, "-fsyntax-only", str(probe)], timeout=30)
            self.assertEqual(compiled.returncode, 0, compiled)

            nm = os_suites.binutils_tool("nm", command[0])
            listed = os_suites.run_native(
                [str(nm), "--defined-only", "--format=posix", str(binary)],
                timeout=30,
            )
            self.assertEqual(listed.returncode, 0, listed)
            defined = {line.split()[0] for line in listed.stdout.splitlines() if line.strip()}
            self.assertFalse(defined.intersection(unavailable))
            print(
                f"kernel_declarations optional={len(unavailable)} optional_types={len(optional_types)} "
                "strict_c99=OK optional_definitions=0",
                flush=True,
            )

    def test_queue_front_pointer_bounds_and_order_mutations(self):
        import os_suites

        candidate = """        if( pxQueue->u.xQueue.pcReadFrom == pxQueue->pcHead )
        {
            pxQueue->u.xQueue.pcReadFrom = ( pxQueue->u.xQueue.pcTail - pxQueue->uxItemSize );
        }
        else
        {
            pxQueue->u.xQueue.pcReadFrom = &pxQueue->u.xQueue.pcReadFrom[-(ptrdiff_t)pxQueue->uxItemSize];
            mtCOVERAGE_TEST_MARKER();
        }"""
        old = """        pxQueue->u.xQueue.pcReadFrom -= pxQueue->uxItemSize;

        if( pxQueue->u.xQueue.pcReadFrom < pxQueue->pcHead )
        {
            pxQueue->u.xQueue.pcReadFrom = ( pxQueue->u.xQueue.pcTail - pxQueue->uxItemSize );
        }
        else
        {
            mtCOVERAGE_TEST_MARKER();
        }"""
        decrement = "pxQueue->u.xQueue.pcReadFrom -= pxQueue->uxItemSize;"
        indexed = "pxQueue->u.xQueue.pcReadFrom = &pxQueue->u.xQueue.pcReadFrom[-(ptrdiff_t)pxQueue->uxItemSize];"
        observed = (
            "pxQueue->u.xQueue.pcReadFrom = Os_QueueTestPrevious("
            "pxQueue->pcHead, pxQueue->u.xQueue.pcReadFrom, pxQueue->uxItemSize);"
        )
        for mutant, code, error in (
            ("control", 0, ""),
            ("old-subtract", 78, "QUEUE_BEFORE_HEAD size=4 offset=0\n"),
            ("no-step", 9, "QUEUE_FRONT_ORDER round=0 front=29 back=29\n"),
            ("wrong-wrap", 9, "QUEUE_FRONT_ORDER round=0 front=17 back=29\n"),
        ):
            with (
                self.subTest(mutant=mutant),
                tempfile.TemporaryDirectory() as temporary,
                os_suites.host_target(),
            ):
                directory = Path(temporary)
                kernel = directory / "kernel"
                shutil.copytree(os_suites.KERNEL, kernel)
                native = os_suites.run_native
                compiled = []

                def observe(
                    command,
                    *,
                    directory=directory,
                    mutant=mutant,
                    native=native,
                    compiled=compiled,
                    **options,
                ):
                    if "-std=c99" in command:
                        queue = directory / "kernel/queue.c"
                        text = queue.read_text(encoding="utf-8")
                        self.assertEqual(text.count(candidate), 1)
                        if mutant == "old-subtract":
                            text = text.replace(candidate, old)
                        step = decrement if mutant == "old-subtract" else indexed
                        self.assertEqual(text.count(step), 1)
                        text = text.replace(step, observed)
                        if mutant == "no-step":
                            text = text.replace(observed, "(void)pxQueue;")
                        elif mutant == "wrong-wrap":
                            wrap = "( pxQueue->u.xQueue.pcTail - pxQueue->uxItemSize )"
                            self.assertEqual(text.count(wrap), 1)
                            text = text.replace(wrap, "pxQueue->pcHead")
                        include = '#include "queue.h"'
                        self.assertEqual(text.count(include), 1)
                        text = text.replace(
                            include,
                            include
                            + "\nextern int8_t *Os_QueueTestPrevious(int8_t *, int8_t *, size_t);",
                        )
                        queue.write_text(text, encoding="utf-8")
                        result = native(command, **options)
                        compiled.append(result.returncode)
                        return result
                    return native(command, **options)

                with (
                    os_suites.native_session(directory, "queue-front-bounds"),
                    patch.object(os_suites, "run_native", side_effect=observe),
                ):
                    binary, _ = os_suites.build(
                        directory,
                        str(ROOT / "tests/fixtures/os_kernel_objects.c"),
                        kernel=kernel,
                        defines=("OS_QUEUE_POINTER_TESTS=1",),
                    )
                    self.assertEqual(compiled, [0])
                    result = os_suites.run_native([str(binary)], timeout=10)
                self.assertEqual(result.returncode, code, result)
                self.assertEqual(result.stderr, error, result)
                self.assertEqual(
                    result.stdout,
                    "static task and queue types; task stack identity; bounded FIFO/front/overwrite/reset observed\n"
                    if code == 0
                    else "",
                    result,
                )
