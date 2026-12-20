"""Execute the shared Python build steps from release.yml in a disposable checkout."""

import contextlib
import json
import os
import re
import runpy
import shutil
import subprocess
import tempfile
import textwrap
import tomllib
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
NIGHTLY = "0.2.1-nightly.20261221.39"
MANIFESTS = ("core/Cargo.toml", "cli/Cargo.toml", "src-tauri/Cargo.toml")


def run_build_step(marker: str) -> None:
    workflow = (ROOT / ".github/workflows/release.yml").read_text(encoding="utf-8")
    step = re.split(
        r"\n      - |\n  \w+:", workflow.split(f"      - {marker}\n", 1)[1], 1
    )[0]
    header, script = step.split("        run: |\n", 1)
    if (
        "shell: python" not in header
        or "RELEASE_VERSION: ${{ needs.prepare.outputs.version }}" not in header
    ):
        raise AssertionError(
            f"Missing Python shell or planned release version in {marker}"
        )
    path = Path("step.py")
    path.write_text(textwrap.dedent(script), encoding="utf-8")
    runpy.run_path(str(path), run_name="__main__")


class ReleaseBuildTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(contextlib.chdir(directory))
        self.enterContext(
            mock.patch.dict(
                os.environ,
                {
                    "RELEASE_VERSION": NIGHTLY,
                    "RELEASE_CHANNEL": "nightly",
                    "RUNNER_OS": "Linux",
                    "GITHUB_OUTPUT": "output",
                    "GITHUB_REPOSITORY": "example/repo",
                    "RELEASE_ID": "1",
                    "TAURI_SIGNING_PRIVATE_KEY": "",
                },
            )
        )

    def copy_release_inputs(self):
        for path in (
            *MANIFESTS,
            "Cargo.lock",
            "src-tauri/tauri.conf.json",
            "src-tauri/tauri.windows.conf.json",
        ):
            Path(path).parent.mkdir(exist_ok=True)
            shutil.copyfile(ROOT / path, path)

    def test_prepare_updates_only_release_packages_in_lock(self):
        self.copy_release_inputs()
        expected = tomllib.loads(Path("Cargo.lock").read_text(encoding="utf-8"))
        for package in expected["package"]:
            if "source" not in package and package["name"] in {
                "autosar-config-core",
                "autra-cli",
                "autosar-config-desktop",
            }:
                package["version"] = NIGHTLY

        os.environ["RUNNER_OS"] = "Windows"
        run_build_step("id: prepare-version")
        for path in MANIFESTS:
            manifest = tomllib.loads(Path(path).read_text(encoding="utf-8"))
            self.assertEqual(manifest["package"]["version"], NIGHTLY, path)
        self.assertEqual(
            tomllib.loads(Path("Cargo.lock").read_text(encoding="utf-8")), expected
        )
        conf = json.loads(Path("src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
        self.assertEqual(conf["version"], NIGHTLY)
        self.assertEqual(conf["bundle"]["targets"], ["nsis"])

    def test_prepare_rejects_missing_or_duplicate_local_lock_entry(self):
        self.copy_release_inputs()
        path = Path("Cargo.lock")
        lock = path.read_text(encoding="utf-8")
        entry = '[[package]]\nname = "autra-cli"\nversion = "1.2.3"\n'
        for count, content in (
            (0, lock.replace('name = "autra-cli"', 'name = "other"')),
            (2, lock + entry),
        ):
            with self.subTest(count=count):
                path.write_text(
                    content + entry + 'source = "registry+https://example.org"\n',
                    encoding="utf-8",
                )
                with self.assertRaisesRegex(
                    SystemExit, rf"local autra-cli in Cargo[.]lock, found {count}"
                ):
                    run_build_step("id: prepare-version")

    def test_cli_requires_exact_version_before_packaging_or_upload(self):
        marker = "name: Build, verify, package and upload headless autra-cli"
        Path("target/release").mkdir(parents=True)
        for file in ("LICENSE", "NOTICE"):
            Path(file).touch()
        for runner, name in (("Linux", "autra"), ("Windows", "autra.exe")):
            os.environ["RUNNER_OS"] = runner
            binary = Path("target/release") / name
            binary.touch()
            for output in (
                "autra 0.2.0",
                f"autra {NIGHTLY} extra",
                f"autra-cli {NIGHTLY}",
            ):
                with (
                    self.subTest(runner=runner, output=output),
                    mock.patch("subprocess.run") as run,
                ):
                    run.return_value.stdout = output
                    with self.assertRaisesRegex(SystemExit, "CLI version mismatch"):
                        run_build_step(marker)
                    self.assertEqual(run.call_count, 2)
                    self.assertEqual(run.call_args.args[0], [str(binary), "--version"])
                    self.assertFalse(Path("target/cli-release").exists())

        for runner in ("Linux", "Windows"):
            os.environ["RUNNER_OS"] = runner
            with self.subTest(runner=runner), mock.patch("subprocess.run") as run:
                run.side_effect = [
                    None,
                    subprocess.CompletedProcess([], 0, f" autra {NIGHTLY}\r\n"),
                    subprocess.CompletedProcess([], 0, "[]"),
                    None,
                ]
                run_build_step(marker)
                build = run.call_args_list[0].args[0]
                self.assertIn("--locked", build)
                self.assertIn("--offline", build)
                self.assertIn("POST", run.call_args.args[0])
