/** @file Diagnostic event reporting and lifecycle. */
#ifndef DEM_H
#define DEM_H

/* === Includes =========================================================== */
#include "Dem_Types.h"
#include "Dem_Version.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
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

/* === Public Functions & Callbacks ======================================= */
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
DEM_CODE void Dem_PreInit(void);

/** * Restore monitor history from the permanent RAM image after NvM_ReadAll.
 * @param[in] ConfigPtr NULL_PTR selects the generated pre-compile configuration.
 * @par Return
 * None.
 * Preconditions: PreInit completed and NvM permanent RAM restored.
 * Context: Serialized ECU startup.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
DEM_CODE void Dem_Init(const Dem_ConfigType *ConfigPtr);

/** Transfer diagnostic history to permanent RAM for the final NvM_WriteAll.
 * @par Return
 * None.
 * Preconditions: ECU task stopped and the outstanding NvM write drained.
 * Context: Serialized graceful shutdown.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
DEM_CODE void Dem_Shutdown(void);

/** Advance single-flight diagnostic persistence. Invoke from the ECU task.
 * @par Return
 * None.
 * Preconditions: Dem initialized and the caller holds no exclusive area.
 * Context: Scheduled ECU task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
DEM_CODE void Dem_MainFunction(void);

/** * Report a qualified or provisional monitor result.
 * @param[in] EventId Configured monitor handle.
 * @param[in] EventStatus One of DEM_EVENT_STATUS_PASSED, FAILED, PREPASSED or PREFAILED.
 * @return E_OK on accepted report, E_NOT_OK for invalid or inhibited reports.
 * Preconditions: Valid monitor and status. Early reports require PreInit.
 * Context: BSW or SW-C monitor.
 * Reentrancy: Reentrant. State changes serialize through DEM_STATE.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType
Dem_SetEventStatus(Dem_EventIdType EventId, Dem_EventStatusType EventStatus);

/** * Read the current diagnostic monitor status.
 * @param[in] EventId Configured monitor handle.
 * @param[out] UdsStatusByte Non-null destination for the status byte.
 * @return E_OK on success, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and valid status output.
 * Context: BSW or SW-C monitor.
 * Reentrancy: Reentrant. Status is read under DEM_STATE.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType
Dem_GetEventUdsStatus(Dem_EventIdType EventId, Dem_UdsStatusByteType *UdsStatusByte);

/** * Start or end a configured operation cycle explicitly.
 * @param[in] OperationCycleId Configured cycle handle.
 * @param[in] CycleState DEM_CYCLE_STATE_START or DEM_CYCLE_STATE_END.
 * @return E_OK if accepted, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and valid cycle.
 * Context: ECU task.
 * Reentrancy: Reentrant. Cycle changes serialize through DEM_STATE.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType
Dem_SetOperationCycleState(uint8 OperationCycleId, Dem_OperationCycleStateType CycleState);

/** * Complete the previous operation cycle and begin a new one.
 * @param[in] OperationCycleId Configured cycle handle.
 * @return E_OK if accepted, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and valid cycle.
 * Context: ECU task.
 * Reentrancy: Reentrant. Cycle changes serialize through DEM_STATE.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType Dem_RestartOperationCycle(uint8 OperationCycleId);

/** * Set an application-owned reporting condition.
 * @param[in] EnableConditionId Configured condition handle.
 * @param[in] ConditionFulfilled TRUE to permit reports when the other conditions are fulfilled.
 * @return E_OK if accepted, E_NOT_OK for invalid use.
 * Preconditions: Dem initialized and valid condition.
 * Context: ECU task.
 * Reentrancy: Reentrant. Condition changes serialize through DEM_STATE.
 * Ownership: No caller storage is retained.
 */
DEM_CODE Std_ReturnType Dem_SetEnableCondition(uint8 EnableConditionId, boolean ConditionFulfilled);

#define DEM_STOP_SEC_CODE
#include "Dem_MemMap.h"

#endif
