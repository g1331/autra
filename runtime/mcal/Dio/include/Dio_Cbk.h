/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dio_Cbk.h
 *  @module    Dio  (MCAL)
 *  @brief     Target-neutral virtual stimulus and observation hooks for the
 *             Dio MCAL driver.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef DIO_CBK_H
#define DIO_CBK_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Dio.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DIO_AR_RELEASE_MAJOR_VERSION) || !defined(DIO_AR_RELEASE_MINOR_VERSION)
#error "Dio_Cbk.h -> Dio.h: missing AUTOSAR release"
#elif (DIO_AR_RELEASE_MAJOR_VERSION != 4U) || (DIO_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dio_Cbk.h -> Dio.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define DIO_START_SEC_CODE
#include "Dio_MemMap.h"

/** Inject a deterministic logic level onto a configured virtual DIO channel.
 * @param[in] ChannelId Configured numeric DIO channel identifier.
 * @param[in] Level Pin level to inject (STD_LOW or STD_HIGH).
 * @return E_OK on acceptance, or E_NOT_OK when ChannelId is unknown.
 * Preconditions: ChannelId is defined in Dio_Config.
 * Context: Virtual stimulus or unit test outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
DIO_SEC_CODE Std_ReturnType Dio_SetVirtualChannelLevel(Dio_ChannelType ChannelId, Dio_LevelType Level);

/** Observe the current logic level latched on a configured virtual DIO channel.
 * @param[in] ChannelId Configured numeric DIO channel identifier.
 * @param[out] LevelPtr Caller-owned destination populated on success.
 * @return E_OK on success, or E_NOT_OK when LevelPtr is NULL_PTR or ChannelId is unknown.
 * Preconditions: ChannelId is defined in Dio_Config and LevelPtr is non-NULL.
 * Context: Virtual probe or unit test outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns LevelPtr; no pointer is retained.
 */
DIO_SEC_CODE Std_ReturnType Dio_GetVirtualChannelLevel(Dio_ChannelType ChannelId, Dio_LevelType *LevelPtr);

/** Inject a deterministic bitmask onto a configured virtual DIO port.
 * @param[in] PortId Configured numeric DIO port identifier.
 * @param[in] Level Port bitmask to latch.
 * @return E_OK on acceptance, or E_NOT_OK when PortId is unknown.
 * Preconditions: PortId is defined in Dio_Config.
 * Context: Virtual stimulus or unit test outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
DIO_SEC_CODE Std_ReturnType Dio_SetVirtualPortLevel(Dio_PortType PortId, Dio_PortLevelType Level);

/** Observe the current bitmask latched on a configured virtual DIO port.
 * @param[in] PortId Configured numeric DIO port identifier.
 * @param[out] LevelPtr Caller-owned destination populated on success.
 * @return E_OK on success, or E_NOT_OK when LevelPtr is NULL_PTR or PortId is unknown.
 * Preconditions: PortId is defined in Dio_Config and LevelPtr is non-NULL.
 * Context: Virtual probe or unit test outside DIO exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns LevelPtr; no pointer is retained.
 */
DIO_SEC_CODE Std_ReturnType Dio_GetVirtualPortLevel(Dio_PortType PortId, Dio_PortLevelType *LevelPtr);

/** Clear all virtual DIO port latches back to zero.
 * @par Return
 * None.
 * Preconditions: None.
 * Context: Test setup or virtual ECU reset outside DIO exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
DIO_SEC_CODE void Dio_ResetVirtualState(void);

#define DIO_STOP_SEC_CODE
#include "Dio_MemMap.h"

#endif
