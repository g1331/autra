mod application;
mod bsw;
mod ecuc;
mod extract;
mod types;

pub(super) use application::render_application;
use bsw::render_bsw;
pub(super) use ecuc::render_ecuc;
pub(super) use extract::render_extract;
pub(super) use types::render_types;

use super::parse::{
    ParsedChannel, ParsedDbcBundle, ParsedMessage, ParsedSignal, ParsedSignalGroup, format_f64,
    parse_dbc_bundle,
};
use super::{DbcDirection, DbcProjectCreationPreview, DbcProjectCreationRequest, DbcTextInput};
use crate::Workspace;
use crate::arxml::{ProjectFilePreview, ProjectInput};
use crate::message::LocalizedText;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

const STANDARD_TYPES_XML: &str = include_str!("../../resources/templates/standard-ecu/types.arxml");
const STANDARD_COMPOSITION_XML: &str =
    include_str!("../../resources/templates/standard-ecu/composition.arxml");
const STANDARD_SERVICES_XML: &str =
    include_str!("../../resources/templates/standard-ecu/services.arxml");
const STANDARD_BSW_XML: &str = include_str!("../../resources/templates/standard-ecu/bsw.arxml");
const STANDARD_ECUC_XML: &str = include_str!("../../resources/templates/standard-ecu/ecuc.arxml");

const AUTOSAR_HEADER: &str = r#"<?xml version='1.0' encoding='utf-8'?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd">"#;

#[derive(Clone, Copy)]
pub(crate) struct ScalarTypeMeta {
    pub native: &'static str,
    pub com_enum: &'static str,
    pub bits: u16,
    pub encoding: &'static str,
    pub base_name: &'static str,
    pub app_name: &'static str,
    pub interface_name: &'static str,
}

pub(crate) const SCALAR_TYPES: &[ScalarTypeMeta] = &[
    ScalarTypeMeta {
        native: "uint8",
        com_enum: "UINT8",
        bits: 8,
        encoding: "NONE",
        base_name: "Base_uint8",
        app_name: "ApplicationUint8",
        interface_name: "Uint8Interface",
    },
    ScalarTypeMeta {
        native: "uint16",
        com_enum: "UINT16",
        bits: 16,
        encoding: "NONE",
        base_name: "Base_uint16",
        app_name: "ApplicationUint16",
        interface_name: "Uint16Interface",
    },
    ScalarTypeMeta {
        native: "uint32",
        com_enum: "UINT32",
        bits: 32,
        encoding: "NONE",
        base_name: "Base_uint32",
        app_name: "ApplicationUint32",
        interface_name: "Uint32Interface",
    },
    ScalarTypeMeta {
        native: "sint8",
        com_enum: "SINT8",
        bits: 8,
        encoding: "2C",
        base_name: "Base_sint8",
        app_name: "ApplicationSint8",
        interface_name: "Sint8Interface",
    },
    ScalarTypeMeta {
        native: "sint16",
        com_enum: "SINT16",
        bits: 16,
        encoding: "2C",
        base_name: "Base_sint16",
        app_name: "ApplicationSint16",
        interface_name: "Sint16Interface",
    },
    ScalarTypeMeta {
        native: "sint32",
        com_enum: "SINT32",
        bits: 32,
        encoding: "2C",
        base_name: "Base_sint32",
        app_name: "ApplicationSint32",
        interface_name: "Sint32Interface",
    },
    ScalarTypeMeta {
        native: "float32",
        com_enum: "FLOAT32",
        bits: 32,
        encoding: "IEEE754",
        base_name: "Base_float32",
        app_name: "ApplicationFloat32",
        interface_name: "Float32Interface",
    },
];

pub(crate) fn scalar_meta(native: &str) -> ScalarTypeMeta {
    SCALAR_TYPES
        .iter()
        .copied()
        .find(|meta| meta.native == native)
        .unwrap_or(SCALAR_TYPES[2])
}

#[derive(Clone)]
pub(super) struct PlannedSignal<'a> {
    pub(super) short_name: String,
    pub(super) source: &'a ParsedSignal,
    pub(super) meta: ScalarTypeMeta,
    pub(super) receive: bool,
    pub(super) cbk_handle_id: Option<u16>,
    pub(super) grouped: bool,
}

#[derive(Clone)]
pub(super) struct PlannedSignalGroup<'a> {
    pub(super) short_name: String,
    pub(super) app_record_name: String,
    pub(super) impl_record_name: String,
    pub(super) interface_name: String,
    pub(super) source: &'a ParsedSignalGroup,
    pub(super) receive: bool,
    pub(super) timeout_ms: u32,
    pub(super) cbk_handle_id: Option<u16>,
    pub(super) member_indices: Vec<usize>,
}

#[derive(Clone)]
pub(super) struct PlannedFrame<'a> {
    pub(super) short_name: String,
    pub(super) source: &'a ParsedMessage,
    pub(super) receive: bool,
    pub(super) can_if_handle: u16,
    pub(super) pdur_handle: u16,
    pub(super) signals: Vec<PlannedSignal<'a>>,
    pub(super) signal_groups: Vec<PlannedSignalGroup<'a>>,
}

#[derive(Clone)]
pub(super) struct PlannedChannel<'a> {
    pub(super) index: usize,
    pub(super) cluster_name: String,
    pub(super) comm_name: String,
    pub(super) can_controller_extract_name: String,
    pub(super) can_connector_extract_name: String,
    pub(super) ecuc_controller_name: String,
    pub(super) rx_hoh_name: String,
    pub(super) tx_hoh_name: String,
    pub(super) tx_buffer_name: String,
    pub(super) source: &'a ParsedChannel,
    pub(super) dbc_ecu_node: Option<&'a str>,
    pub(super) frames: Vec<PlannedFrame<'a>>,
}

pub(crate) struct NameAllocator {
    used: BTreeSet<String>,
    next_suffix: BTreeMap<String, usize>,
}

impl NameAllocator {
    pub(crate) fn new(reserved: &[&str]) -> Self {
        let used = reserved
            .iter()
            .map(|name| name.to_ascii_lowercase())
            .collect();
        Self {
            used,
            next_suffix: BTreeMap::new(),
        }
    }

    pub(crate) fn reserve(&mut self, name: &str) {
        self.used.insert(name.to_ascii_lowercase());
    }

    pub(crate) fn allocate(&mut self, preferred: &str, fallback_prefix: &str) -> String {
        self.allocate_matching(preferred, fallback_prefix, |_| true)
    }

    fn allocate_matching(
        &mut self,
        preferred: &str,
        fallback_prefix: &str,
        mut claim: impl FnMut(&str) -> bool,
    ) -> String {
        let base = sanitize_short_name(preferred, fallback_prefix);
        let key = base.to_ascii_lowercase();
        if !self.used.contains(&key) && claim(&base) {
            self.used.insert(key);
            return base;
        }
        // Reservations only grow. Repeated names can resume after the last
        // successful suffix, still checking explicit inputs such as Value_2.
        let suffix = self.next_suffix.entry(key).or_insert(2);
        loop {
            let tail = format!("_{suffix}");
            *suffix += 1;
            let trimmed = &base[..base.len().min(100 - tail.len())];
            let candidate = format!("{trimmed}{tail}");
            let key = candidate.to_ascii_lowercase();
            if !self.used.contains(&key) && claim(&candidate) {
                self.used.insert(key);
                return candidate;
            }
        }
    }
}

/// Sibling names emitted from different DBC identifiers must be claimed
/// together before any renderer writes references to them.
#[derive(Default)]
struct ObjectNames(BTreeSet<String>);

impl ObjectNames {
    fn claim(&mut self, name: &str, siblings: &[(&str, &str)]) -> bool {
        let keys = siblings
            .iter()
            .map(|(parent, suffix)| format!("{parent}/{name}{suffix}").to_ascii_lowercase());
        if keys.clone().any(|key| self.0.contains(&key)) {
            return false;
        }
        self.0.extend(keys);
        true
    }
}

const FRAME_OBJECTS: &[(&str, &str)] = &[
    ("Extract", "Frame"),
    ("Extract", "Pdu"),
    ("Routes", ""),
    ("Routes", "Source"),
    ("Routes", "Destination"),
    ("Channel", "Trigger"),
    ("Channel", "PduTrigger"),
    ("Com", "Pdu"),
];
const SIGNAL_OBJECTS: &[(&str, &str)] = &[
    ("Extract", "Signal"),
    ("Extract", "SystemSignal"),
    ("Channel", "SignalTrigger"),
    ("Com", ""),
];
const GROUP_OBJECTS: &[(&str, &str)] = &[
    ("Extract", "Group"),
    ("Extract", "SystemGroup"),
    ("Com", ""),
];

fn is_c_keyword(name: &str) -> bool {
    matches!(
        name,
        "auto"
            | "break"
            | "case"
            | "char"
            | "const"
            | "continue"
            | "default"
            | "do"
            | "double"
            | "else"
            | "enum"
            | "extern"
            | "float"
            | "for"
            | "goto"
            | "if"
            | "inline"
            | "int"
            | "long"
            | "register"
            | "restrict"
            | "return"
            | "short"
            | "signed"
            | "sizeof"
            | "static"
            | "struct"
            | "switch"
            | "typedef"
            | "union"
            | "unsigned"
            | "void"
            | "volatile"
            | "while"
    )
}

pub(super) fn sanitize_short_name(raw: &str, prefix: &str) -> String {
    let mut out = String::with_capacity(raw.len() + prefix.len() + 1);
    let mut prev_underscore = false;
    for byte in raw.bytes() {
        if byte.is_ascii_alphanumeric() {
            out.push(char::from(byte));
            prev_underscore = false;
        } else if matches!(byte, b'_' | b'-' | b' ' | b'.') && !out.is_empty() && !prev_underscore {
            out.push('_');
            prev_underscore = true;
        }
    }
    while out.ends_with('_') {
        out.pop();
    }
    if out.is_empty() || !out.bytes().next().is_some_and(|b| b.is_ascii_alphabetic()) {
        out = if out.is_empty() {
            prefix.to_owned()
        } else {
            format!("{prefix}_{out}")
        };
    }
    if is_c_keyword(&out) {
        out.push_str("_Sig");
    }
    if out.len() > 96 {
        out.truncate(96);
        while out.ends_with('_') {
            out.pop();
        }
    }
    out
}

/// A validated preview and its matching workspace. Keep them private and
/// consume them together so publication cannot mix revisions.
pub struct PreparedDbcProject {
    preview: DbcProjectCreationPreview,
    workspace: Workspace,
}

impl PreparedDbcProject {
    fn publish_matching(
        self,
        preview: &DbcProjectCreationPreview,
    ) -> Result<Workspace, LocalizedText> {
        if preview.project != self.preview.project {
            return Err(crate::product_message!(
                "backend.arxml.project.creation_preview_changed"
            ));
        }
        self.publish().map(|(_, workspace)| workspace)
    }

    pub fn publish(self) -> Result<(DbcProjectCreationPreview, Workspace), LocalizedText> {
        let workspace = crate::arxml::publish_preview(&self.preview.project, self.workspace)?;
        Ok((self.preview, workspace))
    }
}

/// Preview creating a validated R24-11 AUTOSAR project from `.dbc` files on disk.
pub fn preview_dbc_project_creation(
    request: &DbcProjectCreationRequest,
) -> Result<DbcProjectCreationPreview, LocalizedText> {
    Ok(prepare_from_disk(request)?.preview)
}

fn prepare_from_disk(
    request: &DbcProjectCreationRequest,
) -> Result<PreparedDbcProject, LocalizedText> {
    if !crate::arxml::valid_name(&request.name) {
        return Err(crate::product_message!(
            "backend.arxml.project.project_name_constraints"
        ));
    }
    let ecu_node = request.ecu_node.trim();
    if ecu_node.is_empty() {
        return Err(crate::product_message!("backend.dbc.ecu_node_required"));
    }
    let session =
        super::DbcImportSession::read(&request.channels, request.encoding.unwrap_or_default())?;
    session.prepare(request)
}

impl super::DbcImportSession {
    /// Build a validated preview from this immutable parsed snapshot.
    pub fn preview(
        &self,
        request: &DbcProjectCreationRequest,
    ) -> Result<DbcProjectCreationPreview, LocalizedText> {
        Ok(self.prepare(request)?.preview)
    }

    /// Prepare a one-shot import from this immutable session.
    pub fn prepare(
        &self,
        request: &DbcProjectCreationRequest,
    ) -> Result<PreparedDbcProject, LocalizedText> {
        if !crate::arxml::valid_name(&request.name) {
            return Err(crate::product_message!(
                "backend.arxml.project.project_name_constraints"
            ));
        }
        let ecu_node = request.ecu_node.trim();
        if ecu_node.is_empty() {
            return Err(crate::product_message!("backend.dbc.ecu_node_required"));
        }
        if request.channels != self.channels
            || request.encoding.unwrap_or_default() != self.encoding
        {
            return Err(crate::product_message!(
                "backend.arxml.project.creation_preview_changed"
            ));
        }
        let inputs = &self.inputs;
        let encoding = self.encoding;
        let bundle = self.bundle(Some(ecu_node))?;
        if !bundle.report.conflicts.is_empty() {
            let mut messages = vec![crate::product_message!(
                "backend.dbc.import_blocked_by_conflicts",
                "count" => bundle.report.conflicts.len()
            )];
            messages.extend(
                bundle
                    .report
                    .conflicts
                    .iter()
                    .map(|item| item.message.clone()),
            );
            return Err(LocalizedText::messages(messages));
        }
        if !bundle.report.can_import {
            return Err(crate::product_message!(
                "backend.dbc.finding.no_mapped_signals",
                "ecu" => ecu_node
            ));
        }

        let files = build_arxml_files(&request.name, ecu_node, &bundle)?;
        let project_inputs = files
            .iter()
            .map(|file| ProjectInput {
                path: file.path.clone(),
                role_hint: "source".into(),
            })
            .collect();

        let mut digest = Sha256::new();
        digest.update(b"dbc-import-v1\0");
        digest.update(ecu_node.as_bytes());
        digest.update(b"\0");
        digest.update(encoding.as_str().as_bytes());
        for input in inputs {
            digest.update((input.channel_name.len() as u64).to_le_bytes());
            digest.update(input.channel_name.as_bytes());
            digest.update((input.bytes.len() as u64).to_le_bytes());
            digest.update(&input.bytes);
        }
        let salt = hex::encode(digest.finalize());

        let (project, workspace) = crate::arxml::build_and_validate_preview(
            Path::new(&request.directory),
            &request.name,
            "dbc-import",
            files,
            project_inputs,
            crate::integration::PROFILE.into(),
            &salt,
        )?;

        Ok(PreparedDbcProject {
            workspace,
            preview: DbcProjectCreationPreview {
                request: request.clone(),
                inspection: bundle.report,
                project,
            },
        })
    }

    /// Validate and publish using the same immutable parsed source snapshot.
    pub fn create(&self, preview: &DbcProjectCreationPreview) -> Result<Workspace, LocalizedText> {
        self.prepare(&preview.request)?.publish_matching(preview)
    }
}

/// Atomically publish and open a previously previewed DBC-imported project.
pub fn create_dbc_project_previewed(
    preview: &DbcProjectCreationPreview,
) -> Result<Workspace, LocalizedText> {
    prepare_from_disk(&preview.request)?.publish_matching(preview)
}

/// Generate in-memory ARXML project files from in-memory DBC inputs (useful for tests/tooling).
pub fn generate_dbc_project_files(
    project_name: &str,
    ecu_node: &str,
    inputs: &[DbcTextInput],
) -> Result<(Vec<ProjectFilePreview>, super::DbcInspectionReport), LocalizedText> {
    if !crate::arxml::valid_name(project_name) {
        return Err(crate::product_message!(
            "backend.arxml.project.project_name_constraints"
        ));
    }
    let bundle = parse_dbc_bundle(inputs, Some(ecu_node))?;
    if !bundle.report.conflicts.is_empty() || !bundle.report.can_import {
        let mut messages = vec![crate::product_message!(
            "backend.dbc.import_blocked_by_conflicts",
            "count" => bundle.report.conflicts.len()
        )];
        messages.extend(
            bundle
                .report
                .conflicts
                .iter()
                .map(|item| item.message.clone()),
        );
        return Err(LocalizedText::messages(messages));
    }
    let files = build_arxml_files(project_name, ecu_node, &bundle)?;
    Ok((files, bundle.report))
}

fn build_arxml_files(
    project_name: &str,
    ecu_node: &str,
    bundle: &ParsedDbcBundle,
) -> Result<Vec<ProjectFilePreview>, LocalizedText> {
    let planned = plan_channels(bundle, Some(project_name))?;
    if planned.is_empty() {
        return Err(crate::product_message!(
            "backend.dbc.finding.no_mapped_signals",
            "ecu" => ecu_node
        ));
    }
    let (diag_req_id, diag_resp_id) = pick_diagnostic_ids(&planned[0]);
    let tx_period_ms = bundle.report.ecu_tx_period_ms;

    let extract = render_extract(project_name, ecu_node, &planned, diag_req_id, diag_resp_id);
    let types = render_types(&planned);
    let application = render_application(&planned, tx_period_ms);
    let composition = STANDARD_COMPOSITION_XML.to_owned();
    let bsw = render_bsw(&planned, tx_period_ms)?;
    let ecuc = render_ecuc(&planned, tx_period_ms, diag_req_id, diag_resp_id)?;
    let services = STANDARD_SERVICES_XML.to_owned();

    Ok(vec![
        ProjectFilePreview {
            path: "extract.arxml".into(),
            contents: extract,
        },
        ProjectFilePreview {
            path: "types.arxml".into(),
            contents: types,
        },
        ProjectFilePreview {
            path: "application.arxml".into(),
            contents: application,
        },
        ProjectFilePreview {
            path: "composition.arxml".into(),
            contents: composition,
        },
        ProjectFilePreview {
            path: "bsw.arxml".into(),
            contents: bsw,
        },
        ProjectFilePreview {
            path: "ecuc.arxml".into(),
            contents: ecuc,
        },
        ProjectFilePreview {
            path: "services.arxml".into(),
            contents: services,
        },
    ])
}

pub(super) fn plan_channels<'a>(
    bundle: &'a ParsedDbcBundle,
    project_name: Option<&str>,
) -> Result<Vec<PlannedChannel<'a>>, LocalizedText> {
    let mut objects = ObjectNames::default();
    for name in ["DiagRequest", "DiagResponse"] {
        objects.claim(name, FRAME_OBJECTS);
    }
    for name in project_name.into_iter().chain(["ReferenceExtract"]) {
        objects.claim(name, &[("Extract", "")]);
    }
    let mut cluster_names = NameAllocator::new(&["ReferenceExtract", "Extract"]);
    let mut frame_names = NameAllocator::new(&[
        "DiagRequest",
        "DiagResponse",
        "Config",
        "General",
        "Handles",
        "TransmitBuffer",
        "RxGroup",
        "Rx",
        "Tx",
    ]);
    let mut signal_names = NameAllocator::new(&[
        "ApplicationValue",
        "DiagRequest",
        "DiagResponse",
        "RxGroup",
        "Rx",
        "Tx",
        "Reception",
        "Timeout",
        "Periodic",
        "ServerReadData",
        "Behavior",
    ]);
    let mut type_names = NameAllocator::new(&[
        "ApplicationTypes",
        "Dcm_DataElement_ApplicationValueType",
        "DataServices_ApplicationValue",
    ]);
    for meta in SCALAR_TYPES {
        type_names.reserve(meta.base_name);
        type_names.reserve(meta.native);
        type_names.reserve(meta.app_name);
        type_names.reserve(meta.interface_name);
    }

    let mut rx_canif_handle = 0u16;
    let mut tx_canif_handle = 0u16;
    let mut pdur_handle = 0u16;
    let mut cbk_handle = 0u16;

    let mut planned = Vec::new();
    for channel in &bundle.channels {
        let mut frames = Vec::new();
        for msg in &channel.messages {
            if msg.direction == DbcDirection::Ignored {
                continue;
            }
            let receive = msg.direction == DbcDirection::Rx;
            let mapped_sigs: Vec<&ParsedSignal> = msg
                .signals
                .iter()
                .filter(|sig| sig.supported && sig.direction == msg.direction)
                .collect();
            if mapped_sigs.is_empty() {
                continue;
            }
            let frame_short = frame_names.allocate_matching(&msg.name, "Frame", |name| {
                objects.claim(name, FRAME_OBJECTS)
            });
            let can_if_handle = if receive {
                let h = rx_canif_handle;
                rx_canif_handle = rx_canif_handle.checked_add(1).ok_or_else(|| {
                    crate::product_message!("backend.dbc.handle_capacity_exceeded")
                })?;
                h
            } else {
                let h = tx_canif_handle;
                tx_canif_handle = tx_canif_handle.checked_add(1).ok_or_else(|| {
                    crate::product_message!("backend.dbc.handle_capacity_exceeded")
                })?;
                h
            };
            let route_handle = pdur_handle;
            pdur_handle = pdur_handle
                .checked_add(1)
                .ok_or_else(|| crate::product_message!("backend.dbc.handle_capacity_exceeded"))?;

            let grouped_names: BTreeSet<&str> = msg
                .signal_groups
                .iter()
                .flat_map(|g| g.signal_names.iter().map(String::as_str))
                .collect();

            let mut signals = Vec::with_capacity(mapped_sigs.len());
            for sig in mapped_sigs {
                let sig_short = signal_names.allocate_matching(&sig.name, "Signal", |name| {
                    objects.claim(name, SIGNAL_OBJECTS)
                });
                let meta = scalar_meta(sig.native_type.unwrap_or("uint32"));
                let grouped = grouped_names.contains(sig.name.as_str());
                let sig_cbk = if receive && !grouped {
                    let h = cbk_handle;
                    cbk_handle = cbk_handle.checked_add(1).ok_or_else(|| {
                        crate::product_message!("backend.dbc.handle_capacity_exceeded")
                    })?;
                    Some(h)
                } else {
                    None
                };
                signals.push(PlannedSignal {
                    short_name: sig_short,
                    source: sig,
                    meta,
                    receive,
                    cbk_handle_id: sig_cbk,
                    grouped,
                });
            }

            let mut signal_groups = Vec::with_capacity(msg.signal_groups.len());
            for group in &msg.signal_groups {
                let member_indices: Vec<usize> = group
                    .signal_names
                    .iter()
                    .filter_map(|member_name| {
                        signals.iter().position(|s| s.source.name == *member_name)
                    })
                    .collect();
                if member_indices.len() != group.signal_names.len() || member_indices.is_empty() {
                    continue;
                }
                let group_short =
                    signal_names.allocate_matching(&group.name, "SignalGroup", |name| {
                        objects.claim(name, GROUP_OBJECTS)
                    });
                let app_record_name =
                    type_names.allocate(&format!("Application{group_short}Record"), "AppRecord");
                let impl_record_name =
                    type_names.allocate(&format!("{group_short}Record"), "Record");
                let interface_name =
                    type_names.allocate(&format!("{group_short}Interface"), "GroupInterface");
                let timeout_ms = if receive {
                    member_indices
                        .iter()
                        .map(|&idx| signals[idx].source.timeout_ms)
                        .filter(|ms| *ms > 0)
                        .min()
                        .unwrap_or(0)
                } else {
                    0
                };
                let group_cbk = if receive {
                    let h = cbk_handle;
                    cbk_handle = cbk_handle.checked_add(1).ok_or_else(|| {
                        crate::product_message!("backend.dbc.handle_capacity_exceeded")
                    })?;
                    Some(h)
                } else {
                    None
                };
                signal_groups.push(PlannedSignalGroup {
                    short_name: group_short,
                    app_record_name,
                    impl_record_name,
                    interface_name,
                    source: group,
                    receive,
                    timeout_ms,
                    cbk_handle_id: group_cbk,
                    member_indices,
                });
            }

            frames.push(PlannedFrame {
                short_name: frame_short,
                source: msg,
                receive,
                can_if_handle,
                pdur_handle: route_handle,
                signals,
                signal_groups,
            });
        }
        if frames.is_empty() {
            continue;
        }
        let index = planned.len();
        let cluster_name =
            cluster_names.allocate_matching(&channel.channel_name, "CanCluster", |name| {
                objects.claim(name, &[("Extract", "")])
            });
        let suffix = if index == 0 {
            String::new()
        } else {
            index.to_string()
        };
        planned.push(PlannedChannel {
            index,
            cluster_name,
            comm_name: format!("Host{suffix}"),
            can_controller_extract_name: format!("CanController{suffix}"),
            can_connector_extract_name: format!("CanConnector{suffix}"),
            ecuc_controller_name: format!("Controller{suffix}"),
            rx_hoh_name: format!("Receive{suffix}"),
            tx_hoh_name: format!("Transmit{suffix}"),
            tx_buffer_name: format!("TransmitBuffer{suffix}"),
            source: channel,
            dbc_ecu_node: None,
            frames,
        });
    }
    Ok(planned)
}

fn pick_diagnostic_ids(ch0: &PlannedChannel<'_>) -> (u32, u32) {
    let used_rx: BTreeSet<u32> = ch0
        .frames
        .iter()
        .filter(|frame| frame.receive && !frame.source.extended)
        .map(|frame| frame.source.can_id)
        .collect();
    let used_tx: BTreeSet<u32> = ch0
        .frames
        .iter()
        .filter(|frame| !frame.receive && !frame.source.extended)
        .map(|frame| frame.source.can_id)
        .collect();

    let pick = |preferred: u32, forbidden: &BTreeSet<u32>, avoid: Option<u32>| -> u32 {
        if !forbidden.contains(&preferred) && avoid != Some(preferred) {
            return preferred;
        }
        for id in (0x700..=0x7FF).chain((0x600..0x700).rev()).chain(1..0x600) {
            if !forbidden.contains(&id) && avoid != Some(id) {
                return id;
            }
        }
        preferred
    };
    let req = pick(0x700, &used_rx, None);
    let resp = pick(0x708, &used_tx, Some(req));
    (req, resp)
}

pub(crate) fn xml_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if c.is_control() && !matches!(c, '\t' | '\n' | '\r') => {}
            c => out.push(c),
        }
    }
    out
}

pub(crate) fn admin_data_block(indent: &str, entries: &[(&str, String)]) -> String {
    if entries.is_empty() {
        return String::new();
    }
    let mut xml =
        format!("{indent}<ADMIN-DATA>\n{indent}  <SDGS>\n{indent}    <SDG GID=\"DbcSource\">\n");
    for (key, value) in entries {
        xml.push_str(&format!(
            "{indent}      <SD GID=\"{key}\">{}</SD>\n",
            xml_escape(value)
        ));
    }
    xml.push_str(&format!(
        "{indent}    </SDG>\n{indent}  </SDGS>\n{indent}</ADMIN-DATA>\n"
    ));
    xml
}

pub(crate) fn format_seconds(ms: u32) -> String {
    if ms == 0 {
        return "0".to_owned();
    }
    let whole = ms / 1000;
    let frac = ms % 1000;
    if frac == 0 {
        whole.to_string()
    } else {
        let mut frac_str = format!("{frac:03}");
        while frac_str.ends_with('0') {
            frac_str.pop();
        }
        format!("{whole}.{frac_str}")
    }
}
