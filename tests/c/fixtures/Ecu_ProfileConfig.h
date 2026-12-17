/** @file Standalone BSW test fixture for Ecu_ProfileConfig. */
#ifndef TEST_C_ECU_PROFILECONFIG_H
#define TEST_C_ECU_PROFILECONFIG_H

#include "Std_Types.h"

#define CANIF_TX_OFFLINE_ACTIVE_SUPPORT STD_ON

#define ECU_CANSM_ENABLED          STD_ON
#define ECU_CANNM_ENABLED          STD_ON
#define ECU_LINIF_ENABLED          STD_ON
#define ECU_LINSM_ENABLED          STD_ON
#define CAN_HOST_QUEUED_COMPLETION STD_ON
#define CAN_RX_POLLING             STD_ON
#define CAN_TX_POLLING             STD_ON
#define CAN_BUSOFF_POLLING         STD_ON
#define CAN_CONTROLLER_CAPACITY    1u
#define CAN_HOH_CAPACITY           2u
#define CANIF_CONTROLLER_CAPACITY  1u
#define CANIF_RX_CAPACITY          4u
#define CANIF_TX_CAPACITY          4u
#define CANIF_TX_BUFFER_CAPACITY   3u
#define ECU_CDD_TX_ENABLED         STD_OFF
#define CANTP_CONNECTION_CAPACITY  2u
#define COMM_USER_CAPACITY         1u
#define COMM_CHANNEL_CAPACITY      1u
#define DCM_DEV_ERROR_DETECT       STD_ON
#define DCM_RESTART_SUPPORT        STD_ON
#define DCM_COMM_CONTROL           STD_ON
#define DCM_DEM_SUPPORT            STD_ON
#define DCM_SNAPSHOT_SUPPORT       STD_ON

#endif
