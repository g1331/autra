/** @file ComM interface for Nm mode indications. */
#ifndef COMM_NM_H
#define COMM_NM_H

/* === Includes =========================================================== */
#include "ComM_Version.h"
#include "ComM.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "ComM_Nm.h -> ComM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "ComM_Nm.h -> ComM_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Functions & Callbacks ======================================= */
#define COMM_START_SEC_CODE
#include "ComM_MemMap.h"

/** Record NM wake-up demand.
 * @param[in] Channel Configured network handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
COMM_CODE void ComM_Nm_NetworkStartIndication(NetworkHandleType Channel);

/** Restore Full Communication from Silent Communication.
 * @param[in] Channel Configured network handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
COMM_CODE void ComM_Nm_NetworkMode(NetworkHandleType Channel);

/** Enter Silent Communication after network release.
 * @param[in] Channel Configured network handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
COMM_CODE void ComM_Nm_PrepareBusSleepMode(NetworkHandleType Channel);

/** Request No Communication when the NM channel enters Bus-Sleep.
 * @param[in] Channel Configured network handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
COMM_CODE void ComM_Nm_BusSleepMode(NetworkHandleType Channel);

/** Apply the external requests for a single network.
 * @param[in] Channel Configured channel.
 * @param[in] PncBitVectorPtr One byte of external requests.
 * @par Return
 * None.
 * Preconditions: Initialized.
 * Context: Nm main function outside exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: Input copied before return.
 */
COMM_CODE void ComM_Nm_UpdateERA(NetworkHandleType Channel, const uint8 *PncBitVectorPtr);

/** Apply the ECU-wide aggregate to the partial network state.
 * @param[in] PncBitVectorPtr One byte of aggregated requests.
 * @par Return
 * None.
 * Preconditions: Initialized.
 * Context: Nm main function outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Input copied before return.
 */
COMM_CODE void ComM_Nm_UpdateEIRA(const uint8 *PncBitVectorPtr);

#define COMM_STOP_SEC_CODE
#include "ComM_MemMap.h"

#endif
