/** @file CanIf callback declarations for CAN state management. */
#ifndef CANSM_CANIF_H
#define CANSM_CANIF_H

/* === Includes =========================================================== */
#include "CanSM.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANSM_AR_RELEASE_MAJOR_VERSION) || !defined(CANSM_AR_RELEASE_MINOR_VERSION)
#error "CanSM_CanIf.h -> CanSM.h: missing AUTOSAR release"
#elif (CANSM_AR_RELEASE_MAJOR_VERSION != 4U) || (CANSM_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanSM_CanIf.h -> CanSM.h: incompatible AUTOSAR release"
#endif

#endif
