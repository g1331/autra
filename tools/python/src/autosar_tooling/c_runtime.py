"""Module directory discovery for the C build and analysis tools."""

from pathlib import Path


def module_directories(runtime: Path, kind: str) -> list[Path]:
    return sorted(
        path
        for pattern in (f"bsw/*/*/{kind}", f"mcal/*/{kind}")
        for path in runtime.glob(pattern)
        if path.is_dir()
    )


def module_sources(runtime: Path) -> list[Path]:
    return [
        source
        for directory in module_directories(runtime, "src")
        for source in sorted(directory.glob("*.c"))
    ]


def public_include_directories(runtime: Path) -> list[Path]:
    return [runtime / "common/include", *module_directories(runtime, "include")]
