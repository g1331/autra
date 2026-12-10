mod names;
mod splice;

use super::diff_merge::DEFAULT_FD_DATA_BITRATE;
use super::diff_merge::index::inspect_workspace_comm;
use super::parse::read_channel_inputs;
use super::{
    DbcChannelInput, DbcFinding, DbcFindingCode, DbcMessageSummary, DbcNoticeSeverity,
    DbcPreservedSummary, DbcTextInput,
};
use crate::Workspace;
use crate::message::LocalizedText;
use crate::model::SavePreviewFile;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcChannelAdditionRequest {
    pub dbc_path: String,
    pub channel_name: String,
    pub ecu_node: Option<String>,
    pub fd_enabled: Option<bool>,
    pub nominal_bitrate: Option<u32>,
    pub data_bitrate: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum DbcNameRemapKind {
    Frame,
    Signal,
    Pdu,
    Port,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcNameRemap {
    pub kind: DbcNameRemapKind,
    pub original_name: String,
    pub generated_name: String,
    pub conflict_channel: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcChannelAdditionStats {
    pub channel_name: String,
    pub cluster_path: String,
    pub added_frames: u32,
    pub added_signals: u32,
    pub remapped_count: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct DbcChannelAdditionPreview {
    pub revision: String,
    pub can_apply: bool,
    pub channel_name: String,
    pub suggested_channel_name: String,
    pub assigned_controller_id: u32,
    pub assigned_can_if_ctrl_id: u32,
    pub available_nodes: Vec<String>,
    pub selected_ecu_node: Option<String>,
    pub matched_workspace_ecu_node: bool,
    pub inferred_fd: bool,
    pub effective_fd_enabled: bool,
    pub effective_nominal_bitrate: u32,
    pub effective_data_bitrate: Option<u32>,
    pub rx_frame_count: u32,
    pub tx_frame_count: u32,
    pub mapped_signal_count: u32,
    pub messages: Vec<DbcMessageSummary>,
    pub remapped_names: Vec<DbcNameRemap>,
    pub findings: Vec<DbcFinding>,
    pub preserved: DbcPreservedSummary,
    pub files: Vec<SavePreviewFile>,
}

struct ComputedAddition {
    preview: DbcChannelAdditionPreview,
    cluster_path: String,
    replacements: BTreeMap<usize, String>,
}

pub fn preview_dbc_channel_addition(
    workspace: &Workspace,
    request: &DbcChannelAdditionRequest,
) -> Result<DbcChannelAdditionPreview, LocalizedText> {
    preview_dbc_channel_addition_text(workspace, request, &read_input(request)?)
}

pub fn preview_dbc_channel_addition_text(
    workspace: &Workspace,
    request: &DbcChannelAdditionRequest,
    input: &DbcTextInput,
) -> Result<DbcChannelAdditionPreview, LocalizedText> {
    Ok(compute(workspace, request, input)?.preview)
}

pub fn apply_dbc_channel_addition(
    workspace: &mut Workspace,
    request: &DbcChannelAdditionRequest,
    revision: &str,
) -> Result<DbcChannelAdditionStats, LocalizedText> {
    apply_dbc_channel_addition_text(workspace, request, &read_input(request)?, revision)
}

pub fn apply_dbc_channel_addition_text(
    workspace: &mut Workspace,
    request: &DbcChannelAdditionRequest,
    input: &DbcTextInput,
    revision: &str,
) -> Result<DbcChannelAdditionStats, LocalizedText> {
    let computed = compute(workspace, request, input)?;
    let preview = computed.preview;
    if preview.revision != revision {
        return Err(crate::product_message!("backend.dbc.delta.preview_stale"));
    }
    if !preview.can_apply {
        return Err(LocalizedText::messages(
            preview
                .findings
                .into_iter()
                .filter(|finding| finding.severity == DbcNoticeSeverity::Error)
                .map(|finding| finding.message),
        ));
    }
    workspace.apply_source_replacements(
        &computed.replacements,
        crate::product_message!("backend.operation.apply_dbc_channel_addition"),
    )?;
    Ok(DbcChannelAdditionStats {
        channel_name: preview.channel_name,
        cluster_path: computed.cluster_path,
        added_frames: preview.rx_frame_count + preview.tx_frame_count,
        added_signals: preview.mapped_signal_count,
        remapped_count: preview.remapped_names.len() as u32,
    })
}

pub fn suggest_next_dbc_channel_name(workspace: &Workspace) -> Result<String, LocalizedText> {
    let model = inspect_workspace_comm(workspace)?;
    Ok(splice::WorkspaceXml::new(&model)?.suggest_channel())
}

fn read_input(request: &DbcChannelAdditionRequest) -> Result<DbcTextInput, LocalizedText> {
    if request.dbc_path.trim().is_empty() {
        return Err(crate::product_message!("backend.dbc.channels_required"));
    }
    read_channel_inputs(&[DbcChannelInput {
        channel_name: request.channel_name.clone(),
        path: request.dbc_path.trim().to_owned(),
    }])?
    .pop()
    .ok_or_else(|| crate::product_message!("backend.dbc.channels_required"))
}

fn compute(
    workspace: &Workspace,
    request: &DbcChannelAdditionRequest,
    input: &DbcTextInput,
) -> Result<ComputedAddition, LocalizedText> {
    workspace.ensure_current_for_edit()?;
    if workspace.is_layered_project() {
        return Err(crate::product_message!(
            "backend.dbc.delta.layered_project_unsupported"
        ));
    }
    let model = inspect_workspace_comm(workspace)?;
    let xml = splice::WorkspaceXml::new(&model)?;
    let suggested_channel_name = xml.suggest_channel();
    let channel_name = request.channel_name.trim();
    let explicit_node = request
        .ecu_node
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty());
    let mut findings = Vec::new();
    let mut error = |code, message_name, message| {
        findings.push(DbcFinding {
            severity: DbcNoticeSeverity::Error,
            code,
            channel: channel_name.to_owned(),
            message_name,
            signal_name: None,
            message,
        })
    };
    if !crate::arxml::valid_name(channel_name) {
        error(
            DbcFindingCode::InvalidChannelName,
            None,
            crate::product_message!(
                "backend.dbc.channel_add.invalid_name", "channel" => channel_name
            ),
        );
    } else if xml.channel_name_taken(channel_name) {
        error(
            DbcFindingCode::DuplicateChannelName,
            None,
            crate::product_message!(
                "backend.dbc.finding.duplicate_channel", "channel" => channel_name
            ),
        );
    }
    let normalized = DbcTextInput {
        channel_name: if channel_name.is_empty() {
            suggested_channel_name.clone()
        } else {
            channel_name.to_owned()
        },
        file_name: input.file_name.clone(),
        bytes: input.bytes.clone(),
    };
    let (mut bundle, matched_workspace_ecu_node) = super::parse::parse_dbc_for_channel_addition(
        &normalized,
        explicit_node,
        &model.default_ecu_node,
    )?;
    let selected_ecu_node = bundle.report.selected_ecu_node.clone();
    if selected_ecu_node
        .as_ref()
        .is_none_or(|node| !bundle.report.nodes.contains(node))
    {
        error(
            DbcFindingCode::EcuNodeRequired,
            None,
            crate::product_message!(
                "backend.dbc.channel_add.select_node", "channel" => channel_name
            ),
        );
    }
    let channel = &mut bundle.channels[0];
    let inferred_fd = channel.fd_enabled;
    if request.fd_enabled == Some(false) {
        for frame in channel
            .messages
            .iter()
            .filter(|frame| frame.fd || frame.dlc > 8)
        {
            error(
                DbcFindingCode::InvalidFrameLength,
                Some(frame.name.clone()),
                crate::product_message!(
                    "backend.dbc.channel_add.classic_frame", "message" => &frame.name
                ),
            );
        }
    }
    channel.fd_enabled = request.fd_enabled.unwrap_or(inferred_fd);
    channel.nominal_bitrate = request.nominal_bitrate.unwrap_or(channel.nominal_bitrate);
    channel.data_bitrate = channel.fd_enabled.then(|| {
        request
            .data_bitrate
            .or(channel.data_bitrate)
            .unwrap_or(DEFAULT_FD_DATA_BITRATE)
    });
    for (minimum, maximum, bitrate) in [
        (10_000, 1_000_000, Some(channel.nominal_bitrate)),
        (100_000, 16_000_000, channel.data_bitrate),
    ]
    .into_iter()
    {
        if bitrate.is_some_and(|value| {
            !(minimum..=maximum).contains(&value) || !value.is_multiple_of(1000)
        }) {
            error(
                DbcFindingCode::ValidationFailed,
                None,
                crate::product_message!("backend.dbc.channel_add.bitrate"),
            );
            break;
        }
    }
    let effective_fd_enabled = channel.fd_enabled;
    let effective_nominal_bitrate = channel.nominal_bitrate;
    let effective_data_bitrate = channel.data_bitrate;
    findings.append(&mut bundle.report.conflicts);
    findings.extend(
        bundle
            .report
            .unsupported_items
            .drain(..)
            .filter(|finding| finding.code != DbcFindingCode::MixedTxCycleTime),
    );
    for frame in channel.messages.iter().filter(|frame| {
        frame.direction == super::DbcDirection::Tx
            && frame
                .signals
                .iter()
                .any(|signal| signal.supported && signal.direction == frame.direction)
    }) {
        if let Some(declared_ms) = frame
            .cycle_time_ms
            .filter(|period| *period != model.tx_period_ms)
        {
            findings.push(DbcFinding {
                severity: DbcNoticeSeverity::Warning,
                code: DbcFindingCode::MixedTxCycleTime,
                channel: channel_name.to_owned(),
                message_name: Some(frame.name.clone()),
                signal_name: None,
                message: crate::product_message!("backend.dbc.finding.mixed_tx_cycle_time",
                    "message" => &frame.name, "declared_ms" => declared_ms, "effective_ms" => model.tx_period_ms),
            });
        }
    }
    let mut remapped_names = Vec::new();
    let mut replacements = BTreeMap::new();
    let mut cluster_path = String::new();
    let assigned_controller_id = xml.next_id("CanControllerId")?;
    let assigned_can_if_ctrl_id = xml.next_id("CanIfCtrlId")?;
    if !findings
        .iter()
        .any(|finding| finding.severity == DbcNoticeSeverity::Error)
    {
        let result = (|| {
            let mut plans = super::import::plan_channels(&bundle)?;
            let plan = plans.first_mut().ok_or_else(|| crate::product_message!(
                "backend.dbc.finding.no_mapped_signals", "ecu" => selected_ecu_node.as_deref().unwrap_or_default()
            ))?;
            remapped_names = names::allocate(&xml, plan);
            plan.dbc_ecu_node = selected_ecu_node.as_deref();
            let patched =
                splice::build(&xml, plan, assigned_controller_id, assigned_can_if_ctrl_id)?;
            cluster_path = patched.0;
            replacements = patched.1;
            validate(workspace, &replacements)
        })();
        if let Err(message) = result {
            findings.push(DbcFinding {
                severity: DbcNoticeSeverity::Error,
                code: DbcFindingCode::ValidationFailed,
                channel: channel_name.to_owned(),
                message_name: None,
                signal_name: None,
                message,
            });
        }
    }
    let preserved = DbcPreservedSummary {
        other_channels: model
            .clusters
            .iter()
            .map(|cluster| cluster.channel_name.clone())
            .collect(),
        preserved_modules: model
            .ecuc_modules
            .iter()
            .filter(|module| {
                !matches!(
                    module.as_str(),
                    "Can" | "CanIf" | "EcuC" | "PduR" | "Com" | "ComM" | "BswM" | "CanSM" | "Rte"
                )
            })
            .cloned()
            .collect(),
        diagnostic_frames: model
            .clusters
            .iter()
            .flat_map(|cluster| &cluster.diagnostic_frames)
            .map(|(name, id, _)| format!("{name} (0x{id:X})"))
            .collect(),
    };
    let revision = revision(workspace, request, input)?;
    let summary = bundle.report.channels.remove(0);
    let files = model
        .files
        .iter()
        .enumerate()
        .map(|(index, (path, before))| {
            let after = replacements.get(&index).unwrap_or(before);
            SavePreviewFile {
                path: path.clone(),
                changed: after != before,
                before: Some(before.clone()),
                after: Some(after.clone()),
            }
        })
        .collect();
    Ok(ComputedAddition {
        preview: DbcChannelAdditionPreview {
            revision,
            can_apply: !findings
                .iter()
                .any(|finding| finding.severity == DbcNoticeSeverity::Error),
            channel_name: channel_name.to_owned(),
            suggested_channel_name,
            assigned_controller_id,
            assigned_can_if_ctrl_id,
            available_nodes: bundle.report.nodes,
            selected_ecu_node,
            matched_workspace_ecu_node,
            inferred_fd,
            effective_fd_enabled,
            effective_nominal_bitrate,
            effective_data_bitrate,
            rx_frame_count: summary.rx_messages,
            tx_frame_count: summary.tx_messages,
            mapped_signal_count: summary.rx_signals + summary.tx_signals,
            messages: summary.messages,
            remapped_names,
            findings,
            preserved,
            files,
        },
        cluster_path,
        replacements,
    })
}

fn validate(
    workspace: &Workspace,
    replacements: &BTreeMap<usize, String>,
) -> Result<(), LocalizedText> {
    let Some((mut candidate, _)) = workspace.validate_source_replacements(replacements)? else {
        return Err(crate::product_message!("backend.dbc.delta.no_changes"));
    };
    let view = candidate.validate()?;
    let mut errors = view
        .issues
        .into_iter()
        .filter(|issue| issue.severity == crate::model::Severity::Error)
        .peekable();
    if errors.peek().is_some() {
        return Err(LocalizedText::messages(errors.map(|issue| issue.message)));
    }
    candidate.integration_plan().map_err(|issues| {
        LocalizedText::messages(
            issues
                .into_iter()
                .flat_map(|issue| [LocalizedText::from(issue.code), issue.message, issue.remedy]),
        )
    })?;
    Ok(())
}

fn revision(
    workspace: &Workspace,
    request: &DbcChannelAdditionRequest,
    input: &DbcTextInput,
) -> Result<String, LocalizedText> {
    let normalized = DbcChannelAdditionRequest {
        dbc_path: request.dbc_path.trim().to_owned(),
        channel_name: request.channel_name.trim().to_owned(),
        ecu_node: request
            .ecu_node
            .as_deref()
            .map(str::trim)
            .filter(|node| !node.is_empty())
            .map(str::to_owned),
        ..request.clone()
    };
    let request_bytes = serde_json::to_vec(&normalized).map_err(|error| error.to_string())?;
    let mut digest = Sha256::new();
    digest.update(b"dbc-channel-addition-v1\0");
    for part in [
        workspace.save_revision_digest().as_bytes(),
        &request_bytes,
        input.file_name.as_bytes(),
        &input.bytes,
    ] {
        digest.update((part.len() as u64).to_le_bytes());
        digest.update(part);
    }
    Ok(hex::encode(digest.finalize()))
}
