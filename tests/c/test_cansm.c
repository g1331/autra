/** @file CanSM state machine and ordered Bus-Off recovery effects. */
#include "BswM_CanSM.h"
#include "CanIf.h"
#include "CanSM_CanIf.h"
#include "CanTrcv.h"
#include "CanTrcv_Cbk.h"
#include "SchM_CanTrcv.h"
#include "ComM.h"
#include "Det.h"
#include "SchM_CanSM.h"
#include "unity.h"

enum
{
    NETWORK    = 6u,
    CONTROLLER = 3u,
    EVENT      = 17u
};

enum
{
    SECOND = 8u,
    STOP   = 10u,
    START  = 20u,
    SLEEP  = 30u,
    PDU    = 40u,
    BSW    = 50u,
    COMM   = 60u,
    DEM    = 70u,
    BAUD   = 80u,
    PN     = 90u,
    DELAY  = 91u
};
static uint16                  effects[128];
static size_t                  effect_count;
static Can_ControllerStateType actual[2];
static CanIf_PduModeType       pdu[2];
static boolean                 locked;
static uint8                   errors;
static uint8                   service_id;
static uint8                   error_id;
static uint8                   runtime_errors;
static boolean                 reject;
static boolean                 direct;
static boolean                 confirmed;
static uint8
index_of(uint8 id)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_TRUE((id == CONTROLLER) || (id == SECOND));
    return id == CONTROLLER ? 0u : 1u;
}
static void
record(uint16 effect)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_LESS_THAN_UINT(sizeof(effects) / sizeof(effects[0]), effect_count);
    effects[effect_count] = effect;
    ++effect_count;
}

void
SchM_Enter_CanSM_CANSM_STATE(void)
{
    TEST_ASSERT_FALSE(locked);
    locked = TRUE;
}

void
SchM_Exit_CanSM_CANSM_STATE(void)
{
    TEST_ASSERT_TRUE(locked);
    locked = FALSE;
}

static void
indicate(uint8 id, Can_ControllerStateType mode)
{
    actual[index_of(id)] = mode;
    CanSM_ControllerModeIndication(id, mode);
}
Std_ReturnType
CanIf_SetControllerMode(uint8 id, Can_ControllerStateType mode)
{
    record((mode == CAN_CS_SLEEP ? SLEEP : mode == CAN_CS_STOPPED ? STOP : START) + index_of(id));
    return reject ? E_NOT_OK : E_OK;
}
Std_ReturnType
CanIf_GetControllerMode(uint8 id, Can_ControllerStateType *mode)
{
    *mode = actual[index_of(id)];
    return E_OK;
}
Std_ReturnType
CanIf_GetPduMode(uint8 id, CanIf_PduModeType *mode)
{
    *mode = pdu[index_of(id)];
    return E_OK;
}
Std_ReturnType
CanIf_SetPduMode(uint8 id, CanIf_PduModeType mode)
{
    pdu[index_of(id)] = mode;
    record(PDU + mode);
    return E_OK;
}
CanIf_NotifStatusType
CanIf_GetTxConfirmationState(uint8 id)
{
    return (confirmed || index_of(id) == 0u) ? CANIF_TX_RX_NOTIFICATION : CANIF_NO_NOTIFICATION;
}
Std_ReturnType
CanIf_SetBaudrate(uint8 id, uint16 rate)
{
    TEST_ASSERT_EQUAL_UINT(17u, rate);
    record(BAUD + index_of(id));
    return (direct || actual[index_of(id)] == CAN_CS_STOPPED) ? E_OK : E_NOT_OK;
}
void
CanNm_ConfirmPnAvailability(NetworkHandleType network_id)
{
    TEST_ASSERT_EQUAL_UINT(NETWORK, network_id);
    record(PN);
}
void
BswM_CanSM_CurrentState(NetworkHandleType id, CanSM_BswMCurrentStateType state)
{
    TEST_ASSERT_EQUAL_UINT(NETWORK, id);
    record(BSW + state);
}
void
ComM_BusSM_ModeIndication(NetworkHandleType id, ComM_ModeType mode)
{
    TEST_ASSERT_EQUAL_UINT(NETWORK, id);
    record(COMM + mode);
}
Std_ReturnType
Det_ReportRuntimeError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(140u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    TEST_ASSERT_EQUAL_UINT(5u, service);
    TEST_ASSERT_EQUAL_UINT(10u, error);
    ++runtime_errors;
    return E_OK;
}
Std_ReturnType
Det_ReportError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(140u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    ++errors;
    service_id = service;
    error_id   = error;
    return E_OK;
}

static Std_ReturnType
report_bus_off(Dem_EventIdType event, Dem_EventStatusType status)
{
    TEST_ASSERT_EQUAL_UINT(EVENT, event);
    record(DEM + status);
    return E_OK;
}
static void
delay(NetworkHandleType id, uint8 *cycles)
{
    TEST_ASSERT_EQUAL_UINT(NETWORK, id);
    *cycles = 1u;
    record(DELAY);
}
static const uint8            ids[] = {CONTROLLER, SECOND};
static CanSM_NetworkType      network;
static const CanSM_ConfigType config = {&network, 1u, ids, 2u, 1u};

void
setUp(void)
{
    effect_count   = 0u;
    errors         = 0u;
    runtime_errors = 0u;
    reject         = FALSE;
    direct         = FALSE;
    confirmed      = FALSE;
    network =
        (CanSM_NetworkType){NETWORK, 0u, 2u, 2u, 2u, 4u, 3u, EVENT, report_bus_off, 0u, FALSE, NULL_PTR, NULL_PTR};
    for (uint8 i = 0u; i < 2u; ++i)
    {
        actual[i] = CAN_CS_STOPPED;
        pdu[i]    = CANIF_OFFLINE;
    }
}
void
tearDown(void)
{
    TEST_ASSERT_FALSE(locked);
}

static void
expect_current_mode(ComM_ModeType expected)
{
    ComM_ModeType actual = (ComM_ModeType)0xffu;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_GetCurrentComMode(NETWORK, &actual));
    TEST_ASSERT_EQUAL_UINT(expected, actual);
}

/* Verifies: SWS_CanSM_00184, 00278, 00424 */
/* Verifies[CanSM]: SWS_BSW_00045 */
/* Verifies: SWS_CanSM_00282 */
/* Verifies[CanSM]: SWS_BSW_00243 */
static void
test_SWS_CanSM_00188_services_report_uninitialized(void)
{
    ComM_ModeType current = COMM_FULL_COMMUNICATION;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanSM_GetCurrentComMode(NETWORK, &current));
    TEST_ASSERT_EQUAL_UINT(1u, errors);
    TEST_ASSERT_EQUAL_HEX8(0x03u, service_id);
    TEST_ASSERT_EQUAL_HEX8(0x01u, error_id);
    TEST_ASSERT_EQUAL_UINT(COMM_FULL_COMMUNICATION, current);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanSM_RequestComMode(NETWORK, COMM_FULL_COMMUNICATION));
    TEST_ASSERT_EQUAL_UINT(2u, errors);
    TEST_ASSERT_EQUAL_HEX8(0x02u, service_id);
    TEST_ASSERT_EQUAL_HEX8(0x01u, error_id);
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
}

/* Verifies: SWS_CanSM_00183, 00370, 00372 */
static void
test_SWS_CanSM_00187_unknown_network_cannot_change_mode(void)
{
    CanSM_Init(&config);
    ComM_ModeType current = COMM_FULL_COMMUNICATION;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanSM_GetCurrentComMode(NETWORK + 1u, &current));
    TEST_ASSERT_EQUAL_UINT(1u, errors);
    TEST_ASSERT_EQUAL_HEX8(0x03u, service_id);
    TEST_ASSERT_EQUAL_HEX8(0x03u, error_id);
    TEST_ASSERT_EQUAL_UINT(COMM_FULL_COMMUNICATION, current);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanSM_RequestComMode(NETWORK + 1u, COMM_FULL_COMMUNICATION));
    TEST_ASSERT_EQUAL_UINT(2u, errors);
    TEST_ASSERT_EQUAL_HEX8(0x02u, service_id);
    TEST_ASSERT_EQUAL_HEX8(0x03u, error_id);
    expect_current_mode(COMM_NO_COMMUNICATION);
}

static void
both(Can_ControllerStateType mode)
{
    indicate(CONTROLLER, mode);
    indicate(SECOND, mode);
    CanSM_MainFunction();
}
static void
expect(const uint16 *events, size_t count)
{
    TEST_ASSERT_EQUAL_UINT(count, effect_count);
    TEST_ASSERT_EQUAL_UINT16_ARRAY(events, effects, count);
    effect_count = 0u;
}
#define EXPECT(...) expect((uint16[]){__VA_ARGS__}, sizeof((uint16[]){__VA_ARGS__}) / sizeof(uint16))

/* Verifies: SWS_CanSM_00023, 00062, 00063, 00182, 00186, 00284 */
/* Verifies: SWS_CanSM_00369, 00371, 00423, 00425, 00428, 00435 */
/* Verifies: SWS_CanSM_00487–00489, 00491–00493, 00539, 00540, 00555–00558, 00560 */
/* Verifies: SWS_CanSM_00638 */
/* Verifies[CanSM]: SWS_BSW_00071, 00156 */
static void
online(void)
{
    CanSM_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanSM_RequestComMode(NETWORK, COMM_FULL_COMMUNICATION));
    CanSM_MainFunction();
    EXPECT(SLEEP, SLEEP + 1);
    both(CAN_CS_SLEEP);
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_FULL_COMMUNICATION));
    CanSM_MainFunction();
    EXPECT(STOP, STOP + 1);
    both(CAN_CS_STOPPED);
    EXPECT(START, START + 1);
    indicate(SECOND, CAN_CS_STARTED);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    expect_current_mode(COMM_NO_COMMUNICATION);
    indicate(CONTROLLER, CAN_CS_STARTED);
    CanSM_MainFunction();
    EXPECT(PDU + CANIF_ONLINE, PDU + CANIF_ONLINE, COMM + COMM_FULL_COMMUNICATION, BSW + CANSM_BSWM_FULL_COMMUNICATION);
    expect_current_mode(COMM_FULL_COMMUNICATION);
}

/* Verifies: SWS_CanSM_00426, 00430, 00431, 00434, 00464–00466, 00468–00470 */
/* Verifies: SWS_CanSM_00499, 00538, 00541, 00506, 00530, 00600 */
/* Verifies: SWS_CanSM_00603–00606, 00651, 00658, 00660, 91001 */
/* Verifies[CanSM]: SWS_BSW_00072 */
static void
test_shutdown(void)
{
    online();
    CanSM_DeInit();
    TEST_ASSERT_EQUAL_UINT(0x0bu, error_id);
    TEST_ASSERT_EQUAL_UINT(0x14u, service_id);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_SILENT_COMMUNICATION));
    CanSM_MainFunction();
    EXPECT(
        BSW + CANSM_BSWM_SILENT_COMMUNICATION,
        PDU + CANIF_TX_OFFLINE,
        PDU + CANIF_TX_OFFLINE,
        COMM + COMM_SILENT_COMMUNICATION);
    actual[0] = CAN_CS_STOPPED;
    CanSM_ControllerBusOff(CONTROLLER);
    CanSM_MainFunction();
    EXPECT(DEM + DEM_EVENT_STATUS_PREFAILED, STOP + 1);
    both(CAN_CS_STOPPED);
    EXPECT(START, START + 1);
    both(CAN_CS_STARTED);
    EXPECT(PDU + CANIF_TX_OFFLINE, PDU + CANIF_TX_OFFLINE);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_NO_COMMUNICATION));
    CanSM_MainFunction();
    EXPECT(BSW + CANSM_BSWM_NO_COMMUNICATION, STOP, STOP + 1);
    both(CAN_CS_STOPPED);
    EXPECT(SLEEP, SLEEP + 1);
    indicate(CONTROLLER, CAN_CS_SLEEP);
    CanSM_MainFunction();
    expect_current_mode(COMM_SILENT_COMMUNICATION);
    indicate(SECOND, CAN_CS_SLEEP);
    CanSM_MainFunction();
    EXPECT(COMM + COMM_NO_COMMUNICATION);
    expect_current_mode(COMM_NO_COMMUNICATION);
    CanSM_DeInit();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanSM_SetBaudrate(NETWORK, 17u));
    TEST_ASSERT_EQUAL_UINT(1u, error_id);
}

/* Verifies: SWS_CanSM_00508, 00509, 00511, 00516–00518, 00521, 00522 */
/* Verifies[CanSM]: SWS_BSW_00066 */
/* Verifies: SWS_CanSM_00064, 00235, 00500, 00510, 00636, 00637 */
/* Verifies: SWS_CanSM_00653, 00666 */
/* Verifies[CanSM]: SWS_BSW_00046, 00205 */
static void
test_SWS_CanSM_00515_repeated_bus_off_uses_l2_before_enabling_tx(void)
{
    uint8 count   = 0u;
    network.delay = delay;
    online();
    /* Verifies: SWS_CanSM_00496, 00498, 00514 */
    for (uint8 incident = 0u; incident < 2u; ++incident)
    {
        actual[0] = CAN_CS_STOPPED;
        CanSM_ControllerBusOff(CONTROLLER);
        TEST_ASSERT_EQUAL_UINT(0u, effect_count);
        CanSM_MainFunction();
        EXPECT(
            BSW + CANSM_BSWM_BUS_OFF,
            COMM + COMM_SILENT_COMMUNICATION,
            DELAY,
            DEM + DEM_EVENT_STATUS_PREFAILED,
            STOP + 1);
        expect_current_mode(COMM_SILENT_COMMUNICATION);
        TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_GetBusOffCount(NETWORK, &count));
        TEST_ASSERT_EQUAL_UINT(incident + 1u, count);
        both(CAN_CS_STOPPED);
        EXPECT(START, START + 1);
        both(CAN_CS_STARTED);
        EXPECT(PDU + CANIF_TX_OFFLINE, PDU + CANIF_TX_OFFLINE);
        for (uint8 tick = 2u; tick < (incident == 0u ? 3u : 5u); ++tick)
        {
            TEST_ASSERT_EQUAL_UINT(0u, effect_count);
            CanSM_MainFunction();
        }
        EXPECT(
            PDU + CANIF_ONLINE,
            PDU + CANIF_ONLINE,
            BSW + CANSM_BSWM_FULL_COMMUNICATION,
            COMM + COMM_FULL_COMMUNICATION);
    }
    /* SWS_CanSM_00496, 00498, 00514, 00515: a stale STOPPED cannot restart TxEnsured. */
    CanSM_MainFunction();
    CanSM_ControllerModeIndication(SECOND, CAN_CS_STOPPED);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_GetBusOffCount(NETWORK, &count));
    TEST_ASSERT_EQUAL_UINT(2u, count);
    CanSM_MainFunction();
    EXPECT(DEM + DEM_EVENT_STATUS_PASSED);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_GetBusOffCount(NETWORK, &count));
    TEST_ASSERT_EQUAL_UINT(0u, count);
    TEST_ASSERT_EQUAL_UINT(0u, runtime_errors);
}

/* Verifies: SWS_CanSM_00385, 00471, 00664 */
/* Verifies[CanSM]: SWS_BSW_00219, 00222 */
static void
test_retries(void)
{
    network.timeout_event = EVENT;
    network.bus_off_event = 0u;
    CanSM_Init(&config);
    CanSM_MainFunction();
    EXPECT(SLEEP, SLEEP + 1);
    indicate(SECOND, CAN_CS_SLEEP);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    reject = TRUE;
    CanSM_MainFunction();
    EXPECT(SLEEP);
    TEST_ASSERT_EQUAL_UINT(0u, runtime_errors);
    reject = FALSE;
    CanSM_MainFunction();
    EXPECT(DEM + DEM_EVENT_STATUS_PREFAILED, SLEEP);
    TEST_ASSERT_EQUAL_UINT(1u, runtime_errors);
    indicate(CONTROLLER, CAN_CS_SLEEP);
    CanSM_MainFunction();
    CanSM_DeInit();
    TEST_ASSERT_EQUAL_UINT(0u, errors);
}

/* Verifies: SWS_CanSM_00497 */
/* Verifies: SWS_CanSM_00429, 00433, 00410, 00503, 00505, 00507 */
/* Verifies: SWS_CanSM_00528, 00529, 00531, 00543, 00561, 00569 */
/* Verifies: SWS_CanSM_00584, 00642, 00644–00646, 00649, 00650, 00655 */
/* Verifies: SWS_CanSM_00656, 00667, 00668, 00670, 91004 */
/* Verifies[CanSM]: SWS_BSW_00134 */
static void
test_extensions(void)
{
    network.polling = TRUE;
    online();
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    confirmed = TRUE;
    CanSM_MainFunction();
    EXPECT(DEM + DEM_EVENT_STATUS_PASSED);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_SetEcuPassive(TRUE));
    EXPECT(PDU + CANIF_TX_OFFLINE_ACTIVE, PDU + CANIF_TX_OFFLINE_ACTIVE);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_SetEcuPassive(FALSE));
    EXPECT(PDU + CANIF_ONLINE, PDU + CANIF_ONLINE);
    CanSM_TxTimeoutException(NETWORK);
    CanSM_MainFunction();
    EXPECT(STOP, STOP + 1);
    both(CAN_CS_STOPPED);
    EXPECT(START, START + 1);
    both(CAN_CS_STARTED);
    EXPECT(PDU + CANIF_ONLINE, PDU + CANIF_ONLINE);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_SetBaudrate(NETWORK, 17u));
    CanSM_MainFunction();
    EXPECT(BSW + CANSM_BSWM_CHANGE_BAUDRATE, BAUD, BAUD + 1, STOP, STOP + 1);
    both(CAN_CS_STOPPED);
    EXPECT(COMM + COMM_NO_COMMUNICATION, BAUD, BAUD + 1, START, START + 1);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_SILENT_COMMUNICATION));
    both(CAN_CS_STARTED);
    EXPECT(
        BSW + CANSM_BSWM_SILENT_COMMUNICATION,
        PDU + CANIF_TX_OFFLINE,
        PDU + CANIF_TX_OFFLINE,
        COMM + COMM_SILENT_COMMUNICATION);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanSM_SetBaudrate(NETWORK, 17u));
    CanSM_ConfirmCtrlPnAvailability(SECOND);
    EXPECT(PN);
    CanSM_ConfirmCtrlPnAvailability(99u);
    TEST_ASSERT_EQUAL_UINT(4u, error_id);
}
/* Verifies: SWS_CanSM_00189, 00190, 00360, 00396–00398, 00411, 00412 */
/* Verifies: SWS_CanSM_00502, 00504, 00654, 00669 */
/* Verifies[CanSM]: SWS_BSW_00037, 00042, 00049, 00050, 00201, 00203 */
/* Verifies[CanSM]: SWS_BSW_00212, 00255 */
static void
test_guards(void)
{
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, errors);
    CanSM_TransceiverModeIndication(0u, CANTRCV_TRCVMODE_NORMAL);
    TEST_ASSERT_EQUAL_UINT(1u, error_id);
    TEST_ASSERT_EQUAL_UINT(9u, service_id);
    CanSM_CheckTransceiverWakeFlagIndication(0u);
    TEST_ASSERT_EQUAL_UINT(1u, error_id);
    TEST_ASSERT_EQUAL_UINT(10u, service_id);
    CanSM_ControllerBusOff(CONTROLLER);
    TEST_ASSERT_EQUAL_UINT(1u, error_id);
    CanSM_ControllerModeIndication(CONTROLLER, CAN_CS_STARTED);
    TEST_ASSERT_EQUAL_UINT(1u, error_id);
    CanSM_ConfirmCtrlPnAvailability(CONTROLLER);
    TEST_ASSERT_EQUAL_UINT(1u, error_id);
    CanSM_TxTimeoutException(NETWORK);
    TEST_ASSERT_EQUAL_UINT(1u, error_id);
    CanSM_DeInit();
    TEST_ASSERT_EQUAL_UINT(1u, error_id);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanSM_SetEcuPassive(TRUE));
    TEST_ASSERT_EQUAL_UINT(1u, error_id);
    CanSM_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(2u, error_id);
    CanSM_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanSM_GetCurrentComMode(NETWORK, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT(2u, error_id);
    CanSM_TransceiverModeIndication(0u, CANTRCV_TRCVMODE_NORMAL);
    TEST_ASSERT_EQUAL_UINT(5u, error_id);
    CanSM_CheckTransceiverWakeFlagIndication(0u);
    TEST_ASSERT_EQUAL_UINT(5u, error_id);
    CanSM_ControllerBusOff(99u);
    TEST_ASSERT_EQUAL_UINT(4u, error_id);
    CanSM_ControllerModeIndication(99u, CAN_CS_STOPPED);
    TEST_ASSERT_EQUAL_UINT(4u, error_id);
    CanSM_TxTimeoutException(99u);
    TEST_ASSERT_EQUAL_UINT(3u, error_id);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanSM_SetBaudrate(99u, 17u));
    TEST_ASSERT_EQUAL_UINT(3u, error_id);
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
}

/* Verifies: SWS_CanSM_00427, 00432, 00550, 00639, 00641, 00647 */
static void
test_direct_baud_and_passive(void)
{
    online();
    direct = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_SetEcuPassive(TRUE));
    EXPECT(PDU + CANIF_TX_OFFLINE_ACTIVE, PDU + CANIF_TX_OFFLINE_ACTIVE);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_SetBaudrate(NETWORK, 17u));
    for (uint8 i = 0u; i < 4u; ++i)
    {
        CanSM_MainFunction();
    }
    EXPECT(
        DEM + DEM_EVENT_STATUS_PASSED,
        BSW + CANSM_BSWM_CHANGE_BAUDRATE,
        BAUD,
        BAUD + 1,
        PDU + CANIF_TX_OFFLINE_ACTIVE,
        PDU + CANIF_TX_OFFLINE_ACTIVE,
        COMM + COMM_FULL_COMMUNICATION,
        BSW + CANSM_BSWM_FULL_COMMUNICATION);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_SILENT_COMMUNICATION));
    CanSM_MainFunction();
    EXPECT(
        BSW + CANSM_BSWM_SILENT_COMMUNICATION,
        PDU + CANIF_TX_OFFLINE,
        PDU + CANIF_TX_OFFLINE,
        COMM + COMM_SILENT_COMMUNICATION);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_FULL_COMMUNICATION));
    CanSM_MainFunction();
    EXPECT(
        PDU + CANIF_TX_OFFLINE_ACTIVE,
        PDU + CANIF_TX_OFFLINE_ACTIVE,
        COMM + COMM_FULL_COMMUNICATION,
        BSW + CANSM_BSWM_FULL_COMMUNICATION);
}

/* Start with a pending pair. A single completed member must not be requested twice. */
static void
retry_second(Can_ControllerStateType mode, uint16 event)
{
    indicate(CONTROLLER, mode);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    CanSM_MainFunction();
    EXPECT(event + 1);
    indicate(SECOND, mode);
    CanSM_MainFunction();
}

/* Verifies: SWS_CanSM_00467, 00490, 00494, 00524–00527, 00532–00535, 00542 */
/* Verifies: SWS_CanSM_00576–00582, 00635 */
static void
test_each_wait_retries_only_missing_indications(void)
{
    CanSM_Init(&config);
    CanSM_MainFunction();
    EXPECT(SLEEP, SLEEP + 1);
    retry_second(CAN_CS_SLEEP, SLEEP);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_FULL_COMMUNICATION));
    CanSM_MainFunction();
    EXPECT(STOP, STOP + 1);
    retry_second(CAN_CS_STOPPED, STOP);
    EXPECT(START, START + 1);
    retry_second(CAN_CS_STARTED, START);
    EXPECT(PDU + CANIF_ONLINE, PDU + CANIF_ONLINE, COMM + COMM_FULL_COMMUNICATION, BSW + CANSM_BSWM_FULL_COMMUNICATION);
    for (uint8 i = 0u; i < 3u; ++i)
    {
        CanSM_MainFunction();
    }
    EXPECT(DEM + DEM_EVENT_STATUS_PASSED);
    CanSM_TxTimeoutException(NETWORK);
    CanSM_MainFunction();
    EXPECT(STOP, STOP + 1);
    retry_second(CAN_CS_STOPPED, STOP);
    EXPECT(START, START + 1);
    retry_second(CAN_CS_STARTED, START);
    EXPECT(PDU + CANIF_ONLINE, PDU + CANIF_ONLINE);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_SetBaudrate(NETWORK, 17u));
    CanSM_MainFunction();
    EXPECT(BSW + CANSM_BSWM_CHANGE_BAUDRATE, BAUD, BAUD + 1, STOP, STOP + 1);
    retry_second(CAN_CS_STOPPED, STOP);
    EXPECT(COMM + COMM_NO_COMMUNICATION, BAUD, BAUD + 1, START, START + 1);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_NO_COMMUNICATION));
    retry_second(CAN_CS_STARTED, START);
    EXPECT(BSW + CANSM_BSWM_NO_COMMUNICATION, STOP, STOP + 1);
    retry_second(CAN_CS_STOPPED, STOP);
    EXPECT(SLEEP, SLEEP + 1);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_FULL_COMMUNICATION));
    retry_second(CAN_CS_SLEEP, SLEEP);
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    expect_current_mode(COMM_NO_COMMUNICATION);
    CanSM_MainFunction();
    EXPECT(STOP, STOP + 1);
    TEST_ASSERT_EQUAL_UINT(0u, runtime_errors);
}

/* Verifies: SWS_CanSM_00512, 00602, 00648 */
static void
test_bor_retry_passive_and_silent(void)
{
    online();
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_SetEcuPassive(TRUE));
    EXPECT(PDU + CANIF_TX_OFFLINE_ACTIVE, PDU + CANIF_TX_OFFLINE_ACTIVE);
    actual[0] = CAN_CS_STOPPED;
    CanSM_ControllerBusOff(CONTROLLER);
    CanSM_MainFunction();
    EXPECT(BSW + CANSM_BSWM_BUS_OFF, COMM + COMM_SILENT_COMMUNICATION, DEM + DEM_EVENT_STATUS_PREFAILED, STOP + 1);
    both(CAN_CS_STOPPED);
    EXPECT(START, START + 1);
    retry_second(CAN_CS_STARTED, START);
    EXPECT(
        PDU + CANIF_TX_OFFLINE,
        PDU + CANIF_TX_OFFLINE,
        PDU + CANIF_TX_OFFLINE_ACTIVE,
        PDU + CANIF_TX_OFFLINE_ACTIVE,
        BSW + CANSM_BSWM_FULL_COMMUNICATION,
        COMM + COMM_FULL_COMMUNICATION);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_SILENT_COMMUNICATION));
    CanSM_MainFunction();
    EXPECT(
        BSW + CANSM_BSWM_SILENT_COMMUNICATION,
        PDU + CANIF_TX_OFFLINE,
        PDU + CANIF_TX_OFFLINE,
        COMM + COMM_SILENT_COMMUNICATION);
    actual[0] = CAN_CS_STOPPED;
    CanSM_ControllerBusOff(CONTROLLER);
    CanSM_MainFunction();
    EXPECT(DEM + DEM_EVENT_STATUS_PREFAILED, STOP + 1);
    both(CAN_CS_STOPPED);
    EXPECT(START, START + 1);
    retry_second(CAN_CS_STARTED, START);
    EXPECT(PDU + CANIF_TX_OFFLINE, PDU + CANIF_TX_OFFLINE);
    TEST_ASSERT_EQUAL_UINT(0u, runtime_errors);
}

static void
test_shutdown_interrupts_bus_off_wait(void)
{
    online();
    actual[0] = CAN_CS_STOPPED;
    CanSM_ControllerBusOff(CONTROLLER);
    CanSM_MainFunction();
    EXPECT(BSW + CANSM_BSWM_BUS_OFF, COMM + COMM_SILENT_COMMUNICATION, DEM + DEM_EVENT_STATUS_PREFAILED, STOP + 1);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_NO_COMMUNICATION));
    CanSM_MainFunction();
    EXPECT(BSW + CANSM_BSWM_NO_COMMUNICATION);
    indicate(SECOND, CAN_CS_STOPPED);
    CanSM_MainFunction();
    EXPECT(SLEEP, SLEEP + 1);
    both(CAN_CS_SLEEP);
    EXPECT(COMM + COMM_NO_COMMUNICATION);
}

static void
test_silent_during_restart_never_enables_tx(void)
{
    online();
    actual[0] = CAN_CS_STOPPED;
    CanSM_ControllerBusOff(CONTROLLER);
    CanSM_MainFunction();
    EXPECT(BSW + CANSM_BSWM_BUS_OFF, COMM + COMM_SILENT_COMMUNICATION, DEM + DEM_EVENT_STATUS_PREFAILED, STOP + 1);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_SILENT_COMMUNICATION));
    both(CAN_CS_STOPPED);
    EXPECT(START, START + 1);
    both(CAN_CS_STARTED);
    EXPECT(
        BSW + CANSM_BSWM_SILENT_COMMUNICATION,
        PDU + CANIF_TX_OFFLINE,
        PDU + CANIF_TX_OFFLINE,
        COMM + COMM_SILENT_COMMUNICATION);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    expect_current_mode(COMM_SILENT_COMMUNICATION);
}

/* SWS_CanSM_00396, 00468–00471, 00487–00494. A duplicate must not undo an
 * accepted response or postpone the missing controller's repeat deadline. */
static void
test_late_controller_indications(void)
{
    CanSM_Init(&config);
    CanSM_ControllerModeIndication(CONTROLLER, CAN_CS_SLEEP);
    CanSM_MainFunction();
    EXPECT(SLEEP, SLEEP + 1);
    indicate(CONTROLLER, CAN_CS_SLEEP);
    CanSM_ControllerModeIndication(CONTROLLER, CAN_CS_STOPPED);
    CanSM_ControllerModeIndication(SECOND, CAN_CS_STARTED);
    CanSM_ControllerModeIndication(SECOND, CAN_CS_SLEEP);
    CanSM_ControllerBusOff(SECOND);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    CanSM_MainFunction();
    EXPECT(SLEEP + 1);
    indicate(SECOND, CAN_CS_SLEEP);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_FULL_COMMUNICATION));
    CanSM_MainFunction();
    EXPECT(STOP, STOP + 1);
    both(CAN_CS_STOPPED);
    EXPECT(START, START + 1);
    indicate(SECOND, CAN_CS_STARTED);
    CanSM_ControllerModeIndication(SECOND, CAN_CS_SLEEP);
    indicate(CONTROLLER, CAN_CS_STARTED);
    CanSM_MainFunction();
    EXPECT(PDU + CANIF_ONLINE, PDU + CANIF_ONLINE, COMM + COMM_FULL_COMMUNICATION, BSW + CANSM_BSWM_FULL_COMMUNICATION);
    TEST_ASSERT_EQUAL_UINT(0u, runtime_errors);
}

static boolean  trcv_locked;
static boolean  deferred;
static unsigned indications;
static unsigned wakeups;

void
SchM_Enter_CanTrcv_CANTRCV_STATE(void)
{
    TEST_ASSERT_FALSE(locked || trcv_locked);
    trcv_locked = TRUE;
}

void
SchM_Exit_CanTrcv_CANTRCV_STATE(void)
{
    TEST_ASSERT_TRUE(trcv_locked);
    trcv_locked = FALSE;
}

static void
mode_indicated(uint8 id, CanTrcv_TrcvModeType mode)
{
    TEST_ASSERT_FALSE(trcv_locked || locked);
    TEST_ASSERT_EQUAL_UINT(7u, id);
    ++indications;
    if (!deferred)
    {
        CanSM_TransceiverModeIndication(id, mode);
    }
}

static void
wakeup(uint32 source)
{
    TEST_ASSERT_FALSE(trcv_locked || locked);
    TEST_ASSERT_EQUAL_UINT(4u, source);
    ++wakeups;
}

static Std_ReturnType
request_mode(uint8 id, CanTrcv_TrcvModeType mode)
{
    record(100u + mode);
    return reject ? E_NOT_OK : CanTrcv_SetOpMode(id, mode);
}

/* Verifies: SWS_CanSM_00399–00401, 00416–00418, 00472–00479, 00483–00486
 * SWS_CanSM_00385, 00560 and SWS_CanTrcv_00158, 00161, 00093, 00111, 00146. */
static void
test_non_pn_deferred_modes_and_wakeup(void)
{
    static const CanSM_TransceiverType     binding = {7u, request_mode};
    static const CanTrcv_ChannelConfigType channel = {7u, TRUE, CANTRCV_TRCVMODE_SLEEP, 1u, TRUE, 4u, wakeup, TRUE, 7u};
    static const CanTrcv_ConfigType        driver  = {&channel, 1u, TRUE, TRUE, mode_indicated, NULL_PTR};
    network.transceiver                            = &binding;
    deferred                                       = TRUE;
    indications                                    = 0u;
    wakeups                                        = 0u;
    CanTrcv_Init(&driver);
    CanSM_Init(&config);
    CanSM_MainFunction();
    EXPECT(SLEEP, SLEEP + 1);
    CanSM_TransceiverModeIndication(7u, CANTRCV_TRCVMODE_NORMAL);
    both(CAN_CS_SLEEP);
    EXPECT(100u);
    CanSM_TransceiverModeIndication(7u, CANTRCV_TRCVMODE_SLEEP);
    CanSM_TransceiverModeIndication(7u, CANTRCV_TRCVMODE_STANDBY);
    CanSM_CheckTransceiverWakeFlagIndication(7u);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    CanSM_MainFunction();
    EXPECT(100u);
    TEST_ASSERT_EQUAL_UINT(2u, indications);
    CanSM_TransceiverModeIndication(7u, CANTRCV_TRCVMODE_NORMAL);
    reject = TRUE;
    CanSM_MainFunction();
    EXPECT(102u);
    CanSM_TransceiverModeIndication(7u, CANTRCV_TRCVMODE_STANDBY);
    reject = FALSE;
    CanSM_MainFunction();
    EXPECT(102u);
    TEST_ASSERT_EQUAL_UINT(0u, runtime_errors);
    TEST_ASSERT_EQUAL_UINT(3u, indications);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    CanSM_MainFunction();
    EXPECT(102u);
    TEST_ASSERT_EQUAL_UINT(1u, runtime_errors);
    TEST_ASSERT_EQUAL_UINT(4u, indications);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_SetWakeupMode(7u, CANTRCV_WUMODE_DISABLE));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_IndicateWakeup(7u, CANTRCV_WU_BY_BUS));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_SetOpMode(7u, CANTRCV_TRCVMODE_SLEEP));
    CanSM_TransceiverModeIndication(7u, CANTRCV_TRCVMODE_SLEEP);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanSM_RequestComMode(NETWORK, COMM_FULL_COMMUNICATION));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTrcv_SetWakeupMode(7u, CANTRCV_WUMODE_ENABLE));
    TEST_ASSERT_EQUAL_UINT(1u, wakeups);
    CanSM_TransceiverModeIndication(7u, CANTRCV_TRCVMODE_STANDBY);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_FULL_COMMUNICATION));
    CanSM_MainFunction();
    EXPECT(100u);
    CanSM_TransceiverModeIndication(7u, CANTRCV_TRCVMODE_STANDBY);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    deferred = FALSE;
    CanSM_MainFunction();
    EXPECT(100u, STOP, STOP + 1);
    /* Late confirmations after the transition cannot advance the controller wait. */
    CanSM_TransceiverModeIndication(7u, CANTRCV_TRCVMODE_NORMAL);
    CanSM_TransceiverModeIndication(7u, CANTRCV_TRCVMODE_STANDBY);
    TEST_ASSERT_EQUAL_UINT(7u, indications);
    TEST_ASSERT_EQUAL_UINT(1u, runtime_errors);
    CanTrcv_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, wakeups);
    both(CAN_CS_STOPPED);
    EXPECT(START, START + 1);
    both(CAN_CS_STARTED);
    expect_current_mode(COMM_FULL_COMMUNICATION);
    TEST_ASSERT_EQUAL_UINT(0u, errors);
}

int
main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(test_SWS_CanSM_00188_services_report_uninitialized);
    RUN_TEST(test_guards);
    RUN_TEST(test_direct_baud_and_passive);
    RUN_TEST(test_SWS_CanSM_00187_unknown_network_cannot_change_mode);
    RUN_TEST(test_SWS_CanSM_00515_repeated_bus_off_uses_l2_before_enabling_tx);
    RUN_TEST(test_shutdown);
    RUN_TEST(test_late_controller_indications);
    RUN_TEST(test_non_pn_deferred_modes_and_wakeup);
    RUN_TEST(test_shutdown_interrupts_bus_off_wait);
    RUN_TEST(test_silent_during_restart_never_enables_tx);
    RUN_TEST(test_retries);
    RUN_TEST(test_extensions);
    RUN_TEST(test_each_wait_retries_only_missing_indications);
    RUN_TEST(test_bor_retry_passive_and_silent);
    return UNITY_END();
}
