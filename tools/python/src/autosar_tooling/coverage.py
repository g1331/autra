"""Draw the AUTOSAR layered view with each delivered module's requirement accounting.

Two SVG files come from one module table and one accounting run:

- architecture.svg: the delivered stack, for the README;
- architecture-full.svg: every SWS document of the pinned archive, grouped by layer and
  bus, with the roadmap stage that would take on each module not provided yet.

A delivered module's ring spans all items of its SWS: verified (Verifies: and 已核对),
known gaps, items not reviewed yet, and the rest (not applicable to the supported
configuration) as the track. The ring percentage uses the full SWS document as its
denominator, while tooltips also report the verified share among in-scope items. The
figures are computed from the archive on each run, like the requirements command, and
are never committed.
"""

from __future__ import annotations

import math
import re
import sys
import zipfile
from dataclasses import dataclass
from pathlib import Path
from xml.sax.saxutils import escape

from autosar_tooling import ROOT, archive_path, requirements

DELIVERED, SUBSTITUTE, ABSENT = "delivered", "substitute", "absent"
PLANNED_CORE = "planned_core"
PLANNED_EXTENSION = "planned_extension"
OUT_OF_SCOPE = "out_of_scope"
CROSS_CUTTING = "cross_cutting"
ABSENT_TIERS = (PLANNED_CORE, PLANNED_EXTENSION, OUT_OF_SCOPE)

TIER_META: dict[str, tuple[str, str, str, str, str, str, str]] = {
    # tier: (legend_label, badge, fill, stroke, label_ink, badge_ink, label_weight)
    PLANNED_CORE: ("planned (v1.0.0)", "v1.0.0", "#eef2ff", "#6366f1", "#312e81", "#4338ca", "600"),
    PLANNED_EXTENSION: (
        "planned (v1.x+)",
        "v1.x+",
        "#fffbeb",
        "#e0a243",
        "#78350f",
        "#b45309",
        "500",
    ),
    OUT_OF_SCOPE: ("out of scope", "out", "#f3f4f6", "#d1d5db", "#6b7280", "#9ca3af", "400"),
    CROSS_CUTTING: (
        "cross-cutting",
        "per module",
        "#f8fafc",
        "#94a3b8",
        "#475569",
        "#64748b",
        "500",
    ),
}

NOTE_CORE_IPDUM = "v1.0.0 — multiplexed I-PDU host BSW"
NOTE_CORE_MCAL = "v1.0.0 — real-MCU vendor MCAL seam"
NOTE_EXT_ETH = "v1.x+ — automotive Ethernet / SOA ecosystem"
NOTE_EXT_SEC = "v1.x+ — onboard security & crypto stack"
NOTE_EXT_TIME = "v1.x+ — time sync & timing extension"
NOTE_EXT_DLT = "v1.x+ — diagnostic log & trace extension"
NOTE_EXT_MEM = "v1.x+ — bulk NV / EEPROM / memory extension"
NOTE_EXT_COM = "v1.x+ — large-data, mirroring & transformer extension"
NOTE_EXT_MCLIB = "v1.x+ — multicore BSW library extension"
NOTE_EXT_J1939 = "v1.x+ — SAE J1939 commercial-vehicle protocol stack (scheduled after OsekNm)"
NOTE_EXT_BFX = "v1.x+ — bitfield standard function library"
NOTE_EXT_MSFL = "v1.x+ — Memory Standard Function Library (standard memory routines)"
NOTE_EXT_CANXL = "v1.x+ — CAN XL next-generation CAN bus extension"
NOTE_EXT_MBD_LIB = (
    "v1.x+ — MBD math & interpolation library (on-demand for Simulink/TargetLink ecosystem)"
)
NOTE_EXT_ISO15118 = "v1.x+ — ISO 15118 EV charging stack (deferred after Ethernet & crypto stack)"
NOTE_OOS_V2X = "out of scope — V2X vehicle-to-everything communication stack"
NOTE_OOS_FLEXRAY = "out of scope — FlexRay legacy bus stack"
NOTE_OOS_SPECIAL_BUS = "out of scope — TTCAN / wireless Ethernet specialized bus"
NOTE_OOS_HW_TEST = "out of scope — vendor MCU hardware self-test"
NOTE_OOS_SWCLUC = "out of scope — software cluster connection"


@dataclass(frozen=True)
class Module:
    label: str
    document: str  # SWS document name without the SWS_ prefix
    status: str = ABSENT
    note: str = ""  # concise human-readable roadmap stage, rationale, or substitute label
    tier: str = ""  # explicit tier for ABSENT modules: PLANNED_CORE / PLANNED_EXTENSION / OUT_OF_SCOPE / CROSS_CUTTING


def m(label: str, document: str, note: str = "", status: str = ABSENT, tier: str = "") -> Module:
    return Module(label, document, status, note, tier)


def d(label: str, document: str) -> Module:
    return Module(label, document, DELIVERED)


def planned_core(label: str, document: str, note: str) -> Module:
    return Module(label, document, ABSENT, note, PLANNED_CORE)


def planned_ext(label: str, document: str, note: str) -> Module:
    return Module(label, document, ABSENT, note, PLANNED_EXTENSION)


def out_of_scope(label: str, document: str, note: str) -> Module:
    return Module(label, document, ABSENT, note, OUT_OF_SCOPE)


def cross_spec(label: str, document: str, note: str, tier: str = CROSS_CUTTING) -> Module:
    return Module(label, document, ABSENT, note, tier)


# Every SWS document of R24-11 CP exactly once; load_documents() refuses any difference.
GROUPS: list[tuple[str, list[Module]]] = [
    (
        "System Services",
        [
            d("Os", "OS"),
            d("BswM", "BSWModeManager"),
            d("Det", "DefaultErrorTracer"),
            d("EcuM", "ECUStateManager"),
            d("WdgM", "WatchdogManager"),
            d("WdgIf", "WatchdogInterface"),
            d("FiM", "FunctionInhibitionManager"),
            out_of_scope("HwTm", "HWTestManager", NOTE_OOS_HW_TEST),
            planned_ext("StbM", "SynchronizedTimeBaseManager", NOTE_EXT_TIME),
            planned_ext("Tm", "TimeService", NOTE_EXT_TIME),
            planned_ext("IdsM", "IntrusionDetectionSystemManager", NOTE_EXT_SEC),
            planned_ext("Firewall", "Firewall", NOTE_EXT_SEC),
            out_of_scope("SwCluC", "SoftwareClusterConnection", NOTE_OOS_SWCLUC),
        ],
    ),
    (
        "Diagnostics",
        [
            d("Dcm", "DiagnosticCommunicationManager"),
            d("Dem", "DiagnosticEventManager"),
            planned_ext("Dlt", "DiagnosticLogAndTrace", NOTE_EXT_DLT),
            d("Xcp", "XCP"),
            planned_ext("J1939Dcm", "SAEJ1939DiagnosticCommunicationManager", NOTE_EXT_J1939),
        ],
    ),
    (
        "Memory",
        [
            d("NvM", "NVRAMManager"),
            planned_ext("BulkNvM", "BulkNvDataManager", NOTE_EXT_MEM),
            d("MemIf", "MemoryAbstractionInterface"),
            d("MemAcc", "MemoryAccess"),
            d("Fee", "FlashEEPROMEmulation"),
            planned_ext("Ea", "EEPROMAbstraction", NOTE_EXT_MEM),
        ],
    ),
    (
        "Communication",
        [
            d("Com", "COM"),
            d("PduR", "PDURouter"),
            d("LSduR", "LSduRouter"),
            d("ComM", "COMManager"),
            d("Nm", "NetworkManagementInterface"),
            planned_core("IpduM", "IPDUMultiplexer", NOTE_CORE_IPDUM),
            planned_ext("LdCom", "LargeDataCOM", NOTE_EXT_COM),
            planned_ext("SecOC", "SecureOnboardCommunication", NOTE_EXT_SEC),
            planned_ext("Mirror", "BusMirroring", NOTE_EXT_COM),
            planned_ext("ComXf", "COMBasedTransformer", NOTE_EXT_COM),
            planned_ext("E2EXf", "E2ETransformer", NOTE_EXT_COM),
            planned_ext("SomeIpXf", "SOMEIPTransformer", NOTE_EXT_ETH),
        ],
    ),
    (
        "CAN",
        [
            d("CanIf", "CANInterface"),
            d("CanTp", "CANTransportLayer"),
            d("CanSM", "CANStateManager"),
            d("CanNm", "CANNetworkManagement"),
            d("CanTrcv", "CANTransceiverDriver"),
            planned_ext("CanXLTrcv", "CANXLTransceiverDriver", NOTE_EXT_CANXL),
            planned_ext("CanTSyn", "TimeSyncOverCAN", NOTE_EXT_TIME),
            planned_ext("J1939Tp", "SAEJ1939TransportLayer", NOTE_EXT_J1939),
            planned_ext("J1939Nm", "SAEJ1939NetworkManagement", NOTE_EXT_J1939),
            planned_ext("J1939Rm", "SAEJ1939RequestManager", NOTE_EXT_J1939),
            planned_ext("J1939FSP", "SAEJ1939FunctionalSafetyCommProtocol", NOTE_EXT_J1939),
            out_of_scope("TtcanIf", "TTCANInterface", NOTE_OOS_SPECIAL_BUS),
        ],
    ),
    (
        "LIN",
        [
            d("LinIf", "LINInterface"),
            d("LinSM", "LINStateManager"),
            d("LinTrcv", "LINTransceiverDriver"),
        ],
    ),
    (
        "FlexRay",
        [
            out_of_scope("FrIf", "FlexRayInterface", NOTE_OOS_FLEXRAY),
            out_of_scope("FrSM", "FlexRayStateManager", NOTE_OOS_FLEXRAY),
            out_of_scope("FrNm", "FlexRayNetworkManagement", NOTE_OOS_FLEXRAY),
            out_of_scope("FrTp", "FlexRayISOTransportLayer", NOTE_OOS_FLEXRAY),
            out_of_scope("FrArTp", "FlexRayARTransportLayer", NOTE_OOS_FLEXRAY),
            out_of_scope("FrTrcv", "FlexRayTransceiverDriver", NOTE_OOS_FLEXRAY),
            out_of_scope("FrTSyn", "TimeSyncOverFlexRay", NOTE_OOS_FLEXRAY),
        ],
    ),
    (
        "Ethernet",
        [
            planned_ext("EthIf", "EthernetInterface", NOTE_EXT_ETH),
            planned_ext("EthSM", "EthernetStateManager", NOTE_EXT_ETH),
            planned_ext("EthSwt", "EthernetSwitchDriver", NOTE_EXT_ETH),
            planned_ext("EthTrcv", "EthernetTransceiverDriver", NOTE_EXT_ETH),
            planned_ext("TcpIp", "TcpIp", NOTE_EXT_ETH),
            planned_ext("SoAd", "SocketAdaptor", NOTE_EXT_ETH),
            planned_ext("DoIP", "DiagnosticOverIP", NOTE_EXT_ETH),
            planned_ext("Sd", "ServiceDiscovery", NOTE_EXT_ETH),
            planned_ext("SomeIpTp", "SOMEIPTransportProtocol", NOTE_EXT_ETH),
            planned_ext("UdpNm", "UDPNetworkManagement", NOTE_EXT_ETH),
            planned_ext("EthTSyn", "TimeSyncOverEthernet", NOTE_EXT_ETH),
            planned_ext("MACsec", "MACsecKeyAgreement", NOTE_EXT_ETH),
            planned_ext("1722Tp", "IEEE1722TransportLayer", NOTE_EXT_ETH),
            planned_ext("DDS", "DataDistributionService", NOTE_EXT_ETH),
            out_of_scope("WEthTrcv", "WirelessEthernetTransceiverDriver", NOTE_OOS_SPECIAL_BUS),
        ],
    ),
    (
        "Crypto",
        [
            planned_ext("Csm", "CryptoServiceManager", NOTE_EXT_SEC),
            planned_ext("CryIf", "CryptoInterface", NOTE_EXT_SEC),
            planned_ext("KeyM", "KeyManager", NOTE_EXT_SEC),
        ],
    ),
    (
        "V2X / Charging",
        [
            out_of_scope("V2xM", "V2XManagement", NOTE_OOS_V2X),
            out_of_scope("V2xBtp", "V2XBasicTransport", NOTE_OOS_V2X),
            out_of_scope("V2xGn", "V2XGeoNetworking", NOTE_OOS_V2X),
            out_of_scope("V2xFac", "V2XFacilities", NOTE_OOS_V2X),
            out_of_scope("V2xDm", "V2XDataManager", NOTE_OOS_V2X),
            out_of_scope("CnV2xM", "ChineseV2XManagement", NOTE_OOS_V2X),
            out_of_scope("CnV2xMsg", "ChineseV2XMessage", NOTE_OOS_V2X),
            out_of_scope("CnV2xNet", "ChineseV2XNetwork", NOTE_OOS_V2X),
            out_of_scope("CnV2xSec", "ChineseV2XSecurity", NOTE_OOS_V2X),
            planned_ext("ISO15118", "ISO15118Charging", NOTE_EXT_ISO15118),
        ],
    ),
    ("I/O", [d("IoHwAb", "IOHardwareAbstraction")]),
    (
        "Libraries",
        [
            d("Crc", "CRCLibrary"),
            d("E2E", "E2ELibrary"),
            planned_ext("Bfx", "BFXLibrary", NOTE_EXT_BFX),
            planned_ext("Efx", "EFXLibrary", NOTE_EXT_MBD_LIB),
            planned_ext("Ifl", "IFLLibrary", NOTE_EXT_MBD_LIB),
            planned_ext("Ifx", "IFXLibrary", NOTE_EXT_MBD_LIB),
            planned_ext("Mfl", "MFLLibrary", NOTE_EXT_MBD_LIB),
            planned_ext("Mfx", "MFXLibrary", NOTE_EXT_MBD_LIB),
            planned_ext("Msfl", "MSFLibrary", NOTE_EXT_MSFL),
            planned_ext("McLib", "BSWMulticoreLibrary", NOTE_EXT_MCLIB),
        ],
    ),
]
MCAL = [
    d("Can", "CANDriver"),
    planned_ext("CanXL", "CANXLDriver", NOTE_EXT_CANXL),
    out_of_scope("Ttcan", "TTCANDriver", NOTE_OOS_SPECIAL_BUS),
    d("Lin", "LINDriver"),
    out_of_scope("Fr", "FlexRayDriver", NOTE_OOS_FLEXRAY),
    planned_ext("Eth", "EthernetDriver", NOTE_EXT_ETH),
    out_of_scope("WEth", "WirelessEthernetDriver", NOTE_OOS_SPECIAL_BUS),
    out_of_scope("CV2x", "CellularV2XDriver", NOTE_OOS_V2X),
    planned_ext("Crypto", "CryptoDriver", NOTE_EXT_SEC),
    planned_core("Mcu", "MCUDriver", NOTE_CORE_MCAL),
    planned_core("Port", "PortDriver", NOTE_CORE_MCAL),
    d("Dio", "DIODriver"),
    d("Adc", "ADCDriver"),
    d("Gpt", "GPTDriver"),
    d("Pwm", "PWMDriver"),
    planned_core("Icu", "ICUDriver", NOTE_CORE_MCAL),
    planned_core("Ocu", "OCUDriver", NOTE_CORE_MCAL),
    planned_core("Spi", "SPIHandlerDriver", NOTE_CORE_MCAL),
    planned_core("I2c", "I2CDriver", NOTE_CORE_MCAL),
    d("Wdg", "WatchdogDriver"),
    d("Fls", "FlashDriver"),
    planned_ext("Eep", "EEPROMDriver", NOTE_EXT_MEM),
    planned_ext("Mem", "MemoryDriver", NOTE_EXT_MEM),
    out_of_scope("CorTst", "CoreTest", NOTE_OOS_HW_TEST),
    out_of_scope("FlsTst", "FlashTest", NOTE_OOS_HW_TEST),
    out_of_scope("RamTst", "RAMTest", NOTE_OOS_HW_TEST),
]
# The project code that stands in for a standard module on the host targets.
SUBSTITUTES: dict[str, str] = {}
# Companion protocol modules delivered outside the R24-11 123-SWS inventory.
COMPANION_MODULES: frozenset[str] = frozenset({"OsekNm"})
# Specifications that are not BSW modules; BSWGeneral is accounted per module elsewhere.
RTE = d("RTE", "RTE")
CROSS = [
    d("StdTypes", "StandardTypes"),
    d("PlatformTypes", "PlatformTypes"),
    d("ComStackTypes", "CommunicationStackTypes"),
    d("MemMap", "MemoryMapping"),
    cross_spec(
        "ARTI", "ARTI", "v1.x+ — OS hooks active; cross-BSW tracing in v1.x+", PLANNED_EXTENSION
    ),
    cross_spec(
        "BSW General",
        "BSWGeneral",
        "per module — accounted on each delivered BSW module",
        CROSS_CUTTING,
    ),
]
BSW = [module for _, modules in GROUPS for module in modules] + MCAL
TABLE = [*BSW, RTE, *CROSS]
BY_LABEL = {module.label: module for module in TABLE}

SEGMENTS = (("verified", "#2f9e5b"), ("gap", "#e0603a"), ("open", "#8aa0bf"))
LEGEND = (*SEGMENTS, ("outside", "#e5e7eb"))
LEGEND_TEXT = {
    "verified": "verified",
    "gap": "known gap",
    "open": "not yet reviewed",
    "outside": "outside the supported configuration",
}
FONT = 'font-family="Segoe UI, Helvetica, Arial, sans-serif"'


@dataclass(frozen=True)
class Tally:
    total: int
    verified: int
    gap: int
    open: int

    @property
    def percent(self) -> int:
        return round(100 * self.verified / self.total) if self.total else 0

    @property
    def in_scope(self) -> int:
        return self.verified + self.gap + self.open

    @property
    def in_scope_percent(self) -> int:
        return round(100 * self.verified / self.in_scope) if self.in_scope else 0


def documents(archive: Path) -> set[str]:
    """The SWS document names of the archive, without the SWS_ prefix."""
    pattern = re.compile(r"/AUTOSAR_CP_SWS_(\w+)\.arxml$")
    with zipfile.ZipFile(archive) as bundle:
        return {match.group(1) for name in bundle.namelist() if (match := pattern.search(name))}


def tally(archive: Path, root: Path, document: str) -> Tally:
    specification = requirements.load(archive, f"SWS_{document}")
    found = requirements.collect(root, {requirements.prefix(key) for key in specification.items})
    counts, undisposed, _, _ = requirements.account(specification, found)
    return Tally(
        len(specification.items),
        counts["verified"] + counts["inspected"],
        counts["gap"],
        len(undisposed),
    )


def tier_counts(modules: list[Module] | None = None) -> dict[str, int]:
    source = BSW if modules is None else modules
    return {
        DELIVERED: sum(module.status == DELIVERED for module in source),
        PLANNED_CORE: sum(
            module.status == ABSENT and module.tier == PLANNED_CORE for module in source
        ),
        PLANNED_EXTENSION: sum(
            module.status == ABSENT and module.tier == PLANNED_EXTENSION for module in source
        ),
        OUT_OF_SCOPE: sum(
            module.status == ABSENT and module.tier == OUT_OF_SCOPE for module in source
        ),
    }


def check_classifications() -> None:
    problems: list[str] = []
    for module in BSW:
        if module.status != ABSENT:
            continue
        if module.tier not in ABSENT_TIERS:
            problems.append(f"{module.label}: missing or invalid tier {module.tier!r}")
        if not module.note.strip() or module.note.strip() == "—":
            problems.append(f"{module.label}: missing human-readable note")
    for module in CROSS:
        if module.status != ABSENT:
            continue
        if module.tier not in (*ABSENT_TIERS, CROSS_CUTTING):
            problems.append(
                f"{module.label}: missing or invalid cross-cutting tier {module.tier!r}"
            )
        if not module.note.strip() or module.note.strip() == "—":
            problems.append(f"{module.label}: missing human-readable note")
    counts = tier_counts(BSW)
    absent_total = sum(module.status == ABSENT for module in BSW)
    classified_total = counts[PLANNED_CORE] + counts[PLANNED_EXTENSION] + counts[OUT_OF_SCOPE]
    if classified_total != absent_total:
        problems.append(
            f"classified absent BSW count ({classified_total}) != total ABSENT ({absent_total})"
        )
    if problems:
        raise requirements.RequirementError(
            "undelivered module classification errors: " + "; ".join(problems)
        )


def check_table(official: set[str]) -> None:
    listed = [module.document for module in TABLE]
    duplicated = sorted({name for name in listed if listed.count(name) > 1})
    missing, unknown = sorted(official - set(listed)), sorted(set(listed) - official)
    if duplicated or missing or unknown:
        raise requirements.RequirementError(
            f"the module table must list each SWS document once: missing {missing}, unknown {unknown}, duplicated {duplicated}"
        )


class Canvas:
    def __init__(self, width: int, height: int, tallies: dict[str, Tally]):
        self.width, self.height, self.tallies = width, height, tallies
        self.parts = [
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
            f'<rect width="{width}" height="{height}" fill="#ffffff"/>',
        ]

    def text(
        self,
        x: float,
        y: float,
        value: str,
        size: float,
        fill: str = "#374151",
        weight: str = "400",
        anchor: str = "start",
    ) -> None:
        self.parts.append(
            f'<text x="{x:g}" y="{y:g}" text-anchor="{anchor}" {FONT} font-size="{size:g}" font-weight="{weight}" fill="{fill}">{escape(value)}</text>'
        )

    def panel(
        self,
        x: float,
        y: float,
        w: float,
        h: float,
        title: str = "",
        fill: str = "#f7f8fa",
        stroke: str = "#c9ced6",
    ) -> None:
        self.parts.append(
            f'<rect x="{x:g}" y="{y:g}" width="{w:g}" height="{h:g}" rx="8" fill="{fill}" stroke="{stroke}"/>'
        )
        if title:
            self.text(x + 10, y + 19, title, 13, weight="700")

    def ring(self, cx: float, cy: float, document: str, r: float) -> None:
        counts = self.tallies[document]
        circumference = 2 * math.pi * r
        self.parts.append(
            f'<circle cx="{cx:g}" cy="{cy:g}" r="{r:g}" fill="none" stroke="#e5e7eb" stroke-width="{r / 3:.1f}"/>'
        )
        start = 0.0
        for key, colour in SEGMENTS:
            length = circumference * getattr(counts, key) / counts.total
            if length > 0.3:
                self.parts.append(
                    f'<circle cx="{cx:g}" cy="{cy:g}" r="{r:g}" fill="none" stroke="{colour}" stroke-width="{r / 3:.1f}" '
                    f'stroke-dasharray="{length:.1f} {circumference:.1f}" stroke-dashoffset="{-start:.1f}" transform="rotate(-90 {cx:g} {cy:g})"/>'
                )
            start += length
        self.text(
            cx,
            cy + r / 4.5,
            f"{counts.percent}%" if r > 15 else str(counts.percent),
            r / 1.7,
            "#111827",
            "700",
            "middle",
        )

    def _delivered_title(self, label: str, document: str) -> str:
        counts = self.tallies[document]
        outside = counts.total - counts.in_scope
        return (
            f"{escape(label)}: SWS_{document}, {counts.total} items; "
            f"verified {counts.verified} ({counts.percent}% of full SWS, "
            f"{counts.in_scope_percent}% of {counts.in_scope} in-scope items); "
            f"known gaps {counts.gap}, not yet reviewed {counts.open}, "
            f"outside the supported configuration {outside}"
        )

    def rte_panel(self, y: int, *, large: bool) -> None:
        height = 56 if large else 34
        cy = y + height / 2
        self.parts.append(f"<g><title>{self._delivered_title(RTE.label, RTE.document)}</title>")
        self.panel(20, y, self.width - 40, height, fill="#fff7f2", stroke="#f0b49a")
        self.text(
            self.width / 2,
            cy + 5,
            "Runtime Environment (RTE + BSW Scheduler)",
            16 if large else 13,
            weight="700",
            anchor="middle",
        )
        self.ring(self.width - (60 if large else 44), cy, RTE.document, 19 if large else 13)
        self.parts.append("</g>")

    def module(self, x: float, y: float, w: float, module: Module, large: bool) -> None:
        if module.status == DELIVERED:
            h = 56 if large else 36
            self.parts.append(
                f"<g><title>{self._delivered_title(module.label, module.document)}</title>"
            )
            self.parts.append(
                f'<rect x="{x:g}" y="{y:g}" width="{w:g}" height="{h}" rx="7" fill="#ffffff" stroke="#9ca3af"/>'
            )
            self.text(x + 10, y + h / 2 + 5, module.label, 15 if large else 13, "#111827", "700")
            self.ring(
                x + w - (30 if large else 20), y + h / 2, module.document, 19 if large else 13
            )
            self.parts.append("</g>")
            return
        substitute = module.status == SUBSTITUTE
        h = 56 if large else 22
        doc_prefix = f"SWS_{module.document}, " if module.document else ""
        if large or substitute or module.tier not in TIER_META:
            fill, stroke, ink = (
                ("#eef4ff", "#6b8fd6", "#1e3a8a")
                if substitute
                else ("#f3f4f6", "#d1d5db", "#6b7280")
            )
            status_text = "host substitute" if substitute else "not provided"
            if module.note and module.note != "—":
                status_text = f"{status_text}, planned {module.note}"
            self.parts.append(
                f"<g><title>{escape(module.label)}: {doc_prefix}{escape(status_text)}</title>"
            )
            self.parts.append(
                f'<rect x="{x:g}" y="{y:g}" width="{w:g}" height="{h}" rx="6" fill="{fill}" stroke="{stroke}" stroke-dasharray="3 2"/>'
            )
            if large:
                if substitute:
                    note = (
                        f"host: {SUBSTITUTES[module.label]}"
                        if module.label in SUBSTITUTES
                        else module.note
                    )
                else:
                    note = (
                        "not on the roadmap"
                        if module.note in ("", "—")
                        else f"planned ({module.note})"
                    )
                self.text(x + 10, y + 25, module.label, 15, ink, "700" if substitute else "400")
                self.text(x + 10, y + 43, note, 11, ink)
            else:
                self.text(x + 7, y + 15, module.label, 11.5, ink)
                self.text(
                    x + w - 6,
                    y + 15,
                    module.note,
                    10,
                    "#3b5bab" if substitute else "#9ca3af",
                    "600",
                    "end",
                )
            self.parts.append("</g>")
            return
        tier_label, badge, fill, stroke, ink, badge_ink, weight = TIER_META[module.tier]
        tooltip = f"{tier_label} ({module.note})" if module.note else tier_label
        self.parts.append(
            f"<g><title>{escape(module.label)}: {doc_prefix}{escape(tooltip)}</title>"
        )
        self.parts.append(
            f'<rect x="{x:g}" y="{y:g}" width="{w:g}" height="{h}" rx="6" fill="{fill}" stroke="{stroke}" stroke-dasharray="3 2"/>'
        )
        self.text(x + 7, y + 15, module.label, 11, ink, weight)
        self.text(x + w - 6, y + 15, badge, 9.5, badge_ink, "600", "end")
        self.parts.append("</g>")

    def legend(self, y: float, note: str) -> None:
        x = 20.0
        for key, colour in LEGEND:
            self.parts.append(
                f'<rect x="{x:g}" y="{y - 7:g}" width="20" height="12" rx="3" fill="{colour}"/>'
            )
            self.text(x + 26, y + 4, LEGEND_TEXT[key], 12)
            x += 40 + 7 * len(LEGEND_TEXT[key])
        for label, status in (("host substitute", SUBSTITUTE), ("not provided", ABSENT)):
            self.module(x + 10, y - 12, 120, Module(label, "", status), False)
            x += 140
        self.text(20, y + 30, note, 11.5, "#6b7280")

    def full_legend(self, y: float, note: str) -> None:
        self.text(20, y + 4, "Ring segments:", 12, "#374151", "700")
        x = 122.0
        for key, colour in LEGEND:
            self.parts.append(
                f'<rect x="{x:g}" y="{y - 7:g}" width="20" height="12" rx="3" fill="{colour}"/>'
            )
            self.text(x + 26, y + 4, LEGEND_TEXT[key], 12)
            x += 40 + 7 * len(LEGEND_TEXT[key])
        row2 = y + 32.0
        self.text(20, row2 + 4, "Module status:", 12, "#374151", "700")
        x = 122.0
        delivered_w = 104.0
        self.parts.append(
            f'<rect x="{x:g}" y="{row2 - 11:g}" width="{delivered_w:g}" height="22" rx="6" fill="#ffffff" stroke="#9ca3af"/>'
        )
        self.parts.append(
            f'<rect x="{x + 8:g}" y="{row2 - 4:g}" width="8" height="8" rx="2" fill="#2f9e5b"/>'
        )
        self.text(x + 22, row2 + 4, "delivered", 11, "#111827", "700")
        x += delivered_w + 12.0
        for tier, width in (
            (PLANNED_CORE, 134.0),
            (PLANNED_EXTENSION, 128.0),
            (OUT_OF_SCOPE, 114.0),
            (CROSS_CUTTING, 116.0),
        ):
            tier_label, _badge, fill, stroke, ink, _badge_ink, weight = TIER_META[tier]
            self.parts.append(
                f'<rect x="{x:g}" y="{row2 - 11:g}" width="{width:g}" height="22" rx="6" '
                f'fill="{fill}" stroke="{stroke}" stroke-dasharray="3 2"/>'
            )
            self.text(x + width / 2, row2 + 4, tier_label, 11, ink, weight, "middle")
            x += width + 12.0
        self.text(20, row2 + 30, note, 11.5, "#6b7280")

    def svg(self) -> str:
        return "\n".join([*self.parts, "</svg>"]) + "\n"


def summary() -> str:
    delivered = sum(module.status == DELIVERED for module in BSW)
    return f"Delivered: {delivered} of {len(BSW)} BSW modules (host targets)."


def full_summary() -> str:
    counts = tier_counts(BSW)
    return (
        f"{counts[DELIVERED]} delivered · "
        f"{counts[PLANNED_CORE]} core planned · "
        f"{counts[PLANNED_EXTENSION]} v1.x+ extensions · "
        f"{counts[OUT_OF_SCOPE]} out of scope ({len(BSW)} total)"
    )


DISCLAIMER = "Not a conformance, certification or MISRA claim."


def full(tallies: dict[str, Tally]) -> str:
    width, gap, column = 1784, 8, 122
    heights = [
        32 + sum(42 if item.status == DELIVERED else 26 for item in items) for _, items in GROUPS
    ]
    body, body_h = 166, max(heights)
    mcal = body + body_h + 12
    per_row = (width - 56) // (column + 6)
    mcal_h = 28 + math.ceil(len(MCAL) / per_row) * 42
    micro = mcal + mcal_h + 12
    cross = micro + 54
    canvas = Canvas(width, cross + 168, tallies)
    canvas.text(20, 28, "AUTOSAR Classic Platform R24-11 — module coverage", 18, "#111827", "700")
    canvas.text(20, 49, f"{summary()} {full_summary()}", 13, "#1f2937", "600")
    canvas.text(
        20,
        67,
        "Each ring's percentage uses the entire R24-11 SWS document as its denominator (hover any module for tier rationale or in-scope share).",
        12,
        "#4b5563",
    )
    canvas.panel(20, 82, width - 40, 34)
    canvas.text(
        width / 2,
        104,
        "Application Layer — multiple SWCs: sender/receiver, synchronous client/server",
        13,
        weight="700",
        anchor="middle",
    )
    canvas.rte_panel(122, large=False)
    x = 20.0
    for title, items in GROUPS:
        canvas.panel(x, body, column + 16, body_h, title)
        y = body + 28.0
        for item in items:
            canvas.module(x + 8, y, column, item, False)
            y += 42 if item.status == DELIVERED else 26
        x += column + 16 + gap
    canvas.panel(20, mcal, width - 40, mcal_h, "Microcontroller Abstraction Layer (MCAL)")
    for index, item in enumerate(MCAL):
        row, col = divmod(index, per_row)
        canvas.module(28 + col * (column + 10), mcal + 28 + row * 42, column, item, False)
    canvas.panel(20, micro, width - 40, 42, fill="#eef0f3", stroke="#9aa3af")
    canvas.text(
        width / 2,
        micro + 26,
        "Microcontroller — currently a Linux / Windows host process (FreeRTOS host port); first MCU target in v1.0.0",
        13,
        weight="700",
        anchor="middle",
    )
    canvas.panel(20, cross, width - 40, 62, "Cross-cutting specifications")
    for index, item in enumerate(CROSS):
        canvas.module(28 + index * (column + 50), cross + 24, column + 42, item, False)
    canvas.full_legend(
        cross + 86,
        f"Versions and scope boundaries follow docs/architecture/roadmap.md. {DISCLAIMER}",
    )
    return canvas.svg()


def focused(tallies: dict[str, Tally]) -> str:
    width = 1654
    canvas = Canvas(width, 768, tallies)

    def place(label: str, x: float, y: float, w: float = 132) -> None:
        canvas.module(x, y, w, BY_LABEL[label], True)

    canvas.text(20, 26, summary(), 14, "#111827", "700")
    canvas.panel(20, 40, width - 40, 56)
    canvas.text(
        width / 2,
        74,
        "Application Layer — multiple SWCs: sender/receiver, synchronous client/server",
        16,
        weight="700",
        anchor="middle",
    )
    canvas.rte_panel(108, large=True)
    top, row1, row2, bottom = 176, 432, 536, 640
    canvas.panel(20, top, 364, bottom - top - 12, "System Services")
    for label, x, y in (
        ("Os", 36, 36),
        ("BswM", 206, 36),
        ("Det", 36, 104),
        ("EcuM", 206, 104),
        ("Dem", 36, 172),
        ("FiM", 36, 240),
        ("WdgM", 206, 172),
        ("WdgIf", 206, 240),
    ):
        place(label, x, top + y, 154)
    canvas.panel(30, row2, 344, 92, "Microcontroller Drivers", fill="#ffffff")
    place("Gpt", 40, row2 + 30, 100)
    canvas.module(148, row2 + 30, 108, Module("Mcu · Port", "", ABSENT, "v1.0.0"), True)
    place("Wdg", 264, row2 + 30, 100)
    x = 396
    canvas.panel(x, top, 312, 104, "Memory Services & CRC")
    place("NvM", x + 16, top + 36)
    place("Crc", x + 164, top + 36)
    canvas.panel(x, top + 116, 312, row2 - top - 128, "Memory HW Abstraction")
    for index, label in enumerate(("MemIf", "Fee", "MemAcc")):
        place(label, x + 16, top + 148 + index * 68, 280)
    canvas.panel(x, row2, 312, 92, "Memory Drivers")
    place("Fls", x + 16, row2 + 30, 280)
    x = 720
    canvas.panel(x, top, 600, row1 - top - 12, "Communication Services (CAN & LIN)")
    for index, label in enumerate(("Com", "PduR", "LSduR", "CanTp")):
        place(label, x + 16 + index * 146, top + 36)
    for index, label in enumerate(("Dcm", "ComM", "CanSM", "CanNm")):
        place(label, x + 16 + index * 146, top + 104)
    place("Nm", x + 16, top + 172)
    place("LinSM", x + 162, top + 172)
    place("E2E", x + 308, top + 172)
    place("Xcp", x + 454, top + 172)
    canvas.panel(x, row1, 600, 92, "Communication HW Abstraction")
    place("CanIf", x + 16, row1 + 30)
    place("CanTrcv", x + 162, row1 + 30)
    place("LinIf", x + 308, row1 + 30)
    place("LinTrcv", x + 454, row1 + 30)
    canvas.panel(x, row2, 600, 92, "Communication Drivers")
    place("Can", x + 16, row2 + 30)
    place("Lin", x + 162, row2 + 30)
    canvas.text(x + 314, row2 + 62, "virtual CAN & LIN controllers on the host", 12, "#6b7280")
    x = 1332
    canvas.panel(x, top, 152, bottom - top - 12, "I/O")
    place("IoHwAb", x + 10, top + 36, 132)
    place("Dio", x + 10, top + 172, 132)
    place("Adc", x + 10, row1 + 30, 132)
    place("Pwm", x + 10, row2 + 30, 132)
    x = 1496
    canvas.panel(x, top, 138, bottom - top - 12, "Complex Drivers")
    canvas.module(x + 10, top + 36, 118, Module("HostBusSM", "", SUBSTITUTE, "CDD BusSM"), True)
    canvas.panel(20, bottom, width - 40, 50, fill="#eef0f3", stroke="#9aa3af")
    canvas.text(
        width / 2,
        bottom + 30,
        "Microcontroller — currently a Linux / Windows host process (FreeRTOS host port); first MCU target in v1.0.0",
        15,
        weight="700",
        anchor="middle",
    )
    canvas.legend(
        bottom + 82,
        "Rings use the entire R24-11 SWS document as denominator (hover for in-scope share). "
        f"{DISCLAIMER}",
    )
    return canvas.svg()


def generate(output: Path, root: Path = ROOT) -> int:
    archive = archive_path(requirements.ARCHIVE_VARIABLE, requirements.pinned(root)["path"], root)
    try:
        if not archive.is_file():
            raise requirements.RequirementError(
                f"{archive} is missing; run `python -m autosar_tooling fetch-official` or set {requirements.ARCHIVE_VARIABLE}"
            )
        check_table(documents(archive))
        check_classifications()
        tallies = {
            item.document: tally(archive, root, item.document)
            for item in TABLE
            if item.status == DELIVERED
        }
    except (requirements.RequirementError, zipfile.BadZipFile) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    output.mkdir(parents=True, exist_ok=True)
    for name, render in (("architecture.svg", focused), ("architecture-full.svg", full)):
        (output / name).write_text(render(tallies), encoding="utf-8", newline="\n")
        print(f"Wrote {output / name}")
    for item in TABLE:
        if item.status == DELIVERED:
            counts = tallies[item.document]
            print(
                f"  {item.label}: {counts.verified}/{counts.total} verified ({counts.percent}% full SWS, "
                f"{counts.in_scope_percent}% of {counts.in_scope} in-scope), "
                f"{counts.gap} gaps, {counts.open} not yet reviewed"
            )
    return 0
