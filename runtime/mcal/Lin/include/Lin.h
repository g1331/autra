/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Lin.h
 *  @module    Lin  (MCAL)
 *  @brief     LIN MCAL Driver (Lin) public interface and protocol helpers.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef LIN_H
#define LIN_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Lin_Version.h"
#include "Lin_GeneralTypes.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Lin.h -> Lin_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Lin.h -> Lin_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define LIN_MAX_CHANNELS   8u    /**< Maximum configured LIN driver channels. */
#define LIN_MAX_SDU_LENGTH 8u    /**< Maximum LIN frame payload length in bytes. */
#define LIN_FRAME_ID_MASK  0x3Fu /**< 6-bit LIN frame identifier mask (0..63). */

/* Development errors (SWS_Lin_00048). */
#define LIN_E_UNINIT           0x00u /**< API service called before Lin_Init. */
#define LIN_E_INVALID_CHANNEL  0x02u /**< Invalid or inactive LIN channel ID. */
#define LIN_E_INVALID_POINTER  0x03u /**< Invalid configuration pointer passed to Lin_Init. */
#define LIN_E_STATE_TRANSITION 0x04u /**< Invalid state transition for current channel state. */
#define LIN_E_PARAM_POINTER    0x05u /**< Null pointer argument passed to API. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Optional wakeup event notification callback (compatible with EcuM_SetWakeupEvent). */
typedef void (*Lin_WakeupNotificationType)(uint32 WakeupSource);

/** Immutable configuration for one LIN MCAL channel. */
typedef struct
{
    uint8                      channel_id;          /**< Configured LinChannelId. */
    uint32                     baudrate;            /**< Configured LinChannelBaudRate, bps. */
    boolean                    wakeup_support;      /**< TRUE when bus wakeup is supported. */
    uint32                     wakeup_source_mask;  /**< Associated EcuM wakeup bitmask. */
    Lin_WakeupNotificationType wakeup_notification; /**< Optional EcuM callback, or NULL_PTR. */
} Lin_ChannelConfigType;

/** Immutable configuration set passed to Lin_Init (SWS_Lin_00227). */
typedef struct
{
    const Lin_ChannelConfigType *channels;         /**< Array of channel_count channel descriptors. */
    uint8                        channel_count;    /**< Number of configured channels (1..8). */
    boolean                      dev_error_detect; /**< TRUE when DET reporting is enabled. */
} Lin_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define LIN_START_SEC_CODE
#include "Lin_MemMap.h"

/** Initialize the LIN driver and place all channels in operational state (SWS_Lin_00006).
 * @param[in] Config Immutable configuration set borrowed for the active driver lifetime.
 * @par Return
 * None.
 * Preconditions: Config is non-NULL with valid unique channel IDs and baudrates (1000..20000).
 * Context: Startup, outside Lin exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The driver borrows Config and its channel array.
 */
LIN_SEC_CODE void Lin_Init(const Lin_ConfigType *Config);

/** Return the version information of the LIN driver module (SWS_Lin_00161).
 * @param[out] versioninfo Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable before or after initialization.
 * Context: Any context outside Lin exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns versioninfo; no pointer is retained.
 */
LIN_SEC_CODE void Lin_GetVersionInfo(Std_VersionInfoType *versioninfo);

/** Transmit a LIN frame header and optional response on an operational channel (SWS_Lin_00191).
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @param[in] PduInfoPtr Borrowed frame descriptor (PID, checksum model, direction, length, SDU).
 * @return E_OK when accepted, or E_NOT_OK on uninit, invalid channel, sleep state, or bad PDU.
 * Preconditions: Driver is initialized and channel is not in LIN_CH_SLEEP.
 * Context: LinIf master scheduler, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels; non-reentrant for the same channel.
 * Ownership: Payload bytes are copied before return; no caller pointer is retained.
 */
LIN_SEC_CODE Std_ReturnType Lin_SendFrame(uint8 Channel, const Lin_PduType *PduInfoPtr);

/** Send the LIN go-to-sleep command frame (0x3C) and transition the channel to sleep
 * (SWS_Lin_00166).
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @return E_OK when accepted, or E_NOT_OK on uninit or invalid channel.
 * Preconditions: Driver is initialized.
 * Context: LinIf sleep request, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels; non-reentrant for the same channel.
 * Ownership: No caller storage is retained.
 */
LIN_SEC_CODE Std_ReturnType Lin_GoToSleep(uint8 Channel);

/** Transition the addressed LIN channel to sleep state without transmitting a bus frame
 * (SWS_Lin_00167).
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @return E_OK when accepted, or E_NOT_OK on uninit or invalid channel.
 * Preconditions: Driver is initialized.
 * Context: LinIf internal sleep request, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels; non-reentrant for the same channel.
 * Ownership: No caller storage is retained.
 */
LIN_SEC_CODE Std_ReturnType Lin_GoToSleepInternal(uint8 Channel);

/** Generate a wakeup pulse on a sleeping LIN channel and return to operational state
 * (SWS_Lin_00169).
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @return E_OK when accepted, or E_NOT_OK on uninit, invalid channel, or non-sleep state.
 * Preconditions: Driver is initialized and channel is in LIN_CH_SLEEP.
 * Context: LinIf wakeup request, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels; non-reentrant for the same channel.
 * Ownership: No caller storage is retained.
 */
LIN_SEC_CODE Std_ReturnType Lin_Wakeup(uint8 Channel);

/** Return a sleeping LIN channel to operational state without transmitting a wakeup pulse
 * (SWS_Lin_00256).
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @return E_OK when accepted, or E_NOT_OK on uninit, invalid channel, or non-sleep state.
 * Preconditions: Driver is initialized and channel is in LIN_CH_SLEEP.
 * Context: LinIf internal wakeup request, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels; non-reentrant for the same channel.
 * Ownership: No caller storage is retained.
 */
LIN_SEC_CODE Std_ReturnType Lin_WakeupInternal(uint8 Channel);

/** Query the current status of the addressed LIN channel and obtain RX SDU pointer on LIN_RX_OK
 * (SWS_Lin_00168).
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @param[out] Lin_SduPtr Receives pointer to driver-owned RX buffer when status is LIN_RX_OK.
 * @return Current Lin_StatusType, or LIN_NOT_OK on uninit, invalid channel, or NULL pointer.
 * Preconditions: Driver is initialized and Lin_SduPtr is non-NULL.
 * Context: LinIf main function, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels; non-reentrant for the same channel.
 * Ownership: Returned SDU pointer aliases driver channel RX buffer until next Lin_SendFrame.
 */
LIN_SEC_CODE Lin_StatusType Lin_GetStatus(uint8 Channel, uint8 **Lin_SduPtr);

/** Check whether a wakeup event has been latched on the addressed LIN channel (SWS_Lin_00160).
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @return E_OK when a wakeup event was latched and reported, or E_NOT_OK otherwise.
 * Preconditions: Driver is initialized.
 * Context: LinIf or EcuM wakeup check, outside Lin exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
LIN_SEC_CODE Std_ReturnType Lin_CheckWakeup(uint8 Channel);

/** Compute the LIN 2.1/2.2 Protected Identifier (PID) with P0/P1 parity bits from a 6-bit ID.
 * @param[in] FrameId 6-bit LIN frame identifier (0..63; upper bits are masked).
 * @return Protected identifier byte containing ID0..ID5, P0 (bit 6), and P1 (bit 7).
 * Preconditions: None.
 * Context: Any context.
 * Reentrancy: Reentrant.
 * Ownership: None.
 */
LIN_SEC_CODE Lin_FramePidType Lin_ComputePid(uint8 FrameId);

/** Compute the LIN 2.1/2.2 inverted carry-sum checksum (classic or enhanced model).
 * @param[in] Pid Protected identifier included when CsModel is LIN_ENHANCED_CS.
 * @param[in] Data Borrowed frame payload buffer of at least Length bytes.
 * @param[in] Length Frame payload length in bytes (1..8).
 * @param[in] CsModel Checksum model (LIN_ENHANCED_CS or LIN_CLASSIC_CS).
 * @return Computed 8-bit LIN checksum byte (0xFF when Data is NULL or Length is 0).
 * Preconditions: Data is non-NULL for Length > 0.
 * Context: Any context.
 * Reentrancy: Reentrant.
 * Ownership: No pointer is retained.
 */
LIN_SEC_CODE uint8
Lin_ComputeChecksum(Lin_FramePidType Pid, const uint8 *Data, Lin_FrameDlType Length, Lin_FrameCsModelType CsModel);

#define LIN_STOP_SEC_CODE
#include "Lin_MemMap.h"

#endif
