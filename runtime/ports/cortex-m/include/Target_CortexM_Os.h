/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Target_CortexM_Os.h
 *  @module    Target_CortexM  (Ports / Cortex-M)
 *  @brief     Generic Cortex-M OS interrupt control and SWS_Os_00425
 *             ShutdownOS implementation interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef TARGET_CORTEXM_OS_H
#define TARGET_CORTEXM_OS_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                        \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                        \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                       \
      defined(STD_AR_RELEASE_MAJOR_VERSION) && defined(STD_AR_RELEASE_MINOR_VERSION))
#error "Target_CortexM_Os.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Target_CortexM_Os.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Target_CortexM_Os.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Target_CortexM_Os.h -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Target_CortexM_Os.h -> Os_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#ifndef TARGET_CORTEXM_OS_CAT2_BASEPRI
#define TARGET_CORTEXM_OS_CAT2_BASEPRI 0x40u /**< Default ARMv7-M BASEPRI threshold for SuspendOSInterrupts. */
#endif

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

/** Reset Cortex-M OS interrupt-masking and shutdown tracking state before StartOS.
 * @par Return
 * None.
 * Preconditions: Called during startup initialization or test teardown with no concurrent
 * ISR modifying OS interrupt state.
 * Context: Startup code or test harness; forbidden from NMI and HardFault handlers.
 * Reentrancy: non-reentrant.
 * Ownership: resets internal static OS port state.
 */
OS_MEMMAP void TargetCortexM_OsInit(void);

/** Non-nesting DisableAllInterrupts target implementation (OSEK 13.3.2.1).
 * @par Return
 * None.
 * Preconditions: ARMv7-M privileged execution state; caller pairs with EnableAllInterrupts.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: non-nesting; repeated calls preserve the original saved PRIMASK without nesting.
 * Ownership: caller owns the DisableAllInterrupts/EnableAllInterrupts pair.
 */
OS_MEMMAP void Os_Implementation_DisableAllInterrupts(void);

/** Non-nesting EnableAllInterrupts target implementation (OSEK 13.3.2.2).
 * @par Return
 * None.
 * Preconditions: Matching DisableAllInterrupts active; unmatched calls are safe no-ops.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: non-nesting; restores saved PRIMASK only if no unified SchM/SuspendAll lock is held.
 * Ownership: releases caller's DisableAllInterrupts state.
 */
OS_MEMMAP void Os_Implementation_EnableAllInterrupts(void);

/** Nested SuspendAllInterrupts target implementation sharing ownership with SchM.
 * @par Return
 * None.
 * Preconditions: ARMv7-M privileged execution state; nesting depth below TARGET_CORTEXM_SCHM_MAX_DEPTH.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: reentrant across nested calls; shares unified PRIMASK state with SchM exclusive areas.
 * Ownership: caller pairs each call with ResumeAllInterrupts.
 */
OS_MEMMAP void Os_Implementation_SuspendAllInterrupts(void);

/** Nested ResumeAllInterrupts target implementation sharing ownership with SchM.
 * @par Return
 * None.
 * Preconditions: Matching SuspendAllInterrupts active; unmatched calls never unmask interrupts.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: reentrant across nested calls; shares unified PRIMASK state with SchM exclusive areas.
 * Ownership: releases caller's SuspendAllInterrupts nesting level.
 */
OS_MEMMAP void Os_Implementation_ResumeAllInterrupts(void);

/** Nested SuspendOSInterrupts target implementation preserving any stricter BASEPRI.
 * @par Return
 * None.
 * Preconditions: ARMv7-M privileged execution state; Category 1 ISRs remain unmasked.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: reentrant across nested calls; never lowers an already stricter nonzero BASEPRI.
 * Ownership: caller pairs each call with ResumeOSInterrupts.
 */
OS_MEMMAP void Os_Implementation_SuspendOSInterrupts(void);

/** Nested ResumeOSInterrupts target implementation restoring saved BASEPRI on outermost exit.
 * @par Return
 * None.
 * Preconditions: Matching SuspendOSInterrupts active; unmatched calls leave BASEPRI unchanged.
 * Context: Task, Category 1 ISR, or Category 2 ISR; forbidden from NMI and HardFault handlers.
 * Reentrancy: reentrant across nested calls; restores original BASEPRI when OS suspend depth hits 0.
 * Ownership: releases caller's SuspendOSInterrupts nesting level.
 */
OS_MEMMAP void Os_Implementation_ResumeOSInterrupts(void);

/** Target ShutdownOS implementation complying with AUTOSAR R24-11 SWS_Os_00425.
 * @param[in] Error Standard OS shutdown status passed to ShutdownHook.
 * @par Return
 * None.
 * Preconditions: ARMv7-M privileged execution state; application supplies ShutdownHook.
 * Context: Task, Category 2 ISR, StartupHook, or ErrorHook; never returns to caller.
 * Reentrancy: non-reentrant; recursive calls from ShutdownHook skip re-invoking ShutdownHook
 * and proceed directly to post-hook interrupt disable and endless halt loop.
 * Ownership: scalar argument only; does not return.
 */
OS_MEMMAP void Os_Implementation_ShutdownOS(StatusType Error);

/** Query whether ShutdownOS has completed post-hook quiescing and entered the halt loop.
 * @return TRUE once post-hook interrupt disable completed before entering the halt loop.
 * Preconditions: none.
 * Context: Shutdown halt-loop inspection or test harness.
 * Reentrancy: reentrant; atomic read.
 * Ownership: none.
 */
OS_MEMMAP boolean TargetCortexM_OsIsShutdownHalted(void);

/** Return the count of endless halt-loop iterations executed inside ShutdownOS.
 * @return Saturating iteration count entered inside the post-hook halt loop.
 * Preconditions: none.
 * Context: Shutdown halt-loop inspection or test harness.
 * Reentrancy: reentrant; atomic read.
 * Ownership: none.
 */
OS_MEMMAP uint32 TargetCortexM_OsGetHaltIterations(void);

/** Return the current SuspendOSInterrupts nesting depth.
 * @return Active Category 2 interrupt suspension depth.
 * Preconditions: none.
 * Context: Task, Category 1 ISR, or Category 2 ISR.
 * Reentrancy: reentrant; atomic read.
 * Ownership: none.
 */
OS_MEMMAP uint32 TargetCortexM_OsGetCat2SuspendDepth(void);

/** Application-supplied AUTOSAR OS ShutdownHook invoked once during ShutdownOS.
 * @param[in] Error Standard OS shutdown status code.
 * @par Return
 * None.
 * Preconditions: Supplied by the ECU application or integration layer.
 * Context: ShutdownOS shutdown path prior to post-hook interrupt disable and halt.
 * Reentrancy: non-reentrant; invoked at most once per shutdown sequence.
 * Ownership: scalar argument only.
 */
OS_SEC_CODE void ShutdownHook(StatusType Error);

/** Optional halt-loop observer invoked inside ShutdownOS when compiled with the loop hook enabled.
 * @param[in] iteration One-based iteration count of the post-hook endless halt loop.
 * @par Return
 * None.
 * Preconditions: Defined only by test/probe builds that enable TARGET_CORTEXM_OS_SHUTDOWN_LOOP_HOOK.
 * Context: Inside the ShutdownOS endless halt loop strictly after post-hook PRIMASK=1 and SysTick stop.
 * Reentrancy: non-reentrant; called sequentially on each halt-loop iteration.
 * Ownership: scalar argument only.
 */
OS_MEMMAP void TargetCortexM_OnShutdownHaltIteration(uint32 iteration);

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

#endif
