/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanTrcv_Cbk.h
 *  @module    CanTrcv  (BSW / Communication)
 *  @brief     Target-neutral wakeup stimulus entry point for CanTrcv channels.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CANTRCV_CBK_H
#define CANTRCV_CBK_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanTrcv.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANTRCV_AR_RELEASE_MAJOR_VERSION) || !defined(CANTRCV_AR_RELEASE_MINOR_VERSION)
#error "CanTrcv_Cbk.h -> CanTrcv.h: missing AUTOSAR release"
#elif (CANTRCV_AR_RELEASE_MAJOR_VERSION != 4U) || (CANTRCV_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanTrcv_Cbk.h -> CanTrcv.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define CANTRCV_START_SEC_CODE
#include "CanTrcv_MemMap.h"

/** Latch a transceiver bus or pin wakeup event on a sleeping or standby channel.
 * @param[in] Transceiver Configured numeric CAN transceiver channel identifier.
 * @param[in] Reason Wakeup reason to latch (for example CANTRCV_WU_BY_BUS or CANTRCV_WU_BY_PIN).
 * @return E_OK when the event was accepted, or E_NOT_OK when uninit, invalid, or in NORMAL mode.
 * Preconditions: Driver is initialized and channel has wakeup_by_bus_used enabled.
 * Context: Transceiver wakeup interrupt or host bus stimulus, outside CanTrcv exclusive areas.
 * Reentrancy: Reentrant for different transceivers.
 * Ownership: No caller storage is retained.
 */
CANTRCV_SEC_CODE Std_ReturnType CanTrcv_IndicateWakeup(uint8 Transceiver, CanTrcv_TrcvWakeupReasonType Reason);

#define CANTRCV_STOP_SEC_CODE
#include "CanTrcv_MemMap.h"

#endif
