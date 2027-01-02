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

fn exported_type_block<'a>(generated: &'a str, type_name: &str) -> &'a str {
    let header = format!("export type {type_name} =");
    let start = generated
        .match_indices(&header)
        .find_map(|(idx, _)| (idx == 0 || generated.as_bytes()[idx - 1] == b'\n').then_some(idx))
        .unwrap_or_else(|| panic!("missing exported type `{type_name}`"));
    let tail = &generated[start..];
    let first_line_end = tail.find('\n').map_or(tail.len(), |i| i + 1);
    let mut brace_depth = 0usize;
    for b in tail[..first_line_end].bytes() {
        match b {
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            _ => {}
        }
    }
    let mut offset = first_line_end;
    while offset < tail.len() {
        let rest = &tail[offset..];
        let line_len = rest.find('\n').map_or(rest.len(), |i| i + 1);
        let line = &rest[..line_len];
        if brace_depth == 0
            && (line.starts_with("export ") || line.starts_with("/**") || line.starts_with("//"))
        {
            break;
        }
        for b in line.bytes() {
            match b {
                b'{' => brace_depth += 1,
                b'}' => brace_depth = brace_depth.saturating_sub(1),
                _ => {}
            }
        }
        offset += line_len;
    }
    tail[..offset].trim_end()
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
    for key in [
        "EditLock",
        "LockReason",
        "ValueProvenance",
        "DerivedSourceKind",
    ] {
        assert!(generated.contains(key), "{key}");
    }
    let assert_type_contains = |type_name: &str, snippets: &[&str]| {
        let block = exported_type_block(&generated, type_name);
        for snippet in snippets {
            assert!(
                block.contains(snippet),
                "expected `{snippet}` in exported type `{type_name}`, got:\n{block}"
            );
        }
    };
    assert_type_contains(
        "ConfigurationDiagnostic",
        &[
            "diagnosticId?: string | null",
            "remediations?: DiagnosticRemediation[]",
        ],
    );
    assert_type_contains(
        "SourceProjection",
        &["readonly: boolean", "roleHint?: string | null"],
    );
    assert_type_contains("RemediationKind", &["\"autoSafe\"", "\"guidedChoice\""]);
    assert_type_contains(
        "DiagnosticRemediation",
        &[
            "actionId: string",
            "kind: RemediationKind",
            "preferred: boolean",
            "changes: ConfigurationChange[]",
            "rationale: LocalizedText",
        ],
    );
    assert_type_contains(
        "DiagnosticFixSelection",
        &["diagnosticId: string", "actionId: string | null"],
    );
    assert_type_contains(
        "SkipReason",
        &[
            "\"staleDiagnostic\"",
            "\"unavailableAction\"",
            "\"choiceRequired\"",
            "\"conflictingWrite\"",
        ],
    );
    assert_type_contains(
        "SkippedFix",
        &[
            "selection: DiagnosticFixSelection",
            "reason: SkipReason",
            "message: LocalizedText",
        ],
    );
    assert_type_contains(
        "FixBatchPreview",
        &[
            "changeSet: ChangeSet",
            "changePreview: ChangePreview",
            "skipped: SkippedFix[]",
        ],
    );
    assert_type_contains("CommandMap", &["plan_diagnostic_fixes:"]);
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
        "preview_rx_signal_chain:",
        "apply_rx_signal_chain:",
        "AssemblyProjection",
        "AssemblyChange",
        "AssemblyPreview",
        "RxSignalChainRequest",
        "RxSignalChainTarget",
        "RxChainPortStrategy",
        "RxChainRunnableStrategy",
        "RxChainTaskBindingStrategy",
        "RxSignalChainPreview",
        "RxChainSignalSummary",
        "RxChainPlanItem",
        "RxChainItemKind",
        "RxChainInstanceImpact",
        "RxChainImpactKind",
        "RxChainBlocker",
        "RxSignalChainApplyResult",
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
    round_trip::<autosar_config_core::project_model::DiagnosticFixSelection>(
        r#"{"diagnosticId":"2.0.abc","actionId":"act-1"}"#,
    );
    round_trip::<autosar_config_core::project_model::SourceProjection>(
        r#"{"sourceId":"src-ro","path":"mcal.arxml","readonly":true,"sha256":"deadbeef","roleHint":"external-mcal"}"#,
    );
    round_trip::<autosar_config_core::project_model::FixBatchPreview>(
        r#"{"changeSet":{"workspaceEpoch":"epoch","inputFingerprint":"inst:7","definitionFingerprint":"def","changes":[]},"changePreview":{"changeRevision":"","inputFingerprint":"inst:7","definitionFingerprint":"def","impacts":[],"diagnostics":[]},"skipped":[{"selection":{"diagnosticId":"2.0.abc","actionId":null},"reason":"choiceRequired","message":"pick one"}]}"#,
    );
}

#[test]
fn compact_projection_rust_to_typescript_hydration_is_lossless() {
    use autosar_config_core::model::Severity;
    use autosar_config_core::project_model::{
        ConfigurationChange, ConfigurationDiagnostic, DefinitionDescriptor, DerivedSourceKind,
        DiagnosticRemediation, EditLock, FieldDescriptor, FieldRef, InstanceDefinitionTemplate,
        LinkedEdit, LockReason, ObjectProjection, ObjectRef, ProjectProjection, ReferenceEdge,
        ReferenceState, ReferenceTarget, RemediationKind, RuleSetIdentity, ScopeValidation,
        SourceProjection, TypedValue, ValidationScope, ValidationStatus, ValueKind,
        ValueProvenance, ValueState,
    };
    use std::collections::BTreeMap;
    use std::io::Write;
    use std::process::{Command, Stdio};

    let base_def = DefinitionDescriptor {
        definition_id: "/Defs/Param".into(),
        description: Some(autosar_config_core::LocalizedText::evidence("Param desc")),
        element_kind: "ECUC-INTEGER-PARAM-DEF".into(),
        kind: Some(ValueKind::Integer),
        lower_multiplicity: 0,
        upper_multiplicity: Some(1),
        unit: Some("ms".into()),
        minimum: Some("0".into()),
        maximum: Some("1000".into()),
        enumeration: vec!["A".into(), "B".into()],
        default_value: Some(TypedValue {
            kind: ValueKind::Integer,
            lexeme: "1".into(),
        }),
        default_origin: Some("AUTOSAR_ECUC".into()),
        reference_destinations: vec!["ECUC-CONTAINER-VALUE".into()],
        writable: false,
        reason: Some(autosar_config_core::LocalizedText::evidence("locked-def")),
    };

    let mut ref_targets = BTreeMap::new();
    ref_targets.insert(
        "/Defs/RefA".into(),
        vec![ReferenceTarget {
            target_id: "obj-child".into(),
            path: "/Custom/OverridePath".into(),
            short_name: "Child".into(),
            dest: "ECUC-CONTAINER-VALUE".into(),
            definition_id: Some("/Defs/Child".into()),
        }],
    );
    ref_targets.insert(
        "/Defs/ExtraRef".into(),
        vec![ReferenceTarget {
            target_id: "obj-external".into(),
            path: "/External/Node".into(),
            short_name: "Node".into(),
            dest: "EXTERNAL".into(),
            definition_id: None,
        }],
    );

    let mut parent_defs = BTreeMap::new();
    parent_defs.insert("obj-root".into(), vec!["/Defs/Child".into()]);

    let mut templates = BTreeMap::new();
    templates.insert(
        "/Defs/Child".into(),
        InstanceDefinitionTemplate {
            definition: base_def.clone(),
            fields: vec![base_def.clone()],
            children: Vec::new(),
            reference_options: Vec::new(),
        },
    );

    let mut fields = vec![
        FieldDescriptor {
            field_id: "f-unconfirmed-locked".into(),
            object_id: "obj-child".into(),
            definition: base_def.clone(),
            current: ValueState::Explicit {
                value: TypedValue {
                    kind: ValueKind::String,
                    lexeme: "raw-str".into(),
                },
            },
            reference: Some(ReferenceState::Absent),
            linked_edit: Some(LinkedEdit {
                kind: "can-id".into(),
                group_id: "g-1".into(),
                operation: "sync".into(),
                locations: vec!["/Custom/OverridePath".into()],
            }),
            provenance: ValueProvenance::Unconfirmed,
            lock: Some(EditLock {
                reason: LockReason::UnsafeXmlContext,
                editable_hint: Some("Normalize XML first".into()),
            }),
        },
        FieldDescriptor {
            field_id: "f-user-explicit-omitted".into(),
            object_id: "obj-root".into(),
            definition: base_def.clone(),
            current: ValueState::Absent,
            reference: Some(ReferenceState::Explicit {
                raw_path: "/Pending/New".into(),
                dest: "ECUC-CONTAINER-VALUE".into(),
                target: Some(ObjectRef::Created {
                    change_id: "chg-1".into(),
                }),
            }),
            linked_edit: None,
            provenance: ValueProvenance::UserExplicit,
            lock: None,
        },
        FieldDescriptor {
            field_id: "f-definition-default".into(),
            object_id: "obj-root".into(),
            definition: base_def.clone(),
            current: ValueState::Absent,
            reference: Some(ReferenceState::Explicit {
                raw_path: "/Broken/Target".into(),
                dest: "ECUC-CONTAINER-VALUE".into(),
                target: None,
            }),
            linked_edit: None,
            provenance: ValueProvenance::DefinitionDefault,
            lock: None,
        },
        FieldDescriptor {
            field_id: "f-base-inherited".into(),
            object_id: "obj-child".into(),
            definition: base_def.clone(),
            current: ValueState::Explicit {
                value: TypedValue {
                    kind: ValueKind::Integer,
                    lexeme: "42".into(),
                },
            },
            reference: None,
            linked_edit: None,
            provenance: ValueProvenance::BaseInherited {
                layer: "base".into(),
                file: "base.arxml".into(),
            },
            lock: Some(EditLock {
                reason: LockReason::BaseLayerImmutable,
                editable_hint: None,
            }),
        },
        FieldDescriptor {
            field_id: "f-project-override".into(),
            object_id: "obj-child".into(),
            definition: base_def.clone(),
            current: ValueState::Explicit {
                value: TypedValue {
                    kind: ValueKind::Integer,
                    lexeme: "84".into(),
                },
            },
            reference: None,
            linked_edit: None,
            provenance: ValueProvenance::ProjectOverride {
                base_value: Some(TypedValue {
                    kind: ValueKind::Integer,
                    lexeme: "42".into(),
                }),
            },
            lock: None,
        },
        FieldDescriptor {
            field_id: "f-variant-override".into(),
            object_id: "obj-child".into(),
            definition: base_def.clone(),
            current: ValueState::Absent,
            reference: None,
            linked_edit: None,
            provenance: ValueProvenance::VariantOverride {
                group: "Trim".into(),
                option: "Sport".into(),
                base_value: None,
            },
            lock: None,
        },
        FieldDescriptor {
            field_id: "f-derived-dbc".into(),
            object_id: "obj-root".into(),
            definition: base_def.clone(),
            current: ValueState::Explicit {
                value: TypedValue {
                    kind: ValueKind::Integer,
                    lexeme: "256".into(),
                },
            },
            reference: None,
            linked_edit: None,
            provenance: ValueProvenance::Derived {
                source_kind: DerivedSourceKind::Dbc,
                source_ref: "vehicle.dbc#0x100".into(),
            },
            lock: None,
        },
    ];

    // Exceed the 500-field async hydration threshold so both sync and time-sliced async
    // TypeScript hydration paths execute on real Rust-serialized compact wire JSON.
    for idx in 0..520u32 {
        fields.push(FieldDescriptor {
            field_id: format!("f-bulk-{idx}"),
            object_id: if idx % 2 == 0 {
                "obj-root".into()
            } else {
                "obj-child".into()
            },
            definition: base_def.clone(),
            current: if idx % 3 == 0 {
                ValueState::Absent
            } else {
                ValueState::Explicit {
                    value: TypedValue {
                        kind: ValueKind::Integer,
                        lexeme: idx.to_string(),
                    },
                }
            },
            reference: None,
            linked_edit: None,
            provenance: ValueProvenance::UserExplicit,
            lock: None,
        });
    }

    let diag_with_remediations = ConfigurationDiagnostic {
        diagnostic_id: Some("2.0.parity-diag-digest".into()),
        remediations: vec![
            DiagnosticRemediation {
                action_id: "act-auto-default".into(),
                kind: RemediationKind::AutoSafe,
                preferred: true,
                changes: vec![ConfigurationChange::SetValue {
                    change_id: "act-auto-default".into(),
                    field: FieldRef::Existing {
                        field_id: "f-unconfirmed-locked".into(),
                    },
                    expected: ValueState::Explicit {
                        value: TypedValue {
                            kind: ValueKind::String,
                            lexeme: "raw-str".into(),
                        },
                    },
                    value: ValueState::Explicit {
                        value: TypedValue {
                            kind: ValueKind::Integer,
                            lexeme: "1".into(),
                        },
                    },
                }],
                rationale: autosar_config_core::LocalizedText::evidence("Use default value 1"),
            },
            DiagnosticRemediation {
                action_id: "act-guided-b".into(),
                kind: RemediationKind::GuidedChoice,
                preferred: false,
                changes: vec![ConfigurationChange::SetValue {
                    change_id: "act-guided-b".into(),
                    field: FieldRef::Existing {
                        field_id: "f-unconfirmed-locked".into(),
                    },
                    expected: ValueState::Explicit {
                        value: TypedValue {
                            kind: ValueKind::String,
                            lexeme: "raw-str".into(),
                        },
                    },
                    value: ValueState::Explicit {
                        value: TypedValue {
                            kind: ValueKind::Enumeration,
                            lexeme: "B".into(),
                        },
                    },
                }],
                rationale: autosar_config_core::LocalizedText::evidence("Select literal B"),
            },
        ],
        scope: ValidationScope::Definition,
        rule_id: "AUTOSAR.ECUC.VALUE_RANGE".into(),
        severity: Severity::Error,
        code: "VALUE_RANGE".into(),
        message: autosar_config_core::LocalizedText::evidence("Out of range"),
        remedy: autosar_config_core::LocalizedText::evidence("Pick a valid literal"),
        file: Some("a.arxml".into()),
        path: Some("/Custom/OverridePath".into()),
        source_id: Some("src-0".into()),
        object_id: Some("obj-child".into()),
        field_id: Some("f-unconfirmed-locked".into()),
        witness: None,
    };

    let original = ProjectProjection {
        workspace_epoch: "epoch-parity".into(),
        input_fingerprint: "inst:42".into(),
        rule_set_identity: RuleSetIdentity {
            release: "R24-11".into(),
            rules_version: "1".into(),
            sha256: "sha-parity".into(),
        },
        definition_fingerprint: "def-fp-parity".into(),
        release: "R24-11".into(),
        profile: "default".into(),
        project_path: Some("/project/parity.autra".into()),
        dirty: false,
        sources: vec![
            SourceProjection {
                source_id: "src-0".into(),
                path: "a.arxml".into(),
                readonly: false,
                sha256: "abc".into(),
                role_hint: None,
            },
            SourceProjection {
                source_id: "src-ro".into(),
                path: "mcal.arxml".into(),
                readonly: true,
                sha256: "def".into(),
                role_hint: Some("external-mcal".into()),
            },
        ],
        objects: vec![
            ObjectProjection {
                object_id: "obj-root".into(),
                parent_id: None,
                source_id: "src-0".into(),
                path: "/Root".into(),
                short_name: "Root".into(),
                kind: "AR-PACKAGE".into(),
                definition_id: None,
                writable: true,
                reason: None,
                lock: None,
            },
            ObjectProjection {
                object_id: "obj-child".into(),
                parent_id: Some("obj-root".into()),
                source_id: "src-missing".into(),
                path: "/Custom/OverridePath".into(),
                short_name: "Child".into(),
                kind: "ECUC-CONTAINER-VALUE".into(),
                definition_id: Some("/Defs/Child".into()),
                writable: false,
                reason: Some(autosar_config_core::LocalizedText::evidence("ro")),
                lock: Some(EditLock {
                    reason: LockReason::ReadOnlySourceFile,
                    editable_hint: Some("Check out file".into()),
                }),
            },
        ],
        fields,
        references: vec![
            ReferenceEdge {
                object_id: "obj-root".into(),
                field_id: "f-user-explicit-omitted".into(),
                raw_path: "/Pending/New".into(),
                dest: "ECUC-CONTAINER-VALUE".into(),
                target_id: None,
                reason: Some(autosar_config_core::LocalizedText::evidence("pending")),
            },
            ReferenceEdge {
                object_id: "obj-child".into(),
                field_id: "f-extra".into(),
                raw_path: "/Extra/Edge".into(),
                dest: "CUSTOM".into(),
                target_id: Some("obj-root".into()),
                reason: None,
            },
        ],
        reference_targets_by_definition: ref_targets,
        parent_instance_definitions: parent_defs,
        definition_templates: templates,
        reference_candidates: Vec::new(),
        instance_definitions: Vec::new(),
        validation: vec![ScopeValidation {
            scope: ValidationScope::Definition,
            status: ValidationStatus::Failed,
            coverage: Vec::new(),
            diagnostics: vec![diag_with_remediations.clone()],
        }],
        diagnostics: vec![diag_with_remediations],
        capabilities: Vec::new(),
        extension_definitions: Vec::new(),
        accepted_extension_definitions: Vec::new(),
        compact: None,
    };

    let compact_full = original.clone().into_compact_ipc(true);
    let compact_omitted = original.clone().into_compact_ipc(false);
    let payload = serde_json::json!({
        "original": original,
        "compactFull": compact_full,
        "compactOmitted": compact_omitted,
    });
    let payload_bytes = serde_json::to_vec(&payload).unwrap();

    let hydrate_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../ui/src/ipc/hydrateProjection.ts")
        .canonicalize()
        .unwrap();

    let script = r#"
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const mod = await import(pathToFileURL(process.argv[1]).href);
const {
  hydrateProjectProjection,
  hydrateProjectProjectionAsync,
  MissingDefinitionTemplatesError,
  resetIpcHydrationCaches,
} = mod;

const { original, compactFull, compactOmitted } = JSON.parse(readFileSync(0, 'utf8'));

assert.ok(compactFull.compact, 'Rust compactFull must carry compact payload');
assert.equal(compactFull.objects.length, 0);
assert.equal(compactFull.fields.length, 0);
assert.equal(compactFull.references.length, 0);
assert.ok(compactFull.compact.locks.length >= 2);
assert.ok(compactFull.compact.fields.some((f) => f.pv === undefined));
assert.ok(compactFull.compact.fields.some((f) => f.pv?.kind === 'unconfirmed'));
assert.ok(compactFull.compact.fields.some((f) => f.pv?.kind === 'definitionDefault'));
assert.equal(compactFull.compact.extraReferences.length, 1);
assert.equal(compactOmitted.compact.definitionTemplatesOmitted, true);
assert.deepEqual(compactOmitted.definitionTemplates, {});

const materialize = (proj) => ({
  ...proj,
  referenceTargetsByDefinition: Object.fromEntries(
    Object.entries(proj.referenceTargetsByDefinition),
  ),
});

resetIpcHydrationCaches();
const syncHydrated = materialize(hydrateProjectProjection(structuredClone(compactFull)));
assert.deepStrictEqual(syncHydrated, original);
assert.equal(syncHydrated.sources[1].readonly, true);
assert.equal(syncHydrated.sources[1].roleHint, 'external-mcal');
assert.equal(syncHydrated.diagnostics[0].diagnosticId, '2.0.parity-diag-digest');
assert.deepEqual(
  syncHydrated.diagnostics[0].remediations.map((r) => [r.kind, r.preferred]),
  [
    ['autoSafe', true],
    ['guidedChoice', false],
  ],
);
assert.deepStrictEqual(syncHydrated.validation[0].diagnostics[0], syncHydrated.diagnostics[0]);

resetIpcHydrationCaches();
const asyncHydrated = materialize(
  await hydrateProjectProjectionAsync(structuredClone(compactFull), { budgetMs: 2 }),
);
assert.deepStrictEqual(asyncHydrated, original);
assert.equal(asyncHydrated.sources[1].readonly, true);
assert.equal(asyncHydrated.sources[1].roleHint, 'external-mcal');
assert.equal(asyncHydrated.diagnostics[0].diagnosticId, '2.0.parity-diag-digest');
assert.deepEqual(
  asyncHydrated.diagnostics[0].remediations.map((r) => [r.kind, r.preferred]),
  [
    ['autoSafe', true],
    ['guidedChoice', false],
  ],
);

// Omitted templates must restore identically once cached by compactFull.
const syncOmittedHydrated = materialize(hydrateProjectProjection(structuredClone(compactOmitted)));
assert.deepStrictEqual(syncOmittedHydrated, original);
const asyncOmittedHydrated = materialize(
  await hydrateProjectProjectionAsync(structuredClone(compactOmitted), { budgetMs: 2 }),
);
assert.deepStrictEqual(asyncOmittedHydrated, original);

// Without cached or pinned templates, omitted templates must fail fast without silent `{}` fallback.
resetIpcHydrationCaches();
const uncachedSync = structuredClone(compactOmitted);
assert.throws(
  () => hydrateProjectProjection(uncachedSync),
  (err) => err instanceof MissingDefinitionTemplatesError,
);
assert.ok(uncachedSync.compact, 'failed sync hydration must leave compact envelope intact');

const uncachedAsync = structuredClone(compactOmitted);
await assert.rejects(
  hydrateProjectProjectionAsync(uncachedAsync, { budgetMs: 2 }),
  (err) => err instanceof MissingDefinitionTemplatesError,
);
assert.ok(uncachedAsync.compact, 'failed async hydration must leave compact envelope intact');
"#;

    let mut child = Command::new("node")
        .arg("--input-type=module")
        .arg("-e")
        .arg(script)
        .arg(&hydrate_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn node for Rust->TypeScript compact hydration parity test");
    child
        .stdin
        .take()
        .unwrap()
        .write_all(&payload_bytes)
        .unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(
        output.status.success(),
        "Rust->TypeScript compact hydration parity test failed:\nstdout:\n{}\nstderr:\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
}
