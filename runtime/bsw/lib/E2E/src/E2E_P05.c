/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      E2E_P05.c
 *  @module    E2E  (BSW / Library)
 *  @brief     E2E P05 communication protection.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "E2E.h"
#include "Crc.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(E2E_AR_RELEASE_MAJOR_VERSION) || !defined(E2E_AR_RELEASE_MINOR_VERSION)
#error "E2E_P05.c -> E2E.h: missing AUTOSAR release"
#elif (E2E_AR_RELEASE_MAJOR_VERSION != 4U) || (E2E_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E_P05.c -> E2E.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "E2E_P05.c -> E2E_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E_P05.c -> E2E_MemMap.h: incompatible AUTOSAR release"
#endif

#if !defined(CRC_AR_RELEASE_MAJOR_VERSION) || !defined(CRC_AR_RELEASE_MINOR_VERSION)
#error "E2E_P05.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E_P05.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define E2E_START_SEC_CODE
#include "E2E_MemMap.h"
static E2E_CODE boolean E2E_P05Valid(const E2E_P05ConfigType *config)
{
    return (config->DataLength >= 24u) && (config->DataLength <= 32768u) &&
        ((config->DataLength % 8u) == 0u) && ((config->Offset % 8u) == 0u) &&
        (config->Offset <= (config->DataLength - 24u));
}

static E2E_CODE uint16 E2E_P05Crc(const E2E_P05ConfigType *config, const uint8 *data, uint16 length)
{
    const uint8  id[2]  = {(uint8)(config->DataID & 255u), (uint8)(config->DataID >> 8u)};
    const uint32 offset = config->Offset / 8u;
    uint16       value  = 65535u;
    if (offset != 0u)
    {
        value = Crc_CalculateCRC16(data, offset, 0u, TRUE);
    }
    value = Crc_CalculateCRC16(&data[offset + 2u], length - offset - 2u, value, FALSE);
    return Crc_CalculateCRC16(id, 2u, value, FALSE);
}

E2E_CODE Std_ReturnType E2E_P05ProtectInit(E2E_P05ProtectStateType *state)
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

E2E_CODE Std_ReturnType E2E_P05Protect(
    const E2E_P05ConfigType *config,
    E2E_P05ProtectStateType *state,
    uint8                   *data,
    uint16                   length)
{
    Std_ReturnType result = E2E_E_OK;
    if ((state == NULL_PTR) || (config == NULL_PTR) || (data == NULL_PTR))
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else if (!E2E_P05Valid(config) || (length != (config->DataLength / 8u)))
    {
        result = E2E_E_INPUTERR_WRONG;
    }
    else
    {
        const uint16 offset = config->Offset / 8u;
        data[offset + 2u]   = state->Counter;
        const uint16 crc    = E2E_P05Crc(config, data, length);
        data[offset]        = (uint8)(crc & 255u);
        data[offset + 1u]   = (uint8)(crc >> 8u);
        state->Counter      = (state->Counter + 1u) & 255u;
    }
    return result;
}

E2E_CODE Std_ReturnType E2E_P05CheckInit(E2E_P05CheckStateType *state)
{
    Std_ReturnType result = E2E_E_OK;
    if (state == NULL_PTR)
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else
    {
        state->Counter = 255u;
        state->Status  = E2E_P05STATUS_ERROR;
    }
    return result;
}

E2E_CODE Std_ReturnType E2E_P05Check(
    const E2E_P05ConfigType *config,
    E2E_P05CheckStateType   *state,
    const uint8             *data,
    uint16                   length)
{
    Std_ReturnType result = E2E_E_OK;
    if ((state == NULL_PTR) || (config == NULL_PTR))
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else if (!E2E_P05Valid(config))
    {
        result = E2E_E_INPUTERR_WRONG;
    }
    else
    {
        if ((data == NULL_PTR) && (length == 0u))
        {
            state->Status = E2E_P05STATUS_NONEWDATA;
        }
        else if ((data == NULL_PTR) || (length != (config->DataLength / 8u)))
        {
            result = E2E_E_INPUTERR_WRONG;
        }
        else
        {
            const uint16 offset = config->Offset / 8u;
            const uint16 crc    = E2E_P05Crc(config, data, length);
            if ((data[offset] != (crc & 255u)) || (data[offset + 1u] != (crc >> 8u)))
            {
                state->Status = E2E_P05STATUS_ERROR;
            }
            else
            {
                const uint8  counter = data[offset + 2u];
                const uint16 step    = ((uint16)counter + 256u - state->Counter) % 256u;
                if (step == 0u)
                {
                    state->Status = E2E_P05STATUS_REPEATED;
                }
                else if (step > config->MaxDeltaCounter)
                {
                    state->Status = E2E_P05STATUS_WRONGSEQUENCE;
                }
                else
                {
                    state->Status = (step == 1u) ? E2E_P05STATUS_OK : E2E_P05STATUS_OKSOMELOST;
                }
                state->Counter = counter;
            }
        }
    }
    return result;
}

E2E_CODE E2E_PCheckStatusType
E2E_P05MapStatusToSM(Std_ReturnType result, E2E_P05CheckStatusType status)
{
    E2E_PCheckStatusType mapped = E2E_P_ERROR;
    if (result == E2E_E_OK)
    {
        switch (status)
        {
            case E2E_P05STATUS_OK:
            case E2E_P05STATUS_OKSOMELOST:
                mapped = E2E_P_OK;
                break;
            case E2E_P05STATUS_REPEATED:
                mapped = E2E_P_REPEATED;
                break;
            case E2E_P05STATUS_NONEWDATA:
                mapped = E2E_P_NONEWDATA;
                break;
            case E2E_P05STATUS_WRONGSEQUENCE:
                mapped = E2E_P_WRONGSEQUENCE;
                break;
            default:
                break;
        }
    }
    return mapped;
}
#define E2E_STOP_SEC_CODE
#include "E2E_MemMap.h"
