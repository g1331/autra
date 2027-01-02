/** @file Nm dispatch and DET contracts at the CanNm and ComM boundaries. */
#include "NmStack_types.h"
#include "Nm_Cfg.h"
#include "BswM_Nm.h"
#include "Com.h"
#include "CanNm.h"
#include "OsekNm.h"
#include "ComM_Nm.h"
#include "Det.h"
#include "unity.h"
#include "SchM_Nm.h"

static boolean           nm_locked;
static uint8             last_era, last_eira;
static NetworkHandleType last_network;
void
ComM_Nm_UpdateERA(NetworkHandleType network, const uint8 *data)
{
    TEST_ASSERT_FALSE(nm_locked);
    last_network = network;
    last_era     = *data;
}
void
ComM_Nm_UpdateEIRA(const uint8 *data)
{
    TEST_ASSERT_FALSE(nm_locked);
    last_eira = *data;
}
void
SchM_Enter_Nm_NM_STATE(void)
{
    TEST_ASSERT_FALSE(nm_locked);
    nm_locked = TRUE;
}
void
SchM_Exit_Nm_NM_STATE(void)
{
    TEST_ASSERT_TRUE(nm_locked);
    nm_locked = FALSE;
}

enum
{
    NETWORK         = 6u,
    OTHER_NETWORK   = 9u,
    UNKNOWN_NETWORK = 7u,
    PASSIVE         = 8u,
    OSEK_NETWORK    = 10u,
    OSEK_PASSIVE    = 11u
};
typedef enum
{
    NO_CALL,
    PASSIVE_START,
    REQUEST,
    RELEASE,
    DISABLE_COMMUNICATION,
    ENABLE_COMMUNICATION,
    REPEAT,
    PDU,
    NODE,
    LOCAL_NODE,
    GET_STATE,
    OSEK_PASSIVE_START,
    OSEK_REQUEST,
    OSEK_RELEASE,
    OSEK_DISABLE_COMMUNICATION,
    OSEK_ENABLE_COMMUNICATION,
    OSEK_PDU,
    OSEK_NODE,
    OSEK_LOCAL_NODE,
    OSEK_GET_STATE,
    CAR_WAKE_UP,
    NETWORK_START,
    NETWORK_MODE,
    PREPARE_SLEEP,
    BUS_SLEEP
} CallType;

static struct
{
    CallType          call;
    NetworkHandleType channel;
    Std_ReturnType    result;
    uint8             errors;
    uint8             error;
    uint8             service;
} observed;

static const Nm_ChannelConfigType channels[] = {
    {NETWORK,       NM_BUSNM_CANNM,     3u, FALSE, 3u, 3u},
    {OTHER_NETWORK, NM_BUSNM_CANNM,     3u, FALSE, 3u, 3u},
    {PASSIVE,       NM_BUSNM_CANNM,     3u, TRUE,  0u, 0u},
    {OSEK_NETWORK,  NM_BUSNM_GENERICNM, 3u, FALSE, 0u, 0u},
    {OSEK_PASSIVE,  NM_BUSNM_GENERICNM, 3u, TRUE,  0u, 0u}
};
const Nm_ConfigType Nm_Config = {channels, 5u, 3u, NULL_PTR};

static void
record(CallType call, NetworkHandleType channel)
{
    TEST_ASSERT_EQUAL_UINT(NO_CALL, observed.call);
    observed.call    = call;
    observed.channel = channel;
}

Std_ReturnType
CanNm_PassiveStartUp(NetworkHandleType channel)
{
    record(PASSIVE_START, channel);
    return observed.result;
}

Std_ReturnType
CanNm_DisableCommunication(NetworkHandleType channel)
{
    record(DISABLE_COMMUNICATION, channel);
    return observed.result;
}

Std_ReturnType
CanNm_EnableCommunication(NetworkHandleType channel)
{
    record(ENABLE_COMMUNICATION, channel);
    return observed.result;
}

Std_ReturnType
CanNm_NetworkRequest(NetworkHandleType channel)
{
    record(REQUEST, channel);
    return observed.result;
}

Std_ReturnType
CanNm_NetworkRelease(NetworkHandleType channel)
{
    record(RELEASE, channel);
    return observed.result;
}

Std_ReturnType
CanNm_RepeatMessageRequest(NetworkHandleType channel)
{
    record(REPEAT, channel);
    return observed.result;
}

static Std_ReturnType
read_data(CallType call, NetworkHandleType channel, uint8 *data)
{
    record(call, channel);
    if (observed.result == E_OK)
    {
        *data = 0xabu;
    }
    return observed.result;
}

Std_ReturnType
CanNm_GetPduData(NetworkHandleType channel, uint8 *data)
{
    return read_data(PDU, channel, data);
}
Std_ReturnType
CanNm_GetNodeIdentifier(NetworkHandleType channel, uint8 *data)
{
    return read_data(NODE, channel, data);
}
Std_ReturnType
CanNm_GetLocalNodeIdentifier(NetworkHandleType channel, uint8 *data)
{
    return read_data(LOCAL_NODE, channel, data);
}

Std_ReturnType
CanNm_GetState(NetworkHandleType channel, Nm_StateType *state, Nm_ModeType *mode)
{
    record(GET_STATE, channel);
    if (observed.result == E_OK)
    {
        *state = NM_STATE_READY_SLEEP;
        *mode  = NM_MODE_NETWORK;
    }
    return observed.result;
}

Std_ReturnType
OsekNm_PassiveStartUp(NetworkHandleType channel)
{
    record(OSEK_PASSIVE_START, channel);
    return observed.result;
}

Std_ReturnType
OsekNm_NetworkRequest(NetworkHandleType channel)
{
    record(OSEK_REQUEST, channel);
    return observed.result;
}

Std_ReturnType
OsekNm_NetworkRelease(NetworkHandleType channel)
{
    record(OSEK_RELEASE, channel);
    return observed.result;
}

Std_ReturnType
OsekNm_DisableCommunication(NetworkHandleType channel)
{
    record(OSEK_DISABLE_COMMUNICATION, channel);
    return observed.result;
}

Std_ReturnType
OsekNm_EnableCommunication(NetworkHandleType channel)
{
    record(OSEK_ENABLE_COMMUNICATION, channel);
    return observed.result;
}

Std_ReturnType
OsekNm_GetPduData(NetworkHandleType channel, uint8 *data)
{
    return read_data(OSEK_PDU, channel, data);
}

Std_ReturnType
OsekNm_GetNodeIdentifier(NetworkHandleType channel, uint8 *data)
{
    return read_data(OSEK_NODE, channel, data);
}

Std_ReturnType
OsekNm_GetLocalNodeIdentifier(NetworkHandleType channel, uint8 *data)
{
    return read_data(OSEK_LOCAL_NODE, channel, data);
}

Std_ReturnType
OsekNm_GetState(NetworkHandleType channel, Nm_StateType *state, Nm_ModeType *mode)
{
    record(OSEK_GET_STATE, channel);
    if (observed.result == E_OK)
    {
        *state = NM_STATE_NORMAL_OPERATION;
        *mode  = NM_MODE_NETWORK;
    }
    return observed.result;
}

void
#if defined(NM_CAR_WAKE_UP_CALLOUT)
NM_CAR_WAKE_UP_CALLOUT(NetworkHandleType channel)
#else
BswM_Nm_CarWakeUpIndication(NetworkHandleType channel)
#endif
{
    TEST_ASSERT_FALSE(nm_locked);
    record(CAR_WAKE_UP, channel);
}

void
ComM_Nm_NetworkStartIndication(NetworkHandleType channel)
{
    record(NETWORK_START, channel);
}
void
ComM_Nm_NetworkMode(NetworkHandleType channel)
{
    record(NETWORK_MODE, channel);
}
void
ComM_Nm_PrepareBusSleepMode(NetworkHandleType channel)
{
    record(PREPARE_SLEEP, channel);
}
void
ComM_Nm_BusSleepMode(NetworkHandleType channel)
{
    record(BUS_SLEEP, channel);
}

Std_ReturnType
Det_ReportError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_EQUAL_UINT(29u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    ++observed.errors;
    observed.error   = error;
    observed.service = service;
    return E_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_EQUAL_UINT(29u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    TEST_ASSERT_EQUAL_HEX8(0x1Bu, service);
    TEST_ASSERT_EQUAL_HEX8(0x80u, error);
    ++observed.errors;
    return E_OK;
}

void
setUp(void)
{
    observed.call   = NO_CALL;
    observed.result = E_OK;
    observed.errors = 0u;
}

void
tearDown(void)
{
}

static void
check_error(uint8 service, uint8 error)
{
    TEST_ASSERT_EQUAL_UINT(NO_CALL, observed.call);
    TEST_ASSERT_EQUAL_UINT(1u, observed.errors);
    TEST_ASSERT_EQUAL_HEX8(service, observed.service);
    TEST_ASSERT_EQUAL_HEX8(error, observed.error);
    observed.errors = 0u;
}

static void
check_pnc_rejection(NetworkHandleType network, uint8 *data, uint8 error)
{
    boolean relevant = TRUE;
    Nm_PncBitVectorRxIndication(network, data, &relevant);
    check_error(0x25u, error);
    TEST_ASSERT_TRUE(relevant);
    Nm_UpdateIRA(network, data);
    check_error(0x26u, error);
    Nm_PncBitVectorTxIndication(network, data);
    check_error(0x27u, error);
    Nm_PncBitVectorTxConfirmation(network, data, E_NOT_OK);
    check_error(0x29u, error);
}

/* Verifies: SWS_Nm_91010 */
static void
test_pnc_arguments(void)
{
    uint8 data = 0x80u;
    check_pnc_rejection(UNKNOWN_NETWORK, &data, 1u);
    check_pnc_rejection(OSEK_NETWORK, &data, 1u);
    TEST_ASSERT_EQUAL_HEX8(0x80u, data);
    check_pnc_rejection(NETWORK, NULL_PTR, 2u);
    Nm_PncBitVectorRxIndication(NETWORK, &data, NULL_PTR);
    check_error(0x25u, 2u);
    Nm_UpdateIRA(NETWORK, &data);
    Nm_PncBitVectorTxConfirmation(NETWORK, &data, E_NOT_OK);
    Nm_PncBitVectorTxConfirmation(NETWORK, &data, E_OK);
    TEST_ASSERT_EQUAL_UINT(0u, observed.errors);
}

/* Verifies: SWS_Nm_00250–00252, 00285, 00291 */
static void
test_car_wake_up(void)
{
    Nm_CarWakeUpIndication(UNKNOWN_NETWORK);
    check_error(0x1du, 1u);
    Nm_CarWakeUpIndication(NETWORK);
    TEST_ASSERT_EQUAL_UINT(CAR_WAKE_UP, observed.call);
    TEST_ASSERT_EQUAL_UINT(NETWORK, observed.channel);
    TEST_ASSERT_EQUAL_UINT(0u, observed.errors);
}

/* Verifies: SWS_Nm_00286, 00287 */
static void
test_passive_control(void)
{
    const NetworkHandleType passive[] = {PASSIVE, OSEK_PASSIVE};
    for (unsigned i = 0u; i < 2u; ++i)
    {
        TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_DisableCommunication(passive[i]));
        check_error(4u, 1u);
        TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_EnableCommunication(passive[i]));
        check_error(5u, 1u);
    }
}

/* Verifies: SWS_Nm_00283, 00500 */
static void
test_SWS_Nm_00232_development_errors_have_standard_codes(void)
{
    Nm_StateType state = NM_STATE_UNINIT;
    Nm_ModeType  mode  = NM_MODE_BUS_SLEEP;

    uint8 sentinel = 0xa5u;
    Nm_CarWakeUpIndication(NETWORK);
    check_error(0x1du, 0u);
    check_pnc_rejection(NETWORK, &sentinel, 0u);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_GetPduData(NETWORK, &sentinel));
    TEST_ASSERT_EQUAL_HEX8(0x08u, observed.service);
    TEST_ASSERT_EQUAL_HEX8(0u, observed.error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_GetNodeIdentifier(NETWORK, &sentinel));
    TEST_ASSERT_EQUAL_HEX8(0x0au, observed.service);
    TEST_ASSERT_EQUAL_HEX8(0u, observed.error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_GetLocalNodeIdentifier(NETWORK, &sentinel));
    TEST_ASSERT_EQUAL_HEX8(0x0bu, observed.service);
    TEST_ASSERT_EQUAL_HEX8(0u, observed.error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_RepeatMessageRequest(NETWORK));
    TEST_ASSERT_EQUAL_HEX8(0x09u, observed.service);
    TEST_ASSERT_EQUAL_HEX8(0u, observed.error);
    TEST_ASSERT_EQUAL_UINT(4u, observed.errors);
    TEST_ASSERT_EQUAL_HEX8(0xa5u, sentinel);
    observed.errors             = 0u;
    const Nm_ConfigType foreign = {0};
    Nm_Init(&foreign);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_NetworkRequest(NETWORK));
    TEST_ASSERT_EQUAL_UINT(1u, observed.errors);
    TEST_ASSERT_EQUAL_HEX8(0x00u, observed.error);
    TEST_ASSERT_EQUAL_HEX8(0x02u, observed.service);

    Nm_Init(NULL_PTR);
    Nm_Init(&foreign);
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

/* Verifies: SWS_Nm_00038, 00496, 00006, 00030, 00031, 00032, 00046, 00119, 00488–00490 */
static void
test_SWS_Nm_00282_dispatch_uses_the_configured_handle(void)
{
    static const struct
    {
        Std_ReturnType (*function)(NetworkHandleType channel);
        CallType call;
        uint8    service;
    } operations[] = {
        {Nm_PassiveStartUp,       PASSIVE_START,         0x01u},
        {Nm_RepeatMessageRequest, REPEAT,                0x09u},
        {Nm_NetworkRequest,       REQUEST,               0x02u},
        {Nm_NetworkRelease,       RELEASE,               0x03u},
        {Nm_DisableCommunication, DISABLE_COMMUNICATION, 0x04u},
        {Nm_EnableCommunication,  ENABLE_COMMUNICATION,  0x05u},
    };

    for (size_t i = 0u; i < sizeof(operations) / sizeof(operations[0]); ++i)
    {
        observed.call   = NO_CALL;
        observed.result = E_OK;
        TEST_ASSERT_EQUAL_UINT(E_OK, operations[i].function(NETWORK));
        TEST_ASSERT_EQUAL_UINT(operations[i].call, observed.call);
        TEST_ASSERT_EQUAL_UINT(NETWORK, observed.channel);

        observed.call   = NO_CALL;
        observed.result = E_NOT_OK;
        TEST_ASSERT_EQUAL_UINT(E_NOT_OK, operations[i].function(OTHER_NETWORK));
        TEST_ASSERT_EQUAL_UINT(operations[i].call, observed.call);
        TEST_ASSERT_EQUAL_UINT(OTHER_NETWORK, observed.channel);

        observed.call   = NO_CALL;
        observed.errors = 0u;
        TEST_ASSERT_EQUAL_UINT(E_NOT_OK, operations[i].function(UNKNOWN_NETWORK));
        TEST_ASSERT_EQUAL_UINT(NO_CALL, observed.call);
        TEST_ASSERT_EQUAL_UINT(1u, observed.errors);
        TEST_ASSERT_EQUAL_HEX8(0x01u, observed.error);
        TEST_ASSERT_EQUAL_HEX8(operations[i].service, observed.service);
    }
}

static void
test_SWS_Nm_00043_get_state_copies_mode_and_state(void)
{
    Nm_StateType state                                                                  = NM_STATE_UNINIT;
    Nm_ModeType  mode                                                                   = NM_MODE_BUS_SLEEP;
    Std_ReturnType (*const get_state)(NetworkHandleType, Nm_StateType *, Nm_ModeType *) = Nm_GetState;

    TEST_ASSERT_EQUAL_UINT(E_OK, get_state(OTHER_NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(GET_STATE, observed.call);
    TEST_ASSERT_EQUAL_UINT(OTHER_NETWORK, observed.channel);
    TEST_ASSERT_EQUAL_UINT(NM_STATE_READY_SLEEP, state);
    TEST_ASSERT_EQUAL_UINT(NM_MODE_NETWORK, mode);

    observed.call   = NO_CALL;
    observed.result = E_NOT_OK;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, get_state(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(GET_STATE, observed.call);
    TEST_ASSERT_EQUAL_UINT(NETWORK, observed.channel);
    TEST_ASSERT_EQUAL_UINT(NM_STATE_READY_SLEEP, state);
    TEST_ASSERT_EQUAL_UINT(NM_MODE_NETWORK, mode);
}

/* Verifies: SWS_Nm_00154, 00155, 00156, 00158, 00159, 00161, 00162, 00163 */
static void
test_SWS_Nm_00012_forwards_bus_callbacks_to_comm(void)
{
    static const struct
    {
        void (*function)(NetworkHandleType channel);
        CallType call;
    } callbacks[] = {
        {Nm_NetworkStartIndication, NETWORK_START},
        {Nm_NetworkMode,            NETWORK_MODE },
        {Nm_PrepareBusSleepMode,    PREPARE_SLEEP},
        {Nm_BusSleepMode,           BUS_SLEEP    },
    };

    for (size_t i = 0u; i < sizeof(callbacks) / sizeof(callbacks[0]); ++i)
    {
        observed.call = NO_CALL;
        callbacks[i].function(OTHER_NETWORK);
        TEST_ASSERT_EQUAL_UINT(callbacks[i].call, observed.call);
        TEST_ASSERT_EQUAL_UINT(OTHER_NETWORK, observed.channel);
    }
    TEST_ASSERT_EQUAL_UINT(0u, observed.errors);
}

static void
test_SWS_Nm_00234_reports_transmit_timeout(void)
{
    Nm_TxTimeoutException(NETWORK);
    TEST_ASSERT_EQUAL_UINT(1u, observed.errors);
    TEST_ASSERT_EQUAL_UINT(NO_CALL, observed.call);
}

/* Verifies: SWS_Nm_00117, 00274, 00275, 00276 */
static void
test_stack_types(void)
{
    const Nm_StateType states[] = {
        NM_STATE_UNINIT,
        NM_STATE_BUS_SLEEP,
        NM_STATE_PREPARE_BUS_SLEEP,
        NM_STATE_READY_SLEEP,
        NM_STATE_NORMAL_OPERATION,
        NM_STATE_REPEAT_MESSAGE,
        NM_STATE_SYNCHRONIZE,
        NM_STATE_OFFLINE};
    const Nm_ModeType  modes[] = {NM_MODE_BUS_SLEEP, NM_MODE_PREPARE_BUS_SLEEP, NM_MODE_SYNCHRONIZE, NM_MODE_NETWORK};
    const Nm_BusNmType buses[] = {
        NM_BUSNM_CANNM,
        NM_BUSNM_FRNM,
        NM_BUSNM_UDPNM,
        NM_BUSNM_GENERICNM,
        NM_BUSNM_J1939NM,
        NM_BUSNM_LOCALNM,
        NM_BUSNM_UNDEF};
    for (size_t i = 0; i < 8; ++i)
    {
        TEST_ASSERT_EQUAL_UINT(i, states[i]);
        for (size_t j = 0; j < i; ++j)
        {
            if (i < 7)
            {
                TEST_ASSERT_NOT_EQUAL(buses[i], buses[j]);
            }
            if (i < 4)
            {
                TEST_ASSERT_NOT_EQUAL(modes[i], modes[j]);
            }
        }
    }
    TEST_ASSERT_EQUAL_HEX8(0xffu, NM_BUSNM_UNDEF);
    TEST_ASSERT_EQUAL_UINT(2u, sizeof(PNCHandleType));
    TEST_ASSERT_EQUAL_UINT(1u, sizeof(NetworkHandleType));
    TEST_ASSERT_TRUE(sizeof(Com_SignalIdType) > 0u);
    TEST_ASSERT_TRUE(sizeof(Std_VersionInfoType) > 0u);
}

/* Verifies: SWS_Nm_00037, 00039, 00040, 00166, 00495, 00497, 00498 */
static void
test_read_services(void)
{
    static const struct
    {
        Std_ReturnType (*read)(NetworkHandleType handle, uint8 *data);
        CallType call;
        uint8    service;
    } reads[] = {
        {Nm_GetPduData,             PDU,        0x08u},
        {Nm_GetNodeIdentifier,      NODE,       0x0au},
        {Nm_GetLocalNodeIdentifier, LOCAL_NODE, 0x0bu}
    };
    for (size_t i = 0u; i < 3u; ++i)
    {
        uint8 data[8]   = {0x55u};
        observed.call   = NO_CALL;
        observed.errors = 0u;
        TEST_ASSERT_EQUAL_UINT(E_NOT_OK, reads[i].read(UNKNOWN_NETWORK, data));
        TEST_ASSERT_EQUAL_UINT(1u, observed.error);
        TEST_ASSERT_EQUAL_UINT(reads[i].service, observed.service);
        TEST_ASSERT_EQUAL_UINT(E_NOT_OK, reads[i].read(NETWORK, NULL_PTR));
        TEST_ASSERT_EQUAL_UINT(2u, observed.error);
        TEST_ASSERT_EQUAL_UINT(reads[i].service, observed.service);
        TEST_ASSERT_EQUAL_UINT(2u, observed.errors);
        TEST_ASSERT_EQUAL_UINT(NO_CALL, observed.call);
        observed.result = E_NOT_OK;
        TEST_ASSERT_EQUAL_UINT(E_NOT_OK, reads[i].read(OTHER_NETWORK, data));
        TEST_ASSERT_EQUAL_HEX8(0x55u, data[0]);
        TEST_ASSERT_EQUAL_UINT(OTHER_NETWORK, observed.channel);
        observed.call   = NO_CALL;
        observed.result = E_OK;
        TEST_ASSERT_EQUAL_UINT(E_OK, reads[i].read(PASSIVE, data));
        TEST_ASSERT_EQUAL_UINT(reads[i].call, observed.call);
        TEST_ASSERT_EQUAL_UINT(PASSIVE, observed.channel);
        TEST_ASSERT_EQUAL_HEX8(0xabu, data[0]);
    }
}

/* Verifies: SWS_Nm_00130, 00132, 00289 */
static void
test_passive_boundary(void)
{
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_NetworkRequest(PASSIVE));
    TEST_ASSERT_EQUAL_UINT(2u, observed.service);
    TEST_ASSERT_EQUAL_UINT(1u, observed.error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_NetworkRelease(PASSIVE));
    TEST_ASSERT_EQUAL_UINT(3u, observed.service);
    TEST_ASSERT_EQUAL_UINT(1u, observed.error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_RepeatMessageRequest(PASSIVE));
    TEST_ASSERT_EQUAL_UINT(9u, observed.service);
    TEST_ASSERT_EQUAL_UINT(1u, observed.error);
    TEST_ASSERT_EQUAL_UINT(3u, observed.errors);
    TEST_ASSERT_EQUAL_UINT(NO_CALL, observed.call);
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_PassiveStartUp(PASSIVE));
    TEST_ASSERT_EQUAL_UINT(PASSIVE_START, observed.call);
}

/* Verifies: SWS_Nm_00302, 00308, 00312, 00313, 00322–00325, 00533–00535, 91006–91008 */
/* Verifies: SWS_Nm_00317–00321, 00326–00331 */
static void
test_pnc_per_bit_and_per_channel_expiry(void)
{
    Nm_Init(NULL_PTR);
    uint8   data     = 4u;
    boolean relevant = TRUE;
    Nm_PncBitVectorRxIndication(NETWORK, &data, &relevant);
    TEST_ASSERT_FALSE(relevant);
    data = 1u;
    Nm_PncBitVectorRxIndication(NETWORK, &data, &relevant);
    TEST_ASSERT_TRUE(relevant);
    Nm_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, last_era);
    TEST_ASSERT_EQUAL_UINT(1u, last_eira);
    data = 2u;
    Nm_UpdateIRA(OTHER_NETWORK, &data);
    data = 0u;
    Nm_PncBitVectorTxIndication(OTHER_NETWORK, &data);
    TEST_ASSERT_EQUAL_UINT(2u, data);
    Nm_MainFunction();
    TEST_ASSERT_EQUAL_UINT(3u, last_eira);
    data = 1u;
    Nm_PncBitVectorRxIndication(OTHER_NETWORK, &data, &relevant);
    Nm_MainFunction();
    TEST_ASSERT_EQUAL_UINT(OTHER_NETWORK, last_network);
    Nm_MainFunction();
    TEST_ASSERT_EQUAL_UINT(NETWORK, last_network);
    TEST_ASSERT_EQUAL_UINT(0u, last_era);
    TEST_ASSERT_EQUAL_UINT(3u, last_eira);
    Nm_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, last_eira);
    Nm_MainFunction();
    TEST_ASSERT_EQUAL_UINT(0u, last_eira);
}

static void
test_dual_provider_dispatch_routes_generic_nm_to_oseknm(void)
{
    uint8        data  = 0u;
    Nm_StateType state = NM_STATE_UNINIT;
    Nm_ModeType  mode  = NM_MODE_BUS_SLEEP;

    observed.call = NO_CALL;
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_PassiveStartUp(OSEK_NETWORK));
    TEST_ASSERT_EQUAL_UINT(OSEK_PASSIVE_START, observed.call);
    TEST_ASSERT_EQUAL_UINT(OSEK_NETWORK, observed.channel);

    observed.call = NO_CALL;
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_NetworkRequest(OSEK_NETWORK));
    TEST_ASSERT_EQUAL_UINT(OSEK_REQUEST, observed.call);
    TEST_ASSERT_EQUAL_UINT(OSEK_NETWORK, observed.channel);

    observed.call = NO_CALL;
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_NetworkRelease(OSEK_NETWORK));
    TEST_ASSERT_EQUAL_UINT(OSEK_RELEASE, observed.call);
    TEST_ASSERT_EQUAL_UINT(OSEK_NETWORK, observed.channel);

    observed.call = NO_CALL;
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_DisableCommunication(OSEK_NETWORK));
    TEST_ASSERT_EQUAL_UINT(OSEK_DISABLE_COMMUNICATION, observed.call);
    TEST_ASSERT_EQUAL_UINT(OSEK_NETWORK, observed.channel);

    observed.call = NO_CALL;
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_EnableCommunication(OSEK_NETWORK));
    TEST_ASSERT_EQUAL_UINT(OSEK_ENABLE_COMMUNICATION, observed.call);
    TEST_ASSERT_EQUAL_UINT(OSEK_NETWORK, observed.channel);

    /* RepeatMessageRequest is unsupported for OsekNm and returns E_NOT_OK without calling CanNm. */
    observed.call = NO_CALL;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_RepeatMessageRequest(OSEK_NETWORK));
    TEST_ASSERT_EQUAL_UINT(NO_CALL, observed.call);

    observed.call = NO_CALL;
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_GetPduData(OSEK_NETWORK, &data));
    TEST_ASSERT_EQUAL_UINT(OSEK_PDU, observed.call);
    TEST_ASSERT_EQUAL_HEX8(0xABu, data);

    observed.call = NO_CALL;
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_GetNodeIdentifier(OSEK_NETWORK, &data));
    TEST_ASSERT_EQUAL_UINT(OSEK_NODE, observed.call);

    observed.call = NO_CALL;
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_GetLocalNodeIdentifier(OSEK_NETWORK, &data));
    TEST_ASSERT_EQUAL_UINT(OSEK_LOCAL_NODE, observed.call);

    observed.call = NO_CALL;
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_GetState(OSEK_NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(OSEK_GET_STATE, observed.call);
    TEST_ASSERT_EQUAL_UINT(NM_STATE_NORMAL_OPERATION, state);
    TEST_ASSERT_EQUAL_UINT(NM_MODE_NETWORK, mode);

    /* CanNm channel still dispatches to CanNm alongside OsekNm. */
    observed.call = NO_CALL;
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_DisableCommunication(NETWORK));
    TEST_ASSERT_EQUAL_UINT(DISABLE_COMMUNICATION, observed.call);
    TEST_ASSERT_EQUAL_UINT(NETWORK, observed.channel);
}

/* A provider-wide passive setting must not affect the other bus. */
static void
test_provider_passive(void)
{
    const boolean           can_passive = CANNM_PASSIVE_MODE_ENABLED == STD_ON;
    const NetworkHandleType passive     = can_passive ? NETWORK : OSEK_NETWORK;
    const NetworkHandleType active      = can_passive ? OSEK_NETWORK : NETWORK;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_DisableCommunication(passive));
    check_error(4u, 1u);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, Nm_EnableCommunication(passive));
    check_error(5u, 1u);
    TEST_ASSERT_EQUAL_UINT(E_OK, Nm_DisableCommunication(active));
    TEST_ASSERT_EQUAL_UINT(can_passive ? OSEK_DISABLE_COMMUNICATION : DISABLE_COMMUNICATION, observed.call);
    TEST_ASSERT_EQUAL_UINT(active, observed.channel);
}

int
main(void)
{
    (void)UNITY_BEGIN();
    /* Only the first test observes the power-on state. */
    RUN_TEST(test_SWS_Nm_00232_development_errors_have_standard_codes);
    Nm_Init(NULL_PTR);
    if ((CANNM_PASSIVE_MODE_ENABLED == STD_ON) || (OSEKNM_PASSIVE_MODE_ENABLED == STD_ON))
    {
        RUN_TEST(test_provider_passive);
        return UNITY_END();
    }
    RUN_TEST(test_stack_types);
    RUN_TEST(test_passive_boundary);
    RUN_TEST(test_read_services);
    RUN_TEST(test_passive_control);
    RUN_TEST(test_car_wake_up);
    RUN_TEST(test_pnc_arguments);
    RUN_TEST(test_SWS_Nm_00282_dispatch_uses_the_configured_handle);
    RUN_TEST(test_SWS_Nm_00043_get_state_copies_mode_and_state);
    RUN_TEST(test_SWS_Nm_00012_forwards_bus_callbacks_to_comm);
    RUN_TEST(test_SWS_Nm_00234_reports_transmit_timeout);
    RUN_TEST(test_pnc_per_bit_and_per_channel_expiry);
    RUN_TEST(test_dual_provider_dispatch_routes_generic_nm_to_oseknm);
    return UNITY_END();
}
