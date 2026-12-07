use super::{DbcExportBundle, DbcExportReport, ExportedDbcChannel, WrittenDbcFile};
use crate::Workspace;
use crate::arxml::safe_path;
use crate::message::LocalizedText;
use roxmltree::{Document, Node};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

const EXTENDED_ID_FLAG: u32 = 0x8000_0000;
const DEFAULT_NOMINAL_BITRATE: u32 = 500_000;
const DEFAULT_FD_DATA_BITRATE: u32 = 2_000_000;
const VECTOR_XXX: &str = "Vector__XXX";

#[derive(Default)]
struct SignalInfo {
    short_name: String,
    bit_length: u16,
    initial_value: i64,
    base_type_ref: Option<String>,
    meta: BTreeMap<String, String>,
}

#[derive(Default)]
struct SignalMappingInfo {
    mapping_path: String,
    i_signal_ref: String,
    start_position: u16,
    big_endian: bool,
}

#[derive(Default)]
struct PduInfo {
    length: u8,
    mappings: Vec<SignalMappingInfo>,
}

#[derive(Default)]
struct FrameInfo {
    short_name: String,
    frame_length: u8,
    pdu_ref: Option<String>,
    pdu_dest: Option<String>,
    meta: BTreeMap<String, String>,
}

#[derive(Default)]
struct ComSignalInfo {
    com_signal_path: String,
    mapping_ref: Option<String>,
    bit_position: Option<u16>,
    bit_size: Option<u16>,
    big_endian: Option<bool>,
    signed: Option<bool>,
    init_value: Option<i64>,
    timeout_ms: Option<u32>,
}

#[derive(Default)]
struct ComPduInfo {
    direction_send: Option<bool>,
    tx_period_ms: Option<u32>,
    signal_refs: Vec<String>,
}

#[derive(Default)]
struct CanControllerBaud {
    nominal_bps: Option<u32>,
    fd_bps: Option<u32>,
}

struct FrameTriggeringInfo {
    frame_ref: String,
    frame_port_refs: Vec<String>,
    can_id: u32,
    extended: bool,
    fd: bool,
}

struct ClusterInfo {
    short_name: String,
    nominal_bitrate: u32,
    meta: BTreeMap<String, String>,
    triggerings: Vec<FrameTriggeringInfo>,
}

struct ExportSignal {
    name: String,
    start_bit: u16,
    bit_length: u16,
    big_endian: bool,
    signed: bool,
    factor: String,
    offset: String,
    min: String,
    max: String,
    unit: String,
    receivers: Vec<String>,
    initial_value: i64,
    timeout_ms: Option<u32>,
    comment: Option<String>,
}

struct ExportFrame {
    name: String,
    can_id: u32,
    extended: bool,
    fd: bool,
    dlc: u8,
    transmitter: String,
    cycle_time_ms: Option<u32>,
    comment: Option<String>,
    signals: Vec<ExportSignal>,
}

pub fn export_workspace_dbc(workspace: &Workspace) -> Result<DbcExportBundle, LocalizedText> {
    let documents = workspace.source_documents();
    if documents.is_empty() {
        return Err(crate::product_message!("backend.dbc.export_no_channels"));
    }

    let mut parsed_docs = Vec::with_capacity(documents.len());
    for (file_name, xml) in &documents {
        let doc = Document::parse(xml).map_err(|err| {
            crate::product_message!(
                "backend.dbc.export_xml_parse_failed",
                "file" => file_name,
                "detail" => err.to_string()
            )
        })?;
        parsed_docs.push(doc);
    }

    let mut ecu_name = String::new();
    let mut ecu_node_override: Option<String> = None;
    let mut frame_port_dirs: BTreeMap<String, String> = BTreeMap::new();
    let mut signal_port_timeouts: BTreeMap<String, u32> = BTreeMap::new();
    let mut base_type_signed: BTreeMap<String, bool> = BTreeMap::new();
    let mut signals: BTreeMap<String, SignalInfo> = BTreeMap::new();
    let mut pdus: BTreeMap<String, PduInfo> = BTreeMap::new();
    let mut frames: BTreeMap<String, FrameInfo> = BTreeMap::new();
    let mut clusters: Vec<ClusterInfo> = Vec::new();
    let mut com_signals_by_mapping: BTreeMap<String, ComSignalInfo> = BTreeMap::new();
    let mut com_signal_to_pdu: BTreeMap<String, (Option<bool>, Option<u32>)> = BTreeMap::new();
    let mut can_controllers: Vec<CanControllerBaud> = Vec::new();

    for doc in &parsed_docs {
        collect_arxml_index(
            doc.root_element(),
            "",
            &mut ecu_name,
            &mut ecu_node_override,
            &mut frame_port_dirs,
            &mut signal_port_timeouts,
            &mut base_type_signed,
            &mut signals,
            &mut pdus,
            &mut frames,
            &mut clusters,
            &mut com_signals_by_mapping,
            &mut com_signal_to_pdu,
            &mut can_controllers,
        );
    }

    if ecu_name.is_empty() {
        ecu_name = "Ecu".to_owned();
    }
    let local_ecu_node = sanitize_dbc_ident(ecu_node_override.as_deref().unwrap_or(&ecu_name));

    let mut exported_channels = Vec::new();
    let mut used_file_names = BTreeSet::new();

    for (cluster_idx, cluster) in clusters.into_iter().enumerate() {
        let channel_name = cluster
            .meta
            .get("channelName")
            .filter(|v| !v.trim().is_empty())
            .cloned()
            .unwrap_or_else(|| cluster.short_name.clone());

        let mut exported_frames = Vec::new();
        let mut used_msg_names = BTreeSet::new();
        let mut nodes = BTreeSet::new();
        nodes.insert(local_ecu_node.clone());
        if let Some(saved_nodes) = cluster.meta.get("nodes") {
            for raw in saved_nodes.split(',') {
                let trimmed = raw.trim();
                if !trimmed.is_empty() && trimmed != VECTOR_XXX {
                    nodes.insert(sanitize_dbc_ident(trimmed));
                }
            }
        }

        let mut fd_enabled = false;
        let mut total_signals = 0u32;

        for trig in cluster.triggerings {
            let Some(frame) = frames.get(&trig.frame_ref) else {
                continue;
            };
            // Skip N-PDU diagnostic frames (UDS / CanTp), only export I-SIGNAL-I-PDU frames.
            if frame.pdu_dest.as_deref() == Some("N-PDU") {
                continue;
            }
            let Some(pdu_ref) = &frame.pdu_ref else {
                continue;
            };
            let Some(pdu) = pdus.get(pdu_ref) else {
                continue;
            };

            let mut is_tx = false;
            let mut is_rx = false;
            for port_ref in &trig.frame_port_refs {
                if let Some(dir) = frame_port_dirs.get(port_ref) {
                    if dir == "OUT" {
                        is_tx = true;
                    } else if dir == "IN" {
                        is_rx = true;
                    }
                }
            }

            // Cross-check ComIPdu direction & Tx cycle period via signal mappings.
            let mut com_tx_period: Option<u32> = None;
            for mapping in &pdu.mappings {
                if let Some(com_sig) = com_signals_by_mapping.get(&mapping.mapping_path)
                    && let Some((dir_send, tx_ms)) = com_signal_to_pdu.get(&com_sig.com_signal_path)
                {
                    if let Some(send) = dir_send {
                        if *send {
                            is_tx = true;
                        } else {
                            is_rx = true;
                        }
                    }
                    if tx_ms.is_some() {
                        com_tx_period = *tx_ms;
                    }
                }
            }

            if trig.fd || frame.frame_length > 8 {
                fd_enabled = true;
            }

            let raw_msg_name = frame
                .meta
                .get("messageName")
                .filter(|v| !v.trim().is_empty())
                .cloned()
                .unwrap_or_else(|| {
                    frame
                        .short_name
                        .strip_suffix("Frame")
                        .unwrap_or(&frame.short_name)
                        .to_owned()
                });
            let msg_name = unique_dbc_ident(&raw_msg_name, &mut used_msg_names);

            let transmitter = if is_tx && !is_rx {
                local_ecu_node.clone()
            } else {
                let candidate = frame
                    .meta
                    .get("transmitter")
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty() && *s != VECTOR_XXX)
                    .map(sanitize_dbc_ident)
                    .filter(|s| s != &local_ecu_node);
                if let Some(tx_node) = candidate {
                    nodes.insert(tx_node.clone());
                    tx_node
                } else {
                    VECTOR_XXX.to_owned()
                }
            };

            let cycle_time_ms = com_tx_period
                .or_else(|| {
                    frame
                        .meta
                        .get("cycleTimeMs")
                        .and_then(|v| v.parse::<u32>().ok())
                })
                .filter(|ms| *ms > 0);

            let mut used_sig_names = BTreeSet::new();
            let mut export_signals = Vec::new();
            for mapping in &pdu.mappings {
                let Some(sig) = signals.get(&mapping.i_signal_ref) else {
                    continue;
                };
                let com_sig = com_signals_by_mapping.get(&mapping.mapping_path);
                let start_bit = com_sig
                    .and_then(|c| c.bit_position)
                    .unwrap_or(mapping.start_position);
                let bit_length = com_sig.and_then(|c| c.bit_size).unwrap_or(sig.bit_length);
                let big_endian = com_sig
                    .and_then(|c| c.big_endian)
                    .unwrap_or(mapping.big_endian);
                let signed = com_sig
                    .and_then(|c| c.signed)
                    .or_else(|| {
                        sig.base_type_ref
                            .as_ref()
                            .and_then(|r| base_type_signed.get(r).copied())
                    })
                    .unwrap_or(false);
                let initial_value = com_sig
                    .and_then(|c| c.init_value)
                    .unwrap_or(sig.initial_value);
                let timeout_ms = com_sig
                    .and_then(|c| c.timeout_ms)
                    .or_else(|| signal_port_timeouts.get(&sig.short_name).copied())
                    .filter(|ms| *ms > 0);

                let raw_sig_name = sig
                    .meta
                    .get("signalName")
                    .filter(|v| !v.trim().is_empty())
                    .cloned()
                    .unwrap_or_else(|| {
                        sig.short_name
                            .strip_suffix("Signal")
                            .unwrap_or(&sig.short_name)
                            .to_owned()
                    });
                let sig_name = unique_dbc_ident(&raw_sig_name, &mut used_sig_names);

                let mut receivers: Vec<String> = sig
                    .meta
                    .get("receivers")
                    .map(|raw| {
                        raw.split(',')
                            .map(str::trim)
                            .filter(|s| !s.is_empty() && *s != VECTOR_XXX)
                            .map(sanitize_dbc_ident)
                            .collect()
                    })
                    .unwrap_or_default();

                if is_tx && !is_rx {
                    receivers.retain(|r| r != &local_ecu_node);
                } else if is_rx && !receivers.iter().any(|r| r == &local_ecu_node) {
                    receivers.push(local_ecu_node.clone());
                }

                // Deduplicate receivers while keeping stable order and registering nodes.
                let mut seen_rx = BTreeSet::new();
                receivers.retain(|r| seen_rx.insert(r.clone()));
                for r in &receivers {
                    if r != VECTOR_XXX {
                        nodes.insert(r.clone());
                    }
                }
                if receivers.is_empty() {
                    receivers.push(VECTOR_XXX.to_owned());
                }

                let factor = sig
                    .meta
                    .get("factor")
                    .filter(|v| is_valid_dbc_number(v))
                    .cloned()
                    .unwrap_or_else(|| "1".to_owned());
                let offset = sig
                    .meta
                    .get("offset")
                    .filter(|v| is_valid_dbc_number(v))
                    .cloned()
                    .unwrap_or_else(|| "0".to_owned());
                let min = sig
                    .meta
                    .get("min")
                    .filter(|v| is_valid_dbc_number(v))
                    .cloned()
                    .unwrap_or_else(|| "0".to_owned());
                let max = sig
                    .meta
                    .get("max")
                    .filter(|v| is_valid_dbc_number(v))
                    .cloned()
                    .unwrap_or_else(|| "0".to_owned());
                let unit = sig.meta.get("unit").cloned().unwrap_or_default();
                let comment = sig.meta.get("comment").cloned().filter(|c| !c.is_empty());

                total_signals += 1;
                export_signals.push(ExportSignal {
                    name: sig_name,
                    start_bit,
                    bit_length,
                    big_endian,
                    signed,
                    factor,
                    offset,
                    min,
                    max,
                    unit,
                    receivers,
                    initial_value,
                    timeout_ms,
                    comment,
                });
            }

            // Sort signals deterministically by start_bit then name.
            export_signals.sort_by(|a, b| {
                a.start_bit
                    .cmp(&b.start_bit)
                    .then_with(|| a.name.cmp(&b.name))
            });

            let dlc = if frame.frame_length > 0 {
                frame.frame_length
            } else {
                pdu.length
            };

            exported_frames.push(ExportFrame {
                name: msg_name,
                can_id: trig.can_id,
                extended: trig.extended,
                fd: trig.fd || dlc > 8,
                dlc,
                transmitter,
                cycle_time_ms,
                comment: frame.meta.get("comment").cloned().filter(|c| !c.is_empty()),
                signals: export_signals,
            });
        }

        if exported_frames.is_empty() {
            continue;
        }

        // Deterministic ordering by extended flag, then CAN ID, then name.
        exported_frames.sort_by(|a, b| {
            a.extended
                .cmp(&b.extended)
                .then_with(|| a.can_id.cmp(&b.can_id))
                .then_with(|| a.name.cmp(&b.name))
        });

        let ctrl_baud = can_controllers.get(cluster_idx);
        let nominal_bitrate = if cluster.nominal_bitrate > 0 {
            cluster.nominal_bitrate
        } else {
            ctrl_baud
                .and_then(|c| c.nominal_bps)
                .unwrap_or(DEFAULT_NOMINAL_BITRATE)
        };
        let data_bitrate = if fd_enabled {
            Some(
                ctrl_baud
                    .and_then(|c| c.fd_bps)
                    .unwrap_or(DEFAULT_FD_DATA_BITRATE),
            )
        } else {
            None
        };

        let contents = render_dbc_text(
            &nodes,
            &exported_frames,
            nominal_bitrate,
            fd_enabled,
            data_bitrate,
        );

        // Self-check round-trip parseability with can-dbc before returning.
        if let Err(err) = can_dbc::Dbc::try_from(contents.as_str()) {
            return Err(crate::product_message!(
                "backend.dbc.export_self_check_failed",
                "channel" => &channel_name,
                "detail" => format!("{err:?}")
            ));
        }

        let suggested_file_name = unique_file_name(&channel_name, &mut used_file_names);
        exported_channels.push(ExportedDbcChannel {
            channel_name,
            suggested_file_name,
            nominal_bitrate,
            fd_enabled,
            frame_count: exported_frames.len() as u32,
            signal_count: total_signals,
            contents,
        });
    }

    if exported_channels.is_empty() {
        return Err(crate::product_message!("backend.dbc.export_no_channels"));
    }

    Ok(DbcExportBundle {
        ecu_name,
        channels: exported_channels,
    })
}

pub fn export_workspace_dbc_to_directory(
    workspace: &Workspace,
    directory: &Path,
) -> Result<DbcExportReport, LocalizedText> {
    if directory.as_os_str().is_empty() {
        return Err(crate::product_message!(
            "backend.dbc.export_directory_required"
        ));
    }
    if directory.exists() && !directory.is_dir() {
        return Err(crate::product_message!(
            "backend.dbc.export_directory_not_dir",
            "path" => directory.display()
        ));
    }

    let bundle = export_workspace_dbc(workspace)?;
    fs::create_dir_all(directory).map_err(|err| {
        crate::product_message!(
            "backend.dbc.export_write_failed",
            "path" => directory.display(),
            "detail" => err.to_string()
        )
    })?;

    let mut written = Vec::with_capacity(bundle.channels.len());
    for channel in bundle.channels {
        let target = directory.join(&channel.suggested_file_name);
        safe_path(&target, true)?;
        fs::write(&target, channel.contents.as_bytes()).map_err(|err| {
            crate::product_message!(
                "backend.dbc.export_write_failed",
                "path" => target.display(),
                "detail" => err.to_string()
            )
        })?;
        written.push(WrittenDbcFile {
            channel_name: channel.channel_name,
            path: target.display().to_string(),
            frame_count: channel.frame_count,
            signal_count: channel.signal_count,
        });
    }

    Ok(DbcExportReport {
        directory: directory.display().to_string(),
        files: written,
    })
}

#[allow(clippy::too_many_arguments)]
fn collect_arxml_index(
    node: Node<'_, '_>,
    parent_path: &str,
    ecu_name: &mut String,
    ecu_node_override: &mut Option<String>,
    frame_port_dirs: &mut BTreeMap<String, String>,
    signal_port_timeouts: &mut BTreeMap<String, u32>,
    base_type_signed: &mut BTreeMap<String, bool>,
    signals: &mut BTreeMap<String, SignalInfo>,
    pdus: &mut BTreeMap<String, PduInfo>,
    frames: &mut BTreeMap<String, FrameInfo>,
    clusters: &mut Vec<ClusterInfo>,
    com_signals_by_mapping: &mut BTreeMap<String, ComSignalInfo>,
    com_signal_to_pdu: &mut BTreeMap<String, (Option<bool>, Option<u32>)>,
    can_controllers: &mut Vec<CanControllerBaud>,
) {
    let tag = node.tag_name().name();
    let short_name = child_text(node, "SHORT-NAME");
    let current_path = match short_name {
        Some(name) if !name.is_empty() && is_path_segment_tag(tag) => {
            if parent_path.is_empty() {
                format!("/{name}")
            } else {
                format!("{parent_path}/{name}")
            }
        }
        _ => parent_path.to_owned(),
    };

    match tag {
        "ECU-INSTANCE" => {
            if ecu_name.is_empty()
                && let Some(name) = short_name
            {
                *ecu_name = name.to_owned();
            }
            let meta = extract_dbc_admin_data(node);
            if ecu_node_override.is_none()
                && let Some(ecu_node) = meta.get("ecuNode").filter(|v| !v.trim().is_empty())
            {
                *ecu_node_override = Some(ecu_node.clone());
            }
        }
        "FRAME-PORT" => {
            if let Some(dir) = child_text(node, "COMMUNICATION-DIRECTION") {
                frame_port_dirs.insert(current_path.clone(), dir.to_owned());
            }
        }
        "I-SIGNAL-PORT" => {
            if let Some(name) = short_name
                && let Some(timeout_s) = child_text(node, "TIMEOUT")
                && let Some(ms) = seconds_str_to_ms(timeout_s)
                && ms > 0
            {
                let sig_key = name
                    .strip_suffix("SignalPort")
                    .map(|base| format!("{base}Signal"))
                    .unwrap_or_else(|| name.to_owned());
                signal_port_timeouts.insert(sig_key, ms);
            }
        }
        "SW-BASE-TYPE" => {
            let encoding = child_text(node, "BASE-TYPE-ENCODING").unwrap_or("");
            let native = child_text(node, "NATIVE-DECLARATION").unwrap_or("");
            let signed =
                encoding == "2C" || native.starts_with("sint") || native.starts_with("int");
            base_type_signed.insert(current_path.clone(), signed);
        }
        "I-SIGNAL" => {
            let bit_length = child_text(node, "LENGTH")
                .and_then(|v| v.parse::<u16>().ok())
                .unwrap_or(0);
            let initial_value = node
                .descendants()
                .find(|n| n.has_tag_name("VALUE"))
                .and_then(|n| n.text())
                .and_then(|v| v.trim().parse::<i64>().ok())
                .unwrap_or(0);
            let base_type_ref = node
                .descendants()
                .find(|n| n.has_tag_name("BASE-TYPE-REF"))
                .and_then(|n| n.text())
                .map(|s| s.trim().to_owned());
            signals.insert(
                current_path.clone(),
                SignalInfo {
                    short_name: short_name.unwrap_or("").to_owned(),
                    bit_length,
                    initial_value,
                    base_type_ref,
                    meta: extract_dbc_admin_data(node),
                },
            );
        }
        "I-SIGNAL-I-PDU" => {
            let length = child_text(node, "LENGTH")
                .and_then(|v| v.parse::<u8>().ok())
                .unwrap_or(0);
            let mut mappings = Vec::new();
            for map in node
                .descendants()
                .filter(|n| n.has_tag_name("I-SIGNAL-TO-I-PDU-MAPPING"))
            {
                let map_short = child_text(map, "SHORT-NAME").unwrap_or("");
                let mapping_path = if map_short.is_empty() {
                    current_path.clone()
                } else {
                    format!("{current_path}/{map_short}")
                };
                let Some(sig_ref) = child_text(map, "I-SIGNAL-REF") else {
                    continue;
                };
                let start_position = child_text(map, "START-POSITION")
                    .and_then(|v| v.parse::<u16>().ok())
                    .unwrap_or(0);
                let big_endian =
                    child_text(map, "PACKING-BYTE-ORDER") == Some("MOST-SIGNIFICANT-BYTE-FIRST");
                mappings.push(SignalMappingInfo {
                    mapping_path,
                    i_signal_ref: sig_ref.to_owned(),
                    start_position,
                    big_endian,
                });
            }
            pdus.insert(current_path.clone(), PduInfo { length, mappings });
        }
        "CAN-FRAME" => {
            let frame_length = child_text(node, "FRAME-LENGTH")
                .and_then(|v| v.parse::<u8>().ok())
                .unwrap_or(0);
            let pdu_ref_node = node.descendants().find(|n| n.has_tag_name("PDU-REF"));
            let pdu_ref = pdu_ref_node
                .and_then(|n| n.text())
                .map(|s| s.trim().to_owned());
            let pdu_dest = pdu_ref_node
                .and_then(|n| n.attribute("DEST"))
                .map(str::to_owned);
            frames.insert(
                current_path.clone(),
                FrameInfo {
                    short_name: short_name.unwrap_or("").to_owned(),
                    frame_length,
                    pdu_ref,
                    pdu_dest,
                    meta: extract_dbc_admin_data(node),
                },
            );
        }
        "CAN-CLUSTER" => {
            let nominal_bitrate = node
                .descendants()
                .find(|n| n.has_tag_name("BAUDRATE"))
                .and_then(|n| n.text())
                .and_then(|v| v.trim().parse::<u32>().ok())
                .unwrap_or(DEFAULT_NOMINAL_BITRATE);
            let mut triggerings = Vec::new();
            for trig in node
                .descendants()
                .filter(|n| n.has_tag_name("CAN-FRAME-TRIGGERING"))
            {
                let Some(frame_ref) = child_text(trig, "FRAME-REF") else {
                    continue;
                };
                let can_id = child_text(trig, "IDENTIFIER")
                    .and_then(|v| v.parse::<u32>().ok())
                    .unwrap_or(0);
                let extended = child_text(trig, "CAN-ADDRESSING-MODE") == Some("EXTENDED");
                let fd = child_text(trig, "CAN-FD-FRAME-SUPPORT") == Some("true");
                let frame_port_refs = trig
                    .descendants()
                    .filter(|n| n.has_tag_name("FRAME-PORT-REF"))
                    .filter_map(|n| n.text().map(|s| s.trim().to_owned()))
                    .collect();
                triggerings.push(FrameTriggeringInfo {
                    frame_ref: frame_ref.to_owned(),
                    frame_port_refs,
                    can_id,
                    extended,
                    fd,
                });
            }
            clusters.push(ClusterInfo {
                short_name: short_name.unwrap_or("CanCluster").to_owned(),
                nominal_bitrate,
                meta: extract_dbc_admin_data(node),
                triggerings,
            });
        }
        "ECUC-CONTAINER-VALUE" => {
            if let Some(def_ref) = child_text(node, "DEFINITION-REF") {
                if def_ref.ends_with("/Com/ComConfig/ComSignal") {
                    let info = parse_com_signal(node, &current_path);
                    if let Some(mapping_ref) = info.mapping_ref.clone() {
                        com_signals_by_mapping.insert(mapping_ref, info);
                    }
                } else if def_ref.ends_with("/Com/ComConfig/ComIPdu") {
                    let pdu_info = parse_com_ipdu(node);
                    for sig_ref in pdu_info.signal_refs {
                        com_signal_to_pdu
                            .insert(sig_ref, (pdu_info.direction_send, pdu_info.tx_period_ms));
                    }
                } else if def_ref.ends_with("/Can/CanConfigSet/CanController") {
                    can_controllers.push(parse_can_controller_baud(node));
                }
            }
        }
        _ => {}
    }

    for child in node.children().filter(|c| c.is_element()) {
        collect_arxml_index(
            child,
            &current_path,
            ecu_name,
            ecu_node_override,
            frame_port_dirs,
            signal_port_timeouts,
            base_type_signed,
            signals,
            pdus,
            frames,
            clusters,
            com_signals_by_mapping,
            com_signal_to_pdu,
            can_controllers,
        );
    }
}

fn parse_com_signal(node: Node<'_, '_>, path: &str) -> ComSignalInfo {
    let mut info = ComSignalInfo {
        com_signal_path: path.to_owned(),
        ..ComSignalInfo::default()
    };

    for param in direct_ecuc_params(node) {
        let Some(def) = child_text(param, "DEFINITION-REF") else {
            continue;
        };
        let Some(val) = child_text(param, "VALUE") else {
            continue;
        };
        if def.ends_with("/ComBitPosition") {
            info.bit_position = val.parse::<u16>().ok();
        } else if def.ends_with("/ComBitSize") {
            info.bit_size = val.parse::<u16>().ok();
        } else if def.ends_with("/ComSignalEndianness") {
            info.big_endian = Some(val == "BIG_ENDIAN");
        } else if def.ends_with("/ComSignalType") {
            info.signed = Some(val.starts_with("SINT"));
        } else if def.ends_with("/ComSignalInitValue") {
            info.init_value = val.parse::<i64>().ok();
        } else if def.ends_with("/ComTimeout") {
            info.timeout_ms = seconds_str_to_ms(val);
        }
    }

    for r in direct_ecuc_refs(node) {
        if child_text(r, "DEFINITION-REF")
            .is_some_and(|def| def.ends_with("/ComSystemTemplateSystemSignalRef"))
        {
            info.mapping_ref = child_text(r, "VALUE-REF").map(str::to_owned);
        }
    }

    info
}

fn parse_com_ipdu(node: Node<'_, '_>) -> ComPduInfo {
    let mut info = ComPduInfo::default();
    for param in direct_ecuc_params(node) {
        let Some(def) = child_text(param, "DEFINITION-REF") else {
            continue;
        };
        let Some(val) = child_text(param, "VALUE") else {
            continue;
        };
        if def.ends_with("/ComIPduDirection") {
            info.direction_send = Some(val == "SEND");
        }
    }

    for r in direct_ecuc_refs(node) {
        if child_text(r, "DEFINITION-REF").is_some_and(|def| def.ends_with("/ComIPduSignalRef"))
            && let Some(target) = child_text(r, "VALUE-REF")
        {
            info.signal_refs.push(target.to_owned());
        }
    }

    // Look inside nested ComTxIPdu / ComTxModeTrue / ComTxMode for ComTxModeTimePeriod.
    for desc in node.descendants().filter(|n| {
        n.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE") || n.has_tag_name("ECUC-TEXTUAL-PARAM-VALUE")
    }) {
        if child_text(desc, "DEFINITION-REF")
            .is_some_and(|def| def.ends_with("/ComTxModeTimePeriod"))
            && let Some(val) = child_text(desc, "VALUE")
        {
            info.tx_period_ms = seconds_str_to_ms(val);
        }
    }

    info
}

fn parse_can_controller_baud(node: Node<'_, '_>) -> CanControllerBaud {
    let mut baud = CanControllerBaud::default();
    for desc in node
        .descendants()
        .filter(|n| n.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE"))
    {
        let Some(def) = child_text(desc, "DEFINITION-REF") else {
            continue;
        };
        let Some(val) = child_text(desc, "VALUE") else {
            continue;
        };
        if def.ends_with("/CanControllerBaudRate") {
            if let Ok(kbps) = val.parse::<f64>()
                && kbps.is_finite()
                && kbps > 0.0
            {
                baud.nominal_bps = Some((kbps * 1000.0).round() as u32);
            }
        } else if def.ends_with("/CanControllerFdBaudRate")
            && let Ok(kbps) = val.parse::<f64>()
            && kbps.is_finite()
            && kbps > 0.0
        {
            baud.fd_bps = Some((kbps * 1000.0).round() as u32);
        }
    }
    baud
}

fn direct_ecuc_params<'a>(node: Node<'a, 'a>) -> Vec<Node<'a, 'a>> {
    node.children()
        .find(|c| c.has_tag_name("PARAMETER-VALUES"))
        .map(|pv| {
            pv.children()
                .filter(|c| {
                    c.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE")
                        || c.has_tag_name("ECUC-TEXTUAL-PARAM-VALUE")
                })
                .collect()
        })
        .unwrap_or_default()
}

fn direct_ecuc_refs<'a>(node: Node<'a, 'a>) -> Vec<Node<'a, 'a>> {
    node.children()
        .find(|c| c.has_tag_name("REFERENCE-VALUES"))
        .map(|rv| {
            rv.children()
                .filter(|c| c.has_tag_name("ECUC-REFERENCE-VALUE"))
                .collect()
        })
        .unwrap_or_default()
}

fn extract_dbc_admin_data(node: Node<'_, '_>) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let Some(admin) = node.children().find(|c| c.has_tag_name("ADMIN-DATA")) else {
        return map;
    };
    for sdg in admin.descendants().filter(|n| n.has_tag_name("SDG")) {
        if sdg.attribute("GID") != Some("DbcSource") {
            continue;
        }
        for sd in sdg.children().filter(|c| c.has_tag_name("SD")) {
            if let Some(gid) = sd.attribute("GID") {
                map.insert(gid.to_owned(), sd.text().unwrap_or("").to_owned());
            }
        }
    }
    map
}

fn child_text<'a>(node: Node<'a, 'a>, tag: &str) -> Option<&'a str> {
    node.children()
        .find(|c| c.has_tag_name(tag))
        .and_then(|c| c.text())
        .map(str::trim)
}

fn is_path_segment_tag(tag: &str) -> bool {
    matches!(
        tag,
        "AR-PACKAGE"
            | "ECU-INSTANCE"
            | "CAN-COMMUNICATION-CONTROLLER"
            | "CAN-COMMUNICATION-CONNECTOR"
            | "FRAME-PORT"
            | "I-PDU-PORT"
            | "I-SIGNAL-PORT"
            | "CAN-CLUSTER"
            | "CAN-PHYSICAL-CHANNEL"
            | "CAN-FRAME-TRIGGERING"
            | "PDU-TRIGGERING"
            | "I-SIGNAL-TRIGGERING"
            | "CAN-FRAME"
            | "I-SIGNAL-I-PDU"
            | "I-SIGNAL-TO-I-PDU-MAPPING"
            | "I-SIGNAL"
            | "SYSTEM-SIGNAL"
            | "SW-BASE-TYPE"
            | "ECUC-MODULE-CONFIGURATION-VALUES"
            | "ECUC-CONTAINER-VALUE"
    )
}

fn seconds_str_to_ms(raw: &str) -> Option<u32> {
    let seconds = raw.trim().parse::<f64>().ok()?;
    if !seconds.is_finite() || seconds < 0.0 {
        return None;
    }
    let ms = (seconds * 1000.0).round();
    if ms > f64::from(u32::MAX) {
        return None;
    }
    Some(ms as u32)
}

fn is_valid_dbc_number(raw: &str) -> bool {
    let trimmed = raw.trim();
    !trimmed.is_empty() && trimmed.parse::<f64>().is_ok_and(f64::is_finite)
}

fn sanitize_dbc_ident(raw: &str) -> String {
    let mut out = String::new();
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    if out.is_empty() || out.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        out.insert(0, '_');
    }
    out
}

fn unique_dbc_ident(raw: &str, used: &mut BTreeSet<String>) -> String {
    let base = sanitize_dbc_ident(raw);
    if used.insert(base.clone()) {
        return base;
    }
    let mut suffix = 2u32;
    loop {
        let candidate = format!("{base}_{suffix}");
        if used.insert(candidate.clone()) {
            return candidate;
        }
        suffix += 1;
    }
}

fn unique_file_name(channel_name: &str, used: &mut BTreeSet<String>) -> String {
    let mut stem = String::new();
    for ch in channel_name.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-') {
            stem.push(ch);
        } else {
            stem.push('_');
        }
    }
    if stem.is_empty() {
        stem.push_str("channel");
    }
    let base = format!("{stem}.dbc");
    if used.insert(base.to_ascii_lowercase()) {
        return base;
    }
    let mut idx = 2u32;
    loop {
        let candidate = format!("{stem}_{idx}.dbc");
        if used.insert(candidate.to_ascii_lowercase()) {
            return candidate;
        }
        idx += 1;
    }
}

fn escape_dbc_string(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '"' => out.push('\''),
            '\\' => out.push('/'),
            '\r' | '\n' => out.push(' '),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

fn render_dbc_text(
    nodes: &BTreeSet<String>,
    frames: &[ExportFrame],
    nominal_bitrate: u32,
    fd_enabled: bool,
    data_bitrate: Option<u32>,
) -> String {
    let mut out = String::new();
    out.push_str(
        "VERSION \"\"\n\n\nNS_ :\n\tNS_DESC_\n\tCM_\n\tBA_DEF_\n\tBA_\n\tVAL_\n\tCAT_DEF_\n\tCAT_\n\tFILTER\n\tBA_DEF_DEF_\n\tEV_DATA_\n\tENVVAR_DATA_\n\tSGTYPE_\n\tSGTYPE_VAL_\n\tBA_DEF_SGTYPE_\n\tBA_SGTYPE_\n\tSIG_TYPE_REF_\n\tVAL_TABLE_\n\tSIG_GROUP_\n\tSIG_VALTYPE_\n\tSIGTYPE_VALTYPE_\n\tBO_TX_BU_\n\tBA_DEF_REL_\n\tBA_REL_\n\tBA_DEF_DEF_REL_\n\tBU_SG_REL_\n\tBU_EV_REL_\n\tSG_MUL_VAL_\n\nBS_:\n\n",
    );

    out.push_str("BU_:");
    for node in nodes {
        out.push(' ');
        out.push_str(node);
    }
    out.push_str("\n\n\n");

    for frame in frames {
        let raw_id = if frame.extended {
            frame.can_id | EXTENDED_ID_FLAG
        } else {
            frame.can_id
        };
        out.push_str(&format!(
            "BO_ {raw_id} {}: {} {}\n",
            frame.name, frame.dlc, frame.transmitter
        ));
        for sig in &frame.signals {
            let order = if sig.big_endian { '0' } else { '1' };
            let sign = if sig.signed { '-' } else { '+' };
            let receivers = sig.receivers.join(",");
            out.push_str(&format!(
                " SG_ {} : {}|{}@{}{} ({},{}) [{}|{}] \"{}\" {}\n",
                sig.name,
                sig.start_bit,
                sig.bit_length,
                order,
                sign,
                sig.factor,
                sig.offset,
                sig.min,
                sig.max,
                escape_dbc_string(&sig.unit),
                receivers,
            ));
        }
        out.push('\n');
    }

    // Comments
    for frame in frames {
        let raw_id = if frame.extended {
            frame.can_id | EXTENDED_ID_FLAG
        } else {
            frame.can_id
        };
        if let Some(comment) = &frame.comment {
            out.push_str(&format!(
                "CM_ BO_ {raw_id} \"{}\";\n",
                escape_dbc_string(comment)
            ));
        }
        for sig in &frame.signals {
            if let Some(comment) = &sig.comment {
                out.push_str(&format!(
                    "CM_ SG_ {raw_id} {} \"{}\";\n",
                    sig.name,
                    escape_dbc_string(comment)
                ));
            }
        }
    }

    // Standard Vector attribute definitions & defaults
    out.push_str("BA_DEF_  \"BusType\" STRING ;\n");
    out.push_str("BA_DEF_  \"Baudrate\" INT 0 10000000;\n");
    if fd_enabled {
        out.push_str("BA_DEF_  \"BaudrateCANFD\" INT 0 10000000;\n");
        out.push_str("BA_DEF_ BO_  \"VFrameFormat\" ENUM  \"StandardCAN\",\"ExtendedCAN\",\"reserved\",\"J1939PG\",\"reserved\",\"reserved\",\"reserved\",\"reserved\",\"reserved\",\"reserved\",\"reserved\",\"reserved\",\"reserved\",\"reserved\",\"StandardCAN_FD\",\"ExtendedCAN_FD\";\n");
        out.push_str("BA_DEF_ BO_  \"CANFD_BRS\" ENUM  \"0\",\"1\";\n");
    }
    out.push_str("BA_DEF_ BO_  \"GenMsgCycleTime\" INT 0 65535;\n");
    out.push_str("BA_DEF_ SG_  \"GenSigStartValue\" FLOAT -2147483648 4294967295;\n");
    out.push_str("BA_DEF_ SG_  \"GenSigTimeoutTime\" INT 0 65535;\n");

    out.push_str("BA_DEF_DEF_  \"BusType\" \"CAN\";\n");
    out.push_str(&format!(
        "BA_DEF_DEF_  \"Baudrate\" {DEFAULT_NOMINAL_BITRATE};\n"
    ));
    if fd_enabled {
        out.push_str(&format!(
            "BA_DEF_DEF_  \"BaudrateCANFD\" {DEFAULT_FD_DATA_BITRATE};\n"
        ));
        out.push_str("BA_DEF_DEF_  \"VFrameFormat\" \"StandardCAN\";\n");
        out.push_str("BA_DEF_DEF_  \"CANFD_BRS\" \"1\";\n");
    }
    out.push_str("BA_DEF_DEF_  \"GenMsgCycleTime\" 0;\n");
    out.push_str("BA_DEF_DEF_  \"GenSigStartValue\" 0;\n");
    out.push_str("BA_DEF_DEF_  \"GenSigTimeoutTime\" 0;\n");

    // Network-level attributes
    out.push_str(&format!(
        "BA_ \"BusType\" \"{}\";\n",
        if fd_enabled { "CAN FD" } else { "CAN" }
    ));
    out.push_str(&format!("BA_ \"Baudrate\" {nominal_bitrate};\n"));
    if let Some(fd_bps) = data_bitrate {
        out.push_str(&format!("BA_ \"BaudrateCANFD\" {fd_bps};\n"));
    }

    // Message & signal attributes
    for frame in frames {
        let raw_id = if frame.extended {
            frame.can_id | EXTENDED_ID_FLAG
        } else {
            frame.can_id
        };
        if fd_enabled {
            let vframe_idx = match (frame.fd, frame.extended) {
                (false, false) => 0,
                (false, true) => 1,
                (true, false) => 14,
                (true, true) => 15,
            };
            out.push_str(&format!(
                "BA_ \"VFrameFormat\" BO_ {raw_id} {vframe_idx};\n"
            ));
            if frame.fd {
                out.push_str(&format!("BA_ \"CANFD_BRS\" BO_ {raw_id} 1;\n"));
            }
        }
        if let Some(cycle_ms) = frame.cycle_time_ms {
            out.push_str(&format!(
                "BA_ \"GenMsgCycleTime\" BO_ {raw_id} {cycle_ms};\n"
            ));
        }
        for sig in &frame.signals {
            if sig.initial_value != 0 {
                out.push_str(&format!(
                    "BA_ \"GenSigStartValue\" SG_ {raw_id} {} {};\n",
                    sig.name, sig.initial_value
                ));
            }
            if let Some(timeout_ms) = sig.timeout_ms {
                out.push_str(&format!(
                    "BA_ \"GenSigTimeoutTime\" SG_ {raw_id} {} {timeout_ms};\n",
                    sig.name
                ));
            }
        }
    }

    out
}
