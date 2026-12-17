/** @file LinSM confirmation callback interfaces invoked by LinIf. */
#ifndef LINSM_CBK_H
#define LINSM_CBK_H

/* === Includes =========================================================== */
#include "LinSM.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LINSM_AR_RELEASE_MAJOR_VERSION) || !defined(LINSM_AR_RELEASE_MINOR_VERSION)
#error "LinSM_Cbk.h -> LinSM.h: missing AUTOSAR release"
#elif (LINSM_AR_RELEASE_MAJOR_VERSION != 4U) || (LINSM_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinSM_Cbk.h -> LinSM.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "LinSM_Cbk.h -> LinSM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinSM_Cbk.h -> LinSM_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Functions & Callbacks ======================================= */
#define LINSM_START_SEC_CODE
#include "LinSM_MemMap.h"

/** Confirm completion of a LinIf_Wakeup request (SWS_LinSM_00132).
 * @param[in] network Configured LIN network handle.
 * @param[in] success TRUE when wakeup succeeded, FALSE otherwise.
 * @par Return
 * None.
 * Preconditions: LinSM initialized.
 * Context: LinIf main function, outside LinSM exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: None.
 */
LINSM_CODE void LinSM_WakeupConfirmation(NetworkHandleType network, boolean success);

/** Confirm completion of a LinIf_GotoSleep request (SWS_LinSM_00135).
 * @param[in] network Configured LIN network handle.
 * @param[in] success TRUE when go-to-sleep succeeded, FALSE otherwise.
 * @par Return
 * None.
 * Preconditions: LinSM initialized.
 * Context: LinIf main function, outside LinSM exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: None.
 */
LINSM_CODE void LinSM_GotoSleepConfirmation(NetworkHandleType network, boolean success);

/** Confirm activation of a requested schedule table in LinIf (SWS_LinSM_00129).
 * @param[in] network Configured LIN network handle.
 * @param[in] ScheduleTableIdx Newly active schedule table handle.
 * @par Return
 * None.
 * Preconditions: LinSM initialized.
 * Context: LinIf main function, outside LinSM exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: None.
 */
LINSM_CODE void LinSM_ScheduleRequestConfirmation(
    NetworkHandleType network,
    LinIf_SchHandleType ScheduleTableIdx);

#define LINSM_STOP_SEC_CODE
#include "LinSM_MemMap.h"

#endif
