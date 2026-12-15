/** @file DTC query, clear and setting control for Dcm. */
#ifndef DEM_DCM_H
#define DEM_DCM_H

/* === Includes =========================================================== */
#include "Dem_Types.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DEM_AR_RELEASE_MAJOR_VERSION) || !defined(DEM_AR_RELEASE_MINOR_VERSION)
#error "Dem_Dcm.h -> Dem_Types.h: missing AUTOSAR release"
#elif (DEM_AR_RELEASE_MAJOR_VERSION != 4U) || (DEM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem_Dcm.h -> Dem_Types.h: incompatible AUTOSAR release"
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

/** * Take a status snapshot for a client to enumerate.
 * @param[in] ClientId Configured Dem client handle.
 * @param[in] DTCStatusMask Requested UDS status bits, zero to include every configured DTC.
 * @param[in] DTCFormat DEM_DTC_FORMAT_UDS.
 * @param[in] DTCOrigin DEM_DTC_ORIGIN_PRIMARY_MEMORY.
 * @param[in] FilterWithSeverity FALSE for the status-only profile.
 * @param[in] DTCSeverityMask Ignored when severity filtering is disabled.
 * @param[in] FilterForFaultDetectionCounter FALSE for the status-only profile.
 * @return E_OK on success, E_NOT_OK for invalid or unsupported criteria.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType Dem_SetDTCFilter(
    uint8 ClientId,
    uint8 DTCStatusMask,
    Dem_DTCFormatType DTCFormat,
    Dem_DTCOriginType DTCOrigin,
    boolean FilterWithSeverity,
    Dem_DTCSeverityType DTCSeverityMask,
    boolean FilterForFaultDetectionCounter);

/** * Count DTCs in the current filter snapshot.
 * @param[in] ClientId Configured Dem client handle.
 * @param[out] NumberOfFilteredDTC Non-null destination for the count.
 * @return E_OK on success, E_NOT_OK for invalid use or a missing filter.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType Dem_GetNumberOfFilteredDTC(uint8 ClientId, uint16 *NumberOfFilteredDTC);

/** * Advance enumeration of a filter snapshot.
 * @param[in] ClientId Configured Dem client handle.
 * @param[out] DTC Non-null destination for the UDS DTC.
 * @param[out] DTCStatus Non-null destination for its status.
 * @return E_OK on success, DEM_NO_SUCH_ELEMENT at exhaustion, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType Dem_GetNextFilteredDTC(uint8 ClientId, uint32 *DTC, uint8 *DTCStatus);

/** * Read the supported UDS status bits for primary memory.
 * @param[in] ClientId Configured Dem client handle.
 * @param[out] DTCStatusMask Non-null destination for supported status bits.
 * @param[in] DTCOrigin DEM_DTC_ORIGIN_PRIMARY_MEMORY.
 * @return E_OK on success, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType Dem_GetDTCStatusAvailabilityMask(
    uint8 ClientId,
    Dem_UdsStatusByteType *DTCStatusMask,
    Dem_DTCOriginType DTCOrigin);

/** * Select a configured UDS DTC or the all-DTC group.
 * @param[in] ClientId Configured Dem client handle.
 * @param[in] DTC UDS DTC or DEM_DTC_GROUP_ALL_DTCS.
 * @param[in] DTCFormat DEM_DTC_FORMAT_UDS.
 * @param[in] DTCOrigin DEM_DTC_ORIGIN_PRIMARY_MEMORY.
 * @return E_OK on selection, DEM_BUSY during clear, or an error for invalid use.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType
Dem_SelectDTC(uint8 ClientId, uint32 DTC, Dem_DTCFormatType DTCFormat, Dem_DTCOriginType DTCOrigin);

/** * Clear the selected DTC or group and await nonvolatile completion.
 * @param[in] ClientId Configured Dem client handle.
 * @return DEM_PENDING while storing, E_OK on success, or an error result.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType Dem_ClearDTC(uint8 ClientId);

/** * Stop processing further diagnostic monitor reports.
 * @param[in] ClientId Configured Dem client handle.
 * @return E_OK on success, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType Dem_DisableDTCSetting(uint8 ClientId);

/** * Resume processing diagnostic monitor reports.
 * @param[in] ClientId Configured Dem client handle.
 * @return E_OK on success, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType Dem_EnableDTCSetting(uint8 ClientId);

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"

#endif
