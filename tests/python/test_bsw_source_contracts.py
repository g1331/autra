"""Source contracts that cannot be asserted by a public C consumer."""

import re
import unittest

from autosar_tooling import ROOT


class BswSourceContracts(unittest.TestCase):
    bsw = ROOT / "runtime" / "bsw"

    def test_CP_SWS_LSduR_00002_CP_SWS_LSduR_91015_imports_det_runtime_service(self):
        self.assertRegex(
            (self.bsw / "comm/LSduR/src/LSduR.c").read_text(encoding="utf-8"),
            r'(?m)^#include[ \t]+"Det\.h"$',
        )
        self.assertRegex(
            (self.bsw / "diag/Det/include/Det.h").read_text(encoding="utf-8"),
            r"\bStd_ReturnType\s+Det_ReportRuntimeError\s*\(",
        )

    def test_SWS_CanTp_00002_SWS_CanTp_00296_private_typedefs(self):
        source = (self.bsw / "comm/CanTp/src/CanTp.c").read_text(encoding="utf-8")
        private_types = re.findall(r"(?s)\btypedef\s+(?:struct|enum)\s*\{[^}]*\}\s*(\w+)\s*;", source)
        self.assertTrue(private_types)
        for name in private_types:
            self.assertRegex(name, r"^CanTp_(?:[A-Z][a-z]*)+Type$")
        for path in (self.bsw / "comm/CanTp/include").glob("CanTp*.h"):
            header = path.read_text(encoding="utf-8")
            for name in private_types:
                self.assertNotRegex(header, rf"\b{re.escape(name)}\b", str(path))

    def test_SWS_CanTp_00285_connection_storage_is_private(self):
        source = (self.bsw / "comm/CanTp/src/CanTp.c").read_text(encoding="utf-8")
        self.assertRegex(source, r"(?m)^static\b[^;]*\bconnections\[CANTP_CONNECTION_CAPACITY\]")

    def test_SWS_Nm_00124_imports_std_types_and_comm_callbacks(self):
        for relative, header in [
            ("bsw/comm/Nm/src/Nm.c", "ComM_Nm.h"),
            ("bsw/comm/Nm/include/Nm.h", "ComStack_Types.h"),
            ("common/include/ComStack_Types.h", "Std_Types.h"),
        ]:
            self.assertRegex(
                (ROOT / "runtime" / relative).read_text(encoding="utf-8"),
                rf'(?m)^#include[ \t]+"{re.escape(header)}"$',
            )

    def test_can_network_management_source_headers_and_scheduler_declarations(self):
        # Verifies[CanSM]: SWS_BSW_00004–00007, 00020
        # Verifies[CanNm]: SWS_BSW_00004–00007, 00020
        # Verifies: SWS_CanSM_00065, SWS_CanNm_00234
        for module in ("CanSM", "CanNm"):
            with self.subTest(module=module):
                source = (self.bsw / f"comm/{module}/src/{module}.c").read_text(encoding="utf-8")
                self.assertRegex(source, rf'(?m)^#include "{module}\.h"$')
                self.assertRegex(source, rf'(?m)^#include "SchM_{module}\.h"$')
                for section in ("CODE", "VAR_CLEARED_UNSPECIFIED"):
                    for operation in ("START", "STOP"):
                        self.assertIn(
                            f'#define {module.upper()}_{operation}_SEC_{section}\n#include "{module}_MemMap.h"',
                            source,
                        )
                scheduler = (ROOT / f"tests/c/fixtures/SchM_{module}.h").read_text(encoding="utf-8")
                self.assertIn(f"void {module}_MainFunction(void);", scheduler)
                self.assertRegex(source, rf"(?m)^{module.upper()}_CODE void {module}_MainFunction\(void\)")
                header = (self.bsw / f"comm/{module}/include/{module}.h").read_text(encoding="utf-8")
                self.assertIn(f"#ifndef {module.upper()}_H\n#define {module.upper()}_H", header)

    def test_SWS_CanNm_00308_imports_the_det_interface(self):
        source = (self.bsw / "comm/CanNm/src/CanNm.c").read_text(encoding="utf-8")
        self.assertRegex(source, r'(?m)^#include "Det\.h"$')

    def test_dem_source_imports_its_public_memory_mapping_and_scheduler_headers(self):
        # Verifies[Dem]: SWS_BSW_00005–00007
        source = (self.bsw / "diag/Dem/src/Dem.c").read_text(encoding="utf-8")
        for header in ("Dem.h", "Dem_MemMap.h", "SchM_Dem.h"):
            with self.subTest(header=header):
                self.assertRegex(source, rf'(?m)^#include "{re.escape(header)}"$')

    def test_persistence_source_headers_and_mapping(self):
        # Verifies[Fls]: SWS_BSW_00004–00007, 00020, 00024
        # Verifies[Fee]: SWS_BSW_00004–00007, 00020, 00024
        # Verifies[NvM]: SWS_BSW_00004–00007, 00020, 00024
        for module, layer in (("Fls", "mcal"), ("Fee", "bsw/mem"), ("NvM", "bsw/mem")):
            with self.subTest(module=module):
                path = ROOT / "runtime" / layer / module
                source = (path / f"src/{module}.c").read_text(encoding="utf-8")
                header = (path / f"include/{module}.h").read_text(encoding="utf-8")
                self.assertRegex(source, rf'(?m)^#include "{module}\.h"$')
                self.assertRegex(source, rf'(?m)^#include "SchM_{module}\.h"$')
                for operation in ("START", "STOP"):
                    self.assertIn(
                        f'#define {module.upper()}_{operation}_SEC_CODE\n#include "{module}_MemMap.h"',
                        source,
                    )
                self.assertRegex(header, r'(?m)^#include "Std_Types\.h"$')
                self.assertRegex(
                    header, rf"\bvoid\s+{module}_Init\(const {module}_ConfigType \*ConfigPtr\);"
                )
