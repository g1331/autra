use super::component::{SignalType, milliseconds};
use super::graph::Graph;
use super::schedule::{definition_is, value, values};
use super::{DiagnosticCategory, PlanDiagnostic};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct SignalChannel {
    #[serde(skip)]
    pub(in crate::integration) mapping_set: String,
    #[serde(skip)]
    pub(in crate::integration) application_type: String,
    #[serde(skip)]
    pub(in crate::integration) implementation_type: String,
    #[serde(skip)]
    pub(in crate::integration) network_from_com_spec: bool,
    pub port: String,
    pub system_signal: String,
    pub signal: String,
    pub signal_mapping: String,
    pub system_pdu: String,
    pub global_pdu: String,
    pub com_signal: String,
    pub com_pdu: String,
    pub frame: String,
    pub trigger: String,
    pub can_if_pdu: String,
    pub can_id: u32,
    pub extended: bool,
    pub accepts_fd: bool,
    pub fd: bool,
    pub can_if_handle: u16,
    pub receive: bool,
    pub dlc: u8,
    pub start_bit: u16,
    pub bit_length: u16,
    pub big_endian: bool,
    pub native_type: String,
    pub initial_value: i64,
    #[serde(skip)]
    pub(in crate::integration) array_initial: Vec<u8>,
    #[serde(skip)]
    pub(in crate::integration) queue_length: Option<u16>,
    #[serde(skip)]
    pub(in crate::integration) group_member: Option<GroupMember>,
    pub pdu_length: u8,
    pub frame_mapping: String,
    pub frame_start_bit: u16,
    pub frame_big_endian: bool,
    pub frame_offset: u8,
    pub unused_byte: u8,
    pub deadline_ms: Option<u32>,
    pub transmit_period_ms: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale_factor: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale_offset: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct GroupMember {
    pub group: String,
    pub mapping: String,
    pub field: String,
}

impl SignalChannel {
    pub(in crate::integration) fn encoded_id(&self) -> u32 {
        super::can_id::encoded(self.can_id, self.extended)
            | if self.fd && !self.accepts_fd {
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
            "backend.integration.communication.communication_relationship_correct"
        ),
    )]
}

fn one(
    graph: &Graph,
    context: usize,
    found: Vec<usize>,
    code: &str,
) -> Result<usize, Vec<PlanDiagnostic>> {
    if found.len() == 1 {
        Ok(found[0])
    } else {
        Err(reject(
            graph,
            context,
            code,
            crate::product_message!(
                "backend.integration.communication.communication_relationship_missing_or_ambiguous"
            ),
        ))
    }
}

fn containers(graph: &Graph, kind: &str) -> Vec<usize> {
    graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, kind))
        .collect()
}

pub(in crate::integration) fn check_trigger(
    graph: &Graph,
    trigger: usize,
    pdu: usize,
    signal: Option<usize>,
    receive: bool,
) -> Result<usize, Vec<PlanDiagnostic>> {
    let direction = if receive { "IN" } else { "OUT" };
    let channel = graph
        .ancestor(trigger, "CAN-PHYSICAL-CHANNEL")
        .ok_or_else(|| {
            reject(
                graph,
                trigger,
                "SIGNAL_MAPPING",
                crate::product_message!(
                    "backend.integration.communication.frame_trigger_physical_can_channel_missing"
                ),
            )
        })?;
    let reference = one(
        graph,
        trigger,
        graph.descendants(trigger, "PDU-TRIGGERING-REF"),
        "SIGNAL_MAPPING",
    )?;
    let pdu_trigger = graph.index(&graph.elements[reference].text)?;
    if graph.target(pdu_trigger, "I-PDU-REF") != Some(pdu)
        || graph.ancestor(pdu_trigger, "CAN-PHYSICAL-CHANNEL") != Some(channel)
    {
        return Err(reject(
            graph,
            trigger,
            "SIGNAL_MAPPING",
            crate::product_message!(
                "backend.integration.communication.frame_trigger_pdu_or_channel_mismatch"
            ),
        ));
    }
    for (owner, tag) in [(trigger, "FRAME-PORT-REF"), (pdu_trigger, "I-PDU-PORT-REF")] {
        let reference = one(
            graph,
            owner,
            graph.descendants(owner, tag),
            "DIRECTION_CONFLICT",
        )?;
        let port = graph.index(&graph.elements[reference].text)?;
        if graph.text(port, "COMMUNICATION-DIRECTION") != Some(direction) {
            return Err(reject(
                graph,
                port,
                "DIRECTION_CONFLICT",
                crate::product_message!(
                    "backend.integration.communication.frame_pdu_port_direction_conflict"
                ),
            ));
        }
        let connector = graph
            .ancestor(port, "CAN-COMMUNICATION-CONNECTOR")
            .ok_or_else(|| {
                reject(
                    graph,
                    port,
                    "SIGNAL_MAPPING",
                    crate::product_message!(
                        "backend.integration.communication.communication_port_can_connector_missing"
                    ),
                )
            })?;
        let channel_connectors = graph.descendants(channel, "COMMUNICATION-CONNECTOR-REF");
        if channel_connectors.len() != 1
            || graph.elements[channel_connectors[0]].text != graph.elements[connector].object
        {
            return Err(reject(
                graph,
                port,
                "SIGNAL_MAPPING",
                crate::product_message!(
                    "backend.integration.communication.communication_port_channel_connector_mismatch"
                ),
            ));
        }
    }
    if let Some(signal) = signal {
        let signal_trigger = one(
            graph,
            pdu_trigger,
            graph
                .descendants(pdu_trigger, "I-SIGNAL-TRIGGERING-REF")
                .into_iter()
                .filter_map(|reference| graph.objects.get(&graph.elements[reference].text).copied())
                .filter(|target| graph.target(*target, "I-SIGNAL-REF") == Some(signal))
                .collect(),
            "SIGNAL_MAPPING",
        )?;
        if graph.ancestor(signal_trigger, "CAN-PHYSICAL-CHANNEL") != Some(channel) {
            return Err(reject(
                graph,
                signal_trigger,
                "SIGNAL_MAPPING",
                crate::product_message!(
                    "backend.integration.communication.pdu_trigger_signal_or_channel_mismatch"
                ),
            ));
        }
        let reference = one(
            graph,
            signal_trigger,
            graph.descendants(signal_trigger, "I-SIGNAL-PORT-REF"),
            "DIRECTION_CONFLICT",
        )?;
        let port = graph.index(&graph.elements[reference].text)?;
        if graph.text(port, "COMMUNICATION-DIRECTION") != Some(direction) {
            return Err(reject(
                graph,
                port,
                "DIRECTION_CONFLICT",
                crate::product_message!(
                    "backend.integration.communication.signal_port_channel_direction_mismatch"
                ),
            ));
        }
    } else if !graph
        .descendants(pdu_trigger, "I-SIGNAL-TRIGGERING-REF")
        .is_empty()
    {
        return Err(reject(
            graph,
            pdu_trigger,
            "SIGNAL_MAPPING",
            crate::product_message!(
                "backend.integration.communication.diagnostic_npdu_sr_signal_trigger_forbidden"
            ),
        ));
    }
    Ok(channel)
}

struct SignalBinding<'a> {
    port: &'a super::component::DataPort,
    implementation: &'a str,
    system_signal: usize,
    group: Option<(usize, usize, usize, &'a str)>,
}

fn source_bindings<'a>(
    graph: &Graph,
    system: usize,
    port: &'a super::component::DataPort,
    instance: &str,
) -> Result<Vec<SignalBinding<'a>>, Vec<PlanDiagnostic>> {
    let context = graph.index(&port.path)?;
    let is_group = !port.record_members.is_empty();
    let tag = if is_group {
        "SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING"
    } else {
        "SENDER-RECEIVER-TO-SIGNAL-MAPPING"
    };
    let mapping = one(
        graph,
        context,
        graph
            .descendants(system, tag)
            .into_iter()
            .filter(|mapping| {
                graph
                    .descendants(*mapping, "CONTEXT-PORT-REF")
                    .iter()
                    .any(|reference| graph.elements[*reference].text == port.path)
            })
            .collect(),
        "SIGNAL_MAPPING",
    )?;
    let iref = one(
        graph,
        mapping,
        graph.children(mapping, "DATA-ELEMENT-IREF"),
        "SIGNAL_MAPPING",
    )?;
    if graph.text(iref, "CONTEXT-COMPONENT-REF") != Some(instance)
        || graph.text(iref, "TARGET-DATA-PROTOTYPE-REF") != Some(port.element.as_str())
        || (!is_group
            && graph.text(mapping, "COMMUNICATION-DIRECTION")
                != Some(if port.read { "IN" } else { "OUT" }))
    {
        return Err(field(
            graph,
            mapping,
            "DIRECTION_CONFLICT",
            "DATA-ELEMENT-IREF",
        ));
    }
    if !is_group {
        let system_signal = graph
            .target(mapping, "SYSTEM-SIGNAL-REF")
            .ok_or_else(|| field(graph, mapping, "SIGNAL_MAPPING", "SYSTEM-SIGNAL-REF"))?;
        return Ok(vec![SignalBinding {
            port,
            implementation: &port.implementation_type,
            system_signal,
            group: None,
        }]);
    }
    let invalid = || field(graph, mapping, "COM_GROUP_MAPPING", "SIGNAL-GROUP-REF");
    let system_group = graph
        .target(mapping, "SIGNAL-GROUP-REF")
        .ok_or_else(invalid)?;
    let signal_group = one(
        graph,
        mapping,
        graph
            .of_kind("I-SIGNAL-GROUP")
            .into_iter()
            .filter(|group| graph.target(*group, "SYSTEM-SIGNAL-GROUP-REF") == Some(system_group))
            .collect(),
        "COM_GROUP_MAPPING",
    )?;
    let group_mapping = one(
        graph,
        mapping,
        graph
            .of_kind("I-SIGNAL-TO-I-PDU-MAPPING")
            .into_iter()
            .filter(|row| graph.target(*row, "I-SIGNAL-GROUP-REF") == Some(signal_group))
            .collect(),
        "COM_GROUP_MAPPING",
    )?;
    let configuration = one(
        graph,
        mapping,
        containers(graph, "ComSignalGroup")
            .into_iter()
            .filter(|group| {
                value(graph, *group, "ComSystemTemplateSignalGroupRef", true)
                    == Some(graph.elements[group_mapping].object.as_str())
            })
            .collect(),
        "COM_GROUP_MAPPING",
    )?;
    let record_mappings = graph.descendants(mapping, "SENDER-REC-RECORD-ELEMENT-MAPPING");
    let system_members = graph.descendants(system_group, "SYSTEM-SIGNAL-REF");
    let signal_members = graph.descendants(signal_group, "I-SIGNAL-REF");
    let configured_members = graph
        .descendants(configuration, "ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, "ComGroupSignal"))
        .count();
    let count = port.record_members.len();
    if configured_members != count
        || record_mappings.len() != count
        || system_members.len() != count
        || signal_members.len() != count
        || graph
            .text(group_mapping, "UPDATE-INDICATION-BIT-POSITION")
            .is_some()
        || !graph
            .descendants(signal_group, "DATA-TRANSFORMATION-REF-CONDITIONAL")
            .is_empty()
    {
        return Err(invalid());
    }
    let mut used = BTreeSet::new();
    port.record_members
        .iter()
        .map(|member| {
            let row = one(
                graph,
                mapping,
                record_mappings
                    .iter()
                    .copied()
                    .filter(|row| {
                        match (
                            graph.text(*row, "APPLICATION-RECORD-ELEMENT-REF"),
                            graph.text(*row, "IMPLEMENTATION-RECORD-ELEMENT-REF"),
                        ) {
                            (Some(path), None) => path == member.application_path,
                            (None, Some(path)) => path == member.implementation_path,
                            _ => false,
                        }
                    })
                    .collect(),
                "COM_GROUP_MAPPING",
            )?;
            if [
                "COMPLEX-TYPE-MAPPING",
                "SENDER-TO-SIGNAL-TEXT-TABLE-MAPPING",
                "SIGNAL-TO-RECEIVER-TEXT-TABLE-MAPPING",
            ]
            .iter()
            .any(|tag| !graph.children(row, tag).is_empty())
            {
                return Err(invalid());
            }
            let signal = graph.target(row, "SYSTEM-SIGNAL-REF").ok_or_else(invalid)?;
            if !used.insert(signal)
                || !system_members.iter().any(|reference| {
                    graph.elements[*reference].text == graph.elements[signal].object
                })
            {
                return Err(invalid());
            }
            Ok(SignalBinding {
                port,
                implementation: &member.implementation_type,
                system_signal: signal,
                group: Some((configuration, group_mapping, signal_group, &member.field)),
            })
        })
        .collect()
}

pub(in crate::integration) fn inspect_ports(
    graph: &Graph,
    ports: &[super::component::DataPort],
    instance: &str,
    runnables: &[super::composition::Runnable],
) -> Result<Vec<SignalChannel>, Vec<PlanDiagnostic>> {
    let Some(system) = graph
        .of_kind("SYSTEM")
        .into_iter()
        .find(|index| graph.text(*index, "CATEGORY") == Some("ECU_EXTRACT"))
    else {
        return Err(reject(
            graph,
            graph.context()?,
            "SIGNAL_MAPPING",
            crate::product_message!(
                "backend.integration.communication.communication_relationship_missing_or_ambiguous"
            ),
        ));
    };
    let mut channels = Vec::new();
    let mut frame_identities = std::collections::BTreeMap::new();
    let mut bindings = Vec::new();
    for port in ports {
        bindings.extend(source_bindings(graph, system, port, instance)?);
    }
    for SignalBinding {
        port,
        implementation,
        system_signal,
        group,
    } in bindings
    {
        let signal = one(
            graph,
            system_signal,
            graph
                .of_kind("I-SIGNAL")
                .into_iter()
                .filter(|signal| graph.target(*signal, "SYSTEM-SIGNAL-REF") == Some(system_signal))
                .collect(),
            "SIGNAL_MAPPING",
        )?;
        if let Some((_, group_mapping, signal_group, _)) = group
            && (!graph
                .descendants(signal_group, "I-SIGNAL-REF")
                .iter()
                .any(|reference| graph.elements[*reference].text == graph.elements[signal].object)
                || graph.target(group_mapping, "I-SIGNAL-REF").is_some())
        {
            return Err(field(
                graph,
                signal_group,
                "COM_GROUP_MAPPING",
                "I-SIGNAL-REF",
            ));
        }
        if !graph.descendants(signal, "DATA-TRANSFORMATIONS").is_empty() {
            return Err(vec![graph.diagnostic(
                signal,
                DiagnosticCategory::Unsupported,
                "TRANSFORMER_UNSUPPORTED",
                crate::product_message!("backend.integration.communication.communication_signal_transformer_present"),
                crate::product_message!("backend.integration.communication.untransformed_integer_communication_profile_required"),
            )]);
        }
        let implementation = SignalType::read(graph, graph.index(implementation)?)?;
        // TPS_SYST_02001/02006 select the source before checking the representation.
        // The selected ComSpecs have no network override. Their implementation type
        // already comes from the owning InternalBehavior's DataTypeMap.
        let network = match graph.text(signal, "DATA-TYPE-POLICY") {
            Some("NETWORK-REPRESENTATION-FROM-COM-SPEC") => implementation,
            None | Some("LEGACY" | "OVERRIDE") => SignalType::read(graph, signal)?,
            _ => return Err(field(graph, signal, "TYPE_CONFLICT", "DATA-TYPE-POLICY")),
        };
        if implementation != network {
            return Err(field(
                graph,
                signal,
                "TYPE_CONFLICT",
                "NETWORK-REPRESENTATION-PROPS",
            ));
        }
        let bit_length = number(graph.text(signal, "LENGTH"))
            .filter(|width| network.accepts_width(*width))
            .ok_or_else(|| field(graph, signal, "LENGTH_CONFLICT", "LENGTH"))?;
        let signal_mapping = one(
            graph,
            signal,
            graph
                .of_kind("I-SIGNAL-TO-I-PDU-MAPPING")
                .into_iter()
                .filter(|mapping| graph.target(*mapping, "I-SIGNAL-REF") == Some(signal))
                .collect(),
            "SIGNAL_MAPPING",
        )?;
        let pdu = graph
            .ancestor(signal_mapping, "I-SIGNAL-I-PDU")
            .ok_or_else(|| {
                reject(
                    graph,
                    signal_mapping,
                    "SIGNAL_MAPPING",
                    crate::product_message!(
                        "backend.integration.communication.signal_mapping_owning_ipdu_missing"
                    ),
                )
            })?;
        if group.is_some_and(|(_, group_mapping, _, _)| !graph.within(group_mapping, pdu)) {
            return Err(field(
                graph,
                signal_mapping,
                "COM_GROUP_MAPPING",
                "I-SIGNAL-GROUP-REF",
            ));
        }
        let array = network.native == "uint8_n";
        let (start_bit, big_endian) = if array {
            let position = number(graph.text(signal_mapping, "START-POSITION"))
                .filter(|position| position % 8 == 0)
                .ok_or_else(|| field(graph, signal_mapping, "LENGTH_CONFLICT", "START-POSITION"))?;
            if graph.text(signal_mapping, "PACKING-BYTE-ORDER") != Some("OPAQUE") {
                return Err(field(
                    graph,
                    signal_mapping,
                    "TYPE_CONFLICT",
                    "PACKING-BYTE-ORDER",
                ));
            }
            (position, false)
        } else {
            mapping_position(graph, signal_mapping)?
        };
        let pdu_length = payload_length(graph, pdu, "LENGTH")?;
        if occupied_bits(start_bit, bit_length, big_endian)
            .any(|bit| bit >= u32::from(pdu_length) * 8)
        {
            return Err(field(
                graph,
                signal_mapping,
                "LENGTH_CONFLICT",
                "START-POSITION",
            ));
        }
        let frame_mapping = one(
            graph,
            pdu,
            graph
                .of_kind("PDU-TO-FRAME-MAPPING")
                .into_iter()
                .filter(|mapping| graph.target(*mapping, "PDU-REF") == Some(pdu))
                .collect(),
            "SIGNAL_MAPPING",
        )?;
        let frame = graph.ancestor(frame_mapping, "CAN-FRAME").ok_or_else(|| {
            reject(
                graph,
                frame_mapping,
                "SIGNAL_MAPPING",
                crate::product_message!(
                    "backend.integration.communication.pdu_mapping_owning_can_frame_missing"
                ),
            )
        })?;
        let dlc = payload_length(graph, frame, "FRAME-LENGTH")?;
        let (frame_start_bit, frame_big_endian) = mapping_position(graph, frame_mapping)?;
        let mut frame_bits = BTreeSet::new();
        let frame_mappings = graph.descendants(frame, "PDU-TO-FRAME-MAPPING");
        for mapping in &frame_mappings {
            let target = graph
                .target(*mapping, "PDU-REF")
                .ok_or_else(|| field(graph, *mapping, "SIGNAL_MAPPING", "PDU-REF"))?;
            let (start, big) = mapping_position(graph, *mapping)?;
            let length = payload_length(graph, target, "LENGTH")?;
            if start % 8 != if big { 7 } else { 0 } {
                return Err(field(graph, *mapping, "LENGTH_CONFLICT", "START-POSITION"));
            }
            for bit in occupied_bits(start, u16::from(length) * 8, big) {
                if bit >= u32::from(dlc) * 8 {
                    return Err(field(graph, *mapping, "LENGTH_CONFLICT", "START-POSITION"));
                }
                if !frame_bits.insert(bit) {
                    return Err(field(
                        graph,
                        *mapping,
                        "PDU_FRAME_OVERLAP",
                        "START-POSITION",
                    ));
                }
            }
        }
        // The selected CanIf profile has one I-PDU route per frame.
        if frame_mappings.len() != 1 {
            return Err(field(
                graph,
                frame_mapping,
                "PDU_FRAME_MULTIPLEX_UNSUPPORTED",
                "PDU-REF",
            ));
        }
        let frame_offset = (frame_start_bit / 8) as u8;
        let trigger = one(
            graph,
            frame,
            graph
                .of_kind("CAN-FRAME-TRIGGERING")
                .into_iter()
                .filter(|trigger| graph.target(*trigger, "FRAME-REF") == Some(frame))
                .collect(),
            "SIGNAL_MAPPING",
        )?;
        let physical_channel = check_trigger(graph, trigger, pdu, Some(signal), port.read)?;
        let can_id = super::can_id::trigger_id(graph, trigger).ok_or_else(|| {
            reject(
                graph,
                trigger,
                "CAN_ID_CONFLICT",
                crate::product_message!(
                    "backend.integration.communication.classical_can_identifier_or_format_invalid"
                ),
            )
        })?;
        if !super::can_id::wire_length(can_id, dlc) {
            return Err(field(graph, frame, "LENGTH_CONFLICT", "FRAME-LENGTH"));
        }
        if frame_identities
            .insert((physical_channel, port.read, can_id), trigger)
            .is_some_and(|previous| previous != trigger)
        {
            return Err(reject(
                graph,
                trigger,
                "CAN_ID_CONFLICT",
                crate::product_message!(
                    "backend.integration.communication.sr_channels_physical_can_identifier_conflict"
                ),
            ));
        }
        let frame_port_ref = one(
            graph,
            trigger,
            graph.descendants(trigger, "FRAME-PORT-REF"),
            "DIRECTION_CONFLICT",
        )?;
        let frame_port = graph.index(&graph.elements[frame_port_ref].text)?;
        if graph.text(frame_port, "COMMUNICATION-DIRECTION")
            != Some(if port.read { "IN" } else { "OUT" })
        {
            return Err(reject(
                graph,
                frame_port,
                "DIRECTION_CONFLICT",
                crate::product_message!(
                    "backend.integration.communication.frame_port_swc_com_direction_mismatch"
                ),
            ));
        }
        let com_signal = one(
            graph,
            signal_mapping,
            containers(
                graph,
                if group.is_some() {
                    "ComGroupSignal"
                } else {
                    "ComSignal"
                },
            )
            .into_iter()
            .filter(|signal| {
                group.is_none_or(|(owner, _, _, _)| graph.within(*signal, owner))
                    && value(graph, *signal, "ComSystemTemplateSystemSignalRef", true)
                        == Some(graph.elements[signal_mapping].object.as_str())
            })
            .collect(),
            "SIGNAL_MAPPING",
        )?;
        let configured = group.map_or(com_signal, |(owner, _, _, _)| owner);
        for (name, matches) in [
            (
                "ComBitPosition",
                number(value(graph, com_signal, "ComBitPosition", false)) == Some(start_bit),
            ),
            (
                "ComBitSize",
                match network.native {
                    "uint8_n" => value(graph, com_signal, "ComBitSize", false).is_none(),
                    "float32" => value(graph, com_signal, "ComBitSize", false)
                        .is_none_or(|value| number(Some(value)) == Some(bit_length)),
                    _ => number(value(graph, com_signal, "ComBitSize", false)) == Some(bit_length),
                },
            ),
            (
                "ComSignalLength",
                !array || {
                    number(value(graph, com_signal, "ComSignalLength", false))
                        == Some(bit_length / 8)
                },
            ),
            (
                "ComSignalType",
                value(graph, com_signal, "ComSignalType", false)
                    .is_some_and(|name| name.eq_ignore_ascii_case(network.native)),
            ),
            (
                "ComSignalEndianness",
                value(graph, com_signal, "ComSignalEndianness", false)
                    == Some(if array {
                        "OPAQUE"
                    } else if big_endian {
                        "BIG_ENDIAN"
                    } else {
                        "LITTLE_ENDIAN"
                    }),
            ),
            (
                "ComTransferProperty",
                matches!(
                    value(graph, configured, "ComTransferProperty", false),
                    Some("PENDING")
                ) || (!port.read
                    && value(graph, configured, "ComTransferProperty", false) == Some("TRIGGERED")),
            ),
        ] {
            if !matches {
                return Err(field(graph, com_signal, "TYPE_CONFLICT", name));
            }
        }
        let invalid_initial = || {
            field(
                graph,
                com_signal,
                "INIT_VALUE_REQUIRED",
                "ComSignalInitValue",
            )
        };
        let initial = value(graph, com_signal, "ComSignalInitValue", false);
        let (initial_value, array_initial) = if array {
            let length = usize::from(bit_length / 8);
            let bytes = match initial {
                Some(text) => text
                    .split_ascii_whitespace()
                    .map(str::parse::<u8>)
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|_| invalid_initial())?,
                None => vec![0; length],
            };
            if bytes.len() != length {
                return Err(invalid_initial());
            }
            (0, bytes)
        } else {
            (
                initial
                    .and_then(|text| network.constant(text, bit_length))
                    .ok_or_else(invalid_initial)?,
                Vec::new(),
            )
        };
        let pdu_reference = if group.is_some() {
            "ComIPduSignalGroupRef"
        } else {
            "ComIPduSignalRef"
        };
        let com_pdu = one(
            graph,
            com_signal,
            containers(graph, "ComIPdu")
                .into_iter()
                .filter(|pdu| {
                    values(graph, *pdu, pdu_reference, true)
                        .contains(&graph.elements[configured].object.as_str())
                })
                .collect(),
            "SIGNAL_MAPPING",
        )?;
        if value(graph, com_pdu, "ComIPduDirection", false)
            != Some(if port.read { "RECEIVE" } else { "SEND" })
        {
            return Err(reject(
                graph,
                com_pdu,
                "DIRECTION_CONFLICT",
                crate::product_message!(
                    "backend.integration.communication.com_ipdu_direction_or_signal_membership_mismatch"
                ),
            ));
        }
        let global_pdu = value(graph, com_pdu, "ComPduIdRef", true)
            .and_then(|path| graph.objects.get(path).copied())
            .ok_or_else(|| {
                reject(
                    graph,
                    com_pdu,
                    "SIGNAL_MAPPING",
                    crate::product_message!("backend.integration.communication.com_ipdu_canonical_ecuc_pdu_reference_not_unique"),
                )
            })?;
        if !definition_is(graph, global_pdu, "Pdu")
            || number(value(graph, global_pdu, "PduLength", false)) != Some(u16::from(pdu_length))
        {
            return Err(reject(
                graph,
                global_pdu,
                "LENGTH_CONFLICT",
                crate::product_message!(
                    "backend.integration.communication.canonical_ecuc_pdu_length_mismatch"
                ),
            ));
        }
        if super::can_id::pdu_trigger_reference(graph, global_pdu)?
            .is_some_and(|reference| !super::can_id::trigger_references(graph, trigger, reference))
        {
            return Err(reject(
                graph,
                global_pdu,
                "SIGNAL_MAPPING",
                crate::product_message!(
                    "backend.integration.communication.frame_trigger_pdu_or_channel_mismatch"
                ),
            ));
        }
        let can_prefix = if port.read {
            "CanIfRxPdu"
        } else {
            "CanIfTxPdu"
        };
        let can_if = one(
            graph,
            global_pdu,
            containers(graph, &format!("{can_prefix}Cfg"))
                .into_iter()
                .filter(|pdu| {
                    value(graph, *pdu, &format!("{can_prefix}Ref"), true)
                        == Some(graph.elements[global_pdu].object.as_str())
                })
                .collect(),
            "SIGNAL_MAPPING",
        )?;
        let Some((_, accepts_fd)) = super::can_id::pdu_id(graph, can_if, port.read)
            .filter(|(id, dual)| super::can_id::accepts(*id, *dual, can_id))
        else {
            return Err(reject(
                graph,
                can_if,
                "CAN_ID_CONFLICT",
                crate::product_message!(
                    "backend.integration.communication.canif_identifier_or_addressing_type_mismatch"
                ),
            ));
        };
        let can_handle = value(graph, can_if, &format!("{can_prefix}Id"), false)
            .and_then(|value| value.parse::<u16>().ok())
            .ok_or_else(|| {
                reject(
                    graph,
                    can_if,
                    "CAN_ID_CONFLICT",
                    crate::product_message!(
                        "backend.integration.communication.canif_pdu_handle_missing_or_out_of_range"
                    ),
                )
            })?;
        // The Rx data length check is enabled per PDU (SWS_CANIF_00026, 00902).
        if port.read
            && (number(value(graph, can_if, "CanIfRxPduDataLength", false))
                != Some(u16::from(pdu_length))
                || !matches!(
                    value(graph, can_if, "CanIfRxPduDataLengthCheck", false),
                    Some("true" | "1")
                ))
        {
            return Err(reject(
                graph,
                can_if,
                "LENGTH_CONFLICT",
                crate::product_message!("backend.integration.communication.signal_rx_dlc_required"),
            ));
        }
        let deadline = if port.read {
            let timeout = super::com::time(value(graph, configured, "ComTimeout", false));
            if !matches!(
                value(graph, configured, "ComRxDataTimeoutAction", false),
                None | Some("NONE")
            ) || timeout.is_none()
                || (port.queue_length.is_none() && timeout != port.alive_timeout_ms)
            {
                return Err(reject(
                    graph,
                    configured,
                    "TIMEOUT_CONFLICT",
                    crate::product_message!(
                        "backend.integration.communication.rx_timing_or_action_contract_mismatch"
                    ),
                ));
            }
            port.alive_timeout_ms.or(timeout.filter(|ms| *ms != 0))
        } else {
            // The selected Tx PDUs have no transmission deadline monitoring (SWS_Com_00333).
            if value(graph, configured, "AutraComTimeoutEventRef", true).is_some()
                || ["ComTimeout", "ComFirstTimeout"].into_iter().any(|name| {
                    value(graph, configured, name, false)
                        .is_some_and(|text| !super::composition::zero_seconds(text))
                })
            {
                return Err(reject(
                    graph,
                    configured,
                    "TIMEOUT_CONFLICT",
                    crate::product_message!(
                        "backend.integration.communication.tx_deadline_monitoring_unsupported"
                    ),
                ));
            }
            None
        };
        let (transmit_period, unused_byte) = if port.read {
            (None, 0)
        } else {
            let mode = one(
                graph,
                com_pdu,
                graph
                    .descendants(com_pdu, "ECUC-CONTAINER-VALUE")
                    .into_iter()
                    .filter(|index| definition_is(graph, *index, "ComTxMode"))
                    .collect(),
                "PERIOD_ALARM_CONFLICT",
            )?;
            let kind = value(graph, mode, "ComTxModeMode", false);
            let cyclic = matches!(kind, Some("PERIODIC" | "MIXED"));
            let interval = value(graph, mode, "ComTxModeTimePeriod", false);
            let period = interval.and_then(milliseconds);
            let triggered =
                value(graph, configured, "ComTransferProperty", false) == Some("TRIGGERED");
            if !matches!(kind, Some("DIRECT" | "MIXED" | "PERIODIC" | "NONE"))
                || (cyclic && period.is_none())
                || (!cyclic && interval.is_some())
                || (kind == Some("PERIODIC")
                    && !runnables
                        .iter()
                        .any(|r| r.path == port.runnable && period == r.period_ms))
                || (triggered && !matches!(kind, Some("DIRECT" | "MIXED")))
            {
                return Err(reject(
                    graph,
                    mode,
                    "PERIOD_ALARM_CONFLICT",
                    crate::product_message!(
                        "backend.integration.communication.com_transmit_application_period_mismatch"
                    ),
                ));
            }
            let tx = one(
                graph,
                com_pdu,
                graph
                    .descendants(com_pdu, "ECUC-CONTAINER-VALUE")
                    .into_iter()
                    .filter(|index| definition_is(graph, *index, "ComTxIPdu"))
                    .collect(),
                "SIGNAL_MAPPING",
            )?;
            let unused = number(value(graph, tx, "ComTxIPduUnusedAreasDefault", false))
                .and_then(|value| u8::try_from(value).ok())
                .ok_or_else(|| field(graph, tx, "TYPE_CONFLICT", "ComTxIPduUnusedAreasDefault"))?;
            (period, unused)
        };
        let (scale_factor, scale_offset, unit) =
            extract_signal_scaling(graph, signal, system_signal);
        channels.push(SignalChannel {
            mapping_set: port.mapping_set.clone(),
            application_type: port.application_type.clone(),
            implementation_type: port.implementation_type.clone(),
            network_from_com_spec: graph.text(signal, "DATA-TYPE-POLICY")
                == Some("NETWORK-REPRESENTATION-FROM-COM-SPEC"),
            port: port.path.clone(),
            system_signal: graph.elements[system_signal].object.clone(),
            signal: graph.elements[signal].object.clone(),
            signal_mapping: graph.elements[signal_mapping].object.clone(),
            system_pdu: graph.elements[pdu].object.clone(),
            global_pdu: graph.elements[global_pdu].object.clone(),
            com_signal: graph.elements[com_signal].object.clone(),
            com_pdu: graph.elements[com_pdu].object.clone(),
            frame: graph.elements[frame].object.clone(),
            trigger: graph.elements[trigger].object.clone(),
            can_if_pdu: graph.elements[can_if].object.clone(),
            can_id: can_id & super::can_id::EXTENDED_MAX,
            extended: can_id & super::can_id::EXTENDED != 0,
            accepts_fd,
            fd: can_id & super::can_id::FD != 0,
            can_if_handle: can_handle,
            receive: port.read,
            dlc,
            start_bit,
            bit_length,
            big_endian,
            native_type: network.native.into(),
            initial_value,
            array_initial,
            queue_length: port.queue_length,
            group_member: group.map(|(owner, mapping, _, field)| GroupMember {
                group: graph.elements[owner].object.clone(),
                mapping: graph.elements[mapping].object.clone(),
                field: field.to_owned(),
            }),
            pdu_length,
            frame_mapping: graph.elements[frame_mapping].object.clone(),
            frame_start_bit,
            frame_big_endian,
            frame_offset,
            unused_byte,
            deadline_ms: deadline,
            transmit_period_ms: transmit_period,
            scale_factor,
            scale_offset,
            unit,
        });
    }
    channels.sort_by(|left, right| left.port.cmp(&right.port));
    Ok(channels)
}

pub(in crate::integration) fn field(
    graph: &Graph,
    index: usize,
    code: &str,
    name: &str,
) -> Vec<PlanDiagnostic> {
    reject(
        graph,
        index,
        code,
        crate::product_message!("backend.integration.communication.invalid_signal_layout_field", "field" => name),
    )
}

fn number(value: Option<&str>) -> Option<u16> {
    u16::try_from(crate::definitions::integer(value?).ok()?).ok()
}

fn payload_length(graph: &Graph, object: usize, tag: &str) -> Result<u8, Vec<PlanDiagnostic>> {
    graph
        .text(object, tag)
        .and_then(|value| value.parse::<u8>().ok())
        .filter(|length| (1..=64).contains(length))
        .ok_or_else(|| field(graph, object, "LENGTH_CONFLICT", tag))
}

pub(in crate::integration) fn mapping_position(
    graph: &Graph,
    object: usize,
) -> Result<(u16, bool), Vec<PlanDiagnostic>> {
    let start = number(graph.text(object, "START-POSITION"))
        .ok_or_else(|| field(graph, object, "LENGTH_CONFLICT", "START-POSITION"))?;
    let big_endian = match graph.text(object, "PACKING-BYTE-ORDER") {
        Some("MOST-SIGNIFICANT-BYTE-FIRST") => true,
        Some("MOST-SIGNIFICANT-BYTE-LAST") => false,
        _ => return Err(field(graph, object, "TYPE_CONFLICT", "PACKING-BYTE-ORDER")),
    };
    Ok((start, big_endian))
}

/// AUTOSAR System Template R24-11, TPS_SYST_01068/01069, figures 6.10–6.12.
pub(super) fn occupied_bits(
    start: u16,
    length: u16,
    big_endian: bool,
) -> impl Iterator<Item = u32> {
    let first = u32::from(if big_endian { start ^ 7 } else { start });
    (first..first + u32::from(length)).map(move |bit| if big_endian { bit ^ 7 } else { bit })
}

pub(in crate::integration) fn validate_layouts(
    graph: &Graph,
    channels: &[SignalChannel],
) -> Result<(), Vec<PlanDiagnostic>> {
    struct Layout<'a> {
        first: &'a SignalChannel,
        mapped: BTreeSet<&'a str>,
        members: BTreeSet<&'a str>,
        groups: BTreeSet<&'a str>,
        deadline_ms: Option<u32>,
    }
    let mut pdus = BTreeMap::new();
    let mut owners = BTreeMap::new();
    for signal in channels {
        let index = graph.index(&signal.signal_mapping)?;
        let Layout {
            first,
            mapped,
            members,
            groups,
            deadline_ms,
        } = pdus
            .entry(signal.com_pdu.as_str())
            .or_insert_with(|| Layout {
                first: signal,
                mapped: BTreeSet::new(),
                members: BTreeSet::new(),
                groups: BTreeSet::new(),
                deadline_ms: None,
            });
        if first.system_pdu != signal.system_pdu || first.receive != signal.receive {
            return Err(field(graph, index, "SIGNAL_MAPPING", "I-SIGNAL-REF"));
        }
        if let Some(previous) = owners.insert(&signal.system_pdu, &signal.com_pdu)
            && previous != &signal.com_pdu
        {
            return Err(field(graph, index, "SIGNAL_MAPPING", "I-SIGNAL-REF"));
        }
        // SWS_Com_00291 uses the shortest nonzero deadline for all signals
        // without update bits. Different monitored deadlines would make the
        // RTE mark a port expired before its configured alive timeout.
        if let Some(timeout) = signal.deadline_ms.filter(|timeout| *timeout != 0)
            && *deadline_ms.get_or_insert(timeout) != timeout
        {
            return Err(field(
                graph,
                graph.index(&signal.com_signal)?,
                "COM_SHARED_DEADLINE",
                "ComTimeout",
            ));
        }
        mapped.insert(signal.signal_mapping.as_str());
        if let Some(member) = &signal.group_member {
            mapped.insert(member.mapping.as_str());
            groups.insert(member.group.as_str());
        } else {
            members.insert(signal.com_signal.as_str());
        }
    }
    for (
        path,
        Layout {
            first,
            mapped,
            members,
            groups,
            ..
        },
    ) in pdus
    {
        let com_pdu = graph.index(path)?;
        let actual = values(graph, com_pdu, "ComIPduSignalRef", true);
        let actual_groups = values(graph, com_pdu, "ComIPduSignalGroupRef", true);
        if groups.len() != actual_groups.len()
            || !actual_groups.iter().all(|group| groups.contains(group))
        {
            return Err(field(
                graph,
                com_pdu,
                "SIGNAL_MAPPING",
                "ComIPduSignalGroupRef",
            ));
        }
        if members.len() != actual.len()
            || !actual.into_iter().all(|member| members.contains(member))
        {
            return Err(field(graph, com_pdu, "SIGNAL_MAPPING", "ComIPduSignalRef"));
        }
        let mappings =
            graph.descendants(graph.index(&first.system_pdu)?, "I-SIGNAL-TO-I-PDU-MAPPING");
        let mut used = BTreeSet::new();
        for mapping in &mappings {
            if graph.target(*mapping, "I-SIGNAL-GROUP-REF").is_some() {
                continue;
            }
            let signal = graph
                .target(*mapping, "I-SIGNAL-REF")
                .ok_or_else(|| field(graph, *mapping, "SIGNAL_MAPPING", "I-SIGNAL-REF"))?;
            let length = number(graph.text(signal, "LENGTH"))
                .filter(|length| (1..=u16::from(first.pdu_length) * 8).contains(length))
                .ok_or_else(|| field(graph, signal, "LENGTH_CONFLICT", "LENGTH"))?;
            let (start, big_endian) = if graph.text(*mapping, "PACKING-BYTE-ORDER")
                == Some("OPAQUE")
            {
                let start = number(graph.text(*mapping, "START-POSITION"))
                    .ok_or_else(|| field(graph, *mapping, "LENGTH_CONFLICT", "START-POSITION"))?;
                (start, false)
            } else {
                mapping_position(graph, *mapping)?
            };
            for bit in occupied_bits(start, length, big_endian) {
                if bit >= u32::from(first.pdu_length) * 8 {
                    return Err(field(graph, *mapping, "LENGTH_CONFLICT", "START-POSITION"));
                }
                if !used.insert(bit) {
                    return Err(field(
                        graph,
                        *mapping,
                        "CAN_SIGNAL_OVERLAP",
                        "START-POSITION",
                    ));
                }
            }
        }
        for mapping in mappings {
            if !mapped.contains(graph.elements[mapping].object.as_str()) {
                return Err(field(graph, mapping, "SIGNAL_MAPPING", "I-SIGNAL-REF"));
            }
        }
    }
    Ok(())
}

fn extract_signal_scaling(
    graph: &Graph,
    signal: usize,
    system_signal: usize,
) -> (Option<f64>, Option<f64>, Option<String>) {
    // 1. Prefer explicit DBC provenance scaling stored in <I-SIGNAL><ADMIN-DATA><SDGS><SDG GID="DbcSource">.
    let mut factor: Option<f64> = None;
    let mut offset: Option<f64> = None;
    let mut unit: Option<String> = None;
    for sdg in graph.descendants(signal, "SDG") {
        if graph.elements[sdg]
            .attributes
            .get("GID")
            .map(String::as_str)
            != Some("DbcSource")
        {
            continue;
        }
        for sd in graph.descendants(sdg, "SD") {
            let Some(gid) = graph.elements[sd].attributes.get("GID").map(String::as_str) else {
                continue;
            };
            let raw = graph.elements[sd].text.trim();
            match gid {
                "factor" => {
                    if let Ok(v) = raw.parse::<f64>()
                        && v.is_finite()
                    {
                        factor = Some(v);
                    }
                }
                "offset" => {
                    if let Ok(v) = raw.parse::<f64>()
                        && v.is_finite()
                    {
                        offset = Some(v);
                    }
                }
                "unit" if !raw.is_empty() => {
                    unit = Some(raw.to_owned());
                }
                _ => {}
            }
        }
    }

    // 2. Fallback to standard AUTOSAR COMPU-METHOD / UNIT referenced from I-SIGNAL or SYSTEM-SIGNAL.
    if factor.is_none() && offset.is_none() && unit.is_none() {
        let compu = graph
            .descendants(signal, "COMPU-METHOD-REF")
            .into_iter()
            .chain(graph.descendants(system_signal, "COMPU-METHOD-REF"))
            .find_map(|r| graph.objects.get(&graph.elements[r].text).copied());
        if let Some(compu_idx) = compu {
            if let Some(unit_ref) = graph.descendants(compu_idx, "UNIT-REF").first() {
                let raw_path = graph.elements[*unit_ref].text.trim();
                let display = graph
                    .objects
                    .get(raw_path)
                    .and_then(|&u| {
                        graph
                            .text(u, "DISPLAY-NAME")
                            .or_else(|| graph.text(u, "SHORT-NAME"))
                    })
                    .or_else(|| raw_path.rsplit('/').next())
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                if let Some(d) = display {
                    unit = Some(d.to_owned());
                }
            }
            let coeffs = graph
                .descendants(compu_idx, "COMPU-INTERNAL-TO-PHYS")
                .into_iter()
                .flat_map(|dir| graph.descendants(dir, "COMPU-RATIONAL-COEFFS"))
                .next()
                .or_else(|| {
                    graph
                        .descendants(compu_idx, "COMPU-RATIONAL-COEFFS")
                        .into_iter()
                        .next()
                });
            if let Some(coeffs) = coeffs {
                let nums: Vec<f64> = graph
                    .children(coeffs, "COMPU-NUMERATOR")
                    .into_iter()
                    .flat_map(|c| graph.children(c, "V"))
                    .filter_map(|v| graph.elements[v].text.trim().parse::<f64>().ok())
                    .filter(|v| v.is_finite())
                    .collect();
                let dens: Vec<f64> = graph
                    .children(coeffs, "COMPU-DENOMINATOR")
                    .into_iter()
                    .flat_map(|c| graph.children(c, "V"))
                    .filter_map(|v| graph.elements[v].text.trim().parse::<f64>().ok())
                    .filter(|v| v.is_finite())
                    .collect();
                let denom = dens.first().copied().unwrap_or(1.0);
                if denom.abs() > f64::EPSILON {
                    if let Some(&n0) = nums.first() {
                        offset = Some(n0 / denom);
                    }
                    if let Some(&n1) = nums.get(1) {
                        factor = Some(n1 / denom);
                    }
                }
            }
        }
    }

    let trivial_identity = unit.is_none()
        && factor.is_none_or(|f| (f - 1.0).abs() <= f64::EPSILON)
        && offset.is_none_or(|o| o.abs() <= f64::EPSILON);
    if trivial_identity {
        (None, None, None)
    } else {
        (factor, offset, unit)
    }
}

/// Route producers and handle validation use each PDU once, even for a shared payload.
pub(in crate::integration) fn pdus(
    channels: &[SignalChannel],
) -> impl Iterator<Item = &SignalChannel> {
    let mut seen = BTreeSet::new();
    channels
        .iter()
        .filter(move |signal| seen.insert(signal.com_pdu.as_str()))
}

#[cfg(test)]
mod tests {
    use super::extract_signal_scaling;
    use crate::integration::InputSource;
    use crate::integration::graph::Graph;

    #[test]
    fn compu_method_prefers_internal_to_phys_over_phys_to_internal() {
        let arxml = r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0">
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Compu</SHORT-NAME>
      <ELEMENTS>
        <UNIT>
          <SHORT-NAME>KphUnit</SHORT-NAME>
          <DISPLAY-NAME>km/h</DISPLAY-NAME>
        </UNIT>
        <COMPU-METHOD>
          <SHORT-NAME>SpeedMethod</SHORT-NAME>
          <CATEGORY>LINEAR</CATEGORY>
          <UNIT-REF DEST="UNIT">/Compu/KphUnit</UNIT-REF>
          <COMPU-PHYS-TO-INTERNAL>
            <COMPU-SCALES>
              <COMPU-SCALE>
                <COMPU-RATIONAL-COEFFS>
                  <COMPU-NUMERATOR><V>400</V><V>10</V></COMPU-NUMERATOR>
                  <COMPU-DENOMINATOR><V>1</V></COMPU-DENOMINATOR>
                </COMPU-RATIONAL-COEFFS>
              </COMPU-SCALE>
            </COMPU-SCALES>
          </COMPU-PHYS-TO-INTERNAL>
          <COMPU-INTERNAL-TO-PHYS>
            <COMPU-SCALES>
              <COMPU-SCALE>
                <COMPU-RATIONAL-COEFFS>
                  <COMPU-NUMERATOR><V>-400</V><V>1</V></COMPU-NUMERATOR>
                  <COMPU-DENOMINATOR><V>10</V></COMPU-DENOMINATOR>
                </COMPU-RATIONAL-COEFFS>
              </COMPU-SCALE>
            </COMPU-SCALES>
          </COMPU-INTERNAL-TO-PHYS>
        </COMPU-METHOD>
      </ELEMENTS>
    </AR-PACKAGE>
    <AR-PACKAGE>
      <SHORT-NAME>Extract</SHORT-NAME>
      <ELEMENTS>
        <I-SIGNAL>
          <SHORT-NAME>SpeedKphSignal</SHORT-NAME>
          <NETWORK-REPRESENTATION-PROPS>
            <SW-DATA-DEF-PROPS-VARIANTS>
              <SW-DATA-DEF-PROPS-CONDITIONAL>
                <COMPU-METHOD-REF DEST="COMPU-METHOD">/Compu/SpeedMethod</COMPU-METHOD-REF>
              </SW-DATA-DEF-PROPS-CONDITIONAL>
            </SW-DATA-DEF-PROPS-VARIANTS>
          </NETWORK-REPRESENTATION-PROPS>
          <SYSTEM-SIGNAL-REF DEST="SYSTEM-SIGNAL">/Extract/SpeedKphSystemSignal</SYSTEM-SIGNAL-REF>
        </I-SIGNAL>
        <SYSTEM-SIGNAL>
          <SHORT-NAME>SpeedKphSystemSignal</SHORT-NAME>
        </SYSTEM-SIGNAL>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>"#;
        let source = InputSource::new("compu.arxml", arxml.as_bytes().to_vec()).unwrap();
        let catalog = crate::definitions::DefinitionCatalog::builtin().unwrap();
        let graph = Graph::from_catalog_target_scope(&[source], &catalog).unwrap();
        let sig = *graph.objects.get("/Extract/SpeedKphSignal").unwrap();
        let sys = *graph.objects.get("/Extract/SpeedKphSystemSignal").unwrap();
        let (factor, offset, unit) = extract_signal_scaling(&graph, sig, sys);
        assert_eq!(factor, Some(0.1));
        assert_eq!(offset, Some(-40.0));
        assert_eq!(unit.as_deref(), Some("km/h"));
    }
}
