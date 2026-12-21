/** @file Host exclusive area protecting Xcp session state. */

/* === Includes =========================================================== */
#include "Can_HostLock.h"
#include "SchM_Xcp.h"

/* === Public Functions & Callbacks ======================================= */
#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_CODE void SchM_Enter_Xcp_XCP_STATE(void) { Can_HostAreaEnter(CAN_HOST_AREA_XCP); }

RTE_Rte_CODE void SchM_Exit_Xcp_XCP_STATE(void) { Can_HostAreaExit(CAN_HOST_AREA_XCP); }
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
