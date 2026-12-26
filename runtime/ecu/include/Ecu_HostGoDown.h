/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_HostGoDown.h
 *  @module    Ecu  (ECU / Host Target)
 *  @brief     Project-private host-emulated-nv-store shutdown integration.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ECU_HOSTGODOWN_H
#define ECU_HOSTGODOWN_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Os.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define RTE_ECUM_START_SEC_CODE
#include "Rte_MemMap.h"

/** Complete the graceful host-emulated-nv-store shutdown.
 * @param[in] reason OS status. Only E_OK requests persistence.
 * @return E_OK after successful persistence or an abnormal skip, E_NOT_OK on persistence failure.
 * Preconditions: Rte_Stop has run and owner dispatch has stopped.
 * Context: ShutdownHook, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
RTE_ECUM_SEC_CODE Std_ReturnType Ecu_HostGoDown(StatusType reason);

#define RTE_ECUM_STOP_SEC_CODE
#include "Rte_MemMap.h"

#endif
