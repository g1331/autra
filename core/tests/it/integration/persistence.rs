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
fn persistence_accepts_dataset_blocks_and_rejects_a_second_device() {
    // Verifies: ECUC_NvM_00062, SWS_NvM_00559, 00006, 00144, 00444, 00445
    let mut dataset = crate::support::persistence::sources();
    parameter(
        &mut dataset,
        "Redundant",
        "NvMBlockManagementType",
        "NVM_BLOCK_DATASET",
    );
    let plan = build(&dataset).unwrap_or_else(|issues| panic!("{issues:?}"));
    let files = prepared_pipeline_files(&plan);
    let pbcfg = files
        .iter()
        .find(|(path, _)| path == "generated/src/NvM_PBcfg.c")
        .map(|(_, bytes)| std::str::from_utf8(bytes).unwrap())
        .unwrap();
    assert!(pbcfg.contains("NVM_BLOCK_DATASET"));
    let rte_core_pos = pbcfg.find("#define RTE_CORE").unwrap();
    let includes_pos = pbcfg.find("[01] INCLUDES").unwrap();
    assert!(rte_core_pos < includes_pos);

    // Rejects: ECUC_NvM_00035 => ECUC_NvM_00035
    let mut second_dev = crate::support::persistence::sources();
    parameter(&mut second_dev, "Redundant", "NvMNvramDeviceId", "1");
    super::single_component::rejected_at(
        &second_dev,
        "NVM_CONFIGURATION",
        "ecuc.arxml",
        "/Configuration/NvM/Redundant",
    );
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
    let header = super::collapse_c_ws(std::str::from_utf8(bytes).unwrap());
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
    assert!(
        super::collapse_c_ws(text("generated/include/MemIf_Cfg.h"))
            .contains("#define MEMIF_NUMBER_OF_DEVICES 1u")
    );
    assert!(text("generated/src/MemIf_PBcfg.c").contains("Fee_EraseImmediateBlock"));
    // Verifies: ECUC_MemAcc_00006, 00027
    assert!(
        super::collapse_c_ws(text("generated/include/MemAcc_Cfg.h"))
            .contains("#define MEMACC_COMPARE_API STD_ON")
    );
    assert!(text("generated/src/MemAcc_PBcfg.c").contains("Fee_MemAccJobEndNotification"));
    let fee_cfg_ws = super::collapse_c_ws(text("generated/include/Fee_Cfg.h"));
    assert!(fee_cfg_ws.contains("#define FEE_POLLING_MODE STD_OFF"));
    assert!(fee_cfg_ws.contains("#define FEE_ADDRESS_AREA_ID 7u"));
    assert!(text("generated/src/Fee_PBcfg.c").contains("TRUE, 10000u"));
    let fls_cfg_ws = super::collapse_c_ws(text("generated/include/Fls_Cfg.h"));
    assert!(fls_cfg_ws.contains("#define FLS_ERASE_VERIFICATION_ENABLED STD_ON"));
    assert!(fls_cfg_ws.contains("#define FLS_WRITE_VERIFICATION_ENABLED STD_ON"));
    assert!(text("generated/include/SchM_MemAcc.h").contains("SchM_Enter_MemAcc_MEMACC_STATE"));
    assert!(text("generated/src/NvM_PBcfg.c").contains("MemAcc_Init(&MemAcc_Config)"));
    assert!(text("generated/src/NvM_PBcfg.c").contains("MemAcc_MainFunction()"));

    for (container, param, val, code) in [
        // Rejects: ECUC_MemIf_00032 => ECUC_MemIf_00032, SWS_MemIf_00045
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
        // Rejects: ECUC_MemAcc_00018 => SWS_MemAcc_00087, ECUC_MemAcc_00018
        (
            "SubArea0",
            "MemAccUseEraseBurst",
            "true",
            "MEMACC_CONFIGURATION",
        ),
        // Rejects: ECUC_MemAcc_00019 => SWS_MemAcc_00102, ECUC_MemAcc_00019
        (
            "SubArea0",
            "MemAccUseWriteBurst",
            "true",
            "MEMACC_CONFIGURATION",
        ),
        // Rejects: ECUC_MemAcc_00024 => ECUC_MemAcc_00024, SWS_MemAcc_00081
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
        // Rejects: ECUC_Fls_00284 => ECUC_Fls_00284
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
        // Rejects: ECUC_Fls_00279 => ECUC_Fls_00279
        ("FlsConfigSet", "FlsProtection", "1", "FLS_CONFIGURATION"),
        // Verifies: SWS_Fls_00205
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

    // Rejects: ECUC_MemAcc_00029 => ECUC_MemAcc_00029, 00030, 00031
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

#[test]
fn nvm_r24_11_consumes_classes_queues_dataset_dem_refs_and_rejects_unsupported_options() {
    // Verifies: ECUC_NvM_00028, 00033, 00036, 00061, 00062, 00072, 00116, 00117, 00119
    // Verifies: ECUC_NvM_00476, 00477, 00478, 00479, 00480, 00481, 00482, 00483, 00484, 00485
    // Verifies: ECUC_NvM_00486, 00487, 00488, 00489, 00490, 00491, 00492, 00493, 00494, 00495
    // Verifies: ECUC_NvM_00497, 00498, 00499, 00500, 00501, 00502, 00503, 00504, 00505, 00506
    // Verifies: ECUC_NvM_00518, 00519, 00520, 00521, 00532, 00533, 00534, 00538, 00539, 00541
    // Verifies: ECUC_NvM_00542, 00543, 00544, 00545, 00546, 00548, 00549, 00550, 00551
    // Verifies: ECUC_NvM_00552, 00553, 00554, 00555, 00556, 00557, 00558, 00559
    // Verifies: ECUC_NvM_00561, 00562, 00563, 00564, 00565, 00566, 00567, 00568, 00569, 00570
    // Verifies: ECUC_NvM_00571, 00572, 00573
    // Verifies: SWS_NvM_00030, 00052, 00560, 00561, 00562
    let mut sources = crate::support::dem::with_callbacks();
    let num = |path: &str, kind: &str, val: &str| {
        format!(
            r#"<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{kind}-PARAM-DEF">/AUTOSAR/EcucDefs/{path}</DEFINITION-REF><VALUE>{val}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>"#
        )
    };
    let txt = |path: &str, kind: &str, val: &str| {
        format!(
            r#"<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{kind}-PARAM-DEF">/AUTOSAR/EcucDefs/{path}</DEFINITION-REF><VALUE>{val}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#
        )
    };
    let rref = |path: &str, target: &str| {
        format!(
            r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/{path}</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{target}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
        )
    };
    let extra_common = [
        txt(
            "NvM/NvMCommon/NvMApiConfigClass",
            "ENUMERATION",
            "NVM_API_CONFIG_CLASS_3",
        ),
        num(
            "NvM/NvMCommon/NvMBswMMultiBlockJobStatusInformation",
            "BOOLEAN",
            "false",
        ),
        num("NvM/NvMCommon/NvMCrcNumOfBytes", "INTEGER", "64"),
        num("NvM/NvMCommon/NvMCsmRetryCounter", "INTEGER", "0"),
        num("NvM/NvMCommon/NvMDevErrorDetect", "BOOLEAN", "true"),
        num("NvM/NvMCommon/NvMDynamicConfiguration", "BOOLEAN", "false"),
        num("NvM/NvMCommon/NvMJobPrioritization", "BOOLEAN", "true"),
        num("NvM/NvMCommon/NvMMainFunctionPeriod", "FLOAT", "0.002"),
        num("NvM/NvMCommon/NvMPollingMode", "BOOLEAN", "true"),
        num("NvM/NvMCommon/NvMRepeatMirrorOperations", "INTEGER", "0"),
        num("NvM/NvMCommon/NvMSetRamBlockStatusApi", "BOOLEAN", "true"),
        num("NvM/NvMCommon/NvMSizeImmediateJobQueue", "INTEGER", "2"),
        num("NvM/NvMCommon/NvMSizeStandardJobQueue", "INTEGER", "6"),
        num("NvM/NvMCommon/NvMVersionInfoApi", "BOOLEAN", "false"),
    ]
    .concat();
    change(
        &mut sources,
        "ecuc.arxml",
        r#"<DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/NvM/NvMCommon/NvMDatasetSelectionBits</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE>"#,
        &format!(
            r#"<DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/NvM/NvMCommon/NvMDatasetSelectionBits</DEFINITION-REF><VALUE>2</VALUE></ECUC-NUMERICAL-PARAM-VALUE>{extra_common}"#
        ),
    );
    // Bind NvmDemEventParameterRefs to Dem's existing CounterMonitor / ShutdownMonitor events.
    let dem_refs = format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>NvmDemEvents</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/NvM/NvmDemEventParameterRefs</DEFINITION-REF><REFERENCE-VALUES>{}{}{}{}</REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#,
        rref(
            "NvM/NvmDemEventParameterRefs/NVM_E_LOSS_OF_REDUNDANCY",
            "/Configuration/Dem/Config/CounterMonitor"
        ),
        rref(
            "NvM/NvmDemEventParameterRefs/NVM_E_INTEGRITY_FAILED",
            "/Configuration/Dem/Config/CounterMonitor"
        ),
        rref(
            "NvM/NvmDemEventParameterRefs/NVM_E_REQ_FAILED",
            "/Configuration/Dem/Config/ShutdownMonitor"
        ),
        rref(
            "NvM/NvmDemEventParameterRefs/NVM_E_WRITE_PROTECTED",
            "/Configuration/Dem/Config/ShutdownMonitor"
        ),
    );
    let marker = r#"<VALUE>5566</VALUE></ECUC-TEXTUAL-PARAM-VALUE></PARAMETER-VALUES></ECUC-CONTAINER-VALUE>"#;
    change(
        &mut sources,
        "ecuc.arxml",
        marker,
        &format!("{marker}{dem_refs}"),
    );

    // Configure retries and dataset on Native16 (convert to Dataset with 2 NV + 1 ROM).
    parameter(&mut sources, "Redundant", "NvMMaxNumOfReadRetries", "2");
    parameter(&mut sources, "Redundant", "NvMMaxNumOfWriteRetries", "2");
    parameter(
        &mut sources,
        "Native16",
        "NvMBlockManagementType",
        "NVM_BLOCK_DATASET",
    );
    parameter(&mut sources, "Native16", "NvMNvBlockNum", "2");

    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let files = prepared_pipeline_files(&plan);
    let text = |path: &str| {
        files
            .iter()
            .find(|(p, _)| p == path)
            .map(|(_, bytes)| std::str::from_utf8(bytes).unwrap())
            .unwrap_or_else(|| panic!("missing {path}"))
    };
    let cfg_h = super::collapse_c_ws(text("generated/include/NvM_Cfg.h"));
    let pbcfg_c = text("generated/src/NvM_PBcfg.c");
    assert!(cfg_h.contains("#define NVM_DEV_ERROR_DETECT STD_ON /**< ECUC_NvM_00495"));
    assert!(cfg_h.contains("#define NVM_VERSION_INFO_API STD_OFF /**< ECUC_NvM_00505"));
    assert!(cfg_h.contains("#define NVM_API_CONFIG_CLASS NVM_API_CONFIG_CLASS_3"));
    assert!(cfg_h.contains("#define NVM_JOB_PRIORITIZATION STD_ON"));
    assert!(cfg_h.contains("#define NVM_SIZE_STANDARD_JOB_QUEUE 6u"));
    assert!(cfg_h.contains("#define NVM_SIZE_IMMEDIATE_JOB_QUEUE 2u"));
    assert!(cfg_h.contains("#define NVM_DEM_EVENT_REPORTING STD_ON"));
    let rte_core_pos = pbcfg_c.find("#define RTE_CORE").unwrap();
    let includes_pos = pbcfg_c.find("[01] INCLUDES").unwrap();
    assert!(rte_core_pos < includes_pos);
    assert!(pbcfg_c.contains("#include \"Dem.h\""));
    assert!(pbcfg_c.contains("Dem_SetEventStatus"));
    assert!(pbcfg_c.contains("NVM_BLOCK_DATASET"));

    // Verify API Config Class 1 and Class 2 also generate cleanly.
    for (cls, expected_macro) in [
        ("NVM_API_CONFIG_CLASS_1", "NVM_API_CONFIG_CLASS_1"),
        ("NVM_API_CONFIG_CLASS_2", "NVM_API_CONFIG_CLASS_2"),
    ] {
        let mut s = sources.clone();
        parameter(&mut s, "Common", "NvMApiConfigClass", cls);
        let p = build(&s).unwrap_or_else(|e| panic!("{cls}: {e:?}"));
        let f = prepared_pipeline_files(&p);
        let h = f
            .iter()
            .find(|(path, _)| path == "generated/include/NvM_Cfg.h")
            .map(|(_, b)| std::str::from_utf8(b).unwrap())
            .unwrap();
        assert!(h.contains(expected_macro), "{cls}: {h}");
    }

    // Explicit executable rejections for every disabled R24-11 ECUC option.
    for (container, param, val) in [
        // Rejects: ECUC_NvM_00505 => SWS_NvM_00452, 00613
        ("Common", "NvMVersionInfoApi", "true"),
        // Rejects: ECUC_NvM_00497 => SWS_NvM_00034, 00073, 00248, 00249, 00304, 00305, 00306, 00307, 00308, 00309, 00310, 00311, 00312, 00313, 00547, 00669, 00671, 00672, 00673, 00674, 00688, 00733, 00812, 00912
        ("Common", "NvMDynamicConfiguration", "true"),
        // Rejects: ECUC_NvM_00550 => SWS_NvM_00745, 00746, 00888, 00889, 00890, 00891, 00892, 00949, 00950
        ("Common", "NvMBswMMultiBlockJobStatusInformation", "true"),
        // Rejects: ECUC_NvM_00572 => SWS_NvM_00976
        ("Common", "NvMCsmRetryCounter", "1"),
        // Rejects: ECUC_NvM_00518 => SWS_NvM_00517, 00838
        ("Common", "NvMRepeatMirrorOperations", "1"),
        // Rejects: ECUC_NvM_00563 => SWS_NvM_00966
        ("Native32", "NvMBlockUseCompression", "true"),
        // Rejects: ECUC_NvM_00519 => SWS_NvM_00128, 00228, 00241, 00362, 00400, 00406, 00511, 00512, 00513, 00514, 00515, 00516, 00539, 00540, 00541, 00542, 00579, 00738, 00820, 00837, 00839, 00840, 00844, 00899, 00901, 00903, 00904, 00906, 00907, 00908, 00909, 00914, 00915, 00930, 00934, 00935, 00967, 00985
        ("Native32", "NvMBlockUseSyncMechanism", "true"),
        // Rejects: ECUC_NvM_00483 => SWS_NvM_00446, 00734, 00735, 00736, 00737, 00843, 00845, 00846, 00847
        ("Native32", "NvMBlockUsePort", "true"),
        // Rejects: ECUC_NvM_00551 => SWS_NvM_00745, 00746
        ("Native32", "NvMBswMBlockStatusInformation", "true"),
        // Rejects: ECUC_NvM_00556 => SWS_NvM_00849, 00850, 00852, 00853, 00854
        ("Native32", "NvMBlockUseCRCCompMechanism", "true"),
        // Rejects: ECUC_NvM_00532 => SWS_NvM_00125, 00126, 00522, 00523, 00524, 00525, 00580, 00582, 00583, 00593, 00866, 00874
        ("Native32", "NvMStaticBlockIDCheck", "true"),
        // Rejects: ECUC_NvM_00534 => SWS_NvM_00527, 00528, 00529, 00530, 00594, 00867, 00875, 00897
        ("Native32", "NvMWriteVerification", "true"),
    ] {
        let mut mutated = sources.clone();
        parameter(&mut mutated, container, param, val);
        let errors = build(&mutated).err().unwrap_or_else(|| {
            panic!("expected rejection for {container}/{param}={val}");
        });
        assert!(
            errors.iter().any(|d| d.code == "NVM_CONFIGURATION"),
            "{container}/{param}={val}: got {errors:?}"
        );
    }

    // Rejects: ECUC_NvM_00119 => SWS_NvM_00121, 00169, 00201, 00257, 00292, 00333, 00364, 00387, 00544, 00571, 00786, 00801, 00857
    let mut ram_crc = sources.clone();
    change(
        &mut ram_crc,
        "ecuc.arxml",
        r#"<DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockWriteProt</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>"#,
        &format!(
            r#"<DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockWriteProt</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>{}"#,
            num(
                "NvM/NvMBlockDescriptor/NvMCalcRamBlockCrc",
                "BOOLEAN",
                "true"
            )
        ),
    );
    assert!(
        build(&ram_crc)
            .err()
            .unwrap()
            .iter()
            .any(|d| d.code == "NVM_CONFIGURATION")
    );

    // Rejects: ECUC_NvM_00568 => SWS_NvM_00976, 00977, 00978, 00979, 00980, 00981, 00982, 00983
    let mut cipher = sources.clone();
    change(
        &mut cipher,
        "ecuc.arxml",
        r#"<SHORT-NAME>NvmDemEvents</SHORT-NAME>"#,
        r#"<SHORT-NAME>Cipher0</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/NvM/NvMBlockCiphering</DEFINITION-REF></ECUC-CONTAINER-VALUE><ECUC-CONTAINER-VALUE><SHORT-NAME>NvmDemEvents</SHORT-NAME>"#,
    );
    assert!(
        build(&cipher)
            .err()
            .unwrap()
            .iter()
            .any(|d| d.code == "NVM_CONFIGURATION")
    );

    // Rejects: ECUC_NvM_00487 => ECUC_NvM_00487, 00488
    let mut ea_ref = sources.clone();
    let target_xml = r#"<SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>Target</SHORT-NAME><DEFINITION-REF DEST="ECUC-CHOICE-CONTAINER-DEF">/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMTargetBlockReference</DEFINITION-REF><SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>EaTarget</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMTargetBlockReference/NvMEaRef</DEFINITION-REF></ECUC-CONTAINER-VALUE></SUB-CONTAINERS></ECUC-CONTAINER-VALUE></SUB-CONTAINERS>"#;
    change(
        &mut ea_ref,
        "ecuc.arxml",
        r#"<VALUE>5566</VALUE></ECUC-TEXTUAL-PARAM-VALUE></PARAMETER-VALUES></ECUC-CONTAINER-VALUE>"#,
        &format!(
            r#"<VALUE>5566</VALUE></ECUC-TEXTUAL-PARAM-VALUE></PARAMETER-VALUES>{target_xml}</ECUC-CONTAINER-VALUE>"#
        ),
    );
    assert!(
        build(&ea_ref)
            .err()
            .unwrap()
            .iter()
            .any(|d| d.code == "NVM_CONFIGURATION")
    );

    // Rejects: ECUC_NvM_00482, 00484 => SWS_NvM_00370
    for (param, val) in [
        ("NvMRamBlockDataAddress", "AppRamBuf"),
        ("NvMRomBlockDataAddress", "AppRomBuf"),
    ] {
        let mut addr = sources.clone();
        change(
            &mut addr,
            "ecuc.arxml",
            r#"<VALUE>5566</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#,
            &format!(
                r#"<VALUE>5566</VALUE></ECUC-TEXTUAL-PARAM-VALUE>{}"#,
                txt(&format!("NvM/NvMBlockDescriptor/{param}"), "STRING", val)
            ),
        );
        assert!(
            build(&addr)
                .err()
                .unwrap()
                .iter()
                .any(|d| d.code == "NVM_CONFIGURATION")
        );
    }

    // Rejects: ECUC_NvM_00520, 00521 => SWS_NvM_00539, 00540
    for param in [
        "NvMWriteRamBlockToNvCallback",
        "NvMReadRamBlockFromNvCallback",
    ] {
        let mut cbk = sources.clone();
        change(
            &mut cbk,
            "ecuc.arxml",
            r#"<VALUE>5566</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#,
            &format!(
                r#"<VALUE>5566</VALUE></ECUC-TEXTUAL-PARAM-VALUE><ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FUNCTION-NAME-DEF">/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/{param}</DEFINITION-REF><VALUE>AppMirrorCbk</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#
            ),
        );
        assert!(
            build(&cbk)
                .err()
                .unwrap()
                .iter()
                .any(|d| d.code == "NVM_CONFIGURATION")
        );
    }

    // Rejects non-VARIANT-PRE-COMPILE on NvM.
    let mut non_pc = sources.clone();
    change(
        &mut non_pc,
        "ecuc.arxml",
        r#"<SHORT-NAME>NvM</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/NvM</DEFINITION-REF><CONTAINERS>"#,
        r#"<SHORT-NAME>NvM</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/NvM</DEFINITION-REF><IMPLEMENTATION-CONFIG-VARIANT>VARIANT-POST-BUILD</IMPLEMENTATION-CONFIG-VARIANT><CONTAINERS>"#,
    );
    assert!(
        build(&non_pc)
            .err()
            .unwrap()
            .iter()
            .any(|d| d.code == "TARGET_PARAMETER_UNSUPPORTED")
    );
}
