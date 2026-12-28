"""Local preflight routing, Git inputs and terminal feedback."""

import io
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from autosar_tooling import cli, preflight
from autosar_tooling.preflight import Check, changed_files, execute, plan


class GitTests(unittest.TestCase):
    def test_diverged_base_and_each_worktree_layer(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            def git(*args):
                subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)

            def write(name, content="original"):
                (root / name).write_text(content, encoding="utf-8")

            git("init", "-b", "main")
            git("config", "user.name", "Ethan")
            git("config", "user.email", "caleb.1331@outlook.com")
            write(".gitignore", "ignored\n")
            for name in ("old.py", "unstaged", "staged", "reverted"):
                write(name)
            git("add", ".")
            git("commit", "-m", "test: seed repository")
            git("branch", "topic")
            write("only upstream")
            git("add", ".")
            git("commit", "-m", "test: advance base")
            git("switch", "topic")
            git("mv", "old.py", "new name.md")
            write("reverted", "committed")
            git("commit", "-am", "test: change topic")
            write("reverted")
            write("staged", "in index")
            git("add", "staged")
            write("staged")
            write("unstaged", "pending")
            write("ignored")
            write("new file.py")
            self.assertEqual(
                changed_files("main", root),
                {"old.py", "new name.md", "reverted", "staged", "unstaged", "new file.py"},
            )
            with self.assertRaisesRegex(ValueError, "missing.*--base"):
                changed_files("missing", root)


class RoutingTests(unittest.TestCase):
    def checks(self, *paths, review=False):
        return {c.name: c for c in plan(set(paths), "main", review)}

    def test_empty_and_docs_only(self):
        for paths in ((), ("docs/guide.md", "README.md")):
            checks = self.checks(*paths)
            self.assertEqual(list(checks), ["quality"])
            self.assertEqual(
                checks["quality"].command[-4:], ("--scope", "all", "--merge-base", "main")
            )

    def test_python_top_level_only(self):
        checks = self.checks("tools/example.py")
        self.assertEqual(list(checks), ["quality", "ruff check", "ruff format", "Python tests"])
        command = checks["Python tests"].command
        self.assertIn("tests/python/test_preflight.py", command)
        self.assertFalse(any("/native/" in p or "/process/" in p for p in command))

    def test_core_and_cli_do_not_build_desktop(self):
        for path, package in (
            ("core/src/lib.rs", "autosar-config-core"),
            ("cli/src/main.rs", "autra-cli"),
        ):
            checks = self.checks(path)
            self.assertEqual(
                checks["cargo fmt"].command, ("cargo", "fmt", "--all", "--", "--check")
            )
            self.assertIn(package, checks[f"clippy {package}"].command)
            self.assertEqual(
                checks[f"test {package}"].command, ("cargo", "test", "--locked", "-p", package)
            )
            self.assertEqual({c.domain for c in checks.values()}, {"quality", "rust"})
            self.assertNotIn("desktop", str(checks))
            self.assertNotIn("--workspace", str(checks))

    def test_vocabulary_with_and_without_dependencies(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(preflight, "ROOT", Path(directory)),
        ):
            path = "core/src/messages.json"
            self.assertIn("ui/node_modules", self.checks(path)["vocabulary"].skip)
            (Path(directory) / "ui/node_modules").mkdir(parents=True)
            check = self.checks(path)["vocabulary"]
            self.assertFalse(check.skip)
            self.assertEqual(
                check.command, ("npm", "test", "--prefix", "ui", "--", "tests/vocabulary.test.mjs")
            )

    def test_ui_review_only_for_visual_changes(self):
        checks = self.checks("ui/tests/widget.test.mjs", review=True)
        self.assertEqual(
            list(checks), ["quality", "UI format:check", "UI lint", "UI test", "UI build"]
        )
        self.assertIn("--with-ui-review", self.checks("ui/src/styles.css")["ui:review"].skip)
        review = self.checks("ui/src/Widget.tsx", review=True)["ui:review"]
        self.assertFalse(review.skip)
        self.assertEqual(review.command, ("npm", "run", "ui:review", "--prefix", "ui"))

    def test_c_toolchain_and_runtime_overlap(self):
        with patch("shutil.which", return_value="installed"):
            checks = self.checks("tests/c/example.c")
            self.assertEqual(
                list(checks), ["quality", "runtime quality", "C configure", "C build", "C tests"]
            )
            self.assertEqual(checks["C tests"].command[0], "ctest")
            self.assertEqual(checks["runtime quality"].command[-2:], ("--scope", "runtime"))
            self.assertIn("cargo fmt", self.checks("runtime/example.c"))
        with patch("shutil.which", return_value=None):
            self.assertIn("ctest", self.checks("runtime/example.c")["C tests"].skip)

    def test_workflows_with_independent_tools(self):
        for installed in (set(), {"actionlint"}, {"zizmor"}, {"actionlint", "zizmor"}):
            with patch("shutil.which", side_effect=installed.__contains__):
                checks = self.checks(".github/workflows/example.yml")
                self.assertIn("Python tests", checks)
                for tool in ("actionlint", "zizmor"):
                    self.assertEqual(bool(checks[tool].skip), tool not in installed)

    def test_combined_domains_and_unique_checks(self):
        with patch("shutil.which", return_value="installed"):
            checks = plan(
                {
                    "core/src/lib.rs",
                    "tools/a.py",
                    "ui/src/main.tsx",
                    ".github/workflows/checks.yml",
                },
                "main",
            )
        self.assertEqual(
            {c.domain for c in checks}, {"quality", "python", "rust", "ui", "runtime", "workflows"}
        )
        self.assertEqual(len({c.name for c in checks}), len(checks))


class CommandTests(unittest.TestCase):
    def test_cli_options_and_status(self):
        for args, expected in (
            ([], ("origin/master", False, False)),
            (["main", "--dry-run"], ("main", True, False)),
            (["--base", "target", "--with-ui-review"], ("target", False, True)),
        ):
            with (
                patch.object(sys, "argv", ["autosar_tooling", "preflight", *args]),
                patch.object(preflight, "main", return_value=9) as run,
            ):
                self.assertEqual(cli.main(), 9)
                run.assert_called_once_with(*expected)

    def test_dry_run(self):
        with (
            patch.object(preflight, "changed_files", return_value={"ui/src/main.tsx"}),
            patch("subprocess.Popen") as start,
            redirect_stdout(io.StringIO()) as output,
        ):
            self.assertEqual(preflight.main("main", True, False), 0)
            start.assert_not_called()
        text = output.getvalue()
        self.assertIn("Domains: quality, ui", text)
        self.assertIn("quality --scope all --merge-base main", text)
        self.assertIn("npm run build --prefix ui", text)
        self.assertIn("[SKIP] ui:review (use --with-ui-review", text)

    def test_bad_base(self):
        with (
            patch.object(preflight, "changed_files", side_effect=ValueError("no fork")),
            redirect_stderr(io.StringIO()) as errors,
        ):
            self.assertEqual(preflight.main("missing", True, False), 2)
            self.assertIn("no fork", errors.getvalue())

    def test_failed_configure_does_not_run_stale_c_tests(self):
        with patch("shutil.which", return_value="installed"):
            checks = plan({"tests/c/example.c"}, "main")
        with redirect_stdout(io.StringIO()) as output:
            status = execute(
                [Check("runtime", "C configure", (sys.executable, "-c", "exit(1)")), *checks[-2:]]
            )
        self.assertEqual(status, 1)
        self.assertIn("[SKIP] C build (C configure did not pass)", output.getvalue())
        self.assertIn("[SKIP] C tests (C build did not pass)", output.getvalue())

    def test_quiet_success_and_failure_tail(self):
        def check(name, code):
            return Check("test", name, (sys.executable, "-c", code))

        with redirect_stdout(io.StringIO()) as output:
            self.assertEqual(execute([check("quiet", "print('hidden')")]), 0)
        self.assertNotIn("hidden", output.getvalue())
        self.assertEqual(output.getvalue().count("[PASS] quiet"), 1)
        with redirect_stdout(io.StringIO()) as output:
            result = execute(
                [
                    check("first", "for i in range(55): print(f'line-{i}')\nraise SystemExit(7)"),
                    check("second", "raise SystemExit(3)"),
                ]
            )
        self.assertEqual(result, 7)
        lines = output.getvalue().splitlines()
        self.assertIn("[FAIL] first (exit 7)", lines)
        self.assertIn("[FAIL] second (exit 3)", lines)
        self.assertEqual(
            [s for s in lines if s.startswith("line-")], [f"line-{i}" for i in range(15, 55)]
        )
