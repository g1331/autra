"""The generated CMake build compiles every target.json translation unit and passes ctest."""

from __future__ import annotations

import json
import os
import shlex
import shutil
import tempfile
import unittest
from pathlib import Path

from autosar_tooling.process import OwnedProcess, ProcessSpec


def tool(variable: str, name: str) -> str:
    requested = os.environ.get(variable) or shutil.which(name)
    if not requested:
        raise unittest.SkipTest(f"{name} is required; set {variable} or add it to PATH")
    return str(Path(requested).resolve(strict=True))


class CMakeBuildTests(unittest.TestCase):
    def test_cmake_builds_all_translation_units_and_passes_ctest(self):
        samples = os.environ.get("AUTOSAR_C_ANALYSIS_SAMPLES")
        if not samples:
            self.fail("Generate c_analysis samples and set AUTOSAR_C_ANALYSIS_SAMPLES first")
        tools = {
            variable: tool(variable, name)
            for variable, name in [("AUTOSAR_CC", "gcc"), ("AUTOSAR_OBJDUMP", "objdump")]
        }
        cmake, ninja, ctest = tool("CMAKE", "cmake"), tool("NINJA", "ninja"), tool("CTEST", "ctest")
        suffix = ".exe" if os.name == "nt" else ""
        with tempfile.TemporaryDirectory(prefix="autosar-cmake-") as temporary:
            directory = Path(temporary)
            env = {**os.environ, **tools}

            def execute(argv, stage, stdin=None):
                result = OwnedProcess(
                    ProcessSpec.seconds(
                        argv, directory, 300, directory, stage, env=env, stdin_file=stdin
                    )
                ).wait()
                output = result.stdout.read_text(
                    errors="replace", encoding="utf-8"
                ) + result.stderr.read_text(errors="replace", encoding="utf-8")
                self.assertTrue(result.success, f"{stage}: {output}")
                return result.stdout.read_text(errors="replace", encoding="utf-8")

            project = directory / "package"
            shutil.copytree(Path(samples) / "user-application", project)
            before = {
                p.relative_to(project).as_posix(): p.read_bytes()
                for p in project.rglob("*")
                if p.is_file()
            }
            target = json.loads((project / "target.json").read_text(encoding="utf-8"))
            build = directory / "cmake"
            execute(
                [
                    cmake,
                    "-S",
                    str(project),
                    "-B",
                    str(build),
                    "-G",
                    "Ninja",
                    f"-DCMAKE_MAKE_PROGRAM={ninja}",
                    f"-DCMAKE_C_COMPILER={tools['AUTOSAR_CC']}",
                ],
                "configure",
            )
            execute([cmake, "--build", str(build), "--parallel"], "build")
            execute([ctest, "--test-dir", str(build), "--output-on-failure"], "ctest")

            # Every compile command uses the target's flags and include paths directly from the package.
            expected_includes = [(project / name).resolve() for name in target["includePaths"]]
            units = set()
            for command in json.loads(
                (build / "compile_commands.json").read_text(encoding="utf-8")
            ):
                argv = shlex.split(command["command"], posix=os.name != "nt")
                includes = [Path(value[2:]).resolve() for value in argv if value.startswith("-I")]
                flags = [
                    value
                    for value in argv[1:]
                    if value.startswith("-") and value[:2] not in ("-I", "-o", "-c")
                ]
                self.assertEqual(includes, expected_includes, command["file"])
                self.assertEqual(flags, target["compilerFlags"], command["file"])
                units.add(Path(command["file"]).resolve())
            expected_units = {
                (project / name).resolve()
                for name in [*target["sources"], *target["entries"].values()]
            }
            expected_units |= {
                (project / "kernel" / name).resolve() for name in target["kernelSources"]
            }
            self.assertEqual(units, expected_units)

            # Both executables carry the expected object sections and run cleanly.
            stdin = directory / "batch.stdin"
            stdin.write_bytes(b"PROTOCOL HostBatchV2\nBEGIN 1\nCOMMIT\n")
            for mode, name in [("host-batch", "ecu_host_batch"), ("probe", "ecu_probe")]:
                with self.subTest(mode=mode):
                    binary = build / (name + suffix)
                    self.assertTrue(binary.is_file(), f"missing {binary}")
                    headers = execute(
                        [tools["AUTOSAR_OBJDUMP"], "-h", str(binary)], f"objdump-{mode}"
                    )
                    for section in target["requiredSections"]:
                        self.assertIn(section, headers, f"{name} missing section {section}")
                    batch = stdin if mode == "host-batch" else None
                    stdout = execute([str(binary)], f"run-{mode}", batch)
                    expected_marker = (
                        "COMMIT_OK " if mode == "host-batch" else "ecu_probe completed=20"
                    )
                    self.assertIn(expected_marker, stdout)

            after = {
                p.relative_to(project).as_posix(): p.read_bytes()
                for p in project.rglob("*")
                if p.is_file()
            }
            self.assertEqual(after, before)
            self.assertFalse((project / "kernel/.git").exists())
            self.assertFalse((project / "tools/ecu-tool.py").exists())


if __name__ == "__main__":
    unittest.main()
