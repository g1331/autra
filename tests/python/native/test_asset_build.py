"""Exercise Cargo's asset rebuilds and pinned dependency rejection in a checkout copy."""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from autosar_tooling import ROOT

WINDOWS = "windows-x64-controlled-v1"
LINUX = "linux-x64-controlled-v1"


class AssetBuildTests(unittest.TestCase):
    def test_runtime_scan_rebuilds_and_dependency_edits_fail(self):
        with tempfile.TemporaryDirectory(prefix="autosar-asset-build-") as directory:
            root = Path(directory)
            for name in (
                "core-assets",
                "core",
                "cli",
                "runtime",
                "third_party",
                "tools",
                "src-tauri",
            ):
                shutil.copytree(
                    ROOT / name,
                    root / name,
                    ignore=shutil.ignore_patterns("__pycache__", "target", "node_modules"),
                )
            for name in ("Cargo.toml", "Cargo.lock", "rust-toolchain.toml", "LICENSE", "NOTICE"):
                shutil.copyfile(ROOT / name, root / name)
            env = {**os.environ, "CARGO_BUILD_JOBS": "2"}
            example = root / "core-assets/examples/scan.rs"
            example.parent.mkdir()
            example.write_text(
                "fn main() {\n"
                "    for asset in autosar_config_assets::EMBEDDED_ASSETS {\n"
                '        println!("{} {} {}", asset.relative_path, asset.sha256, asset.targets.join(","));\n'
                "    }\n"
                "}\n",
                encoding="utf-8",
            )
            command = [
                "cargo",
                "run",
                "--locked",
                "-p",
                "autosar-config-assets",
                "--example",
                "scan",
            ]

            def scan():
                result = subprocess.run(
                    command, cwd=root, env=env, capture_output=True, text=True, check=False
                )
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                rows = [line.split(" ") for line in result.stdout.splitlines()]
                paths = [path for path, _, _ in rows]
                self.assertEqual(paths, sorted(set(paths)))
                return {path: (digest, targets) for path, digest, targets in rows}

            before = scan()
            added = {
                "runtime/common/include/AssetScanProbe.h": f"{WINDOWS},{LINUX}",
                "runtime/mcal/Can/src/AssetScanProbe.c": f"{WINDOWS},{LINUX}",
                "runtime/bsw/comm/CanIf/include/AssetScanProbe.h": f"{WINDOWS},{LINUX}",
                "runtime/os/src/host/linux/asset_scan_probe/Probe.c": LINUX,
                "runtime/os/src/host/windows/asset_scan_probe/Probe.c": WINDOWS,
            }
            excluded = (
                "runtime/os/tests/AssetScanProbe.c",
                "runtime/bsw/README.md",
                "runtime/mcal/Can/src/AssetScanProbe.c.bak",
                "runtime/bsw/comm/CanIf/src/.Probe.c",
            )
            contents = b"/* Asset scan probe. */\n"
            for relative in (*added, *excluded):
                file = root / relative
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(contents)
            expected = before | {
                path: (hashlib.sha256(contents).hexdigest(), targets)
                for path, targets in added.items()
            }
            self.assertEqual(scan(), expected)
            self.assertEqual(scan(), expected)

            source = "runtime/mcal/Can/src/AssetScanProbe.c"
            moved = "runtime/mcal/Can/src/RenamedProbe.c"
            removed = "runtime/bsw/comm/CanIf/include/AssetScanProbe.h"
            (root / source).rename(root / moved)
            expected[moved] = expected.pop(source)
            (root / removed).unlink()
            del expected[removed]
            self.assertEqual(scan(), expected)

            runtime = "runtime/bsw/diag/Det/src/Det.c"
            changed = (root / runtime).read_bytes() + contents
            (root / runtime).write_bytes(changed)
            expected[runtime] = (hashlib.sha256(changed).hexdigest(), before[runtime][1])
            self.assertEqual(scan(), expected)

            for relative in (
                "third_party/freertos/tasks.c",
                "third_party/freertos/LICENSE.md",
                "third_party/freertos/portable/MSVC-MingW/port.c",
                "third_party/freertos/portable/ThirdParty/GCC/Posix/port.c",
            ):
                with self.subTest(path=relative):
                    path = root / relative
                    original = path.read_bytes()
                    path.write_bytes(original + b"\nchanged dependency\n")
                    try:
                        result = subprocess.run(
                            command, cwd=root, env=env, capture_output=True, text=True, check=False
                        )
                        output = result.stdout + result.stderr
                        self.assertNotEqual(result.returncode, 0, output)
                        self.assertIn(f"asset digest differs: {relative}", output)
                    finally:
                        path.write_bytes(original)
