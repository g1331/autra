/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Target_CortexM_Os.c
 *  @module    Target_CortexM  (Ports / Cortex-M)
 *  @brief     Generic Cortex-M OS interrupt control and SWS_Os_00425
 *             ShutdownOS halt implementation.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include <stdint.h>
#include "Target_CortexM_Os.h"
#include "Target_CortexM_Irq.h"
#include "Target_CortexM_SchM.h"

/* ============================================================================
 *  [02] PRIVATE MACROS
 * ============================================================================ */

#ifndef TARGET_CORTEXM_OS_SHUTDOWN_LOOP_HOOK
/** Non-ECUC test-only switch enabling halt-loop inspection inside ShutdownOS. */
#define TARGET_CORTEXM_OS_SHUTDOWN_LOOP_HOOK STD_OFF
#endif

#ifndef TARGET_CORTEXM_PROVIDE_OS_WRAPPERS
/** Non-ECUC linkage switch providing direct AUTOSAR OS wrapper symbols alongside Os_Implementation_*. */
#define TARGET_CORTEXM_PROVIDE_OS_WRAPPERS STD_ON
#endif

/* ============================================================================
 *  [03] PRIVATE DATA
 * ============================================================================ */

#define OS_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Os_MemMap.h"

/** Non-nesting DisableAllInterrupts active flag (OSEK 13.3.2). */
static boolean os_disable_all_active OS_MEMMAP;

/** Original PRIMASK captured on DisableAllInterrupts entry when previously inactive. */
static uint32 os_disable_all_saved_primask OS_MEMMAP;

/** Active nesting depth for Category 2 SuspendOSInterrupts / ResumeOSInterrupts. */
static uint32 os_cat2_suspend_depth OS_MEMMAP;

/** Original BASEPRI captured on the 0 -> 1 SuspendOSInterrupts transition. */
static uint32 os_cat2_saved_basepri OS_MEMMAP;

/** Re-entry guard preventing recursive ShutdownOS inside ShutdownHook from looping hook calls. */
static boolean os_shutdown_entered OS_MEMMAP;

/** TRUE once post-hook interrupt disable and quiescing completed before entering halt loop. */
static boolean os_shutdown_halted OS_MEMMAP;

/** Saturating count of endless halt-loop iterations entered after ShutdownHook returned. */
static uint32 os_shutdown_halt_iterations OS_MEMMAP;

#define OS_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Os_MemMap.h"

/* ============================================================================
 *  [04] PRIVATE FUNCTIONS
 * ============================================================================ */

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

static OS_MEMMAP void
TargetCortexM_OsQuiesceCore(void)
{
    TargetCortexM_DisableIrq();
    TargetCortexM_QuiesceSysTickAndPendSv();
}

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

#if (TARGET_CORTEXM_OS_SHUTDOWN_LOOP_HOOK == STD_ON)
static inline void
TargetCortexM_OsDispatchHaltHook(uint32 iteration)
{
    TargetCortexM_OnShutdownHaltIteration(iteration);
}
#else
static inline void
TargetCortexM_OsDispatchHaltHook(uint32 iteration)
{
    (void)iteration;
}
#endif

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

OS_MEMMAP void
TargetCortexM_OsInit(void)
{
    const uint32 prior_primask = TargetCortexM_ReadPrimask();
    TargetCortexM_DisableIrq();

    os_disable_all_active        = FALSE;
    os_disable_all_saved_primask = 0u;
    os_cat2_suspend_depth        = 0u;
    os_cat2_saved_basepri        = 0u;
    os_shutdown_entered          = FALSE;
    os_shutdown_halted           = FALSE;
    os_shutdown_halt_iterations  = 0u;

    TargetCortexM_WritePrimask(prior_primask);
}

OS_MEMMAP void
Os_Implementation_DisableAllInterrupts(void)
{
    const uint32 prior_primask = TargetCortexM_ReadPrimask();
    TargetCortexM_DisableIrq();

    /* Strictly non-nesting: capture caller PRIMASK only on inactive -> active transition. */
    if (os_disable_all_active == FALSE)
    {
        os_disable_all_saved_primask = prior_primask;
        os_disable_all_active        = TRUE;
    }
    else
    {
        /* Already disabled by an outer DisableAllInterrupts call; keep original PRIMASK. */
    }
}

OS_MEMMAP void
Os_Implementation_EnableAllInterrupts(void)
{
    const uint32 prior_primask = TargetCortexM_ReadPrimask();
    TargetCortexM_DisableIrq();
    const uint32  schm_depth    = TargetCortexM_SchMGetDepth();
    const boolean schm_overflow = TargetCortexM_SchMIsOverflowLatched();

    if (os_disable_all_active == FALSE)
    {
        /* Unmatched EnableAllInterrupts is a safe no-op; preserve caller's exact PRIMASK. */
        if ((schm_depth == 0u) && (schm_overflow == FALSE))
        {
            TargetCortexM_WritePrimask(prior_primask);
        }
        else
        {
            /* Active SchM/SuspendAll lock remains owner of PRIMASK until outermost exit. */
        }
    }
    else
    {
        const uint32 restore_primask = os_disable_all_saved_primask;
        os_disable_all_active        = FALSE;
        os_disable_all_saved_primask = 0u;

        /* Preserve active SchM/SuspendAll critical sections and overflow fail-safe state. */
        if ((schm_depth == 0u) && (schm_overflow == FALSE))
        {
            TargetCortexM_WritePrimask(restore_primask);
        }
        else
        {
            /* Active SchM/SuspendAll lock remains owner of PRIMASK until outermost exit. */
        }
    }
}

OS_MEMMAP void
Os_Implementation_SuspendAllInterrupts(void)
{
    TargetCortexM_SchMEnterArea((uint8)TARGET_CORTEXM_AREA_OS_SUSPEND_ALL);
}

OS_MEMMAP void
Os_Implementation_ResumeAllInterrupts(void)
{
    TargetCortexM_SchMExitArea((uint8)TARGET_CORTEXM_AREA_OS_SUSPEND_ALL);
}

OS_MEMMAP void
Os_Implementation_SuspendOSInterrupts(void)
{
    const uint32 prior_primask = TargetCortexM_ReadPrimask();
    TargetCortexM_DisableIrq();

    if (os_cat2_suspend_depth == 0u)
    {
        const uint32 current_basepri = TargetCortexM_ReadBasepri();
        const uint32 target_basepri  = (uint32)TARGET_CORTEXM_OS_CAT2_BASEPRI;
        os_cat2_saved_basepri        = current_basepri;

        /* Preserve any already stricter nonzero BASEPRI (smaller numeric priority value). */
        if ((current_basepri == 0u) || (current_basepri > target_basepri))
        {
            TargetCortexM_WriteBasepri(target_basepri);
        }
        else
        {
            /* Current BASEPRI is already stricter than or equal to Cat2 threshold. */
        }
    }

    if (os_cat2_suspend_depth < UINT32_MAX)
    {
        os_cat2_suspend_depth += 1u;
    }

    TargetCortexM_WritePrimask(prior_primask);
}

OS_MEMMAP void
Os_Implementation_ResumeOSInterrupts(void)
{
    const uint32 prior_primask = TargetCortexM_ReadPrimask();
    TargetCortexM_DisableIrq();

    if (os_cat2_suspend_depth > 0u)
    {
        os_cat2_suspend_depth -= 1u;
        if (os_cat2_suspend_depth == 0u)
        {
            const uint32 restore_basepri = os_cat2_saved_basepri;
            os_cat2_saved_basepri        = 0u;
            TargetCortexM_WriteBasepri(restore_basepri);
        }
        else
        {
            /* Still nested in SuspendOSInterrupts; keep current BASEPRI threshold. */
        }
    }
    else
    {
        /* Unmatched ResumeOSInterrupts is a safe no-op; leave BASEPRI unchanged. */
    }

    TargetCortexM_WritePrimask(prior_primask);
}

OS_MEMMAP void
Os_Implementation_ShutdownOS(StatusType Error)
{
    /* 1. Quiesce interrupts, SysTick, and pending PendSV before ShutdownHook. */
    TargetCortexM_OsQuiesceCore();

    /* 2. Guard against recursive ShutdownOS calls from inside ShutdownHook. */
    if (os_shutdown_entered == FALSE)
    {
        os_shutdown_entered = TRUE;
        ShutdownHook(Error);
    }
    else
    {
        /* Recursive ShutdownOS from ShutdownHook skips re-entering ShutdownHook. */
    }

    /* 3. SWS_Os_00425: Unconditionally disable all interrupts after ShutdownHook returns,
     *    even if ShutdownHook re-enabled interrupts before returning. */
    TargetCortexM_OsQuiesceCore();
    os_shutdown_halted = TRUE;

    /* 4. SWS_Os_00425: Enter an endless halt loop without returning or resetting.
     *    ARMv7-M ARM B1.5.18: with PRIMASK==1, a pending enabled IRQ may retire WFI
     *    without taking an exception; the endless loop keeps the core permanently halted. */
    for (;;)
    {
        if (os_shutdown_halt_iterations < UINT32_MAX)
        {
            os_shutdown_halt_iterations += 1u;
        }
        TargetCortexM_OsDispatchHaltHook(os_shutdown_halt_iterations);
        TargetCortexM_WaitForInterrupt();
    }
}

OS_MEMMAP boolean
TargetCortexM_OsIsShutdownHalted(void)
{
    return os_shutdown_halted;
}

OS_MEMMAP uint32
TargetCortexM_OsGetHaltIterations(void)
{
    return os_shutdown_halt_iterations;
}

OS_MEMMAP uint32
TargetCortexM_OsGetCat2SuspendDepth(void)
{
    return os_cat2_suspend_depth;
}

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

#if (TARGET_CORTEXM_PROVIDE_OS_WRAPPERS == STD_ON)

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

OS_MEMMAP void DisableAllInterrupts(void);
OS_MEMMAP void EnableAllInterrupts(void);
OS_MEMMAP void SuspendAllInterrupts(void);
OS_MEMMAP void ResumeAllInterrupts(void);
OS_MEMMAP void SuspendOSInterrupts(void);
OS_MEMMAP void ResumeOSInterrupts(void);
OS_MEMMAP void ShutdownOS(StatusType Error);

OS_MEMMAP void
DisableAllInterrupts(void)
{
    Os_Implementation_DisableAllInterrupts();
}

OS_MEMMAP void
EnableAllInterrupts(void)
{
    Os_Implementation_EnableAllInterrupts();
}

OS_MEMMAP void
SuspendAllInterrupts(void)
{
    Os_Implementation_SuspendAllInterrupts();
}

OS_MEMMAP void
ResumeAllInterrupts(void)
{
    Os_Implementation_ResumeAllInterrupts();
}

OS_MEMMAP void
SuspendOSInterrupts(void)
{
    Os_Implementation_SuspendOSInterrupts();
}

OS_MEMMAP void
ResumeOSInterrupts(void)
{
    Os_Implementation_ResumeOSInterrupts();
}

OS_MEMMAP void
ShutdownOS(StatusType Error)
{
    Os_Implementation_ShutdownOS(Error);
}

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

#endif
