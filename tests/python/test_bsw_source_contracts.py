"""Source contracts that cannot be asserted by a public C consumer."""

import re
import unittest

from autosar_tooling import ROOT


class BswSourceContracts(unittest.TestCase):
    bsw = ROOT / "runtime" / "bsw"

    def test_memmap_only_mutates_selectors_and_private_macros(self):
        directive = re.compile(r"(?m)^\s*#\s*(?:define|undef)\s+(\w+)")
        for root in (ROOT / "runtime", ROOT / "core/tests/fixtures", ROOT / "tests/c/fixtures"):
            for header in root.rglob("*_MemMap.h*"):
                with self.subTest(header=header):
                    for name in directive.findall(header.read_text(encoding="ascii")):
                        self.assertTrue(
                            "_SEC_" in name or "_MEMMAP" in name or name == "OS_THREAD_LOCAL",
                            f"{header.name} must leave Compiler_Cfg.h macro {name} untouched",
                        )

    def test_module_implementation_headers_and_sections(self):
        # Verifies[Adc]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[CanTrcv]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[Crc]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[Dio]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[E2E]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[EcuM]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[FiM]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[Gpt]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[IoHwAb]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[Lin]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[LinIf]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[LinSM]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[LinTrcv]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[MemAcc]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[MemIf]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[Nm]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[Pwm]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[Wdg]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[WdgIf]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[WdgM]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        # Verifies[Xcp]: SWS_BSW_00004–00006, 00020, 00170, 00171, 00249
        for relative in (
            "mcal/Adc",
            "bsw/comm/CanTrcv",
            "bsw/mem/Crc",
            "mcal/Dio",
            "bsw/lib/E2E",
            "bsw/sys/EcuM",
            "bsw/diag/FiM",
            "mcal/Gpt",
            "bsw/io/IoHwAb",
            "mcal/Lin",
            "bsw/comm/LinIf",
            "bsw/comm/LinSM",
            "bsw/comm/LinTrcv",
            "bsw/mem/MemAcc",
            "bsw/mem/MemIf",
            "bsw/comm/Nm",
            "mcal/Pwm",
            "mcal/Wdg",
            "bsw/sys/WdgIf",
            "bsw/sys/WdgM",
            "bsw/diag/Xcp",
        ):
            with self.subTest(module=relative):
                directory = ROOT / "runtime" / relative
                name = directory.name
                header = directory / "include" / f"{name}.h"
                source = (directory / "src" / f"{name}.c").read_text(encoding="utf-8")
                self.assertIn(f"{name}_", header.read_text(encoding="utf-8"))
                if f'#include "{name}.h"' not in source:
                    self.assertIn(f'#include "{name}_Cbk.h"', source)
                    callback = header.with_name(f"{name}_Cbk.h").read_text(encoding="utf-8")
                    self.assertIn(f'#include "{name}.h"', callback)
                self.assertIn(f'#include "{name}_MemMap.h"', source)
                self.assertTrue(header.with_name(f"{name}_MemMap.h").is_file())
                for folder in (directory / "src", directory / "include"):
                    names = [path.name for path in folder.iterdir()]
                    self.assertEqual(len(names), len({item.casefold() for item in names}))
                    for path in folder.glob("*.h"):
                        if not path.name.endswith("_MemMap.h"):
                            self.assertRegex(
                                path.read_text(encoding="utf-8"),
                                r"(?ms)^#ifndef (\w+)\s+#define \1\b.*^#endif",
                            )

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
        private_types = re.findall(
            r"(?s)\btypedef\s+(?:struct|enum)\s*\{[^}]*\}\s*(\w+)\s*;", source
        )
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
                self.assertRegex(
                    source, rf"(?m)^{module.upper()}_SEC_CODE void\s+{module}_MainFunction\(void\)"
                )
                header = (self.bsw / f"comm/{module}/include/{module}.h").read_text(
                    encoding="utf-8"
                )
                self.assertIn(f"#ifndef {module.upper()}_H\n#define {module.upper()}_H", header)

    def test_cansm_public_and_private_interfaces(self):
        # Verifies: SWS_CanSM_00008, 00243, 00597, 00598, 91002, 91003
        # Verifies[CanSM]: SWS_BSW_00010, 00024, 00036, 00048, 00060, 00101–00105, 00110
        # Verifies[CanSM]: SWS_BSW_00119–00121, 00123–00125, 00129–00131, 00133, 00138, 00146
        # Verifies[CanSM]: SWS_BSW_00153, 00154, 00162, 00170–00173, 00186, 00210, 00234, 00249, 00257
        root = self.bsw / "comm/CanSM"
        source = (root / "src/CanSM.c").read_text(encoding="utf-8")
        header = (root / "include/CanSM.h").read_text(encoding="utf-8")
        version = (root / "include/CanSM_Version.h").read_text(encoding="utf-8")
        names = [path.name for path in root.rglob("*") if path.is_file()]
        self.assertEqual(len(names), len({name.casefold() for name in names}))
        for path in (root / "include").glob("*.h"):
            self.assertTrue(path.name.startswith("CanSM"))
            if path.name != "CanSM_MemMap.h":
                guard = path.name.upper().replace(".", "_")
                self.assertIn(f"#ifndef {guard}\n#define {guard}", path.read_text(encoding="utf-8"))
        for part in ("MAJOR", "MINOR", "PATCH"):
            self.assertIn(f"CANSM_SW_{part}_VERSION AUTRA_SW_{part}_VERSION", version)
        self.assertNotIn("CANSM_VENDOR_ID", version)
        for text, imports in [
            (source, ["BswM_CanSM", "ComM", "SchM_CanSM", "Det", "CanSM", "CanSM_Cfg"]),
            (header, ["Std_Types", "CanIf", "Dem_Types", "Rte_ComM_Type"]),
        ]:
            for dependency in imports:
                self.assertIn(f'#include "{dependency}.h"', text)
                for problem in ("missing", "incompatible"):
                    self.assertIn(f"-> {dependency}.h: {problem} AUTOSAR release", text)
            self.assertNotRegex(text, r'#include [<"](?:Os\.h|FreeRTOS|pthread|stdlib|stdio)')
            code = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
            self.assertNotRegex(code, r"\b(?:int|long|short|float|double|char|asm|__attribute__)\b")
            for name in re.findall(r"}\s*(\w+Type);", code):
                self.assertRegex(name, r"^CanSM_[A-Z]\w+Type$")
        self.assertIn("CanSM_Init(const CanSM_ConfigType *ConfigPtr)", header)
        self.assertIn("CanSM_BswMCurrentStateType", header)
        self.assertNotIn("CanSM_MainFunction", header)
        self.assertEqual(source.count("CanSM_MainFunction("), 1)
        self.assertRegex(source, r"(?m)^CANSM_SEC_CODE void\s+CanSM_MainFunction\(void\)")
        public = set(re.findall(r"(?m)^CANSM_SEC_CODE\s+\w+\s+(CanSM_\w+)\(", source))
        self.assertEqual(
            public - {"CanSM_MainFunction"}, set(re.findall(r"\b(CanSM_\w+)\(", header))
        )
        for callback in ("ControllerBusOff", "ControllerModeIndication", "TxTimeoutException"):
            self.assertIn(f"CANSM_SEC_CODE void CanSM_{callback}(", header)
        for private in ("CanSM_StateType", "CanSM_ControllerType", "CanSM_PhaseType"):
            self.assertIn(private, source)
            self.assertNotIn(private, header)
        for symbol in ("sm_states", "sm_controllers", "sm_config", "sm_passive"):
            self.assertRegex(source, rf"(?m)^static CANSM_SEC_VAR_CLEARED [^;]*\b{symbol}\b")
        for switch in ("SET_BAUDRATE_API", "TX_OFFLINE_ACTIVE_SUPPORT", "PNC_SUPPORT"):
            self.assertIn(f"#if (CANSM_{switch} == STD_ON)", source)
        for name in re.findall(r"(?m)^#define (CANSM_E_\w+)", source):
            self.assertRegex(name, r"^CANSM_E_[A-Z_]+$")
        for api in ("SetControllerMode", "GetPduMode", "SetPduMode", "SetBaudrate"):
            self.assertIn(f"CanIf_{api}(", source)

    def test_cannm_selected_header_dependencies_and_private_state(self):
        # Verifies: SWS_CanNm_00312, 00324–00326, 00146, 00447
        # Verifies[CanNm]: SWS_BSW_00010, 00024, 00036, 00048, 00060, 00101–00105, 00110
        # Verifies[CanNm]: SWS_BSW_00119–00121, 00123–00125, 00129–00131, 00133, 00138, 00146
        # Verifies[CanNm]: SWS_BSW_00153, 00154, 00162, 00170–00173, 00186, 00210, 00234, 00249, 00257
        root = self.bsw / "comm/CanNm"
        source = (root / "src/CanNm.c").read_text(encoding="utf-8")
        header = (root / "include/CanNm.h").read_text(encoding="utf-8")
        version = (root / "include/CanNm_Version.h").read_text(encoding="utf-8")
        names = [path.name for path in root.rglob("*") if path.is_file()]
        self.assertEqual(len(names), len({name.casefold() for name in names}))
        for path in (root / "include").glob("*.h"):
            self.assertTrue(path.name.startswith("CanNm"))
            if path.name != "CanNm_MemMap.h":
                guard = path.name.upper().replace(".", "_")
                self.assertIn(f"#ifndef {guard}\n#define {guard}", path.read_text(encoding="utf-8"))
        for part in ("MAJOR", "MINOR", "PATCH"):
            self.assertIn(f"CANNM_SW_{part}_VERSION AUTRA_SW_{part}_VERSION", version)
        self.assertNotIn("CANNM_VENDOR_ID", version)
        for text, imports in [
            (
                source,
                [
                    "SchM_CanNm",
                    "Det",
                    "CanNm",
                    "CanNm_Cfg",
                    "LSduR_CanNm",
                    "PduR_CanNm",
                    "CanSM_CanIf",
                ],
            ),
            (header, ["Nm"]),
        ]:
            for dependency in imports:
                self.assertIn(f'#include "{dependency}.h"', text)
                for problem in ("missing", "incompatible"):
                    self.assertIn(f"-> {dependency}.h: {problem} AUTOSAR release", text)
            self.assertNotRegex(text, r'#include [<"](?:Os\.h|FreeRTOS|pthread|stdlib|stdio)')
            code = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
            self.assertNotRegex(code, r"\b(?:int|long|short|float|double|char|asm|__attribute__)\b")
            for name in re.findall(r"}\s*(\w+Type);", code):
                self.assertRegex(name, r"^CanNm_[A-Z]\w+Type$")
        # Verifies: SWS_CanNm_00245, 00305, 00309
        nm_header = (self.bsw / "comm/Nm/include/Nm.h").read_text(encoding="utf-8")
        for dependency in ("NmStack_types.h", "ComStack_Types.h", "Std_Types.h"):
            self.assertIn(f'#include "{dependency}"', nm_header)
        for kind in (
            "NetworkHandleType",
            "PduIdType",
            "PduInfoType",
            "Nm_ModeType",
            "Nm_StateType",
            "Std_ReturnType",
        ):
            self.assertIn(kind, header)
        self.assertNotIn("CanNm_MainFunction", header)
        self.assertRegex(source, r"(?m)^CANNM_SEC_CODE void\s+CanNm_MainFunction\(void\)")
        public = set(re.findall(r"(?m)^CANNM_SEC_CODE\s+\w+\s+(CanNm_\w+)\(", source))
        self.assertEqual(
            public - {"CanNm_MainFunction"}, set(re.findall(r"\b(CanNm_\w+)\(", header))
        )
        for private in ("CanNm_ChannelStateType", "CanNm_NoticeType"):
            self.assertIn(private, source)
            self.assertNotIn(private, header)
        for symbol in ("cannm_state", "cannm_config"):
            self.assertRegex(source, rf"(?m)^static CANNM_SEC_VAR_CLEARED [^;]*\b{symbol}\b")
        self.assertIn("#if (CANNM_DEV_ERROR_DETECT == STD_ON)", source)
        self.assertIn("#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)", source)
        for name in re.findall(r"(?m)^#define (CANNM_E_\w+)", source):
            self.assertRegex(name, r"^CANNM_E_[A-Z_]+$")
        self.assertNotIn("CanIf_Transmit(", source)
        for api in ("LSduR_CanNmTransmit", "PduR_CanNmTriggerTransmit", "PduR_CanNmTxConfirmation"):
            self.assertIn(f"{api}(", source)

    def test_SWS_CanNm_00308_imports_the_det_interface(self):
        source = (self.bsw / "comm/CanNm/src/CanNm.c").read_text(encoding="utf-8")
        self.assertRegex(source, r'(?m)^#include "Det\.h"$')

    def test_oseknm_source_contracts(self):
        root = self.bsw / "comm/OsekNm"
        source = (root / "src/OsekNm.c").read_text(encoding="utf-8")
        header = (root / "include/OsekNm.h").read_text(encoding="utf-8")
        version = (root / "include/OsekNm_Version.h").read_text(encoding="utf-8")
        names = [path.name for path in root.rglob("*") if path.is_file()]
        self.assertEqual(len(names), len({name.casefold() for name in names}))
        for path in (root / "include").glob("*.h"):
            self.assertTrue(path.name.startswith("OsekNm"))
            if path.name != "OsekNm_MemMap.h":
                guard = path.name.upper().replace(".", "_")
                self.assertIn(f"#ifndef {guard}\n#define {guard}", path.read_text(encoding="utf-8"))
        for part in ("MAJOR", "MINOR", "PATCH"):
            self.assertIn(f"OSEKNM_SW_{part}_VERSION AUTRA_SW_{part}_VERSION", version)
        self.assertIn("#define OSEKNM_MODULE_ID 2048U", version)
        self.assertNotIn("OSEKNM_VENDOR_ID", version)
        for text, imports in [
            (
                source,
                ["SchM_OsekNm", "Det", "OsekNm", "OsekNm_Cfg", "LSduR_OsekNm", "Can_GeneralTypes"],
            ),
            (header, ["Nm"]),
        ]:
            for dependency in imports:
                self.assertIn(f'#include "{dependency}.h"', text)
                for problem in ("missing", "incompatible"):
                    self.assertIn(f"-> {dependency}.h: {problem} AUTOSAR release", text)
            self.assertNotRegex(text, r'#include [<"](?:Os\.h|FreeRTOS|pthread|stdlib|stdio)')
            code = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
            self.assertNotRegex(code, r"\b(?:int|long|short|float|double|char|asm|__attribute__)\b")
            for name in re.findall(r"}\s*(\w+Type);", code):
                self.assertRegex(name, r"^OsekNm_[A-Z]\w+Type$")
        self.assertNotIn("OsekNm_MainFunction", header)
        self.assertRegex(source, r"(?m)^OSEKNM_SEC_CODE void\s+OsekNm_MainFunction\(void\)")
        public = set(re.findall(r"(?m)^OSEKNM_SEC_CODE\s+\w+\s+(OsekNm_\w+)\(", source))
        self.assertEqual(
            public - {"OsekNm_MainFunction"}, set(re.findall(r"\b(OsekNm_\w+)\(", header))
        )
        for private in ("OsekNm_ChannelStateType", "OsekNm_InternalStateType", "OsekNm_TxKindType"):
            self.assertIn(private, source)
            self.assertNotIn(private, header)
        for symbol in ("oseknm_state", "oseknm_config"):
            self.assertRegex(source, rf"(?m)^static OSEKNM_SEC_VAR_CLEARED [^;]*\b{symbol}\b")
        self.assertIn("#if (OSEKNM_DEV_ERROR_DETECT == STD_ON)", source)
        self.assertIn("#if !(OSEKNM_PASSIVE_MODE_ENABLED == STD_ON)", source)
        self.assertNotIn("CanIf_Transmit(", source)
        self.assertIn("LSduR_OsekNmTransmit(", source)
        self.assertNotIn("Nm_StateChangeNotification", source)
        self.assertNotIn("Nm_PduRxIndication", source)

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

    def test_storage_lower_chain_source_contracts_and_bsw_general(self):
        # Verifies[Fee]: SWS_BSW_00010, 00036, 00048, 00060, 00101–00110, 00119–00121, 00123–00125
        # Verifies[Fee]: SWS_BSW_00129–00131, 00133, 00138, 00146, 00153, 00154, 00162, 00170–00173
        # Verifies[Fee]: SWS_BSW_00186, 00210, 00234, 00249, 00257
        # Verifies[Fls]: SWS_BSW_00010, 00036, 00048, 00060, 00101–00110, 00119–00121, 00123–00125
        # Verifies[Fls]: SWS_BSW_00129–00131, 00133, 00138, 00146, 00153, 00154, 00162, 00170–00173
        # Verifies[Fls]: SWS_BSW_00186, 00210, 00234, 00249, 00257
        # Verifies[NvM]: SWS_BSW_00008, 00010, 00036, 00048, 00060, 00101–00110, 00119–00121, 00123–00125
        # Verifies[NvM]: SWS_BSW_00129–00131, 00133, 00137, 00138, 00146, 00153, 00154, 00162, 00170–00173
        # Verifies[NvM]: SWS_BSW_00186, 00210, 00234, 00249, 00257
        for module, layer, deps in (
            ("NvM", "bsw/mem", ["NvM", "Crc", "MemIf", "Det", "SchM_NvM"]),
            ("MemIf", "bsw/mem", ["MemIf", "Det"]),
            ("Fee", "bsw/mem", ["Fee", "MemAcc", "Det", "SchM_Fee"]),
            ("MemAcc", "bsw/mem", ["MemAcc", "Fls", "Det", "SchM_MemAcc"]),
            ("Fls", "mcal", ["Fls", "Det", "SchM_Fls"]),
        ):
            with self.subTest(module=module):
                root = ROOT / "runtime" / layer / module
                source = (root / f"src/{module}.c").read_text(encoding="utf-8")
                header = (root / f"include/{module}.h").read_text(encoding="utf-8")
                version = (root / f"include/{module}_Version.h").read_text(encoding="utf-8")
                upper = module.upper()
                names = [path.name for path in root.rglob("*") if path.is_file()]
                self.assertEqual(len(names), len({name.casefold() for name in names}))
                for path in (root / "include").glob("*.h"):
                    self.assertTrue(path.name.startswith(module))
                    if path.name != f"{module}_MemMap.h":
                        guard = path.name.upper().replace(".", "_")
                        self.assertIn(
                            f"#ifndef {guard}\n#define {guard}", path.read_text(encoding="utf-8")
                        )
                for part in ("MAJOR", "MINOR", "PATCH"):
                    self.assertIn(f"{upper}_SW_{part}_VERSION AUTRA_SW_{part}_VERSION", version)
                self.assertNotIn(f"{upper}_VENDOR_ID", version)
                for dep in deps:
                    self.assertIn(f'#include "{dep}.h"', source)
                for text in (source, header):
                    self.assertNotRegex(
                        text, r'#include [<"](?:Os\.h|FreeRTOS|pthread|stdlib|stdio)'
                    )
                    code = re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL)
                    self.assertNotRegex(
                        code, r"\b(?:int|long|short|float|double|char|asm|__attribute__)\b"
                    )
                if module == "MemIf":
                    self.assertIn("dev_error_detect", source)
                else:
                    self.assertIn(f"#if ({upper}_DEV_ERROR_DETECT == STD_ON)", source)
                self.assertIn(f"-> {module}_Version.h: missing AUTOSAR release", header)
                self.assertIn(f"-> {module}_MemMap.h: incompatible AUTOSAR release", header)
        # Verify layered call boundaries: NvM -> MemIf -> Fee -> MemAcc -> Fls.
        nvm_src = (self.bsw / "mem/NvM/src/NvM.c").read_text(encoding="utf-8")
        self.assertIn('#include "MemIf.h"', nvm_src)
        self.assertNotIn('#include "Fee.h"', nvm_src)
        self.assertNotIn('#include "Dem.h"', nvm_src)
        self.assertIn("dem->report(event_id, status)", nvm_src)
        self.assertIn("#if (NVM_API_CONFIG_CLASS >= NVM_API_CONFIG_CLASS_2)", nvm_src)
        self.assertIn("#if (NVM_API_CONFIG_CLASS == NVM_API_CONFIG_CLASS_3)", nvm_src)
        self.assertNotIn("ISR(", nvm_src)
        fee_src = (self.bsw / "mem/Fee/src/Fee.c").read_text(encoding="utf-8")
        self.assertIn('#include "MemAcc.h"', fee_src)
        self.assertNotIn('#include "Fls.h"', fee_src)
