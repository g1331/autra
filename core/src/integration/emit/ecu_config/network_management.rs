//! Emit the CAN state manager and direct NM route configuration.
use super::super::{PlanDescription, PlanDiagnostic, c_layout, outputs, symbolic_names::name};
use super::communication::{RoutingTables, can_if_route};
use super::configuration_data::{RuntimeConfigSource, config_data, row, values};
use crate::integration::ModeRuntimeContract;
use outputs::ECU;

fn config_header(
    module: &str,
    defines: &[(&str, String)],
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let upper = module.to_ascii_uppercase();
    let path = format!("include/{module}_Cfg.h");
    let mapping = format!("RTE_{module}");
    let mut body = format!(
        "{}#include \"{module}.h\"\n{}",
        c_layout::banner("Includes"),
        c_layout::banner("Version Checks"),
    );
    body.push_str(&c_layout::release_check(
        &format!("{module}_Cfg.h"),
        &format!("{module}.h"),
        &upper,
    ));
    if !defines.is_empty() {
        body.push_str(&c_layout::banner("Public Macros"));
        body.push_str(&c_layout::commented_defines(
            defines,
            if module == "CanSM" {
                "ECUC CanSMGeneral and CanSMConfiguration selections."
            } else if module == "Nm" {
                "ECUC_Nm_00203: NmDevErrorDetect."
            } else {
                "Selected runtime configuration."
            },
        ));
    }
    body.push_str(&c_layout::banner("Public Data"));
    body.push_str(&c_layout::section(
        &mapping,
        "Rte",
        "CONFIG_DATA_PREBUILD_UNSPECIFIED",
        true,
    ));
    body.push_str(&format!(
        "/** Selected immutable module configuration. */\nextern const RTE_{module}_CONFIG_DATA_PREBUILD_UNSPECIFIED {module}_ConfigType {module}_Config;\n",
    ));
    body.push_str(&c_layout::section(
        &mapping,
        "Rte",
        "CONFIG_DATA_PREBUILD_UNSPECIFIED",
        false,
    ));
    let content = format!(
        "/** @file Generated {module} configuration. */\n{}",
        c_layout::header(&format!("{upper}_CFG_H"), &body)
    );
    outputs.emit(ECU, path, content)
}

fn sch_m(module: &str, outputs: &mut outputs::EcuOutputs) -> Result<(), Vec<PlanDiagnostic>> {
    let upper = module.to_ascii_uppercase();
    let path = format!("include/SchM_{module}.h");
    let header = format!("SchM_{module}.h");
    let mut content = format!(
        "{}#include \"Rte_Version.h\"\n#include \"{module}_Version.h\"\n#include \"MemMap_Version.h\"\n{}{}{}",
        c_layout::banner("Includes"),
        c_layout::banner("Version Checks"),
        c_layout::release_check(&header, "Rte_MemMap.h", "MEMMAP"),
        c_layout::banner("Public Functions & Callbacks"),
    );
    content.push_str(&c_layout::section(&upper, module, "CODE", true));
    content.push_str(&format!(
        r#"/** Advance the configured {module} channel state machines.
 * @par Return
 * None.
 * Preconditions: {module} initialized.
 * Context: scheduled owner task, outside exclusive areas.
 * Reentrancy: non-reentrant.
 * Ownership: None.
 */
{upper}_CODE void {module}_MainFunction(void);
"#
    ));
    content.push_str(&c_layout::section(&upper, module, "CODE", false));
    content.push_str(&c_layout::section("RTE_Rte", "Rte", "CODE", true));
    for (boundary, action) in [("Enter", "Acquire"), ("Exit", "Release")] {
        if boundary == "Exit" {
            content.push('\n');
        }
        content.push_str(&format!(
            r#"/** {action} the {module} exclusive area.
 * @par Return
 * None.
 * Preconditions: caller obeys the paired exclusive area contract.
 * Context: task or callback.
 * Reentrancy: distinct callers serialize.
 * Ownership: caller pairs Enter and Exit.
 */
RTE_Rte_CODE void SchM_{boundary}_{module}_{upper}_STATE(void);
"#
        ));
    }
    content.push_str(&c_layout::section("RTE_Rte", "Rte", "CODE", false));
    outputs.emit(
        ECU,
        path,
        format!(
            "/** @file Generated {module} exclusive area and periodic entry point. */\n{}",
            c_layout::header(&format!("SCHM_{upper}_H"), &content)
        ),
    )
}

fn channel(path: &str) -> String {
    name("ComM", "ComMChannel", path)
}

fn emit_can_sm(
    mode: &ModeRuntimeContract,
    config: &mut RuntimeConfigSource,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let networks = &mode.network.can_sm;
    let general = &networks[0];
    let switch = |enabled: bool| {
        if enabled {
            "STD_ON".to_owned()
        } else {
            "STD_OFF".to_owned()
        }
    };
    let mut controllers = Vec::new();
    let rows = networks
        .iter()
        .map(|network| {
            let first = controllers.len();
            controllers.extend(
                network
                    .controllers
                    .iter()
                    .map(|path| c_layout::Item::Value(name("CanIf", "CanIfCtrlCfg", path))),
            );
            row(&format!(
                "{}, {}u, {}u, {}u, {}u, {}u, {}u, {}u, {}, {}u, {}, {}",
                channel(&network.network),
                first,
                network.controllers.len(),
                network.threshold,
                network.l1,
                network.l2,
                network.tx_ensured,
                network.dem.unwrap_or(0),
                if network.dem.is_some() || network.timeout.is_some() {
                    "&Dem_SetEventStatus"
                } else {
                    "NULL_PTR"
                },
                network.timeout.unwrap_or(0),
                if network.polling { "TRUE" } else { "FALSE" },
                network
                    .delay
                    .as_ref()
                    .map_or_else(|| "NULL_PTR".to_owned(), |(f, _)| format!("&{f}"))
            ))
        })
        .collect::<Vec<_>>();
    config_header(
        "CanSM",
        &[
            ("CANSM_NETWORK_CAPACITY", format!("{}u", rows.len())),
            (
                "CANSM_CONTROLLER_CAPACITY",
                format!("{}u", controllers.len()),
            ),
            ("CANSM_DEV_ERROR_DETECT", switch(general.dev)),
            ("CANSM_VERSION_INFO_API", switch(false)),
            ("CANSM_SET_BAUDRATE_API", switch(general.baud)),
            ("CANSM_TX_OFFLINE_ACTIVE_SUPPORT", switch(general.passive)),
            ("CANSM_PNC_SUPPORT", switch(false)),
        ],
        outputs,
    )?;
    sch_m("CanSM", outputs)?;
    let mut source = format!(
        "/** @file Selected CanSM network and recovery timing tables. */\n#define RTE_CORE\n{}",
        c_layout::banner("Includes")
            + "#include \"CanSM_Cfg.h\"\n#include \"CanIf_Cfg.h\"\n#include \"ComM_Cfg.h\"\n",
    );
    let delay = networks.iter().find_map(|n| n.delay.as_ref());
    if let Some((function, header)) = delay {
        let body = format!(
            r#"{}#include "CanSM.h"
#include "MemMap_Version.h"
{}{}{}{}{}/**
 * Supply the additional delay for one bus-off recovery.
 * @param[in] network Configured ComM handle.
 * @param[out] delayCyclesPtr Additional main cycles.
 * @par Return
 * None.
 * Preconditions: CanSM initialized.
 * Context: Main function outside exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: No pointer retained.
 */
RTE_CanSM_CALLOUT_CODE void {function}(NetworkHandleType network, uint8 *delayCyclesPtr);
{}"#,
            c_layout::banner("Includes"),
            c_layout::banner("Version Checks"),
            c_layout::release_check("CanSM_Externals.h", "CanSM.h", "CANSM"),
            c_layout::release_check("CanSM_Externals.h", "Rte_MemMap.h", "MEMMAP"),
            c_layout::banner("Public Functions & Callbacks"),
            c_layout::section("RTE_CanSM", "Rte", "CALLOUT_CODE", true),
            c_layout::section("RTE_CanSM", "Rte", "CALLOUT_CODE", false)
        );
        outputs.emit(
            ECU,
            "include/CanSM_Externals.h",
            format!(
                "/** @file Configured CanSM delay callout. */\n{}",
                c_layout::header("CANSM_EXTERNALS_H", &body)
            ),
        )?;
        source.push_str("#include \"CanSM_Externals.h\"\n");
        if header != "CanSM_Externals.h" {
            source.push_str(&format!("#include \"{header}\"\n"));
        }
    }
    let dem = networks
        .iter()
        .any(|n| n.dem.is_some() || n.timeout.is_some());
    if dem {
        source.push_str("#include \"Dem.h\"\n");
    }
    source.push_str(&c_layout::banner("Version Checks"));
    for (header, prefix) in [
        ("CanSM_Cfg.h", "CANSM"),
        ("CanIf_Cfg.h", "CANIF"),
        ("ComM_Cfg.h", "COMM"),
    ]
    .into_iter()
    .chain(dem.then_some(("Dem.h", "DEM")))
    .chain(delay.is_some().then_some(("CanSM_Externals.h", "CANSM")))
    {
        source.push_str(&c_layout::release_check("CanSM_PBcfg.c", header, prefix));
    }
    source.push_str(&c_layout::banner("Private Data"));
    config_data(
        &mut source,
        "CanSM",
        "static const uint8 cansm_controllers[]",
        &controllers,
    );
    config_data(
        &mut source,
        "CanSM",
        "static const CanSM_NetworkType cansm_networks[]",
        &rows,
    );
    source.push_str(&c_layout::banner("Public Data"));
    config_data(
        &mut source,
        "CanSM",
        "const CanSM_ConfigType CanSM_Config",
        &values(&format!(
            "cansm_networks, {}u, cansm_controllers, {}u, {}u",
            rows.len(),
            general.retry_ticks,
            general.retry_max
        )),
    );
    outputs.emit(ECU, "src/CanSM_PBcfg.c", source)?;
    config.includes.push_str("#include \"CanSM_Cfg.h\"\n");
    config
        .scheduler_includes
        .push_str("#include \"SchM_CanSM.h\"\n");
    Ok(())
}

fn append_route(
    description: &PlanDescription,
    routing: &mut RoutingTables,
    pdu: &str,
    id: u32,
    length: u8,
    receive: bool,
) -> Result<String, Vec<PlanDiagnostic>> {
    let handle = name(
        "CanIf",
        if receive {
            "CanIfRxPduCfg"
        } else {
            "CanIfTxPduCfg"
        },
        pdu,
    );
    let (controller, hoh) = can_if_route(description, pdu, receive)?;
    if receive {
        routing.receive.push(row(&format!(
            "{id}u, {handle}, {length}u, FALSE, {controller}, {hoh}, 0u, 0u, CANIF_UL_CANNM"
        )));
    } else {
        routing.transmit.push(row(&format!(
            "{id}u, {handle}, {length}u, {controller}, {hoh}, 0u, 0u"
        )));
    }
    Ok(handle)
}

fn emit_nm(
    description: &PlanDescription,
    mode: &ModeRuntimeContract,
    routing: &mut RoutingTables,
    config: &mut RuntimeConfigSource,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let mut receive = Vec::new();
    let mut channels = Vec::new();
    let mut dispatch = Vec::new();
    let partition = description.ecu_communication()?.partition.id;
    let passive = if mode.network.passive {
        "TRUE"
    } else {
        "FALSE"
    };
    for nm in &mode.network.can_nm {
        let network = channel(&nm.channel);
        for rx in &nm.receive {
            let handle = append_route(
                description,
                routing,
                &rx.can_if_pdu,
                rx.can_id,
                rx.length,
                true,
            )?;
            receive.push(row(&format!("{handle}, {network}")));
        }
        let transmit = match &nm.transmit {
            Some(pdu) => append_route(
                description,
                routing,
                &pdu.can_if_pdu,
                pdu.can_id,
                pdu.length,
                false,
            )?,
            None => "0u".into(),
        };
        channels.push(row(&format!(
            "{network}, {transmit}, {}u, {}u, {}u, {}, {}, {}, {}u, {}u, {}u, {}u, {}u",
            nm.confirmation,
            nm.length,
            nm.node_id,
            nm.nid,
            nm.cbv,
            if nm.node_detection { "TRUE" } else { "FALSE" },
            nm.cycle,
            nm.offset,
            nm.repeat,
            nm.timeout,
            nm.wait_sleep,
        )));
        dispatch.push(row(&format!(
            "{network}, NM_BUSNM_CANNM, {partition}u, {passive}"
        )));
    }
    let count = channels.len();
    config_header(
        "CanNm",
        &[("CANNM_CHANNEL_CAPACITY", format!("{count}u"))],
        outputs,
    )?;
    let detect = if mode.network.dev_error_detect {
        "STD_ON"
    } else {
        "STD_OFF"
    };
    config_header("Nm", &[("NM_DEV_ERROR_DETECT", detect.into())], outputs)?;
    sch_m("CanNm", outputs)?;
    let mut source = format!(
        "/** @file Selected CanNm channel and PDU tables. */\n{}",
        c_layout::banner("Includes")
            + "#include \"CanNm_Cfg.h\"\n#include \"CanIf_Cfg.h\"\n#include \"ComM_Cfg.h\"\n",
    );
    source.push_str(&c_layout::banner("Private Data"));
    config_data(
        &mut source,
        "CanNm",
        "static const CanNm_ChannelConfigType cannm_channels[]",
        &channels,
    );
    config_data(
        &mut source,
        "CanNm",
        "static const CanNm_RxPduType cannm_receive[]",
        &receive,
    );
    source.push_str(&c_layout::banner("Public Data"));
    config_data(
        &mut source,
        "CanNm",
        "const CanNm_ConfigType CanNm_Config",
        &values(&format!(
            "cannm_channels, {count}u, cannm_receive, {}u, {passive}",
            receive.len()
        )),
    );
    outputs.emit(ECU, "src/CanNm_PBcfg.c", source)?;
    let mut source = format!(
        "/** @file Selected Nm channel bindings. */\n{}",
        c_layout::banner("Includes") + "#include \"Nm_Cfg.h\"\n#include \"ComM_Cfg.h\"\n",
    );
    source.push_str(&c_layout::banner("Private Data"));
    config_data(
        &mut source,
        "Nm",
        "static const Nm_ChannelConfigType nm_channels[]",
        &dispatch,
    );
    source.push_str(&c_layout::banner("Public Data"));
    config_data(
        &mut source,
        "Nm",
        "const Nm_ConfigType Nm_Config",
        &values(&format!("nm_channels, {count}u, {partition}u, NULL_PTR")),
    );
    outputs.emit(ECU, "src/Nm_PBcfg.c", source)?;
    config
        .includes
        .push_str("#include \"CanNm_Cfg.h\"\n#include \"Nm_Cfg.h\"\n");
    config
        .scheduler_includes
        .push_str("#include \"SchM_CanNm.h\"\n");
    Ok(())
}

pub(super) fn emit(
    description: &PlanDescription,
    mode: &ModeRuntimeContract,
    routing: &mut RoutingTables,
    config: &mut RuntimeConfigSource,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    if !mode.network.can_sm.is_empty() {
        emit_can_sm(mode, config, outputs)?;
    }
    if !mode.network.can_nm.is_empty() {
        emit_nm(description, mode, routing, config, outputs)?;
    }
    if description
        .schedule
        .entities
        .iter()
        .any(|entity| entity.symbol == "BswM_MainFunction")
    {
        config
            .scheduler_includes
            .push_str("#include \"SchM_BswM.h\"\n");
    }
    Ok(())
}
