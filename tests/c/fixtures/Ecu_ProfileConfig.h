/** @file Standalone BSW test fixture for Ecu_ProfileConfig. */
#ifndef TEST_C_ECU_PROFILECONFIG_H
#define TEST_C_ECU_PROFILECONFIG_H

#include "Bsw_ProfileConfig.h"

#define CAN_HOST_QUEUED_COMPLETION STD_ON
#define CAN_RX_POLLING             STD_ON
#define CAN_TX_POLLING             STD_ON
#define CAN_BUSOFF_POLLING         STD_ON
#define CAN_CONTROLLER_CAPACITY    1u
#define CAN_HOH_CAPACITY           2u

#endif
