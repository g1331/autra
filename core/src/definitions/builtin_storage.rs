//! AUTOSAR CP R24-11 ECUC vocabulary for MemIf, Fee, MemAcc, and Fls.

use super::{Author, ROOT, U8, U16, U32, U64};
use crate::message::LocalizedText;
use crate::project_model::ValueKind;

const MEMACC_AREA: &str = "MemAcc/MemAccAddressAreaConfiguration";
const MEMACC_SUB_AREA: &str =
    "MemAcc/MemAccAddressAreaConfiguration/MemAccSubAddressAreaConfiguration";

pub(super) fn populate(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    mem_if(a)?;
    fee(a)?;
    mem_acc(a)?;
    fls(a)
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
