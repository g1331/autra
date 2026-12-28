"""Real normal mains, real lower refusals, CMake build and compiled mutations."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from pathlib import Path

sys.dont_write_bytecode = True
source, output = map(Path, sys.argv[1:])


def find_tool(env_name: str, binary: str) -> str:
    found = os.environ.get(env_name) or shutil.which(binary)
    if not found:
        candidate = Path(sys.executable).parent / (binary + (".exe" if os.name == "nt" else ""))
        if candidate.is_file():
            found = str(candidate)
    if not found:
        raise RuntimeError(f"Missing required tool: {binary} (set {env_name} or add to PATH)")
    return str(Path(found).resolve(strict=True))


CMAKE = find_tool("CMAKE", "cmake")
NINJA = find_tool("NINJA", "ninja")
CC = find_tool("AUTOSAR_CC", "gcc")
SUFFIX = ".exe" if os.name == "nt" else ""


def build(project: Path, build_dir: Path, mode: str) -> Path:
    target = "ecu_host_batch" if mode == "host-batch" else "ecu_probe"
    cfg = subprocess.run(
        [
            CMAKE,
            "-S",
            str(project),
            "-B",
            str(build_dir),
            "-G",
            "Ninja",
            f"-DCMAKE_MAKE_PROGRAM={NINJA}",
            f"-DCMAKE_C_COMPILER={CC}",
        ],
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
    )
    if cfg.returncode != 0:
        raise RuntimeError(f"cmake configure failed: {cfg.stdout}{cfg.stderr}")
    bld = subprocess.run(
        [CMAKE, "--build", str(build_dir), "--target", target, "--parallel"],
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
    )
    if bld.returncode != 0:
        raise RuntimeError(f"cmake build failed: {bld.stdout}{bld.stderr}")
    return build_dir / (target + SUFFIX)


def parse_com_rejections(stderr: str) -> dict[str, object]:
    records = []
    ended = False
    incomplete = False
    expected = None
    for line in stderr.splitlines():
        if line.startswith("COM_TX_REJECT "):
            match = re.fullmatch(r"COM_TX_REJECT pdu=(\d+) result=(\d+)", line)
            if not match:
                raise ValueError(f"malformed COM_TX_REJECT line: {line}")
            records.append({"pdu": int(match.group(1)), "result": int(match.group(2))})
        elif line == "COM_TX_REJECT_INCOMPLETE":
            incomplete = True
        elif line.startswith("COM_TX_REJECT_END "):
            match = re.fullmatch(r"COM_TX_REJECT_END count=(\d+)", line)
            if not match:
                raise ValueError(f"malformed COM_TX_REJECT_END line: {line}")
            expected = int(match.group(1))
            ended = True
    complete = ended and (not incomplete) and expected == len(records)
    return {"records": records, "complete": complete}


def query(argv: list[str], directory: Path, stage: str, stdin_file: Path | None = None) -> str:
    stdin_bytes = stdin_file.read_bytes() if stdin_file else None
    result = subprocess.run(
        argv,
        cwd=directory,
        input=stdin_bytes,
        capture_output=True,
        timeout=60,
        check=False,
    )
    stdout = result.stdout.decode("utf-8", "replace")
    stderr = result.stderr.decode("utf-8", "replace")
    diagnostics = parse_com_rejections(stderr)
    (directory / f"{stage}-com-rejections.json").write_text(
        json.dumps(diagnostics), encoding="utf-8"
    )
    if result.returncode != 0:
        raise RuntimeError(
            f"status=exited exit={result.returncode} stdout={stdout} stderr={stderr}"
        )
    if not diagnostics["complete"]:
        raise RuntimeError(f"COM refusal diagnostics incomplete: {diagnostics}")
    return stdout


def edit(project, name, before, after, count=1):
    path = project / name
    text = path.read_text()
    assert text.count(before) == count, (name, before, text.count(before))
    path.write_text(text.replace(before, after))


def run_case(
    name,
    mode,
    mutation=None,
    *,
    killed=False,
    output_failure=False,
    isr_records=False,
    capacity=False,
):
    directory = output / name
    directory.mkdir(mode=0o700, parents=True)
    project = directory / "project"
    shutil.copytree(source, project)
    # The fixed reference input has COM Tx/PduR source handle 1 and a 10 ms runnable.
    app = next((project / "app").rglob("Ingress.c"))
    text = app.read_text()
    text = '#include "Com.h"\n#include "CanIf.h"\n#include <assert.h>\n' + text
    needle = "    (void)Ingress_RecordActor();"
    assert text.count(needle) == 1
    text = text.replace(
        needle,
        needle
        + "\n    assert(CanIf_SetPduMode(0u, CANIF_TX_OFFLINE) == E_OK);\n    assert(Com_TriggerIPDUSend(1u) == E_OK);",
    )
    app.write_text(text)
    observer = project / "integration/src/Ecu_ComRejection.c"
    text = observer.read_text()
    text = '#include "Com.h"\n#include <assert.h>\n' + text
    entry = "void\nEcu_ComRecordRejection(PduIdType id, Std_ReturnType result)\n{"
    assert text.count(entry) == 1
    text = text.replace(entry, entry + "\n    assert(Com_GetStatus() == COM_INIT);")
    observer.write_text(text)
    if mutation:
        mutation(project)
    binary = build(project, directory / "build", mode)
    print(f"compiled mutation={name}", flush=True)
    stdin = directory / "commands"
    stdin.write_text("PROTOCOL HostBatchV2\nBEGIN 20\nCOMMIT\n")
    try:
        stdout = query(
            [str(binary)], directory, "normal", stdin_file=stdin if mode == "host-batch" else None
        )
        diagnostics = json.loads((directory / "normal-com-rejections.json").read_text())
        # The configured 10 ms alarm first releases at 10, then 20 ms: explicit plus periodic refusal.
        expected = [{"pdu": 1, "result": 1}] * 4
        if isr_records:
            expected += [{"pdu": 7, "result": 3}] * 20
        observed = diagnostics["records"]
        assert (
            diagnostics["complete"]
            and sorted(observed, key=lambda x: (x["pdu"], x["result"])) == expected
        ), diagnostics
        assert "OUT " not in stdout and "ecu_output " not in stdout, stdout
        assert ("COMMIT_OK " if mode == "host-batch" else "ecu_probe completed=20") in stdout, (
            stdout
        )
    except (AssertionError, RuntimeError, ValueError) as error:
        if capacity:
            assert "COM refusal diagnostics incomplete" in str(error), error
            diagnostics = json.loads((directory / "normal-com-rejections.json").read_text())
            assert diagnostics == {
                "records": [{"pdu": 7, "result": 3}] * 4096,
                "complete": False,
            }, diagnostics
            print(
                f"consumer={mode} PASS capacity loss explicit, process success, diagnostics incomplete",
                flush=True,
            )
            return
        if not killed:
            raise
        if output_failure:
            assert "status=exited exit=7" in str(
                error
            ) and "lifecycle=Closed state=Failed reason=7 " in str(error), error
        print(f"killed mutation={name}: {error}", flush=True)
    else:
        assert not killed and not capacity, f"mutation or incomplete control survived: {name}"
        print(
            f"consumer={mode} PASS exact id/result/count, no output, next periodic, normal tool",
            flush=True,
        )


def record_from_tick_isr(project):
    path = project / "os/src/Os_Time.c"
    text = '#include "Ecu_ComRejection.h"\n' + path.read_text()
    needle = "OS_MEMMAP void\nvApplicationTickHook(void)\n{\n    Os_TimeTick();\n}"
    assert text.count(needle) == 1
    path.write_text(
        text.replace(
            needle,
            "OS_MEMMAP void\nvApplicationTickHook(void)\n{\n    Ecu_ComRecordRejection(7u, 3u);\n    Os_TimeTick();\n}",
        )
    )


def fill_capacity(project):
    app = next((project / "app").rglob("Ingress.c"))
    text = '#include "Ecu_ComRejection.h"\n' + app.read_text()
    needle = "    (void)Ingress_RecordActor();"
    app.write_text(
        text.replace(
            needle,
            needle
            + "\n    for (unsigned i = 0u; i < 4097u; ++i) { Ecu_ComRecordRejection(7u, 3u); }",
        )
    )


def normal_consumers():
    yield partial(run_case, "host", "host-batch")
    yield partial(run_case, "probe", "probe")
    yield partial(run_case, "task-and-isr", "probe", record_from_tick_isr, isr_records=True)
    for mode in ("host-batch", "probe"):
        yield partial(run_case, mode + "-capacity", mode, fill_capacity, capacity=True)


def notification_mutations():
    # Match both COM_EXTENDED branches in the source. This fixture builds the periodic branch.
    for name, before, after, count in [
        ("trigger-notify", "observer(PduId, result);", "(void)observer;", 1),
        ("periodic-notify", "observer(id, result);", "(void)observer;", 2),
        ("condition", "if (result != E_OK)", "if (result == E_OK)", 3),
        ("pdu", "observer(PduId, result);", "observer((PduIdType)(PduId + 1u), result);", 1),
        ("result", "observer(id, result);", "observer(id, E_OK);", 2),
    ]:
        yield partial(
            run_case,
            name,
            "probe",
            lambda p, b=before, a=after, c=count: edit(p, "bsw/comm/Com/src/Com.c", b, a, c),
            killed=True,
        )


def remove_drain(project, mode):
    paths = ["Ecu_HostBridge.c", "ecu_host_batch.c"] if mode == "host-batch" else ["ecu_probe.c"]
    for path in paths:
        target = project / "integration/src" / path
        text = target.read_text()
        target.write_text(
            text.replace("Ecu_ComDrainRejections(FALSE)", "1").replace(
                "Ecu_ComDrainRejections(TRUE)", "1"
            )
        )


def drain_mutations():
    for mode in ("host-batch", "probe"):
        yield partial(
            run_case, mode + "-drain", mode, lambda p, m=mode: remove_drain(p, m), killed=True
        )
        yield partial(
            run_case,
            mode + "-output",
            mode,
            lambda p: edit(
                p,
                "integration/src/Ecu_ComRejection.c",
                "return (text.failed == 0) ? Os_HostWriteBytes(1, text.data, text.length) : 0;",
                "(void)text; return 0;",
                2,
            ),
            killed=True,
            output_failure=True,
        )


cases = [
    case
    for group in (normal_consumers, notification_mutations, drain_mutations)
    for case in group()
]
with ThreadPoolExecutor(max_workers=2) as pool:
    for future in [pool.submit(case) for case in cases]:
        future.result()
