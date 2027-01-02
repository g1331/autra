/** @file These enum constants conflict with any leaked function declarations. */
#include "Nm.h"

enum
{
    Nm_DisableCommunication,
    Nm_EnableCommunication,
    Nm_GetPduData,
    Nm_GetNodeIdentifier,
    Nm_GetLocalNodeIdentifier,
    Nm_RepeatMessageRequest,
    Nm_TxTimeoutException,
    Nm_RemoteSleepIndication,
    Nm_RemoteSleepCancellation,
    Nm_CoordReadyToSleepIndication,
    Nm_CoordReadyToSleepCancellation,
    Nm_CarWakeUpIndication,
    Nm_PncBitVectorRxIndication,
    Nm_PncBitVectorTxIndication,
    Nm_PncBitVectorTxConfirmation,
    Nm_UpdateIRA
};
