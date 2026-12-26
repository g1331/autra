/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dio.h
 *  @module    Dio  (MCAL)
 *  @brief     Digital Input/Output (Dio) MCAL driver interface (R24-11
 *             SWS_DIODriver).
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef DIO_H
#define DIO_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Dio_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DIO_AR_RELEASE_MAJOR_VERSION) || !defined(DIO_AR_RELEASE_MINOR_VERSION)
#error "Dio.h -> Dio_Version.h: missing AUTOSAR release"
#elif (DIO_AR_RELEASE_MAJOR_VERSION != 4U) || (DIO_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dio.h -> Dio_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Dio.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dio.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Dio.h -> Dio_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dio.h -> Dio_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/* Development errors (SWS_Dio_00175). */
#define DIO_E_PARAM_INVALID_CHANNEL_ID 0x0Au /**< Invalid DIO channel identifier passed. */
#define DIO_E_PARAM_INVALID_PORT_ID    0x14u /**< Invalid DIO port identifier passed. */
#define DIO_E_PARAM_INVALID_GROUP      0x1Fu /**< Invalid or NULL DIO channel group passed. */
#define DIO_E_PARAM_POINTER            0x20u /**< NULL pointer passed to Dio_GetVersionInfo. */

/* Static driver capacity bounds for virtual port and channel tables. */
#define DIO_MAX_PORTS    16u /**< Maximum configured DIO ports supported by this driver. */
#define DIO_MAX_CHANNELS 64u /**< Maximum configured DIO channels supported by this driver. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Numeric identifier of a DIO channel (SWS_Dio_00182). */
typedef uint32 Dio_ChannelType;

/** Numeric identifier of a DIO port (SWS_Dio_00183). */
typedef uint32 Dio_PortType;

/** Possible logic levels of a DIO channel: STD_LOW or STD_HIGH (SWS_Dio_00185). */
typedef uint8 Dio_LevelType;

/** Value of all pins in a DIO port (SWS_Dio_00186). */
typedef uint32 Dio_PortLevelType;

/** Specification of a contiguous subset of pins within one DIO port (SWS_Dio_00184). */
typedef struct
{
    uint32       mask;   /**< Bit mask selecting port pins belonging to the channel group. */
    uint8        offset; /**< Bit offset from LSB of the port (0..31). */
    Dio_PortType port;   /**< Owning DIO port identifier. */
} Dio_ChannelGroupType;

/** Static descriptor of one configured DIO port. */
typedef struct
{
    Dio_PortType port_id; /**< Configured DioPortId value. */
} Dio_PortConfigType;

/** Static descriptor of one configured DIO channel mapped to a port bit. */
typedef struct
{
    Dio_ChannelType channel_id;   /**< Configured DioChannelId value. */
    Dio_PortType    port_id;      /**< Owning DioPortId value. */
    uint8           bit_position; /**< Bit index within the owning port (0..31). */
} Dio_ChannelConfigType;

/** Immutable pre-compile configuration set for the Dio driver. */
typedef struct
{
    const Dio_PortConfigType    *ports;            /**< Array of port_count port descriptors. */
    uint32                       port_count;       /**< Number of configured ports (<= DIO_MAX_PORTS). */
    const Dio_ChannelConfigType *channels;         /**< Array of channel_count channel descriptors. */
    uint32                       channel_count;    /**< Number of configured channels (<= DIO_MAX_CHANNELS). */
    boolean                      dev_error_detect; /**< TRUE when DioDevErrorDetect is enabled. */
    boolean                      flip_channel_api; /**< TRUE when DioFlipChannelApi is enabled. */
    boolean                      version_info_api; /**< TRUE when DioVersionInfoApi is enabled. */
} Dio_ConfigType;

/* ============================================================================
 *  [05] PUBLIC DATA
 * ============================================================================ */

#define DIO_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dio_MemMap.h"
/** Active pre-compile Dio configuration provided by Dio_PBcfg.c or test fixture. */
extern const DIO_SEC_CONFIG_DATA Dio_ConfigType Dio_Config;
#define DIO_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Dio_MemMap.h"

/* ============================================================================
 *  [06] PUBLIC API
 * ============================================================================ */

#define DIO_START_SEC_CODE
#include "Dio_MemMap.h"

/** Return the version information of the Dio module (SWS_Dio_00139).
 * @param[out] VersionInfo Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable at any time.
 * Context: Any context outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns VersionInfo; no pointer is retained.
 */
DIO_SEC_CODE void Dio_GetVersionInfo(Std_VersionInfoType *VersionInfo);

/** Read the logic level of a single DIO channel (SWS_Dio_00133).
 * @param[in] ChannelId Configured numeric DIO channel identifier.
 * @return STD_HIGH or STD_LOW for a valid channel, or STD_LOW on invalid ChannelId.
 * Preconditions: ChannelId is defined in Dio_Config.
 * Context: Task or ISR outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
DIO_SEC_CODE Dio_LevelType Dio_ReadChannel(Dio_ChannelType ChannelId);

/** Set the logic level of a single DIO channel (SWS_Dio_00134).
 * @param[in] ChannelId Configured numeric DIO channel identifier.
 * @param[in] Level Target logic level (STD_LOW or STD_HIGH).
 * @par Return
 * None.
 * Preconditions: ChannelId is defined in Dio_Config.
 * Context: Task or ISR outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
DIO_SEC_CODE void Dio_WriteChannel(Dio_ChannelType ChannelId, Dio_LevelType Level);

/** Flip the logic level of a DIO channel and return the resulting level (SWS_Dio_00190).
 * @param[in] ChannelId Configured numeric DIO channel identifier.
 * @return New channel logic level (STD_HIGH or STD_LOW), or STD_LOW on invalid ChannelId.
 * Preconditions: ChannelId is defined in Dio_Config and flip_channel_api is enabled.
 * Context: Task or ISR outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
DIO_SEC_CODE Dio_LevelType Dio_FlipChannel(Dio_ChannelType ChannelId);

/** Read the combined bit level of all pins in a DIO port (SWS_Dio_00135).
 * @param[in] PortId Configured numeric DIO port identifier.
 * @return Current port bitmask, or 0u when PortId is invalid.
 * Preconditions: PortId is defined in Dio_Config.
 * Context: Task or ISR outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
DIO_SEC_CODE Dio_PortLevelType Dio_ReadPort(Dio_PortType PortId);

/** Write the combined bit level of all pins in a DIO port (SWS_Dio_00136).
 * @param[in] PortId Configured numeric DIO port identifier.
 * @param[in] Level Bitmask written to the port latch.
 * @par Return
 * None.
 * Preconditions: PortId is defined in Dio_Config.
 * Context: Task or ISR outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
DIO_SEC_CODE void Dio_WritePort(Dio_PortType PortId, Dio_PortLevelType Level);

/** Read the shifted bit subset selected by a DIO channel group (SWS_Dio_00137).
 * @param[in] ChannelGroupIdPtr Pointer to an immutable channel group descriptor.
 * @return Masked and right-shifted group value, or 0u when the group is invalid.
 * Preconditions: ChannelGroupIdPtr is non-NULL with a configured port, non-zero mask, offset < 32.
 * Context: Task or ISR outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns ChannelGroupIdPtr; no pointer is retained.
 */
DIO_SEC_CODE Dio_PortLevelType Dio_ReadChannelGroup(const Dio_ChannelGroupType *ChannelGroupIdPtr);

/** Write a shifted bit subset selected by a DIO channel group (SWS_Dio_00138).
 * @param[in] ChannelGroupIdPtr Pointer to an immutable channel group descriptor.
 * @param[in] Level Unshifted group value written into the masked port bits.
 * @par Return
 * None.
 * Preconditions: ChannelGroupIdPtr is non-NULL with a configured port, non-zero mask, offset < 32.
 * Context: Task or ISR outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns ChannelGroupIdPtr; no pointer is retained.
 */
DIO_SEC_CODE void Dio_WriteChannelGroup(const Dio_ChannelGroupType *ChannelGroupIdPtr, Dio_PortLevelType Level);

#define DIO_STOP_SEC_CODE
#include "Dio_MemMap.h"

#endif
