/** @file Fail on unexpected dispatch outside the generated NM routes.
 * The linked CanIf, LSduR and ComM tables also reference diagnostics and application PDUs.
 */
#include "cortex_m_port.h"
#include "Can.h"
#include "CanIf.h"
#include "BswM_ComM.h"
#include "BswM_CanSM.h"
#include "Dcm_ComM.h"
#include "PduR_CanIf.h"
#include "CanTp.h"
#include "Target_CortexM_Os.h"

static void
Unexpected(const char *service)
{
    CortexM_UartPuts("PROBE_FAULT ");
    CortexM_UartPuts(service);
    CortexM_UartPuts("\n");
    CortexM_SemihostingExit(1u);
}

static Can_ControllerStateType controller_mode = CAN_CS_STOPPED;

Std_ReturnType
Can_SetControllerMode(uint8 Controller, Can_ControllerStateType Transition)
{
    Std_ReturnType status = E_NOT_OK;
    if ((Controller != 0u) || (Transition != CAN_CS_STARTED))
    {
        Unexpected("Can_SetControllerMode");
    }
    else
    {
        controller_mode = Transition;
        CanIf_ControllerModeIndication(Controller, Transition);
        status = E_OK;
    }
    return status;
}

Std_ReturnType
Can_GetControllerMode(uint8 Controller, Can_ControllerStateType *ControllerModePtr)
{
    Std_ReturnType status = E_NOT_OK;
    if ((Controller != 0u) || (ControllerModePtr == NULL_PTR))
    {
        Unexpected("Can_GetControllerMode");
    }
    else
    {
        *ControllerModePtr = controller_mode;
        status             = E_OK;
    }
    return status;
}

Std_ReturnType
Can_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr)
{
    (void)ControllerId;
    (void)ErrorStatePtr;
    Unexpected("Can_GetControllerErrorState");
    return E_NOT_OK;
}

Std_ReturnType
Can_GetControllerRxErrorCounter(uint8 ControllerId, uint8 *RxErrorCounterPtr)
{
    (void)ControllerId;
    (void)RxErrorCounterPtr;
    Unexpected("Can_GetControllerRxErrorCounter");
    return E_NOT_OK;
}

Std_ReturnType
Can_GetControllerTxErrorCounter(uint8 ControllerId, uint8 *TxErrorCounterPtr)
{
    (void)ControllerId;
    (void)TxErrorCounterPtr;
    Unexpected("Can_GetControllerTxErrorCounter");
    return E_NOT_OK;
}

Std_ReturnType
Can_SetBaudrate(uint8 Controller, uint16 BaudRateConfigID)
{
    (void)Controller;
    (void)BaudRateConfigID;
    Unexpected("Can_SetBaudrate");
    return E_NOT_OK;
}

void
BswM_ComM_CurrentMode(NetworkHandleType Network, ComM_ModeType RequestedMode)
{
    (void)Network;
    (void)RequestedMode;
    Unexpected("BswM_ComM_CurrentMode");
}

void
BswM_CanSM_CurrentState(NetworkHandleType Network, CanSM_BswMCurrentStateType CurrentState)
{
    (void)Network;
    (void)CurrentState;
    Unexpected("BswM_CanSM_CurrentState");
}

void
Dcm_ComM_NoComModeEntered(uint8 NetworkId)
{
    (void)NetworkId;
    Unexpected("Dcm_ComM_NoComModeEntered");
}

void
Dcm_ComM_FullComModeEntered(uint8 NetworkId)
{
    (void)NetworkId;
    Unexpected("Dcm_ComM_FullComModeEntered");
}

void
Dcm_ComM_SilentComModeEntered(uint8 NetworkId)
{
    (void)NetworkId;
    Unexpected("Dcm_ComM_SilentComModeEntered");
}

void
PduR_CanIfRxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr)
{
    (void)RxPduId;
    (void)PduInfoPtr;
    Unexpected("PduR_CanIfRxIndication");
}

void
PduR_CanIfTxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    (void)TxPduId;
    (void)result;
    Unexpected("PduR_CanIfTxConfirmation");
}

Std_ReturnType
PduR_CanIfTriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr)
{
    (void)TxPduId;
    (void)PduInfoPtr;
    Unexpected("PduR_CanIfTriggerTransmit");
    return E_NOT_OK;
}

void
CanTp_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr)
{
    (void)RxPduId;
    (void)PduInfoPtr;
    Unexpected("CanTp_RxIndication");
}

void
CanTp_TxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    (void)TxPduId;
    (void)result;
    Unexpected("CanTp_TxConfirmation");
}

void
TargetCortexM_OnShutdownHaltIteration(uint32 iteration)
{
    (void)iteration;
    Unexpected("TargetCortexM_OnShutdownHaltIteration");
}

void
ShutdownHook(StatusType Error)
{
    (void)Error;
    Unexpected("ShutdownHook");
}
