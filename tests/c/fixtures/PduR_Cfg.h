#ifndef TEST_C_PDUR_CFG_H
#define TEST_C_PDUR_CFG_H
#include "PduR.h"
#define PDUR_CDD_TRANSMIT          PduR_CddTransmit
#define PDUR_CDD_LOWER_MODULE      PDUR_LO_CANTP
#define PDUR_CDD_CANCEL_RX_ENABLED STD_OFF
#define PDUR_CDD_CANCEL_TX_ENABLED STD_ON
#define PDUR_CDD_CANCEL_TRANSMIT   PduR_CddCancelTransmit
#define PDUR_CDD_CHANNEL_COUNT     1u
extern const PduR_PBConfigType    PduR_Config;
extern const PduR_CancelRouteType PduR_CancelTxRoutes[PDUR_CDD_CHANNEL_COUNT];
Std_ReturnType                    PduR_CddTransmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr);
Std_ReturnType                    PduR_CddCancelTransmit(PduIdType TxPduId);
#endif
