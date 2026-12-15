/** @file Nm dispatch and DET contracts at the CanNm and ComM boundaries. */
#include "Nm.h"
#include "CanNm.h"
#include "ComM_Nm.h"
#include "Det.h"
#include "unity.h"

enum { NETWORK = 6u, OTHER_NETWORK = 9u, UNKNOWN_NETWORK = 7u };
typedef enum {
    NO_CALL,
    PASSIVE_START,
    REQUEST,
    RELEASE,
    DISABLE_COMMUNICATION,
    ENABLE_COMMUNICATION,
    GET_STATE,
    NETWORK_START,
    NETWORK_MODE,
    PREPARE_SLEEP,
    BUS_SLEEP
} CallType;

static struct {
    CallType call;
    NetworkHandleType channel;
    Std_ReturnType result;
    uint8 errors;
    uint8 error;
    uint8 service;
} observed;

static const NetworkHandleType channels[] = {NETWORK, OTHER_NETWORK};
static const Nm_ConfigType config = {.channels = channels, .channel_count = 2u};

static void record(CallType call, NetworkHandleType channel)
{
    TEST_ASSERT_EQUAL_UINT(NO_CALL, observed.call);
    observed.call = call;
    observed.channel = channel;
}

Std_ReturnType CanNm_PassiveStartUp(NetworkHandleType channel)
{
    record(PASSIVE_START, channel);
    return observed.result;
}

Std_ReturnType CanNm_DisableCommunication(NetworkHandleType channel)
{
    record(DISABLE_COMMUNICATION, channel);
    return observed.result;
}

Std_ReturnType CanNm_EnableCommunication(NetworkHandleType channel)
{
    record(ENABLE_COMMUNICATION, channel);
    return observed.result;
}

Std_ReturnType CanNm_NetworkRequest(NetworkHandleType channel)
{
    record(REQUEST, channel);
    return observed.result;
}

Std_ReturnType CanNm_NetworkRelease(NetworkHandleType channel)
{
    record(RELEASE, channel);
    return observed.result;
}

Std_ReturnType CanNm_GetState(NetworkHandleType channel, Nm_StateType *state, Nm_ModeType *mode)
{
    record(GET_STATE, channel);
    if (observed.result == E_OK) {
        *state = NM_STATE_READY_SLEEP;
        *mode = NM_MODE_NETWORK;
    }
    return observed.result;
}

void ComM_Nm_NetworkStartIndication(NetworkHandleType channel) { record(NETWORK_START, channel); }
void ComM_Nm_NetworkMode(NetworkHandleType channel) { record(NETWORK_MODE, channel); }
void ComM_Nm_PrepareBusSleepMode(NetworkHandleType channel) { record(PREPARE_SLEEP, channel); }
void ComM_Nm_BusSleepMode(NetworkHandleType channel) { record(BUS_SLEEP, channel); }

Std_ReturnType Det_ReportError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_EQUAL_UINT(29u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    ++observed.errors;
    observed.error = error;
    observed.service = service;
    return E_OK;
}

Std_ReturnType Det_ReportRuntimeError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_EQUAL_UINT(29u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    TEST_ASSERT_EQUAL_HEX8(0x1Bu, service);
    TEST_ASSERT_EQUAL_HEX8(0x80u, error);
    ++observed.errors;
    return E_OK;
}

void setUp(void)
{
    observed.call = NO_CALL;
    observed.result = E_OK;
    observed.errors = 0u;
}

void tearDown(void) {}

/* Verifies: SWS_Nm_00500 */
static void test_SWS_Nm_00232_development_errors_have_standard_codes(void)
{
    Nm_StateType state = NM_STATE_UNINIT;
    Nm_ModeType mode = NM_MODE_BUS_SLEEP;

    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_NetworkRequest(NETWORK));
    TEST_ASSERT_EQUAL_UINT(1u, observed.errors);
    TEST_ASSERT_EQUAL_HEX8(0x00u, observed.error);
    TEST_ASSERT_EQUAL_HEX8(0x02u, observed.service);

    Nm_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_GetState(UNKNOWN_NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(2u, observed.errors);
    TEST_ASSERT_EQUAL_HEX8(0x01u, observed.error);
    TEST_ASSERT_EQUAL_HEX8(0x0Eu, observed.service);

    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_GetState(NETWORK, NULL_PTR, &mode));
    TEST_ASSERT_EQUAL_UINT(3u, observed.errors);
    TEST_ASSERT_EQUAL_HEX8(0x02u, observed.error);
    TEST_ASSERT_EQUAL_HEX8(0x0Eu, observed.service);
    TEST_ASSERT_EQUAL_UINT(NM_STATE_UNINIT, state);
    TEST_ASSERT_EQUAL_UINT(NM_MODE_BUS_SLEEP, mode);
    TEST_ASSERT_EQUAL_UINT(NO_CALL, observed.call);
}

/* Verifies: SWS_Nm_00006, 00030, 00031, 00032, 00046, 00119, 00488–00490 */
static void test_SWS_Nm_00282_dispatch_uses_the_configured_handle(void)
{
    static const struct {
        Std_ReturnType (*function)(NetworkHandleType channel);
        CallType call;
        uint8 service;
    } operations[] = {
        {Nm_PassiveStartUp, PASSIVE_START, 0x01u},
        {Nm_NetworkRequest, REQUEST, 0x02u},
        {Nm_NetworkRelease, RELEASE, 0x03u},
        {Nm_DisableCommunication, DISABLE_COMMUNICATION, 0x04u},
        {Nm_EnableCommunication, ENABLE_COMMUNICATION, 0x05u},
    };

    for (size_t i = 0u; i < sizeof(operations) / sizeof(operations[0]); ++i) {
        observed.call = NO_CALL;
        observed.result = E_OK;
        TEST_ASSERT_EQUAL_UINT(E_OK, operations[i].function(NETWORK));
        TEST_ASSERT_EQUAL_UINT(operations[i].call, observed.call);
        TEST_ASSERT_EQUAL_UINT(NETWORK, observed.channel);

        observed.call = NO_CALL;
        observed.result = E_NOT_OK;
        TEST_ASSERT_EQUAL_UINT(E_NOT_OK, operations[i].function(OTHER_NETWORK));
        TEST_ASSERT_EQUAL_UINT(operations[i].call, observed.call);
        TEST_ASSERT_EQUAL_UINT(OTHER_NETWORK, observed.channel);

        observed.call = NO_CALL;
        observed.errors = 0u;
        TEST_ASSERT_EQUAL_UINT(E_NOT_OK, operations[i].function(UNKNOWN_NETWORK));
        TEST_ASSERT_EQUAL_UINT(NO_CALL, observed.call);
        TEST_ASSERT_EQUAL_UINT(1u, observed.errors);
        TEST_ASSERT_EQUAL_HEX8(0x01u, observed.error);
        TEST_ASSERT_EQUAL_HEX8(operations[i].service, observed.service);
    }
}

static void test_SWS_Nm_00043_get_state_copies_mode_and_state(void)
{
    Nm_StateType state = NM_STATE_UNINIT;
    Nm_ModeType mode = NM_MODE_BUS_SLEEP;
    Std_ReturnType (*const get_state)(NetworkHandleType, Nm_StateType *, Nm_ModeType *) =
        Nm_GetState;

    TEST_ASSERT_EQUAL_UINT(E_OK, get_state(OTHER_NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(GET_STATE, observed.call);
    TEST_ASSERT_EQUAL_UINT(OTHER_NETWORK, observed.channel);
    TEST_ASSERT_EQUAL_UINT(NM_STATE_READY_SLEEP, state);
    TEST_ASSERT_EQUAL_UINT(NM_MODE_NETWORK, mode);

    observed.call = NO_CALL;
    observed.result = E_NOT_OK;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, get_state(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(GET_STATE, observed.call);
    TEST_ASSERT_EQUAL_UINT(NETWORK, observed.channel);
    TEST_ASSERT_EQUAL_UINT(NM_STATE_READY_SLEEP, state);
    TEST_ASSERT_EQUAL_UINT(NM_MODE_NETWORK, mode);
}

/* Verifies: SWS_Nm_00154, 00155, 00156, 00158, 00159, 00161, 00162, 00163 */
static void test_SWS_Nm_00012_forwards_bus_callbacks_to_comm(void)
{
    static const struct {
        void (*function)(NetworkHandleType channel);
        CallType call;
    } callbacks[] = {
        {Nm_NetworkStartIndication, NETWORK_START},
        {Nm_NetworkMode, NETWORK_MODE},
        {Nm_PrepareBusSleepMode, PREPARE_SLEEP},
        {Nm_BusSleepMode, BUS_SLEEP},
    };

    for (size_t i = 0u; i < sizeof(callbacks) / sizeof(callbacks[0]); ++i) {
        observed.call = NO_CALL;
        callbacks[i].function(OTHER_NETWORK);
        TEST_ASSERT_EQUAL_UINT(callbacks[i].call, observed.call);
        TEST_ASSERT_EQUAL_UINT(OTHER_NETWORK, observed.channel);
    }
    TEST_ASSERT_EQUAL_UINT(0u, observed.errors);
}

static void test_SWS_Nm_00234_reports_transmit_timeout(void)
{
    Nm_TxTimeoutException(NETWORK);
    TEST_ASSERT_EQUAL_UINT(1u, observed.errors);
    TEST_ASSERT_EQUAL_UINT(NO_CALL, observed.call);
}

int main(void)
{
    (void)UNITY_BEGIN();
    /* Only the first test observes the power-on state. */
    RUN_TEST(test_SWS_Nm_00232_development_errors_have_standard_codes);
    Nm_Init(&config);
    RUN_TEST(test_SWS_Nm_00282_dispatch_uses_the_configured_handle);
    RUN_TEST(test_SWS_Nm_00043_get_state_copies_mode_and_state);
    RUN_TEST(test_SWS_Nm_00012_forwards_bus_callbacks_to_comm);
    RUN_TEST(test_SWS_Nm_00234_reports_transmit_timeout);
    return UNITY_END();
}
