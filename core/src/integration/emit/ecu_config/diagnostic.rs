use super::super::symbolic_names::name;
use super::super::{PlanDescription, PlanDiagnostic, c_layout, composition, symbolic_names};
use super::communication::{RoutingTables, can_if_route};
use super::configuration_data::{config_data, init_data, periods, row, values};

pub(super) fn append_diagnostic_transport_config(
    description: &PlanDescription,
    composition: &composition::CompositionContract,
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
            "{}u, {can_rx}, {}u, {}, {rx_controller}, {hrh}, 0u, 0u, CANIF_UL_LSDUR",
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
