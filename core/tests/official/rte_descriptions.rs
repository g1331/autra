//! RTE artifacts use the fixed schema, including allocations and per-entry dependencies.
use super::*;
use std::path::Path;

#[cfg(feature = "official-oracles")]
#[test]
fn rte_bsw_description_validates_against_the_fixed_r24_schema() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let archive = autosar_config_core::schema::schema_archive(root);
    let plan = build(&inputs()).unwrap();
    let files = prepared_pipeline_files(&plan);
    let (path, bytes) = files
        .iter()
        .find(|(path, _)| path == "generated/descriptions/Host_Implementation.arxml")
        .unwrap();
    let xml = std::str::from_utf8(bytes).unwrap();
    let issues =
        autosar_config_core::schema::validate_files(&archive, &[(Path::new(path), xml)]).unwrap();
    assert!(issues.is_empty(), "{issues:?}");
}

#[test]
fn cansm_scheduled_and_callable_entries_validate_with_the_official_schema() {
    // Verifies: SWS_CanSM_00570
    // Verifies[CanNm]: SWS_BSW_00001, 00038, 00238
    // Verifies[CanSM]: SWS_BSW_00001, 00038, 00238
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let archive = autosar_config_core::schema::schema_archive(root);
    let plan = build(&crate::support::nm::sources(2, 1, false, false)).unwrap();
    let files = prepared_pipeline_files(&plan);
    let (path, bytes) = files
        .iter()
        .find(|(path, _)| path == "generated/descriptions/Host_Implementation.arxml")
        .unwrap();
    let xml = std::str::from_utf8(bytes).unwrap();
    assert!(xml.contains("<SHORT-NAME>CanSM_MainFunctionEntity</SHORT-NAME>"));
    assert!(xml.contains("<SHORT-NAME>CanSM_DeInit</SHORT-NAME>"));
    assert!(xml.contains("CANSM_STATE"));
    for entry in [
        "CanNm_MainFunctionEntity",
        "CanNm_DeInit",
        "CANNM_STATE",
        "/AUTOSAR_LSduR/BswModuleEntrys/LSduR_CanNmTransmit",
        "/AUTOSAR_CanNm/BswModuleEntrys/CanNm_RxIndication",
        "/AUTOSAR_CanNm/BswModuleEntrys/CanNm_TxConfirmation",
        "/AUTOSAR_CanNm/BswModuleEntrys/CanNm_TriggerTransmit",
    ] {
        assert!(xml.contains(entry), "{entry}");
    }
    for (name, synchronous, kind) in [
        ("CanSM_RequestComMode", false, "REGULAR"),
        ("CanSM_ControllerBusOff", true, "CALLBACK"),
        ("CanSM_ControllerModeIndication", true, "CALLBACK"),
        ("CanSM_TxTimeoutException", true, "CALLBACK"),
    ] {
        assert!(xml.contains(&format!("<SHORT-NAME>{name}</SHORT-NAME><IS-REENTRANT>true</IS-REENTRANT><IS-SYNCHRONOUS>{synchronous}</IS-SYNCHRONOUS><CALL-TYPE>{kind}</CALL-TYPE>")), "{name}");
    }
    let document = roxmltree::Document::parse(xml).unwrap();
    let module = document
        .descendants()
        .find(|n| {
            n.has_tag_name("BSW-MODULE-DESCRIPTION")
                && n.children()
                    .any(|c| c.has_tag_name("SHORT-NAME") && c.text() == Some("CanSM"))
        })
        .unwrap();
    let imports = module
        .descendants()
        .find(|n| n.has_tag_name("EXPECTED-ENTRYS"))
        .unwrap()
        .descendants()
        .filter_map(|n| n.text())
        .collect::<Vec<_>>();
    assert!(imports.contains(&"/AUTOSAR_CanIf/BswModuleEntrys/CanIf_SetControllerMode"));
    assert!(imports.contains(&"/AUTOSAR_Det/BswModuleEntrys/Det_ReportRuntimeError"));
    assert!(
        !imports
            .iter()
            .any(|s| s.contains("CanIf_SetBaudrate") || s.contains("CanIf_GetTxConfirmationState"))
    );
    for name in [
        "CanSM_SetBaudrate",
        "CanSM_GetVersionInfo",
        "CanSM_SetEcuPassive",
        "CanSM_ConfirmCtrlPnAvailability",
    ] {
        assert!(
            !xml.contains(&format!("<SHORT-NAME>{name}</SHORT-NAME>")),
            "{name}"
        );
    }
    let issues =
        autosar_config_core::schema::validate_files(&archive, &[(Path::new(path), xml)]).unwrap();
    assert!(issues.is_empty(), "{issues:?}");
}
