/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_OsHooks.c
 *  @module    Ecu  (ECU / Host Target)
 *  @brief     Bounded OS error, pre-task and post-task hooks that only record
 *             trace events.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Os_Target.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

/* Standard configured callbacks are bounded and do not perform host I/O.
 * Standard ARTI events and object/state binding are supplied by the OS tool binding. */
#define OS_START_SEC_CODE
#include "Os_MemMap.h"
OS_MEMMAP void ErrorHook(StatusType Error)
{
    (void)Error;
    Os_TargetTrace((uint8)'e');
}

OS_MEMMAP void PreTaskHook(void)
{
    Os_TargetTrace((uint8)'p');
}

OS_MEMMAP void PostTaskHook(void)
{
    Os_TargetTrace((uint8)'q');
}
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
