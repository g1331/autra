/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      SchM_Dem_Host.c
 *  @module    SchM / Dem  (Host / Simulation Adapter)
 *  @brief     Host exclusive area protecting Dem monitor and DTC state.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Can_HostLock.h"
#include "SchM_Dem.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_SEC_CODE void
SchM_Enter_Dem_DEM_STATE(void)
{
    Can_HostAreaEnter(CAN_HOST_AREA_DEM);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Dem_DEM_STATE(void)
{
    Can_HostAreaExit(CAN_HOST_AREA_DEM);
}
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
