/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_HostPolicyTypes.h
 *  @module    Ecu  (ECU / Host Target)
 *  @brief     Policy row types used by the ECU target and its host
 *             configuration.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ECU_HOST_POLICY_TYPES_H
#define ECU_HOST_POLICY_TYPES_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Can_GeneralTypes.h"
#include "Ecu_ProfileConfig.h"
#include <stdint.h>
#if (ECU_CANSM_ENABLED == STD_ON)
#include "ComM.h"
#endif

/* ============================================================================
 *  [02] PRIVATE TYPES
 * ============================================================================ */

/** One route used to admit native CAN traffic. */
typedef struct
{
    Can_IdType id;       /**< Encoded configured identifier. */
    uint8      channel;  /**< Driver controller for this endpoint. */
    uint8      length;   /**< Configured payload length. */
    boolean    receive;  /**< TRUE for an admissible Rx endpoint. */
    boolean    dual;     /**< TRUE for Classical and FD with the same format. */
    boolean    variable; /**< TRUE for a variable-length CanTp FD endpoint. */
} Ecu_HostFramePolicyType;

#if (ECU_CANSM_ENABLED == STD_ON)
/** One binding between a native CAN controller and its ComM network. */
typedef struct
{
    NetworkHandleType   network; /**< ComM channel. */
    uint8_t             driver;  /**< CAN controller used by native commands. */
    uint8_t             can_if;  /**< Abstract CanIf controller for status. */
    ComM_UserHandleType user;    /**< Dedicated single-channel user, or COMM_NOT_USED_USER_ID. */
    boolean             nm;      /**< TRUE when Nm owns the network. */
} Ecu_HostNetworkType;
#if (ECU_CANNM_ENABLED == STD_ON) || (ECU_OSEKNM_ENABLED == STD_ON)
/** Receive matching rule for host NM wake-up aligned with CanIf_RxFilterKindType. */
typedef enum
{
    ECU_HOST_NM_WAKE_EXACT = 0u,
    ECU_HOST_NM_WAKE_RANGE = 1u,
    ECU_HOST_NM_WAKE_MASK  = 2u
} Ecu_HostNmWakeFilterType;

/** One received NM frame or range/mask filter that can wake a network. */
typedef struct
{
    uint32_t                 id;      /**< Encoded NM receive CAN identifier (base ID for range/mask). */
    uint32_t                 limit;   /**< Upper raw CAN ID for range, fixed-bit mask for mask, or 0 for exact. */
    Ecu_HostNmWakeFilterType filter;  /**< Match rule aligned with CanIf_RxFilterType. */
    uint8_t                  driver;  /**< Native driver controller owning the route. */
    NetworkHandleType        network; /**< Associated ComM network. */
} Ecu_HostNmWakeType;
#endif
#endif

#endif
