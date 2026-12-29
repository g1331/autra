use super::{Scratch, dbc_channel_addition::generate};
use autosar_config_core::integration::testbench::TestbenchCatalog;
use autosar_config_core::{Workspace, arxml::diagnostics::DiagnosticChange};
use serde_json::{Value, json};
use std::fs;

fn change(v: Value) -> DiagnosticChange {
    serde_json::from_value(v).unwrap()
}
fn verify(w: &mut Workspace) {
    let issues = w.validate().unwrap().issues;
    assert!(issues.is_empty(), "{issues:?}");
    let report = w.inspect_integration();
    assert!(report.diagnostics.is_empty(), "{:?}", report.diagnostics);
    generate(w, &Scratch::new());
}
fn cycle(v: Value) {
    let dir = Scratch::new();
    let mut w = Workspace::create(&dir.0, "Demo").unwrap();
    let r = change(v);
    let preview = w.preview_diagnostic_change(&r).unwrap();
    assert!(!preview.files.is_empty());
    assert_eq!(w.history_state().undo_depth, 0);
    let path = w
        .apply_diagnostic_change(&r, Some(&preview.revision))
        .unwrap();
    assert_eq!(w.history_state().undo_depth, 1);
    verify(&mut w);
    w.undo().unwrap();
    assert!(!w.view().dirty);
    w.redo().unwrap();
    let delete = DiagnosticChange::Delete(path.clone());
    let deletion = w.preview_diagnostic_change(&delete).unwrap();
    assert!(deletion.removed.contains(&path));
    assert!(deletion.references.is_empty(), "{:?}", deletion.references);
    w.apply_diagnostic_change(&delete, None).unwrap();
    verify(&mut w);
    w.undo().unwrap();
    assert_eq!(
        w.preview_diagnostic_change(&delete).unwrap().files,
        deletion.files
    );
}
#[test]
fn did() {
    cycle(json!({"did":{"name":"Vin","id":"0xF190","length":17,"writable":true}}))
}
#[test]
fn routine() {
    cycle(
        json!({"routine":{"name":"Check","id":"513","start":{"inputBytes":2},"stop":{},"result":{"outputBytes":4}}}),
    )
}
#[test]
fn security() {
    cycle(json!({"security":{"name":"LevelOne"}}))
}
#[test]
fn block() {
    cycle(json!({"block":{"name":"UserData","redundant":true}}))
}
#[test]
fn event() {
    cycle(json!({"event":{"name":"Fault","dtc":"0x001234"}}))
}

fn add_fault(w: &mut Workspace, name: &str, dtc: &str) -> String {
    w.apply_diagnostic_change(&change(json!({"event":{"name":name,"dtc":dtc}})), None)
        .unwrap()
}

fn catalog(w: &mut Workspace) -> TestbenchCatalog {
    let issues = w.validate().unwrap().issues;
    assert!(issues.is_empty(), "{issues:?}");
    TestbenchCatalog::from_plan(w.integration_plan().unwrap().description())
}

fn assert_dtc_services(w: &mut Workspace, name: &str) {
    let catalog = catalog(w);
    let diag = catalog.diagnostic.as_ref().unwrap();
    assert_eq!(diag.supported_services, [0x10, 0x3e, 0x22, 0x19, 0x14]);
    assert!(
        diag.dem
            .as_ref()
            .unwrap()
            .events
            .iter()
            .any(|e| e.name == name && e.dtc == 0x1234)
    );
    assert!(catalog.initial_dtc_summary().available);
}

#[test]
fn demo_exposes_dtc_services_after_reopen() {
    let dir = Scratch::new();
    let mut w = Workspace::create_demo_ecu(&dir.0.join("DemoEcu")).unwrap();
    assert_dtc_services(&mut w, "DemoFault");
}

#[test]
fn dem_services_follow_first_and_last_event_across_save() {
    let dir = Scratch::new();
    let mut w = Workspace::create(&dir.0, "Demo").unwrap();
    let first = add_fault(&mut w, "Fault", "001234");
    assert_dtc_services(&mut w, "Fault");
    let second = add_fault(&mut w, "Other", "001235");
    assert_dtc_services(&mut w, "Fault");
    w.save().unwrap();
    let xml = fs::read_to_string(dir.0.join("ecuc.arxml")).unwrap();
    for kind in ["DcmDspReadDTCInformation", "DcmDspClearDTC"] {
        assert_eq!(xml.matches(&format!("/{kind}</DEFINITION-REF>")).count(), 1);
    }
    let doc = roxmltree::Document::parse(&xml).unwrap();
    let read = doc
        .descendants()
        .find(|n| n.has_tag_name("SHORT-NAME") && n.text() == Some("Sid19"))
        .unwrap()
        .parent()
        .unwrap();
    let subs: Vec<_> = read
        .descendants()
        .filter(|n| {
            n.has_tag_name("DEFINITION-REF")
                && n.text().is_some_and(|s| s.ends_with("/DcmDsdSubServiceId"))
        })
        .map(|n| n.next_sibling_element().unwrap().text().unwrap())
        .collect();
    assert_eq!(subs, ["1", "2"]);
    let mut w = Workspace::open_project_manifest(&dir.0, &dir.0.join("cache")).unwrap();
    w.apply_diagnostic_change(&DiagnosticChange::Delete(second), None)
        .unwrap();
    assert_dtc_services(&mut w, "Fault");
    w.apply_diagnostic_change(&DiagnosticChange::Delete(first), None)
        .unwrap();
    let catalog = catalog(&mut w);
    assert!(!catalog.initial_dtc_summary().available);
    let diag = catalog.diagnostic.unwrap();
    assert_eq!(diag.supported_services, [0x10, 0x3e, 0x22]);
    assert!(diag.dem.is_none());
}

#[test]
fn last_event_preserves_custom_read_service_and_its_dem_binding() {
    let dir = Scratch::new();
    let mut w = Workspace::create(&dir.0, "Demo").unwrap();
    let path = add_fault(&mut w, "Fault", "001234");
    w.save().unwrap();
    let file = dir.0.join("ecuc.arxml");
    let xml = fs::read_to_string(&file).unwrap();
    fs::write(&file, xml.replace(">Sid19<", ">CustomRead<")).unwrap();
    let mut w = Workspace::open_project_manifest(&dir.0, &dir.0.join("cache")).unwrap();
    w.apply_diagnostic_change(&DiagnosticChange::Delete(path), None)
        .unwrap();
    let diag = catalog(&mut w).diagnostic.unwrap();
    assert_eq!(diag.supported_services, [0x10, 0x3e, 0x22, 0x19]);
    w.save().unwrap();
    assert!(fs::read_to_string(file).unwrap().contains(">CustomRead<"));
}

#[test]
fn legacy_dem_only_gains_services_on_explicit_event_edit() {
    let dir = Scratch::new();
    let mut w = Workspace::create(&dir.0, "Demo").unwrap();
    add_fault(&mut w, "Fault", "001234");
    w.save().unwrap();
    let file = dir.0.join("ecuc.arxml");
    let xml = fs::read_to_string(&file).unwrap();
    let mut legacy = xml.clone();
    let doc = roxmltree::Document::parse(&xml).unwrap();
    for n in doc.descendants().rev().filter(|n| {
        n.has_tag_name("SHORT-NAME")
            && matches!(
                n.text(),
                Some(
                    "Sid19"
                        | "Sid14"
                        | "AutomaticDcmDspReadDTCInformation"
                        | "AutomaticDcmDspClearDTC"
                )
            )
    }) {
        legacy.replace_range(n.parent().unwrap().range(), "");
    }
    fs::write(&file, &legacy).unwrap();
    let mut w = Workspace::open_project_manifest(&dir.0, &dir.0.join("cache")).unwrap();
    let before = catalog(&mut w);
    assert!(!before.initial_dtc_summary().available);
    let diag = before.diagnostic.unwrap();
    assert!(diag.dem.is_some());
    assert_eq!(diag.supported_services, [0x10, 0x3e, 0x22]);
    assert!(!w.view().dirty);
    assert_eq!(fs::read_to_string(&file).unwrap(), legacy);
    add_fault(&mut w, "Other", "001235");
    assert_dtc_services(&mut w, "Fault");
}

#[test]
fn deleting_last_dem_event_preserves_configured_primary_capacity() {
    use std::fs;

    fn capacity_range(xml: &str) -> std::ops::Range<usize> {
        let doc = roxmltree::Document::parse(xml).unwrap();
        doc.descendants()
            .find(|n| {
                n.has_tag_name("DEFINITION-REF")
                    && n.text()
                        .is_some_and(|s| s.ends_with("/DemMaxNumberEventEntryPrimary"))
            })
            .and_then(|n| n.next_sibling_element())
            .filter(|n| n.has_tag_name("VALUE"))
            .and_then(|n| n.first_child())
            .unwrap()
            .range()
    }
    fn capacity(xml: &str) -> &str {
        &xml[capacity_range(xml)]
    }

    let dir = Scratch::new();
    Workspace::create(&dir.0, "Demo").unwrap();
    let ecuc = dir.0.join("ecuc.arxml");
    let mut configured = fs::read_to_string(&ecuc).unwrap();
    configured.replace_range(capacity_range(&configured), "16");
    fs::write(&ecuc, configured).unwrap();
    let open = || Workspace::open_project_manifest(&dir.0, &dir.0.join("cache")).unwrap();
    let mut w = open();
    let event = change(json!({"event":{"name":"Fault","dtc":"0x001234"}}));
    let path = w.apply_diagnostic_change(&event, None).unwrap();
    w.save().unwrap();
    let delete = DiagnosticChange::Delete(path);
    let preview = w.preview_diagnostic_change(&delete).unwrap();
    let file = preview
        .files
        .iter()
        .find(|f| std::path::Path::new(&f.path).ends_with("ecuc.arxml"))
        .unwrap();
    assert_eq!(capacity(file.before.as_deref().unwrap()), "16");
    assert_eq!(capacity(file.after.as_deref().unwrap()), "16");
    w.apply_diagnostic_change(&delete, Some(&preview.revision))
        .unwrap();
    w.save().unwrap();
    assert_eq!(capacity(&fs::read_to_string(ecuc).unwrap()), "16");
    verify(&mut open());
}

#[test]
fn rejects_invalid_input_before_publication() {
    let dir = Scratch::new();
    let mut w = Workspace::create(&dir.0, "Demo").unwrap();
    let defaults = w.diagnostic_defaults().unwrap();
    assert_eq!(defaults.did, Some(0x1235));
    assert_eq!(defaults.buffer_bytes, 64);
    assert_eq!(defaults.block_id, Some(2));
    for (v, field) in [
        (json!({"did":{"name":"New","id":"0x1234"}}), "0x1234"),
        (json!({"did":{"name":"New","id":"0xF186"}}), "0xF186"),
        (
            json!({"did":{"name":"New","id":"42","length":62}}),
            "DcmDspDataByteSize",
        ),
        (
            json!({"did":{"name":"New","id":"42","readSessions":["/Unknown"]}}),
            "DcmDspDidReadSessionRef",
        ),
        (
            json!({"routine":{"name":"New","id":"42","security":"/Unknown"}}),
            "/Unknown",
        ),
        (
            json!({"routine":{"name":"New","id":"42","start":{"inputBytes":61}}}),
            "DcmDspRoutineParameterSize",
        ),
        (
            json!({"event":{"name":"New","dtc":"FFFFFF"}}),
            "DemDtcValue",
        ),
        (
            json!({"block":{"name":"New","length":8,"romHex":"00"}}),
            "AutraNvMRomDefaultHex",
        ),
        (
            json!({"security":{"name":"New","keyBytes":0}}),
            "DcmDspSecurityRow",
        ),
    ] {
        let e = w.apply_diagnostic_change(&change(v), None).unwrap_err();
        assert!(e.to_string().contains(field), "{e}");
        assert_eq!(w.history_state().undo_depth, 0);
        assert!(!w.view().dirty);
    }
}

#[test]
fn shared_data_and_external_references_survive_deletion() {
    let dir = Scratch::new();
    let mut w = Workspace::create(&dir.0, "Demo").unwrap();
    let mut apply = |v| w.apply_diagnostic_change(&change(v), None).unwrap();
    let security = apply(json!({"security":{"name":"Locked"}}));
    let did = apply(
        json!({"did":{"name":"Engine","id":"49152","writable":true,"writeSecurity":security}}),
    );
    let routine = apply(json!({"routine":{"name":"ReadState","id":"0xCAFE","security":security}}));
    let alias = apply(json!({"did":{"name":"Alias","id":"49153","dataRef":format!("{did}Data")}}));
    verify(&mut w);
    let deletion = DiagnosticChange::Delete(security.clone());
    let preview = w.preview_diagnostic_change(&deletion).unwrap();
    assert_eq!(preview.references.len(), 2);
    assert!(
        preview
            .references
            .iter()
            .any(|p| p.contains("EngineInfo/Write"))
    );
    assert!(
        preview
            .references
            .iter()
            .any(|p| p.contains("ReadStateAccess"))
    );
    assert!(preview.files.is_empty());
    assert!(w.apply_diagnostic_change(&deletion, None).is_err());
    assert_eq!(w.history_state().undo_depth, 4);
    let delete_alias = DiagnosticChange::Delete(alias);
    let preview = w.preview_diagnostic_change(&delete_alias).unwrap();
    assert!(!preview.removed.contains(&format!("{did}Data")));
    w.apply_diagnostic_change(&DiagnosticChange::Delete(routine), None)
        .unwrap();
    assert!(
        w.apply_diagnostic_change(&delete_alias, Some(&preview.revision))
            .is_err()
    );
    for r in [delete_alias, DiagnosticChange::Delete(did), deletion] {
        w.apply_diagnostic_change(&r, None).unwrap();
    }
    verify(&mut w);
}
#[test]
fn dem_owns_a_single_sized_block_and_blocks_its_removal() {
    let dir = Scratch::new();
    let mut w = Workspace::create(&dir.0, "Demo").unwrap();
    let block = w
        .apply_diagnostic_change(
            &change(json!({"block":{"name":"Storage","length":24}})),
            None,
        )
        .unwrap();
    let first = w
        .apply_diagnostic_change(
            &change(json!({"event":{"name":"FaultOne","dtc":"000100","nvmBlock":block}})),
            None,
        )
        .unwrap();
    let monitor = change(json!({"event":{
        "name":"FaultTwo","dtc":"FFFFFE","monitorInternal":true,"immediate":true
    }}));
    let second = w.apply_diagnostic_change(&monitor, None).unwrap();
    let delete = DiagnosticChange::Delete(block);
    let preview = w.preview_diagnostic_change(&delete).unwrap();
    assert!(
        preview
            .references
            .iter()
            .any(|p| p.contains("PrimaryStorage"))
    );
    assert!(w.apply_diagnostic_change(&delete, None).is_err());
    assert_eq!(w.history_state().undo_depth, 3);
    verify(&mut w);
    for p in [first, second] {
        w.apply_diagnostic_change(&DiagnosticChange::Delete(p), None)
            .unwrap();
    }
    verify(&mut w);
}

#[test]
fn shared_services_keep_other_rows_when_a_subfunction_is_removed() {
    let dir = Scratch::new();
    let mut w = Workspace::create(&dir.0, "Demo").unwrap();
    let mut paths = Vec::new();
    for input in [
        json!({"security":{"name":"First"}}),
        json!({"security":{"name":"Second","getSeed":"SeedForSecond","compareKey":"VerifySecond"}}),
        json!({"routine":{"name":"LongTest","id":"0x1201","stop":{"callback":"CancelTest"}}}),
        json!({"routine":{"name":"ShortTest","id":"0x1202"}}),
        json!({"did":{"name":"Serial","id":"0xF190","readCallback":"ReadSerial"}}),
        json!({"block":{"name":"Settings","length":2,"crc":"CRC8","romHex":"AbCd"}}),
        json!({"event":{"name":"Battery","dtc":"001A10"}}),
    ] {
        paths.push(w.apply_diagnostic_change(&change(input), None).unwrap());
    }
    verify(&mut w);
    assert_eq!(w.diagnostic_defaults().unwrap().security_level, Some(3));
    for input in [
        json!({"security":{"name":"Other","level":2}}),
        json!({"routine":{"name":"Other","id":"4609"}}),
        json!({"block":{"name":"Other","blockId":2}}),
        json!({"event":{"name":"Other","dtc":"0x001a10"}}),
    ] {
        let err = w.apply_diagnostic_change(&change(input), None).unwrap_err();
        assert_eq!(
            serde_json::to_value(err).unwrap()["key"],
            "backend.diagnostics.duplicate"
        );
    }
    assert_eq!(w.history_state().undo_depth, 7);
    for i in [0, 2, 4, 6, 5, 3, 1] {
        w.apply_diagnostic_change(&DiagnosticChange::Delete(paths[i].clone()), None)
            .unwrap();
    }
    verify(&mut w);
}

#[test]
fn first_security_row_checks_container_and_row_separately() {
    for name in ["LevelOne", "Security"] {
        let dir = Scratch::new();
        let mut w = Workspace::create(&dir.0, "Demo").unwrap();
        w.apply_diagnostic_change(
            &change(json!({"did":{"name":"LevelOne","id":"49152","length":1}})),
            None,
        )
        .unwrap();
        w.save().unwrap();
        let path = dir.0.join("ecuc.arxml");
        let mut xml = std::fs::read_to_string(&path).unwrap();
        let doc = roxmltree::Document::parse(&xml).unwrap();
        let root = doc
            .descendants()
            .find(|n| {
                n.has_tag_name("DEFINITION-REF") && n.text().unwrap().ends_with("/DcmDspSecurity")
            })
            .unwrap()
            .parent()
            .unwrap()
            .range();
        xml.replace_range(root, "");
        xml = xml.replace(
            "<SHORT-NAME>LevelOne</SHORT-NAME>",
            &format!("<SHORT-NAME>{name}</SHORT-NAME>"),
        );
        std::fs::write(path, xml).unwrap();
        let w = Workspace::open(
            w.view()
                .files
                .iter()
                .map(|f| f.path.clone().into())
                .collect(),
        )
        .unwrap();
        let row = change(json!({"security":{"name":"LevelOne"}}));
        assert_eq!(
            w.preview_diagnostic_change(&row).is_ok(),
            name != "Security"
        );
    }
}

pub(super) fn add_opaque_parameter(file: &std::path::Path, path: &str) {
    let xml = std::fs::read_to_string(file).unwrap();
    let field = format!(
        r#"<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-STRING-PARAM-DEF">/AUTOSAR/EcucDefs/Vendor/Text</DEFINITION-REF><VALUE>{path}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#
    );
    assert!(xml.contains("<PARAMETER-VALUES>"));
    std::fs::write(
        file,
        xml.replacen(
            "<PARAMETER-VALUES>",
            &format!("<PARAMETER-VALUES>{field}"),
            1,
        ),
    )
    .unwrap();
}

#[test]
fn diagnostic_delete_blocks_opaque_field() {
    let dir = Scratch::new();
    let mut w = Workspace::create(&dir.0, "Demo").unwrap();
    let path = w
        .apply_diagnostic_change(
            &change(json!({"did":{"name":"Engine","id":"49152","length":1}})),
            None,
        )
        .unwrap();
    w.save().unwrap();
    let files: Vec<_> = w
        .view()
        .files
        .iter()
        .map(|f| std::path::PathBuf::from(&f.path))
        .collect();
    add_opaque_parameter(
        files.iter().find(|f| f.ends_with("ecuc.arxml")).unwrap(),
        &path,
    );
    let ws = Workspace::open(files).unwrap();
    let err = ws
        .preview_diagnostic_change(&DiagnosticChange::Delete(path))
        .err()
        .unwrap();
    assert!(
        serde_json::to_string(&err)
            .unwrap()
            .contains("opaque_field_reference_impact_unknown"),
        "{err:?}"
    );
}
