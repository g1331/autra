"""Source contracts that cannot be asserted by a public C consumer."""

import re
import unittest

from autosar_tooling import ROOT


class BswSourceContracts(unittest.TestCase):
    bsw = ROOT / "runtime" / "bsw"

    def test_CP_SWS_LSduR_00002_CP_SWS_LSduR_91015_imports_det_runtime_service(self):
        self.assertRegex(
            (self.bsw / "src/LSduR.c").read_text(encoding="utf-8"),
            r'(?m)^#include[ \t]+"Det\.h"$',
        )
        self.assertRegex(
            (self.bsw / "include/Det.h").read_text(encoding="utf-8"),
            r"\bStd_ReturnType\s+Det_ReportRuntimeError\s*\(",
        )

    def test_SWS_CanTp_00002_SWS_CanTp_00296_private_typedefs(self):
        source = (self.bsw / "src/CanTp.c").read_text(encoding="utf-8")
        private_types = re.findall(r"(?s)\btypedef\s+(?:struct|enum)\s*\{[^}]*\}\s*(\w+)\s*;", source)
        self.assertTrue(private_types)
        for name in private_types:
            self.assertRegex(name, r"^CanTp_(?:[A-Z][a-z]*)+Type$")
        for path in (self.bsw / "include").glob("CanTp*.h"):
            header = path.read_text(encoding="utf-8")
            for name in private_types:
                self.assertNotRegex(header, rf"\b{re.escape(name)}\b", str(path))

    def test_SWS_CanTp_00285_connection_storage_is_private(self):
        source = (self.bsw / "src/CanTp.c").read_text(encoding="utf-8")
        self.assertRegex(source, r"(?m)^static\b[^;]*\bconnections\[CANTP_CONNECTION_CAPACITY\]")

    def test_SWS_Nm_00124_imports_std_types_and_comm_callbacks(self):
        for relative, header in [
            ("src/Nm.c", "ComM_Nm.h"),
            ("include/Nm.h", "ComStack_Types.h"),
            ("include/ComStack_Types.h", "Std_Types.h"),
        ]:
            self.assertRegex(
                (self.bsw / relative).read_text(encoding="utf-8"),
                rf'(?m)^#include[ \t]+"{re.escape(header)}"$',
            )
