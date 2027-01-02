//! Emit the CAN state manager and LSduR NM route configuration.
use super::super::{PlanDescription, PlanDiagnostic, c_layout, outputs, symbolic_names::name};
use super::communication::{RoutingTables, can_if_route};
use super::configuration_data::{RuntimeConfigSource, config_data, row, values};
use crate::integration::ModeRuntimeContract;
use crate::integration::inspect::cdd::Filter;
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
                "ECUC CanSM selection."
            } else if module == "Nm" {
                "ECUC_Nm_00203: NmDevErrorDetect."
            } else if module == "OsekNm" {
                "ECUC OsekNm selection."
            } else {
                "ECUC CanNm selection."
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
        "/** Selected immutable module configuration. */\nextern const RTE_{module}_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED {module}_ConfigType {module}_Config;\n",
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
{upper}_SEC_CODE void {module}_MainFunction(void);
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
RTE_Rte_SEC_CODE void SchM_{boundary}_{module}_{upper}_STATE(void);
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
    let mut transceivers = Vec::new();
    let rows = networks
        .iter()
        .map(|network| {
            let trcv = network.transceiver.as_ref().map_or_else(
                || "NULL_PTR".to_owned(),
                |path| {
                    let index = transceivers.len();
                    transceivers.push(row(&format!(
                        "{}, &CanIf_SetTrcvMode",
                        name("CanIf", "CanIfTrcvCfg", path)
                    )));
                    format!("&cansm_transceivers[{index}u]")
                },
            );
            let first = controllers.len();
            controllers.extend(
                network
                    .controllers
                    .iter()
                    .map(|path| c_layout::Item::Value(name("CanIf", "CanIfCtrlCfg", path))),
            );
            row(&format!(
                "{}, {}u, {}u, {}u, {}u, {}u, {}u, {}u, {}, {}u, {}, {}, {trcv}",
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
            (
                "CANSM_PNC_SUPPORT",
                switch(
                    mode.network
                        .can_nm
                        .iter()
                        .any(|ch| ch.options.pn_length != 0),
                ),
            ),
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
RTE_CanSM_SEC_CALLOUT_CODE void {function}(NetworkHandleType network, uint8 *delayCyclesPtr);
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
    if !transceivers.is_empty() {
        config_data(
            &mut source,
            "CanSM",
            "static const CanSM_TransceiverType cansm_transceivers[]",
            &transceivers,
        );
    }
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

pub(super) fn append_route(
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
            "0x{id:X}u, {handle}, {length}u, FALSE, {controller}, {hoh}, 0u, 0u, CANIF_UL_LSDUR"
        )));
    } else {
        routing.transmit.push(row(&format!(
            "0x{id:X}u, {handle}, {length}u, {controller}, {hoh}, 0u, 0u"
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
    let mut dispatch = Vec::new();
    let partition = description.ecu_communication()?.partition.id;
    let switch = |enabled: bool| {
        if enabled {
            "STD_ON".to_owned()
        } else {
            "STD_OFF".to_owned()
        }
    };
    if !mode.network.can_nm.is_empty() {
        let mut receive = Vec::new();
        let mut channels = Vec::new();
        let passive = if mode.network.passive {
            "TRUE"
        } else {
            "FALSE"
        };
        for nm in &mode.network.can_nm {
            let network = channel(&nm.channel);
            for (rx, upper) in nm.receive.iter().zip(&nm.rx_ids) {
                let handle = append_route(
                    description,
                    routing,
                    &rx.can_if_pdu,
                    rx.can_id,
                    rx.length,
                    true,
                )?;
                routing
                    .ls_rx
                    .push(row(&format!("{handle}, {upper}u, &CanNm_RxIndication")));
                receive.push(row(&format!("{upper}u, {network}")));
            }
            let transmit = match &nm.transmit {
                Some(pdu) => {
                    let lower = append_route(
                        description,
                        routing,
                        &pdu.can_if_pdu,
                        pdu.can_id,
                        pdu.length,
                        false,
                    )?;
                    routing.ls_tx.push(row(&format!(
                        "LSDUR_UP_CANNM, {}u, {lower}, {}, &CanNm_TriggerTransmit",
                        nm.confirmation,
                        if nm.options.confirm {
                            "NULL_PTR"
                        } else {
                            "&CanNm_TxConfirmation"
                        }
                    )));
                    format!("{}u", nm.confirmation)
                }
                None => "0u".into(),
            };
            let o = &nm.options;
            let boolean = |value| if value { "TRUE" } else { "FALSE" };
            let options = format!(
                "{}u, {}u, {}u, {}u, {}u, {}, {}, {}, {}u, {}, {}, {}u, {}u, {}, {}u, {}u, {}, {}, {}u, {}, {}u",
                o.user_offset,
                o.user_length,
                o.immediate,
                o.fast_cycle,
                o.reduced,
                boolean(o.restart),
                boolean(o.active),
                boolean(o.confirm),
                o.remote,
                boolean(o.coordinator),
                boolean(o.synchronize),
                o.wake_byte,
                o.wake_mask,
                boolean(o.filter),
                o.wake_node,
                o.pn_length,
                boolean(o.keep_awake),
                boolean(o.multiple),
                o.message_timeout,
                boolean(o.user.is_some()),
                o.user.as_ref().map_or(0, |(_, id)| *id)
            );
            channels.push(row(&format!(
                "{network}, {transmit}, {}u, {}u, {}u, {}, {}, {}, {}u, {}u, {}u, {}u, {}u, {options}",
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
                "{network}, NM_BUSNM_CANNM, {partition}u, {passive}, {}u, {}u",
                o.mask, o.reset
            )));
        }
        let count = channels.len();
        let first = &mode.network.can_nm[0].options;
        let api = c_layout::commented_defines(
            &[
                ("CANNM_PASSIVE_MODE_ENABLED", switch(mode.network.passive)),
                ("CANNM_IMMEDIATE_TXCONF_ENABLED", switch(first.confirm)),
                ("CANNM_USER_DATA_ENABLED", switch(first.user_enabled)),
                ("CANNM_COM_USER_DATA_SUPPORT", switch(first.user.is_some())),
                (
                    "CANNM_GLOBAL_PN_SUPPORT",
                    switch(
                        mode.network
                            .can_nm
                            .iter()
                            .any(|ch| ch.options.pn_length != 0),
                    ),
                ),
                (
                    "CANNM_BUS_SYNCHRONIZATION_ENABLED",
                    switch(first.synchronize),
                ),
                ("CANNM_COORDINATOR_SYNC_SUPPORT", switch(first.coordinator)),
                ("CANNM_REMOTE_SLEEP_IND_ENABLED", switch(first.remote != 0)),
            ],
            "ECUC CanNmGlobalConfig API selection.",
        );
        let body = format!(
            "{}#include \"Std_Types.h\"\n{}{}{}{}",
            c_layout::banner("Includes"),
            c_layout::banner("Version Checks"),
            c_layout::external_mcal_release_check("CanNm_Api_Cfg.h", "Std_Types.h", "STD_TYPES"),
            c_layout::banner("Public Macros"),
            api
        );
        outputs.emit(
            ECU,
            "include/CanNm_Api_Cfg.h",
            format!(
                "/** @file Generated CanNm service selection. */\n{}",
                c_layout::header("CANNM_API_CFG_H", &body)
            ),
        )?;
        config_header(
            "CanNm",
            &[
                ("CANNM_CHANNEL_CAPACITY", format!("{count}u")),
                (
                    "CANNM_DEV_ERROR_DETECT",
                    if mode.network.can_nm[0].options.dev {
                        "STD_ON"
                    } else {
                        "STD_OFF"
                    }
                    .into(),
                ),
                ("CANNM_VERSION_INFO_API", "STD_OFF".into()),
            ],
            outputs,
        )?;
        sch_m("CanNm", outputs)?;
        let mut source = format!(
            "/** @file Selected CanNm channel and PDU tables. */\n#define RTE_CORE\n{}",
            c_layout::banner("Includes")
                + "#include \"CanNm_Cfg.h\"\n#include \"CanIf_Cfg.h\"\n#include \"ComM_Cfg.h\"\n",
        );
        source.push_str(&c_layout::banner("Version Checks"));
        for (header, prefix) in [
            ("CanNm_Cfg.h", "CANNM"),
            ("CanIf_Cfg.h", "CANIF"),
            ("ComM_Cfg.h", "COMM"),
        ] {
            source.push_str(&c_layout::release_check("CanNm_PBcfg.c", header, prefix));
        }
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
        config.includes.push_str("#include \"CanNm_Cfg.h\"\n");
        config
            .scheduler_includes
            .push_str("#include \"SchM_CanNm.h\"\n");
    }
    if !mode.network.osek_nm.is_empty() {
        let mut receive = Vec::new();
        let mut channels = Vec::new();
        let passive = if mode.network.osek_passive {
            "TRUE"
        } else {
            "FALSE"
        };
        for nm in &mode.network.osek_nm {
            let network = channel(&nm.channel);
            // Frame length 0u enables CanIf's explicit filter + CAN_ID_32 metadata synthesis.
            let rx_handle = append_route(
                description,
                routing,
                &nm.receive.can_if_pdu,
                nm.receive.can_id,
                0,
                true,
            )?;
            let (kind, limit) = match nm.filter {
                Filter::Exact => ("CANIF_RX_EXACT", 0),
                Filter::Range(limit) => ("CANIF_RX_RANGE", limit),
                Filter::Mask(limit) => ("CANIF_RX_MASK", limit),
            };
            routing
                .rx_filters
                .push(row(&format!("{rx_handle}, {kind}, 0x{limit:X}u")));
            routing.ls_rx.push(row(&format!(
                "{rx_handle}, {}u, &OsekNm_RxIndication",
                nm.rx_id
            )));
            receive.push(row(&format!("{}u, {network}", nm.rx_id)));
            let transmit = match &nm.transmit {
                Some(pdu) => {
                    let lower = append_route(
                        description,
                        routing,
                        &pdu.can_if_pdu,
                        pdu.can_id,
                        pdu.length,
                        false,
                    )?;
                    routing.ls_tx.push(row(&format!(
                        "LSDUR_UP_OSEKNM, {}u, {lower}, &OsekNm_TxConfirmation, NULL_PTR",
                        nm.confirmation
                    )));
                    format!("{}u", nm.confirmation)
                }
                None => "0u".into(),
            };
            let extended = if nm.extended { "TRUE" } else { "FALSE" };
            channels.push(row(&format!(
                "{network}, {transmit}, {}u, {}u, 0x{:X}u, 0x{:X}u, {}u, {extended}, {}u, {}u, {}u, {}u, {}u, {}u, {}u",
                nm.confirmation,
                nm.node_id,
                nm.base_id,
                nm.id_mask,
                nm.max_node_offset,
                nm.t_typ,
                nm.t_max,
                nm.t_error,
                nm.t_wait_bus_sleep,
                nm.rx_limit,
                nm.tx_limit,
                nm.user_data_init,
            )));
            dispatch.push(row(&format!(
                "{network}, NM_BUSNM_GENERICNM, {partition}u, {passive}, 0u, 0u"
            )));
        }
        let count = channels.len();
        let first = &mode.network.osek_nm[0].options;
        let api = c_layout::commented_defines(
            &[
                (
                    "OSEKNM_PASSIVE_MODE_ENABLED",
                    switch(mode.network.osek_passive),
                ),
                ("OSEKNM_USER_DATA_ENABLED", switch(first.user_enabled)),
                ("OSEKNM_VERSION_INFO_API", "STD_OFF".into()),
            ],
            "ECUC OsekNmGlobalConfig API selection.",
        );
        let body = format!(
            "{}#include \"Std_Types.h\"\n{}{}{}{}",
            c_layout::banner("Includes"),
            c_layout::banner("Version Checks"),
            c_layout::external_mcal_release_check("OsekNm_Api_Cfg.h", "Std_Types.h", "STD_TYPES"),
            c_layout::banner("Public Macros"),
            api
        );
        outputs.emit(
            ECU,
            "include/OsekNm_Api_Cfg.h",
            format!(
                "/** @file Generated OsekNm service selection. */\n{}",
                c_layout::header("OSEKNM_API_CFG_H", &body)
            ),
        )?;
        config_header(
            "OsekNm",
            &[
                ("OSEKNM_CHANNEL_CAPACITY", format!("{count}u")),
                ("OSEKNM_DEV_ERROR_DETECT", switch(first.dev)),
            ],
            outputs,
        )?;
        sch_m("OsekNm", outputs)?;
        let mut source = format!(
            "/** @file Selected OsekNm channel and PDU tables. */\n#define RTE_CORE\n{}",
            c_layout::banner("Includes")
                + "#include \"OsekNm_Cfg.h\"\n#include \"CanIf_Cfg.h\"\n#include \"ComM_Cfg.h\"\n",
        );
        source.push_str(&c_layout::banner("Version Checks"));
        for (header, prefix) in [
            ("OsekNm_Cfg.h", "OSEKNM"),
            ("CanIf_Cfg.h", "CANIF"),
            ("ComM_Cfg.h", "COMM"),
        ] {
            source.push_str(&c_layout::release_check("OsekNm_PBcfg.c", header, prefix));
        }
        source.push_str(&c_layout::banner("Private Data"));
        config_data(
            &mut source,
            "OsekNm",
            "static const OsekNm_ChannelConfigType oseknm_channels[]",
            &channels,
        );
        config_data(
            &mut source,
            "OsekNm",
            "static const OsekNm_RxPduType oseknm_receive[]",
            &receive,
        );
        source.push_str(&c_layout::banner("Public Data"));
        config_data(
            &mut source,
            "OsekNm",
            "const OsekNm_ConfigType OsekNm_Config",
            &values(&format!(
                "oseknm_channels, {count}u, oseknm_receive, {}u, {passive}",
                receive.len()
            )),
        );
        outputs.emit(ECU, "src/OsekNm_PBcfg.c", source)?;
        config.includes.push_str("#include \"OsekNm_Cfg.h\"\n");
        config
            .scheduler_includes
            .push_str("#include \"SchM_OsekNm.h\"\n");
    }
    let selected = mode.network.nm_api();
    let control = description
        .diagnostic_transport
        .as_ref()
        .is_some_and(|tp| tp.uds.control.subnets != 0);
    let mut switches = vec![
        ("NM_COM_CONTROL_ENABLED", switch(control)),
        ("NM_PARTIAL_NETWORK_SUPPORT_ENABLED", switch(selected.pn)),
        ("NM_CAR_WAKE_UP_RX_ENABLED", switch(selected.wake)),
        (
            "NM_CAR_WAKE_UP_CALLOUT_ENABLED",
            switch(mode.network.car_wake_up_callout.is_some()),
        ),
        ("NM_COORDINATOR_SYNC_SUPPORT", switch(selected.coord)),
        ("NM_REMOTE_SLEEP_IND_ENABLED", switch(selected.remote)),
        ("NM_TX_TIMEOUT_EXCEPTION_ENABLED", switch(selected.timeout)),
        ("NM_NODE_DETECTION_ENABLED", switch(selected.repeat)),
        ("NM_NODE_ID_ENABLED", switch(selected.node)),
        ("NM_PDU_DATA_ENABLED", switch(mode.network.has_nm())),
    ];
    if let Some(callout) = &mode.network.car_wake_up_callout {
        switches.push(("NM_CAR_WAKE_UP_CALLOUT", callout.clone()));
        let body = format!(
            r#"{}#include "Nm.h"
#include "MemMap_Version.h"
{}{}{}{}{}/**
 * Handle a filtered CarWakeUp indication.
 * @param[in] nmNetworkHandle Configured ComM handle.
 * @par Return
 * None.
 * Preconditions: Nm initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No pointer retained.
 */
RTE_Nm_SEC_CALLOUT_CODE void {callout}(NetworkHandleType nmNetworkHandle);
{}"#,
            c_layout::banner("Includes"),
            c_layout::banner("Version Checks"),
            c_layout::release_check("Nm_Externals.h", "Nm.h", "NM"),
            c_layout::release_check("Nm_Externals.h", "Rte_MemMap.h", "MEMMAP"),
            c_layout::banner("Public Functions & Callbacks"),
            c_layout::section("RTE_Nm", "Rte", "CALLOUT_CODE", true),
            c_layout::section("RTE_Nm", "Rte", "CALLOUT_CODE", false)
        );
        outputs.emit(
            ECU,
            "include/Nm_Externals.h",
            format!(
                "/** @file Configured Nm CarWakeUp callout. */\n{}",
                c_layout::header("NM_EXTERNALS_H", &body)
            ),
        )?;
    }
    let api = c_layout::commented_defines(
        &switches,
        "Nm service selection for configured BusNm providers.",
    );
    let body = format!(
        "{}#include \"Std_Types.h\"\n{}{}{}{}",
        c_layout::banner("Includes"),
        c_layout::banner("Version Checks"),
        c_layout::external_mcal_release_check("Nm_Api_Cfg.h", "Std_Types.h", "STD_TYPES"),
        c_layout::banner("Public Macros"),
        api
    );
    outputs.emit(
        ECU,
        "include/Nm_Api_Cfg.h",
        format!(
            "/** @file Generated Nm service selection. */\n{}",
            c_layout::header("NM_API_CFG_H", &body)
        ),
    )?;
    let total_count = dispatch.len();
    let detect = if mode.network.dev_error_detect {
        "STD_ON"
    } else {
        "STD_OFF"
    };
    config_header(
        "Nm",
        &[
            ("NM_DEV_ERROR_DETECT", detect.into()),
            ("NM_CHANNEL_CAPACITY", format!("{total_count}u")),
        ],
        outputs,
    )?;
    sch_m("Nm", outputs)?;
    let mut source = format!(
        "/** @file Selected Nm channel bindings. */\n#define RTE_CORE\n{}",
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
        &values(&format!(
            "nm_channels, {total_count}u, {partition}u, NULL_PTR"
        )),
    );
    outputs.emit(ECU, "src/Nm_PBcfg.c", source)?;
    config.includes.push_str("#include \"Nm_Cfg.h\"\n");
    config
        .scheduler_includes
        .push_str("#include \"SchM_Nm.h\"\n");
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
    if mode.network.has_nm() {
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
