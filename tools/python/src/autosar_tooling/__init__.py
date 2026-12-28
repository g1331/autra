"""Developer tooling for the AUTOSAR workbench."""

from __future__ import annotations

import os
from pathlib import Path


def repository_root() -> Path:
    source = Path(__file__).resolve().parents[4]
    if (source / "pyproject.toml").is_file() and (
        source / "core/resources/official.json"
    ).is_file():
        return source
    return Path.cwd().resolve()


ROOT = repository_root()


def archive_path(variable: str, relative: str, root: Path = ROOT) -> Path:
    selected = Path(os.environ.get(variable) or relative).expanduser()
    return selected if selected.is_absolute() else root / selected
