"""Local preflight routing, Git inputs and terminal feedback."""

import io
import os
import shutil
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
            git("config", "core.quotePath", "true")
            quoted = "中文'文件.py" if os.name == "nt" else '中文"文件.py'
            write(quoted)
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
            (root / quoted).unlink()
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
                {quoted, "old.py", "new name.md", "reverted", "staged", "unstaged", "new file.py"},
            )
            with self.assertRaisesRegex(ValueError, "missing.*--base"):
                changed_files("missing", root)

            git("switch", "--orphan", "unrelated", "--discard-changes")
            git("commit", "--allow-empty", "-m", "test: start unrelated history")
            with (
                patch.object(preflight, "ROOT", root),
                self.assertRaisesRegex(ValueError, "no common ancestor"),
            ):
                changed_files("main")

    def test_base_assignment_and_literal_ref(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(preflight, "ROOT", Path(directory)),
        ):

            def git(*args):
                subprocess.run(["git", *args], cwd=directory, check=True, capture_output=True)

            git("init", "-b", "origin/main")
            git(
                "-c",
                "user.name=Ethan",
                "-c",
                "user.email=caleb.1331@outlook.com",
                "commit",
                "--allow-empty",
                "-m",
                "test: seed base",
            )
            for base in ("origin/main", "base=origin/main"):
                with redirect_stdout(io.StringIO()) as output:
                    self.assertEqual(preflight.main("base=origin/main", True, False), 0)
                self.assertIn(f"--merge-base {base}\n", output.getvalue())
                if base == "origin/main":
                    git("branch", "base=origin/main")


class RoutingTests(unittest.TestCase):
    def checks(self, *paths, review=False):
        return {c.name: c for c in plan(set(paths), "main", review)}

    def test_empty_and_docs_only(self):
        for paths in ((), ("docs/guide.md", "README.md", "core/src/integration/README.md")):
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

    def test_core_tests_assets_and_cli_do_not_build_desktop(self):
        for path, package in (
            ("core/tests/it/workspace.rs", "autosar-config-core"),
            ("cli/src/main.rs", "autra-cli"),
            ("core-assets/src/lib.rs", "autosar-config-assets"),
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

    def test_desktop_rust_and_ipc(self):
        package = "autosar-config-desktop"
        with patch.object(Path, "is_dir", return_value=True):
            for path in (
                "src-tauri/src/delivery.rs",
                "core/src/prepared.rs",
                "core/Cargo.toml",
                "core/build.rs",
                "core/src/lib.rs",
                "core/src/arxml/diagnostics.rs",
                "core/src/dbc.rs",
                "core/src/integration/testbench.rs",
                "core/src/integration/external_sdk.rs",
            ):
                with self.subTest(path=path):
                    checks = self.checks(path)
                    self.assertEqual(
                        checks["cargo fmt"].command, ("cargo", "fmt", "--all", "--", "--check")
                    )
                    self.assertEqual(
                        checks[f"clippy {package}"].command,
                        (
                            "cargo",
                            "clippy",
                            "--locked",
                            "-p",
                            package,
                            "--all-targets",
                            "--",
                            "-D",
                            "warnings",
                        ),
                    )
                    self.assertEqual(
                        checks[f"test {package}"].command,
                        ("cargo", "test", "--locked", "--profile", "dev", "-p", package),
                    )
                    self.assertEqual(
                        checks["ipc:check"].command, ("npm", "run", "ipc:check", "--prefix", "ui")
                    )
                    self.assertFalse(checks["ipc:check"].skip)

    def test_all_core_rust_sources_plan_desktop_checks(self):
        # Public contracts can change through re-exports or private dependencies.
        with patch.object(Path, "is_dir", return_value=True):
            for source in (preflight.ROOT / "core/src").rglob("*.rs"):
                path = source.relative_to(preflight.ROOT).as_posix()
                with self.subTest(path=path):
                    checks = self.checks(path)
                    for name in (
                        "clippy autosar-config-desktop",
                        "test autosar-config-desktop",
                        "ipc:check",
                    ):
                        self.assertFalse(checks[name].skip)

    def test_core_ipc_reports_missing_ui_dependencies(self):
        with (
            patch.object(Path, "is_dir", return_value=False),
            redirect_stdout(io.StringIO()) as output,
        ):
            checks = plan({"core/src/arxml/diagnostics.rs"}, "main")
            self.assertEqual(execute(checks, dry_run=True), 0)
        self.assertIn("[PLAN] clippy autosar-config-desktop", output.getvalue())
        self.assertIn("[PLAN] test autosar-config-desktop", output.getvalue())
        self.assertIn("[SKIP] ipc:check (missing ui/node_modules)", output.getvalue())

    def test_core_and_desktop_share_one_format_check(self):
        checks = plan({"core/src/lib.rs", "src-tauri/src/workbench.rs"}, "main")
        self.assertEqual(sum(c.command[:2] == ("cargo", "fmt") for c in checks), 1)
        names = [c.name for c in checks]
        for name in ("test autosar-config-core", "test autosar-config-desktop", "ipc:check"):
            self.assertEqual(names.count(name), 1)

    def test_dependencies_and_headless_desktop_units(self):
        with patch("shutil.which", side_effect={"node", "cargo-deny"}.__contains__):
            for path in ("deny.toml", "Cargo.toml", "Cargo.lock", "ui/package.json"):
                with self.subTest(path=path):
                    check = self.checks(path)["cargo deny"]
                    self.assertEqual(check.command, ("cargo", "deny", "--locked", "check"))
                    self.assertFalse(check.skip)
            checks = self.checks("tests/desktop/project-and-editing.test.mjs")
            self.assertEqual(list(checks), ["quality", "desktop unit tests"])
            self.assertEqual(
                checks["desktop unit tests"].command,
                ("node", "--test", "tests/desktop/unit/*.test.mjs"),
            )
            self.assertFalse(checks["desktop unit tests"].skip)

    def test_missing_desktop_and_dependency_tools_report_skips(self):
        with (
            patch("shutil.which", return_value=None),
            patch.object(Path, "is_dir", return_value=False),
            redirect_stdout(io.StringIO()) as output,
        ):
            checks = plan(
                {"src-tauri/src/lib.rs", "tests/desktop/unit/readiness.test.mjs", "deny.toml"},
                "main",
            )
            self.assertEqual(execute(checks, dry_run=True), 0)
        self.assertIn("[SKIP] cargo deny (missing cargo-deny)", output.getvalue())
        self.assertIn("[SKIP] desktop unit tests (missing node)", output.getvalue())
        self.assertIn("[SKIP] ipc:check (missing ui/node_modules)", output.getvalue())

    def test_vocabulary_with_and_without_dependencies(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(preflight, "ROOT", Path(directory)),
        ):
            path = "core/src/messages.json"
            core = [
                "quality",
                "cargo fmt",
                "clippy autosar-config-core",
                "test autosar-config-core",
                "clippy autra-cli",
                "test autra-cli",
                "clippy autosar-config-desktop",
                "test autosar-config-desktop",
                "ipc:check",
            ]
            checks = self.checks(path)
            self.assertEqual(list(checks), [*core, "vocabulary"])
            self.assertEqual(
                {c.name: c.skip for c in checks.values() if c.skip},
                {"vocabulary": "missing ui/node_modules", "ipc:check": "missing ui/node_modules"},
            )
            self.assertEqual(list(self.checks(path, "README.md")), [*core, "vocabulary"])
            (Path(directory) / "ui/node_modules").mkdir(parents=True)
            checks = self.checks(path)
            self.assertEqual(list(checks), [*core, "vocabulary"])
            self.assertEqual(
                list(self.checks(path, "ui/src/App.tsx")),
                [*core, "UI format:check", "UI lint", "UI test", "UI build", "ui:review"],
            )
            check = checks["vocabulary"]
            self.assertFalse(check.skip)
            self.assertEqual(
                check.command, ("npm", "test", "--prefix", "ui", "--", "tests/vocabulary.test.mjs")
            )

    def test_missing_ui_dependencies_fail_once(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(preflight, "ROOT", Path(directory)),
            patch("subprocess.Popen") as start,
            redirect_stdout(io.StringIO()) as output,
        ):
            checks = plan({"ui/src/App.tsx"}, "main", True)
            self.assertEqual(execute(checks[1:]), 1)
            start.assert_not_called()
        self.assertEqual(output.getvalue().count("[FAIL]"), 1)
        self.assertIn("run npm ci --prefix ui", output.getvalue())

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
            self.assertEqual(
                checks["runtime quality"].command[-4:],
                ("--scope", "runtime", "--merge-base", "main"),
            )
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
                    if tool not in installed:
                        self.assertIn("optional workflows group", checks[tool].skip)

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
    def test_justfile_forwards_variadic_arguments(self):
        text = (preflight.ROOT / "justfile").read_text(encoding="utf-8")
        self.assertNotIn("}}}", text)
        self.assertIn(
            "preflight *args:\n    @uv run --locked python -X utf8 -m autosar_tooling preflight {{args}}",
            text,
        )
        if just := shutil.which("just"):
            result = subprocess.run(
                [just, "--summary"], cwd=preflight.ROOT, capture_output=True, check=True
            )
            self.assertIn(b"preflight", result.stdout.split())

    def test_cli_conflicting_bases(self):
        with (
            patch.object(sys, "argv", ["autosar_tooling", "preflight", "main", "--base", "other"]),
            redirect_stderr(io.StringIO()) as error,
            self.assertRaises(SystemExit) as caught,
        ):
            cli.main()
        self.assertEqual(caught.exception.code, 2)
        self.assertIn("--base", error.getvalue())
        self.assertIn("revision", error.getvalue())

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

    def test_executable_resolution_and_failure_codes(self):
        checks = [Check("test", "npm", ("npm", "test"))]
        with (
            patch("shutil.which", return_value="npm.cmd"),
            patch("subprocess.Popen") as start,
            redirect_stdout(io.StringIO()) as output,
        ):
            self.assertEqual(execute(checks, dry_run=True), 0)
            start.assert_not_called()
            self.assertIn("npm test", output.getvalue())
            start.return_value.__enter__.return_value.wait.return_value = -9
            self.assertEqual(execute(checks), 137)
            self.assertEqual(start.call_args.args[0], ("npm.cmd", "test"))
            start.side_effect = FileNotFoundError("missing executable")
            self.assertEqual(execute(checks), 127)
            self.assertIn("missing executable", output.getvalue())

    def test_c_build_uses_one_temporary_directory_and_cleans_up(self):
        with patch("shutil.which", return_value="installed"):
            checks = plan({"tests/c/example.c"}, "main")[-3:]
        with (
            patch.object(preflight, "TemporaryDirectory") as temp,
            redirect_stdout(io.StringIO()) as output,
        ):
            self.assertEqual(execute(checks, dry_run=True), 0)
            temp.assert_not_called()
            self.assertEqual(output.getvalue().count("<temp-build-dir>"), 3)

        for code in (0, 1):
            with patch("subprocess.Popen") as start, redirect_stdout(io.StringIO()):
                process = start.return_value.__enter__.return_value
                process.wait.side_effect = [0, 0, code]
                self.assertEqual(execute(checks), code)
                configure, build, test = [call.args[0] for call in start.call_args_list]
                directory = Path(configure[configure.index("-B") + 1])
                self.assertTrue(directory.name.startswith("autra-preflight-c-"))
                self.assertNotEqual(directory, preflight.ROOT / "build/c-tests")
                self.assertEqual(build[1:], ("--build", str(directory)))
                self.assertEqual(test[1:], ("--test-dir", str(directory), "--output-on-failure"))
                self.assertFalse(directory.exists())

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
