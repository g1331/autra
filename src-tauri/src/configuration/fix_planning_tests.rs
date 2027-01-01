use super::{
    run_apply_configuration_change, run_plan_diagnostic_fixes, run_plan_diagnostic_fixes_with_hook,
    run_prepare_configuration_change, run_project_projection,
};
use crate::workbench::{AppState, OperationKind};
use autosar_config_core::Workspace;
use autosar_config_core::project_model::{
    ChangeSet, ConfigurationChange, ConfigurationDiagnostic, DiagnosticFixSelection, FieldRef,
    ProjectProjection, RemediationKind, SkipReason, TypedValue, ValueKind, ValueState,
};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

static NEXT_DIR_ID: AtomicU64 = AtomicU64::new(1);

struct TempDir(PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Self {
        let id = NEXT_DIR_ID.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "autra-desktop-fix-plan-{prefix}-{}-{id}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn fixable_arxml(task_priority: &str, schedule: &str, include_can_det: bool) -> String {
    let can_params = if include_can_det {
        r#"<PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Can/CanGeneral/CanDevErrorDetect</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES>"#
    } else {
        ""
    };
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd">
<AR-PACKAGES><AR-PACKAGE><SHORT-NAME>Project</SHORT-NAME><ELEMENTS>
<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Can</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Can</DEFINITION-REF><CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>CanGeneral</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Can/CanGeneral</DEFINITION-REF>{can_params}
</ECUC-CONTAINER-VALUE></CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>
<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Os</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Os</DEFINITION-REF><CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>TaskMain</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Os/OsTask</DEFINITION-REF><PARAMETER-VALUES>
<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Os/OsTask/OsTaskPriority</DEFINITION-REF><VALUE>{task_priority}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Os/OsTask/OsTaskSchedule</DEFINITION-REF><VALUE>{schedule}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
</PARAMETER-VALUES></ECUC-CONTAINER-VALUE></CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>
</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AUTOSAR>"#
    )
}

fn open_workspace_in_state(state: &Arc<AppState>, workspace: Workspace) -> String {
    let fp = state.capabilities().unwrap().fingerprint;
    let op = state
        .begin(
            &fp,
            autosar_config_core::product_message!("backend.operation.open"),
            OperationKind::Open,
        )
        .unwrap();
    let reply = op.publish(workspace, true, ()).unwrap();
    reply.capabilities.fingerprint
}

fn uncompacted_projection(state: &Arc<AppState>, fp: &str) -> ProjectProjection {
    state
        .read_workspace(fp, |ws| ws.project_projection(fp))
        .unwrap()
        .value
}

fn find_diag<'a>(
    projection: &'a ProjectProjection,
    def_suffix: &str,
) -> &'a ConfigurationDiagnostic {
    let field = projection
        .fields
        .iter()
        .find(|f| f.definition.definition_id.ends_with(def_suffix))
        .unwrap_or_else(|| panic!("missing field {def_suffix}"));
    projection
        .diagnostics
        .iter()
        .find(|d| {
            d.field_id.as_ref() == Some(&field.field_id)
                && matches!(d.code.as_str(), "VALUE_RANGE" | "MULTIPLICITY_LOWER")
        })
        .unwrap_or_else(|| panic!("missing diagnostic for {def_suffix}"))
}

fn select_action(
    diag: &ConfigurationDiagnostic,
    action_index: Option<usize>,
) -> DiagnosticFixSelection {
    DiagnosticFixSelection {
        diagnostic_id: diag.diagnostic_id.clone().unwrap(),
        action_id: action_index.map(|i| diag.remediations[i].action_id.clone()),
    }
}

fn expect_err<T>(
    result: Result<T, autosar_config_core::LocalizedText>,
) -> autosar_config_core::LocalizedText {
    match result {
        Ok(_) => panic!("expected Err, got Ok"),
        Err(error) => error,
    }
}

fn message_key(error: &autosar_config_core::LocalizedText) -> String {
    serde_json::to_value(error).unwrap()["key"]
        .as_str()
        .unwrap_or_default()
        .to_owned()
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
fn desktop_fix_planning_applies_atomically_and_undoes_in_single_step() {
    let temp = TempDir::new("main-loop");
    let state = AppState::new(temp.path().join("settings.json")).unwrap();
    let arxml = temp.path().join("ecu.arxml");
    let before = fixable_arxml("5", "INVALID_SCHED", false);
    fs::write(&arxml, &before).unwrap();

    let ws = Workspace::open(vec![arxml]).unwrap();
    let fp1 = open_workspace_in_state(&state, ws);

    // Compact IPC projection preserves diagnostic_id and remediations directly on wire.
    let compact_reply = run_project_projection(&state, &fp1, None).unwrap();
    assert!(compact_reply.value.compact.is_some());
    assert!(compact_reply.value.diagnostics.iter().any(|d| {
        d.diagnostic_id.is_some()
            && d.remediations
                .iter()
                .any(|r| r.kind == RemediationKind::AutoSafe && r.preferred)
    }));
    assert!(compact_reply.value.diagnostics.iter().any(|d| {
        d.diagnostic_id.is_some()
            && d.remediations
                .iter()
                .any(|r| r.kind == RemediationKind::GuidedChoice && !r.preferred)
    }));

    let full = uncompacted_projection(&state, &fp1);
    let source_id = full.sources[0].source_id.clone();
    let det_diag = find_diag(&full, "/CanDevErrorDetect");
    let sched_diag = find_diag(&full, "/OsTaskSchedule");
    assert_eq!(det_diag.code, "MULTIPLICITY_LOWER");
    assert_eq!(det_diag.remediations.len(), 1);
    assert_eq!(det_diag.remediations[0].kind, RemediationKind::AutoSafe);
    assert!(det_diag.remediations[0].preferred);
    assert!(sched_diag.remediations.len() >= 2);
    assert!(
        sched_diag
            .remediations
            .iter()
            .all(|r| r.kind == RemediationKind::GuidedChoice && !r.preferred)
    );

    let planned = run_plan_diagnostic_fixes(
        &state,
        &fp1,
        vec![
            select_action(det_diag, None),
            select_action(sched_diag, Some(0)),
        ],
    )
    .unwrap();
    assert_eq!(planned.capabilities.fingerprint, fp1);
    assert_eq!(planned.value.change_set.input_fingerprint, fp1);
    assert_eq!(planned.value.change_preview.input_fingerprint, fp1);
    assert!(!planned.value.change_preview.change_revision.is_empty());
    assert_eq!(planned.value.change_set.changes.len(), 2);
    assert_eq!(planned.value.change_preview.impacts.len(), 2);
    assert!(planned.value.skipped.is_empty());
    // Planning is strictly read-only on workspace bytes.
    assert_eq!(
        state
            .read_workspace(&fp1, |w| w.source_text(&source_id))
            .unwrap()
            .value,
        before
    );

    let applied = run_apply_configuration_change(
        &state,
        &fp1,
        planned.value.change_set,
        &planned.value.change_preview.change_revision,
        None,
    )
    .unwrap();
    let fp2 = applied.capabilities.fingerprint.clone();
    assert_ne!(fp2, fp1);
    assert!(applied.capabilities.can_undo);
    assert!(!applied.capabilities.can_redo);
    let after_xml = state
        .read_workspace(&fp2, |w| w.source_text(&source_id))
        .unwrap()
        .value;
    assert_ne!(after_xml, before);
    assert!(after_xml.contains("<VALUE>false</VALUE>"), "{after_xml}");
    assert!(!after_xml.contains("INVALID_SCHED"), "{after_xml}");

    let post_apply = uncompacted_projection(&state, &fp2);
    for fixed_field in [&det_diag.field_id, &sched_diag.field_id] {
        assert!(
            !post_apply.diagnostics.iter().any(|d| {
                d.field_id == *fixed_field
                    && matches!(d.code.as_str(), "VALUE_RANGE" | "MULTIPLICITY_LOWER")
            }),
            "expected diagnostic for {fixed_field:?} to be resolved after apply"
        );
    }

    // Single-step undo restores original bytes and original diagnostics completely.
    let undone = state.undo_workspace(&fp2).unwrap();
    let fp3 = undone.capabilities.fingerprint.clone();
    assert_ne!(fp3, fp2);
    assert!(!undone.capabilities.can_undo);
    assert!(undone.capabilities.can_redo);
    assert_eq!(
        state
            .read_workspace(&fp3, |w| w.source_text(&source_id))
            .unwrap()
            .value,
        before
    );
    let restored = uncompacted_projection(&state, &fp3);
    let restored_det = find_diag(&restored, "/CanDevErrorDetect");
    let restored_sched = find_diag(&restored, "/OsTaskSchedule");
    assert_eq!(restored_det.code, "MULTIPLICITY_LOWER");
    assert_eq!(restored_sched.code, "VALUE_RANGE");
}

#[test]
fn desktop_fix_plan_is_fail_closed_across_project_switch() {
    let temp = TempDir::new("switch-project");
    let state = AppState::new(temp.path().join("settings.json")).unwrap();
    let dir_a = temp.path().join("a");
    let dir_b = temp.path().join("b");
    fs::create_dir_all(&dir_a).unwrap();
    fs::create_dir_all(&dir_b).unwrap();
    let file_a = dir_a.join("ecu.arxml");
    let file_b = dir_b.join("ecu.arxml");
    fs::write(&file_a, fixable_arxml("5", "INVALID_SCHED", false)).unwrap();
    let xml_b = fixable_arxml("5", "INVALID_SCHED", false);
    fs::write(&file_b, &xml_b).unwrap();

    let fp_a = open_workspace_in_state(&state, Workspace::open(vec![file_a]).unwrap());
    let proj_a = uncompacted_projection(&state, &fp_a);
    let det_a = find_diag(&proj_a, "/CanDevErrorDetect");
    let plan_a = run_plan_diagnostic_fixes(&state, &fp_a, vec![select_action(det_a, None)])
        .unwrap()
        .value;

    // Switch session to Project B.
    let fp_b = open_workspace_in_state(&state, Workspace::open(vec![file_b]).unwrap());
    assert_ne!(fp_b, fp_a);
    let src_b = uncompacted_projection(&state, &fp_b).sources[0]
        .source_id
        .clone();

    // 1. Old fingerprint fp_a rejected by session gate.
    let err_old_fp = expect_err(run_apply_configuration_change(
        &state,
        &fp_a,
        plan_a.change_set.clone(),
        &plan_a.change_preview.change_revision,
        None,
    ));
    assert_eq!(message_key(&err_old_fp), "backend.workbench.stale_delivery");

    // 2. Current fingerprint fp_b with old ChangeSet rejected by batch token check.
    let err_new_fp = expect_err(run_apply_configuration_change(
        &state,
        &fp_b,
        plan_a.change_set.clone(),
        &plan_a.change_preview.change_revision,
        None,
    ));
    assert_eq!(
        message_key(&err_new_fp),
        "backend.configuration.change_identity_mismatch"
    );

    // 3. Tampered input_fingerprint to match fp_b still rejected by workspace_epoch / change_revision.
    let mut tampered = plan_a.change_set.clone();
    tampered.input_fingerprint = fp_b.clone();
    let err_tampered = expect_err(run_apply_configuration_change(
        &state,
        &fp_b,
        tampered,
        &plan_a.change_preview.change_revision,
        None,
    ));
    assert_eq!(
        message_key(&err_tampered),
        "backend.arxml.changes.stale_change_set_identity"
    );

    // Zero side effects on Project B.
    assert_eq!(state.capabilities().unwrap().fingerprint, fp_b);
    assert!(!state.capabilities().unwrap().can_undo);
    assert_eq!(
        state
            .read_workspace(&fp_b, |w| w.source_text(&src_b))
            .unwrap()
            .value,
        xml_b
    );
}

#[test]
fn desktop_fix_plan_is_fail_closed_after_external_disk_modification() {
    let temp = TempDir::new("external-edit");
    let state = AppState::new(temp.path().join("settings.json")).unwrap();
    let file = temp.path().join("ecu.arxml");
    let before = fixable_arxml("5", "INVALID_SCHED", false);
    fs::write(&file, &before).unwrap();

    let fp = open_workspace_in_state(&state, Workspace::open(vec![file.clone()]).unwrap());
    let proj = uncompacted_projection(&state, &fp);
    let source_id = proj.sources[0].source_id.clone();
    let source_path = proj.sources[0].path.clone();
    let det = find_diag(&proj, "/CanDevErrorDetect");
    let plan = run_plan_diagnostic_fixes(&state, &fp, vec![select_action(det, None)])
        .unwrap()
        .value;

    // Modify file directly on disk after planning.
    let external = before.replace("<VALUE>5</VALUE>", "<VALUE>9</VALUE>");
    assert_ne!(external, before);
    fs::write(&file, &external).unwrap();

    let apply_err = expect_err(run_apply_configuration_change(
        &state,
        &fp,
        plan.change_set,
        &plan.change_preview.change_revision,
        None,
    ));
    assert_stale_source_error(&apply_err, &source_path);
    // Even empty selection planning must fail closed once source files diverged on disk.
    let empty_plan_err = expect_err(run_plan_diagnostic_fixes(&state, &fp, Vec::new()));
    assert_stale_source_error(&empty_plan_err, &source_path);

    // Neither external disk content nor in-memory snapshot was overwritten.
    assert_eq!(fs::read_to_string(&file).unwrap(), external);
    assert_eq!(
        state
            .read_workspace(&fp, |w| w.source_text(&source_id))
            .unwrap()
            .value,
        before
    );
}

#[test]
fn desktop_fix_plan_is_fail_closed_after_concurrent_configuration_edit() {
    let temp = TempDir::new("concurrent-edit");
    let state = AppState::new(temp.path().join("settings.json")).unwrap();
    let file = temp.path().join("ecu.arxml");
    fs::write(&file, fixable_arxml("5", "INVALID_SCHED", false)).unwrap();

    let fp1 = open_workspace_in_state(&state, Workspace::open(vec![file]).unwrap());
    let proj = uncompacted_projection(&state, &fp1);
    let source_id = proj.sources[0].source_id.clone();
    let det = find_diag(&proj, "/CanDevErrorDetect");
    let plan = run_plan_diagnostic_fixes(&state, &fp1, vec![select_action(det, None)])
        .unwrap()
        .value;

    // Commit another configuration edit on OsTaskPriority (5 -> 12).
    let prio_field = proj
        .fields
        .iter()
        .find(|f| f.definition.definition_id.ends_with("/OsTaskPriority"))
        .unwrap();
    let other_set = ChangeSet {
        workspace_epoch: proj.workspace_epoch.clone(),
        input_fingerprint: fp1.clone(),
        definition_fingerprint: proj.definition_fingerprint.clone(),
        changes: vec![ConfigurationChange::SetValue {
            change_id: "edit-prio".into(),
            field: FieldRef::Existing {
                field_id: prio_field.field_id.clone(),
            },
            expected: prio_field.current.clone(),
            value: ValueState::Explicit {
                value: TypedValue {
                    kind: ValueKind::Integer,
                    lexeme: "12".into(),
                },
            },
        }],
    };
    let other_preview = run_prepare_configuration_change(&state, &fp1, other_set.clone())
        .unwrap()
        .value;
    let fp2 = run_apply_configuration_change(
        &state,
        &fp1,
        other_set,
        &other_preview.change_revision,
        None,
    )
    .unwrap()
    .capabilities
    .fingerprint;
    assert_ne!(fp2, fp1);

    // Submitting stale plan fails with fp1, with fp2, and even with tampered input_fingerprint.
    assert_eq!(
        message_key(&expect_err(run_apply_configuration_change(
            &state,
            &fp1,
            plan.change_set.clone(),
            &plan.change_preview.change_revision,
            None,
        ))),
        "backend.workbench.stale_delivery"
    );
    assert_eq!(
        message_key(&expect_err(run_apply_configuration_change(
            &state,
            &fp2,
            plan.change_set.clone(),
            &plan.change_preview.change_revision,
            None,
        ))),
        "backend.configuration.change_identity_mismatch"
    );
    let mut tampered = plan.change_set.clone();
    tampered.input_fingerprint = fp2.clone();
    assert_eq!(
        message_key(&expect_err(run_apply_configuration_change(
            &state,
            &fp2,
            tampered,
            &plan.change_preview.change_revision,
            None,
        ))),
        "backend.arxml.changes.stale_change_preview"
    );

    let xml = state
        .read_workspace(&fp2, |w| w.source_text(&source_id))
        .unwrap()
        .value;
    assert!(xml.contains("<VALUE>12</VALUE>"), "{xml}");
    assert!(!xml.contains("CanDevErrorDetect"), "{xml}");
}

#[test]
fn desktop_fix_plan_isolates_conflicts_stale_ids_and_rejects_empty_apply() {
    let temp = TempDir::new("conflicts-and-empty");
    let state = AppState::new(temp.path().join("settings.json")).unwrap();
    let file = temp.path().join("ecu.arxml");
    fs::write(&file, fixable_arxml("5", "INVALID_SCHED", false)).unwrap();

    let fp = open_workspace_in_state(&state, Workspace::open(vec![file]).unwrap());
    let proj = uncompacted_projection(&state, &fp);
    let det = find_diag(&proj, "/CanDevErrorDetect");
    let sched = find_diag(&proj, "/OsTaskSchedule");
    assert!(sched.remediations.len() >= 2);

    // Same field conflicting choices + missing choice + stale ID + wrong action ID.
    let stale_sel = DiagnosticFixSelection {
        diagnostic_id: "99.0.0000000000000000".into(),
        action_id: None,
    };
    let wrong_action_sel = DiagnosticFixSelection {
        diagnostic_id: det.diagnostic_id.clone().unwrap(),
        action_id: Some(sched.remediations[0].action_id.clone()),
    };
    let mixed = run_plan_diagnostic_fixes(
        &state,
        &fp,
        vec![
            select_action(sched, Some(0)),
            select_action(sched, Some(1)),
            select_action(sched, None),
            stale_sel.clone(),
            wrong_action_sel,
        ],
    )
    .unwrap()
    .value;
    assert_eq!(mixed.change_set.changes.len(), 1);
    assert_eq!(
        mixed.change_set.changes[0],
        sched.remediations[0].changes[0]
    );
    assert_eq!(
        mixed.skipped.iter().map(|s| s.reason).collect::<Vec<_>>(),
        vec![
            SkipReason::ConflictingWrite,
            SkipReason::ChoiceRequired,
            SkipReason::StaleDiagnostic,
            SkipReason::UnavailableAction,
        ]
    );

    // Empty and all-skipped plans return empty impacts + empty change_revision and cannot apply.
    let baseline_history = state
        .read_workspace(&fp, |w| Ok(w.history_state()))
        .unwrap()
        .value;
    assert_eq!(baseline_history.undo_depth, 0);
    assert_eq!(baseline_history.redo_depth, 0);
    for selections in [Vec::new(), vec![stale_sel]] {
        let empty_plan = run_plan_diagnostic_fixes(&state, &fp, selections)
            .unwrap()
            .value;
        assert!(empty_plan.change_set.changes.is_empty());
        assert!(empty_plan.change_preview.impacts.is_empty());
        assert!(empty_plan.change_preview.change_revision.is_empty());
        assert_eq!(empty_plan.change_set.input_fingerprint, fp);
        assert_eq!(empty_plan.change_preview.input_fingerprint, fp);
        assert_eq!(
            empty_plan.change_preview.definition_fingerprint,
            proj.definition_fingerprint
        );

        let err = expect_err(run_apply_configuration_change(
            &state,
            &fp,
            empty_plan.change_set,
            &empty_plan.change_preview.change_revision,
            None,
        ));
        assert_eq!(
            message_key(&err),
            "backend.arxml.changes.stale_change_preview"
        );

        let caps = state.capabilities().unwrap();
        assert_eq!(caps.fingerprint, fp);
        assert!(!caps.can_undo);
        assert!(!caps.can_redo);
        let history = state
            .read_workspace(&fp, |w| Ok(w.history_state()))
            .unwrap()
            .value;
        assert_eq!(history.undo_depth, baseline_history.undo_depth);
        assert_eq!(history.redo_depth, baseline_history.redo_depth);
        assert!(!history.can_undo);
        assert!(!history.can_redo);
    }
}

#[test]
fn desktop_fix_plan_guards_readonly_source_in_mixed_project() {
    let temp = TempDir::new("mixed-readonly");
    let state = AppState::new(temp.path().join("settings.json")).unwrap();
    let project_dir = temp.path().join("project");
    fs::create_dir_all(&project_dir).unwrap();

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
    fs::write(project_dir.join("writable.arxml"), writable_xml).unwrap();
    fs::write(project_dir.join("external-mcal.arxml"), readonly_xml).unwrap();
    let manifest = project_dir.join("workbench-project.json");
    fs::write(
        &manifest,
        serde_json::to_vec_pretty(&serde_json::json!({
            "formatVersion": 1,
            "name": "MixedDesktop",
            "declaredRelease": "R24-11",
            "profileHint": autosar_config_core::integration::PROFILE,
            "inputs": [
                { "path": "writable.arxml", "readonly": false, "roleHint": "source" },
                { "path": "external-mcal.arxml", "readonly": true, "roleHint": "external-mcal" }
            ],
            "applicationInputs": [],
            "acceptedExtensionDefinitions": []
        }))
        .unwrap(),
    )
    .unwrap();

    let ws = Workspace::open_project_manifest(&manifest, &temp.path().join("cache")).unwrap();
    let fp = open_workspace_in_state(&state, ws);

    let compact = run_project_projection(&state, &fp, None).unwrap().value;
    let ro_source = compact
        .sources
        .iter()
        .find(|s| s.path.ends_with("external-mcal.arxml"))
        .unwrap();
    assert!(ro_source.readonly);
    assert_eq!(ro_source.role_hint.as_deref(), Some("external-mcal"));

    let full = uncompacted_projection(&state, &fp);
    let writable_diag = find_diag(&full, "/CanDevErrorDetect");
    let ro_diag = find_diag(&full, "/OsTaskPriority");
    assert!(ro_diag.remediations.is_empty());

    let writable_sel = select_action(writable_diag, None);
    let ro_sel = DiagnosticFixSelection {
        diagnostic_id: ro_diag.diagnostic_id.clone().unwrap(),
        action_id: None,
    };

    let mixed_err = expect_err(run_plan_diagnostic_fixes(
        &state,
        &fp,
        vec![writable_sel.clone(), ro_sel],
    ));
    let mixed_val = serde_json::to_value(mixed_err).unwrap();
    assert_eq!(mixed_val["key"], "backend.arxml.projection.readonly_source");
    assert_eq!(mixed_val["params"]["path"], "external-mcal.arxml");

    let writable_plan = run_plan_diagnostic_fixes(&state, &fp, vec![writable_sel])
        .unwrap()
        .value;
    let fp2 = run_apply_configuration_change(
        &state,
        &fp,
        writable_plan.change_set,
        &writable_plan.change_preview.change_revision,
        None,
    )
    .unwrap()
    .capabilities
    .fingerprint;
    assert_eq!(
        state
            .read_workspace(&fp2, |w| w.source_text(&ro_source.source_id))
            .unwrap()
            .value,
        readonly_xml
    );
}

#[test]
fn desktop_fix_plan_does_not_preempt_active_operation() {
    let temp = TempDir::new("non-preemptive-active-op");
    let state = AppState::new(temp.path().join("settings.json")).unwrap();
    let file = temp.path().join("ecu.arxml");
    fs::write(&file, fixable_arxml("5", "INVALID_SCHED", false)).unwrap();

    let fp = open_workspace_in_state(&state, Workspace::open(vec![file]).unwrap());
    let proj = uncompacted_projection(&state, &fp);
    let det = find_diag(&proj, "/CanDevErrorDetect");
    let selection = select_action(det, None);

    // An in-flight Read operation must not be preempted or invalidated by diagnostic fix planning.
    let active_read = state
        .begin(
            &fp,
            autosar_config_core::product_message!("backend.operation.validate"),
            OperationKind::Read,
        )
        .unwrap();
    let read_err = expect_err(run_plan_diagnostic_fixes(
        &state,
        &fp,
        vec![selection.clone()],
    ));
    assert_eq!(message_key(&read_err), "backend.workbench.operation_active");
    assert_eq!(state.capabilities().unwrap().fingerprint, fp);
    let active_reply = active_read.commit(|_| Ok(())).unwrap();
    assert_eq!(active_reply.capabilities.fingerprint, fp);

    // An in-flight Edit operation must likewise remain undisturbed by diagnostic fix planning.
    let active_edit = state
        .begin(
            &fp,
            autosar_config_core::product_message!("backend.operation.apply_configuration_change"),
            OperationKind::Edit,
        )
        .unwrap();
    let edit_err = expect_err(run_plan_diagnostic_fixes(
        &state,
        &fp,
        vec![selection.clone()],
    ));
    assert_eq!(message_key(&edit_err), "backend.workbench.operation_active");
    assert_eq!(state.capabilities().unwrap().fingerprint, fp);
    let edit_reply = active_edit.commit(|_| Ok(())).unwrap();
    assert_eq!(edit_reply.capabilities.fingerprint, fp);

    // Once no operation is active, planning succeeds against the preserved fingerprint.
    let planned = run_plan_diagnostic_fixes(&state, &fp, vec![selection]).unwrap();
    assert_eq!(planned.capabilities.fingerprint, fp);
    assert_eq!(planned.value.change_set.input_fingerprint, fp);
}

#[test]
fn desktop_fix_plan_rejects_commit_when_preempted_by_concurrent_edit() {
    use std::time::Duration;

    let temp = TempDir::new("preempted-before-commit");
    let state = AppState::new(temp.path().join("settings.json")).unwrap();
    let file = temp.path().join("ecu.arxml");
    fs::write(&file, fixable_arxml("5", "INVALID_SCHED", false)).unwrap();

    let fp1 = open_workspace_in_state(&state, Workspace::open(vec![file]).unwrap());
    let proj1 = uncompacted_projection(&state, &fp1);
    let source_id = proj1.sources[0].source_id.clone();
    let det1 = find_diag(&proj1, "/CanDevErrorDetect");
    let sel1 = select_action(det1, None);

    // Case 1: Concurrent Edit begins while plan_diagnostic_fixes holds its Read snapshot
    // and remains active across plan_diagnostic_fixes' commit attempt.
    let fp2 = std::thread::scope(|scope| {
        let (entered_tx, entered_rx) = std::sync::mpsc::sync_channel(0);
        let (release_tx, release_rx) = std::sync::mpsc::sync_channel(0);
        let worker_state = Arc::clone(&state);
        let worker_fp = fp1.clone();
        let worker = scope.spawn(move || {
            run_plan_diagnostic_fixes_with_hook(&worker_state, &worker_fp, vec![sel1], || {
                entered_tx.send(()).unwrap();
                let _ = release_rx.recv();
            })
        });

        entered_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("fix planning never reached pre-commit pause");
        let preempting_edit = state
            .begin(
                &fp1,
                autosar_config_core::product_message!(
                    "backend.operation.apply_configuration_change"
                ),
                OperationKind::Edit,
            )
            .expect("concurrent Edit must supersede in-flight Read planning");
        assert_ne!(state.capabilities().unwrap().fingerprint, fp1);

        release_tx.send(()).unwrap();
        let plan_err = expect_err(worker.join().unwrap());
        assert_eq!(message_key(&plan_err), "backend.workbench.stale_delivery");

        let edit_reply = preempting_edit.commit(|_| Ok(())).unwrap();
        assert_ne!(edit_reply.capabilities.fingerprint, fp1);
        edit_reply.capabilities.fingerprint
    });

    // Case 2: Real configuration apply preempts and mutates workspace before commit.
    let proj2 = uncompacted_projection(&state, &fp2);
    let det2 = find_diag(&proj2, "/CanDevErrorDetect");
    let sel2 = select_action(det2, None);
    let prio_field = proj2
        .fields
        .iter()
        .find(|f| f.definition.definition_id.ends_with("/OsTaskPriority"))
        .unwrap();
    let other_set = ChangeSet {
        workspace_epoch: proj2.workspace_epoch.clone(),
        input_fingerprint: fp2.clone(),
        definition_fingerprint: proj2.definition_fingerprint.clone(),
        changes: vec![ConfigurationChange::SetValue {
            change_id: "edit-prio".into(),
            field: FieldRef::Existing {
                field_id: prio_field.field_id.clone(),
            },
            expected: prio_field.current.clone(),
            value: ValueState::Explicit {
                value: TypedValue {
                    kind: ValueKind::Integer,
                    lexeme: "12".into(),
                },
            },
        }],
    };
    let other_preview = run_prepare_configuration_change(&state, &fp2, other_set.clone())
        .unwrap()
        .value;
    assert_eq!(state.capabilities().unwrap().fingerprint, fp2);

    let fp3 = std::thread::scope(|scope| {
        let (entered_tx, entered_rx) = std::sync::mpsc::sync_channel(0);
        let (release_tx, release_rx) = std::sync::mpsc::sync_channel(0);
        let worker_state = Arc::clone(&state);
        let worker_fp = fp2.clone();
        let worker = scope.spawn(move || {
            run_plan_diagnostic_fixes_with_hook(&worker_state, &worker_fp, vec![sel2], || {
                entered_tx.send(()).unwrap();
                let _ = release_rx.recv();
            })
        });

        entered_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("fix planning never reached pre-commit pause");
        let applied = run_apply_configuration_change(
            &state,
            &fp2,
            other_set,
            &other_preview.change_revision,
            None,
        )
        .expect("concurrent apply must supersede in-flight Read planning");

        release_tx.send(()).unwrap();
        let plan_err = expect_err(worker.join().unwrap());
        assert_eq!(message_key(&plan_err), "backend.workbench.stale_delivery");
        applied.capabilities.fingerprint
    });

    assert_ne!(fp3, fp2);
    assert_eq!(state.capabilities().unwrap().fingerprint, fp3);
    let xml = state
        .read_workspace(&fp3, |w| w.source_text(&source_id))
        .unwrap()
        .value;
    assert!(xml.contains("<VALUE>12</VALUE>"), "{xml}");
    assert!(!xml.contains("CanDevErrorDetect"), "{xml}");
}
