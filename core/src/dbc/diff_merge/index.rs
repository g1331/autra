use super::{DEFAULT_ECU_TX_PERIOD_MS, DEFAULT_NOMINAL_BITRATE, VECTOR_XXX};
use crate::Workspace;
use crate::message::LocalizedText;
use roxmltree::{Document, Node};
use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;
use std::path::Path;

/// Location of a specific XML element in one of the workspace's ARXML files.
#[derive(Clone, Debug)]
pub(in crate::dbc) struct NodeLoc {
    pub(in crate::dbc) file_idx: usize,
    pub(in crate::dbc) range: Range<usize>,
    pub(in crate::dbc) path: String,
}

/// One XML reference (`*-REF` / `*-TREF`, excluding `DEFINITION-REF`, plus product `<SD>` refs)
/// anywhere in the workspace.
#[derive(Clone, Debug)]
pub(in crate::dbc) struct ReferenceOccurrence {
    pub(in crate::dbc) file_idx: usize,
    pub(in crate::dbc) file_name: String,
    pub(in crate::dbc) owner_path: String,
    pub(in crate::dbc) owner_range: Range<usize>,
    pub(in crate::dbc) ref_range: Range<usize>,
    pub(in crate::dbc) owner_tag: String,
    pub(in crate::dbc) owner_def_ref: Option<String>,
    pub(in crate::dbc) sdg_gid: Option<String>,
    pub(in crate::dbc) target_path: String,
}

#[derive(Clone, Debug)]
pub(in crate::dbc) struct ExistingSignal {
    pub(in crate::dbc) dbc_name: String,
    pub(super) source_id: Option<String>,
    pub(in crate::dbc) has_dbc_provenance: bool,
    pub(super) receive: bool,
    pub(super) start_bit: u16,
    pub(super) bit_length: u16,
    pub(super) big_endian: bool,
    pub(super) signed: bool,
    pub(super) native_type: String,
    pub(super) initial_value: String,
    pub(super) factor: String,
    pub(super) offset: String,
    pub(super) min: String,
    pub(super) max: String,
    pub(super) unit: String,
    pub(super) receivers: Vec<String>,
    pub(super) comment: Option<String>,
    pub(super) value_descriptions: Vec<crate::dbc::DbcValueDescription>,
    pub(super) timeout_ms: u32,
    pub(in crate::dbc) i_signal_path: String,
    pub(in crate::dbc) system_signal_path: Option<String>,
    pub(in crate::dbc) mapping_path: String,
    pub(in crate::dbc) signal_trigger_path: Option<String>,
    pub(in crate::dbc) signal_port_path: Option<String>,
    pub(in crate::dbc) com_signal_path: Option<String>,
    pub(in crate::dbc) com_signal_group_path: Option<String>,
    pub(in crate::dbc) com_user_signal_path: Option<String>,
    pub(in crate::dbc) swc_port_path: Option<String>,
    pub(in crate::dbc) sr_mapping_loc: Option<NodeLoc>,
    pub(in crate::dbc) var_access_path: Option<String>,
}

#[derive(Clone, Debug)]
pub(in crate::dbc) struct ExistingSignalGroup {
    pub(in crate::dbc) dbc_name: String,
    pub(super) repetitions: u64,
    pub(super) member_dbc_names: Vec<String>,
    pub(in crate::dbc) i_signal_group_path: Option<String>,
    pub(in crate::dbc) system_signal_group_path: Option<String>,
    pub(in crate::dbc) group_mapping_path: Option<String>,
    pub(in crate::dbc) com_signal_group_path: Option<String>,
    pub(in crate::dbc) com_user_group_path: Option<String>,
    pub(in crate::dbc) swc_port_path: Option<String>,
    pub(in crate::dbc) sr_mapping_loc: Option<NodeLoc>,
    pub(in crate::dbc) var_access_path: Option<String>,
    pub(in crate::dbc) app_record_type_path: Option<String>,
    pub(in crate::dbc) impl_record_type_path: Option<String>,
    pub(in crate::dbc) interface_path: Option<String>,
    pub(in crate::dbc) data_type_map_loc: Option<NodeLoc>,
}

#[derive(Clone, Debug)]
pub(in crate::dbc) struct ExistingFrame {
    pub(in crate::dbc) short_name: String,
    pub(in crate::dbc) raw_frame_short_name: String,
    pub(in crate::dbc) dbc_name: String,
    pub(super) source_id: Option<String>,
    pub(in crate::dbc) has_dbc_provenance: bool,
    pub(in crate::dbc) can_id: u32,
    pub(in crate::dbc) extended: bool,
    pub(super) fd: bool,
    pub(super) dlc: u8,
    pub(super) receive: bool,
    pub(super) transmitter: String,
    pub(super) cycle_time_ms: Option<u32>,
    pub(super) comment: Option<String>,
    pub(super) com_tx_period_ms: Option<u32>,
    pub(in crate::dbc) triggering_path: String,
    pub(in crate::dbc) pdu_triggering_path: Option<String>,
    pub(in crate::dbc) frame_port_path: Option<String>,
    pub(in crate::dbc) pdu_port_path: Option<String>,
    pub(in crate::dbc) frame_path: String,
    pub(in crate::dbc) pdu_path: String,
    pub(in crate::dbc) ecuc_pdu_path: Option<String>,
    pub(in crate::dbc) canif_pdu_path: Option<String>,
    pub(in crate::dbc) com_ipdu_path: Option<String>,
    pub(in crate::dbc) pdur_standard_paths: Vec<String>,
    pub(in crate::dbc) signals: Vec<ExistingSignal>,
    pub(in crate::dbc) signal_groups: Vec<ExistingSignalGroup>,
}

#[derive(Clone, Debug)]
pub(in crate::dbc) struct ExistingCluster {
    pub(super) index: usize,
    pub(in crate::dbc) short_name: String,
    pub(in crate::dbc) channel_name: String,
    pub(super) dbc_ecu_node: Option<String>,
    pub(in crate::dbc) path: String,
    pub(in crate::dbc) physical_channel_path: String,
    pub(in crate::dbc) connector_path: Option<String>,
    pub(in crate::dbc) nominal_bitrate: u32,
    pub(super) fd_enabled: bool,
    pub(in crate::dbc) data_bitrate: Option<u32>,
    pub(super) default_baudrate_config_path: Option<String>,
    pub(in crate::dbc) frames: Vec<ExistingFrame>,
    pub(in crate::dbc) diagnostic_frames: Vec<(String, u32, bool)>,
    pub(in crate::dbc) hrh_ref: Option<String>,
    pub(in crate::dbc) tx_buffer_ref: Option<String>,
    pub(in crate::dbc) can_controller_path: Option<String>,
    pub(in crate::dbc) rx_hoh_path: Option<String>,
    pub(in crate::dbc) tx_hoh_path: Option<String>,
}

#[derive(Clone, Debug)]
struct PduRRouteInfo {
    route_path: String,
    src_container_path: String,
    dest_container_paths: Vec<String>,
    src_pdu_ref: Option<String>,
    dest_pdu_refs: Vec<String>,
    src_up_tx_conf: Option<bool>,
}

pub(in crate::dbc) struct WorkspaceCommModel {
    pub(in crate::dbc) files: Vec<(String, String)>,
    pub(in crate::dbc) ecu_name: String,
    pub(in crate::dbc) default_ecu_node: String,
    pub(in crate::dbc) tx_period_ms: u32,
    pub(in crate::dbc) clusters: Vec<ExistingCluster>,
    pub(in crate::dbc) all_short_names: BTreeSet<String>,
    pub(in crate::dbc) ecuc_modules: BTreeSet<String>,
    pub(super) canif_rx_containers: Vec<(String, u16)>,
    pub(super) canif_tx_containers: Vec<(String, u16)>,
    pub(super) canif_pdu_channel: BTreeMap<String, String>,
    pub(super) used_pdur_handles: BTreeSet<u16>,
    pub(super) used_cbk_handles: BTreeSet<u16>,
    pub(in crate::dbc) references: Vec<ReferenceOccurrence>,
    pub(in crate::dbc) nodes_by_path: BTreeMap<String, NodeLoc>,
    pub(in crate::dbc) echo_swc_path: Option<String>,
    pub(in crate::dbc) echo_periodic_path: Option<String>,
    pub(in crate::dbc) echo_instance_ref: String,
    pub(super) root_composition_ref: String,
    pub(in crate::dbc) extract_package_loc: Option<NodeLoc>,
    pub(super) data_mappings_loc: Option<NodeLoc>,
    pub(super) ecuc_pdus_loc: Option<NodeLoc>,
    pub(super) com_config_loc: Option<NodeLoc>,
    pub(super) canif_config_loc: Option<NodeLoc>,
    pub(super) pdur_routes_loc: Option<NodeLoc>,
    pub(super) rte_com_user_loc: Option<NodeLoc>,
    pub(in crate::dbc) types_package_loc: Option<NodeLoc>,
    pub(in crate::dbc) type_mapping_set_loc: Option<NodeLoc>,
    pub(super) existing_types: BTreeSet<String>,
}

// ---------------------------------------------------------------------------
// Workspace ARXML Communication Model Indexer
// ---------------------------------------------------------------------------

struct RawSignalInfo {
    short_name: String,
    bit_length: u16,
    initial_value: Option<String>,
    base_type_ref: Option<String>,
    system_signal_ref: Option<String>,
    meta: BTreeMap<String, String>,
}

struct RawISignalGroupInfo {
    short_name: String,
    i_signal_refs: Vec<String>,
    system_signal_group_ref: Option<String>,
    meta: BTreeMap<String, String>,
}

struct RawSignalMapping {
    mapping_path: String,
    i_signal_ref: String,
    start_position: u16,
    big_endian: bool,
}

struct RawSignalGroupMapping {
    mapping_path: String,
    i_signal_group_ref: String,
}

struct RawPduInfo {
    length: u8,
    mappings: Vec<RawSignalMapping>,
    group_mappings: Vec<RawSignalGroupMapping>,
}

struct RawFrameInfo {
    short_name: String,
    frame_length: u8,
    pdu_ref: Option<String>,
    pdu_dest: Option<String>,
    meta: BTreeMap<String, String>,
}

#[derive(Default)]
struct RawComSignal {
    path: String,
    group_path: Option<String>,
    mapping_ref: Option<String>,
    bit_position: Option<u16>,
    bit_size: Option<u16>,
    signal_length: Option<u16>,
    big_endian: Option<bool>,
    signed: Option<bool>,
    signal_type: Option<String>,
    init_value: Option<String>,
    timeout_ms: Option<u32>,
}

struct RawComSignalGroup {
    path: String,
    short_name: String,
}

struct RawComIPdu {
    path: String,
    direction_send: Option<bool>,
    tx_period_ms: Option<u32>,
}

struct RawCanController {
    default_baudrate_config_path: Option<String>,
    nominal_bps: Option<u32>,
    fd_data_bps: Option<u32>,
    fd_enabled: bool,
}

struct RawCanIfPdu {
    path: String,
    receive: bool,
    can_id: Option<u32>,
    hrh_ref: Option<String>,
    tx_buffer_ref: Option<String>,
}

struct RawTriggering {
    path: String,
    frame_ref: String,
    pdu_trigger_ref: Option<String>,
    frame_port_ref: Option<String>,
    can_id: u32,
    extended: bool,
    fd: bool,
}

struct RawCluster {
    short_name: String,
    path: String,
    physical_channel_path: String,
    connector_path: Option<String>,
    nominal_bitrate: Option<u32>,
    meta: BTreeMap<String, String>,
    triggerings: Vec<RawTriggering>,
    signal_triggers_by_isig: BTreeMap<String, (String, Option<String>)>,
    pdu_triggers_port_by_path: BTreeMap<String, Option<String>>,
}

struct RawSrMapping {
    loc: NodeLoc,
    system_signal_ref: String,
    component_ref: Option<String>,
    composition_ref: Option<String>,
    port_ref: Option<String>,
}

struct RawSrGroupMapping {
    loc: NodeLoc,
    system_group_ref: String,
    component_ref: Option<String>,
    composition_ref: Option<String>,
    port_ref: Option<String>,
    interface_path: Option<String>,
}

pub(in crate::dbc) fn inspect_workspace_comm(
    workspace: &Workspace,
) -> Result<WorkspaceCommModel, LocalizedText> {
    let files = workspace.source_files_with_paths();
    let mut parsed_docs = Vec::with_capacity(files.len());
    for (path, xml) in &files {
        let doc = Document::parse(xml).map_err(|err| {
            crate::product_message!(
                "backend.dbc.export_xml_parse_failed",
                "file" => path,
                "detail" => err.to_string()
            )
        })?;
        parsed_docs.push(doc);
    }

    let index = index_documents(&files, &parsed_docs);
    Ok(resolve_index(index, files))
}

pub(in crate::dbc) fn index_documents(
    files: &[(String, String)],
    parsed_docs: &[Document<'_>],
) -> RawWorkspaceIndex {
    let mut index = RawWorkspaceIndex::default();
    for (file_idx, doc) in parsed_docs.iter().enumerate() {
        let file_name = Path::new(&files[file_idx].0)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| files[file_idx].0.clone());
        let mut stack: Vec<(String, Range<usize>, String, Option<String>)> = Vec::new();
        index.collect(doc.root_element(), file_idx, &file_name, "", &mut stack);
    }
    index
}

pub(in crate::dbc) fn resolve_index(
    index: RawWorkspaceIndex,
    files: Vec<(String, String)>,
) -> WorkspaceCommModel {
    let RawWorkspaceIndex {
        mut ecu_name,
        ecu_node_override,
        tx_period_ms,
        frame_port_dirs,
        signal_port_timeouts,
        base_type_kind,
        signals,
        signal_groups,
        pdus,
        frames,
        clusters,
        ecuc_pdu_by_trigger,
        com_signals_by_mapping,
        com_signal_groups_by_mapping,
        com_ipdus_by_ecuc_pdu,
        canif_pdus_by_ecuc_pdu,
        com_user_by_mapping,
        com_user_group_by_mapping,
        pdur_src_by_path,
        pdur_dest_by_path,
        pdur_raw_routes,
        can_controllers,
        canif_hrh_to_ctrl,
        canif_hth_to_ctrl,
        canif_buf_to_hth,
        canif_ctrl_to_can_ctrl,
        can_hohs,
        sr_mappings,
        sr_group_mappings,
        interface_app_type,
        data_type_maps,
        var_access_by_port,
        all_short_names,
        ecuc_modules,
        canif_rx_containers,
        canif_tx_containers,
        used_pdur_handles,
        used_cbk_handles,
        references,
        nodes_by_path,
        echo_swc_path,
        echo_periodic_path,
        extract_package_loc,
        data_mappings_loc,
        ecuc_pdus_loc,
        com_config_loc,
        canif_config_loc,
        pdur_routes_loc,
        rte_com_user_loc,
        types_package_loc,
        type_mapping_set_loc,
        existing_types,
    } = index;

    // Resolve PduR routes to distinguish standard 1:1 Com<->CanIf routes from gateway routes.
    let mut pdur_routes_by_pdu: BTreeMap<String, Vec<PduRRouteInfo>> = BTreeMap::new();
    for (route_path, src_ref_opt, dest_refs) in pdur_raw_routes {
        let Some(src_path) = src_ref_opt else {
            continue;
        };
        let (src_pdu, src_up_tx_conf) = pdur_src_by_path
            .get(&src_path)
            .cloned()
            .unwrap_or((None, None));
        let dest_pdus: Vec<String> = dest_refs
            .iter()
            .filter_map(|dp| pdur_dest_by_path.get(dp).cloned().flatten())
            .collect();
        let info = PduRRouteInfo {
            route_path,
            src_container_path: src_path,
            dest_container_paths: dest_refs,
            src_pdu_ref: src_pdu.clone(),
            dest_pdu_refs: dest_pdus,
            src_up_tx_conf,
        };
        if let Some(pdu) = src_pdu {
            pdur_routes_by_pdu.entry(pdu).or_default().push(info);
        }
    }

    let echo_prefix = echo_swc_path
        .as_deref()
        .map(|p| format!("{p}/"))
        .unwrap_or_else(|| "/Application/EchoApplication/".to_owned());

    // Determine default application SWC instance & composition refs from existing SR mappings.
    let echo_instance_ref = sr_mappings
        .iter()
        .filter(|m| {
            m.port_ref
                .as_deref()
                .is_some_and(|p| p.starts_with(&echo_prefix))
        })
        .filter_map(|m| m.component_ref.as_ref())
        .chain(
            sr_group_mappings
                .iter()
                .filter(|m| {
                    m.port_ref
                        .as_deref()
                        .is_some_and(|p| p.starts_with(&echo_prefix))
                })
                .filter_map(|m| m.component_ref.as_ref()),
        )
        .next()
        .cloned()
        .unwrap_or_else(|| "/Application/ReferenceComposition/EchoApplicationInstance".to_owned());
    let root_composition_ref = sr_mappings
        .iter()
        .filter_map(|m| m.composition_ref.as_ref())
        .chain(
            sr_group_mappings
                .iter()
                .filter_map(|m| m.composition_ref.as_ref()),
        )
        .next()
        .cloned()
        .unwrap_or_else(|| "/Extract/ReferenceExtract/RootComposition".to_owned());

    let mut canif_pdu_channel: BTreeMap<String, String> = BTreeMap::new();

    let resolve_controller_from_canif =
        |hrh: Option<&str>, tx_buf: Option<&str>| -> Option<String> {
            if let Some(h) = hrh
                && let Some(canif_ctrl) = canif_hrh_to_ctrl.get(h)
                && let Some(can_ctrl) = canif_ctrl_to_can_ctrl.get(canif_ctrl)
            {
                return Some(can_ctrl.clone());
            }
            if let Some(buf) = tx_buf
                && let Some(hth) = canif_buf_to_hth.get(buf)
                && let Some(canif_ctrl) = canif_hth_to_ctrl.get(hth)
                && let Some(can_ctrl) = canif_ctrl_to_can_ctrl.get(canif_ctrl)
            {
                return Some(can_ctrl.clone());
            }
            None
        };

    let mut existing_clusters = Vec::with_capacity(clusters.len());
    for (cluster_idx, raw_cluster) in clusters.into_iter().enumerate() {
        let channel_name = raw_cluster
            .meta
            .get("channelName")
            .filter(|v| !v.trim().is_empty())
            .cloned()
            .unwrap_or_else(|| raw_cluster.short_name.clone());

        let mut existing_frames = Vec::new();
        let mut diagnostic_frames = Vec::new();
        let mut hrh_ref: Option<String> = None;
        let mut tx_buffer_ref: Option<String> = None;
        let mut diag_hrh_ref: Option<String> = None;
        let mut diag_tx_buffer_ref: Option<String> = None;
        let mut resolved_ctrl_path: Option<String> = None;
        let mut any_fd = false;

        for trig in raw_cluster.triggerings {
            let Some(raw_frame) = frames.get(&trig.frame_ref) else {
                continue;
            };
            let ecuc_pdu_path = ecuc_pdu_by_trigger.get(&trig.path).cloned();
            let canif_pdu = ecuc_pdu_path
                .as_deref()
                .and_then(|ep| canif_pdus_by_ecuc_pdu.get(ep));
            if let Some(cp) = canif_pdu {
                canif_pdu_channel.insert(cp.path.clone(), channel_name.clone());
                if resolved_ctrl_path.is_none() {
                    resolved_ctrl_path = resolve_controller_from_canif(
                        cp.hrh_ref.as_deref(),
                        cp.tx_buffer_ref.as_deref(),
                    );
                }
            }
            if raw_frame.pdu_dest.as_deref() == Some("N-PDU") {
                if diag_hrh_ref.is_none()
                    && let Some(h) = canif_pdu.and_then(|c| c.hrh_ref.clone())
                {
                    diag_hrh_ref = Some(h);
                }
                if diag_tx_buffer_ref.is_none()
                    && let Some(b) = canif_pdu.and_then(|c| c.tx_buffer_ref.clone())
                {
                    diag_tx_buffer_ref = Some(b);
                }
                diagnostic_frames.push((raw_frame.short_name.clone(), trig.can_id, trig.extended));
                continue;
            }
            let Some(pdu_ref) = &raw_frame.pdu_ref else {
                continue;
            };
            let Some(raw_pdu) = pdus.get(pdu_ref) else {
                continue;
            };

            let com_ipdu = ecuc_pdu_path
                .as_deref()
                .and_then(|ep| com_ipdus_by_ecuc_pdu.get(ep));

            if hrh_ref.is_none()
                && let Some(h) = canif_pdu.and_then(|c| c.hrh_ref.clone())
            {
                hrh_ref = Some(h);
            }
            if tx_buffer_ref.is_none()
                && let Some(b) = canif_pdu.and_then(|c| c.tx_buffer_ref.clone())
            {
                tx_buffer_ref = Some(b);
            }

            let mut receive = trig
                .frame_port_ref
                .as_deref()
                .and_then(|p| frame_port_dirs.get(p))
                .is_some_and(|dir| dir == "IN");
            if let Some(send) = com_ipdu.and_then(|c| c.direction_send) {
                receive = !send;
            } else if let Some(canif) = canif_pdu {
                receive = canif.receive;
            }

            // Standard 1:1 non-gateway PduR paths owned by this frame.
            let mut pdur_standard_paths = Vec::new();
            if let Some(ep) = ecuc_pdu_path.as_deref()
                && let Some(routes) = pdur_routes_by_pdu.get(ep)
            {
                for route in routes {
                    // Only 1:1 local Com<->CanIf path (src_pdu == dest_pdu == ep, UpTxConf == true).
                    // Gateway routes (src != dest, fan-out, or UpTxConf == false) are NOT owned here,
                    // so the reference impact scanner flags them as blocking GatewayRoute impacts!
                    if route.dest_pdu_refs.len() == 1
                        && route.dest_pdu_refs[0] == ep
                        && route.src_pdu_ref.as_deref() == Some(ep)
                        && route.src_up_tx_conf == Some(true)
                    {
                        pdur_standard_paths.push(route.route_path.clone());
                        pdur_standard_paths.push(route.src_container_path.clone());
                        pdur_standard_paths.extend(route.dest_container_paths.iter().cloned());
                    }
                }
            }

            let can_id = canif_pdu.and_then(|c| c.can_id).unwrap_or(trig.can_id);
            let dlc = if raw_frame.frame_length > 0 {
                raw_frame.frame_length
            } else {
                raw_pdu.length
            };
            let fd = trig.fd || dlc > 8;
            if fd {
                any_fd = true;
            }

            let frame_base_short = raw_frame
                .short_name
                .strip_suffix("Frame")
                .unwrap_or(&raw_frame.short_name)
                .to_owned();
            let dbc_msg_name = raw_frame
                .meta
                .get("messageName")
                .filter(|s| !s.trim().is_empty())
                .cloned()
                .unwrap_or_else(|| frame_base_short.clone());
            let transmitter = raw_frame
                .meta
                .get("transmitter")
                .filter(|s| !s.trim().is_empty())
                .cloned()
                .unwrap_or_else(|| {
                    if !receive {
                        ecu_node_override
                            .clone()
                            .unwrap_or_else(|| ecu_name.clone())
                    } else {
                        VECTOR_XXX.to_owned()
                    }
                });
            let cycle_time_ms = raw_frame
                .meta
                .get("cycleTimeMs")
                .and_then(|s| s.trim().parse::<u32>().ok())
                .filter(|ms| *ms > 0);

            let mut existing_sigs = Vec::new();
            for mapping in &raw_pdu.mappings {
                let Some(raw_sig) = signals.get(&mapping.i_signal_ref) else {
                    continue;
                };
                let com_sig = com_signals_by_mapping.get(&mapping.mapping_path);
                let start_bit = com_sig
                    .and_then(|c| c.bit_position)
                    .unwrap_or(mapping.start_position);
                let bit_length = com_sig
                    .and_then(|c| {
                        if c.signal_type.as_deref() == Some("UINT8_N") {
                            c.signal_length.map(|bytes| bytes.saturating_mul(8))
                        } else {
                            c.bit_size
                        }
                    })
                    .unwrap_or(raw_sig.bit_length);
                let big_endian = com_sig
                    .and_then(|c| c.big_endian)
                    .unwrap_or(mapping.big_endian);
                let base_kind = raw_sig
                    .base_type_ref
                    .as_ref()
                    .and_then(|r| base_type_kind.get(r).copied());
                let native_type = com_sig
                    .and_then(|c| c.signal_type.as_deref())
                    .map(|ty| ty.to_ascii_lowercase())
                    .unwrap_or_else(|| match base_kind {
                        Some(("float32", _)) => "float32".to_owned(),
                        Some((_, true)) => match bit_length {
                            0..=8 => "sint8".to_owned(),
                            9..=16 => "sint16".to_owned(),
                            _ => "sint32".to_owned(),
                        },
                        _ => match bit_length {
                            0..=8 => "uint8".to_owned(),
                            9..=16 => "uint16".to_owned(),
                            _ => "uint32".to_owned(),
                        },
                    });
                let signed = if native_type == "float32" {
                    false
                } else {
                    com_sig
                        .and_then(|c| c.signed)
                        .or_else(|| base_kind.map(|(_, s)| s))
                        .unwrap_or(false)
                };
                let initial_value = com_sig
                    .and_then(|c| c.init_value.clone())
                    .or_else(|| raw_sig.initial_value.clone())
                    .unwrap_or_else(|| "0".to_owned());
                let (sig_trig_path, sig_port_path) = raw_cluster
                    .signal_triggers_by_isig
                    .get(&mapping.i_signal_ref)
                    .cloned()
                    .map(|(t, p)| (Some(t), p))
                    .unwrap_or((None, None));
                let timeout_ms = com_sig
                    .and_then(|c| c.timeout_ms)
                    .or_else(|| {
                        sig_port_path
                            .as_deref()
                            .and_then(|p| signal_port_timeouts.get(p).copied())
                    })
                    .unwrap_or(0);

                let sig_base_short = raw_sig
                    .short_name
                    .strip_suffix("Signal")
                    .unwrap_or(&raw_sig.short_name)
                    .to_owned();
                let dbc_sig_name = raw_sig
                    .meta
                    .get("signalName")
                    .filter(|s| !s.trim().is_empty())
                    .cloned()
                    .unwrap_or_else(|| sig_base_short.clone());

                let sr_match = raw_sig.system_signal_ref.as_deref().and_then(|ss| {
                    sr_mappings.iter().find(|m| {
                        m.system_signal_ref == ss
                            && m.component_ref.as_deref() == Some(echo_instance_ref.as_str())
                            && m.port_ref
                                .as_deref()
                                .is_some_and(|p| p.starts_with(&echo_prefix))
                    })
                });
                let swc_port_path = sr_match.and_then(|m| m.port_ref.clone());
                let var_access_path = swc_port_path
                    .as_deref()
                    .and_then(|p| var_access_by_port.get(p).cloned());

                let receivers: Vec<String> = raw_sig
                    .meta
                    .get("receivers")
                    .map(|raw| {
                        raw.split(',')
                            .map(str::trim)
                            .filter(|s| !s.is_empty() && *s != VECTOR_XXX)
                            .map(str::to_owned)
                            .collect()
                    })
                    .unwrap_or_default();

                existing_sigs.push(ExistingSignal {
                    dbc_name: dbc_sig_name,
                    source_id: raw_sig.meta.get("sourceId").cloned(),
                    has_dbc_provenance: !raw_sig.meta.is_empty(),
                    receive,
                    start_bit,
                    bit_length,
                    big_endian,
                    signed,
                    native_type,
                    initial_value,
                    factor: raw_sig
                        .meta
                        .get("factor")
                        .cloned()
                        .unwrap_or_else(|| "1".into()),
                    offset: raw_sig
                        .meta
                        .get("offset")
                        .cloned()
                        .unwrap_or_else(|| "0".into()),
                    min: raw_sig
                        .meta
                        .get("min")
                        .cloned()
                        .unwrap_or_else(|| "0".into()),
                    max: raw_sig
                        .meta
                        .get("max")
                        .cloned()
                        .unwrap_or_else(|| "0".into()),
                    unit: raw_sig.meta.get("unit").cloned().unwrap_or_default(),
                    receivers,
                    comment: raw_sig
                        .meta
                        .get("comment")
                        .cloned()
                        .filter(|c| !c.is_empty()),
                    value_descriptions: raw_sig
                        .meta
                        .get("valueTable")
                        .and_then(|raw| {
                            serde_json::from_str::<Vec<crate::dbc::DbcValueDescription>>(raw).ok()
                        })
                        .map(|mut list| {
                            list.sort_by_key(|entry| entry.value);
                            list
                        })
                        .unwrap_or_default(),
                    timeout_ms,
                    i_signal_path: mapping.i_signal_ref.clone(),
                    system_signal_path: raw_sig.system_signal_ref.clone(),
                    mapping_path: mapping.mapping_path.clone(),
                    signal_trigger_path: sig_trig_path,
                    signal_port_path: sig_port_path,
                    com_signal_path: com_sig.map(|c| c.path.clone()),
                    com_signal_group_path: com_sig.and_then(|c| c.group_path.clone()),
                    com_user_signal_path: com_user_by_mapping.get(&mapping.mapping_path).cloned(),
                    swc_port_path,
                    sr_mapping_loc: sr_match.map(|m| m.loc.clone()),
                    var_access_path,
                });
            }

            let mut existing_groups = Vec::new();
            for gm in &raw_pdu.group_mappings {
                let raw_isg = signal_groups.get(&gm.i_signal_group_ref);
                let com_group = com_signal_groups_by_mapping.get(&gm.mapping_path);
                let dbc_group_name = raw_isg
                    .and_then(|g| g.meta.get("groupName"))
                    .filter(|s| !s.trim().is_empty())
                    .cloned()
                    .or_else(|| {
                        raw_isg.map(|g| {
                            g.short_name
                                .strip_suffix("Group")
                                .unwrap_or(&g.short_name)
                                .to_owned()
                        })
                    })
                    .or_else(|| com_group.map(|g| g.short_name.clone()))
                    .unwrap_or_default();
                let repetitions = raw_isg
                    .and_then(|g| g.meta.get("repetitions"))
                    .and_then(|s| s.trim().parse::<u64>().ok())
                    .unwrap_or(1);
                let member_dbc_names: Vec<String> = if let Some(isg) = raw_isg {
                    isg.i_signal_refs
                        .iter()
                        .filter_map(|iref| {
                            existing_sigs
                                .iter()
                                .find(|s| s.i_signal_path == *iref)
                                .map(|s| s.dbc_name.clone())
                        })
                        .collect()
                } else if let Some(cg) = com_group {
                    existing_sigs
                        .iter()
                        .filter(|s| s.com_signal_group_path.as_deref() == Some(cg.path.as_str()))
                        .map(|s| s.dbc_name.clone())
                        .collect()
                } else {
                    Vec::new()
                };
                let sys_group_ref = raw_isg.and_then(|g| g.system_signal_group_ref.clone());
                let sr_match = sys_group_ref.as_deref().and_then(|ssg| {
                    sr_group_mappings.iter().find(|m| {
                        m.system_group_ref == ssg
                            && m.component_ref.as_deref() == Some(echo_instance_ref.as_str())
                            && m.port_ref
                                .as_deref()
                                .is_some_and(|p| p.starts_with(&echo_prefix))
                    })
                });
                let swc_port_path = sr_match.and_then(|m| m.port_ref.clone());
                let var_access_path = swc_port_path
                    .as_deref()
                    .and_then(|p| var_access_by_port.get(p).cloned());
                let interface_path = sr_match.and_then(|m| m.interface_path.clone());
                let app_record_type_path = interface_path
                    .as_deref()
                    .and_then(|iface| interface_app_type.get(iface).cloned());
                let (data_type_map_loc, impl_record_type_path) = app_record_type_path
                    .as_deref()
                    .and_then(|app| data_type_maps.get(app).cloned())
                    .map(|(loc, imp)| (Some(loc), Some(imp)))
                    .unwrap_or((None, None));

                existing_groups.push(ExistingSignalGroup {
                    dbc_name: dbc_group_name,
                    repetitions,
                    member_dbc_names,
                    i_signal_group_path: Some(gm.i_signal_group_ref.clone()),
                    system_signal_group_path: sys_group_ref,
                    group_mapping_path: Some(gm.mapping_path.clone()),
                    com_signal_group_path: com_group.map(|g| g.path.clone()),
                    com_user_group_path: com_user_group_by_mapping.get(&gm.mapping_path).cloned(),
                    swc_port_path,
                    sr_mapping_loc: sr_match.map(|m| m.loc.clone()),
                    var_access_path,
                    app_record_type_path,
                    impl_record_type_path,
                    interface_path,
                    data_type_map_loc,
                });
            }

            let pdu_port_path = trig
                .pdu_trigger_ref
                .as_deref()
                .and_then(|pt| raw_cluster.pdu_triggers_port_by_path.get(pt).cloned())
                .flatten();

            let has_dbc_provenance =
                !raw_frame.meta.is_empty() || existing_sigs.iter().any(|s| s.has_dbc_provenance);
            existing_frames.push(ExistingFrame {
                short_name: frame_base_short,
                raw_frame_short_name: raw_frame.short_name.clone(),
                dbc_name: dbc_msg_name,
                source_id: raw_frame.meta.get("sourceId").cloned(),
                has_dbc_provenance,
                can_id,
                extended: trig.extended,
                fd,
                dlc,
                receive,
                transmitter,
                cycle_time_ms,
                comment: raw_frame
                    .meta
                    .get("comment")
                    .cloned()
                    .filter(|c| !c.is_empty()),
                com_tx_period_ms: com_ipdu.and_then(|c| c.tx_period_ms),
                triggering_path: trig.path,
                pdu_triggering_path: trig.pdu_trigger_ref,
                frame_port_path: trig.frame_port_ref,
                pdu_port_path,
                frame_path: trig.frame_ref,
                pdu_path: pdu_ref.clone(),
                ecuc_pdu_path,
                canif_pdu_path: canif_pdu.map(|c| c.path.clone()),
                com_ipdu_path: com_ipdu.map(|c| c.path.clone()),
                pdur_standard_paths,
                signals: existing_sigs,
                signal_groups: existing_groups,
            });
        }

        if hrh_ref.is_none() {
            hrh_ref = diag_hrh_ref;
        }
        if tx_buffer_ref.is_none() {
            tx_buffer_ref = diag_tx_buffer_ref;
        }
        // Clearing a generated channel removes the PDU links, but its connector
        // and CanIf handles keep the shared suffix assigned by the DBC importer.
        if hrh_ref.is_none()
            && tx_buffer_ref.is_none()
            && raw_cluster.meta.contains_key("sourceId")
            && let Some(suffix) = raw_cluster
                .connector_path
                .as_deref()
                .and_then(|p| p.rsplit('/').next())
                .and_then(|name| name.strip_prefix("CanConnector"))
                .filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
        {
            let rx = format!("/Configuration/CanIf/Config/Handles/Receive{suffix}");
            let tx = format!("/Configuration/CanIf/Config/TransmitBuffer{suffix}");
            if let Some(controller) = resolve_controller_from_canif(Some(&rx), None)
                && resolve_controller_from_canif(None, Some(&tx)).as_ref() == Some(&controller)
            {
                hrh_ref = Some(rx);
                tx_buffer_ref = Some(tx);
            }
        }
        let can_controller_path = resolved_ctrl_path
            .or_else(|| resolve_controller_from_canif(hrh_ref.as_deref(), tx_buffer_ref.as_deref()))
            .or_else(|| {
                if can_controllers.len() == 1 {
                    can_controllers.keys().next().cloned()
                } else {
                    None
                }
            });
        let ctrl_entry = can_controller_path
            .as_deref()
            .and_then(|p| can_controllers.get(p));
        let ctrl_fd = ctrl_entry.is_some_and(|c| c.fd_enabled);
        let nominal_bitrate = raw_cluster
            .nominal_bitrate
            .filter(|rate| *rate > 0)
            .or_else(|| ctrl_entry.and_then(|c| c.nominal_bps))
            .unwrap_or(DEFAULT_NOMINAL_BITRATE);
        let data_bitrate = ctrl_entry.and_then(|c| c.fd_data_bps);
        let default_baudrate_config_path =
            ctrl_entry.and_then(|c| c.default_baudrate_config_path.clone());
        let rx_hoh_path = can_controller_path.as_deref().and_then(|cp| {
            can_hohs.iter().find_map(|(path, kind, ctrl_ref)| {
                (kind == "RECEIVE" && ctrl_ref.as_deref() == Some(cp)).then(|| path.clone())
            })
        });
        let tx_hoh_path = can_controller_path.as_deref().and_then(|cp| {
            can_hohs.iter().find_map(|(path, kind, ctrl_ref)| {
                (kind == "TRANSMIT" && ctrl_ref.as_deref() == Some(cp)).then(|| path.clone())
            })
        });

        existing_clusters.push(ExistingCluster {
            index: cluster_idx,
            short_name: raw_cluster.short_name,
            channel_name,
            dbc_ecu_node: raw_cluster.meta.get("ecuNode").cloned(),
            path: raw_cluster.path,
            physical_channel_path: raw_cluster.physical_channel_path,
            connector_path: raw_cluster.connector_path,
            nominal_bitrate,
            fd_enabled: any_fd || ctrl_fd,
            data_bitrate,
            default_baudrate_config_path,
            frames: existing_frames,
            diagnostic_frames,
            hrh_ref,
            tx_buffer_ref,
            can_controller_path,
            rx_hoh_path,
            tx_hoh_path,
        });
    }

    if ecu_name.is_empty() {
        ecu_name = "Ecu".to_owned();
    }
    let default_ecu_node = ecu_node_override.unwrap_or_else(|| ecu_name.clone());

    WorkspaceCommModel {
        files,
        ecu_name,
        default_ecu_node,
        tx_period_ms: tx_period_ms.unwrap_or(DEFAULT_ECU_TX_PERIOD_MS),
        clusters: existing_clusters,
        all_short_names,
        ecuc_modules,
        canif_rx_containers,
        canif_tx_containers,
        canif_pdu_channel,
        used_pdur_handles,
        used_cbk_handles,
        references,
        nodes_by_path,
        echo_swc_path,
        echo_periodic_path,
        echo_instance_ref,
        root_composition_ref,
        extract_package_loc,
        data_mappings_loc,
        ecuc_pdus_loc,
        com_config_loc,
        canif_config_loc,
        pdur_routes_loc,
        rte_com_user_loc,
        types_package_loc,
        type_mapping_set_loc,
        existing_types,
    }
}

#[derive(Default)]
pub(in crate::dbc) struct RawWorkspaceIndex {
    ecu_name: String,
    ecu_node_override: Option<String>,
    tx_period_ms: Option<u32>,
    frame_port_dirs: BTreeMap<String, String>,
    signal_port_timeouts: BTreeMap<String, u32>,
    base_type_kind: BTreeMap<String, (&'static str, bool)>,
    signals: BTreeMap<String, RawSignalInfo>,
    signal_groups: BTreeMap<String, RawISignalGroupInfo>,
    pdus: BTreeMap<String, RawPduInfo>,
    frames: BTreeMap<String, RawFrameInfo>,
    clusters: Vec<RawCluster>,
    ecuc_pdu_by_trigger: BTreeMap<String, String>,
    com_signals_by_mapping: BTreeMap<String, RawComSignal>,
    com_signal_groups_by_mapping: BTreeMap<String, RawComSignalGroup>,
    com_ipdus_by_ecuc_pdu: BTreeMap<String, RawComIPdu>,
    canif_pdus_by_ecuc_pdu: BTreeMap<String, RawCanIfPdu>,
    com_user_by_mapping: BTreeMap<String, String>,
    com_user_group_by_mapping: BTreeMap<String, String>,
    pdur_src_by_path: BTreeMap<String, (Option<String>, Option<bool>)>,
    pdur_dest_by_path: BTreeMap<String, Option<String>>,
    pdur_raw_routes: Vec<(String, Option<String>, Vec<String>)>,
    can_controllers: BTreeMap<String, RawCanController>,
    canif_hrh_to_ctrl: BTreeMap<String, String>,
    canif_hth_to_ctrl: BTreeMap<String, String>,
    canif_buf_to_hth: BTreeMap<String, String>,
    canif_ctrl_to_can_ctrl: BTreeMap<String, String>,
    can_hohs: Vec<(String, String, Option<String>)>,
    sr_mappings: Vec<RawSrMapping>,
    sr_group_mappings: Vec<RawSrGroupMapping>,
    interface_app_type: BTreeMap<String, String>,
    data_type_maps: BTreeMap<String, (NodeLoc, String)>,
    var_access_by_port: BTreeMap<String, String>,
    all_short_names: BTreeSet<String>,
    ecuc_modules: BTreeSet<String>,
    canif_rx_containers: Vec<(String, u16)>,
    canif_tx_containers: Vec<(String, u16)>,
    used_pdur_handles: BTreeSet<u16>,
    used_cbk_handles: BTreeSet<u16>,
    references: Vec<ReferenceOccurrence>,
    nodes_by_path: BTreeMap<String, NodeLoc>,
    echo_swc_path: Option<String>,
    echo_periodic_path: Option<String>,
    extract_package_loc: Option<NodeLoc>,
    data_mappings_loc: Option<NodeLoc>,
    ecuc_pdus_loc: Option<NodeLoc>,
    com_config_loc: Option<NodeLoc>,
    canif_config_loc: Option<NodeLoc>,
    pdur_routes_loc: Option<NodeLoc>,
    rte_com_user_loc: Option<NodeLoc>,
    types_package_loc: Option<NodeLoc>,
    type_mapping_set_loc: Option<NodeLoc>,
    existing_types: BTreeSet<String>,
}

impl RawWorkspaceIndex {
    fn collect(
        &mut self,
        node: Node<'_, '_>,
        file_idx: usize,
        file_name: &str,
        parent_path: &str,
        owner_stack: &mut Vec<(String, Range<usize>, String, Option<String>)>,
    ) {
        let tag = node.tag_name().name();
        let short_name = child_text(node, "SHORT-NAME");
        let def_ref = child_text(node, "DEFINITION-REF").map(str::to_owned);

        let (current_path, pushed_owner) = match short_name {
            Some(name) if !name.is_empty() => {
                self.all_short_names.insert(name.to_owned());
                let path = if parent_path.is_empty() {
                    format!("/{name}")
                } else {
                    format!("{parent_path}/{name}")
                };
                self.nodes_by_path.insert(
                    path.clone(),
                    NodeLoc {
                        file_idx,
                        range: node.range(),
                        path: path.clone(),
                    },
                );
                owner_stack.push((path.clone(), node.range(), tag.to_owned(), def_ref.clone()));
                (path, true)
            }
            _ => {
                if matches!(
                    tag,
                    "SENDER-RECEIVER-TO-SIGNAL-MAPPING"
                        | "SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING"
                        | "DATA-TYPE-MAP"
                        | "ASSEMBLY-SW-CONNECTOR"
                        | "DELEGATION-SW-CONNECTOR"
                ) {
                    let display_owner = if matches!(
                        tag,
                        "SENDER-RECEIVER-TO-SIGNAL-MAPPING"
                            | "SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING"
                    ) {
                        let port = node
                            .descendants()
                            .find(|n| n.has_tag_name("CONTEXT-PORT-REF"))
                            .and_then(|n| n.text())
                            .map(str::trim);
                        match port {
                            Some(p) if !p.is_empty() => format!("{parent_path}/{tag} ({p})"),
                            _ => format!("{parent_path}/{tag}"),
                        }
                    } else {
                        format!("{parent_path}/{tag}")
                    };
                    owner_stack.push((
                        display_owner,
                        node.range(),
                        tag.to_owned(),
                        def_ref.clone(),
                    ));
                    (parent_path.to_owned(), true)
                } else {
                    (parent_path.to_owned(), false)
                }
            }
        };

        // Record every *-REF / *-TREF (excluding DEFINITION-REF) and product <SD> reference for impact scanning.
        let is_ref_tag =
            (tag.ends_with("-REF") || tag.ends_with("-TREF")) && tag != "DEFINITION-REF";
        let is_sd_ref = crate::arxml::is_product_sd_reference(node);
        if (is_ref_tag || is_sd_ref)
            && let Some(target) = node.text().map(str::trim).filter(|s| s.starts_with('/'))
            && !target.starts_with("/AUTOSAR/EcucDefs/")
            && let Some((owner_path, owner_range, owner_tag, owner_def)) = owner_stack.last()
        {
            let sdg_gid = if is_sd_ref {
                node.parent_element()
                    .and_then(|p| p.attribute("GID"))
                    .map(str::to_owned)
            } else {
                None
            };
            self.references.push(ReferenceOccurrence {
                file_idx,
                file_name: file_name.to_owned(),
                owner_path: owner_path.clone(),
                owner_range: owner_range.clone(),
                ref_range: node.range(),
                owner_tag: owner_tag.clone(),
                owner_def_ref: owner_def.clone(),
                sdg_gid,
                target_path: target.to_owned(),
            });
        }

        match tag {
            "AR-PACKAGE" => {
                if short_name == Some("Extract") && self.extract_package_loc.is_none() {
                    self.extract_package_loc = self.nodes_by_path.get(&current_path).cloned();
                } else if short_name == Some("Types") && self.types_package_loc.is_none() {
                    self.types_package_loc = self.nodes_by_path.get(&current_path).cloned();
                }
            }
            "DATA-MAPPINGS" => {
                if self.data_mappings_loc.is_none() {
                    self.data_mappings_loc = Some(NodeLoc {
                        file_idx,
                        range: node.range(),
                        path: current_path.clone(),
                    });
                }
            }
            "DATA-TYPE-MAPPING-SET" => {
                if short_name == Some("ApplicationTypes")
                    || (self.type_mapping_set_loc.is_none() && current_path.starts_with("/Types/"))
                {
                    self.type_mapping_set_loc = self.nodes_by_path.get(&current_path).cloned();
                }
            }
            "SW-BASE-TYPE"
            | "IMPLEMENTATION-DATA-TYPE"
            | "APPLICATION-PRIMITIVE-DATA-TYPE"
            | "APPLICATION-RECORD-DATA-TYPE"
            | "SENDER-RECEIVER-INTERFACE" => {
                self.existing_types.insert(current_path.clone());
                if tag == "SW-BASE-TYPE" {
                    let encoding = child_text(node, "BASE-TYPE-ENCODING").unwrap_or("");
                    let native = child_text(node, "NATIVE-DECLARATION").unwrap_or("");
                    let size = child_text(node, "BASE-TYPE-SIZE").unwrap_or("");
                    let kind = if encoding == "IEEE754" {
                        if native == "float64" || size == "64" {
                            ("float64", false)
                        } else {
                            ("float32", false)
                        }
                    } else if encoding == "2C"
                        || native.starts_with("sint")
                        || native.starts_with("int")
                    {
                        ("sint", true)
                    } else {
                        ("uint", false)
                    };
                    self.base_type_kind.insert(current_path.clone(), kind);
                } else if tag == "SENDER-RECEIVER-INTERFACE"
                    && let Some(app_ref) = node
                        .descendants()
                        .find(|n| n.has_tag_name("TYPE-TREF"))
                        .and_then(|n| n.text())
                        .map(str::trim)
                {
                    self.interface_app_type
                        .insert(current_path.clone(), app_ref.to_owned());
                }
            }
            "DATA-TYPE-MAP" => {
                if let (Some(app_ref), Some(impl_ref)) = (
                    child_text(node, "APPLICATION-DATA-TYPE-REF"),
                    child_text(node, "IMPLEMENTATION-DATA-TYPE-REF"),
                ) {
                    self.data_type_maps.insert(
                        app_ref.to_owned(),
                        (
                            NodeLoc {
                                file_idx,
                                range: node.range(),
                                path: current_path.clone(),
                            },
                            impl_ref.to_owned(),
                        ),
                    );
                }
            }
            "ECU-INSTANCE" => {
                if self.ecu_name.is_empty()
                    && let Some(name) = short_name
                {
                    self.ecu_name = name.to_owned();
                }
                let meta = extract_dbc_admin_data(node);
                if self.ecu_node_override.is_none()
                    && let Some(n) = meta.get("ecuNode").filter(|s| !s.trim().is_empty())
                {
                    self.ecu_node_override = Some(n.clone());
                }
            }
            "APPLICATION-SW-COMPONENT-TYPE" => {
                if self.echo_swc_path.is_none() || short_name == Some("EchoApplication") {
                    self.echo_swc_path = Some(current_path.clone());
                }
            }
            "TIMING-EVENT" => {
                if self.echo_periodic_path.is_none()
                    && self
                        .echo_swc_path
                        .as_deref()
                        .is_some_and(|p| current_path.starts_with(p))
                    && let Some(target) = child_text(node, "START-ON-EVENT-REF")
                {
                    self.echo_periodic_path = Some(target.to_owned());
                }
            }
            "RUNNABLE-ENTITY" => {
                if short_name == Some("Periodic")
                    && self
                        .echo_swc_path
                        .as_deref()
                        .is_some_and(|p| current_path.starts_with(p))
                {
                    self.echo_periodic_path = Some(current_path.clone());
                }
            }
            "VARIABLE-ACCESS" => {
                if self
                    .echo_periodic_path
                    .as_deref()
                    .is_some_and(|p| current_path.starts_with(p))
                    && let Some(port_ref) = node
                        .descendants()
                        .find(|n| n.has_tag_name("PORT-PROTOTYPE-REF"))
                        .and_then(|n| n.text())
                        .map(str::trim)
                {
                    self.var_access_by_port
                        .insert(port_ref.to_owned(), current_path.clone());
                }
            }
            "SENDER-RECEIVER-TO-SIGNAL-MAPPING" => {
                if let Some(sys_sig) = child_text(node, "SYSTEM-SIGNAL-REF") {
                    let component_ref = node
                        .descendants()
                        .find(|n| n.has_tag_name("CONTEXT-COMPONENT-REF"))
                        .and_then(|n| n.text())
                        .map(|s| s.trim().to_owned());
                    let composition_ref = node
                        .descendants()
                        .find(|n| n.has_tag_name("CONTEXT-COMPOSITION-REF"))
                        .and_then(|n| n.text())
                        .map(|s| s.trim().to_owned());
                    let port_ref = node
                        .descendants()
                        .find(|n| n.has_tag_name("CONTEXT-PORT-REF"))
                        .and_then(|n| n.text())
                        .map(|s| s.trim().to_owned());
                    self.sr_mappings.push(RawSrMapping {
                        loc: NodeLoc {
                            file_idx,
                            range: node.range(),
                            path: current_path.clone(),
                        },
                        system_signal_ref: sys_sig.to_owned(),
                        component_ref,
                        composition_ref,
                        port_ref,
                    });
                }
            }
            "SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING" => {
                if let Some(sys_group) = child_text(node, "SIGNAL-GROUP-REF") {
                    let component_ref = node
                        .descendants()
                        .find(|n| n.has_tag_name("CONTEXT-COMPONENT-REF"))
                        .and_then(|n| n.text())
                        .map(|s| s.trim().to_owned());
                    let composition_ref = node
                        .descendants()
                        .find(|n| n.has_tag_name("CONTEXT-COMPOSITION-REF"))
                        .and_then(|n| n.text())
                        .map(|s| s.trim().to_owned());
                    let port_ref = node
                        .descendants()
                        .find(|n| n.has_tag_name("CONTEXT-PORT-REF"))
                        .and_then(|n| n.text())
                        .map(|s| s.trim().to_owned());
                    let interface_path = node
                        .descendants()
                        .find(|n| n.has_tag_name("TARGET-DATA-PROTOTYPE-REF"))
                        .and_then(|n| n.text())
                        .map(str::trim)
                        .and_then(|p| p.rsplit_once('/').map(|(iface, _)| iface.to_owned()));
                    self.sr_group_mappings.push(RawSrGroupMapping {
                        loc: NodeLoc {
                            file_idx,
                            range: node.range(),
                            path: current_path.clone(),
                        },
                        system_group_ref: sys_group.to_owned(),
                        component_ref,
                        composition_ref,
                        port_ref,
                        interface_path,
                    });
                }
            }
            "FRAME-PORT" => {
                if let Some(dir) = child_text(node, "COMMUNICATION-DIRECTION") {
                    self.frame_port_dirs
                        .insert(current_path.clone(), dir.to_owned());
                }
            }
            "I-SIGNAL-PORT" => {
                if let Some(timeout_s) = child_text(node, "TIMEOUT")
                    && let Some(ms) = seconds_str_to_ms(timeout_s)
                {
                    self.signal_port_timeouts.insert(current_path.clone(), ms);
                }
            }
            "I-SIGNAL" => {
                let bit_length = child_text(node, "LENGTH")
                    .and_then(|v| v.parse::<u16>().ok())
                    .unwrap_or(0);
                let initial_value = node
                    .descendants()
                    .find(|n| n.has_tag_name("VALUE"))
                    .and_then(|n| n.text())
                    .map(|v| v.trim().to_owned())
                    .filter(|v| !v.is_empty());
                let base_type_ref = node
                    .descendants()
                    .find(|n| n.has_tag_name("BASE-TYPE-REF"))
                    .and_then(|n| n.text())
                    .map(|s| s.trim().to_owned());
                let system_signal_ref = child_text(node, "SYSTEM-SIGNAL-REF").map(str::to_owned);
                self.signals.insert(
                    current_path.clone(),
                    RawSignalInfo {
                        short_name: short_name.unwrap_or("").to_owned(),
                        bit_length,
                        initial_value,
                        base_type_ref,
                        system_signal_ref,
                        meta: extract_dbc_admin_data(node),
                    },
                );
            }
            "I-SIGNAL-GROUP" => {
                let i_signal_refs = node
                    .descendants()
                    .filter(|n| n.has_tag_name("I-SIGNAL-REF"))
                    .filter_map(|n| n.text().map(|s| s.trim().to_owned()))
                    .collect();
                let system_signal_group_ref =
                    child_text(node, "SYSTEM-SIGNAL-GROUP-REF").map(str::to_owned);
                self.signal_groups.insert(
                    current_path.clone(),
                    RawISignalGroupInfo {
                        short_name: short_name.unwrap_or("").to_owned(),
                        i_signal_refs,
                        system_signal_group_ref,
                        meta: extract_dbc_admin_data(node),
                    },
                );
            }
            "I-SIGNAL-I-PDU" => {
                let length = child_text(node, "LENGTH")
                    .and_then(|v| v.parse::<u8>().ok())
                    .unwrap_or(0);
                let mut mappings = Vec::new();
                let mut group_mappings = Vec::new();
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
                    if let Some(group_ref) = child_text(map, "I-SIGNAL-GROUP-REF") {
                        group_mappings.push(RawSignalGroupMapping {
                            mapping_path,
                            i_signal_group_ref: group_ref.to_owned(),
                        });
                        continue;
                    }
                    let Some(sig_ref) = child_text(map, "I-SIGNAL-REF") else {
                        continue;
                    };
                    let start_position = child_text(map, "START-POSITION")
                        .and_then(|v| v.parse::<u16>().ok())
                        .unwrap_or(0);
                    let big_endian = child_text(map, "PACKING-BYTE-ORDER")
                        == Some("MOST-SIGNIFICANT-BYTE-FIRST");
                    mappings.push(RawSignalMapping {
                        mapping_path,
                        i_signal_ref: sig_ref.to_owned(),
                        start_position,
                        big_endian,
                    });
                }
                self.pdus.insert(
                    current_path.clone(),
                    RawPduInfo {
                        length,
                        mappings,
                        group_mappings,
                    },
                );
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
                self.frames.insert(
                    current_path.clone(),
                    RawFrameInfo {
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
                    .and_then(|v| v.trim().parse::<u32>().ok());
                let connector_path = node
                    .descendants()
                    .find(|n| n.has_tag_name("COMMUNICATION-CONNECTOR-REF"))
                    .and_then(|n| n.text())
                    .map(|s| s.trim().to_owned());
                let channel_short = node
                    .descendants()
                    .find(|n| n.has_tag_name("CAN-PHYSICAL-CHANNEL"))
                    .and_then(|c| child_text(c, "SHORT-NAME"))
                    .unwrap_or("Channel");
                let channel_prefix = format!("{current_path}/{channel_short}");

                let mut triggerings = Vec::new();
                for trig in node
                    .descendants()
                    .filter(|n| n.has_tag_name("CAN-FRAME-TRIGGERING"))
                {
                    let Some(frame_ref) = child_text(trig, "FRAME-REF") else {
                        continue;
                    };
                    let t_short = child_text(trig, "SHORT-NAME").unwrap_or("");
                    let t_path = format!("{channel_prefix}/{t_short}");
                    let can_id = child_text(trig, "IDENTIFIER")
                        .and_then(parse_u32_any_radix)
                        .unwrap_or(0);
                    let extended = child_text(trig, "CAN-ADDRESSING-MODE") == Some("EXTENDED");
                    let fd = child_text(trig, "CAN-FD-FRAME-SUPPORT") == Some("true");
                    let frame_port_ref = trig
                        .descendants()
                        .find(|n| n.has_tag_name("FRAME-PORT-REF"))
                        .and_then(|n| n.text())
                        .map(|s| s.trim().to_owned());
                    let pdu_trigger_ref = trig
                        .descendants()
                        .find(|n| n.has_tag_name("PDU-TRIGGERING-REF"))
                        .and_then(|n| n.text())
                        .map(|s| s.trim().to_owned());
                    triggerings.push(RawTriggering {
                        path: t_path,
                        frame_ref: frame_ref.to_owned(),
                        pdu_trigger_ref,
                        frame_port_ref,
                        can_id,
                        extended,
                        fd,
                    });
                }

                let mut signal_triggers_by_isig = BTreeMap::new();
                for st in node
                    .descendants()
                    .filter(|n| n.has_tag_name("I-SIGNAL-TRIGGERING"))
                {
                    let st_short = child_text(st, "SHORT-NAME").unwrap_or("");
                    let st_path = format!("{channel_prefix}/{st_short}");
                    if let Some(isig_ref) = child_text(st, "I-SIGNAL-REF") {
                        let port_ref = st
                            .descendants()
                            .find(|n| n.has_tag_name("I-SIGNAL-PORT-REF"))
                            .and_then(|n| n.text())
                            .map(|s| s.trim().to_owned());
                        signal_triggers_by_isig.insert(isig_ref.to_owned(), (st_path, port_ref));
                    }
                }

                let mut pdu_triggers_port_by_path = BTreeMap::new();
                for pt in node
                    .descendants()
                    .filter(|n| n.has_tag_name("PDU-TRIGGERING"))
                {
                    let pt_short = child_text(pt, "SHORT-NAME").unwrap_or("");
                    let pt_path = format!("{channel_prefix}/{pt_short}");
                    let port_ref = pt
                        .descendants()
                        .find(|n| n.has_tag_name("I-PDU-PORT-REF"))
                        .and_then(|n| n.text())
                        .map(|s| s.trim().to_owned());
                    pdu_triggers_port_by_path.insert(pt_path, port_ref);
                }

                self.clusters.push(RawCluster {
                    short_name: short_name.unwrap_or("CanCluster").to_owned(),
                    path: current_path.clone(),
                    physical_channel_path: channel_prefix,
                    connector_path,
                    nominal_bitrate,
                    meta: extract_dbc_admin_data(node),
                    triggerings,
                    signal_triggers_by_isig,
                    pdu_triggers_port_by_path,
                });
            }
            "ECUC-MODULE-CONFIGURATION-VALUES" => {
                if let Some(name) = short_name {
                    self.ecuc_modules.insert(name.to_owned());
                }
            }
            "ECUC-CONTAINER-VALUE" => {
                if let Some(def) = def_ref.as_deref() {
                    if def.ends_with("/EcuC/EcucConfigSet/EcucPduCollection") {
                        self.ecuc_pdus_loc
                            .get_or_insert_with(|| self.nodes_by_path[&current_path].clone());
                    } else if def.ends_with("/EcuC/EcucConfigSet/EcucPduCollection/Pdu") {
                        for r in direct_ecuc_refs(node) {
                            if child_text(r, "DEFINITION-REF")
                                .is_some_and(|d| d.ends_with("/SysTPduToFrameTriggeringRef"))
                                && let Some(target) = child_text(r, "VALUE-REF")
                            {
                                self.ecuc_pdu_by_trigger
                                    .insert(target.to_owned(), current_path.clone());
                            }
                        }
                    } else if def.ends_with("/Com/ComConfig") {
                        self.com_config_loc
                            .get_or_insert_with(|| self.nodes_by_path[&current_path].clone());
                    } else if def.ends_with("/Com/ComConfig/ComMainFunctionTx") {
                        if self.tx_period_ms.is_none()
                            && let Some(v) = ecuc_param_text(node, "/ComMainTxTimeBase")
                            && let Some(ms) = seconds_str_to_ms(v)
                            && ms > 0
                        {
                            self.tx_period_ms = Some(ms);
                        }
                    } else if def.ends_with("/Com/ComConfig/ComSignal") {
                        let cs = parse_raw_com_signal(node, &current_path, None, None);
                        if let Some(mref) = cs.mapping_ref.clone() {
                            self.com_signals_by_mapping.insert(mref, cs);
                        }
                    } else if def.ends_with("/Com/ComConfig/ComSignalGroup") {
                        let group_timeout =
                            ecuc_param_text(node, "/ComTimeout").and_then(seconds_str_to_ms);
                        let mapping_ref = direct_ecuc_refs(node).into_iter().find_map(|r| {
                            child_text(r, "DEFINITION-REF")
                                .is_some_and(|d| d.ends_with("/ComSystemTemplateSignalGroupRef"))
                                .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                                .flatten()
                        });
                        if let Some(mref) = mapping_ref {
                            self.com_signal_groups_by_mapping.insert(
                                mref,
                                RawComSignalGroup {
                                    path: current_path.clone(),
                                    short_name: short_name.unwrap_or("").to_owned(),
                                },
                            );
                        }
                        if let Some(sub) =
                            node.children().find(|c| c.has_tag_name("SUB-CONTAINERS"))
                        {
                            for child_c in sub
                                .children()
                                .filter(|c| c.has_tag_name("ECUC-CONTAINER-VALUE"))
                            {
                                if child_text(child_c, "DEFINITION-REF")
                                    .is_some_and(|d| d.ends_with("/ComGroupSignal"))
                                    && let Some(m_short) = child_text(child_c, "SHORT-NAME")
                                {
                                    let m_path = format!("{current_path}/{m_short}");
                                    let cs = parse_raw_com_signal(
                                        child_c,
                                        &m_path,
                                        Some(&current_path),
                                        group_timeout,
                                    );
                                    if let Some(mref) = cs.mapping_ref.clone() {
                                        self.com_signals_by_mapping.insert(mref, cs);
                                    }
                                }
                            }
                        }
                    } else if def.ends_with("/Com/ComConfig/ComIPdu") {
                        let dir_send =
                            ecuc_param_text(node, "/ComIPduDirection").map(|v| v == "SEND");
                        let tx_period_ms_val = node
                            .descendants()
                            .filter(|n| n.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE"))
                            .find_map(|param| {
                                child_text(param, "DEFINITION-REF")
                                    .is_some_and(|d| d.ends_with("/ComTxModeTimePeriod"))
                                    .then(|| child_text(param, "VALUE").and_then(seconds_str_to_ms))
                                    .flatten()
                            });
                        let ecuc_ref = direct_ecuc_refs(node).into_iter().find_map(|r| {
                            child_text(r, "DEFINITION-REF")
                                .is_some_and(|d| d.ends_with("/ComPduIdRef"))
                                .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                                .flatten()
                        });
                        if let Some(ep) = ecuc_ref {
                            self.com_ipdus_by_ecuc_pdu.insert(
                                ep,
                                RawComIPdu {
                                    path: current_path.clone(),
                                    direction_send: dir_send,
                                    tx_period_ms: tx_period_ms_val,
                                },
                            );
                        }
                    } else if def.ends_with("/CanIf/CanIfInitCfg") {
                        self.canif_config_loc
                            .get_or_insert_with(|| self.nodes_by_path[&current_path].clone());
                    } else if def.ends_with("/CanIf/CanIfInitCfg/CanIfRxPduCfg") {
                        if let Some(id) = ecuc_param_text(node, "/CanIfRxPduId")
                            .and_then(|s| s.parse::<u16>().ok())
                        {
                            self.canif_rx_containers.push((current_path.clone(), id));
                        }
                        let can_id =
                            ecuc_param_text(node, "/CanIfRxPduCanId").and_then(parse_u32_any_radix);
                        let mut ecuc_pdu = None;
                        let mut hrh = None;
                        for r in direct_ecuc_refs(node) {
                            if let Some(d) = child_text(r, "DEFINITION-REF") {
                                if d.ends_with("/CanIfRxPduRef") {
                                    ecuc_pdu = child_text(r, "VALUE-REF").map(str::to_owned);
                                } else if d.ends_with("/CanIfRxPduHrhIdRef") {
                                    hrh = child_text(r, "VALUE-REF").map(str::to_owned);
                                }
                            }
                        }
                        if let Some(ep) = ecuc_pdu {
                            self.canif_pdus_by_ecuc_pdu.insert(
                                ep,
                                RawCanIfPdu {
                                    path: current_path.clone(),
                                    receive: true,
                                    can_id,
                                    hrh_ref: hrh,
                                    tx_buffer_ref: None,
                                },
                            );
                        }
                    } else if def.ends_with("/CanIf/CanIfInitCfg/CanIfTxPduCfg") {
                        if let Some(id) = ecuc_param_text(node, "/CanIfTxPduId")
                            .and_then(|s| s.parse::<u16>().ok())
                        {
                            self.canif_tx_containers.push((current_path.clone(), id));
                        }
                        let can_id =
                            ecuc_param_text(node, "/CanIfTxPduCanId").and_then(parse_u32_any_radix);
                        let mut ecuc_pdu = None;
                        let mut buf = None;
                        for r in direct_ecuc_refs(node) {
                            if let Some(d) = child_text(r, "DEFINITION-REF") {
                                if d.ends_with("/CanIfTxPduRef") {
                                    ecuc_pdu = child_text(r, "VALUE-REF").map(str::to_owned);
                                } else if d.ends_with("/CanIfTxPduBufferRef") {
                                    buf = child_text(r, "VALUE-REF").map(str::to_owned);
                                }
                            }
                        }
                        if let Some(ep) = ecuc_pdu {
                            self.canif_pdus_by_ecuc_pdu.insert(
                                ep,
                                RawCanIfPdu {
                                    path: current_path.clone(),
                                    receive: false,
                                    can_id,
                                    hrh_ref: None,
                                    tx_buffer_ref: buf,
                                },
                            );
                        }
                    } else if def.ends_with("/PduR/PduRRoutingPaths") {
                        self.pdur_routes_loc
                            .get_or_insert_with(|| self.nodes_by_path[&current_path].clone());
                    } else if def.ends_with("/PduR/PduRRoutingPaths/PduRSrcPdu") {
                        if let Some(h) = ecuc_param_text(node, "/PduRSourcePduHandleId")
                            .and_then(|s| s.parse::<u16>().ok())
                        {
                            self.used_pdur_handles.insert(h);
                        }
                        let up_conf = ecuc_param_text(node, "/PduRSrcPduUpTxConf")
                            .map(|v| matches!(v, "true" | "1"));
                        let pdu_ref = direct_ecuc_refs(node).into_iter().find_map(|r| {
                            child_text(r, "DEFINITION-REF")
                                .is_some_and(|d| d.ends_with("/PduRSrcPduRef"))
                                .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                                .flatten()
                        });
                        self.pdur_src_by_path
                            .insert(current_path.clone(), (pdu_ref, up_conf));
                    } else if def.ends_with("/PduR/PduRRoutingPaths/PduRDestPdu") {
                        if let Some(h) = ecuc_param_text(node, "/PduRDestPduHandleId")
                            .and_then(|s| s.parse::<u16>().ok())
                        {
                            self.used_pdur_handles.insert(h);
                        }
                        let pdu_ref = direct_ecuc_refs(node).into_iter().find_map(|r| {
                            child_text(r, "DEFINITION-REF")
                                .is_some_and(|d| d.ends_with("/PduRDestPduRef"))
                                .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                                .flatten()
                        });
                        self.pdur_dest_by_path.insert(current_path.clone(), pdu_ref);
                    } else if def.ends_with("/PduR/PduRRoutingPaths/PduRRoutingPath") {
                        let mut src_ref = None;
                        let mut dest_refs = Vec::new();
                        for r in direct_ecuc_refs(node) {
                            if let Some(d) = child_text(r, "DEFINITION-REF") {
                                if d.ends_with("/PduRSrcPduRRef") {
                                    src_ref = child_text(r, "VALUE-REF").map(str::to_owned);
                                } else if d.ends_with("/PduRDestPduRRef")
                                    && let Some(v) = child_text(r, "VALUE-REF")
                                {
                                    dest_refs.push(v.to_owned());
                                }
                            }
                        }
                        self.pdur_raw_routes
                            .push((current_path.clone(), src_ref, dest_refs));
                    } else if def.ends_with("/Rte/RteComUser/ComUserModuleCnf") {
                        self.rte_com_user_loc
                            .get_or_insert_with(|| self.nodes_by_path[&current_path].clone());
                    } else if def.ends_with("/Rte/RteComUser/ComUserModuleCnf/ComUserSignal") {
                        if let Some(h) = ecuc_param_text(node, "/ComUserCbkHandleId")
                            .and_then(|s| s.parse::<u16>().ok())
                        {
                            self.used_cbk_handles.insert(h);
                        }
                        for r in direct_ecuc_refs(node) {
                            if child_text(r, "DEFINITION-REF").is_some_and(|d| {
                                d.ends_with("/ComUserSystemTemplateSystemSignalRef")
                            }) && let Some(target) = child_text(r, "VALUE-REF")
                            {
                                self.com_user_by_mapping
                                    .insert(target.to_owned(), current_path.clone());
                            }
                        }
                    } else if def.ends_with("/Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup") {
                        if let Some(h) = ecuc_param_text(node, "/ComUserCbkHandleId")
                            .and_then(|s| s.parse::<u16>().ok())
                        {
                            self.used_cbk_handles.insert(h);
                        }
                        for r in direct_ecuc_refs(node) {
                            if child_text(r, "DEFINITION-REF").is_some_and(|d| {
                                d.ends_with("/ComUserSystemTemplateSignalGroupRef")
                            }) && let Some(target) = child_text(r, "VALUE-REF")
                            {
                                self.com_user_group_by_mapping
                                    .insert(target.to_owned(), current_path.clone());
                            }
                        }
                    } else if def.ends_with("/CanIfHrhCfg") {
                        if let Some(ctrl_ref) = direct_ecuc_refs(node).into_iter().find_map(|r| {
                            child_text(r, "DEFINITION-REF")
                                .is_some_and(|d| d.ends_with("/CanIfHrhCanCtrlIdRef"))
                                .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                                .flatten()
                        }) {
                            self.canif_hrh_to_ctrl
                                .insert(current_path.clone(), ctrl_ref);
                        }
                    } else if def.ends_with("/CanIfHthCfg") {
                        if let Some(ctrl_ref) = direct_ecuc_refs(node).into_iter().find_map(|r| {
                            child_text(r, "DEFINITION-REF")
                                .is_some_and(|d| d.ends_with("/CanIfHthCanCtrlIdRef"))
                                .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                                .flatten()
                        }) {
                            self.canif_hth_to_ctrl
                                .insert(current_path.clone(), ctrl_ref);
                        }
                    } else if def.ends_with("/CanIfBufferCfg") {
                        if let Some(hth_ref) = direct_ecuc_refs(node).into_iter().find_map(|r| {
                            child_text(r, "DEFINITION-REF")
                                .is_some_and(|d| d.ends_with("/CanIfBufferHthRef"))
                                .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                                .flatten()
                        }) {
                            self.canif_buf_to_hth.insert(current_path.clone(), hth_ref);
                        }
                    } else if def.ends_with("/CanIfCtrlCfg") {
                        if let Some(can_ctrl_ref) =
                            direct_ecuc_refs(node).into_iter().find_map(|r| {
                                child_text(r, "DEFINITION-REF")
                                    .is_some_and(|d| d.ends_with("/CanIfCtrlCanCtrlRef"))
                                    .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                                    .flatten()
                            })
                        {
                            self.canif_ctrl_to_can_ctrl
                                .insert(current_path.clone(), can_ctrl_ref);
                        }
                    } else if def.ends_with("/Can/CanConfigSet/CanController") {
                        let default_baudrate_ref =
                            direct_ecuc_refs(node).into_iter().find_map(|r| {
                                child_text(r, "DEFINITION-REF")
                                    .is_some_and(|d| d.ends_with("/CanControllerDefaultBaudrate"))
                                    .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                                    .flatten()
                            });
                        let baud_cfgs: Vec<(String, Node<'_, '_>)> = node
                            .descendants()
                            .filter(|n| {
                                n.has_tag_name("ECUC-CONTAINER-VALUE")
                                    && child_text(*n, "DEFINITION-REF").is_some_and(|d| {
                                        d.ends_with("/CanControllerBaudrateConfig")
                                    })
                            })
                            .map(|cfg| {
                                let cfg_path = container_relative_path(node, &current_path, cfg);
                                (cfg_path, cfg)
                            })
                            .collect();
                        let active_baud = default_baudrate_ref
                            .as_deref()
                            .and_then(|target| baud_cfgs.iter().find(|(p, _)| p == target))
                            .or_else(|| baud_cfgs.first());
                        let active_baud_path = active_baud.map(|(p, _)| p.clone());
                        let mut nominal_bps = None;
                        let mut fd_data_bps = None;
                        let mut fd_enabled = false;
                        if let Some((_, baud_node)) = active_baud {
                            if let Some(v) = ecuc_param_text(*baud_node, "/CanControllerBaudRate")
                                && let Ok(kbps) = v.parse::<f64>()
                                && kbps.is_finite()
                                && kbps > 0.0
                            {
                                nominal_bps = Some((kbps * 1000.0).round() as u32);
                            }
                            for sub in baud_node.descendants().filter(|n| {
                                n.has_tag_name("ECUC-CONTAINER-VALUE")
                                    && child_text(*n, "DEFINITION-REF").is_some_and(|d| {
                                        d.ends_with("/CanControllerFdBaudrateConfig")
                                    })
                            }) {
                                fd_enabled = true;
                                if let Some(v) = ecuc_param_text(sub, "/CanControllerFdBaudRate")
                                    && let Ok(kbps) = v.parse::<f64>()
                                    && kbps.is_finite()
                                    && kbps > 0.0
                                {
                                    fd_data_bps = Some((kbps * 1000.0).round() as u32);
                                }
                            }
                        }
                        self.can_controllers.insert(
                            current_path.clone(),
                            RawCanController {
                                default_baudrate_config_path: active_baud_path
                                    .or(default_baudrate_ref),
                                nominal_bps,
                                fd_data_bps,
                                fd_enabled,
                            },
                        );
                    } else if def.ends_with("/Can/CanConfigSet/CanHardwareObject") {
                        let obj_type = ecuc_param_text(node, "/CanObjectType")
                            .unwrap_or("")
                            .to_owned();
                        let ctrl_ref = direct_ecuc_refs(node).into_iter().find_map(|r| {
                            child_text(r, "DEFINITION-REF")
                                .is_some_and(|d| d.ends_with("/CanControllerRef"))
                                .then(|| child_text(r, "VALUE-REF").map(str::to_owned))
                                .flatten()
                        });
                        self.can_hohs
                            .push((current_path.clone(), obj_type, ctrl_ref));
                    }
                }
            }
            _ => {}
        }

        for child in node.children().filter(|c| c.is_element()) {
            self.collect(child, file_idx, file_name, &current_path, owner_stack);
        }

        if pushed_owner {
            owner_stack.pop();
        }
    }
}

fn parse_raw_com_signal(
    node: Node<'_, '_>,
    path: &str,
    group_path: Option<&str>,
    fallback_timeout_ms: Option<u32>,
) -> RawComSignal {
    let mut info = RawComSignal {
        path: path.to_owned(),
        group_path: group_path.map(str::to_owned),
        timeout_ms: fallback_timeout_ms,
        ..RawComSignal::default()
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
        } else if def.ends_with("/ComSignalLength") {
            info.signal_length = val.parse::<u16>().ok();
        } else if def.ends_with("/ComSignalEndianness") {
            info.big_endian = Some(val == "BIG_ENDIAN");
        } else if def.ends_with("/ComSignalType") {
            info.signal_type = Some(val.to_owned());
            info.signed = Some(val.starts_with("SINT"));
        } else if def.ends_with("/ComSignalInitValue") {
            info.init_value = Some(val.to_owned());
        } else if def.ends_with("/ComTimeout") {
            info.timeout_ms = seconds_str_to_ms(val);
        }
    }
    for r in direct_ecuc_refs(node) {
        if child_text(r, "DEFINITION-REF")
            .is_some_and(|d| d.ends_with("/ComSystemTemplateSystemSignalRef"))
        {
            info.mapping_ref = child_text(r, "VALUE-REF").map(str::to_owned);
        }
    }
    info
}

fn container_relative_path(
    ancestor: Node<'_, '_>,
    ancestor_path: &str,
    descendant: Node<'_, '_>,
) -> String {
    let mut parts = Vec::new();
    let mut cur = Some(descendant);
    while let Some(n) = cur {
        if n == ancestor {
            break;
        }
        if let Some(sn) = child_text(n, "SHORT-NAME").filter(|s| !s.is_empty()) {
            parts.push(sn);
        }
        cur = n.parent_element();
    }
    parts.reverse();
    if parts.is_empty() {
        ancestor_path.to_owned()
    } else {
        format!("{ancestor_path}/{}", parts.join("/"))
    }
}

pub(in crate::dbc) fn ecuc_param_text<'a>(
    container: Node<'a, 'a>,
    def_suffix: &str,
) -> Option<&'a str> {
    direct_ecuc_params(container).into_iter().find_map(|param| {
        if child_text(param, "DEFINITION-REF").is_some_and(|d| d.ends_with(def_suffix)) {
            child_text(param, "VALUE")
        } else {
            None
        }
    })
}

pub(super) fn direct_ecuc_params<'a>(node: Node<'a, 'a>) -> Vec<Node<'a, 'a>> {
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

pub(super) fn direct_ecuc_refs<'a>(node: Node<'a, 'a>) -> Vec<Node<'a, 'a>> {
    node.children()
        .find(|c| c.has_tag_name("REFERENCE-VALUES"))
        .map(|rv| {
            rv.children()
                .filter(|c| c.has_tag_name("ECUC-REFERENCE-VALUE"))
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn extract_dbc_admin_data(node: Node<'_, '_>) -> BTreeMap<String, String> {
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

pub(in crate::dbc) fn child_text<'a>(node: Node<'a, 'a>, tag: &str) -> Option<&'a str> {
    node.children()
        .find(|c| c.has_tag_name(tag))
        .and_then(|c| c.text())
        .map(str::trim)
}

fn parse_u32_any_radix(raw: &str) -> Option<u32> {
    let trimmed = raw.trim();
    if let Some(hex) = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
    {
        u32::from_str_radix(hex, 16).ok()
    } else {
        trimmed.parse::<u32>().ok()
    }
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
