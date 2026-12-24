/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      E2E_SM.c
 *  @module    E2E  (BSW / Library)
 *  @brief     E2E SM communication protection.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "E2E.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(E2E_AR_RELEASE_MAJOR_VERSION) || !defined(E2E_AR_RELEASE_MINOR_VERSION)
#error "E2E_SM.c -> E2E.h: missing AUTOSAR release"
#elif (E2E_AR_RELEASE_MAJOR_VERSION != 4U) || (E2E_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E_SM.c -> E2E.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "E2E_SM.c -> E2E_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "E2E_SM.c -> E2E_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define E2E_START_SEC_CODE
#include "E2E_MemMap.h"

static E2E_CODE boolean E2E_ValidWindows(const E2E_SMConfigType *config)
{
    return (config->WindowSizeInit != 0u) && (config->WindowSizeInvalid != 0u) &&
        (config->WindowSizeInit <= config->WindowSizeValid) &&
        (config->WindowSizeInvalid <= config->WindowSizeValid) &&
        (config->MinOkStateInit <= config->WindowSizeInit) &&
        (config->MinOkStateValid <= config->WindowSizeValid) &&
        (config->MinOkStateInvalid <= config->WindowSizeInvalid);
}

static E2E_CODE void E2E_Clear(E2E_SMCheckStateType *state, uint8 size)
{
    for (uint8 i = 0u; i < size; i++)
    {
        state->ProfileStatusWindow[i] = (uint8)E2E_P_NOTAVAILABLE;
    }
    state->WindowTopIndex  = 0u;
    state->OkCount         = 0u;
    state->ErrorCount      = 0u;
    state->NoDataInitCount = 0u;
}

E2E_CODE Std_ReturnType E2E_SMCheckInit(E2E_SMCheckStateType *state, const E2E_SMConfigType *config)
{
    Std_ReturnType result = E2E_E_OK;
    if ((state == NULL_PTR) || (config == NULL_PTR) || (state->ProfileStatusWindow == NULL_PTR))
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else if (!E2E_ValidWindows(config))
    {
        result = E2E_E_INPUTERR_WRONG;
    }
    else
    {
        E2E_Clear(state, config->WindowSizeValid);
        state->SMState = E2E_SM_NODATA;
    }
    return result;
}

static E2E_CODE uint8 E2E_Window(const E2E_SMConfigType *config, E2E_SMStateType phase)
{
    return (phase == E2E_SM_INIT)
        ? config->WindowSizeInit
        : ((phase == E2E_SM_INVALID) ? config->WindowSizeInvalid : config->WindowSizeValid);
}

static E2E_CODE void E2E_Add(
    E2E_PCheckStatusType    status,
    const E2E_SMConfigType *config,
    E2E_SMCheckStateType   *state,
    uint8                   size)
{
    uint8 index                       = state->WindowTopIndex;
    state->ProfileStatusWindow[index] = (uint8)status;
    if (config->transitToInvalidExtended &&
        ((state->SMState == E2E_SM_NODATA) || (state->SMState == E2E_SM_INIT)))
    {
        state->NoDataInitCount++;
    }
    if (state->SMState != E2E_SM_NODATA)
    {
        state->OkCount    = 0u;
        state->ErrorCount = 0u;
        for (uint8 i = 0u; i < size; i++)
        {
            const uint8 value = state->ProfileStatusWindow[index];
            if (value == (uint8)E2E_P_OK)
            {
                state->OkCount++;
            }
            if (value == (uint8)E2E_P_ERROR)
            {
                state->ErrorCount++;
            }
            if (index == 0u)
            {
                index = config->WindowSizeValid;
            }
            index--;
        }
        state->WindowTopIndex = (state->WindowTopIndex + 1u) % config->WindowSizeValid;
    }
}

static E2E_CODE E2E_SMStateType E2E_Next(
    E2E_PCheckStatusType        status,
    const E2E_SMConfigType     *config,
    const E2E_SMCheckStateType *state)
{
    E2E_SMStateType next = state->SMState;
    switch (next)
    {
        case E2E_SM_NODATA:
            if (config->transitToInvalidExtended &&
                (state->NoDataInitCount >= config->WindowSizeInit))
            {
                next = E2E_SM_INVALID;
            }
            else if ((status != E2E_P_ERROR) && (status != E2E_P_NONEWDATA))
            {
                next = E2E_SM_INIT;
            }
            else
            { /* Still awaiting the first frame. */
            }
            break;
        case E2E_SM_INIT:
            if ((state->ErrorCount > config->MaxErrorStateInit) ||
                (config->transitToInvalidExtended &&
                 ((state->OkCount + config->WindowSizeInit - state->NoDataInitCount) <
                  config->MinOkStateInit)))
            {
                next = E2E_SM_INVALID;
            }
            else if (state->OkCount >= config->MinOkStateInit)
            {
                next = E2E_SM_VALID;
            }
            else
            { /* More observations needed. */
            }
            break;
        case E2E_SM_VALID:
            if ((state->ErrorCount > config->MaxErrorStateValid) ||
                (state->OkCount < config->MinOkStateValid))
            {
                next = E2E_SM_INVALID;
            }
            break;
        case E2E_SM_INVALID:
            if ((state->ErrorCount <= config->MaxErrorStateInvalid) &&
                (state->OkCount >= config->MinOkStateInvalid))
            {
                next = E2E_SM_VALID;
            }
            break;
        default:
            break;
    }
    return next;
}

E2E_CODE Std_ReturnType E2E_SMCheck(
    E2E_PCheckStatusType    status,
    const E2E_SMConfigType *config,
    E2E_SMCheckStateType   *state)
{
    Std_ReturnType result = E2E_E_OK;
    if ((state == NULL_PTR) || (config == NULL_PTR))
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else if (state->SMState == E2E_SM_DEINIT)
    {
        result = E2E_E_WRONGSTATE;
    }
    else if (state->ProfileStatusWindow == NULL_PTR)
    {
        result = E2E_E_INPUTERR_NULL;
    }
    else if (
        !E2E_ValidWindows(config) || (state->WindowTopIndex >= config->WindowSizeValid) ||
        (status > E2E_P_NONEWDATA) || (state->SMState > E2E_SM_INVALID))
    {
        result = E2E_E_INPUTERR_WRONG;
    }
    else
    {
        const uint8 capacity = config->WindowSizeValid;
        const uint8 size     = E2E_Window(config, state->SMState);
        E2E_Add(status, config, state, size);
        const E2E_SMStateType next = E2E_Next(status, config, state);
        if ((next != state->SMState) &&
            ((next == E2E_SM_INIT) || ((next == E2E_SM_INVALID) && config->ClearToInvalid)))
        {
            E2E_Clear(state, capacity);
        }
        else if ((next == E2E_SM_INVALID) && (state->SMState == next) && (status == E2E_P_ERROR))
        {
            E2E_Clear(state, capacity);
        }
        else if (size < E2E_Window(config, next))
        {
            /* Keep only the samples observed in the smaller window. */
            uint8 index = state->WindowTopIndex;
            for (uint8 i = size; i < capacity; i++)
            {
                state->ProfileStatusWindow[index] = (uint8)E2E_P_NOTAVAILABLE;
                index                             = (index + 1u) % capacity;
            }
        }
        else
        { /* Preserve the ring for the next check. */
        }
        state->SMState = next;
    }
    return result;
}

#define E2E_STOP_SEC_CODE
#include "E2E_MemMap.h"
