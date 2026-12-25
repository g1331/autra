/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os.h
 *  @module    Target_CortexM  (Ports / Cortex-M)
 *  @brief     Opt-in standard AUTOSAR Os.h interrupt control and ShutdownOS
 *             wrapper declarations for bare-metal Cortex-M builds.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef OS_H
#define OS_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Target_CortexM_Os.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Os.h -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Os.h -> Os_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/** Published boundary interface release for external OS version checks (SWS_BSW_00059). */
#define OS_AR_RELEASE_MAJOR_VERSION 4U
#if defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && \
    ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) || (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U))
#define OS_AR_RELEASE_MINOR_VERSION AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION
#else
#define OS_AR_RELEASE_MINOR_VERSION 10U
#endif
#define OS_AR_RELEASE_REVISION_VERSION 0U

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

/** Non-nesting DisableAllInterrupts AUTOSAR OS wrapper (OSEK 13.3.2.1).
 * @par Return
 * None.
 * Preconditions: Opt-in bare-metal Cortex-M build without a full task/counter AUTOSAR OS;
 * this header provides only interrupt control and ShutdownOS. ARMv7-M privileged state;
 * caller pairs with EnableAllInterrupts.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: non-nesting; repeated calls preserve the original saved PRIMASK without nesting.
 * Ownership: caller owns the DisableAllInterrupts/EnableAllInterrupts pair.
 */
OS_MEMMAP void DisableAllInterrupts(void);

/** Non-nesting EnableAllInterrupts AUTOSAR OS wrapper (OSEK 13.3.2.2).
 * @par Return
 * None.
 * Preconditions: Opt-in bare-metal Cortex-M build without a full task/counter AUTOSAR OS;
 * this header provides only interrupt control and ShutdownOS. Matching DisableAllInterrupts
 * active; unmatched calls are safe no-ops.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: non-nesting; restores saved PRIMASK only if no unified SchM/SuspendAll lock is held.
 * Ownership: releases caller's DisableAllInterrupts state.
 */
OS_MEMMAP void EnableAllInterrupts(void);

/** Nested SuspendAllInterrupts AUTOSAR OS wrapper sharing PRIMASK ownership with SchM.
 * @par Return
 * None.
 * Preconditions: Opt-in bare-metal Cortex-M build without a full task/counter AUTOSAR OS;
 * this header provides only interrupt control and ShutdownOS. ARMv7-M privileged state;
 * nesting depth below TARGET_CORTEXM_SCHM_MAX_DEPTH.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: reentrant across nested calls; shares unified PRIMASK state with SchM exclusive areas.
 * Ownership: caller pairs each call with ResumeAllInterrupts.
 */
OS_MEMMAP void SuspendAllInterrupts(void);

/** Nested ResumeAllInterrupts AUTOSAR OS wrapper sharing PRIMASK ownership with SchM.
 * @par Return
 * None.
 * Preconditions: Opt-in bare-metal Cortex-M build without a full task/counter AUTOSAR OS;
 * this header provides only interrupt control and ShutdownOS. Matching SuspendAllInterrupts
 * active; unmatched calls never unmask interrupts.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: reentrant across nested calls; shares unified PRIMASK state with SchM exclusive areas.
 * Ownership: releases caller's SuspendAllInterrupts nesting level.
 */
OS_MEMMAP void ResumeAllInterrupts(void);

/** Nested SuspendOSInterrupts AUTOSAR OS wrapper preserving any stricter BASEPRI.
 * @par Return
 * None.
 * Preconditions: Opt-in bare-metal Cortex-M build without a full task/counter AUTOSAR OS;
 * this header provides only interrupt control and ShutdownOS. ARMv7-M privileged state;
 * Category 1 ISRs remain unmasked.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: reentrant across nested calls; never lowers an already stricter nonzero BASEPRI.
 * Ownership: caller pairs each call with ResumeOSInterrupts.
 */
OS_MEMMAP void SuspendOSInterrupts(void);

/** Nested ResumeOSInterrupts AUTOSAR OS wrapper restoring saved BASEPRI on outermost exit.
 * @par Return
 * None.
 * Preconditions: Opt-in bare-metal Cortex-M build without a full task/counter AUTOSAR OS;
 * this header provides only interrupt control and ShutdownOS. Matching SuspendOSInterrupts
 * active; unmatched calls leave BASEPRI unchanged.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: reentrant across nested calls; restores original BASEPRI when OS suspend depth hits 0.
 * Ownership: releases caller's SuspendOSInterrupts nesting level.
 */
OS_MEMMAP void ResumeOSInterrupts(void);

/** Standard ShutdownOS AUTOSAR OS wrapper complying with AUTOSAR R24-11 SWS_Os_00425.
 * @param[in] Error Standard OS shutdown status passed to ShutdownHook.
 * @par Return
 * None.
 * Preconditions: Opt-in bare-metal Cortex-M build without a full task/counter AUTOSAR OS;
 * this header provides only interrupt control and ShutdownOS. ARMv7-M privileged state;
 * application supplies ShutdownHook.
 * Context: Task, Category 2 ISR, StartupHook, or ErrorHook; never returns to caller.
 * Reentrancy: non-reentrant; recursive calls from ShutdownHook skip re-invoking ShutdownHook
 * and proceed directly to post-hook interrupt disable and endless halt loop.
 * Ownership: scalar argument only; does not return.
 */
OS_MEMMAP void ShutdownOS(StatusType Error);

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

#endif
