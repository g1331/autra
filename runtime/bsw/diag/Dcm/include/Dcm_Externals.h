/** @file Integrator callouts for the synchronous restart profile. */
#ifndef DCM_EXTERNALS_H
#define DCM_EXTERNALS_H

/* === Includes =========================================================== */
#include "Dcm.h"

/* === Public Functions & Callbacks ======================================= */
#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"

/** Commit retained conditions before permitting EXECUTE.
 * @param[in] OpStatus DCM_INITIAL for this synchronous binding.
 * @param[in] ProgConditions Connection and response flags to copy.
 * @return E_OK on durable handoff, E_NOT_OK otherwise.
 * Preconditions: retention storage available.
 * Context: Dcm executor or confirmation, outside exclusive areas.
 * Reentrancy: non-reentrant.
 * Ownership: caller retains the record.
 */
DCM_CODE Std_ReturnType
Dcm_SetProgConditions(Dcm_OpStatusType OpStatus, const Dcm_ProgConditionsType *ProgConditions);

/** Inspect retained conditions without consuming them.
 * @param[out] ProgConditions Valid only for a warm start.
 * @return DCM_WARM_START for a validated record, DCM_COLD_START otherwise.
 * Preconditions: retention storage available.
 * Context: ECU startup.
 * Reentrancy: non-reentrant.
 * Ownership: caller owns the output.
 */
DCM_CODE Dcm_EcuStartModeType Dcm_GetProgConditions(Dcm_ProgConditionsType *ProgConditions);

#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"
#endif
