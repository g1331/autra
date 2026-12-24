/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_Status.h
 *  @module    Ecu  (Host / Simulation Adapter)
 *  @brief     Status codes shared by the host runtime.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ECU_STATUS_H
#define ECU_STATUS_H

/* ============================================================================
 *  [01] PUBLIC TYPES
 * ============================================================================ */

/** @brief Result codes used by the host virtual ECU runtime. */
typedef enum
{
    ECU_OK = 0,           /**< Operation completed. */
    ECU_ERR_CONFIG,       /**< Generated configuration is invalid or unsupported. */
    ECU_ERR_SIGNAL_ID,    /**< Signal identifier is unknown. */
    ECU_ERR_SIGNAL_VALUE, /**< Signal value does not fit its configured width. */
    ECU_ERR_DIRECTION,    /**< Frame direction does not permit the operation. */
    ECU_ERR_FRAME_ID,     /**< CAN identifier is invalid or unknown. */
    ECU_ERR_FRAME_DLC,    /**< CAN payload length is invalid. */
    ECU_ERR_CONTROLLER,   /**< Virtual CAN controller cannot transmit or receive. */
    ECU_ERR_TIME,         /**< Host clock moved backward or exceeded a limit. */
    ECU_ERR_TP_SEQUENCE,  /**< Transport sequence number is invalid. */
    ECU_ERR_TP_TIMEOUT,   /**< Transport timing limit expired. */
    ECU_ERR_TP_LENGTH,    /**< Transport payload length is invalid. */
    ECU_ERR_TP_FLOW,      /**< Transport flow-control exchange failed. */
    ECU_ERR_TP_BUSY,      /**< Transport channel is already occupied. */
    ECU_ERR_IO,           /**< Host input or output operation failed. */
    ECU_ERR_NVM,          /**< Host DTC persistence operation failed. */
    ECU_ERR_CAN_BUSY      /**< Host CAN transmit object has no free slot. */
} Ecu_StatusType;

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

/** @brief Return a stable text name for a host status code.
 * @param[in] status Status value to describe.
 * @return Static text owned by the runtime.
 * Preconditions: None; unknown codes map to INTERNAL.
 * Context: Any context, including inside exclusive areas.
 * Reentrancy: Reentrant; immutable literals only.
 * Ownership: Returned string is runtime-owned static storage; caller must not free or modify it.
 */
static inline const char *
Ecu_StatusName(Ecu_StatusType status)
{
    const char *name;
    switch (status)
    {
        case ECU_OK:
            name = "OK";
            break;
        case ECU_ERR_CONFIG:
            name = "CONFIG";
            break;
        case ECU_ERR_SIGNAL_ID:
            name = "SIGNAL_ID";
            break;
        case ECU_ERR_SIGNAL_VALUE:
            name = "SIGNAL_VALUE";
            break;
        case ECU_ERR_DIRECTION:
            name = "DIRECTION";
            break;
        case ECU_ERR_FRAME_ID:
            name = "FRAME_ID";
            break;
        case ECU_ERR_FRAME_DLC:
            name = "FRAME_DLC";
            break;
        case ECU_ERR_CONTROLLER:
            name = "CONTROLLER";
            break;
        case ECU_ERR_TIME:
            name = "TIME";
            break;
        case ECU_ERR_TP_SEQUENCE:
            name = "TP_SEQUENCE";
            break;
        case ECU_ERR_TP_TIMEOUT:
            name = "TP_TIMEOUT";
            break;
        case ECU_ERR_TP_LENGTH:
            name = "TP_LENGTH";
            break;
        case ECU_ERR_TP_FLOW:
            name = "TP_FLOW";
            break;
        case ECU_ERR_TP_BUSY:
            name = "TP_BUSY";
            break;
        case ECU_ERR_IO:
            name = "IO";
            break;
        case ECU_ERR_NVM:
            name = "NVM";
            break;
        case ECU_ERR_CAN_BUSY:
            name = "CAN_BUSY";
            break;
        default:
            name = "INTERNAL";
            break;
    }
    return name;
}

#endif
