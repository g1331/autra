/** @file Controlled host wakeup stimulus bridge for the virtual CanTrcv driver. */
#ifndef CANTRCV_HOST_H
#define CANTRCV_HOST_H

/* === Includes =========================================================== */
#include "CanTrcv.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANTRCV_AR_RELEASE_MAJOR_VERSION) || !defined(CANTRCV_AR_RELEASE_MINOR_VERSION)
#error "CanTrcv_Host.h -> CanTrcv.h: missing AUTOSAR release"
#elif (CANTRCV_AR_RELEASE_MAJOR_VERSION != 4U) || (CANTRCV_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanTrcv_Host.h -> CanTrcv.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanTrcv_Host.h -> CanTrcv_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanTrcv_Host.h -> CanTrcv_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Functions & Callbacks ======================================= */
#define CANTRCV_START_SEC_CODE
#include "CanTrcv_MemMap.h"

/** Inject a deterministic bus or pin wakeup stimulus on a virtual CanTrcv channel.
 * @param[in] Transceiver Configured numeric CAN transceiver channel identifier.
 * @param[in] Reason Wakeup reason to report (typically CANTRCV_WU_BY_BUS).
 * @return E_OK when accepted in STANDBY/SLEEP with wakeup enabled, or E_NOT_OK otherwise.
 * Preconditions: CanTrcv is initialized and the channel is not in NORMAL mode.
 * Context: Controlled host test or probe, outside CanTrcv exclusive areas.
 * Reentrancy: Reentrant for different transceivers.
 * Ownership: No caller storage is retained.
 */
CANTRCV_CODE Std_ReturnType
CanTrcv_HostTriggerWakeup(uint8 Transceiver, CanTrcv_TrcvWakeupReasonType Reason);

#define CANTRCV_STOP_SEC_CODE
#include "CanTrcv_MemMap.h"

#endif
