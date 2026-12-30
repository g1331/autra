use super::*;
use autosar_config_core::{
    Workspace,
    arxml::diagnostics::{DemEventRequest, DiagnosticChange},
    integration::InputSource,
};

const ECUC: &str = "ecuc.arxml";
const TAG: &str = "ECUC-CONTAINER-VALUE";

fn snapshot() -> Vec<InputSource> {
    let mut s = crate::support::uds::editable_snapshot();
    for name in ["ShutdownMonitor", "Deferred", "Attributes"] {
        let xml = subtree(&s, ECUC, TAG, name);
        change(&mut s, ECUC, &xml, "");
    }
    replace_all(&mut s, "Redundant<", "DemPrimaryStorage<");
    change(&mut s, ECUC, ">Storage<", ">AutomaticPrimaryStorage<");
    resize(&mut s, 21);
    s
}

fn resize(s: &mut [InputSource], bytes: usize) {
    parameter(
        s,
        "DemPrimaryStorage",
        "NvMNvBlockLength",
        &bytes.to_string(),
    );
    parameter(
        s,
        "DemPrimaryStorage",
        "AutraNvMRomDefaultHex",
        &"00".repeat(bytes),
    );
}

fn add() -> DiagnosticChange {
    DiagnosticChange::Event(DemEventRequest {
        name: "Plain".into(),
        dtc: "654321".into(),
        ..Default::default()
    })
}

fn check(w: &Workspace, ids: &[u16], bytes: u16) {
    let plan = w.integration_plan().unwrap();
    let desc = plan.description();
    let dem = desc.dem.as_ref().unwrap();
    assert_eq!(dem.events.iter().map(|e| e.id).collect::<Vec<_>>(), ids);
    let block = desc
        .persistence
        .as_ref()
        .unwrap()
        .blocks
        .iter()
        .find(|b| b.id == dem.block_id)
        .unwrap();
    assert_eq!(block.length, bytes);
    assert_eq!(block.rom, vec![0; usize::from(bytes)]);
}

#[test]
fn snapshot_edits_round_trip() {
    let dir = Scratch::new();
    let mut w = live_pipeline_workspace(&dir.0, &snapshot());
    check(&w, &[1], 21);
    let plain = w.apply_diagnostic_change(&add(), None).unwrap();
    check(&w, &[1, 2], 33);
    w.undo().unwrap();
    check(&w, &[1], 21);
    w.redo().unwrap();
    w.save().unwrap();
    let open = || Workspace::open_project_manifest(&dir.0, &dir.0.join("cache")).unwrap();
    for (path, id, bytes) in [
        (plain, 1, 21),
        ("/Configuration/Dem/Config/CounterMonitor".into(), 2, 12),
    ] {
        let mut w = open();
        check(&w, &[1, 2], 33);
        w.apply_diagnostic_change(&DiagnosticChange::Delete(path), None)
            .unwrap();
        check(&w, &[id], bytes);
        w.undo().unwrap();
        check(&w, &[1, 2], 33);
        w.redo().unwrap();
        w.save().unwrap();
        check(&open(), &[id], bytes);
        w.undo().unwrap();
        w.save().unwrap();
    }
}

fn remove_field(s: &mut [InputSource], key: &str) {
    xml_edit(s, ECUC, |n| has_definition(n, key), |_| String::new());
}

fn second_record_and_did(s: &mut [InputSource]) {
    for (name, edits) in [
        ("Record", vec![(">Record<", ">RecordTwo<"), (">3<", ">4<")]),
        (
            "Environment",
            vec![
                (">Environment<", ">OtherData<"),
                (">4<", ">2<"),
                (">DcmService_ReadData<", ">DcmService_ReadDataSecondary<"),
            ],
        ),
        (
            "ValueDid",
            vec![
                (">ValueDid<", ">OtherDid<"),
                (">4660<", ">4661<"),
                ("/Environment<", "/OtherData<"),
            ],
        ),
    ] {
        let original = subtree(s, ECUC, TAG, name);
        let copy = edits
            .into_iter()
            .fold(original.clone(), |xml, (a, b)| xml.replace(a, b));
        change(s, ECUC, &original, &format!("{original}{copy}"));
    }
    for (key, from, to) in [
        ("DemFreezeFrameRecordClassRef", "/Record<", "/RecordTwo<"),
        ("DemDidClassRef", "/ValueDid<", "/OtherDid<"),
    ] {
        xml_edit(
            s,
            ECUC,
            |n| has_definition(n, key),
            |xml| format!("{xml}{}", xml.replace(from, to)),
        );
    }
}

#[test]
fn optional_history_and_multiple_records() {
    // Two records with 4 B and 2 B payloads take 2 * (2 + 2 + 4 + 2 + 2) bytes.
    for bytes in [13, 20, 37] {
        let mut s = snapshot();
        match bytes {
            13 => {
                remove_field(&mut s, "DemFreezeFrameClassRef");
                remove_field(&mut s, "DemFreezeFrameRecNumClassRef");
            }
            20 => {
                remove_field(&mut s, "DemAgingCycleCounterThreshold");
                remove_field(&mut s, "DemAgingCycleRef");
            }
            _ => second_record_and_did(&mut s),
        }
        resize(&mut s, bytes.into());
        let dir = Scratch::new();
        let mut w = live_pipeline_workspace(&dir.0, &s);
        check(&w, &[1], bytes);
        let path = w.apply_diagnostic_change(&add(), None).unwrap();
        check(&w, &[1, 2], bytes + 12);
        w.apply_diagnostic_change(&DiagnosticChange::Delete(path), None)
            .unwrap();
        check(&w, &[1], bytes);
    }
}

#[test]
fn stale_block_does_not_prevent_repair() {
    let mut s = snapshot();
    resize(&mut s, 12);
    let dir = Scratch::new();
    let mut w = live_pipeline_workspace(&dir.0, &s);
    assert!(
        w.integration_plan()
            .err()
            .unwrap()
            .iter()
            .any(|i| i.code == "DEM_NVM_BLOCK_LAYOUT")
    );
    w.apply_diagnostic_change(&add(), None).unwrap();
    check(&w, &[1, 2], 33);
}

fn rejected(w: &mut Workspace, change: &DiagnosticChange, field: &str) {
    let before = w.generation_snapshot().unwrap();
    let revision = w.revision();
    let err = w.apply_diagnostic_change(change, None).unwrap_err();
    assert_eq!(
        err,
        autosar_config_core::product_message!("backend.diagnostics.invalid","field"=>field.to_string())
    );
    assert_eq!(w.revision(), revision);
    assert_eq!(w.history_state().undo_depth, 0);
    assert!(!w.view().dirty);
    assert_eq!(w.generation_snapshot().unwrap(), before);
}

#[test]
fn protected_images_are_never_published() {
    for variant in ["nonzero", "overflow", "custom", "redirected"] {
        let mut s = snapshot();
        match variant {
            "nonzero" => parameter(
                &mut s,
                "DemPrimaryStorage",
                "AutraNvMRomDefaultHex",
                &format!("{}01", "00".repeat(20)),
            ),
            "overflow" => parameter(&mut s, "Environment", "DemDataElementArraySize", "65515"),
            "custom" => change(&mut s, ECUC, ">AutomaticPrimaryStorage<", ">CustomBinding<"),
            _ => replace_all(&mut s, "DemPrimaryStorage<", "MyBlock<"),
        }
        let dir = Scratch::new();
        let mut w = live_pipeline_workspace(&dir.0, &s);
        if variant == "overflow" {
            rejected(&mut w, &add(), "NvMNvBlockLength");
        } else {
            rejected(&mut w, &add(), "DemNvRamBlockIdRef");
            rejected(
                &mut w,
                &DiagnosticChange::Delete("/Configuration/Dem/Config/CounterMonitor".into()),
                "DemNvRamBlockIdRef",
            );
        }
    }
}

#[test]
fn last_template_event_only_removes_an_empty_automatic_image() {
    let dir = Scratch::new();
    let mut w = Workspace::create(&dir.0, "Demo").unwrap();
    let delete = DiagnosticChange::Delete(w.apply_diagnostic_change(&add(), None).unwrap());
    w.save().unwrap();
    let file = dir.0.join(ECUC);
    let original = std::fs::read_to_string(&file).unwrap();
    let open = || Workspace::open_project_manifest(&dir.0, &dir.0.join("cache")).unwrap();
    let mut w = open();
    check(&w, &[1, 2], 24);
    w.apply_diagnostic_change(&delete, None).unwrap();
    let plan = w.integration_plan().unwrap();
    assert!(plan.description().dem.is_none());
    assert!(plan.description().persistence.is_none());
    w.undo().unwrap();
    check(&w, &[1, 2], 24);

    let zeros = format!(">{}<", "00".repeat(24));
    let nonzero = original.replace(&zeros, &format!(">01{}<", "00".repeat(23)));
    assert_ne!(original, nonzero);
    std::fs::write(file, nonzero).unwrap();
    rejected(&mut open(), &delete, "DemNvRamBlockIdRef");
}
