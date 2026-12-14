use super::{ChannelPatch, child, missing, named, named_path, parse};
use crate::dbc::diff_merge::DocLookup;
use crate::dbc::diff_merge::index::child_text;
use crate::dbc::diff_merge::patch::ensure_scalar_types_in_types_file;
use crate::dbc::import::{PlannedChannel, render_application, render_extract, render_types};
use crate::message::LocalizedText;
use roxmltree::Node;

pub(super) fn append(
    patch: &mut ChannelPatch<'_, '_>,
    channel: &PlannedChannel<'_>,
) -> Result<String, LocalizedText> {
    let xml = patch.xml;
    let package_path = &xml
        .model
        .extract_package_loc
        .as_ref()
        .ok_or_else(|| missing("Extract"))?
        .path;
    let package = xml.at(package_path).ok_or_else(|| missing(package_path))?;
    let elements = child(package, "ELEMENTS")?;
    let ecu = elements
        .children()
        .find(|node| {
            node.has_tag_name("ECU-INSTANCE")
                && child_text(*node, "SHORT-NAME") == Some(xml.model.ecu_name.as_str())
        })
        .ok_or_else(|| missing("ECU-INSTANCE"))?;
    let system = elements
        .children()
        .find(|node| {
            node.has_tag_name("SYSTEM") && child_text(*node, "CATEGORY") == Some("ECU_EXTRACT")
        })
        .ok_or_else(|| missing("ECU_EXTRACT"))?;
    patch.bind("/Extract", package);

    let channels = std::slice::from_ref(channel);
    let generated = render_extract(
        &xml.model.ecu_name,
        &xml.model.default_ecu_node,
        channels,
        0,
        0,
    );
    let doc = parse(&generated)?;
    let generated_ecu = named(&doc, &format!("/Extract/{}", xml.model.ecu_name))?;
    for tag in ["COMM-CONTROLLERS", "CONNECTORS"] {
        let body = patch.fragments(
            child(generated_ecu, tag)?
                .children()
                .filter(Node::is_element),
        )?;
        patch.append_child(ecu, tag, &body)?;
    }
    let added = child(named(&doc, "/Extract")?, "ELEMENTS")?
        .children()
        .filter(|node| match node.tag_name().name() {
            "CAN-CLUSTER"
            | "I-SIGNAL"
            | "SYSTEM-SIGNAL"
            | "I-SIGNAL-GROUP"
            | "SYSTEM-SIGNAL-GROUP"
            | "I-SIGNAL-I-PDU" => true,
            "CAN-FRAME" => child_text(*node, "SHORT-NAME")
                .is_some_and(|name| !matches!(name, "DiagRequestFrame" | "DiagResponseFrame")),
            _ => false,
        });
    let body = patch.fragments(added)?;
    patch.append(elements, &body)?;
    let generated_sys = named(&doc, "/Extract/ReferenceExtract")?;
    let fibex = child(generated_sys, "FIBEX-ELEMENTS")?
        .children()
        .filter(|node| {
            child_text(*node, "FIBEX-ELEMENT-REF")
                .is_some_and(|path| path == format!("/Extract/{}", channel.cluster_name))
        });
    let body = patch.fragments(fibex)?;
    patch.append_child(system, "FIBEX-ELEMENTS", &body)?;

    append_application(patch, system, generated_sys, channel)?;
    let needed = channel
        .frames
        .iter()
        .flat_map(|frame| &frame.signals)
        .map(|signal| signal.meta.native)
        .collect();
    let lookups: Vec<_> = xml.docs.iter().map(DocLookup::new).collect();
    ensure_scalar_types_in_types_file(xml.model, &lookups, &needed, &mut patch.patches);
    append_group_types(patch, channel)?;
    Ok(format!("{package_path}/{}", channel.cluster_name))
}

fn append_group_types(
    patch: &mut ChannelPatch<'_, '_>,
    channel: &PlannedChannel<'_>,
) -> Result<(), LocalizedText> {
    let has_groups = channel
        .frames
        .iter()
        .any(|frame| !frame.signal_groups.is_empty());
    if !has_groups {
        return Ok(());
    }
    let Some(types_pkg_loc) = patch.xml.model.types_package_loc.as_ref() else {
        return Ok(());
    };
    let Some(types_pkg) = patch.xml.at(&types_pkg_loc.path) else {
        return Ok(());
    };
    let generated = render_types(std::slice::from_ref(channel));
    let doc = parse(&generated)?;
    let generated_types = child(named(&doc, "/Types")?, "ELEMENTS")?;
    let group_type_names: std::collections::BTreeSet<&str> = channel
        .frames
        .iter()
        .flat_map(|f| &f.signal_groups)
        .flat_map(|g| {
            [
                g.app_record_name.as_str(),
                g.impl_record_name.as_str(),
                g.interface_name.as_str(),
            ]
        })
        .collect();
    let extra_elems = generated_types.children().filter(|node| {
        child_text(*node, "SHORT-NAME").is_some_and(|name| group_type_names.contains(name))
    });
    let body = patch.fragments(extra_elems)?;
    patch.append_child(types_pkg, "ELEMENTS", &body)?;

    if let Some(map_set_loc) = patch.xml.model.type_mapping_set_loc.as_ref()
        && let Some(map_set) = patch.xml.at(&map_set_loc.path)
        && let Ok(generated_map_set) = named(&doc, "/Types/ApplicationTypes")
        && let Ok(generated_maps) = child(generated_map_set, "DATA-TYPE-MAPS")
    {
        let extra_maps = generated_maps.children().filter(|node| {
            child_text(*node, "APPLICATION-DATA-TYPE-REF")
                .and_then(|path| path.rsplit('/').next())
                .is_some_and(|name| group_type_names.contains(name))
        });
        let map_body = patch.fragments(extra_maps)?;
        patch.append_child(map_set, "DATA-TYPE-MAPS", &map_body)?;
    }
    Ok(())
}

fn append_application(
    patch: &mut ChannelPatch<'_, '_>,
    system: Node<'_, '_>,
    generated_system: Node<'_, '_>,
    channel: &PlannedChannel<'_>,
) -> Result<(), LocalizedText> {
    let xml = patch.xml;
    let mut applications = xml
        .nodes()
        .filter(|node| node.has_tag_name("APPLICATION-SW-COMPONENT-TYPE"));
    let Some(swc) = applications
        .next()
        .filter(|_| applications.next().is_none())
    else {
        return Ok(());
    };
    let swc_path = named_path(swc);
    let mut instances = xml.nodes().filter(|node| {
        node.has_tag_name("SW-COMPONENT-PROTOTYPE")
            && child_text(*node, "TYPE-TREF") == Some(swc_path.as_str())
    });
    let Some(instance) = instances.next().filter(|_| instances.next().is_none()) else {
        return Ok(());
    };
    let mut timings = swc
        .descendants()
        .filter(|node| node.has_tag_name("TIMING-EVENT"));
    let Some(runnable) = timings
        .next()
        .filter(|_| timings.next().is_none())
        .and_then(|event| child_text(event, "START-ON-EVENT-REF"))
        .and_then(|path| xml.at(path))
    else {
        return Ok(());
    };
    let composition = child(system, "ROOT-SOFTWARE-COMPOSITIONS")?;
    let root = child(composition, "ROOT-SW-COMPOSITION-PROTOTYPE")?;
    patch.bind("/Application/EchoApplication", swc);
    patch.bind(
        "/Application/ReferenceComposition/EchoApplicationInstance",
        instance,
    );
    patch.bind("/Extract/ReferenceExtract/RootComposition", root);
    let generated = render_application(std::slice::from_ref(channel), xml.model.tx_period_ms);
    let doc = parse(&generated)?;
    let generated_swc = named(&doc, "/Application/EchoApplication")?;
    let ports = child(generated_swc, "PORTS")?.children().filter(|node| {
        child_text(*node, "SHORT-NAME").is_some_and(|name| name != "ApplicationValue")
    });
    let body = patch.fragments(ports)?;
    patch.append_child(swc, "PORTS", &body)?;

    let generated_runnable = named(&doc, "/Application/EchoApplication/Behavior/Periodic")?;
    for tag in ["DATA-RECEIVE-POINT-BY-ARGUMENTS", "DATA-SEND-POINTS"] {
        if let Some(accesses) = generated_runnable
            .children()
            .find(|node| node.has_tag_name(tag))
        {
            let body = patch.fragments(accesses.children().filter(Node::is_element))?;
            if let Some(target) = runnable.children().find(|node| node.has_tag_name(tag)) {
                patch.append(target, &body)?;
            } else {
                let symbol = child(runnable, "SYMBOL")?;
                patch
                    .edits(runnable)?
                    .insert_at(symbol.range().start, format!("<{tag}>\n{body}\n</{tag}>\n"));
            }
        }
    }
    let mapping = child(child(system, "MAPPINGS")?, "SYSTEM-MAPPING")?;
    let source = child(child(generated_system, "MAPPINGS")?, "SYSTEM-MAPPING")?;
    let body = patch.fragments(
        child(source, "DATA-MAPPINGS")?
            .children()
            .filter(Node::is_element),
    )?;
    patch.append_child(mapping, "DATA-MAPPINGS", &body)
}
