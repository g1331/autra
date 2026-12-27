use super::*;
use autosar_config_core::target::BuildTarget;

#[test]
fn dem_dev_error_detect_follows_ecuc() {
    for (value, expected) in [("true", "STD_ON"), ("false", "STD_OFF")] {
        let mut sources = crate::support::dem::sources();
        parameter(&mut sources, "General", "DemDevErrorDetect", value);
        let files = prepared_pipeline_files(&build(&sources).unwrap());
        let (_, header) = files
            .iter()
            .find(|(p, _)| p.ends_with("Dem_Cfg.h"))
            .unwrap();
        let config = super::collapse_c_ws(std::str::from_utf8(header).unwrap());
        assert!(config.contains(&format!("#define DEM_DEV_ERROR_DETECT {expected}")));
    }
}

#[test]
fn dem_rejects_wrong_service_name_or_diagnostic_info_error() {
    let sources = crate::support::dem::sources();
    let mut invalid = sources.clone();
    let interface = subtree(
        &invalid,
        "services.arxml",
        "CLIENT-SERVER-INTERFACE",
        "DiagnosticInfo",
    );
    change(
        &mut invalid,
        "services.arxml",
        &interface,
        &interface.replace("<ERROR-CODE>1</ERROR-CODE>", "<ERROR-CODE>2</ERROR-CODE>"),
    );
    super::single_component::rejected_at(
        &invalid,
        "DEM_SERVICE_BINDING",
        "services.arxml",
        "/DemServices/Dem/DiagnosticInfo",
    );
    let mut duplicate = sources.clone();
    xml_edit(
        &mut duplicate,
        "services.arxml",
        |node| {
            node.has_tag_name("PORT-API-OPTION")
                && node
                    .descendants()
                    .any(|child| child.text() == Some("/DemServices/Dem/DiagnosticInfoShutdown"))
        },
        |xml| xml.replace("<VALUE>2</VALUE>", "<VALUE>1</VALUE>"),
    );
    super::single_component::rejected_at(
        &duplicate,
        "DEM_SERVICE_BINDING",
        "services.arxml",
        "/DemServices/Dem/DiagnosticInfoShutdown",
    );
    let mut wrong_width = sources.clone();
    xml_edit(
        &mut wrong_width,
        "services.arxml",
        |node| named(node, "IMPLEMENTATION-DATA-TYPE", "Dem_MaxDataValueType"),
        |xml| xml.replace("<ARRAY-SIZE>1</ARRAY-SIZE>", "<ARRAY-SIZE>2</ARRAY-SIZE>"),
    );
    super::single_component::rejected_at(
        &wrong_width,
        "DEM_SERVICE_BINDING",
        "services.arxml",
        "/DemServices/Dem_MaxDataValueType",
    );
    let mut renamed = sources;
    for source in &mut renamed {
        let text = std::str::from_utf8(source.bytes())
            .unwrap()
            .replace("/DemServices/Dem/", "/DemServices/Other/")
            .replace("/DemServices/Dem<", "/DemServices/Other<")
            .replace(
                "<SERVICE-SW-COMPONENT-TYPE><SHORT-NAME>Dem<",
                "<SERVICE-SW-COMPONENT-TYPE><SHORT-NAME>Other<",
            );
        *source = autosar_config_core::integration::InputSource::new(
            source.logical_path(),
            text.into_bytes(),
        )
        .unwrap();
    }
    let issues = build(&renamed).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "DEM_SERVICE_BINDING"
                && issue
                    .object
                    .as_deref()
                    .is_some_and(|s| s.starts_with("/DemServices/Other/"))),
        "{issues:?}"
    );
}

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

// Verifies: ECUC_Dem_00127, 00604, 00618, 00634, 00635–00637, 00641, 00642, 00653–00656
// Verifies: ECUC_Dem_00659–00661, 00677, 00690, 00696, 00697, 00701, 00702, 00711, 00712
// Verifies: ECUC_Dem_00745, 00746, 00881, 00883, 00886–00888, 00890, 00898, 00901, 00924
// Verifies: ECUC_Dem_00928, 00931, 00932, 00939, 00942, 00943, 00978, 00982
#[test]
fn dem_configuration_is_resolved_before_emission() {
    let sources = crate::support::dem::sources();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let config = plan.description().dem.as_ref().unwrap();
    assert_eq!(config.block_id, 2);
    assert_eq!((config.client_id, config.status_mask), (0, 0x7f));
    assert_eq!(config.cycles, [0]);
    assert_eq!(config.conditions.len(), 1);
    assert_eq!(config.conditions[0].id, 3);
    assert!(!config.conditions[0].initial);
    let counter = &config.events[0].debounce;
    assert_eq!((counter.passed, counter.failed), (-2, 2));
    assert_eq!((counter.increment, counter.decrement), (1, 1));
    assert_eq!(config.events[1].debounce.increment, 0);
    assert_eq!((config.events[1].id, config.events[1].dtc), (2, 0x65_43_21));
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
        ("GetEventUdsStatus", "(Dem_EventIdType)1U"),
        ("GetEventUdsStatus", "(Dem_EventIdType)2U"),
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
    let scratch = Scratch::new();
    let (project, _) =
        single_component_project_from(&scratch.0, BuildTarget::LinuxX64ControlledV1, &plan);
    let types = std::fs::read_to_string(project.join("generated/include/Rte_Type.h")).unwrap();
    assert!(types.contains("typedef uint8 Dem_MaxDataValueType[8];"));
    let readers = std::fs::read_to_string(project.join("generated/src/Dem_PBcfg.c")).unwrap();
    let callbacks =
        std::fs::read_to_string(project.join("generated/include/Rte_DemCallbacks.h")).unwrap();
    assert!(readers.contains("#include \"Rte_DcmService.h\""));
    assert!(!callbacks.contains("Rte_DcmService.h"));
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

// Verifies: SWS_Dem_CONSTR_06171
#[test]
fn snapshot_record_numbers_identify_one_class_across_dtcs() {
    let mut sources = crate::support::uds::snapshot_records(crate::support::uds::sources(), "1");
    for (original, second, target, other_target) in [
        ("Record", "OtherRecord", "", ""),
        (
            "Numbers",
            "OtherNumbers",
            "/General/Record",
            "/General/OtherRecord",
        ),
        (
            "SnapshotAttributes",
            "OtherAttributes",
            "/General/Numbers",
            "/General/OtherNumbers",
        ),
    ] {
        let old = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", original);
        let mut copy = old.replace(&format!(">{original}<"), &format!(">{second}<"));
        if !target.is_empty() {
            copy = copy.replace(target, other_target);
        }
        change(&mut sources, "ecuc.arxml", &old, &format!("{old}{copy}"));
    }
    let deferred = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Deferred");
    change(
        &mut sources,
        "ecuc.arxml",
        &deferred,
        &deferred.replace("Dem/Config/Attributes", "Dem/Config/OtherAttributes"),
    );
    parameter(&mut sources, "Redundant", "NvMNvBlockLength", "42");
    parameter(
        &mut sources,
        "Redundant",
        "AutraNvMRomDefaultHex",
        &"00".repeat(42),
    );
    crate::support::mainline::rejects_in_both(&sources, "DEM_FREEZE_FRAME_CONFIGURATION");
    parameter(
        &mut sources,
        "OtherRecord",
        "DemFreezeFrameRecordNumber",
        "4",
    );
    let plan = build(&sources).unwrap();
    let events = &plan.description().dem.as_ref().unwrap().events;
    assert_eq!(events[0].records, [3]);
    assert_eq!(events[1].records, [4]);
}

// Rejects: ECUC_Dem_00990 => SWS_Dem_91060
#[test]
fn snapshot_reader_rejects_the_proxy_signature() {
    let mut invalid = crate::support::uds::snapshot_records(crate::support::uds::sources(), "1");
    let signature = r#"<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">/AUTOSAR/EcucDefs/Dem/DemGeneral/DemDataElementClass/DemExternalCSDataElementClass/DemDataElementFncSignature</DEFINITION-REF><VALUE>DATA_FNC_PROXY</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#;
    xml_edit(
        &mut invalid,
        "ecuc.arxml",
        |node| crate::support::mainline::named(node, "ECUC-CONTAINER-VALUE", "Environment"),
        |text| {
            text.replace(
                "</PARAMETER-VALUES>",
                &format!("{signature}</PARAMETER-VALUES>"),
            )
        },
    );
    super::single_component::rejected_at(
        &invalid,
        "DEM_DEFINITION_UNSUPPORTED",
        "ecuc.arxml",
        "/Configuration/Dem/General/Environment",
    );
}

// Rejects: ECUC_Dem_00950 => SWS_Dem_00920, SWS_Dem_CONSTR_06159, 06160
// Rejects: ECUC_Dem_00647 => SWS_Dem_00621, 01012, 91026, 91033, 91034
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
        ("Environment", "DemDataElementDataType", "SINT16_N"),
        ("Environment", "DemDataElementDataType", "UINT32_N"),
        ("Environment", "DemDataElementUsePort", "true"),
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

// Verifies: ECUC_Dem_00662, 00858, SWS_Dem_00382, 00383
// Verifies: ECUC_Dem_00790, 00784, 00970, 00792, 00671, 00685, 00686, 00786
// Rejects: ECUC_Dem_00984, 00986
// Rejects: ECUC_Dem_00790, 00784, 00970, 00792, 00671, 00982
// Rejects: ECUC_Dem_00725, 00882 => SWS_Dem_00426–00435, 00656
// Rejects: ECUC_Dem_00786 => SWS_Dem_00654, 00677
// Rejects: ECUC_Dem_00685, 00686 => SWS_Dem_00422–00425, SWS_Dem_CONSTR_06152, 06153
// Rejects: ECUC_Dem_00740 => SWS_Dem_00024
// Rejects: ECUC_Dem_00793 => SWS_Dem_01047, 91025
// Rejects: ECUC_Dem_00878 => SWS_Dem_01080, 01302, 91040
// Rejects: ECUC_Dem_00931, 00933 => SWS_Dem_01251
// Rejects: ECUC_Dem_00692 => SWS_Dem_00188, 00193
// Rejects: ECUC_Dem_00980, 00910, 00689
// Rejects: ECUC_Dem_00698, 00756, 00864, 00704
// Rejects: ECUC_Dem_00664 => SWS_Dem_00239, 00240, 01190, 01362, 91017, 91192
// Rejects: ECUC_Dem_00728 => SWS_Dem_00455–00459, 00556, 01086, 01089, 01113, 01309, SWS_Dem_CONSTR_06167
// Rejects: ECUC_Dem_00660 => SWS_Dem_01283
// Rejects: ECUC_Dem_00880 => SWS_Dem_00259, 91009
// Rejects: ECUC_Dem_00648, 00765, 00766, 00799, 00991, 00714, 00724
// Verifies: ECUC_Dem_00648, 00689, 00692, 00698, 00704, 00714, 00719, 00721, 00724, 00725
// Verifies: ECUC_Dem_00740, 00765, 00766, 00791, 00793, 00799, 00878, 00880, 00933, 00980, 00991
#[test]
fn dem_limits_the_active_profile_at_the_arxml_boundary() {
    use super::single_component::rejected_at;
    let sources = crate::support::dem::sources();
    let reject = |owner: &str, code: &str, path: &str, fields: &[(&str, &str)]| {
        for &(field, value) in fields {
            let mut invalid = sources.clone();
            parameter(&mut invalid, owner, field, value);
            rejected_at(
                &invalid,
                code,
                "ecuc.arxml",
                &format!("/Configuration/Dem/{path}"),
            );
        }
    };
    reject(
        "General",
        "DEM_RUNTIME_PROFILE",
        "General",
        &[
            ("DemDataElementDefaultEndianness", "BIG_ENDIAN"),
            ("DemDataElementDefaultEndianness", "OPAQUE"),
            ("DemClearDTCLimitation", "DEM_ONLY_CLEAR_ALL_DTCS"),
            ("DemClearDTCBehavior", "DEM_CLRRESP_NONVOLATILE_TRIGGER"),
            (
                "DemStatusBitHandlingTestFailedSinceLastClear",
                "DEM_STATUS_BIT_AGING_AND_DISPLACEMENT",
            ),
            ("DemTriggerMonitorInitBeforeClearOk", "true"),
            ("DemEventCombinationSupport", "DEM_EVCOMB_ONSTORAGE"),
            ("DemSuppressionSupport", "DEM_DTC_SUPPRESSION"),
            ("DemPTOSupport", "true"),
            ("DemVersionInfoApi", "true"),
            ("DemResetConfirmedBitOnOverflow", "true"),
            ("DemResetPendingBitOnOverflow", "true"),
            ("DemStatusBitStorageTestFailed", "true"),
            ("DemClearDTCBehavior", "DEM_CLRRESP_VOLATILE"),
            ("DemDebounceTimeBasedSupport", "true"),
            ("DemOBDSupport", "DEM_OBD_MASTER_ECU"),
            ("DemAvailabilitySupport", "DEM_EVENT_AVAILABILITY"),
            ("DemMaxNumberPrestoredFF", "1"),
            ("DemTriggerFiMReports", "true"),
            ("DemGeneralInterfaceSupport", "true"),
        ],
    );
    reject(
        "CounterMonitor",
        "DEM_EVENT_CONFIGURATION",
        "Config/CounterMonitor",
        &[
            (
                "DemEventReportingType",
                "STANDARD_REPORTING_WITH_MONITOR_DATA",
            ),
            ("DemEventAvailable", "false"),
            ("DemFFPrestorageSupported", "true"),
            ("DemEventKind", "DEM_EVENT_KIND_SWC"),
        ],
    );
    reject(
        "Attributes",
        "DEM_MEMORY_CONFIGURATION",
        "Config/Attributes",
        &[("DemDTCPriority", "2")],
    );
    reject(
        "Primary",
        "DEM_MEMORY_CONFIGURATION",
        "General/MemorySet/Primary",
        &[
            (
                "DemEventMemoryEntryStorageTrigger",
                "DEM_TRIGGER_ON_TEST_FAILED",
            ),
            ("DemEventDisplacementStrategy", "DEM_DISPLACEMENT_FULL"),
            ("DemOccurrenceCounterProcessing", "DEM_PROCESS_OCCCTR_TF"),
            (
                "DemTypeOfFreezeFrameRecordNumeration",
                "DEM_FF_RECNUM_CALCULATED",
            ),
        ],
    );
    reject(
        "DebounceClass",
        "DEM_DEBOUNCE_CONFIGURATION",
        "Config/DebounceClass",
        &[
            ("DemDebounceCounterStorage", "true"),
            ("DemDebounceCounterJumpDown", "true"),
            ("DemDebounceCounterJumpUp", "true"),
            ("DemDebounceBehavior", "DEM_DEBOUNCE_RESET"),
        ],
    );
    reject(
        "General",
        "DEM_DEBOUNCE_CONFIGURATION",
        "General",
        &[("DemDebounceCounterBasedSupport", "false")],
    );
    reject(
        "Client",
        "DEM_CLIENT_CONFIGURATION",
        "General/Client",
        &[("DemClientUsesRte", "true")],
    );
    reject(
        "Primary",
        "DEM_EVENT_MEMORY_CAPACITY",
        "General/MemorySet/Primary",
        &[("DemMaxNumberEventEntryPrimary", "1")],
    );
    reject(
        "MemorySet",
        "DEM_MEMORY_CONFIGURATION",
        "General/MemorySet/Primary",
        &[("DemMaxNumberEventEntryPermanent", "1")],
    );
    // Rejects: ECUC_Dem_00928
    let mut invalid = sources.clone();
    let module = subtree(
        &sources,
        "ecuc.arxml",
        "ECUC-MODULE-CONFIGURATION-VALUES",
        "Dem",
    );
    change(
        &mut invalid,
        "ecuc.arxml",
        &module,
        &module.replace("VARIANT-PRE-COMPILE", "VARIANT-POST-BUILD"),
    );
    crate::support::mainline::rejects_in_both(&invalid, "TARGET_PARAMETER_UNSUPPORTED");

    let mut invalid = sources.clone();
    parameter(&mut invalid, "General", "DemTaskTime", "0.003");
    crate::support::mainline::rejects_in_both(&invalid, "PERIOD_ALARM_CONFLICT");
    let mut invalid = sources.clone();
    let client = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Client");
    let second = client
        .replace(">Client<", ">SecondClient<")
        .replace(">0<", ">1<");
    change(
        &mut invalid,
        "ecuc.arxml",
        &client,
        &format!("{client}{second}"),
    );
    rejected_at(
        &invalid,
        "DEM_CLIENT_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/Dem/General",
    );
}

// These unimplemented branches have no entry in the delivery catalog. Exercise
// definition validation for each actual MOD path, including nested containers.
// Rejects: ECUC_Dem_00665, 00773, 00904, 00944, 00913, 00884, 00729, 00734
// Rejects: ECUC_Dem_00680, 00681 => SWS_Dem_00205, 00839, 01303
// Rejects: ECUC_Dem_00606, 00607, 00626, 00630, 00925 => SWS_Dem_00260, 00263, 00562, 00563, 00828, 91002
// Rejects: ECUC_Dem_00684, 00669, 00679
#[test]
fn dem_optional_branches_are_rejected_by_definition_path() {
    for (owner, parent, fields) in [
        (
            "General",
            "DemGeneral",
            "DemGeneralJ1939 DemGeneralOBD DemExtendedDataClass DemExtendedDataRecordClass DemStorageCondition DemStorageConditionGroup DemRatio DemDataElementClass/DemInternalDataElementClass DemDataElementClass/DemExternalSRDataElementClass",
        ),
        (
            "Config",
            "DemConfigSet",
            "DemDebounceTimeBasedClass DemComponent DemMultiEventTriggering DemDtrs DemObdDTC DemPidClass",
        ),
        (
            "CounterMonitor",
            "DemConfigSet/DemEventParameter",
            "DemCallbackEventDataChanged DemCallbackClearEventAllowed DemIndicatorAttribute",
        ),
        (
            "MonitorInternal",
            "DemConfigSet/DemEventParameter/DemDebounceAlgorithmClass/DemDebounceMonitorInternal",
            "DemCallbackGetFDC",
        ),
        (
            "Client",
            "DemGeneral/DemClient",
            "DemCallbackDTCStatusChanged",
        ),
        (
            "MemorySet",
            "DemGeneral/DemEventMemorySet",
            "DemUserDefinedMemory DemClearDTCNotification DemIndicator",
        ),
        (
            "Primary",
            "DemGeneral/DemEventMemorySet/DemPrimaryMemory",
            "DemGroupOfDTC",
        ),
    ] {
        for field in fields.split_whitespace() {
            let name = field.rsplit('/').next().unwrap();
            let child = format!(
                r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dem/{parent}/{field}</DEFINITION-REF></ECUC-CONTAINER-VALUE>"#
            );
            reject_option(
                owner,
                parent,
                "SUB-CONTAINERS",
                &child,
                &format!("/{owner}/{name}"),
            );
        }
    }
}

fn reject_option(owner: &str, parent: &str, group: &str, child: &str, suffix: &str) {
    use autosar_config_core::model::Severity;
    let mut invalid = crate::support::dem::sources();
    let definition = format!("/AUTOSAR/EcucDefs/Dem/{parent}");
    crate::support::mainline::xml_edit(
        &mut invalid,
        "ecuc.arxml",
        |n| {
            crate::support::mainline::named(n, "ECUC-CONTAINER-VALUE", owner)
                && n.children().any(|c| c.text() == Some(&definition))
        },
        |text| {
            let mut modified = text.to_owned();
            // A nested container may have its own REFERENCE-VALUES.
            // Insert only into the group directly owned by this node.
            let doc = roxmltree::Document::parse(text).unwrap();
            let root = doc.root_element();
            let existing = root.children().find(|node| node.has_tag_name(group));
            if let Some(node) = existing {
                let closing = format!("</{group}>");
                modified.insert_str(node.range().end - closing.len(), child);
            } else {
                let end = root
                    .children()
                    .find(|node| node.has_tag_name("SUB-CONTAINERS"))
                    .map_or_else(
                        || text.rfind("</ECUC-CONTAINER-VALUE>").unwrap(),
                        |node| node.range().start,
                    );
                modified.insert_str(end, &format!("<{group}>{child}</{group}>"));
            }
            modified
        },
    );
    let is_refusal = |code: &str, path: Option<&str>| {
        matches!(code, "DEM_DEFINITION_UNSUPPORTED" | "REFERENCE_UNRESOLVED")
            && path.is_some_and(|p| p.ends_with(suffix))
    };
    let issues = build(&invalid)
        .err()
        .unwrap_or_else(|| panic!("{child} accepted"));
    assert!(
        issues
            .iter()
            .any(|i| is_refusal(&i.code, i.object.as_deref())),
        "{child}: {issues:?}"
    );
    let validation = normal_validation(&invalid);
    assert!(
        validation
            .diagnostics
            .iter()
            .any(|d| matches!(d.severity, Severity::Error)
                && d.file.as_deref() == Some("ecuc.arxml")
                && is_refusal(&d.code, d.path.as_deref())),
        "{child}: {:?}",
        validation.diagnostics
    );
}

// Rejects: ECUC_Dem_00784 => SWS_Dem_CONSTR_06126
// Rejects: ECUC_Dem_00941 => SWS_Dem_01249
// Rejects: ECUC_Dem_00625, 00643, 00645, 00605, 00779, 00914, 00916, 00929, 00968, 00969
// Rejects: ECUC_Dem_00938, 00948, 00894, 00921, 00909, 00994
#[test]
fn dem_unconsumed_optional_parameters_are_not_descriptor_only() {
    let reference = r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Dem/DemGeneral/DemClearEventsWithoutDTCEventMemoryRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Dem/General/MemorySet/Primary</VALUE-REF></ECUC-REFERENCE-VALUE>"#;
    reject_option(
        "General",
        "DemGeneral",
        "REFERENCE-VALUES",
        reference,
        "/Dem/General",
    );
    let reject = |owner: &str, parent: &str, fields: &[(&str, &str, &str)]| {
        for &(field, ty, value) in fields {
            let tag = if matches!(ty, "ENUMERATION" | "FUNCTION-NAME") {
                "TEXTUAL"
            } else {
                "NUMERICAL"
            };
            let dest = if ty == "FUNCTION-NAME" {
                ty.to_owned()
            } else {
                format!("{ty}-PARAM")
            };
            let child = format!(
                r#"<ECUC-{tag}-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{dest}-DEF">/AUTOSAR/EcucDefs/Dem/{parent}/{field}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-{tag}-PARAM-VALUE>"#
            );
            reject_option(
                owner,
                parent,
                "PARAMETER-VALUES",
                &child,
                &format!("/{owner}"),
            );
        }
    };
    reject(
        "General",
        "DemGeneral",
        &[
            ("DemBswErrorBufferSize", "INTEGER", "4"),
            (
                "DemGeneralCallbackMonitorStatusChangedFnc",
                "FUNCTION-NAME",
                "App_DemMonitorAll",
            ),
        ],
    );
    reject(
        "Immediate",
        "DemConfigSet/DemDTC",
        &[
            ("DemDTCFunctionalUnit", "INTEGER", "1"),
            (
                "DemDTCSeverity",
                "ENUMERATION",
                "DEM_SEVERITY_MAINTENANCE_ONLY",
            ),
            ("DemDtcOBDRelevance", "BOOLEAN", "true"),
        ],
    );
    reject(
        "Attributes",
        "DemConfigSet/DemDTCAttributes",
        &[
            ("DemMaxNumberFreezeFrameRecords", "INTEGER", "2"),
            ("DemAgingCycleCounterThresholdForTFSLC", "INTEGER", "2"),
            (
                "DemDTCSignificance",
                "ENUMERATION",
                "DEM_EVENT_SIGNIFICANCE_FAULT",
            ),
        ],
    );
    reject(
        "DebounceClass",
        "DemConfigSet/DemDebounceCounterBasedClass",
        &[("DemCounterBasedFdcThresholdStorageValue", "INTEGER", "1")],
    );
    reject(
        "CounterMonitor",
        "DemConfigSet/DemEventParameter",
        &[
            (
                "DemEventRecoverableInSameOperationCycle",
                "BOOLEAN",
                "false",
            ),
            (
                "DemEventConfirmationThresholdCounterAdaptable",
                "BOOLEAN",
                "true",
            ),
            ("DemEventAvailableInVariant", "BOOLEAN", "false"),
            ("DemEventAssociatedIdentification", "INTEGER", "1"),
            ("DemFFPrestorageInNvm", "BOOLEAN", "true"),
            ("DemReportBehavior", "ENUMERATION", "REPORT_AFTER_INIT"),
            ("DemComponentPriority", "INTEGER", "1"),
            ("DemCausalityDelayTime", "FLOAT", "0.01"),
        ],
    );
}

// Rejects: ECUC_Dem_00919
#[test]
fn dem_rejects_dependent_operation_cycles() {
    let mut invalid = crate::support::dem::sources();
    let cycle = subtree(
        &invalid,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "OperationCycle",
    );
    let second = cycle
        .replace(">OperationCycle<", ">Dependent<")
        .replace(">0<", ">1<");
    let reference = r#"<REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Dem/DemGeneral/DemOperationCycle/DemLeadingCycleRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Dem/General/OperationCycle</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES>"#;
    let second = second.replace(
        "</ECUC-CONTAINER-VALUE>",
        &format!("{reference}</ECUC-CONTAINER-VALUE>"),
    );
    change(
        &mut invalid,
        "ecuc.arxml",
        &cycle,
        &format!("{cycle}{second}"),
    );
    super::single_component::rejected_at(
        &invalid,
        "DEM_DEFINITION_UNSUPPORTED",
        "ecuc.arxml",
        "/Configuration/Dem/General/Dependent",
    );
}

#[test]
fn dem_rejects_extended_data_service_and_invalid_callback_symbols() {
    let mut invalid = crate::support::uds::sources();
    let service = subtree(&invalid, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Sid19");
    let sub = service.find("<SHORT-NAME>Sub2</SHORT-NAME>").unwrap();
    let begin = service[..sub].rfind("<ECUC-CONTAINER-VALUE>").unwrap();
    let end = sub
        + service[sub..].find("</ECUC-CONTAINER-VALUE>").unwrap()
        + "</ECUC-CONTAINER-VALUE>".len();
    let mut extra = service.clone();
    extra.insert_str(
        end,
        &service[begin..end]
            .replace(">Sub2<", ">Sub6<")
            .replace(">2<", ">6<"),
    );
    change(&mut invalid, "ecuc.arxml", &service, &extra);
    crate::support::mainline::rejects_in_both(&invalid, "SERVICE_UNSUPPORTED");
    let mut invalid = crate::support::dem::with_callbacks();
    build(&invalid).unwrap();
    parameter(
        &mut invalid,
        "InitMForE",
        "DemCallbackInitMForEFnc",
        "Dem_Init",
    );
    super::single_component::rejected_at(
        &invalid,
        "DEM_CALLBACK_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/Dem/Config/CounterMonitor/InitMForE",
    );
}

// Verifies[Dem]: SWS_BSW_00001, 00054, 00137, 00153, 00154, 00156
// Verifies: ECUC_Dem_00715, SWS_Dem_00266
// Verifies: SWS_Dem_00512, 01072
// Verifies[Dem]: SWS_BSW_00010, 00023, 00147, 00200
#[test]
fn dem_is_a_scheduled_service_in_both_deliveries() {
    use autosar_config_core::{arxml::DeliveryMode, prepared::prepare_ecu_project_for_mode};
    use std::fs;
    let scratch = Scratch::new();
    let plan = build(&crate::support::dem::with_callbacks()).unwrap();
    for (name, mode) in [
        ("standalone", DeliveryMode::StandaloneVirtualEcu),
        ("configuration", DeliveryMode::ConfigOnly),
    ] {
        let root = scratch.0.join(name);
        if name == "standalone" {
            single_component_project_into(
                &scratch.0,
                &root,
                BuildTarget::LinuxX64ControlledV1,
                &plan,
            );
        } else {
            prepare_ecu_project_for_mode(&plan, BuildTarget::LinuxX64ControlledV1, mode, false)
                .unwrap()
                .generate(&root)
                .unwrap();
        }
        for path in [
            "generated/include/FiM_Cfg.h",
            "generated/include/SchM_FiM.h",
            "generated/src/FiM_PBcfg.c",
            "bsw/diag/FiM/src/FiM.c",
            "integration/src/SchM_FiM_Host.c",
        ] {
            assert!(!root.join(path).exists(), "{name} {path}");
        }
        for path in [
            "generated/include/Rte_Dem.h",
            "generated/include/Rte_Dem_Type.h",
            "generated/include/Rte_DemCallbacks.h",
            "generated/include/Rte_Type.h",
            "generated/include/Dem_Cfg.h",
            "generated/include/SchM_Dem.h",
            "generated/src/Dem_PBcfg.c",
        ] {
            assert!(root.join(path).is_file(), "{name} {path}");
            assert_eq!(
                fs::read(root.join(path)).unwrap(),
                fs::read(scratch.0.join("standalone").join(path)).unwrap(),
                "{path}"
            );
        }
        for path in [
            "bsw/diag/Dem/src/Dem.c",
            "bsw/diag/Dem/include/Dem.h",
            "bsw/diag/Dem/include/Dem_Dcm.h",
            "integration/src/SchM_Dem_Host.c",
        ] {
            assert_eq!(
                root.join(path).exists(),
                name == "standalone",
                "{name} {path}"
            );
        }
        let types = fs::read_to_string(root.join("generated/include/Rte_Type.h")).unwrap();
        assert!(types.contains("typedef uint16 Dem_EventIdType;"));
        assert!(types.contains("typedef uint8 Dem_MaxDataValueType[1];"));
        if name == "standalone" {
            let public = fs::read_to_string(root.join("bsw/diag/Dem/include/Dem.h")).unwrap();
            assert!(public.contains("#include \"Rte_Dem_Type.h\""));
            let implementation = fs::read_to_string(root.join("bsw/diag/Dem/src/Dem.c")).unwrap();
            assert!(implementation.contains("#include \"Rte_DemCallbacks.h\""));
            let private =
                fs::read_to_string(root.join("bsw/diag/Dem/include/Dem_Types.h")).unwrap();
            assert!(!private.contains("typedef uint16 Dem_EventIdType;"));
        }
        let config = fs::read_to_string(root.join("generated/include/Dem_Cfg.h")).unwrap();
        let nvm = fs::read_to_string(root.join("generated/include/NvM_Cfg.h")).unwrap();
        assert!(super::collapse_c_ws(&nvm).contains("#define NVM_DEM_BLOCK_ID 2u"));
        assert!(config.contains("#include \"NvM_Cfg.h\""));
        assert!(
            super::collapse_c_ws(&config).contains("#define DEM_NVM_BLOCK_ID NVM_DEM_BLOCK_ID")
        );
        let callbacks =
            fs::read_to_string(root.join("generated/include/Rte_DemCallbacks.h")).unwrap();
        for symbol in [
            "App_DemInitMonitorForCounter",
            "App_DemTriggerOnEventUdsStatus",
            "App_DemTriggerOnMonitorStatus",
        ] {
            assert!(
                callbacks.contains(&format!("Std_ReturnType {symbol}(")),
                "{name}: {symbol}"
            );
        }
        let header = fs::read_to_string(root.join("generated/include/SchM_Dem.h")).unwrap();
        assert!(header.contains("Dem_MainFunction(void)"));
        if name == "standalone" {
            let xml =
                fs::read_to_string(root.join("generated/descriptions/Host_Implementation.arxml"))
                    .unwrap();
            let doc = roxmltree::Document::parse(&xml).unwrap();
            let module = doc
                .descendants()
                .find(|n| crate::support::mainline::named(*n, "BSW-MODULE-DESCRIPTION", "Dem"))
                .unwrap();
            assert!(
                !module
                    .descendants()
                    .any(|n| n.has_tag_name("BSW-INTERRUPT-ENTITY"))
            );
            let entities: Vec<_> = module
                .descendants()
                .filter(|n| n.has_tag_name("BSW-SCHEDULABLE-ENTITY"))
                .collect();
            assert_eq!(entities.len(), 1);
            assert!(
                entities[0]
                    .descendants()
                    .any(|n| n.has_tag_name("IMPLEMENTED-ENTRY-REF")
                        && n.text() == Some("/AUTOSAR_Dem/BswModuleEntrys/Dem_MainFunction"))
            );
            let timing = module
                .descendants()
                .find(|n| n.has_tag_name("BSW-TIMING-EVENT"))
                .unwrap();
            assert!(
                timing
                    .children()
                    .any(|n| n.has_tag_name("PERIOD") && n.text() == Some("0.002"))
            );
            for (symbol, synchronous) in [
                ("Dem_ClearDTC", "false"),
                ("Dem_GetMonitorStatus", "true"),
                ("Dem_GetDTCSelectionResult", "false"),
            ] {
                let entry = doc
                    .descendants()
                    .find(|n| crate::support::mainline::named(*n, "BSW-MODULE-ENTRY", symbol))
                    .unwrap_or_else(|| panic!("missing {symbol}"));
                assert!(
                    entry
                        .children()
                        .any(|n| n.has_tag_name("IS-SYNCHRONOUS") && n.text() == Some(synchronous))
                );
            }
        }
    }
}

// Verifies: ECUC_FiM_00038–00040, 00085, 00086, 00087, 00091, 00094–00096, 00100, 00102
// Verifies: ECUC_FiM_00601, 00603, 00604, 00610–00612
// Verifies: SWS_Fim_00002, 00007, 00013, 00016, 00061, SWS_Fim_CONSTR_00001
#[test]
fn fim_generates_selected_tables_and_rejects_invalid_relations() {
    let sources = crate::support::dem::with_fim(crate::support::dem::sources());
    let plan = build(&sources).unwrap();
    let files = prepared_pipeline_files(&plan);
    for path in ["bsw/diag/FiM/src/FiM.c", "bsw/diag/FiM/include/FiM.h"] {
        assert!(files.iter().any(|(name, _)| name == path), "{path}");
    }
    let config = files
        .iter()
        .find(|(p, _)| p.ends_with("FiM_Cfg.h"))
        .unwrap();
    let config_ws = super::collapse_c_ws(std::str::from_utf8(&config.1).unwrap());
    assert!(config_ws.contains("#define FIM_LINK_COUNT 3u"));
    assert!(config_ws.contains("#define FiMConf_FiMFID_Drive 42u"));
    assert!(
        !std::str::from_utf8(&config.1)
            .unwrap()
            .contains("MR12 RULE 2.5")
    );
    let mut polling = sources.clone();
    xml_edit(
        &mut polling,
        "ecuc.arxml",
        |node| named(node, "ECUC-MODULE-CONFIGURATION-VALUES", "FiM"),
        |xml| xml.replace("<VALUE>true</VALUE>", "<VALUE>false</VALUE>"),
    );
    let polling_files = prepared_pipeline_files(&build(&polling).unwrap());
    let generated = |name: &str| {
        let file = polling_files
            .iter()
            .find(|(p, _)| p.ends_with(name))
            .unwrap();
        std::str::from_utf8(&file.1).unwrap()
    };
    let fim_cfg_ws = super::collapse_c_ws(generated("FiM_Cfg.h"));
    for option in [
        "FIM_DEV_ERROR_DETECT",
        "FIM_AVAILABILITY_SUPPORT",
        "FIM_VERSION_INFO_API",
    ] {
        assert!(fim_cfg_ws.contains(&format!("#define {option} STD_OFF")));
    }
    assert!(super::collapse_c_ws(generated("FiM_PBcfg.c")).contains("FiM_Triggered = FALSE"));
    let mut wrong_port = sources.clone();
    xml_edit(
        &mut wrong_port,
        "services.arxml",
        |node| named(node, "SERVICE-SW-COMPONENT-TYPE", "FiM"),
        |xml| xml.replace("<VALUE>42</VALUE>", "<VALUE>17</VALUE>"),
    );
    assert!(
        build(&wrong_port)
            .err()
            .unwrap()
            .iter()
            .any(|d| d.code == "FIM_SERVICE_BINDING")
    );
    for (before, after) in [
        ("<VALUE>42</VALUE>", "<VALUE>17</VALUE>"),
        ("FIM_LAST_FAILED", "FIM_UNKNOWN"),
        (
            "/Configuration/FiM/Set/Drive",
            "/Configuration/FiM/Set/Summary",
        ),
        (
            "/Configuration/FiM/Set/Summary",
            "/Configuration/FiM/Set/Drive",
        ),
        (
            "/Configuration/Dem/Config/CounterMonitor",
            "/Configuration/FiM/Set/Summary",
        ),
    ] {
        let mut invalid = sources.clone();
        xml_edit(
            &mut invalid,
            "ecuc.arxml",
            |node| named(node, "ECUC-MODULE-CONFIGURATION-VALUES", "FiM"),
            |xml| xml.replacen(before, after, 1),
        );
        assert!(build(&invalid).is_err(), "accepted {after}");
    }
    // SWS_Fim_CONSTR_00001: FiMInhibitionConfiguration without FiMInhEventRef or FiMInhSumRef.
    let mut empty_rule = sources.clone();
    xml_edit(
        &mut empty_rule,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "DisableBrake"),
        |xml| {
            let start = xml.find("<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">/AUTOSAR/EcucDefs/FiM/FiMConfigSet/FiMInhibitionConfiguration/FiMInhEventRef").unwrap();
            let end = start
                + xml[start..].find("</ECUC-REFERENCE-VALUE>").unwrap()
                + "</ECUC-REFERENCE-VALUE>".len();
            format!("{}{}", &xml[..start], &xml[end..])
        },
    );
    super::single_component::rejected_at(
        &empty_rule,
        "FIM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/FiM/Set/DisableBrake",
    );
    // ECUC_FiM_00091: exceeding FiMMaxSummaryEvents limit.
    let mut too_many_summaries = sources;
    let summary = subtree(
        &too_many_summaries,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "Summary",
    );
    let extra_summary = summary.replace(
        "<SHORT-NAME>Summary</SHORT-NAME>",
        "<SHORT-NAME>SummaryExtra</SHORT-NAME>",
    );
    change(
        &mut too_many_summaries,
        "ecuc.arxml",
        &summary,
        &format!("{summary}{extra_summary}"),
    );
    super::single_component::rejected_at(
        &too_many_summaries,
        "FIM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/FiM/FimGeneral",
    );
}
