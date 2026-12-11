/** @file Reference ECU configuration for compiling the runtime IDE index. */
#ifndef TEST_C_ECU_TARGETCONFIG_H
#define TEST_C_ECU_TARGETCONFIG_H

#include "Ecu_ProfileConfig.h"
#include "Os_Target.h"

#define ECU_TARGET_TASK                  0u
#define ECU_TARGET_EVENT_PERIODIC        1u
#define ECU_TARGET_DATA_RECEIVED_ENABLED STD_OFF
#define ECU_TARGET_EVENT_DATA_RECEIVED   0u
#define ECU_TARGET_EVENT_IO              2u
#define ECU_MAX_PDU_PAYLOAD              8u
#define ECU_TARGET_DIAGNOSTIC_RX_CAN_ID  0x7E0u
#define ECU_TARGET_PERSISTENCE           STD_ON

extern const Os_TargetConfigType Ecu_OsConfig;

Std_ReturnType Ecu_StackBootstrap(uint8 *reached);
Std_ReturnType Ecu_StackPrepare(uint8 *reached);
Std_ReturnType Ecu_StackRunCycle(EventMaskType events);
Std_ReturnType Ecu_StackRetire(uint8 reached, StatusType reason);

#endif
