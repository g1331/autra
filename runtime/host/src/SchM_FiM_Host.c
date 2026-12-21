/** @file Host exclusive area protecting FiM permission state. */

/* === Includes =========================================================== */
#include "Can_HostLock.h"
#include "SchM_FiM.h"

/* === Public Functions & Callbacks ======================================= */
#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_CODE void SchM_Enter_FiM_FIM_STATE(void) { Can_HostAreaEnter(CAN_HOST_AREA_FIM); }

RTE_Rte_CODE void SchM_Exit_FiM_FIM_STATE(void) { Can_HostAreaExit(CAN_HOST_AREA_FIM); }
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
