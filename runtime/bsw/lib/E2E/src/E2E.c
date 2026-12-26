/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      E2E.c
 *  @module    E2E  (BSW / Library)
 *  @brief     E2E library version service.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "E2E.h"
#include "E2E_Internal.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(E2E_AR_RELEASE_MAJOR_VERSION) || !defined(E2E_AR_RELEASE_MINOR_VERSION)
#error "E2E.c -> E2E.h: missing AUTOSAR release"
#elif (E2E_AR_RELEASE_MAJOR_VERSION != 4U) || (E2E_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E.c -> E2E.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "E2E.c -> E2E_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E.c -> E2E_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define E2E_START_SEC_CODE
#include "E2E_MemMap.h"
E2E_SEC_CODE void
E2E_GetVersionInfo(Std_VersionInfoType *Versioninfo)
{
    if (Versioninfo != NULL_PTR)
    {
        Versioninfo->vendorID         = E2E_VENDOR_ID;
        Versioninfo->moduleID         = E2E_MODULE_ID;
        Versioninfo->sw_major_version = E2E_SW_MAJOR_VERSION;
        Versioninfo->sw_minor_version = E2E_SW_MINOR_VERSION;
        Versioninfo->sw_patch_version = E2E_SW_PATCH_VERSION;
    }
}

/* PRS 6.5 and 6.6 use identical transitions with different counter limits. */
E2E_SEC_CODE void
E2E_CheckSequence(
    E2E_P01CheckStateType *state,
    uint8                  counter,
    boolean                correct,
    uint8                  limit,
    uint8                  deltaInit,
    uint8                  maxQuiet,
    uint8                  syncInit)
{
    const uint16 modulo = (uint16)limit + 1u;
    const uint16 step   = ((uint16)counter + modulo - state->LastValidCounter) % modulo;
    if (state->MaxDeltaCounter < limit)
    {
        state->MaxDeltaCounter++;
    }
    if (!state->NewDataAvailable)
    {
        state->Status = E2E_P01STATUS_NONEWDATA;
    }
    else if (!correct)
    {
        state->Status = E2E_P01STATUS_WRONGCRC;
    }
    else if (state->WaitForFirstData)
    {
        state->WaitForFirstData = FALSE;
        state->MaxDeltaCounter  = deltaInit;
        state->LastValidCounter = counter;
        state->Status           = E2E_P01STATUS_INITIAL;
    }
    else if (step == 0u)
    {
        state->Status = E2E_P01STATUS_REPEATED;
    }
    else
    {
        if (step > state->MaxDeltaCounter)
        {
            state->SyncCounter = syncInit;
            state->Status      = E2E_P01STATUS_WRONGSEQUENCE;
            if (syncInit != 0u)
            {
                state->MaxDeltaCounter  = deltaInit;
                state->LastValidCounter = counter;
            }
        }
        else
        {
            state->MaxDeltaCounter  = deltaInit;
            state->LastValidCounter = counter;
            state->LostData         = (uint8)(step - 1u);
            if (state->NoNewOrRepeatedDataCounter > maxQuiet)
            {
                state->SyncCounter = syncInit;
                state->Status      = E2E_P01STATUS_SYNC;
            }
            else if (state->SyncCounter != 0u)
            {
                state->SyncCounter--;
                state->Status = E2E_P01STATUS_SYNC;
            }
            else
            {
                state->Status = (step == 1u) ? E2E_P01STATUS_OK : E2E_P01STATUS_OKSOMELOST;
            }
        }
        state->NoNewOrRepeatedDataCounter = 0u;
    }
    if (((state->Status == E2E_P01STATUS_REPEATED) || (state->Status == E2E_P01STATUS_NONEWDATA)) &&
        (state->NoNewOrRepeatedDataCounter < limit))
    {
        state->NoNewOrRepeatedDataCounter++;
    }
}
#define E2E_STOP_SEC_CODE
#include "E2E_MemMap.h"
