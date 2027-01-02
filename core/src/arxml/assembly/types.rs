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
    AddMappedInstance {
        composition: String,
        name: String,
        #[serde(rename = "typePath")]
        type_path: String,
    },
    CompleteInstanceMapping {
        #[serde(rename = "instancePath")]
        instance_path: String,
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

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct RxSignalChainRequest {
    pub com_signal_path: String,
    pub target: RxSignalChainTarget,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "mode", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum RxSignalChainTarget {
    #[serde(rename_all = "camelCase")]
    ReuseInstance {
        instance_path: String,
        port: RxChainPortStrategy,
        runnable: RxChainRunnableStrategy,
        #[serde(default)]
        task_binding: Option<RxChainTaskBindingStrategy>,
    },
    #[serde(rename_all = "camelCase")]
    CreateSwc {
        #[serde(default)]
        package_path: Option<String>,
        #[serde(default)]
        target_file: Option<String>,
        type_name: String,
        composition: String,
        instance_name: String,
        port_name: String,
        runnable_name: String,
        symbol: String,
        period_seconds: String,
        task_binding: RxChainTaskBindingStrategy,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "mode", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum RxChainPortStrategy {
    #[serde(rename_all = "camelCase")]
    ReusePort { port_path: String },
    #[serde(rename_all = "camelCase")]
    CreatePort {
        port_name: String,
        #[serde(default)]
        interface_path: Option<String>,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "mode", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum RxChainRunnableStrategy {
    #[serde(rename_all = "camelCase")]
    ReuseRunnable { runnable_path: String },
    #[serde(rename_all = "camelCase")]
    CreateRunnable {
        runnable_name: String,
        symbol: String,
        period_seconds: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "mode", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum RxChainTaskBindingStrategy {
    #[serde(rename_all = "camelCase")]
    ReuseTask {
        task_path: String,
        #[serde(default)]
        os_event_path: Option<String>,
        #[serde(default)]
        timing_source_path: Option<String>,
        #[serde(default)]
        position: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    CreateTask {
        task_name: String,
        priority: u32,
        #[serde(default)]
        timing_source_path: Option<String>,
        #[serde(default)]
        position: Option<u32>,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum RxChainItemKind {
    ComSignal,
    SystemSignal,
    DataType,
    DataTypeMappingSet,
    PortInterface,
    SwcType,
    SwcInstance,
    Port,
    VariableAccess,
    Runnable,
    TimingEvent,
    OsTask,
    OsEvent,
    TimingSource,
    EcuMapping,
    RteInstance,
    EventToTaskMapping,
    SignalMapping,
    ComUserSignal,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct RxChainPlanItem {
    pub kind: RxChainItemKind,
    pub path: String,
    pub file: Option<String>,
    pub detail: Option<LocalizedText>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum RxChainImpactKind {
    SharedSwcTypeInstance,
    ExistingSignalReader,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct RxChainInstanceImpact {
    pub kind: RxChainImpactKind,
    pub instance_path: String,
    pub object_path: String,
    pub reason: LocalizedText,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct RxChainBlocker {
    pub code: String,
    pub object_path: String,
    pub reason: LocalizedText,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct RxChainSignalSummary {
    pub com_signal_path: String,
    pub com_pdu_path: String,
    pub system_signal_path: String,
    pub i_signal_path: String,
    pub signal_mapping_path: String,
    pub system_pdu_path: String,
    pub frame_path: String,
    pub frame_trigger_path: String,
    pub physical_channel_path: String,
    pub cluster_path: String,
    pub native_type: String,
    pub bit_length: u16,
    pub timeout_ms: u32,
    pub initial_value: String,
    pub scale_factor: Option<f64>,
    pub scale_offset: Option<f64>,
    pub unit: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct RxSignalChainPreview {
    pub revision: String,
    pub can_apply: bool,
    pub primary_path: String,
    pub signal: Option<RxChainSignalSummary>,
    pub reused: Vec<RxChainPlanItem>,
    pub created: Vec<RxChainPlanItem>,
    pub impacts_other_instances: Vec<RxChainInstanceImpact>,
    pub blockers: Vec<RxChainBlocker>,
    pub files: Vec<SavePreviewFile>,
    pub generation_diagnostics: Vec<PlanDiagnostic>,
}
