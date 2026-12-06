"""Frozen identity and strict consumption contracts, without claiming compliance."""

from __future__ import annotations

import copy
import hashlib
import json
import re
import shutil
import tempfile
import unittest
from functools import partial
from pathlib import Path
from unittest.mock import patch

from autosar_tooling import (
    c_acceptance,
    c_check,
    c_comparison,
    c_retention,
    c_sdk,
    c_standard,
    cli,
)
from autosar_tooling.config import ROOT

TARGET = "linux-x64-controlled-v1"
CASE = "standard-ecu"


def sdk_inventory(scope):
    """The search-space inventory that matches the SDK headers a synthetic scope opened."""
    files = {"usr/include/limits.h": {
        "header": "usr/include/limits.h", "provider": "libc6-dev", "algorithm": "md5",
        "expected": "e" * 32, "sha256": "a" * 64}}
    files.update({row["header"]: {key: row[key] for key in
                                  ("header", "provider", "algorithm", "expected", "sha256")}
                  for row in scope.get("sdkHeaders", []) if row["category"] == "sdk"})
    return {"format": "sdk-search-inventory-v1", "files": files, "links": {}}


class AcceptanceTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.directory = Path(self.temporary.name)
        self.root = self.directory / "repository"
        for name in (*c_standard.MANUAL_ASSESSMENT_SOURCES,
                     "docs/adr/0025-misra-layered-scope.md",
                     ".agents/skills/misra-c2012/references/baseline-index.json",
                     *(path.relative_to(ROOT).as_posix() for path in (ROOT / c_retention.RECORD_DIRECTORY).glob("*.md"))):
            destination = self.root / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, destination)
        inventory = json.loads((ROOT / ".agents/skills/misra-c2012/references/baseline-index.json").read_text())
        self.rules = [{"id": row["id"], "category": row["category"],
                        "automaticChecker": row["id"] not in c_standard.CHECKER_UNCOVERED, "assessment": "not_assessed"}
                      for row in inventory["guideline_metadata"]]
        addons = self.directory / "addons"
        addons.mkdir()
        available = [row["id"][1:] for row in self.rules if row["automaticChecker"]]
        (addons / "misra.py").write_text("def getAddonRules(): return " + repr(available)
                                        + "\ndef getCppcheckRules(): return []\n")
        with patch.object(c_standard, "ROOT", self.root):
            coverage = c_check.coverage(addons)
        self.project = self.directory / "analyzed"
        entries = {"host-batch": "host.c", "probe": "probe.c"}
        self.target = {"target": TARGET, "entries": entries,
                       "kernelSha256": {"kernel.h": hashlib.sha256(b"kernel\n").hexdigest()}}
        self.files = {"main.c": b"int main(void) { return 0; }\n", "kernel/kernel.h": b"kernel\n",
                      "host.c": b"host entry\n", "probe.c": b"probe entry\n",
                      "app/User.c": b"application snapshot\n"}
        producer = self.root / "runtime/producer.c"
        producer.parent.mkdir(parents=True)
        producer.write_bytes(b"producer\n")
        self.plan = {"sources": [{"logicalPath": "application.arxml", "rawSha256": "1" * 64}],
                     "runtimeSources": {"runtime/producer.c": c_acceptance.digest(producer)}}
        self.origins = {}
        self.seal()
        self.summary = {"error": None, "passed": False,
                        "tool": {"version": "2.21.0", "expectedSourceRevision": c_check.CPPCHECK_REVISION,
                                 "addons": c_check.ADDON_HASHES},
                        "sourceSealSha256": c_acceptance.digest(self.project / "meta/files.sha256"),
                        "coverage": coverage, "diagnostics": [{"id": "unknown", "locations": [], "programs": ["host-batch"]}],
                        "sourceClassification": {"complete": True},
                        "programs": [{"name": name, "entry": entry, "translationUnits": ["main.c", entry],
                                      "passed": False, "exitCode": 1} for name, entry in entries.items()],
                        "semanticIdentity": {"version": 4, "sdk": "1" * 64, "compiler": {"release": "12"},
                                             "defines": {"main.c": []}, "libraries": {"std": "2" * 64},
                                             "analysisCode": {"c_check.py": "3" * 64}, "addonRuntime": {"runaddon.py": "4" * 64}},
                        "scope": {"target": TARGET, "entries": entries, "compilerFlags": ["-std=c99"],
                                  "includePaths": ["."], "translationUnits": ["main.c", "host.c", "probe.c"], "supplemental": [], "patchedKernel": []}}
        # The contract fixture replaces environment probes, not re-evaluation or
        # source identity. It is not an actual SDK/toolchain acceptance result.
        self.actual_tool = copy.deepcopy(self.summary["tool"])
        self.actual_semantic = copy.deepcopy(self.summary["semanticIdentity"])
        tool_probe = patch.object(c_check, "tool_identity", return_value=(self.directory / "cppcheck", addons, self.actual_tool))
        self.tool_probe = tool_probe.start()
        self.addCleanup(tool_probe.stop)
        # Compiler probes are environment probes too.
        search_probe = patch.object(c_check, "recheck_compiler_inputs")
        self.search_probe = search_probe.start()
        self.addCleanup(search_probe.stop)
        self.real_semantic = c_check.semantic_identity
        semantic_probe = patch.object(c_check, "semantic_identity", side_effect=lambda *args: copy.deepcopy(self.actual_semantic))
        self.semantic_probe = semantic_probe.start()
        self.addCleanup(semantic_probe.stop)
        host = patch.object(c_check.platform, "system", return_value="Linux")
        host.start()
        self.addCleanup(host.stop)

    def seal(self):
        self.files["target.json"] = json.dumps(self.target).encode()
        self.files["meta/integration.json"] = json.dumps({
            "plan": self.plan, "originalBswSources": self.origins,
        }).encode()
        for name, data in self.files.items():
            destination = self.project / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(data)
        listing = "\n".join(sorted(self.files)) + "\n"
        (self.project / "meta/files.list").write_text(listing, encoding="utf-8", newline="\n")
        hashes = {name: hashlib.sha256(data).hexdigest() for name, data in self.files.items()}
        hashes["meta/files.list"] = hashlib.sha256(listing.encode()).hexdigest()
        (self.project / "meta/files.sha256").write_text("".join(f"{value}  {name}\n" for name, value in sorted(hashes.items())),
                                                       encoding="utf-8", newline="\n")

    def identity(self):
        # These synthetic tests model every file as opened by each fixture TU.
        self.summary["scope"]["projectTranslationUnits"] = {
            unit: sorted(set(self.files) | {unit})
            for unit in self.summary["scope"]["translationUnits"]}
        self.summary["scope"]["cppcheckInputs"] = {
            unit: {"project": [unit], "sdk": [], "unbound": []}
            for unit in self.summary["scope"]["translationUnits"]}
        return c_acceptance.input_identity(self.summary, self.project, root=self.root)

    def context(self, *, identity=None, status="pending", group="generated-retention", case=CASE):
        self.identity()
        if identity is None and group in {"owned-source", "generated-retention"}:
            identity = c_acceptance.evidence_identity(self.summary, self.project, group, self.root)
        return {"id": "frozen-" + group, "evidence": {"head": "a" * 40, "receipt": "Synthetic contract receipt"},
                "cases": [{"caseId": case, "target": self.summary["scope"]["target"],
                           "inputIdentity": identity or self.identity()}],
                "records": {"kind": group, **({"cohortSha256": c_retention.COHORT_SHA256} if group == "generated-retention" else {})},
                "formalStatus": status}

    def bind(self, context):
        name = (c_acceptance.ADOPTION if context["records"]["kind"] == "freertos-integration"
                else c_standard.MANUAL_ASSESSMENT_SOURCES[0])
        path = self.root / name
        with path.open("a", encoding="utf-8", newline="\n") as destination:
            destination.write(c_acceptance.BEGIN + "\n" + json.dumps(context) + "\n" + c_acceptance.END + "\n")
        self.summary["coverage"]["manualAssessment"] = c_standard.manual_assessment(self.rules, self.root)
        return path

    def evaluate(self):
        return c_acceptance.evaluate(self.summary, self.project, root=self.root)

    def bind_groups(self, *, groups=c_acceptance.GROUPS, status="approved", cases=None, statuses=None, identities=None, identity=None):
        for path in (self.root / "docs/standards").rglob("*.md"):
            text = path.read_text(encoding="utf-8")
            path.write_text(re.sub(re.escape(c_acceptance.BEGIN) + r"\n.*?" + re.escape(c_acceptance.END) + r"\n?", "", text, flags=re.DOTALL),
                            encoding="utf-8", newline="\n")
        identity = identity or self.identity()
        for group in groups:
            self.bind(self.context(identity=(identities or {}).get(group,
                c_acceptance.evidence_identity(self.summary, self.project, group, self.root)
                if group in {"owned-source", "generated-retention"} else identity), group=group,
                                   status=(statuses or {}).get(group, status), case=(cases or {}).get(group, CASE)))

    def synthetic_complete_inputs(self):
        """Complete contract inputs in a temporary repository, never real approvals."""
        for name in c_standard.MANUAL_ASSESSMENT_SOURCES:
            path = self.root / name
            path.write_text(path.read_text(encoding="utf-8").replace("| retained |", "| satisfied |"), encoding="utf-8")
        self.supplementary_path = self.root / "docs/standards/bsw-general/synthetic-checkers.md"
        categories = {row["id"]: row["category"] for row in self.rules}
        lines = [f"| {row['guideline']} | {categories[row['guideline']]} | Synthetic frozen scope | satisfied | Synthetic assessment |"
                 for row in self.summary["coverage"]["knownCheckerLimitations"]]
        self.supplementary_path.write_text("<!-- misra-checker-assessment-begin -->\n" + "\n".join(lines)
                                           + "\n<!-- misra-checker-assessment-end -->\n", encoding="utf-8")
        self.obligation_path = self.root / "docs/standards/bsw-general/synthetic-obligations.md"
        obligations = c_standard.checker_obligations(self.rules, self.root)
        lines = [f"| {row['id']} | {row['category']} | Synthetic scope | "
                 "satisfied | Synthetic evidence |"
                 for row in obligations["records"]]
        self.obligation_path.write_text(
            "<!-- misra-checker-obligations-begin -->\n" + "\n".join(lines)
            + "\n<!-- misra-checker-obligations-end -->\n", encoding="utf-8")
        self.retained = next(row for row in c_retention.records() if row["rule"] == "2.5" and "S" in row["profiles"].split(","))
        self.files[self.retained["delivered"]] = ("/* MR12 RULE 2.5 VIOLATION: retain synthetic contract fixture. */\n"
                                                 + self.retained["shape"] + "\n").encode()
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.summary["diagnostics"] = [{"id": "misra-c2012-2.5", "severity": "style", "message": "synthetic retained macro",
                                        "programs": ["host-batch", "probe"],
                                        "locations": [{"file": self.retained["delivered"], "line": 2, "column": 0}]}]
        self.bind_groups()

    def test_outside_locations_are_counted_without_diagnostic_blockers(self):
        self.files["os/src/host/linux/host.c"] = b"host();\n"
        self.files["main.c"] = b"target();\n"
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.summary["diagnostics"] = [{
            "id": "unknown", "programs": ["host-batch"], "locations": [
                {"file": "os/src/host/linux/host.c", "line": "1"},
                {"file": "main.c", "line": "1"}]}]
        self.identity()
        result = self.evaluate()
        self.assertNotEqual(result["status"], "error", result)
        self.assertEqual(result["complianceScope"]["outOfScope"], 1)
        self.assertEqual(result["complianceScope"]["inScope"], 1)
        self.assertEqual([row["assessment"] for row in result["occurrences"]],
                         ["out_of_scope", "blocked"])
        diagnostic_objects = [row for row in result["objects"] if row["kind"] == "diagnostic"]
        self.assertEqual(len(diagnostic_objects), 1)
        self.assertEqual(diagnostic_objects[0]["location"]["file"], "main.c")

    def test_cppcheck_only_header_bytes_and_new_diagnostics_expire_freertos_evidence(self):
        self.freertos_inputs()
        name = "os/HiddenReview.h"
        self.files[name] = b"#define HIDDEN_VALUE 1\n"
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.identity()
        scope = self.summary["scope"]
        for paths in scope["projectTranslationUnits"].values():
            paths.remove(name)
        scope["cppcheckInputs"]["main.c"]["project"].append(name)
        scope["cppcheckInputs"]["main.c"]["project"].sort()
        identity = c_acceptance.freertos_identity(self.summary, self.project, self.root)
        context = {"id": "conditional-header-control", "source": c_acceptance.ADOPTION,
                   "evidence": {"head": "a" * 40, "receipt": "Synthetic conditional header control"},
                   "cases": [{"caseId": CASE, "target": TARGET, "inputIdentity": identity}],
                   "records": {"kind": "freertos-integration"}, "formalStatus": "approved"}
        with patch.object(c_acceptance, "contexts", return_value=[context]):
            self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "accepted")
            with self.subTest(change="header bytes"):
                raw_diagnostics = copy.deepcopy(self.summary["diagnostics"])
                self.files[name] = b"#define HIDDEN_VALUE 2\n"
                self.seal()
                self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
                self.assertEqual(self.summary["diagnostics"], raw_diagnostics)
                self.assertNotEqual(c_acceptance.freertos_identity(self.summary, self.project, self.root), identity)
                self.assertEqual(self.evaluate()["occurrences"][0]["reason"],
                                 "freertos_integration_context_unbound_or_stale")
            self.files[name] = b"#define HIDDEN_VALUE 1\n"
            self.seal()
            self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
            self.assertEqual(c_acceptance.freertos_identity(self.summary, self.project, self.root), identity)
            with self.subTest(change="new diagnostic"):
                self.summary["diagnostics"].append({"id": "misra-c2012-20.4", "programs": ["probe"],
                    "locations": [{"file": name, "line": 1, "column": 1}]})
                self.assertNotEqual(c_acceptance.freertos_identity(self.summary, self.project, self.root), identity)
                self.assertEqual(self.evaluate()["occurrences"][0]["reason"],
                                 "freertos_integration_context_unbound_or_stale")
        scope["cppcheckInputs"]["main.c"]["unbound"] = ["/unknown/conditional.h"]
        with self.assertRaisesRegex(ValueError, "Cppcheck input provenance unbound"):
            c_acceptance.freertos_identity(self.summary, self.project, self.root)
        del scope["cppcheckInputs"]
        with self.assertRaisesRegex(ValueError, "Cppcheck input closure"):
            c_acceptance.freertos_identity(self.summary, self.project, self.root)

    def test_local_evidence_closures_reject_each_input_and_ignore_rte_producer(self):
        self.sdk_inputs()
        (self.root / c_acceptance.ADOPTION).write_bytes(b"Synthetic kernel assessment\n")
        third_party = self.root / "third_party/freertos"
        third_party.mkdir(parents=True)
        for name in ("source-manifest.json", "posix-source-manifest.json"):
            (third_party / name).write_bytes(b'{"files":{}}\n')
        retained = next(row["delivered"] for row in c_retention.records() if "S" in row["profiles"])
        self.files[retained] = b"synthetic retention source\n"
        self.files.update({"kernel/tasks.c": b'#include "FreeRTOSConfig.h"\n',
                           "config/FreeRTOSConfig.h": b"#define configUSE_PREEMPTION 1\n",
                           "config/transitive.h": b"#define VALUE 1\n",
                           "os/patches/change.patch": b"patch bytes\n",
                           "generated/Rte_Unrelated.c": b"unrelated output\n"})
        self.target["kernelSha256"]["tasks.c"] = hashlib.sha256(self.files["kernel/tasks.c"]).hexdigest()
        self.target["kernelPatches"] = [{"path": "runtime/os/patches/change.patch", "includes": ["tasks.c"]}]
        self.summary["scope"]["translationUnits"].append("kernel/tasks.c")
        for row in self.summary["programs"]:
            row["translationUnits"].append("kernel/tasks.c")
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.identity()
        scope = self.summary["scope"]
        kernel_files = ["config/FreeRTOSConfig.h", "config/transitive.h", "kernel/tasks.c", retained]
        scope["projectTranslationUnits"] = {unit: sorted({unit, *kernel_files})
                                            for unit in scope["translationUnits"]}
        scope["sdkTranslationUnits"]["kernel/tasks.c"] = [self.sdk_header["path"]]
        scope["sdkMacroInputs"]["kernel/tasks.c"] = {}
        self.summary["semanticIdentity"]["defines"]["kernel/tasks.c"] = ["-DVALUE=1"]
        groups = ("freertos-integration", "owned-source", "generated-retention", "sdk-integration")

        def identities():
            return {group: c_acceptance.evidence_identity(self.summary, self.project, group, self.root)
                    for group in groups}

        # Real generated deliveries call runtime ownership "product"; provenance
        # mapping, rather than the human label, selects their source evidence.
        ledger_path = self.project / "meta/workbench-ownership.json"
        ledger = json.loads(ledger_path.read_bytes())
        ledger["files"][0]["owner"] = "product"
        self.files["meta/workbench-ownership.json"] = json.dumps(ledger).encode()
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        before = identities()
        ordinary_before = c_acceptance.input_identity(self.summary, self.project, root=self.root)
        old_version = self.sdk_header["version"]
        self.sdk_header["version"] = old_version + "-new"
        for group, value in identities().items():
            with self.subTest(package_revision=group):
                self.assertEqual(value, before[group])
        self.sdk_header["version"] = old_version
        # Producer carrier bytes and output outside every selected TU are independent.
        producer = self.root / "core/src/rte_template.rs"
        producer.parent.mkdir(parents=True)
        producer.write_bytes(b"RTE template changed\n")
        self.plan["runtimeSources"]["core/src/rte_template.rs"] = c_acceptance.digest(producer)
        self.files["generated/Rte_Unrelated.c"] = b"new unrelated output\n"
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.assertNotEqual(c_acceptance.input_identity(self.summary, self.project, root=self.root),
                            ordinary_before)
        self.assertEqual(identities(), before)
        for name in kernel_files:
            with self.subTest(file=name):
                path = self.project / name
                data = path.read_bytes()
                path.write_bytes(data + b"changed\n")
                for group, value in identities().items():
                    self.assertNotEqual(value, before[group], group)
                path.write_bytes(data)
        path = self.project / "os/patches/change.patch"
        data = path.read_bytes()
        path.write_bytes(data + b"changed patch\n")
        self.assertNotEqual(identities()["freertos-integration"], before["freertos-integration"])
        path.write_bytes(data)
        for collection, key, changed in (
                (scope, "compilerFlags", ["-std=c99", "-DCHANGED=1"]),
                (self.summary["semanticIdentity"], "defines",
                 {unit: ["-DVALUE=2"] for unit in scope["translationUnits"]}),
                (scope, "includePaths", ["config", "."]),
                (scope, "sdkHeaders", [{**self.sdk_header, "sha256": "f" * 64}])):
            with self.subTest(input=key):
                saved = collection[key]
                collection[key] = changed
                for group, value in identities().items():
                    self.assertNotEqual(value, before[group], group)
                collection[key] = saved
        for field in ("dependencies", "dependency-assignment", "programs", "compiler", "owners", "origin", "assessment", "manifest"):
            with self.subTest(component=field):
                saved_summary = copy.deepcopy(self.summary)
                path = None
                if field == "dependencies":
                    for paths in scope["projectTranslationUnits"].values():
                        paths.remove("config/transitive.h")
                elif field == "dependency-assignment":
                    scope["projectTranslationUnits"]["kernel/tasks.c"].remove("config/transitive.h")
                elif field == "programs":
                    self.summary["programs"][0]["translationUnits"].remove(self.sdk_name)
                elif field == "compiler":
                    self.summary["semanticIdentity"]["compiler"]["release"] = "different"
                elif field == "owners":
                    path = self.project / "meta/workbench-ownership.json"
                elif field == "origin":
                    path = self.root / ("runtime/" + self.sdk_name)
                elif field == "assessment":
                    path = self.root / c_acceptance.GRP
                else:
                    path = third_party / "source-manifest.json"
                if path is not None:
                    saved_bytes = path.read_bytes()
                    if field == "owners":
                        ledger = json.loads(saved_bytes)
                        ledger["files"][0]["sha256"] = "e" * 64
                        path.write_bytes(json.dumps(ledger).encode())
                    else:
                        path.write_bytes(saved_bytes + b"changed\n")
                changed = identities()
                expected = (("freertos-integration",)
                            if field in {"manifest", "dependency-assignment"} else groups)
                for group in expected:
                    self.assertNotEqual(changed[group], before[group], group)
                if path is not None:
                    path.write_bytes(saved_bytes)
                self.summary = saved_summary
                scope = self.summary["scope"]
        self.summary["diagnostics"].append({"id": "misra-c2012-2.5", "programs": ["probe"],
            "locations": [{"file": "kernel/tasks.c", "line": 1},
                          {"file": self.sdk_name, "line": 1}]})
        diagnostic_bound = identities()
        for group in groups:
            self.assertNotEqual(diagnostic_bound[group], before[group], group)
        self.summary["diagnostics"][-1]["locations"].append({"file": "other.c", "line": 4})
        for group, value in identities().items():
            self.assertNotEqual(value, diagnostic_bound[group], group)
        del scope["projectTranslationUnits"]
        with self.assertRaisesRegex(ValueError, "TU dependency closure"):
            identities()

    def test_shared_local_identity_joins_case_labels_without_last_case_winning(self):
        self.synthetic_complete_inputs()
        context = self.context(group="generated-retention", status="approved")
        context["cases"].append({**context["cases"][0], "caseId": "user-application"})
        self.bind_groups(groups=tuple(group for group in c_acceptance.GROUPS
                                     if group != "generated-retention"))
        self.bind(context)
        result = self.evaluate()
        self.assertEqual(result["status"], "accepted")
        self.assertEqual(result["caseId"], CASE)
        # The extra label may occur first or last without changing consumption.
        path = self.root / c_standard.MANUAL_ASSESSMENT_SOURCES[0]
        data = path.read_text(encoding="utf-8")
        context["cases"].reverse()
        blocks = list(c_acceptance._blocks(data))
        block = next(block for block in blocks
                     if json.loads(block)["records"]["kind"] == "generated-retention")
        path.write_text(data.replace(block, json.dumps(context) + "\n"),
                        encoding="utf-8", newline="\n")
        self.summary["coverage"]["manualAssessment"] = c_standard.manual_assessment(self.rules, self.root)
        self.assertEqual(self.evaluate(), result)

    def test_identity_binds_application_independently_of_arxml_and_plan(self):
        before = self.identity()
        plan = copy.deepcopy(self.plan)
        self.files["app/User.c"] += b"user change\n"
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.assertEqual(self.plan, plan)
        self.assertNotEqual(self.identity(), before)

    def test_sdk_host_history_and_extra_host_uses_do_not_require_renewed_dispositions(self):
        self.sdk_inputs()
        name = "os/src/host/windows/Os_Stack.c"
        original = "runtime/" + name
        source = b"host();\n"
        destination = self.root / original
        destination.parent.mkdir(parents=True)
        destination.write_bytes(source)
        self.files[name] = source
        self.origins[original] = name
        self.sdk_record["sites"].append({
            "target": TARGET, "rule": "7.2", "file": "os/src/Os_Stack.c",
            "line": 999, "symbol": "INFINITE", "text": "stale historical source"})
        values = self.summary["scope"]["sdkMacroInputs"][self.sdk_name]
        values[name + ":1"] = copy.deepcopy(values[self.sdk_name + ":1"])
        self.write_sdk_record()
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.identity()
        result = self.evaluate()
        self.assertNotEqual(result["status"], "error", result["objects"])
        self.assertTrue(all(row["location"]["file"] != name for row in result["sdkObligations"]))

    def sdk_inputs(self):
        # SDK dispositions are tested on a target caller; host providers are now outside scope.
        self.sdk_name = "os/src/Os_Backend.c"
        self.sdk_text = "handler.sa_sigaction = &park_signal;"
        original = "runtime/os/src/Os_Backend.c"
        source = (self.sdk_text + "\nstruct sigaction handler = {0};\n").encode()
        path = self.root / original
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(source)
        self.files[self.sdk_name] = source
        self.origins[original] = self.sdk_name
        self.files["meta/workbench-ownership.json"] = json.dumps({"files": [{
            "path": self.sdk_name, "owner": "runtime", "producerId": "autosar-generator",
            "sha256": hashlib.sha256(source).hexdigest(),
        }]}).encode()
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(
            self.project / "meta/files.sha256")
        header = {"path": "/usr/include/bits/sigaction.h", "category": "sdk",
                  "target": TARGET, "provider": "libc6-dev", "version": "2.39-0ubuntu8.9",
                  "header": "usr/include/x86_64-linux-gnu/bits/sigaction.h",
                  "sha256": "1" * 64, "algorithm": "md5", "expected": "2" * 32}
        header["key"] = c_sdk.header_key(header)
        self.sdk_header = header
        definition = {"file": header["path"], "line": 40,
                      "value": "__sigaction_handler.sa_sigaction", "function": False,
                      "use": self.sdk_text, "unresolved": True}
        self.summary["scope"]["translationUnits"].append(self.sdk_name)
        for program in self.summary["programs"]:
            program["translationUnits"].append(self.sdk_name)
        self.summary["scope"].update(
            sdkHeaders=[header],
            sdkTranslationUnits={unit: [header["path"]]
                                 for unit in self.summary["scope"]["translationUnits"]},
            sdkMacroInputs={unit: ({self.sdk_name + ":1": {"sa_sigaction": definition}}
                                  if unit == self.sdk_name else {})
                            for unit in self.summary["scope"]["translationUnits"]})
        self.summary["sourceClassification"] = {
            "complete": True, "unclassifiedDiagnosticKeys": 0}
        self.sdk_record = {"definitions": {
            "sa_sigaction": {"sa_sigaction": {**{key: definition[key] for key in
                                                  ("line", "value", "function")},
                                                **{key: header[key] for key in
                                                   ("header", "provider", "version", "sha256")}}},
            "sigaction": {key: header[key] for key in
                          ("header", "provider", "version", "sha256")}},
            "sites": [{"target": TARGET, "rule": "5.5", "file": self.sdk_name,
                       "line": 1, "symbol": "sa_sigaction", "text": self.sdk_text},
                      {"target": TARGET, "rule": "5.7", "file": self.sdk_name,
                       "line": 2, "symbol": "sigaction",
                       "text": "struct sigaction handler = {0};"}]}
        self.write_sdk_record()
        self.summary["diagnostics"] = [{"id": "misra-c2012-5.5",
            "programs": ["host-batch", "probe"], "adopted": False, "patched": False,
            "locations": [{"file": self.sdk_name, "line": "1", "column": "9"}]}]
        self.bind_sdk()

    def test_baseline_sdk_sites_follow_source_revision_without_accepting_current_drift(self):
        self.sdk_inputs()
        historical = (self.root / c_acceptance.SDK).read_bytes()
        self.sdk_record["sites"][0]["line"] = 3
        self.write_sdk_record()
        current = self.evaluate()
        self.assertEqual(current["status"], "error")
        self.assertTrue(any(row["reason"] == "SDK integration site changed: " + self.sdk_name + ":3"
                            for row in current["objects"]))
        with patch.object(c_acceptance.subprocess, "check_output", return_value=historical) as git:
            previous = c_acceptance.evaluate(self.summary, self.project, root=self.root, sdk_revision="parent")
            self.assertEqual(previous["status"], "blocked", previous["objects"])
            self.assertEqual(previous["sdkSourceRevision"], "parent")
            self.assertFalse(any(row["kind"] == "execution" for row in previous["objects"]))
            git.assert_called_with(["git", "show", "parent:" + c_acceptance.SDK], cwd=self.root)
            identity = c_acceptance.input_identity(self.summary, self.project, root=self.root, sdk_revision="parent")
            self.assertEqual(previous["inputIdentity"], identity)
        changed = historical.replace(b'"line": 1, "symbol"', b'"line": 3, "symbol"')
        self.assertNotEqual(changed, historical)
        with patch.object(c_acceptance.subprocess, "check_output", return_value=changed):
            self.assertNotEqual(identity, c_acceptance.input_identity(
                self.summary, self.project, root=self.root, sdk_revision="parent"))
        self.assertEqual(self.evaluate()["status"], "error")

    def write_sdk_record(self):
        (self.root / c_acceptance.SDK).write_text(
            "## 当前集成义务与类别处置\n<!-- sdk-integration-records-begin -->\n"
            + json.dumps(self.sdk_record) + "\n<!-- sdk-integration-records-end -->\n",
            encoding="utf-8", newline="\n")

    def bind_sdk(self, status="approved"):
        self.bind_groups()
        context = self.context(group="sdk-integration", status=status,
                               identity=c_acceptance.sdk_identity(self.summary, self.project, self.root))
        path = self.root / c_acceptance.SDK
        with path.open("a", encoding="utf-8", newline="\n") as destination:
            destination.write(c_acceptance.BEGIN + "\n" + json.dumps(context)
                              + "\n" + c_acceptance.END + "\n")

    def sdk_octal_inputs(self):
        self.sdk_inputs()
        self.sdk_text = 'descriptor = open("/proc/self/maps", O_RDONLY);'
        source = (self.sdk_text + "\nint other = 01;\n").encode()
        original = next(key for key, value in self.origins.items() if value == self.sdk_name)
        (self.root / original).write_bytes(source)
        self.files[self.sdk_name] = source
        self.files["meta/workbench-ownership.json"] = json.dumps({"files": [{
            "path": self.sdk_name, "owner": "runtime", "producerId": "autosar-generator",
            "sha256": hashlib.sha256(source).hexdigest(),
        }]}).encode()
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        use = c_sdk.source_code(self.sdk_text)
        definition = {"file": self.sdk_header["path"], "line": 43, "value": "00",
                      "function": False, "use": use, "unresolved": False}
        self.summary["scope"]["sdkMacroInputs"][self.sdk_name] = {
            self.sdk_name + ":1": {"O_RDONLY": definition}}
        self.sdk_record = {"definitions": {"O_RDONLY": {"O_RDONLY": {
            **{key: definition[key] for key in ("line", "value", "function")},
            **{key: self.sdk_header[key] for key in ("header", "provider", "version", "sha256")}
        }}}, "sites": [{"target": TARGET, "rule": "7.1", "file": self.sdk_name,
                       "line": 1, "symbol": "O_RDONLY", "text": use}]}
        self.write_sdk_record()
        self.summary["diagnostics"] = [{"id": "misra-c2012-7.1",
            "programs": ["host-batch", "probe"], "adopted": False, "patched": False,
            "locations": [{"file": self.sdk_name, "line": "1",
                           "column": str(self.sdk_text.index("O_RDONLY") + 1)}]}]
        self.bind_sdk()

    def test_sdk_octal_macro_consumes_exact_use_and_zero_diagnostic_obligation(self):
        self.sdk_octal_inputs()
        before = copy.deepcopy(self.summary)
        result = self.evaluate()
        self.assertEqual(result["occurrences"][0]["reason"], "sdk_integration_verified")
        self.assertEqual(result["occurrences"][0]["assessment"], "accepted")
        self.assertEqual(result["sdkObligations"], [{
            "rule": "7.1", "location": {"file": self.sdk_name, "line": 1},
            "entity": "O_RDONLY", "record": c_acceptance.SDK}])
        self.assertEqual(self.summary, before)
        self.summary["diagnostics"] = []
        self.write_sdk_record()
        self.bind_sdk()
        result = self.evaluate()
        self.assertEqual(result["occurrences"], [])
        self.assertEqual(result["sdkObligations"][0]["entity"], "O_RDONLY")
        self.assertFalse(any(row["id"] == "sdk-integration" for row in result["objects"]))

    def test_sdk_octal_outside_macro_position_or_program_remains_blocked(self):
        self.sdk_octal_inputs()
        baseline = copy.deepcopy(self.summary["diagnostics"])
        for change in ({"line": "2", "column": "13"}, {"column": "1"},
                       {"column": str(len('descriptor = open("/proc/self/maps", O_RDONLY);'))},
                       {"file": "other.c"}, {"programs": ["other-program"]}):
            with self.subTest(change=change):
                self.summary["diagnostics"] = copy.deepcopy(baseline)
                diagnostic = self.summary["diagnostics"][0]
                if "programs" in change:
                    diagnostic["programs"] = change["programs"]
                else:
                    diagnostic["locations"][0].update(change)
                self.write_sdk_record()
                self.bind_sdk()
                result = self.evaluate()
                if "programs" in change:
                    self.assertEqual(result["status"], "error")
                    self.assertEqual(result["objects"][-1]["reason"],
                                     "Diagnostic program membership incomplete")
                    metadata = json.loads((self.project / "meta/integration.json").read_text())
                    positions, _ = c_acceptance._sdk_positions(
                        self.summary, self.project, metadata, self.root, None)
                    self.assertEqual(positions, {})
                else:
                    occurrence = result["occurrences"][0]
                    self.assertEqual(occurrence["assessment"], "blocked")
                    self.assertEqual(occurrence["location"], diagnostic["locations"][0])

    def test_sdk_octal_new_use_or_definition_requires_reassessment(self):
        self.sdk_octal_inputs()
        values = self.summary["scope"]["sdkMacroInputs"][self.sdk_name]
        values[self.sdk_name + ":2"] = copy.deepcopy(values[self.sdk_name + ":1"])
        self.write_sdk_record()
        self.bind_sdk()
        result = self.evaluate()
        self.assertIn("unrecorded use: " + self.sdk_name + ":2", result["objects"][-1]["reason"])
        del values[self.sdk_name + ":2"]
        values[self.sdk_name + ":1"]["O_RDONLY"]["value"] = "01"
        self.write_sdk_record()
        self.bind_sdk()
        result = self.evaluate()
        self.assertIn("definition differs: " + self.sdk_name + ":1:O_RDONLY",
                      result["objects"][-1]["reason"])

    def test_matrix_union_reassesses_existing_and_new_shared_header_diagnostics(self):
        import test_c_comparison as comparison_tests
        from autosar_tooling import c_gate

        self.grp_inputs()
        shared = "integration/include/Shared.h"
        host = "integration/src/Host.c"
        self.files[shared] = self.files["generated/Owned.c"].replace(b"owned(", b"shared_value(")
        self.files[host] = b'#include "../include/Shared.h"\n'
        owners = json.loads(self.files["meta/workbench-ownership.json"])
        for name in (shared, host):
            owners["files"].append({"path": name, "owner": "generated",
                                    "producerId": "autosar-generator",
                                    "sha256": hashlib.sha256(self.files[name]).hexdigest()})
        self.files["meta/workbench-ownership.json"] = json.dumps(owners).encode()
        self.summary["scope"]["translationUnits"].append(host)
        for row in self.summary["programs"]:
            row["translationUnits"].append(host)
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.identity()
        for unit, paths in self.summary["scope"]["projectTranslationUnits"].items():
            if not unit.startswith("integration/"):
                paths.remove(shared)
        comparison, *_ = comparison_tests.CComparisonTests().fixture(self.directory / "semantic")
        self.summary["semanticIdentity"] = copy.deepcopy(comparison["semanticIdentity"])
        self.summary["semanticIdentity"]["defines"] = {
            unit: [] for unit in self.summary["scope"]["translationUnits"]}
        self.summary["scope"].update(
            profile="ecu", sdkInventory=sdk_inventory(self.summary["scope"]))
        self.summary["semanticIdentity"]["sdk"] = hashlib.sha256(json.dumps(
            c_sdk.semantic_inputs(self.summary["scope"]), sort_keys=True).encode()).hexdigest()
        self.summary["tool"]["binarySha256"] = "synthetic-analyzer-binary"

        def matrix_for(summary):
            receipts = []
            for target in c_comparison.MATRIX_TARGETS:
                for sample in c_comparison.MATRIX_SAMPLES:
                    other = copy.deepcopy(summary)
                    other["scope"]["target"] = target
                    if sample == "user-application":
                        paths = other["scope"]["projectTranslationUnits"]["main.c"]
                        paths.append(shared)
                        paths.sort()
                    receipts.append(c_comparison.scope_receipt(other, sample))
            return c_comparison.scope_matrix(receipts)

        original_evaluate = c_acceptance.evaluate
        def actual(summary, project):
            return original_evaluate(summary, project, root=self.root)

        for scenario, rule, expected in (("existing", "2.7", "passed"),
                                         ("new-unknown", "2.7", "blocked"),
                                         ("new-disposed", "15.5", "passed")):
            with self.subTest(scenario=scenario):
                self.summary.pop("projectAcceptance", None)
                self.summary["diagnostics"] = [self.grp_diagnostic(shared, rule=rule)]
                self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "out_of_scope")
                previous = copy.deepcopy(self.summary)
                if scenario != "existing":
                    previous["diagnostics"] = []
                current_matrix, baseline_matrix = matrix_for(self.summary), matrix_for(previous)
                output, baseline = self.directory / (scenario + "-current"), self.directory / (scenario + "-base")
                shutil.copytree(self.project, output / "project")
                shutil.copytree(self.project, baseline / "project")
                (baseline / "summary.json").write_text(json.dumps(previous))
                c_comparison.annotate_scope(self.summary, set(current_matrix["targetHeaders"]))
                result = original_evaluate(self.summary, output / "project", root=self.root,
                                           matrix_scope=current_matrix)
                self.assertNotEqual(result["status"], "error", result["objects"])
                self.assertEqual(result["complianceScope"]["inScope"], 1)
                occurrence = result["occurrences"][0]
                self.assertEqual(occurrence["assessment"], "accepted" if rule == "15.5" else "blocked")
                if rule != "15.5":
                    self.assertTrue(any(row["kind"] == "diagnostic" and row["location"]["file"] == shared
                                        for row in result["objects"]))
                self.assertNotEqual(result["inputIdentity"], c_acceptance.input_identity(self.summary, self.project, root=self.root))
                changed_members = copy.deepcopy(current_matrix["members"])
                changed_members[-1]["analysisIdentity"] = "0" * 64
                other_scope = c_comparison.scope_matrix(changed_members)
                self.assertEqual(result["inputIdentity"], c_acceptance.input_identity(
                    self.summary, self.project, root=self.root, matrix_scope=other_scope))
                self.assertEqual(c_acceptance.evidence_identity(
                    self.summary, self.project, "owned-source", self.root, matrix_scope=current_matrix),
                    c_acceptance.evidence_identity(
                        self.summary, self.project, "owned-source", self.root, matrix_scope=other_scope))
                changed_members[-1]["projectTranslationUnits"]["main.c"].append("integration/include/Other.h")
                changed_members[-1]["projectTranslationUnits"]["main.c"].sort()
                changed_scope = c_comparison.scope_matrix(changed_members)
                self.assertNotEqual(result["inputIdentity"], c_acceptance.input_identity(
                    self.summary, self.project, root=self.root, matrix_scope=changed_scope))
                self.summary["projectAcceptance"] = result
                with patch.object(c_acceptance, "evaluate", side_effect=actual):
                    gate = c_gate.verdict(self.summary, output, baseline, {}, baseline_matrix=baseline_matrix)
                self.assertEqual(gate["status"], expected)
                self.assertFalse(gate["outOfScopeNew"])
                self.assertEqual(bool(gate["comparison"]["new"]), scenario != "existing")
                changed = copy.deepcopy(current_matrix)
                changed["targetHeaders"].remove(shared)
                refused = original_evaluate(self.summary, output / "project", root=self.root, matrix_scope=changed)
                self.assertEqual(refused["status"], "error")

    def test_source_gate_consumes_real_exact_position_while_project_remains_blocked(self):
        import test_c_comparison as comparison_tests
        from autosar_tooling import c_gate

        self.sdk_inputs()
        comparison, _, _, _ = comparison_tests.CComparisonTests().fixture(
            self.directory / "comparison")
        self.summary["semanticIdentity"] = comparison["semanticIdentity"]
        self.summary["semanticIdentity"]["defines"] = {
            name: [] for name in self.summary["scope"]["translationUnits"]}
        self.summary["scope"]["sdkInventory"] = sdk_inventory(self.summary["scope"])
        self.summary["semanticIdentity"]["sdk"] = hashlib.sha256(json.dumps(
            c_sdk.semantic_inputs(self.summary["scope"]), sort_keys=True).encode()).hexdigest()
        self.summary["scope"]["profile"] = "ecu"
        self.bind_sdk()
        self.summary["tool"]["binarySha256"] = "synthetic-analyzer-binary"
        output = self.directory / "gate-current"
        baseline = self.directory / "gate-baseline"
        shutil.copytree(self.project, output / "project")
        shutil.copytree(self.project, baseline / "project")
        previous = copy.deepcopy(self.summary)
        previous["diagnostics"] = []
        (baseline / "summary.json").write_text(json.dumps(previous), encoding="utf-8")
        evaluate = c_acceptance.evaluate
        def actual(summary, project):
            return evaluate(summary, project, root=self.root)
        self.summary["projectAcceptance"] = actual(self.summary, output / "project")
        self.assertEqual(self.summary["projectAcceptance"]["status"], "blocked")
        self.assertEqual(self.summary["projectAcceptance"]["occurrences"][0]["assessment"],
                         "accepted")
        with patch.object(c_acceptance, "evaluate", side_effect=actual):
            result = c_gate.verdict(self.summary, output, baseline, {})
            self.assertEqual(result["status"], "passed")
            self.assertTrue(result["comparison"]["new"])
            self.assertFalse(self.summary["passed"])
            self.bind_sdk(status="pending")
            with self.assertRaisesRegex(ValueError, "receipt differs"):
                c_gate.verdict(self.summary, output, baseline, {})
            self.summary["projectAcceptance"] = actual(self.summary, output / "project")
            self.assertEqual(c_gate.verdict(self.summary, output, baseline, {})["status"],
                             "blocked")

    def test_sdk_exact_position_consumption_preserves_raw_and_other_groups(self):
        self.sdk_inputs()
        before = copy.deepcopy(self.summary)
        result = self.evaluate()
        self.assertEqual(result.get("sdkInputIdentity"),
                         c_acceptance.sdk_identity(self.summary, self.project, self.root))
        occurrence = result["occurrences"][0]
        self.assertEqual(occurrence["location"],
                         {"file": self.sdk_name, "line": "1", "column": "9"})
        self.assertEqual(occurrence["assessment"], "accepted", result["objects"])
        self.assertEqual(occurrence["reason"], "sdk_integration_verified")
        self.assertEqual(len(result["sdkObligations"]), 2)
        self.assertTrue(any(row["kind"] == "checker-limitation" for row in result["objects"]))
        self.assertEqual(self.summary, before)

    def test_sdk_pending_stale_and_unbound_contexts_block_exact_position(self):
        self.sdk_inputs()
        self.bind_sdk(status="pending")
        result = self.evaluate()
        sdk_identity = c_acceptance.sdk_identity(self.summary, self.project, self.root)
        self.assertEqual(result.get("sdkInputIdentity"), sdk_identity)
        self.assertEqual(result["occurrences"][0]["assessment"], "blocked")
        self.assertEqual(result["occurrences"][0]["reason"],
                         "sdk_integration_assessment_pending")
        self.bind_sdk()
        self.summary["diagnostics"][0]["message"] = "changed report"
        result = self.evaluate()
        self.assertEqual(result.get("sdkInputIdentity"),
                         c_acceptance.sdk_identity(self.summary, self.project, self.root))
        self.assertNotEqual(result.get("sdkInputIdentity"), sdk_identity)
        self.assertEqual(result["occurrences"][0]["location"]["file"], self.sdk_name)
        self.assertEqual(result["occurrences"][0]["reason"],
                         "sdk_integration_context_unbound_or_stale")
        self.bind_groups()
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")

    def test_sdk_other_rule_file_line_and_column_remain_blocked_after_rebinding(self):
        self.sdk_inputs()
        original = copy.deepcopy(self.summary["diagnostics"][0])
        for field, value in (("rule", "7.3"), ("id", "5.5"), ("file", "unknown.c"),
                             ("line", "2"), ("column", "1000")):
            with self.subTest(field=field):
                changed = copy.deepcopy(original)
                if field == "rule":
                    changed["id"] = "misra-c2012-" + value
                elif field == "id":
                    changed["id"] = value
                else:
                    changed["locations"][0][field] = value
                self.summary["diagnostics"] = [changed]
                self.bind_sdk()
                result = self.evaluate()
                self.assertEqual(result["occurrences"][0]["location"], changed["locations"][0])
                self.assertEqual(result["occurrences"][0]["assessment"], "blocked")

    def test_sdk_macro_name_and_definition_are_checked_beyond_context_hash(self):
        self.sdk_inputs()
        values = self.summary["scope"]["sdkMacroInputs"][self.sdk_name][self.sdk_name + ":1"]
        definition = values.pop("sa_sigaction")
        values["OTHER_MACRO"] = definition
        self.bind_sdk()
        result = self.evaluate()
        self.assertEqual(result["status"], "error")
        self.assertIn(self.sdk_name + ":1:sa_sigaction", result["objects"][-1]["reason"])
        values["sa_sigaction"] = values.pop("OTHER_MACRO")
        values["sa_sigaction"]["value"] = "project_defined_member"
        self.bind_sdk()
        self.assertIn("definition differs", self.evaluate()["objects"][-1]["reason"])

    def test_sdk_zero_diagnostics_still_checks_records_and_new_macro_uses(self):
        self.sdk_inputs()
        self.summary["diagnostics"] = []
        self.bind_sdk()
        result = self.evaluate()
        self.assertEqual(len(result["sdkObligations"]), 2)
        self.assertFalse(any(row["id"] == "sdk-integration" for row in result["objects"]))
        values = self.summary["scope"]["sdkMacroInputs"][self.sdk_name]
        values[self.sdk_name + ":3"] = copy.deepcopy(values[self.sdk_name + ":1"])
        self.bind_sdk()
        result = self.evaluate()
        self.assertEqual(result["status"], "error")
        self.assertIn("unrecorded use: " + self.sdk_name + ":3", result["objects"][-1]["reason"])

    def test_sdk_unknown_provider_changed_original_or_missing_dependency_is_rejected(self):
        self.sdk_inputs()
        for field, value in (("provider", "unknown-sdk"), ("sha256", "modified")):
            with self.subTest(field=field):
                old = self.sdk_header[field]
                self.sdk_header[field] = value
                self.bind_sdk()
                self.assertEqual(self.evaluate()["status"], "error")
                self.sdk_header[field] = old
        self.summary["scope"]["sdkTranslationUnits"][self.sdk_name] = []
        self.bind_sdk()
        self.assertIn("definition differs", self.evaluate()["objects"][-1]["reason"])

    def test_sdk_missing_records_or_document_and_mandatory_record_is_rejected(self):
        self.sdk_inputs()
        self.sdk_record["sites"][0]["rule"] = "17.3"
        self.write_sdk_record()
        self.bind_sdk()
        self.assertIn("Invalid SDK integration site", self.evaluate()["objects"][-1]["reason"])
        path = self.root / c_acceptance.SDK
        path.write_text("missing records\n", encoding="utf-8")
        self.assertIn("records missing", self.evaluate()["objects"][-1]["reason"])
        path.unlink()
        self.assertIn("evidence missing", self.evaluate()["objects"][-1]["reason"])

    def test_sdk_windows_unsigned_operand_requires_exact_macro_and_position(self):
        self.sdk_inputs()
        name = "kernel/portable/MSVC-MingW/port.c"
        target = "windows-x64-controlled-v1"
        source = "configASSERT( WaitForSingleObject( xObject, INFINITE ) == 0U );"
        header = {"path": "D:/sdk/include/winbase.h", "category": "sdk", "target": target,
                  "provider": "mingw-w64-x86_64-headers", "version": "fixture",
                  "header": "mingw64/include/winbase.h", "algorithm": "sha256",
                  "sha256": "1" * 64, "expected": "1" * 64}
        header["key"] = c_sdk.header_key(header)
        definition = {"file": header["path"], "line": 518, "value": "0xffffffff",
                      "function": False, "use": source, "unresolved": False,
                      "headerKey": header["key"], "original": "#define INFINITE 0xffffffff"}
        self.summary["scope"].update(
            target=target, translationUnits=[name], sdkHeaders=[header],
            compilerSemanticInputs={"machine": "x86_64-w64-mingw32"},
            sdkTranslationUnits={name: [header["path"]]},
            sdkMacroInputs={name: {name + ":54": {"INFINITE": definition}}})
        self.sdk_record = {"definitions": {"INFINITE": {"INFINITE": {
            **{key: definition[key] for key in ("line", "value", "function")},
            **{key: header[key] for key in ("header", "provider", "version", "sha256")}}}},
            "sites": [{"target": target, "rule": "7.2", "file": name, "line": 54,
                       "symbol": "INFINITE", "text": source}]}
        self.write_sdk_record()
        diagnostic = {"id": "misra-c2012-7.2", "programs": ["host-batch", "probe"],
                      "locations": [{"file": name, "line": "54", "column": "5"}],
                      "sourceOrigins": [{"kind": "unsigned-literal", "macro": "INFINITE",
                                         "category": "sdk", "headerKey": header["key"],
                                         "definitionLine": 518, "value": "0xffffffff"}]}
        metadata = {"originalBswSources": {}}
        kernel = ({name: "\n" * 53 + source + "\n"}, {})
        self.summary["diagnostics"] = [diagnostic]
        positions, obligations = c_acceptance._sdk_positions(
            self.summary, self.project, metadata, self.root, kernel)
        self.assertEqual(set(positions), {(0, 0)})
        self.assertEqual(obligations[0]["location"], {"file": name, "line": 54})
        header["version"] += "-new"
        self.assertEqual(c_acceptance._sdk_positions(
            self.summary, self.project, metadata, self.root, kernel), (positions, obligations))
        for change in ("macro", "file", "line", "category", "value", "definitionLine"):
            changed = copy.deepcopy(diagnostic)
            if change in {"macro", "category", "value", "definitionLine"}:
                changed["sourceOrigins"][0][change] = "project"
            else:
                changed["locations"][0][change] = "other.c" if change == "file" else "53"
            self.summary["diagnostics"] = [changed]
            with self.subTest(change=change):
                positions, _ = c_acceptance._sdk_positions(
                    self.summary, self.project, metadata, self.root, kernel)
                self.assertEqual(positions, {})
        definition["file"] = "project.h"
        self.assertRaises(ValueError, c_acceptance._sdk_positions,
                          self.summary, self.project, metadata, self.root, kernel)

    def test_sdk_header_content_is_checked_independently_of_package_version(self):
        self.sdk_inputs()
        self.bind_sdk(status="pending")
        original = self.evaluate()
        self.assertEqual(original["status"], "blocked")
        self.assertEqual(len(original["sdkObligations"]), 2)
        identity = c_acceptance.sdk_identity(self.summary, self.project, self.root)

        self.sdk_header["version"] += "-new"
        updated = self.evaluate()
        self.assertEqual(updated["status"], "blocked", updated["objects"])
        self.assertEqual(updated["sdkObligations"], original["sdkObligations"])
        self.assertEqual(c_acceptance.sdk_identity(self.summary, self.project, self.root), identity)

        location = self.sdk_name + ":1"
        definition = self.summary["scope"]["sdkMacroInputs"][self.sdk_name][location]["sa_sigaction"]
        for row, field, value in ((self.sdk_header, "sha256", "f" * 64),
                                  (definition, "value", "changed_member")):
            with self.subTest(field=field):
                old = row[field]
                row[field] = value
                self.sdk_header["key"] = c_sdk.header_key(self.sdk_header)
                result = self.evaluate()
                self.assertEqual(result["status"], "error")
                self.assertEqual(result["objects"][-1]["reason"],
                                 f"SDK integration definition differs: {location}:sa_sigaction")
                row[field] = old

    def test_sdk_changed_source_and_owner_are_rejected_after_rebinding(self):
        self.sdk_inputs()
        original = next(key for key, value in self.origins.items() if value == self.sdk_name)
        changed = self.files[self.sdk_name].replace(b"park_signal", b"other_signal")
        (self.root / original).write_bytes(changed)
        self.files[self.sdk_name] = changed
        owners = json.loads(self.files["meta/workbench-ownership.json"])
        owners["files"][0]["sha256"] = hashlib.sha256(changed).hexdigest()
        self.files["meta/workbench-ownership.json"] = json.dumps(owners).encode()
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.bind_sdk()
        self.assertIn("site changed: " + self.sdk_name + ":1",
                      self.evaluate()["objects"][-1]["reason"])
        owners["files"][0]["sha256"] = "0" * 64
        self.files["meta/workbench-ownership.json"] = json.dumps(owners).encode()
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.bind_sdk()
        self.assertIn("source provenance differs", self.evaluate()["objects"][-1]["reason"])

    def test_an_opened_header_outside_every_provider_fails_the_acceptance(self):
        # The comparison does not inspect files that belong to no supported provider
        # (a runner's /usr/local/include, say). Opening one is stopped here instead.
        self.sdk_inputs()
        self.bind_sdk()
        self.assertNotEqual(self.evaluate()["status"], "error")
        self.sdk_header.update(category="unclassified",
                               reason="unknown provider or missing package manifest")
        self.summary["sourceClassification"] = {"complete": False, "unclassifiedDiagnosticKeys": 0}
        self.bind_sdk()
        result = self.evaluate()
        self.assertEqual(result["status"], "error")
        self.assertIn("Incomplete SDK source provenance", result["objects"][-1]["reason"])

    def test_sdk_changed_record_body_invalidates_evidence(self):
        self.sdk_inputs()
        before = self.identity()
        path = self.root / c_acceptance.SDK
        with path.open("a", encoding="utf-8") as stream:
            stream.write("Changed integration assessment.\n")
        self.assertNotEqual(before, self.identity())
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")

    def test_sdk_mixed_diagnostic_checks_each_physical_location(self):
        self.sdk_inputs()
        other = {"file": "unknown.c", "line": "1", "column": "9"}
        self.summary["diagnostics"][0]["locations"].append(other)
        self.bind_sdk()
        rows = self.evaluate()["occurrences"]
        self.assertEqual([row["assessment"] for row in rows], ["accepted", "blocked"])
        self.assertEqual(rows[1]["location"], other)

    def test_zero_diagnostics_still_requires_each_checker_obligation_and_its_own_group(self):
        self.synthetic_complete_inputs()
        self.summary["diagnostics"] = []
        self.summary["passed"] = True
        for program in self.summary["programs"]:
            program.update(passed=True, exitCode=0)
        self.bind_groups()
        self.assertEqual(self.evaluate()["status"], "accepted")
        text = self.obligation_path.read_text(encoding="utf-8")
        for identifier in ("R7.2", "R7.3", "R12.3", "R1.3"):
            row = next(line for line in text.splitlines()
                       if line.startswith("| " + identifier + " |"))
            line = text.splitlines().index(row) + 1
            for status in ("not_assessed", "missing", "satisfied", "not_applicable"):
                changed = ("" if status == "missing"
                           else row.replace("| satisfied |", f"| {status} |"))
                self.obligation_path.write_text(text.replace(row, changed), encoding="utf-8")
                self.bind_groups()
                before = copy.deepcopy(self.summary)
                result = self.evaluate()
                self.assertEqual(self.summary, before)
                with self.subTest(identifier=identifier, status=status):
                    objects = [item for item in result["objects"]
                               if item["kind"] == "checker-obligation" and item["id"] == identifier]
                    if status in {"satisfied", "not_applicable"}:
                        self.assertEqual(result["status"], "accepted")
                        self.assertEqual(objects, [])
                    else:
                        self.assertEqual(result["status"], "blocked")
                        self.assertEqual(len(objects), 1)
                        self.assertEqual(objects[0]["reason"], "checker-obligation_not_assessed")
                        self.assertEqual(objects[0]["owner"], "#443")
                        self.assertEqual(objects[0]["source"], None if status == "missing" else {
                            "file": self.obligation_path.relative_to(self.root).as_posix(),
                            "line": line})
        self.obligation_path.write_text(text, encoding="utf-8")
        self.bind_groups(groups=tuple(group for group in c_acceptance.GROUPS
                                     if group != "checker-obligations"))
        result = self.evaluate()
        self.assertEqual(result["status"], "blocked")
        self.assertTrue(any(row["kind"] == "checker-obligation" and row["id"] == "R7.2"
                            and row["reason"] == "input_context_unbound_or_stale"
                            for row in result["objects"]))

    def test_checker_obligation_selection_body_and_binding_are_independent_inputs(self):
        self.synthetic_complete_inputs()
        self.summary["diagnostics"] = []
        self.bind_groups()
        identity = self.identity()
        inputs = self.evaluate()["assessmentInputs"]["checkerObligations"]
        name = self.obligation_path.relative_to(self.root).as_posix()
        self.assertEqual(inputs["documents"], {name: c_acceptance.digest(self.obligation_path)})
        self.bind(self.context(group="owned-source", status="approved"))
        self.assertEqual(self.identity(), identity)
        text = self.obligation_path.read_text(encoding="utf-8")
        # bind_groups writes LF; edits and restoration must retain those bytes on Windows.
        for changed in (text + "Changed evidence.\n", text.replace("obligations-", "removed-")):
            with self.subTest(changed=changed[-40:]):
                self.obligation_path.write_text(changed, encoding="utf-8", newline="\n")
                self.assertNotEqual(self.identity(), identity)
                result = self.evaluate()
                self.assertTrue(any(row["kind"] == "context" and row["id"] == "checker-obligations"
                                    and row["reason"] == "input_context_unbound_or_stale"
                                    for row in result["objects"]))
        self.obligation_path.write_text(text, encoding="utf-8", newline="\n")
        self.assertEqual(self.identity(), identity)

    def test_r82_target_scan_requires_the_exact_shared_approved_positions(self):
        header = "generated/include/Rte_Process.h"
        unit = "generated/src/Ecu_Config.c"
        summary = {
            "scope": {"profile": "ecu", "projectTranslationUnits": {unit: [unit, header]}},
            "programs": [{"name": "target", "translationUnits": [unit]}],
            "diagnostics": [{"sourceCategory": "project"}],
        }
        entity = {"file": header, "line": 90, "name": "Process_Transform",
                  "diagnostics": {"host-batch": [36, 45], "probe": [36, 45]}}
        occurrences = [{"rule": "misra-c2012-8.2", "status": "owned_record_matched", "diagnostic": 0,
                        "location": {"file": header, "line": "90", "column": str(column)},
                        "entity": entity["name"], "programs": ["target"]} for column in (36, 45)]
        match = c_acceptance._retained_checker_entities
        self.assertTrue(match(summary, occurrences, "R8.2", [entity]))
        self.assertFalse(match(summary, occurrences[:1], "R8.2", [entity]))
        changed = copy.deepcopy(occurrences)
        changed[1]["location"]["column"] = "46"
        self.assertFalse(match(summary, changed, "R8.2", [entity]))
        changed[1]["location"]["column"] = "45"
        changed[1]["entity"] = "OtherDeclaration"
        self.assertFalse(match(summary, changed, "R8.2", [entity]))
        self.assertFalse(match(summary, occurrences, "R8.2", [
            {**entity, "diagnostics": {"host-batch": [36, 45], "probe": [36]}}]))
        self.assertFalse(match(summary, occurrences, "R8.2", [
            {**entity, "diagnostics": {"host-batch": [36, 45]}}]))
        summary["scope"]["projectTranslationUnits"][unit].remove(header)
        self.assertFalse(match(summary, occurrences, "R8.2", [entity]))

    def test_checker_retained_requires_current_entities_and_explicit_formal_approval(self):
        self.synthetic_complete_inputs()
        table = self.obligation_path.read_text(encoding="utf-8")
        rule_line = next(line for line in table.splitlines() if line.startswith("| R2.5 |"))
        retained_line = rule_line.replace("| satisfied |", "| retained |")
        table = table.replace(rule_line, retained_line)
        linux_case = f"{TARGET}/{CASE}"
        windows = "windows-x64-controlled-v1"
        windows_case = f"{windows}/{CASE}"
        empty_case = f"{TARGET}/no-diagnostic"
        record = {"approval": "frozen-checker-obligations", "cases": {linux_case: [{
            "file": self.retained["delivered"], "line": 2, "name": self.retained["name"],
            "diagnostics": {"host-batch": [0], "probe": [0]},
        }], empty_case: []}}
        record["cases"][windows_case] = copy.deepcopy(record["cases"][linux_case])
        record["cases"][windows_case][0]["diagnostics"] = {"host-batch": [3], "probe": [3]}

        def assess(*, evidence=record, approval=True, status="approved", case=CASE,
                   diagnostic_status="approved"):
            block = (c_standard.CHECKER_RETAINED_BEGIN + "\n"
                     + json.dumps({"rule": "R2.5", **evidence}) + "\n"
                     + c_standard.CHECKER_RETAINED_END + "\n")
            self.obligation_path.write_text(table + block, encoding="utf-8", newline="\n")
            self.bind_groups(groups=tuple(group for group in c_acceptance.GROUPS
                                          if group != "checker-obligations"),
                             cases=dict.fromkeys(c_acceptance.GROUPS, case),
                             statuses={"generated-retention": diagnostic_status})
            context = self.context(group="checker-obligations", status=status, case=case)
            if approval:
                context["records"]["retainedSha256"] = c_acceptance._hash({"R2.5": evidence})
            self.bind(context)
            before = copy.deepcopy(self.summary)
            result = self.evaluate()
            self.assertEqual(self.summary, before)
            return result

        result = assess()
        self.assertEqual(result["status"], "accepted")
        self.assertEqual(result["checkerObligations"], {
            "statusCounts": {"retained": 1, "satisfied": 143},
            "retainedRules": {"R2.5": {"approval": record["approval"], "entities": record["cases"][linux_case]}},
            "conformanceAssessment": "compliant_with_deviations",
        })
        blocked = assess(diagnostic_status="pending")
        self.assertEqual(blocked["checkerObligations"], result["checkerObligations"])
        self.assertEqual(blocked["status"], "blocked")
        self.assertEqual(blocked["occurrences"][0]["reason"], "formal_deviation_pending")

        missing = copy.deepcopy(record)
        missing["cases"][linux_case] = []
        wrong_name = copy.deepcopy(record)
        wrong_name["cases"][linux_case][0]["name"] = "OtherDeclaration"
        wrong_program = copy.deepcopy(record)
        del wrong_program["cases"][linux_case][0]["diagnostics"]["probe"]
        for options, reason in (
            ({"evidence": missing}, "checker_retained_entities_mismatch"),
            ({"evidence": wrong_name}, "checker_retained_entities_mismatch"),
            ({"evidence": wrong_program}, "checker_retained_entities_mismatch"),
            ({"approval": False}, "checker_retained_approval_mismatch"),
            ({"status": "pending"}, "formal_assessment_pending"),
        ):
            with self.subTest(options=options):
                result = assess(**options)
                self.assertEqual(result["status"], "blocked")
                self.assertEqual(result["checkerObligations"]["retainedRules"], {})
                self.assertTrue(any(row["id"] == "R2.5" and row["reason"] == reason
                                    for row in result["objects"]))

        for replacement, error in (
            (retained_line.replace("Advisory", "Mandatory"), "Invalid or duplicate"),
            (rule_line, "status differs from retained entity records"),
        ):
            self.obligation_path.write_text(table.replace(retained_line, replacement)
                                           + c_standard.CHECKER_RETAINED_BEGIN + "\n"
                                           + json.dumps({"rule": "R2.5", **record}) + "\n"
                                           + c_standard.CHECKER_RETAINED_END + "\n", encoding="utf-8")
            result = self.evaluate()
            self.assertEqual(result["status"], "error")
            self.assertIn(error, result["objects"][0]["reason"])

        self.target["target"] = windows
        self.summary["scope"]["target"] = windows
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.summary["diagnostics"][0]["locations"][0]["column"] = 3
        result = assess()
        self.assertEqual(result["status"], "accepted")
        self.assertEqual(result["checkerObligations"]["retainedRules"]["R2.5"]["entities"],
                         record["cases"][windows_case])
        self.summary["diagnostics"][0]["locations"][0]["column"] = 0
        result = assess()
        self.assertTrue(any(row["id"] == "R2.5" and row["reason"] == "checker_retained_entities_mismatch"
                            for row in result["objects"]))

        self.target["target"] = TARGET
        self.summary["scope"]["target"] = TARGET
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.summary["diagnostics"] = []
        result = assess(case="no-diagnostic")
        self.assertEqual(result["status"], "accepted")
        self.assertEqual(result["checkerObligations"]["statusCounts"], {"satisfied": 144})

        text = self.obligation_path.read_text(encoding="utf-8")
        mutated = text.replace('"approval":', '"approval": "overwritten", "approval":', 1)
        self.obligation_path.write_text(mutated, encoding="utf-8")
        line = next(n for n, row in enumerate(mutated.splitlines(), 1) if '"overwritten"' in row)
        result = self.evaluate()
        self.assertEqual(result["status"], "error")
        self.assertIn(f"{self.obligation_path.relative_to(self.root).as_posix()}:{line}: "
                      "Duplicate assessment JSON member: approval", result["objects"][0]["reason"])

    def test_real_checker_records_keep_gaps_and_c99_applicability_separate(self):
        self.owned_inputs()
        self.summary["diagnostics"] = []
        self.summary["passed"] = True
        for program in self.summary["programs"]:
            program.update(passed=True, exitCode=0)
        self.bind_groups(groups=tuple(group for group in c_acceptance.GROUPS
                                      if group != "checker-obligations"))
        obligations = c_standard.checker_obligations(self.rules, self.root)
        retained = obligations["retained"]["R8.2"]
        context = self.context(group="checker-obligations", status="approved")
        context["id"] = retained["approval"]
        context["records"]["retainedSha256"] = c_acceptance._hash(obligations["retained"])
        self.bind(context)
        result = self.evaluate()
        self.assertEqual(result["status"], "blocked")
        self.assertTrue(any(row["id"] == "R8.2" and row["reason"] == "checker_retained_entities_mismatch"
                            for row in result["objects"]))
        objects = [row for row in result["objects"]
                   if row["kind"] == "checker-obligation" and row["id"] != "R8.2"]
        expected_gaps = {
            "R1.2", "R1.3", "R2.1", "R2.2", "R2.3", "R2.4", "R2.5", "R5.6",
            "R5.9", "R8.3", "R8.7",
            "R8.9", "R8.13", "R10.4", "R10.7",
            "R11.4", "R11.5",
            "R12.1", "R12.2", "R12.4", "R13.2", "R14.2", "R14.3",
            "R17.2", "R17.7", "R18.1", "R18.4", "R18.6", "R19.1", "R20.5",
            "R20.10", "R21.1",
            "R21.2",
        }
        self.assertEqual({row["id"] for row in objects}, expected_gaps)
        self.assertEqual(len(objects), len(expected_gaps))
        self.assertEqual({row["reason"] for row in objects}, {"checker-obligation_not_assessed"})
        self.assertEqual({row["owner"] for row in objects}, {"#443"})
        located = [row for row in objects if row["source"] is not None]
        self.assertEqual(len(located), len(expected_gaps))
        for row in located:
            self.assertTrue(row["source"]["file"].startswith(
                "docs/standards/types/language-constructs/"))
            text = (self.root / row["source"]["file"]).read_text(encoding="utf-8")
            actual = text.splitlines()[row["source"]["line"] - 1]
            self.assertTrue(actual.startswith("| " + row["id"] + " |"))
            self.assertIn("#443", row["conclusion"])
        records = c_standard.checker_obligations(self.rules, self.root)["records"]
        applicable = [row for row in records if row["status"] == "not_applicable"]
        self.assertEqual({row["id"] for row in applicable}, {"R1.4", "R8.1", "R17.3"})
        for row in applicable:
            filename = "declarations.md" if row["id"] == "R8.1" else "README.md"
            self.assertEqual(row["source"]["file"],
                             "docs/standards/types/language-constructs/" + filename)
        satisfied = {row["id"]: row for row in records if row["status"] == "satisfied"}
        lexical = {"R2.6", "R3.1", "R4.1", "R4.2", "R5.2", "R5.3", "R5.4", "R6.1", "R6.2"}
        declarations = {"R8.4", "R8.5", "R8.6", "R8.10", "R8.11", "R8.12", "R8.14",
                        "R9.1", "R9.2", "R9.3", "R9.4", "R9.5"}
        expressions = {"R10.2", "R10.5", "R10.8", "R11.6", "R11.7", "R13.1",
                       "R13.3", "R13.4", "R13.6"}
        pointer_conversions = {"R11.1", "R11.2", "R11.3", "R11.8", "R11.9"}
        control_flow = {"R14.1", "R15.1", "R15.2", "R15.3", "R17.1", "R17.6", "R18.7",
                        "R19.2", "R16.1", "R16.2", "R16.3", "R16.4", "R16.5", "R16.6", "R16.7",
                        "R15.4", "R15.6", "R15.7", "R17.4", "R17.5", "R17.8", "R18.8"}
        pointer_relationships = {"R18.2", "R18.3", "R18.5"}
        preprocessing = {"R20.2", "R20.3", "R20.4", "R20.6", "R20.11", "R20.12",
                         "R20.7", "R20.8", "R20.9", "R20.13", "R20.14"}
        library = {"R21." + str(n) for n in range(3, 22) if n != 8}
        library.update("R22." + str(n) for n in range(1, 11))
        self.assertEqual(set(satisfied),
                         lexical | declarations | expressions | pointer_conversions | control_flow
                         | pointer_relationships | preprocessing | library
                         | {"R2.7", "R5.8", "R7.1", "R7.2", "R7.3",
                            "R7.4", "R12.3", "R15.5"})
        self.assertIn("Disapplied", satisfied["R15.5"]["conclusion"])
        for guideline in lexical:
            self.assertEqual(satisfied[guideline]["source"]["file"],
                             "docs/standards/types/language-constructs/lexical.md")
        by_id = {row["id"]: row for row in records}
        self.assertEqual(by_id["R7.2"]["status"], "satisfied")
        self.assertIn("#if／#elif", by_id["R7.2"]["conclusion"])
        self.assertEqual(by_id["R7.1"]["status"], "satisfied")
        self.assertIn("O_RDONLY→00", by_id["R7.1"]["conclusion"])
        self.assertIn("sdk-integration", satisfied["R7.3"]["conclusion"])
        self.assertIn("Dcm_MsgAddInfoType", satisfied["R6.1"]["conclusion"])
        self.assertIn("unsigned char", satisfied["R6.2"]["conclusion"])
        # The real record partition is checked even with zero checker diagnostics.
        batch = lexical | {"R1.2", "R1.3", "R2.1", "R2.2", "R2.3", "R2.4", "R2.5",
                           "R2.7", "R5.3", "R5.6", "R5.8", "R5.9", "R7.1", "R7.2",
                           "R7.3", "R7.4"}
        self.assertEqual(len(batch), 24)
        self.assertEqual(sum(by_id[key]["status"] == "satisfied" for key in batch), 15)
        self.assertEqual(sum(by_id[key]["status"] == "not_assessed" for key in batch), 9)
        blocked = {"R8.3", "R8.7", "R8.9", "R8.13"}
        for guideline in declarations | blocked:
            self.assertEqual(by_id[guideline]["status"],
                             "not_assessed" if guideline in blocked else "satisfied")
            self.assertEqual(by_id[guideline]["source"]["file"],
                             "docs/standards/types/language-constructs/declarations.md")
        self.assertIn("#if／#elif", by_id["R7.1"]["conclusion"])
        self.assertIn("Os_InterruptVectorTable[32]", by_id["R8.11"]["conclusion"])
        self.assertIn("AMD4.47–50", by_id["R9.4"]["conclusion"])
        self.assertIn("[30u]", by_id["R9.5"]["conclusion"])
        expression_evidence = {
            "R10.2": "TC2.19", "R10.4": "complete_activation", "R10.5": "AMD3.33",
            "R10.7": "HostBatch::number", "R10.8": "(LONG)~(uint32)1u",
            "R11.1": "(void)sink", "R11.2": "完整化", "R11.3": "AMD4.7–9",
            "R11.4": "Os_HostStackRange", "R11.5": "pvOwner", "R11.6": "TC2.22",
            "R11.7": "Boolean、character、enum", "R11.8": "AMD4.10–14",
            "R11.9": "((void *)0)", "R12.1": "#if／#elif", "R12.2": "UTLR",
            "R12.4": "宽度≥64", "R13.1": "Os_ArtiCallerSave", "R13.2": "AMD4.17–23",
            "R13.3": "++transitions", "R13.4": "复合赋值", "R13.6": "TC2.26",
        }
        self.assertEqual(len(expression_evidence), 22)
        for guideline, evidence in expression_evidence.items():
            with self.subTest(expression=guideline):
                record = by_id[guideline]
                self.assertEqual(record["status"],
                                 "satisfied" if guideline in expressions | pointer_conversions else "not_assessed")
                filename = "pointer-conversions.md" if guideline in pointer_conversions else "expressions.md"
                self.assertEqual(record["source"]["file"],
                                 "docs/standards/types/language-constructs/" + filename)
                self.assertIn(evidence, record["conclusion"])
                if guideline not in expressions | pointer_conversions:
                    self.assertIn("#443", record["conclusion"])
        self.assertEqual(by_id["R13.6"]["category"], "Required")
        self.assertIn("Os_CounterWorkType", by_id["R13.1"]["conclusion"])
        self.assertIn("LP64／LLP64", by_id["R7.2"]["conclusion"])
        self.assertIn("INFINITE→0xffffffff", by_id["R7.2"]["conclusion"])
        declaration_evidence = {
            "R1.2": ("not_assessed", "#547", "受控编译器"),
            "R1.3": ("not_assessed", "#547", "Appendix H"),
            "R2.1": ("not_assessed", "#547", "defensive"),
            "R2.2": ("not_assessed", "#547", "TC2.3–4"),
            "R2.3": ("not_assessed", "#547", "28个物理位置"),
            "R2.4": ("not_assessed", "#547", "QueuePointers／SemaphoreData"),
            "R2.5": ("not_assessed", "#547", "define／undef"),
            "R2.7": ("satisfied", "878", "975", "void"),
            "R5.3": ("satisfied", "AMD2.36", "452 份 GCC 展开", "嵌套 scope",
                     "宏展开声明", "范围内无同 namespace 遮蔽", "ADR 0030"),
            "R5.6": ("not_assessed", "#547", "Rte_Instance", "CounterType", "ResourceType", "boolean", "byte"),
            "R5.8": ("satisfied", "HostBatch／probe", "物理 owner"),
            "R5.9": ("not_assessed", "#547", "36 个", "7 个", "53 个", "Os_Backend.c:53"),
            "R7.2": ("satisfied", "#424", "235／239", "#444", "24次"),
            "R7.4": ("satisfied", "TC2.7–8", "Arti_Record", "task_name"),
            "R8.2": ("retained", "452 份 GCC 展开", "SWS_Rte_06705", "Det_ErrorHookType"),
            "R8.3": ("not_assessed", "#547", "Os_Closing", "TCB_t *"),
            "R8.4": ("satisfied", "TASK", "task.h", "定义前声明"),
            "R8.5": ("satisfied", "vApplicationTickHook", "物理 owner"),
            "R8.6": ("satisfied", "Os_PortTaskLoop", ".global", "tentative"),
            "R8.7": ("not_assessed", "#547", "68个物理报告"),
            "R8.9": ("not_assessed", "#547", "ecu_can_driver", "ecu_comm_users"),
            "R8.13": ("not_assessed", "#547", "callback", "constPointer"),
            "R9.1": ("satisfied", "#r91-首次读取核查", "AMD4.56–57", "部分输出"),
            "R9.2": ("satisfied", "AMD4.58", "#r92r93-类型化初始化核查", "typedef 数组"),
            "R9.3": ("satisfied", "78–79", "#r92r93-类型化初始化核查", "容量—元素"),
        }
        lexical_text = (self.root / satisfied["R5.3"]["source"]["file"]).read_text(encoding="utf-8")
        _, _, shadow_evidence = lexical_text.partition("### R5.3 实际声明与作用域\n")
        shadow_evidence = shadow_evidence.split("\n### ", 1)[0]
        for evidence in ("44513871093", "888 个 TU", "228／224", "63 字符",
                         "各自 struct／union", "RTE 应用", "Det 回调形参",
                         "Os_HostLinux.c:1175", "unistd.h:287",
                         "ecu_host_batch.c:13/95", "rpcndr.h:93", "主机专用实现",
                         "范围内没有发现遮蔽。", "Os_Backend.c` | 37／39 |",
                         "Os_HostLinux.c` | 46／48 |", "Os_LinuxNative.c` | 47／49 |",
                         "Os_StackLinux.c` | 49／51 |", "16 份完整 TU 重放均无解析错误或缺失节点。",
                         "跳过声明数为 0，交付头中的声明随各自 TU",
                         "120 份受影响 Windows TU 完整重放后，解析错误和跳过声明数均为 0"):
            self.assertIn(evidence, shadow_evidence)
        self.assertEqual(len(declaration_evidence), 25)
        def role(component, runnable, line, columns):
            return {"file": f"generated/include/Rte_{component}.h", "line": line,
                    "name": f"{component}_{runnable}",
                    "diagnostics": dict.fromkeys(("host-batch", "probe"), columns)}

        multi = [role("Ingress", "ReadData", 91, [45, 46]),
                 role("Process", "Transform", 90, [36, 37, 45, 55])]
        single = [role("EchoApplication", "ReadData", 87, [61, 62])]
        self.assertEqual(retained["cases"], {
            f"{target}/{case}": multi if case in {"component-pipeline", "no-diagnostic"} else single
            for target in c_comparison.MATRIX_TARGETS for case in c_comparison.MATRIX_SAMPLES})
        census = (self.root / "docs/standards/rte/generated-diagnostics.md").read_text(encoding="utf-8")
        for evidence in ("452 份 GCC 展开和 888 个 TU 实例", "Linux 228 份由 Clang 完整解析",
                         "Windows 224 份", "函数指针 typedef 和嵌套回调", "范围内未见其他无名参数"):
            self.assertIn(evidence, census)
        for guideline, (status, *evidence) in declaration_evidence.items():
            with self.subTest(declaration=guideline):
                row = by_id[guideline]
                self.assertEqual(row["status"], status)
                filename = ("declarations.md" if guideline.startswith(("R8.", "R9."))
                            else "lexical.md")
                if guideline == "R7.2":
                    filename = "README.md"
                self.assertEqual(row["source"]["file"],
                                 "docs/standards/types/language-constructs/" + filename)
                text = (self.root / row["source"]["file"]).read_text(encoding="utf-8")
                physical = text.splitlines()[row["source"]["line"] - 1]
                self.assertTrue(physical.startswith("| " + guideline + " |"))
                for phrase in evidence:
                    self.assertIn(phrase, row["conclusion"])
        self.assertEqual(by_id["R9.1"]["category"], "Mandatory")
        declarations_text = (self.root / by_id["R9.1"]["source"]["file"]).read_text(encoding="utf-8")
        heading = "## R9.1 首次读取核查\n"
        self.assertIn(heading, declarations_text)
        evidence = declarations_text.split(heading, 1)[1].split("\n## ", 1)[0]
        for phrase in (
            "PDF 83–84", "AMD2.27", "将 `_Atomic` 交 R9.7", "888 个 HostBatch／probe",
            "452 份 GCC 展开", "1347 条自动声明记录", "358 条有延后赋值的声明项",
            "`uninitvar`", "`Dcm_PrepareWork`", "`Ingress_ReadData`",
            "`EchoApplication_ReadData`", "`Dcm_Negative` 写好的三字节",
            "`dcm_actors.executing`", "Init 更新 generation", "`Dcm_NextPublication`",
            "`VirtualQuery` 返回完整大小", "flags、CS、SS、EFlags、RSP、RIP",
            "`Os_LinuxCaptureContext`", "`Os_BackendInspect` 先清零",
            "`previous[i]`、`completed[i]`", "`advance_counter` 每次入栈写全",
            "ErrorHook 保存参数指针", "INOUT 样本，拒绝不读 OUT", "`Os_TargetTakeInput`",
            "`CanTp_WorkType` 按 kind", "`Com_Pack` 写四字节", "`Can_InternalTransmitPdu`",
            "`Ecu_StackBootstrap`", "协议解析按已写 token 数读取", "ADR 0025", "ADR 0030",
        ):
            with self.subTest(r91_evidence=phrase):
                self.assertIn(phrase, evidence)
        initialization_heading = "## R9.2／R9.3 类型化初始化核查\n"
        self.assertIn(initialization_heading, declarations_text)
        initialization = declarations_text.split(initialization_heading, 1)[1].split("\n## ", 1)[0]
        for rule in ("R9.2", "R9.3"):
            self.assertEqual(by_id[rule]["category"], "Required")
        for phrase in (
            "PDF 85–87", "AMD2.27", "AMD4.58", "44625907914", "452 份 GCC 展开",
            "888 个 HostBatch／probe TU 实例", "Linux 228 份完整解析",
            "Windows 224 份中有 120 份", "项目文件没有解析错误或损坏的初始化节点",
            "210 项", "38 个数组列表显式覆盖全部元素", "patchedLines", "ADR 0025／0030",
            "自动结构／union 的兼容类型表达式", "部分指定子对象例外",
            "R9.3 对数组的部分显式初始化只接受 `{0}`、全指定初始化或字符串。",
            "函数指针数组", "固定 addon 均漏报", "类型化核查检出两个实参反例",
            "`Os_ErrorParametersType`", "由错误记录传给 ErrorHook", "计数器工作栈的根项和子项",
            "`Ecu_OsConfig`", "`priorities[32]`", "`[30u] = 1u`", "`task_name` 使用字符串",
            "`increments[8][8]` 整体 `{0}`", "`Os_InterruptVectorTable[32]`",
            "Can payload 八项与 CanIf errors 两项",
        ):
            with self.subTest(initialization_evidence=phrase):
                self.assertIn(phrase, initialization)
        lexical_text = (self.root / by_id["R5.9"]["source"]["file"]).read_text(encoding="utf-8")
        self.assertIn("Os_Backend.c:956", lexical_text)
        self.assertIn("OS_ACTIVATION_TESTS", lexical_text)
        for filename, line, old, new in (
            ("CanTp.c", 164, "running", "cantp_running"),
            ("Det.c", 10, "initialized", "det_ready"),
            ("Com.c", 34, "reloaded_before_main", "com_rx_reloaded"),
            ("Com.c", 33, "remaining", "com_ticks"),
            ("Dcm.c", 101, "pending_session", "dcm_pending_session"),
            ("Dcm.c", 87, "state", "dcm_s"),
            ("Dcm.c", 100, "session", "dcm_ses"),
        ):
            with self.subTest(identifier=old):
                self.assertIn(f"| {filename}:{line} | {old} | {new} |", lexical_text)
                source = (ROOT / "runtime/bsw/src" / filename).read_text(encoding="utf-8")
                source = re.sub(r"/\*.*?\*/", "", source, flags=re.DOTALL)
                declaration = re.search(rf"(?m)^static [^;{{}}]*\b{new}\b[^;{{}}]*;", source)
                self.assertIsNotNone(declaration)
                self.assertNotRegex(declaration[0], rf"\b{old}\b")
        control_evidence = {
            "R14.1": ("altstacks[].storage",),
            "R14.2": ("TC1", "146 种体形", "传递写集合", "#556"),
            "R14.3": ("TC2.27–28", "configASSERT(FALSE)", "Os_BackendAssert", "#556"),
            "R15.1": ("replacement",), "R15.2": ("findGotoLabel",),
            "R15.3": ("switch-clause",),
            "R15.4": ("xTaskIncrementTick", "337 个", "4864–4952", "patchedLines"),
            "R15.6": ("FreeRTOSConfig.h", "configASSERT", "实际 if／else"),
            "R15.7": ("TC2.29", "77 个", "44 个空体", "物理源注释", "patchedLines",
                      "kernel/queue.c:1007 的 1032", "kernel/queue.c:2367 的 2401／2407",
                      "kernel/tasks.c:4322 的 4336", "Ecu_ComMMode_UM_HostUser"),
            "R16.1": ("Ecu_BswMAction",), "R16.2": ("case.scope",),
            "R16.3": ("fallthrough",), "R16.4": ("AlarmCallback and NONE",),
            "R16.5": ("直接标签序列",), "R16.6": ("共享一条执行路径只算一个",),
            "R16.7": ("D.6",), "R17.1": ("AMD3.65–66",),
            "R17.2": ("Ecu_DetRuntimeCallout", "转历史", "Os_PortDispatchNested", "#556"),
            "R17.4": ("TC2.30", "-Werror=return-type", "Det_ReportError", "noreturn"),
            "R17.5": ("TC2.31–32", "payload[8]", "Ecu_BatchFrame.data[8]", "Can_ReceiveHost"),
            "R17.6": ("任意位置的 static",),
            "R17.7": ("Can_TxSinkType", "表达式父节点", "D4.7", "#556"),
            "R17.8": ("0023-preserve-parameter-values.patch", "Com_SendSignal", "signal_values"),
            "R18.1": ("0020-bounded-queue-front.patch", "one-past", "#556"),
            "R18.4": ("R18.2", "五个位置", "环形存储", "#556"),
            "R18.6": ("AMD4.24", "Os_ErrorContextSave", "静态 ISR frame", "#556"),
            "R18.7": ("configured_alarms",),
            "R18.8": ("AMD4.25–30", "Arti_Types.h", "-Werror=vla"),
            "R19.1": ("memmove", "Os_TargetPostInput", "Mandatory", "#556"),
            "R19.2": ("0015-typed-port-state.patch",),
        }
        self.assertEqual(len(control_evidence), 30)
        self.assertEqual({key for key in by_id if 14 <= int(key[1:].split(".")[0]) <= 19},
                         set(control_evidence) | pointer_relationships | {"R15.5", "R17.3"})
        for guideline, evidence in control_evidence.items():
            with self.subTest(control_flow=guideline):
                record = by_id[guideline]
                self.assertEqual(record["status"],
                                 "satisfied" if guideline in control_flow else "not_assessed")
                self.assertEqual(record["source"]["file"],
                                 "docs/standards/types/language-constructs/control-flow.md")
                text = (self.root / record["source"]["file"]).read_text(encoding="utf-8")
                physical = text.splitlines()[record["source"]["line"] - 1]
                self.assertTrue(physical.startswith("| " + guideline + " |"))
                for phrase in evidence:
                    self.assertIn(phrase, record["conclusion"])
                if guideline not in control_flow:
                    self.assertIn("#443", record["conclusion"])
        relationship_path = "docs/standards/types/language-constructs/pointer-relationships.md"
        relationship_text = (self.root / relationship_path).read_text(encoding="utf-8")
        relationship_evidence = {
            "R18.2": ("ptrdiff_t", "八个实际配置无指针与指针相减", "`pcTail - uxItemSize`"),
            "R18.3": ("AMD4.52", "`kernel/tasks.c:1945–1946`", "509／0 和 509／511",
                      "`kernel/queue.c:2382,2438`"),
            "R18.5": ("数组形参调整", "`TaskHandle_t *const`", "`RPC_EP_INQ_HANDLE *`"),
        }
        self.assertEqual(set(relationship_evidence), pointer_relationships)
        for guideline, evidence in relationship_evidence.items():
            with self.subTest(pointer_relationship=guideline):
                record = satisfied[guideline]
                self.assertEqual(record["source"]["file"], relationship_path)
                self.assertTrue(relationship_text.splitlines()[record["source"]["line"] - 1]
                                .startswith("| " + guideline + " |"))
                for detail in evidence:
                    self.assertIn(detail, relationship_text)
        for detail in ("44851605791", "888 个程序 TU", "452 份独立 GCC 展开",
                       "`patchedLines`", "16 份原始 XML", "`passed=false`",
                       "`completeCompliance=false`", "`blocked`"):
            self.assertIn(detail, relationship_text)
        self.assertEqual(by_id["R17.6"]["category"], "Mandatory")
        self.assertEqual(by_id["R17.5"]["category"], "Required")
        backend = (ROOT / "runtime/os/src/Os_Backend.c").read_text(encoding="utf-8")
        native_state = backend.split("static TaskStateType native_task_state", 1)[1]
        native_state = native_state.split("\n}\n", 1)[0]
        self.assertRegex(
            native_state,
            r"if \(valid == FALSE\) \{\s+Os_BackendAssert\(__FILE__, __LINE__\);\s+\}",
        )
        control_text = (self.root / by_id["R16.1"]["source"]["file"]).read_text(encoding="utf-8")
        self.assertIn("184 个 switch 实例、18 种语法体", control_text)
        self.assertIn("| Ecu_BswMAction | ComM_ModeType→uint8 | 4 |", control_text)
        self.assertIn("| Os_ArtiService | OSServiceIdType→uint8 | 42 |", control_text)
        sdk_text = (ROOT / c_acceptance.SDK).read_text(encoding="utf-8")
        sdk_record = json.loads(re.search(
            r"<!-- sdk-integration-records-begin -->\s*(.*?)"
            r"\s*<!-- sdk-integration-records-end -->", sdk_text, re.DOTALL)[1])
        self.assertEqual([row for row in sdk_record["sites"] if row["rule"] == "7.1"], [{
            "target": TARGET, "rule": "7.1", "file": "os/src/host/linux/Os_LinuxNative.c",
            "line": 180, "symbol": "O_RDONLY",
            "text": "descriptor = open(                 , O_RDONLY);"}])
        self.assertEqual(sdk_record["definitions"]["O_RDONLY"], {"O_RDONLY": {
            "line": 43, "value": "00", "function": False,
            "header": "usr/include/x86_64-linux-gnu/bits/fcntl-linux.h",
            "provider": "libc6-dev", "version": "2.39-0ubuntu8.9",
            "sha256": "8d50bc7737bcc76f42b1f406244acb287bcf0463d180b6b0566d27d1f23b3e98"}})


        library_evidence = {
            "R21.1": ("not_assessed", "#539", "Future Library Directions", "NDEBUG",
                      "_PTHREAD_H／_WINDOWS_", "待完成集成处置"),
            "R21.2": ("not_assessed", "#539", "namespace／scope", "BUILTIN",
                      "Windows 目标 GCC 的声明集合及集成处置"),
            "R21.3": ("satisfied", "AMD2.78", "aligned_alloc", "pvPortMalloc"),
            "R21.4": ("satisfied", "AMD3.67", "jmp_buf", "Os_Stack"),
            "R21.5": ("satisfied", "AMD3.68", "sig_atomic_t", "SIG_IGN"),
            "R21.6": ("satisfied", "AMD2.79", "snprintf", "Ecu_HostBatch.h"),
            "R21.7": ("satisfied", "AMD2.80", "strtoul", "fail_resource"),
            "R21.9": ("satisfied", "bsearch／qsort", "ready_sequences", "函数指针"),
            "R21.10": ("satisfied", "AMD3.69–70", "clock_t", "wcsftime"),
            "R21.11": ("satisfied", "AMD3.40–43", "Advisory", "tgmath.h"),
            "R21.12": ("satisfied", "AMD3.44–48", "fesetround", "Required"),
            "R21.13": ("satisfied", "14 个", "isblank／tolower／toupper", "unsigned char"),
            "R21.14": ("satisfied", "memcmp", "char 数组含 NUL", "unsigned"),
            "R21.15": ("satisfied", "三个 memcpy", "qualified 或 unqualified void", "rte_value_0"),
            "R21.16": ("satisfied", "essential signed", "成员赋值", "memcmp"),
            "R21.17": ("satisfied", "strtok", "12", "strtoul"),
            "R21.18": ("satisfied", "正值", "Ecu_MailboxInput", "sizeof(*batch)"),
            "R21.19": ("satisfied", "TC2.36", "const char *failure", "lconv"),
            "R21.20": ("satisfied", "TC2.37", "gmtime／localtime", "uint32 fail_resource"),
            "R21.21": ("satisfied", "AMD2.83", "system", "取址"),
            "R22.1": ("satisfied", "AMD2.84", "aligned_alloc／fopen", "Mailbox／Com"),
            "R22.2": ("satisfied", "free／realloc", "vPortFree", "别名"),
            "R22.3": ("satisfied", "CreateFile", "多流身份", "/proc"),
            "R22.4": ("satisfied", "文件流", "Ecu_HostBatch.h", "memset"),
            "R22.5": ("satisfied", "AMD2.85", "三个 memcpy", "typedef"),
            "R22.6": ("satisfied", "fclose／freopen／FILE", "生命周期", "跨调用"),
            "R22.7": ("satisfied", "间接转换", "EOF", "feof／ferror"),
            "R22.8": ("satisfied", "errno=0", "getenv 在清零之前", "strtoul"),
            "R22.9": ("satisfied", "TC2.38", "if(errno!=0)", "Os_BackendShutdown"),
            "R22.10": ("satisfied", "前一业务调用", "strtoul", "libc"),
        }
        self.assertEqual(len(library_evidence), 30)
        library_text = (self.root / by_id["R21.3"]["source"]["file"]).read_text(
            encoding="utf-8")
        self.assertIn("去注释保留其中全部换行", library_text)
        self.assertIn("每条记录均回查原文件对应标识符", library_text)
        self.assertIn("1,442 个自有文件实例", library_text)
        heading = "## R21.1／R21.2 保留名称接续核查"
        self.assertIn(heading, library_text)
        reserved_names = library_text.split(heading, 1)[1].split(
            "<!-- misra-checker-obligations-begin -->", 1)[0]
        for detail in (
            "44814255256", "888 个程序 TU", "452 份独立 GCC C99 展开",
            "GCC `-MD` 与 Cppcheck 项目文件并集", "`patchedLines`",
            "WG14 N1256", "§7.26 Future Library Directions", "`NDEBUG`",
            "2,108／2,108／2,252／2,171", "`-dD`", "`-dM`",
            "`mode` 只是 fopen 的形参名", "`__atomic_*_n`",
            "`pthread.h:548`", "`minwinbase.h:13`", "Windows 的 GCC intrinsic",
            "`passed=false`", "`completeCompliance=false`", "`blocked`",
        ):
            with self.subTest(reserved_names=detail):
                self.assertIn(detail, reserved_names)
        for guideline, (status, *evidence) in library_evidence.items():
            with self.subTest(library=guideline):
                row = by_id[guideline]
                self.assertEqual(row["status"], status)
                self.assertEqual(row["source"]["file"],
                                 "docs/standards/types/language-constructs/library-resources.md")
                actual = library_text.splitlines()[row["source"]["line"] - 1]
                self.assertTrue(actual.startswith("| " + guideline + " |"))
                for detail in evidence:
                    self.assertIn(detail, row["conclusion"])
        essential_evidence = {
            "R10.2": ("satisfied", "TC2.19", "TC2.46", "failed_role"),
            "R10.4": ("not_assessed", "#544", "complete_activation"),
            "R10.5": ("satisfied", "AMD3.33", "result ? 1u : 0u"),
            "R10.7": ("not_assessed", "#544", "essential 宽度"),
            "R10.8": ("satisfied", "CanTp_DataLength", "(uint16)data[0] & 0x0fu"),
            "R11.1": ("satisfied", "兼容原型", "(void)sink", "Exception 2"),
            "R11.2": ("satisfied", "TaskHandle_t", "完整化", "Os_HostHandleType", "TC1", "Exception 1"),
            "R11.3": ("satisfied", "AMD4.7–9", "configUSE_MINI_LIST_ITEM=0", "非原子字符例外"),
            "R11.4": ("not_assessed", "#544", "真实 Advisory 违反", "未批准新例外"),
            "R11.5": ("not_assessed", "#544", "task_slot", "pvOwner", "生命周期"),
            "R11.6": ("satisfied", "TC2.22", "(void *)0"),
            "R11.7": ("satisfied", "Boolean、character、enum", "完整 cast 清单"),
            "R11.8": ("satisfied", "AMD4.10–14", "C99 §6.5.9", "pxTaskOsPortStack", "volatile"),
            "R11.9": ("satisfied", "((void *)0)", "Os_InterruptVectorTable", "TC1"),
            "R12.1": ("not_assessed", "#544", "#if／#elif"),
            "R12.2": ("not_assessed", "#544", "UTLR"),
            "R12.3": ("satisfied", "452", "(_assert(...),0)", "§6.7"),
            "R12.4": ("not_assessed", "#544", "宽度≥64"),
            "R13.2": ("not_assessed", "#544", "AMD4.17–23"),
            "R13.4": ("satisfied", "复合赋值", "listSET_LIST_ITEM_VALUE"),
        }
        self.assertEqual(len(essential_evidence), 20)
        for guideline, (status, *evidence) in essential_evidence.items():
            with self.subTest(essential=guideline):
                record = by_id[guideline]
                self.assertEqual(record["status"], status)
                filename = {
                    **dict.fromkeys(("R11.1", "R11.2", "R11.3", "R11.8", "R11.9"),
                                    "pointer-conversions.md"),
                    "R12.3": "README.md",
                }.get(guideline, "expressions.md")
                self.assertEqual(record["source"]["file"],
                                 "docs/standards/types/language-constructs/" + filename)
                source = (self.root / record["source"]["file"]).read_text(encoding="utf-8")
                self.assertTrue(source.splitlines()[record["source"]["line"] - 1].startswith(
                    "| " + guideline + " |"))
                for phrase in evidence:
                    self.assertIn(phrase, record["conclusion"])
        pointer_text = (self.root / by_id["R11.1"]["source"]["file"]).read_text(encoding="utf-8")
        for evidence in (
            "44835837239", "888 个程序 TU", "452 份独立展开", "`patchedLines`", "AMD2.58",
            "`Det_ErrorHookType`", "`LPTHREAD_START_ROUTINE`", "`generated/src/Ecu_Execution.c:7:5`",
            "两个比较方向", "包括未求值分支", "`CanTp_Perform`", "TC1 聚合初始化例外",
            "Linux 228、Windows 224", "16 份原始 XML", "`Os_TimeClose` 一处空指针",
            "`MiniListItem_t` 和 `ListItem_t` 同为 `struct xLIST_ITEM`",
            "`Os_TargetTrace` 保留零终止位置", "`const void *` 与 `current` 比较",
            "`pxTaskOsPortStack` 返回的 `volatile StackType_t *`", "`kernel/tasks.c:8943`",
            "`passed=false`", "`completeCompliance=false`", "`blocked`",
        ):
            self.assertIn(evidence, pointer_text)
        expression_text = (self.root / by_id["R10.2"]["source"]["file"]).read_text(
            encoding="utf-8")
        for evidence in ("每条记录均回查", "去注释保留其中全部换行", "STLR／UTLR",
                         "TC2.46", "(type)(expression)"):
            self.assertIn(evidence, expression_text)
        preprocessing_evidence = {
            "R20.2": ("satisfied", "header-name", "663", "0017"),
            "R20.3": ("satisfied", "直接单一", "目标 TU", "间接 include"),
            "R20.4": ("satisfied", "AMD2.77", "GCC", "扩展"),
            "R20.5": ("not_assessed", "#536", "Advisory", "active"),
            "R20.6": ("satisfied", "eTaskGetState", "普通 if", "宏实参"),
            "R20.7": ("satisfied", "ALARMCALLBACK", "完全展开", "ErrorHook"),
            "R20.8": ("satisfied", "未求值", "intmax_t", "0 或 1"),
            "R20.9": ("satisfied", "defined(B)", "预定义", "-Wundef"),
            "R20.10": ("not_assessed", "#536", "ARTI_TRACE", "owned-source"),
            "R20.11": ("satisfied", "# parameter ##", "四个 OS", "Arti_Record"),
            "R20.12": ("satisfied", "每次均只作", "两数值参数", "普通替换"),
            "R20.13": ("satisfied", "未选分支", "warning", "首 token"),
            "R20.14": ("satisfied", "TC2.35", "endif 弹栈", "MemMap"),
        }
        self.assertEqual(len(preprocessing_evidence), 13)
        preprocessing_text = (self.root / by_id["R20.2"]["source"]["file"]).read_text(
            encoding="utf-8")
        self.assertIn("去注释保留其中全部换行", preprocessing_text)
        self.assertIn("每条记录均回查原文件对应指令", preprocessing_text)
        self.assertIn("1,264 个范围内内核指令位置", preprocessing_text)
        for guideline, (status, *evidence) in preprocessing_evidence.items():
            with self.subTest(preprocessing=guideline):
                record = by_id[guideline]
                self.assertEqual(record["status"], status)
                self.assertEqual(record["source"]["file"],
                                 "docs/standards/types/language-constructs/preprocessing-library.md")
                source = (self.root / record["source"]["file"]).read_text(encoding="utf-8")
                self.assertTrue(source.splitlines()[record["source"]["line"] - 1].startswith(
                    "| " + guideline + " |"))
                for phrase in evidence:
                    self.assertIn(phrase, record["conclusion"])

    def test_real_freertos_cases_keep_their_reviewed_local_closures(self):
        context = next(row for row in c_acceptance.contexts(ROOT)
                       if row["records"]["kind"] == "freertos-integration")
        self.assertEqual(context["source"], c_acceptance.ADOPTION)
        self.assertEqual(context["formalStatus"], "approved")
        cases = {(row["target"], row["caseId"]): row["inputIdentity"]
                 for row in context["cases"]}
        # Both hosted Linux samples have the same reviewed FreeRTOS input closure.
        reviewed = "0c78b4c39d178951f77ef5449b3f134b6c1d7821785ed3c42519137a0121cf7a"
        self.assertEqual(cases[TARGET, "standard-ecu"], reviewed)
        self.assertEqual(cases[TARGET, "user-application"], reviewed)

    def freertos_kernel(self, original, final, changes):
        name = "third_party/freertos/kernel.h"
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(original.encode())
        manifest = {"files": {"kernel.h": hashlib.sha256(original.encode()).hexdigest()}}
        for filename in ("source-manifest.json", "posix-source-manifest.json"):
            (path.parent / filename).write_text(json.dumps(manifest), encoding="utf-8")
        self.target["kernelPatches"] = []
        for index, change in enumerate(changes, 1):
            patch_name = f"runtime/os/patches/{index:04d}-selection.patch"
            patch_path = self.root / patch_name
            patch_path.parent.mkdir(parents=True, exist_ok=True)
            patch_path.write_bytes(change.encode())
            self.files[patch_name.removeprefix("runtime/")] = change.encode()
            self.target["kernelPatches"].append({"path": patch_name, "includes": ["kernel.h"]})
        self.summary["scope"]["patchedKernel"] = copy.deepcopy(self.target["kernelPatches"])
        self.files["kernel/kernel.h"] = final.encode()
        self.origins[name] = "kernel/kernel.h"
        self.target["kernelSha256"]["kernel.h"] = hashlib.sha256(final.encode()).hexdigest()
        owners = json.loads(self.files["meta/workbench-ownership.json"])["files"]
        owners = [row for row in owners if row["path"] != "kernel/kernel.h"]
        owners.append({
            "path": "kernel/kernel.h", "owner": "adopted", "producerId": "freertos",
            "sha256": hashlib.sha256(original.encode()).hexdigest(),
        })
        self.files["meta/workbench-ownership.json"] = json.dumps({"files": owners}).encode()

    def freertos_inputs(self, *, patched=False, status="approved"):
        self.owned_inputs()
        original = "void upstream(void) {}\n"
        addition = ("/* MR12 RULE 2.5 VIOLATION: retain this fixed selection interface. */\n"
                    "#define KEEP 1u\n")
        change = ("diff --git a/kernel.h b/kernel.h\n--- a/kernel.h\n+++ b/kernel.h\n"
                  "@@ -1 +1,3 @@\n " + original
                  + "".join("+" + line + "\n" for line in addition.splitlines()))
        self.freertos_kernel(original, original + addition, [change])
        adoption = self.root / c_acceptance.ADOPTION
        adoption.write_text(
            "## 当前集成义务与消费\nSynthetic integration evidence.\n"
            "| MISRA C:2012 Rule 2.5 | `kernel/kernel.h` `KEEP` | shape=`#define KEEP 1u` "
            "| 维护者 Synthetic contract choice |\n", encoding="utf-8")
        self.summary["diagnostics"] = [{"id": "misra-c2012-2.5",
            "programs": ["host-batch", "probe"],
            "adopted": not patched, "patched": patched,
            "locations": [{"file": "kernel/kernel.h", "line": 3 if patched else 1, "column": 0}]}]
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.bind_freertos(status=status)

    def bind_freertos(self, *, status="approved"):
        self.bind_groups()
        self.bind(self.context(group="freertos-integration", status=status,
            identity=c_acceptance.freertos_identity(self.summary, self.project, self.root)))

    def test_freertos_original_and_patch_use_current_evidence_and_preserve_raw(self):
        self.freertos_inputs()
        for patched in (False, True):
            with self.subTest(patched=patched):
                diagnostic = self.summary["diagnostics"][0]
                diagnostic.update(adopted=not patched, patched=patched)
                diagnostic["locations"][0]["line"] = 3 if patched else 1
                self.bind_freertos()
                before = copy.deepcopy(self.summary)
                occurrence = self.evaluate()["occurrences"][0]
                self.assertEqual(occurrence["assessment"], "accepted", occurrence)
                self.assertEqual(occurrence["reason"], "freertos_integration_verified")
                self.assertEqual(occurrence["contextId"], "frozen-freertos-integration")
                self.assertEqual(self.summary, before)

    def test_checker_retained_counts_named_freertos_patch_in_mixed_report(self):
        self.freertos_inputs(patched=True)
        table = self.root / "docs/standards/types/language-constructs/lexical.md"
        text = table.read_text(encoding="utf-8")
        row = next(line for line in text.splitlines() if line.startswith("| R2.5 |"))
        entities = [{"file": "kernel/kernel.h", "line": 3, "name": "KEEP",
                     "diagnostics": {"host-batch": [0], "probe": [0]}}]
        evidence = {"approval": "frozen-checker-obligations", "cases": {f"{TARGET}/{CASE}": entities}}
        table.write_text(text.replace(row, row.replace("| not_assessed |", "| retained |"))
                         + "\n" + c_standard.CHECKER_RETAINED_BEGIN + "\n"
                         + json.dumps({"rule": "R2.5", **evidence}) + "\n"
                         + c_standard.CHECKER_RETAINED_END + "\n", encoding="utf-8", newline="\n")
        diagnostic = self.summary["diagnostics"][0]
        diagnostic["sourceCategory"] = "mixed"
        diagnostic["locations"].insert(0, {"file": "kernel/kernel.h", "line": 1, "column": 0})

        for status in ("approved", "pending"):
            with self.subTest(status=status):
                self.bind_groups(groups=tuple(group for group in c_acceptance.GROUPS
                                              if group != "checker-obligations"))
                context = self.context(group="checker-obligations", status="approved")
                records = c_standard.checker_obligations(self.rules, self.root)["retained"]
                context["records"]["retainedSha256"] = c_acceptance._hash(records)
                self.bind(context)
                self.bind(self.context(group="freertos-integration", status=status,
                    identity=c_acceptance.freertos_identity(self.summary, self.project, self.root)))
                result = self.evaluate()
                self.assertEqual([entry["entity"] for entry in result["occurrences"]], [None, "KEEP"])
                self.assertEqual(result["checkerObligations"]["retainedRules"]["R2.5"]["entities"], entities)
                self.assertEqual(result["occurrences"][1]["assessment"],
                                 "accepted" if status == "approved" else "blocked")

    def test_freertos_fixture_bytes_survive_windows_text_newlines(self):
        write_text = Path.write_text

        def windows_write_text(path, data, encoding=None, errors=None, newline=None):
            return write_text(path, data, encoding=encoding, errors=errors,
                              newline="\r\n" if newline is None else newline)

        # Emulate Windows text-mode writes even when this test runs on Linux.
        text_probe = self.directory / "default-text.txt"
        with patch.object(Path, "write_text", windows_write_text):
            text_probe.write_text("default newline\n", encoding="utf-8")
            self.freertos_inputs(patched=True)
        self.assertEqual(text_probe.read_bytes(), b"default newline\r\n")
        original = self.root / "third_party/freertos/kernel.h"
        self.assertEqual(original.read_bytes(), b"void upstream(void) {}\n")
        patch_name = "os/patches/0001-selection.patch"
        self.assertEqual((self.root / "runtime" / patch_name).read_bytes(), self.files[patch_name])
        result = self.evaluate()
        self.assertNotEqual(result["status"], "error", result["objects"])
        self.assertEqual(result["occurrences"][0]["assessment"], "accepted")

    def test_freertos_pending_or_changed_reports_remain_blocked(self):
        self.freertos_inputs(status="pending")
        self.assertEqual(self.evaluate()["occurrences"][0]["reason"],
                         "freertos_integration_assessment_pending")
        self.bind_freertos()
        self.summary["diagnostics"][0]["id"] = "misra-c2012-1.3"
        self.assertEqual(self.evaluate()["occurrences"][0]["reason"],
                         "freertos_integration_context_unbound_or_stale")

    def test_freertos_patch_identity_and_missing_manifest_are_rejected(self):
        self.freertos_inputs()
        manifest = self.root / "third_party/freertos/source-manifest.json"
        saved = manifest.read_bytes()
        manifest.unlink()
        self.assertEqual(self.evaluate()["status"], "error")
        manifest.write_bytes(saved)
        path = self.root / "runtime/os/patches/0001-selection.patch"
        path.write_bytes(path.read_bytes() + b"\n")
        result = self.evaluate()
        self.assertEqual(result["status"], "error")
        self.assertIn("FreeRTOS patch identity differs", result["objects"][-1]["reason"])

    def test_freertos_patch_shape_and_unrecorded_location_are_rejected(self):
        self.freertos_inputs(patched=True)
        adoption = self.root / c_acceptance.ADOPTION
        adoption.write_text(adoption.read_text().replace("#define KEEP 1u", "#define KEEP 2u"))
        self.bind_freertos()
        self.assertEqual(self.evaluate()["occurrences"][0]["reason"], "freertos_record_invalid")
        self.summary["diagnostics"][0]["locations"][0]["line"] = 2
        self.bind_freertos()
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")

    def test_freertos_kernel_bytes_take_precedence_over_hunk_provenance(self):
        from ecu_tools import build

        self.freertos_inputs()
        original = build.require_kernel_patch_applied

        for corrupt in (False, True):
            def after_patch(path, before, *, corrupt=corrupt):
                original(path, before)
                if corrupt:
                    kernel = next(iter(before))
                    kernel.write_bytes(kernel.read_bytes() + b"\n")

            reason = "Kernel patch hunk provenance differs: kernel/kernel.h"
            with self.subTest(corrupt=corrupt), \
                    patch.object(build, "require_kernel_patch_applied", side_effect=after_patch), \
                    patch.object(c_check, "kernel_patched_lines", side_effect=ValueError(reason)):
                result = self.evaluate()
            self.assertEqual(result["status"], "error")
            self.assertEqual(result["objects"][-1]["reason"],
                             "Kernel identity mismatch: kernel/kernel.h" if corrupt else reason)

    def test_freertos_mixed_report_does_not_accept_project_location(self):
        self.freertos_inputs()
        self.summary["diagnostics"][0]["locations"].append(
            {"file": "main.c", "line": 1, "column": 0})
        self.bind_freertos()
        rows = self.evaluate()["occurrences"]
        self.assertEqual(rows[0]["assessment"], "accepted")
        self.assertEqual(rows[1]["assessment"], "blocked")

    def test_freertos_replay_preserves_patch_responsibility_after_reversion(self):
        self.freertos_inputs()
        original = "void upstream(void) {}\n"
        changed = "void upstream(void) { (void)0; }\n"
        patches = []
        for index, (before, after) in enumerate(((original, changed), (changed, original))):
            name = f"runtime/os/patches/000{index + 2}-reversion.patch"
            change = ("diff --git a/kernel.h b/kernel.h\n--- a/kernel.h\n+++ b/kernel.h\n"
                      "@@ -1 +1 @@\n-" + before + "+" + after)
            (self.root / name).write_bytes(change.encode())
            self.files[name.removeprefix("runtime/")] = change.encode()
            patches.append({"path": name, "includes": ["kernel.h"]})
        self.target["kernelPatches"] = patches
        self.target["kernelSha256"]["kernel.h"] = hashlib.sha256(original.encode()).hexdigest()
        self.files["kernel/kernel.h"] = original.encode()
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.bind_freertos()
        occurrence = self.evaluate()["occurrences"][0]
        self.assertEqual(occurrence["assessment"], "blocked", occurrence)
        self.assertNotEqual(occurrence["status"], "freertos_record_matched")

    def assert_required_patch_lines_blocked(self, original, final, changes, lines):
        self.freertos_inputs()
        self.freertos_kernel(original, final, changes)
        locations = [{"file": "kernel/kernel.h", "line": line, "column": 0} for line in lines]
        self.summary["diagnostics"] = [{"id": "misra-c2012-20.7",
            "programs": ["host-batch", "probe"], "patched": True, "adopted": False,
            "sourceCategory": "project-patch", "locations": locations}]
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.bind_freertos()
        result = self.evaluate()
        self.assertNotEqual(result["status"], "error", result["objects"])
        self.assertEqual([row["location"] for row in result["occurrences"]], locations)
        self.assertEqual([row["assessment"] for row in result["occurrences"]],
                         ["blocked"] * len(locations))
        metadata = json.loads((self.project / "meta/integration.json").read_text())
        _, patched = c_acceptance._freertos_sources(self.project, metadata, self.root)
        self.assertEqual(patched["kernel/kernel.h"], lines)

    def test_freertos_duplicate_added_after_original_stays_project_owned(self):
        macro = "#define SCALE(x) x * 2u\n"
        change = "--- a/kernel.h\n+++ b/kernel.h\n@@ -1 +1,2 @@\n " + macro + "+" + macro
        self.assert_required_patch_lines_blocked(macro, macro * 2, [change], [2])

    def test_freertos_deleted_line_readded_elsewhere_stays_project_owned(self):
        macro = "#define SCALE(x) x * 2u\n"
        other = "#define OTHER 0u\n"
        change = ("--- a/kernel.h\n+++ b/kernel.h\n@@ -1,2 +1,2 @@\n-" + macro
                  + " " + other + "+" + macro)
        self.assert_required_patch_lines_blocked(macro + other, other + macro, [change], [2])

    def test_freertos_duplicate_restored_text_keeps_both_project_identities(self):
        macro = "#define SCALE(x) x * 2u\n"
        corrected = "#define SCALE(x) ((x) * 2u)\n"
        first = ("--- a/kernel.h\n+++ b/kernel.h\n@@ -1 +1,2 @@\n-" + macro
                 + "+" + corrected + "+" + macro)
        second = ("--- a/kernel.h\n+++ b/kernel.h\n@@ -1,2 +1,2 @@\n-" + corrected
                  + "+" + macro + " " + macro)
        self.assert_required_patch_lines_blocked(macro, macro * 2, [first, second], [1, 2])

    def test_freertos_patch_cannot_consume_a_new_required_retention(self):
        self.freertos_inputs(patched=True)
        adoption = self.root / c_acceptance.ADOPTION
        adoption.write_text(adoption.read_text().replace("Rule 2.5", "Rule 10.3"))
        for name in ("kernel/kernel.h", "os/patches/0001-selection.patch"):
            self.files[name] = self.files[name].replace(b"RULE 2.5", b"RULE 10.3")
        (self.root / "runtime/os/patches/0001-selection.patch").write_bytes(
            self.files["os/patches/0001-selection.patch"])
        self.target["kernelSha256"]["kernel.h"] = hashlib.sha256(
            self.files["kernel/kernel.h"]).hexdigest()
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.summary["diagnostics"][0]["id"] = "misra-c2012-10.3"
        self.bind_freertos()
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")

    def test_freertos_zero_reports_still_requires_integration_evidence(self):
        self.freertos_inputs()
        self.summary["scope"].pop("adoptedSources", None)
        self.summary["diagnostics"] = []
        self.bind_groups()
        result = self.evaluate()
        self.assertIn({"kind": "context", "id": "freertos-integration",
                       "reason": "freertos_integration_context_unbound_or_stale"},
                      result["objects"])

    def test_freertos_zero_reports_rejects_missing_interaction_record(self):
        self.freertos_inputs()
        self.summary["diagnostics"] = []
        adoption = self.root / c_acceptance.ADOPTION
        adoption.write_text(adoption.read_text().replace("## 当前集成义务与消费", ""))
        self.bind_freertos()
        result = self.evaluate()
        self.assertIn({"kind": "context", "id": "freertos-integration",
                       "reason": "freertos_integration_evidence_missing"}, result["objects"])

    def test_freertos_configuration_change_invalidates_integration_evidence(self):
        self.freertos_inputs()
        self.target["compilerFlags"] = ["-DCHANGED_CONFIGURATION=1"]
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        occurrence = self.evaluate()["occurrences"][0]
        self.assertEqual(occurrence["reason"], "freertos_integration_context_unbound_or_stale")

    def test_freertos_report_order_does_not_change_integration_identity(self):
        self.freertos_inputs()
        diagnostic = copy.deepcopy(self.summary["diagnostics"][0])
        diagnostic["id"] = "misra-c2012-8.7"
        self.summary["diagnostics"].append(diagnostic)
        before = c_acceptance.freertos_identity(self.summary, self.project, self.root)
        self.summary["diagnostics"].reverse()
        self.assertEqual(c_acceptance.freertos_identity(self.summary, self.project, self.root),
                         before)

    def owned_inputs(self, *, host_address=False):
        self.synthetic_complete_inputs()
        shutil.copytree(ROOT / "runtime", self.root / "runtime", dirs_exist_ok=True)
        shutil.copytree(ROOT / "docs/standards", self.root / "docs/standards", dirs_exist_ok=True)
        # This owned-source fixture has no SDK dependency/macro inventory.
        # SDK integration has its own complete contract fixture above.
        (self.root / c_acceptance.SDK).unlink()
        # Real standards supply the checker records; keep their outstanding
        # obligations instead of combining them with synthetic satisfied rows.
        self.supplementary_path.unlink()
        self.obligation_path.unlink()
        application = self.root / c_standard.RETAINED_APPLICATION
        application.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / c_standard.RETAINED_APPLICATION, application)
        for name in c_standard.MANUAL_ASSESSMENT_SOURCES:
            path = self.root / name
            text = path.read_text(encoding="utf-8").replace("| retained |", "| satisfied |")
            path.write_text(text, encoding="utf-8")
        name = ("runtime/os/src/host/linux/Os_HostLinux.c" if host_address
                else "runtime/os/include/Os.h")
        delivered = name.removeprefix("runtime/")
        self.files[delivered] = (self.root / name).read_bytes()
        self.origins[name] = delivered
        self.plan["runtimeSources"][name] = c_acceptance.digest(self.root / name)
        self.files["meta/workbench-ownership.json"] = json.dumps({"files": [{
            "path": delivered, "sha256": self.plan["runtimeSources"][name],
            "owner": "runtime", "producerId": "runtime",
        }]}).encode()
        source = self.files[delivered].decode()
        expression = ("*low = (uintptr_t)thread->mapping;" if host_address
                      else "#define OS_TASK_ENTRY(identifier)")
        offset = source.index(expression)
        self.summary["diagnostics"] = [{"id": "misra-c2012-" + ("11.4" if host_address else "20.10"),
            "programs": ["host-batch", "probe"],
            "locations": [{"file": delivered, "line": source.count("\n", 0, offset) + 1,
                           "column": offset - source.rfind("\n", 0, offset)}]}]
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.bind_groups(statuses={"checker-limitations": "pending"})

    def test_generated_mapped_configuration_requires_exact_record_and_provenance(self):
        self.owned_inputs()
        name = "generated/src/Ecu_RuntimeConfig.c"
        source = (
            b"/* MR12 RULE 8.9 VIOLATION: configuration retains its mapped section. */\n"
            b"static const Can_ConfigType ecu_can_driver "
            b"RTE_Can_CONFIG_DATA_PREBUILD_UNSPECIFIED = {NULL_PTR};\n"
            b"/* MR12 RULE 8.9 VIOLATION: an unreviewed configuration. */\n"
            b"static const Can_ConfigType another_driver "
            b"RTE_Can_CONFIG_DATA_PREBUILD_UNSPECIFIED = {NULL_PTR};\n"
        )
        self.files[name] = source
        owners = json.loads(self.files["meta/workbench-ownership.json"])
        owners["files"].append({
            "path": name, "sha256": hashlib.sha256(source).hexdigest(),
            "owner": "configuration", "producerId": "autosar-workbench-config",
        })
        self.summary["diagnostics"] = [{
            "id": "misra-c2012-8.9", "programs": ["host-batch", "probe"],
            "locations": [{"file": name, "line": line, "column": 1}],
        } for line in (2, 4)]

        def evaluate_source(data, producer="autosar-workbench-config", valid_digest=True):
            self.files[name] = data
            row = owners["files"][-1]
            row["producerId"] = producer
            row["sha256"] = hashlib.sha256(data).hexdigest() if valid_digest else "0" * 64
            self.files["meta/workbench-ownership.json"] = json.dumps(owners).encode()
            self.seal()
            self.summary["sourceSealSha256"] = c_acceptance.digest(
                self.project / "meta/files.sha256")
            self.bind_groups()
            self.bind(self.context(group="owned-source", status="approved"))
            return self.evaluate()

        result = evaluate_source(source)
        self.assertEqual(result["occurrences"][0]["assessment"], "accepted")
        self.assertEqual(result["occurrences"][0]["reason"], "owned_source_approved")
        self.assertEqual(result["occurrences"][1]["assessment"], "blocked")
        self.assertEqual(result["occurrences"][0]["location"]["file"], name)
        self.assertEqual(result["occurrences"][0]["location"]["line"], 2)
        for label, data, producer, valid_digest in (
            ("marker", source.replace(b"MR12 RULE 8.9 VIOLATION", b"mapping", 1),
             "autosar-workbench-config", True),
            ("shape", source.replace(b"const Can_ConfigType", b"Can_ConfigType", 1),
             "autosar-workbench-config", True),
            ("entity", source.replace(b"ecu_can_driver", b"unreviewed_driver", 1),
             "autosar-workbench-config", True),
            ("producer", source, "unknown-producer", True),
            ("digest", source, "autosar-workbench-config", False),
        ):
            with self.subTest(generated=label):
                result = evaluate_source(data, producer, valid_digest)
                self.assertEqual(result["occurrences"][0]["assessment"], "blocked")
        self.assertEqual(evaluate_source(source)["occurrences"][0]["assessment"], "accepted")

    def test_owned_host_address_is_reported_outside_current_acceptance(self):
        self.owned_inputs(host_address=True)
        context = self.context(group="owned-source", status="approved")
        self.bind(context)
        raw = copy.deepcopy(self.summary)
        result = self.evaluate()
        self.assertEqual(result["status"], "blocked", result["objects"])
        occurrence = result["occurrences"][0]
        self.assertEqual(occurrence["assessment"], "out_of_scope")
        self.assertEqual(occurrence["reason"], "host-platform")
        self.assertFalse(any(row["kind"] == "diagnostic" for row in result["objects"]))
        self.assertEqual(occurrence["programs"], ["host-batch", "probe"])
        checker_rows = c_standard.supplementary_assessment(
            self.rules, self.summary["coverage"]["knownCheckerLimitations"], self.root,
        )["records"]
        self.assertEqual(len(checker_rows), 11)
        self.assertEqual({row["source"]["file"] for row in checker_rows},
                         {"docs/standards/types.md"})
        self.assertEqual({row["id"] for row in checker_rows if row["status"] == "not_assessed"},
                         set())
        self.assertEqual({row["id"] for row in checker_rows if row["status"] == "retained"},
                         {"R5.5", "R5.7", "R10.1", "R20.1"})
        self.assertEqual(raw, self.summary)
        self.summary["projectAcceptance"] = result
        with self.assertRaisesRegex(ValueError, "formal_assessment_pending"):
            c_acceptance.require_accepted([(self.summary, self.project)], [(TARGET, CASE)],
                                         {"prepare": "success", "analysis": "success"},
                                         root=self.root)

    def test_host_record_drift_does_not_block_a_target_disposition(self):
        self.owned_inputs()
        self.bind(self.context(group="owned-source", status="approved"))
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "accepted")
        path = self.root / "runtime/os/src/host/linux/Os_HostLinux.c"
        text, count = re.subn(r"/\* MR12 RULE 11\.4 VIOLATION:.*?\*/", "", path.read_text(),
                              count=1, flags=re.DOTALL)
        self.assertEqual(count, 1)
        path.write_text(text)
        self.assertTrue(c_standard.deviation_findings(self.root))
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "accepted")

    def test_owned_record_retains_formal_and_stale_context_blockers(self):
        self.owned_inputs()
        self.bind(self.context(group="owned-source", status="pending"))
        occurrence = self.evaluate()["occurrences"][0]
        self.assertEqual(occurrence["reason"], "formal_deviation_pending")
        self.assertEqual(occurrence["status"], "owned_record_matched")
        self.assertEqual(occurrence["assessment"], "blocked")

    def test_owned_source_and_exact_position_are_required(self):
        self.owned_inputs()
        self.bind(self.context(group="owned-source", status="approved"))
        self.summary["diagnostics"][0]["locations"][0]["line"] += 1
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")
        self.summary["diagnostics"][0]["locations"][0]["line"] -= 1
        name = "runtime/os/include/Os.h"
        path = self.root / name
        path.write_bytes(path.read_bytes() + b"/* changed producer */\n")
        self.bind_groups()
        self.bind(self.context(group="owned-source", status="approved"))
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")

    def test_owned_record_document_is_part_of_current_evidence(self):
        self.owned_inputs()
        self.bind(self.context(group="owned-source", status="approved"))
        path = self.root / "docs/standards/bsw-general/published-information.md"
        path.write_text(path.read_text(encoding="utf-8") + "\nChanged category evidence.\n",
                        encoding="utf-8")
        self.assertEqual(self.evaluate()["occurrences"][0]["reason"],
                         "owned_source_context_unbound_or_stale")

    def test_owned_record_does_not_override_sdk_source(self):
        self.owned_inputs()
        self.summary["scope"]["sdkHeaders"] = [{
            "path": self.summary["diagnostics"][0]["locations"][0]["file"],
            "category": "sdk", "key": "synthetic-header-identity",
        }]
        self.bind(self.context(group="owned-source", status="approved"))
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")

    def select_owned(self, source, rule, expression, *, programs=None, delivered=None):
        delivered = delivered or source.removeprefix("runtime/")
        data = (self.root / source).read_bytes()
        self.files[delivered] = data
        self.origins[source] = delivered
        self.files["meta/workbench-ownership.json"] = json.dumps({"files": [{
            "path": delivered, "sha256": hashlib.sha256(data).hexdigest(),
            "owner": "runtime", "producerId": "runtime",
        }]}).encode()
        text = data.decode()
        offset = text.index(expression)
        self.summary["diagnostics"] = [{"id": "misra-c2012-" + rule,
            "programs": programs or ["host-batch", "probe"], "locations": [{
                "file": delivered, "line": text.count("\n", 0, offset) + 1,
                "column": offset - text.rfind("\n", 0, offset),
            }]}]
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.bind_groups()
        self.bind(self.context(group="owned-source", status="approved"))

    def test_owned_exact_cohort_shape_and_program_scope(self):
        self.owned_inputs()
        source = "runtime/os/include/Os.h"
        self.select_owned(source, "20.10", "#define OS_TASK_ENTRY(identifier)")
        occurrence = self.evaluate()["occurrences"][0]
        self.assertEqual(occurrence["assessment"], "accepted")
        self.assertEqual(occurrence["entity"], "OS_TASK_ENTRY")
        original = (self.root / source).read_bytes()
        (self.root / source).write_bytes(
            original.replace(b"Os_TaskEntry_##identifier", b"Other_##identifier"))
        self.select_owned(source, "20.10", "#define OS_TASK_ENTRY(identifier)")
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")
        (self.root / source).write_bytes(original)
        self.select_owned("runtime/ecu/src/Ecu_HostBatch.c", "8.7", "StatusType Ecu_HostBatchParse",
                          programs=["probe"])
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "accepted")
        self.select_owned("runtime/ecu/src/Ecu_HostBatch.c", "8.7", "StatusType Ecu_HostBatchParse",
                          programs=["host-batch"])
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")

    def test_owned_required_risk_record_keeps_formal_obligation(self):
        self.owned_inputs()
        self.select_owned("runtime/os/src/Os_Error.c", "18.6", "context->parameters = os_error_parameters;")
        occurrence = self.evaluate()["occurrences"][0]
        self.assertEqual(occurrence["status"], "owned_record_matched")
        self.assertEqual(occurrence["entity"], "Os_ErrorContextSave")
        self.assertEqual(occurrence["reason"], "formal_deviation_pending")

    def test_owned_required_diagnostic_requires_both_bound_approvals(self):
        self.owned_inputs()
        self.select_owned("runtime/os/src/Os_Error.c", "18.6", "context->parameters = os_error_parameters;")
        location = self.summary["diagnostics"][0]["locations"][0]
        entry = {"file": location["file"], "line": location["line"], "name": "Os_ErrorContextSave",
                 "diagnostics": {program: [location["column"]] for program in ("host-batch", "probe")}}
        evidence = {"approval": "frozen-checker-obligations", "cases": {f"{TARGET}/{CASE}": [entry]}}
        path = self.root / "docs/standards/types/language-constructs/control-flow.md"
        text = path.read_text(encoding="utf-8")
        row = next(line for line in text.splitlines() if line.startswith("| R18.6 |"))
        path.write_text(text.replace(row, row.replace("| not_assessed |", "| retained |"))
                        + "\n" + c_standard.CHECKER_RETAINED_BEGIN + "\n"
                        + json.dumps({"rule": "R18.6", **evidence}) + "\n"
                        + c_standard.CHECKER_RETAINED_END + "\n", encoding="utf-8", newline="\n")

        for owned, formal in (("approved", "approved"), ("pending", "approved"), ("approved", "pending")):
            with self.subTest(owned=owned, formal=formal):
                self.bind_groups(groups=tuple(group for group in c_acceptance.GROUPS
                                              if group != "checker-obligations"))
                self.bind(self.context(group="owned-source", status=owned))
                context = self.context(group="checker-obligations", status=formal)
                records = c_standard.checker_obligations(self.rules, self.root)["retained"]
                context["records"]["retainedSha256"] = c_acceptance._hash(records)
                self.bind(context)
                result = self.evaluate()
                occurrence = result["occurrences"][0]
                if owned == formal == "approved":
                    self.assertEqual(occurrence["assessment"], "accepted")
                    self.assertEqual(occurrence["formalContextId"], context["id"])
                    self.assertFalse(any(item["kind"] == "diagnostic" for item in result["objects"]))
                else:
                    self.assertEqual(occurrence["reason"], "formal_deviation_pending")
                    self.assertNotIn("formalContextId", occurrence)

    def test_owned_group_cannot_approve_a_generated_retention_record(self):
        self.owned_inputs()
        self.select_owned("runtime/os/src/Os_Arti.c", "11.4", "const uint64 native_address",
                          delivered="generated/src/Os_Arti.c")
        self.bind_groups(statuses={"generated-retention": "pending"})
        self.bind(self.context(group="owned-source", status="approved"))
        occurrence = self.evaluate()["occurrences"][0]
        self.assertEqual(occurrence["assessment"], "blocked")
        self.assertEqual(occurrence["status"], "record_matched")
        self.assertEqual(occurrence["reason"], "formal_deviation_pending")

    def test_det_r82_false_positive_requires_the_current_named_callback_type(self):
        self.owned_inputs()
        self.select_owned("runtime/bsw/src/Det.c", "8.2", "static DET_CODE boolean Det_ValidHooks")
        report = self.summary["diagnostics"][0]
        report["locations"][0]["column"] = 39
        observed_message = "misra violation (use --rule-texts=<file> to get proper output)"
        report.update(message=observed_message, severity="style")
        self.summary["scope"]["translationUnits"].append("bsw/src/Det.c")
        for program in self.summary["programs"]:
            program["translationUnits"].append("bsw/src/Det.c")
        original = "runtime/bsw/include/Det.h"
        delivered = original.removeprefix("runtime/")
        header = (self.root / original).read_bytes()
        self.origins[original] = delivered
        owners = json.loads(self.files["meta/workbench-ownership.json"])
        owner = {"path": delivered, "owner": "runtime", "producerId": "runtime"}
        owners["files"].append(owner)

        start = header.index(b"typedef Std_ReturnType (*Det_ErrorHookType)")
        end = header.index(b";", start) + 1
        named = header[start:end]
        unnamed = named.replace(b"uint8 ErrorId", b"uint8")
        disabled = b"#if 0\n" + named + b"\n#endif\n" + unnamed
        for shape, line, message, status in (
            (named, 16, observed_message, "owned_false_positive"),
            (unnamed, 16, observed_message, "unmatched"),
            (disabled, 16, observed_message, "unmatched"),
            (named, 15, observed_message, "unmatched"),
            (named, 16, "different diagnostic", "unmatched"),
        ):
            with self.subTest(shape=shape, line=line, message=message):
                body = header[:start] + shape + header[end:]
                report["locations"][0]["line"] = line
                report["message"] = message
                (self.root / original).write_bytes(body)
                self.files[delivered] = body
                owner["sha256"] = c_acceptance.digest(self.root / original)
                self.files["meta/workbench-ownership.json"] = json.dumps(owners).encode()
                self.seal()
                self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
                self.bind_groups()
                self.bind(self.context(group="owned-source", status="approved"))
                raw = copy.deepcopy(self.summary)
                occurrence = self.evaluate()["occurrences"][0]
                self.assertEqual(occurrence["status"], status)
                self.assertEqual(occurrence["assessment"],
                                 "accepted" if status == "owned_false_positive" else "blocked")
                self.assertEqual(self.summary, raw)

    def test_r24_false_positive_requires_the_reviewed_anonymous_enum_and_header_consumer(self):
        self.owned_inputs()
        shared, host_entry = self.summary["programs"][0]["translationUnits"]
        for header in ("LSduR", "PduR"):
            source = f"runtime/bsw/include/{header}.h"
            delivered = source.removeprefix("runtime/")
            path = self.root / source
            original = path.read_bytes()
            for tag, column, consumer, expected in (
                (b"", 14, shared, "owned_false_positive"),
                (b"R24Unused ", 14, shared, "unmatched"),
                (b"", 13, shared, "unmatched"),
                (b"", 14, host_entry, "unmatched"),
                (b"", 14, None, "unmatched"),
            ):
                with self.subTest(header=header, tag=tag, column=column, consumer=consumer):
                    path.write_bytes(original.replace(b"typedef enum {", b"typedef enum " + tag + b"{", 1))
                    self.select_owned(source, "2.4", "typedef enum")
                    report = self.summary["diagnostics"][0]
                    report["locations"][0]["column"] = column
                    report.update(severity="style",
                                  message="misra violation (use --rule-texts=<file> to get proper output)")
                    self.summary["scope"]["projectTranslationUnits"] = (
                        {consumer: [consumer, delivered]} if consumer else {}
                    )
                    occurrence = c_acceptance._owned_positions(
                        self.summary, self.project, {"originalBswSources": self.origins}, self.root,
                    ).get((0, 0))
                    self.assertEqual("owned_false_positive" if occurrence and occurrence["falsePositive"]
                                     else "unmatched", expected)
            path.write_bytes(original)

    def test_r89_resource_owner_false_positive_requires_the_file_scope_reference(self):
        self.owned_inputs()
        source = "runtime/os/src/Os_Backend.c"
        delivered = source.removeprefix("runtime/")
        path = self.root / source
        original = path.read_bytes()
        record = self.root / "docs/standards/types/storage.md"
        record_text = record.read_text(encoding="utf-8")
        self.summary["scope"]["translationUnits"].append(delivered)
        for program in self.summary["programs"]:
            program["translationUnits"].append(delivered)

        for body, heading, column, expected in (
            (original, "## R8.9 资源所有者数组误报", 5, "owned_false_positive"),
            (original.replace(b"    resource_owner;", b"    NULL;"),
             "## R8.9 资源所有者数组误报", 5, "unmatched"),
            (original, "## Historical report", 5, "unmatched"),
            (original, "## R8.9 资源所有者数组误报", 6, "unmatched"),
        ):
            with self.subTest(heading=heading, column=column, unchanged=body == original):
                path.write_bytes(body)
                record.write_text(record_text.replace("## R8.9 资源所有者数组误报", heading),
                                  encoding="utf-8")
                self.select_owned(source, "8.9", "resource_owner[OS_MAX_RESOURCES]")
                report = self.summary["diagnostics"][0]
                report["locations"][0]["column"] = column
                report.update(severity="style",
                              message="misra violation (use --rule-texts=<file> to get proper output)")
                self.bind_groups()
                self.bind(self.context(group="owned-source", status="approved"))
                raw = copy.deepcopy(self.summary)
                result = self.evaluate()
                self.assertNotEqual(result["status"], "error", result["objects"])
                occurrence = result["occurrences"][0]
                self.assertEqual(occurrence["status"], expected)
                self.assertEqual(occurrence["assessment"],
                                 "accepted" if expected == "owned_false_positive" else "blocked")
                self.assertEqual(self.summary, raw)

    def test_r82_formal_approval_binds_reports_and_rejects_invalid_shape(self):
        self.owned_inputs()
        path = "generated/include/Rte_EchoApplication.h"
        declaration = ("EchoApplication_CODE Std_ReturnType "
                       "EchoApplication_ReadData(Dcm_DataElement_ApplicationValueType);")
        prefix = ("/* MR12 RULE 2.5 VIOLATION: publish the fixed instance handle. */\n"
                  "#define Rte_Inst_EchoApplication (&Rte_Instance_EchoApplication)\n"
                  + "\n" * 83 + "/* MR12 RULE 8.2 VIOLATION: fixed RTE role. */\n")
        self.summary["diagnostics"] = [
            {"id": "misra-c2012-8.2", "message": "original report",
             "locations": [{"file": path, "line": 87, "column": column}],
             "programs": ["host-batch", "probe"]} for column in (61, 62)]
        records = c_standard.checker_obligations(self.rules, self.root)["retained"]

        def bind(declaration_text, formal=None):
            source = (prefix + declaration_text + "\n").encode()
            self.files[path] = source
            self.files["meta/workbench-ownership.json"] = json.dumps({"files": [
                {"path": path, "sha256": hashlib.sha256(source).hexdigest(),
                 "owner": "generated", "producerId": "autosar-generator"},
            ]}).encode()
            self.seal()
            self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
            self.bind_groups(groups=tuple(group for group in c_acceptance.GROUPS
                                          if group != "checker-obligations"))
            self.bind(self.context(group="owned-source", status="approved"))
            if formal is None:
                formal = self.context(group="checker-obligations", status="approved")
                formal["id"] = records["R8.2"]["approval"]
                formal["records"]["retainedSha256"] = c_acceptance._hash(records)
            self.bind(formal)
            return formal

        formal = bind(declaration)
        result = self.evaluate()
        self.assertTrue(all(row.get("formalContextId") == formal["id"] for row in result["occurrences"]),
                        result["occurrences"])
        self.summary["diagnostics"][0]["message"] = "changed report"
        bind(declaration, formal)
        result = self.evaluate()
        self.assertNotIn("R8.2", result["checkerObligations"]["retainedRules"])
        self.assertTrue(all(row["reason"] == "formal_deviation_pending" for row in result["occurrences"]))
        bind(declaration.replace("Type);", "Type data);"))
        result = self.evaluate()
        self.assertNotIn("R8.2", result["checkerObligations"]["retainedRules"])
        self.assertTrue(all(row["reason"] == "owned_source_record_invalid" for row in result["occurrences"]))

    def test_owned_position_cannot_overflow_into_a_record_on_the_next_line(self):
        self.owned_inputs()
        source = "runtime/os/include/Os.h"
        self.select_owned(source, "20.10", "#define OS_TASK_ENTRY(identifier)")
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "accepted")
        location = self.summary["diagnostics"][0]["locations"][0]
        lines = (self.root / source).read_text(encoding="utf-8").splitlines(keepends=True)
        location["line"] -= 1
        location["column"] += len(lines[location["line"] - 1])
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")

    def test_owned_both_scope_does_not_authorize_a_new_program(self):
        self.owned_inputs()
        self.summary["scope"]["entries"]["other"] = self.summary["scope"]["entries"].pop("probe")
        self.summary["programs"][1]["name"] = "other"
        self.target["entries"] = self.summary["scope"]["entries"]
        self.select_owned("runtime/os/include/Os.h", "20.10", "#define OS_TASK_ENTRY(identifier)",
                          programs=["other"])
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")

    def test_owned_all_scope_does_not_authorize_a_new_profile(self):
        self.owned_inputs()
        self.select_owned("runtime/os/include/Os.h", "20.10", "#define OS_TASK_ENTRY(identifier)")
        self.bind_groups(cases={group: "unreviewed-profile" for group in c_acceptance.GROUPS})
        self.bind(self.context(group="owned-source", status="approved", case="unreviewed-profile"))
        occurrence = self.evaluate()["occurrences"][0]
        self.assertEqual(occurrence["assessment"], "blocked")
        self.assertEqual(occurrence["reason"], "owned_source_case_outside_record")

    def test_owned_memmap_consumption_rejects_unrelated_undef(self):
        self.owned_inputs()
        source = "runtime/bsw/include/Can_MemMap.h"
        self.select_owned(source, "20.5", "#undef CAN_STOP_SEC_CODE")
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "accepted")
        path = self.root / source
        path.write_bytes(path.read_bytes().replace(
            b"#undef CAN_STOP_SEC_CODE", b"#undef UNRELATED"))
        self.select_owned(source, "20.5", "#undef UNRELATED")
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")

    def test_generated_memmap_cleanup_requires_its_paired_start_definition(self):
        self.owned_inputs()
        name = "generated/include/Test_MemMap.h"
        source = (
            "#if defined(TEST_START_SEC_CODE)\n"
            "#define TEST_CODE __attribute__((section(\".test\")))\n"
            "#undef TEST_START_SEC_CODE\n"
            "#elif defined(TEST_STOP_SEC_CODE)\n"
            "#undef TEST_CODE\n"
            "#undef TEST_STOP_SEC_CODE\n"
            "#endif\n"
        )
        def evaluate(text, line=5):
            data = text.encode("utf-8")
            self.files[name] = data
            self.files["meta/workbench-ownership.json"] = json.dumps({"files": [{
                "path": name, "sha256": hashlib.sha256(data).hexdigest(),
                "owner": "generated", "producerId": "autosar-generator",
            }]}).encode()
            self.summary["diagnostics"] = [{
                "id": "misra-c2012-20.5", "programs": ["host-batch", "probe"],
                "locations": [{"file": name, "line": line, "column": 0}],
            }]
            self.seal()
            self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
            self.bind_groups()
            self.bind(self.context(group="owned-source", status="approved"))
            return self.evaluate()["occurrences"][0]

        occurrence = evaluate(source)
        self.assertEqual(occurrence["assessment"], "accepted")
        self.assertEqual(occurrence["entity"], "#undef TEST_CODE")
        for old, replacement in (
            ("#define TEST_CODE", "#define UNRELATED"),
            ("#undef TEST_START_SEC_CODE", "#undef OTHER_START_SEC_CODE"),
            ("#undef TEST_STOP_SEC_CODE", "#undef OTHER_STOP_SEC_CODE"),
            ("#undef TEST_CODE", "#undef UNRELATED"),
        ):
            with self.subTest(replacement=replacement):
                self.assertEqual(evaluate(source.replace(old, replacement))["reason"], "no_record")
        with self.subTest(cleanup_branch="START"):
            early_cleanup = source.replace(
                "#elif defined(TEST_STOP_SEC_CODE)\n#undef TEST_CODE\n",
                "#undef TEST_CODE\n#elif defined(TEST_STOP_SEC_CODE)\n",
            )
            self.assertEqual(evaluate(early_cleanup, line=4)["reason"], "no_record")

    def test_owned_memmap_requires_the_complete_protocol(self):
        self.owned_inputs()
        source = "runtime/bsw/src/Can.c"
        self.select_owned(source, "20.1", '#include "Can_MemMap.h"')
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "accepted")
        path = self.root / source
        path.write_bytes(path.read_bytes().replace(b"CAN_STOP_SEC_CODE", b"CAN_STOP_SEC_OTHER"))
        self.select_owned(source, "20.1", '#include "Can_MemMap.h"')
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")

    def test_owned_c90_ruling_uses_the_effective_language(self):
        self.owned_inputs()
        source = "runtime/bsw/src/Can.c"
        self.select_owned(source, "17.3", "Can_InternalRxIndication(")
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "accepted")
        self.summary["scope"]["compilerFlags"].append("-std=c90")
        self.select_owned(source, "17.3", "Can_InternalRxIndication(")
        self.assertEqual(self.evaluate()["occurrences"][0]["assessment"], "blocked")

    def test_identity_binds_configuration_producer_sdk_and_program_closure(self):
        before = self.identity()
        for key in ("semanticIdentity", "programs", "scope"):
            with self.subTest(key=key):
                saved = copy.deepcopy(self.summary[key])
                if key == "semanticIdentity":
                    self.summary[key]["sdk"] = "b" * 64
                elif key == "programs":
                    self.summary[key][0]["translationUnits"].append("other.c")
                else:
                    self.summary[key]["compilerFlags"].append("-DNDEBUG")
                self.assertNotEqual(before, self.identity())
                self.summary[key] = saved
        self.plan["configuration"] = {"PduLengthType": "UINT8"}
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.assertNotEqual(before, self.identity())
        configured = self.identity()
        (self.root / "runtime/producer.c").write_bytes(b"different producer\n")
        self.assertNotEqual(configured, self.identity())
        self.assertIn("producer_provenance_unverified", [row["reason"] for row in self.evaluate()["objects"]])

    def test_context_does_not_self_reference_or_approve_project_metadata(self):
        before = self.identity()
        self.bind(self.context())
        self.assertEqual(before, self.identity())
        result = self.evaluate()
        self.assertEqual((result["caseId"], result["status"]), (CASE, "blocked"))
        self.assertIn("formal_deviation_pending", [row["reason"] for row in result["objects"]])
        self.assertEqual(sum(row["reason"] == "checker-limitation_not_assessed" for row in result["objects"]), 11)
        self.assertTrue(any(row["kind"] == "manual" and row["id"] == "D4.10"
                            and row["reason"] == "input_context_unbound_or_stale" for row in result["objects"]))
        self.assertEqual(len(self.summary["coverage"]["rules"]), 221)
        self.assertEqual(self.summary["coverage"]["manualAssessment"]["checkerUncovered"]["total"], 66)

    def test_retention_records_are_byte_bound_without_binding_self_reference(self):
        context = self.context()
        path = self.root / c_retention.RECORD_DIRECTORY / "README.md"
        before = self.identity()
        with path.open("a", encoding="utf-8", newline="\n") as destination:
            destination.write(c_acceptance.BEGIN + "\n" + json.dumps(context) + "\n" + c_acceptance.END + "\n")
        self.assertEqual(before, self.identity())
        with path.open("a", encoding="utf-8", newline="\n") as destination:
            destination.write("Changed assessment evidence.\n")
        self.assertNotEqual(before, self.identity())
        self.assertIn("input_context_unbound_or_stale", [row["reason"] for row in self.evaluate()["objects"]])

    def test_unknown_stale_and_pending_contexts_preserve_raw_summary(self):
        for identity in (None, "f" * 64):
            with self.subTest(identity=identity):
                self.identity()  # A real c-check summary always carries the TU closure.
                if identity:
                    self.bind(self.context(identity=identity))
                before = copy.deepcopy(self.summary)
                result = self.evaluate()
                self.assertEqual(result["status"], "blocked")
                self.assertIsNone(result["caseId"])
                self.assertEqual(self.summary, before)
                self.assertIn("input_context_unbound_or_stale", [row["reason"] for row in result["objects"]])

    def test_unknown_and_sdk_findings_keep_each_occurrence_visible(self):
        self.bind(self.context(status="approved"))
        self.summary["diagnostics"] = [{"id": "checkersReport", "locations": [], "programs": ["host-batch"]},
                                       {"id": "misra-c2012-7.2", "sourceCategory": "sdk", "programs": ["host-batch"],
                                        "locations": [{"file": "main.c", "line": 1}, {"file": "main.c", "line": 2}]}]
        result = self.evaluate()
        findings = [row for row in result["objects"] if row["kind"] == "diagnostic"]
        self.assertEqual(len(findings), 2)
        self.assertEqual({row["reason"] for row in findings}, {"sdk_integration_assessment_missing"})
        self.assertEqual([row["location"]["line"] for row in findings], [1, 2])

    def test_missing_manual_assessment_is_not_filled_by_a_frozen_context(self):
        name = c_standard.MANUAL_ASSESSMENT_SOURCES[0]
        path = self.root / name
        text = path.read_text(encoding="utf-8")
        text, count = re.subn(r"(?m)^\| D1\.1 .*\n", "", text)
        self.assertEqual(count, 1)
        path.write_text(text, encoding="utf-8")
        self.bind(self.context(status="approved"))
        result = self.evaluate()
        self.assertEqual(result["status"], "blocked")
        self.assertIn({"kind": "manual", "id": "D1.1", "reason": "manual_not_assessed", "source": None}, result["objects"])

    def test_malformed_and_duplicate_bindings_are_errors(self):
        context = self.context()
        path = self.bind(context)
        with path.open("a", encoding="utf-8") as destination:
            destination.write(c_acceptance.BEGIN + "\n" + json.dumps(context) + "\n" + c_acceptance.END + "\n")
        self.assertEqual(self.evaluate()["status"], "error")
        for data in (c_acceptance.BEGIN + "\n{}", c_acceptance.END, c_acceptance.BEGIN + "\n{" + "\n" + c_acceptance.END):
            with self.subTest(data=data):
                path.write_text(data)
                self.assertEqual(self.evaluate()["status"], "error")

    def test_same_group_duplicate_input_is_rejected_even_with_distinct_context_ids(self):
        context = self.context()
        self.bind(context)
        context["id"] = "different-context-id"
        self.bind(context)
        result = self.evaluate()
        self.assertEqual(result["status"], "error")
        self.assertIn("Duplicate assessment input binding", result["objects"][-1]["reason"])

    def test_parse_failure_partial_catalog_and_corrupt_final_kernel_are_errors(self):
        for change in ("raw-error", "program-error", "partial-catalog", "kernel"):
            with self.subTest(change=change):
                saved = copy.deepcopy(self.summary)
                if change == "raw-error":
                    self.summary["error"] = "parse failed"
                elif change == "program-error":
                    self.summary["programs"][0]["exitCode"] = 2
                elif change == "partial-catalog":
                    self.summary["coverage"]["rules"].pop()
                else:
                    (self.project / "kernel/kernel.h").write_bytes(b"changed final kernel")
                self.assertEqual(self.evaluate()["status"], "error")
                self.summary = saved

    def receipt(self):
        self.synthetic_complete_inputs()
        summary = copy.deepcopy(self.summary)
        summary["projectAcceptance"] = self.evaluate()
        return summary

    def test_strict_consumer_is_independent_of_raw_failed_and_exit_one(self):
        summary = self.receipt()
        self.assertEqual(summary["projectAcceptance"]["status"], "accepted", summary["projectAcceptance"]["objects"])
        groups = {row["records"]["kind"] for row in summary["projectAcceptance"]["contexts"]}
        self.assertEqual(groups,
                         {"generated-retention", "manual-assessment", "checker-limitations",
                          "checker-obligations"})
        self.assertEqual(len(summary["coverage"]["rules"]), 221)
        self.assertEqual(summary["coverage"]["manualAssessment"]["checkerUncovered"]["total"], 66)
        supplementary = c_standard.supplementary_assessment(self.rules, summary["coverage"]["knownCheckerLimitations"], self.root)
        self.assertEqual(len(supplementary["records"]), 11)
        self.assertEqual(summary["projectAcceptance"]["occurrences"][0]["entity"], self.retained["name"])
        self.require(summary)
        self.assertFalse(summary["passed"])
        self.assertEqual(summary["programs"][0]["exitCode"], 1)

    def grp_inputs(self):
        self.synthetic_complete_inputs()
        own = b"int owned(int x) {\n    if (x) { return 1; }\n    return 0;\n}\n"
        upstream = own.replace(b"owned", b"upstream")
        patched = upstream.replace(
            b"    return 0;", b"    if (x == 2) { return 2; }\n    return 0;")
        original = self.root / "third_party/freertos/kernel.h"
        original.parent.mkdir(parents=True)
        original.write_bytes(upstream)
        producer = self.root / "runtime/producer.c"
        producer.write_bytes(own)
        self.plan["runtimeSources"]["runtime/producer.c"] = c_acceptance.digest(producer)
        self.origins = {"runtime/producer.c": "bsw/Owned.c",
                        "third_party/freertos/kernel.h": "kernel/kernel.h"}
        self.files.update({"generated/Owned.c": own, "bsw/Owned.c": own,
                           "kernel/kernel.h": patched, "unknown.c": own})
        self.target["kernelSha256"]["kernel.h"] = hashlib.sha256(patched).hexdigest()
        owners = [("generated/Owned.c", "generated", "autosar-generator", own),
                  ("bsw/Owned.c", "product", "autosar-product", own),
                  ("kernel/kernel.h", "product", "autosar-product", upstream)]
        self.files["meta/workbench-ownership.json"] = json.dumps({"files": [
            {"path": name, "owner": owner, "producerId": producer,
             "sha256": hashlib.sha256(data).hexdigest()}
            for name, owner, producer, data in owners]}).encode()
        change = ("--- a/kernel.h\n+++ b/kernel.h\n@@ -1,4 +1,5 @@\n"
                  " int upstream(int x) {\n     if (x) { return 1; }\n"
                  "+    if (x == 2) { return 2; }\n     return 0;\n }\n")
        self.freertos_kernel(upstream.decode(), patched.decode(), [change])
        (self.root / c_acceptance.ADOPTION).write_text("## 当前集成义务与消费\n", encoding="utf-8")
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.summary["scope"].update(sdkHeaders=[], sdkMacroInputs={}, patchedLines={"kernel/kernel.h": [3]})

    def grp_diagnostic(self, name, line=2, *, rule="15.5", **details):
        text = self.files[name].decode().splitlines()[line - 1]
        return {"id": "misra-c2012-" + rule, "programs": ["host-batch", "probe"],
                "locations": [{"file": name, "line": str(line),
                               "column": str(text.index("return") + 1)}],
                "patched": False, "adopted": False, "sourceCategory": "project",
                "sourceOrigins": [], **details}

    def test_grp_consumes_owned_returns_and_patch_without_changing_raw_results(self):
        self.grp_inputs()
        self.summary["diagnostics"].extend([
            self.grp_diagnostic("generated/Owned.c"), self.grp_diagnostic("bsw/Owned.c"),
            self.grp_diagnostic("kernel/kernel.h", 3, adopted=True,
                                sourceCategory="adopted-freertos")])
        self.bind_groups()
        self.bind(self.context(group="freertos-integration", status="approved",
            identity=c_acceptance.freertos_identity(self.summary, self.project, self.root)))
        before = copy.deepcopy(self.summary)
        result = self.evaluate()
        self.assertEqual(result["status"], "accepted", result["objects"])
        for row in result["occurrences"][1:]:
            self.assertEqual(row["reason"], "grp_disapplied")
            self.assertEqual(row["record"], "docs/adr/0025-misra-layered-scope.md#grp指南重分类计划")
            self.assertEqual(row["programs"], ["host-batch", "probe"])
        self.assertEqual(self.summary, before)
        self.summary["projectAcceptance"] = result
        self.require(self.summary)

    def test_grp_rejects_forged_source_labels_unknown_sources_and_other_rules(self):
        self.grp_inputs()
        self.summary["diagnostics"] = [
            self.grp_diagnostic("kernel/kernel.h"), self.grp_diagnostic("unknown.c"),
            self.grp_diagnostic("generated/Owned.c", rule="15.4")]
        self.summary["scope"]["patchedLines"] = {"kernel/kernel.h": [3]}
        self.summary["scope"]["sdkMacroInputs"] = {"main.c": {"kernel/kernel.h:2": {
            "PROJECT_CONFIG": {"file": "generated/Owned.c", "line": 1, "value": "1"}}}}
        self.bind_groups()
        result = self.evaluate()
        self.assertEqual(result["status"], "blocked")
        self.assertEqual(len(result["occurrences"]), 3)
        self.assertEqual([row["assessment"] for row in result["occurrences"]],
                         ["out_of_scope", "blocked", "blocked"])
        self.summary["scope"]["patchedLines"] = {"kernel/kernel.h": [2]}
        refused = self.evaluate()
        self.assertEqual(refused["status"], "error")
        self.assertIn("patch line receipt differs", refused["objects"][-1]["reason"])

    def test_grp_uses_hunk_identity_for_duplicate_kernel_returns(self):
        self.grp_inputs()
        original = (self.root / "third_party/freertos/kernel.h").read_text()
        statement = "    if (x) { return 1; }\n"
        final = original.replace(statement, statement * 2)
        change = ("--- a/kernel.h\n+++ b/kernel.h\n@@ -1,4 +1,5 @@\n"
                  " int upstream(int x) {\n " + statement + "+" + statement
                  + "     return 0;\n }\n")
        self.freertos_kernel(original, final, [change])
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        self.summary["diagnostics"] = [self.grp_diagnostic("kernel/kernel.h", line)
                                        for line in (2, 3)]
        self.bind_freertos()
        rows = self.evaluate()["occurrences"]
        self.assertEqual([row["location"]["line"] for row in rows], ["2", "3"])
        self.assertEqual([row["status"] for row in rows],
                         ["out_of_scope", "grp_disapplied"])
        self.assertEqual([row["assessment"] for row in rows], ["out_of_scope", "accepted"])

    def test_grp_keeps_untraceable_return_blocked(self):
        self.grp_inputs()
        diagnostic = self.grp_diagnostic("generated/Owned.c")
        for change in ("column", "line-directive"):
            with self.subTest(change=change):
                self.summary["diagnostics"] = [copy.deepcopy(diagnostic)]
                if change == "column":
                    self.summary["diagnostics"][0]["locations"][0]["column"] = "1"
                elif change == "line-directive":
                    self.summary["scope"]["sdkLineDirectives"] = True
                self.bind_groups()
                result = self.evaluate()
                self.assertEqual(result["status"], "blocked")
                self.assertEqual(result["occurrences"][0]["assessment"], "blocked")

    def test_grp_decides_each_location_without_hiding_the_remaining_diagnostic(self):
        self.grp_inputs()
        diagnostic = self.grp_diagnostic("generated/Owned.c")
        diagnostic["locations"].extend(self.grp_diagnostic("unknown.c")["locations"])
        self.summary["diagnostics"] = [diagnostic]
        self.bind_freertos()
        result = self.evaluate()
        self.assertEqual(result["status"], "blocked")
        self.assertEqual([row["assessment"] for row in result["occurrences"]],
                         ["accepted", "blocked"])
        self.assertEqual([row["locationIndex"] for row in result["occurrences"]], [0, 1])
        self.assertEqual(result["objects"][0]["location"]["file"], "unknown.c")

    def test_grp_rejects_sdk_return_macro_and_sdk_header(self):
        self.grp_inputs()
        diagnostic = self.grp_diagnostic("generated/Owned.c")
        self.files["generated/Owned.c"] = self.files["generated/Owned.c"].replace(
            b"return 1", b"FOREIGN_RETURN")
        ledger = json.loads(self.files["meta/workbench-ownership.json"])
        ledger["files"][0]["sha256"] = hashlib.sha256(self.files["generated/Owned.c"]).hexdigest()
        self.files["meta/workbench-ownership.json"] = json.dumps(ledger).encode()
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        header = "/provider/foreign.h"
        self.summary["scope"].update(
            sdkHeaders=[{"path": header, "category": "sdk", "key": "s" * 64}],
            sdkMacroInputs={"main.c": {"generated/Owned.c:2": {
                "FOREIGN_RETURN": {"file": header, "line": 1, "value": "return 1"}}}})
        foreign = copy.deepcopy(diagnostic)
        foreign["locations"][0]["file"] = header
        self.summary["diagnostics"] = [diagnostic, foreign]
        self.bind_groups()
        result = self.evaluate()
        self.assertEqual(result["status"], "blocked")
        self.assertTrue(all(row["assessment"] == "blocked" for row in result["occurrences"]))

    def test_grp_owned_return_with_sdk_value_keeps_macro_provenance(self):
        self.grp_inputs()
        diagnostic = self.grp_diagnostic("generated/Owned.c")
        self.files["generated/Owned.c"] = self.files["generated/Owned.c"].replace(
            b"return 1", b"return FOREIGN_VALUE")
        ledger = json.loads(self.files["meta/workbench-ownership.json"])
        ledger["files"][0]["sha256"] = hashlib.sha256(self.files["generated/Owned.c"]).hexdigest()
        self.files["meta/workbench-ownership.json"] = json.dumps(ledger).encode()
        self.seal()
        self.summary["sourceSealSha256"] = c_acceptance.digest(self.project / "meta/files.sha256")
        header = "/provider/foreign.h"
        self.summary["scope"].update(
            sdkHeaders=[{"path": header, "category": "sdk", "key": "s" * 64}],
            sdkMacroInputs={"main.c": {"generated/Owned.c:2": {
                "FOREIGN_VALUE": {"file": header, "line": 1, "value": "1"}}}})
        c_sdk.classify([diagnostic], self.summary["scope"], [], self.project)
        self.assertTrue(diagnostic["sourceOrigins"])
        self.summary["diagnostics"] = [diagnostic]
        self.bind_freertos()
        before = copy.deepcopy(self.summary)
        result = self.evaluate()
        self.assertEqual(result["status"], "accepted", result["objects"])
        self.assertEqual(result["occurrences"][0]["reason"], "grp_disapplied")
        self.assertEqual(self.summary, before)

    def test_grp_requires_ownership_and_current_original_source_bytes(self):
        self.grp_inputs()
        self.summary["diagnostics"] = [self.grp_diagnostic("bsw/Owned.c")]
        producer = self.root / "runtime/producer.c"
        producer.write_bytes(producer.read_bytes() + b"/* changed original */\n")
        self.bind_groups()
        result = self.evaluate()
        self.assertEqual(result["occurrences"][0]["assessment"], "blocked")
        self.assertIn("producer_provenance_unverified",
                      [row["reason"] for row in result["objects"]])
        self.summary["diagnostics"] = [self.grp_diagnostic("generated/Owned.c")]
        (self.project / "meta/workbench-ownership.json").unlink()
        result = self.evaluate()
        self.assertEqual(result["status"], "error")

    def test_grp_preserves_other_assessment_gates_and_binds_policy_bytes(self):
        self.grp_inputs()
        self.summary["diagnostics"] = [self.grp_diagnostic("generated/Owned.c")]
        self.bind_groups()
        before = self.identity()
        policy = self.root / "docs/adr/0025-misra-layered-scope.md"
        policy.write_bytes(policy.read_bytes() + b"\nPolicy changed.\n")
        self.assertNotEqual(self.identity(), before)
        result = self.evaluate()
        self.assertEqual(result["status"], "blocked")
        self.assertIn("input_context_unbound_or_stale",
                      [row["reason"] for row in result["objects"]])
        self.bind_groups(status="pending")
        result = self.evaluate()
        self.assertEqual(result["status"], "blocked")
        self.assertIn("formal_assessment_pending", [row["reason"] for row in result["objects"]])

    def test_strict_replay_recomputes_actual_identity_instead_of_trusting_the_verdict(self):
        accepted = self.receipt()
        for field in ("sdk", "seal", "flags"):
            changed = copy.deepcopy(accepted)
            if field == "sdk":
                changed["semanticIdentity"]["sdk"] = "b" * 64
            elif field == "seal":
                changed["sourceSealSha256"] = "c" * 64
            else:
                changed["scope"]["compilerFlags"].append("-DUNASSESSED")
            with self.subTest(field=field):
                fresh = c_acceptance.evaluate(changed, self.project, root=self.root)
                self.assertNotEqual(fresh["status"], "accepted")
                with self.assertRaises(ValueError):
                    self.require(changed)
        producer = self.root / "runtime/producer.c"
        producer.write_bytes(b"changed actual producer\n")
        self.assertEqual(self.evaluate()["status"], "blocked")
        with self.assertRaisesRegex(ValueError, "actual analysis project and inputs"):
            self.require(accepted)

    def test_strict_replay_requires_the_actual_complete_project(self):
        accepted = self.receipt()
        with self.assertRaises(ValueError):
            c_acceptance.require_accepted([(accepted, self.directory / "missing-project")], [(TARGET, CASE)],
                                         {"prepare": "success", "analysis": "success"}, root=self.root)
        path = self.project / "app/User.c"
        path.write_bytes(b"changed without updating the seal\n")
        with self.assertRaisesRegex(ValueError, "actual analysis project and inputs"):
            self.require(accepted)
        path.unlink()
        with self.assertRaises(ValueError):
            self.require(accepted)

    def test_strict_replay_compares_the_entire_fresh_receipt(self):
        accepted = self.receipt()
        accepted["projectAcceptance"]["unrecordedResultField"] = "not produced by evaluation"
        with self.assertRaisesRegex(ValueError, "actual analysis project and inputs"):
            self.require(accepted)

    def test_strict_replay_rechecks_environment_semantics_and_probes_tool_once(self):
        accepted = self.receipt()
        for field in ("sdk", "analysisCode", "libraries", "addonRuntime"):
            saved = copy.deepcopy(self.actual_semantic)
            self.actual_semantic[field] = "changed actual environment"
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, "Actual semantic inputs changed"):
                self.require(accepted)
            self.actual_semantic = saved
        self.tool_probe.reset_mock()
        with self.assertRaises(ValueError):
            c_acceptance.require_accepted([(accepted, self.project), (accepted, self.project)], [(TARGET, CASE)],
                                         {"prepare": "success", "analysis": "success"}, root=self.root)
        self.assertEqual(self.tool_probe.call_count, 1)
        self.assertEqual(self.semantic_probe.call_args.args[2], (self.project.parent.resolve() / "host-batch", self.project.parent.resolve() / "probe"))
        with patch.object(c_check.platform, "system", return_value="Windows"), self.assertRaisesRegex(ValueError, "analysis target"):
            self.require(accepted)

    def test_fixed_checker_mapping_rejects_the_65_manual_obligation_attack(self):
        self.receipt()
        path = self.root / c_standard.MANUAL_ASSESSMENT_SOURCES[0]
        text, count = re.subn(r"(?m)^\| D1\.1 .*\n", "", path.read_text(encoding="utf-8"))
        self.assertEqual(count, 1)
        path.write_text(text, encoding="utf-8")
        next(row for row in self.rules if row["id"] == "D1.1")["automaticChecker"] = True
        self.summary["coverage"]["rules"] = copy.deepcopy(self.rules)
        validate_catalog = c_acceptance._catalog

        def old_mapping(summary, root):
            checked = copy.deepcopy(summary)
            next(row for row in checked["coverage"]["rules"] if row["id"] == "D1.1")["automaticChecker"] = False
            validate_catalog(checked, root)
            return summary["coverage"]["rules"]

        checker_obligations = c_standard.checker_obligations

        def old_obligations(rules, root):
            checked = copy.deepcopy(rules)
            next(row for row in checked if row["id"] == "D1.1")["automaticChecker"] = False
            return checker_obligations(checked, root)

        # Reproduce the legacy attack with both independent mapping guards
        # bypassed, then restore them for the real strict-consumer rejection.
        with patch.object(c_acceptance, "_catalog", side_effect=old_mapping), \
                patch.object(c_standard, "checker_obligations", side_effect=old_obligations):
            self.bind_groups()
            forged = copy.deepcopy(self.summary)
            forged["projectAcceptance"] = self.evaluate()
            self.assertEqual(forged["projectAcceptance"]["status"], "accepted")
        self.assertEqual(self.summary["coverage"]["manualAssessment"]["checkerUncovered"]["total"], 65)
        current = self.evaluate()
        self.assertEqual(current["status"], "error")
        self.assertIn("66 uncovered guidelines", current["objects"][-1]["reason"])
        with self.assertRaisesRegex(ValueError, "66 uncovered guidelines"):
            self.require(forged)

    def test_fixed_guideline_categories_cannot_be_redefined_by_input_metadata(self):
        self.synthetic_complete_inputs()
        path = self.root / ".agents/skills/misra-c2012/references/baseline-index.json"
        catalog = json.loads(path.read_text(encoding="utf-8"))
        next(row for row in catalog["guideline_metadata"] if row["id"] == "R2.5")["category"] = "Mandatory"
        path.write_text(json.dumps(catalog), encoding="utf-8")
        next(row for row in self.summary["coverage"]["rules"] if row["id"] == "R2.5")["category"] = "Mandatory"
        result = self.evaluate()
        self.assertEqual(result["status"], "error")
        self.assertIn("fixed guideline categories", result["objects"][-1]["reason"])

    def test_strict_replay_uses_real_semantic_sdk_provider_and_driver_byte_checks(self):
        self.synthetic_complete_inputs()
        self.sdk_inputs()
        tool_directory = self.directory / "semantic-tool"
        (tool_directory / "cfg").mkdir(parents=True)
        executable = tool_directory / "cppcheck"
        executable.write_bytes(b"fixture tool carrier")
        for name in ("std.cfg", "posix.cfg"):
            (tool_directory / "cfg" / name).write_bytes(b"fixture library\n")
        for name in ("runaddon.py", "cppcheck.py", "cppcheckdata.py"):
            (tool_directory / name).write_bytes(b"fixture addon runtime\n")
        drivers = self.directory / "analysis-drivers"
        drivers.mkdir()
        for name in ("c_check.py", "c_addon.py", "c_comparison.py"):
            (drivers / name).write_bytes(b"fixture analysis driver\n")
        header = (self.directory / "provider/sdk.h").resolve()
        header.parent.mkdir()
        header.write_bytes(b"\n" * 39 + b"#define sa_sigaction __sigaction_handler.sa_sigaction\n")
        package = {"provider": "libc6-dev", "version": "fixture",
                   "header": self.sdk_header["header"], "algorithm": "md5",
                   "expected": hashlib.md5(header.read_bytes(), usedforsecurity=False).hexdigest()}
        packages = {str(header): package}
        record = c_sdk.header_identity(header, self.project, TARGET, "x86_64-linux-gnu", packages)
        self.assertEqual(record["category"], "sdk")
        scope = self.summary["scope"]
        scope.update(compilerSemanticInputs={
                         "machine": "x86_64-linux-gnu", "release": "12",
                         "includeSearch": {
                             "quote": [], "system": [header.parent.name],
                             "environment": {"CPATH": None, "C_INCLUDE_PATH": None}}},
                     diagnosticCompiler={"path": "/usr/bin/gcc"},
                     compilerDiscoveredDefines={"main.c": []}, platformModel=None, platformLibrary=None,
                     sdkHeaders=[record], sdkTranslationUnits={
                         unit: [record["path"]] for unit in scope["translationUnits"]})
        definition = scope["sdkMacroInputs"][self.sdk_name][self.sdk_name + ":1"]["sa_sigaction"]
        definition["file"] = record["path"]
        for values in (self.sdk_record["definitions"]["sa_sigaction"]["sa_sigaction"],
                       self.sdk_record["definitions"]["sigaction"]):
            values.update({key: record[key] for key in ("header", "provider", "version", "sha256")})
        self.write_sdk_record()
        self.assertEqual({path for paths in scope["sdkTranslationUnits"].values() for path in paths},
                         {row["path"] for row in scope["sdkHeaders"]})
        self.tool_probe.return_value = (executable, tool_directory, self.actual_tool)
        directories = (self.project.parent / "host-batch", self.project.parent / "probe")
        # Only tool/package discovery is a fixture here. Both semantic consumers
        # execute their real byte/provider checks, without claiming an actual SDK.
        with patch.object(c_check, "semantic_identity", self.real_semantic), \
                patch.object(c_check, "__file__", str(drivers / "c_check.py")), \
                patch.object(c_sdk, "debian_headers", return_value=packages), \
                patch.object(c_sdk, "provider_root", return_value=self.directory.resolve()):
            # The fixture's provider tree is a temporary directory of the running host.
            original_scope = copy.deepcopy(scope)
            self.summary["semanticIdentity"] = c_check.semantic_identity(executable, original_scope, directories)
            self.bind_sdk()
            accepted = copy.deepcopy(self.summary)
            accepted["projectAcceptance"] = self.evaluate()
            self.assertEqual(accepted["projectAcceptance"]["status"], "accepted")
            self.require(accepted)
            for path in (header, drivers / "c_check.py", tool_directory / "cfg/std.cfg", tool_directory / "runaddon.py"):
                before = path.read_bytes()
                path.write_bytes(before + b"changed actual input\n")
                with self.subTest(path=path.name), self.assertRaises(ValueError):
                    self.require(accepted)
                path.write_bytes(before)
            package["version"] = "new package revision"
            rescanned_scope = copy.deepcopy(scope)
            rescanned_scope["sdkHeaders"][0]["version"] = package["version"]
            self.require(accepted)
            self.assertEqual(c_check.semantic_identity(executable, rescanned_scope, directories),
                             accepted["semanticIdentity"])
            self.assertNotEqual(rescanned_scope["sdkEnvironment"], original_scope["sdkEnvironment"])
            self.assertEqual(accepted["scope"]["sdkHeaders"][0]["version"], record["version"])
            package["header"] += ".changed"
            with self.assertRaisesRegex(ValueError, "SDK source/provider identity changed"):
                self.require(accepted)

    def test_every_group_requires_its_own_current_approved_scope(self):
        self.synthetic_complete_inputs()
        for path, identifier in ((self.root / c_standard.MANUAL_ASSESSMENT_SOURCES[0], "D4.10"),
                                 (self.supplementary_path, "R5.1")):
            text = path.read_text(encoding="utf-8")
            row = next(line for line in text.splitlines() if line.startswith("| " + identifier + " |"))
            path.write_text(text.replace(row, row.replace("| satisfied |", "| retained |")), encoding="utf-8")
        for group in c_acceptance.GROUPS:
            for change in ("missing", "stale", "pending"):
                with self.subTest(group=group, change=change):
                    options = {}
                    if change == "missing":
                        options["groups"] = tuple(value for value in c_acceptance.GROUPS if value != group)
                    elif change == "stale":
                        options["identities"] = {group: "f" * 64}
                    else:
                        options["statuses"] = {group: "pending"}
                    self.bind_groups(**options)
                    result = self.evaluate()
                    self.assertEqual(result["status"], "blocked")
                    self.assertTrue(any(row["kind"] == "context" and row["id"] == group for row in result["objects"]))
        self.bind_groups(cases={"manual-assessment": "user-application"})
        result = self.evaluate()
        self.assertEqual(result["status"], "blocked")
        self.assertIn("assessment_case_mismatch", [row["reason"] for row in result["objects"]])

    def test_manual_and_supplementary_statuses_are_independently_required(self):
        self.synthetic_complete_inputs()
        manual_path = self.root / c_standard.MANUAL_ASSESSMENT_SOURCES[0]
        for path, identifier, kind in ((manual_path, "D1.1", "manual"),
                                       (manual_path, "D4.2", "manual"),
                                       (self.supplementary_path, "R5.1", "checker-limitation")):
            text = path.read_text(encoding="utf-8")
            row = next(line for line in text.splitlines() if line.startswith("| " + identifier + " |"))
            cells = row.split("|")
            for status in ("satisfied", "not_applicable", "retained", "not_assessed", "missing"):
                with self.subTest(identifier=identifier, kind=kind, status=status):
                    changed = list(cells)
                    changed[4] = " " + status + " "
                    path.write_text(text.replace(row, "" if status == "missing" else "|".join(changed)), encoding="utf-8")
                    self.bind_groups()
                    result = self.evaluate()
                    self.assertEqual(result["status"], "accepted" if status in {"satisfied", "not_applicable", "retained"} else "blocked")
                    if result["status"] == "accepted":
                        before = copy.deepcopy(self.summary)
                        self.require({**self.summary, "projectAcceptance": result})
                        self.assertEqual(self.summary, before)
                    else:
                        self.assertTrue(any(record["id"] == identifier and record["kind"] == kind for record in result["objects"]))
            path.write_text(text, encoding="utf-8")
        self.bind_groups()

    def test_each_of_the_eleven_supplementary_records_is_required(self):
        self.synthetic_complete_inputs()
        text = self.supplementary_path.read_text(encoding="utf-8")
        for limitation in self.summary["coverage"]["knownCheckerLimitations"]:
            identifier = limitation["guideline"]
            line = next(row for row in text.splitlines() if row.startswith("| " + identifier + " |"))
            with self.subTest(guideline=identifier):
                self.supplementary_path.write_text(text.replace(line, ""), encoding="utf-8")
                self.bind_groups()
                result = self.evaluate()
                self.assertEqual(result["status"], "blocked")
                self.assertTrue(any(row["id"] == identifier and row["reason"] == "checker-limitation_not_assessed" for row in result["objects"]))

    def test_current_checker_records_preserve_their_specific_outstanding_obligations(self):
        self.synthetic_complete_inputs()
        self.supplementary_path.unlink()
        path = self.root / "docs/standards/types.md"
        path.write_bytes((ROOT / "docs/standards/types.md").read_bytes())
        self.bind_groups(status="pending")
        before = copy.deepcopy(self.summary)
        result = self.evaluate()
        self.assertEqual(result["status"], "blocked")
        self.assertEqual(self.summary, before)
        rows = c_standard.supplementary_assessment(
            self.rules, self.summary["coverage"]["knownCheckerLimitations"], self.root,
        )["records"]
        self.assertEqual({row["id"] for row in rows}, c_standard.CHECKER_LIMITATION_GUIDELINES)
        outstanding = set()
        self.assertEqual(
            {row["id"] for row in rows if row["status"] == "not_assessed"}, outstanding,
        )
        self.assertEqual({row["id"] for row in rows if row["status"] == "retained"},
                         {"R5.5", "R5.7", "R10.1", "R20.1"})
        for row in rows:
            reason = ("checker-limitation_not_assessed" if row["id"] in outstanding
                      else "formal_assessment_pending")
            self.assertTrue(any(obj["kind"] == "checker-limitation" and obj["id"] == row["id"]
                                and obj["reason"] == reason and obj["source"] == row["source"]
                                for obj in result["objects"]), row)
            self.assertEqual(row["source"]["file"], "docs/standards/types.md")
            line = path.read_text(encoding="utf-8").splitlines()[row["source"]["line"] - 1]
            self.assertTrue(line.startswith("| " + row["id"] + " |"))

    def test_supplementary_source_selection_and_bytes_are_in_the_frozen_identity(self):
        self.synthetic_complete_inputs()
        before = self.identity()
        text = self.supplementary_path.read_text(encoding="utf-8")
        self.supplementary_path.write_text(text + "Changed assessment evidence.\n", encoding="utf-8")
        self.assertNotEqual(before, self.identity())
        self.assertEqual(self.evaluate()["status"], "blocked")
        self.supplementary_path.write_text("No block.\n", encoding="utf-8")
        removed = self.identity()
        self.assertNotEqual(before, removed)
        self.supplementary_path.unlink()
        self.assertEqual(removed, self.identity())

    def test_strict_consumer_rejects_unknown_diagnostics_even_with_old_accepted_verdict(self):
        accepted = self.receipt()
        self.assertEqual(accepted["projectAcceptance"]["status"], "accepted")
        for mutation in ("append", "replace", "delete", "location", "message", "forged-unknown-key"):
            changed = copy.deepcopy(accepted)
            if mutation == "append":
                changed["diagnostics"].append({"id": "unknown", "locations": [], "programs": ["host-batch"]})
            elif mutation == "replace":
                changed["diagnostics"][0]["id"] = "unknown"
            elif mutation == "delete":
                changed["diagnostics"].clear()
            elif mutation == "location":
                changed["diagnostics"][0]["locations"].append({"file": self.retained["delivered"], "line": 3})
            elif mutation == "message":
                changed["diagnostics"][0]["message"] = "different diagnostic"
            else:
                changed["diagnostics"][0]["id"] = "unknown"
                occurrence = changed["projectAcceptance"]["occurrences"][0]
                occurrence["rule"] = "unknown"
                occurrence["diagnosticIdentity"] = c_acceptance._hash(changed["diagnostics"][0])
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                self.require(changed)

    def require(self, summary):
        c_acceptance.require_accepted([(summary, self.project)], [(TARGET, CASE)], {"prepare": "success", "analysis": "success"}, root=self.root)

    def test_strict_consumer_rejects_missing_duplicate_and_corrupt_receipts(self):
        accepted = self.receipt()
        for receipts in ([], accepted["projectAcceptance"]["occurrences"] * 2):
            changed = copy.deepcopy(accepted)
            changed["projectAcceptance"]["occurrences"] = receipts
            with self.subTest(receipts=len(receipts)), self.assertRaises(ValueError):
                self.require(changed)
        for field, value in (("entity", "UnknownEntity"), ("record", {"file": "unknown.md", "line": 1}),
                             ("producer", "unassessed producer"), ("source", "unknown.c"),
                             ("recordedProfiles", "N"), ("decisionSource", "unknown"),
                             ("profile", "N"), ("programs", ["probe"]), ("locationIndex", 1),
                             ("diagnostic", 99), ("diagnostic", False), ("locationIndex", False),
                             ("contextId", "frozen-manual-assessment"),
                             ("assessment", "blocked"), ("status", "unmatched"), ("reason", "unknown"),
                             ("evidenceClosure", "not_established"),
                             ("rule", "misra-c2012-99.1"), ("diagnosticIdentity", "0" * 64)):
            changed = copy.deepcopy(accepted)
            changed["projectAcceptance"]["occurrences"][0][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.require(changed)

    def test_receipts_cover_each_original_location_and_omit_only_checkers_report(self):
        self.synthetic_complete_inputs()
        self.summary["diagnostics"][0]["locations"] *= 2
        self.summary["diagnostics"].insert(0, {"id": "checkersReport", "locations": [], "programs": ["host-batch", "probe"]})
        self.bind_groups()
        summary = copy.deepcopy(self.summary)
        summary["projectAcceptance"] = self.evaluate()
        self.assertEqual(summary["projectAcceptance"]["status"], "accepted")
        receipts = summary["projectAcceptance"]["occurrences"]
        self.assertEqual([(row["diagnostic"], row["locationIndex"]) for row in receipts], [(1, 0), (1, 1)])
        self.require(summary)
        receipts[1]["locationIndex"] = 0
        with self.assertRaises(ValueError):
            self.require(summary)

    def test_strict_consumer_rejects_missing_duplicate_wrong_and_nonaccepted_results(self):
        accepted = self.receipt()
        for rows in ([], [accepted, accepted], [{}]):
            with self.subTest(rows=len(rows)), self.assertRaises(ValueError):
                c_acceptance.require_accepted([(row, self.project) for row in rows], [(TARGET, CASE)], {"prepare": "success", "analysis": "success"}, root=self.root)
        for field, value in (("status", "blocked"), ("status", "error"), ("status", "skipped"),
                             ("caseId", "unknown"), ("target", "windows-x64-controlled-v1"),
                             ("inputIdentity", "invalid"), ("objects", [{"reason": "unclosed"}])):
            summary = copy.deepcopy(accepted)
            summary["projectAcceptance"][field] = value
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                self.require(summary)
        for status in ("failure", "skipped", "cancelled", "", "pending"):
            with self.subTest(status=status), self.assertRaises(ValueError):
                c_acceptance.require_accepted([(accepted, self.project)], [(TARGET, CASE)], {"prepare": "success", "analysis": status}, root=self.root)
        with self.assertRaises(ValueError):
            c_acceptance.require_accepted([(accepted, self.project)], [(TARGET, CASE)], {"prepare": "success"}, root=self.root)

    def test_strict_consumer_rechecks_the_recorded_context_not_just_the_verdict(self):
        accepted = self.receipt()
        context_path = self.root / accepted["projectAcceptance"]["contexts"][0]["source"]
        saved = context_path.read_bytes().decode("utf-8")
        for text, reason in ((saved.replace('"approved"', '"pending"'), "formal_deviation_pending"),
                             (saved.replace(accepted["projectAcceptance"]["inputIdentity"], "f" * 64), "input_context_unbound_or_stale"),
                             (saved.split(c_acceptance.BEGIN)[0], "input_context_unbound_or_stale")):
            context_path.write_bytes(text.encode("utf-8"))
            with self.subTest(text=text[-80:]), self.assertRaisesRegex(ValueError, reason):
                self.require(accepted)

    def test_strict_consumer_requires_manual_group_even_when_retention_is_approved(self):
        accepted = self.receipt()
        accepted["projectAcceptance"]["contexts"] = [row for row in accepted["projectAcceptance"]["contexts"]
                                                     if row["records"]["kind"] != "manual-assessment"]
        with self.assertRaisesRegex(ValueError, "receipt no longer matches"):
            self.require(accepted)

    def test_strict_consumer_rejects_pending_manual_group_with_current_raw_manual_identity(self):
        accepted = self.receipt()
        reference = next(row for row in accepted["projectAcceptance"]["contexts"] if row["records"]["kind"] == "manual-assessment")
        path = self.root / reference["source"]
        text = path.read_bytes().decode("utf-8")
        blocks = c_acceptance._blocks(text)
        for block in blocks:
            context = json.loads(block)
            if context["id"] == reference["id"]:
                context["formalStatus"] = "pending"
                text = text.replace(block, json.dumps(context) + "\n")
        path.write_bytes(text.encode("utf-8"))
        accepted["coverage"]["manualAssessment"] = c_standard.manual_assessment(self.rules, self.root)
        with self.assertRaisesRegex(ValueError, "formal_assessment_pending"):
            self.require(accepted)

    def test_pending_context_edits_preserve_explicit_lf_and_crlf_assessment_bytes(self):
        identities = []
        for newline in (b"\n", b"\r\n"):
            with self.subTest(newline=newline):
                self.synthetic_complete_inputs()
                path = self.root / c_standard.MANUAL_ASSESSMENT_SOURCES[0]
                body = path.read_bytes().split(c_acceptance.BEGIN.encode())[0]
                body = body.replace(b"\r\n", b"\n").replace(b"\n", newline)
                path.write_bytes(body)
                identity = self.identity()
                identities.append(identity)
                for group in c_acceptance.GROUPS:
                    self.bind(self.context(
                        identity=(c_acceptance.evidence_identity(self.summary, self.project, group, self.root)
                                  if group == "generated-retention" else identity),
                        status="approved", group=group))
                accepted = copy.deepcopy(self.summary)
                accepted["projectAcceptance"] = self.evaluate()
                self.assertEqual(accepted["projectAcceptance"]["status"], "accepted")
                self.require(accepted)
                data = path.read_bytes()
                for block in c_acceptance._blocks(data.decode("utf-8")):
                    context = json.loads(block)
                    if context["records"]["kind"] == "manual-assessment":
                        context["formalStatus"] = "pending"
                        data = data.replace(block.encode(), (json.dumps(context) + "\n").encode())
                path.write_bytes(data)
                self.assertTrue(path.read_bytes().startswith(body))
                self.assertEqual(identity, self.identity())
                accepted["coverage"]["manualAssessment"] = c_standard.manual_assessment(self.rules, self.root)
                with self.assertRaisesRegex(ValueError, "formal_assessment_pending"):
                    self.require(accepted)
        self.assertNotEqual(*identities)

    def test_strict_consumer_rejects_changed_supplementary_evidence(self):
        accepted = self.receipt()
        self.supplementary_path.write_text(self.supplementary_path.read_text(encoding="utf-8") + "Changed assessment scope.\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "input_context_unbound_or_stale"):
            self.require(accepted)

    def test_cli_calls_the_public_strict_consumer_and_retains_failure(self):
        path = self.project.parent / "summary.json"
        path.write_text(json.dumps(self.receipt()))
        analysis = self.directory / "cli-analysis"
        analysis.mkdir()
        shutil.copytree(self.project, analysis / "project")
        shutil.copyfile(path, analysis / "summary.json")
        argv = ["autosar_tooling", "c-acceptance", "--analysis", str(analysis), "--expected", TARGET + "=" + CASE,
                "--upstream", "prepare=success", "--upstream", "analysis=success"]
        consumer = partial(c_acceptance.require_accepted, root=self.root)
        with patch.object(c_acceptance, "require_accepted", consumer), patch("sys.argv", argv):
            self.assertEqual(cli.main(), 0)
        with patch.object(c_acceptance, "require_accepted", consumer), patch("sys.argv", [*argv, "--upstream", "analysis=success"]):
            self.assertEqual(cli.main(), 1)
        self.summary["diagnostics"].append({"id": "unknown", "locations": [], "programs": ["host-batch"]})
        self.summary["projectAcceptance"] = self.evaluate()
        path.write_text(json.dumps(self.summary))
        shutil.copyfile(path, analysis / "summary.json")
        with patch.object(c_acceptance, "require_accepted", consumer), patch("sys.argv", argv):
            self.assertEqual(cli.main(), 1)
