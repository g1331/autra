/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      SchM_LinTrcv_Host.c
 *  @module    SchM / LinTrcv  (Host / Simulation Adapter)
 *  @brief     Host exclusive area for the virtual LinTrcv driver.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Can_HostLock.h"
#include "SchM_LinTrcv.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_SEC_CODE void
SchM_Enter_LinTrcv_LINTRCV_STATE(void)
{
    Can_HostAreaEnter(CAN_HOST_AREA_LINTRCV);
}

RTE_Rte_SEC_CODE void
SchM_Exit_LinTrcv_LINTRCV_STATE(void)
{
    Can_HostAreaExit(CAN_HOST_AREA_LINTRCV);
}
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "SchM_LinTrcv_Host.c -> Rte_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "SchM_LinTrcv_Host.c -> Rte_MemMap.h: incompatible AUTOSAR release"
#endif
