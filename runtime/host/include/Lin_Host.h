/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Lin_Host.h
 *  @module    Lin  (Host / Simulation Adapter)
 *  @brief     Controlled host virtual LIN bus adapter delegating to pure-C
 *             Lin_Cbk.h.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef LIN_HOST_H
#define LIN_HOST_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Lin_Cbk.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LIN_AR_RELEASE_MAJOR_VERSION) || !defined(LIN_AR_RELEASE_MINOR_VERSION)
#error "Lin_Host.h -> Lin_Cbk.h: missing AUTOSAR release"
#elif (LIN_AR_RELEASE_MAJOR_VERSION != 4U) || (LIN_AR_RELEASE_MINOR_VERSION != 10U)
#error "Lin_Host.h -> Lin_Cbk.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Lin_Host.h -> Lin_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Lin_Host.h -> Lin_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define LIN_START_SEC_CODE
#include "Lin_MemMap.h"

/** Register or clear a host observer for frames transmitted on the virtual LIN bus.
 * @param[in] Observer Callback invoked outside LIN_STATE, or NULL_PTR to unregister.
 * @par Return
 * None.
 * Preconditions: Callable before or after Lin_Init.
 * Context: Controlled host test or probe, outside Lin exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Observer function pointer is retained until cleared or overwritten.
 */
LIN_SEC_CODE void Lin_HostRegisterObserver(Lin_BusTxObserverType Observer);

/** Register or clear a structured same-slot observer on the virtual LIN bus.
 * @param[in] Observer Callback invoked outside LIN_STATE, or NULL_PTR to unregister.
 * @par Return
 * None.
 * Preconditions: Callable before or after Lin_Init.
 * Context: Controlled host test or probe, outside Lin exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Observer function pointer is retained until cleared or overwritten.
 */
LIN_SEC_CODE void Lin_HostRegisterEventObserver(Lin_BusEventObserverType Observer);

/** Read a snapshot of a configured virtual LIN channel's driver state.
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @param[out] StatePtr Caller-owned destination written on E_OK.
 * @return E_OK on success, or E_NOT_OK otherwise.
 * Preconditions: Lin_Init has completed and StatePtr is non-NULL.
 * Context: Controlled host test or probe, outside Lin exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Copies state into StatePtr; no caller pointer is retained.
 */
LIN_SEC_CODE Std_ReturnType Lin_HostGetChannelState(uint8 Channel, Lin_ChannelDiagStateType *StatePtr);

/** Stage a simulated LIN slave response on a virtual LIN channel.
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @param[in] FrameId 6-bit LIN frame identifier (0..63).
 * @param[in] Data Borrowed response payload bytes (length 1..8).
 * @param[in] Length Response payload length in bytes (1..8).
 * @param[in] CorruptChecksum When TRUE, corrupt the simulated checksum byte.
 * @return E_OK when staged, or E_NOT_OK otherwise.
 * Preconditions: Lin_Init has completed.
 * Context: Controlled host test or probe, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: Payload bytes are copied; no caller pointer is retained.
 */
LIN_SEC_CODE Std_ReturnType Lin_HostSetSlaveResponse(
    uint8           Channel,
    uint8           FrameId,
    const uint8    *Data,
    Lin_FrameDlType Length,
    boolean         CorruptChecksum);

/** Clear a previously staged simulated LIN slave response on a virtual LIN channel.
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @param[in] FrameId 6-bit LIN frame identifier (0..63).
 * @return E_OK when cleared, or E_NOT_OK otherwise.
 * Preconditions: Lin_Init has completed.
 * Context: Controlled host test or probe, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: None.
 */
LIN_SEC_CODE Std_ReturnType Lin_HostClearSlaveResponse(uint8 Channel, uint8 FrameId);

/** Inject a deterministic slave bus wakeup pulse on a sleeping virtual LIN channel.
 * @param[in] Channel Configured numeric LIN channel identifier.
 * @return E_OK when latched in LIN_CH_SLEEP with wakeup enabled, or E_NOT_OK otherwise.
 * Preconditions: Lin_Init has completed and channel is in LIN_CH_SLEEP.
 * Context: Controlled host test or probe, outside Lin exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: None.
 */
LIN_SEC_CODE Std_ReturnType Lin_HostTriggerWakeup(uint8 Channel);

#define LIN_STOP_SEC_CODE
#include "Lin_MemMap.h"

#endif
