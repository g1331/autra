use super::*;
use autosar_config_core::target::BuildTarget;

#[test]
fn persistence_emits_three_periodic_groups_and_rejects_bad_rom_layout() {
    let mut sources = crate::support::persistence::sources();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let contract = plan.description().persistence.as_ref().unwrap();
    assert_eq!(contract.blocks.len(), 3);
    assert_eq!(contract.blocks[0].slot_b, Some(3));
    assert_eq!(plan.description().events.len(), 4);
    let scratch = Scratch::new();
    let _ = single_component_project_from(&scratch.0, BuildTarget::LinuxX64ControlledV1, &plan);
    parameter(&mut sources, "Redundant", "AutraNvMRomDefaultHex", "012");
    rejects_in_both(&sources, "NVM_CONFIGURATION");
}

#[test]
fn persistence_rejects_dataset_blocks_and_a_second_device() {
    for (parameter_name, value) in [
        // Rejects: ECUC_NvM_00062 => SWS_NvM_00559, 00006, 00144, 00444, 00445
        ("NvMBlockManagementType", "NVM_BLOCK_DATASET"),
        // Rejects: ECUC_NvM_00035 => ECUC_NvM_00035
        ("NvMNvramDeviceId", "1"),
    ] {
        let mut sources = crate::support::persistence::sources();
        parameter(&mut sources, "Redundant", parameter_name, value);
        super::single_component::rejected_at(
            &sources,
            "NVM_CONFIGURATION",
            "ecuc.arxml",
            "/Configuration/NvM/Redundant",
        );
    }
}

#[test]
fn crc_modes_are_independent_and_hardware_is_rejected_at_the_selected_container() {
    let mut sources = inputs();
    configure_crc(
        &mut sources,
        &[
            ("Crc16ARCMode", "CRC_16_ARC_RUNTIME"),
            ("Crc32P4Mode", "CRC_32P4_TABLE"),
        ],
    );
    let plan = build(&sources).unwrap();
    let files = prepared_pipeline_files(&plan);
    let (_, bytes) = files
        .iter()
        .find(|(path, _)| path == "generated/include/Crc_Cfg.h")
        .unwrap();
    let header = std::str::from_utf8(bytes).unwrap();
    assert!(header.contains("#define CRC_16_ARC_MODE CRC_RUNTIME"));
    for id in ["8", "8H2F", "16", "32", "32P4", "32P76", "64"] {
        assert!(header.contains(&format!("#define CRC_{id}_MODE CRC_TABLE")));
    }
    change(
        &mut sources,
        "ecuc.arxml",
        "CRC_16_ARC_RUNTIME",
        "CRC_16_ARC_HARDWARE",
    );
    let errors = build(&sources).err().unwrap();
    assert!(
        errors.iter().any(|d| d.code == "CRC_CONFIGURATION"
            && d.object.as_deref() == Some("/Configuration/Crc/General")),
        "{errors:?}"
    );
}

fn full_storage_lower_sources() -> Vec<autosar_config_core::integration::InputSource> {
    let mut sources = crate::support::persistence::sources();
    let empty_fee = r#"<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Fee</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Fee</DEFINITION-REF></ECUC-MODULE-CONFIGURATION-VALUES>"#;
    let num = |path: &str, kind: &str, val: &str| {
        format!(
            r#"<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{kind}-PARAM-DEF">/AUTOSAR/EcucDefs/{path}</DEFINITION-REF><VALUE>{val}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>"#
        )
    };
    let txt = |path: &str, kind: &str, val: &str| {
        let dest = if kind == "FUNCTION-NAME" {
            "ECUC-FUNCTION-NAME-DEF".to_owned()
        } else {
            format!("ECUC-{kind}-PARAM-DEF")
        };
        format!(
            r#"<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="{dest}">/AUTOSAR/EcucDefs/{path}</DEFINITION-REF><VALUE>{val}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#
        )
    };
    let rref = |path: &str, target: &str| {
        format!(
            r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/{path}</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{target}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
        )
    };
    let fee_blocks = [
        ("Slot2", "2", "3", "true", "10000"),
        ("Slot3", "3", "3", "false", "10000"),
        ("Slot4", "4", "4", "false", "10000"),
        ("Slot6", "6", "6", "false", "10000"),
    ]
    .into_iter()
    .map(|(name, no, size, imm, cycles)| {
        format!(
            r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Fee/FeeBlockConfiguration</DEFINITION-REF><PARAMETER-VALUES>{}{}{}{}</PARAMETER-VALUES><REFERENCE-VALUES>{}</REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#,
            num("Fee/FeeBlockConfiguration/FeeBlockNumber", "INTEGER", no),
            num("Fee/FeeBlockConfiguration/FeeBlockSize", "INTEGER", size),
            num("Fee/FeeBlockConfiguration/FeeImmediateData", "BOOLEAN", imm),
            num("Fee/FeeBlockConfiguration/FeeNumberOfWriteCycles", "INTEGER", cycles),
            rref("Fee/FeeBlockConfiguration/FeeMemAccAddressArea", "/Configuration/MemAcc/Area0"),
        )
    })
    .collect::<String>();
    let replacement = format!(
        r#"<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>MemIf</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/MemIf</DEFINITION-REF><IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT><CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>MemIfGeneral</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/MemIf/MemIfGeneral</DEFINITION-REF><PARAMETER-VALUES>{}{}{}</PARAMETER-VALUES></ECUC-CONTAINER-VALUE>
</CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>
<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Fee</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Fee</DEFINITION-REF><IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT><CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>FeeGeneral</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Fee/FeeGeneral</DEFINITION-REF><PARAMETER-VALUES>{}{}{}{}{}{}</PARAMETER-VALUES><REFERENCE-VALUES>{}</REFERENCE-VALUES></ECUC-CONTAINER-VALUE>
{fee_blocks}
<ECUC-CONTAINER-VALUE><SHORT-NAME>FeePublishedInformation</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Fee/FeePublishedInformation</DEFINITION-REF><PARAMETER-VALUES>{}{}</PARAMETER-VALUES></ECUC-CONTAINER-VALUE>
</CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>
<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>MemAcc</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/MemAcc</DEFINITION-REF><IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT><CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>MemAccGeneral</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/MemAcc/MemAccGeneral</DEFINITION-REF><PARAMETER-VALUES>{}{}{}{}</PARAMETER-VALUES></ECUC-CONTAINER-VALUE>
<ECUC-CONTAINER-VALUE><SHORT-NAME>Area0</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/MemAcc/MemAccAddressAreaConfiguration</DEFINITION-REF><PARAMETER-VALUES>{}{}{}{}</PARAMETER-VALUES><SUB-CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>SubArea0</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration</DEFINITION-REF><PARAMETER-VALUES>{}{}{}{}{}{}{}</PARAMETER-VALUES></ECUC-CONTAINER-VALUE>
</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>
</CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>
<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Fls</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Fls</DEFINITION-REF><IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT><CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>FlsGeneral</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Fls/FlsGeneral</DEFINITION-REF><PARAMETER-VALUES>{}{}{}{}{}{}{}{}{}{}{}{}{}{}{}{}{}</PARAMETER-VALUES></ECUC-CONTAINER-VALUE>
<ECUC-CONTAINER-VALUE><SHORT-NAME>FlsConfigSet</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Fls/FlsConfigSet</DEFINITION-REF><PARAMETER-VALUES>{}{}{}{}{}{}{}{}</PARAMETER-VALUES><SUB-CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>FlsSectorList</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Fls/FlsConfigSet/FlsSectorList</DEFINITION-REF><SUB-CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>Sector0</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Fls/FlsConfigSet/FlsSectorList/FlsSector</DEFINITION-REF><PARAMETER-VALUES>{}{}{}{}</PARAMETER-VALUES></ECUC-CONTAINER-VALUE>
</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>
</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>
<ECUC-CONTAINER-VALUE><SHORT-NAME>FlsPublishedInformation</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Fls/FlsPublishedInformation</DEFINITION-REF><PARAMETER-VALUES>{}{}{}</PARAMETER-VALUES></ECUC-CONTAINER-VALUE>
</CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>"#,
        // MemIfGeneral
        num("MemIf/MemIfGeneral/MemIfDevErrorDetect", "BOOLEAN", "true"),
        num("MemIf/MemIfGeneral/MemIfVersionInfoApi", "BOOLEAN", "false"),
        num("MemIf/MemIfGeneral/MemIfNumberOfDevices", "INTEGER", "1"),
        // FeeGeneral
        num("Fee/FeeGeneral/FeeDevErrorDetect", "BOOLEAN", "true"),
        num("Fee/FeeGeneral/FeeMainFunctionPeriod", "FLOAT", "0.002"),
        num("Fee/FeeGeneral/FeeMinimumReadPageSize", "INTEGER", "32"),
        num("Fee/FeeGeneral/FeePollingMode", "BOOLEAN", "false"),
        num("Fee/FeeGeneral/FeeVersionInfoApi", "BOOLEAN", "false"),
        num("Fee/FeeGeneral/FeeVirtualPageSize", "INTEGER", "32"),
        rref(
            "Fee/FeeGeneral/FeeBufferAlignmentValue",
            "/Configuration/MemAcc/Area0"
        ),
        // FeePublishedInformation
        num(
            "Fee/FeePublishedInformation/FeeBlockOverhead",
            "INTEGER",
            "64"
        ),
        num(
            "Fee/FeePublishedInformation/FeePageOverhead",
            "INTEGER",
            "0"
        ),
        // MemAccGeneral
        num(
            "MemAcc/MemAccGeneral/MemAcc64BitSupport",
            "BOOLEAN",
            "false"
        ),
        num("MemAcc/MemAccGeneral/MemAccCompareApi", "BOOLEAN", "true"),
        num(
            "MemAcc/MemAccGeneral/MemAccDevErrorDetect",
            "BOOLEAN",
            "true"
        ),
        num(
            "MemAcc/MemAccGeneral/MemAccMainFunctionPeriod",
            "FLOAT",
            "0.002"
        ),
        // MemAcc Area0
        num(
            "MemAcc/MemAccAddressAreaConfiguration/MemAccAddressAreaId",
            "INTEGER",
            "7"
        ),
        num(
            "MemAcc/MemAccAddressAreaConfiguration/MemAccAddressAreaPriority",
            "INTEGER",
            "3"
        ),
        num(
            "MemAcc/MemAccAddressAreaConfiguration/MemAccBufferAlignmentValue",
            "INTEGER",
            "32"
        ),
        txt(
            "MemAcc/MemAccAddressAreaConfiguration/MemAccJobEndNotificationName",
            "FUNCTION-NAME",
            "Fee_MemAccJobEndNotification"
        ),
        // MemAcc SubArea0
        num(
            "MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration/MemAccLogicalStartAddress",
            "INTEGER",
            "0"
        ),
        num(
            "MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration/MemAccNumberOfEraseRetries",
            "INTEGER",
            "1"
        ),
        num(
            "MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration/MemAccNumberOfSectors",
            "INTEGER",
            "16"
        ),
        num(
            "MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration/MemAccNumberOfWriteRetries",
            "INTEGER",
            "2"
        ),
        num(
            "MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration/MemAccSectorOffset",
            "INTEGER",
            "0"
        ),
        num(
            "MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration/MemAccUseEraseBurst",
            "BOOLEAN",
            "false"
        ),
        num(
            "MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration/MemAccUseWriteBurst",
            "BOOLEAN",
            "false"
        ),
        // FlsGeneral
        num("Fls/FlsGeneral/FlsAcLoadOnJobStart", "BOOLEAN", "false"),
        num("Fls/FlsGeneral/FlsBaseAddress", "INTEGER", "0"),
        num("Fls/FlsGeneral/FlsBlankCheckApi", "BOOLEAN", "true"),
        num("Fls/FlsGeneral/FlsCancelApi", "BOOLEAN", "true"),
        num("Fls/FlsGeneral/FlsCompareApi", "BOOLEAN", "true"),
        num("Fls/FlsGeneral/FlsDevErrorDetect", "BOOLEAN", "true"),
        num("Fls/FlsGeneral/FlsDriverIndex", "INTEGER", "0"),
        num(
            "Fls/FlsGeneral/FlsEraseVerificationEnabled",
            "BOOLEAN",
            "true"
        ),
        num("Fls/FlsGeneral/FlsGetJobResultApi", "BOOLEAN", "true"),
        num("Fls/FlsGeneral/FlsGetStatusApi", "BOOLEAN", "true"),
        num("Fls/FlsGeneral/FlsMainFunctionPeriod", "FLOAT", "0.002"),
        num("Fls/FlsGeneral/FlsSetModeApi", "BOOLEAN", "true"),
        num(
            "Fls/FlsGeneral/FlsTimeoutSupervisionEnabled",
            "BOOLEAN",
            "false"
        ),
        num("Fls/FlsGeneral/FlsTotalSize", "INTEGER", "4096"),
        num("Fls/FlsGeneral/FlsUseInterrupts", "BOOLEAN", "false"),
        num("Fls/FlsGeneral/FlsVersionInfoApi", "BOOLEAN", "false"),
        num(
            "Fls/FlsGeneral/FlsWriteVerificationEnabled",
            "BOOLEAN",
            "true"
        ),
        // FlsConfigSet
        num("Fls/FlsConfigSet/FlsAcErase", "INTEGER", "0"),
        num("Fls/FlsConfigSet/FlsAcWrite", "INTEGER", "0"),
        txt(
            "Fls/FlsConfigSet/FlsDefaultMode",
            "ENUMERATION",
            "MEMIF_MODE_FAST"
        ),
        num("Fls/FlsConfigSet/FlsMaxReadFastMode", "INTEGER", "256"),
        num("Fls/FlsConfigSet/FlsMaxReadNormalMode", "INTEGER", "128"),
        num("Fls/FlsConfigSet/FlsMaxWriteFastMode", "INTEGER", "64"),
        num("Fls/FlsConfigSet/FlsMaxWriteNormalMode", "INTEGER", "32"),
        num("Fls/FlsConfigSet/FlsProtection", "INTEGER", "0"),
        // FlsSector
        num(
            "Fls/FlsConfigSet/FlsSectorList/FlsSector/FlsNumberOfSectors",
            "INTEGER",
            "16"
        ),
        num(
            "Fls/FlsConfigSet/FlsSectorList/FlsSector/FlsPageSize",
            "INTEGER",
            "32"
        ),
        num(
            "Fls/FlsConfigSet/FlsSectorList/FlsSector/FlsSectorSize",
            "INTEGER",
            "256"
        ),
        num(
            "Fls/FlsConfigSet/FlsSectorList/FlsSector/FlsSectorStartaddress",
            "INTEGER",
            "0"
        ),
        // FlsPublishedInformation
        num(
            "Fls/FlsPublishedInformation/FlsErasedValue",
            "INTEGER",
            "255"
        ),
        txt(
            "Fls/FlsPublishedInformation/FlsExpectedHwId",
            "STRING",
            "AUTRA_HOST_NOR"
        ),
        num(
            "Fls/FlsPublishedInformation/FlsSpecifiedEraseCycles",
            "INTEGER",
            "10000"
        ),
    );
    change(&mut sources, "ecuc.arxml", empty_fee, &replacement);
    sources
}

#[test]
fn storage_lower_chain_consumes_r24_11_memif_fee_memacc_fls_and_rejects_unsupported_options() {
    // Verifies: ECUC_Fee_00039, 00040, 00043, 00110, 00111, 00112, 00113, 00114, 00115, 00116, 00117, 00118, 00148, 00150, 00151, 00153, 00154, 00155, 00156, 00157
    // Verifies: ECUC_Fls_00001, 00169, 00170, 00172, 00174, 00178, 00198, 00201, 00202, 00270, 00274, 00275, 00276, 00277, 00278, 00279, 00280, 00281, 00282, 00283, 00284, 00285, 00286, 00287, 00288, 00289, 00290, 00291, 00292, 00293, 00294, 00295, 00296, 00297, 00298, 00299, 00300, 00301, 00305, 00306, 00307, 00316, 00317, 00318, 00319, 00320, 00321, 00322, 00323
    let base = full_storage_lower_sources();
    let plan = build(&base).unwrap_or_else(|issues| panic!("{issues:?}"));
    let files = prepared_pipeline_files(&plan);
    let text = |path: &str| {
        files
            .iter()
            .find(|(p, _)| p == path)
            .map(|(_, bytes)| std::str::from_utf8(bytes).unwrap())
            .unwrap_or_else(|| panic!("missing generated file {path}"))
    };
    assert!(text("generated/include/MemIf_Cfg.h").contains("#define MEMIF_NUMBER_OF_DEVICES 1u"));
    assert!(text("generated/src/MemIf_PBcfg.c").contains("Fee_EraseImmediateBlock"));
    assert!(text("generated/include/MemAcc_Cfg.h").contains("#define MEMACC_COMPARE_API STD_ON"));
    assert!(text("generated/src/MemAcc_PBcfg.c").contains("Fee_MemAccJobEndNotification"));
    assert!(text("generated/include/Fee_Cfg.h").contains("#define FEE_POLLING_MODE STD_OFF"));
    assert!(text("generated/include/Fee_Cfg.h").contains("#define FEE_ADDRESS_AREA_ID 7u"));
    assert!(text("generated/src/Fee_PBcfg.c").contains("TRUE, 10000u"));
    assert!(
        text("generated/include/Fls_Cfg.h")
            .contains("#define FLS_ERASE_VERIFICATION_ENABLED STD_ON")
    );
    assert!(
        text("generated/include/Fls_Cfg.h")
            .contains("#define FLS_WRITE_VERIFICATION_ENABLED STD_ON")
    );
    assert!(text("generated/include/SchM_MemAcc.h").contains("SchM_Enter_MemAcc_MEMACC_STATE"));
    assert!(text("generated/src/NvM_PBcfg.c").contains("MemAcc_Init(&MemAcc_Config)"));
    assert!(text("generated/src/NvM_PBcfg.c").contains("MemAcc_MainFunction()"));

    for (container, param, val, code) in [
        // Rejects: ECUC_MemIf_00032 => ECUC_MemIf_00032
        (
            "MemIfGeneral",
            "MemIfVersionInfoApi",
            "true",
            "MEMIF_CONFIGURATION",
        ),
        // Rejects: ECUC_MemIf_00033 => ECUC_MemIf_00033
        (
            "MemIfGeneral",
            "MemIfNumberOfDevices",
            "2",
            "MEMIF_CONFIGURATION",
        ),
        // Rejects: ECUC_Fee_00115 => SWS_Fee_00093, 00147
        (
            "FeeGeneral",
            "FeeVersionInfoApi",
            "true",
            "FEE_CONFIGURATION",
        ),
        // Rejects: ECUC_Fee_00116 => ECUC_Fee_00116
        (
            "FeeGeneral",
            "FeeVirtualPageSize",
            "48",
            "FEE_CONFIGURATION",
        ),
        // Rejects: ECUC_MemAcc_00024 => ECUC_MemAcc_00024
        (
            "MemAccGeneral",
            "MemAcc64BitSupport",
            "true",
            "MEMACC_CONFIGURATION",
        ),
        // Rejects: ECUC_Fls_00293 => SWS_Fls_00363
        (
            "FlsGeneral",
            "FlsVersionInfoApi",
            "true",
            "FLS_CONFIGURATION",
        ),
        // Rejects: ECUC_Fls_00292 => SWS_Fls_00110
        (
            "FlsGeneral",
            "FlsUseInterrupts",
            "true",
            "FLS_CONFIGURATION",
        ),
        // Rejects: ECUC_Fls_00284 => SWS_Fls_00211
        (
            "FlsGeneral",
            "FlsAcLoadOnJobStart",
            "true",
            "FLS_CONFIGURATION",
        ),
        // Rejects: ECUC_Fls_00322 => SWS_Fls_00272, 00359, 00360, 00361, 00362
        (
            "FlsGeneral",
            "FlsTimeoutSupervisionEnabled",
            "true",
            "FLS_CONFIGURATION",
        ),
        // Rejects: ECUC_Fls_00279 => SWS_Fls_00205
        ("FlsConfigSet", "FlsProtection", "1", "FLS_CONFIGURATION"),
        // Rejects: ECUC_Fls_00281 => SWS_Fls_00268
        ("Sector0", "FlsPageSize", "48", "FLS_CONFIGURATION"),
    ] {
        let mut mutated = base.clone();
        parameter(&mut mutated, container, param, val);
        let errors = build(&mutated).err().unwrap_or_else(|| {
            panic!("expected rejection for {container}/{param}={val}");
        });
        assert!(
            errors.iter().any(|d| d.code == code),
            "{container}/{param}={val}: expected {code}, got {errors:?}"
        );
    }

    // Rejects: ECUC_Fls_00316 => ECUC_Fls_00316
    let mut ext_drv = base.clone();
    change(
        &mut ext_drv,
        "ecuc.arxml",
        "<SHORT-NAME>FlsSectorList</SHORT-NAME>",
        r#"<SHORT-NAME>ExtDrv</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Fls/FlsConfigSet/FlsExternalDriver</DEFINITION-REF></ECUC-CONTAINER-VALUE><ECUC-CONTAINER-VALUE><SHORT-NAME>FlsSectorList</SHORT-NAME>"#,
    );
    assert!(
        build(&ext_drv)
            .err()
            .unwrap()
            .iter()
            .any(|d| d.code == "FLS_CONFIGURATION")
    );

    // Rejects: ECUC_MemAcc_00029 => ECUC_MemAcc_00029
    let mut sync_grp = base.clone();
    change(
        &mut sync_grp,
        "ecuc.arxml",
        "<SHORT-NAME>Area0</SHORT-NAME>",
        r#"<SHORT-NAME>SyncGroup</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/MemAcc/MemAccSynchronizationGroupConfiguration</DEFINITION-REF></ECUC-CONTAINER-VALUE><ECUC-CONTAINER-VALUE><SHORT-NAME>Area0</SHORT-NAME>"#,
    );
    assert!(
        build(&sync_grp)
            .err()
            .unwrap()
            .iter()
            .any(|d| d.code == "MEMACC_CONFIGURATION")
    );

    // Rejects: ECUC_Fee_00112 => SWS_Fee_00052
    // Rejects: ECUC_Fee_00113 => SWS_Fee_00052
    for (param, val) in [
        ("FeeNvmJobEndNotification", "User_EndCbk"),
        ("FeeNvmJobErrorNotification", "User_ErrCbk"),
    ] {
        let mut cbk = base.clone();
        change(
            &mut cbk,
            "ecuc.arxml",
            r#"<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Fee/FeeGeneral/FeePollingMode</DEFINITION-REF>"#,
            &format!(
                r#"<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FUNCTION-NAME-DEF">/AUTOSAR/EcucDefs/Fee/FeeGeneral/{param}</DEFINITION-REF><VALUE>{val}</VALUE></ECUC-TEXTUAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Fee/FeeGeneral/FeePollingMode</DEFINITION-REF>"#
            ),
        );
        assert!(
            build(&cbk)
                .err()
                .unwrap()
                .iter()
                .any(|d| d.code == "FEE_CONFIGURATION")
        );
    }

    // Rejects non-VARIANT-PRE-COMPILE on Fls.
    let mut post_build = base.clone();
    change(
        &mut post_build,
        "ecuc.arxml",
        r#"<SHORT-NAME>Fls</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Fls</DEFINITION-REF><IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT>"#,
        r#"<SHORT-NAME>Fls</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Fls</DEFINITION-REF><IMPLEMENTATION-CONFIG-VARIANT>VARIANT-POST-BUILD</IMPLEMENTATION-CONFIG-VARIANT>"#,
    );
    assert!(
        build(&post_build)
            .err()
            .unwrap()
            .iter()
            .any(|d| d.code == "TARGET_PARAMETER_UNSUPPORTED")
    );
}
