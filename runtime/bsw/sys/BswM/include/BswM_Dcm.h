/** @file Dcm communication mode indication entry of BswM for the single configured channel. */
#ifndef BSWM_DCM_H
#define BSWM_DCM_H

/* === Includes =========================================================== */
#include "BswM_Version.h"
#include "BswM.h"
#include "Dcm_DspTypes.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DCM_AR_RELEASE_MAJOR_VERSION) || !defined(DCM_AR_RELEASE_MINOR_VERSION)
#error "BswM_Dcm.h -> Dcm_DspTypes.h: missing AUTOSAR release"
#elif (DCM_AR_RELEASE_MAJOR_VERSION != 4U) || (DCM_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM_Dcm.h -> Dcm_DspTypes.h: incompatible AUTOSAR release"
#endif
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "BswM_Dcm.h -> BswM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "BswM_Dcm.h -> BswM_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Functions & Callbacks ======================================= */
#define BSWM_START_SEC_CODE
#include "BswM_MemMap.h"

/** Apply the 0x28 direction and traffic class for the selected network (SWS_BswM_00048).
 * @param[in] Network Configured channel.
 * @param[in] RequestedMode Dcm communication mode.
 * @par Return
 * None.
 * Preconditions: initialized.
 * Context: Dcm publication outside exclusive areas.
 * Reentrancy: the Dcm publisher serializes changes on this network.
 * Ownership: None.
 */
BSWM_CODE void BswM_Dcm_CommunicationMode_CurrentState(
    NetworkHandleType Network,
    Dcm_CommunicationModeType RequestedMode);

#define BSWM_STOP_SEC_CODE
#include "BswM_MemMap.h"

#endif
