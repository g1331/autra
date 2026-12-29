//! Read-only ARXML projection of LIN channels, frames, PDUs, and master schedule tables.
//! Always projects directly from current workspace ARXML even when integration checks fail,
//! so users can inspect and locate broken references or read-only configurations.

use crate::Workspace;
use crate::message::LocalizedText;
use crate::project_model::{
    FieldDescriptor, ObjectProjection, ProjectProjection, ReferenceState, ValueState,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum LinNodeRole {
    Master,
    Slave,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LinProjectionIssue {
    pub code: String,
    pub object_path: String,
    pub message: LocalizedText,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LinFrameSlotRef {
    pub schedule_table_path: String,
    pub schedule_name: String,
    pub entry_path: String,
    pub slot_number: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LinFrameProjection {
    pub path: String,
    pub short_name: String,
    pub frame_id: Option<u8>,
    pub pid: Option<u8>,
    pub frame_type: String,
    pub is_diagnostic: bool,
    pub direction: String,
    pub length: Option<u8>,
    pub checksum_model: String,
    pub pdu_ref: Option<String>,
    pub pdu_resolved: bool,
    pub tx_pdu_id: Option<u16>,
    pub publisher_node: Option<String>,
    pub referencing_slots: Vec<LinFrameSlotRef>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LinScheduleEntryProjection {
    pub path: String,
    pub short_name: String,
    pub entry_index: Option<u16>,
    pub display_order: u32,
    pub frame_ref: Option<String>,
    pub frame_name: Option<String>,
    pub frame_id: Option<u8>,
    pub frame_direction: Option<String>,
    pub frame_is_diagnostic: bool,
    pub frame_resolved: bool,
    pub delay_seconds_raw: Option<String>,
    pub delay_ms: Option<f64>,
    pub effective_ticks: Option<u32>,
    pub effective_delay_ms: Option<f64>,
    pub is_quantized: bool,
    pub editable: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LinScheduleTableProjection {
    pub path: String,
    pub short_name: String,
    pub handle: Option<u8>,
    pub is_null_schedule: bool,
    pub run_mode: String,
    pub resume_position: String,
    pub editable: bool,
    pub readonly_reason: Option<LocalizedText>,
    pub configured_duration_ms: f64,
    pub quantized_duration_ms: Option<f64>,
    pub entries: Vec<LinScheduleEntryProjection>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LinChannelProjection {
    pub channel_key: String,
    pub short_name: String,
    pub lin_if_channel_path: String,
    pub lin_channel_path: Option<String>,
    pub lin_trcv_channel_path: Option<String>,
    pub comm_channel_path: Option<String>,
    pub lin_sm_channel_path: Option<String>,
    pub lin_channel_id: Option<u16>,
    pub comm_channel_id: Option<u8>,
    pub baudrate: Option<u32>,
    pub main_function_period_ms: Option<f64>,
    pub role: LinNodeRole,
    pub wakeup_support: Option<bool>,
    pub editable: bool,
    pub readonly_reason: Option<LocalizedText>,
    pub issues: Vec<LinProjectionIssue>,
    pub frames: Vec<LinFrameProjection>,
    pub schedules: Vec<LinScheduleTableProjection>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct LinCommunicationProjection {
    pub workspace_revision: u64,
    pub channels: Vec<LinChannelProjection>,
}

pub fn compute_lin_pid(frame_id: u8) -> Option<u8> {
    if frame_id > 0x3F {
        return None;
    }
    let id = u32::from(frame_id & 0x3F);
    let b0 = id & 1;
    let b1 = (id >> 1) & 1;
    let b2 = (id >> 2) & 1;
    let b3 = (id >> 3) & 1;
    let b4 = (id >> 4) & 1;
    let b5 = (id >> 5) & 1;
    let p0 = (b0 ^ b1 ^ b2 ^ b4) & 1;
    let p1 = ((b1 ^ b3 ^ b4 ^ b5) ^ 1) & 1;
    Some((id | (p0 << 6) | (p1 << 7)) as u8)
}

fn field_lexeme<'a>(
    fields_by_obj: &BTreeMap<&'a str, Vec<&'a FieldDescriptor>>,
    object_id: &str,
    def_suffix: &str,
) -> Option<&'a str> {
    let fields = fields_by_obj.get(object_id)?;
    let field = fields
        .iter()
        .find(|f| f.definition.definition_id.ends_with(def_suffix))?;
    match &field.current {
        ValueState::Explicit { value } => Some(value.lexeme.trim()),
        ValueState::Absent => field
            .definition
            .default_value
            .as_ref()
            .map(|value| value.lexeme.trim()),
    }
}

fn field_ref<'a>(
    fields_by_obj: &BTreeMap<&'a str, Vec<&'a FieldDescriptor>>,
    object_id: &str,
    def_suffix: &str,
) -> Option<&'a str> {
    let fields = fields_by_obj.get(object_id)?;
    let field = fields
        .iter()
        .find(|f| f.definition.definition_id.ends_with(def_suffix))?;
    match field.reference.as_ref()? {
        ReferenceState::Explicit { raw_path, .. } => Some(raw_path.trim()),
        ReferenceState::Absent => None,
    }
}

fn parse_seconds_to_ms(raw: &str) -> Option<f64> {
    let seconds = raw.trim().parse::<f64>().ok()?;
    if !seconds.is_finite() {
        return None;
    }
    Some(seconds * 1000.0)
}

pub fn project_lin_communication(
    workspace: &Workspace,
    channel_filter: Option<&str>,
) -> Result<LinCommunicationProjection, LocalizedText> {
    let ws_fp = workspace.input_fingerprint()?;
    let projection = workspace.project_projection(&ws_fp)?;
    Ok(project_lin_communication_from_projection(
        &projection,
        workspace.revision(),
        channel_filter,
    ))
}

pub fn project_lin_communication_from_projection(
    projection: &ProjectProjection,
    workspace_revision: u64,
    channel_filter: Option<&str>,
) -> LinCommunicationProjection {
    let mut fields_by_obj: BTreeMap<&str, Vec<&FieldDescriptor>> = BTreeMap::new();
    for field in &projection.fields {
        fields_by_obj
            .entry(field.object_id.as_str())
            .or_default()
            .push(field);
    }

    let mut obj_by_path: BTreeMap<&str, &ObjectProjection> = BTreeMap::new();
    let mut children_by_parent: BTreeMap<&str, Vec<&ObjectProjection>> = BTreeMap::new();
    for obj in &projection.objects {
        obj_by_path.insert(obj.path.as_str(), obj);
        if let Some(parent_id) = obj.parent_id.as_deref() {
            children_by_parent.entry(parent_id).or_default().push(obj);
        }
    }

    // Index LinSM channels by their ComMChannel target path
    let mut linsm_by_comm_ref: BTreeMap<&str, &ObjectProjection> = BTreeMap::new();
    for obj in &projection.objects {
        if obj
            .definition_id
            .as_deref()
            .is_some_and(|d| d.ends_with("/LinSMChannel"))
            && let Some(comm_ref) =
                field_ref(&fields_by_obj, &obj.object_id, "/LinSMComMNetworkHandleRef")
        {
            linsm_by_comm_ref.insert(comm_ref, obj);
        }
    }

    // Index LinIfGlobalConfig -> main period (if configured at global/channel level)
    let mut channels = Vec::new();
    for ch_obj in &projection.objects {
        if !ch_obj
            .definition_id
            .as_deref()
            .is_some_and(|d| d.ends_with("/LinIfChannel"))
        {
            continue;
        }
        if let Some(filter) = channel_filter
            && ch_obj.path != filter
        {
            continue;
        }

        let mut issues: Vec<LinProjectionIssue> = Vec::new();
        let lin_channel_ref =
            field_ref(&fields_by_obj, &ch_obj.object_id, "/LinIfChannelRef").map(str::to_owned);
        let comm_channel_ref = field_ref(
            &fields_by_obj,
            &ch_obj.object_id,
            "/LinIfComMNetworkHandleRef",
        )
        .map(str::to_owned);
        let lin_trcv_ref = children_by_parent
            .get(ch_obj.object_id.as_str())
            .and_then(|kids| {
                kids.iter().find(|k| {
                    k.definition_id
                        .as_deref()
                        .is_some_and(|d| d.ends_with("/LinIfTransceiverDrvConfig"))
                })
            })
            .and_then(|trcv| {
                field_ref(&fields_by_obj, &trcv.object_id, "/LinIfTrcvIdRef").map(str::to_owned)
            });

        let main_period_ms = field_lexeme(
            &fields_by_obj,
            &ch_obj.object_id,
            "/LinIfMainFunctionPeriod",
        )
        .and_then(parse_seconds_to_ms)
        .or_else(|| {
            ch_obj.parent_id.as_deref().and_then(|pid| {
                field_lexeme(&fields_by_obj, pid, "/LinIfTimeBase").and_then(parse_seconds_to_ms)
            })
        });

        let lin_channel_obj = lin_channel_ref
            .as_deref()
            .and_then(|p| obj_by_path.get(p).copied());
        if let Some(ref_path) = lin_channel_ref.as_deref()
            && lin_channel_obj.is_none()
        {
            issues.push(LinProjectionIssue {
                code: "LIN_DANGLING_CHANNEL_REF".into(),
                object_path: ch_obj.path.clone(),
                message: crate::product_message!(
                    "backend.lin.projection.dangling_reference",
                    "target" => ref_path
                ),
            });
        }
        let comm_channel_obj = comm_channel_ref
            .as_deref()
            .and_then(|p| obj_by_path.get(p).copied());
        if let Some(ref_path) = comm_channel_ref.as_deref()
            && comm_channel_obj.is_none()
        {
            issues.push(LinProjectionIssue {
                code: "LIN_DANGLING_COMM_REF".into(),
                object_path: ch_obj.path.clone(),
                message: crate::product_message!(
                    "backend.lin.projection.dangling_reference",
                    "target" => ref_path
                ),
            });
        }
        if let Some(ref_path) = lin_trcv_ref.as_deref()
            && !obj_by_path.contains_key(ref_path)
        {
            issues.push(LinProjectionIssue {
                code: "LIN_DANGLING_TRCV_REF".into(),
                object_path: ch_obj.path.clone(),
                message: crate::product_message!(
                    "backend.lin.projection.dangling_reference",
                    "target" => ref_path
                ),
            });
        }

        let lin_channel_id = lin_channel_obj
            .and_then(|o| field_lexeme(&fields_by_obj, &o.object_id, "/LinChannelId"))
            .and_then(|v| v.parse::<u16>().ok());
        let baudrate = lin_channel_obj
            .and_then(|o| field_lexeme(&fields_by_obj, &o.object_id, "/LinChannelBaudRate"))
            .and_then(|v| v.parse::<u32>().ok());
        let wakeup_support = lin_channel_obj
            .and_then(|o| field_lexeme(&fields_by_obj, &o.object_id, "/LinChannelWakeupSupport"))
            .map(|v| matches!(v, "true" | "1"));
        let comm_channel_id = comm_channel_obj
            .and_then(|o| field_lexeme(&fields_by_obj, &o.object_id, "/ComMChannelId"))
            .and_then(|v| v.parse::<u8>().ok());
        let lin_sm_channel_path = comm_channel_ref
            .as_deref()
            .and_then(|c| linsm_by_comm_ref.get(c))
            .map(|o| o.path.clone());

        // Determine node role from LinIfNodeType choice container OR LinChannel/LinNodeType
        let lin_if_children = children_by_parent
            .get(ch_obj.object_id.as_str())
            .cloned()
            .unwrap_or_default();
        let node_type_container = lin_if_children.iter().find(|k| {
            k.definition_id
                .as_deref()
                .is_some_and(|d| d.ends_with("/LinIfNodeType"))
        });
        let role_from_linif = node_type_container.and_then(|nt| {
            let sub = children_by_parent.get(nt.object_id.as_str())?;
            if sub.iter().any(|k| {
                k.definition_id
                    .as_deref()
                    .is_some_and(|d| d.ends_with("/LinIfMaster"))
            }) {
                Some(LinNodeRole::Master)
            } else if sub.iter().any(|k| {
                k.definition_id
                    .as_deref()
                    .is_some_and(|d| d.ends_with("/LinIfSlave"))
            }) {
                Some(LinNodeRole::Slave)
            } else {
                None
            }
        });
        let role_from_lin = lin_channel_obj
            .and_then(|o| field_lexeme(&fields_by_obj, &o.object_id, "/LinNodeType"))
            .and_then(|v| match v {
                "MASTER" => Some(LinNodeRole::Master),
                "SLAVE" => Some(LinNodeRole::Slave),
                _ => None,
            });
        let role = role_from_linif
            .or(role_from_lin)
            .unwrap_or(LinNodeRole::Unknown);

        // Project LinIfFrames belonging to this channel
        let mut frames: Vec<LinFrameProjection> = Vec::new();
        let mut frame_by_path: BTreeMap<String, usize> = BTreeMap::new();
        let mut has_unknown_frame_type = false;

        for frame_obj in lin_if_children.iter().filter(|k| {
            k.definition_id
                .as_deref()
                .is_some_and(|d| d.ends_with("/LinIfFrame"))
        }) {
            let frame_id = field_lexeme(&fields_by_obj, &frame_obj.object_id, "/LinIfFrameId")
                .and_then(|v| v.parse::<u8>().ok());
            let pid = frame_id.and_then(compute_lin_pid);
            let frame_type = field_lexeme(&fields_by_obj, &frame_obj.object_id, "/LinIfFrameType")
                .unwrap_or("UNKNOWN")
                .to_owned();
            let checksum_model =
                field_lexeme(&fields_by_obj, &frame_obj.object_id, "/LinIfChecksumType")
                    .unwrap_or("UNKNOWN")
                    .to_owned();
            let is_diagnostic = matches!(frame_type.as_str(), "MRF" | "SRF");
            if !matches!(frame_type.as_str(), "UNCONDITIONAL" | "MRF" | "SRF") {
                has_unknown_frame_type = true;
                issues.push(LinProjectionIssue {
                    code: "LIN_UNKNOWN_FRAME_TYPE".into(),
                    object_path: frame_obj.path.clone(),
                    message: crate::product_message!(
                        "backend.lin.projection.unknown_frame_type",
                        "frame" => &frame_obj.short_name,
                        "kind" => &frame_type
                    ),
                });
            }

            let mut direction = match frame_type.as_str() {
                "MRF" => "TX".to_owned(),
                "SRF" => "RX".to_owned(),
                _ => "UNKNOWN".to_owned(),
            };
            let mut pdu_ref: Option<String> = None;
            let mut tx_pdu_id: Option<u16> = None;

            if let Some(dir_parent) = children_by_parent
                .get(frame_obj.object_id.as_str())
                .and_then(|kids| {
                    kids.iter().find(|k| {
                        k.definition_id
                            .as_deref()
                            .is_some_and(|d| d.ends_with("/LinIfPduDirection"))
                    })
                })
                && let Some(dir_kids) = children_by_parent.get(dir_parent.object_id.as_str())
            {
                if let Some(tx_obj) = dir_kids.iter().find(|k| {
                    k.definition_id
                        .as_deref()
                        .is_some_and(|d| d.ends_with("/LinIfTxPdu"))
                }) {
                    direction = "TX".to_owned();
                    pdu_ref = field_ref(&fields_by_obj, &tx_obj.object_id, "/LinIfTxPduRef")
                        .map(str::to_owned);
                    tx_pdu_id = field_lexeme(&fields_by_obj, &tx_obj.object_id, "/LinIfTxPduId")
                        .and_then(|v| v.parse::<u16>().ok());
                } else if let Some(rx_obj) = dir_kids.iter().find(|k| {
                    k.definition_id
                        .as_deref()
                        .is_some_and(|d| d.ends_with("/LinIfRxPdu"))
                }) {
                    direction = "RX".to_owned();
                    pdu_ref = field_ref(&fields_by_obj, &rx_obj.object_id, "/LinIfRxPduRef")
                        .map(str::to_owned);
                } else if dir_kids.iter().any(|k| {
                    k.definition_id
                        .as_deref()
                        .is_some_and(|d| d.ends_with("/LinIfInternalPdu"))
                }) {
                    direction = "INTERNAL".to_owned();
                }
            }

            let pdu_obj = pdu_ref.as_deref().and_then(|p| obj_by_path.get(p).copied());
            let pdu_resolved = if is_diagnostic && pdu_ref.is_none() {
                true // MRF / SRF without explicit PDU is valid, never report broken link!
            } else {
                pdu_obj.is_some()
            };
            if let Some(ref_path) = pdu_ref.as_deref()
                && pdu_obj.is_none()
            {
                issues.push(LinProjectionIssue {
                    code: "LIN_DANGLING_PDU_REF".into(),
                    object_path: frame_obj.path.clone(),
                    message: crate::product_message!(
                        "backend.lin.projection.dangling_reference",
                        "target" => ref_path
                    ),
                });
            }

            let length = if is_diagnostic {
                Some(8)
            } else {
                pdu_obj
                    .and_then(|o| field_lexeme(&fields_by_obj, &o.object_id, "/PduLength"))
                    .and_then(|v| v.parse::<u8>().ok())
                    .or_else(|| {
                        field_lexeme(&fields_by_obj, &frame_obj.object_id, "/LinIfLength")
                            .and_then(|v| v.parse::<u8>().ok())
                    })
            };

            let idx = frames.len();
            frame_by_path.insert(frame_obj.path.clone(), idx);
            frames.push(LinFrameProjection {
                path: frame_obj.path.clone(),
                short_name: frame_obj.short_name.clone(),
                frame_id,
                pid,
                frame_type,
                is_diagnostic,
                direction,
                length,
                checksum_model,
                pdu_ref,
                pdu_resolved,
                tx_pdu_id,
                publisher_node: None, // Never synthesize from short names!
                referencing_slots: Vec::new(),
            });
        }

        // Project LinIfScheduleTables belonging to this channel
        let mut schedules: Vec<LinScheduleTableProjection> = Vec::new();
        let mut seen_handles: BTreeSet<u8> = BTreeSet::new();
        let mut has_duplicate_handles = false;

        let mut sched_objs: Vec<&ObjectProjection> = lin_if_children
            .iter()
            .copied()
            .filter(|k| {
                k.definition_id
                    .as_deref()
                    .is_some_and(|d| d.ends_with("/LinIfScheduleTable"))
            })
            .collect();
        sched_objs.sort_by_key(|o| {
            (
                field_lexeme(&fields_by_obj, &o.object_id, "/LinIfScheduleTableIndex")
                    .and_then(|v| v.parse::<u16>().ok())
                    .unwrap_or(u16::MAX),
                o.short_name.as_str(),
            )
        });

        for sched_obj in sched_objs {
            let handle = field_lexeme(
                &fields_by_obj,
                &sched_obj.object_id,
                "/LinIfScheduleTableIndex",
            )
            .and_then(|v| v.parse::<u8>().ok());
            if let Some(h) = handle
                && !seen_handles.insert(h)
            {
                has_duplicate_handles = true;
                issues.push(LinProjectionIssue {
                    code: "LIN_DUPLICATE_SCHEDULE_HANDLE".into(),
                    object_path: sched_obj.path.clone(),
                    message: crate::product_message!(
                        "backend.lin.projection.duplicate_schedule_handle",
                        "handle" => h.to_string()
                    ),
                });
            }
            let is_null_schedule = handle == Some(0);
            let run_mode = field_lexeme(&fields_by_obj, &sched_obj.object_id, "/LinIfRunMode")
                .unwrap_or("RUN_CONTINUOUS")
                .to_owned();
            let resume_position =
                field_lexeme(&fields_by_obj, &sched_obj.object_id, "/LinIfResumePosition")
                    .unwrap_or("START_FROM_BEGINNING")
                    .to_owned();

            let mut raw_entries: Vec<&ObjectProjection> = children_by_parent
                .get(sched_obj.object_id.as_str())
                .map(|kids| {
                    kids.iter()
                        .copied()
                        .filter(|k| {
                            k.definition_id
                                .as_deref()
                                .is_some_and(|d| d.ends_with("/LinIfEntry"))
                        })
                        .collect()
                })
                .unwrap_or_default();
            raw_entries.sort_by_key(|e| {
                (
                    field_lexeme(&fields_by_obj, &e.object_id, "/LinIfEntryIndex")
                        .and_then(|v| v.parse::<u16>().ok())
                        .unwrap_or(u16::MAX),
                    e.short_name.as_str(),
                )
            });

            let mut seen_entry_indices: BTreeSet<u16> = BTreeSet::new();
            let mut has_duplicate_entry_index = false;
            let mut has_dangling_entry_frame = false;
            let mut entries: Vec<LinScheduleEntryProjection> = Vec::new();
            let mut configured_duration_ms = 0.0f64;
            let mut quantized_duration_ms = 0.0f64;
            let mut has_quantized_total = main_period_ms.is_some();

            for (pos, entry_obj) in raw_entries.iter().enumerate() {
                let display_order = u32::try_from(pos + 1).unwrap_or(1);
                let entry_index =
                    field_lexeme(&fields_by_obj, &entry_obj.object_id, "/LinIfEntryIndex")
                        .and_then(|v| v.parse::<u16>().ok());
                if let Some(idx_val) = entry_index
                    && !seen_entry_indices.insert(idx_val)
                {
                    has_duplicate_entry_index = true;
                    issues.push(LinProjectionIssue {
                        code: "LIN_DUPLICATE_ENTRY_INDEX".into(),
                        object_path: entry_obj.path.clone(),
                        message: crate::product_message!(
                            "backend.lin.projection.duplicate_entry_index",
                            "index" => idx_val.to_string()
                        ),
                    });
                }

                let frame_ref = field_ref(&fields_by_obj, &entry_obj.object_id, "/LinIfFrameRef")
                    .map(str::to_owned);
                let frame_match = frame_ref
                    .as_deref()
                    .and_then(|p| frame_by_path.get(p).copied());
                let frame_resolved = frame_match.is_some();
                if let Some(ref_path) = frame_ref.as_deref()
                    && !frame_resolved
                {
                    has_dangling_entry_frame = true;
                    issues.push(LinProjectionIssue {
                        code: "LIN_DANGLING_FRAME_REF".into(),
                        object_path: entry_obj.path.clone(),
                        message: crate::product_message!(
                            "backend.lin.projection.dangling_reference",
                            "target" => ref_path
                        ),
                    });
                }

                let (frame_name, frame_id, frame_direction, frame_is_diagnostic) =
                    if let Some(fidx) = frame_match {
                        let f = &mut frames[fidx];
                        f.referencing_slots.push(LinFrameSlotRef {
                            schedule_table_path: sched_obj.path.clone(),
                            schedule_name: sched_obj.short_name.clone(),
                            entry_path: entry_obj.path.clone(),
                            slot_number: display_order,
                        });
                        (
                            Some(f.short_name.clone()),
                            f.frame_id,
                            Some(f.direction.clone()),
                            f.is_diagnostic,
                        )
                    } else {
                        (None, None, None, false)
                    };

                let delay_seconds_raw =
                    field_lexeme(&fields_by_obj, &entry_obj.object_id, "/LinIfDelay")
                        .map(str::to_owned);
                let delay_ms = delay_seconds_raw.as_deref().and_then(parse_seconds_to_ms);
                if let Some(d_ms) = delay_ms {
                    configured_duration_ms += d_ms;
                }
                let (effective_ticks, effective_delay_ms, is_quantized) =
                    match (delay_ms, main_period_ms) {
                        (Some(d_ms), Some(period)) if period > 0.0 && d_ms > 0.0 => {
                            let ticks = (d_ms / period).ceil().max(1.0) as u32;
                            let eff_ms = f64::from(ticks) * period;
                            quantized_duration_ms += eff_ms;
                            (Some(ticks), Some(eff_ms), (eff_ms - d_ms).abs() > 1e-6)
                        }
                        _ => {
                            has_quantized_total = false;
                            (None, None, false)
                        }
                    };

                entries.push(LinScheduleEntryProjection {
                    path: entry_obj.path.clone(),
                    short_name: entry_obj.short_name.clone(),
                    entry_index,
                    display_order,
                    frame_ref,
                    frame_name,
                    frame_id,
                    frame_direction,
                    frame_is_diagnostic,
                    frame_resolved,
                    delay_seconds_raw,
                    delay_ms,
                    effective_ticks,
                    effective_delay_ms,
                    is_quantized,
                    editable: false, // set below once table editability is computed
                });
            }

            let table_readonly_reason = if let Some(source) = projection
                .sources
                .iter()
                .find(|s| s.source_id == sched_obj.source_id && s.readonly)
            {
                Some(sched_obj.reason.clone().unwrap_or_else(||crate::product_message!("backend.arxml.projection.readonly_source","path" => source.path)))
            } else if is_null_schedule {
                Some(crate::product_message!(
                    "backend.lin.projection.readonly_null_schedule"
                ))
            } else if role == LinNodeRole::Slave {
                Some(crate::product_message!(
                    "backend.lin.projection.readonly_slave_channel"
                ))
            } else if role == LinNodeRole::Unknown {
                Some(crate::product_message!(
                    "backend.lin.projection.readonly_unknown_role"
                ))
            } else if has_duplicate_entry_index {
                Some(crate::product_message!(
                    "backend.lin.projection.readonly_duplicate_entry_index"
                ))
            } else if has_dangling_entry_frame {
                Some(crate::product_message!(
                    "backend.lin.projection.readonly_dangling_frame_ref"
                ))
            } else if has_duplicate_handles {
                Some(crate::product_message!(
                    "backend.lin.projection.readonly_duplicate_schedule_handle"
                ))
            } else if has_unknown_frame_type {
                Some(crate::product_message!(
                    "backend.lin.projection.readonly_unknown_frame_type"
                ))
            } else if resume_position == "CONTINUE_AT_IT_POINT" {
                Some(crate::product_message!(
                    "backend.lin.projection.readonly_resume_position"
                ))
            } else {
                None
            };
            let table_editable = table_readonly_reason.is_none();
            for entry in &mut entries {
                entry.editable = table_editable;
            }

            schedules.push(LinScheduleTableProjection {
                path: sched_obj.path.clone(),
                short_name: sched_obj.short_name.clone(),
                handle,
                is_null_schedule,
                run_mode,
                resume_position,
                editable: table_editable,
                readonly_reason: table_readonly_reason,
                configured_duration_ms,
                quantized_duration_ms: has_quantized_total.then_some(quantized_duration_ms),
                entries,
            });
        }

        let channel_readonly_reason = if role == LinNodeRole::Slave {
            Some(crate::product_message!(
                "backend.lin.projection.readonly_slave_channel"
            ))
        } else if role == LinNodeRole::Unknown {
            Some(crate::product_message!(
                "backend.lin.projection.readonly_unknown_role"
            ))
        } else if has_duplicate_handles {
            Some(crate::product_message!(
                "backend.lin.projection.readonly_duplicate_schedule_handle"
            ))
        } else if has_unknown_frame_type {
            Some(crate::product_message!(
                "backend.lin.projection.readonly_unknown_frame_type"
            ))
        } else {
            None
        };

        channels.push(LinChannelProjection {
            channel_key: format!("lin:{}", ch_obj.path),
            short_name: ch_obj.short_name.clone(),
            lin_if_channel_path: ch_obj.path.clone(),
            lin_channel_path: lin_channel_ref,
            lin_trcv_channel_path: lin_trcv_ref,
            comm_channel_path: comm_channel_ref,
            lin_sm_channel_path,
            lin_channel_id,
            comm_channel_id,
            baudrate,
            main_function_period_ms: main_period_ms,
            role,
            wakeup_support,
            editable: channel_readonly_reason.is_none(),
            readonly_reason: channel_readonly_reason,
            issues,
            frames,
            schedules,
        });
    }

    channels.sort_by(|a, b| a.lin_if_channel_path.cmp(&b.lin_if_channel_path));
    LinCommunicationProjection {
        workspace_revision,
        channels,
    }
}
