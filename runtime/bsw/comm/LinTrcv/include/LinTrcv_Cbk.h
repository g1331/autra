/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinTrcv_Cbk.h
 *  @module    LinTrcv  (BSW / Communication)
 *  @brief     Pure-C wakeup stimulus callback boundary for LinTrcv.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef LINTRCV_CBK_H
#define LINTRCV_CBK_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "LinTrcv.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LINTRCV_AR_RELEASE_MAJOR_VERSION) || !defined(LINTRCV_AR_RELEASE_MINOR_VERSION)
#error "LinTrcv_Cbk.h -> LinTrcv.h: missing AUTOSAR release"
#elif (LINTRCV_AR_RELEASE_MAJOR_VERSION != 4U) || (LINTRCV_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinTrcv_Cbk.h -> LinTrcv.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "LinTrcv_Cbk.h -> LinTrcv_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinTrcv_Cbk.h -> LinTrcv_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define LINTRCV_START_SEC_CODE
#include "LinTrcv_MemMap.h"

/** Latch a simulated wakeup event on a sleeping or standby LinTrcv channel.
 * @param[in] LinNetwork Configured numeric LIN transceiver channel identifier.
 * @param[in] Reason Wakeup reason to record (e.g. LINTRCV_WU_BY_BUS or LINTRCV_WU_BY_PIN).
 * @return E_OK when accepted while sleeping/standby with wakeup enabled, or E_NOT_OK otherwise.
 * Preconditions: LinTrcv is initialized and the channel is not in NORMAL mode.
 * Context: Virtual transceiver adapter or test, outside LinTrcv exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: No caller storage is retained.
 */
LINTRCV_SEC_CODE Std_ReturnType LinTrcv_IndicateWakeup(uint8 LinNetwork, LinTrcv_TrcvWakeupReasonType Reason);

#define LINTRCV_STOP_SEC_CODE
#include "LinTrcv_MemMap.h"

#endif
