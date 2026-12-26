mod ownership;
mod patch;
pub(super) use patch::sync_cannm_rx_pdu_ids;

use super::diff_merge::DocLookup;
use super::diff_merge::index::inspect_workspace_comm;
use super::{
    DbcFinding, DbcFindingCode, DbcNoticeSeverity, DbcPreservedSummary, DbcReferenceImpact,
};
use crate::Workspace;
use crate::message::LocalizedText;
use crate::model::{SavePreviewFile, Severity};
use crate::project_model::ValidationScope;
use roxmltree::Document;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CanChannelRemovalRequest {
    pub cluster_path: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CanChannelRemovalStats {
    pub channel_name: String,
    pub cluster_path: String,
    pub removed_frames: u32,
    pub removed_signals: u32,
    pub removed_signal_groups: u32,
    pub removed_objects: u32,
    pub remaining_channels: u32,
    pub changed_files: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CanChannelRemovalPreview {
    pub revision: String,
    pub can_apply: bool,
    pub channel_name: String,
    pub cluster_short_name: String,
    pub cluster_path: String,
    pub remaining_channels: u32,
    pub stats: CanChannelRemovalStats,
    pub removed_paths: Vec<String>,
    pub reference_impacts: Vec<DbcReferenceImpact>,
    pub findings: Vec<DbcFinding>,
    pub preserved: DbcPreservedSummary,
    pub files: Vec<SavePreviewFile>,
}

struct ComputedRemoval {
    preview: CanChannelRemovalPreview,
    replacements: BTreeMap<usize, String>,
}

pub fn preview_can_channel_removal(
    workspace: &Workspace,
    request: &CanChannelRemovalRequest,
) -> Result<CanChannelRemovalPreview, LocalizedText> {
    Ok(compute(workspace, request)?.preview)
}

pub fn apply_can_channel_removal(
    workspace: &mut Workspace,
    request: &CanChannelRemovalRequest,
    revision: &str,
) -> Result<CanChannelRemovalStats, LocalizedText> {
    let computed = compute(workspace, request)?;
    let preview = computed.preview;
    if preview.revision != revision {
        return Err(crate::product_message!(
            "backend.dbc.channel_remove.preview_stale"
        ));
    }
    let blocking_refs = preview
        .reference_impacts
        .iter()
        .filter(|impact| impact.blocking)
        .count();
    if blocking_refs > 0 {
        return Err(crate::product_message!(
            "backend.dbc.channel_remove.blocked_by_references",
            "count" => blocking_refs
        ));
    }
    if !preview.can_apply {
        let error_messages: Vec<LocalizedText> = preview
            .findings
            .into_iter()
            .filter(|finding| finding.severity == DbcNoticeSeverity::Error)
            .map(|finding| finding.message)
            .collect();
        return Err(if error_messages.is_empty() {
            crate::product_message!("backend.dbc.channel_remove.blocked_generic")
        } else {
            LocalizedText::messages(error_messages)
        });
    }
    let changed_files = workspace.apply_source_replacements(
        &computed.replacements,
        crate::product_message!("backend.operation.apply_can_channel_removal"),
    )?;
    Ok(CanChannelRemovalStats {
        changed_files,
        ..preview.stats
    })
}

fn compute(
    workspace: &Workspace,
    request: &CanChannelRemovalRequest,
) -> Result<ComputedRemoval, LocalizedText> {
    workspace.ensure_current_for_edit()?;
    if workspace.is_layered_project() {
        return Err(crate::product_message!(
            "backend.dbc.channel_remove.layered_project_unsupported"
        ));
    }
    let model = inspect_workspace_comm(workspace)?;
    let trimmed_path = request.cluster_path.trim();
    let cluster_idx = model
        .clusters
        .iter()
        .position(|c| c.path == trimmed_path)
        .ok_or_else(|| {
            crate::product_message!(
                "backend.dbc.channel_remove.channel_not_found",
                "path" => trimmed_path
            )
        })?;
    let target = &model.clusters[cluster_idx];
    let remaining_channels = model.clusters.len().saturating_sub(1);

    let mut docs = Vec::with_capacity(model.files.len());
    for (_, xml) in &model.files {
        docs.push(Document::parse(xml).map_err(|e| e.to_string())?);
    }
    let lookups: Vec<DocLookup<'_>> = docs.iter().map(DocLookup::new).collect();

    let mut plan = ownership::analyze(workspace, &model, &docs, &lookups, cluster_idx);

    let has_blocking_findings = plan
        .findings
        .iter()
        .any(|finding| finding.severity == DbcNoticeSeverity::Error);
    let has_blocking_refs = plan.reference_impacts.iter().any(|impact| impact.blocking);

    // Compute surgical ARXML replacements whenever ownership attribution succeeded (even if external
    // references block apply, so the user can inspect the proposed diff alongside blocking citations).
    let replacements = if !has_blocking_findings {
        patch::build_replacements(
            &model,
            &docs,
            &lookups,
            &plan.removed_nodes,
            &plan.removed_paths,
            remaining_channels,
        )?
    } else {
        BTreeMap::new()
    };

    // Validate candidate workspace so `can_apply` never reports `true` for a patch that would break
    // XML schema, references, definitions, or (for >= 1 remaining channel) ECU integration planning.
    if !has_blocking_findings
        && !has_blocking_refs
        && let Err(message) = validate_candidate(workspace, &replacements, remaining_channels)
    {
        plan.findings.push(DbcFinding {
            severity: DbcNoticeSeverity::Error,
            code: DbcFindingCode::ValidationFailed,
            channel: target.channel_name.clone(),
            message_name: None,
            signal_name: None,
            message,
        });
    }

    let can_apply = !has_blocking_refs
        && !plan
            .findings
            .iter()
            .any(|finding| finding.severity == DbcNoticeSeverity::Error);

    let files: Vec<SavePreviewFile> = model
        .files
        .iter()
        .enumerate()
        .map(|(idx, (path, before))| {
            if let Some(after) = replacements.get(&idx) {
                SavePreviewFile {
                    path: path.clone(),
                    changed: before != after,
                    before: Some(before.clone()),
                    after: Some(after.clone()),
                }
            } else {
                SavePreviewFile {
                    path: path.clone(),
                    changed: false,
                    before: Some(before.clone()),
                    after: Some(before.clone()),
                }
            }
        })
        .collect();
    let changed_files =
        u32::try_from(files.iter().filter(|f| f.changed).count()).unwrap_or(u32::MAX);

    let preserved = DbcPreservedSummary {
        other_channels: model
            .clusters
            .iter()
            .enumerate()
            .filter(|(idx, _)| *idx != cluster_idx)
            .map(|(_, c)| c.channel_name.clone())
            .collect(),
        preserved_modules: model
            .ecuc_modules
            .iter()
            .filter(|m| !plan.touched_modules.contains(m.as_str()))
            .cloned()
            .collect(),
        diagnostic_frames: model
            .clusters
            .iter()
            .enumerate()
            .filter(|(idx, _)| *idx != cluster_idx)
            .flat_map(|(_, c)| &c.diagnostic_frames)
            .map(|(name, id, _)| format!("{name} (0x{id:X})"))
            .collect(),
    };

    let stats = CanChannelRemovalStats {
        channel_name: target.channel_name.clone(),
        cluster_path: target.path.clone(),
        removed_frames: plan.removed_frames,
        removed_signals: plan.removed_signals,
        removed_signal_groups: plan.removed_signal_groups,
        removed_objects: u32::try_from(plan.removed_paths.len()).unwrap_or(u32::MAX),
        remaining_channels: u32::try_from(remaining_channels).unwrap_or(u32::MAX),
        changed_files,
    };

    let revision = compute_revision(workspace, &target.path, &replacements);
    let preview = CanChannelRemovalPreview {
        revision,
        can_apply,
        channel_name: target.channel_name.clone(),
        cluster_short_name: target.short_name.clone(),
        cluster_path: target.path.clone(),
        remaining_channels: stats.remaining_channels,
        stats,
        removed_paths: plan.removed_paths.into_iter().collect(),
        reference_impacts: plan.reference_impacts,
        findings: plan.findings,
        preserved,
        files,
    };
    Ok(ComputedRemoval {
        preview,
        replacements,
    })
}

fn validate_candidate(
    workspace: &Workspace,
    replacements: &BTreeMap<usize, String>,
    remaining_channels: usize,
) -> Result<(), LocalizedText> {
    let Some((mut candidate, _)) = workspace.validate_source_replacements(replacements)? else {
        return Err(crate::product_message!("backend.dbc.delta.no_changes"));
    };
    let view = candidate.validate()?;
    let errors: Vec<LocalizedText> = view
        .issues
        .into_iter()
        .filter(|issue| issue.severity == Severity::Error)
        .map(|issue| issue.message)
        .collect();
    if !errors.is_empty() {
        return Err(LocalizedText::messages(errors));
    }

    // Check Definition scope: allow only expected MULTIPLICITY_LOWER on empty channel containers
    // when transitioning to 0 CAN channels, and never allow new non-multiplicity definition errors.
    let before_def_witnesses: BTreeSet<String> = workspace
        .validation_scopes()
        .iter()
        .filter(|scope| scope.scope == ValidationScope::Definition)
        .flat_map(|scope| &scope.diagnostics)
        .filter_map(|issue| {
            issue
                .witness
                .as_ref()
                .map(|w| format!("{}|{:?}|{}", w.rule_id, w.subjects, w.counterexample))
        })
        .collect();

    for scope in candidate
        .validation_scopes()
        .iter()
        .filter(|s| s.scope == ValidationScope::Definition)
    {
        for issue in scope
            .diagnostics
            .iter()
            .filter(|i| matches!(i.severity, Severity::Error))
        {
            if remaining_channels == 0 && issue.code == "MULTIPLICITY_LOWER" {
                continue;
            }
            let witness_key = issue
                .witness
                .as_ref()
                .map(|w| format!("{}|{:?}|{}", w.rule_id, w.subjects, w.counterexample));
            if witness_key
                .as_ref()
                .is_none_or(|key| !before_def_witnesses.contains(key))
            {
                return Err(issue.message.clone());
            }
        }
    }

    if remaining_channels > 0 && workspace.integration_plan().is_ok() {
        candidate.integration_plan().map_err(|issues| {
            LocalizedText::messages(
                issues.into_iter().flat_map(|issue| {
                    [LocalizedText::from(issue.code), issue.message, issue.remedy]
                }),
            )
        })?;
    }
    Ok(())
}

fn compute_revision(
    workspace: &Workspace,
    cluster_path: &str,
    replacements: &BTreeMap<usize, String>,
) -> String {
    let mut digest = Sha256::new();
    digest.update(b"can-channel-removal-v1\0");
    let ws_rev = workspace.save_revision_digest();
    for part in [ws_rev.as_bytes(), cluster_path.as_bytes()] {
        digest.update((part.len() as u64).to_le_bytes());
        digest.update(part);
    }
    for (idx, text) in replacements {
        digest.update((*idx as u64).to_le_bytes());
        digest.update((text.len() as u64).to_le_bytes());
        digest.update(text.as_bytes());
    }
    hex::encode(digest.finalize())
}
