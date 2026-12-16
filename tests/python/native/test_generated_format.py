"""Handwritten runtime C files delivered in samples follow `.clang-format`."""

import os
import shutil
import subprocess
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
# Third-party FreeRTOS sources, user application sources, and generated C are
# excluded from LLVM clang-format byte-matching; handwritten runtime/ C remains checked.
FOREIGN = {"kernel", "app", "generated"}


class GeneratedFormatTests(unittest.TestCase):
    def test_handwritten_runtime_in_samples_matches_clang_format(self):
        samples = os.environ.get("AUTOSAR_C_ANALYSIS_SAMPLES")
        if not samples:
            self.fail(
                "Generate c_analysis samples and set AUTOSAR_C_ANALYSIS_SAMPLES first"
            )
        formatter = shutil.which("clang-format")
        if formatter is None:
            self.fail("clang-format is missing; run uv sync --locked")
        projects = sorted(p for p in Path(samples).iterdir() if p.is_dir())
        self.assertTrue(projects, "No generated samples")

        def check_project(project: Path) -> tuple[Path, list[str], subprocess.CompletedProcess[str] | None]:
            files = sorted(
                path.relative_to(project).as_posix()
                for path in project.rglob("*")
                if path.suffix in {".c", ".h"}
                and path.relative_to(project).parts[0] not in FOREIGN
            )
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
