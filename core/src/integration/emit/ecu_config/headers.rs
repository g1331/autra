use super::super::outputs::ECU;
use super::super::{
    PlanDescription, PlanDiagnostic, ValidatedIntegrationPlan, c_layout, can_runtime, com,
    composition, ecu, memmap, mode_binding, outputs, rte, short_name, signals, symbolic_names,
};

use super::failure;

pub(super) fn header(owner: &str, name: &str, includes: &str, body: &str) -> String {
    format!(
        "/** @file Generated from the selected source contract. */\n{}",
        c_layout::header(
            name,
            &format!(
                "{}#include \"{owner}_Version.h\"\n{includes}{body}",
                c_layout::banner("Includes")
            ),
        )
    )
}

/// Module interlink headers share the standard type import and C++ linkage.
fn schm_header(module: &str, body: &str) -> String {
    let memmap_header = if body.contains("\"Rte_MemMap.h\"") {
        Some("Rte_MemMap.h".to_owned())
    } else if body.contains(&format!("\"{module}_MemMap.h\"")) {
        Some(format!("{module}_MemMap.h"))
    } else {
        None
    };
    let checks = memmap_header
        .as_deref()
        .map(|header| c_layout::release_check(&format!("SchM_{module}.h"), header, "MEMMAP"))
        .unwrap_or_default();
    let mut includes = format!("#include \"SchM_{module}_Type.h\"\n");
    if !checks.is_empty() {
        includes.push_str("#include \"MemMap_Version.h\"\n");
    }
    let mut declarations = String::new();
    c_layout::append_banner(&mut declarations, "Version Checks", &checks);
    declarations.push_str(c_layout::linkage(true));
    c_layout::append_banner(&mut declarations, "Public Functions & Callbacks", body);
    declarations.push_str(c_layout::linkage(false));
    header(
        "Rte",
        &format!("SCHM_{}_H", module.to_uppercase()),
        &includes,
        &declarations,
    )
}

/// Public void declarations use the same four contract fields as runtime headers.
fn void_prototype(placement: &str, symbol: &str, purpose: &str, conditions: [&str; 4]) -> String {
    let details = [
        c_layout::ContractLine::Detail("@par Return"),
        c_layout::ContractLine::Detail("None."),
    ];
    let fields = c_layout::CONTRACT_FIELDS
        .into_iter()
        .zip(conditions)
        .map(|(field, value)| c_layout::ContractLine::Condition(field, value));
    let comment = c_layout::contract_comment(purpose, details.into_iter().chain(fields), false);
    format!(
        "{comment}{}\n\n",
        c_layout::signature(
            &format!("{placement} void"),
            symbol,
            &["void".into()],
            ";",
            true
        )
    )
}

fn area_prototypes(module: &str, area: &str) -> String {
    let enter = void_prototype(
        "RTE_Rte_SEC_CODE",
        &format!("SchM_Enter_{module}_{area}_STATE"),
        &format!("Enter {area}_STATE (SWS_Rte_07250); this module's area nests with none."),
        [
            "Target lock provider available; no exclusive area is held by this context.",
            "task or callback, including interrupt context.",
            "not reentrant within one context; concurrent contexts serialize.",
            "this context holds the area until the matching Exit.",
        ],
    );
    let exit = void_prototype(
        "RTE_Rte_SEC_CODE",
        &format!("SchM_Exit_{module}_{area}_STATE"),
        &format!("Leave {area}_STATE (SWS_Rte_07253)."),
        [
            "this context holds the matching area.",
            "the same context as the matching Enter.",
            "not reentrant within one context.",
            "releases this context's area.",
        ],
    );
    format!(
        "{}{}{}{}",
        c_layout::section("RTE_Rte", "Rte", "CODE", true),
        enter,
        exit,
        c_layout::section("RTE_Rte", "Rte", "CODE", false)
    )
}

fn main_prototype(placement: &str, symbol: &str, purpose: &str) -> String {
    void_prototype(
        placement,
        symbol,
        purpose,
        [
            "module initialized; otherwise no scheduled work.",
            "scheduled ECU owner task, outside exclusive areas.",
            "not reentrant for the same module instance.",
            "callbacks borrow call-local storage and execute outside the module area.",
        ],
    )
}

fn code_prototypes(module: &str, declarations: &str) -> String {
    let (prefix, owner) = if matches!(module, "Com" | "ComM") {
        (format!("RTE_{module}"), "Rte")
    } else {
        (module.to_uppercase(), module)
    };
    format!(
        r#"
{start_code}{declarations}
{stop_code}"#,
        start_code = c_layout::section(&prefix, owner, "CODE", true),
        stop_code = c_layout::section(&prefix, owner, "CODE", false)
    )
}

pub(super) fn emit_rte_and_dcm_headers(
    plan: &ValidatedIntegrationPlan,
    composition: &composition::CompositionContract,
    communication: &can_runtime::CommunicationRuntimeContract,
    authentication_group: &str,
    symbolic: &symbolic_names::Names,
    delivery_mode: crate::arxml::DeliveryMode,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    // The contract provenance is package metadata; its headers are generated C.
    for (path, bytes) in plan.contract_headers(composition, symbolic)? {
        if matches!(
            path.as_str(),
            "include/Rte_Dem_Type.h"
                | "include/Rte_Type.h"
                | "include/Rte_Main.h"
                | "include/Rte.h"
                | "include/Rte_Cfg.h"
                | "include/Rte_DataHandleType.h"
        ) {
            let text =
                String::from_utf8(bytes).map_err(|_| PlanDiagnostic::output_missing(&path))?;
            outputs.emit_rendered(outputs::RTE, &path, text)?;
            continue;
        }
        let producer = if path.ends_with("_MemMap.h") {
            outputs::MEMMAP
        } else {
            "contracts"
        };
        let path = if path == "contract.json" {
            "meta/contract.json".into()
        } else {
            path
        };
        outputs.emit(producer, path, bytes)?;
    }
    outputs.emit_all(outputs::RTE, rte::files(plan, delivery_mode)?)?;
    let partition = &communication.partition.name;
    let com = plan.description().ecu_com()?;
    let mut declarations = String::new();
    if !com.acknowledgements.is_empty() {
        for symbol in ["Rte_COMCbkTAck", "Ecu_ComTxAcknowledged"] {
            declarations.push_str(&format!(
                r#"/** Publish a successful transmission to the configured user.
 * @param[in] handle ComUserCbkHandleId of a signal or group.
 * @par Return
 * None.
 * Preconditions: Successful confirmation of a configured Tx I-PDU.
 * Context: Lower confirmation callback outside COM_STATE.
 * Reentrancy: Reentrant for different PDUs.
 * Ownership: Handle passed by value.
 */
RTE_{partition}_SEC_CALLOUT_CODE void {symbol}(CbkHandleIdType handle);
"#
            ));
        }
    }
    let mut emitted = std::collections::BTreeSet::new();
    for signal in &plan.description().signals {
        if let Some(hook) = com
            .policies
            .get(&signal.com_pdu)
            .and_then(|p| p.hook.as_ref())
            && emitted.insert(hook)
        {
            let (direction, qualifier) = if signal.receive {
                ("in", "const ")
            } else {
                ("in,out", "")
            };
            declarations.push_str(&format!(
                r#"/** Filter one logical I-PDU before processing.
 * @param[in] id Configured I-PDU handle.
 * @param[{direction}] info Borrowed logical payload.
 * @return TRUE to continue processing.
 * Preconditions: Valid configured PDU.
 * Context: COM callback outside exclusive areas.
 * Reentrancy: Reentrant for different PDUs.
 * Ownership: COM retains the buffer until return.
 */
RTE_{partition}_SEC_CALLOUT_CODE boolean {hook}(PduIdType id, {qualifier}PduInfoType *info);
"#
            ));
        }
    }
    let callbacks = outputs::render(
        outputs::trusted_text("runtime/ecu/include/Rte_Com.h")?,
        "include/Rte_Com.h",
        &[
            outputs::Edit::Once(
                "#include \"ComStack_Types.h\"",
                "#include \"ComStack_Types.h\"\n#include \"MemMap_Version.h\"",
            ),
            outputs::Edit::Once(
                "#ifdef __cplusplus\nextern \"C\"\n{",
                &format!(
                    "{}\n#ifdef __cplusplus\nextern \"C\"\n{{",
                    c_layout::release_check("Rte_Com.h", "Rte_MemMap.h", "MEMMAP")
                ),
            ),
            outputs::Edit::Once(
                "/** Refresh receiver",
                &format!(
                    "{}{declarations}/** Refresh receiver",
                    c_layout::section(&format!("RTE_{partition}"), "Rte", "CALLOUT_CODE", true)
                ),
            ),
            outputs::Edit::Once(
                "void Rte_COMCbk(",
                &format!("RTE_{partition}_SEC_CALLOUT_CODE void Rte_COMCbk("),
            ),
            outputs::Edit::Once(
                "void Rte_COMCbkRxTOut(",
                &format!("RTE_{partition}_SEC_CALLOUT_CODE void Rte_COMCbkRxTOut("),
            ),
            outputs::Edit::Once(
                "#ifdef __cplusplus\n}\n",
                &format!(
                    "{}\n#ifdef __cplusplus\n}}\n",
                    c_layout::section(&format!("RTE_{partition}"), "Rte", "CALLOUT_CODE", false),
                ),
            ),
        ],
    )?;
    outputs.emit_rendered(outputs::RTE, "include/Rte_Com.h", callbacks)?;
    for module in ["Can", "BswM"] {
        let addition = mode_binding::declarations_for(composition, module);
        if !addition.is_empty() {
            let path = format!("include/SchM_{module}.h");
            let text = outputs::render(
                outputs.template(outputs::RTE, &path)?,
                &path,
                &[outputs::Edit::BeforeGuardEnd(&addition)],
            )?;
            outputs.emit_rendered(outputs::RTE, &path, text)?;
        }
    }
    let path = "include/Rte_Os_Type.h";
    let text = outputs::render(
        outputs.template(outputs::RTE, path)?,
        path,
        &[outputs::Edit::Once(
            "#include \"Rte_Version.h\"",
            &format!("{}#include \"Rte_Version.h\"", c_layout::banner("Includes")),
        )],
    )?;
    outputs.emit_rendered(outputs::RTE, path, text)?;
    outputs.emit_verbatim(outputs::RTE)?;
    outputs.emit_verbatim(outputs::MEMMAP)?;
    // The selected authentication group's mode type and SchM declarations
    // complete the trusted Dcm headers.
    let text = plan.dcm_type_header(composition)?;
    outputs.emit_rendered(outputs::DCM_MODES, "include/Rte_Dcm_Type.h", text)?;
    let (path, addition) = (
        "include/SchM_Dcm.h",
        format!(
            r#"
/** Publish the selected connection authentication mode.
 * @param[in] mode 0 for deauthenticated, 1 for authenticated.
 * @return SCHM_E_OK after publishing the immediate mode.
 * Preconditions: initialized ECU.
 * Context: ECU task or callback; not inside an exclusive area.
 * Reentrancy: reentrant; the Dcm publisher orders updates.
 * Ownership: None.
 */
{}

/** Read the selected connection authentication mode.
 * @return Current mode.
 * Preconditions: initialized ECU.
 * Context: ECU task or callback; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: None.
 */
{}
"#,
            c_layout::signature(
                "RTE_SEC_CODE Std_ReturnType",
                &format!("SchM_Switch_Dcm_{authentication_group}"),
                &[format!("Rte_ModeType_{authentication_group} mode")],
                ";",
                true,
            ),
            c_layout::signature(
                &format!("RTE_SEC_CODE Rte_ModeType_{authentication_group}"),
                &format!("SchM_Mode_Dcm_{authentication_group}"),
                &["void".to_owned()],
                ";",
                true,
            )
        ),
    );
    let addition = format!(
        r#"{linkage_begin}{start_code}{addition}{stop_code}{linkage_end}{generic}"#,
        generic = mode_binding::declarations_for(composition, "Dcm"),
        linkage_begin = c_layout::linkage(true),
        linkage_end = c_layout::linkage(false),
        start_code = c_layout::section(
            &format!("RTE_{}", memmap::dcm_scope(composition)),
            "Rte",
            "CODE",
            true
        ),
        stop_code = c_layout::section(
            &format!("RTE_{}", memmap::dcm_scope(composition)),
            "Rte",
            "CODE",
            false
        ),
    );
    let text = outputs::render(
        outputs.template(outputs::DCM_MODES, path)?,
        path,
        &[
            outputs::Edit::Token(
                "RTE_Dcm_START_SEC_CODE",
                &format!("RTE_{}_START_SEC_CODE", memmap::dcm_scope(composition)),
            ),
            outputs::Edit::Token(
                "RTE_Dcm_STOP_SEC_CODE",
                &format!("RTE_{}_STOP_SEC_CODE", memmap::dcm_scope(composition)),
            ),
            outputs::Edit::BeforeGuardEnd(&addition),
        ],
    )?;
    outputs.emit_rendered(outputs::DCM_MODES, path, text)
}

pub(super) fn emit_os_and_cfg_headers(
    description: &PlanDescription,
    communication: &can_runtime::CommunicationRuntimeContract,
    mode: &crate::integration::ModeRuntimeContract,
    symbolic: &symbolic_names::Names,
    delivery_mode: crate::arxml::DeliveryMode,
    outputs: &mut outputs::EcuOutputs,
) -> Result<ecu::OsGeneration, Vec<PlanDiagnostic>> {
    let os = ecu::configure_os(description, delivery_mode, outputs)?;
    if delivery_mode.is_config_only() {
        let (arti_description, _) = super::super::arti::files(
            description,
            outputs::trusted_text("runtime/os/src/Os_Arti.c")?,
        )?;
        outputs.emit(
            outputs::ARTI,
            "generated/descriptions/Os_Arti.arxml",
            arti_description,
        )?;
    } else {
        let os_config =
            ecu::os_configuration(description, outputs, &os.counter_symbol, &os.task_symbol)?;
        outputs.emit_rendered(outputs::OS, ecu::ECU_CONFIG, os_config)?;
    }
    let type_headers = can_runtime::type_headers(communication)
        .into_iter()
        .map(|(path, bytes)| {
            let path = if delivery_mode.is_config_only() && path == "include/ComStack_Cfg.h" {
                "generated/platform/include/ComStack_Cfg.h".to_owned()
            } else {
                path
            };
            (path, bytes)
        });
    outputs.emit_all(ECU, type_headers)?;
    let configured_count = |kind| {
        description
            .configuration
            .iter()
            .filter(|record| short_name(&record.definition) == kind)
            .count()
    };
    let can_if_counts = ["CanIfCtrlCfg", "CanIfRxPduCfg", "CanIfTxPduCfg"].map(configured_count);
    let (bsw_profile_path, bsw_profile_bytes) = can_runtime::bsw_profile_header(
        communication,
        mode.channels.len(),
        mode.users.len(),
        can_if_counts,
        description,
        &mode.network,
        description
            .routes
            .iter()
            .filter(|route| !route.receive)
            .find_map(|route| route.cdd.as_ref().map(|cdd| cdd.prefix.as_str())),
    );
    outputs.emit(ECU, bsw_profile_path, bsw_profile_bytes)?;
    if !delivery_mode.is_config_only() {
        let (path, bytes) = can_runtime::profile_header(communication);
        outputs.emit(ECU, path, bytes)?;
    }
    for (module, definitions) in &symbolic.headers {
        if matches!(
            module.as_str(),
            "CanIf"
                | "PduR"
                | "LSduR"
                | "Rte"
                | "Gpt"
                | "EcuM"
                | "Wdg"
                | "WdgIf"
                | "WdgM"
                | "CanTrcv"
                | "Dio"
                | "Adc"
                | "Pwm"
                | "IoHwAb"
                | "Lin"
                | "LinTrcv"
                | "LinIf"
                | "LinSM"
                | "Fee"
                | "Fls"
                | "MemIf"
                | "MemAcc"
        ) {
            continue;
        }
        let mut body =
            c_layout::required_defines(definitions, "Generated handle.", "TPS_ECUC_02108");
        if module == "Com" {
            let signals = &description.signals;
            let pdus = signals::pdus(signals).count();
            let signals_count = description
                .handles
                .iter()
                .filter(|handle| handle.domain == "com_signal")
                .count();
            let payload = signals
                .iter()
                .map(|signal| signal.pdu_length)
                .max()
                .unwrap_or(1);
            let mut seen = std::collections::BTreeSet::new();
            let array_bytes: usize = signals
                .iter()
                .filter(|signal| seen.insert(&signal.com_signal))
                .map(|signal| signal.array_initial.len())
                .sum();
            let (snapshot_capacity, snapshot_width) = super::super::com::snapshot_capacity(signals);
            let group_count = description
                .handles
                .iter()
                .filter(|handle| handle.domain == "com_signal_group")
                .count();
            let com = description.ecu_com()?;
            let extended = if com.policies.is_empty() {
                "STD_OFF"
            } else {
                "STD_ON"
            };
            body.push_str(&format!(
                "\n/** Derived from ECUC_Com_00137, 00181, 00387 and 10034. */\n#define COM_EXTENDED {extended} /**< Enable per-PDU policy. */\n"
            ));
            for (name, enabled) in [
                (
                    "COM_RX_DM",
                    com.receptions.iter().any(|rx| rx.timeout_ms != 0),
                ),
                ("COM_RETRY_FAILED_TRANSMIT_REQUESTS", com.retry_failed),
                ("COM_FIRST_TIMEOUT", !com.first_ticks.is_empty()),
            ] {
                let switch = if enabled { "STD_ON" } else { "STD_OFF" };
                body.push_str(&format!(
                    "#define {name} {switch} /**< COM scheduling configuration. */\n"
                ));
            }
            let deferred_capacity: u64 = signals::pdus(signals)
                .map(|signal| {
                    (u64::from(signal.pdu_length) + 1)
                        * u64::from(com.deferred.get(&signal.com_pdu).copied().unwrap_or(0))
                })
                .sum();
            body.push('\n');
            body.push_str(&c_layout::commented_defines(
                &[
                    ("COM_PDU_CAPACITY", format!("{pdus}u")),
                    ("COM_SIGNAL_CAPACITY", format!("{signals_count}u")),
                    ("COM_PAYLOAD_CAPACITY", format!("{payload}u")),
                    ("COM_ARRAY_CAPACITY", format!("{array_bytes}u")),
                    ("COM_GROUP_CAPACITY", format!("{group_count}u")),
                    ("COM_SNAPSHOT_CAPACITY", format!("{snapshot_capacity}u")),
                    ("COM_SNAPSHOT_VALUE_CAPACITY", format!("{snapshot_width}u")),
                    ("COM_DEFERRED_CAPACITY", format!("{deferred_capacity}u")),
                ],
                "Storage capacity derived from the selected COM layout.",
            ));
        }
        let mut sections = String::new();
        c_layout::append_banner(&mut sections, "Public Macros", &body);
        let cfg_path = if delivery_mode.is_config_only() && module == "Can" {
            "generated/mcal/include/Can_Cfg.h".to_owned()
        } else {
            format!("include/{module}_Cfg.h")
        };
        outputs.emit(
            ECU,
            cfg_path,
            header(
                module,
                &format!("{}_CFG_H", module.to_uppercase()),
                "",
                &sections,
            ),
        )?;
    }
    Ok(os)
}

pub(super) fn emit_schm_and_target_headers(
    description: &PlanDescription,
    composition: &composition::CompositionContract,
    com: &com::ComRuntimeContract,
    mode: &crate::integration::ModeRuntimeContract,
    os: &ecu::OsGeneration,
    delivery_mode: crate::arxml::DeliveryMode,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    for (module, area) in [
        ("CanIf", "CANIF"),
        ("ComM", "COMM"),
        ("CanTp", "CANTP"),
        ("Det", "DET"),
        ("PduR", "PDUR"),
        ("LSduR", "LSDUR"),
        ("Fee", "FEE"),
        ("Fls", "FLS"),
        ("MemAcc", "MEMACC"),
        ("NvM", "NVM"),
    ]
    .into_iter()
    .chain(
        description
            .dem
            .as_ref()
            .and_then(|d| d.fim.as_ref())
            .map(|_| ("FiM", "FIM")),
    )
    .chain(description.dem.as_ref().map(|_| ("Dem", "DEM")))
    .chain(description.xcp.as_ref().map(|_| ("Xcp", "XCP")))
    .chain(description.gpt.as_ref().map(|_| ("Gpt", "GPT")))
    .chain(description.ecum.as_ref().map(|_| ("EcuM", "ECUM")))
    .chain(description.watchdog.wdg.as_ref().map(|_| ("Wdg", "WDG")))
    .chain(
        description
            .watchdog
            .wdg_m
            .as_ref()
            .map(|_| ("WdgM", "WDGM")),
    )
    .chain(description.cantrcv.as_ref().map(|_| ("CanTrcv", "CANTRCV")))
    .chain(description.dio.as_ref().map(|_| ("Dio", "DIO")))
    .chain(description.adc.as_ref().map(|_| ("Adc", "ADC")))
    .chain(description.pwm.as_ref().map(|_| ("Pwm", "PWM")))
    .chain(description.iohwab.as_ref().map(|_| ("IoHwAb", "IOHWAB")))
    .chain(description.lin.lin.as_ref().map(|_| ("Lin", "LIN")))
    .chain(
        description
            .lin
            .lin_trcv
            .as_ref()
            .map(|_| ("LinTrcv", "LINTRCV")),
    )
    .chain(description.lin.lin_if.as_ref().map(|_| ("LinIf", "LINIF")))
    .chain(description.lin.lin_sm.as_ref().map(|_| ("LinSM", "LINSM")))
    {
        let main = match module {
            "FiM" => code_prototypes(
                module,
                &main_prototype(
                    "FIM_SEC_CODE",
                    "FiM_MainFunction",
                    "Poll configured Dem monitors in cyclic mode.",
                ),
            ),
            "Dem" => code_prototypes(
                module,
                &main_prototype(
                    "DEM_SEC_CODE",
                    "Dem_MainFunction",
                    "Process queued UDS changes, monitor initialization and NvM writes.",
                ),
            ),
            "CanTp" => code_prototypes(
                module,
                &main_prototype(
                    "CANTP_SEC_CODE",
                    "CanTp_MainFunction",
                    "Advance transport timers and pending segmented transfers.",
                ),
            ),
            "ComM" => code_prototypes(
                module,
                &mode
                    .channels
                    .iter()
                    .map(|channel| {
                        main_prototype(
                            "RTE_ComM_SEC_CODE",
                            &channel.main_symbol,
                            "Advance the channel hold timer and retry pending bus-mode requests.",
                        )
                    })
                    .collect::<String>(),
            ),
            _ => String::new(),
        };
        outputs.emit(
            ECU,
            format!("include/SchM_{module}.h"),
            schm_header(
                module,
                &format!(
                    "{}{main}{}",
                    area_prototypes(module, area),
                    mode_binding::declarations_for(composition, module)
                ),
            ),
        )?;
    }
    outputs.emit(
        ECU,
        "include/SchM_Com.h",
        schm_header(
            "Com",
            &format!(
                "{}{}{}",
                mode_binding::declarations_for(composition, "Com"),
                area_prototypes("Com", "COM"),
                code_prototypes(
                    "Com",
                    &format!("{}{}", main_prototype("RTE_Com_SEC_CODE", &com.receive_main.symbol, "Advance Rx deadlines and publish pending reception/timeout notifications."), main_prototype("RTE_Com_SEC_CODE", &com.transmit_main.symbol, "Snapshot each enabled periodic Tx PDU and request its transmission once."))
                )
            ),
        ),
    )?;
    for module in [
        "Can", "CanIf", "CanTp", "Com", "ComM", "BswM", "Dcm", "Det", "PduR", "LSduR", "Fee",
        "Fls", "MemAcc", "NvM",
    ]
    .into_iter()
    .chain(
        description
            .dem
            .as_ref()
            .and_then(|d| d.fim.as_ref())
            .map(|_| "FiM"),
    )
    .chain(description.dem.as_ref().map(|_| "Dem"))
    .chain(description.xcp.as_ref().map(|_| "Xcp"))
    .chain(description.gpt.as_ref().map(|_| "Gpt"))
    .chain(description.ecum.as_ref().map(|_| "EcuM"))
    .chain(description.watchdog.wdg.as_ref().map(|_| "Wdg"))
    .chain(description.watchdog.wdg_m.as_ref().map(|_| "WdgM"))
    .chain(description.cantrcv.as_ref().map(|_| "CanTrcv"))
    .chain(description.dio.as_ref().map(|_| "Dio"))
    .chain(description.adc.as_ref().map(|_| "Adc"))
    .chain(description.pwm.as_ref().map(|_| "Pwm"))
    .chain(description.iohwab.as_ref().map(|_| "IoHwAb"))
    .chain(description.lin.lin.as_ref().map(|_| "Lin"))
    .chain(description.lin.lin_trcv.as_ref().map(|_| "LinTrcv"))
    .chain(description.lin.lin_if.as_ref().map(|_| "LinIf"))
    .chain(description.lin.lin_sm.as_ref().map(|_| "LinSM"))
    {
        outputs.emit(
            ECU,
            format!("include/SchM_{module}_Type.h"),
            header(
                "Rte",
                &format!("SCHM_{}_TYPE_H", module.to_uppercase()),
                if module == "Dcm" {
                    "#include \"Rte_Type.h\"\n#include \"Rte_Dcm_Type.h\"\n"
                } else {
                    "#include \"Rte_Type.h\"\n"
                },
                &if module == "Dcm" {
                    c_layout::banner("Version Checks")
                        + &c_layout::release_check("SchM_Dcm_Type.h", "Rte_Dcm_Type.h", "DCM")
                } else {
                    String::new()
                },
            ),
        )?;
    }
    if delivery_mode.is_config_only() {
        return Ok(());
    }
    let periodic_mask = description
        .schedule
        .entities
        .iter()
        .filter(|e| e.task == description.schedule.task)
        .try_fold(0, |mask, entity| {
            Ok::<_, Vec<PlanDiagnostic>>(mask | description.event_mask(&entity.os_event)?)
        })?;
    let work = description
        .schedule
        .entities
        .iter()
        .find(|entity| {
            !entity.application && entity.period_ms == description.schedule.counter_tick_ms
        })
        .ok_or_else(failure)?;
    let io = description.event_mask(&description.schedule.input_event)?;
    let mut data_received_mask = 0;
    for activation in description
        .schedule
        .data_received
        .iter()
        .filter(|activation| activation.task == description.schedule.task)
    {
        if let Some(event) = &activation.os_event {
            data_received_mask |= description.event_mask(event)?;
        }
    }
    let path = "include/Ecu_TargetConfig.h";
    let defines = c_layout::commented_defines(
        &[
            ("ECU_TARGET_TASK", os.task_symbol.clone()),
            (
                "ECU_MAX_PDU_PAYLOAD",
                format!(
                    "{}u",
                    description
                        .diagnostic_transport
                        .as_ref()
                        .map_or(4, |transport| transport.buffer_bytes)
                ),
            ),
            (
                "ECU_TARGET_DIAGNOSTIC_RX_CAN_ID",
                format!(
                    "0x{:X}u",
                    description
                        .diagnostic_transport
                        .as_ref()
                        .map_or(u32::MAX, |transport| transport.encoded_request_id())
                ),
            ),
            (
                "ECU_TARGET_EVENT_WORK",
                format!("{}u", description.event_mask(&work.os_event)?),
            ),
            ("ECU_TARGET_EVENT_PERIODIC", format!("{periodic_mask}u")),
            (
                "ECU_TARGET_EVENT_DATA_RECEIVED",
                format!("{data_received_mask}u"),
            ),
            ("ECU_TARGET_EVENT_IO", format!("{io}u")),
        ],
        "Validated target handle or limit.",
    );
    let persistence = if description.persistence.is_some() {
        "STD_ON"
    } else {
        "STD_OFF"
    };
    let reception = if data_received_mask == 0 {
        "STD_OFF"
    } else {
        "STD_ON"
    };
    let text = outputs::render(
        outputs.template(ECU, path)?,
        path,
        &[outputs::Edit::Once(
            "@DEFINES@",
            &format!(
                "#define ECU_TARGET_PERSISTENCE {persistence} /**< ECUC selects a Fee and NvM configuration. */\n#define ECU_TARGET_DATA_RECEIVED_ENABLED {reception} /**< ECUC maps reception events to the owner task. */\n{defines}",
            ),
        )],
    )?;
    outputs.emit_rendered(ECU, path, text)
}
