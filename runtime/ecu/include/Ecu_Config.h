/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_Config.h
 *  @module    Ecu  (ECU / Host Target)
 *  @brief     Generated from the selected source contract.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ECU_CONFIG_H
#define ECU_CONFIG_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Can_CfgTypes.h"

/* ============================================================================
 *  [02] PUBLIC TYPES
 * ============================================================================ */

/** Host transmission completion policy selected by the target. */
typedef enum
{
    ECU_TX_SYNCHRONOUS = 0, /**< Complete in the lower transmit call. */
    ECU_TX_QUEUED      = 1  /**< Complete through the queued host polling path. */
} EcuTxConfirmation;

/** Driver admission for a host frame, on the configured controller and outside exclusive areas. */
typedef Ecu_StatusType (
    *EcuHostIngressType)(uint8 controller, uint32 id, uint8 dlc, const uint8 *data);

/** Immutable generated target policy. */
typedef struct
{
    EcuTxConfirmation     tx_confirmation; /**< Completion path; fixed for this ECU lifetime. */
    const Can_ConfigType *can_config;      /**< Driver configuration shared with host admission. */
    EcuHostIngressType    ingress;         /**< Selected host frame admission operation. */
} EcuPolicyConfig;

/* ============================================================================
 *  [03] PUBLIC DATA
 * ============================================================================ */

extern const EcuPolicyConfig Ecu_Policy;

#endif
