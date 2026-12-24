/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      NmStack_types.h
 *  @module    Nm  (BSW / Communication)
 *  @brief     Shared R24-11 network management types.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef NMSTACK_TYPES_H
#define NMSTACK_TYPES_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Nm_Version.h"

/* ============================================================================
 *  [02] PUBLIC TYPES
 * ============================================================================ */

/** Shared network management modes (SWS_Nm_00274). */
typedef enum
{
    NM_MODE_BUS_SLEEP,         /**< Physical network may sleep. */
    NM_MODE_PREPARE_BUS_SLEEP, /**< Awaiting expiry of the sleep timer. */
    NM_MODE_SYNCHRONIZE,       /**< Reserved for coordinated synchronization. */
    NM_MODE_NETWORK            /**< Communicating or preparing to release communication. */
} Nm_ModeType;

/** Shared network management states (SWS_Nm_00275). */
typedef enum
{
    NM_STATE_UNINIT            = 0, /**< Module has no selected configuration. */
    NM_STATE_BUS_SLEEP         = 1, /**< Waiting for network start. */
    NM_STATE_PREPARE_BUS_SLEEP = 2, /**< Awaiting the bus-sleep timer. */
    NM_STATE_READY_SLEEP       = 3, /**< Communicating without cyclic NM transmission. */
    NM_STATE_NORMAL_OPERATION  = 4, /**< Locally requested communication. */
    NM_STATE_REPEAT_MESSAGE    = 5, /**< Announcing the network or answering repeat requests. */
    NM_STATE_SYNCHRONIZE       = 6, /**< Reserved for coordinated synchronization. */
    NM_STATE_OFFLINE           = 7  /**< Reserved for a bus NM that supports offline. */
} Nm_StateType;

/** Network management provider (SWS_Nm_00276). */
typedef enum
{
    NM_BUSNM_CANNM,       /**< CAN. */
    NM_BUSNM_FRNM,        /**< FlexRay. */
    NM_BUSNM_UDPNM,       /**< UDP. */
    NM_BUSNM_GENERICNM,   /**< Configured generic provider. */
    NM_BUSNM_J1939NM,     /**< J1939 address claiming. */
    NM_BUSNM_LOCALNM,     /**< Local coordination. */
    NM_BUSNM_UNDEF = 0xff /**< No provider assigned. */
} Nm_BusNmType;

#endif
