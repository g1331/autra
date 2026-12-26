/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      E2E_P02.c
 *  @module    E2E  (BSW / Library)
 *  @brief     E2E P02 communication protection.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "E2E.h"
#include "Crc.h"
#include "E2E_Internal.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(E2E_AR_RELEASE_MAJOR_VERSION) || !defined(E2E_AR_RELEASE_MINOR_VERSION)
#error "E2E_P02.c -> E2E.h: missing AUTOSAR release"
#elif (E2E_AR_RELEASE_MAJOR_VERSION != 4U) || (E2E_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E_P02.c -> E2E.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "E2E_P02.c -> E2E_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E_P02.c -> E2E_MemMap.h: incompatible AUTOSAR release"
#endif

#if !defined(CRC_AR_RELEASE_MAJOR_VERSION) || !defined(CRC_AR_RELEASE_MINOR_VERSION)
#error "E2E_P02.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E_P02.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define E2E_START_SEC_CODE
#include "E2E_MemMap.h"
static E2E_SEC_CODE boolean
E2E_P02Valid(const E2E_P02ConfigType *config)
{
    return (config->DataLength >= 16u) && ((config->DataLength % 8u) == 0u) && (config->Offset == 0u) &&
        (config->MaxDeltaCounterInit <= 15u);
}

static E2E_SEC_CODE uint8
E2E_P02Crc(const E2E_P02ConfigType *config, const uint8 *data, uint8 counter)
{
    const uint8 value = Crc_CalculateCRC8H2F(&data[1], (config->DataLength / 8u) - 1u, 0u, TRUE);
    return Crc_CalculateCRC8H2F(&config->DataIDList[counter], 1u, value, FALSE);
}

E2E_SEC_CODE Std_ReturnType
E2E_P02ProtectInit(E2E_P02ProtectStateType *state)
{
    Std_ReturnType result = E2E_E_OK;
    if (state == NULL_PTR)
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else
    {
        state->Counter = 0u;
    }
    return result;
}

E2E_SEC_CODE Std_ReturnType
E2E_P02Protect(const E2E_P02ConfigType *config, E2E_P02ProtectStateType *state, uint8 *data)
{
    Std_ReturnType result = E2E_E_OK;
    if ((state == NULL_PTR) || (config == NULL_PTR) || (data == NULL_PTR))
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else if (!E2E_P02Valid(config) || (state->Counter >= 16u))
    {
        result = E2E_E_INPUTERR_WRONG;
    }
    else
    {
        state->Counter = (state->Counter + 1u) % 16u;
        data[1]        = (data[1] & 240u) | state->Counter;
        data[0]        = E2E_P02Crc(config, data, state->Counter);
    }
    return result;
}

E2E_SEC_CODE Std_ReturnType
E2E_P02CheckInit(E2E_P02CheckStateType *state)
{
    Std_ReturnType result = E2E_E_OK;
    if (state == NULL_PTR)
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else
    {
        *state = (E2E_P02CheckStateType){
            .NewDataAvailable = TRUE,
            .WaitForFirstData = TRUE,
            .Status           = E2E_P02STATUS_NONEWDATA};
    }
    return result;
}

E2E_SEC_CODE Std_ReturnType
E2E_P02Check(const E2E_P02ConfigType *config, E2E_P02CheckStateType *state, const uint8 *data)
{
    Std_ReturnType result = E2E_E_OK;
    if ((state == NULL_PTR) || (config == NULL_PTR) || (data == NULL_PTR))
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else if (!E2E_P02Valid(config))
    {
        result = E2E_E_INPUTERR_WRONG;
    }
    else
    {
        uint8   counter = 0u;
        boolean correct = FALSE;
        if (state->NewDataAvailable)
        {
            counter = data[1] & 15u;
            correct = data[0] == E2E_P02Crc(config, data, counter);
        }
        E2E_CheckSequence(
            state,
            counter,
            correct,
            15u,
            config->MaxDeltaCounterInit,
            config->MaxNoNewOrRepeatedData,
            config->SyncCounterInit);
    }
    return result;
}

E2E_SEC_CODE E2E_PCheckStatusType
E2E_P02MapStatusToSM(Std_ReturnType result, E2E_P02CheckStatusType status, boolean profileBehavior)
{
    E2E_PCheckStatusType mapped = E2E_P_ERROR;
    if (result == E2E_E_OK)
    {
        switch (status)
        {
            case E2E_P02STATUS_OK:
            case E2E_P02STATUS_OKSOMELOST:
                mapped = E2E_P_OK;
                break;
            case E2E_P02STATUS_REPEATED:
                mapped = E2E_P_REPEATED;
                break;
            case E2E_P02STATUS_NONEWDATA:
                mapped = E2E_P_NONEWDATA;
                break;
            case E2E_P02STATUS_WRONGSEQUENCE:
                mapped = E2E_P_WRONGSEQUENCE;
                break;
            case E2E_P02STATUS_INITIAL:
                mapped = profileBehavior ? E2E_P_WRONGSEQUENCE : E2E_P_OK;
                break;
            case E2E_P02STATUS_SYNC:
                mapped = profileBehavior ? E2E_P_OK : E2E_P_WRONGSEQUENCE;
                break;
            default:
                break;
        }
    }
    return mapped;
}
#define E2E_STOP_SEC_CODE
#include "E2E_MemMap.h"
