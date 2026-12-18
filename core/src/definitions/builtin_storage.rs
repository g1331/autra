//! AUTOSAR CP R24-11 ECUC vocabulary for NvM, MemIf, Fee, MemAcc, and Fls.

use super::{Author, ROOT, U8, U16, U32, U64};
use crate::message::LocalizedText;
use crate::project_model::ValueKind;

const MEMACC_AREA: &str = "MemAcc/MemAccAddressAreaConfiguration";
const MEMACC_SUB_AREA: &str =
    "MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration";

pub(super) fn populate(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    nvm(a)?;
    mem_if(a)?;
    fee(a)?;
    mem_acc(a)?;
    fls(a)
}

fn nvm(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    let common = "NvM/NvMCommon";
    a.container(common, 1, Some(1))?;
    a.enumeration(
        common,
        "NvMApiConfigClass",
        "NVM_API_CONFIG_CLASS_1 NVM_API_CONFIG_CLASS_2 NVM_API_CONFIG_CLASS_3",
        1,
    )?;
    a.booleans(
        common,
        "NvMBswMMultiBlockJobStatusInformation NvMDevErrorDetect NvMDynamicConfiguration \
         NvMJobPrioritization NvMPollingMode NvMSetRamBlockStatusApi NvMVersionInfoApi",
        1,
    )?;
    a.default(common, "NvMBswMMultiBlockJobStatusInformation", "true");
    a.default(common, "NvMDevErrorDetect", "false");
    a.default(common, "NvMVersionInfoApi", "false");
    a.integers(common, "NvMCompiledConfigId", "0", U16, 1)?;
    a.integers(
        common,
        "NvMCrcNumOfBytes NvMSizeStandardJobQueue",
        "1",
        U16,
        1,
    )?;
    a.integers(common, "NvMCsmRetryCounter", "0", U8, 0)?;
    a.default(common, "NvMCsmRetryCounter", "0");
    a.integers(common, "NvMDatasetSelectionBits", "0", "8", 1)?;
    a.floats(common, "NvMMainFunctionPeriod", None, 1)?;
    a.field(common, "NvMMultiBlockCallback", ValueKind::FunctionName, 0)?;
    a.integers(common, "NvMRepeatMirrorOperations", "0", "7", 1)?;
    a.default(common, "NvMRepeatMirrorOperations", "0");
    a.integers(common, "NvMSizeImmediateJobQueue", "1", U16, 0)?;
    a.reference(
        common,
        "NvMBufferAlignmentValue",
        "Fee/FeeGeneral",
        1,
        Some(1),
    )?;
    a.entry_mut(&format!("{ROOT}{common}/NvMBufferAlignmentValue"))?
        .element_kind = "ECUC-CHOICE-REFERENCE-DEF".into();
    a.reference(
        common,
        "NvMEcucPartitionRef",
        "EcuC/EcucPartitionCollection/EcucPartition",
        1,
        None,
    )?;
    a.reference(
        common,
        "NvMMasterEcucPartitionRef",
        "EcuC/EcucPartitionCollection/EcucPartition",
        0,
        Some(1),
    )?;

    let cipher = "NvM/NvMBlockCiphering";
    a.container(cipher, 0, Some(65535))?;
    a.integers(cipher, "NvMNvBlockNVRAMDataLength", "1", U16, 1)?;
    a.default(cipher, "NvMNvBlockNVRAMDataLength", "16");
    a.reference(
        cipher,
        "NvMCsmDecryptionJobReference",
        "Csm/CsmJobs/CsmJob",
        1,
        Some(1),
    )?;
    a.reference(
        cipher,
        "NvMCsmEncryptionJobReference",
        "Csm/CsmJobs/CsmJob",
        1,
        Some(1),
    )?;

    let nv = "NvM/NvMBlockDescriptor";
    a.container(nv, 1, Some(65536))?;
    a.field(nv, "AutraNvMRomDefaultHex", ValueKind::String, 0)?;
    a.field(nv, "NvMBlockHeaderInclude", ValueKind::String, 0)?;
    a.field(nv, "NvMRamBlockDataAddress", ValueKind::String, 0)?;
    a.field(nv, "NvMRomBlockDataAddress", ValueKind::String, 0)?;
    a.field(
        nv,
        "NvMReadRamBlockFromNvCallback",
        ValueKind::FunctionName,
        0,
    )?;
    a.field(
        nv,
        "NvMWriteRamBlockToNvCallback",
        ValueKind::FunctionName,
        0,
    )?;
    a.integers(nv, "NvMBlockJobPriority", "0", U8, 1)?;
    a.integers(
        nv,
        "NvMMaxNumOfReadRetries NvMMaxNumOfWriteRetries",
        "0",
        "7",
        1,
    )?;
    a.default(nv, "NvMMaxNumOfReadRetries", "0");
    a.integers(nv, "NvMNvramDeviceId", "0", "1", 1)?;
    a.integers(nv, "NvMNvBlockBaseNumber", "1", "65534", 1)?;
    a.integers(
        nv,
        "NvMNvBlockLength NvMWriteVerificationDataSize",
        "1",
        U16,
        1,
    )?;
    a.integers(nv, "NvMNvramBlockIdentifier", "2", U16, 1)?;
    a.integers(nv, "NvMNvBlockNum", "1", U8, 1)?;
    a.integers(nv, "NvMRomBlockNum", "0", "254", 1)?;
    a.booleans(
        nv,
        "NvMBlockUseAutoValidation NvMBlockUseCompression NvMBlockUseCrc \
         NvMBlockUseCRCCompMechanism NvMBlockUsePort NvMBlockUseSetRamBlockStatus \
         NvMBlockUseSyncMechanism NvMBlockWriteProt NvMBswMBlockStatusInformation \
         NvMResistantToChangedSw NvMStaticBlockIDCheck NvMWriteBlockOnce NvMWriteVerification",
        1,
    )?;
    a.booleans(
        nv,
        "NvMCalcRamBlockCrc NvMSelectBlockForFirstInitAll \
         NvMSelectBlockForReadAll NvMSelectBlockForWriteAll",
        0,
    )?;
    for name in [
        "NvMBlockUseAutoValidation",
        "NvMBlockUseCompression",
        "NvMBlockUseCRCCompMechanism",
        "NvMBlockUseSyncMechanism",
        "NvMBswMBlockStatusInformation",
        "NvMSelectBlockForFirstInitAll",
        "NvMStaticBlockIDCheck",
        "NvMWriteVerification",
    ] {
        a.default(nv, name, "false");
    }
    a.enumeration(nv, "NvMBlockCrcType", "NVM_CRC8 NVM_CRC16 NVM_CRC32", 0)?;
    a.enumeration(
        nv,
        "NvMBlockManagementType",
        "NVM_BLOCK_NATIVE NVM_BLOCK_REDUNDANT NVM_BLOCK_DATASET",
        1,
    )?;
    a.reference(nv, "NvMBlockCipheringRef", cipher, 0, Some(1))?;
    a.reference(
        nv,
        "NvMBlockEcucPartitionRef",
        "EcuC/EcucPartitionCollection/EcucPartition",
        1,
        Some(1),
    )?;

    let init_cb = "NvM/NvMBlockDescriptor/NvMInitBlockCallback";
    a.container(init_cb, 0, Some(1))?;
    a.field(
        init_cb,
        "NvMInitBlockCallbackFnc",
        ValueKind::FunctionName,
        0,
    )?;

    let single_cb = "NvM/NvMBlockDescriptor/NvMSingleBlockCallback";
    a.container(single_cb, 0, Some(1))?;
    a.field(
        single_cb,
        "NvMSingleBlockCallbackFnc",
        ValueKind::FunctionName,
        0,
    )?;

    let target = "NvM/NvMBlockDescriptor/NvMTargetBlockReference";
    a.choice(target, 1, Some(1))?;
    let ea_ref = "NvM/NvMBlockDescriptor/NvMTargetBlockReference/NvMEaRef";
    a.container(ea_ref, 0, Some(1))?;
    a.reference(
        ea_ref,
        "NvMNameOfEaBlock",
        "Ea/EaBlockConfiguration",
        1,
        Some(1),
    )?;
    let fee_ref = "NvM/NvMBlockDescriptor/NvMTargetBlockReference/NvMFeeRef";
    a.container(fee_ref, 0, Some(1))?;
    a.reference(
        fee_ref,
        "NvMNameOfFeeBlock",
        "Fee/FeeBlockConfiguration",
        1,
        Some(1),
    )?;

    let dem_refs = "NvM/NvmDemEventParameterRefs";
    a.container(dem_refs, 0, Some(1))?;
    for name in [
        "NVM_E_HARDWARE",
        "NVM_E_INTEGRITY_FAILED",
        "NVM_E_LOSS_OF_REDUNDANCY",
        "NVM_E_REQ_FAILED",
        "NVM_E_VERIFY_FAILED",
        "NVM_E_WRITE_PROTECTED",
        "NVM_E_WRONG_BLOCK_ID",
    ] {
        a.reference(
            dem_refs,
            name,
            "Dem/DemConfigSet/DemEventParameter",
            0,
            Some(1),
        )?;
    }
    Ok(())
}

fn mem_if(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("MemIf", 0, Some(1))?;

    let general = "MemIf/MemIfGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(general, "MemIfDevErrorDetect MemIfVersionInfoApi", 1)?;
    a.default(general, "MemIfDevErrorDetect", "false");
    a.default(general, "MemIfVersionInfoApi", "false");
    a.integers(general, "MemIfNumberOfDevices", "1", "2", 1)
}

fn fee(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("Fee", 0, Some(1))?;

    let general = "Fee/FeeGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "FeeDevErrorDetect FeePollingMode FeeVersionInfoApi",
        1,
    )?;
    a.default(general, "FeeDevErrorDetect", "false");
    a.default(general, "FeeVersionInfoApi", "false");
    a.floats(general, "FeeMainFunctionPeriod", None, 1)?;
    a.integers(
        general,
        "FeeMinimumReadPageSize FeeVirtualPageSize",
        "0",
        U16,
        1,
    )?;
    for name in ["FeeNvmJobEndNotification", "FeeNvmJobErrorNotification"] {
        a.field(general, name, ValueKind::FunctionName, 0)?;
    }
    a.reference(general, "FeeBufferAlignmentValue", MEMACC_AREA, 1, Some(1))?;

    let block = "Fee/FeeBlockConfiguration";
    a.container(block, 1, None)?;
    a.integers(block, "FeeBlockNumber", "1", "65534", 1)?;
    a.integers(block, "FeeBlockSize", "1", U16, 1)?;
    a.booleans(block, "FeeImmediateData", 1)?;
    a.integers(block, "FeeNumberOfWriteCycles", "0", U32, 1)?;
    a.reference(block, "FeeMemAccAddressArea", MEMACC_AREA, 0, Some(1))?;

    let pub_info = "Fee/FeePublishedInformation";
    a.container(pub_info, 1, Some(1))?;
    a.integers(pub_info, "FeeBlockOverhead FeePageOverhead", "0", U16, 1)?;
    for name in ["FeeBlockOverhead", "FeePageOverhead"] {
        a.0.published_information
            .insert(format!("{ROOT}{pub_info}/{name}"));
    }
    Ok(())
}

fn mem_acc(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("MemAcc", 0, Some(1))?;

    let general = "MemAcc/MemAccGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "MemAcc64BitSupport MemAccCompareApi MemAccDevErrorDetect",
        1,
    )?;
    a.default(general, "MemAcc64BitSupport", "false");
    a.default(general, "MemAccCompareApi", "false");
    a.floats_min(general, "MemAccMainFunctionPeriod", "1E-4", None, 1)?;
    a.field(general, "MemAccPublicCddHeaderFile", ValueKind::String, 0)?;
    a.entry_mut(&format!("{ROOT}{general}/MemAccPublicCddHeaderFile"))?
        .upper_multiplicity = None;

    a.container(MEMACC_AREA, 1, Some(65535))?;
    a.integers(
        MEMACC_AREA,
        "MemAccAddressAreaId MemAccAddressAreaPriority",
        "0",
        U16,
        1,
    )?;
    a.default(MEMACC_AREA, "MemAccAddressAreaId", "0");
    a.default(MEMACC_AREA, "MemAccAddressAreaPriority", "0");
    a.integers(MEMACC_AREA, "MemAccBufferAlignmentValue", "0", U8, 1)?;
    a.field(
        MEMACC_AREA,
        "MemAccJobEndNotificationName",
        ValueKind::FunctionName,
        1,
    )?;

    a.container(MEMACC_SUB_AREA, 1, Some(65536))?;
    a.integers(MEMACC_SUB_AREA, "MemAccLogicalStartAddress", "0", U64, 1)?;
    a.default(MEMACC_SUB_AREA, "MemAccLogicalStartAddress", "0");
    a.integers(
        MEMACC_SUB_AREA,
        "MemAccNumberOfEraseRetries MemAccNumberOfWriteRetries",
        "0",
        U8,
        1,
    )?;
    a.default(MEMACC_SUB_AREA, "MemAccNumberOfEraseRetries", "0");
    a.default(MEMACC_SUB_AREA, "MemAccNumberOfWriteRetries", "0");
    a.integers(MEMACC_SUB_AREA, "MemAccNumberOfSectors", "1", U32, 1)?;
    a.default(MEMACC_SUB_AREA, "MemAccNumberOfSectors", "1");
    a.integers(MEMACC_SUB_AREA, "MemAccSectorOffset", "0", U32, 1)?;
    a.default(MEMACC_SUB_AREA, "MemAccSectorOffset", "0");
    a.booleans(
        MEMACC_SUB_AREA,
        "MemAccUseEraseBurst MemAccUseWriteBurst",
        1,
    )?;
    a.default(MEMACC_SUB_AREA, "MemAccUseEraseBurst", "false");
    a.default(MEMACC_SUB_AREA, "MemAccUseWriteBurst", "false");
    a.reference(
        MEMACC_SUB_AREA,
        "MemAccSectorBatchRef",
        "Mem/MemInstance/MemSectorBatch",
        1,
        Some(1),
    )?;

    let sync_group = "MemAcc/MemAccSynchronizationGroupConfiguration";
    a.container(sync_group, 0, Some(1))?;
    a.integers(sync_group, "MemAccMSynchronizationGroupId", "0", U16, 1)?;
    a.default(sync_group, "MemAccMSynchronizationGroupId", "0");
    a.reference(
        sync_group,
        "MemAccMSynchronizationSubAddressAreaRef",
        MEMACC_SUB_AREA,
        1,
        Some(65535),
    )
}

fn fls(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("Fls", 0, None)?;

    let cfg_set = "Fls/FlsConfigSet";
    a.container(cfg_set, 1, Some(1))?;
    a.integers(
        cfg_set,
        "FlsAcErase FlsAcWrite FlsMaxReadFastMode FlsMaxReadNormalMode \
         FlsMaxWriteFastMode FlsMaxWriteNormalMode FlsProtection",
        "0",
        U32,
        1,
    )?;
    a.enumeration(
        cfg_set,
        "FlsDefaultMode",
        "MEMIF_MODE_FAST MEMIF_MODE_SLOW",
        1,
    )?;
    a.default(cfg_set, "FlsDefaultMode", "MEMIF_MODE_SLOW");
    for name in ["FlsJobEndNotification", "FlsJobErrorNotification"] {
        a.field(cfg_set, name, ValueKind::FunctionName, 0)?;
    }

    let ext_drv = "Fls/FlsConfigSet/FlsExternalDriver";
    a.container(ext_drv, 0, Some(1))?;
    a.reference(
        ext_drv,
        "FlsSpiReference",
        "Spi/SpiDriver/SpiSequence",
        1,
        None,
    )?;

    let sector_list = "Fls/FlsConfigSet/FlsSectorList";
    a.container(sector_list, 1, Some(1))?;
    let sector = "Fls/FlsConfigSet/FlsSectorList/FlsSector";
    a.container(sector, 1, None)?;
    a.integers(sector, "FlsNumberOfSectors", "0", U16, 1)?;
    a.integers(
        sector,
        "FlsPageSize FlsSectorSize FlsSectorStartaddress",
        "0",
        U32,
        1,
    )?;

    let general = "Fls/FlsGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "FlsAcLoadOnJobStart FlsBlankCheckApi FlsCancelApi FlsCompareApi \
         FlsDevErrorDetect FlsEraseVerificationEnabled FlsGetJobResultApi \
         FlsGetStatusApi FlsSetModeApi FlsTimeoutSupervisionEnabled \
         FlsUseInterrupts FlsVersionInfoApi FlsWriteVerificationEnabled",
        1,
    )?;
    for name in [
        "FlsAcLoadOnJobStart",
        "FlsBlankCheckApi",
        "FlsDevErrorDetect",
        "FlsEraseVerificationEnabled",
        "FlsTimeoutSupervisionEnabled",
        "FlsUseInterrupts",
        "FlsVersionInfoApi",
        "FlsWriteVerificationEnabled",
    ] {
        a.default(general, name, "false");
    }
    a.integers(general, "FlsBaseAddress FlsTotalSize", "0", U32, 1)?;
    a.integers(general, "FlsDriverIndex", "0", "254", 1)?;
    a.floats(general, "FlsMainFunctionPeriod", None, 1)?;
    a.reference(
        general,
        "FlsEcucPartitionRef",
        "EcuC/EcucPartitionCollection/EcucPartition",
        0,
        Some(1),
    )?;

    let pub_info = "Fls/FlsPublishedInformation";
    a.container(pub_info, 1, Some(1))?;
    a.integers(
        pub_info,
        "FlsAcLocationErase FlsAcLocationWrite FlsAcSizeErase FlsAcSizeWrite \
         FlsErasedValue FlsSpecifiedEraseCycles",
        "0",
        U32,
        1,
    )?;
    a.floats(pub_info, "FlsEraseTime FlsWriteTime", None, 1)?;
    a.field(pub_info, "FlsExpectedHwId", ValueKind::String, 1)?;
    for name in [
        "FlsAcLocationErase",
        "FlsAcLocationWrite",
        "FlsAcSizeErase",
        "FlsAcSizeWrite",
        "FlsErasedValue",
        "FlsEraseTime",
        "FlsExpectedHwId",
        "FlsSpecifiedEraseCycles",
        "FlsWriteTime",
    ] {
        a.0.published_information
            .insert(format!("{ROOT}{pub_info}/{name}"));
    }
    Ok(())
}
