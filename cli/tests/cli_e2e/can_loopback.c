/* Vendor-neutral, single-threaded consumer of freshly generated Config-Only tables. */
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "Can.h"
#include "Can_Cfg.h"
#include "CanIf.h"
#include "CanIf_Cfg.h"
#include "CanSM.h"
#include "CanSM_Cfg.h"
#include "CanTp.h"
#include "Com.h"
#include "Com_PBcfg.h"
#include "Dcm.h"
#include "Det.h"
#include "Det_Platform.h"
#include "LSduR.h"
#include "LSduR_Cfg.h"
#include "PduR.h"
#include "PduR_Cfg.h"
#include "Rte_EchoApplication.h"
#include "Rte_Main.h"

static Can_ControllerStateType controller_mode = CAN_CS_STOPPED;
static unsigned                writes          = 0u;
static unsigned                confirmations   = 0u;

/* No concurrent tasks or interrupts run in this executable. */
#define SINGLE_THREAD_SCHM(module, area)    \
    void SchM_Enter_##module##_##area(void) \
    {                                       \
    }                                       \
    void SchM_Exit_##module##_##area(void)  \
    {                                       \
    }
SINGLE_THREAD_SCHM(CanIf, CANIF_STATE)
SINGLE_THREAD_SCHM(LSduR, LSDUR_STATE)
SINGLE_THREAD_SCHM(PduR, PDUR_STATE)
SINGLE_THREAD_SCHM(Com, COM_STATE)
SINGLE_THREAD_SCHM(Det, DET_STATE)
SINGLE_THREAD_SCHM(CanSM, CANSM_STATE)
SINGLE_THREAD_SCHM(ComM, COMM_STATE)
SINGLE_THREAD_SCHM(BswM, BSWM_STATE)

boolean
Det_PlatformEnterDevelopmentReport(void)
{
    return TRUE;
}
void
Det_PlatformHalt(void)
{
    abort();
}

Std_ReturnType
Can_SetControllerMode(uint8 controller, Can_ControllerStateType mode)
{
    assert(controller == 0u);
    controller_mode = mode;
    CanIf_ControllerModeIndication(controller, mode);
    return E_OK;
}
Std_ReturnType
Can_GetControllerMode(uint8 controller, Can_ControllerStateType *mode)
{
    assert(controller == 0u);
    *mode = controller_mode;
    return E_OK;
}
Std_ReturnType
Can_SetBaudrate(uint8 controller, uint16 baudrate)
{
    (void)controller;
    (void)baudrate;
    abort();
}
Std_ReturnType
Can_GetControllerErrorState(uint8 controller, Can_ErrorStateType *state)
{
    (void)controller;
    (void)state;
    abort();
}
Std_ReturnType
Can_GetControllerRxErrorCounter(uint8 controller, uint8 *count)
{
    (void)controller;
    (void)count;
    abort();
}
Std_ReturnType
Can_GetControllerTxErrorCounter(uint8 controller, uint8 *count)
{
    (void)controller;
    (void)count;
    abort();
}

Std_ReturnType
Can_Write(Can_HwHandleType hth, const Can_PduType *frame)
{
    const uint8 expected[4] = {0x44u, 0x33u, 0x22u, 0x11u};
    uint8       bytes[4]    = {0u};
    assert(controller_mode == CAN_CS_STARTED);
    assert(hth == CanConf_CanHardwareObject_Transmit);
    assert(frame->id == 0x320u);
    assert(frame->length == sizeof(bytes));
    assert(frame->swPduHandle == CanIfConf_CanIfTxPduCfg_TxValue);
    assert(memcmp(frame->sdu, expected, sizeof(expected)) == 0);
    memcpy(bytes, frame->sdu, sizeof(bytes));
    ++writes;
    CanIf_TxConfirmation(frame->swPduHandle);
    ++confirmations;
    const Can_HwType  mailbox  = {frame->id, CanConf_CanHardwareObject_Receive, 0u};
    const PduInfoType received = {bytes, NULL_PTR, sizeof(bytes)};
    CanIf_RxIndication(&mailbox, &received);
    return E_OK;
}

/* Diagnostic routes stay linked to the generated tables. They must never be
 * selected by an application loopback frame; any accidental dispatch fails. */
void
CanTp_RxIndication(PduIdType id, const PduInfoType *info)
{
    (void)id;
    (void)info;
    abort();
}
void
CanTp_TxConfirmation(PduIdType id, Std_ReturnType result)
{
    (void)id;
    (void)result;
    abort();
}
Std_ReturnType
CanTp_Transmit(PduIdType id, const PduInfoType *info)
{
    (void)id;
    (void)info;
    abort();
}
BufReq_ReturnType
Dcm_StartOfReception(PduIdType id, const PduInfoType *info, PduLengthType length, PduLengthType *buffer)
{
    (void)id;
    (void)info;
    (void)length;
    (void)buffer;
    abort();
}
BufReq_ReturnType
Dcm_CopyRxData(PduIdType id, const PduInfoType *info, PduLengthType *buffer)
{
    (void)id;
    (void)info;
    (void)buffer;
    abort();
}
void
Dcm_TpRxIndication(PduIdType id, Std_ReturnType result)
{
    (void)id;
    (void)result;
    abort();
}
BufReq_ReturnType
Dcm_CopyTxData(PduIdType id, const PduInfoType *info, const RetryInfoType *retry, PduLengthType *available)
{
    (void)id;
    (void)info;
    (void)retry;
    (void)available;
    abort();
}
void
Dcm_TpTxConfirmation(PduIdType id, Std_ReturnType result)
{
    (void)id;
    (void)result;
    abort();
}
Std_ReturnType
EchoApplication_ReadData(Dcm_DataElement_ApplicationValueType data)
{
    (void)data;
    abort();
}

static void
check_generated_tables(void)
{
    unsigned application_rx = 0u;
    unsigned diagnostic_rx  = 0u;
    unsigned application_tx = 0u;
    unsigned diagnostic_tx  = 0u;
    assert(CanIf_Config.controller_count == 1u);
    assert(CanIf_Config.controllers[0].controller == 0u);
    assert(CanIf_Config.controllers[0].driver_controller == 0u);
    assert(CanIf_Config.receive_count == 2u);
    assert(CanIf_Config.transmit_count == 2u);
    for (uint16 i = 0u; i < CanIf_Config.receive_count; ++i)
    {
        const CanIf_RxPduConfigType *row = &CanIf_Config.receive[i];
        assert(row->controller == 0u);
        assert(row->accepts_fd == FALSE);
        if (row->pdu == CanIfConf_CanIfRxPduCfg_RxValue)
        {
            assert(row->can_id == 0x320u);
            assert(row->minimum_length == 4u);
            ++application_rx;
        }
        else
        {
            assert(row->pdu == CanIfConf_CanIfRxPduCfg_DiagRequest);
            assert(row->can_id == 0x700u);
            assert(row->minimum_length == 8u);
            ++diagnostic_rx;
        }
    }
    for (uint16 i = 0u; i < CanIf_Config.transmit_count; ++i)
    {
        const CanIf_TxPduConfigType *row = &CanIf_Config.transmit[i];
        assert(row->controller == 0u);
        if (row->pdu == CanIfConf_CanIfTxPduCfg_TxValue)
        {
            assert(row->can_id == 0x320u);
            assert(row->maximum_length == 4u);
            ++application_tx;
        }
        else
        {
            assert(row->pdu == CanIfConf_CanIfTxPduCfg_DiagResponse);
            assert(row->can_id == 0x708u);
            assert(row->maximum_length == 8u);
            ++diagnostic_tx;
        }
    }
    assert(application_rx == 1u && diagnostic_rx == 1u);
    assert(application_tx == 1u && diagnostic_tx == 1u);
    assert(Com_Config.pdu_count == 2u);
    assert(Com_Config.signal_count == 2u);
    for (uint16 i = 0u; i < Com_Config.pdu_count; ++i)
    {
        assert(Com_Config.pdus[i].length == 4u);
        assert(Com_Config.signals[i].type == COM_UINT32);
        assert(Com_Config.signals[i].bit_length == 32u);
    }
}

int
main(void)
{
    uint32 value = 0u;
    check_generated_tables();
    Det_Init(NULL_PTR);
    Det_Start();
    CanIf_Init(&CanIf_Config);
    CanSM_Init(&CanSM_Config);
    LSduR_Init(&LSduR_Config);
    PduR_Init(&PduR_Config);
    Com_Init(&Com_Config);
    assert(Rte_Start() == E_OK);
    assert(CanIf_SetControllerMode(0u, CAN_CS_STARTED) == E_OK);
    assert(CanIf_SetPduMode(0u, CANIF_ONLINE) == E_OK);
    Com_IpduGroupStart(ComConf_ComIPduGroup_RxGroup, TRUE);
    assert(Rte_Read_EchoApplication_RxValue_Value(&value) == RTE_E_NEVER_RECEIVED);
    assert(value == 0u);
    assert(CanIf_GetTxConfirmationState(0u) == CANIF_NO_NOTIFICATION);
    assert(Rte_Write_EchoApplication_TxValue_Value(0x11223344u) == E_OK);
    assert(Com_TriggerIPDUSend(PduRConf_PduRSrcPdu_TxValueSource) == E_OK);
    assert(writes == 1u);
    assert(confirmations == 1u);
    assert(CanIf_GetTxConfirmationState(0u) == CANIF_TX_RX_NOTIFICATION);
    assert(Rte_Read_EchoApplication_RxValue_Value(&value) == E_OK);
    assert(value == 0x11223344u);
    puts("CAN_LOOPBACK_PASS");
    return 0;
}
