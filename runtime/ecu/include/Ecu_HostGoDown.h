/** @file Project-private host-emulated-nv-store shutdown integration. */
#ifndef ECU_HOSTGODOWN_H
#define ECU_HOSTGODOWN_H

/* === Includes =========================================================== */
#include "Os.h"

/* === Public Functions & Callbacks ======================================= */
#define RTE_ECUM_START_SEC_CODE
#include "Rte_MemMap.h"

/** Complete the graceful host-emulated-nv-store shutdown.
 * @param[in] reason OS status. Only E_OK requests persistence.
 * @return E_OK after successful persistence or an abnormal skip, E_NOT_OK on persistence failure.
 * Preconditions: Rte_Stop has run and owner dispatch has stopped.
 * Context: ShutdownHook, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
RTE_ECUM_CODE Std_ReturnType Ecu_HostGoDown(StatusType reason);

#define RTE_ECUM_STOP_SEC_CODE
#include "Rte_MemMap.h"

#endif
