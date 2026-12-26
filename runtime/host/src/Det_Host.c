/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Det_Host.c
 *  @module    Det  (Host / Simulation Adapter)
 *  @brief     Controlled x64 host adapter; no automotive time or scheduling.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

#if defined(_MSC_VER)
/* Omit RPC headers so the platform boolean typedef remains owned by AUTOSAR. */
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#endif

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Det_Platform.h"
#include "Autra_Compiler.h"
#if defined(_MSC_VER)
/* The Windows SDK configures its target architecture through windows.h. */
#include <windows.h>
#elif defined(_WIN32)
/* Import process primitives without unrelated RPC boolean declarations. */
#include <processthreadsapi.h>
#else
#include <unistd.h>
#endif

/* ============================================================================
 *  [02] PRIVATE MACROS
 * ============================================================================ */

#define DET_HOST_FATAL_STATUS 134

/* ============================================================================
 *  [03] PRIVATE DATA
 * ============================================================================ */

/* Same native TLS mechanism as the delivered OS hook context.
 * Each reporting thread has its own recursion boundary; independent threads
 * may report concurrently. Development reporting never returns to clear it.
 */
#define DET_START_SEC_VAR_CLEARED_8
#include "Det_MemMap.h"
/* MR12 RULE 8.9 VIOLATION: Explicit TLS mapping requires file-static scope under SWS_MemMap_00023.
 */
DET_SEC_VAR_CLEARED_8 static AUTRA_THREAD_LOCAL boolean
    reporting_development; /**< Per-thread recursion boundary; never reset. */
#define DET_STOP_SEC_VAR_CLEARED_8
#include "Det_MemMap.h"

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define DET_START_SEC_CODE
#include "Det_MemMap.h"
DET_SEC_CODE boolean
Det_PlatformEnterDevelopmentReport(void)
{
    boolean entered = FALSE;
    if (reporting_development == FALSE)
    {
        reporting_development = TRUE;
        entered               = TRUE;
    }
    return entered;
}
#define DET_STOP_SEC_CODE
#include "Det_MemMap.h"
#if defined(_WIN32)
#define DET_START_SEC_CODE
#include "Det_MemMap.h"
DET_SEC_CODE void
Det_PlatformHalt(void)
{
    /* Stop the entire ECU without CRT cleanup, locks or buffered output. */
    (void)TerminateProcess(GetCurrentProcess(), DET_HOST_FATAL_STATUS);
    /* Self-termination never returns on success; trap if the platform refuses it. */
    AUTRA_TRAP();
}
#define DET_STOP_SEC_CODE
#include "Det_MemMap.h"
#else
#define DET_START_SEC_CODE
#include "Det_MemMap.h"
DET_SEC_CODE void
Det_PlatformHalt(void)
{
    /* Stop the entire ECU without CRT cleanup, locks or buffered output. */
    _exit(DET_HOST_FATAL_STATUS);
}
#define DET_STOP_SEC_CODE
#include "Det_MemMap.h"
#endif
