use super::*;

fn open(scratch: &Scratch, packages: &str) -> Workspace {
    let path = scratch.0.join("fix.arxml");
    fs::write(&path, format!(r#"<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd"><AR-PACKAGES>{packages}</AR-PACKAGES></AUTOSAR>"#)).unwrap();
    Workspace::open(vec![path]).unwrap()
}

#[test]
fn sdg_blocks_rename_and_removal_and_survives_unrelated_edits_byte_for_byte() {
    let scratch = Scratch::new();
    let sdg = r#"<SDG GID="Vendor"><SDG GID="Nested">
    <SD GID="Target">prefix /Tar<!-- keep -->get &amp; more</SD>
    <SD GID="/Attr">literal</SD>
</SDG></SDG>"#;
    let mut ws = open(
        &scratch,
        &format!(
            "<AR-PACKAGE><SHORT-NAME>Holder</SHORT-NAME><ADMIN-DATA><SDGS>{sdg}</SDGS></ADMIN-DATA></AR-PACKAGE><AR-PACKAGE><SHORT-NAME>Target</SHORT-NAME></AR-PACKAGE><AR-PACKAGE><SHORT-NAME>Attr</SHORT-NAME></AR-PACKAGE><AR-PACKAGE><SHORT-NAME>Other</SHORT-NAME></AR-PACKAGE>"
        ),
    );
    let view = projection(&ws);
    for name in ["Target", "Attr", "Other"] {
        let owner = view.objects.iter().find(|o| o.short_name == name).unwrap();
        let object = ObjectRef::Existing {
            object_id: owner.object_id.clone(),
        };
        let rename = ConfigurationChange::RenameInstance {
            change_id: "rename".into(),
            object: object.clone(),
            expected_short_name: name.into(),
            short_name: "Renamed".into(),
        };
        if name == "Other" {
            let set = batch(&ws, vec![rename]);
            let preview = ws.prepare_change(&set).unwrap();
            ws.apply_change(&set, &preview.change_revision).unwrap();
            let original = fs::read_to_string(&view.sources[0].path).unwrap();
            assert_eq!(
                ws.source_text(&owner.source_id).unwrap(),
                original.replace(">Other<", ">Renamed<")
            );
            continue;
        }
        for change in [
            rename,
            ConfigurationChange::RemoveInstance {
                change_id: "remove".into(),
                object,
                expected_short_name: name.into(),
            },
        ] {
            let err = ws.prepare_change(&batch(&ws, vec![change])).unwrap_err();
            let json = serde_json::to_string(&err).unwrap();
            assert!(
                json.contains("opaque_extension_reference_impact_unknown"),
                "{json}"
            );
            assert!(json.contains(&owner.object_id), "{json}");
        }
    }
}

#[test]
fn product_sd_edges_follow_renames_and_closed_removals() {
    let scratch = Scratch::new();
    let mut ws = open(
        &scratch,
        r#"
<AR-PACKAGE><SHORT-NAME>Holder</SHORT-NAME><ADMIN-DATA><SDGS>
<SDG GID="AutosarWorkbenchDtc"><SD GID="MonitorFrameRef">/Target</SD></SDG>
<SDG GID="AutosarWorkbenchGlobalPduV1"><SD GID="SystemPduRef">/Target</SD></SDG>
<SDG GID="Vendor"><SD GID="Other">/Blocked/Child</SD><SD GID="Long">/TargetExtended</SD></SDG>
</SDGS></ADMIN-DATA></AR-PACKAGE>
<AR-PACKAGE><SHORT-NAME>Target</SHORT-NAME></AR-PACKAGE>
<AR-PACKAGE><SHORT-NAME>Blocked</SHORT-NAME></AR-PACKAGE>"#,
    );
    let view = projection(&ws);
    let object = |name: &str| ObjectRef::Existing {
        object_id: view
            .objects
            .iter()
            .find(|o| o.short_name == name)
            .unwrap()
            .object_id
            .clone(),
    };
    let remove = |name: &str, expected: &str| ConfigurationChange::RemoveInstance {
        change_id: name.into(),
        object: object(name),
        expected_short_name: expected.into(),
    };
    let err = ws
        .prepare_change(&batch(&ws, vec![remove("Blocked", "Blocked")]))
        .unwrap_err();
    assert!(
        serde_json::to_string(&err)
            .unwrap()
            .contains("opaque_extension_reference_impact_unknown")
    );
    let set = batch(
        &ws,
        vec![ConfigurationChange::RenameInstance {
            change_id: "rename".into(),
            object: object("Target"),
            expected_short_name: "Target".into(),
            short_name: "Renamed".into(),
        }],
    );
    let preview = ws.prepare_change(&set).unwrap();
    ws.apply_change(&set, &preview.change_revision).unwrap();
    let xml = ws.source_text(&view.sources[0].source_id).unwrap();
    assert_eq!(xml.matches(">/Renamed</SD>").count(), 2);
    assert!(xml.contains(">/TargetExtended</SD>"));
    let set = batch(
        &ws,
        vec![remove("Target", "Renamed"), remove("Holder", "Holder")],
    );
    let preview = ws.prepare_change(&set).unwrap();
    ws.apply_change(&set, &preview.change_revision).unwrap();
    assert_eq!(projection(&ws).objects.len(), 1);
}

fn invalid(scratch: &Scratch, counter: &str) -> Workspace {
    let catalog = write_extension(&scratch.0.join("extension"), |xml| {
        xml
        .replace("<MIN>0</MIN><MAX>18446744073709551615</MAX>", "<UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY><MIN>4</MIN><MAX>10</MAX><DEFAULT-VALUE>4</DEFAULT-VALUE>")
        .replace("<SHORT-NAME>Enabled</SHORT-NAME>", "<SHORT-NAME>Enabled</SHORT-NAME><LOWER-MULTIPLICITY>1</LOWER-MULTIPLICITY><UPPER-MULTIPLICITY>1</UPPER-MULTIPLICITY>")
    });
    let mut ws = open(
        scratch,
        &format!(
            r#"<AR-PACKAGE><SHORT-NAME>Project</SHORT-NAME><ELEMENTS>
<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Custom</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/Vendor/Custom</DEFINITION-REF><CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>Config</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/Vendor/Custom/Config</DEFINITION-REF><PARAMETER-VALUES>
<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/Vendor/Custom/Config/Counter</DEFINITION-REF><VALUE>{counter}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/Vendor/Custom/Config/Mode</DEFINITION-REF><VALUE>BAD</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
</PARAMETER-VALUES></ECUC-CONTAINER-VALUE></CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES></ELEMENTS></AR-PACKAGE>"#
        ),
    );
    ws.accept_definition_catalog(&catalog, &scratch.0.join("cache"))
        .unwrap();
    ws
}

fn field<'a>(view: &'a ProjectProjection, name: &str) -> &'a FieldDescriptor {
    view.fields
        .iter()
        .find(|field| field.definition.definition_id.ends_with(name))
        .unwrap()
}

fn issue<'a>(view: &'a ProjectProjection, name: &str) -> &'a ConfigurationDiagnostic {
    let id = &field(view, name).field_id;
    view.diagnostics
        .iter()
        .find(|d| {
            d.field_id.as_ref() == Some(id)
                && matches!(d.code.as_str(), "VALUE_RANGE" | "MULTIPLICITY_LOWER")
        })
        .unwrap_or_else(|| panic!("{name}: {:?}", view.diagnostics))
}

fn selection(issue: &ConfigurationDiagnostic, action: Option<usize>) -> DiagnosticFixSelection {
    DiagnosticFixSelection {
        diagnostic_id: issue.diagnostic_id.clone().unwrap(),
        action_id: action.map(|i| issue.remediations[i].action_id.clone()),
    }
}

#[test]
fn readonly_invalid_value_keeps_error_without_writes() {
    let scratch = Scratch::new();
    let ws = invalid(&scratch, "3<!--locked-->");
    let view = projection(&ws);
    assert!(!field(&view, "Counter").definition.writable);
    let error = issue(&view, "Counter");
    assert_eq!(error.code, "VALUE_RANGE");
    assert!(error.remediations.is_empty());
}

#[test]
fn merges_equivalent_writes_isolates_conflicts_and_undoes_the_batch() {
    let scratch = Scratch::new();
    let mut ws = invalid(&scratch, "3");
    let view = projection(&ws);
    let before = ws.source_text(&view.sources[0].source_id).unwrap();
    let depth = ws.history_state().undo_depth;
    let counter = issue(&view, "Counter");
    let missing = issue(&view, "Enabled");
    let mode = issue(&view, "Mode");
    assert_eq!(missing.code, "MULTIPLICITY_LOWER");
    for d in [counter, missing] {
        assert_eq!(d.remediations.len(), 1, "{d:?}");
        assert_eq!(d.remediations[0].kind, RemediationKind::AutoSafe);
        assert!(d.remediations[0].preferred);
    }
    assert_eq!(mode.remediations.len(), 2);
    assert!(
        mode.remediations
            .iter()
            .all(|a| a.kind == RemediationKind::GuidedChoice && !a.preferred)
    );
    let plan = ws
        .plan_diagnostic_fixes(&[
            selection(counter, None),
            selection(counter, Some(0)),
            selection(mode, None),
            selection(mode, Some(0)),
            selection(mode, Some(1)),
            selection(missing, None),
        ])
        .unwrap();
    assert_eq!(plan.change_set.changes.len(), 3);
    assert_eq!(
        plan.skipped.iter().map(|s| s.reason).collect::<Vec<_>>(),
        [SkipReason::ChoiceRequired, SkipReason::ConflictingWrite]
    );
    assert_eq!(ws.source_text(&view.sources[0].source_id).unwrap(), before);
    ws.apply_change(&plan.change_set, &plan.change_preview.change_revision)
        .unwrap();
    assert_eq!(ws.history_state().undo_depth, depth + 1);
    let after = ws.source_text(&view.sources[0].source_id).unwrap();
    for expected in ["4", "false", "ONE"] {
        assert!(
            after.contains(&format!("<VALUE>{expected}</VALUE>")),
            "{after}"
        );
    }
    assert_eq!(
        ws.plan_diagnostic_fixes(&[selection(counter, None)])
            .unwrap()
            .skipped[0]
            .reason,
        SkipReason::StaleDiagnostic
    );
    ws.undo().unwrap();
    assert_eq!(ws.source_text(&view.sources[0].source_id).unwrap(), before);
}

#[test]
fn preview_of_four_cannot_overwrite_a_concurrent_eight() {
    let scratch = Scratch::new();
    let mut ws = invalid(&scratch, "3");
    let view = projection(&ws);
    let plan = ws
        .plan_diagnostic_fixes(&[selection(issue(&view, "Counter"), None)])
        .unwrap();
    let impact = &plan.change_preview.impacts[0];
    for (raw, expected) in [(&impact.before, "3"), (&impact.after, "4")] {
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(raw).unwrap()["value"]["lexeme"],
            expected
        );
    }
    let edit = batch(
        &ws,
        vec![value_change(field(&view, "Counter"), "other", "8")],
    );
    let preview = ws.prepare_change(&edit).unwrap();
    ws.apply_change(&edit, &preview.change_revision).unwrap();
    let error = ws
        .apply_change(&plan.change_set, &plan.change_preview.change_revision)
        .unwrap_err();
    assert_eq!(
        serde_json::to_value(error).unwrap()["key"],
        "backend.arxml.changes.stale_change_preview"
    );
    assert_eq!(
        field(&projection(&ws), "Counter").current,
        ValueState::Explicit {
            value: TypedValue {
                kind: ValueKind::Integer,
                lexeme: "8".into()
            }
        }
    );
}

#[test]
fn legacy_diagnostics_and_unknown_actions_cannot_authorize_writes() {
    let scratch = Scratch::new();
    let ws = invalid(&scratch, "3");
    let view = projection(&ws);
    let counter = issue(&view, "Counter");
    let mut legacy = serde_json::to_value(counter).unwrap();
    let fields = legacy.as_object_mut().unwrap();
    fields.remove("diagnosticId");
    fields.remove("remediations");
    let old: ConfigurationDiagnostic = serde_json::from_value(legacy).unwrap();
    assert!(old.diagnostic_id.is_none() && old.remediations.is_empty());

    let mut wrong = selection(counter, None);
    wrong.action_id = Some(issue(&view, "Mode").remediations[0].action_id.clone());
    let plan = ws.plan_diagnostic_fixes(&[wrong]).unwrap();
    assert_eq!(plan.skipped[0].reason, SkipReason::UnavailableAction);
    assert!(plan.change_set.changes.is_empty());
    assert!(plan.change_preview.impacts.is_empty());
}

fn assert_stale_source_error(error: &autosar_config_core::LocalizedText, expected_path: &str) {
    let value = serde_json::to_value(error).unwrap();
    assert_eq!(
        value["key"],
        "backend.arxml.persistence.stale_source_reimport_required"
    );
    assert_eq!(value["params"]["path"], expected_path);
}

#[test]
fn external_source_change_blocks_a_prepared_fix() {
    let scratch = Scratch::new();
    let mut ws = invalid(&scratch, "3");
    let view = projection(&ws);
    let plan = ws
        .plan_diagnostic_fixes(&[selection(issue(&view, "Counter"), None)])
        .unwrap();
    let source = &view.sources[0];
    let original = ws.source_text(&source.source_id).unwrap();
    let external = original.replace("<VALUE>3</VALUE>", "<VALUE>8</VALUE>");
    assert_ne!(original, external);
    fs::write(&source.path, &external).unwrap();
    let err = ws
        .apply_change(&plan.change_set, &plan.change_preview.change_revision)
        .unwrap_err();
    assert_stale_source_error(&err, &source.path);
    assert_eq!(ws.source_text(&source.source_id).unwrap(), original);
    assert_eq!(fs::read_to_string(&source.path).unwrap(), external);
}

#[test]
fn external_source_change_blocks_empty_and_all_skipped_fix_planning() {
    let scratch = Scratch::new();
    let ws = invalid(&scratch, "3");
    let view = projection(&ws);
    let source = &view.sources[0];
    let original = ws.source_text(&source.source_id).unwrap();
    let external = original.replace("<VALUE>3</VALUE>", "<VALUE>8</VALUE>");
    assert_ne!(original, external);
    fs::write(&source.path, &external).unwrap();

    for err in [
        ws.plan_diagnostic_fixes(&[]).unwrap_err(),
        ws.plan_diagnostic_fixes_for_input(&[], "sess:1")
            .unwrap_err(),
        ws.plan_diagnostic_fixes_for_input(
            &[DiagnosticFixSelection {
                diagnostic_id: "99.0.deadbeef".into(),
                action_id: None,
            }],
            "sess:1",
        )
        .unwrap_err(),
    ] {
        assert_stale_source_error(&err, &source.path);
    }
}

#[test]
fn mixed_writable_and_readonly_source_fix_planning_is_fail_closed() {
    let scratch = Scratch::new();
    let dir = scratch.0.join("MixedReadonly");
    fs::create_dir(&dir).unwrap();
    let writable_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd">
<AR-PACKAGES><AR-PACKAGE><SHORT-NAME>WritablePkg</SHORT-NAME><ELEMENTS>
<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Can</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Can</DEFINITION-REF><CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>CanGeneral</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Can/CanGeneral</DEFINITION-REF></ECUC-CONTAINER-VALUE>
</CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES></ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>"#;
    let readonly_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd">
<AR-PACKAGES><AR-PACKAGE><SHORT-NAME>ExternalPkg</SHORT-NAME><ELEMENTS>
<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Os</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Os</DEFINITION-REF><CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>TaskRo</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Os/OsTask</DEFINITION-REF><PARAMETER-VALUES>
<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Os/OsTask/OsTaskPriority</DEFINITION-REF><VALUE>4294967296</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
</PARAMETER-VALUES></ECUC-CONTAINER-VALUE></CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES></ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>"#;
    fs::write(dir.join("writable.arxml"), writable_xml).unwrap();
    fs::write(dir.join("external-mcal.arxml"), readonly_xml).unwrap();
    let manifest = dir.join("workbench-project.json");
    let manifest_json = serde_json::json!({
        "formatVersion": 1,
        "name": "MixedReadonly",
        "declaredRelease": "R24-11",
        "profileHint": autosar_config_core::integration::PROFILE,
        "inputs": [
            { "path": "writable.arxml", "readonly": false, "roleHint": "source" },
            { "path": "external-mcal.arxml", "readonly": true, "roleHint": "external-mcal" }
        ],
        "applicationInputs": [],
        "acceptedExtensionDefinitions": []
    });
    fs::write(
        &manifest,
        serde_json::to_vec_pretty(&manifest_json).unwrap(),
    )
    .unwrap();

    let mut ws = Workspace::open_project_manifest(&manifest, &scratch.0.join("cache")).unwrap();
    let view = projection(&ws);
    let ro_source = view
        .sources
        .iter()
        .find(|s| s.path.ends_with("external-mcal.arxml"))
        .unwrap();
    assert!(ro_source.readonly);
    assert_eq!(ro_source.role_hint.as_deref(), Some("external-mcal"));

    let writable_field = view
        .fields
        .iter()
        .find(|f| f.definition.definition_id.ends_with("/CanDevErrorDetect"))
        .unwrap();
    let ro_field = view
        .fields
        .iter()
        .find(|f| f.definition.definition_id.ends_with("/OsTaskPriority"))
        .unwrap();
    let writable_diag = view
        .diagnostics
        .iter()
        .find(|d| d.field_id.as_ref() == Some(&writable_field.field_id))
        .unwrap();
    let ro_diag = view
        .diagnostics
        .iter()
        .find(|d| d.field_id.as_ref() == Some(&ro_field.field_id))
        .unwrap();
    assert!(!writable_diag.remediations.is_empty());
    assert!(ro_diag.remediations.is_empty());

    let writable_sel = selection(writable_diag, None);
    let ro_sel = DiagnosticFixSelection {
        diagnostic_id: ro_diag.diagnostic_id.clone().unwrap(),
        action_id: None,
    };
    for mixed in [
        vec![writable_sel.clone(), ro_sel.clone()],
        vec![ro_sel, writable_sel.clone()],
    ] {
        let err = ws
            .plan_diagnostic_fixes_for_input(&mixed, "sess:42")
            .unwrap_err();
        let val = serde_json::to_value(err).unwrap();
        assert_eq!(val["key"], "backend.arxml.projection.readonly_source");
        assert_eq!(val["params"]["path"], "external-mcal.arxml");
    }

    let plan = ws
        .plan_diagnostic_fixes_for_input(&[writable_sel], "sess:42")
        .unwrap();
    assert_eq!(plan.change_set.changes.len(), 1);
    assert!(plan.skipped.is_empty());
    ws.apply_change(&plan.change_set, &plan.change_preview.change_revision)
        .unwrap();
    assert_eq!(ws.source_text(&ro_source.source_id).unwrap(), readonly_xml);
    assert_ne!(
        ws.source_text(
            &view
                .sources
                .iter()
                .find(|s| s.path.ends_with("writable.arxml"))
                .unwrap()
                .source_id
        )
        .unwrap(),
        writable_xml
    );
}
