"""Timing, counter, alarm and schedule-table native OS checks."""

from __future__ import annotations

import os
import re
import shutil
from pathlib import Path

import os_suites


# Verifies: SWS_Os_00002, 00006, 00007, 00009, 00191, 00194, 00227, 00275, 00276, 00277, 00278,
# 00279, 00280, 00281, 00282, 00283, 00284, 00289, 00291, 00293, 00309, 00321, 00324, 00330,
# 00332, 00347, 00348, 00349, 00350, 00351, 00353, 00358, 00401, 00403, 00407, 00408, 00410,
# 00411, 00412, 00414, 00427, 00428, 00442, 00443, 00444, 00453, 00529, 00566, 00669, 00670
def check_sc1_timing(binary: Path) -> list[dict]:
    paired = [("A", 0, 2), ("E", 0, 4), ("A", 0, 7), ("E", 0, 9)]
    cases = {
        "capacity": [("A", 0, 3), ("E", 0, 5), ("B", 1, 2)],
        "eight-tables": [("A", i, 2) for i in range(8)],
        "wrap": [],
        "absolute": [("A", 0, 15), ("E", 0, 1)],
        "absolute-ahead": [("A", 0, 3), ("E", 0, 5)],
        "relative-max": [("A", 0, 15), ("E", 0, 1)],
        "relative-zero": [("A", 0, 1)],
        "same-point": [("E", 0, 1)],
        "repeat": paired + [("A", 0, 1)],
        "link": paired,
        "link-backward": paired,
        "link-zero-final": [("A", 0, 2), ("E", 0, 4), ("A", 0, 4)],
        "replace-next": paired,
        "stop-next": paired[:2],
        "autostart": paired[:2],
        "autostart-mode2": paired[:2],
        "autostart-absolute": [("A", 0, 1), ("E", 0, 3)],
        "counter-chain": [],
        "alarm-autostart-mode2": [],
        "alarm-autostart-absolute": [],
        "action-error": [("E", 0, 4)],
        "rejects": paired,
        "category1": [],
        "category2": [],
    }
    records = []
    for name, expected in cases.items():
        result = os_suites.execute(binary, name)
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        actual = [
            (kind, int(counter), int(value))
            for kind, counter, value in re.findall(
                r"timing_action (\w) counter=(\d+) value=(\d+)", result["stdout"]
            )
        ]
        os_suites.require(actual == expected, result)
        os_suites.require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
        os_suites.require("status=0" in result["stdout"], result)
        os_suites.require(
            ("errors=1 last_error=4" if name == "action-error" else "errors=0 last_error=0")
            in result["stdout"],
            result,
        )
        if name == "rejects":
            os_suites.require("rejects=19" in result["stdout"], result)
        if name == "category1":
            os_suites.require("rejects=5" in result["stdout"], result)
        result["independent_expected_actions"] = expected
        records.append(result)
    for name in [
        "cycle",
        "counter-count",
        "table-count",
        "null-tables",
        "duplicate-id",
        "counter",
        "zero-points",
        "many-points",
        "null-points",
        "duplicate-offset",
        "duration",
        "empty-action",
        "null-action",
        "many-actions",
        "task",
        "event",
        "repeat-final",
        "sync",
        "autostart",
        "mincycle",
        "adjacent-min",
        "adjacent-max",
    ]:
        result = os_suites.execute(binary, "bad-" + name)
        status = 3 if name in {"duplicate-id", "counter", "task", "event"} else 8
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(
            result["stdout"] == f"timing_prepare case=bad-{name} status={status} ready=0", result
        )
        result["independent_expected_status"] = status
        records.append(result)
    return records


# Verifies: SWS_Os_00285, 00286, 00304, 00376, 00377, 00381, 00382, 00383, 00391, 00392, 00399,
# 00460, 00566
def check_time(binary: Path) -> list[dict]:
    records = []
    for case, ticks, work, app, rejected, expected in [
        ("thousand", 1000, 1000, 100, 2, [(1, 1, 1, 1), (2, 2, 2, 1), (3, 3, 3, 1)]),
        ("counter-order", 3, 3, 0, 2, [(1, 1, 1, 1), (2, 2, 2, 1), (3, 3, 3, 1)]),
        (
            "wrap",
            3,
            3,
            0,
            2,
            [
                (65535, 4294967294, 65535, 1),
                (65536, 4294967295, 0, 1),
                (65537, 0, 1, 1),
            ],
        ),
        ("epoch-max", 1, 1, 0, 2, [(18446744073709551615, 1, 65535, 1)]),
        ("inflight", 1, 1, 0, 4, [(1, 1, 1, 1)]),
        ("attention", 1, 1, 0, 4, [(1, 1, 1, 1)]),
        ("tick-mask-all", 1, 1, 0, 2, [(1, 1, 1, 1)]),
        ("tick-mask-os", 1, 1, 0, 2, [(1, 1, 1, 1)]),
        ("tick-owner-all", 1, 1, 0, 2, [(1, 1, 1, 1)]),
        ("tick-owner-os", 1, 1, 0, 2, [(1, 1, 1, 1)]),
    ]:
        result = os_suites.execute(binary, case)
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(
            f"time ticks={ticks} work={work} app={app} rejects={rejected} error=0"
            in result["stdout"],
            result,
        )
        os_suites.require("trace=ISREMZ " in result["stdout"], result)
        os_suites.require("context rejected=7" in result["stdout"], result)
        if case in ["tick-mask-all", "tick-mask-os", "tick-owner-all", "tick-owner-os"]:
            os_suites.require(
                "tick_masked observed=1 kernel=0 pending=1" in result["stdout"], result
            )
        if case in ["tick-owner-all", "tick-owner-os"]:
            os_suites.require(
                "dispatch_release phase=0 waiting_commit=1" in result["stdout"], result
            )
        actual = [
            tuple(map(int, row))
            for row in re.findall(
                r"TICK epoch=(\d+) kernel=(\d+) counter=(\d+) actions=(\d+)",
                result["stdout"],
            )
        ]
        os_suites.require(actual == expected, result)
        records.append(result)
    for case, trace, entries, callbacks, errors, last, rejected, counter in [
        ("relative-wrap", "ISREHrMZ", 1, 0, 0, 0, 3, 1),
        ("absolute-cycle", "ISRErMZ", 0, 0, 0, 0, 2, 6),
        ("absolute-current", "ISREBrMZ", 0, 1, 0, 0, 0, 14),
        ("absolute-wide", "ISRErMZ", 0, 0, 0, 0, 0, 0),
        ("action-error", "ISRErMZ", 0, 0, 1, 4, 0, 1),
        ("callback", "ISREBBBrMZ", 0, 3, 0, 0, 0, 7),
        ("counter-errors", "ISRErMZ", 0, 0, 0, 0, 15, 0),
        ("category1-time", "ISREJrMZ", 0, 0, 0, 0, 8, 0),
        ("category2-time", "ISREJrMZ", 0, 0, 0, 0, 1, 1),
    ]:
        result = os_suites.execute(binary, case)
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(f"trace={trace} " in result["stdout"], result)
        os_suites.require("time ticks=0 work=0 app=0 rejects=0 error=0" in result["stdout"], result)
        os_suites.require("context rejected=7" in result["stdout"], result)
        os_suites.require(
            f"alarm entries={entries} callbacks={callbacks} errors={errors} last={last} rejected={rejected} counter={counter}"
            in result["stdout"],
            result,
        )
        records.append(result)
    for case, status in [
        ("config-counter-null", 8),
        ("config-counter-capacity", 8),
        ("config-counter-duplicate", 3),
        ("config-counter-maximum", 8),
        ("config-counter-base", 8),
        ("config-counter-cycle", 8),
        ("config-system-missing", 3),
        ("config-system-hardware", 8),
        ("config-alarm-null", 8),
        ("config-alarm-capacity", 8),
        ("config-alarm-duplicate", 3),
        ("config-alarm-counter", 3),
        ("config-alarm-action", 8),
        ("config-alarm-task", 8),
        ("config-alarm-basic", 8),
        ("config-alarm-callback", 8),
        ("config-alarm-cycle", 8),
        ("config-owner-basic", 8),
        ("config-owner-inactive", 8),
        ("config-wake", 8),
        ("config-tick-category1", 8),
    ]:
        result = os_suites.execute(binary, case)
        os_suites.require(result["exit"] == 0 and result["stdout"] == f"prepare={status}", result)
        records.append(result)
    for case, work in [("reset-failure", 0), ("signal-failure", 1)]:
        result = os_suites.execute(binary, case)
        os_suites.require(result["exit"] == 7 and "trace=ISREZ " in result["stdout"], result)
        os_suites.require(f"time ticks=0 work={work} app=0 " in result["stdout"], result)
        os_suites.require("time_signal_failed=1" in result["stdout"], result)
        records.append(result)
    for case, trace in [
        ("replace-tick-startup", "ISZ"),
        ("replace-tick-running", "ISREZ"),
    ]:
        result = os_suites.execute(binary, case)
        os_suites.require(result["exit"] == 1 and f"trace={trace} " in result["stdout"], result)
        os_suites.require("time ticks=0 work=0 app=0 " in result["stdout"], result)
        records.append(result)
    result = os_suites.execute(binary, "close-before-pending")
    os_suites.require(result["exit"] == 7 and "trace=ISREZ " in result["stdout"], result)
    os_suites.require("time ticks=0 work=0 app=0 rejects=1 error=7" in result["stdout"], result)
    os_suites.require("time_signal_failed=0" in result["stdout"], result)
    records.append(result)
    # The owner's WaitEvent passed its entry guard; the OS stops it, not an error.
    result = os_suites.execute(binary, "close-in-service")
    os_suites.require(result["exit"] == 7 and "trace=ISREZ " in result["stdout"], result)
    os_suites.require("time ticks=0 work=0 app=0 rejects=0 error=7" in result["stdout"], result)
    records.append(result)
    result = os_suites.execute(binary, "thousand", failure=1)
    os_suites.require(result["exit"] == 7 and "trace=IZ " in result["stdout"], result)
    os_suites.require("threads=0 events=0 mutexes=0 resource_calls=1 " in result["stdout"], result)
    os_suites.require("time ticks=0 work=0 app=0 " in result["stdout"], result)
    records.append(result)
    return records


def check_counter_service(directory: Path, project: Path, counter: str) -> None:
    target = directory / "target"
    shutil.copytree(os_suites.TARGET, target)
    shutil.copytree(project / "os/include", target / "include", dirs_exist_ok=True)
    for name in (
        "Os_Cfg.h",
        "Os_Counter.h",
        "Os_MemMap.h",
        "Rte_Os_Type.h",
        "Rte_Os.h",
        "Rte_MemMap.h",
    ):
        shutil.copyfile(project / "generated/include" / name, target / "include" / name)
    source = directory / "Rte_OsService.c"
    original = (project / "generated/src/Rte_OsService.c").read_text(encoding="utf-8")
    source.write_text(original, encoding="utf-8")
    header = target / "include/Rte_Os.h"
    original_header = header.read_text(encoding="utf-8")
    defines = (
        f"SERVICE_GET=OsService_{counter}_GetCounterValue",
        f"SERVICE_ELAPSED=OsService_{counter}_GetElapsedValue",
    )
    # OS and FreeRTOS TUs do not include Rte_Os.h; compile them once and link
    # against each behavioral variant of counter_service.c + Rte_OsService.c.
    runtime_objects = os_suites.compile_runtime_objects(
        directory / "runtime-objects",
        "counter_service.c",
        defines,
        target,
    )
    for name, text, client, exit_code in [
        ("actual", original, original_header, 0),
        (
            "wrong-binding",
            original,
            original_header.replace(f"OS_COUNTER_ID_{counter},", "UINT32_MAX,"),
            7,
        ),
        (
            "wrong-units",
            original.replace(
                "return GetCounterValue(CounterID, Value);",
                "StatusType result = GetCounterValue(CounterID, Value);\n"
                "    if (result == E_OK) { *Value *= UINT64_C(1000); }\n    return result;",
            ),
            original_header,
            7,
        ),
    ]:
        if name != "actual":
            os_suites.require(
                text != original or client != original_header, "service mutation did not apply"
            )
        source.write_text(text, encoding="utf-8")
        header.write_text(client, encoding="utf-8")
        stage = directory / name
        stage.mkdir()
        print(f"counter_service counter={counter} stage={name} build", flush=True)
        binary, _ = os_suites.build(
            stage,
            "counter_service.c",
            defines,
            target,
            (source,),
            runtime_objects=runtime_objects,
        )
        print(f"counter_service counter={counter} stage={name} run", flush=True)
        result = os_suites.execute(binary, name)
        os_suites.require(result["exit"] == exit_code and not result["stderr"], result)
        if name == "actual":
            os_suites.require(
                "counter_service ticks=0 wrap=2 errors=7 reason=0" in result["stdout"], result
            )
        print(f"counter_service counter={counter} stage={name} complete", flush=True)
    source.write_text(original, encoding="utf-8")
    header.write_text(original_header, encoding="utf-8")
    # These rejection paths fail while compiling their own TU, before any link.
    # Normal and both behavioral variants above still build and run the kernel.
    signature_command = [
        os_suites.compiler(),
        "-std=c99",
        "-Wall",
        "-Wextra",
        "-Werror",
        *os_suites.sanitizer_flags(),
        "-fsyntax-only",
        "-I",
        str(target / "include"),
        "-I",
        str(target / "src"),
        "-I",
        str(target / "src/host/common"),
        *(
            [
                "-I",
                str(
                    target
                    / (
                        "src/host/linux"
                        if os_suites._TARGET_ID.get() == "linux-x64-controlled-v1"
                        else "src/host/windows"
                    )
                ),
            ]
        ),
        "-I",
        str(os_suites.ROOT / "runtime/common/include"),
        "-I",
        str(os_suites.ROOT / "runtime/host/include"),
        str(source),
    ]
    client = directory / "counter_client.c"
    client.write_text(
        '#include "Rte_Os.h"\n'
        "StatusType CounterClient(TimeInMicrosecondsType *value)\n{\n"
        "    return Rte_Call_OsService_GetCounterValue(value);\n}\n",
        encoding="utf-8",
    )
    client_command = [*signature_command[:-1], str(client)]
    print(f"counter_service counter={counter} stage=client-positive compile", flush=True)
    os_suites.run_native(client_command, check=True)
    disconnected = re.sub(
        r"\bRte_Call_OsService_GetCounterValue\b", "Disconnected_GetCounterValue", original_header
    )
    os_suites.require(disconnected != original_header, "service client mutation did not apply")
    header.write_text(disconnected, encoding="utf-8")
    print(f"counter_service counter={counter} stage=disconnected compile", flush=True)
    rejected = os_suites.run_native(client_command)
    # Clang reports "call to undeclared function" with the C99 diagnostic ID.
    coverage = os.environ.get("AUTOSAR_C_COVERAGE") == "1"
    missing = "-Wimplicit-function-declaration" if coverage else "implicit declaration"
    os_suites.require(
        rejected.returncode != 0
        and missing in rejected.stderr
        and "Rte_Call_OsService_GetCounterValue" in rejected.stderr
        and "counter_client.c:4:" in rejected.stderr,
        rejected,
    )
    header.write_text(original_header, encoding="utf-8")
    print(f"counter_service counter={counter} stage=signature-positive compile", flush=True)
    os_suites.run_native(signature_command, check=True)
    source.write_text(
        original.replace("TimeInMicrosecondsType *Value", "uint32_t *Value"), encoding="utf-8"
    )
    print(f"counter_service counter={counter} stage=signature-negative compile", flush=True)
    signature = os_suites.run_native(signature_command)
    # Both GCC and Clang point directly at the conflicting definition line.
    function = f"OsService_{counter}_GetCounterValue"
    location = original.count("\n", 0, original.index(function)) + 1
    os_suites.require(
        signature.returncode != 0
        and "conflicting types" in signature.stderr
        and function in signature.stderr
        and f"Rte_OsService.c:{location}:" in signature.stderr,
        signature,
    )
    print(f"counter_service counter={counter} stage=complete", flush=True)


# Task, ISR, alarm callback and hook declarations sit inside OS_START/STOP_SEC_CODE.
# Verifies: SWS_Os_00815
