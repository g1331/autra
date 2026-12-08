/** @file ECU Manager startup entry for the selected host persistence profile. */
#ifndef ECUM_H
#define ECUM_H
#define RTE_EcuM_START_SEC_CODE
#include "Rte_MemMap.h"

/** Initialize Fee and populate NvM RAM before starting communication.
 * @par Return
 * None.
 * Preconditions: Det and SchM startup completed.
 * Context: Autostart ECU task, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
RTE_EcuM_CODE void EcuM_StartupTwo(void);

#define RTE_EcuM_STOP_SEC_CODE
#include "Rte_MemMap.h"
#endif
