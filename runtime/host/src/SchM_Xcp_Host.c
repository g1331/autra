/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      SchM_Xcp_Host.c
 *  @module    SchM / Xcp  (Host / Simulation Adapter)
 *  @brief     Host exclusive area protecting Xcp session state.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Can_HostLock.h"
#include "SchM_Xcp.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_SEC_CODE void
SchM_Enter_Xcp_XCP_STATE(void)
{
    Can_HostAreaEnter(CAN_HOST_AREA_XCP);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Xcp_XCP_STATE(void)
{
    Can_HostAreaExit(CAN_HOST_AREA_XCP);
}
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
