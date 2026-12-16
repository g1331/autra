/** @file CRC library version service. */

/* === Includes =========================================================== */
#include "Crc.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CRC_AR_RELEASE_MAJOR_VERSION) || !defined(CRC_AR_RELEASE_MINOR_VERSION)
#error "Crc.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Crc.c -> Crc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc.c -> Crc_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Functions & Callbacks ======================================= */
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_CODE void Crc_GetVersionInfo(Std_VersionInfoType *Versioninfo)
{
    if (Versioninfo != NULL_PTR) {
        Versioninfo->vendorID = CRC_VENDOR_ID;
        Versioninfo->moduleID = CRC_MODULE_ID;
        Versioninfo->sw_major_version = CRC_SW_MAJOR_VERSION;
        Versioninfo->sw_minor_version = CRC_SW_MINOR_VERSION;
        Versioninfo->sw_patch_version = CRC_SW_PATCH_VERSION;
    }
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
