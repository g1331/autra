/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinTrcv.h
 *  @module    LinTrcv  (BSW / Communication)
 *  @brief     LIN Transceiver Driver (LinTrcv) public state machine interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef LINTRCV_H
#define LINTRCV_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "LinTrcv_Version.h"
#include "Lin_GeneralTypes.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LIN_AR_RELEASE_MAJOR_VERSION) || !defined(LIN_AR_RELEASE_MINOR_VERSION)
#error "LinTrcv.h -> Lin_GeneralTypes.h: missing AUTOSAR release"
#elif (LIN_AR_RELEASE_MAJOR_VERSION != 4U) || (LIN_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinTrcv.h -> Lin_GeneralTypes.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "LinTrcv.h -> LinTrcv_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinTrcv.h -> LinTrcv_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define LINTRCV_MAX_CHANNELS 8u /**< Maximum configured LIN transceiver channels. */

/* Development errors (SWS_LinTrcv_00050). */
#define LINTRCV_E_INVALID_LIN_NETWORK 0x01u /**< Invalid LIN transceiver network ID. */
#define LINTRCV_E_PARAM_POINTER       0x02u /**< Null pointer argument passed to API. */
#define LINTRCV_E_UNINIT              0x11u /**< API called before LinTrcv_Init. */
#define LINTRCV_E_TRCV_NOT_SLEEP      0x21u /**< SLEEP mode required for this operation. */
#define LINTRCV_E_TRCV_NOT_NORMAL     0x22u /**< NORMAL mode required for this operation. */
#define LINTRCV_E_INVALID_TRCV_OPMODE 0x25u /**< Invalid LinTrcv_TrcvModeType value. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Optional wakeup event notification callback (compatible with EcuM_SetWakeupEvent). */
typedef void (*LinTrcv_WakeupNotificationType)(uint32 WakeupSource);

/** Immutable configuration for one LIN transceiver channel. */
typedef struct
{
    uint8                          channel_id;          /**< Configured LinTrcvChannelId. */
    boolean                        channel_used;        /**< TRUE when channel is active. */
    boolean                        wakeup_by_bus_used;  /**< TRUE when bus wakeup is enabled. */
    uint32                         wakeup_source_mask;  /**< Associated EcuM wakeup bitmask. */
    LinTrcv_WakeupNotificationType wakeup_notification; /**< Optional EcuM callback, or NULL_PTR. */
} LinTrcv_ChannelConfigType;

/** Immutable configuration set passed to LinTrcv_Init (SWS_LinTrcv_00167). */
typedef struct
{
    const LinTrcv_ChannelConfigType *channels;         /**< Array of channel_count descriptors. */
    uint8                            channel_count;    /**< Number of configured channels (1..8). */
    boolean                          dev_error_detect; /**< TRUE when DET reporting is enabled. */
    boolean                          wakeup_support;   /**< TRUE when LinTrcvWakeUpSupport is enabled. */
} LinTrcv_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define LINTRCV_START_SEC_CODE
#include "LinTrcv_MemMap.h"

/** Initialize the LinTrcv driver and place channels into SLEEP mode (SWS_LinTrcv_00001).
 * @param[in] ConfigPtr Immutable configuration set borrowed for the active driver lifetime.
 * @par Return
 * None.
 * Preconditions: ConfigPtr is non-NULL with valid unique channel IDs.
 * Context: Startup, outside LinTrcv exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The driver borrows ConfigPtr and its channel array.
 */
LINTRCV_SEC_CODE void LinTrcv_Init(const LinTrcv_ConfigType *ConfigPtr);

/** Return the version information of the LinTrcv module (SWS_LinTrcv_00008).
 * @param[out] versioninfo Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable before or after initialization.
 * Context: Any context outside LinTrcv exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns versioninfo; no pointer is retained.
 */
LINTRCV_SEC_CODE void LinTrcv_GetVersionInfo(Std_VersionInfoType *versioninfo);

/** Transition the addressed LIN transceiver channel to a new operating mode (SWS_LinTrcv_00002).
 * @param[in] LinNetwork Configured numeric LIN transceiver channel identifier.
 * @param[in] OpMode Requested mode (NORMAL, STANDBY, or SLEEP).
 * @return E_OK on valid transition, or E_NOT_OK on uninit, invalid channel, or invalid mode.
 * Preconditions: Driver is initialized.
 * Context: LinIf or mode manager, outside LinTrcv exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: No caller storage is retained.
 */
LINTRCV_SEC_CODE Std_ReturnType LinTrcv_SetOpMode(uint8 LinNetwork, LinTrcv_TrcvModeType OpMode);

/** Read the current operating mode of the addressed LIN transceiver channel (SWS_LinTrcv_00005).
 * @param[in] LinNetwork Configured numeric LIN transceiver channel identifier.
 * @param[out] OpMode Caller-owned destination written only on E_OK.
 * @return E_OK on success, or E_NOT_OK on uninit, invalid channel, or NULL pointer.
 * Preconditions: Driver is initialized.
 * Context: Any task or callback outside LinTrcv exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns OpMode; no pointer is retained.
 */
LINTRCV_SEC_CODE Std_ReturnType LinTrcv_GetOpMode(uint8 LinNetwork, LinTrcv_TrcvModeType *OpMode);

/** Read the most recently detected wakeup reason of the addressed channel (SWS_LinTrcv_00007).
 * @param[in] LinNetwork Configured numeric LIN transceiver channel identifier.
 * @param[out] Reason Caller-owned destination written only on E_OK.
 * @return E_OK on success, or E_NOT_OK on uninit, invalid channel, or NULL pointer.
 * Preconditions: Driver is initialized.
 * Context: Any task or callback outside LinTrcv exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns Reason; no pointer is retained.
 */
LINTRCV_SEC_CODE Std_ReturnType LinTrcv_GetBusWuReason(uint8 LinNetwork, LinTrcv_TrcvWakeupReasonType *Reason);

/** Enable, disable, or clear wakeup notification handling on a channel (SWS_LinTrcv_00009).
 * @param[in] LinNetwork Configured numeric LIN transceiver channel identifier.
 * @param[in] TrcvWakeupMode Requested wakeup mode (ENABLE, DISABLE, or CLEAR).
 * @return E_OK on success, or E_NOT_OK on uninit, invalid channel, or invalid wakeup mode.
 * Preconditions: Driver is initialized.
 * Context: LinIf or EcuM, outside LinTrcv exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: No caller storage is retained.
 */
LINTRCV_SEC_CODE Std_ReturnType LinTrcv_SetWakeupMode(uint8 LinNetwork, LinTrcv_TrcvWakeupModeType TrcvWakeupMode);

/** Check whether a bus wakeup event is pending on a sleeping LIN channel (SWS_LinTrcv_00012).
 * @param[in] LinNetwork Configured numeric LIN transceiver channel identifier.
 * @return E_OK when a wakeup event was detected and reported, or E_NOT_OK otherwise.
 * Preconditions: Driver is initialized and channel is in LINTRCV_TRCV_MODE_SLEEP.
 * Context: LinIf or EcuM wakeup check, outside LinTrcv exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: No caller storage is retained.
 */
LINTRCV_SEC_CODE Std_ReturnType LinTrcv_CheckWakeup(uint8 LinNetwork);

#define LINTRCV_STOP_SEC_CODE
#include "LinTrcv_MemMap.h"

#endif
