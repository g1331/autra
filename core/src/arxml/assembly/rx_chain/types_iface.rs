use super::super::*;
use super::interface_compat::{
    check_interface_compatibility, find_compatible_interface, find_data_type_map,
};
use super::signal::{
    ResolvedInterface, ResolvedRxSignal, ScalarTypeInfo, descendant_text,
    extract_compu_and_unit_from_nodes,
};
use super::staged::StagedFiles;
use super::{ChainPlanEnv, blocker, file_display, push_unique_item, select_target_package_file};

pub(super) struct InterfacePlanTarget<'a, 'doc> {
    pub behavior: Option<Node<'a, 'doc>>,
    pub explicit_interface: Option<&'a str>,
    pub target_swc_file: usize,
    pub target_swc_pkg: &'a str,
}

pub(super) struct StagedInsert {
    pub file: usize,
    pub owner: String,
    pub element: &'static str,
    pub xml: String,
}

pub(super) struct PlannedInterfaceSetup {
    pub interface_path: String,
    pub data_element_path: String,
    pub mapping_set_path: String,
    pub types_file: Option<usize>,
    pub types_pkg: Option<String>,
    pub create_base_type: Option<(String, String)>,
    pub create_impl_type: Option<(String, String)>,
    pub create_app_type: Option<(String, String)>,
    pub create_data_type_map: Option<StagedInsert>,
    pub create_interface: Option<(String, String)>,
}

fn is_app_type_mapping_set(node: Node<'_, '_>) -> bool {
    node.descendants().any(|n| n.has_tag_name("DATA-TYPE-MAPS"))
        || !node
            .descendants()
            .any(|n| n.has_tag_name("MODE-REQUEST-TYPE-MAPS"))
}

fn is_service_or_bsw_package(docs: &[Document<'_>], pkg: &str) -> bool {
    docs.iter().any(|doc| {
        doc.descendants()
            .filter(|n| n.has_tag_name("AR-PACKAGE") && path_of(*n) == pkg)
            .any(|pkg_node| {
                pkg_node
                    .children()
                    .filter(|c| c.has_tag_name("ELEMENTS"))
                    .flat_map(|e| e.children())
                    .any(|el| {
                        matches!(
                            el.tag_name().name(),
                            "SERVICE-SW-COMPONENT-TYPE"
                                | "BSW-MODULE-DESCRIPTION"
                                | "BSW-IMPLEMENTATION"
                                | "BSW-MODULE-ENTRY"
                        )
                    })
            })
    })
}

fn enclosing_package_path(node: Node<'_, '_>) -> Option<String> {
    node.ancestors()
        .skip(1)
        .find(|a| a.has_tag_name("AR-PACKAGE"))
        .map(path_of)
}

/// Resolve the writable `<AR-PACKAGE>` for newly created data types and S/R interfaces.
///
/// Priority:
/// 1. Existing writable package owning app `DATA-TYPE-MAPPING-SET`, non-service
///    `SENDER-RECEIVER-INTERFACE`, or `APPLICATION-PRIMITIVE-DATA-TYPE` (or, if none exist,
///    non-service `IMPLEMENTATION-DATA-TYPE`). When `/Types` is among the writable candidates it
///    is preferred for template consistency; otherwise a unique writable candidate is selected,
///    and multiple non-`/Types` writable candidates fail closed with `TARGET_PACKAGE_AMBIGUOUS`.
/// 2. If no dedicated writable type package exists, use writable `/Types` when present, otherwise
///    fall back to the target SWC's own writable `<AR-PACKAGE>`.
fn resolve_target_types_package(
    ws: &Workspace,
    docs: &[Document<'_>],
    index: &XmlIndex<'_>,
    target_swc_file: usize,
    target_swc_pkg: &str,
) -> std::result::Result<(usize, String), RxChainBlocker> {
    let mut primary = BTreeSet::new();
    for &(_, node) in index.by_tag("DATA-TYPE-MAPPING-SET") {
        if is_app_type_mapping_set(node)
            && let Some(pkg) = enclosing_package_path(node)
        {
            primary.insert(pkg);
        }
    }
    for &(_, node) in index.by_tag("SENDER-RECEIVER-INTERFACE") {
        if child_text(node, "IS-SERVICE").as_deref() != Some("true")
            && let Some(pkg) = enclosing_package_path(node)
        {
            primary.insert(pkg);
        }
    }
    for &(_, node) in index.by_tag("APPLICATION-PRIMITIVE-DATA-TYPE") {
        if let Some(pkg) = enclosing_package_path(node) {
            primary.insert(pkg);
        }
    }

    let candidates = if !primary.is_empty() {
        primary
    } else {
        let mut impl_pkgs = BTreeSet::new();
        for &(_, node) in index.by_tag("IMPLEMENTATION-DATA-TYPE") {
            if child_text(node, "TYPE-EMITTER").is_none_or(|emitter| emitter == "RTE")
                && let Some(pkg) = enclosing_package_path(node)
                && !is_service_or_bsw_package(docs, &pkg)
            {
                impl_pkgs.insert(pkg);
            }
        }
        impl_pkgs
    };

    let mut writable: Vec<(String, usize)> = Vec::new();
    let mut ambiguous_file_err: Option<RxChainBlocker> = None;
    let mut first_lock_err: Option<RxChainBlocker> = None;

    for pkg in &candidates {
        match select_target_package_file(ws, docs, pkg, None, false) {
            Ok(file) => writable.push((pkg.clone(), file)),
            Err(err) if err.code == "TARGET_FILE_AMBIGUOUS" => {
                if ambiguous_file_err.is_none() {
                    ambiguous_file_err = Some(err);
                }
            }
            Err(err) => {
                if first_lock_err.is_none() {
                    first_lock_err = Some(err);
                }
            }
        }
    }

    if let Some((pkg, file)) = writable.iter().find(|(p, _)| p == "/Types") {
        return Ok((*file, pkg.clone()));
    }
    if writable.len() == 1 {
        let (pkg, file) = writable.remove(0);
        return Ok((file, pkg));
    }
    if writable.len() > 1 {
        let paths = writable
            .iter()
            .map(|(p, _)| p.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        return Err(blocker(
            "TARGET_PACKAGE_AMBIGUOUS",
            paths.clone(),
            crate::product_message!(
                "backend.assembly.rx_chain.target_package_ambiguous",
                "paths" => paths
            ),
        ));
    }
    if let Some(err) = ambiguous_file_err {
        return Err(err);
    }

    // No dedicated writable type package existed: prefer writable `/Types` if present, else
    // fall back to the target SWC's own writable `<AR-PACKAGE>`.
    if let Ok(file) = select_target_package_file(ws, docs, "/Types", None, false) {
        return Ok((file, "/Types".to_owned()));
    }
    if !target_swc_pkg.is_empty()
        && mapping::check_target_writable(ws, target_swc_file, target_swc_pkg).is_ok()
    {
        return Ok((target_swc_file, target_swc_pkg.to_owned()));
    }
    if let Some(err) = first_lock_err {
        return Err(err);
    }
    select_target_package_file(ws, docs, target_swc_pkg, None, true)
        .map(|file| (file, target_swc_pkg.to_owned()))
}

fn find_existing_base_type(
    index: &XmlIndex<'_>,
    types_pkg: &str,
    info: ScalarTypeInfo,
) -> Option<(usize, String)> {
    let mut matches: Vec<(u8, String, usize)> = Vec::new();
    let preferred_in_pkg = format!("{types_pkg}/{}", info.base_name);
    let preferred_template = format!("/Types/{}", info.base_name);
    for &(file, node) in index.by_tag("SW-BASE-TYPE") {
        if ScalarTypeInfo::from_base_node(node) != Some(info) {
            continue;
        }
        let path = path_of(node);
        let rank = if path == preferred_in_pkg {
            0
        } else if parent(&path) == types_pkg {
            1
        } else if path == preferred_template {
            2
        } else if path.starts_with("/Types/") {
            3
        } else {
            4
        };
        matches.push((rank, path, file));
    }
    matches.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
    matches
        .into_iter()
        .next()
        .map(|(_, path, file)| (file, path))
}

fn find_existing_impl_type(
    index: &XmlIndex<'_>,
    types_pkg: &str,
    info: ScalarTypeInfo,
) -> Option<(usize, String)> {
    let mut matches: Vec<(u8, String, usize)> = Vec::new();
    let preferred_in_pkg = format!("{types_pkg}/{}", info.native);
    let preferred_template = format!("/Types/{}", info.native);
    for &(file, node) in index.by_tag("IMPLEMENTATION-DATA-TYPE") {
        if child_text(node, "CATEGORY").as_deref() != Some("VALUE")
            || child_text(node, "TYPE-EMITTER").is_some_and(|emitter| emitter != "RTE")
            || node.descendants().any(|n| n.has_tag_name("INVALID-VALUE"))
        {
            continue;
        }
        let base_ok = descendant_text(node, "BASE-TYPE-REF")
            .and_then(|p| index.get(&p))
            .and_then(|(_, base)| ScalarTypeInfo::from_base_node(base))
            == Some(info);
        if !base_ok {
            continue;
        }
        let path = path_of(node);
        let rank = if path == preferred_in_pkg {
            0
        } else if parent(&path) == types_pkg {
            1
        } else if path == preferred_template {
            2
        } else if path.starts_with("/Types/") {
            3
        } else {
            4
        };
        matches.push((rank, path, file));
    }
    matches.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
    matches
        .into_iter()
        .next()
        .map(|(_, path, file)| (file, path))
}

fn find_preferred_mapping_set<'a>(
    ws: &Workspace,
    index: &'a XmlIndex<'a>,
    behavior: Option<Node<'a, 'a>>,
    types_pkg: &str,
    effective_app_path: &str,
) -> Option<(usize, Node<'a, 'a>, bool)> {
    let maps_app = |set_node: Node<'_, '_>| -> bool {
        set_node
            .descendants()
            .filter(|n| n.has_tag_name("DATA-TYPE-MAP"))
            .any(|m| {
                child_text(m, "APPLICATION-DATA-TYPE-REF").as_deref() == Some(effective_app_path)
            })
    };

    let behavior_refs: BTreeSet<&str> = behavior
        .into_iter()
        .flat_map(|beh| beh.descendants())
        .filter(|n| n.has_tag_name("DATA-TYPE-MAPPING-REF"))
        .filter_map(|n| n.text().map(str::trim))
        .collect();

    let preferred_in_pkg = format!("{types_pkg}/ApplicationTypes");
    let mut candidates: Vec<(u8, String, usize, Node<'a, 'a>, bool)> = Vec::new();
    for &(file, set_node) in index.by_tag("DATA-TYPE-MAPPING-SET") {
        if !is_app_type_mapping_set(set_node) {
            continue;
        }
        let set_path = path_of(set_node);
        let already = maps_app(set_node);
        let writable = already || mapping::check_target_writable(ws, file, &set_path).is_ok();
        let in_beh = behavior_refs.contains(set_path.as_str());
        let rank = match (already, writable, in_beh) {
            (true, _, true) => 0,
            (true, _, false) => 1,
            (false, true, true) if parent(&set_path) == types_pkg => 2,
            (false, true, false) if set_path == preferred_in_pkg => 3,
            (false, true, false) if parent(&set_path) == types_pkg => 4,
            (false, true, true) => 5,
            (false, true, false) if set_path == "/Types/ApplicationTypes" => 6,
            (false, true, false) => 7,
            (false, false, _) => 8,
        };
        candidates.push((rank, set_path, file, set_node, already));
    }
    candidates.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
    candidates
        .into_iter()
        .find(|(rank, _, _, _, _)| *rank < 8)
        .map(|(_, _, file, node, already)| (file, node, already))
}

fn render_app_type_props_xml(signal: &ResolvedRxSignal) -> String {
    // AUTOSAR R24-11 SW-DATA-DEF-PROPS-CONTENT child sequence places COMPU-METHOD-REF before UNIT-REF.
    let mut conditional = String::new();
    if let Some(cm) = &signal.scaling.compu_method_path {
        conditional.push_str(&format!(
            r#"<COMPU-METHOD-REF DEST="COMPU-METHOD">{cm}</COMPU-METHOD-REF>"#
        ));
    }
    if let Some(unit_ref) = &signal.scaling.unit_ref_path {
        conditional.push_str(&format!(r#"<UNIT-REF DEST="UNIT">{unit_ref}</UNIT-REF>"#));
    }
    if conditional.is_empty() {
        String::new()
    } else {
        format!(
            "<SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL>{conditional}</SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS>"
        )
    }
}

pub(super) fn resolve_or_plan_interface(
    ws: &Workspace,
    env: &ChainPlanEnv<'_, '_>,
    target: InterfacePlanTarget<'_, '_>,
    preview: &mut RxSignalChainPreview,
) -> std::result::Result<PlannedInterfaceSetup, RxChainBlocker> {
    let docs = env.docs;
    let index = env.index;
    let signal = env.signal;
    let reused = &mut preview.reused;
    let created = &mut preview.created;

    if let Some(iface_path) = target.explicit_interface {
        let resolved =
            check_interface_compatibility(index, signal, iface_path, target.behavior, iface_path)?;
        let Some((set_file, set_path)) = resolved.mapping_set_path else {
            return Err(blocker(
                "PORT_DATA_TYPE_MISMATCH",
                iface_path,
                crate::product_message!(
                    "backend.assembly.rx_chain.port_data_type_mismatch",
                    "path" => iface_path,
                    "actual" => &resolved.app_type_path,
                    "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
                ),
            ));
        };
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::PortInterface,
                path: resolved.interface_path.clone(),
                file: Some(file_display(ws, resolved.interface_file)),
                detail: None,
            },
        );
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: resolved.app_type_path.clone(),
                file: index
                    .get(&resolved.app_type_path)
                    .map(|(f, _)| file_display(ws, f)),
                detail: None,
            },
        );
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataTypeMappingSet,
                path: set_path.clone(),
                file: Some(file_display(ws, set_file)),
                detail: None,
            },
        );
        return Ok(PlannedInterfaceSetup {
            interface_path: resolved.interface_path,
            data_element_path: resolved.data_element_path,
            mapping_set_path: set_path,
            types_file: None,
            types_pkg: None,
            create_base_type: None,
            create_impl_type: None,
            create_app_type: None,
            create_data_type_map: None,
            create_interface: None,
        });
    }

    if let Some(ResolvedInterface {
        interface_file,
        interface_path,
        data_element_path,
        app_type_path,
        mapping_set_path: Some((set_file, set_path)),
    }) = find_compatible_interface(index, signal, target.behavior)
    {
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::PortInterface,
                path: interface_path.clone(),
                file: Some(file_display(ws, interface_file)),
                detail: None,
            },
        );
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: app_type_path.clone(),
                file: index.get(&app_type_path).map(|(f, _)| file_display(ws, f)),
                detail: None,
            },
        );
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataTypeMappingSet,
                path: set_path.clone(),
                file: Some(file_display(ws, set_file)),
                detail: None,
            },
        );
        return Ok(PlannedInterfaceSetup {
            interface_path,
            data_element_path,
            mapping_set_path: set_path,
            types_file: None,
            types_pkg: None,
            create_base_type: None,
            create_impl_type: None,
            create_app_type: None,
            create_data_type_map: None,
            create_interface: None,
        });
    }

    // Create missing interface / data types inside the dynamically resolved writable package.
    let (types_file, types_pkg) = resolve_target_types_package(
        ws,
        docs,
        index,
        target.target_swc_file,
        target.target_swc_pkg,
    )?;
    let types_file_display = file_display(ws, types_file);
    let info = signal.scalar_type;

    let (impl_path, create_base_type, create_impl_type) = if let Some((
        impl_file,
        existing_impl_path,
    )) =
        find_existing_impl_type(index, &types_pkg, info)
    {
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: existing_impl_path.clone(),
                file: Some(file_display(ws, impl_file)),
                detail: None,
            },
        );
        (existing_impl_path, None, None)
    } else {
        let (base_path, create_base_type) = if let Some((base_file, existing_base_path)) =
            find_existing_base_type(index, &types_pkg, info)
        {
            push_unique_item(
                reused,
                RxChainPlanItem {
                    kind: RxChainItemKind::DataType,
                    path: existing_base_path.clone(),
                    file: Some(file_display(ws, base_file)),
                    detail: None,
                },
            );
            (existing_base_path, None)
        } else {
            let base_name =
                mapping::allocate_unique_child_name(index, &types_pkg, info.base_name, "_Base");
            let base_path = format!("{types_pkg}/{base_name}");
            push_unique_item(
                created,
                RxChainPlanItem {
                    kind: RxChainItemKind::DataType,
                    path: base_path.clone(),
                    file: Some(types_file_display.clone()),
                    detail: None,
                },
            );
            let xml = format!(
                r#"<SW-BASE-TYPE><SHORT-NAME>{base_name}</SHORT-NAME><CATEGORY>FIXED_LENGTH</CATEGORY><BASE-TYPE-SIZE>{}</BASE-TYPE-SIZE><BASE-TYPE-ENCODING>{}</BASE-TYPE-ENCODING><NATIVE-DECLARATION>{}</NATIVE-DECLARATION></SW-BASE-TYPE>"#,
                info.storage_bits(),
                info.encoding,
                info.native
            );
            (base_path.clone(), Some((base_path, xml)))
        };

        let impl_name =
            mapping::allocate_unique_child_name(index, &types_pkg, info.native, "_Impl");
        let impl_path = format!("{types_pkg}/{impl_name}");
        push_unique_item(
            created,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: impl_path.clone(),
                file: Some(types_file_display.clone()),
                detail: None,
            },
        );
        let impl_xml = format!(
            r#"<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>{impl_name}</SHORT-NAME><CATEGORY>VALUE</CATEGORY><SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><BASE-TYPE-REF DEST="SW-BASE-TYPE">{base_path}</BASE-TYPE-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS></IMPLEMENTATION-DATA-TYPE>"#
        );
        (
            impl_path.clone(),
            create_base_type,
            Some((impl_path, impl_xml)),
        )
    };

    let candidate_existing_app = format!("{types_pkg}/{}", info.app_name);
    let can_reuse_plain_app = signal.scaling.compu_method_path.is_none()
        && !signal.scaling.explicit_unit
        && signal.scaling.unit_ref_path.is_none()
        && index.get(&candidate_existing_app).is_some_and(|(_, node)| {
            if !node.has_tag_name("APPLICATION-PRIMITIVE-DATA-TYPE")
                || child_text(node, "CATEGORY").as_deref() != Some("VALUE")
                || node.descendants().any(|n| n.has_tag_name("INVALID-VALUE"))
            {
                return false;
            }
            let existing_scaling = extract_compu_and_unit_from_nodes(index, &[node]);
            if existing_scaling.explicit_compu
                || existing_scaling.explicit_unit
                || existing_scaling.unit.is_some()
                || existing_scaling.factor.is_some()
                || existing_scaling.offset.is_some()
            {
                return false;
            }
            find_data_type_map(index, target.behavior, &candidate_existing_app)
                .is_none_or(|(_, _, mapped_impl)| mapped_impl == impl_path)
        });

    let (effective_app_path, create_app_type) = if can_reuse_plain_app {
        let app_file = index.get(&candidate_existing_app).map(|(f, _)| f);
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: candidate_existing_app.clone(),
                file: app_file.map(|f| file_display(ws, f)),
                detail: None,
            },
        );
        (candidate_existing_app, None)
    } else {
        let app_name = mapping::allocate_unique_child_name(index, &types_pkg, info.app_name, "_Rx");
        let app_path = format!("{types_pkg}/{app_name}");
        push_unique_item(
            created,
            RxChainPlanItem {
                kind: RxChainItemKind::DataType,
                path: app_path.clone(),
                file: Some(types_file_display.clone()),
                detail: None,
            },
        );
        let props_xml = render_app_type_props_xml(signal);
        let app_xml = format!(
            r#"<APPLICATION-PRIMITIVE-DATA-TYPE><SHORT-NAME>{app_name}</SHORT-NAME><CATEGORY>VALUE</CATEGORY>{props_xml}</APPLICATION-PRIMITIVE-DATA-TYPE>"#
        );
        (app_path.clone(), Some((app_path, app_xml)))
    };

    let (mapping_set_path, create_data_type_map) = if let Some((
        set_file,
        set_node,
        already_mapped,
    )) =
        find_preferred_mapping_set(ws, index, target.behavior, &types_pkg, &effective_app_path)
    {
        let set_path = path_of(set_node);
        push_unique_item(
            reused,
            RxChainPlanItem {
                kind: RxChainItemKind::DataTypeMappingSet,
                path: set_path.clone(),
                file: Some(file_display(ws, set_file)),
                detail: None,
            },
        );
        if already_mapped {
            (set_path, None)
        } else {
            let map_xml = format!(
                r#"<DATA-TYPE-MAP><APPLICATION-DATA-TYPE-REF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">{effective_app_path}</APPLICATION-DATA-TYPE-REF><IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">{impl_path}</IMPLEMENTATION-DATA-TYPE-REF></DATA-TYPE-MAP>"#
            );
            (
                set_path.clone(),
                Some(StagedInsert {
                    file: set_file,
                    owner: set_path,
                    element: "DATA-TYPE-MAPS/DATA-TYPE-MAP",
                    xml: map_xml,
                }),
            )
        }
    } else {
        let set_name =
            mapping::allocate_unique_child_name(index, &types_pkg, "ApplicationTypes", "_Types");
        let set_path = format!("{types_pkg}/{set_name}");
        push_unique_item(
            created,
            RxChainPlanItem {
                kind: RxChainItemKind::DataTypeMappingSet,
                path: set_path.clone(),
                file: Some(types_file_display.clone()),
                detail: None,
            },
        );
        let set_xml = format!(
            r#"<DATA-TYPE-MAPPING-SET><SHORT-NAME>{set_name}</SHORT-NAME><DATA-TYPE-MAPS><DATA-TYPE-MAP><APPLICATION-DATA-TYPE-REF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">{effective_app_path}</APPLICATION-DATA-TYPE-REF><IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">{impl_path}</IMPLEMENTATION-DATA-TYPE-REF></DATA-TYPE-MAP></DATA-TYPE-MAPS></DATA-TYPE-MAPPING-SET>"#
        );
        (
            set_path,
            Some(StagedInsert {
                file: types_file,
                owner: types_pkg.clone(),
                element: "ELEMENTS/DATA-TYPE-MAPPING-SET",
                xml: set_xml,
            }),
        )
    };

    let iface_name =
        mapping::allocate_unique_child_name(index, &types_pkg, info.interface_name, "_Rx");
    let iface_path = format!("{types_pkg}/{iface_name}");
    let data_element_path = format!("{iface_path}/Value");
    push_unique_item(
        created,
        RxChainPlanItem {
            kind: RxChainItemKind::PortInterface,
            path: iface_path.clone(),
            file: Some(types_file_display),
            detail: None,
        },
    );
    let iface_xml = format!(
        r#"<SENDER-RECEIVER-INTERFACE><SHORT-NAME>{iface_name}</SHORT-NAME><IS-SERVICE>false</IS-SERVICE><DATA-ELEMENTS><VARIABLE-DATA-PROTOTYPE><SHORT-NAME>Value</SHORT-NAME><TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">{effective_app_path}</TYPE-TREF></VARIABLE-DATA-PROTOTYPE></DATA-ELEMENTS></SENDER-RECEIVER-INTERFACE>"#
    );

    Ok(PlannedInterfaceSetup {
        interface_path: iface_path.clone(),
        data_element_path,
        mapping_set_path,
        types_file: Some(types_file),
        types_pkg: Some(types_pkg),
        create_base_type,
        create_impl_type,
        create_app_type,
        create_data_type_map,
        create_interface: Some((iface_path, iface_xml)),
    })
}

pub(super) fn apply_interface_setup(
    staged: &mut StagedFiles<'_>,
    setup: &PlannedInterfaceSetup,
) -> Result<()> {
    let mut deferred_map: Option<&StagedInsert> = None;
    if let (Some(types_file), Some(types_pkg)) = (setup.types_file, setup.types_pkg.as_deref()) {
        let mut batch: Vec<(&str, &str)> = Vec::new();
        if let Some((_, xml)) = &setup.create_base_type {
            batch.push(("ELEMENTS/SW-BASE-TYPE", xml.as_str()));
        }
        if let Some((_, xml)) = &setup.create_impl_type {
            batch.push(("ELEMENTS/IMPLEMENTATION-DATA-TYPE", xml.as_str()));
        }
        if let Some((_, xml)) = &setup.create_app_type {
            batch.push(("ELEMENTS/APPLICATION-PRIMITIVE-DATA-TYPE", xml.as_str()));
        }
        if let Some(map_insert) = &setup.create_data_type_map {
            if map_insert.file == types_file && map_insert.owner == types_pkg {
                batch.push((map_insert.element, map_insert.xml.as_str()));
            } else {
                deferred_map = Some(map_insert);
            }
        }
        if let Some((_, xml)) = &setup.create_interface {
            batch.push(("ELEMENTS/SENDER-RECEIVER-INTERFACE", xml.as_str()));
        }
        staged.insert_batch_into_path(types_file, types_pkg, &batch)?;
    } else if let Some(map_insert) = &setup.create_data_type_map {
        deferred_map = Some(map_insert);
    }

    if let Some(map_insert) = deferred_map {
        staged.insert_into_path(
            map_insert.file,
            &map_insert.owner,
            map_insert.element,
            &map_insert.xml,
        )?;
    }
    Ok(())
}
