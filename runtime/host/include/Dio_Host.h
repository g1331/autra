/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dio_Host.h
 *  @module    Dio  (Host / Simulation Adapter)
 *  @brief     Controlled host pin stimulus and observation bridge for the
 *             virtual Dio driver.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef DIO_HOST_H
#define DIO_HOST_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Dio.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DIO_AR_RELEASE_MAJOR_VERSION) || !defined(DIO_AR_RELEASE_MINOR_VERSION)
#error "Dio_Host.h -> Dio.h: missing AUTOSAR release"
#elif (DIO_AR_RELEASE_MAJOR_VERSION != 4U) || (DIO_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dio_Host.h -> Dio.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Dio_Host.h -> Dio_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dio_Host.h -> Dio_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define DIO_START_SEC_CODE
#include "Dio_MemMap.h"

/** Inject a deterministic pin logic level onto a configured virtual DIO channel.
 * @param[in] ChannelId Configured numeric DIO channel identifier.
 * @param[in] Level Pin level to inject (STD_LOW or STD_HIGH).
 * @return E_OK on acceptance, or E_NOT_OK when ChannelId is unknown.
 * Preconditions: ChannelId is defined in Dio_Config.
 * Context: Controlled host test or virtual ECU stimulus, outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
DIO_SEC_CODE Std_ReturnType Dio_HostInjectChannelLevel(Dio_ChannelType ChannelId, Dio_LevelType Level);

/** Read back the current logic level latched on a configured virtual DIO channel.
 * @param[in] ChannelId Configured numeric DIO channel identifier.
 * @param[out] LevelPtr Caller-owned destination populated on success.
 * @return E_OK on success, or E_NOT_OK when LevelPtr is NULL_PTR or ChannelId is unknown.
 * Preconditions: ChannelId is defined in Dio_Config.
 * Context: Controlled host test or probe, outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns LevelPtr; no pointer is retained.
 */
DIO_SEC_CODE Std_ReturnType Dio_HostGetChannelLevel(Dio_ChannelType ChannelId, Dio_LevelType *LevelPtr);

/** Inject a deterministic bitmask onto a configured virtual DIO port.
 * @param[in] PortId Configured numeric DIO port identifier.
 * @param[in] Level Port bitmask to latch.
 * @return E_OK on acceptance, or E_NOT_OK when PortId is unknown.
 * Preconditions: PortId is defined in Dio_Config.
 * Context: Controlled host test or virtual ECU stimulus, outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
DIO_SEC_CODE Std_ReturnType Dio_HostInjectPortLevel(Dio_PortType PortId, Dio_PortLevelType Level);

/** Read back the current bitmask latched on a configured virtual DIO port.
 * @param[in] PortId Configured numeric DIO port identifier.
 * @param[out] LevelPtr Caller-owned destination populated on success.
 * @return E_OK on success, or E_NOT_OK when LevelPtr is NULL_PTR or PortId is unknown.
 * Preconditions: PortId is defined in Dio_Config.
 * Context: Controlled host test or probe, outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns LevelPtr; no pointer is retained.
 */
DIO_SEC_CODE Std_ReturnType Dio_HostGetPortLevel(Dio_PortType PortId, Dio_PortLevelType *LevelPtr);

/** Clear all virtual DIO port latches back to zero.
 * @par Return
 * None.
 * Preconditions: None.
 * Context: Controlled host test setup, outside DIO exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
DIO_SEC_CODE void Dio_HostReset(void);

#define DIO_STOP_SEC_CODE
#include "Dio_MemMap.h"

#endif
