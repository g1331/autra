"""Development configuration, diagnostics and resource regression tests."""

from __future__ import annotations

import hashlib
import io
import json
import math
import os
import re
import socket
import ssl
import subprocess
import tempfile
import unittest
import urllib.error
import urllib.request
import urllib.response
import zipfile
from contextlib import redirect_stderr, redirect_stdout
from email.message import Message
from pathlib import Path
from unittest.mock import call, patch
from xml.etree import ElementTree

from autosar_tooling import (
    ROOT,
    archive_path,
    coverage,
    freertos,
    official,
    quality,
    requirements,
)


class ArchivePathTests(unittest.TestCase):
    def test_archive_path_respects_env_override_or_default(self):
        with patch.dict(os.environ, {"AUTOSAR_MOD_ARCHIVE": "custom/mod.zip"}):
            self.assertEqual(
                archive_path("AUTOSAR_MOD_ARCHIVE", "unused"),
                ROOT / "custom/mod.zip",
            )
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(
                archive_path("AUTOSAR_MOD_ARCHIVE", "official/mod.zip"),
                ROOT / "official/mod.zip",
            )


class OfficialArchiveTests(unittest.TestCase):
    URL = "https://example.invalid/a.zip"

    def setUp(self):
        self.sleep = self.enterContext(patch.object(official.time, "sleep"))
        self.resolve = self.enterContext(
            patch.object(
                official.socket,
                "getaddrinfo",
                return_value=[
                    (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("192.0.2.1", 0)),
                    (socket.AF_INET6, socket.SOCK_STREAM, 6, "", ("2001:db8::1", 0, 0, 0)),
                ],
            )
        )

    def fetch(self, root: Path) -> tuple[int, str]:
        errors = io.StringIO()
        with (
            patch.object(official, "tls_context", return_value=None),
            redirect_stdout(io.StringIO()),
            redirect_stderr(errors),
        ):
            return official.fetch(root), errors.getvalue()

    def catalog(self, root: Path, content: bytes) -> Path:
        (root / "core/resources").mkdir(parents=True)
        entry = {
            "name": "archive",
            "environment": "UNSET_TEST_ARCHIVE",
            "path": "official/a.zip",
            "url": self.URL,
            "sha256": hashlib.sha256(content).hexdigest(),
        }
        (root / "core/resources/official.json").write_text(json.dumps([entry]), encoding="utf-8")
        return root / "official/a.zip"

    def test_download_is_installed_only_with_the_pinned_digest(self):
        with tempfile.TemporaryDirectory() as directory:
            target = self.catalog(Path(directory), b"archive")
            with patch.object(
                urllib.request.OpenerDirector, "open", return_value=io.BytesIO(b"tampered")
            ) as request:
                status, errors = self.fetch(Path(directory))
            request.assert_called_once_with(self.URL, timeout=60)
            self.assertEqual(status, 1)
            self.assertIn("SHA-256 mismatch", errors)
            self.assertEqual(list(target.parent.iterdir()), [])
            self.sleep.assert_not_called()
            with patch.object(
                urllib.request.OpenerDirector, "open", return_value=io.BytesIO(b"archive")
            ):
                self.assertEqual(self.fetch(Path(directory))[0], 0)
            self.assertEqual(target.read_bytes(), b"archive")

    def test_existing_archive_is_verified_and_never_replaced(self):
        with tempfile.TemporaryDirectory() as directory:
            target = self.catalog(Path(directory), b"archive")
            target.parent.mkdir()
            target.write_bytes(b"own copy")
            with patch.object(urllib.request.OpenerDirector, "open") as request:
                status, errors = self.fetch(Path(directory))
            request.assert_not_called()
            self.assertEqual(status, 1)
            self.assertIn("existing", errors)
            self.assertEqual(target.read_bytes(), b"own copy")

    def test_intermediate_certificate_requires_the_pinned_fingerprint(self):
        with (
            patch.object(
                urllib.request.OpenerDirector, "open", return_value=io.BytesIO(b"other certificate")
            ) as request,
            patch.object(ssl, "create_default_context") as context,
            self.assertRaisesRegex(official.FetchError, "fingerprint"),
        ):
            official.tls_context()
        request.assert_called_once_with(official.INTERMEDIATE_URL, timeout=60)
        context.assert_not_called()
        self.sleep.assert_not_called()

    def test_intermediate_url_uses_https_and_redirects_stay_rejected(self):
        self.assertTrue(official.INTERMEDIATE_URL.startswith("https://"))
        handler = official.RejectRedirects()
        self.assertIsNone(
            handler.redirect_request(None, None, 302, "Found", {}, "https://example.invalid/other")
        )

    def test_fetch_uses_default_tls_and_falls_back_to_pinned_intermediate_only_on_cert_error(self):
        with tempfile.TemporaryDirectory() as directory:
            target = self.catalog(Path(directory), b"archive")
            with (
                patch.object(official, "tls_context") as fallback,
                patch.object(
                    urllib.request.OpenerDirector, "open", return_value=io.BytesIO(b"archive")
                ),
                redirect_stdout(io.StringIO()),
                redirect_stderr(io.StringIO()),
            ):
                self.assertEqual(official.fetch(Path(directory)), 0)
            fallback.assert_not_called()
            self.assertEqual(target.read_bytes(), b"archive")

        cert_error = urllib.error.URLError(
            ssl.SSLCertVerificationError("unable to get local issuer certificate")
        )
        with tempfile.TemporaryDirectory() as directory:
            target = self.catalog(Path(directory), b"archive")
            sentinel_context = ssl.create_default_context()
            with (
                patch.object(official, "tls_context", return_value=sentinel_context) as fallback,
                patch.object(
                    urllib.request.OpenerDirector,
                    "open",
                    side_effect=[cert_error, io.BytesIO(b"archive")],
                ) as request,
                redirect_stdout(io.StringIO()),
                redirect_stderr(io.StringIO()),
            ):
                self.assertEqual(official.fetch(Path(directory)), 0)
            fallback.assert_called_once_with()
            self.assertEqual(request.call_args_list, [call(self.URL, timeout=60)] * 2)
            self.assertEqual(target.read_bytes(), b"archive")

    def test_download_retries_a_refused_connection_and_verifies_the_archive(self):
        refusal = urllib.error.URLError(
            ConnectionRefusedError("[WinError 10061] Connection refused")
        )
        with tempfile.TemporaryDirectory() as directory:
            target = self.catalog(Path(directory), b"archive")
            with patch.object(
                urllib.request.OpenerDirector, "open", side_effect=[refusal, io.BytesIO(b"archive")]
            ) as request:
                status, errors = self.fetch(Path(directory))
            self.assertEqual(status, 0)
            self.assertEqual(target.read_bytes(), b"archive")
            self.assertEqual(list(target.parent.iterdir()), [target])
        self.assertEqual(request.call_args_list, [call(self.URL, timeout=60)] * 2)
        self.sleep.assert_called_once_with(1)
        self.resolve.assert_called_once_with("example.invalid", None, type=socket.SOCK_STREAM)
        for detail in (self.URL, "attempt 1/3", "WinError 10061", "192.0.2.1", "2001:db8::1"):
            self.assertIn(detail, errors)

    def test_download_stops_after_three_transport_failures(self):
        refusal = urllib.error.URLError(
            ConnectionRefusedError("[WinError 10061] Connection refused")
        )
        temporary_dns = socket.gaierror(socket.EAI_AGAIN, "lookup temporarily unavailable")
        self.resolve.side_effect = temporary_dns
        with tempfile.TemporaryDirectory() as directory:
            target = self.catalog(Path(directory), b"archive")
            with patch.object(
                urllib.request.OpenerDirector,
                "open",
                side_effect=[refusal, temporary_dns, refusal, refusal],
            ) as request:
                status, errors = self.fetch(Path(directory))
            self.assertEqual(status, 1)
            self.assertEqual(list(target.parent.iterdir()), [])
        self.assertEqual(request.call_args_list, [call(self.URL, timeout=60)] * 3)
        self.assertEqual(self.sleep.call_args_list, [call(1), call(2)])
        self.assertIn(f"error: download failed for {self.URL} (attempt 3/3", errors)
        self.assertIn("WinError 10061", errors)
        self.assertIn("DNS lookup failed", errors)

    def test_read_timeout_restarts_the_download_without_retaining_partial_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            target = self.catalog(Path(directory), b"archive")
            response = io.BytesIO()
            with (
                patch.object(
                    response,
                    "read",
                    side_effect=[b"incomplete first download", TimeoutError("read timed out")],
                ),
                patch.object(
                    urllib.request.OpenerDirector,
                    "open",
                    side_effect=[response, io.BytesIO(b"archive")],
                ) as request,
            ):
                status, errors = self.fetch(Path(directory))
            self.assertEqual(status, 0)
            self.assertEqual(target.read_bytes(), b"archive")
        self.assertEqual(request.call_count, 2)
        self.assertIn("TimeoutError: read timed out", errors)

    def test_tls_http_and_permanent_dns_failures_are_not_retried(self):
        failures = (
            (
                urllib.error.URLError(ssl.SSLCertVerificationError("certificate verify failed")),
                "certificate verify failed",
                2,
            ),
            (urllib.error.URLError(ssl.SSLError("handshake failure")), "handshake failure", 1),
            (
                urllib.error.HTTPError(self.URL, 503, "Service Unavailable", None, None),
                "HTTP Error 503",
                1,
            ),
            (socket.gaierror(socket.EAI_NONAME, "host not found"), "host not found", 1),
        )
        for failure, diagnostic, expected_calls in failures:
            with self.subTest(diagnostic=diagnostic), tempfile.TemporaryDirectory() as directory:
                target = self.catalog(Path(directory), b"archive")
                with patch.object(
                    urllib.request.OpenerDirector, "open", side_effect=failure
                ) as request:
                    status, errors = self.fetch(Path(directory))
                self.assertEqual(status, 1)
                self.assertEqual(list(target.parent.iterdir()), [])
                self.assertEqual(
                    request.call_args_list, [call(self.URL, timeout=60)] * expected_calls
                )
                self.assertIn(diagnostic, errors)
        self.sleep.assert_not_called()

    def test_download_refuses_redirects_before_contacting_the_other_url(self):
        headers = Message()
        headers["Location"] = "https://elsewhere.invalid/a.zip"
        response = urllib.response.addinfourl(io.BytesIO(), headers, self.URL, 302)
        response.msg = "Found"
        redirected = urllib.response.addinfourl(
            io.BytesIO(b"archive"), Message(), headers["Location"], 200
        )
        redirected.msg = "OK"
        with tempfile.TemporaryDirectory() as directory:
            target = self.catalog(Path(directory), b"archive")
            with patch.object(
                urllib.request.HTTPSHandler, "https_open", side_effect=[response, redirected]
            ) as request:
                status, errors = self.fetch(Path(directory))
            self.assertEqual(status, 1)
            self.assertEqual(list(target.parent.iterdir()), [])
        self.assertEqual([args[0].full_url for args, _ in request.call_args_list], [self.URL])
        self.assertIn("HTTP Error 302", errors)
        self.sleep.assert_not_called()


def specification(*items: str, states: dict[str, str] | None = None) -> bytes:
    traces = "".join(
        f"<{tag}><SHORT-NAME>{name}</SHORT-NAME><CATEGORY>SPECIFICATION_ITEM</CATEGORY></{tag}>"
        for tag, name in (item.split(":") for item in items)
    )
    infos = "".join(
        f'<LIFE-CYCLE-INFO><LC-OBJECT-REF BASE="ArTrace" DEST="TRACEABLE">{name}</LC-OBJECT-REF>'
        f'<LC-STATE-REF DEST="LIFE-CYCLE-STATE">/AUTOSAR/GenDef/LifeCycleStateDefinitionGroups/AutosarLifeCycleStates/{state}</LC-STATE-REF></LIFE-CYCLE-INFO>'
        for name, state in (states or {}).items()
    )
    return f'<AUTOSAR xmlns="http://autosar.org/schema/r4.0"><LIFE-CYCLE-INFOS>{infos}</LIFE-CYCLE-INFOS>{traces}</AUTOSAR>'.encode()


class RequirementTests(unittest.TestCase):
    """Uses the invented prefixes DEMO/Demo so that these sources never cite a real module's ID."""

    def repository(self, root: Path, standards: str, test: str) -> None:
        (root / "official").mkdir()
        with zipfile.ZipFile(root / "official/spec.zip", "w") as archive:
            archive.writestr(
                "CP_SWS_Demo_1/AUTOSAR_CP_SWS_Demo.arxml",
                specification(
                    "TRACEABLE-TABLE:SWS_DEMO_00001",
                    "TRACE:SWS_DEMO_00002",
                    "TRACE:SWS_DEMO_00003",
                    "TRACE:SWS_DEMO_00005",
                    "TRACE:SWS_DEMO_00007",
                    "TRACE:ECUC_Demo_00010",
                    "TRACE:SWS_DEMO_CONSTR_00001",
                    "TRACE:SWS_DEMO_00009",
                    states={"SWS_DEMO_00009": "draft"},
                ),
            )
            archive.writestr(
                "CP_SWS_DemoTT_2/AUTOSAR_CP_SWS_DemoTT.arxml",
                specification("TRACE:ECUC_Demo_00020"),
            )
        (root / "core/resources").mkdir(parents=True)
        digest = hashlib.sha256((root / "official/spec.zip").read_bytes()).hexdigest()
        (root / "core/resources/official.json").write_text(
            json.dumps(
                [
                    {
                        "environment": requirements.ARCHIVE_VARIABLE,
                        "path": "official/spec.zip",
                        "sha256": digest,
                    }
                ]
            ),
            encoding="utf-8",
        )
        (root / "docs/standards").mkdir(parents=True)
        (root / "docs/standards/demo.md").write_text(standards, encoding="utf-8")
        (root / "core/tests").mkdir()
        (root / "core/tests/demo.c").write_text(test, encoding="utf-8")

    def run_check(self, root: Path, stale_only: bool = False) -> tuple[int, str]:
        output = io.StringIO()
        with patch.dict(os.environ), redirect_stdout(output):
            os.environ.pop(requirements.ARCHIVE_VARIABLE, None)
            return requirements.check("SWS_Demo", root, stale_only), output.getvalue()

    PREFIXES = frozenset({"SWS_DEMO_", "SWS_DEMO_CONSTR_", "ECUC_DEMO_"})
    STANDARDS = f"{requirements.STANDARDS}/demo.md"

    def cited(self, text: str, path: str) -> list[tuple[str, str | None]]:
        return [
            (item.identifier, item.category)
            for item in requirements.scan(text, path, self.PREFIXES).citations
        ]

    def test_citations_expand_continuations_and_ranges(self):
        cited = requirements.scan(
            "`SWS_DEMO_00001／00002` and ecuc_demo_00010; (SWS_DEMO_00003,\n * 00005) "
            "SWS_DEMO_00005–00007; SWS_DEMO_CONSTR_00001; SWS_DEMO_00002, 2024; x_SWS_DEMO_00009",
            "f",
            self.PREFIXES,
        ).citations
        self.assertEqual(
            requirements.scan(
                "SWS_DEMO_CONSTR_00001 rejects_constr_00002", "f", {"CONSTR_"}
            ).citations,
            [],
        )
        # An item without a number is the whole ID and is cited as a word.
        whole = requirements.scan(
            "已核对（原文）：SWS_DEMO_NA、SWS_DEMO_00001; SWS_DEMO_NAX",
            self.STANDARDS,
            self.PREFIXES | {"SWS_DEMO_NA"},
        ).citations
        self.assertEqual(
            [(item.identifier, item.category) for item in whole],
            [("SWS_DEMO_NA", "inspected"), ("SWS_DEMO_00001", "inspected")],
        )
        self.assertEqual(
            [(item.identifier, item.line, item.interior) for item in cited],
            [
                ("SWS_DEMO_00001", 1, False),
                ("SWS_DEMO_00002", 1, False),
                ("ECUC_DEMO_00010", 1, False),
                ("SWS_DEMO_00003", 1, False),
                ("SWS_DEMO_00005", 1, False),
                ("SWS_DEMO_00005", 2, False),
                ("SWS_DEMO_00006", 2, True),
                ("SWS_DEMO_00007", 2, False),
                ("SWS_DEMO_CONSTR_00001", 2, False),
                ("SWS_DEMO_00002", 2, False),
            ],
        )

    def test_only_ids_after_a_marker_of_their_source_are_disposed(self):
        test = (
            "/* Verifies: SWS_DEMO_00001／00002, SWS_DEMO_00003,\n * SWS_DEMO_00004\n * SWS_DEMO_00005 differs */\n"
            "// 不适用（归属：Can）：SWS_DEMO_00007\n"
        )
        expected = [
            ("SWS_DEMO_00001", "verified"),
            ("SWS_DEMO_00002", "verified"),
            ("SWS_DEMO_00003", "verified"),
            ("SWS_DEMO_00004", "verified"),
            ("SWS_DEMO_00005", None),
            ("SWS_DEMO_00007", None),
        ]
        self.assertEqual(self.cited(test, "core/tests/fixtures/demo.c"), expected)
        # A Windows checkout of a text file has CRLF line ends.
        self.assertEqual(
            self.cited(test.replace("\n", "\r\n"), "core/tests/fixtures/demo.c"), expected
        )
        standards = (
            "| 不适用（配置：ECUC_Demo_00010=false）：`SWS_DEMO_00007`、`SWS_DEMO_00011` | 差距 #12：SWS_DEMO_00009；SWS_DEMO_00013 |\n"
            "| 已核对（头文件比对）：SWS_DEMO_CONSTR_00001 | 不适用：SWS_DEMO_00014 | 不适用（未启用）：SWS_DEMO_00015 |"
            " 不适用（归属：集成方）：SWS_DEMO_00016 | Verifies: SWS_DEMO_00017 |"
        )
        self.assertEqual(
            self.cited(standards, self.STANDARDS),
            [
                ("ECUC_DEMO_00010", None),
                ("SWS_DEMO_00007", "configuration"),
                ("SWS_DEMO_00011", "configuration"),
                ("SWS_DEMO_00009", "gap"),
                ("SWS_DEMO_00013", None),
                ("SWS_DEMO_CONSTR_00001", "inspected"),
                ("SWS_DEMO_00014", None),
                ("SWS_DEMO_00015", None),
                ("SWS_DEMO_00016", "owner"),
                ("SWS_DEMO_00017", None),
            ],
        )
        self.assertEqual(
            requirements.scan(standards, self.STANDARDS, self.PREFIXES).conditions,
            [requirements.Condition(self.STANDARDS, 1, ("ECUC_DEMO_00010",))],
        )

    def test_rejects_counts_only_in_tests(self):
        text = "// Rejects: ECUC_Can_00316, `ECUC_Demo_00010`\n// ECUC_Can_00326 is accepted\n"
        self.assertEqual(
            requirements.scan(text, "core/tests/x.rs", self.PREFIXES).rejected,
            {"ECUC_CAN_00316", "ECUC_DEMO_00010"},
        )
        self.assertEqual(requirements.scan(text, self.STANDARDS, self.PREFIXES).rejected, set())

    def test_reports_undisposed_items_and_stale_citations(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.repository(
                root,
                # An unmarked mention, such as a legacy "located" row, disposes of nothing.
                "| Demo | `SWS_DEMO_00001／00002` 已定位；不适用（归属：Can）：`SWS_DEMO_00004`；`ECUC_Demo_00020` |\n",
                "/* Verifies: SWS_DEMO_00005–00007 */\n",
            )
            status, output = self.run_check(root)
            self.assertEqual(status, 1)
            self.assertIn(
                "8 official items; verified 2, inspected 0, not applicable (configuration) 0, not applicable (owner) 0, gap 0,"
                " undisposed 6; 1 stale citations",
                output,
            )
            undisposed = output.split("Undisposed items:")[1].split("Stale")[0].split()
            self.assertEqual(
                undisposed,
                [
                    "ECUC_Demo_00010",
                    "SWS_DEMO_00001",
                    "SWS_DEMO_00002",
                    "SWS_DEMO_00003",
                    "SWS_DEMO_00009",
                    "(draft)",
                    "SWS_DEMO_CONSTR_00001",
                ],
            )
            self.assertIn("docs/standards/demo.md:1: SWS_DEMO_00004", output)
            (root / "docs/standards/demo.md").write_text("`SWS_DEMO_00001`\n", encoding="utf-8")
            status, output = self.run_check(root, stale_only=True)
            self.assertEqual(status, 0)
            self.assertNotIn("Undisposed items", output)

    def test_configuration_inapplicability_needs_a_rejection_test(self):
        standards = (
            "不适用（配置：ECUC_Demo_00010=false）：`SWS_DEMO_00001–00003`、`SWS_DEMO_00009`；差距 #7：`ECUC_Demo_00010`；"
            "已核对（头文件比对）：`SWS_DEMO_CONSTR_00001`\n"
        )
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.repository(
                root, standards, "// Verifies: SWS_DEMO_00005, 00007\n// Rejects: ECUC_Demo_00010\n"
            )
            status, output = self.run_check(root)
            self.assertEqual(status, 0, output)
            self.assertIn(
                "verified 2, inspected 1, not applicable (configuration) 4, not applicable (owner) 0, gap 1, undisposed 0;",
                output,
            )
            (root / "core/tests/demo.c").write_text(
                "// Verifies: SWS_DEMO_00005, 00007\n", encoding="utf-8"
            )
            status, output = self.run_check(root)
            self.assertEqual(status, 1)
            self.assertIn(
                "docs/standards/demo.md:1: ECUC_DEMO_00010",
                output.split("without a Rejects: test:")[1],
            )
            (root / "docs/standards/demo.md").write_text(
                standards.replace("ECUC_Demo_00010=false", "未启用"), encoding="utf-8"
            )
            status, output = self.run_check(root)
            self.assertEqual(status, 1)
            self.assertIn("docs/standards/demo.md:1: names no ECUC parameter", output)

    def test_committed_catalog_is_checked_offline_and_against_the_archive(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            standards = "不适用（归属：Can）：`SWS_DEMO_00001–00003`、`SWS_DEMO_00009`、`SWS_DEMO_CONSTR_00001`；差距 #7：`ECUC_Demo_00010`\n"
            self.repository(root, standards, "// Verifies: SWS_DEMO_00005, 00007\n")
            output, errors = io.StringIO(), io.StringIO()
            with (
                patch.object(requirements.sys, "stderr", errors),
                patch.dict(os.environ),
                redirect_stdout(output),
            ):
                os.environ.pop(requirements.ARCHIVE_VARIABLE, None)
                self.assertEqual(requirements.check("SWS_Demo", root, update=True), 0)
                catalog = root / requirements.CATALOGS / "SWS_Demo.json"
                written = catalog.read_text(encoding="utf-8")
                self.assertEqual(json.loads(written)["items"]["SWS_DEMO_00009"], "draft")
                self.assertEqual(json.loads(written)["elsewhere"], ["ECUC_DEMO_00020"])
                self.assertEqual(requirements.check("SWS_Demo", root), 0)
                catalog.write_text(
                    written.replace('"SWS_DEMO_00009": "draft"', '"SWS_DEMO_00009": "valid"'),
                    encoding="utf-8",
                )
                self.assertEqual(requirements.check("SWS_Demo", root), 1)
                self.assertIn("SWS_Demo.json differs from spec.zip", errors.getvalue())
                catalog.write_text(written, encoding="utf-8")
                # The required check reads only the catalog.
                (root / "official/spec.zip").unlink()
                output.seek(0)
                output.truncate()
                self.assertEqual(requirements.check_catalogs(root), 0, output.getvalue())
                self.assertIn("SWS_Demo: 8 official items; verified 2,", output.getvalue())
                (root / "core/tests/demo.c").write_text(
                    "// Verifies: SWS_DEMO_00005\n", encoding="utf-8"
                )
                self.assertEqual(requirements.check_catalogs(root), 1)
                self.assertIn("  SWS_DEMO_00007\n", output.getvalue())
                (root / "core/tests/demo.c").write_text(
                    "// Verifies: SWS_DEMO_00005, 00007\n", encoding="utf-8"
                )
                official_json = root / "core/resources/official.json"
                official_json.write_text(
                    official_json.read_text(encoding="utf-8").replace(
                        '"sha256": "', '"sha256": "0'
                    ),
                    encoding="utf-8",
                )
                self.assertEqual(requirements.check_catalogs(root), 1)
                self.assertIn("comes from archive", errors.getvalue())

    def test_general_items_are_disposed_per_module(self):
        """Another module's or an unqualified disposition of a general item does not dispose of it for this module."""
        standards = (
            "已核对（头文件比对）[CanIf]：SWS_DEMO_00001；"
            "不适用（归属：集成方）[*]：SWS_DEMO_00002–00003、SWS_DEMO_00009、SWS_DEMO_CONSTR_00001、ECUC_Demo_00010\n"
        )
        test = "// Verifies[Com]: SWS_DEMO_00005, 00007\n// Verifies: SWS_DEMO_00007\n// Verifies[CanIf]: SWS_DEMO_00005\n"
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(requirements, "GENERAL", frozenset({"SWS_Demo"})),
        ):
            root = Path(directory)
            self.repository(root, standards, test)
            output, errors = io.StringIO(), io.StringIO()
            with (
                patch.object(requirements.sys, "stderr", errors),
                patch.dict(os.environ),
                redirect_stdout(output),
            ):
                os.environ.pop(requirements.ARCHIVE_VARIABLE, None)
                self.assertEqual(requirements.check("SWS_Demo", root, module="CanIf"), 1)
                self.assertIn(
                    "SWS_Demo for CanIf: 8 official items; verified 1, inspected 1, not applicable (configuration) 0, not applicable (owner) 5,",
                    output.getvalue(),
                )
                self.assertEqual(
                    output.getvalue().split("Undisposed items:")[1].split(), ["SWS_DEMO_00007"]
                )
                output.seek(0)
                output.truncate()
                self.assertEqual(requirements.check("SWS_Demo", root, module="Com"), 1)
                self.assertEqual(
                    output.getvalue().split("Undisposed items:")[1].split(), ["SWS_DEMO_00001"]
                )
                # Without a module or a registered one, a general document is not accounted.
                self.assertEqual(requirements.check("SWS_Demo", root), 1)
                self.assertEqual(requirements.check("SWS_Demo", root, update=True), 1)
                self.assertIn("accounted per module", errors.getvalue())
                self.assertEqual(requirements.check("SWS_Demo", root, stale_only=True), 0)

                (root / "core/tests/demo.c").write_text(
                    test + "// Verifies[CanIf]: SWS_DEMO_00007\n", encoding="utf-8"
                )
                self.assertEqual(
                    requirements.check("SWS_Demo", root, update=True, module="CanIf"), 0
                )
                catalog = root / requirements.CATALOGS / "SWS_Demo.json"
                self.assertEqual(
                    json.loads(catalog.read_text(encoding="utf-8"))["modules"], ["CanIf"]
                )
                output.seek(0)
                output.truncate()
                self.assertEqual(requirements.check("SWS_Demo", root), 0, output.getvalue())
                self.assertIn("SWS_Demo for CanIf:", output.getvalue())
                self.assertEqual(requirements.check_catalogs(root), 0)
                (root / "core/tests/demo.c").write_text(test, encoding="utf-8")
                self.assertEqual(requirements.check_catalogs(root), 1)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.repository(root, "", "")
            with (
                patch.object(requirements.sys, "stderr", io.StringIO()),
                redirect_stdout(io.StringIO()),
            ):
                self.assertEqual(requirements.check("SWS_Demo", root, module="CanIf"), 1)

    def test_unknown_document_and_missing_archive_fail(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.repository(root, "", "")
            errors = io.StringIO()
            with (
                patch.object(requirements.sys, "stderr", errors),
                patch.dict(os.environ),
                redirect_stdout(io.StringIO()),
            ):
                os.environ.pop(requirements.ARCHIVE_VARIABLE, None)
                self.assertEqual(requirements.check("SWS_Unknown", root), 1)
                (root / "official/spec.zip").unlink()
                self.assertEqual(requirements.check("SWS_Demo", root), 1)
            self.assertIn("no single AUTOSAR_CP_SWS_Unknown.arxml", errors.getvalue())
            self.assertIn("fetch-official", errors.getvalue())


class CoverageTests(unittest.TestCase):
    def test_table_lists_each_archive_document_once(self):
        official = {module.document for module in coverage.TABLE}
        coverage.check_table(official)
        for documents, problem in (
            (official - {"CANInterface"}, "unknown ['CANInterface']"),
            (official | {"NewModule"}, "missing ['NewModule']"),
        ):
            with self.assertRaisesRegex(requirements.RequirementError, re.escape(problem)):
                coverage.check_table(documents)
        with (
            patch.object(coverage, "TABLE", [*coverage.TABLE, coverage.m("Again", "CANInterface")]),
            self.assertRaisesRegex(
                requirements.RequirementError, re.escape("duplicated ['CANInterface']")
            ),
        ):
            coverage.check_table(official)

    def test_architecture_roadmap_and_public_copy(self):
        self.assertNotIn("CanSM", coverage.SUBSTITUTES)
        self.assertNotIn("EcuM", coverage.SUBSTITUTES)
        expected_core = ("IpduM", "Mcu", "Port", "Icu", "Ocu", "Spi", "I2c")
        for label in expected_core:
            with self.subTest(module=label):
                module = coverage.BY_LABEL[label]
                self.assertEqual(module.status, coverage.ABSENT)
                self.assertEqual(module.tier, coverage.PLANNED_CORE)
                self.assertTrue(module.note.startswith("v1.0.0"), module.note)
        for render in (coverage.focused, coverage.full):
            svg = render(
                {
                    module.document: coverage.Tally(1, 1, 0, 0)
                    for module in coverage.TABLE
                    if module.status == coverage.DELIVERED
                }
            )
            self.assertNotRegex(svg, r"\bR\d{1,2}\b(?!-11)")
            self.assertNotIn("v0.2.0", svg)
            if render is coverage.full:
                self.assertNotIn("v0.3.0", svg)
                self.assertIn("E2E: SWS_E2ELibrary", svg)
                self.assertNotIn("v0.4.0", svg)
                self.assertIn(
                    "38 delivered · 7 core planned · 51 v1.x+ extensions · 27 out of scope (123 total)",
                    svg,
                )
                for legend_label in (
                    "delivered",
                    "planned (v1.0.0)",
                    "planned (v1.x+)",
                    "out of scope",
                    "cross-cutting",
                ):
                    self.assertIn(f">{legend_label}</text>", svg)
            self.assertIn("v1.0.0", svg)
            self.assertIn("entire R24-11 SWS document", svg)
            for stale in ("#868", "#886", "Open CAN stack SVG", "CAN only"):
                self.assertNotIn(stale, svg)
            if render is coverage.focused:
                self.assertRegex(
                    svg, r">Mcu · Port</text>\s*<text[^>]*>planned \(v1\.0\.0\)</text>"
                )
                self.assertIn(">CDD BusSM</text>", svg)
                self.assertNotIn("CanSM substitute", svg)

    def test_all_absent_modules_have_explicit_tier_non_empty_note_and_exact_totals(self):
        coverage.check_classifications()
        counts = coverage.tier_counts()
        absent_bsw = [module for module in coverage.BSW if module.status == coverage.ABSENT]
        self.assertEqual(len(coverage.BSW), 123)
        self.assertEqual(counts[coverage.DELIVERED], 38)
        self.assertEqual(counts[coverage.PLANNED_CORE], 7)
        self.assertEqual(counts[coverage.PLANNED_EXTENSION], 51)
        self.assertEqual(counts[coverage.OUT_OF_SCOPE], 27)
        for label in ("J1939Dcm", "J1939Tp", "J1939Nm", "J1939Rm", "J1939FSP"):
            with self.subTest(j1939_module=label):
                module = coverage.BY_LABEL[label]
                self.assertEqual(module.status, coverage.ABSENT)
                self.assertEqual(module.tier, coverage.PLANNED_EXTENSION)
                self.assertIn("OsekNm", module.note)
        for label, required_tokens in (
            ("Bfx", ("bitfield",)),
            ("Msfl", ("Memory Standard Function Library",)),
            ("CanXL", ("CAN XL",)),
            ("CanXLTrcv", ("CAN XL",)),
            ("ISO15118", ("Ethernet", "crypto")),
            ("Efx", ("Simulink", "TargetLink")),
            ("Ifl", ("Simulink", "TargetLink")),
            ("Ifx", ("Simulink", "TargetLink")),
            ("Mfl", ("Simulink", "TargetLink")),
            ("Mfx", ("Simulink", "TargetLink")),
        ):
            with self.subTest(reclassified_module=label):
                module = coverage.BY_LABEL[label]
                self.assertEqual(module.status, coverage.ABSENT)
                self.assertEqual(module.tier, coverage.PLANNED_EXTENSION)
                for token in required_tokens:
                    self.assertIn(token, module.note)
        self.assertNotIn("math", coverage.BY_LABEL["Msfl"].note.casefold())
        expected_oos = {
            "HwTm",
            "CorTst",
            "FlsTst",
            "RamTst",
            "FrIf",
            "FrSM",
            "FrNm",
            "FrTp",
            "FrArTp",
            "FrTrcv",
            "FrTSyn",
            "Fr",
            "V2xM",
            "V2xBtp",
            "V2xGn",
            "V2xFac",
            "V2xDm",
            "CnV2xM",
            "CnV2xMsg",
            "CnV2xNet",
            "CnV2xSec",
            "CV2x",
            "TtcanIf",
            "Ttcan",
            "WEthTrcv",
            "WEth",
            "SwCluC",
        }
        actual_oos = {module.label for module in absent_bsw if module.tier == coverage.OUT_OF_SCOPE}
        self.assertEqual(actual_oos, expected_oos)
        self.assertNotIn("charging", coverage.NOTE_OOS_V2X.casefold())
        self.assertNotIn("can xl", coverage.NOTE_OOS_SPECIAL_BUS.casefold())
        self.assertEqual(
            counts[coverage.PLANNED_CORE]
            + counts[coverage.PLANNED_EXTENSION]
            + counts[coverage.OUT_OF_SCOPE],
            len(absent_bsw),
        )
        self.assertEqual(counts[coverage.DELIVERED] + len(absent_bsw), len(coverage.BSW))

        for module in absent_bsw:
            with self.subTest(bsw_absent=module.label):
                self.assertIn(module.tier, coverage.ABSENT_TIERS)
                self.assertTrue(module.note.strip())
                self.assertNotEqual(module.note.strip(), "—")

        for module in coverage.CROSS:
            if module.status == coverage.ABSENT:
                with self.subTest(cross_absent=module.label):
                    self.assertIn(module.tier, (*coverage.ABSENT_TIERS, coverage.CROSS_CUTTING))
                    self.assertTrue(module.note.strip())
                    self.assertNotEqual(module.note.strip(), "—")

        # Negative tests: check_classifications rejects missing tier or empty/placeholder note.
        with (
            patch.object(
                coverage,
                "BSW",
                [*coverage.BSW[:-1], coverage.m("Unclassified", "FakeDoc", "some note", tier="")],
            ),
            self.assertRaisesRegex(
                requirements.RequirementError, "Unclassified: missing or invalid tier"
            ),
        ):
            coverage.check_classifications()
        with (
            patch.object(
                coverage,
                "BSW",
                [*coverage.BSW[:-1], coverage.out_of_scope("BlankNote", "FakeDoc", "")],
            ),
            self.assertRaisesRegex(
                requirements.RequirementError, "BlankNote: missing human-readable note"
            ),
        ):
            coverage.check_classifications()
        with (
            patch.object(
                coverage,
                "BSW",
                [*coverage.BSW[:-1], coverage.out_of_scope("DashNote", "FakeDoc", "—")],
            ),
            self.assertRaisesRegex(
                requirements.RequirementError, "DashNote: missing human-readable note"
            ),
        ):
            coverage.check_classifications()
        with (
            patch.object(
                coverage,
                "CROSS",
                [*coverage.CROSS[:-1], coverage.m("BadCross", "FakeCross", "", tier="")],
            ),
            self.assertRaisesRegex(
                requirements.RequirementError, "BadCross: missing or invalid cross-cutting tier"
            ),
        ):
            coverage.check_classifications()

        # Verify architecture-full.svg renders every absent module with its tier tooltip and stays synchronized with roadmap.md.
        tallies = {
            module.document: coverage.Tally(10, 5, 0, 0)
            for module in coverage.TABLE
            if module.status == coverage.DELIVERED
        }
        svg = coverage.full(tallies)
        ElementTree.fromstring(svg)
        roadmap = (ROOT / "docs/architecture/roadmap.md").read_text(encoding="utf-8")
        for module in absent_bsw:
            tier_label = coverage.TIER_META[module.tier][0]
            self.assertIn(f"{module.label}: SWS_{module.document}, {tier_label}", svg)
            self.assertIn(f"`{module.label}`", roadmap)

    def test_svg_delivered_modules_are_complete_non_overlapping_and_in_bounds(self):
        delivered = [module for module in coverage.BSW if module.status == coverage.DELIVERED]
        ns = {"svg": "http://www.w3.org/2000/svg"}
        tallies = {
            module.document: coverage.Tally(200, 50, 10, 20)
            for module in coverage.TABLE
            if module.status == coverage.DELIVERED
        }
        for render in (coverage.focused, coverage.full):
            with self.subTest(render=render.__name__):
                root = ElementTree.fromstring(render(tallies))
                width = float(root.attrib["width"])
                height = float(root.attrib["height"])
                boxes: list[tuple[str, float, float, float, float]] = []
                rendered = []
                for group in root.findall("svg:g", ns):
                    title = group.findtext("svg:title", default="", namespaces=ns)
                    rect = group.find("svg:rect", ns)
                    self.assertIsNotNone(rect, title)
                    if group.find("svg:circle", ns) is not None:
                        label = group.findtext("svg:text", default="", namespaces=ns)
                        if "Runtime Environment" in label:
                            self.assertIn("RTE", label)
                            label = "RTE"
                        rendered.append((label, title.split(",", 1)[0]))
                    x = float(rect.attrib["x"])
                    y = float(rect.attrib["y"])
                    w = float(rect.attrib["width"])
                    h = float(rect.attrib["height"])
                    self.assertGreaterEqual(x, 0.0, title)
                    self.assertGreaterEqual(y, 0.0, title)
                    self.assertLessEqual(x + w, width, title)
                    self.assertLessEqual(y + h, height, title)
                    boxes.append((title, x, y, w, h))
                expected = [*delivered, coverage.RTE]
                if render is coverage.full:
                    expected.extend(
                        module for module in coverage.CROSS if module.status == coverage.DELIVERED
                    )
                self.assertCountEqual(
                    rendered, [(m.label, f"{m.label}: SWS_{m.document}") for m in expected]
                )
                for index, (label_a, ax, ay, aw, ah) in enumerate(boxes):
                    for label_b, bx, by, bw, bh in boxes[index + 1 :]:
                        overlaps = ax < bx + bw and bx < ax + aw and ay < by + bh and by < ay + ah
                        self.assertFalse(
                            overlaps, f"overlapping SVG boxes: {label_a!r} and {label_b!r}"
                        )

    def test_tally_counts_verified_gaps_and_unreviewed_items(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            RequirementTests.repository(
                self,
                root,
                "已核对（头文件比对）：`SWS_DEMO_CONSTR_00001`；差距 #7：`ECUC_Demo_00010`\n",
                "// Verifies: SWS_DEMO_00005, 00007\n",
            )
            archive = root / "official/spec.zip"
            self.assertEqual(coverage.documents(archive), {"Demo", "DemoTT"})
            result = coverage.tally(archive, root, "Demo")
            self.assertEqual(result, coverage.Tally(total=8, verified=3, gap=1, open=4))
            self.assertEqual(result.in_scope, 8)
            self.assertEqual(result.in_scope_percent, 38)
            out_of_scope_only = coverage.Tally(total=50, verified=0, gap=0, open=0)
            self.assertEqual(out_of_scope_only.in_scope, 0)
            self.assertEqual(out_of_scope_only.in_scope_percent, 0)

    def test_ring_segments_follow_the_counts_in_order(self):
        tallies = {
            module.document: coverage.Tally(200, 50, 10, 20)
            for module in coverage.TABLE
            if module.status == coverage.DELIVERED
        }
        self.assertEqual(tallies["CANInterface"].percent, 25)
        self.assertEqual(tallies["CANInterface"].in_scope, 80)
        self.assertEqual(tallies["CANInterface"].in_scope_percent, 62)
        canvas = coverage.Canvas(100, 100, tallies)
        canvas.ring(50, 50, "CANInterface", 10)
        circumference = 2 * math.pi * 10
        arcs = [
            (float(length), float(offset))
            for length, offset in re.findall(
                r'stroke-dasharray="([\d.]+) [\d.]+" stroke-dashoffset="(-?[\d.]+)"', canvas.svg()
            )
        ]
        expected = [
            (circumference / 4, 0.0),
            (circumference / 20, -circumference / 4),
            (circumference / 10, -circumference * 0.3),
        ]
        for (length, offset), (want_length, want_offset) in zip(arcs, expected, strict=True):
            self.assertAlmostEqual(length, want_length, delta=0.1)
            self.assertAlmostEqual(offset, want_offset, delta=0.1)
        self.assertIn(">25<", canvas.svg())
        for render in (coverage.focused, coverage.full):
            svg = render(tallies)
            ElementTree.fromstring(svg)
            self.assertIn(
                "CanIf: SWS_CANInterface, 200 items; verified 50 (25% of full SWS, 62% of 80 in-scope items); "
                "known gaps 10, not yet reviewed 20, outside the supported configuration 120",
                svg,
            )
            self.assertIn(
                "RTE: SWS_RTE, 200 items; verified 50 (25% of full SWS, 62% of 80 in-scope items);",
                svg,
            )
        self.assertIn("Delivered: 38 of 123 BSW modules", svg)


class QualityScopeTests(unittest.TestCase):
    def test_scoped_formatting_does_not_request_unrelated_tools(self):
        with (
            patch.object(quality, "scoped_paths", return_value=[]),
            patch.object(quality, "source_paths", return_value=[]),
            patch.object(quality, "changed_files", return_value=set()),
            patch.object(quality, "c_syntax_errors", side_effect=AssertionError("UI requested C")),
            patch.object(quality, "document_size_errors", return_value=[]),
            redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(quality.check("HEAD", scope="ui"), [])


class FreeRtosTests(unittest.TestCase):
    def test_missing_and_traversal_assets_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("../outside", "/absolute", "missing"):
                with self.assertRaises(ValueError):
                    freertos.digest(root, name)

    def test_linked_files_and_directories_are_rejected(self):
        for directory_link in (False, True):
            with (
                self.subTest(directory_link=directory_link),
                tempfile.TemporaryDirectory() as directory,
            ):
                root = Path(directory)
                target = root / "target"
                target.mkdir()
                source = target / "owned"
                source.write_bytes(b"original")
                link = root / "linked"
                if directory_link and os.name == "nt":
                    subprocess.run(
                        ["cmd", "/C", "mklink", "/J", str(link), str(target)],
                        check=True,
                        capture_output=True,
                    )
                else:
                    try:
                        link.symlink_to(
                            target if directory_link else source, target_is_directory=directory_link
                        )
                    except OSError as error:
                        if os.name == "nt" and error.winerror == 1314:
                            self.skipTest("File symlinks require Windows symlink privileges")
                        raise
                relative = "linked/owned" if directory_link else "linked"
                try:
                    self.assertEqual((root / relative).read_bytes(), b"original")
                    self.assertEqual(
                        freertos.digest(root, "target/owned"),
                        hashlib.sha256(b"original").hexdigest(),
                    )
                    with self.assertRaises(ValueError) as caught:
                        freertos.digest(root, relative)
                    self.assertEqual(str(caught.exception), f"Linked asset path: {relative}")
                    self.assertEqual(source.read_bytes(), b"original")
                finally:
                    if directory_link and os.name == "nt":
                        link.rmdir()
                    else:
                        link.unlink()

    def test_upstream_change_is_rejected_without_modifying_manifest(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            kernel = root / "third_party/freertos"
            kernel.mkdir(parents=True)
            (kernel / "tasks.c").write_bytes(b"changed upstream")
            manifest = {"files": {"tasks.c": "0" * 64}}
            (kernel / "source-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Modified upstream"):
                freertos.check(root)
            self.assertEqual(
                json.loads((kernel / "source-manifest.json").read_text(encoding="utf-8")), manifest
            )

    def test_controlled_patch_change_is_rejected_without_modifying_manifest(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            kernel = root / "third_party/freertos"
            kernel.mkdir(parents=True)
            relative = "runtime/os/patches/policy.patch"
            patch_file = root / relative
            patch_file.parent.mkdir(parents=True)
            patch_file.write_bytes(b"changed patch")
            manifest = {"files": {}, "patches": {relative: "0" * 64}}
            (kernel / "source-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, re.escape(relative)):
                freertos.check(root)
            self.assertEqual(
                json.loads((kernel / "source-manifest.json").read_text(encoding="utf-8")), manifest
            )


class UnityManifestTests(unittest.TestCase):
    def test_source_and_license_drift_are_rejected(self):
        vendor = Path("third_party/unity")
        manifest = vendor / "source-manifest.json"
        manifest_bytes = (ROOT / manifest).read_bytes()
        files = json.loads(manifest_bytes)["files"]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for path in [manifest, *(vendor / relative for relative in files)]:
                copy = root / path
                copy.parent.mkdir(parents=True, exist_ok=True)
                copy.write_bytes((ROOT / path).read_bytes())
            quality.check_unity_manifest(root)
            for relative in files:
                with self.subTest(file=relative):
                    path = vendor / relative
                    (root / path).write_bytes(b"changed upstream")
                    with self.assertRaisesRegex(ValueError, re.escape(path.as_posix())):
                        quality.check_unity_manifest(root)
                    (root / path).write_bytes((ROOT / path).read_bytes())
            self.assertEqual((root / manifest).read_bytes(), manifest_bytes)

    def test_missing_manifest_entry_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = root / "third_party/unity/source-manifest.json"
            manifest.parent.mkdir(parents=True)
            manifest.write_text('{"files": {}}', encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "all three source files"):
                quality.check_unity_manifest(root)


class AssetLineEndingTests(unittest.TestCase):
    def test_checkout_obeys_fixed_line_endings(self):
        quality.check_line_endings()

    def test_missing_git_is_reported_before_querying_or_writing(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "owned"
            source.write_bytes(b"original\r\n")
            with (
                patch("autosar_tooling.quality.shutil.which", return_value=None),
                patch("autosar_tooling.quality.run_bounded") as run,
                self.assertRaises(ValueError) as caught,
            ):
                quality.check_line_endings(root)
            self.assertEqual(str(caught.exception), "Asset line endings require Git on PATH")
            run.assert_not_called()
            self.assertEqual(list(root.iterdir()), [source])
            self.assertEqual(source.read_bytes(), b"original\r\n")

    def test_each_line_ending_violation_names_the_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run(["git", "init", "--quiet", str(root)], check=True)
            (root / ".gitattributes").write_text(
                "*.c text eol=crlf\n*.py text eol=lf\n", encoding="utf-8"
            )
            for name, good, bad in (("runtime.c", b"a\r\n", b"a\n"), ("tool.py", b"a\n", b"a\r\n")):
                with self.subTest(name=name):
                    path = root / name
                    path.write_bytes(good)
                    subprocess.run(["git", "add", name], cwd=root, check=True)
                    quality.check_line_endings(root)
                    path.write_bytes(bad)
                    with self.assertRaisesRegex(ValueError, re.escape(name)):
                        quality.check_line_endings(root)
                    path.write_bytes(good)
