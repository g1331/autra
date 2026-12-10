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
fn nm_rejects_global_features_at_their_unsupported_container() {
    let mut sources = crate::support::nm::sources(1, 1, false, false);
    let global = format!(
        "<ECUC-CONTAINER-VALUE><SHORT-NAME>Global</SHORT-NAME>\
         <DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{GLOBAL}</DEFINITION-REF>\
         </ECUC-CONTAINER-VALUE>",
    );
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-MODULE-CONFIGURATION-VALUES", "Nm"),
        |text| text.replacen("</CONTAINERS>", &format!("{global}</CONTAINERS>"), 1),
    );
    assert!(build(&sources).is_ok());

    // Each selection reaches the same unknown-container boundary. Test the requested
    // switch itself in its official location so a newly accepted container is visible.
    for feature in [
        // Rejects: ECUC_Nm_00200, ECUC_Nm_00206 => ECUC_Nm_00200, 00205, 00206, 00221, 00223,
        // 00236, 00237,
        // SWS_Nm_00001–00003, 00020, 00051, 00118, 00121, 00167–00177, 00181–00185,
        // 00194, 00235, 00236, 00245, 00256, 00279, 00281, 00284, 00292, 00293, 91002
        "NmCoordinatorSupportEnabled",
        // Rejects: ECUC_Nm_00208 => ECUC_Nm_00208
        "NmBusSynchronizationEnabled",
        // Rejects: ECUC_Nm_00240 => ECUC_Nm_00240, SWS_Nm_00254, 00255, 00257, 00259, 00261, 00262,
        // 00267, 00271, 00272, 00273, 00280
        "NmCoordinatorSyncSupport",
        // Rejects: ECUC_Nm_00210 => ECUC_Nm_00210, SWS_Nm_00033, 00034, 00134, 00136, 00286, 00287, 00491, 00492
        "NmComControlEnabled",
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
        let parameter = format!(
            "<PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE>\
             <DEFINITION-REF DEST=\"ECUC-BOOLEAN-PARAM-DEF\">{GLOBAL}/NmGlobalFeatures/{feature}</DEFINITION-REF>\
             <VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES>",
        );
        add_to_container(
            &mut unsupported,
            "Global",
            GLOBAL,
            "NmGlobalFeatures",
            "",
            &parameter,
        );
        rejected_with(
            &unsupported,
            ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
            "ecuc.arxml",
            "/Configuration/Nm/Global/NmGlobalFeatures",
        );
    }

    // Rejects: ECUC_Nm_00204 => ECUC_Nm_00204, SWS_Nm_00044
    let mut unsupported = sources;
    let version = format!(
        "<PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE>\
         <DEFINITION-REF DEST=\"ECUC-BOOLEAN-PARAM-DEF\">{GLOBAL}/NmGlobalProperties/NmVersionInfoApi</DEFINITION-REF>\
         <VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES>",
    );
    add_to_container(
        &mut unsupported,
        "Global",
        GLOBAL,
        "NmGlobalProperties",
        "",
        &version,
    );
    rejected_with(
        &unsupported,
        ("REFERENCE_UNRESOLVED", "DEFINITION_UNKNOWN"),
        "ecuc.arxml",
        "/Configuration/Nm/Global/NmGlobalProperties",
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
    let general = "/AUTOSAR/EcucDefs/CanSM/CanSMGeneral";
    let configuration = "/AUTOSAR/EcucDefs/CanSM/CanSMConfiguration";
    for (owner, definition, field, value, code, object) in [
        // Rejects: ECUC_CanSM_00311 => SWS_CanSM_00024, 00374
        // Rejects[CanSM]: ECUC_CanSM_00311 => SWS_BSW_00052, 00064, 00164
        (
            "General",
            general,
            "CanSMVersionInfoApi",
            "BOOLEAN:true",
            "NM_CONFIGURATION",
            "/Configuration/CanSM/General",
        ),
        // Rejects: ECUC_CanSM_00133
        (
            "General",
            general,
            "CanSMDevErrorDetect",
            "BOOLEAN:false",
            "NM_CONFIGURATION",
            "/Configuration/CanSM/General",
        ),
        // Rejects: ECUC_CanSM_00335
        (
            "Config",
            configuration,
            "CanSMModeRequestRepetitionMax",
            "INTEGER:3",
            "CANSM_MODE_RETRY_UNSUPPORTED",
            "/Configuration/CanSM/Config",
        ),
        // Rejects: ECUC_CanSM_00336
        (
            "Config",
            configuration,
            "CanSMModeRequestRepetitionTime",
            "FLOAT:0.005",
            "CANSM_MODE_RETRY_UNSUPPORTED",
            "/Configuration/CanSM/Config",
        ),
    ] {
        let mut unsupported = selected.clone();
        add_to_container(&mut unsupported, owner, definition, field, value, "");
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
