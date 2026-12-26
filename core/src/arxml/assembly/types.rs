use crate::{LocalizedText, integration::PlanDiagnostic, model::SavePreviewFile};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct AssemblyProjection {
    pub revision: String,
    pub read_only_reason: Option<LocalizedText>,
    pub compositions: Vec<String>,
    pub instances: Vec<SwcInstance>,
    pub types: Vec<SwcType>,
    pub interfaces: Vec<PortInterface>,
    pub ports: Vec<SwcPort>,
    pub connectors: Vec<SwcConnector>,
    pub tasks: Vec<AssemblyTask>,
    pub events: Vec<InstanceEvent>,
    pub timing_sources: Vec<String>,
    pub generation_diagnostics: Vec<PlanDiagnostic>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct SwcInstance {
    pub composition: String,
    pub path: String,
    pub file: String,
    pub type_path: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct SwcType {
    pub path: String,
    pub file: String,
    pub kind: String,
    pub supports_multiple_instantiation: Option<bool>,
    pub instances: Vec<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct PortInterface {
    pub path: String,
    pub kind: String,
    pub members: Vec<InterfaceMember>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct InterfaceMember {
    pub path: String,
    pub data_type: Option<String>,
    pub queued: bool,
    pub arguments: Vec<OperationArgument>,
    pub errors: Vec<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct OperationArgument {
    pub path: String,
    pub direction: String,
    pub data_type: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct PortEndpoint {
    pub context: String,
    pub port: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct SwcPort {
    pub endpoint: PortEndpoint,
    pub composition: String,
    pub direction: String,
    pub interface: String,
    pub specs: Vec<PortSpec>,
    pub connections: Vec<String>,
    pub read_only_reason: Option<LocalizedText>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct PortSpec {
    pub kind: String,
    pub member: String,
    pub queue_length: Option<u32>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct SwcConnector {
    pub interface: Option<String>,
    pub interface_kind: Option<String>,
    pub path: String,
    pub composition: String,
    pub delegation: bool,
    pub from: PortEndpoint,
    pub to: PortEndpoint,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct AssemblyTask {
    pub path: String,
    pub extended: bool,
    pub os_events: Vec<String>,
    pub reserved_positions: Vec<u32>,
    pub priority: Option<u32>,
    pub is_owner: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum EventBindingMode {
    MustBind,
    DirectlyInvoked,
    NeedsConfirmation,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CompatibleTimingSource {
    pub source: String,
    pub os_event: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct CompatibleTaskOption {
    pub task: String,
    pub os_events: Vec<String>,
    pub timing_sources: Vec<CompatibleTimingSource>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct InstanceEvent {
    pub instance: String,
    pub event: String,
    pub kind: String,
    pub runnable: String,
    pub period_seconds: Option<String>,
    pub source_port: Option<String>,
    pub member: Option<String>,
    pub owner: Option<String>,
    pub mapping: Option<String>,
    pub state: BindingState,
    pub task: Option<String>,
    pub os_event: Option<String>,
    pub position: Option<u32>,
    pub timing_source: Option<String>,
    pub binding_mode: EventBindingMode,
    pub compatible_tasks: Vec<String>,
    pub compatible_task_options: Vec<CompatibleTaskOption>,
    pub can_create_compatible_task: bool,
    pub can_configure_in_os: bool,
    pub compatibility_reason: Option<LocalizedText>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum BindingState {
    Bound,
    Unbound,
    Unknown,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct AssemblyCandidate {
    pub generation_diagnostics: Option<Vec<PlanDiagnostic>>,
    pub endpoint: PortEndpoint,
    pub status: ConnectionStatus,
    pub object_path: String,
    pub reason: Option<LocalizedText>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ConnectionStatus {
    Connectable,
    Connected,
    Blocked,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ConnectionQuery {
    pub composition: String,
    pub delegation: bool,
    pub from: PortEndpoint,
    pub replace: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct SwcConnectionEdit {
    pub query: ConnectionQuery,
    pub to: PortEndpoint,
    pub name: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct PortAddition {
    pub type_path: String,
    pub name: String,
    pub provided: bool,
    pub interface: String,
    pub queue_lengths: std::collections::BTreeMap<String, u32>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct EventBinding {
    pub instance: String,
    pub event: String,
    pub task: String,
    pub os_event: Option<String>,
    pub position: u32,
    pub timing_source: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum AssemblyChange {
    AddInstance {
        composition: String,
        name: String,
        #[serde(rename = "typePath")]
        type_path: String,
    },
    RenameInstance {
        path: String,
        name: String,
    },
    DeleteInstance {
        path: String,
    },
    AddPort(PortAddition),
    Connect(SwcConnectionEdit),
    Disconnect {
        path: String,
    },
    Bind(EventBinding),
    Unbind {
        instance: String,
        event: String,
    },
    AddTask {
        name: String,
        priority: u32,
    },
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct AssemblyPreview {
    pub revision: String,
    pub path: String,
    pub affected: Vec<String>,
    pub removed: Vec<String>,
    pub blockers: Vec<String>,
    pub before: Vec<InstanceEvent>,
    pub after: Vec<InstanceEvent>,
    pub files: Vec<SavePreviewFile>,
    pub generation_diagnostics: Vec<PlanDiagnostic>,
}
