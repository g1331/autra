"""Validate runtime and upstream FreeRTOS asset metadata."""

from __future__ import annotations

import hashlib
import json
import shutil
import tempfile
from pathlib import Path, PurePosixPath

from autosar_tooling import ROOT
from autosar_tooling.process import ProcessSpec, run_bounded


def digest(root: Path, relative: str) -> str:
    path = PurePosixPath(relative)
    if (
        not path.parts
        or path.is_absolute()
        or any(part in ("..", ".") for part in path.parts)
        or "\\" in relative
        or ":" in relative
    ):
        raise ValueError(f"Unsafe asset path: {relative}")
    selected = root
    for part in path.parts:
        selected = selected / part
        if selected.is_symlink() or selected.is_junction():
            raise ValueError(f"Linked asset path: {relative}")
    if not selected.is_file():
        raise ValueError(f"Missing asset: {relative}")
    return hashlib.sha256(selected.read_bytes()).hexdigest()


def maintain(*, update: bool = False, root: Path = ROOT) -> int:
    # Validate every immutable upstream source before calculating any writes.
    for name in ("source-manifest.json", "posix-source-manifest.json"):
        upstream = json.loads((root / "third_party/freertos" / name).read_text())
        for relative, expected in upstream["files"].items():
            if digest(root, f"third_party/freertos/{relative}") != expected:
                raise ValueError(
                    f"Modified upstream source: {relative}; restore it or use the reviewed upstream upgrade procedure"
                )
        for relative, expected in upstream.get("patches", {}).items():
            if digest(root, relative) != expected:
                raise ValueError(f"Modified controlled patch: {relative}; use the reviewed upstream upgrade procedure")
    inventory_path = root / "runtime/contracts/assets.json"
    inventory = json.loads(inventory_path.read_text())
    if inventory.get("format") != "autosar-asset-inventory-v2":
        raise ValueError("Invalid asset inventory format")
    seen = set()
    for item in inventory["assets"]:
        if set(item) != {"path", "license", "targets", "profiles", "role", "responsibility"}:
            raise ValueError(f"Invalid asset fields: {item.get('path')}")
        if item["path"] in seen:
            raise ValueError(f"Duplicate asset: {item['path']}")
        seen.add(item["path"])
        digest(root, item["path"])
        if (item["license"] != "Apache-2.0" or not item["responsibility"]
                or item["role"] not in {"bsw", "host", "os", "patch", "target", "delivery"}
                or not item["targets"] or not set(item["targets"]) <= {
                    "windows-x64-controlled-v1", "linux-x64-controlled-v1"}
                or item["profiles"] != ["ecu"]):
            raise ValueError(f"Invalid asset metadata: {item['path']}")
    _ = update
    print("Asset inventories consistent; 0 changes")
    return 0


def check_line_endings(root: Path = ROOT) -> None:
    """Check fixed checkout bytes, including CRLF exceptions, through Git attributes."""
    git = shutil.which("git")
    if git is None:
        raise ValueError("Asset line endings require Git on PATH")
    with tempfile.TemporaryDirectory() as temporary:
        logs = Path(temporary)
        paths = run_bounded(ProcessSpec.seconds(
            [git, "ls-files", "-z"], root, 30, logs, "assets: tracked-files",
        )).stdout.read_bytes()
        input_file = logs / "paths.bin"
        input_file.write_bytes(paths)
        attributes = run_bounded(ProcessSpec.seconds(
            [git, "check-attr", "-z", "--stdin", "text", "eol"], root, 30,
            logs, "assets: line-ending-attributes", stdin_file=input_file,
        )).stdout.read_bytes().split(b"\0")
    for index in range(0, len(attributes) - 1, 6):
        name, _, text, _, _, value = attributes[index:index + 6]
        if text == b"unset" or value not in (b"lf", b"crlf"):
            continue
        relative = name.decode("utf-8")
        path = root / relative
        if not path.is_file():
            continue
        contents = path.read_bytes()
        invalid = b"\r" in contents if value == b"lf" else (
            b"\n" in contents.replace(b"\r\n", b"")
            or b"\r" in contents.replace(b"\r\n", b"")
        )
        if invalid:
            raise ValueError(f"Line endings violate eol={value.decode()}: {relative}")
