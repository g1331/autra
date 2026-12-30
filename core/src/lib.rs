pub mod arxml;
pub mod dbc;
pub mod definitions;
mod dem_layout;
pub mod doctor;
pub mod execution;
pub mod generator;
pub mod integration;
pub mod ldf;
pub mod message;
pub mod model;
mod network_text;
pub mod odx;
pub mod prepared;
pub mod project_model;
pub mod report;
pub mod resources;
pub mod rules;
#[cfg(feature = "official-oracles")]
pub mod schema;
pub mod target;
pub mod verification;

pub use arxml::{DeliveryMode, ExternalSdkBinding, Workspace};
pub use message::LocalizedText;
pub use model::{
    BuildReport, GenerationPreview, GenerationPreviewFile, GenerationPreviewFileContent,
    GenerationReport, Issue, PreviewFileContentStatus, RunReport, SavePreview, SavePreviewFile,
    VerificationOutcome, WorkspaceHistoryState, WorkspaceView,
};
pub use network_text::{
    DecodedNetworkText, NetworkTextEncoding, decode as decode_network_text,
    decode_with_encoding as decode_network_text_with_encoding,
};
pub use prepared::{
    ApplicationSource, DeliveryOptions, PreparedProject, prepare_ecu_project,
    prepare_ecu_project_for_mode, prepare_ecu_project_for_workspace_with_options,
    prepare_ecu_project_with_applications, prepare_ecu_project_with_options,
};

mod target_spec;
mod xml_paths;

/// Status and confirmation, four diagnostic counters and three little-endian order ranks.
pub(crate) const DEM_ENTRY_BYTES: usize = 12;
