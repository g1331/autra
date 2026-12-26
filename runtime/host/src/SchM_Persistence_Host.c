/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      SchM_Persistence_Host.c
 *  @module    SchM / Persistence  (Host / Simulation Adapter)
 *  @brief     Separate host exclusive areas for Fee, MemAcc, and NvM.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Can_HostLock.h"
#include "SchM_Fee.h"
#include "SchM_MemAcc.h"
#include "SchM_NvM.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_SEC_CODE void
SchM_Enter_Fee_FEE_STATE(void)
{
    Can_HostAreaEnter(CAN_HOST_AREA_FEE);
}

RTE_Rte_SEC_CODE void
SchM_Exit_Fee_FEE_STATE(void)
{
    Can_HostAreaExit(CAN_HOST_AREA_FEE);
}

RTE_Rte_SEC_CODE void
SchM_Enter_MemAcc_MEMACC_STATE(void)
{
    Can_HostAreaEnter(CAN_HOST_AREA_MEMACC);
}

RTE_Rte_SEC_CODE void
SchM_Exit_MemAcc_MEMACC_STATE(void)
{
    Can_HostAreaExit(CAN_HOST_AREA_MEMACC);
}

RTE_Rte_SEC_CODE void
SchM_Enter_NvM_NVM_STATE(void)
{
    Can_HostAreaEnter(CAN_HOST_AREA_NVM);
}

RTE_Rte_SEC_CODE void
SchM_Exit_NvM_NVM_STATE(void)
{
    Can_HostAreaExit(CAN_HOST_AREA_NVM);
}
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
