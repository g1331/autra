"""Build and test generated ECU packages offline with CMake + Ninja + CTest (zero Python)."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from autosar_tooling import ROOT

SAMPLES = ("standard-ecu", "user-application", "component-pipeline", "no-diagnostic")
# The pipeline's own requests and responses, independent of the package's verify oracle.
PIPELINE_TRACE = (
    b"PROTOCOL HostBatchV2\nBEGIN 0\nRX 0 STANDARD 0 800 4 78563412\nRX 0 STANDARD 0 1792 8 0322123400000000\nCOMMIT\n"
    b"BEGIN 1\nCOMMIT\nBEGIN 10\nRX 0 STANDARD 0 1792 8 0322123400000000\nCOMMIT\n"
    b"BEGIN 10\nCOMMIT\nBEGIN 20\nRX 0 STANDARD 0 1792 8 0322123400000000\nCOMMIT\n"
)
PIPELINE_OUTPUT = [
    ("1", "1", "0", "STANDARD", "0", "1800", "8", "0762123400000000"),
    ("10", "0", "0", "STANDARD", "0", "801", "4", "78563412"),
    ("10", "1", "0", "STANDARD", "0", "1800", "8", "0762123412345678"),
    ("20", "0", "0", "STANDARD", "0", "801", "4", "78563412"),
    ("20", "1", "0", "STANDARD", "0", "1800", "8", "0762123412345678"),
]


def receiver_samples() -> tuple[str, ...]:
    selected = tuple(os.environ.get("AUTOSAR_RECEIVER_SAMPLES", " ".join(SAMPLES)).split())
    if not selected or set(selected) - set(SAMPLES):
        raise ValueError(f"AUTOSAR_RECEIVER_SAMPLES must select from {SAMPLES}; got {selected}")
    return selected


def resolve_tool(source: dict[str, str], var: str, binary: str) -> str:
    resolved = source.get(var) or shutil.which(binary)
    if not resolved:
        raise ValueError(f"Missing {binary}: install on PATH or set {var}")
    return str(Path(resolved).resolve(strict=True))


def receiver_environment(source: dict[str, str]) -> tuple[dict[str, str], dict[str, str]]:
    """Only C compiler + CMake + Ninja + CTest + system directories (no Python/Rust/Node/Git/uv)."""
    tools = {
        var: resolve_tool(source, var, binary)
        for var, binary in (
            ("AUTOSAR_CC", "gcc"),
            ("CMAKE", "cmake"),
            ("NINJA", "ninja"),
            ("CTEST", "ctest"),
        )
    }
    if os.name == "nt":
        system = Path(os.environ["SYSTEMROOT"])
        directories = [system / "System32", system]
        kept = (
            "SYSTEMROOT",
            "WINDIR",
            "COMSPEC",
            "PATHEXT",
            "TEMP",
            "TMP",
            "PROCESSOR_ARCHITECTURE",
        )
    else:
        directories = [Path(entry) for entry in os.defpath.split(os.pathsep) if entry]
        kept = ("TMPDIR", "LANG")
    directories += [Path(path).parent for path in tools.values()]
    env = {name: os.environ[name] for name in kept if name in os.environ}
    env["PATH"] = os.pathsep.join(dict.fromkeys(map(str, directories)))
    return env, tools


class OfflineDeliveryTests(unittest.TestCase):
    def test_moved_packages_build_and_test_with_cmake_ninja_ctest_only(self):
        selected = receiver_samples()
        samples = os.environ.get("AUTOSAR_C_ANALYSIS_SAMPLES")
        if not samples:
            self.fail("Generate c_analysis samples and set AUTOSAR_C_ANALYSIS_SAMPLES first")
        env, tools = receiver_environment(dict(os.environ))
        for absent in ("cargo", "rustc", "node", "npm", "uv"):
            self.assertIsNone(shutil.which(absent, path=env["PATH"]), absent)
        origins = {str(path.resolve()) for path in (ROOT, Path(samples))}
        origins = {
            variant.encode()
            for origin in origins
            for variant in (origin, origin.replace("\\", "/"))
        }
        suffix = ".exe" if os.name == "nt" else ""
        with tempfile.TemporaryDirectory(prefix="autosar-handoff-receiver-") as temporary:
            root = Path(temporary).resolve()
            for sample in selected:
                with self.subTest(sample=sample):
                    moved = root / sample / "package"
                    moved.parent.mkdir()
                    shutil.copytree(Path(samples) / sample, moved)
                    before = snapshot(moved)
                    build = moved.parent / "build"

                    def run(argv, stage, stdin=None, moved=moved):
                        result = subprocess.run(
                            argv,
                            cwd=moved.parent,
                            env=env,
                            input=stdin,
                            capture_output=True,
                            timeout=300,
                            check=False,
                        )
                        observed = (result.stdout + result.stderr).decode("utf-8", "replace")
                        self.assertEqual(result.returncode, 0, f"{stage}: {observed}")
                        return observed

                    run(
                        [
                            tools["CMAKE"],
                            "-S",
                            str(moved),
                            "-B",
                            str(build),
                            "-G",
                            "Ninja",
                            f"-DCMAKE_MAKE_PROGRAM={tools['NINJA']}",
                            f"-DCMAKE_C_COMPILER={tools['AUTOSAR_CC']}",
                        ],
                        "cmake configure",
                    )
                    run([tools["CMAKE"], "--build", str(build), "--parallel"], "cmake build")
                    run([tools["CTEST"], "--test-dir", str(build), "--output-on-failure"], "ctest")
                    self.assertTrue((build / "compile_commands.json").is_file())

                    probe = run([str(build / ("ecu_probe" + suffix))], "probe")
                    self.assertIn("ecu_probe completed=20", probe)
                    batch = run(
                        [str(build / ("ecu_host_batch" + suffix))],
                        "host-batch",
                        PIPELINE_TRACE
                        if sample == "component-pipeline"
                        else b"PROTOCOL HostBatchV2\nBEGIN 1\nCOMMIT\n",
                    )
                    self.assertIn("READY HostBatchV2", batch)
                    self.assertIn("PROTOCOL_OK HostBatchV2", batch)
                    receipts = re.findall(r"^COMMIT_OK .*?\bepoch=(\d+)", batch, re.MULTILINE)
                    if sample == "component-pipeline":
                        self.assertEqual(receipts, ["0", "1", "10", "10", "20"], batch)
                        records = [
                            tuple(
                                dict(field.split("=", 1) for field in line.split()[1:])[key]
                                for key in (
                                    "epoch",
                                    "pdu",
                                    "channel",
                                    "format",
                                    "fd",
                                    "id",
                                    "length",
                                    "data",
                                )
                            )
                            for line in batch.splitlines()
                            if line.startswith("OUT ")
                        ]
                        self.assertEqual(records, PIPELINE_OUTPUT, batch)
                    else:
                        self.assertEqual(receipts, ["1"], batch)

                    self.assertEqual(snapshot(moved), before)
                    for path in moved.rglob("*"):
                        if path.is_file():
                            content = path.read_bytes()
                            for origin in origins:
                                self.assertNotIn(origin, content, path)


def snapshot(root: Path) -> dict[str, bytes]:
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}
