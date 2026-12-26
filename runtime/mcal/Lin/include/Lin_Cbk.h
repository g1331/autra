/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Lin_Cbk.h
 *  @module    Lin  (MCAL)
 *  @brief     Pure-C LIN virtual bus observation and slave response callback
 *             hooks.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef LIN_CBK_H
#define LIN_CBK_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Lin.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LIN_AR_RELEASE_MAJOR_VERSION) || !defined(LIN_AR_RELEASE_MINOR_VERSION)
#error "Lin_Cbk.h -> Lin.h: missing AUTOSAR release"
#elif (LIN_AR_RELEASE_MAJOR_VERSION != 4U) || (LIN_AR_RELEASE_MINOR_VERSION != 10U)
#error "Lin_Cbk.h -> Lin.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Lin_Cbk.h -> Lin_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Lin_Cbk.h -> Lin_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Bus frame observer callback invoked outside LIN_STATE on frame/sleep transmission. */
typedef void (*Lin_BusTxObserverType)(
    uint8                 Channel,
    Lin_FramePidType      Pid,
    Lin_FrameCsModelType  Cs,
    Lin_FrameResponseType Drc,
    Lin_FrameDlType       Dl,
    const uint8          *Sdu,
    uint8                 Checksum);

/** Immutable same-slot LIN bus frame observation record captured atomically under LIN_STATE. */
typedef struct
{
    uint8                 channel;                 /**< Configured numeric LIN channel identifier. */
    Lin_FramePidType      pid;                     /**< Protected identifier (with parity bits). */
    Lin_FrameCsModelType  cs_model;                /**< Checksum model (enhanced or classic). */
    Lin_FrameResponseType drc;                     /**< Frame response direction (TX, RX, or IGNORE). */
    Lin_FrameDlType       length;                  /**< Frame payload length (1..8). */
    uint8                 sdu[LIN_MAX_SDU_LENGTH]; /**< Wire payload bytes when has_wire_bytes is TRUE. */
    uint8                 checksum;                /**< Wire checksum byte (0xFF on no-response). */
    Lin_StatusType        status;         /**< Exact same-slot status (TX_OK, RX_OK, RX_NO_RESPONSE, RX_ERROR). */
    boolean               has_wire_bytes; /**< TRUE when response bytes were transmitted on the bus. */
    boolean               payload_valid;  /**< TRUE only when checksum-valid payload bytes were observed. */
    boolean               is_sleep_frame; /**< TRUE when emitted by Lin_GoToSleep (0x3C sleep command). */
} Lin_BusEventType;

/** Structured same-slot bus event observer invoked outside LIN_STATE. */
typedef void (*Lin_BusEventObserverType)(const Lin_BusEventType *EventPtr);

/** Read-only snapshot of a virtual LIN channel's driver state. */
typedef struct
{
    boolean        initialized;    /**< TRUE when Lin_Init completed and the channel exists. */
    Lin_StatusType status;         /**< Current LIN channel/frame status. */
    boolean        wakeup_support; /**< Configured LinChannelWakeupSupport flag. */
    boolean        wakeup_pending; /**< TRUE while a simulated slave bus wakeup pulse is latched. */
} Lin_ChannelDiagStateType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define LIN_START_SEC_CODE
#include "Lin_MemMap.h"

/** Register or clear an observer for master frames transmitted on the virtual LIN bus.
 * @param[in] Observer Callback invoked outside LIN_STATE, or NULL_PTR to unregister.
 * @par Return
 * None.
 * Preconditions: Callable before or after Lin_Init.
 * Context: Controlled virtual bus adapter or test, outside Lin exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Observer function pointer is retained until cleared or overwritten.
 */
LIN_SEC_CODE void Lin_RegisterBusObserver(Lin_BusTxObserverType Observer);

/** Register or clear a structured same-slot observer for frames on the virtual LIN bus.
 * @param[in] Observer Callback invoked outside LIN_STATE, or NULL_PTR to unregister.
 * @par Return
 * None.
 * Preconditions: Callable before or after Lin_Init.
 * Context: Controlled virtual bus adapter or test, outside Lin exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Observer function pointer is retained until cleared or overwritten.
 */
LIN_SEC_CODE void Lin_RegisterBusEventObserver(Lin_BusEventObserverType Observer);

/** Read a snapshot of a configured virtual LIN channel's driver state.
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @param[out] StatePtr Caller-owned destination written on E_OK.
 * @return E_OK on success, or E_NOT_OK on uninit, unknown channel, or NULL pointer.
 * Preconditions: Driver is initialized and StatePtr is non-NULL.
 * Context: Controlled virtual bus adapter or test, outside Lin exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Copies state into StatePtr; no caller pointer is retained.
 */
LIN_SEC_CODE Std_ReturnType Lin_GetChannelDiagState(uint8 Channel, Lin_ChannelDiagStateType *StatePtr);

/** Stage a simulated slave response for subsequent master RX headers on a virtual LIN channel.
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @param[in] FrameId 6-bit LIN frame identifier (0..63).
 * @param[in] Data Borrowed response payload bytes (length 1..8).
 * @param[in] Length Response payload length in bytes (1..8).
 * @param[in] CorruptChecksum When TRUE, intentionally corrupt the simulated checksum byte.
 * @return E_OK when staged, or E_NOT_OK on uninit, invalid channel, NULL Data, or invalid length.
 * Preconditions: Driver is initialized.
 * Context: Controlled virtual bus adapter or test, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: Payload bytes are copied into driver storage; no caller pointer is retained.
 */
LIN_SEC_CODE Std_ReturnType Lin_ProvideSlaveResponse(
    uint8           Channel,
    uint8           FrameId,
    const uint8    *Data,
    Lin_FrameDlType Length,
    boolean         CorruptChecksum);

/** Clear a previously staged simulated slave response for a frame ID on a virtual LIN channel.
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @param[in] FrameId 6-bit LIN frame identifier (0..63).
 * @return E_OK when cleared, or E_NOT_OK on uninit or invalid channel.
 * Preconditions: Driver is initialized.
 * Context: Controlled virtual bus adapter or test, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: None.
 */
LIN_SEC_CODE Std_ReturnType Lin_ClearSlaveResponse(uint8 Channel, uint8 FrameId);

/** Latch a simulated slave bus wakeup pulse on a sleeping virtual LIN channel.
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @return E_OK when latched in LIN_CH_SLEEP with wakeup support enabled, or E_NOT_OK otherwise.
 * Preconditions: Driver is initialized and channel is in LIN_CH_SLEEP.
 * Context: Controlled virtual bus adapter or test, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: None.
 */
LIN_SEC_CODE Std_ReturnType Lin_IndicateBusWakeup(uint8 Channel);

#define LIN_STOP_SEC_CODE
#include "Lin_MemMap.h"

#endif
