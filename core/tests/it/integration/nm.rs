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
        // Rejects: ECUC_Nm_00235 => ECUC_Nm_00234, 00235, SWS_Nm_00250–00252, 00285, 00291
        "NmCarWakeUpRxEnabled",
        // Rejects: ECUC_Nm_00246 => ECUC_Nm_00246, 00248, SWS_Nm_00230, 00501–00505, 91003
        "NmDynamicPncToChannelMappingSupport",
        // Rejects: ECUC_Nm_00253 => ECUC_Nm_00250–00259, SWS_Nm_CONSTR_00001,
        // SWS_Nm_00302, 00308, 00312, 00313, 00317–00331, 00533–00537, 91006–91008
        "NmPartialNetworkSupportEnabled",
        // Rejects: ECUC_Nm_00249 => ECUC_Nm_00249, 00260, SWS_Nm_00305, 00521, 00523–00525,
        // 00527, 00529, 00530, 00532, 00508, 91005, 91009–91011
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
    // Rejects: ECUC_Nm_00225 => ECUC_Nm_00225, 00219, 00239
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
             </ECUC-CONTAINER-VALUE>",
            )
        },
    );
    rejected_with(
        &sources,
        ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
        "ecuc.arxml",
        "/Configuration/Nm/Channel0/Bus/Generic",
    );
}

#[test]
fn cansm_rejects_unsupported_options_at_the_network_configuration() {
    let selected = crate::support::nm::sources(1, 1, false, false);
    assert!(build(&selected).is_ok());
    for (owner, field, value, code, object) in [
        // Rejects: ECUC_CanSM_00311 => SWS_CanSM_00024, 00374
        // Rejects[CanSM]: ECUC_CanSM_00311 => SWS_BSW_00052, 00064, 00164
        (
            "General",
            "CanSMVersionInfoApi",
            "true",
            "NM_CONFIGURATION",
            "/Configuration/CanSM/General",
        ),
        // Rejects: ECUC_CanSM_00133
        (
            "General",
            "CanSMDevErrorDetect",
            "false",
            "NM_CONFIGURATION",
            "/Configuration/CanSM/General",
        ),
        // Rejects: ECUC_CanSM_00335
        (
            "Config",
            "CanSMModeRequestRepetitionMax",
            "3",
            "CANSM_MODE_RETRY_UNSUPPORTED",
            "/Configuration/CanSM/Config",
        ),
        // Rejects: ECUC_CanSM_00336
        (
            "Config",
            "CanSMModeRequestRepetitionTime",
            "0.005",
            "CANSM_MODE_RETRY_UNSUPPORTED",
            "/Configuration/CanSM/Config",
        ),
    ] {
        let mut unsupported = selected.clone();
        parameter(&mut unsupported, owner, field, value);
        rejected_at(&unsupported, code, "ecuc.arxml", object);
    }

    // Rejects: ECUC_CanSM_00339 => SWS_CanSM_00497
    let mut unsupported = selected;
    parameter(
        &mut unsupported,
        "Network0",
        "CanSMBorTxConfirmationPolling",
        "true",
    );
    rejected_at(
        &unsupported,
        "NM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/CanSM/Config/Network0",
    );
}

#[test]
fn cannm_rejects_immediate_cycle_and_pn_transmit_timeout_at_the_channel() {
    let selected = crate::support::nm::sources(1, 1, false, false);
    assert!(build(&selected).is_ok());
    let definition = "/AUTOSAR/EcucDefs/CanNm/CanNmGlobalConfig/CanNmChannelConfig";
    for (field, code) in [
        // Rejects: ECUC_CanNm_00057 => ECUC_CanNm_00057
        (
            "CanNmImmediateNmCycleTime",
            "NM_IMMEDIATE_TRANSMISSION_UNSUPPORTED",
        ),
        // Rejects: ECUC_CanNm_00030 => ECUC_CanNm_00030, SWS_CanNm_00064, 00065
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
