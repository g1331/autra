use super::super::diff_merge::DocLookup;
use super::super::diff_merge::index::{
    ExistingCluster, ExistingFrame, ReferenceOccurrence, WorkspaceCommModel, child_text,
};
use super::super::{
    DbcFinding, DbcFindingCode, DbcNoticeSeverity, DbcReferenceCategory, DbcReferenceImpact,
};
use crate::Workspace;
use roxmltree::{Document, Node};
use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;

pub(super) struct RemovalPlan {
    pub(super) removed_paths: BTreeSet<String>,
    pub(super) removed_nodes: Vec<(usize, Range<usize>)>,
    pub(super) removed_frames: u32,
    pub(super) removed_signals: u32,
    pub(super) removed_signal_groups: u32,
    pub(super) touched_modules: BTreeSet<String>,
    pub(super) reference_impacts: Vec<DbcReferenceImpact>,
    pub(super) findings: Vec<DbcFinding>,
}

struct NodeInfo<'a, 'doc> {
    path: String,
    node: Node<'a, 'doc>,
}

pub(super) fn analyze(
    workspace: &Workspace,
    model: &WorkspaceCommModel,
    docs: &[Document<'_>],
    lookups: &[DocLookup<'_>],
    cluster_idx: usize,
) -> RemovalPlan {
    let mut ctx = OwnershipBuilder::new(model, docs, lookups, cluster_idx);
    ctx.collect_topology();
    let can_if_ctrls = ctx.collect_can_and_canif_infra();
    let comm_channel = ctx.collect_comm_and_mode_stack(&can_if_ctrls);
    let owned_nm_pdus = ctx.collect_nm_stack(comm_channel.as_deref());
    ctx.collect_frames_and_signals(&owned_nm_pdus);
    ctx.collect_orphaned_comm_users(comm_channel.as_deref());
    ctx.check_opaque_and_unsupported(workspace);
    ctx.scan_external_references();

    RemovalPlan {
        removed_paths: ctx.removed_paths,
        removed_nodes: ctx.removed_nodes,
        removed_frames: ctx.removed_frames,
        removed_signals: ctx.removed_signals,
        removed_signal_groups: ctx.removed_signal_groups,
        touched_modules: ctx.touched_modules,
        reference_impacts: ctx.reference_impacts,
        findings: ctx.findings,
    }
}

struct OwnershipBuilder<'a, 'doc> {
    model: &'a WorkspaceCommModel,
    docs: &'a [Document<'doc>],
    lookups: &'a [DocLookup<'a>],
    cluster_idx: usize,
    containers_by_def: BTreeMap<String, Vec<NodeInfo<'a, 'doc>>>,
    removed_paths: BTreeSet<String>,
    removed_nodes: Vec<(usize, Range<usize>)>,
    removed_node_keys: BTreeSet<(usize, usize, usize)>,
    removed_frames: u32,
    removed_signals: u32,
    removed_signal_groups: u32,
    touched_modules: BTreeSet<String>,
    reference_impacts: Vec<DbcReferenceImpact>,
    findings: Vec<DbcFinding>,
    diagnostic_pdu_paths: BTreeSet<String>,
    diagnostic_canif_paths: BTreeSet<String>,
    gateway_pdu_paths: BTreeSet<String>,
    gateway_canif_paths: BTreeSet<String>,
}

impl<'a, 'doc> OwnershipBuilder<'a, 'doc> {
    fn new(
        model: &'a WorkspaceCommModel,
        docs: &'a [Document<'doc>],
        lookups: &'a [DocLookup<'a>],
        cluster_idx: usize,
    ) -> Self {
        let mut containers_by_def: BTreeMap<String, Vec<NodeInfo<'a, 'doc>>> = BTreeMap::new();
        for doc in docs {
            for node in doc
                .descendants()
                .filter(|n| n.has_tag_name("ECUC-CONTAINER-VALUE"))
            {
                if let Some(def) = definition_short(node) {
                    containers_by_def
                        .entry(def.to_owned())
                        .or_default()
                        .push(NodeInfo {
                            path: named_path(node),
                            node,
                        });
                }
            }
        }

        // Pre-identify diagnostic PDUs/CanIf containers and PduR gateway PDUs/CanIf containers.
        let mut diagnostic_pdu_paths = BTreeSet::new();
        for def in [
            "CanTpRxNSdu",
            "CanTpTxNSdu",
            "CanTpRxNPdu",
            "CanTpTxNPdu",
            "CanTpRxFcNPdu",
            "CanTpTxFcNPdu",
            "DcmDslProtocolRx",
            "DcmDslProtocolTx",
        ] {
            for info in containers_by_def.get(def).into_iter().flatten() {
                for r in ecuc_ref_nodes(info.node) {
                    if let Some(target) = child_text(r, "VALUE-REF") {
                        diagnostic_pdu_paths.insert(target.to_owned());
                    }
                }
            }
        }
        let mut diagnostic_canif_paths = BTreeSet::new();
        for def in ["CanIfRxPduCfg", "CanIfTxPduCfg"] {
            for info in containers_by_def.get(def).into_iter().flatten() {
                if ecuc_ref_nodes(info.node).any(|r| {
                    child_text(r, "VALUE-REF").is_some_and(|t| diagnostic_pdu_paths.contains(t))
                }) {
                    diagnostic_canif_paths.insert(info.path.clone());
                }
            }
        }

        let mut pdur_src_info: BTreeMap<String, (Option<String>, Option<bool>)> = BTreeMap::new();
        for info in containers_by_def.get("PduRSrcPdu").into_iter().flatten() {
            let pdu = first_ref(info.node, "/PduRSrcPduRef").map(str::to_owned);
            let up =
                first_param(info.node, "/PduRSrcPduUpTxConf").map(|v| matches!(v, "true" | "1"));
            pdur_src_info.insert(info.path.clone(), (pdu, up));
        }
        let mut pdur_dest_pdu: BTreeMap<String, String> = BTreeMap::new();
        for info in containers_by_def.get("PduRDestPdu").into_iter().flatten() {
            if let Some(pdu) = first_ref(info.node, "/PduRDestPduRef") {
                pdur_dest_pdu.insert(info.path.clone(), pdu.to_owned());
            }
        }
        let mut gateway_pdu_paths = BTreeSet::new();
        for info in containers_by_def
            .get("PduRRoutingPath")
            .into_iter()
            .flatten()
        {
            let Some(src_path) = first_ref(info.node, "/PduRSrcPduRRef") else {
                continue;
            };
            let dest_paths = all_refs(info.node, "/PduRDestPduRRef");
            let (src_pdu, up_tx_conf) =
                pdur_src_info.get(src_path).cloned().unwrap_or((None, None));
            let dest_pdus: Vec<String> = dest_paths
                .iter()
                .filter_map(|dp| pdur_dest_pdu.get(*dp).cloned())
                .collect();
            let is_standard_local = src_pdu.is_some()
                && dest_pdus.len() == 1
                && Some(dest_pdus[0].as_str()) == src_pdu.as_deref()
                && up_tx_conf == Some(true);
            if !is_standard_local {
                if let Some(p) = src_pdu
                    && !diagnostic_pdu_paths.contains(&p)
                {
                    gateway_pdu_paths.insert(p);
                }
                for p in dest_pdus {
                    if !diagnostic_pdu_paths.contains(&p) {
                        gateway_pdu_paths.insert(p);
                    }
                }
            }
        }
        let mut gateway_canif_paths = BTreeSet::new();
        for def in ["CanIfRxPduCfg", "CanIfTxPduCfg"] {
            for info in containers_by_def.get(def).into_iter().flatten() {
                if ecuc_ref_nodes(info.node).any(|r| {
                    child_text(r, "VALUE-REF").is_some_and(|t| gateway_pdu_paths.contains(t))
                }) {
                    gateway_canif_paths.insert(info.path.clone());
                }
            }
        }

        Self {
            model,
            docs,
            lookups,
            cluster_idx,
            containers_by_def,
            removed_paths: BTreeSet::new(),
            removed_nodes: Vec::new(),
            removed_node_keys: BTreeSet::new(),
            removed_frames: 0,
            removed_signals: 0,
            removed_signal_groups: 0,
            touched_modules: BTreeSet::new(),
            reference_impacts: Vec::new(),
            findings: Vec::new(),
            diagnostic_pdu_paths,
            diagnostic_canif_paths,
            gateway_pdu_paths,
            gateway_canif_paths,
        }
    }

    fn target(&self) -> &'a ExistingCluster {
        &self.model.clusters[self.cluster_idx]
    }

    fn node_at(&self, path: &str) -> Option<(usize, Node<'a, 'a>)> {
        let loc = self.model.nodes_by_path.get(path)?;
        let node = self.lookups[loc.file_idx].node_by_range(&loc.range)?;
        Some((loc.file_idx, node))
    }

    fn mark_node(&mut self, file_idx: usize, node: Node<'_, '_>) {
        let range = node.range();
        if !self
            .removed_node_keys
            .insert((file_idx, range.start, range.end))
        {
            return;
        }
        self.removed_nodes.push((file_idx, range));
        for desc in node.descendants() {
            if desc.is_element() && child_text(desc, "SHORT-NAME").is_some() {
                let p = named_path(desc);
                if let Some(module) = ecuc_module_of_node(desc) {
                    self.touched_modules.insert(module);
                }
                self.removed_paths.insert(p);
            }
        }
    }

    fn mark_path(&mut self, path: &str) {
        if let Some((file_idx, node)) = self.node_at(path) {
            self.mark_node(file_idx, node);
        }
    }

    fn add_unattributable(&mut self, path: &str, detail: crate::LocalizedText) {
        self.findings.push(DbcFinding {
            severity: DbcNoticeSeverity::Error,
            code: DbcFindingCode::UnattributableChannelObject,
            channel: self.target().channel_name.clone(),
            message_name: Some(path.to_owned()),
            signal_name: None,
            message: detail,
        });
    }

    fn collect_topology(&mut self) {
        let cluster_path = self.target().path.clone();
        self.mark_path(&cluster_path);

        // Remove FIBEX-ELEMENT-REF-CONDITIONAL referencing this CAN-CLUSTER.
        let docs = self.docs;
        for (file_idx, doc) in docs.iter().enumerate() {
            for node in doc
                .descendants()
                .filter(|n| n.has_tag_name("FIBEX-ELEMENT-REF-CONDITIONAL"))
            {
                if child_text(node, "FIBEX-ELEMENT-REF") == Some(cluster_path.as_str()) {
                    self.mark_node(file_idx, node);
                }
            }
        }

        // CAN-COMMUNICATION-CONNECTOR & CAN-COMMUNICATION-CONTROLLER (only if unshared).
        if let Some(conn_path) = self.target().connector_path.clone() {
            let shared_connector = self.model.clusters.iter().enumerate().any(|(idx, c)| {
                idx != self.cluster_idx && c.connector_path.as_deref() == Some(&conn_path)
            });
            if shared_connector {
                self.add_unattributable(
                    &conn_path,
                    crate::product_message!(
                        "backend.dbc.channel_remove.shared_object",
                        "path" => &conn_path
                    ),
                );
            } else if let Some((file_idx, conn_node)) = self.node_at(&conn_path) {
                let ctrl_ref = child_text(conn_node, "COMM-CONTROLLER-REF").map(str::to_owned);
                self.mark_node(file_idx, conn_node);
                if let Some(ctrl_path) = ctrl_ref {
                    let shared_ctrl = self.docs.iter().any(|doc| {
                        doc.descendants().any(|n| {
                            n.has_tag_name("CAN-COMMUNICATION-CONNECTOR")
                                && named_path(n) != conn_path
                                && child_text(n, "COMM-CONTROLLER-REF") == Some(ctrl_path.as_str())
                        })
                    });
                    if !shared_ctrl {
                        self.mark_path(&ctrl_path);
                    }
                }
            }
        }
    }

    fn resolve_cluster_can_controllers(&self, cluster: &ExistingCluster) -> BTreeSet<String> {
        let mut controllers = BTreeSet::new();
        let Some((_, cluster_node)) = self.node_at(&cluster.path) else {
            return controllers;
        };
        let mut trigger_paths = BTreeSet::new();
        for node in cluster_node.descendants() {
            if matches!(
                node.tag_name().name(),
                "CAN-FRAME-TRIGGERING" | "PDU-TRIGGERING"
            ) && child_text(node, "SHORT-NAME").is_some()
            {
                trigger_paths.insert(named_path(node));
            }
        }
        let mut pdu_paths = BTreeSet::new();
        for info in self.containers_by_def.get("Pdu").into_iter().flatten() {
            let matches_trigger = first_ref(info.node, "/SysTPduToFrameTriggeringRef")
                .is_some_and(|r| trigger_paths.contains(r))
                || first_ref(info.node, "/SysTPduToPduTriggeringRef")
                    .is_some_and(|r| trigger_paths.contains(r));
            if matches_trigger {
                pdu_paths.insert(info.path.clone());
            }
        }
        for frame in &cluster.frames {
            if let Some(p) = &frame.ecuc_pdu_path {
                pdu_paths.insert(p.clone());
            }
        }

        let hrh_to_ctrl: BTreeMap<&str, &str> = self
            .containers_by_def
            .get("CanIfHrhCfg")
            .into_iter()
            .flatten()
            .filter_map(|i| {
                first_ref(i.node, "/CanIfHrhCanCtrlIdRef").map(|c| (i.path.as_str(), c))
            })
            .collect();
        let hth_to_ctrl: BTreeMap<&str, &str> = self
            .containers_by_def
            .get("CanIfHthCfg")
            .into_iter()
            .flatten()
            .filter_map(|i| {
                first_ref(i.node, "/CanIfHthCanCtrlIdRef").map(|c| (i.path.as_str(), c))
            })
            .collect();
        let buf_to_hth: BTreeMap<&str, &str> = self
            .containers_by_def
            .get("CanIfBufferCfg")
            .into_iter()
            .flatten()
            .filter_map(|i| first_ref(i.node, "/CanIfBufferHthRef").map(|h| (i.path.as_str(), h)))
            .collect();
        let if_to_can: BTreeMap<&str, &str> = self
            .containers_by_def
            .get("CanIfCtrlCfg")
            .into_iter()
            .flatten()
            .filter_map(|i| first_ref(i.node, "/CanIfCtrlCanCtrlRef").map(|c| (i.path.as_str(), c)))
            .collect();

        for info in self
            .containers_by_def
            .get("CanIfRxPduCfg")
            .into_iter()
            .flatten()
        {
            if first_ref(info.node, "/CanIfRxPduRef").is_some_and(|p| pdu_paths.contains(p))
                && let Some(hrh) = first_ref(info.node, "/CanIfRxPduHrhIdRef")
                && let Some(if_ctrl) = hrh_to_ctrl.get(hrh)
                && let Some(can_ctrl) = if_to_can.get(if_ctrl)
            {
                controllers.insert((*can_ctrl).to_owned());
            }
        }
        for info in self
            .containers_by_def
            .get("CanIfTxPduCfg")
            .into_iter()
            .flatten()
        {
            if first_ref(info.node, "/CanIfTxPduRef").is_some_and(|p| pdu_paths.contains(p))
                && let Some(buf) = first_ref(info.node, "/CanIfTxPduBufferRef")
                && let Some(hth) = buf_to_hth.get(buf)
                && let Some(if_ctrl) = hth_to_ctrl.get(hth)
                && let Some(can_ctrl) = if_to_can.get(if_ctrl)
            {
                controllers.insert((*can_ctrl).to_owned());
            }
        }

        if controllers.is_empty()
            && let Some(ctrl) = &cluster.can_controller_path
        {
            controllers.insert(ctrl.clone());
        }
        controllers
    }

    fn collect_can_and_canif_infra(&mut self) -> BTreeSet<String> {
        let mut owned_canif_ctrls = BTreeSet::new();
        let target_ctrls = self.resolve_cluster_can_controllers(self.target());
        let mut other_ctrls = BTreeSet::new();
        for (idx, cluster) in self.model.clusters.iter().enumerate() {
            if idx != self.cluster_idx {
                other_ctrls.extend(self.resolve_cluster_can_controllers(cluster));
            }
        }

        let can_ctrl = match target_ctrls.len() {
            0 => {
                // Single-cluster empty-channel fallback when exactly 1 CanController exists.
                let all_ctrls = self
                    .containers_by_def
                    .get("CanController")
                    .map(|v| v.as_slice())
                    .unwrap_or(&[]);
                if self.model.clusters.len() == 1 && all_ctrls.len() == 1 {
                    Some(all_ctrls[0].path.clone())
                } else if !all_ctrls.is_empty() {
                    self.add_unattributable(
                        &self.target().path,
                        crate::product_message!(
                            "backend.dbc.channel_remove.unattributable_controller",
                            "channel" => &self.target().channel_name
                        ),
                    );
                    None
                } else {
                    None
                }
            }
            1 => {
                let ctrl = target_ctrls.into_iter().next().unwrap_or_default();
                if other_ctrls.contains(&ctrl) {
                    self.add_unattributable(
                        &ctrl,
                        crate::product_message!(
                            "backend.dbc.channel_remove.shared_object",
                            "path" => &ctrl
                        ),
                    );
                    None
                } else {
                    Some(ctrl)
                }
            }
            _ => {
                self.add_unattributable(
                    &self.target().path,
                    crate::product_message!(
                        "backend.dbc.channel_remove.unattributable_controller",
                        "channel" => &self.target().channel_name
                    ),
                );
                None
            }
        };

        let Some(can_ctrl) = can_ctrl else {
            return owned_canif_ctrls;
        };

        self.mark_path(&can_ctrl);

        let owned_hohs: BTreeSet<String> = self
            .containers_by_def
            .get("CanHardwareObject")
            .into_iter()
            .flatten()
            .filter(|i| first_ref(i.node, "/CanControllerRef") == Some(can_ctrl.as_str()))
            .map(|i| i.path.clone())
            .collect();
        for hoh in &owned_hohs {
            self.mark_path(hoh);
        }

        for info in self
            .containers_by_def
            .get("CanIfCtrlCfg")
            .into_iter()
            .flatten()
        {
            if first_ref(info.node, "/CanIfCtrlCanCtrlRef") == Some(can_ctrl.as_str()) {
                owned_canif_ctrls.insert(info.path.clone());
            }
        }
        for path in &owned_canif_ctrls {
            self.mark_path(path);
        }

        let mut owned_hrhs = BTreeSet::new();
        let mut shared_hrhs = Vec::new();
        for info in self
            .containers_by_def
            .get("CanIfHrhCfg")
            .into_iter()
            .flatten()
        {
            let ctrl_match = first_ref(info.node, "/CanIfHrhCanCtrlIdRef")
                .is_some_and(|c| owned_canif_ctrls.contains(c));
            let sym_match =
                first_ref(info.node, "/CanIfHrhIdSymRef").is_some_and(|h| owned_hohs.contains(h));
            if ctrl_match && sym_match {
                owned_hrhs.insert(info.path.clone());
            } else if ctrl_match || sym_match {
                shared_hrhs.push(info.path.clone());
            }
        }
        for path in shared_hrhs {
            self.add_unattributable(
                &path,
                crate::product_message!(
                    "backend.dbc.channel_remove.shared_object",
                    "path" => &path
                ),
            );
        }
        for p in &owned_hrhs {
            self.mark_path(p);
        }

        let mut owned_hths = BTreeSet::new();
        let mut shared_hths = Vec::new();
        for info in self
            .containers_by_def
            .get("CanIfHthCfg")
            .into_iter()
            .flatten()
        {
            let ctrl_match = first_ref(info.node, "/CanIfHthCanCtrlIdRef")
                .is_some_and(|c| owned_canif_ctrls.contains(c));
            let sym_match =
                first_ref(info.node, "/CanIfHthIdSymRef").is_some_and(|h| owned_hohs.contains(h));
            if ctrl_match && sym_match {
                owned_hths.insert(info.path.clone());
            } else if ctrl_match || sym_match {
                shared_hths.push(info.path.clone());
            }
        }
        for path in shared_hths {
            self.add_unattributable(
                &path,
                crate::product_message!(
                    "backend.dbc.channel_remove.shared_object",
                    "path" => &path
                ),
            );
        }
        for p in &owned_hths {
            self.mark_path(p);
        }

        let owned_buffers: Vec<String> = self
            .containers_by_def
            .get("CanIfBufferCfg")
            .into_iter()
            .flatten()
            .filter(|i| {
                first_ref(i.node, "/CanIfBufferHthRef").is_some_and(|h| owned_hths.contains(h))
            })
            .map(|i| i.path.clone())
            .collect();
        for p in owned_buffers {
            self.mark_path(&p);
        }

        owned_canif_ctrls
    }

    fn collect_comm_and_mode_stack(&mut self, can_if_ctrls: &BTreeSet<String>) -> Option<String> {
        let mut matched_comm: BTreeSet<String> = BTreeSet::new();

        // 1. Match via CanSMManagerNetwork -> CanSMController/CanSMControllerId.
        for net in self
            .containers_by_def
            .get("CanSMManagerNetwork")
            .into_iter()
            .flatten()
        {
            let ctrl_refs: Vec<&str> = net
                .node
                .descendants()
                .filter(|n| {
                    n.has_tag_name("ECUC-CONTAINER-VALUE")
                        && definition_short(*n) == Some("CanSMController")
                })
                .filter_map(|c| first_ref(c, "/CanSMControllerId"))
                .collect();
            if ctrl_refs.iter().any(|c| can_if_ctrls.contains(*c))
                && let Some(comm) = first_ref(net.node, "/CanSMComMNetworkHandleRef")
            {
                matched_comm.insert(comm.to_owned());
            }
        }

        // 2. Match via BswM CDD callout -> CanIfConf_CanIfCtrlCfg_<short>.
        let ctrl_symbols: Vec<String> = can_if_ctrls
            .iter()
            .map(|path| {
                let short = path.rsplit('/').next().unwrap_or(path);
                format!("CanIfConf_CanIfCtrlCfg_{short}")
            })
            .collect();
        let all_comm_channels = self
            .containers_by_def
            .get("ComMChannel")
            .map(|v| v.as_slice())
            .unwrap_or(&[]);

        if matched_comm.is_empty() && !ctrl_symbols.is_empty() {
            let port_to_comm: BTreeMap<&str, &str> = self
                .containers_by_def
                .get("BswMModeRequestPort")
                .into_iter()
                .flatten()
                .filter_map(|p| {
                    p.node
                        .descendants()
                        .find(|n| definition_short(*n) == Some("BswMComMIndication"))
                        .and_then(|ind| first_ref(ind, "/BswMComMChannelRef"))
                        .map(|c| (p.path.as_str(), c))
                })
                .collect();
            let cond_to_comm: BTreeMap<&str, &str> = self
                .containers_by_def
                .get("BswMModeCondition")
                .into_iter()
                .flatten()
                .filter_map(|c| {
                    first_ref(c.node, "/BswMConditionMode")
                        .and_then(|p| port_to_comm.get(p).copied())
                        .map(|comm| (c.path.as_str(), comm))
                })
                .collect();
            let expr_to_comm: BTreeMap<&str, &str> = self
                .containers_by_def
                .get("BswMLogicalExpression")
                .into_iter()
                .flatten()
                .filter_map(|e| {
                    let comms: BTreeSet<&str> = all_refs(e.node, "/BswMArgumentRef")
                        .into_iter()
                        .filter_map(|arg| cond_to_comm.get(arg).copied())
                        .collect();
                    (comms.len() == 1)
                        .then(|| (e.path.as_str(), *comms.iter().next().unwrap_or(&"")))
                })
                .collect();
            let action_callout: BTreeMap<&str, &str> = self
                .containers_by_def
                .get("BswMAction")
                .into_iter()
                .flatten()
                .filter_map(|a| {
                    a.node
                        .descendants()
                        .find(|n| definition_short(*n) == Some("BswMUserCallout"))
                        .and_then(|c| first_param(c, "/BswMUserCalloutFunction"))
                        .map(|fn_call| (a.path.as_str(), fn_call))
                })
                .collect();
            let list_callouts: BTreeMap<&str, Vec<&str>> = self
                .containers_by_def
                .get("BswMActionList")
                .into_iter()
                .flatten()
                .map(|l| {
                    let calls = l
                        .node
                        .descendants()
                        .filter(|n| definition_short(*n) == Some("BswMActionListItem"))
                        .filter_map(|item| first_ref(item, "/BswMActionListItemRef"))
                        .filter_map(|a| action_callout.get(a).copied())
                        .collect();
                    (l.path.as_str(), calls)
                })
                .collect();

            for rule in self.containers_by_def.get("BswMRule").into_iter().flatten() {
                let Some(expr) = first_ref(rule.node, "/BswMRuleExpressionRef") else {
                    continue;
                };
                let Some(&comm) = expr_to_comm.get(expr) else {
                    continue;
                };
                let Some(list) = first_ref(rule.node, "/BswMRuleTrueActionList") else {
                    continue;
                };
                let matches = list_callouts.get(list).is_some_and(|calls| {
                    calls.iter().any(|call| {
                        ctrl_symbols.iter().any(|sym| {
                            call.contains(&format!("{sym},")) || call.contains(&format!("{sym})"))
                        })
                    })
                });
                if matches {
                    matched_comm.insert(comm.to_owned());
                }
            }
        }

        // 3. Fallback: single-channel project with exactly 1 ComMChannel.
        if matched_comm.is_empty() && self.model.clusters.len() == 1 && all_comm_channels.len() == 1
        {
            matched_comm.insert(all_comm_channels[0].path.clone());
        }

        let comm_path = match matched_comm.len() {
            0 => {
                if !all_comm_channels.is_empty() && !can_if_ctrls.is_empty() {
                    self.add_unattributable(
                        &self.target().path,
                        crate::product_message!(
                            "backend.dbc.channel_remove.unattributable_comm",
                            "channel" => &self.target().channel_name
                        ),
                    );
                }
                return None;
            }
            1 => matched_comm.into_iter().next().unwrap_or_default(),
            _ => {
                self.add_unattributable(
                    &self.target().path,
                    crate::product_message!(
                        "backend.dbc.channel_remove.unattributable_comm",
                        "channel" => &self.target().channel_name
                    ),
                );
                return None;
            }
        };

        self.mark_path(&comm_path);

        // CanSMManagerNetwork bound to this ComMChannel & CanIfCtrlCfg.
        let owned_cansm_nets: Vec<String> = self
            .containers_by_def
            .get("CanSMManagerNetwork")
            .into_iter()
            .flatten()
            .filter_map(|net| {
                let comm_ref = first_ref(net.node, "/CanSMComMNetworkHandleRef");
                let ctrl_refs: Vec<&str> = net
                    .node
                    .descendants()
                    .filter(|n| {
                        n.has_tag_name("ECUC-CONTAINER-VALUE")
                            && definition_short(*n) == Some("CanSMController")
                    })
                    .filter_map(|c| first_ref(c, "/CanSMControllerId"))
                    .collect();
                let all_ctrls_owned =
                    !ctrl_refs.is_empty() && ctrl_refs.iter().all(|c| can_if_ctrls.contains(*c));
                (comm_ref == Some(comm_path.as_str()) && all_ctrls_owned).then(|| net.path.clone())
            })
            .collect();
        for net in owned_cansm_nets {
            self.mark_path(&net);
        }

        // BswM graph closure exclusively owned by this ComMChannel.
        self.collect_bswm_closure(&comm_path);

        // ComM_MainFunction_<comm_short> in bsw.arxml and RteBswEventToTaskMapping in ecuc.arxml.
        let comm_short = comm_path.rsplit('/').next().unwrap_or("");
        if !comm_short.is_empty() {
            self.collect_comm_main_function_schedule(comm_short);
        }

        Some(comm_path)
    }

    fn collect_bswm_closure(&mut self, comm_path: &str) {
        let removed_ports: BTreeSet<String> = self
            .containers_by_def
            .get("BswMModeRequestPort")
            .into_iter()
            .flatten()
            .filter(|port| {
                port.node.descendants().any(|n| {
                    (definition_short(n) == Some("BswMComMIndication")
                        && first_ref(n, "/BswMComMChannelRef") == Some(comm_path))
                        || (definition_short(n) == Some("BswMCanSMIndication")
                            && first_ref(n, "/BswMCanSMChannelRef") == Some(comm_path))
                })
            })
            .map(|p| p.path.clone())
            .collect();

        let removed_conditions: BTreeSet<String> = self
            .containers_by_def
            .get("BswMModeCondition")
            .into_iter()
            .flatten()
            .filter(|c| {
                first_ref(c.node, "/BswMConditionMode").is_some_and(|p| removed_ports.contains(p))
            })
            .map(|c| c.path.clone())
            .collect();

        let removed_exprs: BTreeSet<String> = self
            .containers_by_def
            .get("BswMLogicalExpression")
            .into_iter()
            .flatten()
            .filter(|e| {
                let args = all_refs(e.node, "/BswMArgumentRef");
                !args.is_empty() && args.iter().all(|a| removed_conditions.contains(*a))
            })
            .map(|e| e.path.clone())
            .collect();

        let removed_rules: BTreeSet<String> = self
            .containers_by_def
            .get("BswMRule")
            .into_iter()
            .flatten()
            .filter(|r| {
                first_ref(r.node, "/BswMRuleExpressionRef")
                    .is_some_and(|e| removed_exprs.contains(e))
            })
            .map(|r| r.path.clone())
            .collect();

        let mut candidate_lists = BTreeSet::new();
        let mut surviving_list_refs = BTreeSet::new();
        for rule in self.containers_by_def.get("BswMRule").into_iter().flatten() {
            let target_set = if removed_rules.contains(&rule.path) {
                &mut candidate_lists
            } else {
                &mut surviving_list_refs
            };
            for suffix in ["/BswMRuleTrueActionList", "/BswMRuleFalseActionList"] {
                if let Some(list) = first_ref(rule.node, suffix) {
                    target_set.insert(list.to_owned());
                }
            }
        }
        let removed_lists: BTreeSet<String> = candidate_lists
            .difference(&surviving_list_refs)
            .cloned()
            .collect();

        let mut candidate_actions = BTreeSet::new();
        let mut surviving_action_refs = BTreeSet::new();
        for list in self
            .containers_by_def
            .get("BswMActionList")
            .into_iter()
            .flatten()
        {
            let target_set = if removed_lists.contains(&list.path) {
                &mut candidate_actions
            } else {
                &mut surviving_action_refs
            };
            for item in list
                .node
                .descendants()
                .filter(|n| definition_short(*n) == Some("BswMActionListItem"))
            {
                if let Some(action) = first_ref(item, "/BswMActionListItemRef") {
                    target_set.insert(action.to_owned());
                }
            }
        }
        let removed_actions: BTreeSet<String> = candidate_actions
            .difference(&surviving_action_refs)
            .cloned()
            .collect();

        for path in removed_ports
            .into_iter()
            .chain(removed_conditions)
            .chain(removed_exprs)
            .chain(removed_rules)
            .chain(removed_lists)
            .chain(removed_actions)
        {
            self.mark_path(&path);
        }
    }

    fn collect_comm_main_function_schedule(&mut self, comm_short: &str) {
        let symbol = format!("ComM_MainFunction_{comm_short}");
        let docs = self.docs;
        let mut entry_paths = Vec::new();
        for (file_idx, doc) in docs.iter().enumerate() {
            for node in doc.descendants().filter(|n| {
                n.has_tag_name("BSW-MODULE-ENTRY") && child_text(*n, "SHORT-NAME") == Some(&symbol)
            }) {
                entry_paths.push(named_path(node));
                self.mark_node(file_idx, node);
            }
        }
        if entry_paths.is_empty() {
            return;
        }
        let mut entity_paths = Vec::new();
        for (file_idx, doc) in docs.iter().enumerate() {
            for node in doc.descendants().filter(|n| n.is_element()) {
                if node.has_tag_name("BSW-MODULE-ENTRY-REF-CONDITIONAL")
                    && child_text(node, "BSW-MODULE-ENTRY-REF")
                        .is_some_and(|r| entry_paths.iter().any(|e| e == r))
                {
                    self.mark_node(file_idx, node);
                } else if node.has_tag_name("BSW-SCHEDULABLE-ENTITY")
                    && child_text(node, "IMPLEMENTED-ENTRY-REF")
                        .is_some_and(|r| entry_paths.iter().any(|e| e == r))
                {
                    entity_paths.push(named_path(node));
                    self.mark_node(file_idx, node);
                }
            }
        }
        let mut event_paths = Vec::new();
        for (file_idx, doc) in docs.iter().enumerate() {
            for node in doc.descendants().filter(|n| {
                n.has_tag_name("BSW-TIMING-EVENT")
                    && child_text(*n, "STARTS-ON-EVENT-REF")
                        .is_some_and(|r| entity_paths.iter().any(|e| e == r))
            }) {
                event_paths.push(named_path(node));
                self.mark_node(file_idx, node);
            }
        }
        let mappings: Vec<String> = self
            .containers_by_def
            .get("RteBswEventToTaskMapping")
            .into_iter()
            .flatten()
            .filter(|m| {
                first_ref(m.node, "/RteBswEventRef")
                    .is_some_and(|r| event_paths.iter().any(|e| e == r))
            })
            .map(|m| m.path.clone())
            .collect();
        for path in mappings {
            self.mark_path(&path);
        }
    }

    fn collect_nm_stack(&mut self, comm_path: Option<&str>) -> BTreeSet<String> {
        let mut owned_nm_ecuc_pdus = BTreeSet::new();
        let Some(comm_path) = comm_path else {
            return owned_nm_ecuc_pdus;
        };

        let all_can_nm = self
            .containers_by_def
            .get("CanNmChannelConfig")
            .map(|v| v.as_slice())
            .unwrap_or(&[]);
        let total_can_nm = all_can_nm.len();
        let mut removed_can_nm = Vec::new();
        let mut surviving_nm_pdus = BTreeSet::new();
        for ch in all_can_nm {
            let is_target = first_ref(ch.node, "/CanNmComMNetworkHandleRef") == Some(comm_path);
            let pdus: Vec<String> = ch
                .node
                .descendants()
                .filter(|n| {
                    n.has_tag_name("ECUC-CONTAINER-VALUE")
                        && matches!(definition_short(*n), Some("CanNmRxPdu" | "CanNmTxPdu"))
                })
                .filter_map(|p| {
                    first_ref(p, "/CanNmRxPduRef").or_else(|| first_ref(p, "/CanNmTxPduRef"))
                })
                .map(str::to_owned)
                .collect();
            if is_target {
                removed_can_nm.push(ch.path.clone());
                owned_nm_ecuc_pdus.extend(pdus);
            } else {
                surviving_nm_pdus.extend(pdus);
            }
        }
        owned_nm_ecuc_pdus.retain(|p| !surviving_nm_pdus.contains(p));
        let all_nm = self
            .containers_by_def
            .get("NmChannelConfig")
            .map(|v| v.as_slice())
            .unwrap_or(&[]);
        let total_nm = all_nm.len();
        let removed_nm: Vec<String> = all_nm
            .iter()
            .filter(|ch| first_ref(ch.node, "/NmComMChannelRef") == Some(comm_path))
            .map(|ch| ch.path.clone())
            .collect();

        for p in &removed_can_nm {
            self.mark_path(p);
        }
        for p in &removed_nm {
            self.mark_path(p);
        }

        // Remove CanIf Rx/Tx PDU containers and EcuC Pdu containers for owned NM PDUs.
        for pdu_path in &owned_nm_ecuc_pdus {
            self.mark_path(pdu_path);
        }
        let nm_canif_pdus: Vec<String> = self
            .containers_by_def
            .get("CanIfRxPduCfg")
            .into_iter()
            .flatten()
            .chain(
                self.containers_by_def
                    .get("CanIfTxPduCfg")
                    .into_iter()
                    .flatten(),
            )
            .filter(|info| {
                first_ref(info.node, "/CanIfRxPduRef")
                    .or_else(|| first_ref(info.node, "/CanIfTxPduRef"))
                    .is_some_and(|r| owned_nm_ecuc_pdus.contains(r))
            })
            .map(|i| i.path.clone())
            .collect();
        for p in nm_canif_pdus {
            self.mark_path(&p);
        }

        // If removing this channel leaves 0 CanNmChannelConfig / 0 NmChannelConfig across the workspace,
        // remove the now-empty CanNm / Nm modules and AUTOSAR_CanNm BSW schedule (required by inspect_can_nm).
        if total_can_nm > 0 && removed_can_nm.len() == total_can_nm {
            self.remove_ecuc_module("CanNm");
            self.remove_ecuc_module("Nm");
            let cannm_rte: Vec<String> = self
                .containers_by_def
                .get("RteBswModuleInstance")
                .into_iter()
                .flatten()
                .filter(|m| {
                    first_ref(m.node, "/RteBswImplementationRef")
                        .is_some_and(|r| r.contains("/AUTOSAR_CanNm/"))
                })
                .map(|m| m.path.clone())
                .collect();
            for p in cannm_rte {
                self.mark_path(&p);
            }
            let cannm_pkgs: Vec<(usize, Range<usize>)> = self
                .docs
                .iter()
                .enumerate()
                .flat_map(|(file_idx, doc)| {
                    doc.descendants()
                        .filter(|n| {
                            n.has_tag_name("AR-PACKAGE")
                                && child_text(*n, "SHORT-NAME") == Some("AUTOSAR_CanNm")
                        })
                        .map(move |pkg| (file_idx, pkg.range()))
                })
                .collect();
            for (file_idx, range) in cannm_pkgs {
                if let Some(pkg) = self.lookups[file_idx].node_by_range(&range) {
                    self.mark_node(file_idx, pkg);
                }
            }
        } else if total_nm > 0 && removed_nm.len() == total_nm {
            self.remove_ecuc_module("Nm");
        }

        owned_nm_ecuc_pdus
    }

    fn remove_ecuc_module(&mut self, module_def_name: &str) {
        let docs = self.docs;
        let mut module_paths = Vec::new();
        for (file_idx, doc) in docs.iter().enumerate() {
            for node in doc.descendants().filter(|n| {
                n.has_tag_name("ECUC-MODULE-CONFIGURATION-VALUES")
                    && definition_short(*n) == Some(module_def_name)
            }) {
                module_paths.push(named_path(node));
                self.touched_modules.insert(module_def_name.to_owned());
                self.mark_node(file_idx, node);
            }
        }
        if module_paths.is_empty() {
            return;
        }
        for (file_idx, doc) in docs.iter().enumerate() {
            for cond in doc
                .descendants()
                .filter(|n| n.has_tag_name("ECUC-MODULE-CONFIGURATION-VALUES-REF-CONDITIONAL"))
            {
                if child_text(cond, "ECUC-MODULE-CONFIGURATION-VALUES-REF")
                    .is_some_and(|r| module_paths.iter().any(|m| m == r))
                {
                    self.mark_node(file_idx, cond);
                }
            }
        }
    }

    fn collect_frames_and_signals(&mut self, owned_nm_ecuc_pdus: &BTreeSet<String>) {
        let target_cluster_path = self.target().path.clone();
        // Collect frames/pdus/signals referenced by OTHER clusters so shared elements are never deleted.
        let mut other_frame_refs = BTreeSet::new();
        let mut other_pdu_refs = BTreeSet::new();
        let mut other_isig_refs = BTreeSet::new();
        let mut other_syssig_refs = BTreeSet::new();
        for (idx, cluster) in self.model.clusters.iter().enumerate() {
            if idx == self.cluster_idx {
                continue;
            }
            for frame in &cluster.frames {
                other_frame_refs.insert(frame.frame_path.clone());
                other_pdu_refs.insert(frame.pdu_path.clone());
                for sig in &frame.signals {
                    other_isig_refs.insert(sig.i_signal_path.clone());
                    if let Some(ss) = &sig.system_signal_path {
                        other_syssig_refs.insert(ss.clone());
                    }
                }
            }
            if let Some((_, cnode)) = self.node_at(&cluster.path) {
                for trig in cnode
                    .descendants()
                    .filter(|n| n.has_tag_name("CAN-FRAME-TRIGGERING"))
                {
                    if let Some(f) = child_text(trig, "FRAME-REF") {
                        other_frame_refs.insert(f.to_owned());
                    }
                }
            }
        }

        // Map EcuC Pdu -> trigger path for NM-PDU identification.
        let mut ecuc_pdu_by_trigger: BTreeMap<String, String> = BTreeMap::new();
        for info in self.containers_by_def.get("Pdu").into_iter().flatten() {
            if let Some(t) = first_ref(info.node, "/SysTPduToFrameTriggeringRef") {
                ecuc_pdu_by_trigger.insert(t.to_owned(), info.path.clone());
            }
            if let Some(t) = first_ref(info.node, "/SysTPduToPduTriggeringRef") {
                ecuc_pdu_by_trigger.insert(t.to_owned(), info.path.clone());
            }
        }

        // Inspect EVERY CAN-FRAME-TRIGGERING in the target cluster (catches NM-PDU, N-PDU, and unknown PDUs).
        let mut trigger_entries: Vec<(String, Option<String>, Option<String>)> = Vec::new();
        if let Some((_, cnode)) = self.node_at(&target_cluster_path) {
            for trig in cnode
                .descendants()
                .filter(|n| n.has_tag_name("CAN-FRAME-TRIGGERING"))
            {
                let t_path = named_path(trig);
                let frame_ref = child_text(trig, "FRAME-REF").map(str::to_owned);
                let pdu_trig = trig
                    .descendants()
                    .find(|n| n.has_tag_name("PDU-TRIGGERING-REF"))
                    .and_then(|n| n.text())
                    .map(|s| s.trim().to_owned());
                trigger_entries.push((t_path, frame_ref, pdu_trig));
            }
        }

        let indexed_frames_by_trigger: BTreeMap<&str, &ExistingFrame> = self
            .target()
            .frames
            .iter()
            .map(|f| (f.triggering_path.as_str(), f))
            .collect();

        for (t_path, frame_ref, pdu_trig_ref) in trigger_entries {
            if indexed_frames_by_trigger.contains_key(t_path.as_str()) {
                continue;
            }
            let Some(frame_path) = frame_ref else {
                self.add_unattributable(
                    &t_path,
                    crate::product_message!(
                        "backend.dbc.channel_remove.unattributable_frame",
                        "path" => &t_path
                    ),
                );
                continue;
            };
            let Some((f_file_idx, f_node)) = self.node_at(&frame_path) else {
                continue;
            };
            let pdu_ref_node = f_node.descendants().find(|n| n.has_tag_name("PDU-REF"));
            let pdu_dest = pdu_ref_node.and_then(|n| n.attribute("DEST"));
            let pdu_path = pdu_ref_node
                .and_then(|n| n.text())
                .map(|s| s.trim().to_owned());
            match pdu_dest {
                Some("N-PDU") => {
                    // Diagnostic transport frame: intentionally NOT removed so external CanTp/Dcm/EcuC refs block.
                }
                Some("NM-PDU") => {
                    let ecuc_pdu = ecuc_pdu_by_trigger.get(&t_path).or_else(|| {
                        pdu_trig_ref
                            .as_deref()
                            .and_then(|pt| ecuc_pdu_by_trigger.get(pt))
                    });
                    if ecuc_pdu.is_some_and(|p| owned_nm_ecuc_pdus.contains(p))
                        && !other_frame_refs.contains(&frame_path)
                    {
                        self.mark_node(f_file_idx, f_node);
                        if let Some(pp) = pdu_path
                            && !other_pdu_refs.contains(&pp)
                        {
                            self.mark_path(&pp);
                        }
                    } else {
                        self.add_unattributable(
                            &frame_path,
                            crate::product_message!(
                                "backend.dbc.channel_remove.unattributable_frame",
                                "path" => &frame_path
                            ),
                        );
                    }
                }
                _ => {
                    self.add_unattributable(
                        &frame_path,
                        crate::product_message!(
                            "backend.dbc.channel_remove.unattributable_frame",
                            "path" => &frame_path
                        ),
                    );
                }
            }
        }

        // Collect all non-target references to /Types/* so we only remove group types exclusive to this channel.
        let allow_echo_for_hand_authored =
            self.model.echo_swc_path.as_deref() == Some("/Application/EchoApplication");
        let frames = self.target().frames.clone();

        for frame in &frames {
            if !frame.has_dbc_provenance {
                let id_display = if frame.extended {
                    format!("0x{:08X}", frame.can_id)
                } else {
                    format!("0x{:03X}", frame.can_id)
                };
                self.findings.push(DbcFinding {
                    severity: DbcNoticeSeverity::Warning,
                    code: DbcFindingCode::HandAuthoredFrame,
                    channel: self.target().channel_name.clone(),
                    message_name: Some(frame.raw_frame_short_name.clone()),
                    signal_name: None,
                    message: crate::product_message!(
                        "backend.dbc.channel_remove.hand_authored_frame",
                        "frame" => &frame.raw_frame_short_name,
                        "id" => id_display
                    ),
                });
            }

            if other_frame_refs.contains(&frame.frame_path) {
                self.add_unattributable(
                    &frame.frame_path,
                    crate::product_message!(
                        "backend.dbc.channel_remove.shared_object",
                        "path" => &frame.frame_path
                    ),
                );
                continue;
            }
            if other_pdu_refs.contains(&frame.pdu_path) {
                self.add_unattributable(
                    &frame.pdu_path,
                    crate::product_message!(
                        "backend.dbc.channel_remove.shared_object",
                        "path" => &frame.pdu_path
                    ),
                );
                continue;
            }

            self.removed_frames = self.removed_frames.saturating_add(1);
            self.mark_path(&frame.frame_path);
            self.mark_path(&frame.pdu_path);
            if let Some(p) = &frame.ecuc_pdu_path {
                self.mark_path(p);
            }
            if let Some(p) = &frame.canif_pdu_path {
                self.mark_path(p);
            }
            if let Some(p) = &frame.com_ipdu_path {
                self.mark_path(p);
            }
            for p in &frame.pdur_standard_paths {
                self.mark_path(p);
            }

            for sig in &frame.signals {
                self.removed_signals = self.removed_signals.saturating_add(1);
                if !other_isig_refs.contains(&sig.i_signal_path) {
                    self.mark_path(&sig.i_signal_path);
                }
                if let Some(ss) = &sig.system_signal_path
                    && !other_syssig_refs.contains(ss)
                {
                    self.mark_path(ss);
                }
                if sig.com_signal_group_path.is_none()
                    && let Some(p) = &sig.com_signal_path
                {
                    self.mark_path(p);
                }
                if let Some(p) = &sig.com_user_signal_path {
                    self.mark_path(p);
                }
                let owns_echo_port = sig.has_dbc_provenance || allow_echo_for_hand_authored;
                if owns_echo_port {
                    if let Some(p) = &sig.swc_port_path {
                        self.mark_path(p);
                    }
                    if let Some(p) = &sig.var_access_path {
                        self.mark_path(p);
                    }
                    if let Some(sr_loc) = &sig.sr_mapping_loc
                        && let Some(node) =
                            self.lookups[sr_loc.file_idx].node_by_range(&sr_loc.range)
                    {
                        self.mark_node(sr_loc.file_idx, node);
                    }
                }
            }

            for group in &frame.signal_groups {
                self.removed_signal_groups = self.removed_signal_groups.saturating_add(1);
                for p in [
                    &group.i_signal_group_path,
                    &group.system_signal_group_path,
                    &group.com_signal_group_path,
                    &group.com_user_group_path,
                ]
                .into_iter()
                .flatten()
                {
                    self.mark_path(p);
                }
                let owns_echo_port = frame.has_dbc_provenance || allow_echo_for_hand_authored;
                if owns_echo_port {
                    if let Some(p) = &group.swc_port_path {
                        self.mark_path(p);
                    }
                    if let Some(p) = &group.var_access_path {
                        self.mark_path(p);
                    }
                    if let Some(sr_loc) = &group.sr_mapping_loc
                        && let Some(node) =
                            self.lookups[sr_loc.file_idx].node_by_range(&sr_loc.range)
                    {
                        self.mark_node(sr_loc.file_idx, node);
                    }
                }
            }
        }

        // Remove signal-group-specific types in types.arxml ONLY when no surviving element
        // outside the group's own type cluster (interface + app/impl record types) references them.
        let removed_ranges_snapshot = self.removed_ranges_by_file();
        for frame in &frames {
            for group in &frame.signal_groups {
                let group_type_paths: Vec<&str> = [
                    group.app_record_type_path.as_deref(),
                    group.impl_record_type_path.as_deref(),
                    group.interface_path.as_deref(),
                ]
                .into_iter()
                .flatten()
                .collect();
                let group_set: BTreeSet<String> =
                    group_type_paths.iter().map(|p| (*p).to_owned()).collect();
                let any_external_use = self.model.references.iter().any(|occ| {
                    !is_removed_occurrence(occ, &self.removed_paths, &removed_ranges_snapshot)
                        && occ.owner_tag != "DATA-TYPE-MAP"
                        && !is_path_within_set(&occ.owner_path, &group_set)
                        && (group_set.contains(&occ.target_path)
                            || occ
                                .target_path
                                .rsplit_once('/')
                                .is_some_and(|(parent, _)| group_set.contains(parent)))
                });
                if !any_external_use {
                    for p in group_type_paths {
                        self.mark_path(p);
                    }
                    if let Some(map_loc) = &group.data_type_map_loc
                        && let Some(node) =
                            self.lookups[map_loc.file_idx].node_by_range(&map_loc.range)
                    {
                        self.mark_node(map_loc.file_idx, node);
                    }
                }
            }
        }
    }

    fn collect_orphaned_comm_users(&mut self, comm_path: Option<&str>) {
        // At 0 remaining channels, keep ComMUser (e.g. HostUser) so ComMService stays valid and
        // subsequent apply_dbc_channel_addition can bind new channels to it.
        if self.model.clusters.len() <= 1 {
            return;
        }
        let Some(comm_path) = comm_path else {
            return;
        };
        let mut users_on_removed = BTreeSet::new();
        let mut users_on_surviving = BTreeSet::new();
        for ch in self
            .containers_by_def
            .get("ComMChannel")
            .into_iter()
            .flatten()
        {
            let target_set = if ch.path == comm_path {
                &mut users_on_removed
            } else {
                &mut users_on_surviving
            };
            for upc in ch
                .node
                .descendants()
                .filter(|n| definition_short(*n) == Some("ComMUserPerChannel"))
            {
                if let Some(u) = first_ref(upc, "/ComMUserChannel") {
                    target_set.insert(u.to_owned());
                }
            }
        }
        let orphaned: Vec<String> = users_on_removed
            .difference(&users_on_surviving)
            .cloned()
            .collect();
        if orphaned.is_empty() {
            return;
        }
        let removed_ranges = self.removed_ranges_by_file();
        for user_path in orphaned {
            let ext_refs: Vec<&ReferenceOccurrence> = self
                .model
                .references
                .iter()
                .filter(|occ| {
                    occ.target_path == user_path
                        && !is_removed_occurrence(occ, &self.removed_paths, &removed_ranges)
                })
                .collect();
            if ext_refs.is_empty() {
                self.mark_path(&user_path);
            } else {
                let user_short = user_path.rsplit('/').next().unwrap_or(&user_path);
                for occ in ext_refs {
                    self.reference_impacts.push(DbcReferenceImpact {
                        category: DbcReferenceCategory::SwcRte,
                        target_name: user_short.to_owned(),
                        target_path: user_path.clone(),
                        referencing_path: occ.owner_path.clone(),
                        referencing_file: occ.file_name.clone(),
                        blocking: true,
                        reason: crate::product_message!(
                            "backend.dbc.channel_remove.ref_comm_user",
                            "user" => user_short,
                            "referrer" => &occ.owner_path
                        ),
                    });
                }
            }
        }
    }

    fn check_opaque_and_unsupported(&mut self, workspace: &Workspace) {
        if self.removed_paths.is_empty() {
            return;
        }
        if workspace.opaque_values().iter().any(|v| {
            self.removed_paths
                .iter()
                .any(|path| crate::arxml::opaque_value_mentions_path(v, path))
        }) {
            self.findings.push(DbcFinding {
                severity: DbcNoticeSeverity::Error,
                code: DbcFindingCode::UnattributableChannelObject,
                channel: self.target().channel_name.clone(),
                message_name: None,
                signal_name: None,
                message: crate::product_message!(
                    "backend.arxml.changes.opaque_extension_reference_impact_unknown"
                ),
            });
        }
        if let Some(path) = workspace
            .validation_scopes()
            .iter()
            .flat_map(|scope| &scope.diagnostics)
            .find_map(|issue| {
                (issue.code == "NATIVE_UNSUPPORTED")
                    .then_some(issue.path.as_ref())
                    .flatten()
                    .filter(|p| self.removed_paths.contains(*p))
            })
        {
            self.findings.push(DbcFinding {
                severity: DbcNoticeSeverity::Error,
                code: DbcFindingCode::UnattributableChannelObject,
                channel: self.target().channel_name.clone(),
                message_name: Some(path.clone()),
                signal_name: None,
                message: crate::product_message!(
                    "backend.arxml.changes.unsupported_content_prevents_removal"
                ),
            });
        }
    }

    fn removed_ranges_by_file(&self) -> BTreeMap<usize, Vec<Range<usize>>> {
        let mut by_file: BTreeMap<usize, Vec<Range<usize>>> = BTreeMap::new();
        for (file_idx, range) in &self.removed_nodes {
            by_file.entry(*file_idx).or_default().push(range.clone());
        }
        by_file
    }

    fn scan_external_references(&mut self) {
        let removed_ranges = self.removed_ranges_by_file();
        let mut seen: BTreeSet<(String, String)> = self
            .reference_impacts
            .iter()
            .map(|i| (i.referencing_path.clone(), i.target_path.clone()))
            .collect();
        let mut impacted_diag_pdus: BTreeSet<String> = BTreeSet::new();

        for occ in &self.model.references {
            if !is_path_within_set(&occ.target_path, &self.removed_paths) {
                continue;
            }
            if is_removed_occurrence(occ, &self.removed_paths, &removed_ranges) {
                continue;
            }
            if !seen.insert((occ.owner_path.clone(), occ.target_path.clone())) {
                continue;
            }
            if self.diagnostic_pdu_paths.contains(&occ.owner_path) {
                impacted_diag_pdus.insert(occ.owner_path.clone());
            }
            let category = self.classify(occ);
            let target_name = occ
                .target_path
                .rsplit('/')
                .next()
                .unwrap_or(&occ.target_path)
                .to_owned();
            let reason = blocking_reason(category, &target_name, &occ.owner_path);
            self.reference_impacts.push(DbcReferenceImpact {
                category,
                target_name,
                target_path: occ.target_path.clone(),
                referencing_path: occ.owner_path.clone(),
                referencing_file: occ.file_name.clone(),
                blocking: true,
                reason,
            });
        }

        // Surface upstream CanTp N-PDU bindings for diagnostic PDUs tied to this channel's triggerings.
        if !impacted_diag_pdus.is_empty() {
            for occ in &self.model.references {
                if !impacted_diag_pdus.contains(&occ.target_path) {
                    continue;
                }
                if !occ.owner_path.contains("/CanTp")
                    && !occ
                        .owner_def_ref
                        .as_deref()
                        .is_some_and(|d| d.contains("/CanTp/"))
                {
                    continue;
                }
                if !seen.insert((occ.owner_path.clone(), occ.target_path.clone())) {
                    continue;
                }
                let target_name = occ
                    .target_path
                    .rsplit('/')
                    .next()
                    .unwrap_or(&occ.target_path)
                    .to_owned();
                self.reference_impacts.push(DbcReferenceImpact {
                    category: DbcReferenceCategory::Diagnostic,
                    target_name: target_name.clone(),
                    target_path: occ.target_path.clone(),
                    referencing_path: occ.owner_path.clone(),
                    referencing_file: occ.file_name.clone(),
                    blocking: true,
                    reason: blocking_reason(
                        DbcReferenceCategory::Diagnostic,
                        &target_name,
                        &occ.owner_path,
                    ),
                });
            }
        }
    }

    fn classify(&self, occ: &ReferenceOccurrence) -> DbcReferenceCategory {
        if self.diagnostic_pdu_paths.contains(&occ.owner_path)
            || self.diagnostic_canif_paths.contains(&occ.owner_path)
        {
            return DbcReferenceCategory::Diagnostic;
        }
        if self.gateway_pdu_paths.contains(&occ.owner_path)
            || self.gateway_canif_paths.contains(&occ.owner_path)
        {
            return DbcReferenceCategory::GatewayRoute;
        }
        let path = occ.owner_path.as_str();
        let def = occ.owner_def_ref.as_deref().unwrap_or("");
        if matches!(
            occ.sdg_gid.as_deref(),
            Some(
                "AutosarWorkbenchDtc"
                    | "AutosarWorkbenchDiagnostic"
                    | "AutosarWorkbenchHostRestoreDidV1"
            )
        ) || path.contains("/Dcm")
            || path.contains("/Dem")
            || path.contains("/CanTp")
            || path.contains("/FiM")
            || def.contains("/Dcm/")
            || def.contains("/Dem/")
            || def.contains("/CanTp/")
            || def.contains("/FiM/")
        {
            DbcReferenceCategory::Diagnostic
        } else if path.contains("/PduR") || def.contains("/PduR/") {
            DbcReferenceCategory::GatewayRoute
        } else if path.contains("/Os")
            || def.contains("/Os/")
            || def.contains("/RteEventToTaskMapping")
            || def.contains("/RteBswEventToTaskMapping")
        {
            DbcReferenceCategory::Scheduling
        } else if path.contains("/Application")
            || path.contains("/Services")
            || path.contains("/Rte")
            || def.contains("/Rte/")
            || matches!(
                occ.owner_tag.as_str(),
                "SENDER-RECEIVER-TO-SIGNAL-MAPPING"
                    | "SENDER-RECEIVER-TO-SIGNAL-GROUP-MAPPING"
                    | "ASSEMBLY-SW-CONNECTOR"
                    | "DELEGATION-SW-CONNECTOR"
                    | "VARIABLE-ACCESS"
                    | "DATA-RECEIVED-EVENT"
                    | "DATA-RECEIVE-ERROR-EVENT"
                    | "RUNNABLE-ENTITY"
                    | "APPLICATION-SW-COMPONENT-TYPE"
                    | "SERVICE-SW-COMPONENT-TYPE"
                    | "COMPOSITION-SW-COMPONENT-TYPE"
                    | "SWC-BSW-MAPPING"
            )
        {
            DbcReferenceCategory::SwcRte
        } else {
            DbcReferenceCategory::OtherReference
        }
    }
}

fn blocking_reason(
    category: DbcReferenceCategory,
    target_name: &str,
    owner_path: &str,
) -> crate::LocalizedText {
    match category {
        DbcReferenceCategory::Diagnostic => crate::product_message!(
            "backend.dbc.delta.ref_diagnostic_remove",
            "target" => target_name,
            "referrer" => owner_path
        ),
        DbcReferenceCategory::GatewayRoute => crate::product_message!(
            "backend.dbc.delta.ref_gateway_remove",
            "target" => target_name,
            "referrer" => owner_path
        ),
        DbcReferenceCategory::SwcRte => crate::product_message!(
            "backend.dbc.delta.ref_swc_remove",
            "target" => target_name,
            "referrer" => owner_path
        ),
        DbcReferenceCategory::Scheduling => crate::product_message!(
            "backend.dbc.delta.ref_scheduling",
            "target" => target_name,
            "referrer" => owner_path
        ),
        DbcReferenceCategory::OtherReference => crate::product_message!(
            "backend.dbc.delta.ref_other",
            "target" => target_name,
            "referrer" => owner_path
        ),
    }
}

fn is_path_within_set(path: &str, owned: &BTreeSet<String>) -> bool {
    if owned.contains(path) {
        return true;
    }
    owned.iter().any(|base| {
        path.len() > base.len()
            && path.starts_with(base.as_str())
            && path.as_bytes().get(base.len()) == Some(&b'/')
    })
}

fn is_removed_occurrence(
    occ: &ReferenceOccurrence,
    removed_paths: &BTreeSet<String>,
    removed_ranges: &BTreeMap<usize, Vec<Range<usize>>>,
) -> bool {
    if is_path_within_set(&occ.owner_path, removed_paths) {
        return true;
    }
    removed_ranges.get(&occ.file_idx).is_some_and(|ranges| {
        ranges
            .iter()
            .any(|r| r.start <= occ.ref_range.start && occ.ref_range.end <= r.end)
    })
}

pub(super) fn definition_short<'a>(node: Node<'a, '_>) -> Option<&'a str> {
    child_text(node, "DEFINITION-REF")?.rsplit('/').next()
}

pub(super) fn named_path(node: Node<'_, '_>) -> String {
    let mut names: Vec<&str> = node
        .ancestors()
        .filter_map(|n| child_text(n, "SHORT-NAME"))
        .collect();
    names.reverse();
    format!("/{}", names.join("/"))
}

fn ecuc_module_of_node(node: Node<'_, '_>) -> Option<String> {
    node.ancestors()
        .find(|n| n.has_tag_name("ECUC-MODULE-CONFIGURATION-VALUES"))
        .and_then(|m| definition_short(m).or_else(|| child_text(m, "SHORT-NAME")))
        .map(str::to_owned)
}

fn ecuc_ref_nodes<'a, 'doc>(container: Node<'a, 'doc>) -> impl Iterator<Item = Node<'a, 'doc>> {
    container
        .children()
        .find(|c| c.has_tag_name("REFERENCE-VALUES"))
        .into_iter()
        .flat_map(|rv| rv.children())
        .filter(|c| c.is_element() && c.has_tag_name("ECUC-REFERENCE-VALUE"))
}

fn first_ref<'a, 'doc>(container: Node<'a, 'doc>, suffix: &str) -> Option<&'a str> {
    ecuc_ref_nodes(container)
        .find(|r| child_text(*r, "DEFINITION-REF").is_some_and(|d| d.ends_with(suffix)))
        .and_then(|r| child_text(r, "VALUE-REF"))
}

fn all_refs<'a, 'doc>(container: Node<'a, 'doc>, suffix: &str) -> Vec<&'a str> {
    ecuc_ref_nodes(container)
        .filter(|r| child_text(*r, "DEFINITION-REF").is_some_and(|d| d.ends_with(suffix)))
        .filter_map(|r| child_text(r, "VALUE-REF"))
        .collect()
}

fn first_param<'a>(container: Node<'a, '_>, suffix: &str) -> Option<&'a str> {
    container
        .children()
        .find(|c| c.has_tag_name("PARAMETER-VALUES"))?
        .children()
        .filter(|c| c.is_element())
        .find(|p| child_text(*p, "DEFINITION-REF").is_some_and(|d| d.ends_with(suffix)))
        .and_then(|p| child_text(p, "VALUE"))
}
