/** @file Separate host exclusive areas for Fee, MemAcc, and NvM. */

/* === Includes =========================================================== */
#include "Can_HostLock.h"
#include "SchM_Fee.h"
#include "SchM_MemAcc.h"
#include "SchM_NvM.h"

/* === Public Functions & Callbacks ======================================= */
#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_CODE void SchM_Enter_Fee_FEE_STATE(void) { Can_HostAreaEnter(CAN_HOST_AREA_FEE); }

RTE_Rte_CODE void SchM_Exit_Fee_FEE_STATE(void) { Can_HostAreaExit(CAN_HOST_AREA_FEE); }

RTE_Rte_CODE void SchM_Enter_MemAcc_MEMACC_STATE(void) { Can_HostAreaEnter(CAN_HOST_AREA_MEMACC); }

RTE_Rte_CODE void SchM_Exit_MemAcc_MEMACC_STATE(void) { Can_HostAreaExit(CAN_HOST_AREA_MEMACC); }

RTE_Rte_CODE void SchM_Enter_NvM_NVM_STATE(void) { Can_HostAreaEnter(CAN_HOST_AREA_NVM); }

RTE_Rte_CODE void SchM_Exit_NvM_NVM_STATE(void) { Can_HostAreaExit(CAN_HOST_AREA_NVM); }
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"
