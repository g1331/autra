/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Can_CfgTypes.h
 *  @module    Can  (MCAL)
 *  @brief     Hardware-specific configuration for the controlled host CAN
 *             target.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CAN_CFGTYPES_H
#define CAN_CFGTYPES_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Can_Version.h"
#include "Can_GeneralTypes.h"
#include "Platform_Types.h"
#include "Ecu_Status.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CAN_AR_RELEASE_MAJOR_VERSION) || !defined(CAN_AR_RELEASE_MINOR_VERSION)
#error "Can_CfgTypes.h -> Can_GeneralTypes.h: missing AUTOSAR release"
#elif (CAN_AR_RELEASE_MAJOR_VERSION != 4U) || (CAN_AR_RELEASE_MINOR_VERSION != 10U)
#error "Can_CfgTypes.h -> Can_GeneralTypes.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(PLATFORM_AR_RELEASE_MAJOR_VERSION) || !defined(PLATFORM_AR_RELEASE_MINOR_VERSION)
#error "Can_CfgTypes.h -> Platform_Types.h: missing AUTOSAR release"
#elif (PLATFORM_AR_RELEASE_MAJOR_VERSION != 4U) || (PLATFORM_AR_RELEASE_MINOR_VERSION != 10U)
#error "Can_CfgTypes.h -> Platform_Types.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define CAN_HOH_ID_STANDARD 0u /**< Standard identifiers. */
#define CAN_HOH_ID_EXTENDED 1u /**< Extended identifiers. */
#define CAN_HOH_ID_MIXED    2u /**< Standard and extended identifiers. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** @brief Host callback that emits one CAN frame.
 * @param[in] id Encoded CAN identifier.
 * @param[in] dlc Number of valid bytes in data, 0 to 64.
 * @param[in] data Frame buffer with dlc valid bytes.
 * @return Host transmission status.
 */
typedef Ecu_StatusType (*Can_TxSinkType)(uint32 id, uint8 dlc, const uint8 *data);

/** One selectable nominal rate. */
typedef struct
{
    uint16 id;      /**< CanControllerBaudRateConfigID. */
    uint32 bitrate; /**< Nominal bits per second. */
} Can_BaudrateType;

/** One generated CanController and its explicit CanIf binding. */
typedef struct
{
    uint8                   controller;      /**< Driver controller identifier. */
    uint8                   can_if;          /**< CanIf controller used in callbacks. */
    uint32                  nominal_bitrate; /**< Configured nominal rate in bit/s. */
    uint32                  data_bitrate;    /**< Configured FD rate in bit/s, zero for Classical. */
    boolean                 brs;             /**< Select FD data bitrate on transmission. */
    const Can_BaudrateType *rates;           /**< Selectable nominal rates. */
    uint32                  rate_count;      /**< Number of rate entries. */
} Can_ControllerConfigType;

/** One configured hardware object in the driver's shared handle namespace. */
typedef struct
{
    Can_HwHandleType handle;     /**< Configured driver HOH identifier. */
    uint8            controller; /**< Owning driver controller identifier. */
    uint8            format;     /**< Configured CAN_HOH_ID_* acceptance. */
    boolean          receive;    /**< TRUE for an HRH, FALSE for an HTH. */
    uint8            fd_padding; /**< Wire padding for an FD transmit object. */
} Can_HohConfigType;

/** @brief Implementation-specific Can_Init data for the host target (SWS_Can_00413). */
typedef struct
{
    /** Synchronous sink for each frame; NULL selects the linked queued adapter. Set by the
     * generated host configuration, no ECUC parameter. */
    Can_TxSinkType                  sink;
    uint32                          nominal_bitrate; /**< CanControllerBaudRate in bits per second. */
    uint32                          data_bitrate; /**< CanControllerFdBaudRate in bits per second; zero disables FD. */
    boolean                         brs; /**< CanControllerTxBitRateSwitch; TRUE selects the data bitrate for FD Tx. */
    uint8                           fd_padding;       /**< CanFdPaddingValue of the transmit HOH. */
    const Can_ControllerConfigType *controllers;      /**< Generated controller rows. */
    uint16                          controller_count; /**< Number of controller rows. */
    const Can_HohConfigType        *hardware;         /**< Generated hardware objects. */
    uint32                          hardware_count;   /**< Number of hardware objects. */
} Can_ConfigType;

#endif
