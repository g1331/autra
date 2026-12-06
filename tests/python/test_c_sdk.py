"""SDK provenance rejects lookalike paths, changed originals and ambiguous macros."""

from __future__ import annotations

import errno
import gzip
import hashlib
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path, PurePosixPath, PureWindowsPath
from unittest.mock import Mock, patch

from autosar_tooling import c_sdk
from link_fixtures import make_link

TARGET = "windows-x64-controlled-v1"


class SdkSourceTests(unittest.TestCase):
    def test_preprocessor_provenance_follows_markers_without_per_macro_path_io(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            header = root.parent / "sdk-519.h"
            source = root / "main.c"
            source.write_text("use(LIMIT);\nuse(LIMIT);\nuse(BUILTIN);\n")
            text = (
                '# 1 "<built-in>"\n#define BUILTIN 7U\n'
                f'# 10 "{header.as_posix()}"\n#define LIMIT 1U\n'
                + "".join(f"#define UNUSED_{i} {i}\n" for i in range(1000))
                + f'# 1 "{source.as_posix()}"\nuse(1U);\n'
                f'# 20 "{header.as_posix()}"\n#undef LIMIT\n#define LIMIT 2U\n'
                f'# 2 "{source.as_posix()}"\nuse(2U);\nuse(7U);\n'
            )
            resolved = []
            original = Path.resolve

            def resolve(path, *args, **kwargs):
                resolved.append(path)
                return original(path, *args, **kwargs)

            with patch.object(Path, "resolve", resolve):
                inputs = c_sdk.preprocessing(text, root, {"LIMIT", "BUILTIN"})
            self.assertCountEqual(resolved, [header, source])
            self.assertEqual(inputs["main.c:1"]["LIMIT"], {
                "file": header.as_posix(), "line": 10, "value": "1U",
                "function": False, "use": "use(LIMIT);", "unresolved": False,
            })
            self.assertEqual(inputs["main.c:2"]["LIMIT"]["value"], "2U")
            self.assertEqual(inputs["main.c:2"]["LIMIT"]["line"], 21)
            self.assertEqual(inputs["main.c:3"]["BUILTIN"]["file"], "<built-in>")
            # A new TU invocation must read the current source at the same path.
            source.write_text("consume(LIMIT);\nuse(LIMIT);\nuse(BUILTIN);\n")
            refreshed = c_sdk.preprocessing(text, root, {"LIMIT", "BUILTIN"})
            self.assertEqual(refreshed["main.c:1"]["LIMIT"]["use"], "consume(LIMIT);")

    def fixture(self, directory):
        root = directory / "project"
        root.mkdir()
        header = directory / "provider/include/winbase.h"
        header.parent.mkdir(parents=True)
        header.write_bytes(b"#define INFINITE 0xffffffff\n")
        package = {
            "provider": "mingw-w64-x86_64-headers",
            "version": "15.0.0-1",
            "header": "mingw64/include/winbase.h",
            "algorithm": "sha256",
            "expected": hashlib.sha256(header.read_bytes()).hexdigest(),
        }
        packages = {str(header): package}
        record = c_sdk.header_identity(
            header, root, TARGET, "x86_64-w64-mingw32", packages
        )
        return root, header, packages, record

    def search_inputs(self, header):
        """The compiler record that makes the header's directory the include search space."""
        # An absolute name is valid on every host; the provider-relative form is covered
        # by the include_search tests.
        directory = header.parent.as_posix()
        return {
            "diagnosticCompiler": {"path": "/selected/bin/gcc.exe"},
            "compilerSemanticInputs": {
                "includeSearch": {
                    "quote": [],
                    "system": [directory],
                    "environment": {"CPATH": None, "C_INCLUDE_PATH": None},
                }
            },
        }

    def diagnostic(self):
        return {
            "id": "misra-c2012-7.2",
            "severity": "style",
            "message": "raw",
            "locations": [{"file": "kernel/port.c", "line": "54", "column": "5"}],
            "patched": True,
            "adopted": False,
            "programs": ["host-batch", "probe"],
        }

    def wait_receipt(self, directory, suffix=""):
        root, header, packages, _ = self.fixture(directory)
        header.write_text("#define INFINITE 0xffffffff" + suffix + "\n")
        packages[str(header)]["expected"] = hashlib.sha256(
            header.read_bytes()
        ).hexdigest()
        record = c_sdk.header_identity(
            header, root, TARGET, "x86_64-w64-mingw32", packages
        )
        port = "kernel/portable/MSVC-MingW/port.c"
        source = root / port
        source.parent.mkdir(parents=True)
        source.write_text(
            "configASSERT( WaitForSingleObject( xObject, INFINITE ) == 0U );\n"
        )
        inputs = c_sdk.preprocessing(
            f'# 1 "{header.as_posix()}"\n#define INFINITE 0xffffffff{suffix}\n'
            f'# 1 "{source.as_posix()}"\nexpanded;\n',
            root,
            {"INFINITE", "configASSERT"},
        )
        scope = {
            "target": TARGET,
            "sdkHeaders": [record],
            "translationUnits": [port],
            "sdkTranslationUnits": {port: [header.as_posix()]},
            "sdkMacroInputs": {port: inputs},
            "compilerSemanticInputs": {"machine": "x86_64-w64-mingw32"},
        }
        c_sdk.bind_wait_definitions(scope)
        rows = (
            []
            if suffix
            else [
                {
                    **self.diagnostic(),
                    "locations": [{"file": port, "line": "1", "column": "5"}],
                }
            ]
        )
        raw = deepcopy(rows)
        classification = c_sdk.classify(
            rows,
            scope,
            []
            if suffix
            else [{"file": port, "line": 1, "column": 5, "literal": "0xffffffff"}],
        )
        self.assertEqual(
            [
                {
                    k: v
                    for k, v in row.items()
                    if k not in {"sourceCategory", "sourceOrigins"}
                }
                for row in rows
            ],
            raw,
        )
        return {
            "scope": scope,
            "sourceClassification": classification,
            "diagnostics": rows,
            "error": None,
        }

    def test_wait_provenance_accepts_original_with_or_without_diagnostic(self):
        for suffix in ("", "U"):
            with (
                self.subTest(suffix=suffix),
                tempfile.TemporaryDirectory() as temporary,
            ):
                data = self.wait_receipt(Path(temporary).resolve(), suffix)
                c_sdk.validate_sources(data)
                if not suffix:
                    self.assertEqual(data["diagnostics"][0]["sourceCategory"], "sdk")
                    self.assertEqual(
                        data["diagnostics"][0]["sourceOrigins"][0]["macro"], "INFINITE"
                    )
                else:
                    self.assertEqual(data["diagnostics"], [])

    def test_wait_provenance_rejects_specific_broken_receipts(self):
        with tempfile.TemporaryDirectory() as temporary:
            data = self.wait_receipt(Path(temporary).resolve(), "U")
            port = data["scope"]["translationUnits"][0]
            cases = [
                (lambda s: s["sdkHeaders"][0].pop("sha256"), "missing original digest"),
                (
                    lambda s: s["sdkHeaders"][0].update(target="linux"),
                    "target/category mismatch",
                ),
                (
                    lambda s: s["sdkHeaders"][0].update(provider="fake"),
                    "package identity",
                ),
                (
                    lambda s: s["sdkHeaders"][0].update(expected="0" * 64),
                    "original/package digest mismatch",
                ),
                (
                    lambda s: s["sdkHeaders"][0].update(key="0" * 64),
                    "identity key mismatch",
                ),
                (lambda s: s["sdkTranslationUnits"].clear(), "translation units"),
                (
                    lambda s: s["sdkMacroInputs"][port].clear(),
                    "missing active wait call source",
                ),
                (
                    lambda s: s["compilerSemanticInputs"].update(machine="other"),
                    "target or source tracing",
                ),
            ]
            for mutate, reason in cases:
                with self.subTest(reason=reason):
                    broken = deepcopy(data)
                    mutate(broken["scope"])
                    with self.assertRaisesRegex(ValueError, reason):
                        c_sdk.validate_sources(broken)
            for field, value, reason in [
                ("value", "0U", "active definition differs"),
                ("original", "", "active definition differs"),
                ("headerKey", "fake", "definition/header dependency mismatch"),
                ("use", "WaitForSingleObject(x, 0U);", "missing call source"),
                ("unresolved", True, "unresolved or inconsistent"),
                ("file", "project.h", "not an active provider"),
            ]:
                with self.subTest(field=field):
                    broken = deepcopy(data)
                    broken["scope"]["sdkMacroInputs"][port][port + ":1"]["INFINITE"][
                        field
                    ] = value
                    with self.assertRaisesRegex(ValueError, reason):
                        c_sdk.validate_sources(broken)

    def test_original_identity_is_required_not_a_directory_or_basename(self):
        with tempfile.TemporaryDirectory() as temporary:
            root, header, packages, record = self.fixture(Path(temporary).resolve())
            self.assertEqual(record["category"], "sdk")
            self.assertEqual(record["provider"], "mingw-w64-x86_64-headers")
            cases = [
                ({}, TARGET, "x86_64-w64-mingw32", "unknown provider"),
                (packages, TARGET, "x86_64-linux-gnu", "target/provider mismatch"),
                (
                    {str(header): {**packages[str(header)], "provider": "unknown-sdk"}},
                    TARGET,
                    "x86_64-w64-mingw32",
                    "target/provider mismatch",
                ),
                (
                    packages,
                    "linux-x64-controlled-v1",
                    "x86_64-linux-gnu",
                    "target/provider mismatch",
                ),
            ]
            for providers, target, machine, reason in cases:
                with self.subTest(reason=reason):
                    rejected = c_sdk.header_identity(
                        header, root, target, machine, providers
                    )
                    self.assertEqual(rejected["category"], "unclassified")
                    self.assertIn(reason, rejected["reason"])
            project_header = root / header.name
            project_header.write_bytes(header.read_bytes())
            own = c_sdk.header_identity(
                project_header,
                root,
                TARGET,
                "x86_64-w64-mingw32",
                {str(project_header): packages[str(header)]},
            )
            self.assertEqual(own["reason"], "project source")
            header.write_bytes(header.read_bytes() + b"/* self-owned patch */\n")
            changed = c_sdk.header_identity(
                header, root, TARGET, "x86_64-w64-mingw32", packages
            )
            self.assertEqual(changed["category"], "unclassified")
            self.assertIn("differs", changed["reason"])
            self.assertNotEqual(changed["key"], record["key"])

    def test_make_dependencies_preserve_real_windows_paths_and_escape_spaces(self):
        text = (
            r"autsaro-tu: C:\Users\runneradmin\AppData\Local\Temp\project\main.c "
            r"D:/a/_temp/msys64/mingw64/include/winbase.h C\:/Program\ Files/sdk.h "
            "\\\n" + r" /opt/provider\ space/header.h /opt/hash\#and$$name.h"
        )
        self.assertEqual(
            c_sdk.dependency_paths(text),
            [
                r"C:\Users\runneradmin\AppData\Local\Temp\project\main.c",
                "D:/a/_temp/msys64/mingw64/include/winbase.h",
                "C:/Program Files/sdk.h",
                "/opt/provider space/header.h",
                "/opt/hash#and$name.h",
            ],
        )

    def test_actual_dependency_closure_does_not_trust_line_markers_or_search_paths(
        self,
    ):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary).resolve()
            root = base / "project"
            root.mkdir()
            header = base / "provider space/include/winbase.h"

            def escaped(path):
                return path.as_posix().replace(":", "\\:").replace(" ", "\\ ")

            deps = (
                "autsaro-tu: "
                + escaped(root / "main.c")
                + " \\\n "
                + escaped(header)
                + "\n"
            )
            self.assertEqual(c_sdk.dependency_headers(deps, root), {header})
            for invalid in ("", "other: one.h", "autsaro-tu:"):
                with (
                    self.subTest(invalid=invalid),
                    self.assertRaisesRegex(ValueError, "dependency inventory"),
                ):
                    c_sdk.dependency_headers(invalid, root)

    def test_line_markers_bind_active_definition_and_project_redefinition(self):
        with tempfile.TemporaryDirectory() as temporary:
            root, header, _, _ = self.fixture(Path(temporary).resolve())
            source = root / "port.c"
            source.write_text("wait(INFINITE);\nwait(INFINITE);\nwait(INFINITE);\n")
            text = (
                f'# 1 "{header.as_posix()}" 1\n#define INFINITE 0xffffffff\n'
                f'# 1 "{source.as_posix()}" 2\nwait(0xffffffff);\n'
                "#define INFINITE 3U\n"
                f'# 2 "{source.as_posix()}"\nwait(3U);\n#undef INFINITE\n'
                f'# 3 "{source.as_posix()}"\nwait(INFINITE);\n'
            )
            inputs = c_sdk.preprocessing(text, root, {"INFINITE"})
            self.assertEqual(
                inputs["port.c:1"]["INFINITE"],
                {
                    "file": header.as_posix(),
                    "line": 1,
                    "value": "0xffffffff",
                    "function": False,
                    "use": "wait(INFINITE);",
                    "unresolved": False,
                },
            )
            self.assertEqual(inputs["port.c:2"]["INFINITE"]["file"], "port.c")
            self.assertNotIn("port.c:3", inputs)

    def test_unsigned_operand_connects_sdk_and_preserves_raw_patch_responsibility(self):
        with tempfile.TemporaryDirectory() as temporary:
            _root, header, _, record = self.fixture(Path(temporary).resolve())
            definition = {
                "file": header.as_posix(),
                "line": 1,
                "value": "0xffffffff",
                "function": False,
                "use": "configASSERT(wait(INFINITE) == 0U);",
            }
            scope = {
                "sdkHeaders": [record],
                "sdkMacroInputs": {
                    "kernel/port.c": {"kernel/port.c:54": {"INFINITE": definition}}
                },
            }
            raw = self.diagnostic()
            rows = [deepcopy(raw)]
            token = {
                "file": "kernel/port.c",
                "line": 54,
                "column": 5,
                "literal": "0xffffffff",
            }
            result = c_sdk.classify(rows, scope, [token, token])
            self.assertEqual(
                {
                    k: v
                    for k, v in rows[0].items()
                    if k not in {"sourceOrigins", "sourceCategory"}
                },
                raw,
            )
            self.assertEqual(rows[0]["sourceOrigins"][0]["kind"], "unsigned-literal")
            self.assertEqual(rows[0]["sourceCategory"], "sdk")
            self.assertEqual(result["unclassifiedDiagnosticKeys"], 0)
            self.assertEqual(result["sdkDiagnosticKeys"], 1)
            self.assertTrue(result["complete"])
            # A project #line can spoof an SDK path; retain unresolved attribution.
            scope["sdkLineDirectives"] = True
            result = c_sdk.classify(rows, scope, [token])
            self.assertFalse(result["macroTraceComplete"])
            self.assertFalse(result["complete"])
            self.assertEqual(rows[0]["sourceCategory"], "unclassified")
            scope.pop("sdkLineDirectives")
            # An identical project literal on the report line cannot be blamed on SDK.
            definition["use"] = "configASSERT(INFINITE == 0xffffffff);"
            c_sdk.classify(rows, scope, [token])
            self.assertEqual(rows[0]["sourceCategory"], "unclassified")
            definition["use"] = "configASSERT(wait(INFINITE) == 0U);"
            # No operand receipt: input evidence remains, exact causality is not claimed.
            c_sdk.classify(rows, scope, [])
            self.assertEqual(rows[0]["sourceOrigins"][0]["kind"], "macro-input")
            # A second TU gives the same name a project definition: no SDK-only operand.
            scope["sdkMacroInputs"]["other.c"] = {
                "kernel/port.c:54": {"INFINITE": {**definition, "file": "own.h"}}
            }
            c_sdk.classify(rows, scope, [token])
            self.assertEqual(rows[0]["sourceOrigins"][0]["kind"], "macro-input")
            scope["sdkHeaders"][0]["category"] = "unclassified"
            result = c_sdk.classify(rows, scope, [token])
            self.assertEqual(result["unclassifiedDiagnosticKeys"], 1)
            self.assertFalse(result["complete"])

    def test_transitive_project_macro_competitors_fall_back_but_real_wait_stays_precise(
        self,
    ):
        with tempfile.TemporaryDirectory() as temporary:
            root, header, _packages, record = self.fixture(Path(temporary).resolve())
            source = root / "kernel/port.c"
            source.parent.mkdir()
            cases = [
                (
                    "#define OWN_LITERAL 0xffffffff\n#define OWN_ALIAS OWN_LITERAL\n",
                    "consume(INFINITE, OWN_ALIAS);",
                    "OWN_ALIAS",
                    "unclassified",
                ),
                (
                    "#define OWN_ALIAS ((MISSING_LITERAL))\n",
                    "consume(INFINITE, OWN_ALIAS);",
                    "OWN_ALIAS",
                    "unclassified",
                ),
                (
                    "#define OWN_ALIAS MISSING_LITERAL\n",
                    "consume(INFINITE, OWN_ALIAS);",
                    "OWN_ALIAS",
                    "unclassified",
                ),
                (
                    "#define OWN_ALIAS OWN_CYCLE\n#define OWN_CYCLE OWN_ALIAS\n",
                    "consume(INFINITE, OWN_ALIAS);",
                    "OWN_ALIAS",
                    "unclassified",
                ),
                (
                    "#define OWN_LITERAL 3U\n#define OWN_ALIAS OWN_LITERAL\n",
                    "consume(INFINITE, OWN_ALIAS);",
                    "INFINITE",
                    "sdk",
                ),
                (
                    "#define configASSERT(x) if (!(x)) Os_HostAssertFailed(__FILE__, __LINE__)\n",
                    "configASSERT( WaitForSingleObject( xObject, INFINITE ) == 0U );",
                    "configASSERT",
                    "sdk",
                ),
            ]
            for definitions, use, operand, expected in cases:
                with self.subTest(use=use, definitions=definitions):
                    source.write_text("\n" * 53 + use + "\n")
                    text = (
                        f'# 1 "{header.as_posix()}" 1\n#define INFINITE 0xffffffff\n'
                        f'# 1 "{source.as_posix()}" 2\n'
                        + definitions
                        + f'# 54 "{source.as_posix()}"\nexpanded;\n'
                    )
                    inputs = c_sdk.preprocessing(
                        text, root, {"INFINITE", "OWN_ALIAS", "configASSERT"}
                    )
                    scope = {
                        "sdkHeaders": [record],
                        "sdkMacroInputs": {"kernel/port.c": inputs},
                    }
                    raw = self.diagnostic()
                    raw["locations"][0]["column"] = str(use.index(operand) + 1)
                    rows = [deepcopy(raw)]
                    token = {
                        "file": "kernel/port.c",
                        "line": 54,
                        "column": use.index(operand) + 1,
                        "literal": "0xffffffff",
                    }
                    result = c_sdk.classify(rows, scope, [token])
                    self.assertEqual(rows[0]["sourceCategory"], expected, rows)
                    self.assertEqual(result["complete"], expected == "sdk")
                    self.assertEqual(
                        {
                            k: v
                            for k, v in rows[0].items()
                            if k not in {"sourceOrigins", "sourceCategory"}
                        },
                        raw,
                    )
                    if "OWN_LITERAL" in definitions:
                        self.assertIn("OWN_LITERAL", inputs["kernel/port.c:54"])
                    if expected == "unclassified":
                        self.assertFalse(
                            any(
                                origin["kind"] == "unsigned-literal"
                                for origin in rows[0]["sourceOrigins"]
                            )
                        )

    def test_typed_sdk_exception_alias_retains_the_original_unsigned_literal(self):
        with tempfile.TemporaryDirectory() as temporary:
            root, header, _packages, record = self.fixture(Path(temporary).resolve())
            source = root / "kernel/port.c"
            source.parent.mkdir()
            source.write_text("\n" * 53 + "consume(EXCEPTION_ACCESS_VIOLATION);\n")
            text = (
                f'# 1 "{header.as_posix()}"\n'
                "#define STATUS_ACCESS_VIOLATION ((DWORD)0xC0000005)\n"
                "#define EXCEPTION_ACCESS_VIOLATION STATUS_ACCESS_VIOLATION\n"
                f'# 54 "{source.as_posix()}"\nconsume(((DWORD)0xC0000005));\n'
            )
            inputs = c_sdk.preprocessing(text, root, {"EXCEPTION_ACCESS_VIOLATION"})
            rows = [self.diagnostic()]
            token = {
                "file": "kernel/port.c",
                "line": 54,
                "column": 5,
                "literal": "3221225477",
            }
            result = c_sdk.classify(
                rows,
                {"sdkHeaders": [record], "sdkMacroInputs": {"kernel/port.c": inputs}},
                [token],
            )
            self.assertTrue(result["complete"])
            self.assertEqual(rows[0]["sourceCategory"], "sdk")
            origin = next(
                o for o in rows[0]["sourceOrigins"] if o["kind"] == "unsigned-literal"
            )
            self.assertEqual(
                (origin["macro"], origin["value"]),
                ("STATUS_ACCESS_VIOLATION", "((DWORD)0xC0000005)"),
            )
            self.assertTrue(rows[0]["patched"])

    def test_verified_compiler_predefines_are_separate_from_sdk_and_project_macros(
        self,
    ):
        with tempfile.TemporaryDirectory() as temporary:
            root, _header, _packages, record = self.fixture(Path(temporary).resolve())
            source = root / "kernel/port.c"
            source.parent.mkdir()
            source.write_text("\n" * 53 + "store(cell, value, __ATOMIC_SEQ_CST);\n")
            text = (
                '# 0 "<built-in>"\n#define __ATOMIC_SEQ_CST 5\n'
                f'# 54 "{source.as_posix()}"\nstore(cell, value, 5);\n'
            )
            inputs = c_sdk.preprocessing(text, root, {"__ATOMIC_SEQ_CST"})
            scope = {
                "target": TARGET,
                "sdkHeaders": [record],
                "sdkMacroInputs": {"kernel/port.c": inputs},
                "compilerDiscoveredDefines": {
                    "kernel/port.c": ["-D__ATOMIC_SEQ_CST=5"]
                },
                "compilerSemanticInputs": {
                    "machine": "x86_64-w64-mingw32",
                    "release": "16.1.0",
                    "predefines": ["#define __ATOMIC_SEQ_CST 5"],
                },
            }
            rows = [self.diagnostic()]
            rows[0]["id"] = "misra-c2012-17.3"
            raw = deepcopy(rows[0])
            result = c_sdk.classify(rows, scope, [], root)
            self.assertTrue(result["complete"])
            self.assertEqual(result["sdkDiagnosticKeys"], 0)
            self.assertEqual(result["compilerPredefineDiagnosticKeys"], 1)
            self.assertEqual(rows[0]["sourceCategory"], "project-patch")
            self.assertEqual(
                rows[0]["sourceOrigins"][0]["category"], "compiler-predefine"
            )
            self.assertNotIn("headerKey", rows[0]["sourceOrigins"][0])
            self.assertEqual(
                {
                    k: v
                    for k, v in rows[0].items()
                    if k not in {"sourceOrigins", "sourceCategory"}
                },
                raw,
            )
            # Neither a familiar prefix nor an identical project definition is evidence.
            for definitions, origin in (
                ([], "<built-in>"),
                (["#define __ATOMIC_SEQ_CST 7"], "<built-in>"),
                (["#define __ATOMIC_SEQ_CST 5"], "kernel/port.c"),
            ):
                scope["compilerSemanticInputs"]["predefines"] = definitions
                inputs["kernel/port.c:54"]["__ATOMIC_SEQ_CST"]["file"] = origin
                result = c_sdk.classify(rows, scope, [], root)
                self.assertFalse(result["complete"])
                self.assertEqual(result["compilerPredefineDiagnosticKeys"], 0)
                self.assertEqual(result["unclassifiedDiagnosticKeys"], 1)

    def test_macro_replacement_references_are_not_claimed_as_expansions(self):
        with tempfile.TemporaryDirectory() as temporary:
            root, header, _packages, record = self.fixture(Path(temporary).resolve())
            source = root / "kernel/port.c"
            source.parent.mkdir()
            source.write_text("#define LIMIT UINT64_C(1)\n")
            text = (
                f'# 1 "{header.as_posix()}" 1\n#define UINT64_C(c) c ## UL\n'
                f'# 1 "{source.as_posix()}" 2\n#define LIMIT UINT64_C(1)\n'
            )
            inputs = c_sdk.preprocessing(text, root, {"LIMIT", "UINT64_C"})
            self.assertTrue(inputs["kernel/port.c:1"]["UINT64_C"]["reference"])
            self.assertNotIn("LIMIT", inputs["kernel/port.c:1"])
            row = self.diagnostic()
            row.update(id="misra-c2012-2.5", patched=False)
            row["locations"][0].update(line="1", column="0")
            rows = [row]
            result = c_sdk.classify(
                rows,
                {"sdkHeaders": [record], "sdkMacroInputs": {"kernel/port.c": inputs}},
                [],
            )
            self.assertTrue(result["complete"])
            self.assertEqual(rows[0]["sourceCategory"], "project")
            self.assertEqual(rows[0]["sourceOrigins"][0]["kind"], "macro-reference")
            # Reference evidence cannot prove which expanded R7.2 operand caused a report.
            row["id"] = "misra-c2012-7.2"
            token = {
                "file": "kernel/port.c",
                "line": 1,
                "column": 0,
                "literal": "0xffffffff",
            }
            result = c_sdk.classify(
                rows,
                {"sdkHeaders": [record], "sdkMacroInputs": {"kernel/port.c": inputs}},
                [token],
            )
            self.assertFalse(result["complete"])
            self.assertEqual(rows[0]["sourceCategory"], "unclassified")

    def test_integer_operand_proof_excludes_string_char_and_floating_tokens(self):
        self.assertEqual(
            c_sdk.integer_literals("0xffffffff 4294967295U 077L"), {4294967295, 63}
        )
        self.assertEqual(
            c_sdk.integer_literals(
                "\"4294967295\" '1' 4294967295.0 1e+4294967295 0x1p+4294967295"
            ),
            set(),
        )

    def test_multiline_macro_argument_without_operand_origin_is_explicitly_unresolved(
        self,
    ):
        with tempfile.TemporaryDirectory() as temporary:
            root, header, _packages, record = self.fixture(Path(temporary).resolve())
            source = root / "kernel/port.c"
            source.parent.mkdir()
            for use, expected in [
                ("configASSERT(\n    INFINITE == 0U);", "unclassified"),
                ("configASSERT(0xffffffff);", "project-patch"),
            ]:
                source.write_text("\n" * 53 + use + "\n")
                text = (
                    f'# 1 "{header.as_posix()}" 1\n#define INFINITE 0xffffffff\n'
                    f'# 1 "{source.as_posix()}"\n#define configASSERT(x) if (!(x)) stop()\n'
                    f'# 54 "{source.as_posix()}"\nexpanded;\n'
                )
                inputs = c_sdk.preprocessing(text, root, {"configASSERT", "INFINITE"})
                rows = [self.diagnostic()]
                token = {
                    "file": "kernel/port.c",
                    "line": 54,
                    "column": 5,
                    "literal": "0xffffffff",
                }
                result = c_sdk.classify(
                    rows,
                    {
                        "sdkHeaders": [record],
                        "sdkMacroInputs": {"kernel/port.c": inputs},
                    },
                    [token],
                )
                self.assertEqual(rows[0]["sourceCategory"], expected)
                self.assertEqual(result["complete"], expected != "unclassified")
                self.assertEqual(rows[0]["sourceOrigins"], [])

    def test_multiline_replacement_reference_uses_actual_logical_definition(self):
        with tempfile.TemporaryDirectory() as temporary:
            root, header, _packages, record = self.fixture(Path(temporary).resolve())
            source = root / "kernel/port.c"
            source.parent.mkdir()
            source.write_text("#define LIMIT \\\n    UINT64_C(1)\n")
            text = (
                f'# 1 "{header.as_posix()}" 1\n#define UINT64_C(c) c ## UL\n'
                f'# 1 "{source.as_posix()}"\n#define LIMIT UINT64_C(1)\n'
            )
            inputs = c_sdk.preprocessing(text, root, {"LIMIT", "UINT64_C"})
            self.assertIn("UINT64_C", inputs["kernel/port.c:1"])
            row = self.diagnostic()
            row.update(id="misra-c2012-2.5", patched=False)
            row["locations"][0].update(line="1", column="0")
            result = c_sdk.classify(
                [row],
                {"sdkHeaders": [record], "sdkMacroInputs": {"kernel/port.c": inputs}},
                [],
            )
            self.assertTrue(result["complete"])
            self.assertEqual(row["sourceOrigins"][0]["kind"], "macro-reference")

    def test_missing_macro_trace_cannot_claim_complete_coverage(self):
        with tempfile.TemporaryDirectory() as temporary:
            root, _header, _packages, record = self.fixture(Path(temporary).resolve())
            source = root / "kernel/port.c"
            source.parent.mkdir()
            source.write_text("\n" * 53 + "configASSERT(wait(INFINITE) == 0U);\n")
            scope = {
                "target": TARGET,
                "sdkHeaders": [record],
                "sdkMacroInputs": {},
                "compilerDiscoveredDefines": {
                    "kernel/port.c": ["-DINFINITE=0xffffffff"]
                },
            }
            rows = [self.diagnostic()]
            result = c_sdk.classify(rows, scope, [], root)
            self.assertFalse(result["complete"])
            self.assertEqual(result["unclassifiedDiagnosticKeys"], 1)
            self.assertEqual(rows[0]["sourceCategory"], "unclassified")
            self.assertEqual(rows[0]["sourceOrigins"][0]["kind"], "unresolved-macro")
            # Comment/string spellings do not create SDK macro uses.
            source.write_text(
                "\n" * 53 + 'own(); /* INFINITE */ const char *s = "INFINITE";\n'
            )
            result = c_sdk.classify(rows, scope, [], root)
            self.assertEqual(rows[0]["sourceOrigins"], [])
            self.assertEqual(result["unclassifiedDiagnosticKeys"], 0)

    def test_unknown_header_fallback_is_visible_even_without_diagnostics(self):
        with tempfile.TemporaryDirectory() as temporary:
            root, header, _, _ = self.fixture(Path(temporary).resolve())
            unknown = c_sdk.header_identity(
                header, root, TARGET, "x86_64-w64-mingw32", {}
            )
            result = c_sdk.classify([], {"sdkHeaders": [unknown]}, [])
            self.assertEqual(result["unclassifiedHeaders"], 1)
            self.assertFalse(result["complete"])
            self.assertFalse(c_sdk.classify([], {}, [])["complete"])

    def test_msys_manifest_comes_from_selected_installation_and_verifies_bytes(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary).resolve()
            compiler = base / "mingw64/bin/gcc.exe"
            compiler.parent.mkdir(parents=True)
            package = base / "var/lib/pacman/local/headers-15.0.0-1"
            package.mkdir(parents=True)
            (package / "desc").write_text(
                "%NAME%\nmingw-w64-x86_64-headers\n\n%VERSION%\n15.0.0-1\n\n"
            )
            with gzip.open(package / "mtree", "wt") as stream:
                stream.write(
                    "./.BUILDINFO type=file sha256digest=" + "b" * 64 + "\n"
                    "./.PKGINFO type=file sha256digest=" + "c" * 64 + "\n"
                    "./mingw64/include/alias.h type=link link=winbase.h\n"
                    "./mingw64/include/winbase.h type=file sha256digest="
                    + "a" * 64
                    + "\n"
                )
            records = c_sdk.msys_headers(compiler)
            self.assertEqual(len(records), 2)
            self.assertEqual(records[str(base / "mingw64/include/alias.h")]["algorithm"],
                             "symlink")
            self.assertEqual(
                records[str(base / "mingw64/include/winbase.h")]["expected"], "a" * 64
            )
            self.assertEqual(
                records[str(base / "mingw64/include/winbase.h")]["version"], "15.0.0-1"
            )
            self.assertEqual(c_sdk.msys_headers(base / "other/bin/gcc.exe"), {})

    def test_debian_provider_package_version_and_architecture_are_explicit(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            status, info = base / "status", base / "info"
            info.mkdir()
            status.write_text(
                "Package: libc6-dev\nStatus: install ok installed\nArchitecture: amd64\nVersion: 2.39-1\n\n"
                "Package: unknown-sdk\nStatus: install ok installed\nArchitecture: amd64\nVersion: 1\n\n"
            )
            for name in ("libc6-dev", "unknown-sdk"):
                (info / (name + ":amd64.md5sums")).write_text(
                    "a" * 32 + "  usr/include/pthread.h\n"
                )
            records = c_sdk.debian_headers(status, info)
            self.assertEqual(
                records[str(Path("/") / "usr/include/pthread.h")]["provider"],
                "libc6-dev",
            )
            self.assertEqual(
                records[str(Path("/") / "usr/include/pthread.h")]["version"], "2.39-1"
            )
            (info / "libc6-dev:amd64.list").write_text("/usr/include/sdk-alias.h\n")
            with patch.object(Path, "is_symlink", autospec=True, side_effect=lambda path:
                              path.as_posix().endswith("/sdk-alias.h")), \
                    patch.object(Path, "readlink", return_value=Path("pthread.h")):
                linked = c_sdk.debian_headers(status, info)
            self.assertEqual(linked[str(Path("/usr/include/sdk-alias.h"))]["algorithm"], "symlink")
            self.assertEqual(linked[str(Path("/usr/include/sdk-alias.h"))]["expected"], "pthread.h")
            status.write_text(status.read_text().replace("amd64", "arm64"))
            self.assertEqual(c_sdk.debian_headers(status, info), {})

    def test_environment_records_every_file_and_the_search_space_decides_identity(self):
        with tempfile.TemporaryDirectory() as temporary:
            _root, header, packages, record = self.fixture(Path(temporary).resolve())
            unused = header.with_name("unused.h")
            unused.write_bytes(b"#define UNUSED_VALUE 1\n")
            package = {**packages[str(header)], "header": "mingw64/include/unused.h",
                       "expected": hashlib.sha256(unused.read_bytes()).hexdigest()}
            packages[str(unused)] = package
            library = header.parents[1] / "lib/libwinpthread.a"
            library.parent.mkdir()
            library.write_bytes(b"archive 1\n")
            packages[str(library)] = {**package, "header": "mingw64/lib/libwinpthread.a",
                                      "expected": hashlib.sha256(library.read_bytes()).hexdigest()}
            before = c_sdk.environment_identity(packages)
            self.assertEqual(before["files"], 3)
            scope = {"target": TARGET, **self.search_inputs(header),
                     "sdkHeaders": [record], "sdkTranslationUnits": {"main.c": [header.as_posix()]},
                     "sdkMacroInputs": {}}
            with patch.object(c_sdk, "msys_headers", return_value=packages):
                semantic_before = c_sdk.semantic(scope)
            files = scope["sdkInventory"]["files"]
            self.assertEqual([name.rsplit("/", 1)[1] for name in files],
                             ["unused.h", "winbase.h"])
            self.assertEqual([row["header"] for row in files.values()],
                             ["mingw64/include/unused.h", "mingw64/include/winbase.h"])
            library.write_bytes(b"archive 2\n")
            packages[str(library)]["expected"] = hashlib.sha256(library.read_bytes()).hexdigest()
            # A library outside the include search space is recorded, not part of the identity.
            with patch.object(c_sdk, "msys_headers", return_value=packages):
                self.assertEqual(semantic_before, c_sdk.semantic(scope))
            self.assertNotEqual(c_sdk.environment_identity(packages)["sha256"], before["sha256"])
            # An unopened header the compiler can find decides the identity.
            unused.write_bytes(b"#define UNUSED_VALUE 2\n")
            with self.assertRaisesRegex(ValueError,
                                        "SDK environment differs from provider original"):
                c_sdk.environment_identity(packages)
            package["expected"] = hashlib.sha256(unused.read_bytes()).hexdigest()
            after = c_sdk.environment_identity(packages)
            self.assertNotEqual(before["sha256"], after["sha256"])
            with patch.object(c_sdk, "msys_headers", return_value=packages):
                self.assertNotEqual(semantic_before, c_sdk.semantic(scope))
            self.assertEqual(scope["sdkEnvironment"], after)
            relocated = {}
            for index, (name, record) in enumerate(packages.items()):
                path = Path(temporary) / f"relocated-{index}.h"
                path.write_bytes(Path(name).read_bytes())
                relocated[str(path)] = record
            self.assertEqual(c_sdk.environment_identity(relocated), after)
            unused.unlink()
            with self.assertRaises(FileNotFoundError):
                c_sdk.environment_identity(packages)
            with self.assertRaisesRegex(ValueError, "SDK environment provider inventory missing"):
                c_sdk.environment_identity({})

    def test_identity_ignores_package_revision_but_not_header_bytes_path_or_provider(self):
        with tempfile.TemporaryDirectory() as temporary:
            root, header, packages, record = self.fixture(Path(temporary).resolve())

            def identity(**changes):
                package = {**packages[str(header)], **changes}
                row = c_sdk.header_identity(
                    header, root, TARGET, "x86_64-w64-mingw32", {str(header): package}
                )
                scope = {"sdkHeaders": [row], "sdkTranslationUnits": {"main.c": [row["path"]]},
                         "sdkMacroInputs": {}, "sdkInventory": {"files": {}, "links": {}}}
                return row, c_sdk.semantic_inputs(scope)

            _, base = identity()
            self.assertNotIn("environment", base)
            self.assertNotIn("version", base["headers"][0])
            revised, revised_inputs = identity(version="15.0.1-1")
            self.assertEqual(revised["version"], "15.0.1-1")
            self.assertEqual(revised["key"], record["key"])
            self.assertEqual(revised_inputs, base)
            self.assertEqual(c_sdk.header_key(record), record["key"])
            for changes in ({"provider": "mingw-w64-x86_64-crt"},
                            {"header": "mingw64/include/other.h"}):
                with self.subTest(changes=changes):
                    row, inputs = identity(**changes)
                    self.assertNotEqual(row["key"], record["key"])
                    self.assertNotEqual(inputs, base)
            # Same provider path and package digest, different installed bytes.
            header.write_bytes(b"#define INFINITE 0x7fffffff\n")
            changed = c_sdk.header_identity(
                header, root, TARGET, "x86_64-w64-mingw32", packages
            )
            self.assertNotEqual(changed["sha256"], record["sha256"])
            self.assertNotEqual(changed["key"], record["key"])

    def test_include_search_keeps_the_effective_order_relative_to_the_provider_root(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            for name in ("user", "extra", "lib/include", "include"):
                (root / name).mkdir(parents=True)
            log = (
                "ignoring nonexistent directory \"absent\"\n"
                '#include "..." search starts here:\n user\n'
                "#include <...> search starts here:\n"
                f" {(root / 'extra').as_posix()}\n lib/include\n include\n"
                "End of search list.\n"
            )
            search = c_sdk.include_search(log, root, root, {"CPATH": "/extra", "OTHER": "x"})
            self.assertEqual(search, {
                "quote": ["user"],
                "system": ["extra", "lib/include", "include"],
                "environment": {"CPATH": "/extra", "C_INCLUDE_PATH": None},
            })
            # Directories outside the provider root keep their absolute name.
            inner = root / "include"
            outside = c_sdk.include_search(log, root, inner, {})
            self.assertEqual(outside["system"][2], ".")
            self.assertEqual(outside["system"][0], (root / "extra").as_posix())
            with self.assertRaisesRegex(ValueError, "no system include paths"):
                c_sdk.include_search("#include <...> search starts here:\nEnd of search list.\n",
                                     root, root, {})

    def test_include_search_reads_the_real_mingw_output_shape(self):
        # compiler-headers.stderr.log of the Windows c-analysis job (run 44343351546):
        # CRLF line ends, empty quote section, and unnormalized "bin/../lib" segments.
        # Only the install prefix is replaced by a directory that exists on this host.
        real = (
            '#include "..." search starts here:\r\n'
            "#include <...> search starts here:\r\n"
            " PREFIX/mingw64/bin/../lib/gcc/x86_64-w64-mingw32/16.1.0/include\r\n"
            " PREFIX/mingw64/bin/../lib/gcc/x86_64-w64-mingw32/16.1.0/../../../../include\r\n"
            " PREFIX/mingw64/bin/../lib/gcc/x86_64-w64-mingw32/16.1.0/include-fixed\r\n"
            "End of search list.\r\n"
            "COMPILER_PATH=PREFIX/mingw64/bin/../lib/gcc/x86_64-w64-mingw32/16.1.0/;PREFIX/x\r\n"
        )
        with tempfile.TemporaryDirectory() as temporary:
            prefix = Path(temporary).resolve() / "msys64"
            for name in ("bin", "lib/gcc/x86_64-w64-mingw32/16.1.0/include",
                         "lib/gcc/x86_64-w64-mingw32/16.1.0/include-fixed", "include"):
                (prefix / "mingw64" / name).mkdir(parents=True)
            compiler = prefix / "mingw64/bin/gcc.exe"
            root = c_sdk.provider_root(compiler, True)
            self.assertEqual(root.as_posix(), prefix.as_posix())
            search = c_sdk.include_search(
                real.replace("PREFIX", prefix.as_posix()), prefix.parent, root, {})
            self.assertEqual(search, {
                "quote": [],
                "system": ["mingw64/lib/gcc/x86_64-w64-mingw32/16.1.0/include",
                           "mingw64/include",
                           "mingw64/lib/gcc/x86_64-w64-mingw32/16.1.0/include-fixed"],
                "environment": {"CPATH": None, "C_INCLUDE_PATH": None}})
            self.assertEqual(c_sdk.provider_root("/usr/bin/gcc", False), PurePosixPath("/"))

    def test_names_follow_the_target_path_syntax_not_the_running_host(self):
        windows = c_sdk.provider_root("C:\\msys64\\mingw64\\bin\\gcc.exe", True)
        self.assertEqual(windows, PureWindowsPath("C:/msys64"))
        for path, expected in (
                ("C:\\msys64\\mingw64\\include", "mingw64/include"),
                ("c:/MSYS64/mingw64/lib/gcc/x86_64-w64-mingw32/16.1.0/include",
                 "mingw64/lib/gcc/x86_64-w64-mingw32/16.1.0/include"),
                # Outside the root, a drive-qualified directory keeps its own name.
                ("C:/mingw64/include", "C:/mingw64/include"),
                ("D:\\a\\work\\include", "D:/a/work/include")):
            with self.subTest(path=path):
                self.assertEqual(c_sdk.relative_name(path, windows), expected)
        # A link that leaves the provider root says so explicitly.
        self.assertEqual(c_sdk.link_target("C:\\msys64\\mingw64\\include", windows),
                         "mingw64/include")
        self.assertEqual(c_sdk.link_target("D:\\work\\include", windows),
                         "outside:D:/work/include")
        posix = c_sdk.provider_root("/usr/bin/gcc", False)
        self.assertEqual(c_sdk.relative_name("/usr/include/stdio.h", posix), "usr/include/stdio.h")
        self.assertEqual(c_sdk.relative_name("C:/usr/include", posix), "C:/usr/include")

    def test_recorded_search_directories_are_rebuilt_in_the_target_syntax(self):
        windows = PureWindowsPath("C:/msys64")
        search = {"quote": [], "system": [
            "mingw64/lib/gcc/x86_64-w64-mingw32/16.1.0/include", "mingw64/include",
            "C:/mingw64/include"]}
        self.assertEqual(
            [path.as_posix() for path in c_sdk.search_directories(search, windows)],
            ["C:/msys64/mingw64/lib/gcc/x86_64-w64-mingw32/16.1.0/include",
             "C:/msys64/mingw64/include", "C:/mingw64/include"])
        posix = PurePosixPath("/")
        self.assertEqual(
            [path.as_posix() for path in c_sdk.search_directories(
                {"quote": ["u"], "system": ["usr/include", "/opt/x"]}, posix)],
            ["/u", "/usr/include", "/opt/x"])

    def test_inventory_validation_names_every_missing_or_unusable_record(self):
        good = {"header": "usr/include/a.h", "provider": "libc6-dev", "algorithm": "md5",
                "expected": "e" * 32, "sha256": "f" * 64}
        link = {**good, "algorithm": "symlink", "expected": "b.h", "sha256": None}
        opened = {"category": "sdk", "header": "usr/include/a.h", "sha256": "f" * 64}

        def scope(files, **changes):
            inventory = {"format": "sdk-search-inventory-v1", "files": files, "links": {},
                         **changes}
            return {"sdkInventory": inventory, "sdkHeaders": [opened]}

        c_sdk.validate_inventory(scope({"usr/include/a.h": good, "usr/include/l.h": link}))
        # No opened SDK header to anchor on: emptiness alone must refuse.
        for broken in ({}, {"usr/include/a.h": {**good, "sha256": None}},
                       {"usr/include/a.h": {**good, "extra": 1}},
                       {"usr/include/a.h": {**good, "provider": ""}}):
            with self.subTest(files=broken), \
                    self.assertRaisesRegex(ValueError, "inventory missing, empty or incomplete"):
                c_sdk.validate_inventory({"sdkInventory": scope(broken)["sdkInventory"],
                                          "sdkHeaders": []})
        for links in ({"inc/l": {"kind": "dir"}}, {"inc/l": {"kind": "loop", "target": "inc"}},
                      {"inc/l": {"kind": "dir", "target": ""}}, {"inc/l": "inc"}):
            with self.subTest(links=links), \
                    self.assertRaisesRegex(ValueError, "inventory missing, empty or incomplete"):
                c_sdk.validate_inventory(scope({"usr/include/a.h": good}, links=links))
        c_sdk.validate_inventory(scope({"usr/include/a.h": good}, links={
            "inc/l": {"kind": "dangling", "target": "outside:D:/x"}}))
        with self.assertRaisesRegex(ValueError, "inventory missing, empty or incomplete"):
            c_sdk.validate_inventory({"sdkHeaders": []})

    def test_a_directory_link_is_followed_and_recorded_as_symlink_and_as_junction(self):
        for style in ("symlink", "junction"):
            with self.subTest(style=style), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary).resolve()
                path = root / "elsewhere/d.h"
                path.parent.mkdir()
                path.write_bytes(b"d\n")
                records = [(str(path), {
                    "provider": "libc6-dev", "version": "9", "header": "elsewhere/d.h",
                    "algorithm": "md5", "expected": "e" * 32,
                    "sha256": hashlib.sha256(b"d\n").hexdigest()})]
                (root / "include").mkdir()
                make_link(self, root / "include/linked", "../elsewhere", directory=True,
                          junction=style == "junction")
                inventory = c_sdk.search_inventory(records, [root / "include"], root)
                self.assertEqual(list(inventory["files"]), ["include/linked/d.h"])
                self.assertEqual(inventory["links"], {
                    "include/linked": {"kind": "dir", "target": "elsewhere"}})

    def test_an_unusable_link_is_dangling(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            (root / "include").mkdir()
            make_link(self, root / "include/gone.h", "missing/target.h", directory=False)
            # A link that loops back on itself cannot be resolved at all.
            make_link(self, root / "include/loop1", "loop2", directory=False)
            make_link(self, root / "include/loop2", "loop1", directory=False)
            make_link(self, root / "include/self", "self", directory=False)
            events = list(c_sdk.walk_search_directory(root / "include", set()))
            self.assertEqual(
                [(kind, Path(path).name, rest[1]) for kind, path, *rest in events],
                [("link", "gone.h", "dangling"), ("link", "loop1", "dangling"),
                 ("link", "loop2", "dangling"), ("link", "self", "dangling")])
            # The target is the link's own, as written, so that an unresolvable link is named.
            self.assertEqual(
                [Path(rest[0]).name for _kind, _path, *rest in events],
                ["target.h", "loop2", "loop1", "self"])
            inventory = c_sdk.search_inventory([], [root / "include"], root)
            # Collection completes; links to nothing are no provider's concern.
            self.assertEqual(inventory["links"], {})
            self.assertEqual(inventory["files"], {})
    def test_link_stat_swallows_only_unresolvable_target_errors(self):
        invalid_name = OSError(errno.EINVAL, "invalid name")
        invalid_name.winerror = 123
        windows_loop = OSError(errno.EINVAL, "cannot resolve filename")
        windows_loop.winerror = 1921
        windows_denied = OSError(errno.EACCES, "access denied")
        windows_denied.winerror = 5
        unresolvable = (OSError(errno.ELOOP, "link loop"), invalid_name, windows_loop)
        failures = (OSError(errno.EACCES, "access denied"), OSError(errno.EIO, "I/O error"),
                    OSError(errno.EINVAL, "invalid argument"), windows_denied)
        for error in (*unresolvable, *failures):
            for link in (False, True):
                with self.subTest(error=error, link=link):
                    entry = Mock()
                    entry.is_dir.side_effect = error
                    if link and error in unresolvable:
                        self.assertIsNone(c_sdk.entry_kind(entry, link))
                    else:
                        with self.assertRaises(OSError) as raised:
                            c_sdk.entry_kind(entry, link)
                        self.assertIs(raised.exception, error)

    def test_only_links_that_lead_to_provider_files_count(self):
        files = {"usr/include/stdio.h": {"header": "usr/include/stdio.h"},
                 "usr/include/x86_64-linux-gnu/bits/a.h": {
                     "header": "usr/include/x86_64-linux-gnu/bits/a.h"}}
        links = {
            "to the file": {"kind": "file", "target": "usr/include/stdio.h"},
            "to a directory above provider files": {"kind": "dir", "target": "usr/include"},
            "to a directory far above them": {"kind": "dir", "target": "usr"},
            "to the root": {"kind": "dir", "target": "."},
            "to an alias of such a directory": {"kind": "alias",
                                                "target": "usr/include/x86_64-linux-gnu"},
            "clang": {"kind": "dir", "target": "usr/lib/llvm-16/lib/clang/16/include"},
            "ncurses": {"kind": "file", "target": "usr/include/curses.h"},
            "sibling by prefix": {"kind": "dir", "target": "usr/include-extra"},
            "outside": {"kind": "dir", "target": "outside:/opt/x"},
        }
        kept = set(c_sdk.provider_links(links, files, PurePosixPath("/")))
        self.assertEqual(kept, {"to the file", "to a directory above provider files",
                                "to a directory far above them", "to the root",
                                "to an alias of such a directory"})
        # Windows compares names without regard to case.
        windows = c_sdk.provider_links(
            {"x": {"kind": "dir", "target": "mingw64/Include"}},
            {"k": {"header": "mingw64/include/stdio.h"}}, PureWindowsPath("C:/msys64"))
        self.assertEqual(list(windows), ["x"])
        self.assertEqual(c_sdk.provider_links(
            {"x": {"kind": "dir", "target": "mingw64/Include"}},
            {"k": {"header": "mingw64/include/stdio.h"}}, PurePosixPath("/")), {})

    def test_extended_length_prefixes_do_not_reach_the_names(self):
        windows = PureWindowsPath("C:/msys64")
        self.assertEqual(c_sdk.plain_path("\\\\?\\C:\\msys64\\mingw64"), "C:\\msys64\\mingw64")
        self.assertEqual(c_sdk.plain_path("\\\\?\\UNC\\host\\share\\x"), "\\\\host\\share\\x")
        self.assertEqual(c_sdk.plain_path("/usr/include"), "/usr/include")
        self.assertEqual(c_sdk.relative_name("\\\\?\\C:\\msys64\\mingw64\\include", windows),
                         "mingw64/include")
        self.assertEqual(c_sdk.link_target("\\\\?\\D:\\x\\include", windows),
                         "outside:D:/x/include")

    def test_search_inventory_records_every_link_and_enters_each_real_directory_once(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            files = {"include/a.h": "include/a.h", "include/sub/b.h": "include/sub/b.h",
                     "elsewhere/d.h": "elsewhere/d.h", "lib/libc.a": "lib/libc.a",
                     "include-extra/c.h": "include-extra/c.h"}
            records = []
            for name, header in files.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(name.encode())
                records.append((str(path), {
                    "provider": "libc6-dev", "version": "9", "header": header,
                    "algorithm": "md5", "expected": "e" * 32,
                    "sha256": hashlib.sha256(name.encode()).hexdigest()}))
            (root / "include/foreign.h").write_bytes(b"not from a provider\n")
            (root / "foreign-out.h").write_bytes(b"outside, not from a provider\n")
            links = {"include/linked": ("../elsewhere", True),    # first path into elsewhere
                     "include/two": ("../elsewhere", True),       # second path into elsewhere
                     "include/up": ("../include", True),          # back to the directory itself
                     "elsewhere/back": ("../include", True),
                     "include/parent": ("..", True),              # an ancestor of everything
                     "include/alias.h": ("../lib/libc.a", False),  # provider file, other place
                     "include/foreignlink.h": ("../foreign-out.h", False),
                     "include/dangling.h": ("missing", False)}
            for name, (target, directory) in links.items():
                make_link(self, root / name, target, directory=directory)
            inventory = c_sdk.search_inventory(records, [root / "include"], root)
            self.assertEqual(inventory["format"], "sdk-search-inventory-v1")
            # Foreign files, libraries not reached by a path and other directories stay out;
            # a directory below a link is listed under the path the compiler walks.
            self.assertEqual({name: row["header"] for name, row in inventory["files"].items()}, {
                "include/a.h": "include/a.h",
                "include/alias.h": "lib/libc.a",
                "include/linked/d.h": "elsewhere/d.h",
                "include/parent/include-extra/c.h": "include-extra/c.h",
                "include/parent/lib/libc.a": "lib/libc.a",
                "include/sub/b.h": "include/sub/b.h",
            })
            # Links to a file that is no provider's, or to nothing, are left out.
            self.assertEqual(inventory["links"], {
                "include/alias.h": {"kind": "file", "target": "lib/libc.a"},
                "include/linked": {"kind": "dir", "target": "elsewhere"},
                "include/linked/back": {"kind": "dir", "target": "include"},
                # Not entered a second time, still recorded: where the link leads decides.
                "include/two": {"kind": "dir", "target": "elsewhere"},
                "include/up": {"kind": "dir", "target": "include"},
                "include/parent": {"kind": "dir", "target": "."},
                "include/parent/elsewhere": {"kind": "alias", "target": "elsewhere"},
                "include/parent/include": {"kind": "alias", "target": "include"},
            })
            self.assertEqual(set(next(iter(inventory["files"].values()))),
                             {"header", "provider", "algorithm", "expected", "sha256"})
            self.assertEqual(c_sdk.search_inventory(records, [], root)["files"], {})
            # Opened headers outside every search directory are covered under their own path.
            opened = {"path": str(root / "include-extra/c.h"), "header": "include-extra/c.h",
                      "provider": "libc6-dev", "algorithm": "md5", "expected": "e" * 32,
                      "sha256": hashlib.sha256(b"include-extra/c.h").hexdigest()}
            covered = c_sdk.search_inventory(records, [root / "include"], root, [opened])
            self.assertEqual(covered["files"]["include-extra/c.h"]["header"], "include-extra/c.h")

    def test_environment_verifies_windows_materialized_file_links(self):
        with tempfile.TemporaryDirectory() as temporary:
            _root, header, packages, _record = self.fixture(Path(temporary).resolve())
            alias = header.with_name("alias.h")
            alias.write_bytes(header.read_bytes())
            packages[str(alias)] = {**packages[str(header)], "header": "mingw64/include/alias.h",
                                    "algorithm": "symlink", "expected": header.name}
            self.assertEqual(c_sdk.environment_identity(packages)["files"], 2)
            with patch.object(Path, "is_symlink", return_value=True), \
                    self.assertRaisesRegex(ValueError, "SDK environment link changed"):
                c_sdk.environment_identity(packages)
            alias.write_bytes(b"#define INFINITE 0U\n")
            with self.assertRaisesRegex(ValueError, "SDK environment link content differs"):
                c_sdk.environment_identity(packages)

    def test_identity_changes_and_missing_provider_remain_strict(self):
        with tempfile.TemporaryDirectory() as temporary:
            _root, header, packages, record = self.fixture(Path(temporary).resolve())
            scope = {
                "target": TARGET,
                **self.search_inputs(header),
                "sdkHeaders": [record],
                "sdkTranslationUnits": {"port.c": [header.as_posix()]},
                "sdkMacroInputs": {},
            }
            with patch.object(c_sdk, "msys_headers", return_value=packages):
                initial = c_sdk.semantic(scope)
                self.assertEqual(len(initial), 64)
                # Source-line movement and installation paths are provenance only.
                scope["sdkMacroInputs"] = {
                    "port.c": {
                        "port.c:54": {
                            "INFINITE": {
                                "file": header.as_posix(),
                                "line": 1,
                                "value": "0xffffffff",
                                "function": False,
                                "use": "wait(INFINITE);",
                            }
                        }
                    }
                }
                bound = c_sdk.semantic(scope)
                moved = deepcopy(scope)
                moved["sdkMacroInputs"]["port.c"]["port.c:60"] = moved[
                    "sdkMacroInputs"
                ]["port.c"].pop("port.c:54")
                self.assertEqual(c_sdk.semantic(moved), bound)
                moved["sdkMacroInputs"]["port.c"]["port.c:60"]["INFINITE"]["value"] = (
                    "3U"
                )
                self.assertNotEqual(c_sdk.semantic(moved), bound)
                changed = deepcopy(scope)
                changed["sdkHeaders"][0]["key"] = "b" * 64
                self.assertNotEqual(c_sdk.semantic(changed), initial)
                header.write_bytes(b"changed original")
                with self.assertRaisesRegex(
                    ValueError, "SDK source/provider identity changed"
                ):
                    c_sdk.semantic(scope)
            with (
                patch.object(c_sdk, "msys_headers", return_value={}),
                self.assertRaisesRegex(
                    ValueError, "SDK source/provider identity changed"
                ),
            ):
                c_sdk.semantic(scope)
