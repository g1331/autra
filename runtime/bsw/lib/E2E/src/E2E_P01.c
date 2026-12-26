/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      E2E_P01.c
 *  @module    E2E  (BSW / Library)
 *  @brief     E2E P01 communication protection.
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
#error "E2E_P01.c -> E2E.h: missing AUTOSAR release"
#elif (E2E_AR_RELEASE_MAJOR_VERSION != 4U) || (E2E_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E_P01.c -> E2E.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "E2E_P01.c -> E2E_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E_P01.c -> E2E_MemMap.h: incompatible AUTOSAR release"
#endif

#if !defined(CRC_AR_RELEASE_MAJOR_VERSION) || !defined(CRC_AR_RELEASE_MINOR_VERSION)
#error "E2E_P01.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E_P01.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define E2E_START_SEC_CODE
#include "E2E_MemMap.h"
static E2E_SEC_CODE boolean
E2E_P01Valid(const E2E_P01ConfigType *config)
{
    const uint16 bits    = config->DataLength;
    const uint16 nibble  = config->DataIDNibbleOffset;
    const uint16 crc     = config->CRCOffset;
    const uint16 counter = config->CounterOffset;
    boolean      valid = (bits >= 16u) && (bits <= 256u) && ((bits % 8u) == 0u) && (crc < bits) && ((crc % 8u) == 0u) &&
        (counter < bits) && ((counter % 4u) == 0u) && ((counter / 8u) != (crc / 8u)) &&
        (config->MaxDeltaCounterInit <= 14u);
    if (config->DataIDMode == E2E_P01_DATAID_NIBBLE)
    {
        valid = valid && (config->DataID <= 4095u) && (nibble < bits) && ((nibble % 4u) == 0u) && (nibble != counter) &&
            ((nibble / 8u) != (crc / 8u));
    }
    else
    {
        valid = valid && (nibble == 0u) &&
            ((config->DataIDMode == E2E_P01_DATAID_BOTH) || (config->DataIDMode == E2E_P01_DATAID_ALT) ||
             ((config->DataIDMode == E2E_P01_DATAID_LOW) && (config->DataID <= 255u)));
    }
    return valid;
}

static E2E_SEC_CODE void
E2E_WriteNibble(uint8 *data, uint16 bit, uint8 value)
{
    const uint16 index = bit / 8u;
    const uint16 shift = bit % 8u;
    const uint32 mask  = (uint32)15u << shift;
    data[index]        = (uint8)(((uint32)data[index] & ~mask) | ((uint32)value << shift));
}

static E2E_SEC_CODE uint8
E2E_ReadNibble(const uint8 *data, uint16 bit)
{
    const uint16 shift = bit % 8u;
    return (uint8)(((uint32)data[bit / 8u] >> shift) & 15u);
}

static E2E_SEC_CODE uint8
E2E_P01Crc(const E2E_P01ConfigType *config, const uint8 *data, uint8 counter)
{
    const uint32 offset = config->CRCOffset / 8u;
    const uint32 length = config->DataLength / 8u;
    uint8        id[2]  = {(uint8)(config->DataID & 255u), (uint8)(config->DataID >> 8u)};
    uint32       count  = 2u;
    if (config->DataIDMode == E2E_P01_DATAID_NIBBLE)
    {
        id[1] = 0u;
    }
    else if (config->DataIDMode != E2E_P01_DATAID_BOTH)
    {
        count = 1u;
        if ((config->DataIDMode == E2E_P01_DATAID_ALT) && ((counter % 2u) != 0u))
        {
            id[0] = id[1];
        }
    }
    else
    { /* Both bytes in little endian order. */
    }
    /* Cancel the CRC library's start and final XOR (PRS figure 6.55). */
    uint8 value = Crc_CalculateCRC8(id, count, 255u, FALSE);
    if (offset != 0u)
    {
        value = Crc_CalculateCRC8(data, offset, value, FALSE);
    }
    if ((offset + 1u) < length)
    {
        value = Crc_CalculateCRC8(&data[offset + 1u], length - offset - 1u, value, FALSE);
    }
    return value ^ 255u;
}

E2E_SEC_CODE Std_ReturnType
E2E_P01ProtectInit(E2E_P01ProtectStateType *state)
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
E2E_P01Protect(const E2E_P01ConfigType *config, E2E_P01ProtectStateType *state, uint8 *data)
{
    Std_ReturnType result = E2E_E_OK;
    if ((state == NULL_PTR) || (config == NULL_PTR) || (data == NULL_PTR))
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else if (!E2E_P01Valid(config) || (state->Counter >= 15u))
    {
        result = E2E_E_INPUTERR_WRONG;
    }
    else
    {
        E2E_WriteNibble(data, config->CounterOffset, state->Counter);
        if (config->DataIDMode == E2E_P01_DATAID_NIBBLE)
        {
            E2E_WriteNibble(data, config->DataIDNibbleOffset, (uint8)(config->DataID >> 8u));
        }
        data[config->CRCOffset / 8u] = E2E_P01Crc(config, data, state->Counter);
        state->Counter               = (state->Counter + 1u) % 15u;
    }
    return result;
}

E2E_SEC_CODE Std_ReturnType
E2E_P01CheckInit(E2E_P01CheckStateType *state)
{
    Std_ReturnType result = E2E_E_OK;
    if (state == NULL_PTR)
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else
    {
        *state = (E2E_P01CheckStateType){
            .NewDataAvailable = TRUE,
            .WaitForFirstData = TRUE,
            .Status           = E2E_P01STATUS_NONEWDATA};
    }
    return result;
}

E2E_SEC_CODE Std_ReturnType
E2E_P01Check(const E2E_P01ConfigType *config, E2E_P01CheckStateType *state, const uint8 *data)
{
    Std_ReturnType result = E2E_E_OK;
    if ((state == NULL_PTR) || (config == NULL_PTR) || (data == NULL_PTR))
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else if (!E2E_P01Valid(config))
    {
        result = E2E_E_INPUTERR_WRONG;
    }
    else
    {
        uint8   counter = 0u;
        boolean correct = FALSE;
        if (state->NewDataAvailable)
        {
            counter = E2E_ReadNibble(data, config->CounterOffset);
            if (counter >= 15u)
            {
                /* PRS Figure 6.58: saturate MaxDeltaCounter before rejecting counter 0xF. */
                if (state->MaxDeltaCounter < 14u)
                {
                    state->MaxDeltaCounter++;
                }
                else
                {
                    state->MaxDeltaCounter = 14u;
                }
                result = E2E_E_INPUTERR_WRONG;
            }
            else
            {
                const uint8 crc = E2E_P01Crc(config, data, counter);
                correct         = data[config->CRCOffset / 8u] == crc;
                if (config->DataIDMode == E2E_P01_DATAID_NIBBLE)
                {
                    const uint8 nibble = E2E_ReadNibble(data, config->DataIDNibbleOffset);
                    correct            = correct && (nibble == (config->DataID >> 8u));
                }
            }
        }
        if (result == E2E_E_OK)
        {
            E2E_CheckSequence(
                state,
                counter,
                correct,
                14u,
                config->MaxDeltaCounterInit,
                config->MaxNoNewOrRepeatedData,
                config->SyncCounterInit);
        }
    }
    return result;
}

E2E_SEC_CODE E2E_PCheckStatusType
E2E_P01MapStatusToSM(Std_ReturnType result, E2E_P01CheckStatusType status, boolean profileBehavior)
{
    E2E_PCheckStatusType mapped = E2E_P_ERROR;
    if (result == E2E_E_OK)
    {
        switch (status)
        {
            case E2E_P01STATUS_OK:
            case E2E_P01STATUS_OKSOMELOST:
                mapped = E2E_P_OK;
                break;
            case E2E_P01STATUS_REPEATED:
                mapped = E2E_P_REPEATED;
                break;
            case E2E_P01STATUS_NONEWDATA:
                mapped = E2E_P_NONEWDATA;
                break;
            case E2E_P01STATUS_WRONGSEQUENCE:
                mapped = E2E_P_WRONGSEQUENCE;
                break;
            case E2E_P01STATUS_INITIAL:
                mapped = profileBehavior ? E2E_P_WRONGSEQUENCE : E2E_P_OK;
                break;
            case E2E_P01STATUS_SYNC:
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
