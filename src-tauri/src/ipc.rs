//! Test-only generation from the same command list used by the native handler.
use crate::{
    assembly, configuration, dbc, delivery, desktop, diagnostics, editing, gateway, lin, project,
    settings, testbench, updater, verification, workbench,
};
use heck::ToLowerCamelCase;
use std::path::Path;
use tauri_specta::{BuilderConfiguration, LanguageExt};

struct Bindings;

impl LanguageExt for Bindings {
    type Error = specta_typescript::Error;

    fn export(self, config: &BuilderConfiguration, path: &Path) -> Result<(), Self::Error> {
        specta_typescript::Typescript::default().export(config, path)?;
        let mut output = std::fs::read_to_string(path)?;
        output.push_str("\nexport type CommandMap = {\n");
        for command in &config.commands {
            let name = command.name();
            let function = name.to_lower_camel_case();
            output.push_str(&format!("  {name}: {{ args: "));
            if command.args().is_empty() {
                output.push_str("Record<string, never>");
            } else {
                output.push('{');
                for (index, (name, _)) in command.args().iter().enumerate() {
                    let arg_name = name.to_lower_camel_case();
                    let optional = matches!(
                        arg_name.as_str(),
                        "initAppScaffold" | "knownDefinitionFingerprint"
                    );
                    output.push_str(&format!(
                        " {arg_name}{}: Parameters<typeof commands.{function}>[{index}];",
                        if optional { "?" } else { "" }
                    ));
                }
                output.push('}');
            }
            output.push_str(&format!(
                "; result: Awaited<ReturnType<typeof commands.{function}>> }};\n"
            ));
        }
        output.push_str("};\n");
        std::fs::write(path, output)?;
        Ok(())
    }
}

fn export_bindings(path: &Path) {
    tauri_specta::Builder::<tauri::Wry>::new()
        .commands(ipc_commands!(tauri_specta::collect_commands))
        .typ::<updater::UpdateProgressEvent>()
        .typ::<workbench::TestbenchUnexpectedExit>()
        .error_handling(tauri_specta::ErrorHandlingMode::Throw)
        // Preserve the existing serde_json number representation, including its JS precision limit.
        .dangerously_cast_bigints_to_number()
        .export(Bindings, path)
        .unwrap();
}

#[test]
fn ipc_bindings_export_succeeds() {
    let path = std::env::temp_dir().join(format!("autsaro-ipc-export-{}.ts", std::process::id()));
    export_bindings(&path);
    let generated = std::fs::read_to_string(&path).unwrap();
    std::fs::remove_file(&path).unwrap();
    assert!(generated.contains("export type CommandMap = {"));
    assert!(generated.contains("open_demo_ecu_project:"));
    assert_eq!(generated.matches("initAppScaffold?:").count(), 2);
    assert!(generated.contains("knownDefinitionFingerprint?:"));
    assert!(generated.contains("CompactProjectionPayload"));
    assert!(generated.contains("verification_metrics:"));
    assert!(generated.contains("verification_owned_failure:"));
    assert!(generated.contains("open_in_file_manager:"));
    assert!(generated.contains("open_custom_test_docs:"));
    assert!(generated.contains("read_generation_preview_file:"));
    for key in [
        "GenerationPreviewFileContent",
        "PreviewFileContentStatus",
        "HostVerificationApplicability",
        "HostVerificationPrerequisite",
        "HostVerificationPrerequisiteCode",
        "VerificationOutcome",
    ] {
        assert!(generated.contains(key), "{key}");
    }
    assert!(generated.contains("take_pending_external_open:"));
    assert!(generated.contains("configure_auto_reopen_last_project:"));
    assert!(generated.contains("update_project_preferences:"));
    assert!(generated.contains("reset_project_preferences:"));
    assert!(generated.contains("select_delivery_mode:"));
    assert!(generated.contains("select_with_app_tests:"));
    assert!(generated.contains("export type DeliveryMode ="));
    for key in [
        "probe_external_sdk:",
        "verify_external_sdk_build:",
        "externalMcalArMinor",
        "ExternalSdkProbeReport",
        "ExternalSdkBuildReport",
        "ExternalSdkVerifyStage",
        "SdkHeaderProbeEntry",
        "SdkToolchainProbeEntry",
    ] {
        assert!(generated.contains(key), "{key}");
    }
    assert!(generated.contains("undo_workspace:"));
    assert!(generated.contains("redo_workspace:"));
    assert!(generated.contains("list_dbc_channels:"));
    assert!(generated.contains("preview_dbc_delta_update:"));
    assert!(generated.contains("apply_dbc_delta_update:"));
    assert!(generated.contains("preview_dbc_channel_addition:"));
    assert!(generated.contains("apply_dbc_channel_addition:"));
    for key in [
        "preview_can_channel_removal:",
        "apply_can_channel_removal:",
        "CanChannelRemovalRequest",
        "CanChannelRemovalPreview",
        "CanChannelRemovalStats",
        "CanChannelRemovalApplyResult",
    ] {
        assert!(generated.contains(key), "{key}");
    }
    for key in [
        "diagnostic_defaults:",
        "preview_diagnostic_change:",
        "apply_diagnostic_change:",
        "export_odx_d:",
        "DiagnosticChange",
        "DiagnosticPreview",
        "DiagnosticApplyResult",
        "OdxExportOutcome",
        "OdxSummary",
    ] {
        assert!(generated.contains(key), "{key}");
    }
    for key in [
        "assembly_projection:",
        "assembly_candidates:",
        "preview_assembly_change:",
        "apply_assembly_change:",
        "AssemblyProjection",
        "AssemblyChange",
        "AssemblyPreview",
        "gateway_projection:",
        "preview_gateway_change:",
        "apply_gateway_change:",
        "GatewayProjection",
        "GatewayChange",
        "GatewayPreview",
        "GatewayApplyResult",
    ] {
        assert!(generated.contains(key), "{key}");
    }
    assert!(generated.contains("run_toolchain_doctor:"));
    assert!(generated.contains("run_toolchain_smoke:"));
    assert!(generated.contains("restart_virtual_ecu:"));
    assert!(generated.contains("inspect_external_source_changes:"));
    assert!(generated.contains("reload_external_sources:"));
    assert!(generated.contains("export type ExternalSourceCheck ="));
    assert!(generated.contains("export type ExternalReloadMode ="));
    assert!(generated.contains("export type ExternalReloadOutcome ="));
    assert!(generated.contains("virtual_ecu_set_comm_request:"));
    assert!(generated.contains("virtual_ecu_inject_nm_frame:"));
    assert!(generated.contains("virtual_ecu_inject_bus_off:"));
    assert!(generated.contains("virtual_ecu_set_rx_mute:"));
    assert!(generated.contains("virtual_ecu_refresh_dtcs:"));
    assert!(generated.contains("virtual_ecu_replay_trace:"));
    assert!(generated.contains("virtual_ecu_start_bridge:"));
    assert!(generated.contains("virtual_ecu_stop_bridge:"));
    assert!(generated.contains("export type TestbenchBridgeStatus ="));
    assert!(generated.contains("export type TestbenchRuntimeObservation ="));
    assert!(generated.contains("export type TestbenchTraceReplaySummary ="));
    assert!(generated.contains("export type TestbenchSignalKind ="));
    assert!(generated.contains("export type TestbenchSignalValue ="));
    assert!(generated.contains("export type TestbenchStatusSnapshot ="));
    assert!(generated.contains("export type TestbenchUnexpectedExit ="));
    for key in [
        "preview_ldf_import:",
        "apply_ldf_import:",
        "lin_communication_projection:",
        "preview_lin_schedule_edit:",
        "apply_lin_schedule_edit:",
        "virtual_ecu_lin_set_slave_response:",
        "virtual_ecu_lin_clear_slave_response:",
        "virtual_ecu_lin_trigger_wakeup:",
        "virtual_ecu_lin_request_schedule:",
        "LdfWorkspaceImportPreview",
        "LinCommunicationProjection",
        "LinScheduleEditPreview",
        "TestbenchLinChannelCatalog",
        "TestbenchLinChannelState",
        "TestbenchLinTraceDetails",
    ] {
        assert!(generated.contains(key), "{key}");
    }
    assert!(generated.contains("open_releases_page:"));
    assert!(generated.contains("export type UpdateInstallOutcome ="));
    assert!(generated.contains("export type UpdateProgressEvent ="));
    assert!(generated.contains("export type UpdateProgressPhase ="));
    for key in [
        "export_validation_report:",
        "ReportFormat",
        "ReportExportOutcome",
        "ReportGateVerdict",
    ] {
        assert!(generated.contains(key), "{key}");
    }
}

#[test]
#[ignore = "invoked by npm run ipc:generate / ipc:check to export raw TypeScript declarations"]
fn export_ipc_bindings() {
    let target = std::env::var_os("AUTOSAR_IPC_BINDINGS_OUT")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("../ui/src/ipc/bindings.ts"));
    export_bindings(&target);
}

#[test]
fn serialized_dto_bytes_keep_names_tags_omissions_nulls_and_numbers() {
    fn round_trip<T: serde::Serialize + serde::de::DeserializeOwned>(wire: &str) {
        let value: T = serde_json::from_str(wire).unwrap();
        assert_eq!(serde_json::to_string(&value).unwrap(), wire);
    }
    round_trip::<autosar_config_core::LocalizedText>(
        r#"[{"key":"wire.message","params":{"count":4294967295,"none":null,"raw":"9007199254740993"}},"raw evidence"]"#,
    );
    round_trip::<autosar_config_core::WorkspaceView>(
        r#"{"integrationCandidate":true,"applicationInitialized":false,"name":"wire","files":[{"path":"source.arxml","readonly":true,"retainedCount":1}],"issues":[{"severity":"error","code":"WIRE","message":"raw"}],"dirty":false}"#,
    );
    round_trip::<autosar_config_core::GenerationPreview>(
        r#"{"outputDirectory":"output","revision":"revision","files":[{"path":"source.c","status":"added","before":null,"after":"bytes"}]}"#,
    );
    round_trip::<autosar_config_core::project_model::ChangeSet>(
        r#"{"workspaceEpoch":"epoch","inputFingerprint":"input","definitionFingerprint":"definition","changes":[{"op":"set-value","changeId":"change","field":{"kind":"existing","fieldId":"field"},"expected":{"state":"absent"},"value":{"state":"explicit","value":{"kind":"integer","lexeme":"18446744073709551614"}}},{"op":"set-reference","changeId":"reference","field":{"kind":"new","object":{"kind":"created","changeId":"object"},"definitionId":"definition","entryKey":"entry"},"expected":{"state":"absent"},"value":{"state":"explicit","rawPath":"/Object","dest":"ECUC-CONTAINER-VALUE","target":null}}]}"#,
    );
}
