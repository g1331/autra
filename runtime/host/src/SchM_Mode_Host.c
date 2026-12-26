/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      SchM_Mode_Host.c
 *  @module    SchM / Mode  (Host / Simulation Adapter)
 *  @brief     Strict ComM and BswM exclusive areas on the host.
 *  @details   Each module enters only its own area and makes cross-module
 *             calls outside it. Configured exclusive-area
 *             declarations/provenance belong to full generation.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "SchM_ComM.h"
#include "SchM_BswM.h"
#include "Can_HostLock.h"
#include "Ecu_ProfileConfig.h"
#if (ECU_CANSM_ENABLED == STD_ON)
#include "SchM_CanSM.h"
#endif
#if (ECU_CANNM_ENABLED == STD_ON)
#include "SchM_CanNm.h"
#endif
#if (ECU_OSEKNM_ENABLED == STD_ON)
#include "SchM_OsekNm.h"
#endif
#if (ECU_CANNM_ENABLED == STD_ON) || (ECU_OSEKNM_ENABLED == STD_ON)
#include "SchM_Nm.h"
#endif

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_SEC_CODE void
SchM_Enter_ComM_COMM_STATE(void)
{
    Can_HostAreaEnter(CAN_HOST_AREA_COMM);
}

RTE_Rte_SEC_CODE void
SchM_Exit_ComM_COMM_STATE(void)
{
    Can_HostAreaExit(CAN_HOST_AREA_COMM);
}

RTE_Rte_SEC_CODE void
SchM_Enter_BswM_BSWM_STATE(void)
{
    Can_HostAreaEnter(CAN_HOST_AREA_BSWM);
}

RTE_Rte_SEC_CODE void
SchM_Exit_BswM_BSWM_STATE(void)
{
    Can_HostAreaExit(CAN_HOST_AREA_BSWM);
}
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
#if (ECU_CANSM_ENABLED == STD_ON)
#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_SEC_CODE void
SchM_Enter_CanSM_CANSM_STATE(void)
{
    Can_HostAreaEnter(CAN_HOST_AREA_CANSM);
}

RTE_Rte_SEC_CODE void
SchM_Exit_CanSM_CANSM_STATE(void)
{
    Can_HostAreaExit(CAN_HOST_AREA_CANSM);
}
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
#endif
#if (ECU_CANNM_ENABLED == STD_ON) || (ECU_OSEKNM_ENABLED == STD_ON)
#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_SEC_CODE void
SchM_Enter_Nm_NM_STATE(void)
{
    Can_HostAreaEnter(CAN_HOST_AREA_NM);
}
RTE_Rte_SEC_CODE void
SchM_Exit_Nm_NM_STATE(void)
{
    Can_HostAreaExit(CAN_HOST_AREA_NM);
}
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
#endif
#if (ECU_CANNM_ENABLED == STD_ON)
#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_SEC_CODE void
SchM_Enter_CanNm_CANNM_STATE(void)
{
    Can_HostAreaEnter(CAN_HOST_AREA_CANNM);
}

RTE_Rte_SEC_CODE void
SchM_Exit_CanNm_CANNM_STATE(void)
{
    Can_HostAreaExit(CAN_HOST_AREA_CANNM);
}
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
#endif
#if (ECU_OSEKNM_ENABLED == STD_ON)
#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_SEC_CODE void
SchM_Enter_OsekNm_OSEKNM_STATE(void)
{
    Can_HostAreaEnter(CAN_HOST_AREA_OSEKNM);
}

RTE_Rte_SEC_CODE void
SchM_Exit_OsekNm_OSEKNM_STATE(void)
{
    Can_HostAreaExit(CAN_HOST_AREA_OSEKNM);
}
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "SchM_Mode_Host.c -> Rte_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "SchM_Mode_Host.c -> Rte_MemMap.h: incompatible AUTOSAR release"
#endif
