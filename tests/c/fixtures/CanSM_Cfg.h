/** @file Standalone BSW test fixture for CanSM_Cfg. */
#ifndef TEST_C_CANSM_CFG_H
#define TEST_C_CANSM_CFG_H

#include "CanSM.h"

#define CANSM_NETWORK_CAPACITY          1u
#define CANSM_CONTROLLER_CAPACITY       2u
#define CANSM_DEV_ERROR_DETECT          STD_ON
#define CANSM_VERSION_INFO_API          STD_OFF
#define CANSM_SET_BAUDRATE_API          STD_ON
#define CANSM_TX_OFFLINE_ACTIVE_SUPPORT STD_ON
#define CANSM_PNC_SUPPORT               STD_ON
void CanNm_ConfirmPnAvailability(NetworkHandleType network);

#endif
