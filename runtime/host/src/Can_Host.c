/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Can_Host.c
 *  @module    Can  (Host / Simulation Adapter)
 *  @brief     Host-facing Can_Host entry points forwarding to the private
 *             driver operations.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Can_Internal.h"
#include "Autra_CanHelpers.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define CAN_START_SEC_CODE
#include "Can_MemMap.h"
CAN_SEC_CODE Ecu_StatusType
Can_HostFlush(void)
{
    return Can_InternalHostFlush();
}

CAN_SEC_CODE uint64_t
Can_HostTransmitToken(void)
{
    return Can_InternalHostTransmitToken();
}

CAN_SEC_CODE Std_ReturnType
Can_HostCompleteTransmit(PduIdType handle, uint64_t token)
{
    return Can_InternalHostCompleteTransmit(handle, token);
}

CAN_SEC_CODE Ecu_StatusType
Can_Inject(uint32_t id, uint8_t dlc, const uint8_t *data, uint64_t now_ms)
{
    uint8        short_frame[AUTRA_CAN_CLASSICAL_MAX_LENGTH] = {0};
    const uint8 *driver_data                                 = data;
    /* The host caller supplies only the stated bytes. The driver takes at least eight. */
    if ((data != NULL_PTR) && (dlc < AUTRA_CAN_CLASSICAL_MAX_LENGTH))
    {
        for (uint8 i = 0u; i < dlc; ++i)
        {
            short_frame[i] = data[i];
        }
        driver_data = short_frame;
    }
    return Can_InternalInject(id, dlc, driver_data, now_ms);
}
#define CAN_STOP_SEC_CODE
#include "Can_MemMap.h"
