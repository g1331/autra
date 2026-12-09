/** @file Reproduce aborted and reasserted communication requests in the ECU task. */
#include "CanIf.h"
#include "CanIf_Cfg.h"
#include "CanNm.h"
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
static boolean exercised Ingress_VAR_CLEARED_UNSPECIFIED; /**< Run once in the periodic ECU task. */
#define Ingress_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Ingress_MemMap.h"

#define Ingress_START_SEC_CODE
#include "Ingress_MemMap.h"
static Ingress_CODE void step_bus(void)
{
    CanSM_MainFunction();
    Can_MainFunction_Mode();
}

static Ingress_CODE void expect_bus(ComM_ModeType mode, Can_ControllerStateType controller)
{
    ComM_ModeType actual;
    Can_ControllerStateType driver;
    assert(CanSM_GetCurrentComMode(ComMConf_ComMChannel_Host, &actual) == E_OK);
    assert(actual == mode);
    assert(CanIf_GetControllerMode(CanIfConf_CanIfCtrlCfg_Controller, &driver) == E_OK);
    assert(driver == controller);
}

static Ingress_CODE void expect_nm_sleep(void)
{
    Nm_StateType state;
    Nm_ModeType mode;
    assert(CanNm_GetState(ComMConf_ComMChannel_Host, &state, &mode) == E_OK);
    assert(state == NM_STATE_BUS_SLEEP && mode == NM_MODE_BUS_SLEEP);
}

static Ingress_CODE void aborted_nm_start(void)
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

static Ingress_CODE void reasserted_full_mode(void)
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
    step_bus();
    expect_bus(COMM_FULL_COMMUNICATION, CAN_CS_STARTED);
    CanIf_PduModeType pdu_mode;
    assert(CanIf_GetPduMode(CanIfConf_CanIfCtrlCfg_Controller, &pdu_mode) == E_OK);
    assert(pdu_mode == CANIF_ONLINE);
}

Ingress_CODE void Ingress_Periodic(void)
{
    if (!exercised) {
        exercised = TRUE;
        aborted_nm_start();
        reasserted_full_mode();
        (void)fputs("nm-mode-transitions=ok\n", stderr);
    }
}

Ingress_CODE Std_ReturnType Ingress_ReadData(Dcm_DataElement_ApplicationValueType Data)
{
    for (uint8 i = 0u; i < 4u; ++i) {
        Data[i] = 0u;
    }
    return E_OK;
}
#define Ingress_STOP_SEC_CODE
#include "Ingress_MemMap.h"
