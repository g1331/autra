//! Atomic preview and apply engine for LIN master schedule table editing.
//! Reuses Workspace global Undo/Redo via `apply_source_replacements` and preserves
//! original ARXML formatting/comments outside the edited schedule table container.

use super::projection::{LinCommunicationProjection, project_lin_communication};
use crate::Workspace;
use crate::dbc::xml_escape;
use crate::message::LocalizedText;
use crate::model::{SavePreviewFile, WorkspaceView};
use roxmltree::Node;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum LinScheduleEditAction {
    AddSlot {
        frame_path: String,
        delay_ms: u16,
        #[serde(default)]
        insert_before_entry_path: Option<String>,
    },
    MoveSlot {
        entry_path: String,
        target_position: u32,
    },
    DeleteSlot {
        entry_path: String,
    },
    SetSlotFrame {
        entry_path: String,
        frame_path: String,
    },
    SetSlotDelay {
        entry_path: String,
        delay_ms: u16,
    },
    SetRunMode {
        run_mode: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LinScheduleEditRequest {
    pub channel_path: String,
    pub schedule_table_path: String,
    pub action: LinScheduleEditAction,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LinScheduleEditPreview {
    pub revision: String,
    pub can_apply: bool,
    pub has_changes: bool,
    pub affected_entry_paths: Vec<String>,
    pub focus_entry_path: Option<String>,
    pub files: Vec<SavePreviewFile>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LinScheduleEditResult {
    pub workspace: WorkspaceView,
    pub lin_projection: LinCommunicationProjection,
    pub channel_path: String,
    pub schedule_table_path: String,
    pub focus_entry_path: Option<String>,
    pub history_depth: u32,
}

struct ComputedScheduleEdit {
    preview: LinScheduleEditPreview,
    replacements: BTreeMap<usize, String>,
    history_label: LocalizedText,
}

fn child_text<'a>(node: Node<'a, 'a>, tag: &str) -> Option<&'a str> {
    node.children()
        .find(|c| c.is_element() && c.tag_name().name() == tag)
        .and_then(|c| c.text())
        .map(str::trim)
        .filter(|t| !t.is_empty())
}

fn arxml_path(node: Node<'_, '_>) -> String {
    let mut parts = Vec::new();
    let mut cur = Some(node);
    while let Some(n) = cur {
        if let Some(name) = child_text(n, "SHORT-NAME") {
            parts.push(name);
        }
        cur = n.parent_element();
    }
    parts.reverse();
    format!("/{}", parts.join("/"))
}

fn find_param_value_node<'a>(container: Node<'a, 'a>, def_suffix: &str) -> Option<Node<'a, 'a>> {
    let params = container
        .children()
        .find(|c| c.is_element() && c.tag_name().name() == "PARAMETER-VALUES")?;
    for param in params.children().filter(|c| c.is_element()) {
        if child_text(param, "DEFINITION-REF").is_some_and(|d| d.ends_with(def_suffix)) {
            return param
                .children()
                .find(|c| c.is_element() && c.tag_name().name() == "VALUE");
        }
    }
    None
}

fn find_ref_value_node<'a>(container: Node<'a, 'a>, def_suffix: &str) -> Option<Node<'a, 'a>> {
    let refs = container
        .children()
        .find(|c| c.is_element() && c.tag_name().name() == "REFERENCE-VALUES")?;
    for reference in refs.children().filter(|c| c.is_element()) {
        if child_text(reference, "DEFINITION-REF").is_some_and(|d| d.ends_with(def_suffix)) {
            return reference
                .children()
                .find(|c| c.is_element() && c.tag_name().name() == "VALUE-REF");
        }
    }
    None
}

fn replace_element_text(
    xml: &str,
    node: Node<'_, '_>,
    new_text: &str,
) -> Result<(std::ops::Range<usize>, String), LocalizedText> {
    if let Some(text_node) = node.children().find(|c| c.is_text()) {
        Ok((text_node.range(), xml_escape(new_text)))
    } else {
        let tag = node.tag_name().name();
        let raw = &xml[node.range()];
        if raw.ends_with("/>") {
            Ok((
                node.range(),
                format!("<{tag}>{}</{tag}>", xml_escape(new_text)),
            ))
        } else if let Some(open_end) = raw.find('>') {
            let abs = node.range().start + open_end + 1;
            Ok((abs..abs, xml_escape(new_text)))
        } else {
            Err(crate::product_message!(
                "backend.arxml.persistence.value_not_simple_text"
            ))
        }
    }
}

fn apply_text_patches(xml: &str, mut patches: Vec<(std::ops::Range<usize>, String)>) -> String {
    patches.sort_by_key(|(r, _)| std::cmp::Reverse(r.start));
    let mut out = xml.to_owned();
    for (range, replacement) in patches {
        out.replace_range(range, &replacement);
    }
    out
}

fn render_new_entry_xml(
    short_name: &str,
    entry_index: u16,
    delay_ms: u16,
    frame_path: &str,
) -> String {
    let delay_s = format!("{:.6}", f64::from(delay_ms) / 1000.0);
    format!(
        "\n                <ECUC-CONTAINER-VALUE>\n                  <SHORT-NAME>{}</SHORT-NAME>\n                  <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfEntry</DEFINITION-REF>\n                  <PARAMETER-VALUES>\n                    <ECUC-NUMERICAL-PARAM-VALUE>\n                      <DEFINITION-REF DEST=\"ECUC-FLOAT-PARAM-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfEntry/LinIfDelay</DEFINITION-REF>\n                      <VALUE>{delay_s}</VALUE>\n                    </ECUC-NUMERICAL-PARAM-VALUE>\n                    <ECUC-NUMERICAL-PARAM-VALUE>\n                      <DEFINITION-REF DEST=\"ECUC-INTEGER-PARAM-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfEntry/LinIfEntryIndex</DEFINITION-REF>\n                      <VALUE>{entry_index}</VALUE>\n                    </ECUC-NUMERICAL-PARAM-VALUE>\n                  </PARAMETER-VALUES>\n                  <REFERENCE-VALUES>\n                    <ECUC-REFERENCE-VALUE>\n                      <DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">/AUTOSAR/EcucDefs/LinIf/LinIfGlobalConfig/LinIfChannel/LinIfScheduleTable/LinIfEntry/LinIfFrameRef</DEFINITION-REF>\n                      <VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">{}</VALUE-REF>\n                    </ECUC-REFERENCE-VALUE>\n                  </REFERENCE-VALUES>\n                </ECUC-CONTAINER-VALUE>\n",
        xml_escape(short_name),
        xml_escape(frame_path)
    )
}

fn validate_delay_ms(delay_ms: u16) -> Result<(), LocalizedText> {
    if !(1..=255).contains(&delay_ms) {
        return Err(crate::product_message!(
            "backend.lin.schedule.invalid_delay_range"
        ));
    }
    Ok(())
}

fn compute_schedule_edit(
    workspace: &Workspace,
    request: &LinScheduleEditRequest,
) -> Result<ComputedScheduleEdit, LocalizedText> {
    workspace.ensure_current_for_edit()?;
    let lin_proj = project_lin_communication(workspace, Some(&request.channel_path))?;
    let channel = lin_proj
        .channels
        .iter()
        .find(|c| c.lin_if_channel_path == request.channel_path)
        .ok_or_else(|| {
            crate::product_message!(
                "backend.lin.schedule.channel_not_found",
                "path" => &request.channel_path
            )
        })?;
    let table = channel
        .schedules
        .iter()
        .find(|t| t.path == request.schedule_table_path)
        .ok_or_else(|| {
            crate::product_message!(
                "backend.lin.schedule.table_not_found",
                "path" => &request.schedule_table_path
            )
        })?;
    if !table.editable {
        return Err(table
            .readonly_reason
            .clone()
            .unwrap_or_else(|| crate::product_message!("backend.lin.schedule.table_readonly")));
    }

    let source_files = workspace.source_files_with_paths();
    let mut target_file: Option<(usize, &str, &str)> = None;
    for (idx, (path, text)) in source_files.iter().enumerate() {
        let doc = roxmltree::Document::parse(text).map_err(|e| e.to_string())?;
        if doc
            .descendants()
            .any(|n| n.has_tag_name("ECUC-CONTAINER-VALUE") && arxml_path(n) == table.path)
        {
            target_file = Some((idx, path.as_str(), text.as_str()));
            break;
        }
    }
    let (file_idx, file_path, before_xml) = target_file.ok_or_else(|| {
        crate::product_message!(
            "backend.lin.schedule.table_not_found",
            "path" => &request.schedule_table_path
        )
    })?;

    let doc = roxmltree::Document::parse(before_xml).map_err(|e| e.to_string())?;
    let table_node = doc
        .descendants()
        .find(|n| n.has_tag_name("ECUC-CONTAINER-VALUE") && arxml_path(*n) == table.path)
        .ok_or_else(|| {
            crate::product_message!(
                "backend.lin.schedule.table_not_found",
                "path" => &request.schedule_table_path
            )
        })?;

    let mut entry_nodes_by_path: BTreeMap<String, Node<'_, '_>> = BTreeMap::new();
    let mut existing_entry_names: BTreeSet<String> = BTreeSet::new();
    if let Some(subs) = table_node
        .children()
        .find(|c| c.is_element() && c.tag_name().name() == "SUB-CONTAINERS")
    {
        for child in subs.children().filter(|c| {
            c.is_element()
                && c.tag_name().name() == "ECUC-CONTAINER-VALUE"
                && child_text(*c, "DEFINITION-REF").is_some_and(|d| d.ends_with("/LinIfEntry"))
        }) {
            if let Some(sn) = child_text(child, "SHORT-NAME") {
                existing_entry_names.insert(sn.to_owned());
            }
            entry_nodes_by_path.insert(arxml_path(child), child);
        }
    }

    let valid_channel_frame = |frame_path: &str| -> Result<(), LocalizedText> {
        if channel.frames.iter().any(|f| f.path == frame_path) {
            Ok(())
        } else {
            Err(crate::product_message!(
                "backend.lin.schedule.cross_channel_frame_rejected",
                "frame" => frame_path
            ))
        }
    };

    let mut affected_entry_paths: Vec<String> = Vec::new();
    let mut focus_entry_path: Option<String> = None;
    let history_label: LocalizedText;
    let after_xml: String;

    match &request.action {
        LinScheduleEditAction::AddSlot {
            frame_path,
            delay_ms,
            insert_before_entry_path,
        } => {
            valid_channel_frame(frame_path)?;
            validate_delay_ms(*delay_ms)?;
            if table.entries.len() >= 255 {
                return Err(crate::product_message!(
                    "backend.ldf.blocker.schedule_entry_overflow",
                    "table" => &table.short_name
                ));
            }
            let insert_pos = match insert_before_entry_path.as_deref() {
                Some(before_path) => table
                    .entries
                    .iter()
                    .position(|e| e.path == before_path)
                    .ok_or_else(|| {
                        crate::product_message!(
                            "backend.lin.schedule.entry_not_found",
                            "path" => before_path
                        )
                    })?,
                None => table.entries.len(),
            };
            let mut next_num = table.entries.len();
            let new_short_name = loop {
                let candidate = format!("Entry_{next_num}");
                if !existing_entry_names.contains(&candidate) {
                    break candidate;
                }
                next_num += 1;
            };
            let new_entry_path = format!("{}/{new_short_name}", table.path);
            let mut patches = Vec::new();
            for (pos, entry) in table.entries.iter().enumerate() {
                let new_idx = if pos >= insert_pos { pos + 1 } else { pos };
                if entry.entry_index != Some(new_idx as u16)
                    && let Some(&node) = entry_nodes_by_path.get(&entry.path)
                    && let Some(val_node) = find_param_value_node(node, "/LinIfEntryIndex")
                {
                    patches.push(replace_element_text(
                        before_xml,
                        val_node,
                        &new_idx.to_string(),
                    )?);
                    affected_entry_paths.push(entry.path.clone());
                }
            }
            let new_snippet =
                render_new_entry_xml(&new_short_name, insert_pos as u16, *delay_ms, frame_path);
            if let Some(subs) = table_node
                .children()
                .find(|c| c.is_element() && c.tag_name().name() == "SUB-CONTAINERS")
            {
                let insert_offset = before_xml[..subs.range().end]
                    .rfind("</SUB-CONTAINERS>")
                    .ok_or_else(|| {
                        crate::product_message!("backend.arxml.persistence.value_not_simple_text")
                    })?;
                patches.push((insert_offset..insert_offset, new_snippet));
            } else {
                let insert_offset = before_xml[..table_node.range().end]
                    .rfind("</ECUC-CONTAINER-VALUE>")
                    .ok_or_else(|| {
                        crate::product_message!("backend.arxml.persistence.value_not_simple_text")
                    })?;
                patches.push((
                    insert_offset..insert_offset,
                    format!(
                        "\n              <SUB-CONTAINERS>{new_snippet}              </SUB-CONTAINERS>\n            "
                    ),
                ));
            }
            after_xml = apply_text_patches(before_xml, patches);
            affected_entry_paths.push(new_entry_path.clone());
            focus_entry_path = Some(new_entry_path);
            history_label = crate::product_message!("backend.operation.lin_schedule_add_slot");
        }
        LinScheduleEditAction::MoveSlot {
            entry_path,
            target_position,
        } => {
            let current_pos = table
                .entries
                .iter()
                .position(|e| e.path == *entry_path)
                .ok_or_else(|| {
                    crate::product_message!(
                        "backend.lin.schedule.entry_not_found",
                        "path" => entry_path
                    )
                })?;
            let target_pos = usize::try_from(*target_position).unwrap_or(usize::MAX);
            if target_pos >= table.entries.len() {
                return Err(crate::product_message!(
                    "backend.lin.schedule.move_out_of_bounds"
                ));
            }
            let mut ordered: Vec<&str> = table.entries.iter().map(|e| e.path.as_str()).collect();
            let moved = ordered.remove(current_pos);
            ordered.insert(target_pos, moved);
            let mut patches = Vec::new();
            for (new_idx, path) in ordered.iter().enumerate() {
                let existing = table.entries.iter().find(|e| e.path == *path);
                if existing.and_then(|e| e.entry_index) != Some(new_idx as u16)
                    && let Some(&node) = entry_nodes_by_path.get(*path)
                    && let Some(val_node) = find_param_value_node(node, "/LinIfEntryIndex")
                {
                    patches.push(replace_element_text(
                        before_xml,
                        val_node,
                        &new_idx.to_string(),
                    )?);
                    affected_entry_paths.push((*path).to_owned());
                }
            }
            after_xml = apply_text_patches(before_xml, patches);
            focus_entry_path = Some(entry_path.clone());
            history_label = crate::product_message!("backend.operation.lin_schedule_move_slot");
        }
        LinScheduleEditAction::DeleteSlot { entry_path } => {
            let remove_pos = table
                .entries
                .iter()
                .position(|e| e.path == *entry_path)
                .ok_or_else(|| {
                    crate::product_message!(
                        "backend.lin.schedule.entry_not_found",
                        "path" => entry_path
                    )
                })?;
            // Non-zero schedule table must retain at least 1 executable slot for LinIf_Init.
            if table.entries.len() <= 1 {
                return Err(crate::product_message!(
                    "backend.lin.schedule.cannot_empty_table"
                ));
            }
            let &remove_node = entry_nodes_by_path.get(entry_path).ok_or_else(|| {
                crate::product_message!(
                    "backend.lin.schedule.entry_not_found",
                    "path" => entry_path
                )
            })?;
            let mut patches = vec![(remove_node.range(), String::new())];
            affected_entry_paths.push(entry_path.clone());
            let mut next_idx = 0u16;
            for (pos, entry) in table.entries.iter().enumerate() {
                if pos == remove_pos {
                    continue;
                }
                if entry.entry_index != Some(next_idx)
                    && let Some(&node) = entry_nodes_by_path.get(&entry.path)
                    && let Some(val_node) = find_param_value_node(node, "/LinIfEntryIndex")
                {
                    patches.push(replace_element_text(
                        before_xml,
                        val_node,
                        &next_idx.to_string(),
                    )?);
                    affected_entry_paths.push(entry.path.clone());
                }
                next_idx = next_idx.saturating_add(1);
            }
            after_xml = apply_text_patches(before_xml, patches);
            focus_entry_path = table
                .entries
                .get(remove_pos + 1)
                .or_else(|| remove_pos.checked_sub(1).and_then(|i| table.entries.get(i)))
                .map(|e| e.path.clone());
            history_label = crate::product_message!("backend.operation.lin_schedule_delete_slot");
        }
        LinScheduleEditAction::SetSlotFrame {
            entry_path,
            frame_path,
        } => {
            valid_channel_frame(frame_path)?;
            let entry = table
                .entries
                .iter()
                .find(|e| e.path == *entry_path)
                .ok_or_else(|| {
                    crate::product_message!(
                        "backend.lin.schedule.entry_not_found",
                        "path" => entry_path
                    )
                })?;
            if entry.frame_ref.as_deref() == Some(frame_path.as_str()) {
                after_xml = before_xml.to_owned();
            } else {
                let &node = entry_nodes_by_path.get(entry_path).ok_or_else(|| {
                    crate::product_message!(
                        "backend.lin.schedule.entry_not_found",
                        "path" => entry_path
                    )
                })?;
                let ref_node = find_ref_value_node(node, "/LinIfFrameRef").ok_or_else(|| {
                    crate::product_message!("backend.arxml.persistence.value_not_simple_text")
                })?;
                let patch = replace_element_text(before_xml, ref_node, frame_path)?;
                after_xml = apply_text_patches(before_xml, vec![patch]);
                affected_entry_paths.push(entry_path.clone());
            }
            focus_entry_path = Some(entry_path.clone());
            history_label = crate::product_message!("backend.operation.lin_schedule_edit_slot");
        }
        LinScheduleEditAction::SetSlotDelay {
            entry_path,
            delay_ms,
        } => {
            validate_delay_ms(*delay_ms)?;
            let entry = table
                .entries
                .iter()
                .find(|e| e.path == *entry_path)
                .ok_or_else(|| {
                    crate::product_message!(
                        "backend.lin.schedule.entry_not_found",
                        "path" => entry_path
                    )
                })?;
            // Equivalent numeric value (e.g. 10 ms == 0.01 s == 0.010000 s) must NOT mark dirty!
            if entry
                .delay_ms
                .is_some_and(|existing| (existing - f64::from(*delay_ms)).abs() < 1e-6)
            {
                after_xml = before_xml.to_owned();
            } else {
                let &node = entry_nodes_by_path.get(entry_path).ok_or_else(|| {
                    crate::product_message!(
                        "backend.lin.schedule.entry_not_found",
                        "path" => entry_path
                    )
                })?;
                let val_node = find_param_value_node(node, "/LinIfDelay").ok_or_else(|| {
                    crate::product_message!("backend.arxml.persistence.value_not_simple_text")
                })?;
                let delay_s = format!("{:.6}", f64::from(*delay_ms) / 1000.0);
                let patch = replace_element_text(before_xml, val_node, &delay_s)?;
                after_xml = apply_text_patches(before_xml, vec![patch]);
                affected_entry_paths.push(entry_path.clone());
            }
            focus_entry_path = Some(entry_path.clone());
            history_label = crate::product_message!("backend.operation.lin_schedule_edit_slot");
        }
        LinScheduleEditAction::SetRunMode { run_mode } => {
            if !matches!(run_mode.as_str(), "RUN_CONTINUOUS" | "RUN_ONCE") {
                return Err(crate::product_message!(
                    "backend.lin.schedule.invalid_run_mode"
                ));
            }
            if table.run_mode == *run_mode {
                after_xml = before_xml.to_owned();
            } else {
                let val_node =
                    find_param_value_node(table_node, "/LinIfRunMode").ok_or_else(|| {
                        crate::product_message!("backend.arxml.persistence.value_not_simple_text")
                    })?;
                let patch = replace_element_text(before_xml, val_node, run_mode)?;
                after_xml = apply_text_patches(before_xml, vec![patch]);
            }
            history_label = crate::product_message!("backend.operation.lin_schedule_edit_mode");
        }
    }

    let has_changes = after_xml != before_xml;
    let mut replacements = BTreeMap::new();
    let mut files = Vec::new();
    if has_changes {
        replacements.insert(file_idx, after_xml.clone());
        workspace.validate_source_replacements(&replacements)?;
        files.push(SavePreviewFile {
            path: file_path.to_owned(),
            changed: true,
            before: Some(before_xml.to_owned()),
            after: Some(after_xml),
        });
    }

    let ws_fp = workspace.input_fingerprint()?;
    let mut hasher = Sha256::new();
    for part in [
        ws_fp.as_bytes(),
        &workspace.revision().to_le_bytes(),
        request.channel_path.as_bytes(),
        request.schedule_table_path.as_bytes(),
        file_path.as_bytes(),
        before_xml.as_bytes(),
    ] {
        hasher.update((part.len() as u64).to_le_bytes());
        hasher.update(part);
    }
    if let Ok(action_bytes) = serde_json::to_vec(&request.action) {
        hasher.update(action_bytes);
    }
    let revision = hex::encode(hasher.finalize());

    Ok(ComputedScheduleEdit {
        preview: LinScheduleEditPreview {
            revision,
            can_apply: has_changes,
            has_changes,
            affected_entry_paths,
            focus_entry_path,
            files,
        },
        replacements,
        history_label,
    })
}

pub fn preview_lin_schedule_edit(
    workspace: &Workspace,
    request: &LinScheduleEditRequest,
) -> Result<LinScheduleEditPreview, LocalizedText> {
    Ok(compute_schedule_edit(workspace, request)?.preview)
}

pub fn apply_lin_schedule_edit(
    workspace: &mut Workspace,
    request: &LinScheduleEditRequest,
    revision: &str,
) -> Result<LinScheduleEditResult, LocalizedText> {
    let computed = compute_schedule_edit(workspace, request)?;
    if computed.preview.revision != revision {
        return Err(crate::product_message!(
            "backend.lin.schedule.preview_stale"
        ));
    }
    if computed.preview.has_changes {
        workspace.apply_source_replacements(&computed.replacements, computed.history_label)?;
    }
    let lin_projection = project_lin_communication(workspace, None)?;
    Ok(LinScheduleEditResult {
        workspace: workspace.view(),
        lin_projection,
        channel_path: request.channel_path.clone(),
        schedule_table_path: request.schedule_table_path.clone(),
        focus_entry_path: computed.preview.focus_entry_path,
        history_depth: workspace.history_state().undo_depth,
    })
}
