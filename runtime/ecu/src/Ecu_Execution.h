/** @file Generated from the selected source contract. */
#ifndef ECU_EXECUTION_H
#define ECU_EXECUTION_H

/* === Includes =========================================================== */
#include "Ecu_Config.h"
#include "Can_Host.h"

/* === Private Functions ================================================== */
Ecu_StatusType Ecu_ExecutionTransmit(
    Can_TxSinkType sink,
    uint8 controller,
    PduIdType handle,
    uint32_t id,
    uint8_t dlc,
    const uint8_t *data,
    boolean brs,
    uint32 data_phase_bitrate);

#endif
