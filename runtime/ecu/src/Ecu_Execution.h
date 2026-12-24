/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_Execution.h
 *  @module    Ecu  (ECU / Host Target)
 *  @brief     Generated from the selected source contract.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ECU_EXECUTION_H
#define ECU_EXECUTION_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Ecu_Config.h"
#include "Can_Host.h"

/* ============================================================================
 *  [02] PRIVATE FUNCTIONS
 * ============================================================================ */

Ecu_StatusType Ecu_ExecutionTransmit(
    Can_TxSinkType sink,
    uint8          controller,
    PduIdType      handle,
    uint32_t       id,
    uint8_t        dlc,
    const uint8_t *data,
    boolean        brs,
    uint32         data_phase_bitrate);

#endif
