use super::component::milliseconds;
use super::graph::Graph;
use super::schedule::{definition_is, value, values};
use super::signals::check_trigger;
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

pub(in crate::integration) mod uds;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DiagnosticContract {
    pub data: String,
    pub did_object: String,
    pub did: u16,
    pub client_port: String,
    pub rx_sdu: String,
    pub tx_sdu: String,
    pub rx_npdu: String,
    pub tx_npdu: String,
    pub request_can_id: u32,
    pub request_extended: bool,
    pub request_accepts_fd: bool,
    pub response_can_id: u32,
    pub response_extended: bool,
    pub request_can_if_handle: u16,
    pub response_can_if_handle: u16,
    pub p2_ms: u32,
    pub p2_star_ms: u32,
    pub s3_ms: u32,
    pub n_ar_ms: u32,
    pub n_br_ms: u32,
    pub n_cr_ms: u32,
    pub n_as_ms: u32,
    pub n_bs_ms: u32,
    pub n_cs_ms: u32,
    pub buffer_bytes: u32,
    pub sessions: Vec<u8>,
}

/// The physical UDS transport exists independently of an optional application DID.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DiagnosticTransportContract {
    #[serde(skip)]
    pub(in crate::integration) client: Option<super::cdd::TpClient>,
    #[serde(skip)]
    pub(in crate::integration) cancel_tx: bool,
    #[serde(skip)]
    pub(in crate::integration) functional_receives: Vec<FunctionalReception>,
    #[serde(skip)]
    pub(in crate::integration) uds: uds::UdsContract,
    #[serde(skip)]
    pub(in crate::integration) physical_channel: String,
    #[serde(skip)]
    pub(in crate::integration) can_if_rx_pdu: String,
    #[serde(skip)]
    pub(in crate::integration) can_if_tx_pdu: String,
    #[serde(skip)]
    pub(in crate::integration) dcm_connection: String,
    #[serde(skip)]
    pub(in crate::integration) rx_transport: String,
    #[serde(skip)]
    pub(in crate::integration) tx_transport: String,
    #[serde(skip)]
    pub(in crate::integration) rx_npdu_container: String,
    #[serde(skip)]
    pub(in crate::integration) dcm_rx: String,
    #[serde(skip)]
    pub(in crate::integration) dcm_tx: String,
    #[serde(skip)]
    pub(in crate::integration) additional_connections: Vec<DiagnosticTransportContract>,
    pub rx_sdu: String,
    pub tx_sdu: String,
    pub rx_npdu: String,
    pub tx_npdu: String,
    pub request_can_id: u32,
    pub request_extended: bool,
    pub request_accepts_fd: bool,
    pub response_can_id: u32,
    pub response_extended: bool,
    #[serde(skip)]
    pub(in crate::integration) request_fd: bool,
    #[serde(skip)]
    pub(in crate::integration) response_fd: bool,
    #[serde(skip)]
    pub(in crate::integration) rx_max_dl: u8,
    #[serde(skip)]
    pub(in crate::integration) rx_wire_objects: [String; 3],
    #[serde(skip)]
    pub(in crate::integration) tx_wire_objects: [String; 3],
    #[serde(skip)]
    pub(in crate::integration) rx_min_dl: u8,
    #[serde(skip)]
    pub(in crate::integration) tx_dl: u8,
    #[serde(skip)]
    pub(in crate::integration) padding: u8,
    #[serde(skip)]
    pub(in crate::integration) rx_block_size: u8,
    pub request_can_if_handle: u16,
    pub response_can_if_handle: u16,
    pub p2_ms: u32,
    pub p2_star_ms: u32,
    pub s3_ms: u32,
    pub n_ar_ms: u32,
    pub n_br_ms: u32,
    pub n_cr_ms: u32,
    pub n_as_ms: u32,
    pub n_bs_ms: u32,
    pub n_cs_ms: u32,
    pub buffer_bytes: u32,
    pub receive_nsdu: u16,
    pub transmit_nsdu: u16,
    pub receive_npdu: u16,
    pub transmit_npdu: u16,
    pub dcm_receive: u16,
    pub dcm_transmit: u16,
    /// Configured DcmDspMaxDidToRead; `None` applies no request limit (SWS_Dcm_01335).
    pub max_did_to_read: Option<u16>,
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct FunctionalReception {
    pub rx_sdu: String,
    pub rx_transport: String,
    pub rx_npdu: String,
    pub rx_npdu_container: String,
    pub dcm_rx: String,
    pub can_if_pdu: String,
    pub can_id: u32,
    pub can_if_handle: u16,
    pub rx_npdu_id: u16,
    pub rx_nsdu_id: u16,
    pub dcm_rx_id: u16,
    pub n_br_ms: u32,
    pub max_payload: u32,
}

impl DiagnosticTransportContract {
    pub(in crate::integration) fn connections(&self) -> impl Iterator<Item = &Self> + Clone {
        std::iter::once(self).chain(&self.additional_connections)
    }

    pub(in crate::integration) fn encoded_request_id(&self) -> u32 {
        super::can_id::encoded(self.request_can_id, self.request_extended)
            | if self.request_fd {
                super::can_id::FD
            } else {
                0
            }
    }

    pub(in crate::integration) fn encoded_response_id(&self) -> u32 {
        super::can_id::encoded(self.response_can_id, self.response_extended)
            | if self.response_fd {
                super::can_id::FD
            } else {
                0
            }
    }
}

fn reject(
    graph: &Graph,
    index: usize,
    code: &str,
    message: crate::message::LocalizedText,
) -> Vec<PlanDiagnostic> {
    vec![graph.diagnostic(
        index,
        DiagnosticCategory::Input,
        code,
        message,
        crate::product_message!(
            "backend.integration.diagnostic.docan_connection_contract_required"
        ),
    )]
}

fn one(graph: &Graph, context: usize, kind: &str) -> Result<usize, Vec<PlanDiagnostic>> {
    let mut found: Vec<_> = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, kind))
        .collect();
    found.sort_unstable();
    unique(graph, context, &found)
}

fn unique(graph: &Graph, context: usize, found: &[usize]) -> Result<usize, Vec<PlanDiagnostic>> {
    if let [entry] = found {
        Ok(*entry)
    } else {
        Err(reject(
            graph,
            found.get(1).copied().unwrap_or(context),
            "DIAGNOSTIC_NOT_UNIQUE",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_transport_object_missing_or_duplicate"
            ),
        ))
    }
}

fn nsdu_for(graph: &Graph, sdu: usize, direction: &str) -> Result<usize, Vec<PlanDiagnostic>> {
    let kind = format!("CanTp{direction}NSdu");
    let found: Vec<_> = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| {
            definition_is(graph, *index, &kind)
                && value(graph, *index, &format!("{kind}Ref"), true)
                    == Some(graph.elements[sdu].object.as_str())
        })
        .collect();
    unique(graph, sdu, &found)
}

fn child(graph: &Graph, owner: usize, kind: &str) -> Result<usize, Vec<PlanDiagnostic>> {
    let found: Vec<_> = graph
        .descendants(owner, "ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, kind))
        .collect();
    unique(graph, owner, &found)
}

fn reference(graph: &Graph, context: usize, parameter: &str) -> Result<usize, Vec<PlanDiagnostic>> {
    value(graph, context, parameter, true)
        .and_then(|path| graph.objects.get(path).copied())
        .ok_or_else(|| {
            reject(
                graph,
                context,
                "DIAGNOSTIC_REFERENCE",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_reference_missing_or_duplicate"
                ),
            )
        })
}

fn timer(graph: &Graph, context: usize, parameter: &str) -> Result<u32, Vec<PlanDiagnostic>> {
    value(graph, context, parameter, false)
        .and_then(milliseconds)
        .ok_or_else(|| {
            reject(
                graph,
                context,
                "DIAGNOSTIC_TIMING",
                crate::product_message!(
                    "backend.integration.diagnostic.configured_timer_positive_integer_ms"
                ),
            )
        })
}

/// A CanTp timer counts main-function periods and may expire at the call right after it
/// starts, so it lasts at least two periods of the fixed 1 ms main function.
fn transport_timer(
    graph: &Graph,
    context: usize,
    parameter: &str,
) -> Result<u32, Vec<PlanDiagnostic>> {
    let value = timer(graph, context, parameter)?;
    if value < 2 {
        return Err(reject(
            graph,
            context,
            "DIAGNOSTIC_TIMING",
            crate::product_message!("backend.integration.diagnostic.transport_timer_two_periods"),
        ));
    }
    Ok(value)
}

struct DiagnosticCanLink {
    wire_objects: [String; 3],
    id: u32,
    handle: u16,
    accepts_fd: bool,
    length: u8,
    minimum: u8,
    physical_channel: usize,
    can_if_pdu: usize,
}

fn can_link(
    graph: &Graph,
    pdu: usize,
    receive: bool,
    physical_channel: Option<usize>,
) -> Result<DiagnosticCanLink, Vec<PlanDiagnostic>> {
    let prefix = if receive { "CanIfRxPdu" } else { "CanIfTxPdu" };
    let found: Vec<_> = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| {
            definition_is(graph, *index, &format!("{prefix}Cfg"))
                && value(graph, *index, &format!("{prefix}Ref"), true)
                    == Some(graph.elements[pdu].object.as_str())
        })
        .collect();
    if found.len() != 1 {
        return Err(reject(
            graph,
            pdu,
            "DIAGNOSTIC_REFERENCE",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_npdu_canif_route_required"
            ),
        ));
    }
    let can_if = found[0];
    let (id, accepts_fd) = super::can_id::pdu_id(graph, can_if, receive).ok_or_else(|| {
        reject(
            graph,
            can_if,
            "CAN_ID_CONFLICT",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_can_identifier_out_of_range"
            ),
        )
    })?;
    let handle = value(graph, can_if, &format!("{prefix}Id"), false)
        .and_then(|value| value.parse::<u16>().ok())
        .ok_or_else(|| {
            reject(
                graph,
                can_if,
                "CAN_ID_CONFLICT",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_canif_handle_invalid"
                ),
            )
        })?;
    let length = value(graph, pdu, "PduLength", false)
        .and_then(|length| length.parse::<u8>().ok())
        .filter(|length| *length >= 8 && super::can_id::wire_length(id, *length))
        .ok_or_else(|| {
            reject(
                graph,
                pdu,
                "LENGTH_CONFLICT",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_npdu_kind_or_length_mismatch"
                ),
            )
        })?;
    let target = super::can_id::pdu_trigger_reference(graph, pdu)?;
    let mut triggers: Vec<_> = graph
        .of_kind("CAN-FRAME-TRIGGERING")
        .into_iter()
        .filter(|trigger| {
            physical_channel.is_none_or(|channel| {
                graph.ancestor(*trigger, "CAN-PHYSICAL-CHANNEL") == Some(channel)
            }) && target
                .is_none_or(|target| super::can_id::trigger_references(graph, *trigger, target))
                && super::can_id::trigger_id(graph, *trigger) == Some(id)
        })
        .collect();
    // Legacy global PDUs may omit a System Template reference. If the typed ID is
    // reused on another network, only a frame mapped to an N-PDU can be the diagnostic link.
    if target.is_none() && triggers.len() > 1 {
        triggers.retain(|trigger| {
            graph.target(*trigger, "FRAME-REF").is_some_and(|frame| {
                graph
                    .descendants(frame, "PDU-TO-FRAME-MAPPING")
                    .into_iter()
                    .any(|mapping| {
                        graph
                            .target(mapping, "PDU-REF")
                            .is_some_and(|mapped| graph.elements[mapped].tag == "N-PDU")
                    })
            })
        });
    }
    if triggers.len() != 1 {
        return Err(reject(
            graph,
            target.map_or(can_if, |_| pdu),
            if target.is_some() {
                "SIGNAL_MAPPING"
            } else {
                "CAN_ID_CONFLICT"
            },
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_extract_trigger_not_unique"
            ),
        ));
    }
    let trigger = triggers[0];
    let frame = graph.target(trigger, "FRAME-REF").ok_or_else(|| {
        reject(
            graph,
            trigger,
            "LENGTH_CONFLICT",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_npdu_mapping_required"
            ),
        )
    })?;
    let mappings = graph.descendants(frame, "PDU-TO-FRAME-MAPPING");
    if mappings.len() != 1 || graph.text(mappings[0], "START-POSITION") != Some("0") {
        return Err(reject(
            graph,
            frame,
            "LENGTH_CONFLICT",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_npdu_mapping_required"
            ),
        ));
    }
    let system_pdu = graph.target(mappings[0], "PDU-REF").ok_or_else(|| {
        reject(
            graph,
            mappings[0],
            "LENGTH_CONFLICT",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_npdu_mapping_required"
            ),
        )
    })?;
    if graph.elements[system_pdu].tag != "N-PDU"
        || graph
            .text(system_pdu, "LENGTH")
            .and_then(|value| value.parse().ok())
            != Some(length)
    {
        return Err(reject(
            graph,
            system_pdu,
            "LENGTH_CONFLICT",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_npdu_kind_or_length_mismatch"
            ),
        ));
    }
    let physical_channel = check_trigger(graph, trigger, system_pdu, None, receive)?;
    let ports = graph.descendants(trigger, "FRAME-PORT-REF");
    if ports.len() != 1
        || graph
            .text(frame, "FRAME-LENGTH")
            .and_then(|value| value.parse().ok())
            != Some(length)
    {
        return Err(reject(
            graph,
            trigger,
            "LENGTH_CONFLICT",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_extract_can_link_mismatch"
            ),
        ));
    }
    let port = graph.index(&graph.elements[ports[0]].text)?;
    if graph.text(port, "COMMUNICATION-DIRECTION") != Some(if receive { "IN" } else { "OUT" }) {
        return Err(reject(
            graph,
            port,
            "DIRECTION_CONFLICT",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_frame_port_direction_mismatch"
            ),
        ));
    }
    let minimum = if receive {
        let check = value(graph, can_if, "CanIfRxPduDataLengthCheck", false);
        let configured = value(graph, can_if, "CanIfRxPduDataLength", false)
            .and_then(|value| value.parse::<u8>().ok());
        match (check, configured, id & super::can_id::FD != 0) {
            (Some("false" | "0"), _, true) => 0,
            (Some("true" | "1"), Some(8), _) => 8,
            _ => {
                return Err(reject(
                    graph,
                    can_if,
                    "LENGTH_CONFLICT",
                    crate::product_message!(
                        "backend.integration.diagnostic.diagnostic_rx_dlc_required"
                    ),
                ));
            }
        }
    } else {
        0
    };
    Ok(DiagnosticCanLink {
        wire_objects: [frame, system_pdu, trigger]
            .map(|index| graph.elements[index].object.clone()),
        id,
        handle,
        accepts_fd,
        length,
        minimum,
        physical_channel,
        can_if_pdu: can_if,
    })
}

pub(in crate::integration) fn inspect_service(
    graph: &Graph,
    data: usize,
    did: usize,
    client_port: &str,
    transport: &DiagnosticTransportContract,
) -> Result<(DiagnosticContract, u16), Vec<PlanDiagnostic>> {
    let data_length = value(graph, data, "DcmDspDataByteSize", false)
        .and_then(crate::definitions::unsigned_integer)
        .filter(|length| *length > 0 && *length <= transport.buffer_bytes - 3)
        .and_then(|length| u16::try_from(length).ok());
    if value(graph, data, "DcmDspDataUsePort", false) != Some("USE_DATA_SYNCH_CLIENT_SERVER")
        || value(graph, data, "DcmDspDataType", false) != Some("UINT8_N")
        || data_length.is_none()
        || value(graph, data, "DcmDspDataEndianness", false) != Some("OPAQUE")
        || !matches!(
            value(graph, data, "DcmDspDataConditionCheckReadFncUsed", false),
            Some("false" | "0")
        )
    {
        return Err(reject(
            graph,
            data,
            "SERVICE_TYPE_CONFLICT",
            crate::product_message!(
                "backend.integration.diagnostic.dcm_data_port_binding_required"
            ),
        ));
    }
    let bindings: Vec<_> = graph
        .descendants(did, "ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "DcmDspDidSignal"))
        .collect();
    if bindings.len() != 1
        || reference(graph, bindings[0], "DcmDspDidDataRef")? != data
        || value(graph, bindings[0], "DcmDspDidByteOffset", false) != Some("0")
    {
        return Err(reject(
            graph,
            did,
            "DIAGNOSTIC_REFERENCE",
            crate::product_message!("backend.integration.diagnostic.did_data_offset_mismatch"),
        ));
    }
    let did_id = value(graph, did, "DcmDspDidIdentifier", false)
        .and_then(|value| value.parse::<u16>().ok())
        .ok_or_else(|| {
            reject(
                graph,
                did,
                "DIAGNOSTIC_IDENTIFIER",
                crate::product_message!("backend.integration.diagnostic.did_identifier_invalid"),
            )
        })?;
    if did_id == 0xf186 || (matches!(did_id & 0xff00, 0xf400 | 0xf800) && did_id % 0x20 == 0) {
        return Err(reject(
            graph,
            did,
            "DIAGNOSTIC_IDENTIFIER",
            crate::product_message!("backend.integration.diagnostic.did_identifier_reserved"),
        ));
    }
    let info = reference(graph, did, "DcmDspDidInfoRef")?;
    if !matches!(
        value(graph, info, "DcmDspDidDynamicallyDefined", false),
        Some("false" | "0")
    ) || graph
        .descendants(info, "ECUC-CONTAINER-VALUE")
        .into_iter()
        .any(|index| definition_is(graph, index, "DcmDspDidControl"))
    {
        return Err(reject(
            graph,
            info,
            "SERVICE_UNSUPPORTED",
            crate::product_message!("backend.integration.diagnostic.did_operation_unsupported"),
        ));
    }
    let read = child(graph, info, "DcmDspDidRead")?;
    let mut sessions = BTreeSet::new();
    let mut timing = None;
    for path in values(graph, read, "DcmDspDidReadSessionRef", true) {
        let session = graph.index(path)?;
        let level = value(graph, session, "DcmDspSessionLevel", false)
            .and_then(|value| value.parse::<u8>().ok())
            .ok_or_else(|| {
                reject(
                    graph,
                    session,
                    "DIAGNOSTIC_SESSION",
                    crate::product_message!(
                        "backend.integration.diagnostic.diagnostic_session_level_unsupported"
                    ),
                )
            })?;
        if !matches!(level, 1 | 3) || !sessions.insert(level) {
            return Err(reject(
                graph,
                session,
                "DIAGNOSTIC_SESSION",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_session_pair_required"
                ),
            ));
        }
        let pair = (
            timer(graph, session, "DcmDspSessionP2ServerMax")?,
            timer(graph, session, "DcmDspSessionP2StarServerMax")?,
        );
        if timing.is_some_and(|expected| expected != pair) {
            return Err(reject(
                graph,
                session,
                "DIAGNOSTIC_TIMING",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_session_timing_contract_required"
                ),
            ));
        }
        timing = Some(pair);
    }
    if sessions != BTreeSet::from([1u8, 3u8]) {
        return Err(reject(
            graph,
            read,
            "DIAGNOSTIC_SESSION",
            crate::product_message!(
                "backend.integration.diagnostic.application_did_session_read_required"
            ),
        ));
    }
    if timing != Some((transport.p2_ms, transport.p2_star_ms)) {
        return Err(reject(
            graph,
            read,
            "DIAGNOSTIC_TIMING",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_session_timing_contract_required"
            ),
        ));
    }
    let data_length = data_length.ok_or_else(|| PlanDiagnostic::plan_premise(client_port))?;
    Ok((
        DiagnosticContract {
            data: graph.elements[data].object.clone(),
            did_object: graph.elements[did].object.clone(),
            did: did_id,
            client_port: client_port.into(),
            rx_sdu: transport.rx_sdu.clone(),
            tx_sdu: transport.tx_sdu.clone(),
            rx_npdu: transport.rx_npdu.clone(),
            tx_npdu: transport.tx_npdu.clone(),
            request_can_id: transport.request_can_id,
            request_extended: transport.request_extended,
            request_accepts_fd: transport.request_accepts_fd,
            response_can_id: transport.response_can_id,
            response_extended: transport.response_extended,
            request_can_if_handle: transport.request_can_if_handle,
            response_can_if_handle: transport.response_can_if_handle,
            p2_ms: transport.p2_ms,
            p2_star_ms: transport.p2_star_ms,
            s3_ms: transport.s3_ms,
            n_ar_ms: transport.n_ar_ms,
            n_br_ms: transport.n_br_ms,
            n_cr_ms: transport.n_cr_ms,
            n_as_ms: transport.n_as_ms,
            n_bs_ms: transport.n_bs_ms,
            n_cs_ms: transport.n_cs_ms,
            buffer_bytes: transport.buffer_bytes,
            sessions: sessions.into_iter().collect(),
        },
        data_length,
    ))
}

/// Validate the selected transport even when there is no application read service.
pub(in crate::integration) fn inspect_transport(
    graph: &Graph,
    context: usize,
) -> Result<DiagnosticTransportContract, Vec<PlanDiagnostic>> {
    // SWS_Dcm_00482/01197 and the Dem interfaces in SWS_Dcm_91002 are
    // interpreted together for this no-OBD ECU. Do not silently admit an
    // OBD-relevant Dem declaration while generating only the UDS data path.
    for general in graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "DemGeneral"))
    {
        // Fail closed: an absent or repeated value is not a declared no-OBD ECU.
        if value(graph, general, "DemOBDSupport", false) != Some("DEM_OBD_NO_OBD_SUPPORT") {
            return Err(reject(
                graph,
                general,
                "SERVICE_UNSUPPORTED",
                crate::product_message!(
                    "backend.integration.diagnostic.obd_relevant_ecu_unsupported"
                ),
            ));
        }
    }
    let mut sessions = BTreeSet::new();
    let mut timing = None;
    for session in graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "DcmDspSessionRow"))
    {
        let level = identifier(graph, session, "DcmDspSessionLevel")?;
        let pair = (
            timer(graph, session, "DcmDspSessionP2ServerMax")?,
            timer(graph, session, "DcmDspSessionP2StarServerMax")?,
        );
        if matches!(level, 1 | 3)
            && graph.text(session, "SHORT-NAME")
                != Some(if level == 1 {
                    "DCM_DEFAULT_SESSION"
                } else {
                    "DCM_EXTENDED_DIAGNOSTIC_SESSION"
                })
        {
            return Err(reject(
                graph,
                session,
                "DIAGNOSTIC_SESSION",
                crate::product_message!(
                    "backend.integration.diagnostic.standard_session_names_required"
                ),
            ));
        }
        if !matches!(level, 1..=3)
            || !sessions.insert(level)
            || timing.is_some_and(|expected| expected != pair)
        {
            return Err(reject(
                graph,
                session,
                "DIAGNOSTIC_SESSION",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_session_pair_required"
                ),
            ));
        }
        timing = Some(pair);
    }
    if !sessions.is_superset(&BTreeSet::from([1u16, 3u16])) {
        return Err(reject(
            graph,
            context,
            "DIAGNOSTIC_SESSION",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_session_pair_required"
            ),
        ));
    }
    // The session pair above guarantees the loop recorded the timing.
    let Some((p2_ms, p2_star_ms)) = timing else {
        return Err(reject(
            graph,
            context,
            "DIAGNOSTIC_SESSION",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_session_pair_required"
            ),
        ));
    };
    let protocol = one(graph, context, "DcmDslProtocolRow")?;
    let table = reference(graph, protocol, "DcmDslProtocolSIDTable")?;
    let services: Vec<_> = graph
        .descendants(table, "ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "DcmDsdService"))
        .collect();
    let mut service_rows = BTreeMap::new();
    let security_subfunctions = || {
        uds::containers(graph, "DcmDspSecurityRow")
            .into_iter()
            .filter_map(|row| {
                value(graph, row, "DcmDspSecurityLevel", false)
                    .and_then(|value| value.parse::<u8>().ok())
            })
            .filter(|level| (1..=63).contains(level))
            .flat_map(|level| [level * 2 - 1, level * 2])
            .collect()
    };
    for service in services {
        let id = value(graph, service, "DcmDsdSidTabServiceId", false)
            .and_then(|value| value.parse::<u8>().ok())
            .ok_or_else(|| {
                reject(
                    graph,
                    service,
                    "SERVICE_UNSUPPORTED",
                    crate::product_message!(
                        "backend.integration.diagnostic.diagnostic_service_identifier_invalid"
                    ),
                )
            })?;
        let expected_subfunctions = match id {
            0x10 => sessions.iter().map(|s| *s as u8).collect(),
            0x11 if !uds::containers(graph, "DcmDspEcuReset").is_empty() => BTreeSet::from([1, 3]),
            0x28 if !uds::containers(graph, "DcmDspComControl").is_empty() => {
                BTreeSet::from([0, 1, 2, 3])
            }
            0x14 | 0x22 | 0x2e => BTreeSet::new(),
            0x19 | 0x85 => BTreeSet::from([1u8, 2u8]),
            0x27 => security_subfunctions(),
            0x31 => BTreeSet::from([1u8, 2u8, 3u8]),
            0x3e => BTreeSet::from([0u8]),
            _ => {
                return Err(reject(
                    graph,
                    service,
                    "SERVICE_UNSUPPORTED",
                    crate::product_message!(
                        "backend.integration.diagnostic.diagnostic_read_only_services_required"
                    ),
                ));
            }
        };
        let subfunctions: Vec<_> = graph
            .descendants(service, "ECUC-CONTAINER-VALUE")
            .into_iter()
            .filter(|index| definition_is(graph, *index, "DcmDsdSubService"))
            .collect();
        let mut actual_subfunctions = BTreeSet::new();
        for subfunction in subfunctions {
            let id = value(graph, subfunction, "DcmDsdSubServiceId", false)
                .and_then(|value| value.parse::<u8>().ok())
                .ok_or_else(|| {
                    reject(
                        graph,
                        subfunction,
                        "SERVICE_UNSUPPORTED",
                        crate::product_message!(
                            "backend.integration.diagnostic.diagnostic_subfunction_invalid"
                        ),
                    )
                })?;
            if !actual_subfunctions.insert(id)
                || !matches!(
                    value(graph, subfunction, "DcmDsdSubServiceUsed", false),
                    Some("true" | "1")
                )
            {
                return Err(reject(
                    graph,
                    subfunction,
                    "SERVICE_UNSUPPORTED",
                    crate::product_message!(
                        "backend.integration.diagnostic.diagnostic_subfunction_enabled_unique_required"
                    ),
                ));
            }
        }
        let subfunctions_valid = if id == 0x19 && actual_subfunctions.contains(&4) {
            actual_subfunctions == BTreeSet::from([1, 2, 4])
        } else if matches!(id, 0x11 | 0x28) {
            !actual_subfunctions.is_empty() && actual_subfunctions.is_subset(&expected_subfunctions)
        } else if id == 0x31 {
            actual_subfunctions.contains(&1)
                && actual_subfunctions.is_subset(&expected_subfunctions)
        } else {
            actual_subfunctions == expected_subfunctions
        };
        let has_subfunctions = !matches!(id, 0x14 | 0x22 | 0x2e);
        if service_rows
            .insert(id, (service, actual_subfunctions))
            .is_some()
            || !subfunctions_valid
            || !matches!(
                value(graph, service, "DcmDsdServiceUsed", false),
                Some("true" | "1")
            )
            || match value(graph, service, "DcmDsdSidTabSubfuncAvail", false) {
                Some("true" | "1") => !has_subfunctions,
                Some("false" | "0") => has_subfunctions,
                _ => true,
            }
        {
            return Err(reject(
                graph,
                service,
                "SERVICE_UNSUPPORTED",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_read_only_profile_mismatch"
                ),
            ));
        }
    }
    if [0x10, 0x22, 0x3e]
        .iter()
        .any(|sid| !service_rows.contains_key(sid))
    {
        return Err(reject(
            graph,
            table,
            "SERVICE_UNSUPPORTED",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_service_table_incomplete"
            ),
        ));
    }
    if value(graph, protocol, "DcmDslProtocolType", false) != Some("DCM_UDS_ON_CAN")
        || !matches!(
            value(graph, protocol, "DcmDslProtocolRowUsed", false),
            Some("true" | "1")
        )
    {
        return Err(reject(
            graph,
            protocol,
            "SERVICE_UNSUPPORTED",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_physical_connection_required"
            ),
        ));
    }
    let general = one(graph, context, "CanTpGeneral")?;
    let padding = value(graph, general, "CanTpPaddingByte", false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|byte| u8::try_from(byte).ok())
        .ok_or_else(|| {
            reject(
                graph,
                general,
                "SERVICE_UNSUPPORTED",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_transport_behavior_unsupported"
                ),
            )
        })?;
    let mut connections = graph
        .descendants(protocol, "ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "DcmDslMainConnection"))
        .map(|connection| {
            inspect_connection(graph, protocol, connection, padding, (p2_ms, p2_star_ms))
        })
        .collect::<Result<Vec<_>, _>>()?;
    if connections.is_empty() {
        return Err(reject(
            graph,
            protocol,
            "DIAGNOSTIC_NOT_UNIQUE",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_transport_object_missing_or_duplicate"
            ),
        ));
    }
    let mut primary = connections.remove(0);
    primary.uds = uds::inspect(graph, protocol, service_rows, primary.buffer_bytes)?;
    primary.additional_connections = connections;
    Ok(primary)
}

pub(super) fn validate_connections(
    graph: &Graph,
    connections: &[&DiagnosticTransportContract],
) -> Result<(), Vec<PlanDiagnostic>> {
    for (direction, receive) in [("CanTpRxNSdu", true), ("CanTpTxNSdu", false)] {
        let mut used: BTreeSet<_> = connections
            .iter()
            .map(|tp| {
                if receive {
                    tp.rx_transport.as_str()
                } else {
                    tp.tx_transport.as_str()
                }
            })
            .collect();
        if receive {
            used.extend(connections.iter().flat_map(|tp| {
                tp.functional_receives
                    .iter()
                    .map(|rx| rx.rx_transport.as_str())
            }));
        }
        if let Some(unbound) = graph
            .of_kind("ECUC-CONTAINER-VALUE")
            .into_iter()
            .find(|index| {
                definition_is(graph, *index, direction)
                    && !used.contains(graph.elements[*index].object.as_str())
            })
        {
            return Err(reject(
                graph,
                unbound,
                "DIAGNOSTIC_REFERENCE",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_flow_control_routes_mismatch"
                ),
            ));
        }
    }
    let mut rx_sdu_ids = BTreeSet::new();
    let mut tx_sdu_ids = BTreeSet::new();
    let mut rx_pdu_ids = BTreeSet::new();
    let mut dcm_rx_ids = BTreeSet::new();
    let mut dcm_tx_ids = BTreeSet::new();
    let mut tx_pdu_ids = std::collections::BTreeMap::new();
    let mut tx_routes = std::collections::BTreeMap::new();
    let mut client_tx = BTreeSet::new();
    for tp in connections {
        if (tp.client.is_some()
            && (!client_tx.insert(&tp.tx_npdu) || tx_routes.contains_key(&tp.tx_npdu)))
            || (tp.client.is_none() && client_tx.contains(&tp.tx_npdu))
            || !rx_sdu_ids.insert(tp.receive_nsdu)
            || !tx_sdu_ids.insert(tp.transmit_nsdu)
            || !rx_pdu_ids.insert(tp.receive_npdu)
            || (tp.client.is_none() && !dcm_rx_ids.insert(tp.dcm_receive))
            || (tp.client.is_none() && !dcm_tx_ids.insert(tp.dcm_transmit))
            || tx_pdu_ids
                .insert(tp.transmit_npdu, &tp.tx_npdu)
                .is_some_and(|prior| prior != &tp.tx_npdu)
            || tx_routes
                .insert(&tp.tx_npdu, tp.transmit_npdu)
                .is_some_and(|prior| prior != tp.transmit_npdu)
        {
            return Err(reject(
                graph,
                graph.index(if tp.client.is_some() {
                    &tp.rx_transport
                } else {
                    &tp.dcm_connection
                })?,
                "DIAGNOSTIC_IDENTIFIER",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_flow_control_routes_mismatch"
                ),
            ));
        }
        for rx in &tp.functional_receives {
            if !rx_sdu_ids.insert(rx.rx_nsdu_id)
                || !rx_pdu_ids.insert(rx.rx_npdu_id)
                || !dcm_rx_ids.insert(rx.dcm_rx_id)
            {
                return Err(reject(
                    graph,
                    graph.index(&rx.dcm_rx)?,
                    "DIAGNOSTIC_IDENTIFIER",
                    crate::product_message!(
                        "backend.integration.diagnostic.diagnostic_flow_control_routes_mismatch"
                    ),
                ));
            }
        }
    }
    Ok(())
}

pub(super) fn inspect_clients(
    graph: &Graph,
    cdd: Option<&super::cdd::Cdd>,
) -> Result<Vec<DiagnosticTransportContract>, Vec<PlanDiagnostic>> {
    let Some((cdd, client)) = cdd.and_then(|c| c.client.as_ref().map(|client| (c, client))) else {
        return Ok(Vec::new());
    };
    let mut remaining = cdd.pdus.clone();
    let mut result = Vec::new();
    for channel in uds::containers(graph, "CanTpChannel") {
        let mut selected = false;
        for (kind, param) in [
            ("CanTpRxNSdu", "CanTpRxNSduRef"),
            ("CanTpTxNSdu", "CanTpTxNSduRef"),
        ] {
            selected |= graph
                .descendants(channel, "ECUC-CONTAINER-VALUE")
                .into_iter()
                .any(|entry| {
                    definition_is(graph, entry, kind)
                        && value(graph, entry, param, true)
                            .is_some_and(|path| cdd.pdus.contains(path))
                });
        }
        if !selected {
            continue;
        }
        let rx = reference(
            graph,
            child(graph, channel, "CanTpRxNSdu")?,
            "CanTpRxNSduRef",
        )?;
        let tx = reference(
            graph,
            child(graph, channel, "CanTpTxNSdu")?,
            "CanTpTxNSduRef",
        )?;
        let invalid = || {
            reject(
                graph,
                channel,
                "CDD_TP_CHANNEL",
                crate::product_message!("backend.integration.composition.contract_invalid", "code" => "CDD_TP_CHANNEL"),
            )
        };
        if !remaining.remove(&graph.elements[rx].object)
            || !remaining.remove(&graph.elements[tx].object)
        {
            return Err(invalid());
        }
        let buffer_bytes = value(graph, tx, "PduLength", false)
            .and_then(crate::definitions::unsigned_integer)
            .filter(|size| (8..=u32::from(u16::MAX)).contains(size))
            .ok_or_else(invalid)?;
        if buffer_bytes > u32::from(u8::MAX)
            && uds::containers(graph, "EcucPduCollection")
                .into_iter()
                .any(|collection| {
                    value(graph, collection, "PduLengthTypeEnum", false) == Some("UINT8")
                })
        {
            return Err(invalid());
        }
        let general = one(graph, channel, "CanTpGeneral")?;
        let padding = value(graph, general, "CanTpPaddingByte", false)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|byte| u8::try_from(byte).ok())
            .ok_or_else(invalid)?;
        result.push(physical_transport(
            graph,
            channel,
            [rx, tx],
            buffer_bytes,
            padding,
            Some(client.clone()),
        )?);
    }
    if !remaining.is_empty() || result.is_empty() {
        return Err(PlanDiagnostic::plan_premise(&client.prefix));
    }
    Ok(result)
}

fn inspect_connection(
    graph: &Graph,
    protocol: usize,
    context: usize,
    padding: u8,
    (p2_ms, p2_star_ms): (u32, u32),
) -> Result<DiagnosticTransportContract, Vec<PlanDiagnostic>> {
    let (functional, physical): (Vec<_>, Vec<_>) = graph
        .descendants(context, "ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "DcmDslProtocolRx"))
        .partition(|index| {
            value(graph, *index, "DcmDslProtocolRxAddrType", false) == Some("DCM_FUNCTIONAL_TYPE")
        });
    let [rx] = physical.as_slice() else {
        return Err(reject(
            graph,
            physical
                .get(1)
                .or(functional.first())
                .copied()
                .unwrap_or(context),
            "SERVICE_UNSUPPORTED",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_physical_connection_required"
            ),
        ));
    };
    let rx = *rx;
    let tx = child(graph, context, "DcmDslProtocolTx")?;
    let rx_sdu = reference(graph, rx, "DcmDslProtocolRxPduRef")?;
    let tx_sdu = reference(graph, tx, "DcmDslProtocolTxPduRef")?;
    let rx_buffer = reference(graph, protocol, "DcmDslProtocolRxBufferRef")?;
    let buffer_bytes = value(graph, rx_buffer, "DcmDslBufferSize", false)
        .and_then(crate::definitions::unsigned_integer)
        .filter(|size| (8..=u32::from(u16::MAX)).contains(size))
        .ok_or_else(|| {
            reject(
                graph,
                rx_buffer,
                "LENGTH_CONFLICT",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_buffer_capacity_mismatch"
                ),
            )
        })?;
    let pdu_length =
        |sdu| value(graph, sdu, "PduLength", false).and_then(crate::definitions::unsigned_integer);
    let tx_buffer = reference(graph, protocol, "DcmDslProtocolTxBufferRef")?;
    let tx_length = value(graph, tx_buffer, "DcmDslBufferSize", false)
        .and_then(crate::definitions::unsigned_integer);
    let width_overflow = buffer_bytes > u32::from(u8::MAX)
        && uds::containers(graph, "EcucPduCollection")
            .into_iter()
            .any(|collection| {
                value(graph, collection, "PduLengthTypeEnum", false) == Some("UINT8")
            });
    if tx_length != Some(buffer_bytes) || width_overflow {
        let owner = if width_overflow
            || (pdu_length(rx_sdu) == tx_length && pdu_length(tx_sdu) == tx_length)
        {
            rx_buffer
        } else {
            tx_buffer
        };
        return Err(reject(
            graph,
            owner,
            "LENGTH_CONFLICT",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_buffer_capacity_mismatch"
            ),
        ));
    }
    if !matches!(
        value(graph, protocol, "DcmSendRespPendOnRestart", false),
        Some("false" | "0")
    ) || value(graph, protocol, "DcmTimStrP2ServerAdjust", false) != Some("0")
        || value(graph, protocol, "DcmTimStrP2StarServerAdjust", false) != Some("0")
    {
        return Err(reject(
            graph,
            protocol,
            "SERVICE_UNSUPPORTED",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_transport_behavior_unsupported"
            ),
        ));
    }
    if p2_ms > u16::MAX as u32
        || p2_star_ms > (u16::MAX as u32 * 10)
        || p2_star_ms % 10 != 0
        || p2_star_ms < p2_ms
    {
        return Err(reject(
            graph,
            protocol,
            "DIAGNOSTIC_TIMING",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_response_timing_invalid"
            ),
        ));
    }

    let mut tp = physical_transport(
        graph,
        context,
        [rx_sdu, tx_sdu],
        buffer_bytes,
        padding,
        None,
    )?;
    tp.functional_receives = functional
        .into_iter()
        .map(|rx| inspect_functional_rx(graph, rx, graph.index(&tp.physical_channel)?))
        .collect::<Result<Vec<_>, _>>()?;
    tp.dcm_connection = graph.elements[context].object.clone();
    tp.dcm_rx = graph.elements[rx].object.clone();
    tp.dcm_tx = graph.elements[tx].object.clone();
    tp.dcm_receive = identifier(graph, rx, "DcmDslProtocolRxPduId")?;
    tp.dcm_transmit = identifier(graph, tx, "DcmDslTxConfirmationPduId")?;
    tp.p2_ms = p2_ms;
    tp.p2_star_ms = p2_star_ms;
    tp.max_did_to_read = graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "DcmDsp"))
        .find_map(|dsp| value(graph, dsp, "DcmDspMaxDidToRead", false))
        .map(|limit| {
            limit
                .parse::<u16>()
                .ok()
                .filter(|limit| *limit > 0)
                .ok_or_else(|| {
                    reject(
                        graph,
                        context,
                        "TARGET_PARAMETER_UNSUPPORTED",
                        crate::product_message!(
                            "backend.integration.configuration.fixed_target_policy_value_mismatch"
                        ),
                    )
                })
        })
        .transpose()?;
    Ok(tp)
}

// The historical request/response fields describe local Rx/Tx respectively.
// For a tester, the received frames are responses and the sent frames are requests.
fn physical_transport(
    graph: &Graph,
    context: usize,
    [rx_sdu, tx_sdu]: [usize; 2],
    buffer_bytes: u32,
    padding: u8,
    client: Option<super::cdd::TpClient>,
) -> Result<DiagnosticTransportContract, Vec<PlanDiagnostic>> {
    let pdu_length =
        |sdu| value(graph, sdu, "PduLength", false).and_then(crate::definitions::unsigned_integer);
    for sdu in [rx_sdu, tx_sdu] {
        if !definition_is(graph, sdu, "Pdu") || pdu_length(sdu) != Some(buffer_bytes) {
            return Err(reject(
                graph,
                sdu,
                "LENGTH_CONFLICT",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_nsdu_capacity_required"
                ),
            ));
        }
    }
    let rx_transport = nsdu_for(graph, rx_sdu, "Rx")?;
    let tx_transport = nsdu_for(graph, tx_sdu, "Tx")?;
    let cancel_tx = matches!(
        value(graph, tx_transport, "CanTpTc", false),
        Some("true" | "1")
    );
    for (transport, direction) in [(rx_transport, "Rx"), (tx_transport, "Tx")] {
        if value(
            graph,
            transport,
            &format!("CanTp{direction}AddressingFormat"),
            false,
        ) != Some("CANTP_STANDARD")
            || value(graph, transport, &format!("CanTp{direction}TaType"), false)
                != Some("CANTP_PHYSICAL")
            || value(
                graph,
                transport,
                &format!("CanTp{direction}PaddingActivation"),
                false,
            ) != Some("CANTP_ON")
            || (direction == "Rx"
                && (value(graph, transport, "CanTpSTmin", false) != Some("0")
                    || value(graph, transport, "CanTpRxWftMax", false) != Some("0")))
            || (direction == "Tx"
                && !(client.is_some() && cancel_tx)
                && !matches!(
                    value(graph, transport, "CanTpTc", false),
                    Some("false" | "0")
                ))
        {
            return Err(reject(
                graph,
                transport,
                "SERVICE_UNSUPPORTED",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_transport_sdu_profile_required"
                ),
            ));
        }
    }
    let rx_npdu_cfg = child(graph, rx_transport, "CanTpRxNPdu")?;
    let rx_block_size = value(graph, rx_transport, "CanTpBs", false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|size| u8::try_from(size).ok())
        .ok_or_else(|| {
            reject(
                graph,
                rx_transport,
                "SERVICE_UNSUPPORTED",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_transport_sdu_profile_required"
                ),
            )
        })?;
    let tx_npdu_cfg = child(graph, tx_transport, "CanTpTxNPdu")?;
    let rx_npdu = reference(graph, rx_npdu_cfg, "CanTpRxNPduRef")?;
    let tx_npdu = reference(graph, tx_npdu_cfg, "CanTpTxNPduRef")?;
    let tx_flow = child(graph, rx_transport, "CanTpTxFcNPdu")?;
    let rx_flow = child(graph, tx_transport, "CanTpRxFcNPdu")?;
    if reference(graph, tx_flow, "CanTpTxFcNPduRef")? != tx_npdu
        || reference(graph, rx_flow, "CanTpRxFcNPduRef")? != rx_npdu
    {
        return Err(reject(
            graph,
            rx_transport,
            "DIAGNOSTIC_REFERENCE",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_flow_control_routes_mismatch"
            ),
        ));
    }
    let request = can_link(graph, rx_npdu, true, None)?;
    let response = can_link(graph, tx_npdu, false, Some(request.physical_channel))?;
    if request.id == response.id {
        return Err(reject(
            graph,
            context,
            "CAN_ID_CONFLICT",
            crate::product_message!("backend.integration.diagnostic.diagnostic_routes_must_differ"),
        ));
    }

    let receive_npdu = identifier(graph, rx_npdu_cfg, "CanTpRxNPduId")?;
    let transmit_npdu = identifier(graph, tx_npdu_cfg, "CanTpTxNPduConfirmationPduId")?;
    // This bounded connection uses the same N-PDU for data and flow control.
    // The selected implementation has one receive and one confirmation entry.
    if receive_npdu != identifier(graph, rx_flow, "CanTpRxFcNPduId")?
        || transmit_npdu != identifier(graph, tx_flow, "CanTpTxFcNPduConfirmationPduId")?
    {
        return Err(reject(
            graph,
            context,
            "DIAGNOSTIC_IDENTIFIER",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_flow_control_routes_mismatch"
            ),
        ));
    }
    Ok(DiagnosticTransportContract {
        uds: uds::UdsContract::default(),
        client,
        cancel_tx,
        functional_receives: Vec::new(),
        dcm_connection: String::new(),
        rx_transport: graph.elements[rx_transport].object.clone(),
        tx_transport: graph.elements[tx_transport].object.clone(),
        rx_npdu_container: graph.elements[rx_npdu_cfg].object.clone(),
        dcm_rx: String::new(),
        dcm_tx: String::new(),
        additional_connections: Vec::new(),
        physical_channel: graph.elements[request.physical_channel].object.clone(),
        can_if_rx_pdu: graph.elements[request.can_if_pdu].object.clone(),
        can_if_tx_pdu: graph.elements[response.can_if_pdu].object.clone(),
        rx_sdu: graph.elements[rx_sdu].object.clone(),
        tx_sdu: graph.elements[tx_sdu].object.clone(),
        rx_npdu: graph.elements[rx_npdu].object.clone(),
        tx_npdu: graph.elements[tx_npdu].object.clone(),
        request_can_id: request.id & super::can_id::EXTENDED_MAX,
        request_extended: request.id & super::can_id::EXTENDED != 0,
        request_accepts_fd: request.accepts_fd,
        response_can_id: response.id & super::can_id::EXTENDED_MAX,
        response_extended: response.id & super::can_id::EXTENDED != 0,
        request_fd: request.id & super::can_id::FD != 0,
        response_fd: response.id & super::can_id::FD != 0,
        rx_wire_objects: request.wire_objects,
        tx_wire_objects: response.wire_objects,
        rx_max_dl: request.length,
        rx_min_dl: request.minimum,
        tx_dl: response.length,
        padding,
        rx_block_size,
        request_can_if_handle: request.handle,
        response_can_if_handle: response.handle,
        p2_ms: 0,
        p2_star_ms: 0,
        s3_ms: 5000,
        n_ar_ms: transport_timer(graph, rx_transport, "CanTpNar")?,
        n_br_ms: transport_timer(graph, rx_transport, "CanTpNbr")?,
        n_cr_ms: transport_timer(graph, rx_transport, "CanTpNcr")?,
        n_as_ms: transport_timer(graph, tx_transport, "CanTpNas")?,
        n_bs_ms: transport_timer(graph, tx_transport, "CanTpNbs")?,
        n_cs_ms: transport_timer(graph, tx_transport, "CanTpNcs")?,
        buffer_bytes,
        receive_nsdu: identifier(graph, rx_transport, "CanTpRxNSduId")?,
        transmit_nsdu: identifier(graph, tx_transport, "CanTpTxNSduId")?,
        receive_npdu,
        transmit_npdu,
        dcm_receive: 0,
        dcm_transmit: 0,
        max_did_to_read: None,
    })
}
fn inspect_functional_rx(
    graph: &Graph,
    rx: usize,
    channel: usize,
) -> Result<FunctionalReception, Vec<PlanDiagnostic>> {
    let sdu = reference(graph, rx, "DcmDslProtocolRxPduRef")?;
    let transport = nsdu_for(graph, sdu, "Rx")?;
    let unsupported = || {
        reject(
            graph,
            transport,
            "SERVICE_UNSUPPORTED",
            crate::product_message!(
                "backend.integration.diagnostic.diagnostic_functional_single_frame_required"
            ),
        )
    };
    let max_payload = value(graph, sdu, "PduLength", false)
        .and_then(crate::definitions::unsigned_integer)
        .filter(|length| (1..=7).contains(length))
        .ok_or_else(unsupported)?;
    if value(graph, transport, "CanTpRxTaType", false) != Some("CANTP_FUNCTIONAL")
        || value(graph, transport, "CanTpRxPaddingActivation", false) != Some("CANTP_ON")
        || ["CanTpBs", "CanTpSTmin", "CanTpRxWftMax"]
            .iter()
            .any(|parameter| {
                value(graph, transport, parameter, false)
                    .is_some_and(|configured| configured != "0")
            })
        || graph
            .descendants(transport, "ECUC-CONTAINER-VALUE")
            .into_iter()
            .any(|entry| definition_is(graph, entry, "CanTpTxFcNPdu"))
    {
        return Err(unsupported());
    }
    let npdu_container = child(graph, transport, "CanTpRxNPdu")?;
    let npdu = reference(graph, npdu_container, "CanTpRxNPduRef")?;
    let link = can_link(graph, npdu, true, Some(channel))?;
    let format = value(graph, transport, "CanTpRxAddressingFormat", false);
    let standard = link.id == 0x7df && format == Some("CANTP_STANDARD");
    let extended = (link.id & (super::can_id::EXTENDED | 0x03ff0000))
        == (super::can_id::EXTENDED | 0x00db0000)
        && matches!(format, Some("CANTP_NORMALFIXED" | "CANTP_STANDARD"));
    if (!standard && !extended) || link.id & super::can_id::FD != 0 || link.length != 8 {
        return Err(unsupported());
    }
    Ok(FunctionalReception {
        rx_sdu: graph.elements[sdu].object.clone(),
        rx_transport: graph.elements[transport].object.clone(),
        rx_npdu: graph.elements[npdu].object.clone(),
        rx_npdu_container: graph.elements[npdu_container].object.clone(),
        dcm_rx: graph.elements[rx].object.clone(),
        can_if_pdu: graph.elements[link.can_if_pdu].object.clone(),
        can_id: link.id,
        can_if_handle: link.handle,
        rx_npdu_id: identifier(graph, npdu_container, "CanTpRxNPduId")?,
        rx_nsdu_id: identifier(graph, transport, "CanTpRxNSduId")?,
        dcm_rx_id: identifier(graph, rx, "DcmDslProtocolRxPduId")?,
        n_br_ms: transport_timer(graph, transport, "CanTpNbr")?,
        max_payload,
    })
}

fn identifier(graph: &Graph, context: usize, parameter: &str) -> Result<u16, Vec<PlanDiagnostic>> {
    value(graph, context, parameter, false)
        .and_then(|value| value.parse::<u16>().ok())
        .ok_or_else(|| {
            reject(
                graph,
                context,
                "DIAGNOSTIC_IDENTIFIER",
                crate::product_message!(
                    "backend.integration.diagnostic.diagnostic_service_identifier_invalid"
                ),
            )
        })
}
