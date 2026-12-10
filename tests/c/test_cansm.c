/** @file CanSM state machine and ordered Bus-Off recovery effects. */
#include "BswM_CanSM.h"
#include "CanIf.h"
#include "CanSM.h"
#include "ComM.h"
#include "Det.h"
#include "SchM_CanSM.h"
#include "unity.h"

enum { NETWORK = 6u, CONTROLLER = 3u, EVENT = 17u };

typedef enum {
    START_CONTROLLER,
    ENABLE_TX,
    BSW_ONLINE,
    COMM_ONLINE,
    BSW_BUS_OFF,
    COMM_SILENT,
    DEM_PREFAILED,
    DEM_PASSED
} Effect;

static Effect effects[8];
static size_t effect_count;
static Can_ControllerStateType controller_mode;
static CanIf_PduModeType pdu_mode;
static boolean locked;
static uint8 errors;
static uint8 service_id;
static uint8 error_id;

static void record(Effect effect)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_LESS_THAN_UINT(sizeof(effects) / sizeof(effects[0]), effect_count);
    effects[effect_count] = effect;
    ++effect_count;
}

void SchM_Enter_CanSM_CANSM_STATE(void)
{
    TEST_ASSERT_FALSE(locked);
    locked = TRUE;
}

void SchM_Exit_CanSM_CANSM_STATE(void)
{
    TEST_ASSERT_TRUE(locked);
    locked = FALSE;
}

Std_ReturnType CanIf_SetControllerMode(uint8 controller, Can_ControllerStateType mode)
{
    TEST_ASSERT_EQUAL_UINT(CONTROLLER, controller);
    TEST_ASSERT_EQUAL_UINT(CAN_CS_STARTED, mode);
    record(START_CONTROLLER);
    return E_OK;
}

Std_ReturnType CanIf_GetControllerMode(uint8 controller, Can_ControllerStateType *mode)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(CONTROLLER, controller);
    *mode = controller_mode;
    return E_OK;
}

Std_ReturnType CanIf_GetPduMode(uint8 controller, CanIf_PduModeType *mode)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(CONTROLLER, controller);
    *mode = pdu_mode;
    return E_OK;
}

Std_ReturnType CanIf_SetPduMode(uint8 controller, CanIf_PduModeType mode)
{
    TEST_ASSERT_EQUAL_UINT(CONTROLLER, controller);
    TEST_ASSERT_EQUAL_UINT(CANIF_ONLINE, mode);
    record(ENABLE_TX);
    pdu_mode = mode;
    return E_OK;
}

void BswM_CanSM_CurrentState(NetworkHandleType network, CanSM_BswMCurrentStateType state)
{
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    switch (state) {
        case CANSM_BSWM_BUS_OFF:
            record(BSW_BUS_OFF);
            break;
        case CANSM_BSWM_FULL_COMMUNICATION:
            record(BSW_ONLINE);
            break;
        default:
            TEST_FAIL_MESSAGE("unexpected BswM state");
            break;
    }
}

void ComM_BusSM_ModeIndication(NetworkHandleType network, ComM_ModeType mode)
{
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    switch (mode) {
        case COMM_FULL_COMMUNICATION:
            record(COMM_ONLINE);
            break;
        case COMM_SILENT_COMMUNICATION:
            record(COMM_SILENT);
            break;
        default:
            TEST_FAIL_MESSAGE("unexpected ComM mode");
            break;
    }
}

Std_ReturnType Det_ReportError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(140u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    ++errors;
    service_id = service;
    error_id = error;
    return E_OK;
}

static Std_ReturnType report_bus_off(Dem_EventIdType event, Dem_EventStatusType status)
{
    TEST_ASSERT_EQUAL_UINT(EVENT, event);
    switch (status) {
        case DEM_EVENT_STATUS_PREFAILED:
            record(DEM_PREFAILED);
            break;
        case DEM_EVENT_STATUS_PASSED:
            record(DEM_PASSED);
            break;
        default:
            TEST_FAIL_MESSAGE("unexpected Dem status");
            break;
    }
    return E_OK;
}

static const CanSM_NetworkType network =
    {NETWORK, CONTROLLER, 2u, 2u, 4u, 3u, EVENT, report_bus_off};
static const CanSM_ConfigType config = {&network, 1u};

void setUp(void)
{
    effect_count = 0u;
    errors = 0u;
    controller_mode = CAN_CS_STOPPED;
    pdu_mode = CANIF_OFFLINE;
}

void tearDown(void) { TEST_ASSERT_FALSE(locked); }

static void expect_current_mode(ComM_ModeType expected)
{
    ComM_ModeType actual = (ComM_ModeType)0xffu;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_GetCurrentComMode(NETWORK, &actual));
    TEST_ASSERT_EQUAL_UINT(expected, actual);
}

/* Verifies: SWS_CanSM_00184, 00278, 00424 */
/* Verifies[CanSM]: SWS_BSW_00045 */
static void test_SWS_CanSM_00188_services_report_uninitialized(void)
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
static void test_SWS_CanSM_00187_unknown_network_cannot_change_mode(void)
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

/* Verifies: SWS_CanSM_00508, 00509, 00511, 00516–00518, 00521, 00522 */
/* Verifies[CanSM]: SWS_BSW_00066 */
static void test_SWS_CanSM_00515_repeated_bus_off_uses_l2_before_enabling_tx(void)
{
    CanSM_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanSM_RequestComMode(NETWORK, COMM_FULL_COMMUNICATION));
    TEST_ASSERT_EQUAL_UINT(0u, effect_count);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, effect_count);
    TEST_ASSERT_EQUAL_UINT(START_CONTROLLER, effects[0]);
    expect_current_mode(COMM_NO_COMMUNICATION);
    controller_mode = CAN_CS_STARTED;
    CanSM_ControllerModeIndication(CONTROLLER, controller_mode);
    CanSM_MainFunction();
    expect_current_mode(COMM_FULL_COMMUNICATION);

    const uint32 waits[] = {2u, 4u};
    /* Verifies: SWS_CanSM_00496, 00498, 00514 */
    for (size_t incident = 0u; incident < 2u; ++incident) {
        controller_mode = CAN_CS_STOPPED;
        pdu_mode = CANIF_TX_OFFLINE;
        effect_count = 0u;
        CanSM_ControllerBusOff(CONTROLLER);
        TEST_ASSERT_EQUAL_UINT(0u, effect_count);
        CanSM_MainFunction();
        TEST_ASSERT_EQUAL_UINT(4u, effect_count);
        const Effect fault[] = {BSW_BUS_OFF, COMM_SILENT, DEM_PREFAILED, START_CONTROLLER};
        for (size_t i = 0u; i < 4u; ++i) {
            TEST_ASSERT_EQUAL_UINT(fault[i], effects[i]);
        }
        expect_current_mode(COMM_SILENT_COMMUNICATION);

        controller_mode = CAN_CS_STARTED;
        CanSM_ControllerModeIndication(CONTROLLER, controller_mode);
        for (uint32 tick = 1u; tick < waits[incident]; ++tick) {
            CanSM_MainFunction();
            TEST_ASSERT_EQUAL_UINT(4u, effect_count);
            TEST_ASSERT_EQUAL_UINT(CANIF_TX_OFFLINE, pdu_mode);
        }
        CanSM_MainFunction();
        TEST_ASSERT_EQUAL_UINT(7u, effect_count);
        const Effect restored[] = {ENABLE_TX, BSW_ONLINE, COMM_ONLINE};
        for (size_t i = 0u; i < 3u; ++i) {
            TEST_ASSERT_EQUAL_UINT(restored[i], effects[i + 4u]);
        }
        expect_current_mode(COMM_FULL_COMMUNICATION);
    }
    CanSM_MainFunction();
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(7u, effect_count);
    CanSM_MainFunction();
    TEST_ASSERT_EQUAL_UINT(8u, effect_count);
    TEST_ASSERT_EQUAL_UINT(DEM_PASSED, effects[7]);
    TEST_ASSERT_EQUAL_UINT(0u, errors);
}

int main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(test_SWS_CanSM_00188_services_report_uninitialized);
    RUN_TEST(test_SWS_CanSM_00187_unknown_network_cannot_change_mode);
    RUN_TEST(test_SWS_CanSM_00515_repeated_bus_off_uses_l2_before_enabling_tx);
    return UNITY_END();
}
