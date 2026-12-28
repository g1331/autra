"""Validate the pinned FreeRTOS files and archived patches."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path, PurePosixPath

from autosar_tooling import ROOT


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


def check(root: Path = ROOT) -> None:
    for name in ("source-manifest.json", "posix-source-manifest.json"):
        upstream = json.loads((root / "third_party/freertos" / name).read_text(encoding="utf-8"))
        for relative, expected in upstream["files"].items():
            if digest(root, f"third_party/freertos/{relative}") != expected:
                raise ValueError(
                    f"Modified upstream source: {relative}; restore it or use the reviewed upstream upgrade procedure"
                )
        for relative, expected in upstream.get("patches", {}).items():
            if digest(root, relative) != expected:
                raise ValueError(
                    f"Modified controlled patch: {relative}; use the reviewed upstream upgrade procedure"
                )
