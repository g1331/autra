use super::*;
use autosar_config_core::target::BuildTarget;

#[test]
fn dem_refuses_nonvolatile_debounce_counter_storage() {
    let mut sources = crate::support::dem::sources();
    // Rejects: ECUC_Dem_00791 => SWS_Dem_00674–00676
    parameter(
        &mut sources,
        "DebounceClass",
        "DemDebounceCounterStorage",
        "true",
    );
    let issues = build(&sources).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "DEM_DEBOUNCE_CONFIGURATION"
                && issue
                    .object
                    .as_deref()
                    .is_some_and(|path| path.ends_with("/Dem/Config/DebounceClass"))),
        "{issues:?}"
    );
}

#[test]
fn dem_refuses_the_optional_version_info_api() {
    let mut sources = crate::support::dem::sources();
    // Rejects: ECUC_Dem_00721 => SWS_Dem_00177
    parameter(&mut sources, "General", "DemVersionInfoApi", "true");
    let issues = build(&sources).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "DEM_RUNTIME_PROFILE"
                && issue
                    .object
                    .as_deref()
                    .is_some_and(|path| path.ends_with("/Dem/General"))),
        "{issues:?}"
    );
}

#[test]
fn dem_configuration_is_resolved_before_emission() {
    let sources = crate::support::dem::sources();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let config = plan.description().dem.as_ref().unwrap();
    assert_eq!(config.block_id, 2);
    assert_eq!(config.events.len(), 2);
    assert_eq!(config.events[0].dtc, 0x12_34_56);
    assert_eq!(config.events[0].confirmation, 2);
    assert_eq!(config.events[0].conditions, [0]);
    assert!(config.events[0].immediate);
    assert!(!config.events[1].immediate);
    let scratch = Scratch::new();
    let (project, _) =
        single_component_project_from(&scratch.0, BuildTarget::LinuxX64ControlledV1, &plan);
    let rte = std::fs::read_to_string(project.join("generated/src/Rte.c")).unwrap();
    for (operation, handle) in [
        ("SetEventStatus", "(Dem_EventIdType)1U"),
        ("SetEnableCondition", "(uint8)3U"),
        ("RestartOperationCycle", "(uint8)0U"),
    ] {
        assert!(
            rte.contains(&format!("Dem_{operation}({handle}")),
            "{operation}"
        );
    }
    for (owner, name, value, expected, subject) in [
        (
            "ShutdownMonitor",
            "DemEventId",
            "1",
            "DEM_DUPLICATE_OR_INVALID_EVENT_ID",
            "/Dem/Config/ShutdownMonitor",
        ),
        (
            "Deferred",
            "DemDtcValue",
            "1193046",
            "DEM_DUPLICATE_OR_INVALID_DTC",
            "/Dem/Config/Deferred",
        ),
    ] {
        let mut invalid = sources.clone();
        parameter(&mut invalid, owner, name, value);
        let issues = build(&invalid).err().unwrap();
        assert!(
            issues.iter().any(|issue| issue.code == expected
                && issue
                    .object
                    .as_deref()
                    .is_some_and(|path| path.ends_with(subject))),
            "{issues:?}"
        );
    }
    let mut invalid = sources.clone();
    change(
        &mut invalid,
        "ecuc.arxml",
        ">/Configuration/NvM/Redundant<",
        ">/Configuration/NvM/Missing<",
    );
    let issues = build(&invalid).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "DEM_NVM_BLOCK_REFERENCE"
                || issue
                    .object
                    .as_deref()
                    .is_some_and(|path| path.contains("/Dem/General/Storage"))),
        "{issues:?}"
    );
}

// Verifies: ECUC_Dem_00623, 00624, 00650, 00673, 00674, 00707, 00775, 00776, 00777, 00800, 00801, 00802, 00803
#[test]
fn snapshot_records_require_an_exact_nvm_image_and_matching_reader() {
    let sources = crate::support::uds::snapshot_records(crate::support::uds::sources(), "1");
    let plan = build(&sources).unwrap();
    let event = &plan.description().dem.as_ref().unwrap().events[0];
    assert_eq!(event.aging_threshold, Some(1));
    assert_eq!(event.records, [3]);
    assert_eq!(event.dids[0].id, 0x1234);
    assert_eq!(event.dids[0].length, 4);
    assert_eq!(event.dids[0].symbol, "DcmService_ReadData");
    let mut short = sources.clone();
    parameter(&mut short, "Redundant", "NvMNvBlockLength", "12");
    parameter(
        &mut short,
        "Redundant",
        "AutraNvMRomDefaultHex",
        &"00".repeat(12),
    );
    let issues = build(&short).err().unwrap();
    assert!(
        issues.iter().any(|i| i.code == "DEM_NVM_BLOCK_LAYOUT"),
        "{issues:?}"
    );
    let mut wrong = sources.clone();
    parameter(&mut wrong, "ValueDid", "DemDidIdentifier", "4661");
    let issues = build(&wrong).err().unwrap();
    assert!(
        issues.iter().any(|i| i.code == "DEM_FREEZE_FRAME_READER"),
        "{issues:?}"
    );
}

#[test]
fn snapshot_records_reject_unsupported_r24_11_options() {
    use autosar_config_core::integration::InputSource;
    use autosar_config_core::model::Severity;
    use autosar_config_core::project_model::ValidationScope;

    let sources = crate::support::uds::snapshot_records(crate::support::uds::sources(), "1");
    let assert_rejected = |label: &str, invalid: &[InputSource]| {
        let validation = normal_validation(invalid);
        let def_errors: Vec<_> = validation
            .diagnostics
            .iter()
            .filter(|d| {
                matches!(d.scope, ValidationScope::Definition)
                    && matches!(d.severity, Severity::Error)
            })
            .collect();
        assert!(
            def_errors.is_empty(),
            "{label}: expected R24-11 definition validation to accept value, got {def_errors:?}"
        );
        assert!(
            validation.diagnostics.iter().any(|d| {
                matches!(d.scope, ValidationScope::TargetGeneration)
                    && d.code == "DEM_FREEZE_FRAME_CONFIGURATION"
                    && d.path
                        .as_deref()
                        .is_some_and(|path| path.ends_with("/Dem/Config/SnapshotAttributes"))
            }),
            "{label}: expected target-generation rejection, got {:?}",
            validation.diagnostics
        );
        let issues = build(invalid)
            .err()
            .unwrap_or_else(|| panic!("{label}: expected inspect rejection"));
        assert!(
            issues.iter().any(|issue| {
                issue.code == "DEM_FREEZE_FRAME_CONFIGURATION"
                    && issue
                        .object
                        .as_deref()
                        .is_some_and(|path| path.ends_with("/Dem/Config/SnapshotAttributes"))
            }),
            "{label}: {issues:?}"
        );
    };

    for (owner, field, value) in [
        (
            "Record",
            "DemFreezeFrameRecordUpdate",
            "DEM_UPDATE_RECORD_YES",
        ),
        (
            "Record",
            "DemFreezeFrameRecordTrigger",
            "DEM_TRIGGER_ON_TEST_FAILED",
        ),
        ("Record", "DemFreezeFrameRecordNumber", "0"),
        ("Environment", "DemDataElementDataType", "UINT8"),
        ("Environment", "DemDataElementArraySize", "65536"),
    ] {
        let mut invalid = sources.clone();
        parameter(&mut invalid, owner, field, value);
        assert_rejected(&format!("{field}={value}"), &invalid);
    }

    for (tag, field) in [
        ("ECUC-NUMERICAL-PARAM-VALUE", "DemDataElementArraySize"),
        ("ECUC-TEXTUAL-PARAM-VALUE", "DemDataElementReadFnc"),
    ] {
        let mut invalid = sources.clone();
        xml_edit(
            &mut invalid,
            "ecuc.arxml",
            |node| {
                node.tag_name().name() == tag
                    && node.children().any(|child| {
                        child.has_tag_name("DEFINITION-REF")
                            && child
                                .text()
                                .is_some_and(|text| text.ends_with(&format!("/{field}")))
                    })
            },
            |_| String::new(),
        );
        assert_rejected(&format!("omitted {field}"), &invalid);
    }

    let mut multi_element = sources;
    let extra_env = subtree(
        &multi_element,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "Environment",
    )
    .replace(
        "<SHORT-NAME>Environment</SHORT-NAME>",
        "<SHORT-NAME>EnvironmentSecondary</SHORT-NAME>",
    );
    let existing_env = subtree(
        &multi_element,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "Environment",
    );
    change(
        &mut multi_element,
        "ecuc.arxml",
        &existing_env,
        &format!("{existing_env}{extra_env}"),
    );
    xml_edit(
        &mut multi_element,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "ValueDid"),
        |xml| {
            xml.replace(
                "</REFERENCE-VALUES>",
                r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Dem/DemGeneral/DemDidClass/DemDidDataElementClassRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Dem/General/EnvironmentSecondary</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES>"#,
            )
        },
    );
    assert_rejected("multiple DemDidDataElementClassRef", &multi_element);
}

#[test]
fn testbench_catalog_exposes_dem_freeze_frame_aging_and_snapshot_support() {
    use autosar_config_core::integration::testbench::TestbenchCatalog;

    let baseline_plan = build(&crate::support::uds::sources()).unwrap();
    let baseline_catalog = TestbenchCatalog::from_plan(baseline_plan.description());
    let baseline_dem = baseline_catalog
        .diagnostic
        .as_ref()
        .and_then(|d| d.dem.as_ref())
        .expect("baseline dem catalog");
    assert!(
        !baseline_dem.snapshot_supported,
        "0x19 04 is not enabled in baseline UDS sources"
    );
    assert!(baseline_dem.events[0].freeze_frame_records.is_empty());
    assert!(baseline_dem.events[0].freeze_frame_dids.is_empty());
    assert_eq!(baseline_dem.events[0].aging_threshold, None);

    let snapshot_sources =
        crate::support::uds::snapshot_records(crate::support::uds::sources(), "2");
    let snapshot_plan = build(&snapshot_sources).unwrap();
    let snapshot_catalog = TestbenchCatalog::from_plan(snapshot_plan.description());
    let snapshot_dem = snapshot_catalog
        .diagnostic
        .as_ref()
        .and_then(|d| d.dem.as_ref())
        .expect("snapshot dem catalog");
    assert!(snapshot_dem.snapshot_supported);
    let event = &snapshot_dem.events[0];
    assert_eq!(event.dtc, 0x123456);
    assert_eq!(event.aging_threshold, Some(2));
    assert_eq!(event.freeze_frame_records, vec![3]);
    assert_eq!(event.freeze_frame_dids.len(), 1);
    assert_eq!(event.freeze_frame_dids[0].did, 0x1234);
    assert_eq!(event.freeze_frame_dids[0].hex, "0x1234");
    assert_eq!(event.freeze_frame_dids[0].byte_length, 4);
    assert!(!event.freeze_frame_dids[0].name.is_empty());
}
