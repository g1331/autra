/** @file DTC query, clear and setting control for Dcm. */
#ifndef DEM_DCM_H
#define DEM_DCM_H

/* === Includes =========================================================== */
#include "Dem.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DEM_AR_RELEASE_MAJOR_VERSION) || !defined(DEM_AR_RELEASE_MINOR_VERSION)
#error "Dem_Dcm.h -> Dem.h: missing AUTOSAR release"
#elif (DEM_AR_RELEASE_MAJOR_VERSION != 4U) || (DEM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem_Dcm.h -> Dem.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Dem_Dcm.h -> Dem_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem_Dcm.h -> Dem_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Functions & Callbacks ======================================= */
#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"

/**
 * Read the primary DTC status and complete snapshot records atomically.
 * @param[in] ClientId Configured client.
 * @param[in] DTC Three-byte UDS identifier.
 * @param[in] Record Configured record number or 255 for all.
 * @param[out] Data Status followed by complete records when capacity permits.
 * @param[in,out] Length Capacity on entry, required bytes on success.
 * @return E_OK for known selections, DEM_WRONG_DTC for invalid DTC or record,
 *         E_NOT_OK for invalid arguments or client state.
 * Preconditions: Dem initialized.
 * Context: Dcm task.
 * Reentrancy: Reentrant.
 * Ownership: Caller retains both buffers.
 */
DEM_CODE Std_ReturnType
Dem_ReadSnapshot(uint8 ClientId, uint32 DTC, uint8 Record, uint8 *Data, uint32 *Length);

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"

#endif
