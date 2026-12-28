"""Unit tests for single-tree Cppcheck/MISRA checking, addon rules and SARIF output."""

from __future__ import annotations

import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from autosar_tooling import c_addon, c_check


class CAnalysisUnitTests(unittest.TestCase):
    def test_filter_compile_commands_excludes_host_and_kernel_tus(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "project"
            for rel in (
                "bsw/comm/Com/src/Com.c",
                "generated/src/Rte.c",
                "os/src/Os_Backend.c",
                "os/src/host/linux/Os_Host.c",
                "integration/src/ecu_probe.c",
                "kernel/tasks.c",
            ):
                p = root / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("int x;\n", encoding="utf-8")
            db = root / "compile_commands.json"
            db.write_text(
                json.dumps(
                    [
                        {
                            "directory": str(root),
                            "file": str(root / rel),
                            "command": f"gcc -c {rel}",
                        }
                        for rel in (
                            "bsw/comm/Com/src/Com.c",
                            "generated/src/Rte.c",
                            "os/src/Os_Backend.c",
                            "os/src/host/linux/Os_Host.c",
                            "integration/src/ecu_probe.c",
                            "kernel/tasks.c",
                        )
                    ]
                ),
                encoding="utf-8",
            )
            out = root / "filtered.json"
            count = c_check.filter_compile_commands(db, root, out)
            self.assertEqual(count, 3)
            kept = [
                Path(e["file"]).relative_to(root).as_posix()
                for e in json.loads(out.read_text(encoding="utf-8"))
            ]
            self.assertEqual(
                kept, ["bsw/comm/Com/src/Com.c", "generated/src/Rte.c", "os/src/Os_Backend.c"]
            )

    def test_parse_xml_filters_excluded_and_external_locations_and_formats_sarif(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "project"
            root.mkdir()
            xml = root / "cppcheck.xml"
            xml.write_text(
                f"""<?xml version="1.0" encoding="UTF-8"?>
<results version="2">
  <errors>
    <error id="misra-c2012-10.3" severity="style" msg="narrowing">
      <location file="{root / "bsw/comm/Com/src/Com.c"}" line="42" column="5"/>
    </error>
    <error id="misra-c2012-21.3" severity="style" msg="host">
      <location file="{root / "integration/src/ecu_probe.c"}" line="10" column="1"/>
    </error>
    <error id="misra-c2012-1.1" severity="style" msg="external">
      <location file="/usr/include/stdio.h" line="1" column="1"/>
    </error>
  </errors>
</results>
""",
                encoding="utf-8",
            )
            findings = c_check.parse_xml(xml, root, sample_name="standard-ecu")
            self.assertEqual(len(findings), 1)
            self.assertEqual(findings[0]["rule"], "misra-c2012-10.3")
            self.assertEqual(findings[0]["file"], "bsw/comm/Com/src/Com.c")
            self.assertEqual(findings[0]["line"], 42)
            sarif = c_check.to_sarif(findings)
            self.assertEqual(sarif["version"], "2.1.0")
            self.assertEqual(len(sarif["runs"]), 1)
            self.assertEqual(sarif["runs"][0]["results"][0]["ruleId"], "misra-c2012-10.3")

    def test_collect_deviations_finds_repository_inline_suppressions(self):
        rows = c_check.collect_deviations()
        self.assertGreaterEqual(len(rows), 7)
        rules = {row["rule"] for row in rows}
        self.assertIn("misra-c2012-8.9", rules)
        self.assertIn("misra-c2012-20.10", rules)
        self.assertTrue(all(row["rationale"] for row in rows))

    def test_addon_flags_dynamic_allocation_and_bsw_thread_creation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            scope = SimpleNamespace(isExecutable=True)

            def call(name: str, rel: str):
                tok = SimpleNamespace(str=name, file=str(root / rel), scope=scope, next=None)
                tok.next = SimpleNamespace(str="(", astOperand1=tok)
                return tok

            cfg = SimpleNamespace(
                tokenlist=[
                    call("malloc", "bsw/diag/Det/src/Det.c"),
                    call("pthread_create", "bsw/comm/Com/src/Com.c"),
                    call("pthread_create", "os/src/Os_Backend.c"),
                    call("malloc", "kernel/tasks.c"),
                    call("malloc", "integration/src/ecu_probe.c"),
                ]
            )
            found = [
                (ident, Path(tok.file).relative_to(root).as_posix())
                for tok, ident, _ in c_addon.findings(cfg, root)
            ]
            self.assertEqual(
                found,
                [
                    ("dynamicAllocation", "bsw/diag/Det/src/Det.c"),
                    ("hostThreadInBsw", "bsw/comm/Com/src/Com.c"),
                ],
            )

    def test_check_parallelizes_projects_within_job_budget_and_preserves_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            projects = []
            for name, payload_size in (("alpha", 10), ("beta", 200), ("gamma", 80)):
                proj = root / name
                proj.mkdir()
                (proj / "unit.c").write_text("x" * payload_size, encoding="utf-8")
                projects.append(proj)

            seen_jobs: dict[str, int | None] = {}

            def fake_analyze(project: Path, *, jobs: int | None = None):
                seen_jobs[project.name] = jobs
                if project.name == "beta":
                    return []
                return [
                    {
                        "sample": project.name,
                        "rule": "misra-c2012-15.1",
                        "severity": "style",
                        "file": f"{project.name}.c",
                        "line": 1,
                        "column": 1,
                        "message": f"finding in {project.name}",
                    }
                ]

            sarif_path = root / "out" / "cppcheck.sarif"
            stdout_buf, stderr_buf = io.StringIO(), io.StringIO()
            with (
                mock.patch.object(c_check, "analyze_project", side_effect=fake_analyze),
                redirect_stdout(stdout_buf),
                redirect_stderr(stderr_buf),
            ):
                rc = c_check.check(projects, sarif_path=sarif_path, jobs=4)

            self.assertEqual(rc, 1)
            self.assertEqual(seen_jobs, {"alpha": 1, "beta": 1, "gamma": 1})
            self.assertEqual(
                stdout_buf.getvalue().splitlines(),
                [
                    "c-check alpha: 1 finding(s)",
                    "c-check beta: 0 finding(s)",
                    "c-check gamma: 1 finding(s)",
                ],
            )
            self.assertEqual(
                stderr_buf.getvalue().splitlines(),
                [
                    "[alpha] alpha.c:1: misra-c2012-15.1: finding in alpha",
                    "[gamma] gamma.c:1: misra-c2012-15.1: finding in gamma",
                ],
            )
            sarif = json.loads(sarif_path.read_text(encoding="utf-8"))
            uris = [
                row["locations"][0]["physicalLocation"]["artifactLocation"]["uri"]
                for row in sarif["runs"][0]["results"]
            ]
            self.assertEqual(uris, ["alpha.c", "gamma.c"])

    def test_check_single_project_preserves_explicit_jobs(self):
        with tempfile.TemporaryDirectory() as tmp:
            proj = Path(tmp) / "solo"
            proj.mkdir()
            stdout_buf = io.StringIO()
            with (
                mock.patch.object(c_check, "analyze_project", return_value=[]) as mocked,
                redirect_stdout(stdout_buf),
            ):
                rc = c_check.check([proj], jobs=3)
            self.assertEqual(rc, 0)
            mocked.assert_called_once_with(proj, jobs=3)


if __name__ == "__main__":
    unittest.main()
