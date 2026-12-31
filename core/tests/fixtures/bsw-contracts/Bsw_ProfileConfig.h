/** @file Independent BSW contract tests select the runtime's standalone defaults. */
#ifndef BSW_PROFILE_CONFIG_H
#define BSW_PROFILE_CONFIG_H
#define CANIF_DEV_ERROR_DETECT          STD_OFF
#define CANIF_TRCV_COUNT                0u
#define CANIF_TX_OFFLINE_ACTIVE_SUPPORT STD_OFF
#define ECU_CANSM_ENABLED               STD_OFF
#ifndef ECU_CANNM_ENABLED
#define ECU_CANNM_ENABLED STD_OFF
#endif
#define ECU_OSEKNM_ENABLED              STD_OFF
#define COMM_USER_CAPACITY              6u
#define COMM_CHANNEL_CAPACITY           6u
#ifndef CANIF_CONTROLLER_CAPACITY
#define CANIF_CONTROLLER_CAPACITY 6u
#endif
#ifndef CANTP_CONNECTION_CAPACITY
#define CANTP_CONNECTION_CAPACITY 1u
#endif
#define CANIF_RX_CAPACITY        32u
#define CANIF_TX_CAPACITY        32u
#define CANIF_TX_BUFFER_CAPACITY 3u
#define ECU_CDD_TX_ENABLED       STD_OFF
#endif
