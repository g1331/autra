use super::super::symbolic_names::name;
use super::super::{PlanDescription, PlanDiagnostic, c_layout, symbolic_names};
use super::communication::{RoutingTables, can_if_route};
use super::configuration_data::{
    RuntimeConfigSource, config_callbacks, config_data, init_data, periods, row, values,
};
use crate::integration::inspect::diagnostic::FunctionalReception;
use crate::integration::inspect::diagnostic::uds::{Access, UdsContract};

fn append_functional_receive(
    description: &PlanDescription,
    symbolic: &symbolic_names::Names,
    routing: &mut RoutingTables,
    tp_connections: &mut Vec<c_layout::Item>,
    rx: &FunctionalReception,
) -> Result<String, Vec<PlanDiagnostic>> {
    let route = description
        .routes
        .iter()
        .find(|route| route.pdu == rx.rx_sdu)
        .ok_or_else(|| PlanDiagnostic::plan_premise(&rx.rx_sdu))?;
    let can_rx = symbolic.reference("CanIfRxPduRef", &rx.rx_npdu)?;
    let tp_rx = name("CanTp", "CanTpRxNPdu", &rx.rx_npdu_container);
    let tp_rx_sdu = name("CanTp", "CanTpRxNSdu", &rx.rx_transport);
    let dcm_rx = name("Dcm", "DcmDslProtocolRx", &rx.dcm_rx);
    let pd_rx = name("PduR", "PduRSrcPdu", &route.source);
    let ls_rx = name("LSduR", "LSduRPathSourcePdu", &route.source);
    let (controller, hrh) = can_if_route(description, &rx.can_if_pdu, true)?;
    let n_br = periods(
        rx.n_br_ms,
        description.schedule.counter_tick_ms,
        &description.schedule.counter,
    )?;
    routing.receive.push(row(&format!(
        "0x{:X}u, {can_rx}, 8u, FALSE, {controller}, {hrh}, 0u, 0u, CANIF_UL_LSDUR",
        rx.can_id,
    )));
    routing
        .ls_rx
        .push(row(&format!("{ls_rx}, {tp_rx}, &CanTp_RxIndication")));
    routing.tp_routes.push(row(&format!(
        "{pd_rx}, {dcm_rx}, 0u, 0u, &Dcm_StartOfReception, &Dcm_CopyRxData, &Dcm_TpRxIndication, NULL_PTR, NULL_PTR, TRUE"
    )));
    tp_connections.push(row(&format!(
        "{tp_rx_sdu}, 0u, {tp_rx}, 0u, {}u, 0u, 0u, {n_br}u, 0u, 0u, 0u, 0u, 0u, 0u, {pd_rx}, 0u, 0u, 8u, 0u, TRUE, FALSE", rx.max_payload
    )));
    Ok(dcm_rx)
}

pub(super) fn append_diagnostic_transport_config(
    description: &PlanDescription,
    mode: &crate::integration::ModeRuntimeContract,
    symbolic: &symbolic_names::Names,
    routing: &mut RoutingTables,
    source: &mut RuntimeConfigSource,
) -> Result<(), Vec<PlanDiagnostic>> {
    let config = &mut source.private_data;
    let transport = &description.diagnostic_transport;
    let mut tp_connections = Vec::new();
    let mut dcm_connections = Vec::new();
    let mut emitted_tx = std::collections::BTreeSet::new();
    let period = description.schedule.counter_tick_ms;
    let ticks = |value| periods(value, period, &description.schedule.counter);
    for tp in description.transports() {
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
        let pd_rx_source = name("PduR", "PduRSrcPdu", &rx_route.source);
        let pd_tx_source = name("PduR", "PduRSrcPdu", &tx_route.source);
        let pd_tx_destination = name("PduR", "PduRDestPdu", &tx_route.destination);
        let ls_rx_source = name("LSduR", "LSduRPathSourcePdu", &rx_route.source);
        let ls_tx_source = name("LSduR", "LSduRPathSourcePdu", &tx_route.source);
        let (rx_controller, hrh) = can_if_route(description, &tp.can_if_rx_pdu, true)?;
        let (tx_controller, hth) = can_if_route(description, &tp.can_if_tx_pdu, false)?;
        routing.receive.push(row(&format!(
            "0x{:X}u, {can_rx}, {}u, {}, {rx_controller}, {hrh}, 0u, 0u, CANIF_UL_LSDUR",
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
                "0x{:X}u, {can_tx}, {}u, {tx_controller}, {hth}, 0u, 0u",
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
        tp_connections.push(row(&format!(
            "{tp_rx_sdu}, {tp_tx_sdu}, {tp_rx}, {ls_tx_source}, {}u, {}u, {}u, {}u, {}u, {}u, {}u, {period}u, 0u, {}u, {pd_rx_source}, {pd_tx_destination}, {}u, {}u, {}u, FALSE, {}",
            tp.buffer_bytes,
            ticks(tp.n_as_ms)?,
            ticks(tp.n_ar_ms)?,
            ticks(tp.n_br_ms)?,
            ticks(tp.n_bs_ms)?,
            ticks(tp.n_cr_ms)?,
            ticks(tp.n_cs_ms)?,
            tp.padding,
            tp.tx_dl,
            tp.rx_max_dl,
            tp.rx_block_size,
            if tp.cancel_tx {"TRUE"} else {"FALSE"}
        )));
        if let Some(client) = &tp.client {
            let prefix = &client.prefix;
            let pd_rx_destination = name("PduR", "PduRDestPdu", &rx_route.destination);
            routing.pd_tx.push(row(&format!("PDUR_UP_CDD, {pd_tx_source}, PDUR_LO_CANTP, {tp_tx_sdu}, &CanTp_Transmit, NULL_PTR, NULL_PTR")));
            routing.tp_routes.push(row(&format!(
                "{pd_rx_source}, {pd_rx_destination}, {pd_tx_destination}, {pd_tx_source}, &{prefix}_StartOfReception, &{prefix}_CopyRxData, &{prefix}_TpRxIndication, &{prefix}_CopyTxData, &{prefix}_TpTxConfirmation, FALSE"
            )));
            continue;
        }
        let dcm_rx = name("Dcm", "DcmDslProtocolRx", &tp.dcm_rx);
        let dcm_tx = name("Dcm", "DcmDslProtocolTx", &tp.dcm_tx);
        // CanTp confirms through tp_routes, under its own N-SDU namespace.
        routing.pd_tx.push(row(&format!("PDUR_UP_DCM, {pd_tx_source}, PDUR_LO_CANTP, {tp_tx_sdu}, &CanTp_Transmit, NULL_PTR, NULL_PTR")));
        routing.tp_routes.push(row(&format!(
            "{pd_rx_source}, {dcm_rx}, {pd_tx_destination}, {dcm_tx}, &Dcm_StartOfReception, &Dcm_CopyRxData, &Dcm_TpRxIndication, &Dcm_CopyTxData, &Dcm_TpTxConfirmation, FALSE"
        )));
        let diagnostic_channel = mode
            .dcm_connections
            .get(&tp.dcm_connection)
            .ok_or_else(|| PlanDiagnostic::plan_premise(&tp.dcm_connection))?;
        let channel = name("ComM", "ComMChannel", diagnostic_channel);
        let functional_handles = tp
            .functional_receives
            .iter()
            .map(|rx| {
                append_functional_receive(description, symbolic, routing, &mut tp_connections, rx)
            })
            .collect::<Result<Vec<_>, _>>()?;
        let functional_table = if functional_handles.is_empty() {
            "NULL_PTR".to_owned()
        } else {
            let table = format!("dcm_functional_{dcm_rx}");
            config_data(
                config,
                "Dcm",
                &format!("static const PduIdType {table}[]"),
                &values(&functional_handles.join(", ")),
            );
            table
        };
        dcm_connections.push(row(&format!(
            "{dcm_rx}, {dcm_tx}, {channel}, {pd_tx_source}, {functional_table}, {}u",
            functional_handles.len()
        )));
    }
    if description.has_transport() {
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
    }
    if let Some(tp) = transport {
        let (did, read) = match tp.uds.reads.as_slice() {
            [legacy] if legacy.length == 4 => (legacy.id, format!("&{}", legacy.symbol)),
            _ => (0, "NULL_PTR".to_string()),
        };
        config_callbacks(
            config,
            "Dcm",
            "static RTE_Dcm_SEC_CODE void Ecu_DcmAuthenticationMode(uint8 state);\n",
        );
        config_data(
            config,
            "Dcm",
            "static const Dcm_ConnectionConfigType dcm_connections[]",
            &dcm_connections,
        );
        if tp.uds.control.subnets != 0 {
            source.includes.push_str("#include \"BswM_Dcm.h\"\n");
        }
        if tp.uds.control.boot != 0 || tp.uds.services.iter().any(|s| s.sid == 0x11) {
            source.includes.push_str("#include \"Dcm_Externals.h\"\n");
        }
        let uds = append_uds(
            config,
            &mut source.private_functions,
            &tp.uds,
            period,
            ticks(tp.p2_star_ms)?,
        );
        init_data(
            config,
            "Dcm",
            "static const Dcm_ConfigType dcm_config",
            &values(&format!(
                "dcm_connections, {}u, {did}u, {read}, {}u, {}u, {}u, {}u, {}u, &Ecu_DcmAuthenticationMode, {}u, {uds}",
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

fn access(value: Access) -> String {
    format!(
        "{{.sessions = {}u, .security = {}ull}}",
        value.sessions, value.security
    )
}

fn append_uds(
    config: &mut String,
    private_functions: &mut String,
    uds: &UdsContract,
    period: u32,
    p2_star_ticks: u32,
) -> &'static str {
    let table_reads = !matches!(
        uds.reads.as_slice(),
        [] | [crate::integration::inspect::diagnostic::uds::ReadDid { length: 4, .. }]
    );
    if uds.services.is_empty() && !table_reads {
        return "NULL_PTR";
    }
    let control = &uds.control;
    if !control.sub.is_empty() {
        let comm = if control.subnets != 0 {
            "&SchM_Switch_Dcm_DcmCommunicationControl, &BswM_Dcm_CommunicationMode_CurrentState"
        } else {
            "NULL_PTR, NULL_PTR"
        };
        let restart = if control.boot != 0 || uds.services.iter().any(|s| s.sid == 0x11) {
            "&SchM_Switch_Dcm_DcmEcuReset, &Dcm_SetProgConditions, &Dcm_GetProgConditions"
        } else {
            "NULL_PTR, NULL_PTR, NULL_PTR"
        };
        let rules = control
            .sub
            .iter()
            .map(|(sid, sub, rights)| {
                c_layout::Item::Row(vec![format!("{sid}u"), format!("{sub}u"), access(*rights)])
            })
            .collect::<Vec<_>>();
        config_data(
            config,
            "Dcm",
            "static const Dcm_SubAccessType dcm_sub_access[]",
            &rules,
        );
        config_data(
            config,
            "Dcm",
            "static const Dcm_ControlConfigType dcm_control",
            &values(&format!(
                "dcm_sub_access, {}u, {}u, {}u, {}u, {}u, {}u, {comm}, {restart}",
                rules.len(),
                control.boot,
                control.after,
                control.connection,
                control.tester,
                control.subnets
            )),
        );
    }
    let mut routine_rows = Vec::new();
    let mut adapters = String::new();
    let mut declarations = String::new();
    for routine in &uds.routines {
        let mut entries = Vec::new();
        for action in &routine.actions {
            if let Some(action) = action {
                let symbol = &action.invoke.symbol;
                let adapter = format!("Ecu_DcmRoutine_{symbol}");
                let params = [
                    "const uint8 *request".into(),
                    "uint8 *response".into(),
                    "Dcm_NegativeResponseCodeType *error".into(),
                ];
                let prototype = c_layout::signature(
                    "static RTE_Dcm_SEC_CODE Std_ReturnType",
                    &adapter,
                    &params,
                    ";",
                    true,
                );
                let signature = c_layout::signature(
                    "static RTE_Dcm_SEC_CODE Std_ReturnType",
                    &adapter,
                    &params,
                    "",
                    true,
                );
                declarations.push_str(&format!("{prototype}\n"));
                adapters.push_str(&format!("{signature}\n{{\n"));
                let mut arguments = Vec::new();
                if action.request_length == 0 {
                    adapters.push_str("    (void)request;\n");
                } else {
                    arguments.push("request".into());
                }
                arguments.push("DCM_INITIAL".into());
                if action.response_length == 0 {
                    adapters.push_str("    (void)response;\n");
                } else {
                    arguments.push("response".into());
                }
                arguments.push("error".into());
                let call = c_layout::call("    ", &format!("return {symbol}"), &arguments, ";");
                adapters.push_str(&format!("{call}\n}}\n"));
                entries.push(c_layout::Item::Row(vec![
                    format!("{}u", action.request_length),
                    format!("{}u", action.response_length),
                    access(action.access),
                    format!("&{adapter}"),
                ]));
            } else {
                entries.push(c_layout::Item::Row(vec![
                    "0u".into(),
                    "0u".into(),
                    "{.sessions = 0u, .security = 0ull}".into(),
                    "NULL_PTR".into(),
                ]));
            }
        }
        let actions = c_layout::table_rows(
            &entries,
            &["request_length", "response_length", "access", "invoke"],
            "            ",
        );
        let actions_field = format!("{{\n{actions}        }}");
        routine_rows.push(c_layout::Item::Row(vec![
            format!("{}u", routine.id),
            actions_field,
        ]));
    }
    if !adapters.is_empty() {
        config_callbacks(config, "Dcm", &declarations);
        private_functions.push_str(&c_layout::section("RTE_Dcm", "Rte", "CODE", true));
        private_functions.push_str(&adapters);
        private_functions.push_str(&c_layout::section("RTE_Dcm", "Rte", "CODE", false));
    }
    let service_rows = uds
        .services
        .iter()
        .map(|entry| {
            c_layout::Item::Row(vec![
                format!("{}u", entry.sid),
                access(entry.access),
                format!("{}ull", entry.subfunctions),
            ])
        })
        .collect::<Vec<_>>();
    let read_rows = uds
        .reads
        .iter()
        .filter(|_| table_reads)
        .map(|entry| {
            row(&format!(
                "{}u, {}u, &{}",
                entry.id, entry.length, entry.symbol
            ))
        })
        .collect::<Vec<_>>();
    let write_rows = uds
        .writes
        .iter()
        .map(|entry| {
            c_layout::Item::Row(vec![
                format!("{}u", entry.id),
                format!("{}u", entry.length),
                access(entry.access),
                format!("&{}", entry.write.symbol),
            ])
        })
        .collect::<Vec<_>>();
    let security_rows = uds
        .security
        .iter()
        .map(|entry| {
            row(&format!(
                "{}u, {}u, {}u, {}u, {}u, {}, &{}, &{}",
                entry.level,
                entry.seed_length,
                entry.key_length,
                entry.max_attempts,
                entry.delay_ms.div_ceil(period),
                if entry.reset_attempts {
                    "TRUE"
                } else {
                    "FALSE"
                },
                entry.seed.symbol,
                entry.compare.symbol,
            ))
        })
        .collect::<Vec<_>>();
    let mut fields = Vec::new();
    for (name, ty, entries) in [
        ("dcm_services", "Dcm_ServiceConfigType", &service_rows),
        ("dcm_reads", "Dcm_ReadDidConfigType", &read_rows),
        ("dcm_writes", "Dcm_WriteDidConfigType", &write_rows),
        ("dcm_security", "Dcm_SecurityConfigType", &security_rows),
        ("dcm_routines", "Dcm_RoutineConfigType", &routine_rows),
    ] {
        let pointer = if entries.is_empty() {
            "NULL_PTR"
        } else {
            config_data(
                config,
                "Dcm",
                &format!("static const {ty} {name}[]"),
                entries,
            );
            name
        };
        fields.push(c_layout::Item::Value(pointer.into()));
        fields.push(c_layout::Item::Value(format!("{}u", entries.len())));
    }
    fields.push(c_layout::Item::Value(format!(
        "{}u",
        uds.dem_client.unwrap_or(0)
    )));
    fields.push(c_layout::Item::Value(format!("{p2_star_ticks}u")));
    fields.push(c_layout::Item::Value(if control.sub.is_empty() {
        "NULL_PTR".into()
    } else {
        "&dcm_control".into()
    }));
    config_data(
        config,
        "Dcm",
        "static const Dcm_UdsConfigType dcm_uds",
        &fields,
    );
    "&dcm_uds"
}

pub(super) fn client_api(
    description: &PlanDescription,
    source: &mut String,
) -> Result<String, Vec<PlanDiagnostic>> {
    let Some(client) = description
        .tp_clients
        .first()
        .and_then(|tp| tp.client.as_ref())
    else {
        return Ok(String::new());
    };
    let prefix = &client.prefix;
    let mut api = format!(
        r#"/** Admit an incoming N-SDU and report available buffer space.
 * @param[in] id Response destination handle.
 * @param[in] info First segment descriptor.
 * @param[in] length Total response length.
 * @param[out] available Free bytes in the response buffer.
 * @return BUFREQ_OK on admission, BUFREQ_E_OVFL or BUFREQ_E_NOT_OK on refusal.
 * Preconditions: A configured response route.
 * Context: Reception outside exclusive areas.
 * Reentrancy: Reentrant for different PDUs.
 * Ownership: Reserve storage until the final indication. The descriptor is borrowed.
 */
{start_of_rx}
/** Consume a response segment or report remaining space on a zero-length query.
 * @param[in] id Response destination handle.
 * @param[in] info Borrowed segment descriptor.
 * @param[out] available Free bytes after the copy.
 * @return BUFREQ_OK on success, BUFREQ_E_NOT_OK on failure.
 * Preconditions: Reception was admitted.
 * Context: Transport callback outside exclusive areas.
 * Reentrancy: Reentrant for different PDUs.
 * Ownership: Copy borrowed data before returning.
 */
BufReq_ReturnType {prefix}_CopyRxData(PduIdType id, const PduInfoType *info, PduLengthType *available);
/** Complete or discard the response identified by its destination handle.
 * @param[in] id Response destination handle.
 * @param[in] result E_OK for a complete response, E_NOT_OK on failure.
 * @par Return
 * None.
 * Preconditions: Reception was admitted.
 * Context: Transport callback outside exclusive areas.
 * Reentrancy: Reentrant for different PDUs.
 * Ownership: The CDD owns the assembled response.
 */
void {prefix}_TpRxIndication(PduIdType id, Std_ReturnType result);
/** Supply the next request segment for this source handle.
 * @param[in] id Request source handle.
 * @param[in] info Descriptor with a writable segment buffer.
 * @param[in] retry Retry information, NULL for this profile.
 * @param[out] available Remaining request bytes.
 * @return BUFREQ_OK on success, BUFREQ_E_BUSY to defer, BUFREQ_E_NOT_OK to abort.
 * Preconditions: Request storage is available.
 * Context: Transport callback outside exclusive areas.
 * Reentrancy: Reentrant for different PDUs.
 * Ownership: The segment buffer is borrowed until return.
 */
{copy_tx}
/** Release request storage on success, failure or cancellation.
 * @param[in] id Request source handle.
 * @param[in] result E_OK for success, E_NOT_OK on failure or cancellation.
 * @par Return
 * None.
 * Preconditions: The request was accepted.
 * Context: Transport callback outside exclusive areas.
 * Reentrancy: Reentrant for different PDUs.
 * Ownership: The CDD may reuse request storage.
 */
void {prefix}_TpTxConfirmation(PduIdType id, Std_ReturnType result);
"#,
        start_of_rx = c_layout::signature(
            "BufReq_ReturnType",
            &format!("{prefix}_StartOfReception"),
            &[
                "PduIdType id".into(),
                "const PduInfoType *info".into(),
                "PduLengthType length".into(),
                "PduLengthType *available".into(),
            ],
            ";",
            false,
        ),
        copy_tx = c_layout::signature(
            "BufReq_ReturnType",
            &format!("{prefix}_CopyTxData"),
            &[
                "PduIdType id".into(),
                "const PduInfoType *info".into(),
                "const RetryInfoType *retry".into(),
                "PduLengthType *available".into(),
            ],
            ";",
            false,
        ),
    );
    let mut tables = String::new();
    if client.cancel_tx || client.cancel_rx {
        api.push_str(&c_layout::commented_defines(
            &[(
                "PDUR_CDD_CHANNEL_COUNT",
                format!("{}u", description.tp_clients.len()),
            )],
            "Number of CDD TP channel pairs.",
        ));
    }
    let mut functions = c_layout::section("PDUR", "PduR", "CODE", true);
    functions.push_str(&format!(
        r#"/** Start a request. The client supplies its bytes through CopyTxData.
 * @param[in] TxPduId Request source handle selecting a target.
 * @param[in] PduInfoPtr Descriptor carrying the total request length.
 * @return E_OK if accepted, otherwise E_NOT_OK.
 * Preconditions: The CDD has prepared the request.
 * Context: Application outside exclusive areas.
 * Reentrancy: Reentrant for different PDUs.
 * Ownership: Keep bytes available until confirmation or refusal.
 */
PDUR_SEC_CODE Std_ReturnType PduR_{prefix}Transmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr);
"#
    ));
    for (direction, enabled) in [
        ("Transmit", client.cancel_tx),
        ("Receive", client.cancel_rx),
    ] {
        if !enabled {
            continue;
        }
        let tx = direction == "Transmit";
        let symbol = format!("PduR_{prefix}Cancel{direction}");
        let pdu = if tx { "Tx" } else { "Rx" };
        let table = format!("PduR_Cancel{pdu}Routes");
        let mut entries = Vec::new();
        for tp in &description.tp_clients {
            let sdu = if tx { &tp.tx_sdu } else { &tp.rx_sdu };
            let route = description
                .routes
                .iter()
                .find(|route| route.pdu == *sdu)
                .ok_or_else(|| PlanDiagnostic::plan_premise(sdu))?;
            let (upper, lower) = if tx {
                (
                    name("PduR", "PduRSrcPdu", &route.source),
                    name("CanTp", "CanTpTxNSdu", &tp.tx_transport),
                )
            } else {
                (
                    name("PduR", "PduRDestPdu", &route.destination),
                    name("CanTp", "CanTpRxNSdu", &tp.rx_transport),
                )
            };
            entries.push(row(&format!("{upper}, {lower}, &CanTp_Cancel{direction}")));
        }
        config_data(
            source,
            "PduR",
            &format!("const PduR_CancelRouteType {table}[PDUR_CDD_CHANNEL_COUNT]"),
            &entries,
        );
        api.push_str(&c_layout::commented_defines(
            &[(
                format!("PDUR_CDD_CANCEL_{}", direction.to_uppercase()),
                symbol.clone(),
            )],
            "Configured upper CDD cancellation service.",
        ));
        functions.push_str(&format!(
            r#"/** Cancel a transfer by its upper PDU handle.
 * @param[in] {pdu}PduId Upper PDU handle of the transfer.
 * @return E_OK on cancellation, otherwise E_NOT_OK.
 * Preconditions: A configured CDD transport route.
 * Context: Application outside exclusive areas.
 * Reentrancy: Reentrant for different PDUs.
 * Ownership: Release the transfer buffer on the final callback.
 */
PDUR_SEC_CODE Std_ReturnType {symbol}(PduIdType {pdu}PduId);
"#
        ));
        tables.push_str(&format!(
            "extern const PduR_CancelRouteType {table}[PDUR_CDD_CHANNEL_COUNT] RTE_PduR_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED;\n"
        ));
    }
    functions.push_str(&c_layout::section("PDUR", "PduR", "CODE", false));
    if !tables.is_empty() {
        api.push_str(&c_layout::section(
            "RTE_PduR",
            "Rte",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            true,
        ));
        api.push_str(&tables);
        api.push_str(&c_layout::section(
            "RTE_PduR",
            "Rte",
            "CONFIG_DATA_PREBUILD_UNSPECIFIED",
            false,
        ));
    }
    api.push_str(&functions);
    Ok(api)
}
