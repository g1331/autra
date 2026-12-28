"""Daily feedback keeps deadlines and failure evidence through normal tool entries."""

import sys
import tempfile
import time
import unittest
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from autosar_tooling import quality
from autosar_tooling.process.owner import OwnershipError
from autosar_tooling.process.process import ProcessSpec, run_bounded


class FeedbackTests(unittest.TestCase):
    def hung(self, spec, **kwargs):
        self.assertGreater(spec.deadline_ns, time.monotonic_ns())
        self.assertLessEqual(spec.deadline_ns - time.monotonic_ns(), 30_000_000_000)
        self.commands.append(spec.argv)
        return run_bounded(
            replace(
                spec,
                argv=(
                    sys.executable,
                    "-c",
                    (
                        "import sys,time;print('feedback stdout',flush=True);"
                        "print('feedback stderr',file=sys.stderr,flush=True);time.sleep(60)"
                    ),
                ),
                deadline_ns=time.monotonic_ns() + 500_000_000,
            ),
            **kwargs,
        )

    def assert_failure(self, operation, stage):
        self.commands = []
        started = time.monotonic()
        with self.assertRaises(OwnershipError) as failure:
            operation()
        self.assertLess(time.monotonic() - started, 10)
        message = str(failure.exception)
        for text in (
            stage,
            "argv=",
            "status=timeout",
            "exit_code=",
            "stdout:\nfeedback stdout",
            "stderr:\nfeedback stderr",
        ):
            self.assertIn(text, message)
        self.assertTrue(self.commands)

    def test_asset_git_queries_use_deadline_and_retain_stage_command_and_output(self):
        for stage in ("tracked-files", "line-ending-attributes"):
            with self.subTest(stage=stage), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                paths = root / "paths"
                paths.write_bytes(b"main.py\0")

                def execute(spec, stage=stage, paths=paths):
                    if stage in spec.stage:
                        return self.hung(spec)
                    return SimpleNamespace(stdout=paths)

                with patch.object(quality, "run_bounded", side_effect=execute):
                    self.assert_failure(lambda root=root: quality.check_line_endings(root), stage)
                self.assertIn("git", Path(self.commands[0][0]).stem)

    def test_expected_analyzer_exit_does_not_accept_hangs(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.commands = []
            spec = ProcessSpec.seconds(
                [sys.executable, "-c", "import time;time.sleep(60)"], root, 30, root, "cppcheck"
            )
            with self.assertRaisesRegex(OwnershipError, "status=timeout"):
                run_bounded(
                    replace(spec, deadline_ns=time.monotonic_ns() + 500_000_000),
                    allowed_exit_codes=(0, 1),
                )
