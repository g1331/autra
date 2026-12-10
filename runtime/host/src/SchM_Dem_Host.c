/** @file Host exclusive area protecting Dem monitor and DTC state. */

/* === Includes =========================================================== */
#include "Can_HostLock.h"
#include "SchM_Dem.h"

/* === Public Functions & Callbacks ======================================= */
#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_CODE void SchM_Enter_Dem_DEM_STATE(void) { Can_HostAreaEnter(CAN_HOST_AREA_DEM); }

RTE_Rte_CODE void SchM_Exit_Dem_DEM_STATE(void) { Can_HostAreaExit(CAN_HOST_AREA_DEM); }
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
