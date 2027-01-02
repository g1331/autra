/** @file Reproduce aborted and reasserted communication requests in the ECU task. */
#include "BswM_Nm.h"
#include "CanIf.h"
#include "CanIf_Cfg.h"
#include "CanNm.h"
#include "Nm_Cfg.h"
#include "CanNm_Cfg.h"
#include "CanSM.h"
#include "ComM.h"
#include "ComM_Cfg.h"
#include "ComM_Internal.h"
#include "Rte_Ingress.h"
#include "SchM_Can.h"
#include "SchM_CanSM.h"
#include <assert.h>
#include <stdio.h>

#define Ingress_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Ingress_MemMap.h"
static boolean exercised Ingress_SEC_VAR_CLEARED_UNSPECIFIED; /**< Run once in the periodic ECU task. */
#define Ingress_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Ingress_MemMap.h"

#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
static Ingress_SEC_CODE void
step_bus(void)
{
    CanSM_MainFunction();
    Can_MainFunction_Mode();
}

static Ingress_SEC_CODE void
expect_bus(ComM_ModeType mode, Can_ControllerStateType controller)
{
    ComM_ModeType           actual;
    Can_ControllerStateType driver;
    assert(CanSM_GetCurrentComMode(ComMConf_ComMChannel_Host, &actual) == E_OK);
    assert(actual == mode);
    assert(CanIf_GetControllerMode(CanIfConf_CanIfCtrlCfg_Controller, &driver) == E_OK);
    assert(driver == controller);
}

static Ingress_SEC_CODE void
expect_nm_sleep(void)
{
    Nm_StateType state;
    Nm_ModeType  mode;
    assert(CanNm_GetState(ComMConf_ComMChannel_Host, &state, &mode) == E_OK);
    assert(state == NM_STATE_BUS_SLEEP && mode == NM_MODE_BUS_SLEEP);
}

static Ingress_SEC_CODE void
aborted_nm_start(void)
{
    assert(ComM_RequestComMode(ComMConf_ComMUser_HostUser, COMM_FULL_COMMUNICATION) == E_OK);
    step_bus();
    step_bus();
    step_bus();
    expect_bus(COMM_FULL_COMMUNICATION, CAN_CS_STARTED);
    expect_nm_sleep();

    assert(ComM_RequestComMode(ComMConf_ComMUser_HostUser, COMM_NO_COMMUNICATION) == E_OK);
    assert(ComM_RunChannel(ComMConf_ComMChannel_Host) == COMM_NO_COM_NO_PENDING_REQUEST);
    step_bus();
    step_bus();
    step_bus();
    expect_bus(COMM_NO_COMMUNICATION, CAN_CS_SLEEP);
    expect_nm_sleep();
}

static Ingress_SEC_CODE void
reasserted_full_mode(void)
{
    assert(CanSM_RequestComMode(ComMConf_ComMChannel_Host, COMM_FULL_COMMUNICATION) == E_OK);
    step_bus();
    step_bus();
    step_bus();
    expect_bus(COMM_FULL_COMMUNICATION, CAN_CS_STARTED);

    assert(CanSM_RequestComMode(ComMConf_ComMChannel_Host, COMM_NO_COMMUNICATION) == E_OK);
    step_bus();
    expect_bus(COMM_FULL_COMMUNICATION, CAN_CS_STOPPED);

    assert(CanSM_RequestComMode(ComMConf_ComMChannel_Host, COMM_FULL_COMMUNICATION) == E_OK);
    step_bus();
    expect_bus(COMM_FULL_COMMUNICATION, CAN_CS_SLEEP);
    step_bus();
    expect_bus(COMM_NO_COMMUNICATION, CAN_CS_SLEEP);
    step_bus();
    expect_bus(COMM_NO_COMMUNICATION, CAN_CS_STOPPED);
    step_bus();
    expect_bus(COMM_NO_COMMUNICATION, CAN_CS_STARTED);
    step_bus();
    expect_bus(COMM_FULL_COMMUNICATION, CAN_CS_STARTED);
    CanIf_PduModeType pdu_mode;
    assert(CanIf_GetPduMode(CanIfConf_CanIfCtrlCfg_Controller, &pdu_mode) == E_OK);
    assert(pdu_mode == CANIF_ONLINE);
}

static Ingress_SEC_CODE void
recover_and_change_rate(NetworkHandleType network)
{
    CanIf_PduModeType mode;
    const uint8       id = CanIfConf_CanIfCtrlCfg_Controller;
    assert(CanSM_SetEcuPassive(TRUE) == E_OK);
    assert(CanIf_GetPduMode(id, &mode) == E_OK && mode == CANIF_TX_OFFLINE_ACTIVE);
    assert(CanSM_SetEcuPassive(FALSE) == E_OK);
    assert(CanIf_GetPduMode(id, &mode) == E_OK && mode == CANIF_ONLINE);

    /* Complete the configured 30 ms TxEnsured interval before requesting a restart. */
    for (uint8 tick = 0u; tick < 30u; ++tick)
    {
        step_bus();
    }
    CanSM_TxTimeoutException(network);
    step_bus();
    expect_bus(COMM_FULL_COMMUNICATION, CAN_CS_STOPPED);
    step_bus();
    step_bus();
    expect_bus(COMM_FULL_COMMUNICATION, CAN_CS_STARTED);
    assert(CanIf_GetPduMode(id, &mode) == E_OK && mode == CANIF_ONLINE);

    assert(CanSM_SetBaudrate(network, 0u) == E_OK);
    step_bus();
    expect_bus(COMM_FULL_COMMUNICATION, CAN_CS_STOPPED);
    step_bus();
    step_bus();
    expect_bus(COMM_FULL_COMMUNICATION, CAN_CS_STARTED);
    assert(CanIf_GetPduMode(id, &mode) == E_OK && mode == CANIF_ONLINE);
}

Ingress_SEC_CODE void
Ingress_Periodic(void)
{
    if (!exercised)
    {
        exercised = TRUE;
        /* Verifies: SWS_Nm_00485, 00486 */
        const NetworkHandleType network = ComMConf_ComMChannel_Host;
        assert(Nm_Config.channel_count == 1u && Nm_Config.kernel_partition == 0u);
        assert(Nm_Config.channels[0].partition == Nm_Config.kernel_partition);
        assert(Nm_Config.channels[0].network == network && CanNm_Config.channels[0].network == network);
        assert(Nm_Config.channels[0].bus == NM_BUSNM_CANNM && !Nm_Config.channels[0].passive);
        uint8 node = 0u;
        assert(Nm_GetLocalNodeIdentifier(network, &node) == E_OK && node == 7u);
        /* The first scheduled tick has requested SLEEP. Finish initial PRE_NOCOM. */
        Can_MainFunction_Mode();
        CanSM_MainFunction();
        expect_bus(COMM_NO_COMMUNICATION, CAN_CS_SLEEP);
        aborted_nm_start();
        reasserted_full_mode();
        recover_and_change_rate(network);
        uint8             frame[CANNM_PDU_CAPACITY] = {0x45u, 0u, 0xaau};
        uint8             copy[CANNM_PDU_CAPACITY]  = {0u};
        const PduInfoType pdu                       = {frame, NULL_PTR, CanNm_Config.channels[0].length};
        assert(Nm_GetPduData(network, copy) == E_NOT_OK);
        assert(!BswM_TakeCarWakeUp(network));
        CanNm_RxIndication(CanNm_Config.receive[0].pdu, &pdu);
        assert(BswM_TakeCarWakeUp(network));
        assert(!BswM_TakeCarWakeUp(network));
        assert(Nm_GetPduData(network, copy) == E_OK);
        for (uint8 i = 0u; i < pdu.SduLength; ++i)
        {
            assert(frame[i] == copy[i]);
        }
        assert(Nm_GetNodeIdentifier(network, &node) == E_OK && node == frame[0]);
        (void)fputs("nm-mode-transitions=ok\n", stderr);
    }
}

Ingress_SEC_CODE Std_ReturnType
Ingress_ReadData(Dcm_DataElement_ApplicationValueType Data)
{
    for (uint8 i = 0u; i < 4u; ++i)
    {
        Data[i] = 0u;
    }
    return E_OK;
}
#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
