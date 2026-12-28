"""Bare-metal ARM Cortex-M cross-compilation, static Flash/RAM budget, host-header leak,
and QEMU hardware interrupt preemption gate.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from autosar_tooling import ROOT
from autosar_tooling.c_standard import include_scope, lex, strip_comments_and_splices

POLICY_SCHEMA = "autra-baremetal-budget-policy-v1"
REPORT_SCHEMA = "autra-baremetal-budget-report-v1"
DEFAULT_BAREMETAL_DIR = ROOT / "tests" / "baremetal" / "cortex-m"
DEFAULT_BUDGET_POLICY = DEFAULT_BAREMETAL_DIR / "budget.json"
DEFAULT_LINKER_SCRIPT = DEFAULT_BAREMETAL_DIR / "mps2_an386.ld"
S32K144_BUDGET_POLICY = DEFAULT_BAREMETAL_DIR / "budget_s32k144.json"
S32K144_LINKER_SCRIPT = DEFAULT_BAREMETAL_DIR / "s32k144.ld"
DEFAULT_QEMU_TIMEOUT_SECONDS = 15.0
ALLOWED_FLOAT_ABIS: tuple[str, ...] = ("soft", "softfp", "hard")


@dataclass(frozen=True)
class TargetProfile:
    name: str
    cpu: str
    fpu: str | None
    float_abi: str
    machine: str
    policy_path: Path
    linker_script: Path
    default_run_qemu: bool


TARGET_PROFILES: dict[str, TargetProfile] = {
    "s32k144": TargetProfile(
        name="s32k144",
        cpu="cortex-m4",
        fpu="fpv4-sp-d16",
        float_abi="hard",
        machine="s32k144",
        policy_path=S32K144_BUDGET_POLICY,
        linker_script=S32K144_LINKER_SCRIPT,
        default_run_qemu=False,
    ),
}

REQUIRED_PROBE_CHECKS: tuple[str, ...] = (
    "SYSTICK_PENDSV",
    "NVIC_BASEPRI_PREEMPT",
    "SCHM_PRIMASK_PRESERVE",
    "SCHM_REVERSE_NESTING",
    "SCHM_CAT1_CAT2_ISR_MUTEX",
    "BSW_SMOKE",
    "STACK_BOUNDARY",
    "OS_SHUTDOWN_HALT",
)

OSEKNM_CHECKS = ("OSEKNM_INIT", "OSEKNM_ALIVE", "OSEKNM_RING", "OSEKNM_PREPARE", "OSEKNM_SLEEP")

FORBIDDEN_HOST_BASENAMES: frozenset[str] = frozenset(
    {
        # POSIX host headers
        "pthread.h",
        "unistd.h",
        "fcntl.h",
        "signal.h",
        "dlfcn.h",
        "mqueue.h",
        "semaphore.h",
        "poll.h",
        "termios.h",
        "sched.h",
        "dirent.h",
        "spawn.h",
        "ucontext.h",
        "execinfo.h",
        "syslog.h",
        "netdb.h",
        "ifaddrs.h",
        # Win32 host headers
        "windows.h",
        "winsock2.h",
        "ws2tcpip.h",
        "process.h",
        "synchapi.h",
        "winbase.h",
        "winnt.h",
        "io.h",
        "direct.h",
        "intrin.h",
        # Autra host-simulation and FreeRTOS host glue headers
        "os_host.h",
        "os_hostio.h",
        "os_hosttypes.h",
        "os_hostlinux.h",
        "os_hostlinuxtypes.h",
        "os_hostwindows.h",
        "os_windows.h",
        "freertos.h",
        "freertosconfig.h",
        "ecu_hostbatch.h",
        "ecu_hostbridge.h",
        "ecu_hostgodown.h",
        "can_hostlock.h",
        "fls_hoststorecontrol.h",
        "det_externals.h",
    }
)

FORBIDDEN_POSIX_SYS_HEADERS: frozenset[str] = frozenset(
    {
        "sys/mman.h",
        "sys/socket.h",
        "sys/wait.h",
        "sys/ioctl.h",
        "sys/stat.h",
        "sys/time.h",
        "sys/select.h",
        "sys/epoll.h",
        "sys/eventfd.h",
        "sys/syscall.h",
        "sys/utsname.h",
        "sys/resource.h",
        "sys/ipc.h",
        "sys/shm.h",
        "sys/un.h",
        "sys/uio.h",
        "sys/prctl.h",
        "sys/ptrace.h",
        "sys/mount.h",
        "sys/file.h",
        "sys/fcntl.h",
        "sys/signal.h",
        "sys/termios.h",
    }
)

FORBIDDEN_HOST_PATH_MARKERS: tuple[tuple[str, str], ...] = (
    ("netinet/", "POSIX netinet/* host header"),
    ("arpa/", "POSIX arpa/* host header"),
    ("linux/", "Linux kernel/UAPI host header"),
    ("runtime/os/src/host/", "Autra host OS implementation header"),
    ("third_party/freertos/", "Host FreeRTOS kernel header"),
)

_SIZE_HEADER_RE = re.compile(r"^(.+?)(?:\s+\(ex\s+([^)]+)\))?\s*:\s*$")
_SIZE_SECTION_RE = re.compile(r"^(\S+)\s+(\d+)\s+(\d+)\s*$")
_MAP_SECTION_RE = re.compile(
    r"^(\.[A-Za-z0-9_.-]+)\s+0x([0-9a-fA-F]+)\s+0x([0-9a-fA-F]+)(?:\s+load address\s+0x[0-9a-fA-F]+)?\s*$"
)
_MAP_SECTION_NAME_ONLY_RE = re.compile(r"^(\.[A-Za-z0-9_.-]+)\s*$")
_MAP_SECTION_CONT_RE = re.compile(
    r"^\s+0x([0-9a-fA-F]+)\s+0x([0-9a-fA-F]+)(?:\s+load address\s+0x[0-9a-fA-F]+)?\s*$"
)
_NINJA_DEPS_TARGET_RE = re.compile(r"^([^:\s][^:]*):\s+#deps\s+\d+")


@dataclass(frozen=True)
class HeaderLeak:
    source: str
    header: str
    reason: str
    line: int | None = None

    def to_dict(self) -> dict[str, object]:
        data: dict[str, object] = {
            "source": self.source,
            "header": self.header,
            "reason": self.reason,
        }
        if self.line is not None:
            data["line"] = self.line
        return data


@dataclass(frozen=True)
class SectionFootprint:
    name: str
    text: int = 0
    rodata: int = 0
    data: int = 0
    bss: int = 0
    stack: int = 0

    @property
    def flash_bytes(self) -> int:
        return self.text + self.rodata + self.data

    @property
    def ram_bytes(self) -> int:
        return self.data + self.bss

    def add(self, other: SectionFootprint) -> SectionFootprint:
        return SectionFootprint(
            name=self.name,
            text=self.text + other.text,
            rodata=self.rodata + other.rodata,
            data=self.data + other.data,
            bss=self.bss + other.bss,
            stack=self.stack + other.stack,
        )

    def to_dict(self) -> dict[str, object]:
        return {
            "name": self.name,
            "textBytes": self.text,
            "rodataBytes": self.rodata,
            "dataBytes": self.data,
            "bssBytes": self.bss,
            "stackBytes": self.stack,
            "flashBytes": self.flash_bytes,
            "ramBytes": self.ram_bytes,
        }


@dataclass(frozen=True)
class BudgetEvaluation:
    passed: bool
    modules: list[dict[str, object]]
    stack_totals: dict[str, int]
    firmware_totals: dict[str, int]
    map_summary: dict[str, int]
    violations: list[str]
    missing_modules: list[str]

    def to_dict(self) -> dict[str, object]:
        return {
            "passed": self.passed,
            "modules": self.modules,
            "stackTotals": self.stack_totals,
            "firmwareTotals": self.firmware_totals,
            "mapSummary": self.map_summary,
            "violations": self.violations,
            "missingModules": self.missing_modules,
        }


@dataclass(frozen=True)
class ProbeCheck:
    name: str
    passed: bool
    metrics: dict[str, str]

    def to_dict(self) -> dict[str, object]:
        return {
            "name": self.name,
            "passed": self.passed,
            "metrics": self.metrics,
        }


@dataclass(frozen=True)
class ProbeEvaluation:
    passed: bool
    exit_code: int
    timed_out: bool
    checks: dict[str, ProbeCheck]
    faults: list[str]
    errors: list[str]
    raw_output: str

    def to_dict(self) -> dict[str, object]:
        return {
            "passed": self.passed,
            "exitCode": self.exit_code,
            "timedOut": self.timed_out,
            "checks": {name: check.to_dict() for name, check in sorted(self.checks.items())},
            "faults": self.faults,
            "errors": self.errors,
        }


def is_forbidden_host_header(header_path: str) -> str | None:
    """Return a diagnostic reason when a header path violates bare-metal host isolation."""
    normalized = header_path.replace("\\", "/").strip().strip('<>"')
    if not normalized:
        return None
    lower = normalized.lower()
    basename = lower.rsplit("/", 1)[-1]
    if basename in FORBIDDEN_HOST_BASENAMES:
        return f"forbidden host header '{normalized}'"
    for sys_hdr in FORBIDDEN_POSIX_SYS_HEADERS:
        if lower == sys_hdr or lower.endswith(f"/{sys_hdr}"):
            return f"POSIX {sys_hdr} host header '{normalized}'"
    for marker, reason in FORBIDDEN_HOST_PATH_MARKERS:
        if lower.startswith(marker) or f"/{marker}" in lower:
            return f"{reason} '{normalized}'"
    return None


def parse_depfile_headers(text: str) -> dict[str, list[str]]:
    """Parse either `ninja -t deps` output or GNU Make `.d` dependency files."""
    if _NINJA_DEPS_TARGET_RE.search(text):
        deps: dict[str, list[str]] = {}
        current: str | None = None
        for raw_line in text.splitlines():
            match = _NINJA_DEPS_TARGET_RE.match(raw_line)
            if match:
                current = match.group(1).strip()
                deps.setdefault(current, [])
                continue
            if current is not None and raw_line.startswith((" ", "\t")):
                entry = raw_line.strip()
                if entry:
                    deps[current].append(entry)
            elif not raw_line.strip():
                current = None
        return deps

    unwrapped = re.sub(r"\\\r?\n", " ", text)
    deps = {}
    for raw_line in unwrapped.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or ":" not in line:
            continue
        target, rhs = line.split(":", 1)
        items = [token for token in rhs.strip().split() if token]
        if items:
            deps[target.strip()] = items
    return deps


def check_depfile_host_leaks(deps: dict[str, list[str]]) -> list[HeaderLeak]:
    """Check compiler-recorded header dependencies for POSIX/Win32 or host-glue leaks."""
    seen: set[tuple[str, str]] = set()
    leaks: list[HeaderLeak] = []
    for target, headers in sorted(deps.items()):
        for header in headers:
            reason = is_forbidden_host_header(header)
            if reason is None:
                continue
            key = (target, header)
            if key not in seen:
                seen.add(key)
                leaks.append(HeaderLeak(source=target, header=header, reason=reason))
    return leaks


TARGET_SOURCE_SUFFIXES = frozenset({".c", ".h", ".inc"})


def scan_source_includes(paths: Sequence[Path], *, root: Path = ROOT) -> list[HeaderLeak]:
    """Static `#include` scan over C/H/INC files for forbidden POSIX/Win32/host headers."""
    leaks: list[HeaderLeak] = []
    for path in sorted(paths, key=lambda item: item.as_posix()):
        if not path.is_file() or path.suffix not in TARGET_SOURCE_SUFFIXES:
            continue
        try:
            rel = path.resolve().relative_to(root.resolve()).as_posix()
        except ValueError:
            rel = path.as_posix()
        raw_text = path.read_text(encoding="utf-8", errors="replace")
        cleaned = strip_comments_and_splices(raw_text)
        for token in lex(cleaned):
            if not token.text.lstrip().startswith("#"):
                continue
            included = include_scope(token.text)
            if included is None:
                continue
            header = included[10:-1]
            reason = is_forbidden_host_header(header)
            if reason is not None:
                line = cleaned.count("\n", 0, token.start) + 1
                leaks.append(HeaderLeak(source=rel, header=header, reason=reason, line=line))
    return leaks


def classify_section_kind(section_name: str) -> str | None:
    """Map an ELF section name into text, rodata, data, bss, stack, or ignored (None)."""
    if section_name in {
        ".isr_vector",
        ".text",
        ".rte_code",
        ".os_code",
        ".init",
        ".fini",
        ".glue_7",
        ".glue_7t",
    }:
        return "text"
    if section_name.startswith((".text.", ".rte_code.", ".os_code.")):
        return "text"
    if section_name in {".rodata", ".data.rel.ro"} or section_name.startswith(
        (".rodata.", ".data.rel.ro.")
    ):
        return "rodata"
    if section_name == ".data" or section_name.startswith(".data."):
        return "data"
    if section_name in {".bss", ".os_vec", "COMMON"} or section_name.startswith(
        (".bss.", ".os_vec.")
    ):
        return "bss"
    if section_name == ".stack" or section_name.startswith(".stack."):
        return "stack"
    return None


def parse_size_sysv(output: str) -> dict[str, SectionFootprint]:
    """Parse `arm-none-eabi-size -A` (SysV format) output for archives, objects, or ELFs."""
    footprints: dict[str, SectionFootprint] = {}
    current_name: str | None = None
    counts: dict[str, int] = {"text": 0, "rodata": 0, "data": 0, "bss": 0, "stack": 0}

    def flush() -> None:
        if current_name is not None:
            footprints[current_name] = SectionFootprint(
                name=current_name,
                text=counts["text"],
                rodata=counts["rodata"],
                data=counts["data"],
                bss=counts["bss"],
                stack=counts["stack"],
            )

    for raw_line in output.splitlines():
        line = raw_line.strip()
        if not line or line.startswith(("section", "Total")):
            continue
        header_match = _SIZE_HEADER_RE.match(line)
        if header_match and not _SIZE_SECTION_RE.match(line):
            flush()
            current_name = header_match.group(1).strip()
            counts = {"text": 0, "rodata": 0, "data": 0, "bss": 0, "stack": 0}
            continue
        section_match = _SIZE_SECTION_RE.match(line)
        if section_match and current_name is not None:
            kind = classify_section_kind(section_match.group(1))
            if kind is not None:
                counts[kind] += int(section_match.group(2))
    flush()
    return footprints


def parse_gnu_ld_map(map_text: str) -> dict[str, int]:
    """Parse top-level output section totals from a GNU ld `.map` file."""
    totals = {"text": 0, "rodata": 0, "data": 0, "bss": 0, "stack": 0}
    in_memory_map = False
    pending_section: str | None = None

    for raw_line in map_text.splitlines():
        if raw_line.startswith("Linker script and memory map"):
            in_memory_map = True
            pending_section = None
            continue
        if not in_memory_map:
            continue
        if raw_line.startswith("Cross Reference Table"):
            break

        if pending_section is not None:
            cont = _MAP_SECTION_CONT_RE.match(raw_line)
            if cont:
                kind = classify_section_kind(pending_section)
                if kind is not None:
                    totals[kind] += int(cont.group(2), 16)
                pending_section = None
                continue
            pending_section = None

        match = _MAP_SECTION_RE.match(raw_line)
        if match:
            kind = classify_section_kind(match.group(1))
            if kind is not None:
                totals[kind] += int(match.group(3), 16)
            continue

        name_only = _MAP_SECTION_NAME_ONLY_RE.match(raw_line)
        if name_only:
            pending_section = name_only.group(1)

    return {
        "textBytes": totals["text"],
        "rodataBytes": totals["rodata"],
        "dataBytes": totals["data"],
        "bssBytes": totals["bss"],
        "stackBytes": totals["stack"],
        "flashBytes": totals["text"] + totals["rodata"] + totals["data"],
        "ramBytes": totals["data"] + totals["bss"],
    }


def classify_object_module(object_name: str, *, gendata: bool = False) -> str:
    """Group compiled object file names into logical AUTOSAR module buckets."""
    if gendata:
        return "autra_gendata"
    base = object_name.replace("\\", "/").rsplit("/", 1)[-1]
    for suffix in (".c.obj", ".c.o", ".obj", ".o", ".c"):
        if base.endswith(suffix):
            base = base[: -len(suffix)]
            break
    if base.endswith("_PBcfg") or base in {"Rte", "SchM_Main"}:
        return "autra_gendata"
    if base in {"startup", "cortex_m_port", "baremetal_stubs", "probe_main"}:
        return "baremetal_probe"
    if base.startswith("Crc_"):
        return "Crc"
    return base.split("_", 1)[0]


def aggregate_module_footprints(
    stack_objects: dict[str, SectionFootprint],
    *,
    gendata_objects: dict[str, SectionFootprint] | None = None,
) -> dict[str, SectionFootprint]:
    """Aggregate per-object section footprints into per-module Flash/RAM totals."""
    modules: dict[str, SectionFootprint] = {}
    for obj_name, footprint in stack_objects.items():
        module = classify_object_module(obj_name, gendata=False)
        existing = modules.get(module, SectionFootprint(name=module))
        modules[module] = existing.add(footprint)
    if gendata_objects:
        for obj_name, footprint in gendata_objects.items():
            module = classify_object_module(obj_name, gendata=True)
            existing = modules.get(module, SectionFootprint(name=module))
            modules[module] = existing.add(footprint)
    return dict(sorted(modules.items()))


def load_budget_policy(path: Path = DEFAULT_BUDGET_POLICY) -> dict[str, object]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("schema") != POLICY_SCHEMA:
        raise ValueError(f"{path}: expected schema {POLICY_SCHEMA!r}")
    return data


def evaluate_budget(
    module_footprints: dict[str, SectionFootprint],
    firmware_footprint: SectionFootprint,
    policy: dict[str, object],
    *,
    map_summary: dict[str, int] | None = None,
) -> BudgetEvaluation:
    """Validate per-module and total Flash/RAM static memory usage against policy limits."""
    target = policy["target"]
    total_limits = policy["totalLimits"]
    default_limit = policy["defaultModuleLimit"]
    module_limits = policy.get("moduleLimits", {})
    required_modules = list(policy.get("requiredModules", []))

    violations: list[str] = []
    missing_modules = [name for name in required_modules if name not in module_footprints]
    for name in missing_modules:
        violations.append(f"required module '{name}' missing from cross-compiled static footprint")

    module_rows: list[dict[str, object]] = []
    stack_total = SectionFootprint(name="stack_total")
    for name, footprint in sorted(module_footprints.items()):
        stack_total = stack_total.add(footprint)
        limit = module_limits.get(name, default_limit)
        flash_limit = int(limit["flashMaxBytes"])
        ram_limit = int(limit["ramMaxBytes"])
        mod_ok = True
        if footprint.flash_bytes > flash_limit:
            mod_ok = False
            violations.append(
                f"module {name} Flash {footprint.flash_bytes} B exceeds budget {flash_limit} B"
            )
        if footprint.ram_bytes > ram_limit:
            mod_ok = False
            violations.append(
                f"module {name} RAM {footprint.ram_bytes} B exceeds budget {ram_limit} B"
            )
        row = footprint.to_dict()
        row["flashLimitBytes"] = flash_limit
        row["ramLimitBytes"] = ram_limit
        row["passed"] = mod_ok
        module_rows.append(row)

    stack_flash_limit = int(total_limits["stackFlashMaxBytes"])
    stack_ram_limit = int(total_limits["stackRamMaxBytes"])
    fw_flash_limit = int(total_limits["firmwareFlashMaxBytes"])
    fw_ram_limit = int(total_limits["firmwareRamMaxBytes"])
    flash_capacity = int(target["flashCapacityBytes"])
    ram_capacity = int(target["ramCapacityBytes"])

    if stack_total.flash_bytes > stack_flash_limit:
        violations.append(
            f"total stack Flash {stack_total.flash_bytes} B exceeds budget {stack_flash_limit} B"
        )
    if stack_total.flash_bytes > flash_capacity:
        violations.append(
            f"total stack Flash {stack_total.flash_bytes} B exceeds target capacity {flash_capacity} B"
        )
    if stack_total.ram_bytes > stack_ram_limit:
        violations.append(
            f"total stack RAM {stack_total.ram_bytes} B exceeds budget {stack_ram_limit} B"
        )
    if stack_total.ram_bytes > ram_capacity:
        violations.append(
            f"total stack RAM {stack_total.ram_bytes} B exceeds target capacity {ram_capacity} B"
        )
    if firmware_footprint.flash_bytes > fw_flash_limit:
        violations.append(
            f"probe firmware Flash {firmware_footprint.flash_bytes} B exceeds budget {fw_flash_limit} B"
        )
    if firmware_footprint.flash_bytes > flash_capacity:
        violations.append(
            f"probe firmware Flash {firmware_footprint.flash_bytes} B exceeds target capacity {flash_capacity} B"
        )
    if firmware_footprint.ram_bytes > fw_ram_limit:
        violations.append(
            f"probe firmware RAM {firmware_footprint.ram_bytes} B exceeds budget {fw_ram_limit} B"
        )
    if (firmware_footprint.ram_bytes + firmware_footprint.stack) > ram_capacity:
        violations.append(
            f"probe firmware RAM+stack {firmware_footprint.ram_bytes + firmware_footprint.stack} B "
            f"exceeds target capacity {ram_capacity} B"
        )

    resolved_map = map_summary or {
        "textBytes": firmware_footprint.text,
        "rodataBytes": firmware_footprint.rodata,
        "dataBytes": firmware_footprint.data,
        "bssBytes": firmware_footprint.bss,
        "stackBytes": firmware_footprint.stack,
        "flashBytes": firmware_footprint.flash_bytes,
        "ramBytes": firmware_footprint.ram_bytes,
    }
    if map_summary is not None:
        if map_summary["flashBytes"] != firmware_footprint.flash_bytes:
            violations.append(
                f"ELF/map Flash mismatch: size={firmware_footprint.flash_bytes} B vs "
                f"map={map_summary['flashBytes']} B"
            )
        if map_summary["ramBytes"] != firmware_footprint.ram_bytes:
            violations.append(
                f"ELF/map RAM mismatch: size={firmware_footprint.ram_bytes} B vs "
                f"map={map_summary['ramBytes']} B"
            )

    return BudgetEvaluation(
        passed=not violations,
        modules=module_rows,
        stack_totals={
            "textBytes": stack_total.text,
            "rodataBytes": stack_total.rodata,
            "dataBytes": stack_total.data,
            "bssBytes": stack_total.bss,
            "flashBytes": stack_total.flash_bytes,
            "ramBytes": stack_total.ram_bytes,
            "flashLimitBytes": stack_flash_limit,
            "ramLimitBytes": stack_ram_limit,
        },
        firmware_totals={
            "textBytes": firmware_footprint.text,
            "rodataBytes": firmware_footprint.rodata,
            "dataBytes": firmware_footprint.data,
            "bssBytes": firmware_footprint.bss,
            "stackBytes": firmware_footprint.stack,
            "flashBytes": firmware_footprint.flash_bytes,
            "ramBytes": firmware_footprint.ram_bytes,
            "flashLimitBytes": fw_flash_limit,
            "ramLimitBytes": fw_ram_limit,
            "flashCapacityBytes": flash_capacity,
            "ramCapacityBytes": ram_capacity,
        },
        map_summary=resolved_map,
        violations=violations,
        missing_modules=missing_modules,
    )


def _parse_kv_pairs(tokens: Sequence[str]) -> dict[str, str]:
    pairs: dict[str, str] = {}
    for token in tokens:
        if "=" in token:
            key, value = token.split("=", 1)
            pairs[key] = value
    return pairs


def parse_probe_output(
    stdout: str, exit_code: int, *, timed_out: bool = False, oseknm: bool = False
) -> ProbeEvaluation:
    """Parse structured QEMU UART0 probe output and enforce all required assertions."""
    required_checks = OSEKNM_CHECKS if oseknm else REQUIRED_PROBE_CHECKS
    saw_begin = False
    saw_summary = False
    summary_passed = False
    summary_metrics: dict[str, str] = {}
    checks: dict[str, ProbeCheck] = {}
    faults: list[str] = []
    errors: list[str] = []

    if timed_out:
        errors.append("QEMU probe timed out before reaching PROBE_SUMMARY")

    for raw_line in stdout.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        parts = line.split()
        tag = parts[0]
        if tag == "PROBE_BEGIN":
            if oseknm and (saw_begin or parts != ["PROBE_BEGIN", "target=oseknm"]):
                errors.append(f"unexpected OsekNm start marker: {line}")
            saw_begin = True
        elif tag == "PROBE_FAULT":
            faults.append(line)
        elif tag == "CHECK" and len(parts) >= 3:
            name = parts[1]
            status = parts[2]
            if status not in {"PASS", "FAIL"}:
                errors.append(f"malformed CHECK status for {name}: {status!r}")
                continue
            if oseknm and (not saw_begin or saw_summary):
                errors.append(f"OsekNm check outside probe: {line}")
            if name in checks:
                errors.append(f"duplicate probe check '{name}'")
            checks[name] = ProbeCheck(
                name=name,
                passed=(status == "PASS"),
                metrics=_parse_kv_pairs(parts[3:]),
            )
        elif tag == "PROBE_SUMMARY" and len(parts) >= 2:
            if oseknm and saw_summary:
                errors.append("duplicate OsekNm summary")
            saw_summary = True
            summary_passed = parts[1] == "PASS"
            summary_metrics = _parse_kv_pairs(parts[2:])

    if exit_code != 0:
        errors.append(f"QEMU probe exited with non-zero status {exit_code}")
    if not saw_begin:
        errors.append("missing PROBE_BEGIN marker in UART0 output")
    if not saw_summary:
        errors.append("missing PROBE_SUMMARY marker in UART0 output")
    elif not summary_passed:
        errors.append("PROBE_SUMMARY reported FAIL")

    for fault in faults:
        errors.append(f"hardware/runtime fault observed: {fault}")

    if oseknm and tuple(checks) != OSEKNM_CHECKS:
        errors.append(f"unexpected OsekNm check sequence: {list(checks)}")
    for required in required_checks:
        item = checks.get(required)
        if item is None:
            errors.append(f"missing required probe check '{required}'")
        elif not item.passed:
            errors.append(f"probe check '{required}' reported FAIL ({item.metrics})")

    stack_check = checks.get("STACK_BOUNDARY")
    if stack_check is not None and stack_check.passed:
        for prefix in ("msp", "task_a", "task_b"):
            used_raw = stack_check.metrics.get(f"{prefix}_used")
            total_raw = stack_check.metrics.get(f"{prefix}_total")
            if used_raw is None or total_raw is None:
                errors.append(f"STACK_BOUNDARY missing {prefix}_used/{prefix}_total telemetry")
                continue
            try:
                used = int(used_raw)
                total = int(total_raw)
            except ValueError:
                errors.append(f"STACK_BOUNDARY non-integer metrics for {prefix}")
                continue
            if used <= 0 or used >= total:
                errors.append(
                    f"STACK_BOUNDARY out-of-bounds watermark for {prefix}: used={used}, total={total}"
                )

    shutdown_check = checks.get("OS_SHUTDOWN_HALT")
    if shutdown_check is not None and shutdown_check.passed:
        if shutdown_check.metrics.get("primask") != "1":
            errors.append(
                f"OS_SHUTDOWN_HALT expected primask=1, got {shutdown_check.metrics.get('primask')!r}"
            )
        if shutdown_check.metrics.get("irq0") != "0" or shutdown_check.metrics.get("irq1") != "0":
            errors.append(
                "OS_SHUTDOWN_HALT expected irq0=0 and irq1=0 after ShutdownHook return "
                f"(got irq0={shutdown_check.metrics.get('irq0')!r}, "
                f"irq1={shutdown_check.metrics.get('irq1')!r})"
            )
        halt_iters_raw = shutdown_check.metrics.get("halt_iters")
        try:
            halt_iters = int(halt_iters_raw) if halt_iters_raw is not None else 0
        except ValueError:
            halt_iters = 0
        if halt_iters < 2:
            errors.append(
                f"OS_SHUTDOWN_HALT expected halt_iters>=2 proving endless WFI loop entry (got {halt_iters_raw!r})"
            )

    if saw_summary:
        expected_passed = str(len(required_checks))
        if summary_metrics.get("failed") != "0":
            errors.append(f"PROBE_SUMMARY failed count != 0 ({summary_metrics.get('failed')!r})")
        if summary_metrics.get("passed") != expected_passed:
            errors.append(
                f"PROBE_SUMMARY passed count {summary_metrics.get('passed')!r} != {expected_passed}"
            )

    return ProbeEvaluation(
        passed=not errors,
        exit_code=exit_code,
        timed_out=timed_out,
        checks=checks,
        faults=faults,
        errors=errors,
        raw_output=stdout,
    )


def run_qemu_probe(
    elf_path: Path,
    *,
    machine: str = "mps2-an386",
    cpu: str = "cortex-m4",
    timeout_seconds: float = DEFAULT_QEMU_TIMEOUT_SECONDS,
    qemu_binary: str | None = None,
    oseknm: bool = False,
) -> ProbeEvaluation:
    """Execute the bare-metal Cortex-M ELF in QEMU and validate all hardware assertions."""
    qemu = qemu_binary or shutil.which("qemu-system-arm")
    if not qemu:
        raise FileNotFoundError("qemu-system-arm not found on PATH")
    command = [
        qemu,
        "-M",
        machine,
        "-cpu",
        cpu,
        "-nographic",
        "-monitor",
        "none",
        "-serial",
        "stdio",
        "-semihosting-config",
        "enable=on,target=native",
        "-kernel",
        str(elf_path),
    ]
    try:
        completed = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=timeout_seconds,
            check=False,
        )
        combined = completed.stdout
        if completed.stderr.strip():
            combined = f"{combined}\n{completed.stderr}" if combined else completed.stderr
        return parse_probe_output(combined, completed.returncode, timed_out=False, oseknm=oseknm)
    except subprocess.TimeoutExpired as error:
        stdout_text = (
            error.stdout.decode("utf-8", errors="replace")
            if isinstance(error.stdout, bytes)
            else (error.stdout or "")
        )
        return parse_probe_output(stdout_text, -1, timed_out=True, oseknm=oseknm)


def render_summary_markdown(
    budget: BudgetEvaluation,
    probe: ProbeEvaluation | None,
    leaks: list[HeaderLeak],
    *,
    cpu: str,
    machine: str,
    fpu: str | None = None,
    float_abi: str = "soft",
    profile: str | None = None,
    oseknm: bool = False,
) -> str:
    """Render a concise GitHub Step Summary Markdown table for budget and QEMU results."""
    required_checks = OSEKNM_CHECKS if oseknm else REQUIRED_PROBE_CHECKS
    target_parts = ["OsekNm" if oseknm else "StandardEcu", cpu]
    if fpu:
        target_parts.append(fpu)
    if float_abi != "soft":
        target_parts.append(float_abi)
    target_parts.append(machine)
    target_label = " / ".join(target_parts)
    if profile and profile != machine:
        target_label = f"{profile}: {target_label}"
    lines = [
        f"## Bare-Metal Cortex-M Probe & Static Memory Budget (`{target_label}`)",
        "",
        f"- **Host-header leak gate**: {'PASS (0 leaks)' if not leaks else f'FAIL ({len(leaks)} leaks)'}",
        f"- **Static Flash/RAM budget gate**: {'PASS' if budget.passed else 'FAIL'}",
    ]
    if probe is not None:
        lines.append(
            f"- **QEMU {'OsekNm protocol' if oseknm else 'hardware preemption'} gate**: {'PASS' if probe.passed else 'FAIL'} "
            f"(exit={probe.exit_code}, checks={sum(1 for c in probe.checks.values() if c.passed)}/{len(required_checks)})"
        )
    lines.extend(
        [
            "",
            "### Linked Probe Image (`autra_baremetal_probe.elf`)",
            "",
            "| Metric | Measured (Bytes) | Budget Limit (Bytes) | Target Capacity (Bytes) |",
            "| --- | ---: | ---: | ---: |",
            (
                f"| Flash (`.isr_vector` + `.text` + `.rodata` + `.data`) | {budget.firmware_totals['flashBytes']} | "
                f"{budget.firmware_totals['flashLimitBytes']} | {budget.firmware_totals['flashCapacityBytes']} |"
            ),
            (
                f"| RAM (`.data` + `.bss`) | {budget.firmware_totals['ramBytes']} | "
                f"{budget.firmware_totals['ramLimitBytes']} | {budget.firmware_totals['ramCapacityBytes']} |"
            ),
            (
                f"| Reserved MSP Stack (`.stack`) | {budget.firmware_totals['stackBytes']} | — | "
                f"{budget.firmware_totals['ramCapacityBytes']} |"
            ),
            "",
            "### Per-Module Static Footprint (16 BSW + 2 MCAL + `autra_gendata`)",
            "",
            "| Module | `.text` | `.rodata` | `.data` | `.bss` | Flash (B) | RAM (B) | Status |",
            "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
        ]
    )
    for row in budget.modules:
        status = "PASS" if row["passed"] else "FAIL"
        lines.append(
            f"| `{row['name']}` | {row['textBytes']} | {row['rodataBytes']} | {row['dataBytes']} | "
            f"{row['bssBytes']} | {row['flashBytes']} / {row['flashLimitBytes']} | "
            f"{row['ramBytes']} / {row['ramLimitBytes']} | {status} |"
        )
    lines.append(
        f"| **Total Core Stack** | **{budget.stack_totals['textBytes']}** | "
        f"**{budget.stack_totals['rodataBytes']}** | **{budget.stack_totals['dataBytes']}** | "
        f"**{budget.stack_totals['bssBytes']}** | "
        f"**{budget.stack_totals['flashBytes']} / {budget.stack_totals['flashLimitBytes']}** | "
        f"**{budget.stack_totals['ramBytes']} / {budget.stack_totals['ramLimitBytes']}** | "
        f"{'PASS' if budget.passed else 'FAIL'} |"
    )

    if probe is not None:
        lines.extend(
            [
                "",
                "### QEMU Generated OsekNm"
                if oseknm
                else "### QEMU Hardware Preemption & Stack Boundary Checks",
                "",
                "| Check | Status | Telemetry |",
                "| --- | --- | --- |",
            ]
        )
        for name in required_checks:
            item = probe.checks.get(name)
            if item is None:
                lines.append(f"| `{name}` | MISSING | — |")
            else:
                telemetry = ", ".join(f"`{k}={v}`" for k, v in item.metrics.items())
                lines.append(
                    f"| `{name}` | {'PASS' if item.passed else 'FAIL'} | {telemetry or '—'} |"
                )

    lines.extend(
        [
            "",
            (
                "> **Scope boundary**: Generated OsekNm with a simulated CAN driver. No physical bus or MCU."
                if oseknm
                else "> **Scope boundary**: Validates ARMv7-M ABI, zero POSIX/Win32 header leakage, static Flash/RAM budgets, "
                "NVIC/BASEPRI preemption, unified PRIMASK nested SchM (Task/Cat1/Cat2), SWS_Os_00425 ShutdownOS halt, "
                "and MSP/PSP stack boundaries under QEMU. Physical MCU boards, hardware CAN error frames/Bus-Off, on-chip "
                "Data Flash RWW stalls, and transceiver sleep/wake current remain deferred to M5 physical hardware validation."
            ),
            "",
        ]
    )
    return "\n".join(lines)


def _run_checked(
    command: list[str], *, cwd: Path | None = None
) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(command, cwd=cwd, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise RuntimeError(
            f"command failed (exit {result.returncode}): {' '.join(command)}\n"
            f"stdout:\n{result.stdout}\nstderr:\n{result.stderr}"
        )
    return result


def collect_target_source_paths(gendata_dir: Path | None) -> list[Path]:
    paths: list[Path] = []
    for base in (
        ROOT / "runtime" / "bsw",
        ROOT / "runtime" / "mcal",
        ROOT / "runtime" / "ports",
        DEFAULT_BAREMETAL_DIR,
    ):
        if base.is_dir():
            paths.extend(
                p for p in base.rglob("*") if p.is_file() and p.suffix in TARGET_SOURCE_SUFFIXES
            )
    if gendata_dir is not None and (gendata_dir / "generated").is_dir():
        paths.extend(
            p
            for p in (gendata_dir / "generated").rglob("*")
            if p.is_file() and p.suffix in TARGET_SOURCE_SUFFIXES
        )
    return sorted(set(paths))


def resolve_run_config(
    *,
    profile: str | None = None,
    cpu: str | None = None,
    fpu: str | None = None,
    float_abi: str | None = None,
    machine: str | None = None,
    policy_path: Path | None = None,
    linker_script: Path | None = None,
    no_qemu: bool = False,
) -> tuple[str, str | None, str, str, Path, Path, bool]:
    """Resolve effective target compilation, linker, policy, and QEMU settings."""
    if profile is not None:
        if profile not in TARGET_PROFILES:
            raise ValueError(f"Unsupported baremetal profile: {profile!r}")
        spec = TARGET_PROFILES[profile]
        resolved_cpu = cpu or spec.cpu
        resolved_fpu = fpu if fpu is not None else spec.fpu
        resolved_float_abi = float_abi or spec.float_abi
        resolved_machine = machine or spec.machine
        resolved_policy = policy_path or spec.policy_path
        resolved_linker = linker_script or spec.linker_script
        resolved_run_qemu = (not no_qemu) and spec.default_run_qemu
    else:
        resolved_cpu = cpu or "cortex-m4"
        resolved_fpu = fpu
        resolved_float_abi = float_abi or "soft"
        resolved_machine = machine or "mps2-an386"
        resolved_policy = policy_path or DEFAULT_BUDGET_POLICY
        resolved_linker = linker_script or DEFAULT_LINKER_SCRIPT
        resolved_run_qemu = not no_qemu

    if resolved_float_abi not in ALLOWED_FLOAT_ABIS:
        raise ValueError(
            f"Unsupported float ABI {resolved_float_abi!r}; expected one of {ALLOWED_FLOAT_ABIS}"
        )
    if resolved_float_abi != "soft" and not resolved_fpu:
        raise ValueError(
            f"--float-abi {resolved_float_abi} requires --fpu (for example --fpu fpv4-sp-d16)"
        )
    return (
        resolved_cpu,
        resolved_fpu,
        resolved_float_abi,
        resolved_machine,
        resolved_policy,
        resolved_linker,
        resolved_run_qemu,
    )


def run_baremetal_gate(
    *,
    gendata_dir: Path,
    build_dir: Path,
    policy_path: Path = DEFAULT_BUDGET_POLICY,
    cpu: str = "cortex-m4",
    fpu: str | None = None,
    float_abi: str = "soft",
    machine: str = "mps2-an386",
    linker_script: Path | None = None,
    profile: str | None = None,
    run_qemu: bool = True,
    timeout_seconds: float = DEFAULT_QEMU_TIMEOUT_SECONDS,
    report_json: Path | None = None,
    summary_md: Path | None = None,
    oseknm: bool = False,
) -> int:
    """Configure, cross-compile, audit host headers, gate Flash/RAM budgets, and run QEMU."""
    if float_abi not in ALLOWED_FLOAT_ABIS:
        print(
            f"baremetal: unsupported float ABI {float_abi!r}; expected one of {ALLOWED_FLOAT_ABIS}",
            file=sys.stderr,
        )
        return 2
    if float_abi != "soft" and not fpu:
        print(
            f"baremetal: --float-abi {float_abi} requires --fpu (e.g. fpv4-sp-d16)",
            file=sys.stderr,
        )
        return 2

    cmake = shutil.which("cmake")
    ninja = shutil.which("ninja")
    arm_size = shutil.which("arm-none-eabi-size")
    if not cmake or not ninja or not arm_size:
        print(
            "baremetal: cmake, ninja, and arm-none-eabi-size are required on PATH",
            file=sys.stderr,
        )
        return 2

    toolchain = DEFAULT_BAREMETAL_DIR / "arm-none-eabi-toolchain.cmake"
    if build_dir.exists():
        shutil.rmtree(build_dir)
    build_dir.mkdir(parents=True, exist_ok=True)

    cmake_args = [
        cmake,
        "-S",
        str(DEFAULT_BAREMETAL_DIR),
        "-B",
        str(build_dir),
        "-G",
        "Ninja",
        f"-DCMAKE_TOOLCHAIN_FILE={toolchain}",
        f"-DAUTRA_ARM_CPU={cpu}",
        f"-DAUTRA_ARM_FLOAT_ABI={float_abi}",
        f"-DAUTRA_OSEKNM_PROBE={int(oseknm)}",
        f"-DAUTRA_GENDATA_DIR={gendata_dir.resolve()}",
    ]
    if fpu:
        cmake_args.append(f"-DAUTRA_ARM_FPU={fpu}")
    if linker_script is not None:
        cmake_args.append(f"-DAUTRA_LINKER_SCRIPT={linker_script.resolve()}")

    _run_checked(cmake_args)
    _run_checked([cmake, "--build", str(build_dir)])

    ninja_deps = _run_checked([ninja, "-C", str(build_dir), "-t", "deps"]).stdout
    dep_leaks = check_depfile_host_leaks(parse_depfile_headers(ninja_deps))
    static_leaks = scan_source_includes(collect_target_source_paths(gendata_dir))
    all_leaks = [*dep_leaks, *static_leaks]

    stack_archive = build_dir / "libautra_bsw_mcal_stack.a"
    gendata_archive = build_dir / "libautra_gendata_archive.a"
    probe_elf = build_dir / "autra_baremetal_probe.elf"
    probe_map = build_dir / "autra_baremetal_probe.map"

    stack_size_out = _run_checked([arm_size, "-A", str(stack_archive)]).stdout
    gendata_size_out = _run_checked([arm_size, "-A", str(gendata_archive)]).stdout
    elf_size_out = _run_checked([arm_size, "-A", str(probe_elf)]).stdout

    stack_objects = parse_size_sysv(stack_size_out)
    gendata_objects = parse_size_sysv(gendata_size_out)
    elf_footprints = parse_size_sysv(elf_size_out)
    if len(elf_footprints) != 1:
        raise RuntimeError(
            f"Expected one ELF entry from arm-none-eabi-size, got {list(elf_footprints)}"
        )
    firmware_footprint = next(iter(elf_footprints.values()))
    map_summary = parse_gnu_ld_map(probe_map.read_text(encoding="utf-8"))

    policy = load_budget_policy(policy_path)
    module_footprints = aggregate_module_footprints(stack_objects, gendata_objects=gendata_objects)
    budget = evaluate_budget(module_footprints, firmware_footprint, policy, map_summary=map_summary)

    probe: ProbeEvaluation | None = None
    if run_qemu:
        probe = run_qemu_probe(
            probe_elf,
            machine=machine,
            cpu=cpu,
            timeout_seconds=timeout_seconds,
            oseknm=oseknm,
        )

    passed = (not all_leaks) and budget.passed and (probe is None or probe.passed)
    report: dict[str, object] = {
        "schema": REPORT_SCHEMA,
        "scenario": "OsekNm" if oseknm else "StandardEcu",
        "cpu": cpu,
        "fpu": fpu,
        "floatAbi": float_abi,
        "machine": machine,
        "passed": passed,
        "headerLeaks": [leak.to_dict() for leak in all_leaks],
        "budget": budget.to_dict(),
        "probe": probe.to_dict() if probe is not None else None,
    }
    if profile is not None:
        report["profile"] = profile
    if report_json is not None:
        report_json.parent.mkdir(parents=True, exist_ok=True)
        report_json.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    summary = render_summary_markdown(
        budget,
        probe,
        all_leaks,
        cpu=cpu,
        machine=machine,
        fpu=fpu,
        float_abi=float_abi,
        profile=profile,
        oseknm=oseknm,
    )
    print(summary)
    if summary_md is not None:
        summary_md.parent.mkdir(parents=True, exist_ok=True)
        with summary_md.open("a", encoding="utf-8") as handle:
            handle.write(summary)

    if all_leaks:
        for leak in all_leaks:
            print(f"HOST HEADER LEAK: {leak.source}: {leak.reason}", file=sys.stderr)
    for violation in budget.violations:
        print(f"BUDGET VIOLATION: {violation}", file=sys.stderr)
    if probe is not None and not probe.passed:
        print("QEMU PROBE OUTPUT:\n" + probe.raw_output, file=sys.stderr)
        for error in probe.errors:
            print(f"PROBE FAILURE: {error}", file=sys.stderr)

    return 0 if passed else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="subcommand", required=True)

    run_cmd = subparsers.add_parser(
        "run", help="Cross-compile, audit headers/budgets, and execute QEMU Cortex-M probe"
    )
    run_cmd.add_argument("--gendata-dir", type=Path, required=True)
    run_cmd.add_argument("--build-dir", type=Path, required=True)
    run_cmd.add_argument(
        "--profile",
        choices=tuple(sorted(TARGET_PROFILES)),
        default=None,
        help="Optional target preset (e.g. 's32k144' for Cortex-M4F hard-float 512 KiB PFlash / 60 KiB SRAM)",
    )
    run_cmd.add_argument("--policy", type=Path, default=None)
    run_cmd.add_argument("--cpu", default=None, choices=("cortex-m4", "cortex-m7"))
    run_cmd.add_argument("--fpu", default=None, help="Optional ARM FPU option (e.g. fpv4-sp-d16)")
    run_cmd.add_argument("--float-abi", default=None, choices=ALLOWED_FLOAT_ABIS)
    run_cmd.add_argument("--machine", default=None)
    run_cmd.add_argument("--linker-script", type=Path, default=None)
    run_cmd.add_argument(
        "--oseknm", action="store_true", help="Use the generated OsekNm protocol probe"
    )
    run_cmd.add_argument("--no-qemu", action="store_true", help="Cross-compile and budget only")
    run_cmd.add_argument("--timeout", type=float, default=DEFAULT_QEMU_TIMEOUT_SECONDS)
    run_cmd.add_argument("--report-json", type=Path)
    run_cmd.add_argument("--summary-md", type=Path)

    scan_cmd = subparsers.add_parser(
        "scan-headers",
        help="Static scan of target BSW/MCAL/baremetal/GenData sources for POSIX/Win32 host headers",
    )
    scan_cmd.add_argument("--gendata-dir", type=Path)

    args = parser.parse_args(argv)
    if args.subcommand == "scan-headers":
        leaks = scan_source_includes(collect_target_source_paths(args.gendata_dir))
        if leaks:
            for leak in leaks:
                loc = f":{leak.line}" if leak.line is not None else ""
                print(f"{leak.source}{loc}: {leak.reason}", file=sys.stderr)
            return 1
        print("Bare-metal static host-header scan passed (0 leaks).")
        return 0

    if args.subcommand == "run":
        try:
            cpu, fpu, float_abi, machine, policy_path, linker_script, run_qemu = resolve_run_config(
                profile=args.profile,
                cpu=args.cpu,
                fpu=args.fpu,
                float_abi=args.float_abi,
                machine=args.machine,
                policy_path=args.policy,
                linker_script=args.linker_script,
                no_qemu=args.no_qemu,
            )
        except ValueError as error:
            print(f"baremetal: {error}", file=sys.stderr)
            return 2

        summary_target = args.summary_md
        if summary_target is None and os.environ.get("GITHUB_STEP_SUMMARY"):
            summary_target = Path(os.environ["GITHUB_STEP_SUMMARY"])
        return run_baremetal_gate(
            gendata_dir=args.gendata_dir,
            build_dir=args.build_dir,
            policy_path=policy_path,
            cpu=cpu,
            fpu=fpu,
            float_abi=float_abi,
            machine=machine,
            linker_script=linker_script,
            profile=args.profile,
            run_qemu=run_qemu,
            timeout_seconds=args.timeout,
            report_json=args.report_json,
            summary_md=summary_target,
            oseknm=args.oseknm,
        )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
