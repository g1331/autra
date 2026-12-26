/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dem.h
 *  @module    Dem  (BSW / Diagnostic)
 *  @brief     Diagnostic event reporting and lifecycle.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef DEM_H
#define DEM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Dem_Types.h"
#include "Rte_Dem_Type.h"
#include "Dem_Version.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DEM_AR_RELEASE_MAJOR_VERSION) || !defined(DEM_AR_RELEASE_MINOR_VERSION)
#error "Dem.h -> Dem_Types.h: missing AUTOSAR release"
#elif (DEM_AR_RELEASE_MAJOR_VERSION != 4U) || (DEM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.h -> Dem_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Dem.h -> Dem_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.h -> Dem_MemMap.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Dem.h -> Rte_Dem_Type.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dem.h -> Rte_Dem_Type.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define DEM_START_SEC_CODE
#include "Dem_MemMap.h"

/** Initialize early diagnostic monitor state before dependent modules start.
 * @par Return
 * None.
 * Preconditions: Before reporting or NvM restoration.
 * Context: Serialized ECU startup.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE void Dem_PreInit(void);

/** Restore monitor history from the permanent RAM image after NvM_ReadAll.
 * @param[in] ConfigPtr NULL_PTR selects the generated pre-compile configuration.
 * @par Return
 * None.
 * Preconditions: PreInit or Shutdown completed and NvM restoration finished.
 * Context: Serialized ECU startup.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE void Dem_Init(const Dem_ConfigType *ConfigPtr);

/** Transfer diagnostic history to permanent RAM for the final NvM_WriteAll.
 * @par Return
 * None.
 * Preconditions: ECU task stopped and the outstanding NvM write drained.
 * Context: Serialized graceful shutdown.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE void Dem_Shutdown(void);

/** Report a qualified or provisional monitor result.
 * @param[in] EventId Configured monitor handle.
 * @param[in] EventStatus One of DEM_EVENT_STATUS_PASSED, FAILED, PREPASSED or PREFAILED.
 * @return E_OK on accepted report, E_NOT_OK for invalid or inhibited reports.
 * Preconditions: Valid monitor and status. Early reports require PreInit.
 * Context: BSW or SW-C monitor.
 * Reentrancy: Reentrant. State changes serialize through DEM_STATE.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_SetEventStatus(Dem_EventIdType EventId, Dem_EventStatusType EventStatus);

/** Read the current diagnostic monitor status.
 * @param[in] EventId Configured monitor handle.
 * @param[out] UdsStatusByte Non-null destination for the status byte.
 * @return E_OK on success, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and valid status output.
 * Context: BSW or SW-C monitor.
 * Reentrancy: Reentrant. Status is read under DEM_STATE.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetEventUdsStatus(Dem_EventIdType EventId, Dem_UdsStatusByteType *UdsStatusByte);

/** Start or end a configured operation cycle explicitly.
 * @param[in] OperationCycleId Configured cycle handle.
 * @param[in] CycleState DEM_CYCLE_STATE_START or DEM_CYCLE_STATE_END.
 * @return E_OK if accepted, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and valid cycle.
 * Context: ECU task.
 * Reentrancy: Reentrant. Cycle changes serialize through DEM_STATE.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_SetOperationCycleState(uint8 OperationCycleId, Dem_OperationCycleStateType CycleState);

/** Complete the previous operation cycle and begin a new one.
 * @param[in] OperationCycleId Configured cycle handle.
 * @return E_OK if accepted, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and valid cycle.
 * Context: ECU task.
 * Reentrancy: Reentrant. Cycle changes serialize through DEM_STATE.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_RestartOperationCycle(uint8 OperationCycleId);

/** Set an application-owned reporting condition.
 * @param[in] EnableConditionId Configured condition handle.
 * @param[in] ConditionFulfilled TRUE to permit reports when the other conditions are fulfilled.
 * @return E_OK if accepted, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and valid condition.
 * Context: ECU task.
 * Reentrancy: Reentrant. Condition changes serialize through DEM_STATE.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_SetEnableCondition(uint8 EnableConditionId, boolean ConditionFulfilled);

/** Select a configured UDS DTC or the all-DTC group.
 * @param[in] ClientId Configured Dem client handle.
 * @param[in] DTC UDS DTC or DEM_DTC_GROUP_ALL_DTCS.
 * @param[in] DTCFormat DEM_DTC_FORMAT_UDS.
 * @param[in] DTCOrigin Origin checked by selection-dependent services.
 * @return E_OK on admission, DEM_BUSY during clear, or an error for invalid use.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType
Dem_SelectDTC(uint8 ClientId, uint32 DTC, Dem_DTCFormatType DTCFormat, Dem_DTCOriginType DTCOrigin);

/** Clear the selected DTC or group and await nonvolatile completion.
 * @param[in] ClientId Configured Dem client handle.
 * @return DEM_PENDING while storing, E_OK on success, or an error result.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_ClearDTC(uint8 ClientId);

/** Check the last selection.
 * @param[in] ClientId Configured client handle.
 * @return E_OK for a valid selection, DEM_BUSY or a selection error otherwise.
 * Preconditions: Dem initialized.
 * Context: ECU task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetDTCSelectionResult(uint8 ClientId);

/** Check whether the selection can be cleared.
 * @param[in] ClientId Configured client handle.
 * @return E_OK for a valid selection, DEM_BUSY or a selection error otherwise.
 * Preconditions: Dem initialized.
 * Context: ECU task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetDTCSelectionResultForClearDTC(uint8 ClientId);

/** Read synchronous monitor bits.
 * @param[in] EventID Configured event handle.
 * @param[out] MonitorStatus Current monitor bits.
 * @return E_OK on success, E_NOT_OK if invalid or not permitted.
 * Preconditions: Dem initialized.
 * Context: ECU task.
 * Reentrancy: Reentrant for different events.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetMonitorStatus(Dem_EventIdType EventID, Dem_MonitorStatusType *MonitorStatus);

/** Read qualification and debounce flags.
 * @param[in] EventId Configured event handle.
 * @param[out] DebouncingState Current debouncing flags.
 * @return E_OK on success, E_NOT_OK if invalid or not permitted.
 * Preconditions: Dem initialized.
 * Context: ECU task.
 * Reentrancy: Reentrant for different events.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetDebouncingOfEvent(Dem_EventIdType EventId, Dem_DebouncingStateType *DebouncingState);

/** Read the scaled fault detection counter.
 * @param[in] EventId Configured event handle.
 * @param[out] FaultDetectionCounter Counter in the range -128 to 127.
 * @return E_OK, DEM_E_NO_FDC_AVAILABLE for internal monitors or E_NOT_OK on error.
 * Preconditions: Dem initialized.
 * Context: ECU task.
 * Reentrancy: Reentrant for different events.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetFaultDetectionCounter(Dem_EventIdType EventId, sint8 *FaultDetectionCounter);

/** Resolve the DTC assigned to an event.
 * @param[in] EventId Configured event handle.
 * @param[in] DTCFormat Requested representation.
 * @param[out] DTCOfEvent DTC on success.
 * @return E_OK, DEM_E_NO_DTC_AVAILABLE if absent or E_NOT_OK on error.
 * Preconditions: Dem initialized.
 * Context: ECU task.
 * Reentrancy: Reentrant for different events.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetDTCOfEvent(Dem_EventIdType EventId, Dem_DTCFormatType DTCFormat, uint32 *DTCOfEvent);

/** Freeze or reset the debounce counter.
 * @param[in] EventId Configured event handle.
 * @param[in] DebounceResetStatus Requested action.
 * @return E_OK on success, E_NOT_OK if invalid or not permitted.
 * Preconditions: PreInit completed.
 * Context: ECU task.
 * Reentrancy: Reentrant for different events.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType
Dem_ResetEventDebounceStatus(Dem_EventIdType EventId, Dem_DebounceResetStatusType DebounceResetStatus);

/** Queue a UDS failure reset before the first test of the cycle.
 * @param[in] EventId Configured event handle.
 * @return E_OK on success, E_NOT_OK if invalid or not permitted.
 * Preconditions: PreInit completed.
 * Context: ECU task.
 * Reentrancy: Reentrant for different events.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_ResetEventStatus(Dem_EventIdType EventId);

/** Reset monitor failure before the first test of the cycle (draft).
 * @param[in] EventId Configured event handle.
 * @return E_OK on success, E_NOT_OK if invalid or not permitted.
 * Preconditions: Dem initialized.
 * Context: ECU task.
 * Reentrancy: Reentrant for different events.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_ResetMonitorStatus(Dem_EventIdType EventId);

/** Take a status snapshot for a client to enumerate.
 * @param[in] ClientId Configured Dem client handle.
 * @param[in] DTCStatusMask Requested UDS status bits, zero to include every configured DTC.
 * @param[in] DTCFormat DEM_DTC_FORMAT_UDS.
 * @param[in] DTCOrigin DEM_DTC_ORIGIN_PRIMARY_MEMORY.
 * @param[in] FilterWithSeverity FALSE for the status-only profile.
 * @param[in] DTCSeverityMask Ignored when severity filtering is disabled.
 * @param[in] FilterForFaultDetectionCounter TRUE restricts results to FDC 1 through 126.
 * @return E_OK on success, E_NOT_OK for invalid or unsupported criteria.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_SetDTCFilter(
    uint8               ClientId,
    uint8               DTCStatusMask,
    Dem_DTCFormatType   DTCFormat,
    Dem_DTCOriginType   DTCOrigin,
    boolean             FilterWithSeverity,
    Dem_DTCSeverityType DTCSeverityMask,
    boolean             FilterForFaultDetectionCounter);

/** Count DTCs in the current filter snapshot.
 * @param[in] ClientId Configured Dem client handle.
 * @param[out] NumberOfFilteredDTC Non-null destination for the count.
 * @return E_OK on success, E_NOT_OK for invalid use or a missing filter.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetNumberOfFilteredDTC(uint8 ClientId, uint16 *NumberOfFilteredDTC);

/** Advance enumeration of a filter snapshot.
 * @param[in] ClientId Configured Dem client handle.
 * @param[out] DTC Non-null destination for the UDS DTC.
 * @param[out] DTCStatus Non-null destination for its status.
 * @return E_OK on success, DEM_NO_SUCH_ELEMENT at exhaustion, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetNextFilteredDTC(uint8 ClientId, uint32 *DTC, uint8 *DTCStatus);

/** Advance enumeration of an FDC filter snapshot.
 * @param[in] ClientId Configured Dem client handle.
 * @param[out] DTC Non-null destination for the UDS DTC.
 * @param[out] DTCFaultDetectionCounter Non-null destination for the signed FDC.
 * @return E_OK on success, DEM_NO_SUCH_ELEMENT at exhaustion, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetNextFilteredDTCAndFDC(uint8 ClientId, uint32 *DTC, sint8 *DTCFaultDetectionCounter);

/** Read the supported UDS status bits for primary memory.
 * @param[in] ClientId Configured Dem client handle.
 * @param[out] DTCStatusMask Non-null destination for supported status bits.
 * @param[in] DTCOrigin DEM_DTC_ORIGIN_PRIMARY_MEMORY.
 * @return E_OK on success, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType
Dem_GetDTCStatusAvailabilityMask(uint8 ClientId, Dem_UdsStatusByteType *DTCStatusMask, Dem_DTCOriginType DTCOrigin);

/** Stop processing further diagnostic monitor reports.
 * @param[in] ClientId Configured Dem client handle.
 * @return E_OK on success, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_DisableDTCSetting(uint8 ClientId);

/** Resume processing diagnostic monitor reports.
 * @param[in] ClientId Configured Dem client handle.
 * @return E_OK on success, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and the configured client selected.
 * Context: Dcm on the ECU task.
 * Reentrancy: Non-reentrant for this client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_EnableDTCSetting(uint8 ClientId);

/** Read the status of the selected individual DTC.
 * @param[in] ClientId Configured client handle.
 * @param[out] DTCStatus Masked UDS status on success.
 * @return E_OK for a valid selection, DEM_BUSY or a selection error otherwise.
 * Preconditions: Dem initialized.
 * Context: ECU task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetStatusOfDTC(uint8 ClientId, uint8 *DTCStatus);

/** Count stored primary memory entries.
 * @param[in] ClientId Configured Dem client handle.
 * @param[in] DTCOrigin Primary memory.
 * @param[out] NumberOfEventMemoryEntries Written only on success.
 * @return E_OK on success, E_NOT_OK on invalid state or arguments.
 * Preconditions: Dem initialized.
 * Context: Diagnostic task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: The caller retains the result buffer.
 */
DEM_SEC_CODE Std_ReturnType
Dem_GetNumberOfEventMemoryEntries(uint8 ClientId, Dem_DTCOriginType DTCOrigin, uint8 *NumberOfEventMemoryEntries);

/** Read the overflow indication for the primary memory.
 * @param[in] ClientId Configured Dem client handle.
 * @param[in] DTCOrigin Primary memory.
 * @param[out] OverflowIndication Written only on success.
 * @return E_OK on success, E_NOT_OK on invalid state or arguments.
 * Preconditions: Dem initialized.
 * Context: Diagnostic task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: The caller retains the result buffer.
 */
DEM_SEC_CODE Std_ReturnType
Dem_GetEventMemoryOverflow(uint8 ClientId, Dem_DTCOriginType DTCOrigin, boolean *OverflowIndication);

/** Return the translation format of the configured UDS memory.
 * @param[in] ClientId Configured Dem client handle.
 * @return ISO 14229-1 for the configured client.
 * Preconditions: Dem initialized.
 * Context: Dcm task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Dem_DTCTranslationFormatType Dem_GetTranslationType(uint8 ClientId);

/** Query the available severity bits. No severity is configured for this memory.
 * @param[in] ClientId Configured Dem client handle.
 * @param[out] DTCSeverityMask Zero on success.
 * @return E_OK on success, E_NOT_OK on error.
 * Preconditions: Dem initialized.
 * Context: Dcm task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: The caller owns the destination.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetDTCSeverityAvailabilityMask(uint8 ClientId, Dem_DTCSeverityType *DTCSeverityMask);

/** Snapshot the stored primary memory freeze frame numbers.
 * @param[in] ClientId Configured client handle.
 * @param[in] DTCFormat UDS representation.
 * @return E_OK on success, E_NOT_OK if invalid or not permitted.
 * Preconditions: Dem initialized.
 * Context: ECU task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_SetFreezeFrameRecordFilter(uint8 ClientId, Dem_DTCFormatType DTCFormat);

/** Count the records selected by the freeze frame filter.
 * @param[in] ClientId Configured client handle.
 * @param[out] NumberOfFilteredRecords Total count independent of the cursor.
 * @return E_OK on success, E_NOT_OK if invalid or not permitted.
 * Preconditions: Dem initialized.
 * Context: ECU task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetNumberOfFreezeFrameRecords(uint8 ClientId, uint16 *NumberOfFilteredRecords);

/** Advance the freeze frame filter.
 * @param[in] ClientId Configured client handle.
 * @param[out] DTC Owning DTC.
 * @param[out] RecordNumber Configured relative record number.
 * @return E_OK on success, DEM_NO_SUCH_ELEMENT at exhaustion, E_NOT_OK on error.
 * Preconditions: Dem initialized.
 * Context: ECU task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetNextFilteredRecord(uint8 ClientId, uint32 *DTC, uint8 *RecordNumber);

/** Copy a raw DID payload from a configured freeze frame.
 * @param[in] EventId Configured event handle.
 * @param[in] RecordNumber Configured relative number.
 * @param[in] DataId UDS data identifier.
 * @param[out] DestBuffer Raw bytes without DID or record header.
 * @param[in,out] BufSize Capacity on entry and copied length on success.
 * @return E_OK, DEM_BUFFER_TOO_SMALL, DEM_NO_SUCH_ELEMENT or E_NOT_OK on invalid use.
 * Preconditions: Dem initialized.
 * Context: ECU task.
 * Reentrancy: Reentrant for different events.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetEventFreezeFrameDataEx(
    Dem_EventIdType EventId,
    uint8           RecordNumber,
    uint16          DataId,
    uint8          *DestBuffer,
    uint16         *BufSize);

/** Protect a consistent view of the selected single DTC.
 * @param[in] ClientId Configured client.
 * @return E_OK, DEM_BUSY, a selection error or E_NOT_OK.
 * Preconditions: Dem initialized.
 * Context: Task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_DisableDTCRecordUpdate(uint8 ClientId);

/** Release the protected view.
 * @param[in] ClientId Configured client.
 * @return E_OK on release or E_NOT_OK.
 * Preconditions: Dem initialized.
 * Context: Task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_EnableDTCRecordUpdate(uint8 ClientId);

/** Restart record iteration for the selected DTC.
 * @param[in] ClientId Configured client.
 * @param[in] RecordNumber Record number or 255 for all records.
 * @return E_OK, DEM_BUSY, a selection error or E_NOT_OK.
 * Preconditions: Dem initialized.
 * Context: Task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_SelectFreezeFrameData(uint8 ClientId, uint8 RecordNumber);

/** Measure selected records including their headers.
 * @param[in] ClientId Configured client.
 * @param[out] SizeOfFreezeFrame Total stored bytes on success.
 * @return E_OK, DEM_NO_SUCH_ELEMENT or E_NOT_OK.
 * Preconditions: Dem initialized.
 * Context: Task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetSizeOfFreezeFrameSelection(uint8 ClientId, uint32 *SizeOfFreezeFrame);

/** Read one selected record without consuming a short-buffer attempt.
 * @param[in] ClientId Configured client.
 * @param[out] DestBuffer Record header and DID bytes.
 * @param[in,out] BufSize Capacity on entry and bytes written on success.
 * @return E_OK, DEM_BUFFER_TOO_SMALL, DEM_NO_SUCH_ELEMENT or E_NOT_OK.
 * Preconditions: Dem initialized.
 * Context: Task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetNextFreezeFrameData(uint8 ClientId, uint8 *DestBuffer, uint16 *BufSize);

/** Query primary memory by failure or confirmation order.
 * @param[in] ClientId Configured client.
 * @param[in] DTCRequest First or most recent failure or confirmation.
 * @param[out] DTC Matching UDS code on success.
 * @return E_OK, DEM_NO_SUCH_ELEMENT or E_NOT_OK.
 * Preconditions: Dem initialized.
 * Context: Task.
 * Reentrancy: Non-reentrant for the same client.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetDTCByOccurrenceTime(uint8 ClientId, Dem_DTCRequestType DTCRequest, uint32 *DTC);

/** Read availability for a statically enabled event.
 * @param[in] EventId Configured event.
 * @param[out] AvailableStatus Availability on success.
 * @return E_OK on success or E_NOT_OK.
 * Preconditions: Dem initialized.
 * Context: Task.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType Dem_GetEventAvailable(Dem_EventIdType EventId, boolean *AvailableStatus);

/** Query an extended record in the snapshot-only configuration.
 * @param[in] EventId Configured event.
 * @param[in] RecordNumber Extended record number, 1 through 239.
 * @param[out] DestBuffer Unchanged when no record exists.
 * @param[in,out] BufSize Capacity, unchanged on failure.
 * @return DEM_NO_SUCH_ELEMENT for a valid request or E_NOT_OK.
 * Preconditions: Dem initialized.
 * Context: Task.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
DEM_SEC_CODE Std_ReturnType
Dem_GetEventExtendedDataRecordEx(Dem_EventIdType EventId, uint8 RecordNumber, uint8 *DestBuffer, uint16 *BufSize);

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"

#endif
