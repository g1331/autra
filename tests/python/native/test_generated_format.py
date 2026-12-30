"""Handwritten runtime C files delivered in samples follow `.clang-format`."""

import json
import os
import shutil
import subprocess
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from autosar_tooling.c_layout import file_banner_errors

ROOT = Path(__file__).resolve().parents[3]
# Third-party FreeRTOS sources, user application sources, and generated C are
# excluded from LLVM clang-format byte-matching; handwritten runtime/ C remains checked.
FOREIGN = {"kernel", "app", "generated"}


def handwritten_sources(project: Path) -> list[str]:
    metadata = json.loads((project / "meta/integration.json").read_text(encoding="utf-8"))
    # The manifest records the original asset path, including runtime/ecu and
    # runtime/host copies delivered beside emitted policies in integration/.
    copies = {
        destination
        for source, destination in metadata["originalBswSources"].items()
        if source.startswith("runtime/") and Path(destination).suffix in {".c", ".h"}
    }
    for path in project.rglob("*"):
        relative = path.relative_to(project)
        if path.suffix not in {".c", ".h"} or relative.parts[0] in FOREIGN:
            continue
        name = relative.as_posix()
        # Keep untracked files in scope unless the complete generator banner matches.
        if name not in copies and file_banner_errors(
            name, path.read_text(encoding="utf-8"), generated=True
        ):
            copies.add(name)
    return sorted(copies)


class GeneratedFormatTests(unittest.TestCase):
    def test_handwritten_runtime_in_samples_matches_clang_format(self):
        samples = os.environ.get("AUTOSAR_C_ANALYSIS_SAMPLES")
        if not samples:
            self.fail("Generate c_analysis samples and set AUTOSAR_C_ANALYSIS_SAMPLES first")
        formatter = shutil.which("clang-format")
        if formatter is None:
            self.fail("clang-format is missing; run uv sync --locked")
        projects = sorted(p for p in Path(samples).iterdir() if p.is_dir())
        self.assertTrue(projects, "No generated samples")

        def check_project(
            project: Path,
        ) -> tuple[Path, list[str], subprocess.CompletedProcess[str] | None]:
            files = handwritten_sources(project)
            if not files:
                return project, files, None
            result = subprocess.run(
                [
                    formatter,
                    f"--style=file:{ROOT / '.clang-format'}",
                    "--dry-run",
                    "--Werror",
                    *files,
                ],
                cwd=project,
                capture_output=True,
                text=True,
                check=False,
            )
            return project, files, result

        with ThreadPoolExecutor(max_workers=os.cpu_count() or 2) as pool:
            outcomes = list(pool.map(check_project, projects))
        for project, files, result in outcomes:
            self.assertTrue(files, project.name)
            assert result is not None
            with self.subTest(project=project.name):
                self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
