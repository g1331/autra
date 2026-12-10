/** @file ECU Manager startup entry for the selected host persistence profile. */
#ifndef ECUM_H
#define ECUM_H

/* === Public Functions & Callbacks ======================================= */
#define RTE_ECUM_START_SEC_CODE
#include "Rte_MemMap.h"

/** Initialize Fee and populate NvM RAM before starting communication.
 * @par Return
 * None.
 * Preconditions: Det and SchM startup completed.
 * Context: Autostart ECU task, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
RTE_ECUM_CODE void EcuM_StartupTwo(void);

#define RTE_ECUM_STOP_SEC_CODE
#include "Rte_MemMap.h"

#endif
