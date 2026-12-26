use super::project::{detect_cycles_with_extra, validate_com_signal_pair, validate_pdur_endpoints};
use super::*;
use crate::arxml::index::{XmlIndex, def_tail, param_value, ref_value, ref_values};

pub(super) struct PlannedEdit {
    pub path: String,
    pub patches: BTreeMap<usize, Vec<Patch>>,
    pub removed: BTreeSet<String>,
    pub references: Vec<String>,
    pub issues: Vec<GatewayValidationIssue>,
    pub validate_integration: bool,
}

fn push_removal(
    file_idx: usize,
    node: Node<'_, '_>,
    patches: &mut BTreeMap<usize, Vec<Patch>>,
    removed: &mut BTreeSet<String>,
) {
    let target_path = path_of(node);
    if !removed.insert(target_path) {
        return;
    }
    for desc in node.descendants() {
        if desc.is_element() && child_text(desc, "SHORT-NAME").is_some() {
            removed.insert(path_of(desc));
        }
    }
    crate::arxml::persistence::remove_container(node, patches.entry(file_idx).or_default());
}

fn collect_blockers(docs: &[Document<'_>], removed: &BTreeSet<String>) -> Vec<String> {
    if removed.is_empty() {
        return Vec::new();
    }
    let mut blockers = BTreeSet::new();
    for doc in docs {
        for node in doc.descendants().filter(|n| n.is_element()) {
            let tag = node.tag_name().name();
            if (tag.ends_with("REF") || crate::arxml::is_product_sd_reference(node))
                && let Some(target) = node.text().map(str::trim)
                && removed.contains(target)
            {
                let owner = path_of(node);
                if !removed.contains(&owner) {
                    blockers.insert(format!("{owner} → {target}"));
                }
            }
        }
    }
    blockers.into_iter().collect()
}

fn count_external_references(
    docs: &[Document<'_>],
    target_path: &str,
    ignored_owner: &str,
) -> usize {
    let mut count = 0usize;
    for doc in docs {
        for node in doc.descendants().filter(|n| n.is_element()) {
            let tag = node.tag_name().name();
            if (tag.ends_with("REF") || crate::arxml::is_product_sd_reference(node))
                && node.text().map(str::trim) == Some(target_path)
            {
                let owner = path_of(node);
                if owner != ignored_owner
                    && !owner.starts_with(&format!("{ignored_owner}/"))
                    && owner != target_path
                    && !owner.starts_with(&format!("{target_path}/"))
                {
                    count += 1;
                }
            }
        }
    }
    count
}

fn pdu_id_max(index: &XmlIndex<'_>) -> u16 {
    let max_u32 = index
        .containers("EcucPduCollection")
        .first()
        .and_then(|&(_, node)| param_value(node, "PduIdTypeEnum"))
        .map(|raw| match raw {
            "UINT8" => u32::from(u8::MAX),
            "UINT16" | "UINT32" => u32::from(u16::MAX),
            _ => u32::from(u16::MAX),
        })
        .unwrap_or(u32::from(u16::MAX));
    max_u32 as u16
}

fn next_free_handle(
    index: &XmlIndex<'_>,
    def_name: &str,
    param_name: &str,
    max_id: u16,
) -> Result<u16> {
    let mut used = BTreeSet::new();
    for &(_, node) in index.containers(def_name) {
        if let Some(val) = param_value(node, param_name)
            .and_then(crate::definitions::unsigned_integer)
            .and_then(|n| u16::try_from(n).ok())
        {
            used.insert(val);
        }
    }
    (0..=max_id)
        .find(|candidate| !used.contains(candidate))
        .ok_or_else(|| crate::product_message!("backend.gateway.handle_exhausted"))
}

fn xml_escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn render_com_gw_destination_xml(dest_short_name: &str, dest_signal_path: &str) -> String {
    let escaped_name = xml_escape(dest_short_name);
    let escaped_sig = xml_escape(dest_signal_path);
    format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{escaped_name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-CHOICE-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComGwMapping/ComGwDestination</DEFINITION-REF><SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>Signal</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComGwMapping/ComGwDestination/ComGwSignal</DEFINITION-REF><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-CHOICE-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComGwMapping/ComGwDestination/ComGwSignal/ComGwSignalRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{escaped_sig}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE></SUB-CONTAINERS></ECUC-CONTAINER-VALUE>"#
    )
}

pub(super) fn plan_change(
    _workspace: &Workspace,
    docs: &[Document<'_>],
    projection: &GatewayProjection,
    request: &GatewayChange,
) -> Result<PlannedEdit> {
    let index = XmlIndex::build(docs);
    let channels_by_id: BTreeMap<String, GatewayChannelSummary> = projection
        .channels
        .iter()
        .map(|c| (c.id.clone(), c.clone()))
        .collect();

    match request {
        GatewayChange::CreatePduR(req) => {
            if projection.channels.len() < 2 {
                return Err(crate::product_message!(
                    "backend.gateway.single_channel_only"
                ));
            }
            let &(routes_file, routes_node) = index
                .containers("PduRRoutingPaths")
                .first()
                .ok_or_else(|| {
                    crate::product_message!(
                        "backend.gateway.missing_container",
                        "container" => "PduRRoutingPaths"
                    )
                })?;
            let routes_path = path_of(routes_node);

            let name = req.name.trim();
            if !valid_name(name) {
                return Err(invalid("name"));
            }
            let route_path = format!("{routes_path}/{name}");
            let src_short = format!("{name}Source");
            let dst_short = format!("{name}Destination");
            let src_path = format!("{routes_path}/{src_short}");
            let dst_path = format!("{routes_path}/{dst_short}");
            for candidate in [&route_path, &src_path, &dst_path] {
                if index.get(candidate).is_some() {
                    return Err(crate::product_message!(
                        "backend.gateway.duplicate_name",
                        "path" => candidate.clone()
                    ));
                }
            }

            let data_provision = req
                .data_provision
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("PDUR_DIRECT");
            if data_provision != "PDUR_DIRECT" {
                return Err(invalid("dataProvision"));
            }

            let mut issues = Vec::new();
            let src_ep = projection
                .pdur_endpoints
                .iter()
                .find(|ep| ep.can_if_pdu_path == req.source_can_if_pdu);
            let dst_ep = projection
                .pdur_endpoints
                .iter()
                .find(|ep| ep.can_if_pdu_path == req.dest_can_if_pdu);

            if src_ep.is_none() {
                issues.push(GatewayValidationIssue {
                    code: "DANGLING_REFERENCE".into(),
                    severity: GatewayIssueSeverity::Error,
                    field: Some("sourceCanIfPdu".into()),
                    object_path: Some(req.source_can_if_pdu.clone()),
                    related_path: None,
                    message: crate::product_message!(
                        "backend.gateway.dangling_reference",
                        "path" => req.source_can_if_pdu.clone()
                    ),
                });
            }
            if dst_ep.is_none() {
                issues.push(GatewayValidationIssue {
                    code: "DANGLING_REFERENCE".into(),
                    severity: GatewayIssueSeverity::Error,
                    field: Some("destCanIfPdu".into()),
                    object_path: Some(req.dest_can_if_pdu.clone()),
                    related_path: None,
                    message: crate::product_message!(
                        "backend.gateway.dangling_reference",
                        "path" => req.dest_can_if_pdu.clone()
                    ),
                });
            }

            let mut patches: BTreeMap<usize, Vec<Patch>> = BTreeMap::new();
            if let (Some(src), Some(dst)) = (src_ep, dst_ep) {
                if let Some(existing) = projection.pdur_routes.iter().find(|r| {
                    r.source_endpoint
                        .as_ref()
                        .is_some_and(|e| e.can_if_pdu_path == src.can_if_pdu_path)
                        && r.dest_endpoint
                            .as_ref()
                            .is_some_and(|e| e.can_if_pdu_path == dst.can_if_pdu_path)
                }) {
                    issues.push(GatewayValidationIssue {
                        code: "DUPLICATE_MAPPING".into(),
                        severity: GatewayIssueSeverity::Error,
                        field: None,
                        object_path: Some(existing.path.clone()),
                        related_path: Some(existing.path.clone()),
                        message: crate::product_message!(
                            "backend.gateway.duplicate_route",
                            "existing" => existing.path.clone()
                        ),
                    });
                }

                validate_pdur_endpoints(src, dst, &channels_by_id, None, &mut issues);

                for cycle in detect_cycles_with_extra(
                    &projection.pdur_routes,
                    &projection.com_mappings,
                    Some((src, dst, &route_path)),
                    None,
                ) {
                    if cycle.route_paths.contains(&route_path) {
                        issues.push(GatewayValidationIssue {
                            code: "FORWARDING_LOOP".into(),
                            severity: cycle.severity,
                            field: Some("destCanIfPdu".into()),
                            object_path: Some(dst.can_if_pdu_path.clone()),
                            related_path: Some(src.can_if_pdu_path.clone()),
                            message: cycle.message,
                        });
                    }
                }

                let has_errors = issues
                    .iter()
                    .any(|i| i.severity == GatewayIssueSeverity::Error);
                if !has_errors {
                    let src_global = src
                        .global_pdu_path
                        .as_deref()
                        .ok_or_else(|| invalid("sourceGlobalPdu"))?;
                    let dst_global = dst
                        .global_pdu_path
                        .as_deref()
                        .ok_or_else(|| invalid("destGlobalPdu"))?;

                    let max_id = pdu_id_max(&index);
                    let src_handle =
                        next_free_handle(&index, "PduRSrcPdu", "PduRSourcePduHandleId", max_id)?;
                    let dst_handle =
                        next_free_handle(&index, "PduRDestPdu", "PduRDestPduHandleId", max_id)?;

                    let xml = format!(
                        concat!(
                            r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{src_short}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSourcePduHandleId</DEFINITION-REF><VALUE>{src_handle}</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSrcPduUpTxConf</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRSrcPdu/PduRSrcPduRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{src_global}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#,
                            r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{dst_short}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRDestPduHandleId</DEFINITION-REF><VALUE>{dst_handle}</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRTransmissionConfirmation</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRDestPduDataProvision</DEFINITION-REF><VALUE>{data_provision}</VALUE></ECUC-TEXTUAL-PARAM-VALUE></PARAMETER-VALUES><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRDestPdu/PduRDestPduRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{dst_global}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#,
                            r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath</DEFINITION-REF><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath/PduRSrcPduRRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{src_path}</VALUE-REF></ECUC-REFERENCE-VALUE><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/PduR/PduRRoutingPaths/PduRRoutingPath/PduRDestPduRRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{dst_path}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#
                        ),
                        src_short = xml_escape(&src_short),
                        dst_short = xml_escape(&dst_short),
                        name = xml_escape(name),
                        src_handle = src_handle,
                        dst_handle = dst_handle,
                        src_global = xml_escape(src_global),
                        dst_global = xml_escape(dst_global),
                        data_provision = xml_escape(data_provision),
                        src_path = xml_escape(&src_path),
                        dst_path = xml_escape(&dst_path),
                    );

                    super::super::changes::group_insert(
                        routes_node.document().input_text(),
                        routes_node.range(),
                        "SUB-CONTAINERS",
                        &xml,
                        patches.entry(routes_file).or_default(),
                    )?;
                }
            }

            Ok(PlannedEdit {
                path: route_path,
                patches,
                removed: BTreeSet::new(),
                references: Vec::new(),
                issues,
                validate_integration: true,
            })
        }

        GatewayChange::DeletePduR { path } => {
            let (file_idx, route_node) = index
                .get(path)
                .ok_or_else(|| crate::product_message!("backend.gateway.dangling_reference", "path" => path.clone()))?;
            if def_tail(route_node) != "PduRRoutingPath" {
                return Err(invalid(path));
            }
            if !projection.pdur_routes.iter().any(|r| &r.path == path) {
                return Err(crate::product_message!(
                    "backend.gateway.delete_local_forbidden",
                    "path" => path.clone()
                ));
            }

            let mut patches: BTreeMap<usize, Vec<Patch>> = BTreeMap::new();
            let mut removed: BTreeSet<String> = BTreeSet::new();

            push_removal(file_idx, route_node, &mut patches, &mut removed);

            // Clean up exclusive PduRSrcPdu and PduRDestPdu containers not referenced elsewhere
            if let Some(src_path) = ref_value(route_node, "PduRSrcPduRRef")
                && let Some((src_file, src_node)) = index.get(src_path)
                && def_tail(src_node) == "PduRSrcPdu"
                && count_external_references(docs, src_path, path) == 0
            {
                push_removal(src_file, src_node, &mut patches, &mut removed);
            }
            for dst_path in ref_values(route_node, "PduRDestPduRRef") {
                if let Some((dst_file, dst_node)) = index.get(dst_path)
                    && def_tail(dst_node) == "PduRDestPdu"
                    && count_external_references(docs, dst_path, path) == 0
                {
                    push_removal(dst_file, dst_node, &mut patches, &mut removed);
                }
            }

            let references = collect_blockers(docs, &removed);
            Ok(PlannedEdit {
                path: path.clone(),
                patches,
                removed,
                references,
                issues: Vec::new(),
                validate_integration: false,
            })
        }

        GatewayChange::CreateComGw(req) => {
            if projection.channels.len() < 2 {
                return Err(crate::product_message!(
                    "backend.gateway.single_channel_only"
                ));
            }
            let &(com_file, com_config) =
                index.containers("ComConfig").first().ok_or_else(|| {
                    crate::product_message!(
                        "backend.gateway.missing_container",
                        "container" => "ComConfig"
                    )
                })?;
            let com_path = path_of(com_config);
            let name = req.name.trim();
            if !valid_name(name) {
                return Err(invalid("name"));
            }
            if req.dest_signals.is_empty() {
                return Err(invalid("destSignals"));
            }
            let mapping_path = format!("{com_path}/{name}");
            if index.get(&mapping_path).is_some() {
                return Err(crate::product_message!(
                    "backend.gateway.duplicate_name",
                    "path" => mapping_path
                ));
            }

            let mut issues = Vec::new();
            let src_sig = projection
                .com_signals
                .iter()
                .find(|s| s.signal_path == req.source_signal);
            if src_sig.is_none() {
                issues.push(GatewayValidationIssue {
                    code: "DANGLING_REFERENCE".into(),
                    severity: GatewayIssueSeverity::Error,
                    field: Some("sourceSignal".into()),
                    object_path: Some(req.source_signal.clone()),
                    related_path: None,
                    message: crate::product_message!(
                        "backend.gateway.dangling_reference",
                        "path" => req.source_signal.clone()
                    ),
                });
            }

            let mut resolved_dests: Vec<&GatewaySignalEndpoint> = Vec::new();
            let mut seen_req_dests: BTreeSet<&str> = BTreeSet::new();
            for dest_path in &req.dest_signals {
                if !seen_req_dests.insert(dest_path.as_str()) {
                    issues.push(GatewayValidationIssue {
                        code: "DUPLICATE_MAPPING".into(),
                        severity: GatewayIssueSeverity::Error,
                        field: Some("destSignals".into()),
                        object_path: Some(dest_path.clone()),
                        related_path: None,
                        message: crate::product_message!(
                            "backend.gateway.duplicate_route",
                            "existing" => dest_path.clone()
                        ),
                    });
                    continue;
                }
                let Some(dst) = projection
                    .com_signals
                    .iter()
                    .find(|s| &s.signal_path == dest_path)
                else {
                    issues.push(GatewayValidationIssue {
                        code: "DANGLING_REFERENCE".into(),
                        severity: GatewayIssueSeverity::Error,
                        field: Some("destSignals".into()),
                        object_path: Some(dest_path.clone()),
                        related_path: None,
                        message: crate::product_message!(
                            "backend.gateway.dangling_reference",
                            "path" => dest_path.clone()
                        ),
                    });
                    continue;
                };
                if let Some(src) = src_sig {
                    if let Some(existing) = projection.com_mappings.iter().find(|m| {
                        m.source_signal_path.as_deref() == Some(src.signal_path.as_str())
                            && m.destinations
                                .iter()
                                .any(|d| d.signal_path.as_deref() == Some(dst.signal_path.as_str()))
                    }) {
                        issues.push(GatewayValidationIssue {
                            code: "DUPLICATE_MAPPING".into(),
                            severity: GatewayIssueSeverity::Error,
                            field: Some("destSignals".into()),
                            object_path: Some(dst.signal_path.clone()),
                            related_path: Some(existing.path.clone()),
                            message: crate::product_message!(
                                "backend.gateway.duplicate_route",
                                "existing" => existing.path.clone()
                            ),
                        });
                    }
                    validate_com_signal_pair(src, dst, &projection.pdur_routes, None, &mut issues);
                }
                resolved_dests.push(dst);
            }

            if let Some(src) = src_sig
                && !resolved_dests.is_empty()
            {
                for cycle in detect_cycles_with_extra(
                    &projection.pdur_routes,
                    &projection.com_mappings,
                    None,
                    Some((src, &resolved_dests, &mapping_path)),
                ) {
                    if cycle.route_paths.contains(&mapping_path) {
                        issues.push(GatewayValidationIssue {
                            code: "FORWARDING_LOOP".into(),
                            severity: cycle.severity,
                            field: Some("destSignals".into()),
                            object_path: Some(src.signal_path.clone()),
                            related_path: None,
                            message: cycle.message,
                        });
                    }
                }
            }

            let mut patches: BTreeMap<usize, Vec<Patch>> = BTreeMap::new();
            let has_errors = issues
                .iter()
                .any(|i| i.severity == GatewayIssueSeverity::Error);
            if !has_errors {
                let mut dests_xml = String::new();
                for (idx, dest_path) in req.dest_signals.iter().enumerate() {
                    let dname = if req.dest_signals.len() == 1 {
                        "Destination".to_owned()
                    } else {
                        format!("Destination{}", idx + 1)
                    };
                    dests_xml.push_str(&render_com_gw_destination_xml(&dname, dest_path));
                }
                let xml = format!(
                    r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComGwMapping</DEFINITION-REF><SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>Source</SHORT-NAME><DEFINITION-REF DEST="ECUC-CHOICE-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComGwMapping/ComGwSource</DEFINITION-REF><SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>Signal</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComGwMapping/ComGwSource/ComGwSignal</DEFINITION-REF><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-CHOICE-REFERENCE-DEF">/AUTOSAR/EcucDefs/Com/ComConfig/ComGwMapping/ComGwSource/ComGwSignal/ComGwSignalRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{src}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE></SUB-CONTAINERS></ECUC-CONTAINER-VALUE>{dests_xml}</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>"#,
                    name = xml_escape(name),
                    src = xml_escape(&req.source_signal),
                );
                super::super::changes::group_insert(
                    com_config.document().input_text(),
                    com_config.range(),
                    "SUB-CONTAINERS",
                    &xml,
                    patches.entry(com_file).or_default(),
                )?;
            }

            Ok(PlannedEdit {
                path: mapping_path,
                patches,
                removed: BTreeSet::new(),
                references: Vec::new(),
                issues,
                validate_integration: false,
            })
        }

        GatewayChange::AddComGwDestination(req) => {
            let (map_file, map_node) = index.get(&req.mapping_path).ok_or_else(|| {
                crate::product_message!(
                    "backend.gateway.dangling_reference",
                    "path" => req.mapping_path.clone()
                )
            })?;
            if def_tail(map_node) != "ComGwMapping" {
                return Err(invalid("mappingPath"));
            }
            let mapping = projection
                .com_mappings
                .iter()
                .find(|m| m.path == req.mapping_path)
                .ok_or_else(|| invalid("mappingPath"))?;
            let src = mapping
                .source_signal
                .as_ref()
                .ok_or_else(|| invalid("sourceSignal"))?;
            let mut issues = Vec::new();
            let dst = projection
                .com_signals
                .iter()
                .find(|s| s.signal_path == req.dest_signal);
            let mut patches: BTreeMap<usize, Vec<Patch>> = BTreeMap::new();
            let mut dest_short = "Destination".to_owned();
            if let Some(dst_sig) = dst {
                if mapping
                    .destinations
                    .iter()
                    .any(|d| d.signal_path.as_deref() == Some(dst_sig.signal_path.as_str()))
                {
                    issues.push(GatewayValidationIssue {
                        code: "DUPLICATE_MAPPING".into(),
                        severity: GatewayIssueSeverity::Error,
                        field: Some("destSignal".into()),
                        object_path: Some(dst_sig.signal_path.clone()),
                        related_path: Some(mapping.path.clone()),
                        message: crate::product_message!(
                            "backend.gateway.duplicate_route",
                            "existing" => mapping.path.clone()
                        ),
                    });
                }
                validate_com_signal_pair(src, dst_sig, &projection.pdur_routes, None, &mut issues);
                for cycle in detect_cycles_with_extra(
                    &projection.pdur_routes,
                    &projection.com_mappings,
                    None,
                    Some((src, &[dst_sig], &mapping.path)),
                ) {
                    if cycle.route_paths.contains(&mapping.path) {
                        issues.push(GatewayValidationIssue {
                            code: "FORWARDING_LOOP".into(),
                            severity: cycle.severity,
                            field: Some("destSignal".into()),
                            object_path: Some(dst_sig.signal_path.clone()),
                            related_path: Some(src.signal_path.clone()),
                            message: cycle.message,
                        });
                    }
                }
                if !issues
                    .iter()
                    .any(|i| i.severity == GatewayIssueSeverity::Error)
                {
                    let mut counter = mapping.destinations.len() + 1;
                    loop {
                        let candidate = format!("Destination{counter}");
                        let full = format!("{}/{candidate}", req.mapping_path);
                        if index.get(&full).is_none() {
                            dest_short = candidate;
                            break;
                        }
                        counter += 1;
                    }
                    let xml = render_com_gw_destination_xml(&dest_short, &req.dest_signal);
                    super::super::changes::group_insert(
                        map_node.document().input_text(),
                        map_node.range(),
                        "SUB-CONTAINERS",
                        &xml,
                        patches.entry(map_file).or_default(),
                    )?;
                }
            } else {
                issues.push(GatewayValidationIssue {
                    code: "DANGLING_REFERENCE".into(),
                    severity: GatewayIssueSeverity::Error,
                    field: Some("destSignal".into()),
                    object_path: Some(req.dest_signal.clone()),
                    related_path: None,
                    message: crate::product_message!(
                        "backend.gateway.dangling_reference",
                        "path" => req.dest_signal.clone()
                    ),
                });
            }

            Ok(PlannedEdit {
                path: format!("{}/{dest_short}", req.mapping_path),
                patches,
                removed: BTreeSet::new(),
                references: Vec::new(),
                issues,
                validate_integration: false,
            })
        }

        GatewayChange::DeleteComGw(req) => {
            let (map_file, map_node) = index.get(&req.mapping_path).ok_or_else(|| {
                crate::product_message!(
                    "backend.gateway.dangling_reference",
                    "path" => req.mapping_path.clone()
                )
            })?;
            if def_tail(map_node) != "ComGwMapping" {
                return Err(invalid("mappingPath"));
            }

            let dest_nodes: Vec<Node<'_, '_>> = map_node
                .descendants()
                .filter(|n| {
                    n.has_tag_name("ECUC-CONTAINER-VALUE") && def_tail(*n) == "ComGwDestination"
                })
                .collect();

            let mut patches: BTreeMap<usize, Vec<Patch>> = BTreeMap::new();
            let mut removed: BTreeSet<String> = BTreeSet::new();
            let deleted_path;

            if let Some(ref dest_path) = req.destination_path
                && dest_nodes.len() > 1
            {
                let (dest_file, dest_node) = index.get(dest_path).ok_or_else(|| {
                    crate::product_message!(
                        "backend.gateway.dangling_reference",
                        "path" => dest_path.clone()
                    )
                })?;
                if def_tail(dest_node) != "ComGwDestination"
                    || !dest_path.starts_with(&format!("{}/", req.mapping_path))
                {
                    return Err(invalid("destinationPath"));
                }
                push_removal(dest_file, dest_node, &mut patches, &mut removed);
                deleted_path = dest_path.clone();
            } else {
                push_removal(map_file, map_node, &mut patches, &mut removed);
                deleted_path = req.mapping_path.clone();
            }

            let references = collect_blockers(docs, &removed);
            Ok(PlannedEdit {
                path: deleted_path,
                patches,
                removed,
                references,
                issues: Vec::new(),
                validate_integration: false,
            })
        }
    }
}

#[test]
fn remove_all_siblings_preserves_wrapper_comment() {
    let mut xml = concat!(
        "<SUB-CONTAINERS xmlns='http://autosar.org/schema/r4.0'>",
        "<ECUC-CONTAINER-VALUE><SHORT-NAME>A</SHORT-NAME></ECUC-CONTAINER-VALUE>",
        "<!--keep-->",
        "<ECUC-CONTAINER-VALUE><SHORT-NAME>B</SHORT-NAME></ECUC-CONTAINER-VALUE>",
        "<ECUC-CONTAINER-VALUE><SHORT-NAME>C</SHORT-NAME></ECUC-CONTAINER-VALUE>",
        "</SUB-CONTAINERS>",
    )
    .to_owned();
    let doc = Document::parse(&xml).unwrap();
    let mut patches = BTreeMap::new();
    let mut removed = BTreeSet::new();
    for node in doc.root_element().children().filter(Node::is_element) {
        push_removal(0, node, &mut patches, &mut removed);
    }
    crate::arxml::persistence::apply_patches(&mut xml, patches.get_mut(&0).unwrap()).unwrap();
    assert_eq!(xml, "<!--keep-->");
}
