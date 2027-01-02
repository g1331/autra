//! Nm configuration choices are checked before C generation.
use super::single_component::{add_to_container, rejected_at, rejected_with};
use super::*;

const GLOBAL: &str = "/AUTOSAR/EcucDefs/Nm/NmGlobalConfig";
const CHANNEL: &str = "/AUTOSAR/EcucDefs/Nm/NmChannelConfig";

#[test]
fn nm_selected_bus_and_comm_reference_survive_planning() {
    // Verifies: ECUC_Nm_00197, 00217, 00218, 00220, 00226, 00242
    let sources = crate::support::nm::sources(2, 2, false, false);
    let plan = build(&sources).unwrap();
    let files = prepared_pipeline_files(&plan);
    let (_, metadata) = files
        .iter()
        .find(|(name, _)| name == "meta/integration.json")
        .unwrap();
    let integration: serde_json::Value = serde_json::from_slice(metadata).unwrap();
    let network = &integration["networkManagement"];
    let channels = network["canNm"].as_array().unwrap();
    assert_eq!(channels.len(), 2);
    assert_eq!(channels[0]["channel"], "/Configuration/ComM/Config/Host");
    assert_eq!(channels[1]["channel"], "/Configuration/ComM/Config/Host1");
    assert_eq!(network["passive"], false);

    // Rejects: ECUC_Nm_00220 => SWS_Nm_00483
    for bus in [
        "NM_BUSNM_FRNM",
        "NM_BUSNM_J1939NM",
        "NM_BUSNM_LOCALNM",
        "NM_BUSNM_UDPNM",
    ] {
        let mut unsupported = crate::support::nm::sources(1, 1, false, false);
        parameter(&mut unsupported, "CAN", "NmStandardBusType", bus);
        rejected_at(
            &unsupported,
            "NM_CONFIGURATION",
            "ecuc.arxml",
            "/Configuration/Nm/Channel0",
        );
    }
}

#[test]
fn nm_rejects_unsupported_global_features() {
    let sources = crate::support::nm::sources(1, 1, false, false);
    assert!(build(&sources).is_ok());

    // Rejects: ECUC_Nm_00206 => ECUC_Nm_00205, 00206, 00221, 00223,
    // 00236, 00237,
    // SWS_Nm_00001–00003, 00020, 00051, 00118, 00121, 00167–00177, 00181–00185,
    // 00194, 00235, 00236, 00245, 00256, 00279, 00281, 00284, 00292, 00293, 91002
    let mut coordinated = sources.clone();
    parameter(
        &mut coordinated,
        "Features",
        "NmCoordinatorSupportEnabled",
        "true",
    );
    rejected_at(
        &coordinated,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/Nm/Global/Features",
    );

    // Exercise each unsupported switch at its official location.
    for feature in [
        // Rejects: ECUC_Nm_00208 => ECUC_Nm_00208
        "NmBusSynchronizationEnabled",
        // Rejects: ECUC_Nm_00240 => ECUC_Nm_00240, SWS_Nm_00254, 00255, 00257, 00259, 00261, 00262,
        // 00267, 00271, 00272, 00273, 00280
        "NmCoordinatorSyncSupport",
        // Rejects: ECUC_Nm_00211 => ECUC_Nm_00211, 00241, SWS_Nm_00035, 00036, 00138, 00140, 00241, 00288, 00493, 00494
        "NmUserDataEnabled",
        // Rejects: ECUC_Nm_00207 => ECUC_Nm_00207, SWS_Nm_00042, 00150, 00192, 00193, 00277, 00278, 00290, 00499
        "NmRemoteSleepIndEnabled",
        // Rejects: ECUC_Nm_00214 => ECUC_Nm_00214, SWS_Nm_00112, 00164
        "NmPduRxIndicationEnabled",
        // Rejects: ECUC_Nm_00215 => ECUC_Nm_00215, 00231, 00232, SWS_Nm_00114, 00165, 00249, 00487, 00509
        "NmStateChangeIndEnabled",
        // Rejects: ECUC_Nm_00246 => ECUC_Nm_00246, 00248, SWS_Nm_00230, 00501–00505, 91003
        "NmDynamicPncToChannelMappingSupport",
        // Rejects: ECUC_Nm_00249 => ECUC_Nm_00249, 00260, SWS_Nm_00305, 00521, 00523–00525,
        // 00527, 00529, 00530, 00532, 00508, 00536, 00537, 91005, 91009, 91011
        "NmSynchronizedPncShutdownEnabled",
    ] {
        let mut unsupported = sources.clone();
        add_to_container(
            &mut unsupported,
            "Features",
            &format!("{GLOBAL}/NmGlobalFeatures"),
            feature,
            "BOOLEAN:true",
            "",
        );
        rejected_with(
            &unsupported,
            ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
            "ecuc.arxml",
            "/Configuration/Nm/Global/Features",
        );
    }

    let mut incomplete = sources.clone();
    add_to_container(
        &mut incomplete,
        "Features",
        &format!("{GLOBAL}/NmGlobalFeatures"),
        "NmPartialNetworkSupportEnabled",
        "BOOLEAN:true",
        "",
    );
    rejected_at(
        &incomplete,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/Nm/Global/Features",
    );
    // Rejects: ECUC_Nm_00204 => ECUC_Nm_00204, SWS_Nm_00044
    let mut unsupported = sources;
    add_to_container(
        &mut unsupported,
        "Properties",
        &format!("{GLOBAL}/NmGlobalProperties"),
        "NmVersionInfoApi",
        "BOOLEAN:true",
        "",
    );
    rejected_with(
        &unsupported,
        ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
        "ecuc.arxml",
        "/Configuration/Nm/Global/Properties",
    );
}

#[test]
fn nm_rejects_sleep_master_and_generic_bus_configuration() {
    let mut sources = crate::support::nm::sources(1, 1, false, false);
    // Rejects: ECUC_Nm_00227 => ECUC_Nm_00227, SWS_Nm_00228
    parameter(&mut sources, "Channel0", "NmChannelSleepMaster", "true");
    rejected_at(
        &sources,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/Nm/Channel0",
    );

    let mut sources = crate::support::nm::sources(1, 1, false, false);
    // Rejects unknown generic bus prefixes with NM_CONFIGURATION (ECUC_Nm_00225/00219/00239).
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "CAN")
                && node
                    .ancestors()
                    .any(|parent| named(parent, "ECUC-MODULE-CONFIGURATION-VALUES", "Nm"))
        },
        |_| {
            format!(
                "<ECUC-CONTAINER-VALUE><SHORT-NAME>Generic</SHORT-NAME>\
             <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{CHANNEL}/NmBusType/NmGenericBusNmConfig</DEFINITION-REF>\
             <PARAMETER-VALUES>\
             <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-STRING-PARAM-DEF\">{CHANNEL}/NmBusType/NmGenericBusNmConfig/NmGenericBusNmPrefix</DEFINITION-REF><VALUE>UnknownBusNm</VALUE></ECUC-TEXTUAL-PARAM-VALUE>\
             <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-FLOAT-PARAM-DEF\">{CHANNEL}/NmBusType/NmGenericBusNmConfig/NmGenericBusNmShutdownTime</DEFINITION-REF><VALUE>0.015</VALUE></ECUC-NUMERICAL-PARAM-VALUE>\
             </PARAMETER-VALUES>\
             </ECUC-CONTAINER-VALUE>",
            )
        },
    );
    rejected_at(
        &sources,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/Nm/Channel0",
    );
}

#[test]
fn cansm_options_drive_generated_switches_and_timing() {
    // Verifies: ECUC_CanSM_00123, 00128–00131, 00133, 00311, 00312, 00314, 00335, 00336, 00339
    // Verifies: ECUC_CanSM_00343, 00346–00349, 00351
    // Verifies[CanSM]: SWS_BSW_00015, 00029, 00051, 00057, 00063, 00116, 00126, 00157
    // Verifies[CanSM]: SWS_BSW_00135, 00136, 00183, 00200, 00236, 00254
    let mut selected = crate::support::nm::sources(1, 1, false, false);
    for (owner, field, value) in [
        ("General", "CanSMDevErrorDetect", "false"),
        ("Config", "CanSMModeRequestRepetitionMax", "3"),
        ("Config", "CanSMModeRequestRepetitionTime", "0.005"),
        ("Network0", "CanSMBorTxConfirmationPolling", "true"),
    ] {
        parameter(&mut selected, owner, field, value);
    }
    for (field, value) in [
        ("CanSMSetBaudrateApi", "BOOLEAN:true"),
        ("CanSMTxOfflineActiveSupport", "BOOLEAN:true"),
        ("CanSMGetBusOffDelayFunction", "FUNCTION-NAME:ExtraDelay"),
        ("CanSMGetBusOffDelayHeader", "STRING:ExtraDelay.h"),
    ] {
        add_to_container(&mut selected, "General", SM_GENERAL, field, value, "");
    }
    add_to_container(
        &mut selected,
        "Network0",
        SM_NET,
        "CanSMEnableBusOffDelay",
        "BOOLEAN:true",
        "",
    );
    let plan = build(&selected).unwrap();
    let files = prepared_pipeline_files(&plan);
    let file = |suffix: &str| {
        std::str::from_utf8(
            &files
                .iter()
                .find(|(name, _)| name.ends_with(suffix))
                .unwrap()
                .1,
        )
        .unwrap()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
    };
    let external = file("CanSM_Externals.h");
    assert!(external.contains(
        "RTE_CanSM_SEC_CALLOUT_CODE void ExtraDelay(NetworkHandleType network, uint8 *delayCyclesPtr)"
    ));
    let header = file("CanSM_Cfg.h");
    assert!(
        header.contains("CANSM_DEV_ERROR_DETECT STD_OFF"),
        "{header}"
    );
    assert!(header.contains("CANSM_VERSION_INFO_API STD_OFF"));
    let bsw = file("Host_Implementation.arxml");
    for symbol in [
        "CanSM_MainFunction",
        "CanSM_DeInit",
        "CanSM_SetBaudrate",
        "CanSM_SetEcuPassive",
        "CanSM_TxTimeoutException",
        "CANSM_STATE",
    ] {
        assert!(bsw.contains(symbol), "{symbol}");
    }
    assert!(bsw.contains("/Autsaro_Rte/BswModuleEntrys/ExtraDelay"));
    assert!(bsw.contains("<SHORT-NAME>ExtraDelay</SHORT-NAME><IS-REENTRANT>true</IS-REENTRANT><IS-SYNCHRONOUS>true</IS-SYNCHRONOUS><CALL-TYPE>CALLOUT</CALL-TYPE>"));
    for symbol in [
        "CanIf_SetBaudrate",
        "CanIf_GetTxConfirmationState",
        "CanIf_GetPduMode",
    ] {
        assert!(bsw.contains(&format!("/AUTOSAR_CanIf/BswModuleEntrys/{symbol}")));
    }
    assert!(!bsw.contains("CanSM_GetVersionInfo"));
    assert!(!bsw.contains("CanSM_ConfirmCtrlPnAvailability"));
    let source = file("CanSM_PBcfg.c");
    assert!(
        source.contains(".retry_ticks = 5u, .retry_max = 3u"),
        "{source}"
    );
    assert!(
        source
            .contains(".l2_threshold = 2u, .l1_time = 4u, .l2_time = 12u, .tx_ensured_time = 30u,"),
        "{source}"
    );
    assert!(source.contains("TRUE"));
    assert!(source.contains("ComMConf_ComMChannel_Host"));
    assert!(source.contains("const CanSM_ConfigType CanSM_Config"));
    assert!(source.find("#define RTE_CORE").unwrap() < source.find("[01] INCLUDES").unwrap());
    assert!(external.contains("RTE_CanSM_START_SEC_CALLOUT_CODE"));
    assert!(external.contains("RTE_CanSM_STOP_SEC_CALLOUT_CODE"));
    assert!(source.contains("&ExtraDelay"));
    assert!(source.contains("#include \"ExtraDelay.h\""));
    assert!(header.contains("CANSM_SET_BAUDRATE_API STD_ON"));
    assert!(header.contains("CANSM_TX_OFFLINE_ACTIVE_SUPPORT STD_ON"));
    assert!(file("Bsw_ProfileConfig.h").contains("CANIF_TX_OFFLINE_ACTIVE_SUPPORT STD_ON"));
    let external_files = autosar_config_core::prepared::prepare_ecu_project_for_mode(
        &plan,
        autosar_config_core::target::BuildTarget::LinuxX64ControlledV1,
        autosar_config_core::arxml::DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .into_files();
    for name in [
        "CanSM_Cfg.h",
        "CanSM_PBcfg.c",
        "SchM_CanSM.h",
        "CanSM_Externals.h",
    ] {
        let (_, bytes) = external_files
            .iter()
            .find(|(path, _)| path.ends_with(name))
            .unwrap();
        let body = std::str::from_utf8(bytes).unwrap();
        // "Host" is the fixture's ComM short name. Only dependency names
        // and host APIs identify a host binding, not the channel's ECUC symbol.
        assert!(
            !body.contains("FreeRTOS") && !body.contains("Ecu_Host"),
            "{name}"
        );
        for include in body
            .lines()
            .filter(|line| line.trim_start().starts_with("#include"))
        {
            assert!(
                !include.contains("_Host") && !include.contains("pthread"),
                "{include}"
            );
        }
        assert_eq!(
            body.split_whitespace().collect::<Vec<_>>().join(" "),
            file(name)
        );
    }
}

#[test]
fn cannm_rejects_immediate_cycle_and_pn_transmit_timeout_at_the_channel() {
    let selected = crate::support::nm::sources(1, 1, false, false);
    assert!(build(&selected).is_ok());
    let definition = "/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig";
    for (field, code) in [
        (
            "CanNmImmediateNmCycleTime",
            "NM_IMMEDIATE_TRANSMISSION_UNSUPPORTED",
        ),
        ("CanNmMsgTimeoutTime", "NM_PARTIAL_NETWORKING_UNSUPPORTED"),
    ] {
        let mut unsupported = selected.clone();
        add_to_container(
            &mut unsupported,
            "Channel0",
            definition,
            field,
            "FLOAT:0.002",
            "",
        );
        rejected_at(
            &unsupported,
            code,
            "ecuc.arxml",
            "/Configuration/CanNm/Global/Channel0",
        );
    }
}

#[test]
fn nm_requires_global_features_and_cannm_com_control_enabled() {
    let sources = crate::support::nm::sources(1, 1, false, false);

    let mut missing_features = sources.clone();
    xml_edit(
        &mut missing_features,
        "ecuc.arxml",
        |node| {
            node.tag_name().name() == "SUB-CONTAINERS"
                && node
                    .children()
                    .any(|child| named(child, "ECUC-CONTAINER-VALUE", "Features"))
        },
        |_| String::new(),
    );
    rejected_at(
        &missing_features,
        "MULTIPLICITY_LOWER",
        "ecuc.arxml",
        "/Configuration/Nm/Global",
    );

    let mut missing_com_control = sources;
    xml_edit(
        &mut missing_com_control,
        "ecuc.arxml",
        |node| {
            node.tag_name().name() == "ECUC-NUMERICAL-PARAM-VALUE"
                && node.children().any(|child| {
                    child.has_tag_name("DEFINITION-REF")
                        && child
                            .text()
                            .is_some_and(|text| text.ends_with("/CanNmComControlEnabled"))
                })
        },
        |_| String::new(),
    );
    rejected_at(
        &missing_com_control,
        "MULTIPLICITY_LOWER",
        "ecuc.arxml",
        "/Configuration/CanNm/Global",
    );
}

#[test]
fn nm_global_selection_is_bound_to_the_communication_owner() {
    // Verifies: ECUC_Nm_00196, 00198, 00199, 00201, 00203, 00245, SWS_Nm_00055, 00247
    let sources = crate::support::nm::sources(1, 1, false, false);
    let mut wrong = sources.clone();
    parameter(&mut wrong, "Constants", "NmNumberOfChannels", "2");
    rejected_at(
        &wrong,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/Nm/Global/Constants",
    );
    let mut linked = sources.clone();
    xml_edit(
        &mut linked,
        "ecuc.arxml",
        |n| named(n, "ECUC-MODULE-CONFIGURATION-VALUES", "Nm"),
        |text| {
            text.replacen("<CONTAINERS>", "<IMPLEMENTATION-CONFIG-VARIANT>VARIANT-LINK-TIME</IMPLEMENTATION-CONFIG-VARIANT><CONTAINERS>",1)
        },
    );
    rejected_at(
        &linked,
        "TARGET_PARAMETER_UNSUPPORTED",
        "ecuc.arxml",
        "/Configuration/Nm",
    );

    for (detect, expected) in [("true", "STD_ON"), ("false", "STD_OFF")] {
        let mut inputs = sources.clone();
        parameter(&mut inputs, "Properties", "NmDevErrorDetect", detect);
        if detect == "false" {
            xml_edit(
                &mut inputs,
                "ecuc.arxml",
                |n| {
                    n.has_tag_name("REFERENCE-VALUES")
                        && n.descendants().any(|child| {
                            child.has_tag_name("DEFINITION-REF")
                                && child
                                    .text()
                                    .is_some_and(|s| s.ends_with("/NmEcucPartitionRef"))
                        })
                },
                |_| String::new(),
            );
        }
        let files = prepared_pipeline_files(&build(&inputs).unwrap());
        let text = |path: &str| {
            std::str::from_utf8(
                &files
                    .iter()
                    .find(|(file, _)| file == path)
                    .unwrap_or_else(|| panic!("{path}"))
                    .1,
            )
            .unwrap()
        };
        let metadata: serde_json::Value =
            serde_json::from_str(text("meta/integration.json")).unwrap();
        assert_eq!(
            metadata["networkManagement"]["partition"],
            "/Configuration/EcuC/Partitions/OwnerPartition"
        );
        assert!(
            text("generated/include/Nm_Cfg.h")
                .lines()
                .any(|l| l.contains("NM_DEV_ERROR_DETECT") && l.contains(expected))
        );
        assert!(text("generated/src/Nm_PBcfg.c").contains("NM_BUSNM_CANNM"));
        for path in [
            "bsw/comm/Nm/src/Nm.c",
            "bsw/comm/Nm/include/Nm.h",
            "bsw/comm/Nm/include/NmStack_types.h",
        ] {
            assert!(!text(path).is_empty());
        }
        let doc =
            roxmltree::Document::parse(text("generated/descriptions/Host_Implementation.arxml"))
                .unwrap();
        assert!(
            !doc.descendants()
                .any(|n| named(n, "BSW-MODULE-ENTRY", "Nm_EnableCommunication"))
        );
        for (service, sync, kind, output) in [
            ("Nm_GetPduData", "true", "REGULAR", Some("nmPduData")),
            (
                "Nm_GetNodeIdentifier",
                "true",
                "REGULAR",
                Some("nmNodeIdPtr"),
            ),
            (
                "Nm_GetLocalNodeIdentifier",
                "true",
                "REGULAR",
                Some("nmNodeIdPtr"),
            ),
            ("Nm_RepeatMessageRequest", "false", "REGULAR", None),
            ("Nm_NetworkMode", "false", "CALLBACK", None),
        ] {
            let entry = doc
                .descendants()
                .find(|n| named(*n, "BSW-MODULE-ENTRY", service))
                .unwrap();
            for (field, value) in [
                ("IS-REENTRANT", "true"),
                ("IS-SYNCHRONOUS", sync),
                ("CALL-TYPE", kind),
            ] {
                assert!(
                    entry
                        .children()
                        .any(|n| n.has_tag_name(field) && n.text() == Some(value)),
                    "{service} {field}"
                );
            }
            if let Some(name) = output {
                let arg = entry
                    .descendants()
                    .find(|n| named(*n, "SW-SERVICE-ARG", name))
                    .unwrap();
                assert!(
                    arg.children()
                        .any(|n| n.has_tag_name("DIRECTION") && n.text() == Some("OUT"))
                );
            }
        }
        for (module, id) in [("Nm", "29"), ("CanNm", "31"), ("ComM", "12")] {
            let entry = doc
                .descendants()
                .find(|n| named(*n, "BSW-MODULE-DESCRIPTION", module))
                .unwrap();
            assert!(
                entry
                    .children()
                    .any(|n| n.has_tag_name("MODULE-ID") && n.text() == Some(id)),
                "{module}"
            );
        }
    }
}

const SM_GENERAL: &str = "/AUTOSAR/EcucDefs/CanSM/CanSMGeneral";
const SM_NET: &str = "/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration/CanSMManagerNetwork";

#[test]
fn cansm_groups_controllers_and_checks_ownership() {
    // Verifies: ECUC_CanSM_00126, 00141, 00161, 00338
    let mut sources = crate::support::nm::grouped_controllers();
    let plan = build(&sources).unwrap_or_else(|errors| panic!("{errors:#?}"));
    let files = prepared_pipeline_files(&plan);
    let source = std::str::from_utf8(
        &files
            .iter()
            .find(|(path, _)| path.ends_with("CanSM_PBcfg.c"))
            .unwrap()
            .1,
    )
    .unwrap();
    assert!(
        source.contains("CanIfConf_CanIfCtrlCfg_Controller1"),
        "{source}"
    );
    let header = std::str::from_utf8(
        &files
            .iter()
            .find(|(path, _)| path.ends_with("CanSM_Cfg.h"))
            .unwrap()
            .1,
    )
    .unwrap();
    for (key, count) in [
        ("CANSM_CONTROLLER_CAPACITY", "2u"),
        ("CANSM_NETWORK_CAPACITY", "1u"),
    ] {
        assert!(
            header
                .lines()
                .any(|line| line.contains(key) && line.split_whitespace().nth(2) == Some(count)),
            "{header}"
        );
    }
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |n| named(n, "ECUC-CONTAINER-VALUE", "Secondary"),
        |text| text.replace("/Controller/Controller1<", "/Controller/Controller<"),
    );
    rejected_at(
        &sources,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/CanSM/Config/Network0/Secondary",
    );
}

#[test]
fn cansm_declines_unbound_features() {
    let selected = crate::support::nm::sources(1, 0, false, false);
    for (owner, path, field, value) in [
        // Rejects: ECUC_CanSM_00311 => SWS_CanSM_00024, 00374
        // Rejects[CanSM]: ECUC_CanSM_00311 => SWS_BSW_00052, 00064, 00164
        ("General", SM_GENERAL, "CanSMVersionInfoApi", "BOOLEAN:true"),
        ("General", SM_GENERAL, "CanSMPncSupport", "BOOLEAN:true"),
        (
            "General",
            SM_GENERAL,
            "CanSMGetBusOffDelayFunction",
            "FUNCTION-NAME:Delay",
        ),
        (
            "General",
            SM_GENERAL,
            "CanSMGetBusOffDelayHeader",
            "STRING:Delay.h",
        ),
        ("Network0", SM_NET, "CanSMEnableBusOffDelay", "BOOLEAN:true"),
    ] {
        let mut sources = selected.clone();
        if field == "CanSMVersionInfoApi" {
            parameter(&mut sources, owner, field, "true");
        } else {
            add_to_container(&mut sources, owner, path, field, value, "");
        }
        rejected_at(
            &sources,
            "NM_CONFIGURATION",
            "ecuc.arxml",
            if owner == "General" {
                "/Configuration/CanSM/General"
            } else {
                "/Configuration/CanSM/Config/Network0"
            },
        );
    }
    let mut sources = selected.clone();
    // Rejects: ECUC_CanSM_00137 => SWS_CanSM_00546
    add_to_container(
        &mut sources,
        "Network0",
        SM_NET,
        "CanSMTransceiverId",
        "REFERENCE:/Configuration/CanIf/Transceiver/Missing",
        "",
    );
    assert!(
        build(&sources)
            .err()
            .unwrap()
            .iter()
            .any(|issue| issue.code == "REFERENCE_UNRESOLVED" || issue.code == "NM_CONFIGURATION")
    );
    let mut sources = selected;
    parameter(
        &mut sources,
        "Config",
        "CanSMModeRequestRepetitionTime",
        "0.0005",
    );
    assert!(
        build(&sources)
            .err()
            .unwrap()
            .iter()
            .any(|issue| issue.code == "NM_TIMEBASE")
    );
}

#[test]
fn cansm_dem_references_select_independent_reports() {
    // Verifies: ECUC_CanSM_00070, 00127, 00352
    // Verifies[CanSM]: SWS_BSW_00008, 00143
    for (event, fields) in [
        (
            "CANSM_E_BUS_OFF",
            ".bus_off_event = 1u, .report = &Dem_SetEventStatus, .timeout_event = 0u",
        ),
        (
            "CANSM_E_MODE_REQUEST_TIMEOUT",
            ".bus_off_event = 0u, .report = &Dem_SetEventStatus, .timeout_event = 1u",
        ),
    ] {
        let mut sources = crate::support::nm::sources(1, 1, false, true);
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |n| {
                named(n, "ECUC-CONTAINER-VALUE", "Monitor")
                    && n.descendants().any(|child| {
                        child
                            .text()
                            .is_some_and(|s| s.ends_with("/CANSM_E_BUS_OFF"))
                    })
            },
            |text| text.replace("CANSM_E_BUS_OFF", event),
        );
        let plan = build(&sources).unwrap();
        let files = prepared_pipeline_files(&plan);
        let (_, bytes) = files
            .iter()
            .find(|(name, _)| name.ends_with("CanSM_PBcfg.c"))
            .unwrap();
        let source = std::str::from_utf8(bytes)
            .unwrap()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        assert!(source.contains("#include \"Dem.h\""));
        assert!(source.contains(fields), "{source}");
    }
}

#[test]
fn cansm_binds_one_precompile_configuration() {
    // Verifies[CanSM]: SWS_BSW_00013, 00014, 00056, 00117, 00158, 00160, 00184
    // Verifies[CanSM]: SWS_BSW_00226–00228, 00237
    let sources = crate::support::nm::sources(1, 1, false, false);
    let plan = build(&sources).unwrap();
    let files = prepared_pipeline_files(&plan);
    assert_eq!(
        files
            .iter()
            .filter(|(n, _)| n.ends_with("CanSM_PBcfg.c"))
            .count(),
        1
    );
    assert!(!files.iter().any(|(n, _)| n.ends_with("CanSM_Lcfg.c")));
    assert!(files.iter().any(|(_, b)| {
        std::str::from_utf8(b).is_ok_and(|s| s.contains("CanSM_Init(&CanSM_Config)"))
    }));
    for variant in ["VARIANT-LINK-TIME", "VARIANT-POST-BUILD"] {
        let mut unsupported = sources.clone();
        xml_edit(
            &mut unsupported,
            "ecuc.arxml",
            |n| named(n, "ECUC-MODULE-CONFIGURATION-VALUES", "CanSM"),
            |text| {
                text.replacen("<CONTAINERS>", &format!("<IMPLEMENTATION-CONFIG-VARIANT>{variant}</IMPLEMENTATION-CONFIG-VARIANT><CONTAINERS>"),1)
            },
        );
        rejected_at(
            &unsupported,
            "TARGET_PARAMETER_UNSUPPORTED",
            "ecuc.arxml",
            "/Configuration/CanSM",
        );
    }
}

fn nm_output(sources: &[autosar_config_core::integration::InputSource], suffix: &str) -> String {
    let files = prepared_pipeline_files(&build(sources).unwrap());
    let (_, bytes) = files
        .iter()
        .find(|(name, _)| name.ends_with(suffix))
        .unwrap_or_else(|| panic!("missing {suffix}"));
    std::str::from_utf8(bytes)
        .unwrap()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

const CAN_CHANNEL: &str = "/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig";

#[test]
fn cannm_static_pn_binds_mask_timebase_and_routes() {
    // Verifies: SWS_Nm_CONSTR_00001
    // Verifies: ECUC_Nm_00250–00259, ECUC_CanNm_00030, 00056, 00057, 00066, 00068, 00073, 00086
    let sources = crate::support::nm::partial_network();
    assert!(
        nm_output(&sources, "/Nm_Api_Cfg.h").contains("NM_PARTIAL_NETWORK_SUPPORT_ENABLED STD_ON")
    );
    let nm = nm_output(&sources, "/Nm_PBcfg.c");
    let wake = nm_output(&sources, "/Ecu_HostNetworkPolicy.h");
    assert!(
        wake.contains(".limit = 0x0u, .filter = ECU_HOST_NM_WAKE_EXACT"),
        "{wake}"
    );
    assert!(
        nm.contains(".passive = FALSE, .filter = 5u, .reset = 12u"),
        "{nm}"
    );
    let channel = nm_output(&sources, "/CanNm_PBcfg.c");
    assert!(
        channel.contains(
            ".pn_length = 1u, .keep_awake = FALSE, .multiple = TRUE, .message_timeout = 3u"
        ),
        "{channel}"
    );
    assert!(
        channel.contains(".immediate = 2u, .fast_cycle = 2u, .reduced = 0u"),
        "{channel}"
    );
    let ls = nm_output(&sources, "/LSduR_PBcfg.c");
    for token in [
        "LSDUR_UP_CANNM",
        "&CanNm_RxIndication",
        "&CanNm_TxConfirmation",
        "&CanNm_TriggerTransmit",
    ] {
        assert!(ls.contains(token), "{ls}");
    }
    let bsw = nm_output(&sources, "Host_Implementation.arxml");
    for symbol in [
        "Nm_MainFunction",
        "CanNm_ConfirmPnAvailability",
        "Nm_PncBitVectorRxIndication",
        "NM_STATE",
        "CANNM_STATE",
    ] {
        assert!(bsw.contains(symbol), "{symbol}");
    }
    for (owner, field, value) in [
        ("Mask0", "NmPnFilterMaskByteValue", "0"),
        ("Mask0", "NmPnFilterMaskByteIndex", "1"),
        ("Properties", "NmPnResetTime", "0.005"),
        ("Properties", "NmPncBitVectorOffset", "8"),
        ("Channel0", "NmPncBitVectorLength", "2"),
        ("Channel0", "NmPnEraCalcEnabled", "false"),
    ] {
        let mut invalid = sources.clone();
        parameter(&mut invalid, owner, field, value);
        assert!(
            build(&invalid)
                .err()
                .unwrap()
                .iter()
                .any(|e| e.code == "NM_CONFIGURATION"),
            "{field}"
        );
    }
}

#[test]
fn cannm_user_pdu_has_a_distinct_upper_consumer() {
    // Verifies: ECUC_CanNm_00044–00047
    let sources = crate::support::nm::user_data();
    // Verifies: SWS_CanNm_00332
    let mut mismatch = sources.clone();
    parameter(
        &mut mismatch,
        "Channel0",
        "CanNmPduCbvPosition",
        "CANNM_PDU_BYTE_0",
    );
    rejected_at(
        &mismatch,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/EcuC/Config/Pdus/TxValuePdu",
    );
    let api = nm_output(&sources, "/CanNm_Api_Cfg.h");
    assert!(api.contains("CANNM_USER_DATA_ENABLED STD_OFF"));
    assert!(api.contains("CANNM_COM_USER_DATA_SUPPORT STD_ON"));
    let description = nm_output(&sources, "Host_Implementation.arxml");
    assert!(!description.contains("CanNm_GetUserData"));
    assert!(!description.contains("CanNm_SetUserData"));
    assert!(description.contains("CanNm_Transmit"));
    let pdur = nm_output(&sources, "/PduR_PBcfg.c");
    assert!(
        pdur.contains(
            ".lower_module = PDUR_LO_CANNM, .lower = 37u, .transmit = &CanNm_Transmit, \
             .confirmation = &Com_TxConfirmation, .trigger = &Com_TriggerTransmit"
        ),
        "{pdur}"
    );
    let channel = nm_output(&sources, "/CanNm_PBcfg.c");
    assert!(
        channel.contains(".com_user = TRUE, .user_pdu = 37u"),
        "{channel}"
    );
}

#[test]
fn cannm_selected_modes_drive_public_contracts() {
    // Verifies: SWS_CanNm_00161, 00257, 00260, 00284, 00074, 00075, 00202, 00203
    // Verifies[CanNm]: SWS_BSW_00015, 00029, 00051, 00057, 00063, 00116, 00126, 00157, 00183, 00200, 00236
    // Verifies: ECUC_CanNm_00001, 00002, 00004, 00006, 00009, 00010, 00013, 00017, 00018, 00020–00023
    // Verifies: ECUC_CanNm_00025, 00026, 00028, 00032, 00036–00043, 00048, 00054, 00055, 00074–00078, 00080, 00084, 00087, 00088, 00090
    let mut sources = crate::support::nm::sources(1, 1, false, false);
    for flag in [
        "CanNmDevErrorDetect",
        "CanNmUserDataEnabled",
        "CanNmBusSynchronizationEnabled",
        "CanNmBusLoadReductionEnabled",
        "CanNmRemoteSleepIndEnabled",
        "CanNmCoordinatorSyncSupport",
        "CanNmImmediateRestartEnabled",
        "CanNmImmediateTxconfEnabled",
    ] {
        parameter(&mut sources, "Global", flag, "true");
    }
    for flag in ["CanNmCarWakeUpRxEnabled", "CanNmBusLoadReductionActive"] {
        parameter(&mut sources, "Channel0", flag, "true");
    }
    parameter(&mut sources, "Features", "NmCarWakeUpRxEnabled", "true");
    parameter(&mut sources, "Channel0", "CanNmMsgReducedTime", "0.003");
    for (field, value) in [
        ("CanNmActiveWakeupBitEnabled", "BOOLEAN:true"),
        ("CanNmRemoteSleepIndTime", "FLOAT:0.009"),
        ("CanNmCarWakeUpBitPosition", "INTEGER:3"),
        ("CanNmCarWakeUpBytePosition", "INTEGER:2"),
        ("CanNmCarWakeUpFilterEnabled", "BOOLEAN:true"),
        ("CanNmCarWakeUpFilterNodeId", "INTEGER:11"),
    ] {
        add_to_container(&mut sources, "Channel0", CAN_CHANNEL, field, value, "");
    }
    parameter(&mut sources, "General", "BswMNmEnabled", "true");
    let header = nm_output(&sources, "/CanNm_Cfg.h");
    assert!(
        header.contains("CANNM_DEV_ERROR_DETECT STD_ON")
            && header.contains("CANNM_VERSION_INFO_API STD_OFF")
    );
    let channel = nm_output(&sources, "/CanNm_PBcfg.c");
    assert!(
        channel.contains(".reduced = 3u, .restart = TRUE, .active_bit = TRUE, .immediate_confirmation = TRUE, .remote = 9u, .coordinator = TRUE, .synchronize = TRUE, .wake_byte = 2u, .wake_mask = 8u, .filter_wake = TRUE, .wake_node = 11u"),
        "{channel}"
    );
    let active = nm_output(&sources, "Host_Implementation.arxml");
    let passive = crate::support::nm::sources(1, 1, true, false);
    let inactive = nm_output(&passive, "Host_Implementation.arxml");
    let api = nm_output(&sources, "/Nm_Api_Cfg.h");
    assert!(api.contains("NM_CAR_WAKE_UP_RX_ENABLED STD_ON"));
    assert!(api.contains("NM_REMOTE_SLEEP_IND_ENABLED STD_ON"));
    assert!(api.contains("NM_COORDINATOR_SYNC_SUPPORT STD_ON"));
    assert!(api.contains("NM_TX_TIMEOUT_EXCEPTION_ENABLED STD_OFF"));
    assert!(api.contains("NM_COM_CONTROL_ENABLED STD_OFF"));
    assert!(api.contains("NM_PARTIAL_NETWORK_SUPPORT_ENABLED STD_OFF"));
    for name in [
        "Nm_CarWakeUpIndication",
        "BswM_Nm_CarWakeUpIndication",
        "Nm_RemoteSleepIndication",
        "Nm_CoordReadyToSleepCancellation",
        "Nm_RepeatMessageRequest",
    ] {
        assert!(
            active.contains(&format!(">{name}<")) && !inactive.contains(&format!(">{name}<")),
            "{name}"
        );
    }
    for name in [
        "Nm_UpdateIRA",
        "Nm_PncBitVectorRxIndication",
        "Nm_TxTimeoutException",
    ] {
        assert!(!active.contains(&format!(">{name}<")), "{name}");
    }
    assert!(!active.contains("CanNm_TxConfirmation"));
    assert!(!nm_output(&sources, "/LSduR_PBcfg.c").contains("&CanNm_TxConfirmation"));
    for entry in [
        "CanNm_SetUserData",
        "CanNm_TriggerTransmit",
        "CanNm_RepeatMessageRequest",
        "CanNm_NetworkRequest",
        "CanNm_NetworkRelease",
        "CanNm_RequestBusSynchronization",
        "CanNm_SetSleepReadyBit",
        "CanNm_CheckRemoteSleepIndication",
    ] {
        assert!(
            active.contains(entry) && !inactive.contains(entry),
            "{entry}"
        );
    }
    // Verifies: ECUC_Nm_00234, 00235
    parameter(&mut sources, "General", "BswMNmEnabled", "false");
    add_to_container(
        &mut sources,
        "Features",
        &format!("{GLOBAL}/NmGlobalFeatures"),
        "NmCarWakeUpCallout",
        "FUNCTION-NAME:WakeHandler",
        "",
    );
    assert!(nm_output(&sources, "/Nm_Api_Cfg.h").contains("NM_CAR_WAKE_UP_CALLOUT WakeHandler"));
    assert!(
        !nm_output(&sources, "Host_Implementation.arxml").contains("BswM_Nm_CarWakeUpIndication")
    );
    assert!(
        nm_output(&sources, "/Nm_Externals.h")
            .contains("void WakeHandler(NetworkHandleType nmNetworkHandle)")
    );
    assert!(nm_output(&sources, "Host_Implementation.arxml").contains(">WakeHandler<"));
    let mut missing_wake = sources.clone();
    xml_edit(
        &mut missing_wake,
        "ecuc.arxml",
        |node| {
            node.has_tag_name("ECUC-NUMERICAL-PARAM-VALUE")
                && node.children().any(|child| {
                    child.has_tag_name("DEFINITION-REF")
                        && child
                            .text()
                            .is_some_and(|text| text.ends_with("/NmCarWakeUpRxEnabled"))
                })
        },
        |_| String::new(),
    );
    rejected_at(
        &missing_wake,
        "MULTIPLICITY_LOWER",
        "ecuc.arxml",
        "/Configuration/Nm/Global/Features",
    );
    parameter(&mut sources, "Features", "NmCarWakeUpRxEnabled", "false");
    rejected_at(
        &sources,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/Nm/Global/Features",
    );
    let mut wake_without_cannm = crate::support::nm::sources(1, 1, false, false);
    parameter(
        &mut wake_without_cannm,
        "Features",
        "NmCarWakeUpRxEnabled",
        "true",
    );
    rejected_at(
        &wake_without_cannm,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/Nm/Global/Features",
    );
    assert!(inactive.contains("CanNm_RxIndication") && inactive.contains("CanNm_PassiveStartUp"));
    assert!(!nm_output(&passive, "/LSduR_PBcfg.c").contains("LSDUR_UP_CANNM"));
}

#[test]
fn cannm_reduction_and_confirmation_timers_are_bounded_by_the_cycle() {
    let mut sources = crate::support::nm::partial_network();
    parameter(
        &mut sources,
        "Global",
        "CanNmBusLoadReductionEnabled",
        "true",
    );
    parameter(
        &mut sources,
        "Channel0",
        "CanNmBusLoadReductionActive",
        "true",
    );
    parameter(&mut sources, "Channel0", "CanNmMsgReducedTime", "0.004");
    assert!(build(&sources).is_ok());
    // A 5 ms cycle permits reduction periods of 3 and 4 ticks.
    for (name, value) in [
        ("CanNmMsgReducedTime", "0.002"),
        ("CanNmMsgReducedTime", "0.005"),
        ("CanNmMsgTimeoutTime", "0.005"),
    ] {
        let mut invalid = sources.clone();
        parameter(&mut invalid, "Channel0", name, value);
        rejected_at(
            &invalid,
            "NM_TIMEBASE",
            "ecuc.arxml",
            "/Configuration/CanNm/Global/Channel0",
        );
    }
}

#[test]
fn cannm_declines_unbound_features_at_their_owner() {
    let sources = crate::support::nm::sources(1, 1, false, false);
    for flag in [
        // Rejects[CanNm]: ECUC_CanNm_00003 => SWS_BSW_00052, 00064, 00164
        // Rejects: ECUC_CanNm_00003 => ECUC_CanNm_00003, SWS_CanNm_00224
        "CanNmVersionInfoApi",
        // Rejects: ECUC_CanNm_00011 => ECUC_CanNm_00011, SWS_CanNm_00037
        "CanNmPduRxIndicationEnabled",
        // Rejects: ECUC_CanNm_00012 => ECUC_CanNm_00012, SWS_CanNm_00166
        "CanNmStateChangeIndEnabled",
        // Rejects: ECUC_CanNm_00094 => ECUC_CanNm_00094
        "CanNmDynamicPncToChannelMappingSupport",
    ] {
        let mut invalid = sources.clone();
        parameter(&mut invalid, "Global", flag, "true");
        rejected_at(
            &invalid,
            "NM_CONFIGURATION",
            "ecuc.arxml",
            "/Configuration/CanNm/Global",
        );
    }
    for (field, exists) in [
        // Rejects: ECUC_CanNm_00089 => ECUC_CanNm_00089, SWS_CanNm_00014
        ("CanNmRepeatMsgIndEnabled", true),
        // Rejects: ECUC_CanNm_00092 => ECUC_CanNm_00092, SWS_CanNm_00088
        ("CanNmStayInPbsEnabled", true),
        // Rejects: ECUC_CanNm_00093 => ECUC_CanNm_00093, SWS_CanNm_00380–00382, 00384, 00385, 91004
        ("CanNmDynamicPncToChannelMappingEnabled", false),
        // Rejects: ECUC_CanNm_00097 => ECUC_CanNm_00097, SWS_CanNm_00461, 00504, 00511, 00513, 00514, 00519–00523, 91005, 91006
        ("CanNmSynchronizedPncShutdownEnabled", false),
    ] {
        let mut invalid = sources.clone();
        if exists {
            parameter(&mut invalid, "Channel0", field, "true");
        } else {
            add_to_container(
                &mut invalid,
                "Channel0",
                CAN_CHANNEL,
                field,
                "BOOLEAN:true",
                "",
            );
        }
        rejected_at(
            &invalid,
            "NM_CONFIGURATION",
            "ecuc.arxml",
            "/Configuration/CanNm/Global/Channel0",
        );
    }
}
#[test]
fn cannm_binds_one_precompile_configuration() {
    // Verifies[CanNm]: SWS_BSW_00013, 00014, 00056, 00117, 00158, 00160, 00184
    // Verifies[CanNm]: SWS_BSW_00226–00228, 00237
    let sources = crate::support::nm::sources(1, 1, false, false);
    // Verifies: SWS_CanNm_00253
    let init = nm_output(&sources, "/Ecu_RuntimeConfig.c");
    let position = |name: &str| init.find(name).unwrap();
    assert!(position("LSduR_Init(") < position("CanNm_Init("));
    assert!(position("PduR_Init(") < position("CanNm_Init("));
    assert!(position("CanNm_Init(") < position("Nm_Init(NULL_PTR)"));
    let plan = build(&sources).unwrap();
    let files = prepared_pipeline_files(&plan);
    assert_eq!(
        files
            .iter()
            .filter(|(n, _)| n.ends_with("CanNm_PBcfg.c"))
            .count(),
        1
    );
    assert!(!files.iter().any(|(n, _)| n.ends_with("CanNm_Lcfg.c")));
    assert!(files.iter().any(|(_, b)| {
        std::str::from_utf8(b).is_ok_and(|s| s.contains("CanNm_Init(&CanNm_Config)"))
    }));
    for variant in ["VARIANT-LINK-TIME", "VARIANT-POST-BUILD"] {
        let mut unsupported = sources.clone();
        xml_edit(
            &mut unsupported,
            "ecuc.arxml",
            |n| named(n, "ECUC-MODULE-CONFIGURATION-VALUES", "CanNm"),
            |text| {
                text.replacen("<CONTAINERS>", &format!("<IMPLEMENTATION-CONFIG-VARIANT>{variant}</IMPLEMENTATION-CONFIG-VARIANT><CONTAINERS>"),1)
            },
        );
        rejected_at(
            &unsupported,
            "TARGET_PARAMETER_UNSUPPORTED",
            "ecuc.arxml",
            "/Configuration/CanNm",
        );
    }
}

#[test]
fn cannm_user_data_needs_an_available_byte() {
    // Verifies: SWS_CanNm_00086
    let mut sources = crate::support::nm::sources(1, 1, false, false);
    for dir in ["Rx", "Tx"] {
        let name = format!("{dir}Nm0");
        parameter(&mut sources, &format!("{name}Pdu"), "PduLength", "2");
        for (kind, tail, tag) in [
            ("NM-PDU", "Pdu", "LENGTH"),
            ("CAN-FRAME", "Frame", "FRAME-LENGTH"),
        ] {
            xml_edit(
                &mut sources,
                "extract.arxml",
                |node| named(node, kind, &format!("{name}{tail}")),
                |xml| xml.replace(&format!("<{tag}>4</{tag}>"), &format!("<{tag}>2</{tag}>")),
            );
        }
    }
    parameter(&mut sources, "RxNm0", "CanIfRxPduDataLength", "2");
    assert!(build(&sources).is_ok());
    parameter(&mut sources, "Global", "CanNmUserDataEnabled", "true");
    rejected_at(
        &sources,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/CanNm/Global/Channel0",
    );
}

#[test]
fn oseknm_only_range_mask_and_extended_generate_complete_stack() {
    for spec in [
        crate::support::nm::OsekNmFixtureSpec::default(),
        crate::support::nm::OsekNmFixtureSpec {
            node_id: 3,
            base_id: 0x400,
            max_offset: 0x3F,
            use_mask: true,
            ..Default::default()
        },
        crate::support::nm::OsekNmFixtureSpec {
            node_id: 5,
            base_id: 0x18FF_1000,
            max_offset: 0xFF,
            use_mask: false,
            extended: true,
            ..Default::default()
        },
    ] {
        let sources = crate::support::nm::osek_nm_sources(&spec);
        let plan = build(&sources).unwrap_or_else(|issues| panic!("{spec:?}: {issues:#?}"));
        let files = prepared_pipeline_files(&plan);
        let text = |suffix: &str| {
            let (_, bytes) = files
                .iter()
                .find(|(name, _)| name.ends_with(suffix))
                .unwrap_or_else(|| panic!("missing {suffix}"));
            std::str::from_utf8(bytes).unwrap().to_owned()
        };
        let integration: serde_json::Value =
            serde_json::from_str(&text("meta/integration.json")).unwrap();
        let network = &integration["networkManagement"];
        assert!(network["canNm"].as_array().unwrap().is_empty());
        let osek = network["osekNm"].as_array().unwrap();
        assert_eq!(osek.len(), 1);
        assert_eq!(osek[0]["nodeId"], spec.node_id);
        assert_eq!(osek[0]["baseId"], spec.base_id);
        assert_eq!(osek[0]["extended"], spec.extended);

        let has_define = |src: &str, name: &str, val: &str| {
            src.lines().any(|line| {
                let parts: Vec<_> = line.split_whitespace().collect();
                parts.len() >= 3 && parts[0] == "#define" && parts[1] == name && parts[2] == val
            })
        };
        let profile = text("Bsw_ProfileConfig.h");
        assert!(
            has_define(&profile, "ECU_OSEKNM_ENABLED", "STD_ON"),
            "{profile}"
        );
        assert!(
            has_define(&profile, "ECU_CANNM_ENABLED", "STD_OFF"),
            "{profile}"
        );

        let api_cfg = text("OsekNm_Api_Cfg.h");
        assert!(
            has_define(&api_cfg, "OSEKNM_PASSIVE_MODE_ENABLED", "STD_OFF"),
            "{api_cfg}"
        );
        assert!(
            has_define(&api_cfg, "OSEKNM_USER_DATA_ENABLED", "STD_ON"),
            "{api_cfg}"
        );
        assert!(
            has_define(&api_cfg, "OSEKNM_VERSION_INFO_API", "STD_OFF"),
            "{api_cfg}"
        );

        let osek_cfg = text("OsekNm_Cfg.h");
        assert!(
            has_define(&osek_cfg, "OSEKNM_CHANNEL_CAPACITY", "1u"),
            "{osek_cfg}"
        );
        assert!(
            has_define(&osek_cfg, "OSEKNM_DEV_ERROR_DETECT", "STD_ON"),
            "{osek_cfg}"
        );

        let nm_pbcfg = text("/Nm_PBcfg.c");
        assert!(nm_pbcfg.contains("NM_BUSNM_GENERICNM"), "{nm_pbcfg}");
        assert!(!nm_pbcfg.contains("NM_BUSNM_CANNM"), "{nm_pbcfg}");

        let lsdur_pbcfg = text("LSduR_PBcfg.c");
        assert!(lsdur_pbcfg.contains("LSDUR_UP_OSEKNM"), "{lsdur_pbcfg}");
        assert!(
            lsdur_pbcfg.contains("&OsekNm_RxIndication"),
            "{lsdur_pbcfg}"
        );
        assert!(
            lsdur_pbcfg.contains("&OsekNm_TxConfirmation"),
            "{lsdur_pbcfg}"
        );

        let canif_pbcfg = text("CanIf_PBcfg.c");
        let expected_filter = if spec.use_mask {
            "CANIF_RX_MASK"
        } else {
            "CANIF_RX_RANGE"
        };
        assert!(canif_pbcfg.contains(expected_filter), "{canif_pbcfg}");
        let (base, mask, limit) = match (spec.use_mask, spec.extended) {
            (false, false) => ("0x400u", "0x0u", "0x4FFu"),
            (true, false) => ("0x400u", "0x7C0u", "0x7C0u"),
            (false, true) => ("0x18FF1000u", "0x0u", "0x18FF10FFu"),
            _ => unreachable!(),
        };
        let osek = super::collapse_c_ws(&text("OsekNm_PBcfg.c"));
        assert!(
            osek.contains(&format!(".base_id = {base}, .id_mask = {mask},")),
            "{osek}"
        );
        assert!(
            super::collapse_c_ws(&canif_pbcfg)
                .contains(&format!(".kind = {expected_filter}, .limit = {limit}")),
            "{canif_pbcfg}"
        );
        assert!(canif_pbcfg.contains("OsekNm_BusOff("), "{canif_pbcfg}");
        assert!(
            canif_pbcfg.contains("CanSM_ControllerBusOff("),
            "{canif_pbcfg}"
        );

        let runtime_cfg = text("Ecu_RuntimeConfig.c");
        assert!(
            runtime_cfg.contains("OsekNm_Init(&OsekNm_Config);"),
            "{runtime_cfg}"
        );
        assert!(runtime_cfg.contains("Nm_Init(NULL_PTR);"), "{runtime_cfg}");
        assert!(runtime_cfg.contains("&comm_nm"), "{runtime_cfg}");
        assert!(!runtime_cfg.contains("CanNm_Init"), "{runtime_cfg}");

        let wake = text("Ecu_HostNetworkPolicy.h");
        let expected_wake = if spec.use_mask {
            "ECU_HOST_NM_WAKE_MASK"
        } else {
            "ECU_HOST_NM_WAKE_RANGE"
        };
        assert!(wake.contains(expected_wake), "{wake}");

        assert!(!files.iter().any(|(name, _)| name.ends_with("CanNm.c")));
        assert!(files.iter().any(|(name, _)| name.ends_with("OsekNm.c")));
        assert!(
            files
                .iter()
                .any(|(name, _)| name.ends_with("SchM_OsekNm.h"))
        );
        let bswmd = text("Host_Implementation.arxml");
        assert!(bswmd.contains("<SHORT-NAME>OsekNm</SHORT-NAME>"), "{bswmd}");
        assert!(
            bswmd.contains("<SHORT-NAME>OSEKNM_STATE</SHORT-NAME>"),
            "{bswmd}"
        );
    }
}

#[test]
fn dual_bus_nm_unites_cannm_and_oseknm_channels_in_one_ecu() {
    let spec = crate::support::nm::OsekNmFixtureSpec::default();
    let sources = crate::support::nm::dual_bus_nm_sources(&spec);
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:#?}"));
    let files = prepared_pipeline_files(&plan);
    let text = |suffix: &str| {
        let (_, bytes) = files
            .iter()
            .find(|(name, _)| name.ends_with(suffix))
            .unwrap_or_else(|| panic!("missing {suffix}"));
        std::str::from_utf8(bytes).unwrap().to_owned()
    };
    let integration: serde_json::Value =
        serde_json::from_str(&text("meta/integration.json")).unwrap();
    let network = &integration["networkManagement"];
    assert_eq!(network["canNm"].as_array().unwrap().len(), 1);
    assert_eq!(network["osekNm"].as_array().unwrap().len(), 1);

    let has_define = |src: &str, name: &str, val: &str| {
        src.lines().any(|line| {
            let parts: Vec<_> = line.split_whitespace().collect();
            parts.len() >= 3 && parts[0] == "#define" && parts[1] == name && parts[2] == val
        })
    };
    let profile = text("Bsw_ProfileConfig.h");
    assert!(
        has_define(&profile, "ECU_CANNM_ENABLED", "STD_ON"),
        "{profile}"
    );
    assert!(
        has_define(&profile, "ECU_OSEKNM_ENABLED", "STD_ON"),
        "{profile}"
    );

    let nm_cfg = text("/Nm_Cfg.h");
    assert!(has_define(&nm_cfg, "NM_CHANNEL_CAPACITY", "2u"), "{nm_cfg}");
    let nm_pbcfg = text("/Nm_PBcfg.c");
    assert!(nm_pbcfg.contains("NM_BUSNM_CANNM"), "{nm_pbcfg}");
    assert!(nm_pbcfg.contains("NM_BUSNM_GENERICNM"), "{nm_pbcfg}");

    let runtime_cfg = text("Ecu_RuntimeConfig.c");
    assert!(
        runtime_cfg.contains("CanNm_Init(&CanNm_Config);"),
        "{runtime_cfg}"
    );
    assert!(
        runtime_cfg.contains("OsekNm_Init(&OsekNm_Config);"),
        "{runtime_cfg}"
    );
    assert!(runtime_cfg.contains("Nm_Init(NULL_PTR);"), "{runtime_cfg}");
    assert!(runtime_cfg.contains("&comm_nm"), "{runtime_cfg}");

    let canif_pbcfg = text("CanIf_PBcfg.c");
    assert!(
        canif_pbcfg.contains("CanIfConf_CanIfCtrlCfg_Controller1"),
        "{canif_pbcfg}"
    );
    assert!(
        canif_pbcfg.contains("OsekNm_BusOff(ComMConf_ComMChannel_Host1)"),
        "{canif_pbcfg}"
    );
}

#[test]
fn oseknm_rejects_invalid_configurations_and_validation_escapes() {
    let base =
        crate::support::nm::osek_nm_sources(&crate::support::nm::OsekNmFixtureSpec::default());

    // 1. Partial Networking on OsekNm channel is rejected.
    let mut pn = base.clone();
    parameter(&mut pn, "Channel0", "NmPncBitVectorLength", "1");
    rejected_at(
        &pn,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/Nm/Channel0",
    );

    // 2. CAN FD on OsekNm Rx PDU is rejected (both explicit FD and dual-FD STANDARD_CAN).
    for bad_type in ["STANDARD_FD_CAN", "STANDARD_CAN"] {
        let mut fd = base.clone();
        parameter(&mut fd, "RxOsekNm0", "CanIfRxPduCanIdType", bad_type);
        rejected_at(
            &fd,
            "NM_CONFIGURATION",
            "ecuc.arxml",
            "/Configuration/CanIf/Config/RxOsekNm0",
        );
    }

    // 3. Misaligned base_id with mask (0x401 with mask 0x700) and non-contiguous mask (0x705).
    let mask_base = crate::support::nm::osek_nm_sources(&crate::support::nm::OsekNmFixtureSpec {
        node_id: 1,
        base_id: 0x400,
        max_offset: 0xFF,
        use_mask: true,
        ..Default::default()
    });
    let mut misaligned = mask_base.clone();
    parameter(&mut misaligned, "OsekChannel0", "OsekNmBaseId", "1025");
    parameter(&mut misaligned, "RxOsekNm0", "CanIfRxPduCanId", "1025");
    parameter(
        &mut misaligned,
        "OsekNmRange0",
        "CanIfHrhRangeBaseId",
        "1025",
    );
    parameter(&mut misaligned, "TxOsekNm0", "CanIfTxPduCanId", "1026");
    rejected_at(
        &misaligned,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/OsekNm/Global/OsekChannel0",
    );

    let mut non_contiguous = mask_base.clone();
    parameter(
        &mut non_contiguous,
        "RxOsekNm0",
        "CanIfRxPduCanIdMask",
        "1797",
    );
    parameter(
        &mut non_contiguous,
        "OsekNmRange0",
        "CanIfHrhRangeMask",
        "1797",
    );
    rejected_at(
        &non_contiguous,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/OsekNm/Global/OsekChannel0",
    );

    // 4. Dangling OsekNm PDU reference is never silently dropped.
    let mut dangling = base.clone();
    xml_edit(
        &mut dangling,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "Rx")
                && node
                    .ancestors()
                    .any(|parent| named(parent, "ECUC-MODULE-CONFIGURATION-VALUES", "OsekNm"))
        },
        |xml| {
            xml.replace(
                "/Configuration/EcuC/Config/Pdus/RxOsekNm0Pdu",
                "/Configuration/EcuC/Config/Pdus/MissingPdu",
            )
        },
    );
    rejected_with(
        &dangling,
        ("REFERENCE_UNRESOLVED", "REFERENCE_UNRESOLVED"),
        "ecuc.arxml",
        "/Configuration/OsekNm/Global/OsekChannel0/Rx",
    );

    // 5. Invalid IMPLEMENTATION-CONFIG-VARIANT on /AUTOSAR_Autra/EcucDefs/OsekNm is rejected.
    let mut bad_variant = base.clone();
    xml_edit(
        &mut bad_variant,
        "ecuc.arxml",
        |node| named(node, "ECUC-MODULE-CONFIGURATION-VALUES", "OsekNm"),
        |xml| xml.replace("VARIANT-PRE-COMPILE", "VARIANT-POST-BUILD"),
    );
    rejected_at(
        &bad_variant,
        "TARGET_PARAMETER_UNSUPPORTED",
        "ecuc.arxml",
        "/Configuration/OsekNm",
    );

    // 6. Lookalike vendor module path (/FakeVendor/EcucDefs/OsekNm) is rejected.
    let mut lookalike = base.clone();
    xml_edit(
        &mut lookalike,
        "ecuc.arxml",
        |node| named(node, "ECUC-MODULE-CONFIGURATION-VALUES", "OsekNm"),
        |xml| {
            xml.replace(
                "/AUTOSAR_Autra/EcucDefs/OsekNm",
                "/FakeVendor/EcucDefs/OsekNm",
            )
        },
    );
    rejected_at(
        &lookalike,
        "MODULE_UNSUPPORTED",
        "ecuc.arxml",
        "/Configuration/OsekNm",
    );

    // Also test a stray lookalike vendor OsekNm module added to a CanNm-only ECU.
    let mut stray_lookalike = crate::support::nm::sources(1, 1, false, false);
    xml_edit(
        &mut stray_lookalike,
        "ecuc.arxml",
        |node| named(node, "ECUC-MODULE-CONFIGURATION-VALUES", "CanNm"),
        |xml| {
            format!(
                "{xml}<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>FakeOsek</SHORT-NAME>\
                 <DEFINITION-REF DEST=\"ECUC-MODULE-DEF\">/FakeVendor/EcucDefs/OsekNm</DEFINITION-REF>\
                 <CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>Global</SHORT-NAME>\
                 <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/FakeVendor/EcucDefs/OsekNm/OsekNmGlobalConfig</DEFINITION-REF>\
                 </ECUC-CONTAINER-VALUE></CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>"
            )
        },
    );
    rejected_at(
        &stray_lookalike,
        "MODULE_UNSUPPORTED",
        "ecuc.arxml",
        "/Configuration/FakeOsek",
    );

    // 7. HRH overlap: exact Com Rx PDU colliding with OsekNm Rx range [0x400, 0x4FF].
    let mut overlap = base.clone();
    parameter(&mut overlap, "RxValue", "CanIfRxPduCanId", "1040");
    xml_edit(
        &mut overlap,
        "extract.arxml",
        |node| named(node, "CAN-FRAME-TRIGGERING", "RxValueTrigger"),
        |xml| {
            let start = xml.find("<IDENTIFIER>").unwrap();
            let end = xml.find("</IDENTIFIER>").unwrap() + "</IDENTIFIER>".len();
            format!(
                "{}<IDENTIFIER>1040</IDENTIFIER>{}",
                &xml[..start],
                &xml[end..]
            )
        },
    );
    rejected_at(
        &overlap,
        "CANIF_RX_FILTER_CONFLICT",
        "ecuc.arxml",
        "/Configuration/CanIf/Config/RxValue",
    );

    // 8. Timing invariants: T_Typ >= T_Max and ShutdownTime != WaitBusSleepTime.
    let mut bad_time = base.clone();
    parameter(&mut bad_time, "OsekChannel0", "OsekNmMaxTime", "0.005");
    rejected_at(
        &bad_time,
        "NM_TIMEBASE",
        "ecuc.arxml",
        "/Configuration/OsekNm/Global/OsekChannel0",
    );

    let mut bad_shutdown = base.clone();
    parameter(
        &mut bad_shutdown,
        "Osek",
        "NmGenericBusNmShutdownTime",
        "0.020",
    );
    rejected_at(
        &bad_shutdown,
        "NM_TIMEBASE",
        "ecuc.arxml",
        "/Configuration/OsekNm/Global/OsekChannel0",
    );

    // 9. OsekNmComControlEnabled = true is rejected explicitly (UDS 0x28 is unsupported on OsekNm).
    let mut com_control_enabled = base;
    parameter(
        &mut com_control_enabled,
        "Global",
        "OsekNmComControlEnabled",
        "true",
    );
    rejected_at(
        &com_control_enabled,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/OsekNm/Global",
    );
}

#[test]
fn nm_com_control_is_rejected_without_active_dcm_transport() {
    let scratch = Scratch::new();
    let (sources, catalog) = crate::support::production_can::client_inputs(&scratch.0, false);
    let mut sources = crate::support::nm::attach(sources, 1, 1, false, false);
    for (owner, field, value) in [
        ("RxNm0", "CanIfRxPduId", "3"),
        ("TxNm0", "CanIfTxPduId", "3"),
        ("DiagRequest", "CanIfRxPduId", "4"),
        ("DiagResponse", "CanIfTxPduId", "4"),
    ] {
        parameter(&mut sources, owner, field, value);
    }
    let live = scratch.0.join("live");
    let cache = scratch.0.join("catalog-cache");
    let mut workspace = live_pipeline_workspace(&live, &sources);
    workspace
        .accept_definition_catalog(&scratch.0.join("vendor/catalog.json"), &cache)
        .unwrap();
    let save = workspace.preview_integration_save().unwrap();
    workspace
        .save_integration_previewed(&save.revision)
        .unwrap();
    let plan = workspace
        .saved_integration_plan()
        .unwrap_or_else(|issues| panic!("{issues:#?}"));
    assert!(plan.description().diagnostic_transport.is_none());
    let files = autosar_config_core::prepared::prepare_ecu_project_for_workspace_mode(
        &workspace,
        &plan,
        autosar_config_core::target::BuildTarget::LinuxX64ControlledV1,
        autosar_config_core::arxml::DeliveryMode::ConfigOnly,
        false,
    )
    .unwrap()
    .into_files();
    let (_, api_bytes) = files
        .iter()
        .find(|(path, _)| path.ends_with("/Nm_Api_Cfg.h"))
        .expect("missing Nm_Api_Cfg.h");
    let api = std::str::from_utf8(api_bytes)
        .unwrap()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    assert!(api.contains("NM_COM_CONTROL_ENABLED STD_OFF"));
    assert!(api.contains("ECUC NmGlobalFeatures"));

    for (owner, field) in [
        ("Features", "NmComControlEnabled"),
        ("Global", "CanNmComControlEnabled"),
    ] {
        let mut invalid = sources.clone();
        parameter(&mut invalid, owner, field, "true");
        let issues = autosar_config_core::integration::build_plan_native(&invalid, &catalog)
            .err()
            .unwrap_or_else(|| panic!("{field}=true without active ComControl was accepted"));
        assert!(
            issues.iter().any(|issue| {
                matches!(
                    issue.code.as_str(),
                    "NM_CONFIGURATION" | "DIAGNOSTIC_SERVICE_CONFIGURATION"
                )
            }),
            "{field}: {issues:#?}"
        );
    }
}
