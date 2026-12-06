//! ECU configuration and integration sources from the selected plan; applications remain caller owned.
use super::c_layout::{self, Item};
use super::outputs::ECU;
use super::symbolic_names::{self, name};
use super::{PlanDiagnostic, ValidatedIntegrationPlan};
use crate::target::BuildTarget;

fn header(owner: &str, name: &str, body: &str) -> String {
    format!(
        "/** @file Generated from the selected source contract. */\n{}",
        c_layout::header(name, &format!("#include \"{owner}_Version.h\"\n{body}"))
    )
}
/// Module interlink headers share the standard type import and C++ linkage.
fn schm_header(module: &str, body: &str) -> String {
    header(
        "Rte",
        &format!("SCHM_{}_H", module.to_uppercase()),
        &format!(
            r#"#include "SchM_{module}_Type.h"
{linkage_begin}{body}{memmap_check}
{linkage_end}"#,
            memmap_check = [format!("{module}_MemMap.h"), "Rte_MemMap.h".to_owned()]
                .iter()
                .filter(|header| body.contains(&format!("\"{header}\"")))
                .map(|header| c_layout::release_check(
                    &format!("SchM_{module}.h"),
                    header,
                    "MEMMAP"
                ))
                .collect::<String>(),
            linkage_begin = c_layout::linkage(true),
            linkage_end = c_layout::linkage(false)
        ),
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
        "{comment}{}\n",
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
        "RTE_Rte_CODE",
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
        "RTE_Rte_CODE",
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

fn failure() -> Vec<PlanDiagnostic> {
    vec![PlanDiagnostic::dependency(
        "ECU_SOURCE_CLOSURE",
        crate::product_message!("backend.integration.composition.consumer_unsupported"),
        crate::product_message!("backend.integration.composition.repair_contract"),
    )]
}

/// Writes one constant in its module's pre-build configuration data section.
fn config_data(output: &mut String, scope: &str, declaration: &str, items: &[Item]) {
    config_data_with_reason(output, scope, declaration, items, false);
}

/// Init-only configuration objects keep their required file-scope mapping.
fn init_data(output: &mut String, scope: &str, declaration: &str, items: &[Item]) {
    config_data_with_reason(output, scope, declaration, items, true);
}

fn config_data_with_reason(
    output: &mut String,
    scope: &str,
    declaration: &str,
    items: &[Item],
    init_only: bool,
) {
    let definition = c_layout::initializer(
        declaration,
        &format!("RTE_{scope}_CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        items,
    );
    let stop = c_layout::section(
        &format!("RTE_{scope}"),
        "Rte",
        "CONFIG_DATA_PREBUILD_UNSPECIFIED",
        false,
    );
    c_layout::begin_section(
        output,
        &format!("RTE_{scope}"),
        "Rte",
        "CONFIG_DATA_PREBUILD_UNSPECIFIED",
    );
    if init_only {
        output.push_str(
            "/* MR12 RULE 8.9 VIOLATION: retained Init configuration keeps its own mapped section.\n \
             * SWS_MemMap_00023 forbids including mapping headers inside the function body. */\n",
        );
    }
    output.push_str(&definition);
    output.push('\n');
    output.push_str(&stop);
}

#[cfg(test)]
#[test]
fn configuration_sections_merge_only_adjacent_objects_of_the_same_scope() {
    let mut source = String::new();
    config_data(
        &mut source,
        "CanIf",
        "static const uint8 first[]",
        &[Item::Value("1u".into())],
    );
    config_data(
        &mut source,
        "CanIf",
        "static const uint8 second[]",
        &[Item::Value("2u".into())],
    );
    assert_eq!(
        source.matches("#define RTE_CanIf_START_SEC_").count(),
        1,
        "adjacent CanIf objects need one section"
    );
    assert_eq!(source.matches("#define RTE_CanIf_STOP_SEC_").count(), 1);
    assert!(source.find("first[]").unwrap() < source.find("second[]").unwrap());
    assert!(source.contains("{1u}") && source.contains("{2u}"));
    source.push_str("#if SELECTED\n#endif\n");
    config_data(
        &mut source,
        "CanIf",
        "static const uint8 third[]",
        &[Item::Value("3u".into())],
    );
    assert_eq!(
        source.matches("#define RTE_CanIf_START_SEC_").count(),
        2,
        "preprocessor content must separate sections"
    );
    config_data(
        &mut source,
        "PduR",
        "static const uint8 fourth[]",
        &[Item::Value("4u".into())],
    );
    config_data(
        &mut source,
        "CanIf",
        "static const uint8 fifth[]",
        &[Item::Value("5u".into())],
    );
    assert_eq!(
        source.matches("#define RTE_CanIf_START_SEC_").count(),
        3,
        "different scopes must separate sections"
    );
    assert_eq!(source.matches("#define RTE_CanIf_STOP_SEC_").count(), 3);
    assert_eq!(source.matches("#define RTE_PduR_START_SEC_").count(), 1);
    assert_eq!(source.matches("#define RTE_PduR_STOP_SEC_").count(), 1);
}

/// The items of a comma-separated list of plain values.
fn values(list: &str) -> Vec<Item> {
    list.split(", ")
        .map(|value| Item::Value(value.into()))
        .collect()
}

/// A table row of plain values.
fn row(list: &str) -> Item {
    Item::Row(list.split(", ").map(str::to_owned).collect())
}

/// Whole periods of `period_ms` in `value_ms`; a zero period cannot be
/// scheduled and is reported at the object that defines it.
fn periods(value_ms: u32, period_ms: u32, object: &str) -> Result<u32, Vec<PlanDiagnostic>> {
    value_ms
        .checked_div(period_ms)
        .ok_or_else(|| PlanDiagnostic::plan_premise(object))
}

fn configured_reference<'a>(
    description: &'a super::PlanDescription,
    path: &str,
    name: &str,
) -> Result<&'a str, Vec<PlanDiagnostic>> {
    description
        .configuration
        .iter()
        .find(|record| record.path == path)
        .and_then(|record| {
            record
                .references
                .iter()
                .find(|(id, _)| super::short_name(id) == name)
        })
        .and_then(|(_, targets)| targets.first())
        .map(String::as_str)
        .ok_or_else(|| PlanDiagnostic::plan_premise(path))
}

fn can_if_route(
    description: &super::PlanDescription,
    pdu: &str,
    receive: bool,
) -> Result<(String, String), Vec<PlanDiagnostic>> {
    let (handle, controller_ref, object_ref) = if receive {
        (
            configured_reference(description, pdu, "CanIfRxPduHrhIdRef")?,
            "CanIfHrhCanCtrlIdRef",
            "CanIfHrhIdSymRef",
        )
    } else {
        let buffer = configured_reference(description, pdu, "CanIfTxPduBufferRef")?;
        (
            configured_reference(description, buffer, "CanIfBufferHthRef")?,
            "CanIfHthCanCtrlIdRef",
            "CanIfHthIdSymRef",
        )
    };
    Ok((
        name(
            "CanIf",
            "CanIfCtrlCfg",
            configured_reference(description, handle, controller_ref)?,
        ),
        name(
            "Can",
            "CanHardwareObject",
            configured_reference(description, handle, object_ref)?,
        ),
    ))
}

struct RoutingTables {
    can_if_configuration: String,
    ls_configuration: String,
    pd_configuration: String,
    receive: Vec<Item>,
    transmit: Vec<Item>,
    ls_rx: Vec<Item>,
    ls_tx: Vec<Item>,
    pd_rx: Vec<Item>,
    pd_tx: Vec<Item>,
    tp_routes: Vec<Item>,
}

pub(in crate::integration) fn files(
    plan: &ValidatedIntegrationPlan,
    target: BuildTarget,
) -> Result<(super::outputs::EcuFiles, String), Vec<PlanDiagnostic>> {
    let description = plan.description();
    let composition = description.ecu_composition()?;
    let com = description.ecu_com()?;
    let authentication_group = composition.authentication_modes()?.group.as_ref();
    let communication = description.ecu_communication()?;
    let mode = description.ecu_mode()?;
    let symbolic = symbolic_names::Names::new(description)?;
    let mut outputs = super::outputs::EcuOutputs::new(target)?;

    emit_rte_and_dcm_headers(
        plan,
        composition,
        communication,
        authentication_group,
        &symbolic,
        &mut outputs,
    )?;
    let os = emit_os_and_cfg_headers(description, communication, mode, &symbolic, &mut outputs)?;
    emit_schm_and_target_headers(description, composition, com, mode, &os, &mut outputs)?;

    let mut config = init_runtime_config_and_can(description, composition, communication);
    let mut routing = build_signal_and_gateway_routes(description, com, &mut config)?;
    append_diagnostic_transport_config(
        description,
        composition,
        mode,
        &symbolic,
        &mut routing,
        &mut config,
    )?;
    emit_post_build_modules(description, &symbolic, &mut routing, &mut outputs)?;
    append_comm_and_bswm_tables(description, composition, com, mode, &mut config)?;
    append_bswm_action_and_startup(mode, &mut config)?;
    append_stack_lifecycle(description, com, &mut config)?;
    emit_host_frame_policy(description, composition, communication, &mut outputs)?;
    let readme = emit_schm_main_and_package_outputs(
        plan,
        target,
        description,
        composition,
        communication,
        authentication_group,
        config,
        &mut outputs,
    )?;
    Ok((outputs.finish()?, readme))
}

fn emit_rte_and_dcm_headers(
    plan: &ValidatedIntegrationPlan,
    composition: &super::composition::CompositionContract,
    communication: &super::can_runtime::CommunicationRuntimeContract,
    authentication_group: &str,
    symbolic: &symbolic_names::Names,
    outputs: &mut super::outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    // The contract provenance is package metadata; its headers are generated C.
    for (path, bytes) in plan.contract_headers(composition, symbolic)? {
        if matches!(
            path.as_str(),
            "include/Rte_Type.h"
                | "include/Rte_Main.h"
                | "include/Rte.h"
                | "include/Rte_Cfg.h"
                | "include/Rte_DataHandleType.h"
        ) {
            let text =
                String::from_utf8(bytes).map_err(|_| PlanDiagnostic::output_missing(&path))?;
            outputs.emit_rendered(super::outputs::RTE, &path, text)?;
            continue;
        }
        let producer = if path.ends_with("_MemMap.h") {
            super::outputs::MEMMAP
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
    outputs.emit_all(super::outputs::RTE, super::rte::files(plan)?)?;
    let partition = &communication.partition.name;
    let callbacks = super::outputs::render(
        super::outputs::trusted_text("runtime/ecu/include/Rte_Com.h")?,
        "include/Rte_Com.h",
        &[
            super::outputs::Edit::Once(
                "/** Refresh receiver",
                &format!(
                    "{}/** Refresh receiver",
                    c_layout::section(&format!("RTE_{partition}"), "Rte", "CALLOUT_CODE", true)
                ),
            ),
            super::outputs::Edit::Once(
                "void Rte_COMCbk(",
                &format!("RTE_{partition}_CALLOUT_CODE void Rte_COMCbk("),
            ),
            super::outputs::Edit::Once(
                "void Rte_COMCbkRxTOut(",
                &format!("RTE_{partition}_CALLOUT_CODE void Rte_COMCbkRxTOut("),
            ),
            super::outputs::Edit::Once(
                "#ifdef __cplusplus\n}\n",
                &format!(
                    "{}{}#ifdef __cplusplus\n}}\n",
                    c_layout::section(&format!("RTE_{partition}"), "Rte", "CALLOUT_CODE", false),
                    c_layout::release_check("Rte_Com.h", "Rte_MemMap.h", "MEMMAP")
                ),
            ),
        ],
    )?;
    outputs.emit_rendered(super::outputs::RTE, "include/Rte_Com.h", callbacks)?;
    for module in ["Can", "BswM"] {
        let addition = super::mode_binding::declarations_for(composition, module);
        if !addition.is_empty() {
            let path = format!("include/SchM_{module}.h");
            let text = super::outputs::render(
                outputs.template(super::outputs::RTE, &path)?,
                &path,
                &[super::outputs::Edit::BeforeGuardEnd(&addition)],
            )?;
            outputs.emit_rendered(super::outputs::RTE, &path, text)?;
        }
    }
    outputs.emit_verbatim(super::outputs::RTE)?;
    outputs.emit_verbatim(super::outputs::MEMMAP)?;
    // The selected authentication group's mode type and SchM declarations
    // complete the trusted Dcm headers.
    let text = plan.dcm_type_header(composition)?;
    outputs.emit_rendered(super::outputs::DCM_MODES, "include/Rte_Dcm_Type.h", text)?;
    let (path, addition) = (
        "include/SchM_Dcm.h",
        format!(
            r#"/** Publish the selected connection authentication mode.
 * @param[in] mode 0 for deauthenticated, 1 for authenticated.
 * @return SCHM_E_OK after publishing the immediate mode.
 * Preconditions: initialized ECU.
 * Context: ECU task or callback; not inside an exclusive area.
 * Reentrancy: reentrant; the Dcm publisher orders updates.
 * Ownership: no pointer is retained.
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
                "RTE_CODE Std_ReturnType",
                &format!("SchM_Switch_Dcm_{authentication_group}"),
                &[format!("Rte_ModeType_{authentication_group} mode")],
                ";",
                true,
            ),
            c_layout::signature(
                &format!("RTE_CODE Rte_ModeType_{authentication_group}"),
                &format!("SchM_Mode_Dcm_{authentication_group}"),
                &["void".to_owned()],
                ";",
                true,
            )
        ),
    );
    let addition = format!(
        r#"{linkage_begin}{start_code}{addition}{stop_code}{linkage_end}{generic}"#,
        generic = super::mode_binding::declarations_for(composition, "Dcm"),
        linkage_begin = c_layout::linkage(true),
        linkage_end = c_layout::linkage(false),
        start_code = c_layout::section(
            &format!("RTE_{}", super::memmap::dcm_scope(composition)),
            "Rte",
            "CODE",
            true
        ),
        stop_code = c_layout::section(
            &format!("RTE_{}", super::memmap::dcm_scope(composition)),
            "Rte",
            "CODE",
            false
        ),
    );
    let text = super::outputs::render(
        outputs.template(super::outputs::DCM_MODES, path)?,
        path,
        &[
            super::outputs::Edit::Token(
                "RTE_Dcm_START_SEC_CODE",
                &format!(
                    "RTE_{}_START_SEC_CODE",
                    super::memmap::dcm_scope(composition)
                ),
            ),
            super::outputs::Edit::Token(
                "RTE_Dcm_STOP_SEC_CODE",
                &format!(
                    "RTE_{}_STOP_SEC_CODE",
                    super::memmap::dcm_scope(composition)
                ),
            ),
            super::outputs::Edit::BeforeGuardEnd(&addition),
        ],
    )?;
    outputs.emit_rendered(super::outputs::DCM_MODES, path, text)
}

fn emit_os_and_cfg_headers(
    description: &super::PlanDescription,
    communication: &super::can_runtime::CommunicationRuntimeContract,
    mode: &crate::integration::ModeRuntimeContract,
    symbolic: &symbolic_names::Names,
    outputs: &mut super::outputs::EcuOutputs,
) -> Result<super::ecu::OsGeneration, Vec<PlanDiagnostic>> {
    let os = super::ecu::configure_os(description, outputs)?;
    let os_config = super::ecu::os_configuration(
        description,
        outputs,
        &os.counter_symbol,
        &os.task_symbol,
        os.use_res_scheduler,
    )?;
    outputs.emit_rendered(super::outputs::OS, super::ecu::ECU_CONFIG, os_config)?;
    outputs.emit_all(ECU, super::can_runtime::type_headers(communication))?;
    let configured_count = |kind| {
        description
            .configuration
            .iter()
            .filter(|record| super::short_name(&record.definition) == kind)
            .count()
    };
    let can_if_counts = ["CanIfCtrlCfg", "CanIfRxPduCfg", "CanIfTxPduCfg"].map(configured_count);
    let (path, bytes) = super::can_runtime::profile_header(
        communication,
        mode.channels.len(),
        mode.users.len(),
        can_if_counts,
        description
            .diagnostic_transport
            .as_ref()
            .map_or(0, |tp| tp.connections().count()),
    );
    outputs.emit(ECU, path, bytes)?;
    for (module, definitions) in &symbolic.headers {
        if matches!(module.as_str(), "CanIf" | "PduR" | "LSduR" | "Rte") {
            continue;
        }
        let mut body =
            c_layout::required_defines(definitions, "Generated handle.", "TPS_ECUC_02108");
        if module == "Com" {
            let signals = &description.signals;
            let pdus = super::signals::pdus(signals).count();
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
            body.push('\n');
            body.push_str(&c_layout::commented_defines(
                &[
                    ("COM_PDU_CAPACITY", format!("{pdus}u")),
                    ("COM_SIGNAL_CAPACITY", format!("{signals_count}u")),
                    ("COM_PAYLOAD_CAPACITY", format!("{payload}u")),
                ],
                "Storage capacity derived from the selected COM layout.",
            ));
        }
        outputs.emit(
            ECU,
            format!("include/{module}_Cfg.h"),
            header(module, &format!("{}_CFG_H", module.to_uppercase()), &body),
        )?;
    }
    Ok(os)
}

fn emit_schm_and_target_headers(
    description: &super::PlanDescription,
    composition: &super::composition::CompositionContract,
    com: &super::com::ComRuntimeContract,
    mode: &crate::integration::ModeRuntimeContract,
    os: &super::ecu::OsGeneration,
    outputs: &mut super::outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    for (module, area) in [
        ("CanIf", "CANIF"),
        ("ComM", "COMM"),
        ("CanTp", "CANTP"),
        ("Det", "DET"),
        ("PduR", "PDUR"),
        ("LSduR", "LSDUR"),
    ] {
        let main = match module {
            "CanTp" => code_prototypes(
                module,
                &main_prototype(
                    "CANTP_CODE",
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
                            "RTE_ComM_CODE",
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
                    super::mode_binding::declarations_for(composition, module)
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
                super::mode_binding::declarations_for(composition, "Com"),
                area_prototypes("Com", "COM"),
                code_prototypes(
                    "Com",
                    &format!("{}{}", main_prototype("RTE_Com_CODE", &com.receive_main.symbol, "Advance Rx deadlines and publish pending reception/timeout notifications."), main_prototype("RTE_Com_CODE", &com.transmit_main.symbol, "Snapshot each enabled periodic Tx PDU and request its transmission once."))
                )
            ),
        ),
    )?;
    for module in [
        "Can", "CanIf", "CanTp", "Com", "ComM", "BswM", "Dcm", "Det", "PduR", "LSduR",
    ] {
        outputs.emit(
            ECU,
            format!("include/SchM_{module}_Type.h"),
            header(
                "Rte",
                &format!("SCHM_{}_TYPE_H", module.to_uppercase()),
                &format!(
                    "#include \"Rte_Type.h\"\n{}",
                    if module == "Dcm" {
                        format!(
                            "#include \"Rte_Dcm_Type.h\"\n{}",
                            c_layout::release_check("SchM_Dcm_Type.h", "Rte_Dcm_Type.h", "DCM")
                        )
                    } else {
                        String::new()
                    }
                ),
            ),
        )?;
    }
    let app = description
        .schedule
        .entities
        .iter()
        .find(|entity| entity.application)
        .ok_or_else(failure)?;
    let work = description
        .schedule
        .entities
        .iter()
        .find(|entity| {
            !entity.application && entity.period_ms == description.schedule.counter_tick_ms
        })
        .ok_or_else(failure)?;
    let io = description
        .events
        .iter()
        .find(|event| event.path != app.os_event && event.path != work.os_event)
        .ok_or_else(failure)?;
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
                    "{}u",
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
            (
                "ECU_TARGET_EVENT_APP",
                format!("{}u", description.event_mask(&app.os_event)?),
            ),
            ("ECU_TARGET_EVENT_IO", format!("{}u", io.mask)),
        ],
        "Validated target handle or limit.",
    );
    let text = super::outputs::render(
        outputs.template(ECU, path)?,
        path,
        &[super::outputs::Edit::Once(
            "@DEFINES@",
            &format!(
                "#include \"Os_Cfg.h\"\n{}{defines}",
                c_layout::release_check("Ecu_TargetConfig.h", "Os_Cfg.h", "OS")
            ),
        )],
    )?;
    outputs.emit_rendered(ECU, path, text)
}

fn init_runtime_config_and_can(
    description: &super::PlanDescription,
    composition: &super::composition::CompositionContract,
    communication: &super::can_runtime::CommunicationRuntimeContract,
) -> String {
    let mut config = String::from(
        r#"/** @file Source-derived immutable communication configurations and owner dispatch. */
#define RTE_CORE
#include "Ecu_TargetConfig.h"
#include "Ecu_Target.h"
#include "Ecu_Config.h"
#include "Can_Host.h"
#include "Can_Cfg.h"
#include "Ecu_ProfileConfig.h"
#include "CanIf.h"
#include "CanIf_Cfg.h"
#include "PduR_Cfg.h"
#include "LSduR_Cfg.h"
#include "Det.h"
#include "Det_Externals.h"
#include "CanTp.h"
#include "Com.h"
#include "Ecu_ComRejection.h"
#include "Com_Internal.h"
#include "Com_Cfg.h"
#include "Rte_Cfg.h"
#include "ComM_Cfg.h"
#include "CanTp_Cfg.h"
#include "Dcm_Cfg.h"
#include "ComM.h"
#include "ComM_BswM.h"
#include "ComM_Internal.h"
#include "BswM.h"
#include "BswM_ComM.h"
#include "Ecu_HostBusSM.h"
#include "Dcm.h"
#include "Dcm_ComM.h"
#include "PduR.h"
#include "PduR_Com.h"
#include "PduR_CanIf.h"
#include "LSduR.h"
#include "LSduR_PduR.h"
#include "Rte_Main.h"
#include "Rte_Com.h"
#include "SchM_Can.h"
#include "SchM_CanTp.h"
#include "SchM_Com.h"
#include "SchM_ComM.h"
#include "SchM_Dcm.h"
"#,
    );
    for (header, prefix) in [
        ("Can_Cfg.h", "CAN"),
        ("CanIf.h", "CANIF"),
        ("CanIf_Cfg.h", "CANIF"),
        ("PduR_Cfg.h", "PDUR"),
        ("LSduR_Cfg.h", "LSDUR"),
        ("Det.h", "DET"),
        ("Det_Externals.h", "DET"),
        ("CanTp.h", "CANTP"),
        ("Com.h", "COM"),
        ("Com_Internal.h", "COM"),
        ("Com_Cfg.h", "COM"),
        ("ComM_Cfg.h", "COMM"),
        ("CanTp_Cfg.h", "CANTP"),
        ("Dcm_Cfg.h", "DCM"),
        ("ComM.h", "COMM"),
        ("ComM_BswM.h", "COMM"),
        ("ComM_Internal.h", "COMM"),
        ("BswM.h", "BSWM"),
        ("BswM_ComM.h", "BSWM"),
        ("Dcm.h", "DCM"),
        ("Dcm_ComM.h", "DCM"),
        ("PduR.h", "PDUR"),
        ("PduR_Com.h", "PDUR"),
        ("PduR_CanIf.h", "PDUR"),
        ("LSduR.h", "LSDUR"),
        ("LSduR_PduR.h", "LSDUR"),
        ("Rte_Cfg.h", "RTE"),
        ("Rte_Main.h", "RTE"),
        ("Rte_Com.h", "RTE"),
        ("SchM_Can.h", "RTE"),
        ("SchM_CanTp.h", "RTE"),
        ("SchM_Com.h", "RTE"),
        ("SchM_ComM.h", "RTE"),
        ("SchM_Dcm.h", "RTE"),
    ] {
        config.push_str(&c_layout::release_check(
            "Ecu_RuntimeConfig.c",
            header,
            prefix,
        ));
    }
    if description.diagnostic_transport.is_some() {
        config.push_str(
            r#"#include "PduR_CanTp.h"
#include "LSduR_CanTp.h"
"#,
        );
        config.push_str(&c_layout::release_check(
            "Ecu_RuntimeConfig.c",
            "PduR_CanTp.h",
            "PDUR",
        ));
        config.push_str(&c_layout::release_check(
            "Ecu_RuntimeConfig.c",
            "LSduR_CanTp.h",
            "LSDUR",
        ));
    }
    for component in &composition.components {
        config.push_str(&format!(
            "#include \"{}\"\n",
            component.header.trim_start_matches("include/")
        ));
    }
    config.push_str(&format!(
        "{}{}\n{}",
        c_layout::section("RTE_Ecu", "Rte", "CODE", true),
        c_layout::signature(
            "static RTE_Ecu_CODE Std_ReturnType",
            "Ecu_BswMAction",
            &[
                "NetworkHandleType channel".into(),
                "ComM_ModeType requested".into()
            ],
            ";",
            true
        ),
        c_layout::section("RTE_Ecu", "Rte", "CODE", false)
    ));
    let controllers = communication
        .channels
        .iter()
        .map(|channel| {
            row(&format!(
                "{}, {}, {}u, {}u, {}",
                name("Can", "CanController", &channel.controller),
                name("CanIf", "CanIfCtrlCfg", &channel.can_if_controller),
                channel.nominal_bitrate,
                channel.data_bitrate.unwrap_or(0),
                if channel.brs { "TRUE" } else { "FALSE" },
            ))
        })
        .collect::<Vec<_>>();
    config_data(
        &mut config,
        "Can",
        "static const Can_ControllerConfigType can_controllers[]",
        &controllers,
    );
    let hardware = communication
        .hardware
        .iter()
        .map(|hoh| {
            row(&format!(
                "{}, {}, CAN_HOH_ID_{}, {}, {}u",
                name("Can", "CanHardwareObject", &hoh.path),
                name("Can", "CanController", &hoh.controller),
                hoh.id_type,
                if hoh.receive { "TRUE" } else { "FALSE" },
                hoh.fd_padding,
            ))
        })
        .collect::<Vec<_>>();
    config_data(
        &mut config,
        "Can",
        "static const Can_HohConfigType can_hardware[]",
        &hardware,
    );
    config_data(
        &mut config,
        "Can",
        "static const Can_ConfigType ecu_can_driver",
        &values(&format!(
            "NULL_PTR, 0u, 0u, FALSE, 0u, can_controllers, {}u, can_hardware, {}u",
            controllers.len(),
            hardware.len(),
        )),
    );
    config_data(
        &mut config,
        "Ecu",
        "const EcuPolicyConfig Ecu_Policy",
        &values("ECU_TX_QUEUED, &ecu_can_driver, &Can_HostInjectChannel"),
    );
    config
}

fn build_signal_and_gateway_routes(
    description: &super::PlanDescription,
    com: &super::com::ComRuntimeContract,
    config: &mut String,
) -> Result<RoutingTables, Vec<PlanDiagnostic>> {
    let routing_headers = r#"#include "Com_Cfg.h"
#include "CanIf_Cfg.h"
#include "CanTp_Cfg.h"
#include "Dcm_Cfg.h"
#include "LSduR_Cfg.h"
#include "PduR_Cfg.h"
#include "Com.h"
#include "Ecu_ComRejection.h"
#include "Dcm.h"
#include "CanTp.h"
#include "PduR.h"
#include "PduR_Com.h"
#include "PduR_CanIf.h"
#include "LSduR.h"
#include "LSduR_PduR.h"
"#;
    let mut pd_configuration = format!(
        r#"/** @file Source-derived selected PduR configuration. */
#include "PduR_Cfg.h"
{routing_headers}"#
    );
    let ls_configuration = format!(
        r#"/** @file Source-derived selected LSduR configuration. */
#include "LSduR_Cfg.h"
{routing_headers}"#
    );
    let mut can_if_configuration = r#"/** @file Source-derived selected CanIf configuration. */
#include "Can_Cfg.h"
#include "CanIf_Cfg.h"
#include "Ecu_HostBusSM.h"
"#
    .to_owned();
    can_if_configuration.push_str(&c_layout::release_check(
        "CanIf_PBcfg.c",
        "Can_Cfg.h",
        "CAN",
    ));
    for (header, prefix) in [
        ("Com_Cfg.h", "COM"),
        ("CanIf_Cfg.h", "CANIF"),
        ("CanTp_Cfg.h", "CANTP"),
        ("Dcm_Cfg.h", "DCM"),
        ("LSduR_Cfg.h", "LSDUR"),
        ("Com.h", "COM"),
        ("Dcm.h", "DCM"),
        ("CanTp.h", "CANTP"),
        ("LSduR.h", "LSDUR"),
        ("LSduR_PduR.h", "LSDUR"),
    ] {
        pd_configuration.push_str(&c_layout::release_check("PduR_PBcfg.c", header, prefix));
    }
    let mut receive = Vec::new();
    let mut transmit = Vec::new();
    let mut ls_rx = Vec::new();
    let mut ls_tx = Vec::new();
    let mut pd_rx = Vec::new();
    let mut pd_tx = Vec::new();
    let mut pdus = Vec::new();
    let mut signal_rows = Vec::new();
    for signal in super::signals::pdus(&description.signals) {
        let route = description
            .routes
            .iter()
            .find(|route| route.pdu == signal.global_pdu)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&signal.global_pdu))?;
        // Tx IDs are passed to PduR_ComTransmit; Rx IDs are provided by COM.
        let pdu = if signal.receive {
            name("Com", "ComIPdu", &signal.com_pdu)
        } else {
            name("PduR", "PduRSrcPdu", &route.source)
        };
        let can_if = name(
            "CanIf",
            if signal.receive {
                "CanIfRxPduCfg"
            } else {
                "CanIfTxPduCfg"
            },
            &signal.can_if_pdu,
        );
        let source = name("PduR", "PduRSrcPdu", &route.source);
        let ls_source = name("LSduR", "LSduRPathSourcePdu", &route.source);
        let first = signal_rows.len();
        let mut seen = std::collections::BTreeSet::new();
        for member in description.signals.iter().filter(|member| {
            member.com_pdu == signal.com_pdu && seen.insert(member.com_signal.as_str())
        }) {
            let signal_id = name("Com", "ComSignal", &member.com_signal);
            let reception = com
                .receptions
                .iter()
                .find(|rx| rx.signal == member.com_signal);
            let timeout = match reception {
                Some(rx) => periods(
                    rx.timeout_ms,
                    com.receive_main.period_ms,
                    &com.receive_main.path,
                )?,
                None => 0,
            };
            let callback = reception.map_or_else(
                || "0u".into(),
                |rx| name("Rte", "ComUserSignal", &rx.user_signal),
            );
            let initial = member.initial_value & ((1i64 << member.bit_length) - 1);
            signal_rows.push(row(&format!(
                "{signal_id}, COM_{}, {}u, {}u, {}, {initial}u, {timeout}u, {callback}",
                member.native_type.to_ascii_uppercase(),
                member.start_bit,
                member.bit_length,
                if member.big_endian { "TRUE" } else { "FALSE" },
            )));
        }
        let count = signal_rows.len() - first;
        pdus.push(row(&format!(
            "{pdu}, {}, {}u, {}u, {first}u, {count}u",
            if signal.receive { "TRUE" } else { "FALSE" },
            signal.pdu_length,
            signal.unused_byte
        )));
        let (controller, hoh) = can_if_route(description, &signal.can_if_pdu, signal.receive)?;
        let length = signal.pdu_length;
        let offset = signal.frame_offset;
        let frame_length = if offset == 0 && length == signal.dlc {
            0
        } else {
            signal.dlc
        };
        if signal.receive {
            receive.push(row(&format!(
                "{}u, {can_if}, {length}u, {}, {controller}, {hoh}, {offset}u, {frame_length}u",
                signal.encoded_id(),
                if signal.accepts_fd { "TRUE" } else { "FALSE" }
            )));
            ls_rx.push(row(&format!(
                "{ls_source}, {source}, &PduR_CanIfRxIndication"
            )));
            pd_rx.push(row(&format!(
                "{source}, {pdu}, &Com_RxIndication, NULL_PTR, 0u"
            )));
        } else {
            transmit.push(row(&format!(
                "{}u, {can_if}, {length}u, {controller}, {hoh}, {offset}u, {frame_length}u",
                signal.encoded_id()
            )));
            ls_tx.push(row(&format!(
                "LSDUR_UP_PDUR, {ls_source}, {can_if}, &PduR_CanIfTxConfirmation, &PduR_CanIfTriggerTransmit"
            )));
            pd_tx.push(row(&format!("PDUR_UP_COM, {source}, PDUR_LO_LSDUR, {ls_source}, &LSduR_PduRTransmit, &Com_TxConfirmation, &Com_TriggerTransmit")));
        }
    }
    for route in &description.routes {
        let Some(gateway) = &route.gateway else {
            continue;
        };
        let rx = &gateway.receive;
        let tx = &gateway.transmit;
        let rx_pdu = name("CanIf", "CanIfRxPduCfg", &rx.can_if_pdu);
        let tx_pdu = name("CanIf", "CanIfTxPduCfg", &tx.can_if_pdu);
        let (rx_controller, hrh) = can_if_route(description, &rx.can_if_pdu, true)?;
        let (tx_controller, hth) = can_if_route(description, &tx.can_if_pdu, false)?;
        let pd_source = name("PduR", "PduRSrcPdu", &route.source);
        let pd_destination = name("PduR", "PduRDestPdu", &route.destination);
        let ls_source = name("LSduR", "LSduRPathSourcePdu", &route.source);
        let ls_destination = name("LSduR", "LSduRPathDestPdu", &route.destination);
        receive.push(row(&format!(
            "{}u, {rx_pdu}, {}u, {}, {rx_controller}, {hrh}, 0u, 0u",
            rx.can_id,
            rx.length,
            if rx.accepts_fd { "TRUE" } else { "FALSE" }
        )));
        transmit.push(row(&format!(
            "{}u, {tx_pdu}, {}u, {tx_controller}, {hth}, 0u, 0u",
            tx.can_id, tx.length
        )));
        ls_rx.push(row(&format!(
            "{ls_source}, {pd_source}, &PduR_CanIfRxIndication"
        )));
        ls_tx.push(row(&format!(
            "LSDUR_UP_PDUR, {ls_destination}, {tx_pdu}, &PduR_CanIfTxConfirmation, NULL_PTR"
        )));
        pd_rx.push(row(&format!(
            "{pd_source}, {pd_destination}, NULL_PTR, &LSduR_PduRTransmit, {}u",
            tx.length
        )));
    }
    config_data(
        config,
        "Com",
        "static const Com_PduConfigType com_pdus[]",
        &pdus,
    );
    config_data(
        config,
        "Com",
        "static const Com_SignalConfigType com_signals[]",
        &signal_rows,
    );
    init_data(
        config,
        "Com",
        "static const Com_ConfigType com_config",
        &values(&format!(
            "com_pdus, {}u, com_signals, {}u, {}, &Rte_COMCbk, &Rte_COMCbkRxTOut, &PduR_ComTransmit, &Ecu_ComRecordRejection",
            pdus.len(),
            signal_rows.len(),
            name("Com", "ComIPduGroup", &com.receive_group.path)
        )),
    );
    Ok(RoutingTables {
        can_if_configuration,
        ls_configuration,
        pd_configuration,
        receive,
        transmit,
        ls_rx,
        ls_tx,
        pd_rx,
        pd_tx,
        tp_routes: Vec::new(),
    })
}

fn append_diagnostic_transport_config(
    description: &super::PlanDescription,
    composition: &super::composition::CompositionContract,
    mode: &crate::integration::ModeRuntimeContract,
    symbolic: &symbolic_names::Names,
    routing: &mut RoutingTables,
    config: &mut String,
) -> Result<(), Vec<PlanDiagnostic>> {
    let transport = &description.diagnostic_transport;
    let mut tp_connections = Vec::new();
    let mut dcm_connections = Vec::new();
    let mut emitted_tx = std::collections::BTreeSet::new();
    let period = description.schedule.counter_tick_ms;
    let ticks = |value| periods(value, period, &description.schedule.counter);
    for tp in transport.iter().flat_map(|tp| tp.connections()) {
        let rx_route = description
            .routes
            .iter()
            .find(|route| route.pdu == tp.rx_sdu)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&tp.rx_sdu))?;
        let tx_route = description
            .routes
            .iter()
            .find(|route| route.pdu == tp.tx_sdu)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&tp.tx_sdu))?;
        let can_rx = symbolic.reference("CanIfRxPduRef", &tp.rx_npdu)?;
        let can_tx = symbolic.reference("CanIfTxPduRef", &tp.tx_npdu)?;
        let tp_rx = name("CanTp", "CanTpRxNPdu", &tp.rx_npdu_container);
        let tp_rx_sdu = name("CanTp", "CanTpRxNSdu", &tp.rx_transport);
        let tp_tx_sdu = name("CanTp", "CanTpTxNSdu", &tp.tx_transport);
        let dcm_rx = name("Dcm", "DcmDslProtocolRx", &tp.dcm_rx);
        let dcm_tx = name("Dcm", "DcmDslProtocolTx", &tp.dcm_tx);
        let pd_rx_source = name("PduR", "PduRSrcPdu", &rx_route.source);
        let pd_tx_source = name("PduR", "PduRSrcPdu", &tx_route.source);
        let pd_tx_destination = name("PduR", "PduRDestPdu", &tx_route.destination);
        let ls_rx_source = name("LSduR", "LSduRPathSourcePdu", &rx_route.source);
        let ls_tx_source = name("LSduR", "LSduRPathSourcePdu", &tx_route.source);
        let (rx_controller, hrh) = can_if_route(description, &tp.can_if_rx_pdu, true)?;
        let (tx_controller, hth) = can_if_route(description, &tp.can_if_tx_pdu, false)?;
        routing.receive.push(row(&format!(
            "{}u, {can_rx}, {}u, {}, {rx_controller}, {hrh}, 0u, 0u",
            tp.encoded_request_id(),
            tp.rx_min_dl,
            if tp.request_accepts_fd {
                "TRUE"
            } else {
                "FALSE"
            },
        )));
        if emitted_tx.insert(&tp.can_if_tx_pdu) {
            routing.transmit.push(row(&format!(
                "{}u, {can_tx}, {}u, {tx_controller}, {hth}, 0u, 0u",
                tp.encoded_response_id(),
                tp.tx_dl
            )));
            routing.ls_tx.push(row(&format!(
                "LSDUR_UP_CANTP, {ls_tx_source}, {can_tx}, &CanTp_TxConfirmation, NULL_PTR"
            )));
        }
        routing.ls_rx.push(row(&format!(
            "{ls_rx_source}, {tp_rx}, &CanTp_RxIndication"
        )));
        // CanTp confirms through tp_routes, under its own N-SDU namespace.
        routing.pd_tx.push(row(&format!("PDUR_UP_DCM, {pd_tx_source}, PDUR_LO_CANTP, {tp_tx_sdu}, &CanTp_Transmit, NULL_PTR, NULL_PTR")));
        routing.tp_routes.push(row(&format!(
            "{pd_rx_source}, {dcm_rx}, {pd_tx_destination}, {dcm_tx}, &Dcm_StartOfReception, &Dcm_CopyRxData, &Dcm_TpRxIndication, &Dcm_CopyTxData, &Dcm_TpTxConfirmation"
        )));
        let diagnostic_channel = mode
            .dcm_connections
            .get(&tp.dcm_connection)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&tp.dcm_connection))?;
        let channel = name("ComM", "ComMChannel", diagnostic_channel);
        dcm_connections.push(row(&format!(
            "{dcm_rx}, {dcm_tx}, {channel}, {pd_tx_source}"
        )));
        tp_connections.push(row(&format!(
            "{tp_rx_sdu}, {tp_tx_sdu}, {tp_rx}, {ls_tx_source}, {}u, {}u, {}u, {}u, {}u, {}u, {}u, {period}u, 0u, {}u, {pd_rx_source}, {pd_tx_destination}, {}u, {}u",
            tp.buffer_bytes,
            ticks(tp.n_as_ms)?,
            ticks(tp.n_ar_ms)?,
            ticks(tp.n_br_ms)?,
            ticks(tp.n_bs_ms)?,
            ticks(tp.n_cr_ms)?,
            ticks(tp.n_cs_ms)?,
            tp.padding,
            tp.tx_dl,
            tp.rx_max_dl
        )));
    }
    if let Some(tp) = transport {
        config_data(
            &mut routing.pd_configuration,
            "PduR",
            "static const PduR_TpRouteType tp_routes[]",
            &routing.tp_routes,
        );
        config_data(
            config,
            "CanTp",
            "static const CanTp_ConnectionConfigType tp_connections[]",
            &tp_connections,
        );
        init_data(
            config,
            "CanTp",
            "static const CanTp_ConfigType tp_config",
            &values(&format!("tp_connections, {}u", tp_connections.len())),
        );
        let (did, read) = match &description.diagnostic {
            Some(did) => {
                let bridge = composition
                    .components
                    .iter()
                    .flat_map(|component| &component.runnables)
                    .find(|runnable| runnable.event.is_none())
                    .ok_or_else(|| PlanDiagnostic::plan_premise(&did.client_port))?;
                (did.did, format!("&{}", bridge.symbol))
            }
            None => (0, "NULL_PTR".to_string()),
        };
        config.push_str(&format!(
            "{}{}\n{}",
            c_layout::section("RTE_Dcm", "Rte", "CODE", true),
            c_layout::signature(
                "static RTE_Dcm_CODE void",
                "Ecu_DcmAuthenticationMode",
                &["uint8 state".into()],
                ";",
                true
            ),
            c_layout::section("RTE_Dcm", "Rte", "CODE", false)
        ));
        config_data(
            config,
            "Dcm",
            "static const Dcm_ConnectionConfigType dcm_connections[]",
            &dcm_connections,
        );
        init_data(
            config,
            "Dcm",
            "static const Dcm_ConfigType dcm_config",
            &values(&format!(
                "dcm_connections, {}u, {did}u, {read}, {}u, {}u, {}u, {}u, {}u, &Ecu_DcmAuthenticationMode, {}u",
                dcm_connections.len(),
                ticks(tp.p2_ms)?,
                tp.p2_ms,
                tp.p2_star_ms,
                ticks(tp.s3_ms)?,
                tp.buffer_bytes,
                tp.max_did_to_read.unwrap_or(0)
            )),
        );
    }
    Ok(())
}

fn emit_post_build_modules(
    description: &super::PlanDescription,
    symbolic: &symbolic_names::Names,
    routing: &mut RoutingTables,
    outputs: &mut super::outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    for (scope, name, ty, entries) in [
        ("CanIf", "can_rx", "CanIf_RxPduConfigType", &routing.receive),
        (
            "CanIf",
            "can_tx",
            "CanIf_TxPduConfigType",
            &routing.transmit,
        ),
        ("LSduR", "ls_rx", "LSduR_RxRouteType", &routing.ls_rx),
        ("LSduR", "ls_tx", "LSduR_TxRouteType", &routing.ls_tx),
        ("PduR", "pd_rx", "PduR_RxRouteType", &routing.pd_rx),
        ("PduR", "pd_tx", "PduR_TxRouteType", &routing.pd_tx),
    ] {
        let owner = match scope {
            "LSduR" => &mut routing.ls_configuration,
            "PduR" => &mut routing.pd_configuration,
            _ => &mut routing.can_if_configuration,
        };
        config_data(
            owner,
            scope,
            &format!("static const {ty} {name}[]"),
            entries,
        );
    }
    let controllers = description
        .configuration
        .iter()
        .filter(|record| super::short_name(&record.definition) == "CanIfCtrlCfg")
        .map(|record| {
            let driver = configured_reference(description, &record.path, "CanIfCtrlCanCtrlRef")?;
            Ok(row(&format!(
                "{}, {}",
                name("CanIf", "CanIfCtrlCfg", &record.path),
                name("Can", "CanController", driver)
            )))
        })
        .collect::<Result<Vec<_>, Vec<PlanDiagnostic>>>()?;
    config_data(
        &mut routing.can_if_configuration,
        "CanIf",
        "static const CanIf_ControllerConfigType canif_bindings[]",
        &controllers,
    );
    config_data(
        &mut routing.can_if_configuration,
        "CanIf",
        "const CanIf_ConfigType CanIf_Config",
        &values(&format!(
            "can_rx, {}u, can_tx, {}u, &Ecu_HostBusSM_ControllerModeIndication, &Ecu_HostBusSM_ControllerBusOff, canif_bindings, {}u",
            routing.receive.len(),
            routing.transmit.len(),
            controllers.len()
        )),
    );
    config_data(
        &mut routing.ls_configuration,
        "LSduR",
        "const LSduR_PBConfigType LSduR_Config",
        &values(&format!(
            "0u, ls_rx, {}u, ls_tx, {}u",
            routing.ls_rx.len(),
            routing.ls_tx.len()
        )),
    );
    let configuration_id = "/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRConfigurationId";
    let configuration_id = description
        .configuration
        .iter()
        .find_map(|record| record.parameters.get(configuration_id))
        .and_then(|values| values.first())
        .ok_or_else(|| PlanDiagnostic::plan_premise(configuration_id))?;
    config_data(
        &mut routing.pd_configuration,
        "PduR",
        "const PduR_PBConfigType PduR_Config",
        &values(&format!(
            "{configuration_id}u, pd_rx, {}u, pd_tx, {}u, {}, {}u",
            routing.pd_rx.len(),
            routing.pd_tx.len(),
            if description.diagnostic_transport.is_some() {
                "tp_routes"
            } else {
                "NULL_PTR"
            },
            routing.tp_routes.len()
        )),
    );
    // Post-build sets live in <Mip>_PBcfg.c (SWS_BSW_00015).
    for (module, ty, source) in [
        ("CanIf", "CanIf_ConfigType", &routing.can_if_configuration),
        ("PduR", "PduR_PBConfigType", &routing.pd_configuration),
        ("LSduR", "LSduR_PBConfigType", &routing.ls_configuration),
    ] {
        outputs.emit(
            ECU,
            format!("include/{module}_Cfg.h"),
            header(
                module,
                &format!("{}_CFG_H", module.to_uppercase()),
                &format!(
                    "#include \"{module}.h\"\n{}{}extern const {ty} {module}_Config RTE_{module}_CONFIG_DATA_PREBUILD_UNSPECIFIED;\n{}{}",
                    if module == "LSduR" {
                        format!(
                            "/* ECUC_LSduR_00004: fixed derived pre-compile selection. */\n{}\n{}",
                            c_layout::commented_defines(
                                &[("LSDUR_VERSION_INFO_API", "STD_OFF")],
                                "Version information API disabled.",
                            ),
                            c_layout::commented_defines(
                                symbolic.headers.get(module).map(Vec::as_slice).unwrap_or_default(),
                                "Generated handle.",
                            )
                        )
                    } else {
                        c_layout::required_defines(
                            symbolic.headers.get(module).map(Vec::as_slice).unwrap_or_default(),
                            "Generated handle.",
                            "TPS_ECUC_02108",
                        )
                    },
                    c_layout::section(&format!("RTE_{module}"), "Rte", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
                    c_layout::section(&format!("RTE_{module}"), "Rte", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
                    c_layout::release_check(&format!("{module}_Cfg.h"), "Rte_MemMap.h", "MEMMAP")
                ),
            ),
        )?;
        let source = if module == "LSduR" {
            source.to_owned()
        } else {
            format!(
                "{source}{}",
                c_layout::release_check(&format!("{module}_PBcfg.c"), "Rte_MemMap.h", "MEMMAP")
            )
        };
        outputs.emit(ECU, format!("src/{module}_PBcfg.c"), source)?;
    }
    Ok(())
}

fn append_comm_and_bswm_tables(
    description: &super::PlanDescription,
    composition: &super::composition::CompositionContract,
    com: &super::com::ComRuntimeContract,
    mode: &crate::integration::ModeRuntimeContract,
    config: &mut String,
) -> Result<(), Vec<PlanDiagnostic>> {
    let bus_rows = mode
        .channels
        .iter()
        .map(|channel| {
            row(&format!(
                "{}, {}",
                name("ComM", "ComMChannel", &channel.channel),
                name("CanIf", "CanIfCtrlCfg", &channel.can_if_controller),
            ))
        })
        .collect::<Vec<_>>();
    config_data(
        config,
        "Ecu_HostBusSM",
        "static const Ecu_HostBusSM_ChannelConfigType bus_channels[]",
        &bus_rows,
    );
    config_data(
        config,
        "Ecu_HostBusSM",
        "static const Ecu_HostBusSM_ConfigType bus_config",
        &values(&format!("bus_channels, {}u", bus_rows.len())),
    );
    let mut user_modes = Vec::new();
    for user in &mode.users {
        let port = format!("UM_{}", super::short_name(&user.path));
        let machine = composition
            .mode_machines
            .iter()
            .find(|machine| {
                machine.module == "ComM" && super::short_name(&machine.publisher.port) == port
            })
            .ok_or_else(|| PlanDiagnostic::plan_premise(&user.path))?;
        let callback = super::comm_service::callback_name(&user.path);
        config.push_str(&c_layout::section("RTE_ComM", "Rte", "CODE", true));
        config.push_str(&format!(
            "static RTE_ComM_CODE void {callback}(ComM_ModeType mode)\n{{\n"
        ));
        // ComMMode is ALPHABETIC_ORDER; ComM_ModeType uses the C API's numeric order.
        for (index, declaration) in [
            "COMM_NO_COMMUNICATION",
            "COMM_SILENT_COMMUNICATION",
            "COMM_FULL_COMMUNICATION",
        ]
        .iter()
        .enumerate()
        {
            let prefix = if index == 0 { "    if" } else { "else if" };
            config.push_str(&format!(
                "{prefix} (mode == {declaration}) {{\n        (void){}(RTE_MODE_ComMMode_{declaration});\n    }} ",
                machine.switch_symbol
            ));
        }
        config.push_str(
            "else {\n        /* ComM publishes only declared actual bus modes. */\n    }\n}\n",
        );
        config.push_str(&c_layout::section("RTE_ComM", "Rte", "CODE", false));
        let channels = super::comm_service::channels_name(user.handle);
        config_data(
            config,
            "ComM",
            &format!("static const NetworkHandleType {channels}[]"),
            &user
                .channels
                .iter()
                .map(|channel| Item::Value(name("ComM", "ComMChannel", channel)))
                .collect::<Vec<_>>(),
        );
        user_modes.push(row(&format!(
            "{}, {channels}, {}u, &{callback}",
            name("ComM", "ComMUser", &user.path),
            user.channels.len()
        )));
    }
    config_data(
        config,
        "ComM",
        "static const ComM_UserModeConfigType comm_user_modes[]",
        &user_modes,
    );
    let comm_rows = mode
        .channels
        .iter()
        .map(|channel| {
            Ok(row(&format!(
                "{}, {}u, {}",
                name("ComM", "ComMChannel", &channel.channel),
                periods(mode.minimum_full_ms, channel.period_ms, &channel.main_symbol)?,
                if description.diagnostic_transport.is_some()
                    && mode
                        .dcm_connections
                        .values()
                        .any(|configured| configured == &channel.channel)
                {
                    "&Dcm_ComM_NoComModeEntered, &Dcm_ComM_SilentComModeEntered, &Dcm_ComM_FullComModeEntered"
                } else {
                    "NULL_PTR, NULL_PTR, NULL_PTR"
                },
            )))
        })
        .collect::<Result<Vec<_>, Vec<PlanDiagnostic>>>()?;
    config_data(
        config,
        "ComM",
        "static const ComM_ChannelConfigType comm_channel_config[]",
        &comm_rows,
    );
    init_data(
        config,
        "ComM",
        "static const ComM_ConfigType comm_config",
        &values(&format!(
            "comm_channel_config, {}u, comm_user_modes, {}u, &Ecu_HostBusSM_RequestComMode, &Ecu_HostBusSM_GetCurrentComMode",
            comm_rows.len(),
            mode.users.len(),
        )),
    );
    let bswm_channels = mode
        .channels
        .iter()
        .map(|channel| Item::Value(name("ComM", "ComMChannel", &channel.channel)))
        .collect::<Vec<_>>();
    config_data(
        config,
        "BswM",
        "static const NetworkHandleType bswm_comm_channels[]",
        &bswm_channels,
    );
    init_data(
        config,
        "BswM",
        "static const BswM_ConfigType bswm_config",
        &values(&format!(
            "bswm_comm_channels, {}u, &Ecu_BswMAction, &Ecu_HostBusSM_QueueModePublication",
            bswm_channels.len()
        )),
    );
    let main_functions = [
        (
            &com.receive_main.symbol,
            "Com",
            "Ecu_ComMainFunctionRx();".to_owned(),
        ),
        (
            &com.transmit_main.symbol,
            "Com",
            "Ecu_ComMainFunctionTx();".to_owned(),
        ),
    ]
    .into_iter()
    .chain(mode.channels.iter().map(|channel| {
        (
            &channel.main_symbol,
            "ComM",
            format!(
                "(void)ComM_RunChannel({});",
                name("ComM", "ComMChannel", &channel.channel),
            ),
        )
    }));
    for (symbol, scope, body) in main_functions {
        let function =
            c_layout::short_function(&format!("RTE_{scope}_CODE void {symbol}(void)"), &body);
        c_layout::begin_section(config, &format!("RTE_{scope}"), "Rte", "CODE");
        config.push_str(&format!(
            r#"{function}
{stop_code}"#,
            stop_code = c_layout::section(&format!("RTE_{scope}"), "Rte", "CODE", false)
        ));
    }
    // SWS_CanTp_00229 timeouts reach the HostBatch receipt through the
    // standard runtime callout (DetReportRuntimeErrorCallout), not a CanTp hook.
    config_data(
        config,
        "Det",
        "static const Det_ErrorHookType det_runtime_callouts[1]",
        &values("&Ecu_DetRuntimeCallout"),
    );
    init_data(
        config,
        "Det",
        "static const Det_ConfigType det_config",
        &values("NULL_PTR, 0u, det_runtime_callouts, 1u"),
    );
    Ok(())
}

fn append_bswm_action_and_startup(
    mode: &crate::integration::ModeRuntimeContract,
    config: &mut String,
) -> Result<(), Vec<PlanDiagnostic>> {
    config.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", true));
    if mode.channels.len() == 1 {
        // The validated callout text contains the complete preconfigured arguments.
        config.push_str(&format!(
            r#"static RTE_Ecu_CODE Std_ReturnType Ecu_BswMAction(NetworkHandleType channel,
                                                  ComM_ModeType requested)
{{
    Std_ReturnType result;
    if (channel != {}) {{
        return E_NOT_OK;
    }}
    switch (requested) {{
"#,
            name("ComM", "ComMChannel", &mode.channels[0].channel)
        ));
        for rule in &mode.rules {
            config.push_str(&format!(
                "        case {}u:\n            result = {};\n            break;\n",
                rule.mode, rule.callout
            ));
        }
        config.push_str(
            r#"        default:
            result = E_NOT_OK;
            break;
    }
    return result;
}
"#,
        );
    } else {
        // The validator requires the same three confirmation actions for each channel.
        // The controller argument is taken from their validated symbolic binding.
        config.push_str(
            r#"static RTE_Ecu_CODE Std_ReturnType Ecu_BswMAction(NetworkHandleType channel,
                                                  ComM_ModeType requested)
{
    Std_ReturnType result = E_NOT_OK;
    switch (requested) {
        case COMM_NO_COMMUNICATION:
        case COMM_SILENT_COMMUNICATION:
        case COMM_FULL_COMMUNICATION:
            for (uint16 index = 0u; index < COMM_CHANNEL_CAPACITY; ++index) {
                if (bus_config.channels[index].channel == channel) {
                    result = Ecu_HostBusSM_ConfirmControllerMode(
                        channel, bus_config.channels[index].controller, requested);
                    break;
                }
            }
            break;
        default:
            result = E_NOT_OK;
            break;
    }
    return result;
}
"#,
        );
    }
    let mut startup_users = std::collections::BTreeSet::new();
    for channel in &mode.channels {
        let user = mode
            .users
            .iter()
            .find(|user| user.channels.contains(&channel.channel))
            .ok_or_else(|| PlanDiagnostic::plan_premise(&channel.channel))?;
        startup_users.insert(user.path.as_str());
    }
    let users = startup_users
        .into_iter()
        .map(|user| Item::Value(name("ComM", "ComMUser", user)))
        .collect::<Vec<_>>();
    config.push_str("static RTE_Ecu_CODE Std_ReturnType Ecu_StartCommunication(void)\n{\n");
    let startup = c_layout::initializer("const ComM_UserHandleType starter_users[]", "", &users);
    for line in startup.lines() {
        config.push_str(&format!("    {line}\n"));
    }
    config.push_str(
        r#"    Std_ReturnType result = E_OK;
    for (uint16 i = 0u; i < COMM_CHANNEL_CAPACITY; ++i) {
        ComM_CommunicationAllowed(bus_config.channels[i].channel, TRUE);
    }
    for (uint16 i = 0u;
         (i < (sizeof(starter_users) / sizeof(starter_users[0]))) && (result == E_OK);
         ++i) {
        result = ComM_RequestComMode(starter_users[i], COMM_FULL_COMMUNICATION);
    }
    if (result == E_OK) {
        for (uint16 i = 0u; i < COMM_CHANNEL_CAPACITY; ++i) {
            (void)ComM_RunChannel(bus_config.channels[i].channel);
        }
        Can_MainFunction_Mode();
        for (uint16 i = 0u; (i < COMM_CHANNEL_CAPACITY) && (result == E_OK); ++i) {
            Can_ControllerStateType actual = CAN_CS_UNINIT;
            result = CanIf_GetControllerMode(bus_config.channels[i].controller, &actual);
            if (actual != CAN_CS_STARTED) {
                result = E_NOT_OK;
            }
        }
    }
    return result;
}
"#,
    );
    config.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", false));
    Ok(())
}

fn render_stack_lifecycle_variant(
    description: &super::PlanDescription,
    com: &super::com::ComRuntimeContract,
    testing: bool,
) -> Result<String, Vec<PlanDiagnostic>> {
    let transport = &description.diagnostic_transport;
    let mut config = String::new();
    // Eight initialization stages; a test build can fail before each one, and
    // retirement undoes only the stages that began, newest first.
    let stage = |number: u8| {
        let mut text = String::new();
        if testing {
            text.push_str(&format!(
                r#"    if (Ecu_TargetTestFailStage({number}u) != 0) {{
        return E_NOT_OK;
    }}
"#
            ));
        }
        text.push_str(&format!("    *reached = {number}u;\n"));
        text
    };
    config.push_str(
        r#"RTE_Ecu_CODE Std_ReturnType Ecu_StackBootstrap(uint8 *reached)
{
    if ((reached == NULL_PTR) || (Ecu_TargetCheckLifecycleContext(TRUE) != E_OK)) {
        return E_NOT_OK;
    }
    *reached = 0u;
"#,
    );
    config.push_str(&stage(1));
    config.push_str(
        r#"    SchM_Init(&Ecu_SchMConfig);
    SchM_Start();
    if (Ecu_SchMReady() == FALSE) {
        return E_NOT_OK;
    }
"#,
    );
    config.push_str(&stage(2));
    config.push_str(
        r#"    Det_Init(&det_config);
    Det_Start();
"#,
    );
    config.push_str(&stage(3));
    config.push_str("    Can_Init(Ecu_Policy.can_config);\n");
    config.push_str(&stage(4));
    config.push_str(
        r#"    CanIf_Init(&CanIf_Config);
    Ecu_HostBusSM_Init(&bus_config);
"#,
    );
    config.push_str(&stage(5));
    config.push_str(
        r#"    LSduR_Init(&LSduR_Config);
    PduR_Init(&PduR_Config);
"#,
    );
    config.push_str(&stage(6));
    config.push_str(
        r#"    Com_Init(&com_config);
    Com_IpduGroupStart(com_config.receive_group, TRUE);
    Com_EnableReceptionDM(com_config.receive_group);
    ComM_Init(&comm_config);
    BswM_Init(&bswm_config);
"#,
    );
    // Stage 7 exists only with a diagnostic transport; the numbering stays fixed.
    if transport.is_some() {
        config.push_str(&stage(7));
        config.push_str(
            r#"    CanTp_Init(&tp_config);
    Dcm_Init(&dcm_config);
"#,
        );
    }
    config.push_str(&stage(8));
    config.push_str(
        r#"    if ((Rte_Start() != E_OK) || (Ecu_StartCommunication() != E_OK)) {
        return E_NOT_OK;
    }
    SchM_StartTiming();
    return Ecu_SchMTimingActive() ? E_OK : E_NOT_OK;
}
"#,
    );
    config.push_str(
        r#"RTE_Ecu_CODE Std_ReturnType Ecu_StackRunCycle(EventMaskType events)
{
    if ((Ecu_TargetIsOwner() == 0) || (Ecu_SchMTimingActive() == FALSE)) {
        return E_NOT_OK;
    }
    Ecu_HostBusSM_PublishPendingMode();
"#,
    );
    let mut active_mask = None;
    for entity in &description.schedule.entities {
        let mask = description.event_mask(&entity.os_event)?;
        if active_mask != Some(mask) {
            if active_mask.is_some() {
                config.push_str("    }\n");
            }
            config.push_str(&format!("    if ((events & {mask}u) != 0u) {{\n"));
            active_mask = Some(mask);
        }
        config.push_str(&format!("        {}();\n", entity.symbol));
        if !entity.application && entity.symbol == com.transmit_main.symbol {
            // Flush remains unconditional and before the next scheduled entity.
            config.push_str(
                r#"    }
    if (Can_HostFlush() != ECU_OK) {
        return E_NOT_OK;
    }
"#,
            );
            active_mask = None;
        }
    }
    if active_mask.is_some() {
        config.push_str("    }\n");
    }
    config.push_str(
        r#"    return (Can_HostFlush() == ECU_OK) ? E_OK : E_NOT_OK;
}
RTE_Ecu_CODE void Ecu_StackRetire(uint8 reached)
{
"#,
    );
    // Det (2) and the routing tables (5) have no deinitialization service.
    let mut retired = vec![(8, "(void)Rte_Stop();\n".to_owned())];
    if transport.is_some() {
        retired.push((7, "CanTp_Shutdown();\n".to_owned()));
    }
    retired.push((
        6,
        r#"BswM_Deinit();
        Com_DeInit();
"#
        .to_owned(),
    ));
    retired.push((
        4,
        r#"Ecu_HostBusSM_DeInit();
        CanIf_DeInit();
"#
        .to_owned(),
    ));
    retired.push((
        3,
        r#"Can_MainFunction_BusOff();
        for (uint16 i = 0u; i < CAN_CONTROLLER_CAPACITY; ++i) {
            const Can_ControllerConfigType *controller = &Ecu_Policy.can_config->controllers[i];
            (void)Can_SetControllerMode(controller->controller, CAN_CS_STOPPED);
        }
        Can_MainFunction_Mode();
        Can_DeInit();
"#
        .to_owned(),
    ));
    retired.push((1, "SchM_Deinit();\n".to_owned()));
    for (number, body) in retired {
        config.push_str(&format!("    if (reached >= {number}u) {{\n"));
        if testing {
            config.push_str(&format!("        Ecu_TargetTestRetire({number}u);\n"));
        }
        config.push_str(&format!("        {body}    }}\n"));
    }
    config.push_str("}\n");
    Ok(config)
}

fn append_stack_lifecycle(
    description: &super::PlanDescription,
    com: &super::com::ComRuntimeContract,
    config: &mut String,
) -> Result<(), Vec<PlanDiagnostic>> {
    for testing in [true, false] {
        config.push_str(if testing {
            "#if defined(ECU_TARGET_TESTS) && (ECU_TARGET_TESTS == STD_ON)\n"
        } else {
            "#else\n"
        });
        config.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", true));
        config.push_str(&render_stack_lifecycle_variant(description, com, testing)?);
        config.push_str(&c_layout::section("RTE_Ecu", "Rte", "CODE", false));
    }
    config.push_str("#endif\n");
    Ok(())
}

fn emit_host_frame_policy(
    description: &super::PlanDescription,
    composition: &super::composition::CompositionContract,
    communication: &super::can_runtime::CommunicationRuntimeContract,
    outputs: &mut super::outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let channel_name = |physical: &str| {
        communication
            .channels
            .iter()
            .find(|channel| channel.physical_channel == physical)
            .map(|channel| name("Can", "CanController", &channel.controller))
            .ok_or_else(|| PlanDiagnostic::plan_premise(physical))
    };
    let mut frame_policies = Vec::new();
    for signal in super::signals::pdus(&description.signals) {
        let endpoint = composition
            .network_endpoints
            .iter()
            .find(|endpoint| endpoint.transport.can_if_pdu == signal.can_if_pdu)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&signal.can_if_pdu))?;
        let channel = channel_name(&endpoint.channel)?;
        frame_policies.push(row(&format!(
            "{}u, {channel}, {}u, {}, {}, FALSE",
            signal.encoded_id(),
            signal.dlc,
            if signal.receive { "TRUE" } else { "FALSE" },
            if signal.accepts_fd { "TRUE" } else { "FALSE" },
        )));
    }
    let mut frame_tx = std::collections::BTreeSet::new();
    for tp in description
        .diagnostic_transport
        .iter()
        .flat_map(|tp| tp.connections())
    {
        let channel = channel_name(&tp.physical_channel)?;
        frame_policies.push(row(&format!(
            "{}u, {channel}, {}u, TRUE, {}, {}",
            tp.encoded_request_id(),
            if tp.request_fd {
                tp.rx_max_dl
            } else {
                tp.rx_min_dl
            },
            if tp.request_accepts_fd {
                "TRUE"
            } else {
                "FALSE"
            },
            if tp.request_fd { "TRUE" } else { "FALSE" },
        )));
        if frame_tx.insert(&tp.can_if_tx_pdu) {
            frame_policies.push(row(&format!(
                "{}u, {channel}, {}u, FALSE, FALSE, FALSE",
                tp.encoded_response_id(),
                tp.tx_dl
            )));
        }
    }
    let host_policy = format!(
        r#"/** @file Generated route policy private to the host batch target. */
#ifndef ECU_HOST_FRAME_POLICY_H
#define ECU_HOST_FRAME_POLICY_H

{start}{policy} /**< Configured frame identities for host admission. */
{stop}#endif
"#,
        start = c_layout::section("RTE_Ecu", "Rte", "CONFIG_DATA_PREBUILD_UNSPECIFIED", true),
        policy = c_layout::initializer(
            "static const Ecu_HostFramePolicyType frame_policies[]",
            "RTE_Ecu_CONFIG_DATA_PREBUILD_UNSPECIFIED",
            &frame_policies,
        ),
        stop = c_layout::section("RTE_Ecu", "Rte", "CONFIG_DATA_PREBUILD_UNSPECIFIED", false),
    );
    outputs.emit(
        ECU,
        "integration/include/Ecu_HostFramePolicy.h",
        host_policy,
    )
}

#[allow(clippy::too_many_arguments)]
fn emit_schm_main_and_package_outputs(
    plan: &ValidatedIntegrationPlan,
    target: BuildTarget,
    description: &super::PlanDescription,
    composition: &super::composition::CompositionContract,
    communication: &super::can_runtime::CommunicationRuntimeContract,
    authentication_group: &str,
    mut config: String,
    outputs: &mut super::outputs::EcuOutputs,
) -> Result<String, Vec<PlanDiagnostic>> {
    if description.diagnostic_transport.is_some() {
        let function = c_layout::short_function(
            "static RTE_Dcm_CODE void Ecu_DcmAuthenticationMode(uint8 state)",
            &format!("(void)SchM_Switch_Dcm_{authentication_group}(state);"),
        );
        config.push_str(&format!(
            r#"{start_code}{function}
{stop_code}"#,
            start_code = c_layout::section("RTE_Dcm", "Rte", "CODE", true),
            stop_code = c_layout::section("RTE_Dcm", "Rte", "CODE", false)
        ));
    }
    config.push_str(&c_layout::release_check(
        "Ecu_RuntimeConfig.c",
        "Rte_MemMap.h",
        "MEMMAP",
    ));
    outputs.emit(ECU, "src/Ecu_RuntimeConfig.c", config)?;
    let mode_scope = super::memmap::dcm_scope(composition);
    let path = "src/SchM_Main.c";
    let lifecycle = super::outputs::render(
        outputs.template(ECU, path)?,
        path,
        &[
            super::outputs::Edit::Every("@PARTITION@", &communication.partition.id.to_string()),
            super::outputs::Edit::Once(
                "@MODES@",
                &super::mode_binding::storage(composition, mode_scope, authentication_group),
            ),
            super::outputs::Edit::Once(
                "@MODE_INCLUDES@",
                &composition
                    .mode_machines
                    .iter()
                    .map(|machine| &machine.module)
                    .filter(|module| module.as_str() != "Dcm")
                    .collect::<std::collections::BTreeSet<_>>()
                    .into_iter()
                    .map(|module| format!("#include \"SchM_{module}.h\"\n"))
                    .collect::<String>(),
            ),
            super::outputs::Edit::Once(
                "@INIT_MODES@",
                &composition
                    .mode_machines
                    .iter()
                    .map(|machine| {
                        format!(
                            "    (void){}({}u);\n",
                            machine.switch_symbol, machine.initial
                        )
                    })
                    .collect::<String>(),
            ),
        ],
    )?;
    outputs.emit_rendered(ECU, path, lifecycle)?;
    outputs.emit_verbatim(ECU)?;
    // Only assets delivered byte-for-byte are original sources; templates an
    // emitter extended are generated outputs.
    let original_sources = outputs.original_assets();
    outputs.emit(
        ECU,
        super::outputs::INTEGRATION_PATH,
        format!(
            "{:#}\n",
            serde_json::json!({
                "format": "autosar-ecu-integration-v3",
                "plan": description,
                "target": target.spec().id,
                "owner": "single source-derived AUTOSTART extended task",
                "originalBswSources": original_sources
            })
        ),
    )?;
    let verification = super::handoff::verification_files(plan).map_err(|_| failure())?;
    let readme = format!(
        r#"# ECU integration source project

Target: `{}`. Caller application sources are sealed under `app/`; the source-derived component, communication and OS contracts are in `meta/integration.json`. Original MIT notices of the fixed FreeRTOS kernel remain in `kernel/LICENSE.md`; Autsaro runtime, tool and template code is licensed under Apache-2.0 (see LICENSE and NOTICE). User-provided configurations and application code retain their own licensing.

## Independent native build

{}
`CMakeLists.txt` is the single standard build and test entry point. It compiles `bsw/`, `os/`, `kernel/`, `integration/`, `generated/`, and `app/` in parallel via an `OBJECT` library (`autsaro_ecu`), exports `compile_commands.json`, builds `ecu_host_batch` and `ecu_probe`, and registers `ecu_probe` under CTest (`ctest --test-dir <build> --output-on-failure`).

COM lower refusals preserve Trigger returns, other PDUs and the next periodic execution without retries. Both native entries publish `COM_TX_REJECT pdu=<decimal> result=<decimal>` on stderr and terminate with `COM_TX_REJECT_END count=<delivered>`.

## Layout

The [module manuals](generated/descriptions/MODULES.md) describe delivered BSW interfaces, exclusive areas, scheduling, selected configuration and integration limits. The selected implementation description is [Host_Implementation.arxml](generated/descriptions/Host_Implementation.arxml); input BSW descriptions remain source provenance.

`bsw/` holds the static BSW, `integration/` the host adapters and both mains, `os/` and `kernel/` the OS adaptation and patched FreeRTOS kernel. `generated/` holds every configuration-derived file and is rewritten on each generation; `generated/templates/` holds component entry-point skeletons that are not compiled. `app/<component>/` is user-owned and preserved when regenerating into this directory; `inputs/` holds the configuration snapshot and `meta/` holds package metadata.
{}"#,
        target.spec().id,
        crate::generator::delivery::native_build_prerequisites(target),
        if super::handoff::reference_shape(plan).is_some() {
            r#"
## Reference behaviour verification

This configuration has one 32-bit CAN receive signal, one 32-bit CAN transmit signal and an application DID, so `meta/verification-inputs.json` records their configured endpoints. Run `ctest --test-dir <build> --output-on-failure` or drive `ecu_host_batch` with `PROTOCOL HostBatchV2` scripts.
"#
        } else if verification.is_empty() {
            ""
        } else {
            r#"
## Configured CAN endpoints

`meta/verification-inputs.json` records each configured endpoint's channel, CAN ID, frame format and length. Use those values in HostBatchV2 scripts with expectations from the application under test. Each channel number maps to its full physical channel path in the same file.
"#
        }
    );
    outputs.emit_all("handoff-verification", verification)?;
    let artifacts = super::artifacts::files(description, &outputs.contents())?;
    outputs.emit_all("artifacts", artifacts)?;
    // Not compiled: the create-only live seed, to compare entry points after a configuration change.
    outputs.emit_all(
        "templates",
        plan.application_seed_files()?
            .into_iter()
            .map(|(path, bytes)| {
                let name = path.trim_start_matches("application/");
                (format!("generated/templates/{name}"), bytes)
            }),
    )?;
    Ok(readme)
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_zero_period_is_a_located_plan_premise() {
        assert_eq!(super::periods(1500, 10, "/Os/Counter").unwrap(), 150);
        let zero = super::periods(1500, 0, "/Os/Counter").unwrap_err();
        assert_eq!(zero[0].code, "PLAN_PREMISE");
        assert_eq!(zero[0].object.as_deref(), Some("/Os/Counter"));
    }
}
