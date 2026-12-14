use super::{ChannelPatch, capacity, child, definition, edit_fragment, missing, named_path};
use crate::dbc::diff_merge::index::child_text;
use crate::dbc::import::xml_escape;
use crate::message::LocalizedText;

pub(super) fn append(patch: &mut ChannelPatch<'_, '_>, comm: &str) -> Result<(), LocalizedText> {
    let xml = patch.xml;
    let mut mappings = Vec::new();
    for node in xml
        .nodes()
        .filter(|node| definition(*node) == Some("RteBswPositionInTask"))
    {
        let value = child(node, "VALUE")?;
        let position = value
            .text()
            .and_then(crate::definitions::unsigned_integer)
            .ok_or_else(|| missing("RteBswPositionInTask"))?;
        let owner = node
            .parent_element()
            .and_then(|parent| parent.parent_element())
            .ok_or_else(|| missing("RteBswEventToTaskMapping"))?;
        mappings.push((position, value, owner));
    }
    let to = format!("ComM_MainFunction_{comm}");
    let existing = mappings
        .iter()
        .filter(|(_, _, node)| {
            child_text(*node, "SHORT-NAME")
                .is_some_and(|name| name.starts_with("ComM_MainFunction_"))
        })
        .max_by_key(|(position, _, _)| position)
        .copied();
    let new_position = match existing {
        Some((position, _, _)) => position.checked_add(1).ok_or_else(capacity)?,
        None => 0,
    };
    let shift_needed = existing.is_some() || mappings.iter().any(|(position, _, _)| *position == 0);
    if shift_needed {
        for (index, value, _) in &mappings {
            if *index >= new_position {
                let next = index.checked_add(1).ok_or_else(capacity)?;
                patch
                    .edits(*value)?
                    .replace_range(value.range(), format!("<VALUE>{next}</VALUE>"));
            }
        }
        for node in xml
            .nodes()
            .filter(|node| definition(*node) == Some("RtePositionInTask"))
        {
            let value = child(node, "VALUE")?;
            let position = value
                .text()
                .and_then(crate::definitions::unsigned_integer)
                .ok_or_else(|| missing("RtePositionInTask"))?;
            if position >= new_position {
                let next = position.checked_add(1).ok_or_else(capacity)?;
                patch
                    .edits(value)?
                    .replace_range(value.range(), format!("<VALUE>{next}</VALUE>"));
            }
        }
    }

    if let Some((_, _, template)) = existing {
        let from =
            child_text(template, "SHORT-NAME").ok_or_else(|| missing("ComM_MainFunction"))?;
        let template_body = edit_fragment(template, |node| {
            if node.has_tag_name("VALUE")
                && node.parent().and_then(definition) == Some("RteBswPositionInTask")
            {
                Some(new_position.to_string())
            } else {
                renamed(node.text()?, from, &to)
            }
        })?;
        let parent = template
            .parent_element()
            .ok_or_else(|| missing("RteBswEventToTaskMapping"))?;
        patch.append(parent, &template_body)?;

        for (tag, suffix) in [
            ("BSW-MODULE-ENTRY", ""),
            ("BSW-SCHEDULABLE-ENTITY", "_Entity"),
            ("BSW-TIMING-EVENT", "_1ms"),
            ("BSW-MODULE-ENTRY-REF-CONDITIONAL", ""),
        ] {
            let old_name = format!("{from}{suffix}");
            let node = xml
                .nodes()
                .find(|node| {
                    node.has_tag_name(tag)
                        && (child_text(*node, "SHORT-NAME") == Some(old_name.as_str())
                            || child_text(*node, "BSW-MODULE-ENTRY-REF")
                                .is_some_and(|path| path.rsplit('/').next() == Some(from)))
                })
                .ok_or_else(|| missing(&old_name))?;
            let new = edit_fragment(node, |node| renamed(node.text()?, from, &to))?;
            patch.append(node.parent_element().ok_or_else(|| missing(tag))?, &new)?;
        }
        return Ok(());
    }

    // Zero-channel workspace: synthesize ComM_MainFunction_<comm> in bsw.arxml and ecuc.arxml.
    let comm_instance = xml
        .nodes()
        .find(|node| {
            definition(*node) == Some("RteBswModuleInstance")
                && node.descendants().any(|desc| {
                    definition(desc) == Some("RteBswImplementationRef")
                        && child_text(desc, "VALUE-REF")
                            .is_some_and(|target| target.contains("/AUTOSAR_ComM/"))
                })
        })
        .ok_or_else(|| missing("RteBswModuleInstance(ComM)"))?;
    let bsw_impl_path = comm_instance
        .descendants()
        .find(|desc| definition(*desc) == Some("RteBswImplementationRef"))
        .and_then(|desc| child_text(desc, "VALUE-REF"))
        .ok_or_else(|| missing("RteBswImplementationRef"))?;
    let bsw_impl = xml
        .at(bsw_impl_path)
        .ok_or_else(|| missing(bsw_impl_path))?;
    let behavior_path =
        child_text(bsw_impl, "BEHAVIOR-REF").ok_or_else(|| missing("BEHAVIOR-REF"))?;
    let behavior = xml
        .at(behavior_path)
        .ok_or_else(|| missing(behavior_path))?;
    let comm_module = behavior
        .ancestors()
        .find(|node| node.has_tag_name("BSW-MODULE-DESCRIPTION"))
        .ok_or_else(|| missing("BSW-MODULE-DESCRIPTION"))?;
    let comm_pkg = comm_module
        .ancestors()
        .find(|node| node.has_tag_name("AR-PACKAGE"))
        .ok_or_else(|| missing("AUTOSAR_ComM"))?;
    let entry_pkg = comm_pkg
        .descendants()
        .find(|node| {
            node.has_tag_name("AR-PACKAGE")
                && child_text(*node, "SHORT-NAME") == Some("BswModuleEntrys")
        })
        .ok_or_else(|| missing("BswModuleEntrys"))?;
    let entry_pkg_path = named_path(entry_pkg);
    let entry_path = format!("{entry_pkg_path}/{to}");
    let entity_name = format!("{to}_Entity");
    let entity_path = format!("{behavior_path}/{entity_name}");
    let event_name = format!("{to}_1ms");
    let event_path = format!("{behavior_path}/{event_name}");

    let period = xml
        .nodes()
        .find(|node| definition(*node) == Some("CanMainFunctionRWPeriods"))
        .and_then(|rw| crate::dbc::diff_merge::index::ecuc_param_text(rw, "/CanMainFunctionPeriod"))
        .unwrap_or("0.001");

    let entry_xml = format!(
        r#"            <BSW-MODULE-ENTRY>
              <SHORT-NAME>{to}</SHORT-NAME>
              <IS-REENTRANT>false</IS-REENTRANT>
              <IS-SYNCHRONOUS>true</IS-SYNCHRONOUS>
              <CALL-TYPE>SCHEDULED</CALL-TYPE>
              <EXECUTION-CONTEXT>TASK</EXECUTION-CONTEXT>
              <SW-SERVICE-IMPL-POLICY>STANDARD</SW-SERVICE-IMPL-POLICY>
              <BSW-ENTRY-KIND>CONCRETE</BSW-ENTRY-KIND>
            </BSW-MODULE-ENTRY>"#
    );
    patch.append_child(entry_pkg, "ELEMENTS", &entry_xml)?;

    let impl_ref_xml = format!(
        r#"            <BSW-MODULE-ENTRY-REF-CONDITIONAL>
              <BSW-MODULE-ENTRY-REF DEST="BSW-MODULE-ENTRY">{}</BSW-MODULE-ENTRY-REF>
            </BSW-MODULE-ENTRY-REF-CONDITIONAL>"#,
        xml_escape(&entry_path)
    );
    patch.append_child(comm_module, "IMPLEMENTED-ENTRYS", &impl_ref_xml)?;

    let entity_xml = format!(
        r#"                <BSW-SCHEDULABLE-ENTITY>
                  <SHORT-NAME>{entity_name}</SHORT-NAME>
                  <IMPLEMENTED-ENTRY-REF DEST="BSW-MODULE-ENTRY">{}</IMPLEMENTED-ENTRY-REF>
                </BSW-SCHEDULABLE-ENTITY>"#,
        xml_escape(&entry_path)
    );
    patch.append_child(behavior, "ENTITYS", &entity_xml)?;

    let event_xml = format!(
        r#"                <BSW-TIMING-EVENT>
                  <SHORT-NAME>{event_name}</SHORT-NAME>
                  <STARTS-ON-EVENT-REF DEST="BSW-SCHEDULABLE-ENTITY">{}</STARTS-ON-EVENT-REF>
                  <PERIOD>{}</PERIOD>
                </BSW-TIMING-EVENT>"#,
        xml_escape(&entity_path),
        xml_escape(period)
    );
    patch.append_child(behavior, "EVENTS", &event_xml)?;

    // Borrow the 1ms scheduling task/alarm/event binding from an existing BSW mapping.
    let (_, _, donor) = mappings
        .iter()
        .find(|(_, _, node)| {
            child_text(*node, "SHORT-NAME").is_some_and(|name| {
                name.starts_with("Can_MainFunction_")
                    || name.starts_with("Com_MainFunctionRx")
                    || name == "BswM"
                    || name == "CanSM"
            })
        })
        .or_else(|| mappings.first())
        .copied()
        .ok_or_else(|| missing("RteBswEventToTaskMapping"))?;
    let mapping_body = edit_fragment(donor, |node| {
        if node.has_tag_name("SHORT-NAME") && node.parent() == Some(donor) {
            Some(to.clone())
        } else if node.has_tag_name("VALUE")
            && node.parent().and_then(definition) == Some("RteBswPositionInTask")
        {
            Some(new_position.to_string())
        } else if node.has_tag_name("VALUE-REF")
            && node.parent().and_then(definition) == Some("RteBswEventRef")
        {
            Some(event_path.clone())
        } else {
            None
        }
    })?;
    patch.append_child(comm_instance, "SUB-CONTAINERS", &mapping_body)
}

fn renamed(text: &str, from: &str, to: &str) -> Option<String> {
    let (prefix, name) = text
        .rsplit_once('/')
        .map_or(("", text), |(prefix, name)| (prefix, name));
    let suffix = name.strip_prefix(from)?;
    if !suffix.is_empty() && !suffix.starts_with('_') {
        return None;
    }
    Some(if prefix.is_empty() {
        format!("{to}{suffix}")
    } else {
        format!("{prefix}/{to}{suffix}")
    })
}
