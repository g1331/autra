/** @file Standalone BSW test fixture for Bsw_ProfileConfig. */
#ifndef TEST_C_BSW_PROFILECONFIG_H
#define TEST_C_BSW_PROFILECONFIG_H

#include "Std_Types.h"

#define CANIF_TX_OFFLINE_ACTIVE_SUPPORT STD_ON

#define ECU_CANSM_ENABLED         STD_ON
#define ECU_CANNM_ENABLED         STD_ON
#define ECU_OSEKNM_ENABLED        STD_ON
#define ECU_LINIF_ENABLED         STD_ON
#define ECU_LINSM_ENABLED         STD_ON
#define CANIF_DEV_ERROR_DETECT    STD_ON
#define CANIF_TRCV_COUNT          1u
#define CANIF_CONTROLLER_CAPACITY 1u
#define CANIF_RX_CAPACITY         4u
#define CANIF_TX_CAPACITY         4u
#define CANIF_TX_BUFFER_CAPACITY  3u
#ifndef ECU_CDD_TX_ENABLED
#define ECU_CDD_TX_ENABLED STD_OFF
#endif
#define CANTP_CONNECTION_CAPACITY 2u
#define COMM_USER_CAPACITY        1u
#define COMM_CHANNEL_CAPACITY     1u
#define DCM_DEV_ERROR_DETECT      STD_ON
#define DCM_RESTART_SUPPORT       STD_ON
#define DCM_COMM_CONTROL          STD_ON
#define DCM_DEM_SUPPORT           STD_ON
#define DCM_SNAPSHOT_SUPPORT      STD_ON

#endif
