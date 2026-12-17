/** @file Controlled host wakeup stimulus bridge for the virtual LinTrcv driver. */
#ifndef LINTRCV_HOST_H
#define LINTRCV_HOST_H

/* === Includes =========================================================== */
#include "LinTrcv.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LINTRCV_AR_RELEASE_MAJOR_VERSION) || !defined(LINTRCV_AR_RELEASE_MINOR_VERSION)
#error "LinTrcv_Host.h -> LinTrcv.h: missing AUTOSAR release"
#elif (LINTRCV_AR_RELEASE_MAJOR_VERSION != 4U) || (LINTRCV_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinTrcv_Host.h -> LinTrcv.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "LinTrcv_Host.h -> LinTrcv_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinTrcv_Host.h -> LinTrcv_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Functions & Callbacks ======================================= */
#define LINTRCV_START_SEC_CODE
#include "LinTrcv_MemMap.h"

/** Inject a deterministic bus or pin wakeup stimulus on a virtual LinTrcv channel.
 * @param[in] LinNetwork Configured numeric LIN transceiver channel identifier.
 * @param[in] Reason Wakeup reason to report (typically LINTRCV_WU_BY_BUS).
 * @return E_OK when accepted in STANDBY/SLEEP with wakeup enabled, or E_NOT_OK otherwise.
 * Preconditions: LinTrcv is initialized and the channel is not in NORMAL mode.
 * Context: Controlled host test or probe, outside LinTrcv exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: No caller storage is retained.
 */
LINTRCV_CODE Std_ReturnType
LinTrcv_HostTriggerWakeup(uint8 LinNetwork, LinTrcv_TrcvWakeupReasonType Reason);

#define LINTRCV_STOP_SEC_CODE
#include "LinTrcv_MemMap.h"

#endif
