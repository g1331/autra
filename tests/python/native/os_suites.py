"""Independent native C99 consumers of the controlled automotive OS.

`test_os_suites.py` runs each suite. The mainline counter-service test in
`core/tests` calls this file with a generated project:
``python os_suites.py counter-service <directory> <project> <counter>``.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path

from autosar_tooling import ROOT
from autosar_tooling.c_standard import (
    function,
    is_comment,
    lex,
    verify_memory_mapping_pattern,
)
from autosar_tooling.process.owner import Owner, OwnershipError
from autosar_tooling.process.process import OwnedProcess, ProcessSpec

KERNEL = ROOT / "third_party/freertos"
TARGET = ROOT / "runtime/os"

LIFECYCLE_SUITES = ("port-restart", "lifecycle", "stack", "returned-task", "idle-state")
SCHEDULING_SUITES = (
    "activation",
    "finish",
    "resources",
    "events",
    "capacity",
    "sc1-timing",
    "task-hooks",
)
TIME_SUITES = ("time", "counter-types")
INTERRUPT_SUITES = (
    "interrupt-pairing",
    "isr-cleanup",
    "nested-interrupts",
    "source-repetition",
    "vector-section",
)
CONTRACT_SUITES = (
    "public-types",
    "public-compatibility",
    "error-hooks",
    "nonstatus-errors",
    "entry-bodies",
    "memory-mapping",
    "status-modes",
    "calling-context",
)
SUITES = (*LIFECYCLE_SUITES, *SCHEDULING_SUITES, *TIME_SUITES, *INTERRUPT_SUITES, *CONTRACT_SUITES)


@dataclass(frozen=True)
class NativeSession:
    owner: Owner | None
    workspace: Path
    suite: str


_SESSION: ContextVar[NativeSession | None] = ContextVar("os_native_session", default=None)
_TARGET_ID: ContextVar[str] = ContextVar("os_target", default="windows-x64-controlled-v1")


@contextmanager
def native_session(workspace: Path, suite: str) -> Iterator[None]:
    inherited = os.name != "nt" and os.environ.get("ECU_OWNER_SOCKET") is not None
    owner = None if os.name == "nt" else Owner.inherited() if inherited else Owner.start()
    token = _SESSION.set(NativeSession(owner, workspace, suite))
    try:
        yield
    finally:
        _SESSION.reset(token)
        if owner is not None and not inherited:
            owner.close()


@contextmanager
def retained_workspace(output_directory: Path | None = None) -> Iterator[Path]:
    if output_directory is not None:
        output_directory.mkdir(mode=0o700, parents=True, exist_ok=False)
        workspace = output_directory.resolve()
    elif os.name == "nt":
        parent = Path(tempfile.gettempdir())
    else:
        parent = Path.home() / ".cache" / "autosar-os"
        parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if parent.is_symlink() or parent.stat().st_mode & 0o077:
            raise OwnershipError(f"Native OS artifact root must be private: {parent}")
    if output_directory is None:
        workspace = Path(tempfile.mkdtemp(prefix="autosar-os-", dir=parent))
    try:
        yield workspace
    except BaseException:
        print(f"os_suite_artifacts={workspace}", file=sys.stderr, flush=True)
        raise
    else:
        if output_directory is None:
            shutil.rmtree(workspace)


def run_native(
    argv: list[str],
    *,
    cwd: Path | None = None,
    env: dict[str, str] | None = None,
    timeout: int = 180,
    check: bool = False,
    input: str | None = None,
    capture_output: bool = True,
    text: bool = True,
) -> subprocess.CompletedProcess[str]:
    """Launch one bounded argv; log capture remains private until suite success."""
    session = _SESSION.get()
    if session is None:
        raise OwnershipError("Native OS command requires a live owner session")
    if not capture_output and not check:
        raise ValueError("A native observation must capture or check its result")
    if input is not None and not text:
        raise ValueError("Native OS compiler input must be text")
    args = [str(argument) for argument in argv]
    if input is not None:
        if args.count("-") != 1:
            raise ValueError("Native compiler input requires one stdin source operand")
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            suffix=".c",
            prefix="native-input-",
            dir=session.workspace,
            delete=False,
        ) as source:
            source.write(input)
            args[args.index("-")] = source.name
    executable = shutil.which(args[0]) if not Path(args[0]).is_absolute() else args[0]
    if executable is None:
        raise FileNotFoundError(f"Native OS executable not found: {args[0]}")
    args[0] = str(Path(executable).resolve())
    stage = f"os:{session.suite}:{Path(args[0]).name}"
    spec = ProcessSpec.seconds(
        args,
        Path(cwd or ROOT).resolve(),
        timeout,
        session.workspace,
        stage,
        env,
    )
    result = OwnedProcess(spec, owner=session.owner).wait()
    for log in (result.stdout, result.stderr):
        if log.stat().st_size > 1_048_576:
            raise OwnershipError(f"{stage}: capture exceeded 1 MiB: {log}")
    stdout = result.stdout.read_text(encoding="utf-8")
    stderr = result.stderr.read_text(encoding="utf-8")
    if result.status != "exited" or result.exit_code is None or (check and result.exit_code != 0):
        # The logs go with the workspace, so the message carries what the process wrote.
        raise OwnershipError(
            f"{stage}: argv={args!r} deadline_ns={spec.deadline_ns} "
            f"status={result.status} exit_code={result.exit_code}\n"
            f"stdout:\n{stdout}\nstderr:\n{stderr}"
        )
    return subprocess.CompletedProcess(args, result.exit_code, stdout, stderr)


def verify_sources(kernel: Path = KERNEL) -> dict:
    manifest = json.loads((kernel / "source-manifest.json").read_text(encoding="utf-8"))
    if manifest["commit"] != "054e14f3397023aa83813a65aa065fc4597d481b":
        raise ValueError("fixed kernel identity mismatch")
    for name, expected in manifest["files"].items():
        if hashlib.sha256((kernel / name).read_bytes()).hexdigest() != expected:
            raise ValueError(f"kernel digest mismatch: {name}")
    if manifest["license"] != "MIT":
        raise ValueError("kernel license mismatch")
    if _TARGET_ID.get() == "linux-x64-controlled-v1":
        posix = json.loads((kernel / "posix-source-manifest.json").read_text(encoding="utf-8"))
        if (
            posix["commit"] != manifest["commit"]
            or posix["archive_sha256"] != manifest["archive_sha256"]
            or posix["license"] != manifest["license"]
        ):
            raise ValueError("fixed POSIX port identity mismatch")
        for name, expected in posix["files"].items():
            if hashlib.sha256((kernel / name).read_bytes()).hexdigest() != expected:
                raise ValueError(f"POSIX port digest mismatch: {name}")
    return manifest


def binutils_tool(name: str, cc: str | None = None) -> Path:
    configured = os.environ.get(f"AUTOSAR_{name.upper()}")
    if configured:
        return Path(configured)
    if not os.environ.get("AUTOSAR_CC"):
        resolved = shutil.which(name)
        if resolved:
            return Path(resolved)
    compiler_name = cc or os.environ.get("AUTOSAR_CC", "gcc")
    executable = Path(shutil.which(compiler_name) or compiler_name)
    return executable.parent / (name + executable.suffix)


def compiler(target: str | None = None) -> str:
    target = target or _TARGET_ID.get()
    cc = os.environ.get("AUTOSAR_CC") or shutil.which("gcc") or "gcc"
    run_native([cc, "--version"], capture_output=True, text=True, check=True, timeout=30)
    machine = run_native(
        [cc, "-dumpmachine"], capture_output=True, text=True, check=True, timeout=30
    )
    expected_triple = (
        "x86_64-linux-gnu" if target == "linux-x64-controlled-v1" else "x86_64-w64-mingw32"
    )
    triple = machine.stdout.strip()
    if os.environ.get("AUTOSAR_C_COVERAGE") == "1":
        triple = triple.replace("x86_64-pc-linux-gnu", "x86_64-linux-gnu")
    if triple != expected_triple:
        raise ValueError(
            f"native OS compiler target triple mismatch: got {machine.stdout.strip()}, expected {expected_triple}"
        )
    return cc


def compiler_description(identity: str) -> str:
    # argv[0] spelling/case is not compiler identity; vendor/release and the
    # actual executable digest are independently pinned.
    return identity.partition(" ")[2]


def verify_vector_section(binary: Path, tool: Path) -> None:
    sections = run_native(
        [str(tool), "-h", str(binary)], capture_output=True, text=True, check=True
    ).stdout
    matches = list(
        re.finditer(
            r"^\s*(\d+)\s+\.os_vec\s+([0-9a-fA-F]+)[^\n]*\n([^\n]+)",
            sections,
            re.MULTILINE,
        )
    )
    if len(matches) != 1 or int(matches[0][2], 16) != 32 * 8:
        raise ValueError("native interrupt vector section is missing or has the wrong size")
    flags = matches[0][3]
    if "DATA" not in flags or "READONLY" in flags or "ALLOC" not in flags:
        raise ValueError("native interrupt vector section must be writable allocated data")
    symbols = run_native(
        [str(tool), "-t", str(binary)], capture_output=True, text=True, check=True
    ).stdout
    if _TARGET_ID.get() == "linux-x64-controlled-v1":
        tables = re.findall(
            r"^[0-9a-fA-F]+\s+g\s+O\s+\.os_vec\s+([0-9a-fA-F]+)\s+Os_InterruptVectorTable$",
            symbols,
            re.MULTILINE,
        )
        if len(tables) != 1 or int(tables[0], 16) != 32 * 8:
            raise ValueError("ELF interrupt vector symbol is not in .os_vec")
    else:
        tables = list(
            re.finditer(
                r"\(sec\s+(\d+)\)[^\n]*\s0x([0-9a-fA-F]+)\s+Os_InterruptVectorTable$",
                symbols,
                re.MULTILINE,
            )
        )
        if (
            len(tables) != 1
            or int(tables[0][1]) != int(matches[0][1]) + 1
            or int(tables[0][2], 16) != 0
        ):
            raise ValueError("PE interrupt vector table is not in its dedicated section")


def sanitizer_flags() -> list[str]:
    """GCC sanitizers named by AUTOSAR_SANITIZE (`thread`, or `address,undefined`); each report fails."""
    kinds = os.environ.get("AUTOSAR_SANITIZE")
    return (
        [f"-fsanitize={kinds}", "-fno-sanitize-recover=all", "-fno-omit-frame-pointer", "-g"]
        if kinds
        else []
    )


def _runtime_compile_inputs(
    target: Path,
    copied: Path,
    linux: bool,
    defines: tuple[str, ...],
    host_failure_injection: bool,
    harness: str,
) -> tuple[list[str], list[Path]]:
    native_sources = (
        [
            target / "src/host/linux/Os_StackLinux.c",
            target / "src/host/linux/Os_HostLinux.c",
            target / "src/host/linux/Os_LinuxNative.c",
            copied / "portable/ThirdParty/GCC/Posix/port.c",
        ]
        if linux
        else [
            target / "src/host/windows/Os_Stack.c",
            target / "src/host/windows/Os_HostWindows.c",
            copied / "portable/MSVC-MingW/port.c",
        ]
    )
    flags = [
        *sanitizer_flags(),
        *(["-D" + value for value in defines]),
        *(["-DOS_HOST_FAILURE_TESTS"] if host_failure_injection else []),
        "-std=c99",
        "-O1",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-fexceptions",
        *(["-pthread"] if linux else []),
        "-I",
        str(target),
        "-I",
        str(target / "include"),
        "-I",
        str(target / "src"),
        "-I",
        str(target / "src/host/common"),
        "-I",
        str(target / ("src/host/linux" if linux else "src/host/windows")),
        "-I",
        str(ROOT / "runtime/common/include"),
        "-I",
        str(ROOT / "runtime/host/include"),
        "-I",
        str(copied / "include"),
        "-I",
        str(copied / ("portable/ThirdParty/GCC/Posix" if linux else "portable/MSVC-MingW")),
    ]
    harness_defines = {
        "native_stack.c": "-DOS_STACK_TESTS",
        "activation.c": "-DOS_ACTIVATION_TESTS",
        "finish_chain.c": "-DOS_FINISH_TESTS",
        "resource_preemption.c": "-DOS_RESOURCE_TESTS",
        "event_wakeup.c": "-DOS_EVENT_TESTS",
        "controlled_time.c": "-DOS_TIME_TESTS",
        "idle_state.c": "-DOS_IDLE_TESTS",
    }
    if harness in harness_defines:
        flags.insert(0, harness_defines[harness])
    runtime_sources = [
        target / "src/Os.c",
        target / "src/Os_Error.c",
        target / "src/Arti.c",
        target / "src/Os_Arti.c",
        target / "src/Os_ArtiServices.c",
        target / "src/Os_Interrupt.c",
        target / "src/Os_Event.c",
        target / "src/Os_IsrState.c",
        target / "src/Os_Lifecycle.c",
        target / "src/Os_Resource.c",
        target / "src/Os_TaskQueue.c",
        target / f"src/host/{'linux' if linux else 'windows'}/Os_PortRestart.c",
        target / "src/host/common/Os_HostIo.c",
        target / "src/host/common/Os_HostServices.c",
        target / "src/Os_Vector.c",
        *native_sources,
        target / "src/Os_Mailbox.c",
        target / "src/Os_Time.c",
        target / "src/Os_Schedule.c",
        ROOT / "core/tests/fixtures/os/os_no_consumer_hooks.c",
        copied / "tasks.c",
        copied / "list.c",
        copied / "queue.c",
    ]
    return flags, runtime_sources


def compile_runtime_objects(
    directory: Path,
    harness: str = "lifecycle.c",
    defines: tuple[str, ...] = (),
    target: Path | None = None,
    host_failure_injection: bool = True,
    kernel: Path | None = None,
) -> tuple[Path, ...]:
    """Compile the unchanged OS and FreeRTOS TUs once for multi-variant harnesses."""
    target = TARGET if target is None else target
    if kernel is None:
        verify_sources()
    cc = compiler()
    copied = KERNEL if kernel is None else kernel
    linux = _TARGET_ID.get() == "linux-x64-controlled-v1"
    flags, runtime_sources = _runtime_compile_inputs(
        target,
        copied,
        linux,
        defines,
        host_failure_injection,
        harness,
    )
    coverage_flags = (
        ["-fprofile-instr-generate", "-fprofile-update=atomic", "-fcoverage-mapping"]
        if linux and target == TARGET and os.environ.get("AUTOSAR_C_COVERAGE") == "1"
        else []
    )
    directory.mkdir(parents=True, exist_ok=True)
    command = [cc, *coverage_flags, *flags, "-c", *(str(source) for source in runtime_sources)]
    compiled = run_native(command, cwd=directory, capture_output=True, text=True, check=False)
    if compiled.returncode:
        raise RuntimeError(f"OS C99 object build failed:\n{compiled.stdout}{compiled.stderr}")
    return tuple(directory / f"{source.stem}.o" for source in runtime_sources)


def build(
    directory: Path,
    harness: str = "lifecycle.c",
    defines: tuple[str, ...] = (),
    target: Path | None = None,
    extra_sources: tuple[Path, ...] = (),
    host_failure_injection: bool = True,
    link_flags: tuple[str, ...] = (),
    kernel: Path | None = None,
    runtime_objects: tuple[Path, ...] | None = None,
) -> tuple[Path, dict]:
    target = TARGET if target is None else target
    if kernel is None:
        verify_sources()
    cc = compiler()
    copied = KERNEL if kernel is None else kernel
    linux = _TARGET_ID.get() == "linux-x64-controlled-v1"
    binary = directory / ("os_harness" if linux else "os_harness.exe")
    flags, runtime_sources = _runtime_compile_inputs(
        target,
        copied,
        linux,
        defines,
        host_failure_injection,
        harness,
    )
    runtime_inputs = (
        [str(obj) for obj in runtime_objects]
        if runtime_objects is not None
        else [str(source) for source in runtime_sources]
    )
    command = [
        cc,
        # The selected runtime already provides host services, including when linking objects.
        *(str(source) for source in extra_sources if source.name != "Os_HostServices.c"),
        *flags,
        *runtime_inputs,
        str(target / "tests" / harness),
        *link_flags,
        *(["-pthread"] if linux else ["-lwinmm"]),
        "-o",
        str(binary),
    ]
    if linux and target == TARGET and os.environ.get("AUTOSAR_C_COVERAGE") == "1":
        command[1:1] = [
            "-fprofile-instr-generate",
            "-fprofile-update=atomic",
            "-fcoverage-mapping",
            "-Wl,--wrap=_exit",
            str(ROOT / "core/tests/fixtures/os/gcov_exit.c"),
        ]
        if harness == "lifecycle.c":
            command.insert(1, "-DAUTOSAR_GCOV_DISABLED_FIRST_START")
    compiled = run_native(command, capture_output=True, text=True, check=False)
    if compiled.returncode:
        raise RuntimeError(f"OS C99 build failed:\n{compiled.stdout}{compiled.stderr}")
    tool = binutils_tool("objdump", cc)
    symbols = run_native(
        [str(tool), "-t", str(binary)], capture_output=True, text=True, check=True
    ).stdout
    if not linux and "__emutls" in symbols:
        raise ValueError("native exception path requires PE TLS without emutls allocation")
    verify_vector_section(binary, tool)
    return binary, {"command": command}


def execute(
    binary: Path,
    scenario: str,
    failure: int | str = 0,
    invalid_stack: str = "",
    timeout: int = 10,
) -> dict:
    env = dict(os.environ)
    env.pop("AUTOSAR_OS_FAIL_RESOURCE", None)
    env.pop("AUTOSAR_OS_BAD_GUARANTEE", None)
    if invalid_stack:
        env["AUTOSAR_OS_BAD_GUARANTEE"] = invalid_stack
    if failure:
        env["AUTOSAR_OS_FAIL_RESOURCE"] = str(failure)
    result = run_native(
        [str(binary), scenario],
        env=env,
        timeout=timeout,
        capture_output=True,
        text=True,
        check=False,
    )
    observation = {
        "scenario": scenario,
        "failure": failure,
        "invalid_stack": invalid_stack,
        "exit": result.returncode,
        "stdout": result.stdout.strip(),
        "stderr": result.stderr.strip(),
    }
    if os.environ.get("AUTOSAR_SANITIZE"):
        output = observation["stdout"] + "\n" + observation["stderr"]
        require(
            not any(
                marker in output
                for marker in (
                    "ThreadSanitizer:",
                    "AddressSanitizer:",
                    "LeakSanitizer:",
                    "runtime error:",
                )
            ),
            observation,
        )
    return observation


def require(condition: bool, observation: dict) -> None:
    if not condition:
        raise AssertionError(observation)


if __name__ == "__main__":
    sys.modules.setdefault("os_suites", sys.modules[__name__])

from os_checks_contracts import (
    build_stack_exit,
    check_arti,
    check_arti_native,
    check_arti_rejection,
    check_capacity,
    check_error_hooks,
    check_memory_mapping,
    check_port_restart,
    check_public_compatibility,
    check_public_types,
    check_stack_exit,
    check_task_hooks,
    check_vector_mutations,
    verify_arti_elf,
    verify_code_section,
    verify_memory_mapping_source,
    verify_storage_sections,
)

__all__ = [
    "build_stack_exit",
    "check_arti",
    "check_arti_native",
    "check_arti_rejection",
    "check_capacity",
    "check_error_hooks",
    "check_memory_mapping",
    "check_port_restart",
    "check_public_compatibility",
    "check_public_types",
    "check_stack_exit",
    "check_task_hooks",
    "check_vector_mutations",
    "function",
    "is_comment",
    "lex",
    "verify_arti_elf",
    "verify_code_section",
    "verify_memory_mapping_pattern",
    "verify_memory_mapping_source",
    "verify_storage_sections",
]
from os_checks_core import (
    check_activation,
    check_calling_context,
    check_counter_types,
    check_entry_bodies,
    check_events,
    check_finish,
    check_idle_state,
    check_interrupt_pairing,
    check_isr_cleanup,
    check_lifecycle,
    check_nested_interrupts,
    check_nonstatus_errors,
    check_resources,
    check_returned_task,
    check_source_repetition,
    check_stack,
    check_status_modes,
)
from os_checks_time import (
    check_counter_service,
    check_sc1_timing,
    check_time,
)


def run_suite(suite: str, output_directory: Path | None = None) -> None:
    if suite not in SUITES:
        raise ValueError(f"Unknown native OS suite: {suite}")
    with retained_workspace(output_directory) as temporary, native_session(temporary, suite):
        if suite == "port-restart":
            check_port_restart(Path(temporary))
            return
        if suite == "memory-mapping":
            check_memory_mapping(Path(temporary))
            print("memory-mapping PASS: 11 linked entries; 10 rejected compile/link cases")
            return
        if suite == "vector-section":
            check_vector_mutations(Path(temporary))
            target_label = "ELF64" if _TARGET_ID.get() == "linux-x64-controlled-v1" else "Win64"
            print(
                f"vector-section PASS: actual {target_label} vector table; 2 rejected compiled mutations"
            )
            return
        if suite == "status-modes":
            observations = check_status_modes(Path(temporary))
            print("status-modes PASS: 2 native status configurations; 18 Standard capacity vectors")
            return
        if suite == "public-types":
            check_public_types(Path(temporary))
            print("public-types PASS: independent C99 consumer")
            return
        if suite == "public-compatibility":
            check_public_compatibility(Path(temporary))
            print("public-compatibility PASS: 6 independent C99 consumers")
            return
        harnesses = {
            "lifecycle": "lifecycle.c",
            "stack": "native_stack.c",
            "activation": "activation.c",
            "finish": "finish_chain.c",
            "resources": "resource_preemption.c",
            "events": "event_wakeup.c",
            "time": "controlled_time.c",
            "sc1-timing": "sc1_timing.c",
            "capacity": "sc1_capacity.c",
            "error-hooks": "error_hooks.c",
            "task-hooks": "task_hooks.c",
            "returned-task": "returned_task.c",
            "interrupt-pairing": "interrupt_pairing.c",
            "isr-cleanup": "isr_cleanup.c",
            "nested-interrupts": "nested_interrupts.c",
            "counter-types": "counter_types.c",
            "nonstatus-errors": "nonstatus_errors.c",
            "source-repetition": "source_repetition.c",
            "entry-bodies": "entry_bodies.c",
            "calling-context": "calling_context.c",
            "idle-state": "idle_state.c",
        }
        checks = {
            "lifecycle": check_lifecycle,
            "stack": check_stack,
            "activation": check_activation,
            "finish": check_finish,
            "resources": check_resources,
            "events": check_events,
            "time": check_time,
            "sc1-timing": check_sc1_timing,
            "capacity": check_capacity,
            "error-hooks": check_error_hooks,
            "task-hooks": check_task_hooks,
            "returned-task": check_returned_task,
            "interrupt-pairing": check_interrupt_pairing,
            "isr-cleanup": check_isr_cleanup,
            "nested-interrupts": check_nested_interrupts,
            "counter-types": check_counter_types,
            "nonstatus-errors": check_nonstatus_errors,
            "source-repetition": check_source_repetition,
            "entry-bodies": check_entry_bodies,
            "calling-context": check_calling_context,
            "idle-state": check_idle_state,
        }
        binary, _ = build(Path(temporary), harnesses[suite])
        observations = checks[suite](binary)
        if suite == "lifecycle":
            production_dir = Path(temporary) / "production-resource-boundary"
            production_dir.mkdir()
            production, _ = build(production_dir, "lifecycle.c", host_failure_injection=False)
            for failure in ("invalid", 1):
                observation = execute(production, "normal", failure, invalid_stack="S")
                require(
                    observation["exit"] == 0 and "trace=ISRAD " in observation["stdout"],
                    observation,
                )
                calls = observations[0]["stdout"].split("resource_calls=")[1].split()[0]
                require(f"resource_calls={calls} " in observation["stdout"], observation)
                observation["production_resource_injection_disabled"] = True
                observations.append(observation)
        if suite == "time":
            for label, before, after in (
                (
                    "value",
                    "return values[configured_counter_index(counter)];",
                    "(void)counter; return 0u;",
                ),
                (
                    "identifier",
                    "return values[configured_counter_index(counter)];",
                    "(void)counter; return values[0];",
                ),
            ):
                variant_dir = Path(temporary) / ("counter-query-" + label)
                variant_dir.mkdir()
                target = variant_dir / "target"
                shutil.copytree(TARGET, target)
                source = target / "src/Os_Time.c"
                original = source.read_text(encoding="utf-8")
                require(original.count(before) == 1, f"Counter query mutation anchor: {label}")
                source.write_text(original.replace(before, after), encoding="utf-8")
                variant, _ = build(variant_dir, "controlled_time.c", target=target)
                refused = execute(variant, "counter-order")
                require(
                    refused["exit"] == 99
                    and not refused["stdout"]
                    and refused["stderr"] == "tick_counter epoch=1 expected=1 actual=0",
                    refused,
                )
            for relaxed in (False, True):
                variant_dir = Path(temporary) / (
                    "counter-index-relaxed" if relaxed else "counter-index-refused"
                )
                variant_dir.mkdir()
                target = variant_dir / "target"
                shutil.copytree(TARGET, target)
                source = target / "src/Os_Time.c"
                original = source.read_text(encoding="utf-8")
                declaration = "OS_MEMMAP static uint32\nconfigured_counter_index(CounterType id)"
                lookup = "const uint32 index = counter_index(id);"
                guard = "configASSERT(index < OS_MAX_COUNTERS);"
                require(
                    all(original.count(anchor) == 1 for anchor in (declaration, lookup, guard)),
                    "Counter invariant fault anchors changed",
                )
                original = original.replace(
                    declaration, "uint32 Os_TestCounterIndex(uint32 actual);\n" + declaration
                )
                original = original.replace(
                    lookup, "const uint32 index = Os_TestCounterIndex(counter_index(id));"
                )
                expected_line = next(
                    i for i, line in enumerate(original.splitlines(), 1) if guard in line
                )
                if relaxed:
                    original = original.replace(
                        guard,
                        '(void)fprintf(stderr, "counter_lookup_continued=0\\n"); (void)fflush(stderr);',
                    )
                    start = original.index(declaration)
                    end = original.index("\n}", start)
                    body = original[start:end]
                    require(
                        body.count("return index;") == 1, "Counter invariant return anchor changed"
                    )
                    original = (
                        original[:start]
                        + body.replace("return index;", "(void)index; return 0u;")
                        + original[end:]
                    )
                    original = "#include <stdio.h>\n" + original
                source.write_text(original, encoding="utf-8")
                provider = variant_dir / "counter-index-fault.c"
                provider.write_text(
                    '#include "Os_Backend.h"\n#include <stdio.h>\n#include <string.h>\n'
                    "uint32 Os_TestCounterIndex(uint32 actual) { (void)actual; return OS_MAX_COUNTERS; }\n"
                    "void __real_Os_BackendAssert(const char *file, sint32 line) __attribute__((noreturn));\n"
                    "void __wrap_Os_BackendAssert(const char *file, sint32 line) {\n"
                    f'  (void)fputs((strstr(file, "Os_Time.c") != NULL && line == {expected_line}) ? '
                    '"counter_lookup_guard\\n" : "counter_lookup_wrong_assert\\n", stderr);\n'
                    "  (void)fflush(stderr); __real_Os_BackendAssert(file, line);\n}\n",
                    encoding="utf-8",
                )
                variant, _ = build(
                    variant_dir,
                    "controlled_time.c",
                    target=target,
                    extra_sources=(provider,),
                    link_flags=("-Wl,--wrap=Os_BackendAssert",),
                )
                refused = execute(variant, "counter-order")
                if relaxed:
                    require(
                        "counter_lookup_continued=0" in refused["stderr"]
                        and "counter_lookup_guard" not in refused["stderr"],
                        refused,
                    )
                else:
                    require(
                        refused["exit"] == 7 and refused["stderr"] == "counter_lookup_guard",
                        refused,
                    )
        if suite == "stack":
            check_arti_native(Path(temporary) / "arti-consumers")
            check_stack_exit(Path(temporary) / "stack-exit")
        if suite == "counter-types":
            headers = Path(temporary) / "public-headers"
            headers.mkdir()
            check_public_types(headers)
        if suite == "error-hooks":
            for service_access, parameter_access in [(0, 1), (1, 0), (0, 0)]:
                variant_dir = Path(temporary) / f"macros-{service_access}{parameter_access}"
                variant_dir.mkdir()
                variant, _ = build(
                    variant_dir,
                    "error_hooks.c",
                    (
                        f"OS_USE_GET_SERVICE_ID={service_access}",
                        f"OS_USE_PARAMETER_ACCESS={parameter_access}",
                    ),
                )
                observations += check_error_hooks(variant, service_access, parameter_access)
        if suite == "sc1-timing":
            # Verifies: SWS_Os_00384, 00531
            clock_dir = Path(temporary) / "host-timer"
            clock_dir.mkdir()
            clock, _ = build(clock_dir, "controlled_time.c")
            for name, epochs, kernels, values in [
                (
                    "hardware-counter",
                    list(range(1, 21)),
                    list(range(1, 21)),
                    list(range(1, 16)) + [0, 1, 2, 3, 4],
                ),
                (
                    "hardware-kernel-wrap",
                    [65535, 65536, 65537],
                    [4294967294, 4294967295, 0],
                    [1, 2, 3],
                ),
            ]:
                result = execute(clock, name)
                actual = [
                    tuple(map(int, row))
                    for row in re.findall(
                        r"hardware epoch=(\d+) kernel=(\d+) value=(\d+) elapsed=(\d+)",
                        result["stdout"],
                    )
                ]
                expected = list(zip(epochs, kernels, values, [1] * len(values)))
                require(result["exit"] == 0 and not result["stderr"], result)
                require("lifecycle=Closed state=Ready reason=0" in result["stdout"], result)
                require(actual == expected, result)
                result["independent_expected_host_timer"] = expected
                observations.append(result)
        suffix = "; 6 header orders" if suite == "counter-types" else ""
        print(f"{suite} PASS: {len(observations)} native vectors{suffix}")


HOST_TARGET = {
    "win32": "windows-x64-controlled-v1",
    "linux": "linux-x64-controlled-v1",
}.get(sys.platform)


@contextmanager
def host_target() -> Iterator[None]:
    """Select the controlled target of this host; other hosts cannot run suites."""
    if HOST_TARGET is None:
        raise ValueError("Native OS suites require Windows or Ubuntu Linux")
    token = _TARGET_ID.set(HOST_TARGET)
    try:
        yield
    finally:
        _TARGET_ID.reset(token)


def main(argv: list[str]) -> int:
    if len(argv) != 4 or argv[0] != "counter-service":
        print(
            "usage: os_suites.py counter-service <directory> <project> <counter>", file=sys.stderr
        )
        return 2
    directory, project = Path(argv[1]), Path(argv[2])
    if not directory.is_absolute() or not project.is_absolute():
        raise ValueError("Generated OS counter helper requires absolute paths")
    # Process logs must live in a private directory; the caller's may not be.
    work = directory / "counter-service"
    work.mkdir(mode=0o700)
    with host_target(), native_session(work, "counter-service"):
        check_counter_service(work, project, argv[3])
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
