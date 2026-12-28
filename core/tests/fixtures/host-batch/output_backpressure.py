"""Native HostBatch output backpressure and observer-thread mutation checks via CMake."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

from autosar_tooling.process import OwnedProcess, ProcessSpec


def find_tool(env_name: str, binary: str) -> str:
    found = os.environ.get(env_name) or shutil.which(binary)
    if not found:
        candidate = Path(sys.executable).parent / (binary + (".exe" if os.name == "nt" else ""))
        if candidate.is_file():
            found = str(candidate)
    if not found:
        raise RuntimeError(f"Missing required tool: {binary} (set {env_name} or add to PATH)")
    return str(Path(found).resolve(strict=True))


def check_native_output_backpressure(project: Path, directory: Path, variant: str) -> None:
    assert variant in ("control", "no-observer", "no-exit"), variant
    fixture = Path(__file__).with_name("host_batch_faults.c")
    directory.mkdir()
    output = directory / variant
    output.mkdir(mode=0o700)
    work_project = output / "project"
    shutil.copytree(project, work_project)

    source = directory / "host-batch-faults.c"
    source.write_text(
        "#define main production_main\n#define batch production_batch\n#define control production_control\n"
        + (work_project / "integration/src/ecu_host_batch.c").read_text(encoding="utf-8")
        + "\n#undef main\n#undef batch\n#undef control\n"
        + fixture.read_text(encoding="utf-8"),
        encoding="utf-8",
    )

    host_source = (
        "os/src/host/windows/Os_HostWindows.c"
        if sys.platform == "win32"
        else "os/src/host/linux/Os_HostLinux.c"
    )
    for name in (
        "integration/src/Ecu_Target.c",
        "os/src/Os_Lifecycle.c",
        "integration/src/Ecu_HostBridge.c",
        host_source,
    ):
        path = work_project / name
        text = path.read_text(encoding="utf-8")
        if name.endswith("Ecu_Target.c"):
            entry = "StatusType\nEcu_TargetConfirmOutput(uint64_t ticket, PduIdType pdu)\n{"
            assert text.count(entry) == 1
            text = text.replace(
                entry,
                entry
                + "\n    extern void HostFaultConfirm(uint64_t, PduIdType);\n    HostFaultConfirm(ticket, pdu);",
            )
            if variant == "no-exit":
                exit_call = "Os_HostExit((uint32_t)failure);"
                assert text.count(exit_call) == 1
                text = text.replace(exit_call, "(void)failure;")
        elif name.endswith("Os_Lifecycle.c"):
            report = "    if (Os_StackReport() != 0)\n    {"
            assert text.count(report) == 1
            text = text.replace(
                report,
                "    extern void HostFaultReport(StatusType);\n    HostFaultReport(shutdown_reason);\n"
                + report,
            )
        elif name == host_source:
            if sys.platform == "win32":
                call = "            if ((WriteFile(handle, &data[offset], requested, &written, NULL) == 0) ||"
                observer = "            extern void HostFaultNativeWrite(int);\n            HostFaultNativeWrite(error_stream);\n"
            else:
                call = "        errno = 0;\n        count = write(descriptor, &data[offset], length - offset);"
                observer = "        extern void HostFaultNativeWrite(int);\n        HostFaultNativeWrite(descriptor == STDOUT_FILENO ? 0 : 1);\n"
            assert text.count(call) == 1
            text = text.replace(call, observer + call)
        elif variant == "no-observer":
            spawn = "monitor            = Os_HostSpawnObserverThread(&watch, NULL);"
            assert text.count(spawn) == 1
            text = text.replace(spawn, "monitor = host_watch.cancel; (void)&watch;")
        else:
            continue
        path.write_text(text, encoding="utf-8")

    cmake = find_tool("CMAKE", "cmake")
    ninja = find_tool("NINJA", "ninja")
    cc = find_tool("AUTOSAR_CC", "gcc")
    build_dir = output / "build"
    cfg_args = [
        cmake,
        "-S",
        str(work_project),
        "-B",
        str(build_dir),
        "-G",
        "Ninja",
        f"-DCMAKE_MAKE_PROGRAM={ninja}",
        f"-DCMAKE_C_COMPILER={cc}",
        f"-DAUTRA_CONTROL_SOURCE={source}",
    ]
    kinds = os.environ.get("AUTOSAR_SANITIZE")
    if kinds in ("thread", "address,undefined"):
        assert sys.platform == "linux", kinds
        cfg_args.append(
            f"-DCMAKE_C_FLAGS=-fsanitize={kinds} -fno-sanitize-recover=all -fno-omit-frame-pointer -g"
        )
        cfg_args.append(f"-DCMAKE_EXE_LINKER_FLAGS=-fsanitize={kinds}")
    subprocess.run(cfg_args, check=True, timeout=180)
    subprocess.run(
        [cmake, "--build", str(build_dir), "--target", "ecu_probe", "--parallel"],
        check=True,
        timeout=180,
    )
    binary = build_dir / ("ecu_probe.exe" if sys.platform == "win32" else "ecu_probe")

    modes = ("pipe-drain", "pipe-block") if variant == "control" else ("pipe-block",)
    for mode in modes:
        result = OwnedProcess(
            ProcessSpec.seconds([str(binary), mode], directory, 8, output, mode)
        ).wait()
        stdout = result.stdout.read_text(encoding="utf-8", errors="replace")
        errors = result.stderr.read_text(encoding="utf-8", errors="replace")
        evidence = f"{variant}/{mode}: {result}\n{stdout}\n{errors}"
        assert "pipe_full mode=" in errors, evidence
        tickets = [
            line.removeprefix("pipe_write_enter stage=output ticket=")
            for line in errors.splitlines()
            if line.startswith("pipe_write_enter stage=output ticket=")
        ]
        assert tickets and all(int(ticket) > 0 for ticket in tickets), evidence
        if mode == "pipe-drain":
            assert result.success, evidence
            for ticket in tickets:
                assert f"pipe_confirm ticket={ticket} pdu=" in errors, evidence
            assert "written=1\n" in errors, evidence
            assert "OUT epoch=" in errors and "COMMIT_OK batch=" in errors, evidence
            assert "pipe_write_complete stage=receipt" in errors, evidence
        else:
            assert len(tickets) == 1, evidence
            assert "pipe_confirm " not in errors and "pipe_write_complete" not in errors, evidence
            assert "COMMIT_OK" not in errors and "COMMIT_OK" not in stdout, evidence
            if variant == "no-observer":
                assert "pipe_report_enter" not in errors, evidence
            else:
                assert "pipe_report_enter reason=7" in errors, evidence
                assert "pipe_report_native_write stream=0" in errors, evidence
            if variant == "control":
                assert result.status == "exited" and result.exit_code == 7, evidence
            else:
                assert result.status == "timeout", evidence
        print(
            f"backpressure variant={variant} mode={mode} status={result.status} exit={result.exit_code}\n{errors}",
            flush=True,
        )


if __name__ == "__main__":
    check_native_output_backpressure(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
