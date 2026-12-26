/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      E2E_Internal.h
 *  @module    E2E  (BSW / Library)
 *  @brief     Common P01/P02 receiver transition.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef E2E_INTERNAL_H
#define E2E_INTERNAL_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "E2E.h"

/* ============================================================================
 *  [02] PRIVATE FUNCTIONS
 * ============================================================================ */

#define E2E_START_SEC_CODE
#include "E2E_MemMap.h"
E2E_SEC_CODE void E2E_CheckSequence(
    E2E_P01CheckStateType *state,
    uint8                  counter,
    boolean                correct,
    uint8                  limit,
    uint8                  deltaInit,
    uint8                  maxQuiet,
    uint8                  syncInit);
#define E2E_STOP_SEC_CODE
#include "E2E_MemMap.h"
#endif
