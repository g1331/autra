/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_Execution.c
 *  @module    Ecu  (ECU / Host Target)
 *  @brief     Forward ECU transmission to the controlled target.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Ecu_Execution.h"
#include "Ecu_Target.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

Ecu_StatusType
Ecu_ExecutionTransmit(
    Can_TxSinkType sink,
    uint8          controller,
    PduIdType      handle,
    uint32_t       id,
    uint8_t        dlc,
    const uint8_t *data,
    boolean        brs,
    uint32         data_phase_bitrate)
{
    (void)sink;
    return Ecu_TargetEnqueueTransmit(controller, handle, id, dlc, data, brs, data_phase_bitrate);
}
