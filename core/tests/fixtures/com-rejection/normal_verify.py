"""Both normal native binaries emit complete COM rejection diagnostic streams."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
source, directory = map(Path, sys.argv[1:])
directory.mkdir(mode=0o700)
project = directory / "project"
shutil.copytree(source, project)


def find_tool(env_name: str, binary: str) -> str:
    found = os.environ.get(env_name) or shutil.which(binary)
    if not found:
        candidate = Path(sys.executable).parent / (binary + (".exe" if os.name == "nt" else ""))
        if candidate.is_file():
            found = str(candidate)
    if not found:
        raise RuntimeError(f"Missing required tool: {binary}")
    return str(Path(found).resolve(strict=True))


CMAKE = find_tool("CMAKE", "cmake")
NINJA = find_tool("NINJA", "ninja")
CC = find_tool("AUTOSAR_CC", "gcc")
SUFFIX = ".exe" if os.name == "nt" else ""

built = directory / "build"
subprocess.run(
    [
        CMAKE,
        "-S",
        str(project),
        "-B",
        str(built),
        "-G",
        "Ninja",
        f"-DCMAKE_MAKE_PROGRAM={NINJA}",
        f"-DCMAKE_C_COMPILER={CC}",
    ],
    check=True,
    timeout=180,
)
subprocess.run([CMAKE, "--build", str(built), "--parallel"], check=True, timeout=180)

probe = subprocess.run(
    [str(built / ("ecu_probe" + SUFFIX))],
    cwd=directory,
    capture_output=True,
    text=True,
    timeout=60,
    check=True,
)
assert "ecu_probe completed=20" in probe.stdout, probe.stdout
assert re.search(r"^COM_TX_REJECT_END count=0$", probe.stderr, re.MULTILINE), probe.stderr

batch = subprocess.run(
    [str(built / ("ecu_host_batch" + SUFFIX))],
    cwd=directory,
    input="PROTOCOL HostBatchV2\nBEGIN 1\nCOMMIT\n",
    capture_output=True,
    text=True,
    timeout=60,
    check=True,
)
assert "READY HostBatchV2" in batch.stdout and "COMMIT_OK " in batch.stdout, batch.stdout
assert re.search(r"^COM_TX_REJECT_END count=0$", batch.stderr, re.MULTILINE), batch.stderr
print("normal verify PASS: CMake HostBatchV2 and probe diagnostics emitted cleanly", flush=True)
