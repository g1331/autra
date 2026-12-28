"""ARTI, hooks, capacity, public ABI, memory mapping and port restart native OS checks."""

from __future__ import annotations

import os
import re
import shutil
from pathlib import Path

import os_suites
from autosar_tooling.process.owner import OwnershipError


def check_arti_rejection(binary: Path, scenario: str, function_name: str, selector: int) -> dict:
    result = os_suites.execute(binary, scenario)
    marker = f"arti_reject function={function_name} selector={selector}\n"
    os_suites.require(
        result["exit"] == -6
        and not result["stdout"]
        and result["stderr"].startswith(marker)
        and function_name in result["stderr"][len(marker) :]
        and "Assertion `0' failed." in result["stderr"],
        result,
    )
    return result


# Verifies: SWS_Os_00843
def check_arti(binary: Path) -> list[dict]:
    scenarios = [
        "transitions",
        "internal",
        "unconfigured",
        "self-chain",
        "queued",
        "shutdown",
        "noop-yield",
        "wait-satisfied",
        "buffer",
    ]
    observations = []
    for scenario in scenarios:
        result = os_suites.execute(binary, scenario)
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        expected = (
            "arti buffer=4096 dropped=3 once=1 version=1 error=2 saturated=1"
            if scenario == "buffer"
            else f"arti scenario={scenario} transitions="
        )
        os_suites.require(expected in result["stdout"], result)
        observations.append(result)
    if os_suites._TARGET_ID.get() == "linux-x64-controlled-v1":
        for scenario, name, selector in [
            ("reject-task", "Os_ArtiTask", 99),
            ("reject-service", "Os_ArtiService", 255),
        ]:
            observations.append(check_arti_rejection(binary, scenario, name, selector))
    return observations


def verify_arti_elf(binary: Path) -> None:
    header = os_suites.run_native(
        [str(os_suites.binutils_tool("objdump")), "-f", str(binary)],
        check=True,
    ).stdout
    os_suites.require(
        "file format elf64-x86-64" in header and "architecture: i386:x86-64" in header, header
    )
    symbols = os_suites.run_native(
        [str(os_suites.binutils_tool("nm")), "--print-size", str(binary)],
        check=True,
    ).stdout
    sizes = {
        columns[3]: int(columns[1], 16)
        for line in symbols.splitlines()
        if len(columns := line.split()) == 4
    }
    os_suites.require(
        all(
            sizes.get(name) == 4
            for name in (
                "Arti_EventCount",
                "Arti_EventsDropped",
                "Arti_DevelopmentError",
            )
        ),
        sizes,
    )
    os_suites.require(
        sizes.get("Os_ArtiNativeContextSize") == 8 and sizes.get("Os_ArtiTaskContexts") == 16 * 8,
        sizes,
    )


def build_stack_exit(directory: Path, target: Path) -> Path:
    """Build the overflow harness beside a DLL whose detach needs more than the VEH stack."""
    fixture = os_suites.ROOT / "tests/fixtures/windows_stack_exit.c"
    binary, _ = os_suites.build(directory, str(fixture), ("OS_STACK_TESTS",), target=target)
    os_suites.run_native(
        [
            os_suites.compiler(),
            "-std=c99",
            "-O1",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-shared",
            "-DSTACK_EXIT_DLL",
            str(fixture),
            "-o",
            str(directory / "stack-exit.dll"),
        ],
        check=True,
    )
    return binary


def check_stack_exit(directory: Path) -> None:
    """Fatal exit after both controllers overflow must skip DLL detach (Issue #463)."""
    if os_suites._TARGET_ID.get() == "linux-x64-controlled-v1":
        return
    directory.mkdir(parents=True, exist_ok=True)
    fixed_dir = directory / "fixed"
    fixed_dir.mkdir()
    fixed = build_stack_exit(fixed_dir, os_suites.TARGET)
    healthy = os_suites.execute(fixed, "healthy-detach")
    os_suites.require(healthy["exit"] == 13, healthy)
    os_suites.require(
        "STACK_EXIT_DETACH_BEGIN" in healthy["stderr"]
        and "STACK_EXIT_DETACH_END" in healthy["stderr"],
        healthy,
    )
    result = os_suites.execute(fixed, "double-control-output")
    os_suites.require(result["exit"] == 13, result)
    os_suites.require(
        "FATAL state=Failed reason=13 controllers_exhausted=1" in result["stderr"], result
    )
    os_suites.require(
        "FAULT role=C exception=C00000FD captured=1 record_complete=1" in result["stderr"], result
    )
    os_suites.require("STACK_EXIT_DETACH" not in result["stderr"], result)
    # Reverting to ExitProcess runs DLL detach on the exhausted stack and must fail the check.
    old_target = directory / "old-target"
    shutil.copytree(os_suites.TARGET, old_target)
    source = old_target / "src/host/windows/Os_Stack.c"
    text = source.read_text(encoding="utf-8")
    terminate = "(void)TerminateProcess(GetCurrentProcess(), E_OS_STACKFAULT);"
    os_suites.require(text.count(terminate) == 2, "stack fatal terminate calls")
    source.write_bytes(text.replace(terminate, "ExitProcess(E_OS_STACKFAULT);").encode("utf-8"))
    old_dir = directory / "old"
    old_dir.mkdir()
    old = build_stack_exit(old_dir, old_target)
    try:
        mutant = os_suites.run_native(
            [str(old), "double-control-output"], timeout=10, capture_output=True, text=True
        )
    except OwnershipError as error:
        # A hang in the exhausted-stack exit path also shows the old behavior fails.
        os_suites.require("status=timeout" in str(error), str(error))
    else:
        status = mutant.returncode & 0xFFFFFFFF
        os_suites.require(
            status != 13
            and "STACK_EXIT_DETACH_BEGIN" in mutant.stderr
            and "STACK_EXIT_DETACH_END" not in mutant.stderr,
            {"scenario": "old-exit-process", "exit": status, "stderr": mutant.stderr},
        )


def check_arti_native(directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    task_dir = directory / "tasks"
    task_dir.mkdir()
    binary, _ = os_suites.build(task_dir, "arti.c", ("OS_ARTI_TESTS",))
    if os_suites._TARGET_ID.get() == "linux-x64-controlled-v1":
        verify_arti_elf(binary)
    else:
        control_context = os_suites.execute(binary, "control-context")
        os_suites.require(
            control_context["exit"] == 0 and not control_context["stderr"], control_context
        )
        old_target = directory / "whole-context-target"
        shutil.copytree(os_suites.TARGET, old_target)
        source = old_target / "src/host/windows/Os_Stack.c"
        text = source.read_text(encoding="utf-8")
        start = text.index("saved_contexts[i] = (CONTEXT){")
        end = text.index("};", start) + len("};")
        source.write_bytes(
            (text[:start] + "saved_contexts[i] = *context;" + text[end:]).encode("utf-8")
        )
        old_build = directory / "whole-context-build"
        old_build.mkdir()
        old_binary, _ = os_suites.build(old_build, "arti.c", ("OS_ARTI_TESTS",), target=old_target)
        whole_context = os_suites.execute(old_binary, "control-context")
        os_suites.require(
            whole_context["exit"] == 7
            and "arti context published unrequested fields" in whole_context["stderr"],
            whole_context,
        )
    observations = check_arti(binary)
    nested_dir = directory / "nested"
    nested_dir.mkdir()
    nested, _ = os_suites.build(nested_dir, "arti_nested.c", ("OS_ARTI_TESTS",))
    nested_observations = os_suites.check_nested_interrupts(nested)
    for result in nested_observations:
        if not result["scenario"].startswith("reject-"):
            os_suites.require(
                f"arti_nested scenario={result['scenario']} balanced=" in result["stdout"], result
            )
            os_suites.require("nested_entry " not in result["stderr"], result)
    for name, source, old, new, compile_failure in [
        ("missing-start", "Os_Arti.c", "0u, OsTask_Start,", "0u, OsTask_Activate,", False),
        (
            "wrong-signature",
            "Arti.c",
            "uint32_t    event_parameter)\n",
            "uint16_t    event_parameter)\n",
            True,
        ),
        ("foreign-stack-slot", "Os_Stack.h", "return OS_NATIVE_STACKS;", "return 0u;", False),
        (
            "wrong-stack-slot",
            "Os_Stack.h",
            "return index;",
            "return (index + 1u) % OS_NATIVE_STACKS;",
            False,
        ),
    ]:
        faulty = directory / name
        faulty.mkdir()
        target = faulty / "target"
        shutil.copytree(os_suites.TARGET, target)
        file = target / "src" / source
        text = file.read_text(encoding="utf-8")
        os_suites.require(old in text, name)
        file.write_bytes(text.replace(old, new, 1).encode("utf-8"))
        build_dir = faulty / "build"
        build_dir.mkdir()
        try:
            damaged, _ = os_suites.build(build_dir, "arti.c", ("OS_ARTI_TESTS",), target=target)
        except RuntimeError as error:
            os_suites.require(compile_failure and "conflicting types" in str(error), str(error))
        else:
            os_suites.require(not compile_failure, name)
            result = os_suites.execute(damaged, "transitions")
            os_suites.require(
                result["exit"] == 7 and "arti scenario=" not in result["stdout"], result
            )
    # Corrupt only the stopped-actor fixture's retained observations, not runtime timing.
    for name, mutation, invariant, observation in [
        (
            "unpublished",
            "Arti_Events[0].published = 0L;",
            "event->published == 1L",
            "arti_record index=0 published=0\n",
        ),
        (
            "nesting",
            (
                'if (strcmp(event->event, "OsCat2Isr_Stop") == 0) { '
                "Arti_Events[i].event_parameter = 20u; }"
            ),
            "stack[--used] == id",
            "event=OsCat2Isr_Stop instance_parameter=0 event_parameter=20",
        ),
        (
            "status",
            (
                'if (strcmp(event->event, "OsServiceCall_GetISRID_Return") == 0) { '
                "Arti_Events[i].status_valid = 0u; }"
            ),
            "event->status_valid == 1u",
            "status_valid=0 service_status=0",
        ),
        (
            "drops",
            "Arti_EventsDropped = 1L;",
            "hook_errors == errors && Arti_EventsDropped == 0L",
            "dropped=1",
        ),
    ]:
        faulty = directory / ("nested-" + name)
        faulty.mkdir()
        target = faulty / "target"
        shutil.copytree(os_suites.TARGET, target)
        fixture = target / "tests/arti_nested.c"
        text = fixture.read_text(encoding="utf-8")
        anchor = "        const Arti_EventType *event = &Arti_Events[i];"
        os_suites.require(text.count(anchor) == 1, name)
        fixture.write_bytes(
            text.replace(anchor, anchor + "\n        " + mutation, 1).encode("utf-8")
        )
        build_dir = faulty / "build"
        build_dir.mkdir()
        damaged, _ = os_suites.build(build_dir, "arti_nested.c", ("OS_ARTI_TESTS",), target=target)
        result = os_suites.execute(damaged, "nested")
        os_suites.require(result["exit"] == 7, result)
        os_suites.require(
            re.search(r"arti_nested\.c:\d+ invariant=", result["stderr"]) is not None, result
        )
        for expected in (
            invariant,
            observation,
            "arti_snapshot scenario=nested cursor=",
            "nested_snapshot children=1 grandchildren=1 helpers=1 errors=0 depth=0",
            "maximum=3 trace=APCGcpHB",
            "arti_record index=0 published=",
        ):
            os_suites.require(expected in result["stderr"], result)
        if name == "unpublished":
            os_suites.require(
                "arti_record index=0 published=0 context=" not in result["stderr"], result
            )
    for defect in ("thread", "stack-pointer"):
        faulty = directory / ("nested-fixture-" + defect)
        faulty.mkdir()
        target = faulty / "target"
        shutil.copytree(os_suites.TARGET, target)
        fixture = target / "tests/nested_interrupts.c"
        text = fixture.read_text(encoding="utf-8")
        original = "check(isr_thread == GetCurrentThreadId() && address < stack_marks[depth - 1u]);"
        replacement = (
            "check(isr_thread != GetCurrentThreadId() && address < stack_marks[depth - 1u]);"
        )
        if defect == "thread":
            os_suites.require(text.count(original) == 1, "nested fixture assertion")
            text = text.replace(original, replacement, 1)
        else:
            anchor = "OS_HOST_STACK_POINTER(marker);"
            os_suites.require(text.count(anchor) == 4, "native ISR stack observations")
            text = text.replace(anchor, "marker = 1u;")
        fixture.write_bytes(text.encode("utf-8"))
        build_dir = faulty / "build"
        build_dir.mkdir()
        damaged, _ = os_suites.build(build_dir, "arti_nested.c", ("OS_ARTI_TESTS",), target=target)
        result = os_suites.execute(damaged, "nested")
        os_suites.require(result["exit"] == 7, result)
        invariant = "isr_thread !=" if defect == "thread" else "isr_thread =="
        os_suites.require(
            re.search(r"nested_interrupts\.c:\d+ invariant=" + invariant, result["stderr"])
            is not None,
            result,
        )
        os_suites.require("address < stack_marks[depth - 1u]" in result["stderr"], result)
        entry = re.search(
            r"nested_entry thread=(\d+) owner_thread=(\d+) depth=(\d+) "
            r"native_sp=0x([0-9a-f]+) outer_sp=0x([0-9a-f]+)\n",
            result["stderr"],
        )
        os_suites.require(entry is not None, result)
        os_suites.require(int(entry[1]) != 0 and entry[1] == entry[2] and entry[3] == "1", result)
        native_sp, outer_sp = (int(entry[index], 16) for index in (4, 5))
        if defect == "thread":
            os_suites.require(0 < native_sp < outer_sp, result)
        else:
            os_suites.require(native_sp == outer_sp == 1, result)
        for expected in (
            "reason=7",
            "used=2 starts=2 returns=0 queries=0 hook_errors=0",
            "nested_snapshot children=0 grandchildren=0 helpers=0 errors=0 depth=1",
            "maximum=1 trace=AP",
            "arti_stack index=1 isr=6",
        ):
            os_suites.require(expected in result["stderr"], result)
    print("ARTI nested diagnostics PASS: four recorder faults and two fixture faults identified")
    print(
        f"ARTI native PASS: {len(observations)} task/tool and {len(nested_observations)} nested/rejection vectors; one signature conflict and three compiled behavior faults rejected"
    )


# Verifies: SWS_Os_00071
def check_task_hooks(binary: Path) -> list[dict]:
    transitions = "p0Aq0p1Hq1p0Bq0p2Lq2p0Cq0p1Jq1p2Mq2p0D"
    expected_traces = {
        "transitions": transitions,
        "internal": transitions,
        "unconfigured": "AHBLCJMD",
        "self-chain": "p0Xq0p0Yq0p2Z",
        "queued": "p0Xq0p0Yq0p2Z",
        "shutdown": "p0F",
        "noop-yield": "p0F",
        "wait-satisfied": "p0F",
    }
    observations = []
    for scenario, trace in expected_traces.items():
        result = os_suites.execute(binary, scenario)
        expected = (
            f"task_hooks scenario={scenario} "
            f"configured={int(scenario != 'unconfigured')} trace={trace} reason=0"
        )
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(expected in result["stdout"], result)
        os_suites.require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
        result["independent_expected_task_transition_trace"] = trace
        observations.append(result)
    for scenario, context in [("assert-pre", "p"), ("assert-post", "q")]:
        result = os_suites.execute(binary, scenario)
        os_suites.require(result["exit"] == 7, result)
        os_suites.require(result["stderr"] == f"hook_assertion context={context}", result)
        os_suites.require("task_hooks scenario=" not in result["stdout"], result)
        observations.append(result)
    return observations


def check_error_hooks(
    binary: Path, service_access: int = 1, parameter_access: int = 1
) -> list[dict]:
    statuses = [
        3,
        6,
        3,
        10,
        3,
        3,
        5,
        6,
        6,
        1,
        3,
        3,
        3,
        3,
        10,
        3,
        5,
        8,
        8,
        5,
        8,
        8,
        5,
        5,
        3,
        8,
        3,
        4,
    ]
    services = [
        130,
        131,
        132,
        128,
        129,
        133,
        134,
        135,
        136,
        137,
        138,
        139,
        15,
        16,
        17,
        140,
        141,
        142,
        143,
        144,
        7,
        8,
        9,
        10,
        14,
        17,
        15,
        130,
    ]
    observations = []
    for scenario in ["configured", "unconfigured"]:
        result = os_suites.execute(binary, scenario)
        configured = scenario == "configured"
        expected = (
            [
                (
                    i,
                    status,
                    services[i] if service_access else 0,
                    1 if i == 9 else 0,
                    parameter_access,
                    "T",
                )
                for i, status in enumerate(statuses)
            ]
            if configured
            else []
        )
        if configured:
            expected[0:0] = [(28, 2, 130 if service_access else 0, 255, parameter_access, "B")] * 2
            expected.append((0, 3, 130 if service_access else 0, 0, parameter_access, "S"))
        actual = [
            tuple(map(int, values[:5])) + (values[5],)
            for values in re.findall(
                r"error vector=(\d+) status=(\d+) service=(\d+) caller=(\d+) parameters=(\d+) actor=([TSB])",
                result["stdout"],
            )
        ]
        header = (
            f"errors calls={len(expected)} service_access={service_access} "
            f"parameter_access={parameter_access} configured={int(configured)} reason=0"
        )
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(header in result["stdout"] and actual == expected, result)
        os_suites.require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
        result["independent_expected_errors"] = expected
        result["configuration_switches"] = [service_access, parameter_access]
        observations.append(result)
    return observations


# Verifies: SWS_Os_00241
def check_capacity(binary: Path) -> list[dict]:
    # Figure 3-3 minima are independent of the producer's configuration arrays.
    cases = {
        "bcc1": (8, 1, False, False, False),
        "bcc2": (8, 8, False, False, False),
        "ecc1": (16, 8, True, False, False),
        "ecc2": (16, 8, True, False, False),
        "bcc1-nonpreemptive": (8, 1, False, False, True),
        "bcc2-nonpreemptive": (8, 8, False, False, True),
        "ecc1-nonpreemptive": (16, 8, True, False, True),
        "ecc2-nonpreemptive": (16, 8, True, False, True),
        "bcc2-multiplicity": (8, 8, False, True, False),
        "ecc2-multiplicity": (16, 8, True, True, False),
        "ecc1-mode2": (16, 8, True, False, False),
    }
    observations = []
    for name, (count, resources, extended, multiple, nonpreemptive) in cases.items():
        result = os_suites.execute(binary, name)
        priority_count = count - int(multiple)
        header = (
            f"capacity case={name} tasks={count} active={count} "
            f"priorities={priority_count} resources={resources} internal=2 "
            f"alarms=1 modes=1 queued={3 if multiple else 0} reason=0"
        )
        expected = []
        order = (
            list(range(count - 2, 1, -1)) + [1, count - 1, 0]
            if multiple
            else list(range(count - 1, -1, -1))
        )
        order += [1]
        if multiple:
            order += [1, 1, 1, count - 1]
        entries = [0] * count
        for position, task in enumerate(order):
            entries[task] += 1
            basic = not extended or (multiple and task in [1, count - 1])
            priority = 2 if multiple and task == count - 1 else task + 1
            if nonpreemptive and task == 2:
                priority = count
            expected.append(
                (
                    task,
                    entries[task],
                    0,
                    priority,
                    int(task < 2 or (nonpreemptive and task == 2)),
                    0 if basic else 255,
                    0,
                    0 if position < count else 1,
                )
            )
        actual = [
            tuple(map(int, row))
            for row in re.findall(
                r"task id=(\d+) entry=(\d+) state=(\d+) priority=(\d+) internal=(\d+) events_seen=(\d+) events_final=(\d+) counter=(\d+)",
                result["stdout"],
            )
        ]
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(header in result["stdout"] and actual == expected, result)
        os_suites.require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
        result["independent_expected_tasks"] = expected
        result["independent_expected_capacity"] = header
        observations.append(result)
    for name in [
        "bad-manual-owner",
        "bad-manual-hardware",
        "bad-task-capacity",
        "bad-resource-capacity",
        "bad-internal-capacity",
        "bad-alarm-capacity",
        "bad-priority",
    ]:
        result = os_suites.execute(binary, name)
        expected = f"capacity rejection={name} reason=8 ready=0"
        os_suites.require(
            result["exit"] == 8 and result["stdout"] == expected and not result["stderr"], result
        )
        result["independent_expected"] = expected
        observations.append(result)
    return observations


# Verifies: SWS_Os_00782, 00786, 00789, 00790, 00793, 00794
def check_public_types(directory: Path) -> None:
    # Verifies[Os]: SWS_BSW_00120. Independent C99 widths; 256/UINT32_MAX refusal vectors run in lifecycle.
    linux = os_suites._TARGET_ID.get() == "linux-x64-controlled-v1"
    binary = directory / ("public_types" if linux else "public_types.exe")
    command = [
        os_suites.compiler(),
        "-std=c99",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-pedantic",
        *(["-pthread"] if linux else []),
        "-I" + str(os_suites.TARGET / "include"),
        str(os_suites.TARGET / "tests/public_types.c"),
        "-I" + str(os_suites.ROOT / "runtime/common/include"),
        "-I" + str(os_suites.ROOT / "runtime/mcal/Can/include"),
        "-I" + str(os_suites.ROOT / "runtime/host/include"),
        "-o",
        str(binary),
    ]
    expected = "public_types sc1_range_and_pointer_contracts=pass\n"
    for name, extra in [
        ("header-only", []),
        ("host-before", ["-DOS_PUBLIC_TYPES_HOST_BEFORE"]),
        ("host-after", ["-DOS_PUBLIC_TYPES_HOST_AFTER"]),
        ("rte-before-os", ["-DOS_PUBLIC_RTE_BEFORE"]),
        ("rte-host-before", ["-DOS_PUBLIC_RTE_BEFORE", "-DOS_PUBLIC_TYPES_HOST_BEFORE"]),
        ("rte-host-after", ["-DOS_PUBLIC_RTE_BEFORE", "-DOS_PUBLIC_TYPES_HOST_AFTER"]),
    ]:
        actual_command = (
            command
            + [
                "-I" + str(os_suites.TARGET / "src"),
                "-I" + str(os_suites.TARGET / "src/host/common"),
            ]
            + (["-I" + str(os_suites.TARGET / ("src/host/linux" if linux else "src/host/windows"))])
            + extra
        )
        os_suites.run_native(actual_command, capture_output=True, text=True, check=True)
        result = os_suites.run_native([str(binary)], capture_output=True, text=True, timeout=5)
        os_suites.require(
            result.returncode == 0 and result.stdout == expected and not result.stderr,
            {"exit": result.returncode, "stdout": result.stdout, "stderr": result.stderr},
        )

    unsupported = (
        "ApplicationType",
        "ApplicationStateType",
        "ApplicationStateRefType",
        "TrustedFunctionIndexType",
        "TrustedFunctionParameterRefType",
        "AccessType",
        "ObjectAccessType",
        "ObjectTypeType",
        "MemoryStartAddressType",
        "MemorySizeType",
        "ProtectionReturnType",
        "RestartType",
        "SpinlockIdType",
        "TryToGetSpinlockType",
        "AreaIdType",
    )
    source = directory / "unsupported-sc1-type.c"
    flags = [
        argument
        for argument in command[:-2]
        if argument != str(os_suites.TARGET / "tests/public_types.c")
    ]
    flags += [
        "-I" + str(os_suites.TARGET / "src"),
        "-I" + str(os_suites.TARGET / "src/host/common"),
    ] + (["-I" + str(os_suites.TARGET / ("src/host/linux" if linux else "src/host/windows"))])
    for name, value in (("DONOTCARE", "255u"), ("TotalNumberOfCores", "1u")):
        source.write_text('#include "Os.h"\nuint32 unsupported = ' + name + ";\n", encoding="utf-8")
        result = os_suites.run_native(
            [*flags, "-fsyntax-only", str(source)], capture_output=True, text=True
        )
        errors = [line for line in result.stderr.splitlines() if "error:" in line]
        os_suites.require(
            result.returncode != 0
            and len(errors) == 1
            and "undeclared" in errors[0]
            and name in errors[0]
            and str(source) + ":2:" in errors[0],
            {
                "macro": name,
                "exit": result.returncode,
                "stdout": result.stdout,
                "stderr": result.stderr,
            },
        )
        restored = os_suites.run_native(
            [*flags, "-D" + name + "=" + value, "-fsyntax-only", str(source)],
            capture_output=True,
            text=True,
        )
        os_suites.require(restored.returncode == 0, {"macro": name, "stderr": restored.stderr})

    for name in unsupported:
        source.write_text('#include "Os.h"\n' + name + " *unsupported;\n", encoding="utf-8")
        result = os_suites.run_native(
            [*flags, "-fsyntax-only", str(source)], capture_output=True, text=True
        )
        errors = [line for line in result.stderr.splitlines() if "error:" in line]
        os_suites.require(
            result.returncode != 0
            and len(errors) == 1
            and "unknown type name" in errors[0]
            and name in errors[0]
            and str(source) + ":2:" in errors[0],
            {
                "type": name,
                "exit": result.returncode,
                "stdout": result.stdout,
                "stderr": result.stderr,
            },
        )


# Verifies: SWS_Os_91025
def check_public_compatibility(directory: Path) -> None:
    linux = os_suites._TARGET_ID.get() == "linux-x64-controlled-v1"
    binary = directory / ("public_compatibility" if linux else "public_compatibility.exe")
    cc = os_suites.compiler()
    nm = os_suites.binutils_tool("nm", cc)
    # An explicit BFD target keeps nm from loading the host's LTO plugins (Ubuntu's
    # LLVMgold pulls in libLLVM), whose cold first load can outlast the 5 s deadline.
    nm_target = "--target=" + ("elf64-x86-64" if linux else "pe-x86-64")
    command = [
        cc,
        "-std=c99",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-pedantic",
        *(["-pthread"] if linux else []),
        "-I" + str(os_suites.TARGET / "include"),
        "-I" + str(os_suites.TARGET / "src"),
        "-I",
        str(os_suites.TARGET / "src/host/common"),
        *(["-I" + str(os_suites.TARGET / ("src/host/linux" if linux else "src/host/windows"))]),
        "-I" + str(os_suites.ROOT / "runtime/common/include"),
        "-I" + str(os_suites.ROOT / "runtime/mcal/Can/include"),
        "-I" + str(os_suites.ROOT / "runtime/host/include"),
        str(os_suites.TARGET / "tests/public_compatibility.c"),
        "-o",
        str(binary),
    ]
    expected = "public_compatibility declarations=16 evaluations=0 error_codes=23 unique=pass\n"
    for name, extra in [
        ("header-only", []),
        ("host-before", ["-DOS_PUBLIC_TYPES_HOST_BEFORE"]),
        ("host-after", ["-DOS_PUBLIC_TYPES_HOST_AFTER"]),
        ("rte-before-os", ["-DOS_PUBLIC_RTE_BEFORE"]),
        ("rte-host-before", ["-DOS_PUBLIC_RTE_BEFORE", "-DOS_PUBLIC_TYPES_HOST_BEFORE"]),
        ("rte-host-after", ["-DOS_PUBLIC_RTE_BEFORE", "-DOS_PUBLIC_TYPES_HOST_AFTER"]),
    ]:
        actual_command = command + extra
        os_suites.run_native(actual_command, capture_output=True, text=True, check=True, timeout=30)
        result = os_suites.run_native([str(binary)], capture_output=True, text=True, timeout=5)
        os_suites.require(
            result.returncode == 0 and result.stdout == expected and not result.stderr,
            {"exit": result.returncode, "stdout": result.stdout, "stderr": result.stderr},
        )
        signatures = []
        for baseline in [False, True]:
            object_command = actual_command.copy()
            object_file = directory / f"{name}-{'baseline' if baseline else 'actual'}.o"
            object_command[object_command.index("-o") + 1] = str(object_file)
            object_command.append("-c")
            if baseline:
                object_command.append("-DOS_PUBLIC_COMPAT_BASELINE")
            os_suites.run_native(
                object_command, capture_output=True, text=True, check=True, timeout=30
            )
            symbols = os_suites.run_native(
                [str(nm), nm_target, "--defined-only", "--format=posix", str(object_file)],
                capture_output=True,
                text=True,
                check=True,
                timeout=5,
            )
            signatures.append(
                sorted(tuple(line.split()[:2]) for line in symbols.stdout.splitlines())
            )
        os_suites.require(
            signatures[0] == signatures[1],
            {"actual_symbols": signatures[0], "baseline_symbols": signatures[1]},
        )


# The table lives in its own relocatable section (.os_vec), checked in the linked image.
# Verifies: SWS_Os_00336
def check_vector_mutations(directory: Path) -> None:
    positive = directory / "positive"
    positive.mkdir()
    binary, _ = os_suites.build(positive, "entry_bodies.c")
    os_suites.check_entry_bodies(binary)
    for name in ("old-binding", "no-section"):
        target = directory / (name + "-source")
        shutil.copytree(os_suites.TARGET, target)
        output = directory / (name + "-build")
        output.mkdir()
        if name == "old-binding":
            kernel = directory / "old-binding-kernel"
            shutil.copytree(os_suites.KERNEL, kernel)
            if os_suites._TARGET_ID.get() == "linux-x64-controlled-v1":
                port = kernel / "portable/ThirdParty/GCC/Posix/port.c"
                text = port.read_text(encoding="utf-8")
                old = "Os_InterruptVectorTable[interrupt]"
                os_suites.require(
                    text.count(old) == 4, "Linux port vector binding mutation did not apply"
                )
                marker = "#define PORT_INTERRUPT_COUNT 32u\n"
                os_suites.require(
                    text.count(marker) == 1, "Linux vector mutation placement changed"
                )
                text = text.replace(old, "unbound_handlers[interrupt]")
                text = text.replace(
                    marker,
                    marker + "static uint32_t (*unbound_handlers[PORT_INTERRUPT_COUNT])(void);\n",
                )
                port.write_text(text, encoding="utf-8")
            else:
                port = kernel / "portable/MSVC-MingW/port.c"
                text = port.read_text(encoding="utf-8")
                binding = "#define ulIsrHandler Os_InterruptVectorTable"
                os_suites.require(
                    text.count(binding) == 1, "Windows port vector binding mutation did not apply"
                )
                port.write_text(
                    text.replace(
                        binding,
                        "static uint32_t ( *ulIsrHandler[ portMAX_INTERRUPTS ] )( void ) = { 0 };",
                    ),
                    encoding="utf-8",
                )
            mutant, _ = os_suites.build(output, "entry_bodies.c", target=target, kernel=kernel)
            result = os_suites.execute(mutant, "normal")
            os_suites.require(result["exit"] == 7 and not result["stderr"], result)
        else:
            path = target / "include/Os_MemMap.h"
            text = path.read_text(encoding="utf-8")
            attribute = '__attribute__((section(".os_vec"), aligned(8)))'
            os_suites.require(text.count(attribute) == 1, "vector section mutation did not apply")
            path.write_text(text.replace(attribute, ""), encoding="utf-8")
            try:
                os_suites.build(output, "entry_bodies.c", target=target)
            except ValueError as error:
                os_suites.require("vector section is missing" in str(error), str(error))
            else:
                raise AssertionError("missing vector section passed its linked contract check")


def verify_code_section(
    binary: Path, tool: Path, names: list[str], local_names: tuple[str, ...] = ()
) -> None:
    output = os_suites.run_native(
        [str(tool), "-h", str(binary)], capture_output=True, text=True, check=True
    ).stdout
    code = list(
        re.finditer(
            r"^\s*(\d+)\s+\.os_code\s+([0-9a-fA-F]+)[^\n]*\n([^\n]+)",
            output,
            re.MULTILINE,
        )
    )
    if len(code) != 1 or int(code[0][2], 16) == 0:
        raise ValueError("OS entry code section is missing")
    if not all(flag in code[0][3] for flag in ("CODE", "READONLY", "ALLOC")):
        raise ValueError("OS entry section must be allocated read-only executable code")
    symbols = os_suites.run_native(
        [str(tool), "-t", str(binary)], capture_output=True, text=True, check=True
    ).stdout
    for name in (*names, *local_names):
        if os_suites._TARGET_ID.get() == "linux-x64-controlled-v1":
            binding = "l" if name in local_names else "g"
            functions = re.findall(
                r"^[0-9a-fA-F]+\s+"
                + binding
                + r"\s+F\s+\.os_code\s+[0-9a-fA-F]+\s+"
                + re.escape(name)
                + r"$",
                symbols,
                re.MULTILINE,
            )
            if len(functions) != 1:
                raise ValueError(f"ELF OS entry is outside its code section: {name}")
        else:
            functions = list(
                re.finditer(
                    r"\(sec\s+(\d+)\)[^\n]*\s" + re.escape(name) + r"$",
                    symbols,
                    re.MULTILINE,
                )
            )
            if len(functions) != 1 or int(functions[0][1]) != int(code[0][1]) + 1:
                raise ValueError(f"PE OS entry is outside its code section: {name}")
            if name in local_names and re.search(r"\(scl\s+3\)", functions[0][0]) is None:
                raise ValueError(f"PE OS continuation must be local: {name}")


def verify_storage_sections(binary: Path, tool: Path, linux: bool) -> None:
    sections = os_suites.run_native(
        [str(tool), "-h", str(binary)], capture_output=True, text=True, check=True
    ).stdout
    symbols = os_suites.run_native(
        [str(tool), "-t", str(binary)], capture_output=True, text=True, check=True
    ).stdout
    os_suites.require(
        linux or "__emutls" not in symbols, "storage mapping must retain native PE TLS"
    )
    wanted = {
        "mapped_cleared": ".bss.os",
        "mapped_initialized": ".data.os",
        "mapped_reference": ".data.rel.ro.os" if linux else ".rdata",
        "mapped_actor": ".tbss.os" if linux else ".tls$OS",
    }
    for name, section in wanted.items():
        entry = re.search(r"^\s*(\d+)\s+" + re.escape(section) + r"\s", sections, re.MULTILINE)
        if entry is None:
            raise ValueError(f"mapped storage section is missing: {section}")
        if linux:
            found = re.findall(
                r"^[0-9a-fA-F]+\s+[^\n]*\s"
                + re.escape(section)
                + r"\s+[0-9a-fA-F]+\s+"
                + re.escape(name)
                + r"$",
                symbols,
                re.MULTILINE,
            )
            if len(found) != 1:
                raise ValueError(f"mapped storage is outside its section: {name}; {section}")
        else:
            found = re.findall(
                r"\(sec\s+(\d+)\)[^\n]*\s" + re.escape(name) + r"$", symbols, re.MULTILINE
            )
            if len(found) != 1 or int(found[0]) != int(entry[1]) + 1:
                raise ValueError(f"mapped storage is outside its section: {name}; {section}")


def verify_memory_mapping_source(source: str, owned_names: set[str] | None = None) -> set[str]:
    """Check explicit pairs and object classes independently of compiler attributes."""
    os_suites.verify_memory_mapping_pattern(source)
    active = None
    names = set()
    statement = []
    depth = 0
    code = False
    for token in os_suites.lex(source):
        if os_suites.is_comment(token):
            continue
        text = token.text.strip()
        if text.startswith("#"):
            marker = re.fullmatch(r"#define OS_(START|STOP)_SEC_(\w+)", text)
            if marker:
                direction, section = marker.groups()
                if direction == "START":
                    os_suites.require(not statement, "nested mapping or split declaration")
                    active = section
                else:
                    os_suites.require(not statement, "mismatched mapping or split definition")
                    active = None
            continue
        statement.append(token)
        if text == "{":
            if depth == 0:
                code = os_suites.function(statement[:-1]) is not None
            depth += 1
        elif text == "}":
            depth -= 1
        finished = (text == ";" and depth == 0) or (text == "}" and depth == 0 and code)
        if not finished:
            continue
        words = [item.text for item in statement]
        signature = statement[: words.index("{")] if "{" in words else statement
        declaration = os_suites.function(signature)
        head = [item.text for item in signature if item.text != "OS_MEMMAP"]
        type_only = "typedef" in head
        if head and head[0] in ("struct", "union", "enum"):
            if "{" not in words:
                type_only = len(head) == 3 and head[-1] == ";"
            elif len(head) <= 2:
                braces = 0
                for end in range(words.index("{"), len(words)):
                    braces += (words[end] == "{") - (words[end] == "}")
                    if braces == 0:
                        break
                type_only = words[end + 1 :] == [";"]
        if type_only:
            os_suites.require(
                "OS_MEMMAP" not in words, "type-only declaration cannot carry a section attribute"
            )
        else:
            if declaration is not None:
                name = declaration[0]
            else:
                declarator = words[: words.index("=")] if "=" in words else words[:-1]
                if "[" in declarator:
                    declarator = declarator[: declarator.index("[")]
                name = next((word for word in reversed(declarator) if word.isidentifier()), "")
            names.add(name)
            if active is not None:
                os_suites.require(
                    (active == "CODE") == (declaration is not None),
                    "code/data mapping class mismatch",
                )
                if declaration is None:
                    head = words[: words.index("=")] if "=" in words else words
                    constant = "const" in head
                    if "*" in head:
                        star = len(head) - 1 - head[::-1].index("*")
                        constant = head[star + 1 : star + 2] == ["const"]
                    os_suites.require(
                        active.startswith(("CONST_", "CONFIG_DATA_")) == constant,
                        "constant/variable mapping class mismatch",
                    )
                    tls = any(word in head for word in ("OS_THREAD_LOCAL", "OS_HOST_THREAD_LOCAL"))
                    os_suites.require(("_TLS_" in active) == tls, "TLS mapping class mismatch")
                    os_suites.require(
                        not active.startswith("VAR_CLEARED_") or "=" not in words,
                        "explicit initializer in cleared section",
                    )
            else:
                # Inline implementations are exempt under SWS_MemMap_00003.
                required = owned_names is None or name in owned_names
                os_suites.require(
                    not required or (declaration is not None and "inline" in head),
                    f"unmapped owned declaration or definition: {name}",
                )
        statement = []
        code = False
    os_suites.require(active is None and not statement, "unclosed memory mapping")
    return names


def check_memory_mapping(directory: Path) -> None:
    # These standard callback declarations belong to the OS interface even though RTE owns bodies.
    # The public SetEvent alias names the real header-inline Os_SetEvent implementation.
    owned = {
        "StartupHook",
        "ShutdownHook",
        "ErrorHook",
        "PreTaskHook",
        "PostTaskHook",
        "Os_SetEvent",
    }
    for path in sorted((os_suites.TARGET / "src").rglob("*.c")):
        try:
            owned.update(verify_memory_mapping_source(path.read_text(encoding="utf-8")))
        except AssertionError as error:
            raise AssertionError(
                f"{path.relative_to(os_suites.TARGET).as_posix()}: {error}"
            ) from error
    for path in sorted(
        (*((os_suites.TARGET / "include").glob("*.h")), *((os_suites.TARGET / "src").rglob("*.h")))
    ):
        if path.name != "Os_MemMap.h":
            try:
                verify_memory_mapping_source(path.read_text(encoding="utf-8"), owned)
            except AssertionError as error:
                raise AssertionError(
                    f"{path.relative_to(os_suites.TARGET).as_posix()}: {error}"
                ) from error
    cc = os_suites.compiler()
    linux = os_suites._TARGET_ID.get() == "linux-x64-controlled-v1"
    tool = os_suites.binutils_tool("objdump", cc)
    headers = directory / "include"
    shutil.copytree(os_suites.TARGET / "include", headers)
    flags = [
        cc,
        "-std=c99",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-I",
        str(headers),
        "-I",
        str(os_suites.TARGET / "src"),
        "-I",
        str(os_suites.TARGET / "src/host/common"),
        *(["-I", str(os_suites.TARGET / ("src/host/linux" if linux else "src/host/windows"))]),
        "-I",
        str(os_suites.ROOT / "runtime/common/include"),
        "-I",
        str(os_suites.ROOT / "runtime/mcal/Can/include"),
        "-I",
        str(os_suites.ROOT / "runtime/host/include"),
    ]
    source = os_suites.TARGET / "tests/memory_mapping.c"
    object_file = directory / "memory_mapping.o"
    os_suites.run_native(
        [*flags, "-c", str(source), "-o", str(object_file)], check=True, timeout=60
    )
    verify_storage_sections(object_file, tool, linux)
    binary = directory / ("memory_mapping" if linux else "memory_mapping.exe")
    os_suites.run_native([*flags, str(source), "-o", str(binary)], check=True, timeout=60)
    names = [
        "Os_TaskEntry_FirstTask",
        "Os_TaskEntry_SecondTask",
        "Os_IsrEntry_FirstISR",
        "Os_IsrEntry_SecondISR",
        "AlarmBody",
        "ErrorHook",
        "PreTaskHook",
        "PostTaskHook",
        "StartupHook",
        "ShutdownHook",
    ]
    local_names = ("Os_SetEvent",)
    verify_code_section(binary, tool, names, local_names)
    ran = os_suites.run_native([str(binary)], capture_output=True, text=True, timeout=5, check=True)
    os_suites.require(
        ran.stdout.strip() == "memory_mapping calls=10" and not ran.stderr, ran.stdout
    )
    for name, markers, expected in [
        ("nested", ["OS_START_SEC_CODE", "OS_START_SEC_CODE"], "Nested OS code section"),
        ("unmatched-stop", ["OS_STOP_SEC_CODE"], "stopped without a matching start"),
        (
            "mismatched-stop",
            ["OS_START_SEC_CODE", "OS_STOP_SEC_CONST_8"],
            "stopped without a matching start",
        ),
        ("conflicting", [], "Conflicting OS memory mapping markers"),
        ("unsupported", ["OS_START_SEC_OTHER"], "Unsupported or missing OS memory mapping marker"),
        ("attribute-override", [], "OS_SEC_CODE override is unsupported"),
        ("mapping-attribute-override", [], "OS_MEMMAP override is unsupported"),
        ("thread-local-override", [], "OS_THREAD_LOCAL override is unsupported"),
    ]:
        if name == "conflicting":
            text = '#include "Os.h"\n#define OS_START_SEC_CODE\n#define OS_STOP_SEC_CODE\n#include "Os_MemMap.h"\n'
        elif name.endswith("-override"):
            macro = {
                "attribute-override": "OS_SEC_CODE",
                "mapping-attribute-override": "OS_MEMMAP",
                "thread-local-override": "OS_THREAD_LOCAL",
            }[name]
            text = f'#define {macro}\n#include "Os.h"\n'
        else:
            text = '#include "Os.h"\n' + "".join(
                f'#define {marker}\n#include "Os_MemMap.h"\n' for marker in markers
            )
        rejected = os_suites.run_native(
            [*flags, "-x", "c", "-fsyntax-only", "-"],
            input=text,
            capture_output=True,
            text=True,
            check=False,
            timeout=60,
        )
        os_suites.require(rejected.returncode != 0 and expected in rejected.stderr, rejected.stderr)
    header = headers / "Os_MemMap.h"
    original = header.read_text(encoding="utf-8")
    cleared = '__attribute__((section(".bss.os")))'
    os_suites.require(original.count(cleared) > 0, "cleared-section mutation did not apply")
    header.write_text(original.replace(cleared, ""), encoding="utf-8")
    unmapped = directory / "missing-storage-section.o"
    os_suites.run_native([*flags, "-c", str(source), "-o", str(unmapped)], check=True, timeout=60)
    try:
        verify_storage_sections(unmapped, tool, linux)
    except ValueError as error:
        os_suites.require("mapped storage section is missing: .bss.os" in str(error), str(error))
    else:
        raise AssertionError("unmapped storage passed its independent section check")
    header.write_text(original, encoding="utf-8")
    attribute = '__attribute__((section(".os_code")))'
    os_suites.require(original.count(attribute) == 1, "code-section mutation did not apply")
    header.write_text(original.replace(attribute, ""), encoding="utf-8")
    mutant = directory / ("missing-code-section" if linux else "missing-code-section.exe")
    os_suites.run_native([*flags, str(source), "-o", str(mutant)], check=True, timeout=60)
    try:
        verify_code_section(mutant, tool, names, local_names)
    except ValueError as error:
        os_suites.require("code section is missing" in str(error), str(error))
    else:
        raise AssertionError("unmapped entry definitions passed the linked section check")
    header.write_text(original, encoding="utf-8")
    interface = headers / "Os.h"
    original_interface = interface.read_text(encoding="utf-8")
    service = re.search(
        r"OS_MEMMAP static inline StatusType\s+Os_SetEvent\([^;{}]+\)\n\{.*?\n\}",
        original_interface,
        re.DOTALL,
    )
    os_suites.require(service is not None, "missing real inline SetEvent consumer")
    body = service.group()
    for label, before, after in (
        ("enter", "Os_ArtiServiceEnter()", "0"),
        ("entry-event", "Os_ArtiService(OSServiceId_SetEvent, (uint32)TaskID, 0);", ""),
        (
            "implementation",
            "Os_Implementation_SetEvent(TaskID, Mask)",
            "((void)TaskID, (void)Mask, (StatusType)E_OK)",
        ),
        ("capture", "Arti_CaptureServiceStatus((uint32)result);", ""),
        ("return-event", "Os_ArtiService(OSServiceId_SetEvent, (uint32)result, 1);", ""),
        ("leave", "Os_ArtiServiceLeave();", ""),
    ):
        os_suites.require(body.count(before) == 1, f"SetEvent mutation anchor mismatch: {label}")
        interface.write_text(
            original_interface.replace(body, body.replace(before, after)), encoding="utf-8"
        )
        mutant = directory / ("missing-service-" + label + (".exe" if not linux else ""))
        os_suites.run_native([*flags, str(source), "-o", str(mutant)], check=True, timeout=60)
        rejected = os_suites.run_native(
            [str(mutant)], capture_output=True, text=True, timeout=5, check=False
        )
        os_suites.require(
            rejected.returncode == 4 and not rejected.stdout and not rejected.stderr,
            f"missing inline service effect accepted: {label}: {rejected}",
        )
    interface.write_text(original_interface, encoding="utf-8")


def check_port_restart(directory: Path) -> None:
    """Compile the actual private port with a stand-alone native consumer."""
    cc = os_suites.compiler()
    linux = os_suites._TARGET_ID.get() == "linux-x64-controlled-v1"
    binary = directory / ("port-restart" if linux else "port-restart.exe")
    include_paths = [
        os_suites.TARGET,
        os_suites.TARGET / "include",
        os_suites.TARGET / "src",
        os_suites.TARGET / "src/host/common",
        os_suites.ROOT / "runtime/common/include",
        os_suites.ROOT / "runtime/mcal/Can/include",
        os_suites.ROOT / "runtime/host/include",
        os_suites.KERNEL / "include",
        os_suites.KERNEL / ("portable/ThirdParty/GCC/Posix" if linux else "portable/MSVC-MingW"),
    ]
    include_paths.append(os_suites.TARGET / ("src/host/linux" if linux else "src/host/windows"))
    os_suites.run_native(
        [
            cc,
            "-std=c99",
            "-O2",
            "-g",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-fexceptions",
            *os_suites.sanitizer_flags(),
            *(["-pthread"] if linux else []),
            *(value for path in include_paths for value in ("-I", str(path))),
            str(os_suites.TARGET / f"src/host/{'linux' if linux else 'windows'}/Os_PortRestart.c"),
            str(os_suites.TARGET / "tests/port_restart_probe.c"),
            "-o",
            str(binary),
        ],
        check=True,
        timeout=60,
    )
    if linux:
        for source in (
            "src/host/linux/Os_HostLinux.c",
            "src/host/linux/Os_StackLinux.c",
            "src/host/linux/Os_LinuxNative.c",
            "src/host/linux/Os_PortRestart.c",
        ):
            macros = os_suites.run_native(
                [
                    cc,
                    "-std=c99",
                    "-pthread",
                    "-E",
                    "-dM",
                    *(value for path in include_paths for value in ("-I", str(path))),
                    str(os_suites.TARGET / source),
                ],
                check=True,
            )
            os_suites.require(
                re.search(r"^#define _GNU_SOURCE\b", macros.stdout, re.MULTILINE) is None,
                f"Reserved feature selection reintroduced by {source}",
            )
    result = os_suites.run_native([str(binary)], timeout=10)
    os_suites.require(
        result.returncode == 0
        and not result.stderr
        and re.fullmatch(
            r"restart iterations=10000 stack=stable shadow_stack=stable ssp=\d+\n", result.stdout
        ),
        result,
    )
    unhandled = os_suites.run_native([str(binary), "unhandled"], timeout=10)
    os_suites.require(
        (unhandled.returncode if linux else unhandled.returncode & 0xFFFFFFFF)
        == (92 if linux else 0xE0426001),
        unhandled,
    )
    foreign = os_suites.run_native([str(binary), "foreign"], timeout=10)
    os_suites.require(
        (foreign.returncode if linux else foreign.returncode & 0xFFFFFFFF)
        == (94 if linux else 0xE0426002),
        foreign,
    )
    if os.environ.get("AUTOSAR_SANITIZE") == "thread":
        fault = os_suites.run_native([str(binary), "race"], timeout=10)
        os_suites.require(
            fault.returncode == 66
            and "ThreadSanitizer: data race" in fault.stderr
            and "entry" in fault.stderr
            and "nested" not in fault.stderr,
            fault,
        )
    if linux:
        cet = os_suites.run_native([str(binary), "cet"], timeout=10)
        if cet.returncode == 77:
            print("port-restart CET not_assessed: kernel refused shadow-stack enable", flush=True)
        else:
            os_suites.require(
                cet.returncode == 0
                and "CET status=1 result=0" in cet.stdout
                and re.search(r"shadow_stack=stable ssp=[1-9]\d*", cet.stdout),
                cet,
            )
            print(cet.stdout, end="", flush=True)
            if not os.environ.get("AUTOSAR_SANITIZE"):
                broken = os_suites.run_native([str(binary), "bad"], timeout=10)
                os_suites.require(
                    broken.returncode == -11 and "CET status=1 result=0" in broken.stdout, broken
                )
                print(f"port-restart corrupt-return exit={broken.returncode}", flush=True)
            task_directory = directory / "cet-task"
            task_directory.mkdir()
            task, _ = os_suites.build(task_directory, "arti.c", ("OS_ARTI_TESTS",))
            for scenario in (
                "transitions",
                "self-chain",
                "queued",
                "internal",
                "unconfigured",
                "noop-yield",
                "wait-satisfied",
                "shutdown",
            ):
                actual = os_suites.run_native([str(task), scenario, "cet"], timeout=10)
                os_suites.require(
                    actual.returncode == 0
                    and not actual.stderr
                    and "task CET status=1" in actual.stdout
                    and f"arti scenario={scenario}" in actual.stdout,
                    actual,
                )
            print(
                "port-restart CET PASS: active SSP and actual Task/TCB/stack/ARTI/hooks", flush=True
            )

    tool = os_suites.binutils_tool("objdump", cc)
    verify_code_section(
        binary,
        tool,
        ["Os_PortTaskLoop", "Os_PortRestartAddress", "Os_PortRestart"],
        local_names=("Os_PortRestartLanding",),
    )
    print("port-restart PASS: native unwind; 10000 stable physical-stack entries", flush=True)
