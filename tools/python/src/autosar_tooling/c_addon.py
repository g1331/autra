"""Lightweight Cppcheck addon for project rules outside Cppcheck's MISRA addon."""

from __future__ import annotations

import sys
from pathlib import Path

ALLOCATORS = frozenset({"malloc", "calloc", "realloc", "free"})
THREAD_CREATORS = frozenset({"CreateThread", "pthread_create", "_beginthread", "_beginthreadex"})
EXCLUDED_PREFIXES = ("kernel/", "integration/", "os/src/host/")


def findings(configuration, root: Path):
    """Yield direct dynamic-allocation and BSW host-thread calls in owned source."""
    for token in configuration.tokenlist:
        if not token.next or token.next.str != "(" or token.next.astOperand1 is not token:
            continue
        if not token.scope or not token.scope.isExecutable:
            continue
        path = Path(token.file).resolve()
        if not path.is_relative_to(root):
            continue
        relative = path.relative_to(root).as_posix()
        if relative.startswith(EXCLUDED_PREFIXES):
            continue
        if token.str in ALLOCATORS:
            yield (
                token,
                "dynamicAllocation",
                "Direct dynamic allocation call; review MISRA Dir 4.12.",
            )
        if token.str in THREAD_CREATORS and relative.startswith(("bsw/", "generated/")):
            yield token, "hostThreadInBsw", "Host thread creation belongs in the OS/host adapter."


def main() -> int:
    data_dir = next(
        (a.split("=", 1)[1] for a in sys.argv if a.startswith("--data-directory=")), None
    )
    if data_dir:
        sys.path.insert(0, data_dir)
    import cppcheckdata

    parser = cppcheckdata.ArgumentParser()
    parser.add_argument("--data-directory")
    parser.add_argument("--source-root", required=True, type=Path)
    args = parser.parse_args()
    root = args.source_root.resolve(strict=True)
    for dump in args.dumpfile:
        data = cppcheckdata.CppcheckData(dump)
        for configuration in data.iterconfigurations():
            for token, identifier, message in findings(configuration, root):
                cppcheckdata.reportError(token, "warning", message, "autsaro", identifier)
    return cppcheckdata.EXIT_CODE


if __name__ == "__main__":
    sys.exit(main())
