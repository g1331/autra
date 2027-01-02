use super::*;

#[derive(Clone, Debug)]
pub(super) struct SingleEcuMappingContext {
    pub system_path: String,
    pub ecu_path: String,
    pub root_proto_path: String,
    pub root_composition_path: String,
    pub system_mapping_path: String,
    pub system_mapping_file: usize,
    pub unique_ecu_mapping: Option<(usize, String)>,
    pub rte_module_path: String,
    pub rte_module_file: usize,
    pub ecuc_partition: Option<(usize, String)>,
    pub os_module_path: Option<(usize, String)>,
}

#[derive(Clone, Debug)]
pub(super) struct InstanceMappingState {
    pub ecu_mapping_path: Option<(usize, String)>,
    pub rte_instance_path: Option<(usize, String)>,
    pub partition_mapped: bool,
}

#[derive(Clone, Debug)]
pub(super) enum TargetLockError {
    ReadOnlySource {
        file_path: String,
        reason: LocalizedText,
    },
    OpaqueOrUnsafe {
        object_path: String,
        reason: LocalizedText,
    },
}

impl TargetLockError {
    pub(super) fn into_localized(self) -> LocalizedText {
        match self {
            Self::ReadOnlySource { reason, .. } | Self::OpaqueOrUnsafe { reason, .. } => reason,
        }
    }

    pub(super) fn into_blocker(self) -> RxChainBlocker {
        match self {
            Self::ReadOnlySource { file_path, reason } => RxChainBlocker {
                code: "TARGET_FILE_READONLY".into(),
                object_path: file_path,
                reason,
            },
            Self::OpaqueOrUnsafe {
                object_path,
                reason,
            } => RxChainBlocker {
                code: "OPAQUE_REFERENCE_LOCKED".into(),
                object_path,
                reason,
            },
        }
    }
}

pub(super) fn check_target_writable(
    ws: &Workspace,
    file: usize,
    object_path: &str,
) -> std::result::Result<(), TargetLockError> {
    if let Err(reason) = ws.ensure_source_writable(file) {
        return Err(TargetLockError::ReadOnlySource {
            file_path: ws.files[file].path.display().to_string(),
            reason,
        });
    }
    if ws
        .opaque_values()
        .iter()
        .any(|s| crate::arxml::opaque_value_mentions_path(s, object_path))
    {
        return Err(TargetLockError::OpaqueOrUnsafe {
            object_path: object_path.to_owned(),
            reason: readonly(object_path),
        });
    }
    Ok(())
}

pub(super) fn resolve_single_ecu_context(
    index: &XmlIndex<'_>,
) -> std::result::Result<SingleEcuMappingContext, (String, LocalizedText)> {
    let systems = index.by_tag("SYSTEM");
    if systems.len() != 1 {
        return Err((
            "/".into(),
            crate::product_message!("backend.assembly.mapping.single_system_required"),
        ));
    }
    let (_, system_node) = systems[0];
    let system_path = path_of(system_node);
    if child_text(system_node, "CATEGORY").as_deref() != Some("ECU_EXTRACT") {
        return Err((
            system_path.clone(),
            crate::product_message!("backend.assembly.mapping.system_category_invalid", "path" => &system_path),
        ));
    }

    let ecus = index.by_tag("ECU-INSTANCE");
    if ecus.len() != 1 {
        return Err((
            system_path,
            crate::product_message!("backend.assembly.mapping.single_ecu_required"),
        ));
    }
    let ecu_path = path_of(ecus[0].1);

    let roots: Vec<_> = system_node
        .descendants()
        .filter(|n| n.has_tag_name("ROOT-SW-COMPOSITION-PROTOTYPE"))
        .collect();
    if roots.len() != 1 {
        return Err((
            system_path,
            crate::product_message!("backend.assembly.mapping.single_root_composition_required"),
        ));
    }
    let root_node = roots[0];
    let root_proto_path = path_of(root_node);
    let Some(root_composition_path) = child_text(root_node, "SOFTWARE-COMPOSITION-TREF") else {
        return Err((root_proto_path.clone(), invalid(&root_proto_path)));
    };
    if !index
        .get(&root_composition_path)
        .is_some_and(|(_, n)| n.has_tag_name(COMPOSITION))
    {
        return Err((
            root_composition_path.clone(),
            invalid(&root_composition_path),
        ));
    }

    let system_mappings: Vec<_> = index
        .by_tag("SYSTEM-MAPPING")
        .iter()
        .copied()
        .filter(|&(_, n)| n.ancestors().any(|a| a == system_node))
        .collect();
    if system_mappings.len() != 1 {
        return Err((
            system_path,
            crate::product_message!("backend.assembly.mapping.single_system_mapping_required"),
        ));
    }
    let (system_mapping_file, system_mapping_node) = system_mappings[0];
    let system_mapping_path = path_of(system_mapping_node);

    let ecu_mappings: Vec<_> = index
        .by_tag("SWC-TO-ECU-MAPPING")
        .iter()
        .copied()
        .filter(|&(_, n)| n.ancestors().any(|a| a == system_node))
        .collect();
    for &(_, mapping) in &ecu_mappings {
        if child_text(mapping, "ECU-INSTANCE-REF").as_deref() != Some(ecu_path.as_str()) {
            let p = path_of(mapping);
            return Err((
                p.clone(),
                crate::product_message!("backend.assembly.mapping.ecu_mapping_mismatch", "path" => &p),
            ));
        }
    }
    let unique_ecu_mapping = if ecu_mappings.len() == 1 {
        Some((ecu_mappings[0].0, path_of(ecu_mappings[0].1)))
    } else {
        None
    };

    let rte_modules: Vec<_> = index
        .by_tag("ECUC-MODULE-CONFIGURATION-VALUES")
        .iter()
        .copied()
        .filter(|&(_, n)| definition(n).as_deref() == Some("/AUTOSAR/EcucDefs/Rte"))
        .collect();
    if rte_modules.len() != 1 {
        return Err((
            "/AUTOSAR/EcucDefs/Rte".into(),
            crate::product_message!("backend.assembly.mapping.single_rte_module_required"),
        ));
    }
    let (rte_module_file, rte_module_node) = rte_modules[0];
    let rte_module_path = path_of(rte_module_node);

    let partitions = index.containers("EcucPartition");
    if partitions.len() > 1 {
        return Err((
            "/AUTOSAR/EcucDefs/EcuC/EcucPartitionCollection/EcucPartition".into(),
            crate::product_message!("backend.assembly.mapping.single_ecu_required"),
        ));
    }
    let ecuc_partition = partitions.first().map(|&(file, n)| (file, path_of(n)));

    let os_modules: Vec<_> = index
        .by_tag("ECUC-MODULE-CONFIGURATION-VALUES")
        .iter()
        .copied()
        .filter(|&(_, n)| definition(n).as_deref() == Some("/AUTOSAR/EcucDefs/Os"))
        .collect();
    if os_modules.len() > 1 {
        return Err((
            "/AUTOSAR/EcucDefs/Os".into(),
            crate::product_message!("backend.assembly.mapping.single_os_module_required"),
        ));
    }
    let os_module_path = os_modules.first().map(|&(file, n)| (file, path_of(n)));

    Ok(SingleEcuMappingContext {
        system_path,
        ecu_path,
        root_proto_path,
        root_composition_path,
        system_mapping_path,
        system_mapping_file,
        unique_ecu_mapping,
        rte_module_path,
        rte_module_file,
        ecuc_partition,
        os_module_path,
    })
}

pub(super) fn inspect_instance_mapping(
    index: &XmlIndex<'_>,
    ctx: &SingleEcuMappingContext,
    instance_path: &str,
) -> std::result::Result<InstanceMappingState, (String, LocalizedText)> {
    let (_, system_node) = index
        .get(&ctx.system_path)
        .ok_or_else(|| (ctx.system_path.clone(), invalid(&ctx.system_path)))?;
    let (_, rte_node) = index
        .get(&ctx.rte_module_path)
        .ok_or_else(|| (ctx.rte_module_path.clone(), invalid(&ctx.rte_module_path)))?;

    let mut matching_ecu_mappings = Vec::new();
    for &(file, mapping) in index.by_tag("SWC-TO-ECU-MAPPING") {
        if !mapping.ancestors().any(|a| a == system_node) {
            continue;
        }
        let matching_irefs: Vec<_> = mapping
            .descendants()
            .filter(|n| n.has_tag_name("COMPONENT-IREF"))
            .filter(|iref| {
                child_text(*iref, "TARGET-COMPONENT-REF").as_deref() == Some(instance_path)
            })
            .collect();
        if matching_irefs.is_empty() {
            continue;
        }
        if matching_irefs.len() > 1 {
            let p = path_of(mapping);
            return Err((
                p.clone(),
                crate::product_message!("backend.assembly.mapping.ambiguous_instance_mapping", "path" => &p),
            ));
        }
        let iref = matching_irefs[0];
        let ctx_comp = child_text(iref, "CONTEXT-COMPOSITION-REF");
        let nested_ctx = iref
            .children()
            .any(|c| c.has_tag_name("CONTEXT-COMPONENT-REF"));
        if ctx_comp.as_deref() != Some(ctx.root_proto_path.as_str())
            || nested_ctx
            || child_text(mapping, "ECU-INSTANCE-REF").as_deref() != Some(ctx.ecu_path.as_str())
        {
            let p = path_of(mapping);
            return Err((
                p.clone(),
                crate::product_message!("backend.assembly.mapping.ecu_mapping_mismatch", "path" => &p),
            ));
        }
        matching_ecu_mappings.push((file, path_of(mapping)));
    }
    if matching_ecu_mappings.len() > 1 {
        return Err((
            instance_path.to_owned(),
            crate::product_message!("backend.assembly.mapping.ambiguous_instance_mapping", "path" => instance_path),
        ));
    }

    let matching_rte: Vec<_> = index
        .containers("RteSwComponentInstance")
        .iter()
        .copied()
        .filter(|&(_, n)| ref_value(n, "RteSoftwareComponentInstanceRef") == Some(instance_path))
        .collect();
    if matching_rte.len() > 1 {
        return Err((
            instance_path.to_owned(),
            crate::product_message!("backend.assembly.mapping.ambiguous_instance_mapping", "path" => instance_path),
        ));
    }
    let rte_instance_path = if let Some(&(file, node)) = matching_rte.first() {
        if ref_values(node, "RteSoftwareComponentInstanceRef").len() != 1
            || !node.ancestors().any(|a| a == rte_node)
        {
            let p = path_of(node);
            return Err((
                p.clone(),
                crate::product_message!("backend.assembly.mapping.ambiguous_instance_mapping", "path" => &p),
            ));
        }
        Some((file, path_of(node)))
    } else {
        None
    };

    let partition_mapped = if let Some((_, part_path)) = &ctx.ecuc_partition {
        let (_, part_node) = index
            .get(part_path)
            .ok_or_else(|| (part_path.clone(), invalid(part_path)))?;
        let matches: Vec<_> = part_node
            .children()
            .filter(|g| g.has_tag_name("REFERENCE-VALUES"))
            .flat_map(|g| g.children())
            .filter(|c| {
                c.has_tag_name("ECUC-INSTANCE-REFERENCE-VALUE")
                    && def_tail(*c) == "EcucPartitionSoftwareComponentInstanceRef"
            })
            .filter(|c| {
                c.children()
                    .find(|v| v.has_tag_name("VALUE-IREF"))
                    .is_some_and(|iref| {
                        child_text(iref, "TARGET-REF").as_deref() == Some(instance_path)
                    })
            })
            .collect();
        if matches.len() > 1 {
            return Err((
                part_path.clone(),
                crate::product_message!("backend.assembly.mapping.ambiguous_instance_mapping", "path" => instance_path),
            ));
        }
        if let Some(m) = matches.first() {
            let valid_ctx = m
                .children()
                .find(|v| v.has_tag_name("VALUE-IREF"))
                .is_some_and(|iref| {
                    child_text(iref, "CONTEXT-ELEMENT-REF").as_deref()
                        == Some(ctx.root_proto_path.as_str())
                });
            if !valid_ctx {
                return Err((
                    part_path.clone(),
                    crate::product_message!("backend.assembly.mapping.ecu_mapping_mismatch", "path" => part_path),
                ));
            }
            true
        } else {
            false
        }
    } else {
        true
    };

    Ok(InstanceMappingState {
        ecu_mapping_path: matching_ecu_mappings.into_iter().next(),
        rte_instance_path,
        partition_mapped,
    })
}

pub(super) fn allocate_unique_child_name(
    index: &XmlIndex<'_>,
    parent_path: &str,
    preferred: &str,
    fallback_suffix: &str,
) -> String {
    let base = if valid_name(preferred) {
        preferred.to_owned()
    } else {
        format!("Item{fallback_suffix}")
    };
    let candidate = format!("{parent_path}/{base}");
    if index.get(&candidate).is_none() {
        return base;
    }
    let suffixed = format!("{base}{fallback_suffix}");
    if valid_name(&suffixed) && index.get(&format!("{parent_path}/{suffixed}")).is_none() {
        return suffixed;
    }
    for n in 2u32.. {
        let next = format!("{base}_{n}");
        if valid_name(&next) && index.get(&format!("{parent_path}/{next}")).is_none() {
            return next;
        }
    }
    unreachable!("unbounded counter always finds a free short name")
}

pub(super) fn component_iref_xml(root_proto_path: &str, instance_path: &str) -> String {
    format!(
        r#"<COMPONENT-IREF><CONTEXT-COMPOSITION-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">{root_proto_path}</CONTEXT-COMPOSITION-REF><TARGET-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">{instance_path}</TARGET-COMPONENT-REF></COMPONENT-IREF>"#
    )
}

pub(super) fn swc_to_ecu_mapping_xml(
    short_name: &str,
    root_proto_path: &str,
    instance_path: &str,
    ecu_path: &str,
) -> String {
    let iref = component_iref_xml(root_proto_path, instance_path);
    format!(
        r#"<SWC-TO-ECU-MAPPING><SHORT-NAME>{short_name}</SHORT-NAME><COMPONENT-IREFS>{iref}</COMPONENT-IREFS><ECU-INSTANCE-REF DEST="ECU-INSTANCE">{ecu_path}</ECU-INSTANCE-REF></SWC-TO-ECU-MAPPING>"#
    )
}

pub(super) fn rte_swc_instance_xml(
    short_name: &str,
    instance_path: &str,
    sub_containers_xml: Option<&str>,
) -> String {
    let subs = sub_containers_xml
        .filter(|s| !s.is_empty())
        .map(|s| format!("<SUB-CONTAINERS>{s}</SUB-CONTAINERS>"))
        .unwrap_or_default();
    format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{short_name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance</DEFINITION-REF><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteSoftwareComponentInstanceRef</DEFINITION-REF><VALUE-REF DEST="SW-COMPONENT-PROTOTYPE">{instance_path}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES>{subs}</ECUC-CONTAINER-VALUE>"#
    )
}

pub(super) fn ecuc_partition_instance_ref_xml(
    root_proto_path: &str,
    instance_path: &str,
) -> String {
    format!(
        r#"<ECUC-INSTANCE-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-INSTANCE-REFERENCE-DEF">/AUTOSAR/EcucDefs/EcuC/EcucPartitionCollection/EcucPartition/EcucPartitionSoftwareComponentInstanceRef</DEFINITION-REF><VALUE-IREF><CONTEXT-ELEMENT-REF DEST="ROOT-SW-COMPOSITION-PROTOTYPE">{root_proto_path}</CONTEXT-ELEMENT-REF><TARGET-REF DEST="SW-COMPONENT-PROTOTYPE">{instance_path}</TARGET-REF></VALUE-IREF></ECUC-INSTANCE-REFERENCE-VALUE>"#
    )
}
