use super::{ChannelPatch, capacity, definition, edit_fragment, missing};
use crate::dbc::diff_merge::index::child_text;
use crate::message::LocalizedText;

pub(super) fn append(patch: &mut ChannelPatch<'_, '_>, comm: &str) -> Result<(), LocalizedText> {
    let xml = patch.xml;
    let mut mappings = Vec::new();
    for node in xml
        .nodes()
        .filter(|node| definition(*node) == Some("RteBswPositionInTask"))
    {
        let value = super::child(node, "VALUE")?;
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
    let (position, _, template) = mappings
        .iter()
        .filter(|(_, _, node)| {
            child_text(*node, "SHORT-NAME")
                .is_some_and(|name| name.starts_with("ComM_MainFunction_"))
        })
        .max_by_key(|(position, _, _)| position)
        .ok_or_else(|| missing("ComM_MainFunction"))?;
    let from = child_text(*template, "SHORT-NAME").ok_or_else(|| missing("ComM_MainFunction"))?;
    let to = format!("ComM_MainFunction_{comm}");
    let new_position = position.checked_add(1).ok_or_else(capacity)?;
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
        let value = super::child(node, "VALUE")?;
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

    let template_body = edit_fragment(*template, |node| {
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
    Ok(())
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
