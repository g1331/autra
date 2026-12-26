/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Det.h
 *  @module    Det  (BSW / Diagnostic)
 *  @brief     R24-11 Default Error Tracer; no DLT, persistent log or version
 *             API.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef DET_H
#define DET_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Det_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Det.h -> Det_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Det.h -> Det_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** SWS_Det_00180/00181/00184: synchronous, reentrant report notification.
 * Callouts receive the original identity and should return E_OK. Det ignores
 * their return values, so a misbehaving callout cannot suppress later ones.
 */
typedef Std_ReturnType (*Det_ErrorHookType)(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId);

/** SWS_Det_00210: immutable configuration; concurrent Init calls are not allowed.
 * Arrays and their targets remain alive until all reports using them finish.
 */
typedef struct
{
    const Det_ErrorHookType *error_hooks;           /**< Ordered development hooks; NULL if count is 0. */
    uint16                   error_hook_count;      /**< Number of development hooks, 0..65535. */
    const Det_ErrorHookType *runtime_callouts;      /**< Ordered runtime callouts; NULL if count is 0. */
    uint16                   runtime_callout_count; /**< Number of runtime callouts, 0..65535. */
} Det_ConfigType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define DET_START_SEC_CODE
#include "Det_MemMap.h"

/** Reset and select the reporting configuration (SWS_Det_00008/00020).
 * @param[in] ConfigPtr Caller-owned immutable configuration; NULL selects no hooks.
 * @par Return
 * None. An inconsistent hook list halts the controlled ECU.
 * Preconditions: Other Init calls are serialized; prior configurations outlive their reports.
 * Context: Lifecycle task, outside every exclusive area.
 * Reentrancy: Non-reentrant.
 * Ownership: Keeps ConfigPtr and its referenced arrays; no copies or allocation.
 */
DET_SEC_CODE void Det_Init(const Det_ConfigType *ConfigPtr);

/** Start reporting; no startup-dependent storage is selected (SWS_Det_00025).
 * @par Return
 * None.
 * Preconditions: Init completed; this selection performs no additional action.
 * Context: Lifecycle task, outside every exclusive area.
 * Reentrancy: Non-reentrant.
 * Ownership: No parameters or retained storage.
 */
DET_SEC_CODE void Det_Start(void);

/** Notify every runtime callout in order (SWS_Det_01001/00503).
 * @param[in] ModuleId Calling module identifier, 0..65535.
 * @param[in] InstanceId Calling instance, 0..255; 0 for single-instance modules.
 * @param[in] ApiId Calling API identifier, 0..255.
 * @param[in] ErrorId Runtime error identifier, 0..255.
 * @return Always E_OK; before Init, returns without notifying any callout.
 * Preconditions: Callouts are reentrant; retained configurations remain immutable.
 * Context: Caller task or callback, outside every exclusive area; no MCU ISR claim.
 * Reentrancy: Concurrent and nested reports are supported; callouts run outside DET_STATE.
 * Ownership: No parameter is retained; the active configuration outlives the report.
 */
DET_SEC_CODE Std_ReturnType Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId);

/** Notify development hooks, then halt execution (SWS_Det_00009/00026/00208).
 * @param[in] ModuleId Calling module identifier, 0..65535.
 * @param[in] InstanceId Calling instance, 0..255; 0 for single-instance modules.
 * @param[in] ApiId Calling API identifier, 0..255.
 * @param[in] ErrorId Development error identifier, 0..255.
 * @return Never returns; Std_ReturnType is required by the standard signature.
 * Preconditions: Before Init, halts without hooks; retained configurations stay immutable.
 * Context: Caller task or callback, outside every exclusive area; no MCU ISR claim.
 * Reentrancy: Concurrent reports are independent; recursive development reports halt
 * without invoking the hooks again on that thread.
 * Ownership: No parameter is retained; hooks run outside DET_STATE before host halt.
 */
DET_SEC_CODE Std_ReturnType Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId);

#define DET_STOP_SEC_CODE
#include "Det_MemMap.h"

#endif
