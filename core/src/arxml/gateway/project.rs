use super::*;

pub(super) struct XmlIndex<'a> {
    pub paths: BTreeMap<String, (usize, Node<'a, 'a>)>,
    pub containers_by_def: BTreeMap<String, Vec<(usize, Node<'a, 'a>)>>,
    pub nodes_by_tag: BTreeMap<String, Vec<(usize, Node<'a, 'a>)>>,
}

impl<'a> XmlIndex<'a> {
    pub fn build(docs: &'a [Document<'a>]) -> Self {
        let mut paths = BTreeMap::new();
        let mut containers_by_def: BTreeMap<String, Vec<(usize, Node<'a, 'a>)>> = BTreeMap::new();
        let mut nodes_by_tag: BTreeMap<String, Vec<(usize, Node<'a, 'a>)>> = BTreeMap::new();
        for (file_idx, doc) in docs.iter().enumerate() {
            for node in doc.descendants().filter(|n| n.is_element()) {
                let tag = node.tag_name().name();
                if matches!(
                    tag,
                    "CAN-CLUSTER"
                        | "CAN-PHYSICAL-CHANNEL"
                        | "CAN-FRAME-TRIGGERING"
                        | "PDU-TRIGGERING"
                        | "CAN-FRAME"
                        | "I-SIGNAL-I-PDU"
                        | "I-SIGNAL"
                        | "I-SIGNAL-TO-I-PDU-MAPPING"
                        | "COMPU-METHOD"
                        | "UNIT"
                        | "SENDER-RECEIVER-TO-SIGNAL-MAPPING"
                        | "P-PORT-PROTOTYPE"
                        | "R-PORT-PROTOTYPE"
                        | "ECUC-CONTAINER-VALUE"
                ) {
                    nodes_by_tag
                        .entry(tag.to_owned())
                        .or_default()
                        .push((file_idx, node));
                }
                if child_text(node, "SHORT-NAME").is_some() {
                    let path = path_of(node);
                    paths.insert(path, (file_idx, node));
                }
                if tag == "ECUC-CONTAINER-VALUE"
                    && let Some(def) = definition(node)
                {
                    let tail = def.rsplit('/').next().unwrap_or(&def);
                    containers_by_def
                        .entry(tail.to_owned())
                        .or_default()
                        .push((file_idx, node));
                }
            }
        }
        Self {
            paths,
            containers_by_def,
            nodes_by_tag,
        }
    }

    pub fn get(&self, path: &str) -> Option<(usize, Node<'a, 'a>)> {
        self.paths.get(path).copied()
    }

    pub fn containers(&self, def_tail: &str) -> &[(usize, Node<'a, 'a>)] {
        self.containers_by_def
            .get(def_tail)
            .map(Vec::as_slice)
            .unwrap_or(&[])
    }

    pub fn by_tag(&self, tag: &str) -> &[(usize, Node<'a, 'a>)] {
        self.nodes_by_tag.get(tag).map(Vec::as_slice).unwrap_or(&[])
    }
}

pub(super) fn def_tail(node: Node<'_, '_>) -> String {
    definition(node)
        .and_then(|d| d.rsplit('/').next().map(str::to_owned))
        .unwrap_or_default()
}

pub(super) fn param_value<'a>(node: Node<'a, 'a>, key: &str) -> Option<&'a str> {
    node.children()
        .filter(|c| c.has_tag_name("PARAMETER-VALUES"))
        .flat_map(|c| c.children())
        .find(|p| def_tail(*p) == key)
        .and_then(|p| p.children().find(|c| c.has_tag_name("VALUE")))
        .and_then(|v| v.text())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

pub(super) fn ref_value<'a>(node: Node<'a, 'a>, key: &str) -> Option<&'a str> {
    node.children()
        .filter(|c| c.has_tag_name("REFERENCE-VALUES"))
        .flat_map(|c| c.children())
        .find(|p| def_tail(*p) == key)
        .and_then(|p| p.children().find(|c| c.has_tag_name("VALUE-REF")))
        .and_then(|v| v.text())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

pub(super) fn ref_values<'a>(node: Node<'a, 'a>, key: &str) -> Vec<&'a str> {
    node.children()
        .filter(|c| c.has_tag_name("REFERENCE-VALUES"))
        .flat_map(|c| c.children())
        .filter(|p| def_tail(*p) == key)
        .filter_map(|p| {
            p.children()
                .find(|c| c.has_tag_name("VALUE-REF"))
                .and_then(|v| v.text())
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .collect()
}

pub(super) fn descendant_param<'a>(node: Node<'a, 'a>, key: &str) -> Option<&'a str> {
    node.descendants()
        .filter(|n| n.has_tag_name("ECUC-CONTAINER-VALUE"))
        .find_map(|c| param_value(c, key))
}

fn parse_u32(raw: Option<&str>) -> Option<u32> {
    raw.and_then(crate::definitions::unsigned_integer)
}

fn parse_u16(raw: Option<&str>) -> Option<u16> {
    raw.and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u16::try_from(v).ok())
}

fn parse_u8(raw: Option<&str>) -> Option<u8> {
    raw.and_then(crate::definitions::unsigned_integer)
        .and_then(|v| u8::try_from(v).ok())
}

fn parse_bool(raw: Option<&str>) -> Option<bool> {
    match raw {
        Some("true" | "1") => Some(true),
        Some("false" | "0") => Some(false),
        _ => None,
    }
}

fn parse_ms(raw: Option<&str>) -> Option<u32> {
    let text = raw?.trim();
    if text.is_empty() {
        return None;
    }
    let val = text.parse::<f64>().ok()?;
    if !val.is_finite() || val <= 0.0 {
        return None;
    }
    let ms = (val * 1000.0).round();
    if ms > f64::from(u32::MAX) {
        return None;
    }
    Some(ms as u32)
}

fn physical_channel_display_name(physical_channel: &str) -> String {
    let segments: Vec<&str> = physical_channel
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();
    if let Some(tail) = segments.last() {
        let lower = tail.to_ascii_lowercase();
        if !matches!(
            lower.as_str(),
            "channel" | "physicalchannel" | "canphysicalchannel"
        ) {
            return (*tail).to_owned();
        }
        if segments.len() >= 2 {
            return segments[segments.len() - 2].to_owned();
        }
    }
    physical_channel.to_owned()
}

fn parse_can_id_policy(raw: Option<&str>, is_rx: bool) -> (GatewayIdFormat, bool, bool) {
    match raw.map(str::to_ascii_uppercase).as_deref() {
        Some("STANDARD_CAN") => (GatewayIdFormat::Standard, false, is_rx),
        Some("EXTENDED_CAN") => (GatewayIdFormat::Extended, false, is_rx),
        Some("STANDARD_NO_FD_CAN") => (GatewayIdFormat::Standard, false, false),
        Some("EXTENDED_NO_FD_CAN") => (GatewayIdFormat::Extended, false, false),
        Some("STANDARD_FD_CAN") => (GatewayIdFormat::Standard, true, false),
        Some("EXTENDED_FD_CAN") => (GatewayIdFormat::Extended, true, false),
        _ => (GatewayIdFormat::Unknown, false, false),
    }
}

fn parse_bitrate_bps(raw: Option<&str>) -> Option<u32> {
    let value = raw?.trim().parse::<f64>().ok()?;
    if !value.is_finite() || value <= 0.0 {
        return None;
    }
    let bps = if value > 10_000.0 {
        value.round()
    } else {
        (value * 1000.0).round()
    };
    if bps > f64::from(u32::MAX) {
        return None;
    }
    Some(bps as u32)
}

#[derive(Clone, Debug)]
struct ScalingInfo {
    unit: Option<String>,
    factor: Option<f64>,
    offset: Option<f64>,
}

fn extract_scaling_by_i_signal(index: &XmlIndex<'_>) -> BTreeMap<String, ScalingInfo> {
    let mut unit_names: BTreeMap<String, String> = BTreeMap::new();
    for &(_, unit_node) in index.by_tag("UNIT") {
        let path = path_of(unit_node);
        let display = child_text(unit_node, "DISPLAY-NAME")
            .or_else(|| child_text(unit_node, "SHORT-NAME"))
            .unwrap_or_default();
        if !display.is_empty() {
            unit_names.insert(path, display);
        }
    }

    let mut compu_map: BTreeMap<String, ScalingInfo> = BTreeMap::new();
    for &(_, compu) in index.by_tag("COMPU-METHOD") {
        let path = path_of(compu);
        let unit = compu
            .descendants()
            .find(|n| n.has_tag_name("UNIT-REF"))
            .and_then(|n| n.text())
            .map(str::trim)
            .and_then(|u| {
                unit_names
                    .get(u)
                    .cloned()
                    .or_else(|| u.rsplit('/').next().map(str::to_owned))
            });
        let mut factor = None;
        let mut offset = None;
        if let Some(coeffs) = compu
            .descendants()
            .find(|n| n.has_tag_name("COMPU-RATIONAL-COEFFS"))
        {
            let nums: Vec<f64> = coeffs
                .children()
                .find(|c| c.has_tag_name("COMPU-NUMERATOR"))
                .into_iter()
                .flat_map(|c| c.children())
                .filter(|v| v.has_tag_name("V"))
                .filter_map(|v| v.text().and_then(|t| t.trim().parse::<f64>().ok()))
                .collect();
            let dens: Vec<f64> = coeffs
                .children()
                .find(|c| c.has_tag_name("COMPU-DENOMINATOR"))
                .into_iter()
                .flat_map(|c| c.children())
                .filter(|v| v.has_tag_name("V"))
                .filter_map(|v| v.text().and_then(|t| t.trim().parse::<f64>().ok()))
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
        if unit.is_some() || factor.is_some() || offset.is_some() {
            compu_map.insert(
                path,
                ScalingInfo {
                    unit,
                    factor,
                    offset,
                },
            );
        }
    }

    let mut out = BTreeMap::new();
    for &(_, isig) in index.by_tag("I-SIGNAL") {
        let path = path_of(isig);
        let compu_ref = isig
            .descendants()
            .find(|n| n.has_tag_name("COMPU-METHOD-REF"))
            .and_then(|n| n.text())
            .map(str::trim);
        if let Some(info) = compu_ref.and_then(|r| compu_map.get(r)) {
            out.insert(path, info.clone());
        }
    }
    out
}

fn ancestor_with_tag<'a>(node: Node<'a, 'a>, tag: &str) -> Option<Node<'a, 'a>> {
    node.ancestors().find(|a| a.has_tag_name(tag))
}

fn resolve_can_if_controller_path<'a>(
    index: &'a XmlIndex<'a>,
    can_if_node: Node<'a, 'a>,
    is_tx: bool,
) -> Option<String> {
    let ctrl_cfg_path = if is_tx {
        let buf = ref_value(can_if_node, "CanIfTxPduBufferRef")?;
        let (_, buf_node) = index.get(buf)?;
        let hth = ref_value(buf_node, "CanIfBufferHthRef")?;
        let (_, hth_node) = index.get(hth)?;
        ref_value(hth_node, "CanIfHthCanCtrlIdRef")?
    } else {
        let hrh = ref_value(can_if_node, "CanIfRxPduHrhIdRef")?;
        let (_, hrh_node) = index.get(hrh)?;
        ref_value(hrh_node, "CanIfHrhCanCtrlIdRef")?
    };
    let (_, ctrl_cfg_node) = index.get(ctrl_cfg_path)?;
    if let Some(can_ctrl) = ref_value(ctrl_cfg_node, "CanIfCtrlCanCtrlRef") {
        return Some(can_ctrl.to_owned());
    }
    Some(ctrl_cfg_path.to_owned())
}

pub(super) fn build_projection(
    workspace: &Workspace,
    docs: &[Document<'_>],
    object_ids: &BTreeMap<&str, String>,
) -> GatewayProjection {
    let index = XmlIndex::build(docs);

    // 1. Collect CAN controllers and CAN clusters / physical channels
    let mut channels_by_id: BTreeMap<String, GatewayChannelSummary> = BTreeMap::new();
    let mut controller_path_to_id: BTreeMap<String, String> = BTreeMap::new();
    let mut physical_path_to_channel_id: BTreeMap<String, String> = BTreeMap::new();

    for &(_, ctrl_node) in index.containers("CanController") {
        let path = path_of(ctrl_node);
        let short = child_text(ctrl_node, "SHORT-NAME").unwrap_or_else(|| path.clone());
        let nominal = parse_bitrate_bps(descendant_param(ctrl_node, "CanControllerBaudRate"));
        let data = parse_bitrate_bps(descendant_param(ctrl_node, "CanControllerFdBaudRate"));
        let fd_enabled = data.is_some();
        controller_path_to_id.insert(path.clone(), short.clone());
        channels_by_id.insert(
            short.clone(),
            GatewayChannelSummary {
                id: short.clone(),
                name: short,
                physical_channel_path: None,
                cluster_path: None,
                controller_path: Some(path.clone()),
                controller_object_id: object_ids.get(path.as_str()).cloned(),
                fd_enabled,
                nominal_bitrate: nominal,
                data_bitrate: data,
                max_dlc: if fd_enabled { 64 } else { 8 },
            },
        );
    }

    // Index CAN-FRAME-TRIGGERING and PDU-TRIGGERING to resolve physical channels & frames
    struct TriggerInfo {
        physical_channel_path: String,
        cluster_path: Option<String>,
        frame_path: Option<String>,
        frame_name: Option<String>,
        identifier: Option<u32>,
        addressing_mode: Option<String>,
        fd_support: bool,
        frame_length: Option<u8>,
    }

    let mut trigger_by_path: BTreeMap<String, TriggerInfo> = BTreeMap::new();
    let mut trigger_by_pdu_triggering: BTreeMap<String, String> = BTreeMap::new();
    let mut trigger_by_i_pdu: BTreeMap<String, String> = BTreeMap::new();

    for &(_, ft) in index.by_tag("CAN-FRAME-TRIGGERING") {
        let ft_path = path_of(ft);
        let Some(phys) = ancestor_with_tag(ft, "CAN-PHYSICAL-CHANNEL") else {
            continue;
        };
        let phys_path = path_of(phys);
        let cluster_path = ancestor_with_tag(ft, "CAN-CLUSTER").map(path_of);
        let frame_ref = ft
            .children()
            .find(|c| c.has_tag_name("FRAME-REF"))
            .and_then(|c| c.text())
            .map(str::trim)
            .map(str::to_owned);
        let frame_node = frame_ref
            .as_deref()
            .and_then(|p| index.get(p))
            .map(|(_, n)| n);
        let frame_name = frame_node.and_then(|n| child_text(n, "SHORT-NAME"));
        let frame_length = frame_node
            .and_then(|n| child_text(n, "FRAME-LENGTH").and_then(|s| parse_u8(Some(s.as_str()))));
        let identifier = child_text(ft, "IDENTIFIER").and_then(|s| parse_u32(Some(s.as_str())));
        let addressing_mode = child_text(ft, "CAN-ADDRESSING-MODE");
        let fd_support = child_text(ft, "CAN-FD-FRAME-SUPPORT")
            .as_deref()
            .and_then(|s| parse_bool(Some(s)))
            .unwrap_or(false);

        for pt_ref in ft
            .descendants()
            .filter(|n| n.has_tag_name("PDU-TRIGGERING-REF"))
            .filter_map(|n| n.text().map(str::trim))
        {
            trigger_by_pdu_triggering.insert(pt_ref.to_owned(), ft_path.clone());
            if let Some((_, pt_node)) = index.get(pt_ref)
                && let Some(ipdu_ref) = pt_node
                    .children()
                    .find(|c| c.has_tag_name("I-PDU-REF"))
                    .and_then(|c| c.text())
                    .map(str::trim)
            {
                trigger_by_i_pdu.insert(ipdu_ref.to_owned(), ft_path.clone());
            }
        }

        trigger_by_path.insert(
            ft_path,
            TriggerInfo {
                physical_channel_path: phys_path,
                cluster_path,
                frame_path: frame_ref,
                frame_name,
                identifier,
                addressing_mode,
                fd_support,
                frame_length,
            },
        );
    }

    // Helper: resolve EcuC Pdu -> TriggerInfo
    let resolve_trigger_for_global_pdu = |global_pdu_path: &str| -> Option<&TriggerInfo> {
        let (_, pdu_node) = index.get(global_pdu_path)?;
        if let Some(ft_ref) = ref_value(pdu_node, "SysTPduToFrameTriggeringRef")
            && let Some(info) = trigger_by_path.get(ft_ref)
        {
            return Some(info);
        }
        if let Some(pt_ref) = ref_value(pdu_node, "SysTPduToPduTriggeringRef")
            && let Some(ft_path) = trigger_by_pdu_triggering.get(pt_ref)
            && let Some(info) = trigger_by_path.get(ft_path)
        {
            return Some(info);
        }
        None
    };

    // Map ComIPdu by global EcuC Pdu path + extract ComIPdu metadata
    struct ComIPduMeta {
        short_name: String,
        direction: Option<GatewayDirection>,
        processing: Option<String>,
        global_pdu_path: Option<String>,
        tx_mode: Option<String>,
        tx_period_ms: Option<u32>,
    }

    let mut com_ipdu_by_path: BTreeMap<String, ComIPduMeta> = BTreeMap::new();
    let mut com_ipdu_by_global_pdu: BTreeMap<String, String> = BTreeMap::new();
    let mut signal_to_com_ipdu: BTreeMap<String, String> = BTreeMap::new();
    let mut group_to_com_ipdu: BTreeMap<String, String> = BTreeMap::new();

    for &(_, ipdu_node) in index.containers("ComIPdu") {
        let path = path_of(ipdu_node);
        let short_name = child_text(ipdu_node, "SHORT-NAME").unwrap_or_else(|| path.clone());
        let direction = match param_value(ipdu_node, "ComIPduDirection") {
            Some("RECEIVE") => Some(GatewayDirection::Rx),
            Some("SEND") => Some(GatewayDirection::Tx),
            _ => None,
        };
        let processing = param_value(ipdu_node, "ComIPduSignalProcessing").map(str::to_owned);
        let global_pdu_path = ref_value(ipdu_node, "ComPduIdRef").map(str::to_owned);

        let tx_mode = descendant_param(ipdu_node, "ComTxModeMode").map(str::to_owned);
        let tx_period_ms = match tx_mode.as_deref() {
            Some("PERIODIC" | "MIXED") => {
                parse_ms(descendant_param(ipdu_node, "ComTxModeTimePeriod"))
            }
            _ => None,
        };

        for sig_ref in ref_values(ipdu_node, "ComIPduSignalRef") {
            signal_to_com_ipdu.insert(sig_ref.to_owned(), path.clone());
        }
        for grp_ref in ref_values(ipdu_node, "ComIPduSignalGroupRef") {
            group_to_com_ipdu.insert(grp_ref.to_owned(), path.clone());
        }
        if let Some(ref gp) = global_pdu_path {
            com_ipdu_by_global_pdu.insert(gp.clone(), path.clone());
        }
        com_ipdu_by_path.insert(
            path,
            ComIPduMeta {
                short_name,
                direction,
                processing,
                global_pdu_path,
                tx_mode,
                tx_period_ms,
            },
        );
    }

    // Link physical channels to CanController IDs using CanIf PDUs
    for def_name in ["CanIfRxPduCfg", "CanIfTxPduCfg"] {
        let is_tx = def_name == "CanIfTxPduCfg";
        let ref_key = if is_tx {
            "CanIfTxPduRef"
        } else {
            "CanIfRxPduRef"
        };
        for &(_, pdu_cfg) in index.containers(def_name) {
            let Some(ctrl_path) = resolve_can_if_controller_path(&index, pdu_cfg, is_tx) else {
                continue;
            };
            let Some(ch_id) = controller_path_to_id.get(&ctrl_path).cloned() else {
                continue;
            };
            let global_pdu = ref_value(pdu_cfg, ref_key);
            let trig = global_pdu.and_then(resolve_trigger_for_global_pdu);
            if let Some(t) = trig {
                physical_path_to_channel_id
                    .entry(t.physical_channel_path.clone())
                    .or_insert_with(|| ch_id.clone());
                if let Some(summary) = channels_by_id.get_mut(&ch_id) {
                    if summary.physical_channel_path.is_none() {
                        summary.physical_channel_path = Some(t.physical_channel_path.clone());
                        summary.name = physical_channel_display_name(&t.physical_channel_path);
                    }
                    if summary.cluster_path.is_none() {
                        summary.cluster_path = t.cluster_path.clone();
                    }
                }
            } else if let Some(gp) = global_pdu
                && let Some(com_path) = com_ipdu_by_global_pdu.get(gp)
            {
                // Resolve physical channel via ComSignal -> I-SIGNAL-TO-I-PDU-MAPPING -> I-SIGNAL-I-PDU -> CAN-FRAME-TRIGGERING
                if let Some((_, com_node)) = index.get(com_path) {
                    for sig_ref in ref_values(com_node, "ComIPduSignalRef") {
                        if let Some((_, sig_node)) = index.get(sig_ref)
                            && let Some(map_ref) =
                                ref_value(sig_node, "ComSystemTemplateSystemSignalRef")
                            && let Some((_, map_node)) = index.get(map_ref)
                            && let Some(sys_ipdu) = ancestor_with_tag(map_node, "I-SIGNAL-I-PDU")
                            && let Some(ft_path) = trigger_by_i_pdu.get(&path_of(sys_ipdu))
                            && let Some(t) = trigger_by_path.get(ft_path)
                        {
                            physical_path_to_channel_id
                                .entry(t.physical_channel_path.clone())
                                .or_insert_with(|| ch_id.clone());
                            if let Some(summary) = channels_by_id.get_mut(&ch_id) {
                                if summary.physical_channel_path.is_none() {
                                    summary.physical_channel_path =
                                        Some(t.physical_channel_path.clone());
                                    summary.name =
                                        physical_channel_display_name(&t.physical_channel_path);
                                }
                                if summary.cluster_path.is_none() {
                                    summary.cluster_path = t.cluster_path.clone();
                                }
                            }
                            break;
                        }
                    }
                }
            }
        }
    }

    // Also include any CAN-PHYSICAL-CHANNEL not yet bound to a CanController
    for &(_, phys_node) in index.by_tag("CAN-PHYSICAL-CHANNEL") {
        let phys_path = path_of(phys_node);
        if !physical_path_to_channel_id.contains_key(&phys_path) {
            let name = physical_channel_display_name(&phys_path);
            let cluster_path = ancestor_with_tag(phys_node, "CAN-CLUSTER").map(path_of);
            let ch_id = if channels_by_id.contains_key(&name) {
                phys_path.clone()
            } else {
                name.clone()
            };
            physical_path_to_channel_id.insert(phys_path.clone(), ch_id.clone());
            channels_by_id
                .entry(ch_id.clone())
                .or_insert_with(|| GatewayChannelSummary {
                    id: ch_id,
                    name,
                    physical_channel_path: Some(phys_path),
                    cluster_path,
                    controller_path: None,
                    controller_object_id: None,
                    fd_enabled: false,
                    nominal_bitrate: None,
                    data_bitrate: None,
                    max_dlc: 8,
                });
        }
    }

    // 2. Pre-scan PduR routes to know which global PDUs are already bound to cross-channel gateways or Dcm/CanTp
    let mut pdur_src_nodes: BTreeMap<String, Node<'_, '_>> = BTreeMap::new();
    for &(_, src) in index.containers("PduRSrcPdu") {
        pdur_src_nodes.insert(path_of(src), src);
    }
    let mut pdur_dest_nodes: BTreeMap<String, Node<'_, '_>> = BTreeMap::new();
    for &(_, dst) in index.containers("PduRDestPdu") {
        pdur_dest_nodes.insert(path_of(dst), dst);
    }

    let mut dcm_owned_pdus: BTreeSet<String> = BTreeSet::new();
    for def_name in ["DcmDslProtocolRx", "DcmDslProtocolTx"] {
        for &(_, node) in index.containers(def_name) {
            for key in ["DcmDslProtocolRxPduRef", "DcmDslProtocolTxPduRef"] {
                if let Some(p) = ref_value(node, key) {
                    dcm_owned_pdus.insert(p.to_owned());
                }
            }
        }
    }
    let mut cantp_owned_pdus: BTreeSet<String> = BTreeSet::new();
    for def_name in [
        "CanTpRxNPdu",
        "CanTpTxFcNPdu",
        "CanTpTxNPdu",
        "CanTpRxFcNPdu",
        "CanTpRxNSdu",
        "CanTpTxNSdu",
    ] {
        for &(_, node) in index.containers(def_name) {
            for key in [
                "CanTpRxNPduRef",
                "CanTpTxFcNPduRef",
                "CanTpTxNPduRef",
                "CanTpRxFcNPduRef",
                "CanTpRxNSduRef",
                "CanTpTxNSduRef",
            ] {
                if let Some(p) = ref_value(node, key) {
                    cantp_owned_pdus.insert(p.to_owned());
                }
            }
        }
    }
    let mut cannm_owned_pdus: BTreeSet<String> = BTreeSet::new();
    for def_name in ["CanNmRxPdu", "CanNmTxPdu"] {
        for &(_, node) in index.containers(def_name) {
            for key in ["CanNmRxPduRef", "CanNmTxPduRef"] {
                if let Some(p) = ref_value(node, key) {
                    cannm_owned_pdus.insert(p.to_owned());
                }
            }
        }
    }

    // Track which global PDUs are already referenced by cross-channel PduR gateway routes
    let mut gateway_route_by_global_pdu: BTreeMap<(GatewayDirection, String), String> =
        BTreeMap::new();
    let mut raw_pdur_gateway_paths: Vec<(String, Node<'_, '_>)> = Vec::new();
    let mut raw_other_route_paths: Vec<(String, Node<'_, '_>)> = Vec::new();

    for &(_, route_node) in index.containers("PduRRoutingPath") {
        let route_path = path_of(route_node);
        let src_ref = ref_value(route_node, "PduRSrcPduRRef");
        let dest_refs = ref_values(route_node, "PduRDestPduRRef");
        let src_node = src_ref.and_then(|p| pdur_src_nodes.get(p).copied());
        let dst_node = dest_refs
            .first()
            .and_then(|p| pdur_dest_nodes.get(*p).copied());
        let src_global = src_node.and_then(|n| ref_value(n, "PduRSrcPduRef"));
        let dst_global = dst_node.and_then(|n| ref_value(n, "PduRDestPduRef"));
        let data_provision = dst_node.and_then(|n| param_value(n, "PduRDestPduDataProvision"));
        let up_tx_conf = src_node.and_then(|n| parse_bool(param_value(n, "PduRSrcPduUpTxConf")));

        let is_gateway = match (src_global, dst_global) {
            (Some(s), Some(d)) if s != d => true,
            _ => data_provision.is_some() || up_tx_conf == Some(false),
        };

        if is_gateway {
            if let Some(s) = src_global {
                gateway_route_by_global_pdu
                    .entry((GatewayDirection::Rx, s.to_owned()))
                    .or_insert_with(|| route_path.clone());
            }
            if let Some(d) = dst_global {
                gateway_route_by_global_pdu
                    .entry((GatewayDirection::Tx, d.to_owned()))
                    .or_insert_with(|| route_path.clone());
            }
            raw_pdur_gateway_paths.push((route_path, route_node));
        } else {
            raw_other_route_paths.push((route_path, route_node));
        }
    }

    // 3. Build CanIf PDU endpoints
    let mut pdur_endpoints: Vec<GatewayPduEndpoint> = Vec::new();
    let mut endpoint_by_can_if_path: BTreeMap<String, GatewayPduEndpoint> = BTreeMap::new();
    let mut endpoint_by_global_pdu: BTreeMap<(GatewayDirection, String), GatewayPduEndpoint> =
        BTreeMap::new();

    // Map global PDU -> min rx timeout from ComSignals (if any)
    let mut com_rx_timeout_by_ipdu: BTreeMap<String, u32> = BTreeMap::new();
    for &(_, sig_node) in index.containers("ComSignal") {
        let sig_path = path_of(sig_node);
        if let Some(ipdu_path) = signal_to_com_ipdu.get(&sig_path)
            && let Some(timeout) = parse_ms(param_value(sig_node, "ComTimeout"))
        {
            com_rx_timeout_by_ipdu
                .entry(ipdu_path.clone())
                .and_modify(|existing| *existing = (*existing).min(timeout))
                .or_insert(timeout);
        }
    }

    for (def_name, direction) in [
        ("CanIfRxPduCfg", GatewayDirection::Rx),
        ("CanIfTxPduCfg", GatewayDirection::Tx),
    ] {
        let is_tx = direction == GatewayDirection::Tx;
        let ref_key = if is_tx {
            "CanIfTxPduRef"
        } else {
            "CanIfRxPduRef"
        };
        let id_key = if is_tx {
            "CanIfTxPduCanId"
        } else {
            "CanIfRxPduCanId"
        };
        let id_type_key = if is_tx {
            "CanIfTxPduCanIdType"
        } else {
            "CanIfRxPduCanIdType"
        };
        let ul_key = if is_tx {
            "CanIfTxPduUserTxConfirmationUL"
        } else {
            "CanIfRxPduUserRxIndicationUL"
        };

        for &(_, pdu_cfg) in index.containers(def_name) {
            let can_if_path = path_of(pdu_cfg);
            let can_if_name =
                child_text(pdu_cfg, "SHORT-NAME").unwrap_or_else(|| can_if_path.clone());
            let ul_upper = param_value(pdu_cfg, ul_key).map(str::to_ascii_uppercase);

            let global_pdu_path = ref_value(pdu_cfg, ref_key).map(str::to_owned);
            let global_pdu_node = global_pdu_path
                .as_deref()
                .and_then(|p| index.get(p))
                .map(|(_, n)| n);
            let global_pdu_name = global_pdu_node
                .and_then(|n| child_text(n, "SHORT-NAME"))
                .or_else(|| {
                    global_pdu_path
                        .as_deref()
                        .and_then(|p| p.rsplit('/').next().map(str::to_owned))
                });

            let com_ipdu_path = global_pdu_path
                .as_deref()
                .and_then(|gp| com_ipdu_by_global_pdu.get(gp).cloned());
            let com_meta = com_ipdu_path
                .as_deref()
                .and_then(|p| com_ipdu_by_path.get(p));

            // Resolve trigger info (via SysT ref or ComSignal -> I-SIGNAL-I-PDU)
            let mut trig_info = global_pdu_path
                .as_deref()
                .and_then(resolve_trigger_for_global_pdu);
            if trig_info.is_none()
                && let Some(ref com_p) = com_ipdu_path
                && let Some((_, com_node)) = index.get(com_p)
            {
                for sig_ref in ref_values(com_node, "ComIPduSignalRef") {
                    if let Some((_, sig_node)) = index.get(sig_ref)
                        && let Some(map_ref) =
                            ref_value(sig_node, "ComSystemTemplateSystemSignalRef")
                        && let Some((_, map_node)) = index.get(map_ref)
                        && let Some(sys_ipdu) = ancestor_with_tag(map_node, "I-SIGNAL-I-PDU")
                        && let Some(ft_path) = trigger_by_i_pdu.get(&path_of(sys_ipdu))
                        && let Some(t) = trigger_by_path.get(ft_path)
                    {
                        trig_info = Some(t);
                        break;
                    }
                }
            }

            let ctrl_path = resolve_can_if_controller_path(&index, pdu_cfg, is_tx);
            let channel_id = trig_info
                .and_then(|t| {
                    physical_path_to_channel_id
                        .get(&t.physical_channel_path)
                        .cloned()
                })
                .or_else(|| {
                    ctrl_path
                        .as_deref()
                        .and_then(|cp| controller_path_to_id.get(cp).cloned())
                });
            let channel_summary = channel_id.as_deref().and_then(|id| channels_by_id.get(id));
            let physical_channel_path = trig_info
                .map(|t| t.physical_channel_path.clone())
                .or_else(|| channel_summary.and_then(|c| c.physical_channel_path.clone()));
            let channel_name = channel_summary.map(|c| c.name.clone()).or_else(|| {
                physical_channel_path
                    .as_deref()
                    .map(physical_channel_display_name)
            });

            let (mut id_format, mut is_fd, accepts_fd) =
                parse_can_id_policy(param_value(pdu_cfg, id_type_key), !is_tx);
            if id_format == GatewayIdFormat::Unknown
                && let Some(mode) = trig_info.and_then(|t| t.addressing_mode.as_deref())
            {
                id_format = match mode {
                    "STANDARD" => GatewayIdFormat::Standard,
                    "EXTENDED" => GatewayIdFormat::Extended,
                    _ => GatewayIdFormat::Unknown,
                };
            }
            if !is_fd && trig_info.is_some_and(|t| t.fd_support) && !accepts_fd {
                is_fd = true;
            }

            let can_id = parse_u32(param_value(pdu_cfg, id_key))
                .or_else(|| trig_info.and_then(|t| t.identifier));
            let length = global_pdu_node
                .and_then(|n| parse_u8(param_value(n, "PduLength")))
                .or_else(|| {
                    parse_u8(param_value(
                        pdu_cfg,
                        if is_tx {
                            "CanIfTxPduDataLength"
                        } else {
                            "CanIfRxPduDataLength"
                        },
                    ))
                })
                .or_else(|| {
                    parse_u8(param_value(
                        pdu_cfg,
                        if is_tx {
                            "CanIfTxPduDlc"
                        } else {
                            "CanIfRxPduDlc"
                        },
                    ))
                })
                .or_else(|| trig_info.and_then(|t| t.frame_length));

            let rx_length_check = if !is_tx {
                parse_bool(param_value(pdu_cfg, "CanIfRxPduDataLengthCheck"))
            } else {
                None
            };

            let (owner_kind, owner_path) = if ul_upper.as_deref() == Some("CAN_TP")
                || global_pdu_path
                    .as_deref()
                    .is_some_and(|p| cantp_owned_pdus.contains(p))
            {
                (GatewayPduOwnerKind::CanTp, global_pdu_path.clone())
            } else if ul_upper.as_deref() == Some("CAN_NM")
                || global_pdu_path
                    .as_deref()
                    .is_some_and(|p| cannm_owned_pdus.contains(p))
            {
                (GatewayPduOwnerKind::CanNm, global_pdu_path.clone())
            } else if global_pdu_path
                .as_deref()
                .is_some_and(|p| dcm_owned_pdus.contains(p))
            {
                (GatewayPduOwnerKind::Dcm, global_pdu_path.clone())
            } else if let Some(ref com_p) = com_ipdu_path {
                (GatewayPduOwnerKind::Com, Some(com_p.clone()))
            } else if ul_upper.as_deref() == Some("CDD") {
                (GatewayPduOwnerKind::Cdd, Some(can_if_path.clone()))
            } else if let Some(gw_route) = global_pdu_path
                .as_deref()
                .and_then(|p| gateway_route_by_global_pdu.get(&(direction, p.to_owned())))
            {
                (GatewayPduOwnerKind::Gateway, Some(gw_route.clone()))
            } else if global_pdu_path.is_some() {
                (GatewayPduOwnerKind::Dedicated, None)
            } else {
                (GatewayPduOwnerKind::Unknown, None)
            };

            let ep = GatewayPduEndpoint {
                can_if_pdu_path: can_if_path.clone(),
                can_if_pdu_name: can_if_name,
                can_if_pdu_object_id: object_ids.get(can_if_path.as_str()).cloned(),
                global_pdu_path: global_pdu_path.clone(),
                global_pdu_name,
                channel_id,
                channel_name,
                physical_channel_path,
                direction,
                can_id,
                id_format,
                is_fd,
                accepts_fd,
                length,
                rx_length_check,
                owner_kind,
                owner_path,
                com_ipdu_path: com_ipdu_path.clone(),
                tx_mode: com_meta.and_then(|m| m.tx_mode.clone()),
                tx_period_ms: com_meta.and_then(|m| m.tx_period_ms),
                rx_timeout_ms: com_ipdu_path
                    .as_deref()
                    .and_then(|p| com_rx_timeout_by_ipdu.get(p).copied()),
                frame_path: trig_info.and_then(|t| t.frame_path.clone()),
                frame_name: trig_info.and_then(|t| t.frame_name.clone()),
            };

            if let Some(ref gp) = global_pdu_path {
                endpoint_by_global_pdu.insert((direction, gp.clone()), ep.clone());
            }
            endpoint_by_can_if_path.insert(can_if_path, ep.clone());
            pdur_endpoints.push(ep);
        }
    }

    pdur_endpoints.sort_by(|a, b| {
        a.channel_name
            .cmp(&b.channel_name)
            .then_with(|| a.direction.cmp(&b.direction))
            .then_with(|| a.can_id.cmp(&b.can_id))
            .then_with(|| a.can_if_pdu_path.cmp(&b.can_if_pdu_path))
    });

    // 4. Collect existing SWC writers (SENDER-RECEIVER-TO-SIGNAL-MAPPING -> P-PORT-PROTOTYPE)
    let p_port_paths: BTreeSet<String> = index
        .by_tag("P-PORT-PROTOTYPE")
        .iter()
        .map(|&(_, n)| path_of(n))
        .collect();
    let mut swc_writers_by_sys_signal: BTreeMap<String, Vec<GatewaySignalWriter>> = BTreeMap::new();
    for &(_, mapping) in index.by_tag("SENDER-RECEIVER-TO-SIGNAL-MAPPING") {
        let Some(sys_sig) = mapping
            .descendants()
            .find(|n| n.has_tag_name("SYSTEM-SIGNAL-REF"))
            .and_then(|n| n.text())
            .map(str::trim)
        else {
            continue;
        };
        let port_ref = mapping
            .descendants()
            .find(|n| n.has_tag_name("CONTEXT-PORT-REF"))
            .and_then(|n| n.text())
            .map(str::trim);
        if let Some(port) = port_ref
            && p_port_paths.contains(port)
        {
            let inst_ref = mapping
                .descendants()
                .find(|n| n.has_tag_name("CONTEXT-COMPONENT-REF"))
                .and_then(|n| n.text())
                .map(str::trim);
            let port_short = port.rsplit('/').next().unwrap_or(port);
            let label = match inst_ref.and_then(|i| i.rsplit('/').next()) {
                Some(inst) => format!("{inst}.{port_short}"),
                None => port_short.to_owned(),
            };
            swc_writers_by_sys_signal
                .entry(sys_sig.to_owned())
                .or_default()
                .push(GatewaySignalWriter {
                    kind: "swcPort".into(),
                    path: port.to_owned(),
                    label,
                });
        }
    }

    // Collect existing ComGwMapping destination writers
    let mut com_gw_writers_by_signal: BTreeMap<String, Vec<GatewaySignalWriter>> = BTreeMap::new();
    let mut raw_com_gw_mappings: Vec<(String, Node<'_, '_>)> = Vec::new();
    for &(_, gw_node) in index.containers("ComGwMapping") {
        let gw_path = path_of(gw_node);
        let gw_name = child_text(gw_node, "SHORT-NAME").unwrap_or_else(|| gw_path.clone());
        for dest_node in gw_node.descendants().filter(|n| {
            n.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*n) == "ComGwDestination"
        }) {
            if let Some(sig_ref) = dest_node
                .descendants()
                .filter(|n| n.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*n) == "ComGwSignal")
                .find_map(|s| ref_value(s, "ComGwSignalRef"))
            {
                com_gw_writers_by_signal
                    .entry(sig_ref.to_owned())
                    .or_default()
                    .push(GatewaySignalWriter {
                        kind: "comGwMapping".into(),
                        path: gw_path.clone(),
                        label: gw_name.clone(),
                    });
            }
        }
        raw_com_gw_mappings.push((gw_path, gw_node));
    }

    // 5. Build ComSignal & ComGroupSignal endpoints
    let scaling_by_i_signal = extract_scaling_by_i_signal(&index);
    let mut com_signals: Vec<GatewaySignalEndpoint> = Vec::new();
    let mut signal_by_path: BTreeMap<String, GatewaySignalEndpoint> = BTreeMap::new();

    let mut add_com_signal = |sig_node: Node<'_, '_>, group_node: Option<Node<'_, '_>>| {
        let sig_path = path_of(sig_node);
        let sig_name = child_text(sig_node, "SHORT-NAME").unwrap_or_else(|| sig_path.clone());
        let group_path = group_node.map(path_of);
        let group_name = group_node.and_then(|g| child_text(g, "SHORT-NAME"));
        let com_ipdu_path = if let Some(ref gp) = group_path {
            group_to_com_ipdu.get(gp).cloned()
        } else {
            signal_to_com_ipdu.get(&sig_path).cloned()
        };
        let com_meta = com_ipdu_path
            .as_deref()
            .and_then(|p| com_ipdu_by_path.get(p));
        let direction = com_meta.and_then(|m| m.direction);
        let global_pdu_path = com_meta.and_then(|m| m.global_pdu_path.clone());
        let can_if_ep = match (direction, global_pdu_path.as_deref()) {
            (Some(dir), Some(gp)) => endpoint_by_global_pdu.get(&(dir, gp.to_owned())),
            _ => None,
        };

        let sig_type = param_value(sig_node, "ComSignalType").map(str::to_owned);
        let is_byte_array = sig_type
            .as_deref()
            .is_some_and(|t| matches!(t.to_ascii_uppercase().as_str(), "UINT8_N" | "UINT8_DYN"));
        let start_bit = parse_u16(param_value(sig_node, "ComBitPosition"));
        let raw_bit_len = parse_u16(param_value(sig_node, "ComBitSize"));
        let byte_length = if is_byte_array {
            parse_u16(param_value(sig_node, "ComSignalLength"))
        } else {
            None
        };
        let bit_length = if is_byte_array {
            byte_length.and_then(|b| b.checked_mul(8)).or(raw_bit_len)
        } else {
            raw_bit_len
        };
        let endianness = param_value(sig_node, "ComSignalEndianness").map(str::to_owned);
        let rx_timeout_ms = parse_ms(param_value(sig_node, "ComTimeout"))
            .or_else(|| group_node.and_then(|g| parse_ms(param_value(g, "ComTimeout"))));
        let transfer_property = param_value(sig_node, "ComTransferProperty")
            .or_else(|| group_node.and_then(|g| param_value(g, "ComTransferProperty")))
            .map(str::to_owned);

        // Scaling & SWC writers via ComSystemTemplateSystemSignalRef -> I-SIGNAL-TO-I-PDU-MAPPING -> I-SIGNAL
        let mapping_ref = ref_value(sig_node, "ComSystemTemplateSystemSignalRef");
        let i_signal_path = mapping_ref
            .and_then(|m| index.get(m))
            .and_then(|(_, map_node)| {
                map_node
                    .children()
                    .find(|c| c.has_tag_name("I-SIGNAL-REF"))
                    .and_then(|c| c.text())
                    .map(str::trim)
                    .map(str::to_owned)
            });
        let scaling = i_signal_path
            .as_deref()
            .and_then(|p| scaling_by_i_signal.get(p));
        let sys_signal_path = i_signal_path
            .as_deref()
            .and_then(|p| index.get(p))
            .and_then(|(_, isig)| {
                isig.children()
                    .find(|c| c.has_tag_name("SYSTEM-SIGNAL-REF"))
                    .and_then(|c| c.text())
                    .map(str::trim)
                    .map(str::to_owned)
            });

        let mut existing_writers = Vec::new();
        if direction == Some(GatewayDirection::Tx) {
            if let Some(ref ss) = sys_signal_path
                && let Some(writers) = swc_writers_by_sys_signal.get(ss)
            {
                existing_writers.extend(writers.iter().cloned());
            }
            if let Some(gw_writers) = com_gw_writers_by_signal.get(&sig_path) {
                existing_writers.extend(gw_writers.iter().cloned());
            }
        }

        let ep = GatewaySignalEndpoint {
            signal_path: sig_path.clone(),
            signal_name: sig_name,
            signal_object_id: object_ids.get(sig_path.as_str()).cloned(),
            is_group_signal: group_node.is_some(),
            signal_group_path: group_path,
            signal_group_name: group_name,
            com_ipdu_path: com_ipdu_path.clone(),
            com_ipdu_name: com_meta.map(|m| m.short_name.clone()),
            com_ipdu_object_id: com_ipdu_path
                .as_deref()
                .and_then(|p| object_ids.get(p).cloned()),
            global_pdu_path,
            can_if_pdu_path: can_if_ep.map(|e| e.can_if_pdu_path.clone()),
            can_if_pdu_name: can_if_ep.map(|e| e.can_if_pdu_name.clone()),
            can_if_pdu_object_id: can_if_ep.and_then(|e| e.can_if_pdu_object_id.clone()),
            channel_id: can_if_ep.and_then(|e| e.channel_id.clone()),
            channel_name: can_if_ep.and_then(|e| e.channel_name.clone()),
            physical_channel_path: can_if_ep.and_then(|e| e.physical_channel_path.clone()),
            direction,
            can_id: can_if_ep.and_then(|e| e.can_id),
            id_format: can_if_ep
                .map(|e| e.id_format)
                .unwrap_or(GatewayIdFormat::Unknown),
            is_fd: can_if_ep.is_some_and(|e| e.is_fd),
            dlc: can_if_ep.and_then(|e| e.length),
            start_bit,
            bit_length,
            byte_length,
            endianness,
            signal_type: sig_type,
            unit: scaling.and_then(|s| s.unit.clone()),
            scale_factor: scaling.and_then(|s| s.factor),
            scale_offset: scaling.and_then(|s| s.offset),
            rx_processing: if direction == Some(GatewayDirection::Rx) {
                com_meta.and_then(|m| m.processing.clone())
            } else {
                None
            },
            rx_timeout_ms,
            tx_mode: if direction == Some(GatewayDirection::Tx) {
                com_meta.and_then(|m| m.tx_mode.clone())
            } else {
                None
            },
            tx_period_ms: if direction == Some(GatewayDirection::Tx) {
                com_meta.and_then(|m| m.tx_period_ms)
            } else {
                None
            },
            transfer_property,
            existing_writers,
        };

        signal_by_path.insert(sig_path, ep.clone());
        com_signals.push(ep);
    };

    for &(_, sig_node) in index.containers("ComSignal") {
        add_com_signal(sig_node, None);
    }
    for &(_, grp_node) in index.containers("ComSignalGroup") {
        for member in grp_node
            .descendants()
            .filter(|n| n.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*n) == "ComGroupSignal")
        {
            add_com_signal(member, Some(grp_node));
        }
    }

    com_signals.sort_by(|a, b| {
        a.channel_name
            .cmp(&b.channel_name)
            .then_with(|| a.direction.cmp(&b.direction))
            .then_with(|| a.can_id.cmp(&b.can_id))
            .then_with(|| a.start_bit.cmp(&b.start_bit))
            .then_with(|| a.signal_path.cmp(&b.signal_path))
    });

    // 6. Build PduR direct gateway route projections
    let mut pdur_routes: Vec<PduRGatewayRouteProjection> = Vec::new();
    let mut seen_pdur_pairs: BTreeMap<(String, String), String> = BTreeMap::new();

    for (route_path, route_node) in raw_pdur_gateway_paths {
        let short_name = child_text(route_node, "SHORT-NAME").unwrap_or_else(|| route_path.clone());
        let src_ref = ref_value(route_node, "PduRSrcPduRRef").map(str::to_owned);
        let dest_refs = ref_values(route_node, "PduRDestPduRRef");
        let dst_ref = dest_refs.first().map(|s| (*s).to_owned());

        let src_node = src_ref
            .as_deref()
            .and_then(|p| pdur_src_nodes.get(p).copied());
        let dst_node = dst_ref
            .as_deref()
            .and_then(|p| pdur_dest_nodes.get(p).copied());

        let src_handle = src_node.and_then(|n| parse_u16(param_value(n, "PduRSourcePduHandleId")));
        let dst_handle = dst_node.and_then(|n| parse_u16(param_value(n, "PduRDestPduHandleId")));
        let data_provision = dst_node
            .and_then(|n| param_value(n, "PduRDestPduDataProvision"))
            .map(str::to_owned);
        let src_global = src_node.and_then(|n| ref_value(n, "PduRSrcPduRef"));
        let dst_global = dst_node.and_then(|n| ref_value(n, "PduRDestPduRef"));

        let source_endpoint = src_global.and_then(|gp| {
            endpoint_by_global_pdu
                .get(&(GatewayDirection::Rx, gp.to_owned()))
                .or_else(|| endpoint_by_global_pdu.get(&(GatewayDirection::Tx, gp.to_owned())))
                .cloned()
        });
        let dest_endpoint = dst_global.and_then(|gp| {
            endpoint_by_global_pdu
                .get(&(GatewayDirection::Tx, gp.to_owned()))
                .or_else(|| endpoint_by_global_pdu.get(&(GatewayDirection::Rx, gp.to_owned())))
                .cloned()
        });

        let mut issues = Vec::new();
        if source_endpoint.is_none() {
            issues.push(GatewayValidationIssue {
                code: "DANGLING_REFERENCE".into(),
                severity: GatewayIssueSeverity::Error,
                field: Some("sourceCanIfPdu".into()),
                object_path: Some(route_path.clone()),
                related_path: src_global.map(str::to_owned).or_else(|| src_ref.clone()),
                message: crate::product_message!(
                    "backend.gateway.dangling_reference",
                    "path" => src_global.or(src_ref.as_deref()).unwrap_or(&route_path)
                ),
            });
        }
        if dest_endpoint.is_none() {
            issues.push(GatewayValidationIssue {
                code: "DANGLING_REFERENCE".into(),
                severity: GatewayIssueSeverity::Error,
                field: Some("destCanIfPdu".into()),
                object_path: Some(route_path.clone()),
                related_path: dst_global.map(str::to_owned).or_else(|| dst_ref.clone()),
                message: crate::product_message!(
                    "backend.gateway.dangling_reference",
                    "path" => dst_global.or(dst_ref.as_deref()).unwrap_or(&route_path)
                ),
            });
        }
        if let (Some(src_ep), Some(dst_ep)) = (&source_endpoint, &dest_endpoint) {
            validate_pdur_endpoints(
                src_ep,
                dst_ep,
                &channels_by_id,
                Some(&route_path),
                &mut issues,
            );
            let pair_key = (
                src_ep.can_if_pdu_path.clone(),
                dst_ep.can_if_pdu_path.clone(),
            );
            if let Some(existing) = seen_pdur_pairs.get(&pair_key) {
                issues.push(GatewayValidationIssue {
                    code: "DUPLICATE_MAPPING".into(),
                    severity: GatewayIssueSeverity::Error,
                    field: None,
                    object_path: Some(route_path.clone()),
                    related_path: Some(existing.clone()),
                    message: crate::product_message!(
                        "backend.gateway.duplicate_route",
                        "existing" => existing.clone()
                    ),
                });
            } else {
                seen_pdur_pairs.insert(pair_key, route_path.clone());
            }
        }

        let strategy = match data_provision.as_deref() {
            Some("PDUR_DIRECT") => "receive_trigger".into(),
            Some("PDUR_TRIGGERTRANSMIT") => "trigger_transmit".into(),
            _ => "unknown".into(),
        };
        let generation_supported = data_provision.as_deref() == Some("PDUR_DIRECT")
            && !issues
                .iter()
                .any(|i| i.severity == GatewayIssueSeverity::Error);

        pdur_routes.push(PduRGatewayRouteProjection {
            path: route_path.clone(),
            short_name,
            object_id: object_ids.get(route_path.as_str()).cloned(),
            source_pdu_path: src_ref,
            dest_pdu_path: dst_ref,
            source_handle: src_handle,
            dest_handle: dst_handle,
            data_provision,
            strategy,
            source_endpoint,
            dest_endpoint,
            generation_supported,
            issues,
        });
    }
    pdur_routes.sort_by(|a, b| a.path.cmp(&b.path));

    // 7. Build Other PduR routes (Com / Dcm / CanTp / CDD local routes)
    let mut other_routes: Vec<OtherPduRouteProjection> = Vec::new();
    for (route_path, route_node) in raw_other_route_paths {
        let short_name = child_text(route_node, "SHORT-NAME").unwrap_or_else(|| route_path.clone());
        let src_ref = ref_value(route_node, "PduRSrcPduRRef");
        let src_node = src_ref.and_then(|p| pdur_src_nodes.get(p).copied());
        let global_pdu_path = src_node
            .and_then(|n| ref_value(n, "PduRSrcPduRef"))
            .map(str::to_owned);
        let pdu_name = global_pdu_path
            .as_deref()
            .and_then(|p| p.rsplit('/').next())
            .unwrap_or(&short_name)
            .to_owned();

        let rx_ep = global_pdu_path
            .as_deref()
            .and_then(|gp| endpoint_by_global_pdu.get(&(GatewayDirection::Rx, gp.to_owned())));
        let tx_ep = global_pdu_path
            .as_deref()
            .and_then(|gp| endpoint_by_global_pdu.get(&(GatewayDirection::Tx, gp.to_owned())));
        let ep = rx_ep.or(tx_ep);

        let is_diag = global_pdu_path
            .as_deref()
            .is_some_and(|gp| dcm_owned_pdus.contains(gp) || cantp_owned_pdus.contains(gp));
        let is_com = global_pdu_path
            .as_deref()
            .is_some_and(|gp| com_ipdu_by_global_pdu.contains_key(gp));
        let (source_module, destination_module) = if is_diag {
            if rx_ep.is_some() {
                ("CanTp".into(), "Dcm".into())
            } else {
                ("Dcm".into(), "CanTp".into())
            }
        } else if is_com {
            if rx_ep.is_some() {
                ("CanIf".into(), "Com".into())
            } else {
                ("Com".into(), "CanIf".into())
            }
        } else {
            ("PduR".into(), "PduR".into())
        };

        other_routes.push(OtherPduRouteProjection {
            path: route_path.clone(),
            short_name,
            object_id: object_ids.get(route_path.as_str()).cloned(),
            pdu_name,
            global_pdu_path,
            source_module,
            destination_module,
            channel_id: ep.and_then(|e| e.channel_id.clone()),
            channel_name: ep.and_then(|e| e.channel_name.clone()),
            can_id: ep.and_then(|e| e.can_id),
            id_format: ep.map(|e| e.id_format).unwrap_or(GatewayIdFormat::Unknown),
            direction: ep.map(|e| e.direction),
            can_if_pdu_path: ep.map(|e| e.can_if_pdu_path.clone()),
            can_if_pdu_object_id: ep.and_then(|e| e.can_if_pdu_object_id.clone()),
        });
    }
    other_routes.sort_by(|a, b| a.path.cmp(&b.path));

    // 8. Build ComGwMapping projections
    let mut com_mappings: Vec<ComGwMappingProjection> = Vec::new();
    let mut seen_com_pairs: BTreeMap<(String, String), String> = BTreeMap::new();

    for (gw_path, gw_node) in raw_com_gw_mappings {
        let short_name = child_text(gw_node, "SHORT-NAME").unwrap_or_else(|| gw_path.clone());
        let source_signal_path = gw_node
            .descendants()
            .filter(|n| n.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*n) == "ComGwSource")
            .find_map(|src| {
                src.descendants()
                    .filter(|n| {
                        n.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*n) == "ComGwSignal"
                    })
                    .find_map(|sig| ref_value(sig, "ComGwSignalRef").map(str::to_owned))
            });
        let source_signal = source_signal_path
            .as_deref()
            .and_then(|p| signal_by_path.get(p).cloned());

        let mut mapping_issues = Vec::new();
        if source_signal.is_none() {
            mapping_issues.push(GatewayValidationIssue {
                code: "DANGLING_REFERENCE".into(),
                severity: GatewayIssueSeverity::Error,
                field: Some("sourceSignal".into()),
                object_path: Some(gw_path.clone()),
                related_path: source_signal_path.clone(),
                message: crate::product_message!(
                    "backend.gateway.dangling_reference",
                    "path" => source_signal_path.as_deref().unwrap_or(&gw_path)
                ),
            });
        }

        let mut destinations = Vec::new();
        for dest_node in gw_node.descendants().filter(|n| {
            n.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*n) == "ComGwDestination"
        }) {
            let container_path = path_of(dest_node);
            let container_name =
                child_text(dest_node, "SHORT-NAME").unwrap_or_else(|| container_path.clone());
            let dest_signal_path = dest_node
                .descendants()
                .filter(|n| n.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*n) == "ComGwSignal")
                .find_map(|sig| ref_value(sig, "ComGwSignalRef").map(str::to_owned));
            let dest_signal = dest_signal_path
                .as_deref()
                .and_then(|p| signal_by_path.get(p).cloned());

            let mut dest_issues = Vec::new();
            if dest_signal.is_none() {
                dest_issues.push(GatewayValidationIssue {
                    code: "DANGLING_REFERENCE".into(),
                    severity: GatewayIssueSeverity::Error,
                    field: Some("destSignals".into()),
                    object_path: Some(container_path.clone()),
                    related_path: dest_signal_path.clone(),
                    message: crate::product_message!(
                        "backend.gateway.dangling_reference",
                        "path" => dest_signal_path.as_deref().unwrap_or(&container_path)
                    ),
                });
            } else if let (Some(src), Some(dst)) = (&source_signal, &dest_signal) {
                validate_com_signal_pair(src, dst, &pdur_routes, Some(&gw_path), &mut dest_issues);
                let pair_key = (src.signal_path.clone(), dst.signal_path.clone());
                if let Some(existing) = seen_com_pairs.get(&pair_key) {
                    dest_issues.push(GatewayValidationIssue {
                        code: "DUPLICATE_MAPPING".into(),
                        severity: GatewayIssueSeverity::Error,
                        field: Some("destSignals".into()),
                        object_path: Some(container_path.clone()),
                        related_path: Some(existing.clone()),
                        message: crate::product_message!(
                            "backend.gateway.duplicate_route",
                            "existing" => existing.clone()
                        ),
                    });
                } else {
                    seen_com_pairs.insert(pair_key, gw_path.clone());
                }
            }

            destinations.push(ComGwDestinationProjection {
                container_path: container_path.clone(),
                container_name,
                object_id: object_ids.get(container_path.as_str()).cloned(),
                signal_path: dest_signal_path,
                signal: dest_signal,
                issues: dest_issues,
            });
        }

        com_mappings.push(ComGwMappingProjection {
            path: gw_path.clone(),
            short_name,
            object_id: object_ids.get(gw_path.as_str()).cloned(),
            source_signal_path,
            source_signal,
            destinations,
            generation_supported: false,
            issues: mapping_issues,
        });
    }
    com_mappings.sort_by(|a, b| a.path.cmp(&b.path));

    // 9. Detect forwarding cycles across PduR + Com gateway graphs
    let cycles = detect_cycles(&pdur_routes, &com_mappings);
    for cycle in &cycles {
        for route_path in &cycle.route_paths {
            if let Some(route) = pdur_routes.iter_mut().find(|r| &r.path == route_path) {
                route.issues.push(GatewayValidationIssue {
                    code: "FORWARDING_LOOP".into(),
                    severity: cycle.severity,
                    field: None,
                    object_path: Some(route_path.clone()),
                    related_path: None,
                    message: cycle.message.clone(),
                });
            }
            if let Some(mapping) = com_mappings.iter_mut().find(|m| &m.path == route_path) {
                mapping.issues.push(GatewayValidationIssue {
                    code: "FORWARDING_LOOP".into(),
                    severity: cycle.severity,
                    field: None,
                    object_path: Some(route_path.clone()),
                    related_path: None,
                    message: cycle.message.clone(),
                });
            }
        }
    }

    let channels: Vec<GatewayChannelSummary> = channels_by_id.into_values().collect();
    let has_pdur_container = !index.containers("PduRRoutingPaths").is_empty();
    let has_com_config = !index.containers("ComConfig").is_empty();
    let is_layered = workspace.is_layered_project();

    let (can_author_pdur, pdur_author_blocked_reason) = if is_layered {
        (
            false,
            Some(crate::product_message!(
                "backend.gateway.layered_unsupported"
            )),
        )
    } else if channels.len() < 2 {
        (
            false,
            Some(crate::product_message!(
                "backend.gateway.single_channel_only"
            )),
        )
    } else if !has_pdur_container {
        (
            false,
            Some(crate::product_message!(
                "backend.gateway.missing_container",
                "container" => "PduRRoutingPaths"
            )),
        )
    } else {
        (true, None)
    };

    let (can_author_com_gw, com_gw_author_blocked_reason) = if is_layered {
        (
            false,
            Some(crate::product_message!(
                "backend.gateway.layered_unsupported"
            )),
        )
    } else if channels.len() < 2 {
        (
            false,
            Some(crate::product_message!(
                "backend.gateway.single_channel_only"
            )),
        )
    } else if !has_com_config {
        (
            false,
            Some(crate::product_message!(
                "backend.gateway.missing_container",
                "container" => "ComConfig"
            )),
        )
    } else {
        (true, None)
    };

    GatewayProjection {
        revision: hex::encode(workspace.save_revision_digest()),
        channels,
        pdur_endpoints,
        com_signals,
        pdur_routes,
        com_mappings,
        other_routes,
        cycles,
        can_author_pdur,
        pdur_author_blocked_reason,
        can_author_com_gw,
        com_gw_author_blocked_reason,
        com_gw_generation_supported: false,
        com_gw_generation_notice: crate::product_message!(
            "backend.gateway.com_gw_generation_unavailable"
        ),
    }
}

pub(super) fn validate_pdur_endpoints(
    src: &GatewayPduEndpoint,
    dst: &GatewayPduEndpoint,
    channels_by_id: &BTreeMap<String, GatewayChannelSummary>,
    self_route_path: Option<&str>,
    issues: &mut Vec<GatewayValidationIssue>,
) {
    if src.direction != GatewayDirection::Rx || dst.direction != GatewayDirection::Tx {
        issues.push(GatewayValidationIssue {
            code: "DIRECTION_INVALID".into(),
            severity: GatewayIssueSeverity::Error,
            field: Some(if src.direction != GatewayDirection::Rx {
                "sourceCanIfPdu".into()
            } else {
                "destCanIfPdu".into()
            }),
            object_path: Some(src.can_if_pdu_path.clone()),
            related_path: Some(dst.can_if_pdu_path.clone()),
            message: crate::product_message!("backend.gateway.direction_invalid"),
        });
    }

    let same_channel = match (&src.physical_channel_path, &dst.physical_channel_path) {
        (Some(a), Some(b)) => a == b,
        _ => src.channel_id.is_some() && src.channel_id == dst.channel_id,
    };
    if same_channel {
        let ch = src
            .channel_name
            .as_deref()
            .or(src.channel_id.as_deref())
            .unwrap_or("CAN");
        issues.push(GatewayValidationIssue {
            code: "SAME_PHYSICAL_CHANNEL".into(),
            severity: GatewayIssueSeverity::Error,
            field: Some("destCanIfPdu".into()),
            object_path: Some(dst.can_if_pdu_path.clone()),
            related_path: Some(src.can_if_pdu_path.clone()),
            message: crate::product_message!("backend.gateway.same_channel", "channel" => ch),
        });
    }

    // Ownership checks (2A: dedicated CanIf PDUs without Com/Dcm/CDD or other gateway route)
    for (ep, field_name) in [(src, "sourceCanIfPdu"), (dst, "destCanIfPdu")] {
        match ep.owner_kind {
            GatewayPduOwnerKind::Dedicated => {}
            GatewayPduOwnerKind::Gateway => {
                if ep.owner_path.as_deref() != self_route_path {
                    let existing = ep.owner_path.as_deref().unwrap_or(&ep.can_if_pdu_path);
                    issues.push(GatewayValidationIssue {
                        code: "PDU_ALREADY_GATEWAY_BOUND".into(),
                        severity: GatewayIssueSeverity::Error,
                        field: Some(field_name.into()),
                        object_path: Some(ep.can_if_pdu_path.clone()),
                        related_path: ep.owner_path.clone(),
                        message: crate::product_message!(
                            "backend.gateway.pdu_gateway_occupied",
                            "pdu" => ep.can_if_pdu_name.clone(),
                            "existing" => existing.to_owned()
                        ),
                    });
                }
            }
            GatewayPduOwnerKind::Com
            | GatewayPduOwnerKind::Dcm
            | GatewayPduOwnerKind::CanTp
            | GatewayPduOwnerKind::CanNm
            | GatewayPduOwnerKind::Cdd => {
                let owner = ep.owner_path.as_deref().unwrap_or("module");
                issues.push(GatewayValidationIssue {
                    code: "PDU_OWNED_BY_OTHER_MODULE".into(),
                    severity: GatewayIssueSeverity::Error,
                    field: Some(field_name.into()),
                    object_path: Some(ep.can_if_pdu_path.clone()),
                    related_path: ep.owner_path.clone(),
                    message: crate::product_message!(
                        "backend.gateway.pdu_owned",
                        "pdu" => ep.can_if_pdu_name.clone(),
                        "owner" => owner.to_owned()
                    ),
                });
            }
            GatewayPduOwnerKind::Unknown => {
                issues.push(GatewayValidationIssue {
                    code: "DANGLING_REFERENCE".into(),
                    severity: GatewayIssueSeverity::Error,
                    field: Some(field_name.into()),
                    object_path: Some(ep.can_if_pdu_path.clone()),
                    related_path: None,
                    message: crate::product_message!(
                        "backend.gateway.dangling_reference",
                        "path" => ep.can_if_pdu_path.clone()
                    ),
                });
            }
        }
    }

    // Length check: block truncation & implicit padding
    if let (Some(src_len), Some(dst_len)) = (src.length, dst.length)
        && src_len != dst_len
    {
        issues.push(GatewayValidationIssue {
            code: "PAYLOAD_LENGTH_MISMATCH".into(),
            severity: GatewayIssueSeverity::Error,
            field: Some("destCanIfPdu".into()),
            object_path: Some(dst.can_if_pdu_path.clone()),
            related_path: Some(src.can_if_pdu_path.clone()),
            message: crate::product_message!(
                "backend.gateway.length_mismatch",
                "source" => src_len,
                "dest" => dst_len
            ),
        });
    }

    // FD capability check
    let dst_channel_fd = dst
        .channel_id
        .as_deref()
        .and_then(|id| channels_by_id.get(id))
        .is_some_and(|c| c.fd_enabled);
    let src_requires_fd = src.is_fd || src.length.is_some_and(|l| l > 8);
    let dst_supports_fd = dst.is_fd && (dst_channel_fd || channels_by_id.is_empty());
    if (src_requires_fd && !dst_supports_fd)
        || (dst.is_fd && !dst_channel_fd && !channels_by_id.is_empty())
    {
        let src_label = if src.is_fd {
            format!("CAN FD ({} B)", src.length.unwrap_or(0))
        } else {
            format!("Classic CAN ({} B)", src.length.unwrap_or(0))
        };
        let dst_label = if dst.is_fd && dst_channel_fd {
            format!("CAN FD ({} B)", dst.length.unwrap_or(0))
        } else if dst.is_fd {
            "CAN FD PDU (Classic channel)".to_owned()
        } else {
            format!("Classic CAN ({} B)", dst.length.unwrap_or(0))
        };
        issues.push(GatewayValidationIssue {
            code: "FD_CAPABILITY_MISMATCH".into(),
            severity: GatewayIssueSeverity::Error,
            field: Some("destCanIfPdu".into()),
            object_path: Some(dst.can_if_pdu_path.clone()),
            related_path: Some(src.can_if_pdu_path.clone()),
            message: crate::product_message!(
                "backend.gateway.fd_mismatch",
                "source" => src_label,
                "dest" => dst_label
            ),
        });
    }

    // Rx length check requirement for direct passthrough
    if src.direction == GatewayDirection::Rx && src.rx_length_check == Some(false) {
        issues.push(GatewayValidationIssue {
            code: "RX_LENGTH_CHECK_REQUIRED".into(),
            severity: GatewayIssueSeverity::Error,
            field: Some("sourceCanIfPdu".into()),
            object_path: Some(src.can_if_pdu_path.clone()),
            related_path: None,
            message: crate::product_message!(
                "backend.gateway.rx_length_check_required",
                "pdu" => src.can_if_pdu_name.clone()
            ),
        });
    }
}

fn signal_type_class(raw: Option<&str>) -> Option<&'static str> {
    let upper = raw?.to_ascii_uppercase();
    match upper.as_str() {
        "BOOLEAN" => Some("BOOLEAN"),
        "FLOAT32" | "FLOAT64" => Some("FLOAT"),
        "UINT8_N" | "UINT8_DYN" => Some("BYTE_ARRAY"),
        "SINT8" | "SINT16" | "SINT32" | "SINT64" => Some("SIGNED"),
        "UINT8" | "UINT16" | "UINT32" | "UINT64" => Some("UNSIGNED"),
        _ => None,
    }
}

fn format_scaling_desc(sig: &GatewaySignalEndpoint) -> String {
    let unit = sig.unit.as_deref().unwrap_or("raw");
    match (sig.scale_factor, sig.scale_offset) {
        (Some(f), Some(o)) => format!("{unit} (×{f}, +{o})"),
        (Some(f), None) => format!("{unit} (×{f})"),
        (None, Some(o)) => format!("{unit} (+{o})"),
        (None, None) => unit.to_owned(),
    }
}

pub(super) fn validate_com_signal_pair(
    src: &GatewaySignalEndpoint,
    dst: &GatewaySignalEndpoint,
    pdur_routes: &[PduRGatewayRouteProjection],
    self_mapping_path: Option<&str>,
    issues: &mut Vec<GatewayValidationIssue>,
) {
    // 1. Direction check
    if src.direction != Some(GatewayDirection::Rx) || dst.direction != Some(GatewayDirection::Tx) {
        issues.push(GatewayValidationIssue {
            code: "DIRECTION_INVALID".into(),
            severity: GatewayIssueSeverity::Error,
            field: Some(if src.direction != Some(GatewayDirection::Rx) {
                "sourceSignal".into()
            } else {
                "destSignals".into()
            }),
            object_path: Some(src.signal_path.clone()),
            related_path: Some(dst.signal_path.clone()),
            message: crate::product_message!("backend.gateway.direction_invalid"),
        });
    }

    // 2. Physical channel check
    let same_channel = match (&src.physical_channel_path, &dst.physical_channel_path) {
        (Some(a), Some(b)) => a == b,
        _ => src.channel_id.is_some() && src.channel_id == dst.channel_id,
    };
    if same_channel {
        let ch = src
            .channel_name
            .as_deref()
            .or(src.channel_id.as_deref())
            .unwrap_or("CAN");
        issues.push(GatewayValidationIssue {
            code: "SAME_PHYSICAL_CHANNEL".into(),
            severity: GatewayIssueSeverity::Error,
            field: Some("destSignals".into()),
            object_path: Some(dst.signal_path.clone()),
            related_path: Some(src.signal_path.clone()),
            message: crate::product_message!("backend.gateway.same_channel", "channel" => ch),
        });
    }

    // 3. Signal type compatibility (no implicit signed/unsigned/float/byte-array conversions)
    let src_class = signal_type_class(src.signal_type.as_deref());
    let dst_class = signal_type_class(dst.signal_type.as_deref());
    if src_class.is_some() && dst_class.is_some() && src_class != dst_class {
        issues.push(GatewayValidationIssue {
            code: "SIGNAL_TYPE_MISMATCH".into(),
            severity: GatewayIssueSeverity::Error,
            field: Some("destSignals".into()),
            object_path: Some(dst.signal_path.clone()),
            related_path: Some(src.signal_path.clone()),
            message: crate::product_message!(
                "backend.gateway.signal_type_mismatch",
                "source" => src.signal_type.as_deref().unwrap_or("?"),
                "dest" => dst.signal_type.as_deref().unwrap_or("?")
            ),
        });
    }

    // 4. Signal width compatibility (no silent truncation or extension)
    if let (Some(src_bits), Some(dst_bits)) = (src.bit_length, dst.bit_length)
        && src_bits != dst_bits
    {
        issues.push(GatewayValidationIssue {
            code: "SIGNAL_LENGTH_MISMATCH".into(),
            severity: GatewayIssueSeverity::Error,
            field: Some("destSignals".into()),
            object_path: Some(dst.signal_path.clone()),
            related_path: Some(src.signal_path.clone()),
            message: crate::product_message!(
                "backend.gateway.signal_length_mismatch",
                "source" => src_bits,
                "dest" => dst_bits
            ),
        });
    }

    // 5. Unit & scaling compatibility (block implicit rescaling when metadata present & differs)
    let unit_diff = match (&src.unit, &dst.unit) {
        (Some(u1), Some(u2)) => !u1.eq_ignore_ascii_case(u2),
        (Some(_), None) | (None, Some(_)) => true,
        (None, None) => false,
    };
    let factor_diff = match (src.scale_factor, dst.scale_factor) {
        (Some(a), Some(b)) => (a - b).abs() > 1e-9,
        (Some(a), None) => (a - 1.0).abs() > 1e-9,
        (None, Some(b)) => (b - 1.0).abs() > 1e-9,
        (None, None) => false,
    };
    let offset_diff = match (src.scale_offset, dst.scale_offset) {
        (Some(a), Some(b)) => (a - b).abs() > 1e-9,
        (Some(a), None) => a.abs() > 1e-9,
        (None, Some(b)) => b.abs() > 1e-9,
        (None, None) => false,
    };
    if unit_diff || factor_diff || offset_diff {
        issues.push(GatewayValidationIssue {
            code: "SIGNAL_UNIT_SCALING_MISMATCH".into(),
            severity: GatewayIssueSeverity::Error,
            field: Some("destSignals".into()),
            object_path: Some(dst.signal_path.clone()),
            related_path: Some(src.signal_path.clone()),
            message: crate::product_message!(
                "backend.gateway.signal_unit_scaling_mismatch",
                "source" => format_scaling_desc(src),
                "dest" => format_scaling_desc(dst)
            ),
        });
    }

    // 6. Destination existing writer conflict (SWC sender port or another ComGwMapping)
    for writer in &dst.existing_writers {
        if self_mapping_path.is_some_and(|p| p == writer.path) {
            continue;
        }
        issues.push(GatewayValidationIssue {
            code: "DESTINATION_ALREADY_WRITTEN".into(),
            severity: GatewayIssueSeverity::Error,
            field: Some("destSignals".into()),
            object_path: Some(dst.signal_path.clone()),
            related_path: Some(writer.path.clone()),
            message: crate::product_message!(
                "backend.gateway.dest_already_written",
                "signal" => dst.signal_name.clone(),
                "writer" => writer.path.clone()
            ),
        });
    }

    // 7. PduR passthrough payload overlap on the same destination PDU
    if let Some(ref dst_gp) = dst.global_pdu_path {
        for route in pdur_routes {
            if let Some(ref rt_dst) = route.dest_endpoint
                && rt_dst.global_pdu_path.as_deref() == Some(dst_gp.as_str())
            {
                issues.push(GatewayValidationIssue {
                    code: "PASSTHROUGH_PAYLOAD_OVERLAP".into(),
                    severity: GatewayIssueSeverity::Error,
                    field: Some("destSignals".into()),
                    object_path: Some(dst.signal_path.clone()),
                    related_path: Some(route.path.clone()),
                    message: crate::product_message!(
                        "backend.gateway.passthrough_overlap",
                        "route" => route.path.clone(),
                        "bytes" => rt_dst.length.unwrap_or(0)
                    ),
                });
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
struct BusFrameKey {
    channel: String,
    can_id: u32,
    id_format: GatewayIdFormat,
}

impl BusFrameKey {
    fn label(&self) -> String {
        let width = if self.id_format == GatewayIdFormat::Extended {
            8
        } else {
            3
        };
        format!("{} (0x{:0width$X})", self.channel, self.can_id)
    }
}

#[derive(Clone, Debug)]
struct ForwardEdge {
    from: BusFrameKey,
    to: BusFrameKey,
    route_path: String,
    is_signal_level: bool,
    from_bits: Option<(u16, u16)>,
    to_bits: Option<(u16, u16)>,
}

fn bits_overlap(a: Option<(u16, u16)>, b: Option<(u16, u16)>) -> bool {
    match (a, b) {
        (Some((as_, al)), Some((bs, bl))) => {
            let ae = as_.saturating_add(al);
            let be = bs.saturating_add(bl);
            as_ < be && bs < ae
        }
        // Whole-frame passthrough covers all bits
        _ => true,
    }
}

pub(super) fn detect_cycles_with_extra(
    pdur_routes: &[PduRGatewayRouteProjection],
    com_mappings: &[ComGwMappingProjection],
    extra_pdur: Option<(&GatewayPduEndpoint, &GatewayPduEndpoint, &str)>,
    extra_com: Option<(&GatewaySignalEndpoint, &[&GatewaySignalEndpoint], &str)>,
) -> Vec<GatewayCycleFinding> {
    let mut edges: Vec<ForwardEdge> = Vec::new();

    let push_pdur = |edges: &mut Vec<ForwardEdge>,
                     src: &GatewayPduEndpoint,
                     dst: &GatewayPduEndpoint,
                     route_path: &str| {
        if let (Some(sc), Some(sid), Some(dc), Some(did)) = (
            src.physical_channel_path
                .as_deref()
                .or(src.channel_id.as_deref()),
            src.can_id,
            dst.physical_channel_path
                .as_deref()
                .or(dst.channel_id.as_deref()),
            dst.can_id,
        ) {
            edges.push(ForwardEdge {
                from: BusFrameKey {
                    channel: src.channel_name.as_deref().unwrap_or(sc).to_owned(),
                    can_id: sid,
                    id_format: src.id_format,
                },
                to: BusFrameKey {
                    channel: dst.channel_name.as_deref().unwrap_or(dc).to_owned(),
                    can_id: did,
                    id_format: dst.id_format,
                },
                route_path: route_path.to_owned(),
                is_signal_level: false,
                from_bits: None,
                to_bits: None,
            });
        }
    };

    let push_com = |edges: &mut Vec<ForwardEdge>,
                    src: &GatewaySignalEndpoint,
                    dst: &GatewaySignalEndpoint,
                    mapping_path: &str| {
        if let (Some(sc), Some(sid), Some(dc), Some(did)) = (
            src.physical_channel_path
                .as_deref()
                .or(src.channel_id.as_deref()),
            src.can_id,
            dst.physical_channel_path
                .as_deref()
                .or(dst.channel_id.as_deref()),
            dst.can_id,
        ) {
            edges.push(ForwardEdge {
                from: BusFrameKey {
                    channel: src.channel_name.as_deref().unwrap_or(sc).to_owned(),
                    can_id: sid,
                    id_format: src.id_format,
                },
                to: BusFrameKey {
                    channel: dst.channel_name.as_deref().unwrap_or(dc).to_owned(),
                    can_id: did,
                    id_format: dst.id_format,
                },
                route_path: mapping_path.to_owned(),
                is_signal_level: true,
                from_bits: src.start_bit.zip(src.bit_length),
                to_bits: dst.start_bit.zip(dst.bit_length),
            });
        }
    };

    for route in pdur_routes {
        if let (Some(src), Some(dst)) = (&route.source_endpoint, &route.dest_endpoint) {
            push_pdur(&mut edges, src, dst, &route.path);
        }
    }
    for mapping in com_mappings {
        if let Some(src) = &mapping.source_signal {
            for dest in &mapping.destinations {
                if let Some(dst) = &dest.signal {
                    push_com(&mut edges, src, dst, &mapping.path);
                }
            }
        }
    }
    if let Some((src, dst, path)) = extra_pdur {
        push_pdur(&mut edges, src, dst, path);
    }
    if let Some((src, dsts, path)) = extra_com {
        for dst in dsts {
            push_com(&mut edges, src, dst, path);
        }
    }

    // Build adjacency list by BusFrameKey
    let mut adj: BTreeMap<BusFrameKey, Vec<usize>> = BTreeMap::new();
    for (idx, edge) in edges.iter().enumerate() {
        adj.entry(edge.from.clone()).or_default().push(idx);
    }

    let mut findings: Vec<GatewayCycleFinding> = Vec::new();
    let mut seen_route_sets: BTreeSet<Vec<String>> = BTreeSet::new();

    for start_edge_idx in 0..edges.len() {
        let start_node = edges[start_edge_idx].from.clone();
        let mut stack: Vec<(usize, Vec<usize>)> = vec![(start_edge_idx, vec![start_edge_idx])];

        while let Some((curr_idx, path_edges)) = stack.pop() {
            let curr_edge = &edges[curr_idx];
            if curr_edge.to == start_node {
                let mut route_set: Vec<String> = path_edges
                    .iter()
                    .map(|&i| edges[i].route_path.clone())
                    .collect();
                let mut dedup_key = route_set.clone();
                dedup_key.sort();
                dedup_key.dedup();
                if seen_route_sets.insert(dedup_key) {
                    let mut chain: Vec<String> =
                        path_edges.iter().map(|&i| edges[i].from.label()).collect();
                    chain.push(start_node.label());
                    let all_overlap = path_edges.iter().enumerate().all(|(k, &ei)| {
                        let next_ei = path_edges[(k + 1) % path_edges.len()];
                        bits_overlap(edges[ei].to_bits, edges[next_ei].from_bits)
                    });
                    let any_signal = path_edges.iter().any(|&i| edges[i].is_signal_level);
                    let severity = if all_overlap {
                        GatewayIssueSeverity::Error
                    } else {
                        GatewayIssueSeverity::Warning
                    };
                    let kind = if any_signal {
                        "signal_loop".into()
                    } else {
                        "pdu_loop".into()
                    };
                    let chain_text = chain.join(" → ");
                    route_set.sort();
                    route_set.dedup();
                    findings.push(GatewayCycleFinding {
                        severity,
                        kind,
                        chain,
                        route_paths: route_set,
                        message: crate::product_message!(
                            "backend.gateway.forwarding_loop",
                            "chain" => chain_text
                        ),
                    });
                }
                continue;
            }
            if path_edges.len() >= 6 {
                continue;
            }
            if let Some(next_indices) = adj.get(&curr_edge.to) {
                for &next_idx in next_indices {
                    if path_edges.contains(&next_idx) {
                        continue;
                    }
                    let mut next_path = path_edges.clone();
                    next_path.push(next_idx);
                    stack.push((next_idx, next_path));
                }
            }
        }
    }

    findings
}

pub(super) fn detect_cycles(
    pdur_routes: &[PduRGatewayRouteProjection],
    com_mappings: &[ComGwMappingProjection],
) -> Vec<GatewayCycleFinding> {
    detect_cycles_with_extra(pdur_routes, com_mappings, None, None)
}
