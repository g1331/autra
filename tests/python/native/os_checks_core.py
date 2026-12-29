"""Task, event, resource, lifecycle, stack and interrupt native OS checks."""

from __future__ import annotations

import json
import re
from pathlib import Path

import os_suites


def check_events(binary: Path) -> list[dict]:
    cases = [
        ("already", "ISREaMZ", 2, 0, 0, 1),
        ("wait", "ISREPwpMZ", 2, 0, 0, 1),
        ("oracle-wait", "ISREPwpMZ", 2, 0, 0, 1),
        ("ownership", "ISREPwpMZ", 2, 0, 0, 1),
        ("new-instance", "ISREEnMZ", 2, 0, 0, 2),
        ("errors", "ISRErMZ", 10, 0, 0, 1),
        ("category1", "ISREJiMZ", 12, 0, 0, 1),
        ("category1-ceiling", "ISREJiMZ", 12, 0, 0, 1),
        ("category2", "ISREJiMZ", 6, 0, 0, 1),
        ("mailbox-before", "ISREqMZ", 2, 2, 2, 1),
        ("mailbox-between", "ISREqMZ", 2, 2, 2, 1),
        ("mailbox-after-clear", "ISREqMZ", 2, 2, 2, 1),
        ("mailbox-empty-wait", "ISREqMZ", 2, 2, 2, 1),
        ("mailbox-wait", "ISREqMZ", 2, 1, 1, 1),
        ("mailbox-full", "ISREqMZ", 2, 256, 256, 1),
        ("mailbox-wrap", "ISREqMZ", 2, 522, 522, 1),
        ("mailbox-exhaustion", "ISREqMZ", 2, 1, 18446744073709551615, 1),
        ("mailbox-api", "ISREPqpMZ", 4, 2, 2, 1),
    ]
    observations = []
    for scenario, trace, rejected, records, ticket, entries in cases:
        result = os_suites.execute(binary, scenario)
        summary = re.search(
            r"event checks=(\d+) rejected=(\d+) records=(\d+) ticket=(\d+) entries=(\d+) error=(\d+) bridge_rejected=(\d+)",
            result["stdout"],
        )
        os_suites.require(result["exit"] == 0 and summary is not None, result)
        values = tuple(map(int, summary.groups()))
        bridge_rejected = (
            9
            if scenario == "mailbox-api"
            else 1
            if scenario in {"mailbox-full", "mailbox-exhaustion"}
            else 0
        )
        os_suites.require(
            values[0] > 15
            and values[1:] == (rejected, records, ticket, entries, 0, bridge_rejected),
            result,
        )
        os_suites.require(f"trace={trace} " in result["stdout"] and not result["stderr"], result)
        observations.append(result)
    for scenario, status in [
        ("input-invalid-task", 3),
        ("input-basic", 8),
        ("input-inactive", 8),
        ("input-category1", 8),
        ("category1-resource", 8),
    ]:
        result = os_suites.execute(binary, scenario)
        os_suites.require(result["exit"] == 0 and result["stdout"] == f"prepare={status}", result)
        observations.append(result)
    mode = os_suites.execute(binary, "mailbox-mode")
    os_suites.require(mode["exit"] == 8 and "trace=IZ " in mode["stdout"], mode)
    os_suites.require("threads=0 events=0 mutexes=0 " in mode["stdout"], mode)
    observations.append(mode)
    for scenario, trace in [
        ("mailbox-replace-startup", "ISZ"),
        ("mailbox-replace-running", "ISREZ"),
    ]:
        result = os_suites.execute(binary, scenario)
        os_suites.require(result["exit"] == 1 and f"trace={trace} " in result["stdout"], result)
        os_suites.require("records=0 ticket=0 " in result["stdout"], result)
        observations.append(result)
    return observations


# Verifies: SWS_Os_00566
def check_activation(binary: Path) -> list[dict]:
    literal_oracles = json.loads(
        (os_suites.ROOT / "core/tests/fixtures/oracles/os.json").read_text(encoding="utf-8")
    )
    fifo = {case["id"]: case for case in literal_oracles["cases"]}
    cases = [
        ("aab", "ISRLAHaCBMZ", (2, 1, 0, 1), 0),
        ("aba", "ISRLAHaBCMZ", (2, 1, 0, 1), 0),
        ("aabb", "ISRLAHaCBDMZ", (2, 2, 0, 1), 0),
        ("abab", "ISRLAHaBCDMZ", (2, 2, 0, 1), 0),
        ("limits", "ISRLAHaCBMZ", (2, 1, 0, 1), 2),
        ("invalid", "ISRLAHaCBMZ", (2, 1, 0, 1), 1),
        ("extended", "ISRLEMZ", (0, 0, 1, 0), 2),
        ("overflow", "ISRLABMZ", (1, 1, 0, 0), 0),
        ("rebase-fifo", "ISRLABCDMZ", (2, 2, 0, 0), 0),
        ("autostart", "ISRABMZ", (1, 1, 0, 0), 0),
        ("capacity", "ISRLA" + "C" * 31 + "MZ", (32, 0, 0, 0), 1),
        ("wrap", "ISRLA" + "C" * 47 + "MZ", (48, 0, 0, 0), 1),
        ("isr", "ISRLJAlBMZ", (1, 1, 0, 0), 3),
    ]
    observations = []
    for scenario, expected_trace, counts, rejected in cases:
        result = os_suites.execute(binary, scenario)
        summary = re.search(
            r"activation a=(\d+) b=(\d+) e=(\d+) h=(\d+) observer=(\d+) rejected=(\d+) error=(\d+)",
            result["stdout"],
        )
        trace = re.search(r"trace=(\S+)", result["stdout"])
        os_suites.require(result["exit"] == 0 and summary is not None and trace is not None, result)
        os_suites.require(tuple(map(int, summary.groups()[:4])) == counts, result)
        os_suites.require(
            int(summary[5]) > 0 and int(summary[6]) == rejected and int(summary[7]) == 0,
            result,
        )
        os_suites.require(
            trace[1] == expected_trace and "input_closed=1 tick_closed=1" in result["stdout"],
            result,
        )
        if scenario in {"aabb", "abab"}:
            entry_names = {"A": "A#1", "C": "A#2", "B": "B#1", "D": "B#2"}
            actual_entries = [entry_names[marker] for marker in trace[1] if marker in entry_names]
            os_suites.require(
                actual_entries == fifo["fifo-" + scenario]["expected_entry_order"],
                result,
            )
        result["independent_expected_trace"] = expected_trace
        observations.append(result)
    for scenario in ["zero-limit", "bad-limit", "extended-multiple", "bad-kind"]:
        result = os_suites.execute(binary, scenario)
        os_suites.require(result["exit"] == 0 and result["stdout"] == "prepare=8", result)
        observations.append(result)
    for scenario, pending in [
        ("close-admission", 0),
        ("close-ready", 0),
        ("close-accepted", 1),
    ]:
        close = os_suites.execute(binary, scenario)
        os_suites.require(close["exit"] == 0 and "trace=ISRLQZ " in close["stdout"], close)
        os_suites.require(
            f"close_pending={pending}\n" in close["stdout"]
            and "input_closed=1 tick_closed=1" in close["stdout"],
            close,
        )
        observations.append(close)
    return observations


def check_finish(binary: Path) -> list[dict]:
    observations = []
    cases = [
        ("terminate-pending", "ISRLACMZ", (2, 0, 0, 0, 0), 0, 0),
        ("self", "ISRLABCMZ", (2, 1, 0, 0, 0), 0, 0),
        ("self-pending", "ISRLACBFMZ", (3, 1, 0, 0, 0), 0, 0),
        ("high", "ISRLAHMZ", (1, 0, 1, 0, 0), 0, 0),
        ("same", "ISRLABMZ", (1, 1, 0, 0, 0), 0, 0),
        ("same-fifo", "ISRLAHBbMZ", (1, 2, 1, 0, 0), 0, 0),
        ("low", "ISRLACDMZ", (2, 0, 0, 1, 0), 0, 0),
        ("invalid", "ISRLABMZ", (1, 1, 0, 0, 0), 1, 0),
        ("limit", "ISRLAEMZ", (1, 0, 0, 0, 1), 1, 0),
        ("resource", "ISRLAMZ", (1, 0, 0, 0, 0), 2, 0),
        ("extended-self", "ISRLEeMZ", (0, 0, 0, 0, 2), 0, 0),
        ("extended-target", "ISRLEAeMZ", (1, 0, 0, 0, 2), 0, 0),
        ("isr", "ISRLAJaCMZ", (2, 0, 0, 0, 0), 2, 0),
        ("boundary-pre", "ISRLAJBCMZ", (2, 1, 0, 0, 0), 2, 0),
        ("boundary-post", "ISRLAJBCMZ", (2, 1, 0, 0, 0), 2, 0),
        ("missing-end", "ISRLAMZ", (1, 0, 0, 0, 0), 0, 0),
    ]
    for scenario, expected, counts, rejected, code in cases:
        result = os_suites.execute(binary, scenario)
        summary = re.search(
            r"finish a=(\d+) b=(\d+) h=(\d+) d=(\d+) e=(\d+) observer=(\d+) rejected=(\d+) error=(\d+)",
            result["stdout"],
        )
        os_suites.require(
            result["exit"] == code
            and f"trace={expected} " in result["stdout"]
            and summary is not None,
            result,
        )
        os_suites.require(tuple(map(int, summary.groups()[:5])) == counts, result)
        os_suites.require(
            int(summary[6]) > 0 and int(summary[7]) == rejected and int(summary[8]) == code,
            result,
        )
        result["independent_expected_trace"] = expected
        observations.append(result)
    for scenario, code in [
        ("resource-null", 8),
        ("resource-capacity", 8),
        ("resource-access", 8),
        ("resource-duplicate", 3),
        ("resource-ceiling-low", 8),
        ("resource-ceiling-high", 8),
    ]:
        result = os_suites.execute(binary, scenario)
        os_suites.require(result["exit"] == 0 and result["stdout"] == f"prepare={code}", result)
        observations.append(result)
    return observations


# Verifies: SWS_Os_00801, 00854, 00855
def check_resources(binary: Path) -> list[dict]:
    observations = []
    for scenario, trace, counts in [
        ("full", "ISRAHaMZ", (1, 0, 0, 0)),
        ("non", "ISRAnHaMZ", (1, 0, 0, 0)),
        ("internal", "ISRAgHaMZ", (1, 0, 0, 0)),
        ("internal-preempt", "ISRADgHaMZ", (1, 0, 0, 0)),
        ("wait", "ISRABaMZ", (0, 1, 0, 0)),
        ("already", "ISRAaBMZ", (0, 1, 0, 0)),
        ("nested", "ISRAHaMZ", (1, 0, 0, 5)),
        ("resource-wait", "ISRAHaMZ", (1, 0, 0, 6)),
        ("restore", "ISRArHaBMZ", (1, 1, 0, 0)),
        ("nonowner", "ISRADaMZ", (0, 0, 0, 0)),
        ("masked-isr", "ISRApJaMZ", (0, 0, 1, 4)),
        ("external-isr", "ISRAJaMZ", (0, 0, 1, 4)),
        ("oracle-non", "ISRAnHaMZ", (1, 0, 0, 0)),
        ("oracle-resource", "ISRArHaMZ", (1, 0, 0, 0)),
        ("internal-resource", "ISRAaMZ", (0, 0, 0, 3)),
        ("access", "ISRAaBMZ", (0, 1, 0, 2)),
        ("scheduler", "ISRAJrHaMZ", (1, 0, 1, 4)),
        ("scheduler-unconfigured", "ISRAaMZ", (0, 0, 0, 0)),
        ("scheduler-ordinary", "ISRAHaMZ", (1, 0, 0, 0)),
        ("linked", "ISRArHaMZ", (1, 0, 0, 0)),
        ("linked-access", "ISRAaMZ", (0, 0, 0, 0)),
    ]:
        result = os_suites.execute(binary, scenario)
        summary = re.search(
            r"resources h=(\d+) b=(\d+) irq=(\d+) observer=(\d+) rejected=(\d+) error=(\d+)",
            result["stdout"],
        )
        os_suites.require(
            result["exit"] == 0 and f"trace={trace} " in result["stdout"] and summary is not None,
            result,
        )
        os_suites.require(
            (int(summary[1]), int(summary[2]), int(summary[3]), int(summary[5])) == counts
            and int(summary[4]) > 0
            and int(summary[6]) == 0,
            result,
        )
        result["independent_expected_trace"] = trace
        observations.append(result)
    for scenario, code in [
        ("bad-schedule", 8),
        ("internal-null", 8),
        ("internal-capacity", 8),
        ("internal-duplicate", 3),
        ("internal-missing", 3),
        ("internal-low", 8),
        ("internal-high", 8),
        ("non-internal-low", 8),
        ("scheduler-reserved", 8),
        ("linked-ceiling", 8),
        ("linked-cycle", 8),
        ("linked-isr", 8),
        ("linked-high-accessor", 8),
    ]:
        result = os_suites.execute(binary, scenario)
        os_suites.require(result["exit"] == 0 and result["stdout"] == f"prepare={code}", result)
        observations.append(result)
    return observations


# Verifies: SWS_Os_00424, 00668
def check_lifecycle(binary: Path) -> list[dict]:
    observations = []
    for scenario, trace in [
        ("normal", "ISRAD"),
        ("mode2", "ISRBD"),
        ("priority", "ISRBD"),
    ]:
        result = os_suites.execute(binary, scenario)
        os_suites.require(result["exit"] == 0 and f"trace={trace} " in result["stdout"], result)
        os_suites.require("input_closed=1 tick_closed=1" in result["stdout"], result)
        os_suites.require("FORBIDDEN" not in result["stdout"], result)
        resources = re.search(
            r"threads=(\d+) events=(\d+) mutexes=(\d+) resource_calls=(\d+) ", result["stdout"]
        )
        os_suites.require(resources is not None, result)
        os_suites.require(int(resources[4]) == sum(map(int, resources.group(1, 2, 3))), result)
        observations.append(result)
    for scenario, code in [
        ("zero-count", 8),
        ("capacity", 8),
        *[
            (f"count-{width}-{field}", 8)
            for width in ("wide", "huge")
            for field in (
                "task",
                "resource",
                "internal",
                "counter",
                "alarm",
                "table",
                "point",
                "action",
            )
        ],
        ("duplicate", 3),
        ("bad-id", 3),
        ("zero-priority", 8),
        ("bad-priority", 8),
        ("null-entry", 8),
        ("bad-stack", 8),
        ("small-stack", 8),
        ("large-stack", 8),
        ("null-tasks", 8),
        ("bad-autostart", 8),
    ]:
        result = os_suites.execute(binary, scenario)
        os_suites.require(result["exit"] == code, result)
        os_suites.require("rejected_before_threads=1" in result["stdout"], result)
        observations.append(result)
    for scenario, trace, reason in [
        ("bad-mode", "ID", 8),
        ("startup-failure", "ISD", 7),
        ("repeat-start", "ISRD", 7),
    ]:
        result = os_suites.execute(binary, scenario)
        os_suites.require(
            result["exit"] == reason and f"trace={trace} " in result["stdout"], result
        )
        os_suites.require("state=Failed" in result["stdout"], result)
        observations.append(result)
    for failure in ["invalid", "-1", "429496729600", "0"]:
        result = os_suites.execute(binary, "normal", failure)
        os_suites.require(result["exit"] == 8 and "trace=ID " in result["stdout"], result)
        observations.append(result)
    first_start = os_suites.execute(binary, "disabled-first-start")
    os_suites.require(first_start["exit"] == 9, first_start)
    os_suites.require(
        "lifecycle=Closed state=Failed reason=9 trace=D " in first_start["stdout"], first_start
    )
    os_suites.require(
        "threads=0 events=0 mutexes=0 resource_calls=0 " in first_start["stdout"], first_start
    )
    observations.append(first_start)
    failed_output = os_suites.execute(binary, "output-failure")
    os_suites.require(failed_output["exit"] == 7, failed_output)
    observations.append(failed_output)
    normal = observations[0]["stdout"]
    calls = int(normal.split("resource_calls=")[1].split()[0])
    # Every actual native resource acquisition, including bootstrap and idle.
    for failure in range(1, calls + 1):
        result = os_suites.execute(binary, "normal", failure)
        os_suites.require(result["exit"] == 7 and "state=Failed" in result["stdout"], result)
        os_suites.require(
            "trace=ID " in result["stdout"] and "FORBIDDEN" not in result["stdout"],
            result,
        )
        observations.append(result)
    return observations


# Verifies: SWS_Os_00067, 00068, 00107
def check_stack(binary: Path) -> list[dict]:
    observations = []
    linux = os_suites._TARGET_ID.get() == "linux-x64-controlled-v1"
    fault_field = "signal" if linux else "exception"
    for scenario, role, code in [
        ("normal", None, None),
        ("task", "T", "C00000FD"),
        ("startup", "B", "C00000FD"),
        ("isr", "S", "C00000FD"),
        ("control", "C", "C00000FD"),
        ("backup", "D", "C00000FD"),
        ("idle", "I", "C00000FD"),
        ("boundary", "T", "C0000005"),
        ("boundary-read", "T", "C0000005"),
        ("sp-corrupt", "T", "00000000"),
    ]:
        result = os_suites.execute(binary, scenario)
        output = result["stdout"]
        if linux and role:
            code = "0000000B"
        os_suites.require(result["exit"] == (0 if role is None else 13), result)
        os_suites.require("captured=1" in output if role else "FAULT" not in output, result)
        os_suites.require("X" not in output.split("trace=")[1].split()[0], result)
        os_suites.require("D" in output.split("trace=")[1].split()[0], result)
        if role:
            os_suites.require(
                f"FAULT role={role} " in output and f"{fault_field}={code}" in output,
                result,
            )
            if linux:
                fault = next(
                    dict(field.split("=", 1) for field in line.split()[1:])
                    for line in output.splitlines()
                    if line.startswith(f"FAULT role={role} ")
                )
                native = next(
                    dict(field.split("=", 1) for field in line.split()[1:])
                    for line in output.splitlines()
                    if line.startswith(f"STACK role={role} ")
                )
                os_suites.require(
                    int(native["low"])
                    <= int(fault["address"])
                    < int(native["low"]) + int(native["guard"]),
                    result,
                )
        records = [
            dict(field.split("=", 1) for field in line.split()[1:])
            for line in output.splitlines()
            if line.startswith("STACK ")
        ]
        os_suites.require({r["role"] for r in records} == {"T", "B", "I", "S", "C", "D"}, result)
        for record in records:
            low, high, sp = (int(record[key]) for key in ["low", "high", "sp"])
            os_suites.require(low < sp < high and high - low == int(record["reserve"]), result)
            os_suites.require(
                int(record["commit"]) > 0
                and int(record["guard"]) >= 4096
                and int(record["observations"]) > 0,
                result,
            )
            if linux:
                os_suites.require(
                    int(record["altstack"]) >= 65536
                    and record["context"] == "linux-x86_64-ucontext"
                    and record["valid"] in {"0", "1"}
                    and int(record["commit"]) + int(record["guard"]) == int(record["reserve"]),
                    result,
                )
            else:
                os_suites.require(int(record["guarantee"]) >= 16384, result)
            if record["role"] != "S":
                os_suites.require(int(record["reserve"]) == 262144, result)
            if record["role"] in {"T", "B", "I"}:
                buffer_low = int(record["buffer_low"])
                buffer_high = int(record["buffer_high"])
                os_suites.require(
                    buffer_low < buffer_high and not buffer_low <= sp < buffer_high,
                    result,
                )
        observations.append(result)
    concurrent = os_suites.execute(binary, "concurrent")
    os_suites.require(concurrent["exit"] == 13, concurrent)
    fault_lines = [
        dict(field.split("=", 1) for field in line.split()[1:])
        for line in concurrent["stdout"].splitlines()
        if line.startswith("FAULT ")
    ]
    stack_lines = [
        dict(field.split("=", 1) for field in line.split()[1:])
        for line in concurrent["stdout"].splitlines()
        if line.startswith("STACK ")
    ]
    os_suites.require(bool(fault_lines), concurrent)
    os_suites.require({fault["role"] for fault in fault_lines} == {"T", "D"}, concurrent)
    for fault in fault_lines:
        os_suites.require(
            fault["role"] in {"T", "D"}
            and fault[fault_field] == ("0000000B" if linux else "C00000FD"),
            concurrent,
        )
        os_suites.require(
            any(row["tid"] == fault["tid"] and row["role"] == fault["role"] for row in stack_lines),
            concurrent,
        )
    os_suites.require("X" not in concurrent["stdout"].split("trace=")[1].split()[0], concurrent)
    observations.append(concurrent)
    double = os_suites.execute(binary, "double-control")
    os_suites.require(
        double["exit"] == 13 and "controllers_exhausted=1" in double["stdout"], double
    )
    os_suites.require(
        "FAULT role=C " in double["stdout"]
        and f"{fault_field}={'0000000B' if linux else 'C00000FD'}" in double["stdout"],
        double,
    )
    observations.append(double)
    output_failure = os_suites.execute(binary, "double-control-output")
    os_suites.require(
        output_failure["exit"] == 13 and "controllers_exhausted=1" in output_failure["stderr"],
        output_failure,
    )
    os_suites.require(
        "FAULT role=C " in output_failure["stderr"]
        and f"{fault_field}={'0000000B' if linux else 'C00000FD'}" in output_failure["stderr"],
        output_failure,
    )
    observations.append(output_failure)
    unrelated = os_suites.execute(binary, "unrelated")
    os_suites.require(
        (unrelated["exit"] == 7 if linux else unrelated["exit"] & 0xFFFFFFFF == 0xC0000005)
        and "FAULT" not in unrelated["stdout"],
        unrelated,
    )
    observations.append(unrelated)
    for scenario in ["api-suspend", "api-context", "api-resume"]:
        result = os_suites.execute(binary, scenario)
        os_suites.require(result["exit"] == 7 and "FAULT" not in result["stdout"], result)
        trace = result["stdout"].split("trace=")[1].split()[0]
        os_suites.require(
            trace == "ISRAFD" and "input_closed=1 tick_closed=1" in result["stdout"],
            result,
        )
        observations.append(result)
    for role in ["S", "T", "B", "I", "C", "D"]:
        result = os_suites.execute(binary, "normal", invalid_stack=role)
        os_suites.require(result["exit"] == 7 and "state=Failed" in result["stdout"], result)
        os_suites.require(
            "FAULT" not in result["stdout"]
            and "R" not in result["stdout"].split("trace=")[1].split()[0],
            result,
        )
        observations.append(result)
    return observations


# Verifies: SWS_Os_00092, 00093, 00239, 00299, 00368, 00808, 00809, 00810, 00812, 00813, 91019,
# 91020, 91021
def check_interrupt_pairing(binary: Path) -> list[dict]:
    service_ids = [
        128,
        129,
        130,
        131,
        132,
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
        29,
    ]
    cases = {
        "disable": (1, 1, 0, "CO"),
        "all-nested": (1, 1, 0, "NCO"),
        "os-nested": (1, 1, 0, "CNO"),
        "os-all": (1, 1, 0, "CO"),
        "all-os": (1, 1, 0, "CO"),
        "unmatched": (1, 1, 0, "CO"),
        "hook-allowed": (1, 1, 0, "CO"),
        "services-disable": (1, 1, 26, "CO"),
        "services-all": (1, 1, 26, "CO"),
        "services-os": (1, 1, 26, "CO"),
        "isr-balanced": (1, 1, 0, "CO"),
        "isr-leak-disable": (1, 1, 1, "CO"),
        "isr-leak-all": (1, 1, 1, "CO"),
        "isr-leak-os": (1, 1, 1, "CO"),
        "isr-leak-mixed": (1, 1, 1, "CO"),
        "source-retain": (1, 1, 1, "OC"),
        "source-clear": (1, 1, 1, "OC"),
        "source-enable-clear": (1, 1, 1, "OC"),
        "source-global": (1, 1, 1, "OC"),
        "source-invalid": (1, 1, 10, "CO"),
        "source-hook-reject": (1, 1, 3, "CO"),
        "source-isr": (1, 1, 0, "OQC"),
        "source-outside-isr": (1, 1, 3, "ODEC"),
        "missing-disable": (0, 1, 1, "OM"),
        "missing-all": (0, 1, 1, "OM"),
        "missing-os": (0, 1, 1, "OM"),
        "missing-mixed": (0, 1, 1, "OM"),
        "disabled-first-start": (0, 0, 0, ""),
    }
    observations = []
    for scenario, (cat1, cat2, errors, trace) in cases.items():
        startup = int(scenario != "disabled-first-start")
        reason = 9 if not startup else 0
        task = 255 if scenario.startswith("missing-") or not startup else 0
        result = os_suites.execute(binary, scenario)
        expected = (
            f"pairing scenario={scenario} startup={startup} cat1={cat1} cat2={cat2} "
            f"isr_task={task} errors={errors} trace={trace} reason={reason}"
        )
        error_expected = (
            [(9, service, "T") for service in service_ids]
            if scenario.startswith("services-")
            else [(3, service, "T") for service in [48, 49, 50, 48, 48, 48, 48, 49, 50, 50]]
            if scenario == "source-invalid"
            else [(2, service, "B") for service in [48, 49, 50]]
            if scenario == "source-hook-reject"
            else [(2, service, "S") for service in [48, 49, 50]]
            if scenario == "source-outside-isr"
            else [(5, 48, "T")]
            if scenario in ["source-retain", "source-clear", "source-enable-clear", "source-global"]
            else [(9, 252, "S")]
            if scenario.startswith("isr-leak-")
            else [(11, 253, "T")]
            if scenario.startswith("missing-")
            else []
        )
        actual = [
            (int(status), int(service), actor)
            for status, service, actor in re.findall(
                r"mask_error status=(\d+) service=(\d+) actor=([TBS])", result["stdout"]
            )
        ]
        os_suites.require(result["exit"] == reason and not result["stderr"], result)
        os_suites.require(expected in result["stdout"] and actual == error_expected, result)
        os_suites.require(
            f"lifecycle=Closed state={'Ready' if startup else 'Failed'} reason={reason}"
            in result["stdout"],
            result,
        )
        result["independent_expected_pairing"] = [cat1, cat2, task, errors, trace, reason]
        result["independent_expected_errors"] = error_expected
        observations.append(result)
    return observations


# Verifies: SWS_Os_00088, 00264, 00367, 00625, 00674, 00675, 91034
def check_calling_context(binary: Path) -> list[dict]:
    ids = [
        128,
        129,
        130,
        131,
        132,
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
        48,
        49,
        50,
        29,
    ]
    observations = []
    for scenario in [
        "startup",
        "pre",
        "post",
        "error",
        "alarm-callback",
        "shutdown",
        "startup-shutdown",
        "error-shutdown",
        "outside-isr",
    ]:
        queries = scenario in ["pre", "post", "error", "error-shutdown"]
        expected = [2] * 29
        if queries:
            expected[0] = 0
            for index in [1, 11, 15, 16]:
                expected[index] = 3
        if scenario.startswith("error"):
            error_expected = [(3, 130)]
        elif scenario == "shutdown":
            error_expected = []
        else:
            error_expected = (
                [] if scenario == "outside-isr" else [(9, service) for service in [128, 29]]
            )
            error_expected += [
                (status, service) for status, service in zip(expected, ids) if status
            ]
        reason = 8 if scenario.endswith("-shutdown") else 0
        result = os_suites.execute(binary, scenario)
        actual = [
            (int(status), int(service))
            for status, service in re.findall(
                r"matrix_error status=(\d+) service=(\d+)", result["stdout"]
            )
        ]
        summary = (
            f"calling scenario={scenario} errors={len(error_expected)} reason={reason} "
            "statuses=" + ",".join(map(str, expected))
        )
        os_suites.require(result["exit"] == reason and not result["stderr"], result)
        os_suites.require(summary in result["stdout"] and actual == error_expected, result)
        os_suites.require(
            "lifecycle=Closed" in result["stdout"] and f"reason={reason}" in result["stdout"],
            result,
        )
        result["independent_expected_statuses"] = expected
        result["independent_expected_errors"] = error_expected
        result["context_scope"] = (
            "actual configured standard Alarm callback delivered by software Counter increment"
            if scenario == "alarm-callback"
            else "no-active-ISR boundary fault injection on actual native ISR stack"
            if scenario == "outside-isr"
            else "actual standard global Hook execution"
        )
        observations.append(result)
    return observations


# Verifies: SWS_Os_00770, 00771
def check_idle_state(binary: Path) -> list[dict]:
    observations = []
    cases = {
        "valid": [(2, 29)],
        "invalid": [(2, 29), (3, 29)],
        "masked": [(2, 29), (9, 29)],
        "isr": [(2, 29)],
        "unconfigured": [],
        "host-yield": [(2, 29)],
        "long-idle": [(2, 29)],
    }
    for scenario, expected in cases.items():
        result = os_suites.execute(
            binary,
            scenario,
            timeout=25 if scenario == "long-idle" else 10,
        )
        actual = [
            (int(status), int(service))
            for status, service in re.findall(
                r"idle_error status=(\d+) service=(\d+)", result["stdout"]
            )
        ]
        rounds = 3 if scenario == "long-idle" else 1
        summary = (
            f"idle_state scenario={scenario} observed={rounds} wakes={rounds} "
            f"errors={len(expected)} reason=0"
        )
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(summary in result["stdout"] and actual == expected, result)
        os_suites.require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
        if scenario == "host-yield":
            # A spinning idle loop holds a whole host CPU and starves parallel ECU handoffs (#61).
            usage = re.search(r"idle_thread cpu_ms=(\d+) window_ms=(\d+)", result["stdout"])
            os_suites.require(
                usage is not None and int(usage[2]) >= 400 and int(usage[1]) * 2 < int(usage[2]),
                result,
            )
        result["independent_expected_errors"] = expected
        result["scope"] = (
            "single-core ignores CoreID65535; existing virtual-core no-halt idle loop runs on actual I stack then actual ISR wakes waiting automotive Task; started query remains DRAFT"
        )
        if scenario == "host-yield":
            result["scope"] += "; idle loop yields its host CPU while the Task waits"
        observations.append(result)
    return observations


# Verifies: SWS_Os_00304, 00763
def check_status_modes(directory: Path) -> list[dict]:
    invalid = os_suites.run_native(
        [
            os_suites.compiler(),
            "-std=c99",
            "-E",
            "-x",
            "c",
            "-",
            "-DOS_STATUS_EXTENDED=2",
            "-I",
            str(os_suites.TARGET / "include"),
            "-I",
            str(os_suites.ROOT / "runtime/common/include"),
        ],
        input='#include "Os_Cfg.h"\n',
        capture_output=True,
        text=True,
        timeout=20,
    )
    os_suites.require(
        invalid.returncode != 0 and "Invalid OS status configuration" in invalid.stderr,
        {"stdout": invalid.stdout, "stderr": invalid.stderr, "exit": invalid.returncode},
    )
    observations = []
    for mode in (0, 1):
        build_directory = directory / str(mode)
        build_directory.mkdir()
        binary, _ = os_suites.build(
            build_directory,
            "status_modes.c",
            (f"OS_STATUS_EXTENDED={mode}", f"EXPECTED_STATUS_EXTENDED={mode}"),
        )
        result = os_suites.execute(binary, "")
        expected = f"status_modes extended={mode} errors=9 peers=1 preserved=1 reason=0"
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(expected in result["stdout"], result)
        os_suites.require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
        observations.append(result)
    capacity_directory = directory / "standard-capacity"
    capacity_directory.mkdir()
    capacity_binary, _ = os_suites.build(
        capacity_directory, "sc1_capacity.c", ("OS_STATUS_EXTENDED=0",)
    )
    capacity = os_suites.check_capacity(capacity_binary)
    os_suites.require(len(capacity) == 18, {"capacity_vectors": len(capacity)})
    return observations


def check_entry_bodies(binary: Path) -> list[dict]:
    cases = {
        "normal": (1, 0, 1, 0, 0, "OIiWo", 0),
        "nested": (1, 1, 1, 0, 0, "OICciWo", 0),
        "cat1": (1, 0, 0, 0, 0, "OCo", 0),
        "cleanup-mask": (1, 0, 1, 0, 1, "OIiEWo", 0),
        "cleanup-resource": (1, 0, 1, 0, 1, "OIiEWo", 0),
        "alarm": (0, 0, 1, 1, 1, "OAEaWo", 0),
        "replace-owned": (0, 0, 0, 0, 0, "", 1),
    }
    observations = []
    for scenario, (parents, children, workers, alarms, errors, trace, reason) in cases.items():
        result = os_suites.execute(binary, scenario)
        expected = (
            f"entry_bodies scenario={scenario} parents={parents} children={children} "
            f"workers={workers} alarms={alarms} errors={errors} trace={trace} reason={reason}"
        )
        os_suites.require(result["exit"] == reason and not result["stderr"], result)
        os_suites.require(expected in result["stdout"], result)
        os_suites.require(
            f"lifecycle=Closed state={'Ready' if reason == 0 else 'Failed'} reason={reason}"
            in result["stdout"],
            result,
        )
        result["independent_expected"] = expected
        observations.append(result)
    for scenario in [
        "invalid-priority",
        "invalid-kernel",
        "invalid-tick",
        "invalid-cat1-resource",
        "invalid-mailbox",
    ]:
        result = os_suites.execute(binary, scenario)
        expected = f"entry_bodies rejection={scenario} status=8 started=0"
        os_suites.require(
            result["exit"] == 0 and result["stdout"] == expected and not result["stderr"], result
        )
        result["independent_expected"] = expected
        observations.append(result)
    return observations


# Verifies: SWS_Os_00263, 00809, 00810, 00814
def check_source_repetition(binary: Path) -> list[dict]:
    cases = {
        "default-enable": [(5, 49, 6, 0, 255)],
        "enable-false": [(5, 49, 6, 0, 255)],
        "enable-true": [(5, 49, 6, 1, 255)],
        "disable": [(5, 48, 6, 0, 255)],
        "disable-all": [(5, 48, 6, 0, 255)],
        "isr-enable-false": [(5, 49, 6, 0, 5)],
        "isr-enable-true": [(5, 49, 6, 1, 5)],
        "isr-disable": [(5, 48, 6, 0, 5)],
        "clear-repeat": [],
        "invalid-kernel": [(3, 49, 1, 1, 255)],
        "invalid-unconfigured": [(3, 49, 31, 1, 255)],
        "unconfigured": [],
    }
    observations = []
    for scenario, expected_errors in cases.items():
        result = os_suites.execute(binary, scenario)
        parent = int(scenario.startswith("isr-"))
        trace = "PpD" if parent else "D"
        expected = (
            f"source_repeat scenario={scenario} deliveries=1 parents={parent} "
            f"errors={len(expected_errors)} trace={trace} reason=0"
        )
        actual = [
            tuple(map(int, row))
            for row in re.findall(
                r"source_repeat_error status=(\d+) service=(\d+) id=(\d+) clear=(\d+) caller=(\d+)",
                result["stdout"],
            )
        ]
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(expected in result["stdout"] and actual == expected_errors, result)
        os_suites.require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
        result["independent_expected"] = expected
        result["independent_errors"] = expected_errors
        observations.append(result)
    return observations


def check_nonstatus_errors(binary: Path) -> list[dict]:
    observations = []
    for scenario in [
        "task",
        "isr",
        "cat1",
        "startup",
        "pre",
        "post",
        "shutdown",
        "alarm",
        "error",
        "unconfigured",
    ]:
        result = os_suites.execute(binary, scenario)
        errors = 0 if scenario == "unconfigured" else 1
        expected = f"nonstatus scenario={scenario} probes=1 errors={errors} snapshot=pass reason=0"
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(expected in result["stdout"], result)
        os_suites.require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
        result["independent_expected"] = expected
        result["scope"] = (
            "Real native caller/Hook; ignored void/scalar services never report; StatusType ActivateTask retains one typed error and ErrorHook snapshot"
        )
        observations.append(result)
    return observations


def check_counter_types(binary: Path) -> list[dict]:
    observations = []
    for scenario, errors in [("configured", 9), ("unconfigured", 0)]:
        result = os_suites.execute(binary, scenario)
        expected = (
            f"counter_types scenario={scenario} checks=9 errors={errors} value=7 other=0 reason=0"
        )
        os_suites.require(
            result["exit"] == 0 and not result["stderr"] and expected in result["stdout"], result
        )
        os_suites.require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
        result["independent_expected"] = expected
        observations.append(result)
    for field in ("counter", "system", "alarm", "increment", "schedule"):
        for value in ("256", "65536", "max"):
            scenario = field + "-" + value
            result = os_suites.execute(binary, scenario)
            expected = f"counter_rejection scenario={scenario} status={8 if field == 'counter' else 3} configured=0"
            os_suites.require(
                result["exit"] == 0 and not result["stderr"] and result["stdout"] == expected,
                result,
            )
            result["independent_expected"] = expected
            observations.append(result)
    return observations


# Verifies: SWS_Os_00263, 00511, 00515, 00812, 00813
def check_nested_interrupts(binary: Path) -> list[dict]:
    # Literal expected ordering is independent of source IDs and the native
    # dispatch implementation. All entries execute actual installed callbacks.
    cases = {
        "nested": (1, 1, 1, 3, "APCGcpHB", []),
        "native-call": (1, 1, 1, 3, "APCGcpHB", []),
        "equal": (1, 0, 1, 1, "APpCcHB", []),
        "lower": (1, 0, 1, 1, "APpCcHB", []),
        "priority-order": (1, 1, 0, 1, "ACPGB", []),
        "resources": (1, 1, 1, 3, "APCGcpHB", [(6, 5, 134)]),
        "resource-leak": (1, 1, 1, 3, "APCGcpHB", [(6, 5, 134), (6, 6, 252)]),
        "ceiling": (1, 1, 1, 3, "APCGcpHB", [(6, 5, 134)]),
        "task-ceiling": (1, 0, 1, 1, "ACcHB", [(6, 5, 134)]),
        "mask-all": (1, 1, 1, 2, "APGCcpHB", []),
        "mask-os": (1, 1, 1, 2, "APGCcpHB", []),
        "mask-cat1-leak": (1, 1, 1, 2, "APGCcpHB", []),
        "child-mask-leak": (1, 0, 1, 2, "APCcpHB", [(6, 9, 252)]),
        "hook": (1, 1, 1, 2, "APEGeCcpHB", [(20, 3, 129)]),
        "cat1-outer": (1, 1, 1, 2, "APCcpTGHB", []),
        "source-enable": (1, 0, 1, 2, "APCcpHB", []),
        "source-clear": (1, 0, 1, 2, "APDCcpHB", []),
        "source-clear-pending": (1, 0, 1, 2, "APDCcpHB", []),
        "maximum": (0, 0, 1, 30, "A" + "<" * 30 + ">" * 30 + "HB", []),
    }
    observations = []
    for scenario, (children, grandchildren, helpers, maximum, trace, errors) in cases.items():
        result = os_suites.execute(binary, scenario)
        expected = (
            f"nested scenario={scenario} children={children} grandchildren={grandchildren} "
            f"helpers={helpers} errors={len(errors)} depth=0 maximum={maximum} "
            f"trace={trace} reason=0"
        )
        actual_errors = [
            tuple(map(int, values))
            for values in re.findall(
                r"nested_error isr=(\d+) status=(\d+) service=(\d+)", result["stdout"]
            )
        ]
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(expected in result["stdout"] and actual_errors == errors, result)
        os_suites.require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
        os_suites.require(
            len(re.findall(r"^STACK role=S ", result["stdout"], re.MULTILINE)) == 1, result
        )
        result["independent_expected"] = expected
        result["independent_errors"] = errors
        observations.append(result)
    for rejection in ("priority", "yield", "tick", "category", "resource", "ceiling", "input"):
        scenario = "reject-" + rejection
        result = os_suites.execute(binary, scenario)
        expected = f"nested_rejection scenario={scenario} status=8 configured=0"
        os_suites.require(
            result["exit"] == 0 and not result["stderr"] and result["stdout"] == expected, result
        )
        result["independent_expected"] = expected
        observations.append(result)
    return observations


# Verifies: SWS_Os_00369
def check_isr_cleanup(binary: Path) -> list[dict]:
    cases = {
        "single": (1, 6, 6, "AIRPHB"),
        "nested": (1, 6, 6, "AIRPHB"),
        "maximum": (1, 6, 6, "AIRPHB"),
        "disable": (2, 9, 6, "AIDRPHB"),
        "all": (2, 9, 6, "AIDRPHB"),
        "os": (2, 9, 6, "AIDRPHB"),
        "mixed": (2, 9, 6, "AIDRPHB"),
        "unconfigured": (0, 0, 0, "AIPHB"),
        "unconfigured-mixed": (0, 0, 0, "AIPHB"),
        "balanced": (0, 0, 0, "AIPHB"),
    }
    observations = []
    for scenario, (errors, first, last, trace) in cases.items():
        result = os_suites.execute(binary, scenario)
        expected = (
            f"isr_cleanup scenario={scenario} probes=1 helpers=1 errors={errors} "
            f"first={first} last={last} trace={trace} reason=0"
        )
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(expected in result["stdout"], result)
        os_suites.require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
        result["independent_expected_cleanup"] = [1, 1, errors, first, last, trace]
        observations.append(result)
    return observations


# Verifies: SWS_Os_00052, 00069, 00070
def check_returned_task(binary: Path) -> list[dict]:
    observations = []
    cases = {
        "basic": (1, 1, 0, "p0Aeq0p2M"),
        "extended": (1, 1, 0, "p0Aeq0p2M"),
        "resources": (1, 1, 1, "p0Aeq0p1Hq1p2M"),
        "internal": (1, 1, 1, "p0Aeq0p1Hq1p2M"),
        "queued": (3, 3, 0, "p0Aeq0p0Beq0p0Ceq0p2M"),
        "queued-resources": (3, 3, 1, "p0Aeq0p1Hq1p0Beq0p0Ceq0p2M"),
        "unconfigured": (1, 0, 0, "AM"),
    }
    for scenario, (entries, errors, helper, trace) in cases.items():
        result = os_suites.execute(binary, scenario)
        expected = (
            f"returned scenario={scenario} entries={entries} errors={errors} "
            f"helper={helper} status={11 if errors else 0} "
            f"service={253 if errors else 0} trace={trace} reason=0"
        )
        os_suites.require(result["exit"] == 0 and not result["stderr"], result)
        os_suites.require(expected in result["stdout"], result)
        os_suites.require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
        result["independent_expected_activation_cleanup"] = [entries, errors, helper, trace]
        observations.append(result)
    for scenario, context in [("assert-pre", "p"), ("assert-post", "q")]:
        result = os_suites.execute(binary, scenario)
        os_suites.require(result["exit"] == 7, result)
        os_suites.require(result["stderr"] == f"hook_assertion context={context}", result)
        os_suites.require("returned scenario=" not in result["stdout"], result)
        observations.append(result)
    return observations
