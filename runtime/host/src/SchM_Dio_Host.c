/** @file Host exclusive area for the virtual Dio driver. */

/* === Includes =========================================================== */
#include "Can_HostLock.h"
#include "SchM_Dio.h"

/* === Public Functions & Callbacks ======================================= */
#define RTE_Rte_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_Rte_CODE void SchM_Enter_Dio_DIO_STATE(void) { Can_HostAreaEnter(CAN_HOST_AREA_DIO); }

RTE_Rte_CODE void SchM_Exit_Dio_DIO_STATE(void) { Can_HostAreaExit(CAN_HOST_AREA_DIO); }
#define RTE_Rte_STOP_SEC_CODE
#include "Rte_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "SchM_Dio_Host.c -> Rte_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "SchM_Dio_Host.c -> Rte_MemMap.h: incompatible AUTOSAR release"
#endif
