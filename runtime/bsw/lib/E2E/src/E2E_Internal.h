/** @file Common P01/P02 receiver transition. */
#ifndef E2E_INTERNAL_H
#define E2E_INTERNAL_H

/* === Includes =========================================================== */
#include "E2E.h"

/* === Private Functions ================================================== */
#define E2E_START_SEC_CODE
#include "E2E_MemMap.h"
E2E_CODE void E2E_CheckSequence(
    E2E_P01CheckStateType *state,
    uint8 counter,
    boolean correct,
    uint8 limit,
    uint8 deltaInit,
    uint8 maxQuiet,
    uint8 syncInit);
#define E2E_STOP_SEC_CODE
#include "E2E_MemMap.h"
#endif
