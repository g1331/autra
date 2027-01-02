use super::super::*;
use super::blocker;
use super::signal::{
    ResolvedInterface, ResolvedRxSignal, ScalarTypeInfo, approx_eq, descendant_text,
    extract_compu_and_unit_from_nodes,
};

pub(super) fn find_data_type_map<'a>(
    index: &'a XmlIndex<'a>,
    behavior: Option<Node<'a, 'a>>,
    app_type_path: &str,
) -> Option<(usize, String, String)> {
    // 1. Prefer mapping sets already referenced by the target SWC behavior.
    if let Some(beh) = behavior {
        let mut found = Vec::new();
        for r in beh
            .descendants()
            .filter(|n| n.has_tag_name("DATA-TYPE-MAPPING-REF"))
            .filter_map(|n| n.text().map(str::trim))
        {
            if let Some((file, set_node)) = index.get(r) {
                for map in set_node
                    .descendants()
                    .filter(|n| n.has_tag_name("DATA-TYPE-MAP"))
                {
                    if child_text(map, "APPLICATION-DATA-TYPE-REF").as_deref()
                        == Some(app_type_path)
                        && let Some(impl_path) = child_text(map, "IMPLEMENTATION-DATA-TYPE-REF")
                    {
                        found.push((file, path_of(set_node), impl_path));
                    }
                }
            }
        }
        if found.len() == 1 {
            return found.into_iter().next();
        }
        if found.len() > 1 {
            return None;
        }
    }

    // 2. Fallback: look across all DATA-TYPE-MAPPING-SETs in the workspace.
    let mut matches = Vec::new();
    for &(file, set_node) in index.by_tag("DATA-TYPE-MAPPING-SET") {
        for map in set_node
            .descendants()
            .filter(|n| n.has_tag_name("DATA-TYPE-MAP"))
        {
            if child_text(map, "APPLICATION-DATA-TYPE-REF").as_deref() == Some(app_type_path)
                && let Some(impl_path) = child_text(map, "IMPLEMENTATION-DATA-TYPE-REF")
            {
                matches.push((file, path_of(set_node), impl_path));
            }
        }
    }
    if matches.is_empty() {
        return None;
    }
    if matches.len() == 1 {
        return matches.into_iter().next();
    }

    let app_pkg = parent(app_type_path);
    let unique_impls: BTreeSet<&str> = matches.iter().map(|(_, _, imp)| imp.as_str()).collect();
    if unique_impls.len() > 1 {
        let same_pkg: Vec<_> = matches
            .iter()
            .filter(|(_, set_path, _)| parent(set_path) == app_pkg)
            .cloned()
            .collect();
        if same_pkg.len() == 1 {
            return same_pkg.into_iter().next();
        }
        let template: Vec<_> = matches
            .iter()
            .filter(|(_, set_path, _)| set_path == "/Types/ApplicationTypes")
            .cloned()
            .collect();
        if template.len() == 1 {
            return template.into_iter().next();
        }
        return None;
    }

    // All matching sets agree on the same IMPLEMENTATION-DATA-TYPE: sort deterministically.
    matches.sort_by(|a, b| {
        let rank = |p: &str| -> u8 {
            if parent(p) == app_pkg {
                0
            } else if p == "/Types/ApplicationTypes" {
                1
            } else if p.starts_with("/Types/") {
                2
            } else {
                3
            }
        };
        (rank(&a.1), &a.1).cmp(&(rank(&b.1), &b.1))
    });
    matches.into_iter().next()
}

pub(super) fn check_interface_compatibility(
    index: &XmlIndex<'_>,
    signal: &ResolvedRxSignal,
    interface_path: &str,
    behavior: Option<Node<'_, '_>>,
    report_path: &str,
) -> std::result::Result<ResolvedInterface, RxChainBlocker> {
    let Some((interface_file, iface_node)) = index.get(interface_path) else {
        return Err(blocker(
            "PORT_QUEUED_UNSUPPORTED",
            report_path,
            crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => report_path),
        ));
    };
    if !iface_node.has_tag_name("SENDER-RECEIVER-INTERFACE")
        || iface_node
            .descendants()
            .any(|n| n.has_tag_name("INVALID-VALUE"))
    {
        return Err(blocker(
            "PORT_QUEUED_UNSUPPORTED",
            report_path,
            crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => report_path),
        ));
    }
    let elements: Vec<_> = iface_node
        .descendants()
        .filter(|n| n.has_tag_name("VARIABLE-DATA-PROTOTYPE"))
        .collect();
    if elements.len() != 1 {
        return Err(blocker(
            "PORT_QUEUED_UNSUPPORTED",
            report_path,
            crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => report_path),
        ));
    }
    let elem_node = elements[0];
    let data_element_path = path_of(elem_node);
    if descendant_text(elem_node, "SW-IMPL-POLICY").as_deref() == Some("QUEUED") {
        return Err(blocker(
            "PORT_QUEUED_UNSUPPORTED",
            report_path,
            crate::product_message!("backend.assembly.rx_chain.port_queued_unsupported", "path" => report_path),
        ));
    }
    let Some(app_type_path) = child_text(elem_node, "TYPE-TREF") else {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => "missing",
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    };
    let Some((_, app_type_node)) = index.get(&app_type_path) else {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => &app_type_path,
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    };
    if !app_type_node.has_tag_name("APPLICATION-PRIMITIVE-DATA-TYPE")
        || child_text(app_type_node, "CATEGORY").as_deref() != Some("VALUE")
        || app_type_node
            .descendants()
            .any(|n| n.has_tag_name("INVALID-VALUE"))
    {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => app_type_node.tag_name().name(),
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    }

    let Some((set_file, set_path, impl_type_path)) =
        find_data_type_map(index, behavior, &app_type_path)
    else {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => &app_type_path,
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    };
    let Some((_, impl_type_node)) = index.get(&impl_type_path) else {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => &impl_type_path,
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    };
    if child_text(impl_type_node, "CATEGORY").as_deref() != Some("VALUE")
        || child_text(impl_type_node, "TYPE-EMITTER").is_some_and(|emitter| emitter != "RTE")
        || impl_type_node
            .descendants()
            .any(|n| n.has_tag_name("INVALID-VALUE"))
    {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => &impl_type_path,
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    }
    let port_scalar = descendant_text(impl_type_node, "BASE-TYPE-REF")
        .and_then(|p| index.get(&p))
        .and_then(|(_, n)| ScalarTypeInfo::from_base_node(n));
    let Some(port_scalar) = port_scalar else {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => &impl_type_path,
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    };
    if port_scalar.native != signal.scalar_type.native
        || !port_scalar.accepts_width(signal.bit_length)
    {
        return Err(blocker(
            "PORT_DATA_TYPE_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_data_type_mismatch",
                "path" => report_path,
                "actual" => format!("{} ({}b)", port_scalar.native, port_scalar.bits),
                "expected" => format!("{} ({}b)", signal.scalar_type.native, signal.bit_length)
            ),
        ));
    }

    // Compare physical scaling (COMPU-METHOD) and UNIT contracts.
    let port_scaling =
        extract_compu_and_unit_from_nodes(index, &[elem_node, app_type_node, impl_type_node]);
    let sig_factor = signal.scaling.factor.unwrap_or(1.0);
    let sig_offset = signal.scaling.offset.unwrap_or(0.0);
    let port_factor = port_scaling.factor.unwrap_or(1.0);
    let port_offset = port_scaling.offset.unwrap_or(0.0);

    if port_scaling.non_linear || signal.scaling.non_linear {
        if port_scaling.compu_method_path != signal.scaling.compu_method_path {
            return Err(blocker(
                "PORT_SCALING_MISMATCH",
                report_path,
                crate::product_message!("backend.assembly.rx_chain.port_scaling_mismatch", "path" => report_path),
            ));
        }
    } else if port_scaling.explicit_compu
        || port_scaling.factor.is_some()
        || port_scaling.offset.is_some()
    {
        if !approx_eq(port_factor, sig_factor) || !approx_eq(port_offset, sig_offset) {
            return Err(blocker(
                "PORT_SCALING_MISMATCH",
                report_path,
                crate::product_message!("backend.assembly.rx_chain.port_scaling_mismatch", "path" => report_path),
            ));
        }
    } else if signal.scaling.explicit_compu
        && (!approx_eq(sig_factor, 1.0) || !approx_eq(sig_offset, 0.0))
    {
        return Err(blocker(
            "PORT_SCALING_MISMATCH",
            report_path,
            crate::product_message!("backend.assembly.rx_chain.port_scaling_mismatch", "path" => report_path),
        ));
    }

    if port_scaling.explicit_unit || port_scaling.unit.is_some() {
        if port_scaling.unit != signal.scaling.unit {
            return Err(blocker(
                "PORT_UNIT_MISMATCH",
                report_path,
                crate::product_message!(
                    "backend.assembly.rx_chain.port_unit_mismatch",
                    "path" => report_path,
                    "actual" => port_scaling.unit.as_deref().unwrap_or("none"),
                    "expected" => signal.scaling.unit.as_deref().unwrap_or("none")
                ),
            ));
        }
    } else if signal.scaling.explicit_unit && signal.scaling.unit.is_some() {
        return Err(blocker(
            "PORT_UNIT_MISMATCH",
            report_path,
            crate::product_message!(
                "backend.assembly.rx_chain.port_unit_mismatch",
                "path" => report_path,
                "actual" => "none",
                "expected" => signal.scaling.unit.as_deref().unwrap_or("none")
            ),
        ));
    }

    Ok(ResolvedInterface {
        interface_file,
        interface_path: interface_path.to_owned(),
        data_element_path,
        app_type_path,
        mapping_set_path: Some((set_file, set_path)),
    })
}

pub(super) fn find_compatible_interface(
    index: &XmlIndex<'_>,
    signal: &ResolvedRxSignal,
    behavior: Option<Node<'_, '_>>,
) -> Option<ResolvedInterface> {
    let mut candidates: Vec<(u8, String, ResolvedInterface)> = Vec::new();
    let template_preferred = format!("/Types/{}", signal.scalar_type.interface_name);
    for (path, &(_, node)) in &index.paths {
        if !node.has_tag_name("SENDER-RECEIVER-INTERFACE") {
            continue;
        }
        if let Ok(resolved) = check_interface_compatibility(index, signal, path, behavior, path) {
            let short = path.rsplit('/').next().unwrap_or("");
            let rank = if path == &template_preferred {
                0
            } else if short == signal.scalar_type.interface_name {
                1
            } else if path.starts_with("/Types/") {
                2
            } else {
                3
            };
            candidates.push((rank, path.clone(), resolved));
        }
    }
    candidates.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
    candidates.into_iter().next().map(|(_, _, iface)| iface)
}
