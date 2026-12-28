/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Target_CortexM_SchM.c
 *  @module    Target_CortexM  (Ports / Cortex-M)
 *  @brief     Unified PRIMASK save/restore nested critical-section engine for
 *             SchM exclusive areas and OS SuspendAllInterrupts.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include <stdint.h>
#include "Target_CortexM_SchM.h"
#include "Target_CortexM_Irq.h"

/* ============================================================================
 *  [02] PRIVATE DATA
 * ============================================================================ */

#define OS_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Os_MemMap.h"

/** Active unified nesting depth across SchM exclusive areas and SuspendAllInterrupts. */
static uint32 schm_lock_depth OS_MEMMAP;

/** Original PRIMASK captured before masking on the 0 -> 1 depth transition. */
static uint32 schm_saved_primask OS_MEMMAP;

/** Peak unified nesting depth observed since startup or TargetCortexM_SchMInit. */
static uint32 schm_peak_depth OS_MEMMAP;

/** Saturating count of unmatched or spurious Exit calls. */
static uint32 schm_unmatched_exits OS_MEMMAP;

/** Saturating count of non-LIFO Exit calls (resolved safely without premature unmask). */
static uint32 schm_order_violations OS_MEMMAP;

/** Saturating count of Enter calls attempted at TARGET_CORTEXM_SCHM_MAX_DEPTH. */
static uint32 schm_overflow_count OS_MEMMAP;

/** Fail-safe latch: TRUE once depth overflow occurred; prevents unmasking until re-init. */
static boolean schm_overflow_latched OS_MEMMAP;

/** Active area-identifier stack for exact reverse-order and interleaved ownership tracking. */
static uint8 schm_area_stack[TARGET_CORTEXM_SCHM_MAX_DEPTH] OS_MEMMAP;

#define OS_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Os_MemMap.h"

/* ============================================================================
 *  [03] PRIVATE FUNCTIONS
 * ============================================================================ */

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

static OS_MEMMAP boolean
TargetCortexM_SchMRemoveArea(uint8 area_id)
{
    const uint32 top_index = schm_lock_depth - 1u;
    boolean      removed   = FALSE;

    if (schm_area_stack[top_index] == area_id)
    {
        schm_area_stack[top_index] = (uint8)TARGET_CORTEXM_AREA_NONE;
        schm_lock_depth            = top_index;
        removed                    = TRUE;
    }
    else
    {
        /* Search top-down for non-LIFO release (e.g. A-enter -> B-enter -> A-exit -> B-exit
         * or SchM_Enter -> SuspendAllInterrupts -> SchM_Exit -> ResumeAllInterrupts). */
        for (uint32 offset = 1u; (offset < schm_lock_depth) && (removed == FALSE); ++offset)
        {
            const uint32 idx = top_index - offset;
            if (schm_area_stack[idx] == area_id)
            {
                for (uint32 shift = idx; shift < top_index; ++shift)
                {
                    schm_area_stack[shift] = schm_area_stack[shift + 1u];
                }
                schm_area_stack[top_index] = (uint8)TARGET_CORTEXM_AREA_NONE;
                schm_lock_depth            = top_index;
                if (schm_order_violations < UINT32_MAX)
                {
                    schm_order_violations += 1u;
                }
                removed = TRUE;
            }
        }
    }

    return removed;
}

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define OS_START_SEC_CODE
#include "Os_MemMap.h"

OS_MEMMAP void
TargetCortexM_SchMInit(void)
{
    const uint32 prior_primask = TargetCortexM_ReadPrimask();
    TargetCortexM_DisableIrq();

    schm_lock_depth       = 0u;
    schm_saved_primask    = 0u;
    schm_peak_depth       = 0u;
    schm_unmatched_exits  = 0u;
    schm_order_violations = 0u;
    schm_overflow_count   = 0u;
    schm_overflow_latched = FALSE;
    for (uint32 idx = 0u; idx < TARGET_CORTEXM_SCHM_MAX_DEPTH; ++idx)
    {
        schm_area_stack[idx] = (uint8)TARGET_CORTEXM_AREA_NONE;
    }

    TargetCortexM_WritePrimask(prior_primask);
}

OS_MEMMAP void
TargetCortexM_SchMEnterArea(uint8 area_id)
{
    const uint32 prior_primask = TargetCortexM_ReadPrimask();
    TargetCortexM_DisableIrq();

    /* Cat1 and Cat2 interrupts are now masked: state update is atomic. */
    if (schm_lock_depth == 0u)
    {
        schm_saved_primask = prior_primask;
    }

    if (schm_lock_depth < TARGET_CORTEXM_SCHM_MAX_DEPTH)
    {
        schm_area_stack[schm_lock_depth]  = area_id;
        schm_lock_depth                  += 1u;
        if (schm_lock_depth > schm_peak_depth)
        {
            schm_peak_depth = schm_lock_depth;
        }
    }
    else
    {
        /* Depth overflow: latch fail-safe state and keep interrupts masked. */
        schm_overflow_latched = TRUE;
        if (schm_overflow_count < UINT32_MAX)
        {
            schm_overflow_count += 1u;
        }
    }
}

OS_MEMMAP void
TargetCortexM_SchMExitArea(uint8 area_id)
{
    const uint32 prior_primask = TargetCortexM_ReadPrimask();
    TargetCortexM_DisableIrq();

    if (schm_lock_depth == 0u)
    {
        /* Unbalanced underflow attempt: preserve caller's exact PRIMASK without unmasking. */
        if (schm_unmatched_exits < UINT32_MAX)
        {
            schm_unmatched_exits += 1u;
        }
        if (schm_overflow_latched == FALSE)
        {
            TargetCortexM_WritePrimask(prior_primask);
        }
        else
        {
            /* Overflow fail-safe latched: keep PRIMASK masked until re-initialization. */
        }
    }
    else if (TargetCortexM_SchMRemoveArea(area_id) == FALSE)
    {
        /* Spurious exit of an area not currently held: keep active locks masked. */
        if (schm_unmatched_exits < UINT32_MAX)
        {
            schm_unmatched_exits += 1u;
        }
    }
    else if ((schm_lock_depth == 0u) && (schm_overflow_latched == FALSE))
    {
        const uint32 restore_primask = schm_saved_primask;
        schm_saved_primask           = 0u;
        TargetCortexM_WritePrimask(restore_primask);
    }
    else
    {
        /* Still nested or overflow fail-safe latched: keep interrupts masked. */
    }
}

OS_MEMMAP uint32
TargetCortexM_SchMGetDepth(void)
{
    return schm_lock_depth;
}

OS_MEMMAP uint32
TargetCortexM_SchMGetPeakDepth(void)
{
    return schm_peak_depth;
}

OS_MEMMAP uint32
TargetCortexM_SchMGetUnmatchedExits(void)
{
    return schm_unmatched_exits;
}

OS_MEMMAP uint32
TargetCortexM_SchMGetOrderViolations(void)
{
    return schm_order_violations;
}

OS_MEMMAP uint32
TargetCortexM_SchMGetOverflowCount(void)
{
    return schm_overflow_count;
}

OS_MEMMAP boolean
TargetCortexM_SchMIsOverflowLatched(void)
{
    return schm_overflow_latched;
}

#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
