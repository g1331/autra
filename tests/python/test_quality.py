"""Protect the incremental format gate from hiding changed-line violations."""

import ast
import json
import os
import shlex
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from autosar_tooling import c_layout, quality


def _runtime_banner(filename: str, module: str = "Own  (BSW)") -> str:
    return (
        "/**\n"
        " * ============================================================================\n"
        " *      ___     __  __  ______   ____     ___\n"
        " *     /   |   / / / / /_  __/  / __ \\   /   |\n"
        " *    / /| |  / / / /   / /    / /_/ /  / /| |\n"
        " *   / ___ | / /_/ /   / /    / _, _/  / ___ |\n"
        " *  /_/  |_| \\____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime\n"
        " * ----------------------------------------------------------------------------\n"
        f" *  @file      {filename}\n"
        f" *  @module    {module}\n"
        " *  @brief     Test module summary.\n"
        " *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012\n"
        " *  @license   SPDX-License-Identifier: Apache-2.0\n"
        " * ============================================================================\n"
        " */\n"
    )


def _generated_banner(filename: str, module: str = "Own") -> str:
    return (
        "/**\n"
        " * ============================================================================\n"
        " *      ___     __  __  ______   ____     ___\n"
        " *     /   |   / / / / /_  __/  / __ \\   /   |\n"
        " *    / /| |  / / / /   / /    / /_/ /  / /| |\n"
        " *   / ___ | / /_/ /   / /    / _, _/  / ___ |\n"
        " *  /_/  |_| \\____/   /_/    /_/ |_|  /_/  |_|   AUTO-GENERATED  |  DO NOT EDIT\n"
        " * ----------------------------------------------------------------------------\n"
        f" *  @file       {filename}\n"
        f" *  @module     {module}\n"
        " *  @generator  Autra v0.4.0\n"
        " *  @standard   AUTOSAR CP R24-11  |  MISRA C:2012\n"
        " * ============================================================================\n"
        " */\n"
    )


def _divider(number: int, title: str) -> str:
    return (
        "/* ============================================================================\n"
        f" *  [{number:02d}] {title}\n"
        " * ============================================================================ */"
    )


class CSectionLayoutTests(unittest.TestCase):
    INCLUDES = _divider(1, "INCLUDES")
    VERSIONS = _divider(2, "VERSION CHECKS")
    DATA = _divider(3, "PRIVATE DATA")

    def test_optional_includes_and_version_checks_with_mapped_data(self):
        source = f"""\
{self.INCLUDES}

#include "Own.h"
#if OPTIONAL
#include "Dependency.h"
#endif

{self.VERSIONS}

#if OPTIONAL
#if !defined(DEPENDENCY_AR_RELEASE_MAJOR_VERSION)
#error "Missing release"
#endif
#endif

{self.DATA}

#define OWN_START_SEC_VAR_CLEARED_8
#include "Own_MemMap.h"
/* This comment mentions typedef. */
static uint8 state OWN_VAR_CLEARED_8;
#define OWN_STOP_SEC_VAR_CLEARED_8
#include "Own_MemMap.h"
"""
        self.assertEqual(c_layout.section_errors("Own.c", source, banners=True), [])
        source = source.replace(
            '#include "Dependency.h"', '#error "Early"\n#include "Dependency.h"'
        )
        errors = c_layout.section_errors("Own.c", source, banners=True)
        self.assertTrue(any("#error before the last ordinary include" in error for error in errors))

    def test_banners_have_exact_shape_and_nonempty_ordered_bodies(self):
        malformed = _divider(2, "PRIVATE DATA").replace("== */", "= */")
        legacy = "/* === Private Data ======================================================= */"
        source = (
            f'{self.INCLUDES}\n\n#include "Own.h"\n'
            f"{_divider(2, 'PRIVATE DATA')}\n\n/* empty */\n"
            f"{malformed}\n\n"
            f"{legacy}\n\n"
            f'{_divider(5, "VERSION CHECKS")}\n#error "Wrong release"\n'
        )
        errors = c_layout.section_errors("Own.c", source, banners=True)
        for expected in (
            "empty PRIVATE DATA",
            "canonical 3-line numbered",
            "legacy single-line section divider",
            "expected section number [03], found [05]",
            "followed by one blank line",
            "VERSION CHECKS section is out of order",
        ):
            self.assertTrue(any(expected in error for error in errors), errors)

    def test_header_sections_omit_empty_headings_and_separate_dependencies(self):
        macros = _divider(3, "PUBLIC MACROS & CONSTANTS")
        types = _divider(4, "PUBLIC TYPES")
        version_check = (
            '#if !defined(DEP_AR_RELEASE_MAJOR_VERSION)\n#error "missing AUTOSAR release"\n#endif'
        )
        source = f"""\
#ifndef OWN_H
#define OWN_H

{self.INCLUDES}

#if OPTIONAL
#include "Dependency.h"
#endif

{self.VERSIONS}

#if OPTIONAL
{version_check}
#endif

#ifdef __cplusplus
extern "C" {{
#endif

{macros}

#define OWN_VALUE 1

{types}

typedef unsigned char State;

#ifdef __cplusplus
}}
#endif
#endif
"""
        self.assertEqual(c_layout.section_errors("Own.h", source, banners=True), [])
        out_of_order = source.replace(macros, _divider(3, "PUBLIC TYPES")).replace(
            "#define OWN_VALUE 1", "typedef int Count;"
        )
        self.assertTrue(
            any(
                "PUBLIC TYPES section is out of order" in e
                for e in c_layout.section_errors("Own.h", out_of_order, banners=True)
            )
        )
        interleaved = source.replace(
            '#include "Dependency.h"', f'{version_check}\n#include "Dependency.h"'
        )
        errors = c_layout.section_errors("Own.h", interleaved, banners=True)
        self.assertTrue(
            any("#error outside the VERSION CHECKS section" in e for e in errors), errors
        )
        self.assertTrue(
            any(
                "INCLUDES accepts only ordinary includes and their conditional guards" in e
                for e in errors
            ),
            errors,
        )
        outside = source.replace(version_check, "").replace("#define OWN_VALUE 1", version_check)
        self.assertTrue(
            any(
                "#error outside the VERSION CHECKS section" in error
                for error in c_layout.section_errors("Own.h", outside, banners=True)
            )
        )
        self.assertEqual(
            c_layout.section_errors(
                "Own.h",
                f"{_divider(1, 'PUBLIC MACROS & CONSTANTS')}\n\n#define X 1\n",
                banners=True,
            ),
            [],
        )

    def test_typedef_is_rejected_inside_all_memory_classes_even_in_inactive_branches(self):
        for segment in ("CODE", "CONST_UNSPECIFIED", "VAR_INIT_8", "CONFIG_DATA_PREBUILD_64"):
            with self.subTest(segment=segment):
                source = (
                    "#if OPTIONAL\n"
                    "# define /* request */ \\\n"
                    f"OWN_START_SEC_{segment} /* mapping */\n"
                    '# include "Own_MemMap.h"\n'
                    f"# define OTHER_STOP_SEC_{segment}\n"
                    "typedef\n"
                    "    unsigned char State;\n"
                    f"# define OWN_STOP_SEC_{segment} // end mapping\n"
                    '# include "Own_MemMap.h"\n'
                    "#endif\n"
                    "typedef unsigned char Other;\n"
                )
                self.assertEqual(
                    c_layout.section_errors("Own.h", source),
                    ["Own.h:6: typedef inside a MemMap section"],
                )

    def test_runtime_header_banners_apply_to_each_layer_and_both_directories(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            paths = []
            for layer in ("bsw/comm/Own", "mcal/Own", "common", "ecu", "host"):
                for directory in ("include", "src"):
                    path = root / "runtime" / layer / directory
                    path.mkdir(parents=True)
                    for name in ("Own.h", "Own_MemMap.h", "Own_Version.h"):
                        (path / name).write_text(
                            _runtime_banner(name) + "#define OWN_GUARD\n", encoding="utf-8"
                        )
                    paths.append(path / "Own.h")
            self.assertEqual(
                c_layout.runtime_errors(root),
                [
                    f"{path.relative_to(root).as_posix()}:1: missing canonical C header section divider"
                    for path in sorted(paths)
                ],
            )
            (paths[0].parent / "Own_MemMap.h").write_text(
                _runtime_banner("Own_MemMap.h")
                + "#if defined(OWN_START_SEC_CODE)\ntypedef int Type;\n#endif\n",
                encoding="utf-8",
            )
            self.assertIn(
                "runtime/bsw/comm/Own/include/Own_MemMap.h:17: typedef inside a MemMap section",
                c_layout.runtime_errors(root),
            )

    def test_quality_checks_emitted_sources_in_selected_projects(self):
        with tempfile.TemporaryDirectory() as temporary:
            samples = Path(temporary)
            project = samples / "profile"
            source = project / "generated/src/Own.c"
            source.parent.mkdir(parents=True)
            (project / "target.json").write_text("{}", encoding="utf-8")
            source.write_text(_generated_banner("Own.c") + '#include "Own.h"\n', encoding="utf-8")
            include = project / "generated/include"
            include.mkdir()
            for name in ("Own.h", "Own_MemMap.h", "Own_Version.h"):
                (include / name).write_text(
                    _generated_banner(name) + "#define OWN_GUARD\n", encoding="utf-8"
                )
            self.assertEqual(
                c_layout.generated_errors(samples),
                [
                    "profile/generated/include/Own.h:1: missing canonical C header section divider",
                    "profile/generated/src/Own.c:15: ordinary include outside the INCLUDES section",
                    "profile/generated/src/Own.c:1: missing canonical INCLUDES section",
                ],
            )
            # Generated files must not carry the hand-written runtime subtitle.
            source.write_text(
                _runtime_banner("Own.c") + f'{self.INCLUDES}\n\n#include "Own.h"\n',
                encoding="utf-8",
            )
            self.assertTrue(
                any(
                    "AUTO-GENERATED  |  DO NOT EDIT" in e
                    for e in c_layout.generated_errors(samples)
                )
            )


class PythonEncodingTests(unittest.TestCase):
    def test_path_text_calls_declare_encoding(self):
        missing = []
        for directory in ("tools/python", "tests/python"):
            for path in sorted((quality.ROOT / directory).rglob("*.py")):
                for node in ast.walk(ast.parse(path.read_bytes(), filename=str(path))):
                    if (
                        isinstance(node, ast.Call)
                        and isinstance(node.func, ast.Attribute)
                        and node.func.attr in {"read_text", "write_text"}
                        and not any(keyword.arg == "encoding" for keyword in node.keywords)
                    ):
                        missing.append(f"{path.relative_to(quality.ROOT)}:{node.lineno}")
        self.assertEqual(missing, [], "Specify encoding='utf-8' for text files")


class CommitMessageTests(unittest.TestCase):
    def test_merge_base_accepts_make_style_argument_and_preserves_literal_refs(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)

            def git(*args):
                return subprocess.check_output(
                    ["git", "-c", "user.name=t", "-c", "user.email=t@t", *args],
                    cwd=root,
                    encoding="utf-8",
                    stderr=subprocess.STDOUT,
                ).strip()

            git("init", "--quiet", "-b", "master")
            git("commit", "--quiet", "--allow-empty", "-m", "test: base")
            base = git("rev-parse", "HEAD")
            git("update-ref", "refs/remotes/origin/master", base)
            git("commit", "--quiet", "--allow-empty", "-m", "test: topic")
            head = git("rev-parse", "HEAD")
            with (
                patch.object(quality, "ROOT", root),
                patch.object(quality, "check", return_value=[]) as check,
            ):
                self.assertEqual(quality.main(["--merge-base", "base=origin/master"]), 0)
                self.assertEqual(check.call_args.args, (base,))
                git("branch", "base=origin/master")
                self.assertEqual(quality.main(["--merge-base", "base=origin/master"]), 0)
                self.assertEqual(check.call_args.args, (head,))

    def test_source_quality_propagates_commit_failures(self):
        from contextlib import ExitStack

        from autosar_tooling import documentation

        with ExitStack() as stack:
            for name in (
                "source_paths",
                "scoped_paths",
                "document_size_errors",
                "text_leak_errors",
                "paired_tool_errors",
            ):
                stack.enter_context(patch.object(quality, name, return_value=[]))
            stack.enter_context(patch.object(quality, "changed_files", return_value=set()))
            stack.enter_context(patch.object(quality, "renamed_sources", return_value={}))
            stack.enter_context(patch.object(documentation, "check", return_value=[]))
            commits = stack.enter_context(
                patch.object(
                    quality,
                    "commit_range_errors",
                    return_value=["commit abc12345: invalid title"],
                )
            )
            self.assertEqual(
                quality.check("base", commit_head="topic"),
                [
                    "commit abc12345: invalid title",
                ],
            )
            commits.assert_called_once_with("base", "topic")

    def test_conventional_titles_and_breaking_footer(self):
        for message in (
            "feat: add support",
            "fix(dcm): handle timeout",
            "ci(workflows): check messages",
            "feat(rte)!: change contract\n\nBREAKING CHANGE: regenerate clients\n",
            "docs: describe usage\n\nRefs #12\n",
            "chore: update tools",
            "fix: handle timeout\n\n关联问题 Refs #12\n",
        ):
            with self.subTest(message=message):
                self.assertEqual(quality.commit_message_errors(message, "abc12345"), [])
        for message in (
            "add support",
            "Feat: add support",
            "style: tidy",
            "fix(): handle timeout",
            "fix(bad scope): handle timeout",
            "fix: ",
            "feat!: change contract",
        ):
            with self.subTest(message=message):
                errors = quality.commit_message_errors(message, "abc12345")
                self.assertTrue(errors)
                self.assertIn("abc12345", errors[0])
                self.assertIn(repr(message), errors[0])

    def test_shared_commit_and_pr_title_rules(self):
        for title in ("ci: check titles", "fix(ui): handle timeout (#123)", "docs: Refs #123"):
            with self.subTest(title=title):
                self.assertEqual(quality.commit_message_errors(title, "abc"), [])
                self.assertEqual(quality.pr_title_errors(title), [])
        self.assertEqual(quality.pr_title_errors("feat(api)!: change contract"), [])
        for title, reason in (
            ("fix: 修复超时", "ASCII"),
            ("fix: handle 超时", "ASCII"),
            ("fix: handle timeout！", "ASCII"),
            ("fix: handle\ttimeout", "printable ASCII"),
            ("fix: handle\x7ftimeout", "printable ASCII"),
            ("docs: update café", "ASCII"),
            ("style: tidy", "Conventional Commits"),
            ("Merge branch 'topic'", "Conventional Commits"),
            ("fix: clean /home/" + "ubuntu/workspace", "host home path"),
            ("ci: remove orca_" + "session_id:abcd", "internal orchestration session ID"),
        ):
            with self.subTest(title=title):
                self.assertIn(reason, quality.commit_message_errors(title, "abc")[0])
                self.assertIn(reason, quality.pr_title_errors(title)[0])

    def test_issue_closing_references_must_be_on_one_line(self):
        for message in (
            "fix(ui): avoid premature close\n\n#123 is unrelated\n",
            "fix(core): apply parser fix\n\n#456 details\n",
            "docs: explain conflicts\n\nHow to resolve:\n#789 details\n",
        ):
            with self.subTest(message=message):
                self.assertEqual(quality.commit_message_errors(message, "abc"), [])

    def test_issue_closing_references_belong_in_pr_body(self):
        for reference in (
            "Close #123",
            "Closes #123",
            "Closes https://github.com/g1331/autra/issues/123",
            "Resolves https://github.com/g1331/autra/issues/123",
            "closed: g1331/autra#123",
            "FIX #123",
            "Fixes #123",
            "Fixed: #123",
            "Resolve #123",
            "Resolves #123",
            "ResOLved:org-name/repo.name#123",
        ):
            with self.subTest(reference=reference):
                title = f"fix: handle timeout ({reference})"
                body = f"fix: handle timeout\n\n{reference}\n"
                for errors in (
                    quality.commit_message_errors(title, "abc"),
                    quality.commit_message_errors(body, "abc"),
                    quality.pr_title_errors(title),
                ):
                    self.assertIn("PR body", errors[0])

    def test_pr_title_cli(self):
        for title, status, reason in (
            ("ci: check titles", 0, ""),
            ("ci: 校验标题", 1, "ASCII"),
            ("style: tidy", 1, "Conventional Commits"),
            ("fix: handle timeout Closes #123", 1, "PR body"),
            ("", 1, "Conventional Commits"),
        ):
            with self.subTest(title=title):
                result = subprocess.run(
                    [
                        sys.executable,
                        "-X",
                        "utf8",
                        "-m",
                        "autosar_tooling",
                        "quality",
                        "--pr-title",
                        title,
                    ],
                    check=False,
                    capture_output=True,
                    encoding="utf-8",
                )
                self.assertEqual(result.returncode, status, result.stderr)
                self.assertEqual(result.stdout, "")
                if status:
                    self.assertIn("PR title", result.stderr)
                    self.assertIn(reason, result.stderr)
                else:
                    self.assertEqual(result.stderr, "")

    def test_pr_title_cli_option_like_values_and_mutual_exclusion(self):
        for entry in (("autosar_tooling", "quality"), ("autosar_tooling.quality",)):
            for args, status, reason in (
                (["--pr-title=--help"], 1, "PR title"),
                (["--pr-title=-invalid"], 1, "PR title"),
                (
                    ["--pr-title=ci: check titles", "--commit-msg", "COMMIT_EDITMSG"],
                    2,
                    "not allowed",
                ),
            ):
                with self.subTest(entry=entry, args=args):
                    result = subprocess.run(
                        [sys.executable, "-X", "utf8", "-m", *entry, *args],
                        check=False,
                        capture_output=True,
                        encoding="utf-8",
                    )
                    self.assertEqual(result.returncode, status, result.stderr)
                    self.assertIn(reason, result.stderr)

    def test_merge_and_generated_revert_exemptions(self):
        self.assertEqual(
            quality.commit_message_errors(
                "Merge branch 'topic'\nCloses #12",
                "a",
                merge=True,
            ),
            [],
        )
        revert = 'Revert "fix: handle timeout"\n\nThis reverts commit ' + "a" * 40 + ".\n"
        self.assertEqual(quality.commit_message_errors(revert, "a"), [])
        self.assertEqual(
            quality.commit_message_errors(
                revert + "\nSigned-off-by: Test <test@example.com>\n",
                "a",
            ),
            [],
        )
        self.assertTrue(quality.commit_message_errors('Revert "arbitrary bypass"', "a"))
        self.assertTrue(quality.commit_message_errors("Merge branch 'fake'", "a"))

    def test_real_pr_range_excludes_target_commits_and_checks_every_topic_commit(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)

            def git(*args):
                return subprocess.check_output(
                    ["git", "-c", "user.name=t", "-c", "user.email=t@t", *args],
                    cwd=root,
                    text=True,
                    stderr=subprocess.STDOUT,
                    input="",
                ).strip()

            git("init", "--quiet", "-b", "master")
            git("commit", "--quiet", "--allow-empty", "-m", "legacy title")
            base = git("rev-parse", "HEAD")
            git("switch", "--quiet", "-c", "topic")
            (root / "topic-file").write_text("topic\n", encoding="utf-8")
            git("add", "topic-file")
            git("commit", "--quiet", "--allow-empty", "-m", "invalid title")
            invalid = git("rev-parse", "HEAD")
            git("commit", "--quiet", "--allow-empty", "-m", "test: cover messages")
            head = git("rev-parse", "HEAD")
            git("switch", "--quiet", "master")
            (root / "target-file").write_text("target\n", encoding="utf-8")
            git("add", "target-file")
            git("commit", "--quiet", "--allow-empty", "-m", "unrelated legacy target")
            target = git("rev-parse", "HEAD")
            git("merge", "--quiet", "--no-ff", "topic", "-m", "Merge PR\n\nCloses #12")
            with patch.object(quality, "ROOT", root):
                for start, end in ((base, head), (target, head), (target, "HEAD")):
                    errors = quality.commit_range_errors(start, end)
                    self.assertEqual(len(errors), 1, errors)
                    self.assertIn(invalid[:8], errors[0])
                    self.assertIn("invalid title", errors[0])
                self.assertEqual(quality.commit_range_errors(head, head), [])
                empty = git("hash-object", "-w", "-t", "tree", "--stdin")
                self.assertEqual(len(quality.commit_range_errors(empty, base)), 1)
                with self.assertRaises(RuntimeError):
                    quality.commit_range_errors("missing", head)
            merge = git("rev-parse", "HEAD")
            git("revert", "--no-edit", "-m", "1", "HEAD")
            with patch.object(quality, "ROOT", root):
                self.assertEqual(quality.commit_range_errors(merge), [])
            (root / "file").write_text("content\n", encoding="utf-8")
            git("add", "file")
            git("commit", "--quiet", "-m", "test: add file")
            before_revert = git("rev-parse", "HEAD")
            git("revert", "--no-edit", "HEAD")
            with patch.object(quality, "ROOT", root):
                self.assertEqual(quality.commit_range_errors(before_revert), [])

    def test_installed_commit_msg_hook_uses_quality_cli(self):
        import yaml

        config = yaml.safe_load(
            (quality.ROOT / ".pre-commit-config.yaml").read_text(encoding="utf-8")
        )
        hook = next(h for h in config["repos"][0]["hooks"] if h["id"] == "commit-message")
        self.assertEqual(
            hook["entry"],
            "uv run --locked python -m autosar_tooling quality --commit-msg",
        )
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            subprocess.run(["git", "init", "--quiet", str(root)], check=True)
            hook["entry"] = shlex.join(
                [
                    sys.executable,
                    "-m",
                    "autosar_tooling",
                    "quality",
                    "--commit-msg",
                ]
            )
            config["repos"][0]["hooks"] = [hook]
            (root / ".pre-commit-config.yaml").write_text(json.dumps(config), encoding="utf-8")
            environment = {
                **os.environ,
                "PRE_COMMIT_HOME": str(root / "hook-cache"),
                "PYTHONPATH": str(quality.ROOT / "tools/python/src"),
            }
            subprocess.run(
                [sys.executable, "-m", "pre_commit", "install", "--hook-type", "commit-msg"],
                cwd=root,
                env=environment,
                check=True,
                capture_output=True,
            )
            for message, valid in (
                ("fix: handle timeout\n\nRefs #12", True),
                ("missing type", False),
            ):
                result = subprocess.run(
                    [
                        "git",
                        "-c",
                        "user.name=t",
                        "-c",
                        "user.email=t@t",
                        "commit",
                        "--allow-empty",
                        "-m",
                        message,
                    ],
                    cwd=root,
                    env=environment,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(result.returncode == 0, valid, result.stdout + result.stderr)
                if not valid:
                    self.assertIn("COMMIT_EDITMSG", result.stdout + result.stderr)
            merge_path = root / ".git/MERGE_HEAD"
            merge_path.write_text("a" * 40 + "\n", encoding="utf-8")
            message_file = root / ".git/COMMIT_EDITMSG"
            message_file.write_text("Merge branch 'topic'\n\nCloses #12\n", encoding="utf-8")
            with patch.object(quality, "ROOT", root):
                self.assertEqual(quality.main(["--commit-msg", str(message_file)]), 0)

    def test_source_quality_runs_bsw_gates_for_all_scope(self):
        import io
        from contextlib import ExitStack, redirect_stdout

        from autosar_tooling import c_standard, documentation

        with ExitStack() as stack:
            for name in (
                "commit_range_errors",
                "source_paths",
                "scoped_paths",
                "document_size_errors",
                "text_leak_errors",
                "paired_tool_errors",
            ):
                stack.enter_context(patch.object(quality, name, return_value=[]))
            stack.enter_context(patch.object(quality, "changed_files", return_value=set()))
            stack.enter_context(patch.object(quality, "renamed_sources", return_value={}))
            stack.enter_context(patch.object(documentation, "check", return_value=[]))
            host = stack.enter_context(
                patch.object(
                    c_standard,
                    "bsw_host_include_errors",
                    return_value=["host violation"],
                )
            )
            headers = stack.enter_context(
                patch.object(
                    c_standard,
                    "bsw_module_header_errors",
                    return_value=["header violation"],
                )
            )
            with redirect_stdout(io.StringIO()):
                errors = quality.check("base", scope="all")
            self.assertEqual(errors, ["host violation", "header violation"])
            host.assert_called_once_with(quality.ROOT)
            headers.assert_called_once_with(quality.ROOT)


class AttributeMacroTests(unittest.TestCase):
    def test_repository_attributes(self):
        self.assertEqual(quality.clang_format_attribute_macro_errors(quality.ROOT), [])

    def test_attributes_and_aliases_are_required_but_switches_and_values_are_not(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            runtime = root / "runtime"
            runtime.mkdir()
            (runtime / "Compiler.h").write_text(
                "#define AUTRA_THREAD_LOCAL __thread\n"
                "#define OS_HOST_THREAD_LOCAL AUTRA_THREAD_LOCAL\n"
                "#define DEMO_START_SEC_CODE\n"
                "#define DEMO_SEC_LEVEL (2u)\n"
                "#define DEMO_SEC_DEFAULT DEMO_SEC_LEVEL\n"
                "enum { DEMO_SEC_LOCKED, OS_HOST_UNUSED, OS_ATOMIC32_ALIGN };\n"
                "static OS_HOST_THREAD_LOCAL int value DEMO_SEC_DATA;\n"
                "#define DEMO_STOP_SEC_CODE\n",
                encoding="utf-8",
            )
            emit = root / "core/src/integration/emit"
            emit.mkdir(parents=True)
            (emit / "example.rs").write_text(
                '"RTE_Test_SEC_CODE void run(void);"', encoding="utf-8"
            )
            config = root / ".clang-format"
            names = [
                "AUTRA_THREAD_LOCAL",
                "DEMO_SEC_DATA",
                "OS_HOST_THREAD_LOCAL",
                "RTE_Test_SEC_CODE",
            ]
            for omitted in [None, *names]:
                with self.subTest(omitted=omitted):
                    config.write_text(
                        "AttributeMacros:\n" + "".join(f"  - {n}\n" for n in names if n != omitted),
                        encoding="utf-8",
                    )
                    expected = (
                        [f".clang-format: AttributeMacros missing {omitted}"] if omitted else []
                    )
                    self.assertEqual(quality.clang_format_attribute_macro_errors(root), expected)

    def test_templates_and_inspect_exclude_test_only_attributes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            template = root / "runtime/include/Memory.h.in"
            template.parent.mkdir(parents=True)
            template.write_text("extern int flag FOO_SEC_DATA;\n", encoding="utf-8")
            inspect = root / "core/src/integration/inspect/example.rs"
            inspect.parent.mkdir(parents=True)
            inspect.write_text(
                '#[cfg(test)]\n#[test]\nfn fixture() {\n    check("FAKE_SEC_DATA");\n}\n'
                'fn declaration() { emit("BAR_SEC_CODE void run(void);"); }\n',
                encoding="utf-8",
            )
            (root / ".clang-format").write_text("AttributeMacros:\n", encoding="utf-8")
            self.assertEqual(
                quality.clang_format_attribute_macro_errors(root),
                [
                    ".clang-format: AttributeMacros missing BAR_SEC_CODE",
                    ".clang-format: AttributeMacros missing FOO_SEC_DATA",
                ],
            )

    def test_switch_cast_constant_and_stale_attribute_are_unexpected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            runtime = root / "runtime"
            runtime.mkdir()
            (runtime / "Demo.h").write_text(
                "#define FOO_START_SEC_CODE\n#define FOO_SEC_LEVEL ((uint8)2u)\n"
                "#define FOO_STOP_SEC_CODE\n",
                encoding="utf-8",
            )
            names = ["FOO_SEC_LEVEL", "FOO_START_SEC_CODE", "FOO_STOP_SEC_CODE", "STALE_ATTRIBUTE"]
            (root / ".clang-format").write_text(
                "AttributeMacros:\n" + "".join(f"  - {name}\n" for name in names), encoding="utf-8"
            )
            self.assertEqual(
                quality.clang_format_attribute_macro_errors(root),
                [f".clang-format: AttributeMacros unexpected {name}" for name in names],
            )

    def test_duplicate_and_unsorted_attributes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".clang-format").write_text(
                "AttributeMacros:\n  - B\n  - A\n  - B\n", encoding="utf-8"
            )
            self.assertEqual(
                quality.clang_format_attribute_macro_errors(root),
                [
                    ".clang-format: AttributeMacros unexpected A",
                    ".clang-format: AttributeMacros unexpected B",
                    ".clang-format: AttributeMacros duplicate B",
                    ".clang-format: AttributeMacros must be sorted",
                ],
            )


class QualityTests(unittest.TestCase):
    def test_command_failure_keeps_stage_command_raw_exit_and_both_streams(self):
        with patch.object(
            quality.subprocess,
            "run",
            return_value=subprocess.CompletedProcess(
                ["git"],
                23,
                b"producer stdout",
                b"producer stderr",
            ),
        ):
            result = quality.run(["git", "diff", "missing"])
        self.assertEqual(result.returncode, 23)
        for text in (
            "quality:",
            "argv=['git', 'diff', 'missing']",
            "exit_code=23",
            "producer stdout",
            "producer stderr",
        ):
            self.assertIn(text, result.stderr)
        with (
            patch.object(
                quality.subprocess,
                "run",
                side_effect=subprocess.TimeoutExpired(
                    ["git"],
                    60,
                    output=b"before hang",
                    stderr=b"hung producer",
                ),
            ),
            self.assertRaises(RuntimeError) as failure,
        ):
            quality.run(["git", "diff"])
        for text in (
            "quality:",
            "argv=",
            "status=timeout",
            "exit_code=None",
            "before hang",
            "hung producer",
        ):
            self.assertIn(text, str(failure.exception))

    def test_clang_tidy_failure_prints_command_and_exit_once(self):
        with tempfile.TemporaryDirectory() as temporary:
            project = Path(temporary) / "sample"
            (project / "kernel").mkdir(parents=True)
            (project / "meta").mkdir()
            (project / "target.json").write_text(
                json.dumps(
                    {
                        "target": "linux-test",
                        "kernelPatches": [],
                        "includePaths": ["."],
                        "sources": ["unit.c"],
                        "entries": {},
                        "compilerFlags": ["-std=c99"],
                    }
                ),
                encoding="utf-8",
            )
            (project / "meta/integration.json").write_text(
                '{"originalBswSources":{}}', encoding="utf-8"
            )
            with (
                patch.object(
                    quality.subprocess,
                    "run",
                    return_value=subprocess.CompletedProcess(
                        ["clang-tidy"],
                        23,
                        b"producer stdout",
                        b"producer stderr",
                    ),
                ),
                self.assertRaises(RuntimeError) as failure,
            ):
                quality.clang_tidy_project(project, "clang-tidy")
            message = str(failure.exception)
            self.assertIn("sample: clang-tidy could not analyze unit.c", message)
            self.assertEqual(message.count("argv="), 1)
            self.assertEqual(message.count("exit_code=23"), 1)
            self.assertIn("producer stderr", message)

    def test_clang_format_and_clang_tidy_must_share_one_version(self):
        def lock(**versions):
            body = "".join(
                f'[[package]]\nname = "{name}"\nversion = "{version}"\n\n'
                for name, version in versions.items()
            )
            path = Path(temporary) / "uv.lock"
            path.write_text("version = 1\n\n" + body, encoding="utf-8")
            return path

        with tempfile.TemporaryDirectory() as temporary:
            self.assertEqual(
                quality.paired_tool_errors(
                    lock(**{"clang-format": "22.1.8", "clang-tidy": "22.1.8", "ruff": "0.16.9"})
                ),
                [],
            )
            self.assertEqual(
                quality.paired_tool_errors(
                    lock(**{"clang-format": "22.1.9", "clang-tidy": "22.1.8"})
                ),
                [
                    "uv.lock: clang-format 22.1.9, clang-tidy 22.1.8; upgrade clang-format and clang-tidy together to the same LLVM release"
                ],
            )
            self.assertEqual(len(quality.paired_tool_errors(lock(**{"clang-format": "22.1.8"}))), 1)
        self.assertEqual(quality.paired_tool_errors(), [])

    def test_first_commit_baseline_checks_every_added_line(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            subprocess.run(["git", "init", "--quiet", str(root)], check=True)
            baseline = (
                subprocess.check_output(
                    ["git", "hash-object", "-w", "-t", "tree", "--stdin"],
                    cwd=root,
                    input=b"",
                )
                .decode()
                .strip()
            )
            path = Path("scripts/new.py")
            (root / path).parent.mkdir()
            (root / path).write_text("first = 1\nsecond = 2\n", encoding="utf-8")
            subprocess.run(["git", "add", path.as_posix()], cwd=root, check=True)
            with patch.object(quality, "ROOT", root):
                self.assertEqual(quality.changed_lines(path, baseline, set()), {1, 2})

    def test_merge_base_compares_from_the_fork_not_the_advanced_branch(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            git = ["git", "-c", "user.name=t", "-c", "user.email=t@t"]
            subprocess.run(["git", "init", "--quiet", "-b", "trunk", str(root)], check=True)
            subprocess.run(
                [*git, "commit", "--quiet", "--allow-empty", "-m", "fork"], cwd=root, check=True
            )
            fork = subprocess.check_output(
                ["git", "rev-parse", "HEAD"], cwd=root, text=True
            ).strip()
            subprocess.run(["git", "switch", "--quiet", "-c", "topic"], cwd=root, check=True)
            subprocess.run(
                [*git, "commit", "--quiet", "--allow-empty", "-m", "topic"], cwd=root, check=True
            )
            subprocess.run(["git", "switch", "--quiet", "trunk"], cwd=root, check=True)
            subprocess.run(
                [*git, "commit", "--quiet", "--allow-empty", "-m", "advanced"], cwd=root, check=True
            )
            subprocess.run(["git", "switch", "--quiet", "topic"], cwd=root, check=True)
            with (
                patch.object(quality, "ROOT", root),
                patch.object(quality, "check", return_value=[]) as check,
            ):
                self.assertEqual(quality.main(["--merge-base", "trunk"]), 0)
                self.assertEqual(check.call_args.args[0], fork)
                self.assertEqual(quality.main(["--merge-base", "missing"]), 2)

    def test_resolve_ci_baseline_uses_live_pr_merge_parent_instead_of_stale_base(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            git = ["git", "-c", "user.name=t", "-c", "user.email=t@t"]
            subprocess.run(["git", "init", "--quiet", "-b", "master", str(root)], check=True)
            (root / "README.md").write_text("init\n", encoding="utf-8")
            subprocess.run(["git", "add", "."], cwd=root, check=True)
            subprocess.run([*git, "commit", "--quiet", "-m", "chore: init"], cwd=root, check=True)
            stale_base = subprocess.check_output(
                ["git", "rev-parse", "HEAD"], cwd=root, text=True
            ).strip()

            # PR branch adds two commits (including one bad commit title to verify full PR range).
            subprocess.run(["git", "switch", "--quiet", "-c", "pr-branch"], cwd=root, check=True)
            (root / "scripts").mkdir()
            (root / "scripts/pr_only.py").write_text("x = 1\n", encoding="utf-8")
            subprocess.run(["git", "add", "."], cwd=root, check=True)
            subprocess.run(
                [*git, "commit", "--quiet", "-m", "bad pr commit title"], cwd=root, check=True
            )
            (root / "scripts/pr_only.py").write_text("x = 2\n", encoding="utf-8")
            subprocess.run(["git", "add", "."], cwd=root, check=True)
            subprocess.run(
                [*git, "commit", "--quiet", "-m", "fix(ci): update script"], cwd=root, check=True
            )
            pr_head = subprocess.check_output(
                ["git", "rev-parse", "HEAD"], cwd=root, text=True
            ).strip()

            # master advances with an unrelated UI file after PR branch creation.
            subprocess.run(["git", "switch", "--quiet", "master"], cwd=root, check=True)
            (root / "ui/src").mkdir(parents=True)
            (root / "ui/src/unrelated.ts").write_text("export const a=1;\n", encoding="utf-8")
            subprocess.run(["git", "add", "."], cwd=root, check=True)
            subprocess.run(
                [*git, "commit", "--quiet", "-m", "bad master commit"], cwd=root, check=True
            )
            live_master = subprocess.check_output(
                ["git", "rev-parse", "HEAD"], cwd=root, text=True
            ).strip()

            # GitHub Actions synthetic PR merge commit: HEAD^1 = live_master, HEAD^2 = pr_head.
            subprocess.run(
                [*git, "merge", "--quiet", "--no-ff", pr_head, "-m", "Merge PR into master"],
                cwd=root,
                check=True,
            )

            with patch.object(quality, "ROOT", root):
                base, head = quality.resolve_ci_baseline(
                    pull_request=True,
                    base_revision=stale_base,
                    commit_head=pr_head,
                )
                self.assertEqual(base, live_master)
                self.assertEqual(head, pr_head)
                # Diff against live_master excludes master's unrelated UI file.
                self.assertEqual(quality.changed_files(base), {Path("scripts/pr_only.py")})
                self.assertIn(Path("ui/src/unrelated.ts"), quality.changed_files(stale_base))
                # Commit range still checks PR commits and excludes master's commit.
                errors = quality.commit_range_errors(base, head)
                self.assertEqual(len(errors), 1)
                self.assertIn("bad pr commit title", errors[0])

    def test_resolve_ci_baseline_handles_direct_merge_checkout_and_push_events(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            git = ["git", "-c", "user.name=t", "-c", "user.email=t@t"]
            subprocess.run(["git", "init", "--quiet", "-b", "master", str(root)], check=True)
            subprocess.run(
                [*git, "commit", "--quiet", "--allow-empty", "-m", "chore: init"],
                cwd=root,
                check=True,
            )
            base_sha = subprocess.check_output(
                ["git", "rev-parse", "HEAD"], cwd=root, text=True
            ).strip()

            subprocess.run(["git", "switch", "--quiet", "-c", "side"], cwd=root, check=True)
            subprocess.run(
                [*git, "commit", "--quiet", "--allow-empty", "-m", "feat: side"],
                cwd=root,
                check=True,
            )
            side_sha = subprocess.check_output(
                ["git", "rev-parse", "HEAD"], cwd=root, text=True
            ).strip()
            subprocess.run(["git", "switch", "--quiet", "master"], cwd=root, check=True)
            subprocess.run(
                [*git, "merge", "--quiet", "--no-ff", side_sha, "-m", "Merge side"],
                cwd=root,
                check=True,
            )
            head_sha = subprocess.check_output(
                ["git", "rev-parse", "HEAD"], cwd=root, text=True
            ).strip()
            empty_tree = (
                subprocess.check_output(
                    ["git", "hash-object", "-w", "-t", "tree", "--stdin"],
                    cwd=root,
                    input=b"",
                )
                .decode()
                .strip()
            )

            with patch.object(quality, "ROOT", root):
                # Direct checkout of a user merge commit (commit_head == HEAD, not HEAD^2)
                # must fall back to base_revision rather than treating HEAD^1 as PR base.
                self.assertEqual(
                    quality.resolve_ci_baseline(
                        pull_request=True,
                        base_revision=base_sha,
                        commit_head=head_sha,
                    ),
                    (base_sha, head_sha),
                )
                # Push event with explicit `before` SHA.
                self.assertEqual(
                    quality.resolve_ci_baseline(
                        pull_request=False,
                        base_revision=base_sha,
                        commit_head=head_sha,
                    ),
                    (base_sha, head_sha),
                )
                # First-push all-zero `before` or empty workflow_dispatch input -> empty tree.
                self.assertEqual(
                    quality.resolve_ci_baseline(
                        pull_request=False,
                        base_revision="0" * 40,
                        commit_head=head_sha,
                    ),
                    (empty_tree, head_sha),
                )
                self.assertEqual(
                    quality.resolve_ci_baseline(
                        pull_request=False,
                        base_revision="",
                        commit_head=head_sha,
                    ),
                    (empty_tree, head_sha),
                )

    def test_renamed_file_counts_only_its_edited_lines(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            git = ["git", "-c", "user.name=t", "-c", "user.email=t@t"]
            subprocess.run(["git", "init", "--quiet", str(root)], check=True)
            (root / "old.py").write_text("first = 1\nsecond = 2\nthird = 3\n", encoding="utf-8")
            subprocess.run(["git", "add", "."], cwd=root, check=True)
            subprocess.run([*git, "commit", "--quiet", "-m", "base"], cwd=root, check=True)
            subprocess.run(["git", "mv", "old.py", "new.py"], cwd=root, check=True)
            (root / "new.py").write_text("first = 1\nsecond = 20\nthird = 3\n", encoding="utf-8")
            with patch.object(quality, "ROOT", root):
                renamed = quality.renamed_sources("HEAD")
                self.assertEqual(renamed, {Path("new.py"): Path("old.py")})
                self.assertEqual(quality.changed_lines(Path("new.py"), "HEAD", set(), renamed), {2})

    def test_changed_line_formatting_fails_without_rejecting_legacy_lines(self):
        path = Path("core/src/example.rs")
        source = "fn old( ){ }\nfn new( ){ }\n"
        formatted = "fn old() {}\nfn new() {}\n"
        self.assertEqual(
            quality.changed_format_errors(path, source, formatted, {1}),
            ["core/src/example.rs:1: format differs from configured formatter"],
        )
        self.assertEqual(quality.changed_format_errors(path, source, formatted, {3}), [])

    def test_formatted_python_passes_format_gate(self):
        path = Path("tools/python/src/autosar_tooling/example.py")
        source = 'def greet(name):\n    return "Hello, " + name\n'
        self.assertIn(".py", quality.FORMAT_SUFFIXES)
        formatted = quality.formatted_source(path, source)
        self.assertEqual(formatted, source)
        self.assertEqual(quality.changed_format_errors(path, source, formatted, {1, 2}), [])

    def test_unformatted_python_fails_format_gate(self):
        path = Path("scripts/example.py")
        source = "def greet( name ):\n  return 'Hello, '+name\n"
        formatted = quality.formatted_source(path, source)
        self.assertEqual(formatted, 'def greet(name):\n    return "Hello, " + name\n')
        self.assertEqual(
            quality.changed_format_errors(path, source, formatted, {1, 2}),
            ["scripts/example.py:1: format differs from configured formatter"],
        )

    def test_python_formatter_requires_ruff(self):
        with (
            patch.object(quality, "ruff", return_value=None),
            self.assertRaisesRegex(RuntimeError, "^ruff is missing; run uv sync --locked$"),
        ):
            quality.formatted_source(Path("scripts/example.py"), "value = 1\n")

    def test_hygiene_rejects_trailing_space_and_python_syntax(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path("scripts/broken.py")
            target = Path(temporary) / path
            target.parent.mkdir()
            target.write_bytes(b"if True:  \n")
            with patch.object(quality, "ROOT", Path(temporary)):
                errors = quality.hygiene_errors(path)
        self.assertTrue(any("trailing whitespace" in error for error in errors))
        self.assertTrue(any("Python syntax error" in error for error in errors))

    def test_hygiene_rejects_argument_count_exemptions_in_rust(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for path, source, line in [
                (Path("core/src/lib.rs"), "#![allow(clippy::too_many_arguments)]\n", 1),
                (
                    Path("src-tauri/src/lib.rs"),
                    "#[expect(\n    clippy::too_many_arguments,\n)]\n",
                    2,
                ),
                (
                    Path("fuzz/fuzz_targets/input.rs"),
                    "#[cfg_attr(windows, allow(clippy::too_many_arguments))]\n",
                    1,
                ),
                (Path("core/src/ordinary.rs"), "#[allow(dead_code)]\nfn parse() {}\n", None),
            ]:
                with self.subTest(path=path), patch.object(quality, "ROOT", root):
                    target = root / path
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_text(source, encoding="utf-8")
                    with patch.object(quality, "repository_paths", return_value=[path]):
                        self.assertEqual(quality.scoped_paths("all"), [path])
                    expected = (
                        []
                        if line is None
                        else [f"{path.as_posix()}:{line}: keep Clippy's argument limit enabled"]
                    )
                    self.assertEqual(quality.hygiene_errors(path), expected)

    def test_real_git_worktree_content_and_installed_pre_push_wrapper(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "source"
            remote = Path(temporary) / "remote.git"
            subprocess.run(["git", "init", "--quiet", str(root)], check=True)
            subprocess.run(["git", "init", "--quiet", "--bare", str(remote)], check=True)

            def git(*args, check=True):
                return subprocess.run(
                    ["git", "-c", "user.name=t", "-c", "user.email=t@t", *args],
                    cwd=root,
                    check=check,
                    capture_output=True,
                    text=True,
                )

            path = Path("scripts/source.py")
            target = root / path
            target.parent.mkdir()
            clean, invalid = b"value = 1\n", b"value = 1 \n"
            target.write_bytes(clean)
            # Exercise the installed pre-push wrapper with the real source-selection,
            # byte-reading and hygiene chain, without running unrelated C checks.
            probe = root / ".git" / "quality_probe.py"
            probe.write_text(
                "import json\nfrom pathlib import Path\n"
                f"import sys\nsys.path.insert(0, {str(quality.ROOT / 'tools/python/src')!r})\n"
                "from autosar_tooling import quality\nquality.ROOT = Path.cwd()\n"
                "errors = [e for p in quality.scoped_paths('all') for e in quality.hygiene_errors(p)]\n"
                "print('HYGIENE=' + json.dumps(errors))\nraise SystemExit(bool(errors))\n",
                encoding="utf-8",
            )
            config = {
                "repos": [
                    {
                        "repo": "local",
                        "hooks": [
                            {
                                "id": "quality",
                                "name": "quality",
                                "language": "system",
                                "entry": shlex.join([sys.executable, str(probe)]),
                                "pass_filenames": False,
                                "always_run": True,
                                "verbose": True,
                                "stages": ["pre-push"],
                            }
                        ],
                    }
                ],
            }
            (root / ".pre-commit-config.yaml").write_text(json.dumps(config), encoding="utf-8")
            (root / ".gitattributes").write_text("*.py text eol=lf\n", encoding="utf-8")
            git("add", ".")
            git("commit", "--quiet", "-m", "clean source")
            clean_head = git("rev-parse", "HEAD").stdout.strip()
            git("remote", "add", "origin", str(remote))
            environment = {**os.environ, "PRE_COMMIT_HOME": str(Path(temporary) / "hooks")}
            subprocess.run(
                [sys.executable, "-m", "pre_commit", "install", "--hook-type", "pre-push"],
                cwd=root,
                env=environment,
                check=True,
                capture_output=True,
            )
            expected = ["scripts/source.py:1: trailing whitespace"]
            cases = (
                ("clean", clean, clean, [], []),
                ("unstaged", clean, invalid, expected, []),
                ("staged_masked", invalid, clean, [], expected),
                ("committed_invalid", invalid, invalid, expected, expected),
                ("staged_fix", clean, invalid, expected, []),
                (
                    "untracked",
                    clean,
                    clean,
                    ["scripts/local.py:1: trailing whitespace"],
                    ["scripts/local.py:1: trailing whitespace"],
                ),
            )
            for name, indexed, working, direct_errors, hook_errors in cases:
                with self.subTest(name=name):
                    git("reset", "--hard", clean_head)
                    git("commit", "--quiet", "--allow-empty", "-m", name)
                    if name in {"committed_invalid", "staged_fix"}:
                        target.write_bytes(invalid)
                        git("add", path.as_posix())
                        git("commit", "--quiet", "-m", "invalid committed source")
                    target.write_bytes(indexed)
                    git("add", path.as_posix())
                    target.write_bytes(working)
                    local = root / "scripts/local.py"
                    if name == "untracked":
                        local.write_bytes(invalid)
                    with patch.object(quality, "ROOT", root):
                        paths = quality.scoped_paths("all")
                        self.assertEqual(
                            paths, [Path("scripts/local.py"), path] if local.exists() else [path]
                        )
                        self.assertEqual(
                            [e for p in paths for e in quality.hygiene_errors(p)],
                            direct_errors,
                        )
                        if name == "unstaged":
                            self.assertEqual(quality.changed_lines(path, "HEAD", set()), {1})
                        if name == "untracked":
                            self.assertEqual(
                                quality.source_paths(untracked_only=True),
                                [Path("scripts/local.py")],
                            )
                    before = git("status", "--porcelain").stdout
                    result = subprocess.run(
                        ["git", "push", "origin", f"HEAD:refs/heads/{name}"],
                        cwd=root,
                        env=environment,
                        capture_output=True,
                        text=True,
                        check=False,
                    )
                    self.assertEqual(
                        result.returncode, 1 if hook_errors else 0, result.stdout + result.stderr
                    )
                    self.assertIn(
                        "HYGIENE=" + json.dumps(hook_errors), result.stdout + result.stderr
                    )
                    self.assertEqual(git("status", "--porcelain").stdout, before)
                    self.assertEqual(target.read_bytes(), working)
                    self.assertEqual(git("show", f":{path.as_posix()}").stdout.encode(), indexed)

    def test_markdown_badge_gate_rejects_malformed_urls_with_file_and_line(self):
        bad = "https://img.shields.io/" + "actions/workflows/checks.yml/badge.svg?branch=master"
        files = {
            "README.md": f'<img src="{bad}">\n',
            "README.zh-CN.md": f"# 简体中文\n![CI]({bad})\n",
            "docs/nested/ci.MD": f"[badge]: {bad}\n",
            "docs/valid.md": (
                "![CI](https://github.com/g1331/autra/actions/workflows/checks.yml/badge.svg?branch=master)\n"
                "![CI](https://img.shields.io/github/actions/workflow/status/g1331/autra/checks.yml?branch=master)\n"
                "![License](https://img.shields.io/badge/License-Apache--2.0-blue)\n"
            ),
            "fixture.py": bad,
        }
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for name, content in files.items():
                target = root / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(content, encoding="utf-8")
            paths = [Path(name) for name in files] + [Path("deleted.md")]
            with (
                patch.object(quality, "ROOT", root),
                patch.object(
                    quality,
                    "repository_paths",
                    return_value=paths,
                ),
            ):
                errors = quality.markdown_badge_errors()
        guidance = (
            "malformed workflow badge URL; "
            "use github.com/<owner>/<repo>/actions/workflows/<workflow>/badge.svg"
        )
        self.assertEqual(
            errors,
            [
                f"README.md:1: {guidance}",
                f"README.zh-CN.md:2: {guidance}",
                f"docs/nested/ci.MD:1: {guidance}",
            ],
        )

    def test_oversized_documents_fail_outside_exempt_records(self):
        limit = quality.DOCUMENT_LIMIT
        agents_limit = quality.AGENTS_LIMIT
        adr_limit = quality.ACTIVE_ADR_LIMIT
        files = {
            "docs/large.md": b"x" * (limit + 1),
            "AGENTS.md": b"x" * (agents_limit + 1),
            "docs/limit.md": b"x" * limit,
            # CRLF line ends of a Windows checkout do not count.
            "docs/crlf.md": b"x\r\n" * (limit // 2),
            "docs/adr/0001-record.md": b"x" * (adr_limit + 1),
            "docs/adr/0002-within-limit.md": b"x" * adr_limit,
            "docs/adr/archive/0011-archived.md": b"x" * (limit + 1),
            "CHANGELOG.md": b"x" * (limit + 1),
            "docs/large.txt": b"x" * (limit + 1),
        }
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for name, content in files.items():
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_bytes(content)
            with patch.object(quality, "ROOT", root):
                errors = quality.document_size_errors([Path(name) for name in files])
        self.assertEqual(len(errors), 3, errors)
        self.assertTrue(errors[0].startswith(f"docs/large.md: {limit + 1} bytes exceeds"), errors)
        self.assertTrue(
            errors[1].startswith(f"AGENTS.md: {agents_limit + 1} bytes exceeds"), errors
        )
        self.assertTrue(
            errors[2].startswith(f"docs/adr/0001-record.md: {adr_limit + 1} bytes exceeds"), errors
        )

    def test_runtime_c_files_open_with_the_file_description(self):
        valid_c = _runtime_banner("valid.c").encode("utf-8") + b"int x;\n"
        valid_h = _runtime_banner("valid.h").replace("\n", "\r\n").encode("utf-8")
        files = {
            "runtime/valid.c": valid_c,
            "runtime/valid.h": valid_h,
            "runtime/legacy.c": b"/** @file Owns the state. */\nint x;\n",
            "runtime/generated.c": _generated_banner("generated.c").encode("utf-8"),
            "runtime/non_ascii.c": _runtime_banner("non_ascii.c")
            .replace("Test", "T\u00e9st")
            .encode("utf-8"),
            "runtime/misra_r3_1.c": _runtime_banner("misra_r3_1.c")
            .replace("Test", "http://x")
            .encode("utf-8"),
            "runtime/missing.c": b"#include <stdint.h>\n",
        }
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for name, content in files.items():
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_bytes(content)
            with patch.object(quality, "ROOT", root):
                failing = [name for name in files if quality.file_header_errors(Path(name))]
        self.assertEqual(
            failing,
            [
                "runtime/legacy.c",
                "runtime/generated.c",
                "runtime/non_ascii.c",
                "runtime/misra_r3_1.c",
                "runtime/missing.c",
            ],
        )

    def test_diff_hunk_counts_added_lines(self):
        diff = "@@ -2,0 +3,2 @@\n+a\n+b\n@@ -8 +10,0 @@\n-old\n"
        lines = set()
        for match in quality.HUNK.finditer(diff):
            start = int(match.group(1))
            count = int(match.group(2) or "1")
            lines.update(range(start, start + count))
        self.assertEqual(lines, {3, 4})

    def test_core_assets_is_included_in_core_and_all_quality_scopes(self):
        self.assertIn("core-assets/", quality.SOURCE_ROOTS)
        asset_build = Path("core-assets/build.rs")
        with patch.object(quality, "source_paths", return_value=[asset_build]):
            self.assertEqual(quality.scoped_paths("core"), [asset_build])
            self.assertEqual(quality.scoped_paths("all"), [asset_build])

    def test_text_leak_gate_blocks_host_paths_and_internal_handles_but_allows_placeholders(self):
        host_home = "/home/" + "ubuntu/project/file.txt"
        dev_linux_home = "/home/" + "developer/work/repo"
        dev_macos_home = "/Users/" + "developer/work/repo"
        orca_dir = "/tmp/." + "orca/state.json"
        t3_dir = "/var/." + "t3/cache.txt"
        local_ws_dir = "/var/." + "ket" + "tu/workspace.json"
        local_ws_uri = "see " + "ket" + "tu://session/abc"
        win_private = r"C:\Users\dev" + r"\Documents\proj"
        win_json_escaped = r'{"path":"C:\\Users\\bob\\project"}'
        handle_nolan = "ping " + "bot:" + "No" + "lan"
        handle_mira = "cc " + "bot:" + "Mi" + "ra"
        handle_owen = "cc " + "bot:" + "Ow" + "en"
        session_id = "from " + "orca_" + "session_id:1234"
        worker_id = "task " + "struct" + "worker_abc"
        slang_guard = "独占区" + "违章" + "抓拍"
        slang_can = "量产" + "全血 CAN"
        slang_gold = "30 个" + "黄金" + "模块"

        files = {
            "docs/clean.md": (
                b"Use /home/<user>/project, /Users/<user>/project, or C:\\Users\\<user>\\project as placeholders.\n"
                b"Fixture paths: /home/user/project/App.arxml and C:\\Users\\alice\\AppData\\Local\n"
                b'Escaped fixture: {"path":"C:\\\\Users\\\\alice\\\\AppData\\\\Local"}\n'
                b"API route: https://example.com/users/profile\n"
                b"Local non-matching path: /var/kettle/state.json and https://example.com/kettle\n"
            ),
            "docs/leak_home.md": f"see {host_home}\n".encode(),
            "docs/leak_dev_unix.md": f"{dev_linux_home}\n{dev_macos_home}\n".encode(),
            "docs/leak_orca.md": f"state at {orca_dir}\n".encode(),
            "docs/leak_t3.md": f"cache at {t3_dir}\n".encode(),
            "docs/leak_local_ws.md": f"dir={local_ws_dir}\nuri={local_ws_uri}\n".encode(),
            "docs/leak_win.md": f"path={win_private}\n{win_json_escaped}\n".encode(),
            "docs/leak_bots.md": (
                f"{handle_nolan}\n{handle_mira}\n{handle_owen}\n{session_id}\n{worker_id}\n"
            ).encode(),
            "docs/leak_slang.md": f"{slang_guard}\n{slang_can}\n{slang_gold}\n".encode(),
            "assets/binary.bin": b"\x00\x01" + host_home.encode(),
            "tools/python/src/autosar_tooling/quality.py": f"{host_home}\n".encode(),
            "tests/python/test_quality.py": f"{session_id}\n".encode(),
        }
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for name, content in files.items():
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_bytes(content)
            with patch.object(quality, "ROOT", root):
                errors = quality.text_leak_errors([Path(name) for name in files])
        self.assertEqual(len(errors), 17, errors)
        self.assertTrue(any(e.startswith("docs/leak_home.md:1:") for e in errors), errors)
        self.assertEqual(
            sum(1 for e in errors if e.startswith("docs/leak_dev_unix.md:")), 2, errors
        )
        self.assertTrue(any(e.startswith("docs/leak_orca.md:1:") for e in errors), errors)
        self.assertTrue(any(e.startswith("docs/leak_t3.md:1:") for e in errors), errors)
        self.assertEqual(
            sum(1 for e in errors if e.startswith("docs/leak_local_ws.md:")), 2, errors
        )
        self.assertEqual(sum(1 for e in errors if e.startswith("docs/leak_win.md:")), 2, errors)
        self.assertEqual(sum(1 for e in errors if e.startswith("docs/leak_bots.md:")), 5, errors)
        self.assertEqual(sum(1 for e in errors if e.startswith("docs/leak_slang.md:")), 3, errors)
        self.assertFalse(any("clean.md" in e or "binary.bin" in e for e in errors), errors)
        self.assertFalse(any("quality.py" in e for e in errors), errors)

    def test_text_leak_gate_recognizes_bare_handles_and_assigned_roles(self):
        for comment in (
            "/* per Mi" + "ra §6 */",
            "// 按NO" + "LAN的意见",
            "{/* @mi" + "ra */}",
            "// 与Ow" + "en核对台架状态",
            "/* @ow" + "en */",
            "Worker A: layout",
            "Worker #12",
            "reviewer-2: check",
            "评审 B：通过",
            "[Worker] done",
            "[评审] 已确认",
        ):
            with self.subTest(comment=comment):
                hits = quality.find_text_leaks("clean\n" + comment)
                self.assertEqual([line for line, _ in hits], [2])

    def test_text_leak_gate_allows_identifiers_and_ordinary_worker_and_review_text(self):
        self.assertEqual(
            quality.find_text_leaks(
                "Miranda, admiral, "
                + "No"
                + "lanville, "
                + "Mi"
                + "ra_Task, Rte_"
                + "No"
                + "lan, "
                + "Mi"
                + "ra2, "
                + "Bow"
                + "en, "
                + "Ow"
                + "en_Task, Rte_"
                + "Ow"
                + "en\n"
                "AUTOSAR OS worker thread, WorkerTask, worker_id, worker: Option<JoinHandle<()>>\n"
                "Ask the reviewer to review a worker pool. 评审 AUTOSAR 规范和评审 C 代码。"
            ),
            [],
        )

    def test_commit_msg_hook_strips_verbose_diff_and_comments_without_hiding_body_leaks(self):
        leaked_path = "/home/" + "developer/workspace"
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            subprocess.run(["git", "init", "--quiet", str(root)], check=True)
            msg_file = root / ".git/COMMIT_EDITMSG"
            # Cleanup commit via `git commit -v`: leaked path appears only in deleted verbose diff
            # after Git's scissors line and in a `#` comment line -> hook must allow it.
            msg_file.write_text(
                "chore: remove stray personal path\n\n"
                f"# modified: {leaked_path}\n"
                f"{quality.GIT_SCISSORS}\n"
                "diff --git a/docs/a.md b/docs/a.md\n"
                f"-{leaked_path}\n",
                encoding="utf-8",
            )
            with patch.object(quality, "ROOT", root):
                self.assertEqual(quality.main(["--commit-msg", str(msg_file)]), 0)

            # Leaked path in actual commit body before scissors line must still fail the hook.
            msg_file.write_text(
                f"chore: update notes\n\nTested at {leaked_path}\n"
                f"{quality.GIT_SCISSORS}\n"
                "diff --git a/docs/a.md b/docs/a.md\n",
                encoding="utf-8",
            )
            with patch.object(quality, "ROOT", root):
                self.assertEqual(quality.main(["--commit-msg", str(msg_file)]), 1)

    def test_commit_message_errors_rejects_leaked_host_paths_and_internal_handles(self):
        leaked_path = "/home/" + "ubuntu/workspace"
        leaked_handle = "orca_" + "session_id:abcd"
        path_errors = quality.commit_message_errors(
            f"fix: clean script\n\nTested at {leaked_path}\n", "abc12345"
        )
        self.assertEqual(len(path_errors), 1, path_errors)
        self.assertIn("host home path", path_errors[0])

        handle_errors = quality.commit_message_errors(
            f"chore: update config\n\nTrace {leaked_handle}\n", "def67890"
        )
        self.assertEqual(len(handle_errors), 1, handle_errors)
        self.assertIn("internal orchestration session ID", handle_errors[0])

    def test_source_quality_propagates_text_leak_failures(self):
        import io
        from contextlib import ExitStack, redirect_stdout

        from autosar_tooling import documentation

        with ExitStack() as stack:
            for name in (
                "commit_range_errors",
                "source_paths",
                "scoped_paths",
                "document_size_errors",
                "paired_tool_errors",
            ):
                stack.enter_context(patch.object(quality, name, return_value=[]))
            stack.enter_context(patch.object(quality, "changed_files", return_value=set()))
            stack.enter_context(patch.object(quality, "renamed_sources", return_value={}))
            stack.enter_context(patch.object(documentation, "check", return_value=[]))
            stack.enter_context(
                patch.object(
                    quality,
                    "text_leak_errors",
                    return_value=["docs/bad.md:1: forbidden host home path"],
                )
            )
            with redirect_stdout(io.StringIO()):
                errors = quality.check("base", scope="tooling")
            self.assertEqual(errors, ["docs/bad.md:1: forbidden host home path"])

    def test_module_capability_ssot_gate_catches_runtime_coverage_and_ui_drift(self):
        from autosar_tooling import coverage

        self.assertEqual(quality.module_capability_errors(), [])

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for rel in (
                "runtime/bsw/comm/Com/src/Com.c",
                "runtime/bsw/comm/LSduR/src/LSduR.c",
                "runtime/bsw/lib/E2E/src/E2E.c",
                "runtime/mcal/Can/src/Can.c",
                "runtime/mcal/Fls/src/Fls.c",
                "runtime/os/src/Os.c",
                "runtime/ecu/src/Ecu_Target.c",
            ):
                target = root / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("/** @file stub */\n", encoding="utf-8")

            model_file = root / quality.UI_ARCH_MODEL_PATH
            model_file.parent.mkdir(parents=True, exist_ok=True)
            clean_model = (
                "function buildArchitectureModel() {\n"
                "  const modules: Record<string, ArchModuleNode> = {\n"
                "    RTE: makeModule('Rte', 'teal', '', 'scheduling'),\n"
                "    Os: makeModule('Os', 'teal', '', 'scheduling'),\n"
                "    EcuM: makeModule('EcuM', 'teal', '', 'configuration'),\n"
                "    Com: makeModule('Com', 'blue', '', 'communication'),\n"
                "    // Library used by Com\n"
                "    E2E: makeModule('E2E', 'blue', '', 'communication'),\n"
                "    LSduR: makeModule('LSduR', 'blue', '', 'communication', { planned: false }),\n"
                "    Can: makeModule('Can', 'blue', '', 'communication'),\n"
                "    Fls: makeModule('Fls', 'teal', '', 'diagnostics', { planned: false }),\n"
                "    CanTrcv: makeModule('CanTrcv', 'neutral', '', 'planned', { planned: true, plannedTag: 'M4' }),\n"
                "    CDD: { id: 'CDD', planned: false },\n"
                "  };\n"
                "  return modules;\n"
                "}\n"
            )
            model_file.write_text(clean_model, encoding="utf-8")

            bsw = [
                coverage.d("Com", "COM"),
                coverage.d("LSduR", "LSduRouter"),
                coverage.d("E2E", "E2ELibrary"),
                coverage.d("Can", "CANDriver"),
                coverage.d("Fls", "FlashDriver"),
                coverage.d("Os", "OS"),
                coverage.m("EcuM", "ECUStateManager", "v0.4.0", coverage.SUBSTITUTE),
                coverage.m("CanTrcv", "CANTransceiverDriver", "v0.4.0"),
            ]
            self.assertEqual(
                quality.module_capability_errors(
                    root, bsw_modules=bsw, substitutes={"EcuM": "Ecu_Target"}
                ),
                [],
            )

            model_file.write_text(clean_model.replace("E2E:", "Removed:"), encoding="utf-8")
            self.assertTrue(
                any(
                    "missing delivered runtime module E2E" in error
                    for error in quality.module_capability_errors(
                        root, bsw_modules=bsw, substitutes={"EcuM": "Ecu_Target"}
                    )
                )
            )
            model_file.write_text(clean_model, encoding="utf-8")

            # Drift 1: coverage.py misses a delivered runtime module and claims an undelivered one
            drifted_bsw = [
                coverage.d("Com", "COM"),
                coverage.d("Can", "CANDriver"),
                coverage.d("Os", "OS"),
                coverage.d("CanTrcv", "CANTransceiverDriver"),
                coverage.m("EcuM", "ECUStateManager", "v0.4.0", coverage.SUBSTITUTE),
            ]
            cov_errors = quality.module_capability_errors(
                root,
                bsw_modules=drifted_bsw,
                substitutes={"EcuM": "Ecu_Target"},
            )
            self.assertTrue(any("Fls" in e and "LSduR" in e for e in cov_errors), cov_errors)
            self.assertTrue(any("CanTrcv" in e for e in cov_errors), cov_errors)

            # Drift 2: UI marks delivered Fls as planned: true and undelivered CanTrcv as delivered
            drifted_model = clean_model.replace(
                "Fls: makeModule('Fls', 'teal', '', 'diagnostics', { planned: false }),",
                "Fls: makeModule('Fls', 'neutral', '', 'planned', { planned: true, plannedTag: 'M5' }),",
            ).replace(
                "CanTrcv: makeModule('CanTrcv', 'neutral', '', 'planned', { planned: true, plannedTag: 'M4' }),",
                "CanTrcv: makeModule('CanTrcv', 'blue', 'Host Normal', 'communication'),",
            )
            model_file.write_text(drifted_model, encoding="utf-8")
            ui_errors = quality.module_capability_errors(
                root,
                bsw_modules=bsw,
                substitutes={"EcuM": "Ecu_Target"},
            )
            self.assertEqual(len(ui_errors), 2, ui_errors)
            self.assertTrue(any("Fls" in e and "planned: true" in e for e in ui_errors), ui_errors)
            self.assertTrue(
                any("CanTrcv" in e and "planned: true" in e for e in ui_errors), ui_errors
            )

    def test_readme_gate_forbids_internal_names_in_both_languages(self):
        self.assertEqual(quality.readme_internal_name_errors(), [])
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "README.md").write_text(
                "Virtual ECU\nUses `HostBatchV2` and `HostBatchV3`.\n", encoding="utf-8"
            )
            (root / "README.zh-CN.md").write_text(
                "使用虚拟 NOR。\n验证 `host-emulated-nv-store` 与 `ecu_host_batch`。\n",
                encoding="utf-8",
            )
            (root / "README.internal.md").write_text("HostBatchV2", encoding="utf-8")
            guidance = "describe product capability directly instead"
            self.assertEqual(
                quality.readme_internal_name_errors(root),
                [
                    f"README.md:2: forbidden internal name HostBatchV2; {guidance}",
                    f"README.md:2: forbidden internal name HostBatchV3; {guidance}",
                    f"README.zh-CN.md:2: forbidden internal name host-emulated-nv-store; {guidance}",
                    f"README.zh-CN.md:2: forbidden internal name ecu_host_batch; {guidance}",
                ],
            )

    def test_backend_messages_gate_forbids_internal_protocol_names(self):
        self.assertEqual(quality.backend_message_leak_errors(), [])
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.assertEqual(
                quality.backend_message_leak_errors(root),
                ["core/src/messages.json: backend messages bundle is missing"],
            )
            messages_path = root / "core" / "src" / "messages.json"
            messages_path.parent.mkdir(parents=True)
            messages_path.write_text(
                json.dumps(
                    {
                        "zh-CN": {
                            "backend.testbench.ok": "当前虚拟 ECU 未启用 CanSM / CanNm 网络管理。",
                            "backend.testbench.v2": "当前协议版本（HostBatchV2）不支持持续 Bus-Off。",
                            "backend.testbench.bin": "无法启动 ecu_host_batch.exe 进程。",
                        },
                        "en-US": {
                            "backend.testbench.v3": "Requires HostBatchV3 and host-emulated-nv-store.",
                        },
                    },
                    ensure_ascii=False,
                    indent=2,
                )
                + "\n",
                encoding="utf-8",
            )
            guidance = "describe user-visible behavior directly instead"
            self.assertEqual(
                quality.backend_message_leak_errors(root),
                [
                    f"core/src/messages.json:4: forbidden internal name HostBatchV2; {guidance}",
                    f"core/src/messages.json:5: forbidden internal name ecu_host_batch; {guidance}",
                    f"core/src/messages.json:8: forbidden internal name HostBatchV3; {guidance}",
                    f"core/src/messages.json:8: forbidden internal name host-emulated-nv-store; {guidance}",
                ],
            )

    def test_cli_help_gate_forbids_internal_protocol_names(self):
        self.assertEqual(quality.cli_help_leak_errors(), [])
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.assertEqual(
                quality.cli_help_leak_errors(root),
                ["cli/src/args.rs: CLI argument definitions are missing"],
            )
            args_path = root / "cli" / "src" / "args.rs"
            args_path.parent.mkdir(parents=True)
            args_path.write_text(
                'const OK: &str = "Replay through a virtual ECU using segmented streaming batches.";\n'
                'const OK2: &str = "Reuse a pre-built virtual ECU batch executable.";\n',
                encoding="utf-8",
            )
            self.assertEqual(quality.cli_help_leak_errors(root), [])

            args_path.write_text(
                'const CLEAN: &str = "Stream-replay a CAN trace in safe replay segments";\n'
                'const LEAK_BARE: &str = "Max Rx frames per HostBatch segment";\n'
                'const LEAK_VER: &str = "Uses HostBatchV2 and HostBatchV3 streaming";\n'
                'const LEAK_BIN: &str = "Reuse a pre-built ecu_host_batch executable";\n'
                'const LEAK_NV: &str = "Uses host-emulated-nv-store";\n',
                encoding="utf-8",
            )
            guidance = "describe user-visible CLI behavior directly instead"
            self.assertEqual(
                quality.cli_help_leak_errors(root),
                [
                    f"cli/src/args.rs:2: forbidden internal name HostBatch; {guidance}",
                    f"cli/src/args.rs:3: forbidden internal name HostBatchV2; {guidance}",
                    f"cli/src/args.rs:3: forbidden internal name HostBatchV3; {guidance}",
                    f"cli/src/args.rs:4: forbidden internal name ecu_host_batch; {guidance}",
                    f"cli/src/args.rs:5: forbidden internal name host-emulated-nv-store; {guidance}",
                ],
            )

    def test_readme_bare_issue_gate_forbids_unlinked_tracker_numbers(self):
        self.assertEqual(quality.readme_bare_issue_errors(), [])
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "README.md").write_text(
                '<a href="#why-autra">Why</a>\n'
                '<a href="https://github.com/g1331/autra/issues/931">#931</a>\n'
                "Color #2563eb and #111827 and [Issue #930](https://github.com/g1331/autra/issues/930).\n"
                "```sh\n"
                "#123 comment inside fenced code block\n"
                "```\n"
                "Lossless DBC Delta Diff (`#785`) and roadmap item #930.\n",
                encoding="utf-8",
            )
            (root / "README.zh-CN.md").write_text(
                '<a href="#3-分钟快速上手">快速上手</a>\n'
                "## 3 分钟快速上手\n"
                "新增功能（#785／#931）。\n",
                encoding="utf-8",
            )
            guidance = "describe product capability directly or link explicitly"
            self.assertEqual(
                quality.readme_bare_issue_errors(root),
                [
                    f"README.md:7: forbidden bare issue reference #785; {guidance}",
                    f"README.md:7: forbidden bare issue reference #930; {guidance}",
                    f"README.zh-CN.md:3: forbidden bare issue reference #785; {guidance}",
                    f"README.zh-CN.md:3: forbidden bare issue reference #931; {guidance}",
                ],
            )

    def test_ui_i18n_issue_leak_gate_forbids_internal_tracker_numbers(self):
        self.assertEqual(quality.ui_i18n_issue_leak_errors(), [])

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            i18n_dir = root / "ui" / "src" / "i18n"
            i18n_dir.mkdir(parents=True)
            (i18n_dir / "clean.ts").write_text(
                "export const clean = { a: 'Single-core SC1 schedule', color: '#111827' };\n",
                encoding="utf-8",
            )
            (i18n_dir / "leaked.ts").write_text(
                "export const bad = {\n"
                "  a: 'Tracked in Issue #198',\n"
                "  b: 'see issue #42 for details',\n"
                "};\n",
                encoding="utf-8",
            )
            errors = quality.ui_i18n_issue_leak_errors(root)
            self.assertEqual(len(errors), 2, errors)
            self.assertTrue(errors[0].startswith("ui/src/i18n/leaked.ts:2:"), errors)
            self.assertTrue(errors[1].startswith("ui/src/i18n/leaked.ts:3:"), errors)

    def test_clippy_config_anti_shadowing_gate(self):
        self.assertEqual(quality.clippy_config_errors(), [])

        root_toml = (
            "allow-unwrap-in-tests = true\n"
            "allow-expect-in-tests = true\n"
            'doc-valid-idents = ["..", "AUTOSAR", "LSduR", "Fls"]\n'
            "disallowed-methods = [\n"
            '    { path = "std::mem::forget", reason = "no leaks" },\n'
            "]\n"
            "disallowed-macros = [\n"
            '    { path = "std::dbg", reason = "no dbg" },\n'
            "]\n"
        )
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "core").mkdir()
            (root / "clippy.toml").write_text(root_toml, encoding="utf-8")
            # Superset in core/clippy.toml passes cleanly
            (root / "core" / "clippy.toml").write_text(
                root_toml.replace(
                    "disallowed-macros = [\n",
                    'disallowed-macros = [\n    { path = "std::include_str", reason = "assets" },\n',
                ),
                encoding="utf-8",
            )
            self.assertEqual(quality.clippy_config_errors(root), [])

            # Missing flag, missing ident, missing disallowed method & macro all fail
            (root / "core" / "clippy.toml").write_text(
                "allow-unwrap-in-tests = true\n"
                'doc-valid-idents = ["..", "AUTOSAR"]\n'
                "disallowed-methods = []\n"
                "disallowed-macros = []\n",
                encoding="utf-8",
            )
            errors = quality.clippy_config_errors(root)
            self.assertEqual(len(errors), 4, errors)
            self.assertTrue(any("allow-expect-in-tests" in e for e in errors), errors)
            self.assertTrue(any("Fls" in e and "LSduR" in e for e in errors), errors)
            self.assertTrue(any("std::mem::forget" in e for e in errors), errors)
            self.assertTrue(any("std::dbg" in e for e in errors), errors)

    def test_bsw_version_sync_gate_catches_manifest_and_c_header_drift(self):
        self.assertEqual(quality.bsw_version_sync_errors(), [])

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            files = {
                "src-tauri/tauri.conf.json": '{"version": "0.2.0"}\n',
                "core/Cargo.toml": '[package]\nname = "core"\nversion = "0.2.0"\n',
                "cli/Cargo.toml": '[package]\nname = "autra-cli"\nversion = "0.2.0"\n',
                "src-tauri/Cargo.toml": '[package]\nname = "desktop"\nversion = "0.2.0"\n',
                "ui/package.json": '{"name": "ui", "version": "0.2.0"}\n',
                "pyproject.toml": '[project]\nname = "tooling"\nversion = "0.2.0"\n',
                "runtime/common/include/Autra_Version.h": (
                    "#define AUTRA_SW_MAJOR_VERSION 0U\n"
                    "#define AUTRA_SW_MINOR_VERSION 2U\n"
                    "#define AUTRA_SW_PATCH_VERSION 0U\n"
                ),
                "runtime/bsw/comm/ComM/src/ComM.c": (
                    "#define COMM_C_SW_MAJOR_VERSION 0U\n"
                    "#define COMM_C_SW_MINOR_VERSION 2U\n"
                    "#define COMM_C_SW_PATCH_VERSION 0U\n"
                ),
            }
            for rel, content in files.items():
                target = root / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(content, encoding="utf-8")
            self.assertEqual(quality.bsw_version_sync_errors(root), [])

            # Drift in Autra_Version.h, ComM.c, and one manifest is caught together.
            (root / "runtime/common/include/Autra_Version.h").write_text(
                "#define AUTRA_SW_MAJOR_VERSION 0U\n"
                "#define AUTRA_SW_MINOR_VERSION 1U\n"
                "#define AUTRA_SW_PATCH_VERSION 0U\n",
                encoding="utf-8",
            )
            (root / "runtime/bsw/comm/ComM/src/ComM.c").write_text(
                "#define COMM_C_SW_MAJOR_VERSION 0U\n"
                "#define COMM_C_SW_MINOR_VERSION 1U\n"
                "#define COMM_C_SW_PATCH_VERSION 0U\n",
                encoding="utf-8",
            )
            (root / "pyproject.toml").write_text(
                '[project]\nname = "tooling"\nversion = "0.1.0"\n',
                encoding="utf-8",
            )
            errors = quality.bsw_version_sync_errors(root)
            self.assertEqual(len(errors), 3, errors)
            self.assertTrue(any("Autra_Version.h" in e and "'0.1.0'" in e for e in errors), errors)
            self.assertTrue(any("ComM.c" in e and "'0.1.0'" in e for e in errors), errors)
            self.assertTrue(any("pyproject.toml" in e and "'0.1.0'" in e for e in errors), errors)

            # Malformed macro without U suffix or out of uint8 range fails clearly.
            (root / "runtime/common/include/Autra_Version.h").write_text(
                "#define AUTRA_SW_MAJOR_VERSION 0\n"
                "#define AUTRA_SW_MINOR_VERSION 256U\n"
                "#define AUTRA_SW_PATCH_VERSION 0U\n",
                encoding="utf-8",
            )
            bad_macro_errors = quality.bsw_version_sync_errors(root)
            self.assertTrue(
                any("AUTRA_SW_MAJOR_VERSION" in e for e in bad_macro_errors),
                bad_macro_errors,
            )
            self.assertTrue(
                any("AUTRA_SW_MINOR_VERSION" in e for e in bad_macro_errors),
                bad_macro_errors,
            )

    def test_legacy_version_header_gate_blocks_regression_and_exempts_history(self):
        self.assertEqual(quality.legacy_version_header_errors(), [])

        legacy_file = "Autsaro" + "_Version.h"
        legacy_guard = "AUTSARO" + "_VERSION_H"
        legacy_major = "AUTSARO" + "_SW_MAJOR_VERSION"
        legacy_env = "AUTSARO" + "_SOFTWARE_VERSION"

        files = {
            f"runtime/common/include/{legacy_file}": b"/** @file stub */\n",
            "runtime/bsw/comm/Com/include/Com_Version.h": (
                f'#include "{legacy_file}"\n#define COM_SW_MAJOR_VERSION {legacy_major}\n'
            ).encode(),
            "core/build.rs": f'let _ = env!("{legacy_env}"); // {legacy_guard}\n'.encode(),
            "docs/adr/archive/0001-history.md": f"Historic note: {legacy_file} {legacy_major}\n".encode(),
            "docs/adr/0010-record.md": f"ADR note: {legacy_file}\n".encode(),
            "CHANGELOG.md": f"Renamed {legacy_file} to Autra_Version.h\n".encode(),
            "third_party/vendor/note.txt": f"{legacy_file}\n".encode(),
            "tools/python/src/autosar_tooling/quality.py": f"{legacy_file}\n".encode(),
            "tests/python/test_quality.py": f"{legacy_major}\n".encode(),
            "runtime/common/include/Autra_Version.h": b"#define AUTRA_SW_MAJOR_VERSION 0U\n",
        }
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for rel, content in files.items():
                target = root / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(content)
            errors = quality.legacy_version_header_errors([Path(rel) for rel in files], root=root)
        self.assertEqual(len(errors), 5, errors)
        self.assertTrue(
            any(e.startswith(f"runtime/common/include/{legacy_file}:") for e in errors),
            errors,
        )
        self.assertEqual(
            sum(1 for e in errors if e.startswith("runtime/bsw/comm/Com/include/Com_Version.h:")),
            2,
            errors,
        )
        self.assertEqual(
            sum(1 for e in errors if e.startswith("core/build.rs:")),
            2,
            errors,
        )
        reported_paths = [e.split(":", 1)[0] for e in errors]
        for exempt in (
            "docs/adr/",
            "CHANGELOG.md",
            "third_party/",
            "quality.py",
            "Autra_Version.h",
        ):
            self.assertFalse(
                any(exempt in path for path in reported_paths),
                (exempt, reported_paths),
            )


class ClangTidyReportTests(unittest.TestCase):
    def test_every_in_scope_finding_fails_and_raw_report_survives_failure(self):
        import os

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "sample").mkdir()
            (root / "sample/target.json").write_text("{}", encoding="utf-8")
            destination = root / "reports/tidy.json"
            raw = {
                "rule": "readability-test",
                "file": "runtime/test.h",
                "line": 7,
                "message": "raw message",
            }

            def analyze(project, tidy, *, report=None):
                if report is not None:
                    report.append(raw)
                return {quality.clang_tidy_message(raw)}

            with (
                patch.dict(os.environ, {"AUTOSAR_CLANG_TIDY_REPORT": str(destination)}),
                patch.object(quality.shutil, "which", return_value="tidy"),
                patch.object(quality, "clang_tidy_project", side_effect=analyze),
            ):
                self.assertEqual(quality.clang_tidy_errors(root), [quality.clang_tidy_message(raw)])
                self.assertEqual(json.loads(destination.read_text(encoding="utf-8")), [raw])

            def fail(project, tidy, *, report=None):
                report.append(raw)
                raise RuntimeError("analysis failed")

            with (
                patch.dict(os.environ, {"AUTOSAR_CLANG_TIDY_REPORT": str(destination)}),
                patch.object(quality.shutil, "which", return_value="tidy"),
                patch.object(quality, "clang_tidy_project", side_effect=fail),
                self.assertRaisesRegex(RuntimeError, "analysis failed"),
            ):
                quality.clang_tidy_errors(root)
            self.assertEqual(json.loads(destination.read_text(encoding="utf-8")), [raw])

    def test_raw_report_keeps_generated_naming_and_gate_keeps_distinct_columns(self):
        with tempfile.TemporaryDirectory() as temporary:
            project = Path(temporary) / "sample"
            (project / "kernel").mkdir(parents=True)
            (project / "meta").mkdir()
            (project / "bsw").mkdir()
            (project / "bsw/Test.h").write_text("int generated;\n", encoding="utf-8")
            (project / "unit.c").write_text("int runtime;\n", encoding="utf-8")
            (project / "target.json").write_text(
                json.dumps(
                    {
                        "target": "linux-test",
                        "kernelPatches": [],
                        "includePaths": ["."],
                        "sources": ["unit.c"],
                        "entries": {},
                        "compilerFlags": ["-std=c99"],
                    }
                ),
                encoding="utf-8",
            )
            (project / "meta/integration.json").write_text(
                json.dumps({"originalBswSources": {"runtime/Test.c": "unit.c"}}), encoding="utf-8"
            )
            output = f"{project}/unit.c:1:2: warning: Runtime message [check-one]\n{project}/bsw/Test.h:1:1: warning: Generated message [readability-identifier-naming]\n"
            output += f"{project}/unit.c:1:3: warning: Other column [check-one]\n{project}/unit.c:1:2: warning: Runtime message [check-one]\n"
            report = []
            with patch.object(
                quality, "run", return_value=subprocess.CompletedProcess(["tidy"], 0, output, "")
            ):
                findings = quality.clang_tidy_project(project, "tidy", report=report)
            self.assertEqual(
                findings,
                {
                    "runtime/Test.c:1:2: clang-tidy finding [check-one]: Runtime message",
                    "runtime/Test.c:1:3: clang-tidy finding [check-one]: Other column",
                },
            )
            self.assertEqual(
                report,
                [
                    {
                        "rule": "check-one",
                        "file": "runtime/Test.c",
                        "line": 1,
                        "column": 2,
                        "message": "Runtime message",
                        "sample": "sample",
                    },
                    {
                        "rule": "readability-identifier-naming",
                        "file": "bsw/Test.h",
                        "line": 1,
                        "column": 1,
                        "message": "Generated message",
                        "sample": "sample",
                    },
                    {
                        "rule": "check-one",
                        "file": "runtime/Test.c",
                        "line": 1,
                        "column": 3,
                        "message": "Other column",
                        "sample": "sample",
                    },
                    {
                        "rule": "check-one",
                        "file": "runtime/Test.c",
                        "line": 1,
                        "column": 2,
                        "message": "Runtime message",
                        "sample": "sample",
                    },
                ],
            )


class DeliveredCatalogTests(unittest.TestCase):
    def test_missing_delivered_catalog_and_bsw_registration(self):
        from autosar_tooling import coverage, requirements

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            catalogs = root / requirements.CATALOGS
            catalogs.mkdir(parents=True)
            bsw = coverage.d("Demo", "DemoDriver")
            with (
                patch.object(coverage, "TABLE", [bsw, coverage.RTE, coverage.m("Later", "Later")]),
                patch.object(coverage, "BSW", [bsw]),
            ):
                self.assertEqual(len(list(requirements.delivered_errors(root))), 3)
                for document in ("DemoDriver", "RTE"):
                    (catalogs / f"SWS_{document}.json").touch()
                self.assertEqual(
                    list(requirements.delivered_errors(root)),
                    ["Demo: missing from SWS_BSWGeneral.json"],
                )
                (catalogs / "SWS_BSWGeneral.json").write_text(
                    '{"modules":["Demo"]}', encoding="utf-8"
                )
                self.assertEqual(list(requirements.delivered_errors(root)), [])


def _misplaced_unittest_main_errors(path: Path) -> list[str]:
    """Return errors when a Python module places tests or statements after unittest.main()."""
    import ast

    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    errors: list[str] = []

    def is_main_guard(node: ast.stmt) -> bool:
        if not isinstance(node, ast.If) or not isinstance(node.test, ast.Compare):
            return False
        if len(node.test.ops) != 1 or not isinstance(node.test.ops[0], ast.Eq):
            return False
        if len(node.test.comparators) != 1:
            return False
        left, right = node.test.left, node.test.comparators[0]
        return (
            isinstance(left, ast.Name)
            and left.id == "__name__"
            and isinstance(right, ast.Constant)
            and right.value == "__main__"
        ) or (
            isinstance(right, ast.Name)
            and right.id == "__name__"
            and isinstance(left, ast.Constant)
            and left.value == "__main__"
        )

    def calls_unittest_main(node: ast.If) -> bool:
        for sub in ast.walk(node):
            if not isinstance(sub, ast.Call):
                continue
            func = sub.func
            if (
                isinstance(func, ast.Attribute)
                and func.attr == "main"
                and isinstance(func.value, ast.Name)
                and func.value.id == "unittest"
            ):
                return True
        return False

    def is_testcase_class(node: ast.stmt) -> bool:
        if not isinstance(node, ast.ClassDef):
            return False
        for base in node.bases:
            if isinstance(base, ast.Name) and base.id == "TestCase":
                return True
            if isinstance(base, ast.Attribute) and base.attr == "TestCase":
                return True
        return False

    seen_main_line: int | None = None
    for idx, stmt in enumerate(tree.body):
        if is_main_guard(stmt):
            if seen_main_line is None:
                seen_main_line = stmt.lineno
            if calls_unittest_main(stmt) and idx != len(tree.body) - 1:
                errors.append(
                    f"{path.as_posix()}:{stmt.lineno}: unittest.main() guard must be the final top-level statement"
                )
            continue
        if seen_main_line is not None and is_testcase_class(stmt):
            errors.append(
                f"{path.as_posix()}:{stmt.lineno}: unittest.TestCase subclass '{stmt.name}' defined after __main__ guard at line {seen_main_line}"
            )
    return errors


class TestEntrypointPlacementTests(unittest.TestCase):
    def test_no_python_test_module_defines_tests_after_main_guard(self):
        tests_root = Path(__file__).resolve().parent
        errors: list[str] = []
        for path in sorted(tests_root.rglob("*.py")):
            errors.extend(_misplaced_unittest_main_errors(path))
        self.assertEqual(errors, [], "\n".join(errors))

    def test_entrypoint_guard_checker_catches_trailing_testcase_and_registration(self):
        with tempfile.TemporaryDirectory() as temporary:
            bad_file = Path(temporary) / "test_bad.py"
            bad_file.write_text(
                "import unittest\n\n"
                "if __name__ == '__main__':\n"
                "    unittest.main()\n\n"
                "class LateTests(unittest.TestCase):\n"
                "    pass\n",
                encoding="utf-8",
            )
            errors = _misplaced_unittest_main_errors(bad_file)
            self.assertEqual(len(errors), 2, errors)
            self.assertTrue(any("final top-level statement" in e for e in errors), errors)
            self.assertTrue(any("LateTests" in e for e in errors), errors)

            trailing_reg = Path(temporary) / "test_bad_registration.py"
            trailing_reg.write_text(
                "import unittest\n\n"
                "class DynamicTests(unittest.TestCase):\n"
                "    pass\n\n"
                "if __name__ == '__main__':\n"
                "    unittest.main()\n\n"
                "for _name in ('a', 'b'):\n"
                "    setattr(DynamicTests, f'test_{_name}', lambda self: None)\n",
                encoding="utf-8",
            )
            reg_errors = _misplaced_unittest_main_errors(trailing_reg)
            self.assertEqual(len(reg_errors), 1, reg_errors)
            self.assertTrue(any("final top-level statement" in e for e in reg_errors), reg_errors)


class UiFileSizeRatchetTests(unittest.TestCase):
    @staticmethod
    def _write_lines(path: Path, count: int, *, crlf: bool = False) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        ending = b"\r\n" if crlf else b"\n"
        path.write_bytes((b"x" + ending) * count)

    def test_repository_ui_size_ratchet_passes_and_excludes_split_refresh_test(self):
        self.assertEqual(quality.ui_file_size_errors(), [])
        baseline = quality._load_ui_size_baseline(quality.ROOT)
        self.assertNotIn(
            "ui/tests/workspace-refresh-queue-and-status.test.mjs",
            baseline["ui_tests"],
        )
        self.assertIn("ui/src/app/theme.ts", baseline["hotspots"])
        self.assertIn("src-tauri/src/desktop.rs", baseline["hotspots"])

    def test_new_oversized_ui_test_and_index_html_exceeding_limits_fail(self):
        self.assertEqual(quality.UI_TEST_MAX_LINES, 1500)
        self.assertEqual(quality.UI_INDEX_HTML_MAX_LINES, 250)
        baseline = {"ui_tests": {}, "hotspots": {}}
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self._write_lines(root / "ui/index.html", quality.UI_INDEX_HTML_MAX_LINES)
            self._write_lines(
                root / "ui/tests/within-limit.test.mjs",
                quality.UI_TEST_MAX_LINES,
                crlf=True,
            )
            # Non-test helper/fixture files matching *.test.* must not be flagged.
            self._write_lines(
                root / "ui/tests/example.test.fixture.ts",
                quality.UI_TEST_MAX_LINES + 50,
            )
            self._write_lines(
                root / "ui/tests/support/example.test.helper.mjs",
                quality.UI_TEST_MAX_LINES + 50,
            )
            self.assertEqual(quality.ui_file_size_errors(root, baseline=baseline), [])

            # 1) New UI tests (.test.mjs and nested .test.ts) > 1,500 lines fail.
            self._write_lines(
                root / "ui/tests/oversized-new.test.mjs",
                quality.UI_TEST_MAX_LINES + 1,
            )
            self._write_lines(
                root / "ui/tests/nested/oversized-nested.test.ts",
                quality.UI_TEST_MAX_LINES + 1,
            )
            # 2) ui/index.html > 250 lines fails.
            self._write_lines(root / "ui/index.html", quality.UI_INDEX_HTML_MAX_LINES + 1)

            errors = quality.ui_file_size_errors(root, baseline=baseline)
            self.assertEqual(len(errors), 3, errors)
            self.assertTrue(
                any(
                    e.startswith(
                        f"ui/index.html: {quality.UI_INDEX_HTML_MAX_LINES + 1} lines exceeds"
                    )
                    for e in errors
                ),
                errors,
            )
            self.assertTrue(
                any(
                    e.startswith(
                        f"ui/tests/oversized-new.test.mjs: {quality.UI_TEST_MAX_LINES + 1} lines exceeds"
                    )
                    for e in errors
                ),
                errors,
            )
            self.assertTrue(
                any(
                    e.startswith(
                        f"ui/tests/nested/oversized-nested.test.ts: {quality.UI_TEST_MAX_LINES + 1} lines exceeds"
                    )
                    for e in errors
                ),
                errors,
            )
            self.assertFalse(
                any("test.fixture.ts" in e or "test.helper.mjs" in e for e in errors),
                errors,
            )

    def test_baselined_ratchet_blocks_growth_allows_shrink_and_requires_cleanup_below_target_or_deletion(
        self,
    ):
        baseline = {
            "ui_tests": {"ui/tests/legacy-big.test.mjs": 1800},
            "hotspots": {"ui/src/app/theme.ts": 1986},
        }
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            legacy_test = root / "ui/tests/legacy-big.test.mjs"
            hotspot = root / "ui/src/app/theme.ts"
            self._write_lines(root / "ui/index.html", 180)
            self._write_lines(legacy_test, 1800)
            self._write_lines(hotspot, 1986)

            # At exact baseline cap -> passes.
            self.assertEqual(quality.ui_file_size_errors(root, baseline=baseline), [])

            # Shrinking while still above target threshold -> passes.
            self._write_lines(legacy_test, 1650)
            self._write_lines(hotspot, 1750)
            self.assertEqual(quality.ui_file_size_errors(root, baseline=baseline), [])

            # +1 line over baseline cap -> fails immediately for both UI test and hotspot.
            self._write_lines(legacy_test, 1801)
            self._write_lines(hotspot, 1987)
            growth_errors = quality.ui_file_size_errors(root, baseline=baseline)
            self.assertEqual(len(growth_errors), 2, growth_errors)
            self.assertTrue(
                any("ui/tests/legacy-big.test.mjs: 1801 lines exceeds" in e for e in growth_errors),
                growth_errors,
            )
            self.assertTrue(
                any("ui/src/app/theme.ts: 1987 lines exceeds" in e for e in growth_errors),
                growth_errors,
            )

            # Dropping below target limit or deleting file requires cleaning stale baseline entries.
            self._write_lines(legacy_test, quality.UI_TEST_MAX_LINES)
            hotspot.unlink()
            cleanup_errors = quality.ui_file_size_errors(root, baseline=baseline)
            self.assertEqual(len(cleanup_errors), 2, cleanup_errors)
            self.assertTrue(
                any(
                    "ui/tests/legacy-big.test.mjs" in e and "remove it" in e for e in cleanup_errors
                ),
                cleanup_errors,
            )
            self.assertTrue(
                any("ui/src/app/theme.ts" in e and "no longer exists" in e for e in cleanup_errors),
                cleanup_errors,
            )

    def test_source_quality_propagates_ui_file_size_failures(self):
        import io
        from contextlib import ExitStack, redirect_stdout

        from autosar_tooling import documentation

        with ExitStack() as stack:
            for name in (
                "commit_range_errors",
                "source_paths",
                "scoped_paths",
                "document_size_errors",
                "text_leak_errors",
                "paired_tool_errors",
            ):
                stack.enter_context(patch.object(quality, name, return_value=[]))
            stack.enter_context(patch.object(quality, "changed_files", return_value=set()))
            stack.enter_context(patch.object(quality, "renamed_sources", return_value={}))
            stack.enter_context(patch.object(documentation, "check", return_value=[]))
            stack.enter_context(
                patch.object(
                    quality,
                    "ui_file_size_errors",
                    return_value=["ui/index.html: 300 lines exceeds the 250-line limit"],
                )
            )
            with redirect_stdout(io.StringIO()):
                errors = quality.check("base", scope="ui")
            self.assertEqual(errors, ["ui/index.html: 300 lines exceeds the 250-line limit"])


class RustFileSizeRatchetTests(unittest.TestCase):
    @staticmethod
    def _write_lines(path: Path, count: int, *, crlf: bool = False) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        ending = b"\r\n" if crlf else b"\n"
        path.write_bytes((b"// line" + ending) * count)

    def test_repository_rust_size_ratchet_passes_and_excludes_split_rx_chain(self):
        self.assertEqual(quality.rust_file_size_errors(), [])
        baseline = quality._load_rust_size_baseline(quality.ROOT)
        for rel in baseline:
            self.assertNotIn("rx_chain", rel, "split rx_chain modules must not be exempted")
        rx_chain_files = [
            quality.ROOT / "core/src/arxml/assembly/rx_chain.rs",
            *sorted((quality.ROOT / "core/src/arxml/assembly/rx_chain").glob("*.rs")),
        ]
        self.assertTrue(rx_chain_files)
        for path in rx_chain_files:
            self.assertLess(
                quality._count_lines(path),
                900,
                f"{path.relative_to(quality.ROOT).as_posix()} must stay under 900 lines",
            )

    def test_new_oversized_production_rust_files_fail_while_tests_are_exempt(self):
        self.assertEqual(quality.RUST_SOURCE_MAX_LINES, 1500)
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self._write_lines(
                root / "core/src/ok_core.rs",
                quality.RUST_SOURCE_MAX_LINES,
                crlf=True,
            )
            self._write_lines(root / "src-tauri/src/ok_desktop.rs", 200)
            self._write_lines(root / "cli/src/ok_cli.rs", 200)
            # Integration tests outside core/src, src-tauri/src, cli/src are not capped here.
            self._write_lines(
                root / "core/tests/it/large_test.rs",
                quality.RUST_SOURCE_MAX_LINES + 500,
            )
            self.assertEqual(quality.rust_file_size_errors(root, baseline={}), [])

            self._write_lines(
                root / "core/src/too_big.rs",
                quality.RUST_SOURCE_MAX_LINES + 1,
            )
            self._write_lines(
                root / "src-tauri/src/nested/too_big.rs",
                quality.RUST_SOURCE_MAX_LINES + 5,
            )
            self._write_lines(
                root / "cli/src/too_big.rs",
                quality.RUST_SOURCE_MAX_LINES + 10,
            )
            errors = quality.rust_file_size_errors(root, baseline={})
            self.assertEqual(len(errors), 3, errors)
            for prefix in (
                f"core/src/too_big.rs: {quality.RUST_SOURCE_MAX_LINES + 1} lines exceeds",
                f"src-tauri/src/nested/too_big.rs: {quality.RUST_SOURCE_MAX_LINES + 5} lines exceeds",
                f"cli/src/too_big.rs: {quality.RUST_SOURCE_MAX_LINES + 10} lines exceeds",
            ):
                self.assertTrue(any(e.startswith(prefix) for e in errors), (prefix, errors))

    def test_baselined_rust_ratchet_blocks_growth_and_enforces_cleanup_and_validity(self):
        baseline = {
            "core/src/legacy_big.rs": 1800,
            "src-tauri/src/legacy_desktop.rs": 2100,
        }
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            core_legacy = root / "core/src/legacy_big.rs"
            desktop_legacy = root / "src-tauri/src/legacy_desktop.rs"
            self._write_lines(core_legacy, 1800)
            self._write_lines(desktop_legacy, 2100)
            self.assertEqual(quality.rust_file_size_errors(root, baseline=baseline), [])

            # Shrinking while still > 1,500 lines passes.
            self._write_lines(core_legacy, 1600)
            self._write_lines(desktop_legacy, 1900)
            self.assertEqual(quality.rust_file_size_errors(root, baseline=baseline), [])

            # +1 line over cap fails immediately.
            self._write_lines(core_legacy, 1801)
            self._write_lines(desktop_legacy, 2101)
            growth_errors = quality.rust_file_size_errors(root, baseline=baseline)
            self.assertEqual(len(growth_errors), 2, growth_errors)
            self.assertTrue(
                any("core/src/legacy_big.rs: 1801 lines exceeds" in e for e in growth_errors),
                growth_errors,
            )
            self.assertTrue(
                any(
                    "src-tauri/src/legacy_desktop.rs: 2101 lines exceeds" in e
                    for e in growth_errors
                ),
                growth_errors,
            )

            # Dropping to <= 1,500 lines or deleting file requires removing the baseline entry.
            self._write_lines(core_legacy, quality.RUST_SOURCE_MAX_LINES)
            desktop_legacy.unlink()
            cleanup_errors = quality.rust_file_size_errors(root, baseline=baseline)
            self.assertEqual(len(cleanup_errors), 2, cleanup_errors)
            self.assertTrue(
                any("core/src/legacy_big.rs" in e and "remove it" in e for e in cleanup_errors),
                cleanup_errors,
            )
            self.assertTrue(
                any(
                    "src-tauri/src/legacy_desktop.rs" in e and "no longer exists" in e
                    for e in cleanup_errors
                ),
                cleanup_errors,
            )

            # Invalid caps and out-of-scope paths are rejected.
            bad_errors = quality.rust_file_size_errors(
                root,
                baseline={
                    "core/src/legacy_big.rs": quality.RUST_SOURCE_MAX_LINES,
                    "core/tests/it/out_of_scope.rs": 2000,
                },
            )
            self.assertEqual(len(bad_errors), 2, bad_errors)
            self.assertTrue(any("invalid ratchet cap" in e for e in bad_errors), bad_errors)
            self.assertTrue(any("out-of-scope entry" in e for e in bad_errors), bad_errors)

    def test_source_quality_propagates_rust_file_size_failures(self):
        import io
        from contextlib import ExitStack, redirect_stdout

        from autosar_tooling import documentation

        with ExitStack() as stack:
            for name in (
                "commit_range_errors",
                "source_paths",
                "scoped_paths",
                "document_size_errors",
                "text_leak_errors",
                "paired_tool_errors",
            ):
                stack.enter_context(patch.object(quality, name, return_value=[]))
            stack.enter_context(patch.object(quality, "changed_files", return_value=set()))
            stack.enter_context(patch.object(quality, "renamed_sources", return_value={}))
            stack.enter_context(patch.object(documentation, "check", return_value=[]))
            stack.enter_context(
                patch.object(
                    quality,
                    "rust_file_size_errors",
                    return_value=[
                        "core/src/big.rs: 1600 lines exceeds the 1500-line Rust source limit"
                    ],
                )
            )
            with redirect_stdout(io.StringIO()):
                errors = quality.check("base", scope="core")
            self.assertEqual(
                errors,
                ["core/src/big.rs: 1600 lines exceeds the 1500-line Rust source limit"],
            )


if __name__ == "__main__":
    unittest.main()
