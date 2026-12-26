/** @file CanNm tick timing, upper notifications and NM payload contracts. */
#include "CanIf.h"
#include "CanNm.h"
#include "LSduR_CanNm.h"
#include "LSduR_CanIf.h"
#include "PduR_Com.h"
#include "SchM_LSduR.h"
#include "SchM_PduR.h"
#include "PduR_CanNm.h"
#include "CanSM_CanIf.h"
#include "Det.h"
#include "SchM_CanNm.h"
#include "unity.h"

enum
{
    NETWORK      = 6u,
    RX           = 11u,
    TX           = 12u,
    CONFIRMATION = 13u,
    LENGTH       = 4u
};

typedef enum
{
    NONE,
    START,
    NETWORK_MODE,
    PREPARE,
    SLEEP,
    TX_FAILURE
} Notice;

static Notice         notice;
static uint8          sent;
static uint8          payload[LENGTH];
static uint8          runtime_errors;
static uint8          runtime_error;
static uint8          runtime_service;
static unsigned       sm_timeout;
static uint8          user_byte;
static Std_ReturnType user_status;
static PduIdType      user_confirmation;
static Std_ReturnType
user_trigger(PduIdType id, PduInfoType *info)
{
    TEST_ASSERT_EQUAL_UINT(19u, id);
    TEST_ASSERT_EQUAL_UINT(2u, info->SduLength);
    info->SduDataPtr[0] = user_byte;
    info->SduDataPtr[1] = 0x71u;
    return user_status;
}
static void
user_result(PduIdType id, Std_ReturnType result)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, result);
    user_confirmation = id;
}
void
CanSM_TxTimeoutException(NetworkHandleType id)
{
    (void)id;
    ++sm_timeout;
}
static boolean        locked;
static uint8          transmitted_vector;
static Std_ReturnType vector_status;
void
Nm_PncBitVectorRxIndication(NetworkHandleType network, const uint8 *data, boolean *relevant)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    *relevant = (*data & 2u) != 0u;
}
void
Nm_PncBitVectorTxIndication(NetworkHandleType network, uint8 *data)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    *data = 0x82u;
}
void
Nm_PncBitVectorTxConfirmation(NetworkHandleType network, const uint8 *data, Std_ReturnType status)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    transmitted_vector = *data;
    vector_status      = status;
}
static unsigned       remote, cancelled, ready, withdrawn, wakes;
static uint8          wake_data[LENGTH];
static Std_ReturnType admission;
static uint8          dev_error;
static uint8          dev_service;
void
Nm_RemoteSleepIndication(NetworkHandleType network)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    ++remote;
}
void
Nm_RemoteSleepCancellation(NetworkHandleType network)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    ++cancelled;
}
void
Nm_CoordReadyToSleepIndication(NetworkHandleType network)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    ++ready;
}
void
Nm_CoordReadyToSleepCancellation(NetworkHandleType network)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    ++withdrawn;
}
void
Nm_CarWakeUpIndication(NetworkHandleType network)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_GetPduData(network, wake_data));
    ++wakes;
}

static const CanNm_RxPduType         rx      = {RX, NETWORK};
static const CanNm_ChannelConfigType channel = {
    .network        = NETWORK,
    .transmit       = CONFIRMATION,
    .confirmation   = CONFIRMATION,
    .length         = LENGTH,
    .node_id        = 0x5au,
    .nid            = CANNM_PDU_BYTE_0,
    .cbv            = CANNM_PDU_BYTE_1,
    .node_detection = TRUE,
    .cycle          = 3u,
    .offset         = 2u,
    .repeat         = 6u,
    .timeout        = 8u,
    .wait_sleep     = 4u};
static const CanNm_ConfigType active = {&channel, 1u, &rx, 1u, FALSE};

void
SchM_Enter_CanNm_CANNM_STATE(void)
{
    TEST_ASSERT_FALSE(locked);
    locked = TRUE;
}

void
SchM_Exit_CanNm_CANNM_STATE(void)
{
    TEST_ASSERT_TRUE(locked);
    locked = FALSE;
}

static void
notify(NetworkHandleType network, Notice value)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    TEST_ASSERT_EQUAL_UINT(NONE, notice);
    notice = value;
}

void
Nm_NetworkStartIndication(NetworkHandleType network)
{
    notify(network, START);
}
void
Nm_NetworkMode(NetworkHandleType network)
{
    notify(network, NETWORK_MODE);
}
void
Nm_PrepareBusSleepMode(NetworkHandleType network)
{
    notify(network, PREPARE);
}
void
Nm_BusSleepMode(NetworkHandleType network)
{
    notify(network, SLEEP);
}
void
Nm_TxTimeoutException(NetworkHandleType network)
{
    notify(network, TX_FAILURE);
}

void
SchM_Enter_LSduR_LSDUR_STATE(void)
{
    SchM_Enter_CanNm_CANNM_STATE();
}
void
SchM_Exit_LSduR_LSDUR_STATE(void)
{
    SchM_Exit_CanNm_CANNM_STATE();
}
void
SchM_Enter_PduR_PDUR_STATE(void)
{
    SchM_Enter_CanNm_CANNM_STATE();
}
void
SchM_Exit_PduR_PDUR_STATE(void)
{
    SchM_Exit_CanNm_CANNM_STATE();
}

Std_ReturnType
CanIf_Transmit(PduIdType id, const PduInfoType *pdu)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(TX, id);
    TEST_ASSERT_EQUAL_UINT(LENGTH, pdu->SduLength);
    TEST_ASSERT_NOT_NULL(pdu->SduDataPtr);
    for (size_t i = 0u; i < LENGTH; ++i)
    {
        payload[i] = pdu->SduDataPtr[i];
    }
    ++sent;
    return admission;
}

Std_ReturnType
Det_ReportError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(31u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    dev_error   = error;
    dev_service = service;
    return E_OK;
}

Std_ReturnType
Det_ReportRuntimeError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(31u, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    ++runtime_errors;
    runtime_service = service;
    runtime_error   = error;
    return E_OK;
}

void
setUp(void)
{
    static const LSduR_RxRouteType lower_rx = {17u, RX, CanNm_RxIndication};
    static const LSduR_TxRouteType lower_tx =
        {LSDUR_UP_CANNM, CONFIRMATION, TX, CanNm_TxConfirmation, CanNm_TriggerTransmit};
    static const LSduR_PBConfigType lower = {1u, &lower_rx, 1u, &lower_tx, 1u};
    static const PduR_TxRouteType   upper_tx =
        {PDUR_UP_COM, 19u, PDUR_LO_CANNM, 7u, CanNm_Transmit, user_result, user_trigger};
    static const PduR_PBConfigType upper = {.transmit = &upper_tx, .transmit_count = 1u};
    LSduR_Init(&lower);
    PduR_Init(&upper);
    notice     = NONE;
    sent       = 0u;
    sm_timeout = 0u;
    dev_error  = 0u;
    admission  = E_OK;
    remote = cancelled = ready = withdrawn = wakes = 0u;
    runtime_errors                                 = 0u;
    CanNm_Init(&active);
}

void
tearDown(void)
{
    TEST_ASSERT_FALSE(locked);
    TEST_ASSERT_EQUAL_UINT(0u, dev_error);
}

static void
expect_state(Nm_StateType expected_state, Nm_ModeType expected_mode)
{
    Nm_StateType state = NM_STATE_UNINIT;
    Nm_ModeType  mode  = (Nm_ModeType)0xffu;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(expected_state, state);
    TEST_ASSERT_EQUAL_UINT(expected_mode, mode);
}

static void
expect_notice(Notice expected)
{
    TEST_ASSERT_EQUAL_UINT(expected, notice);
    notice = NONE;
}

static void
tick(uint8 count)
{
    for (uint8 i = 0u; i < count; ++i)
    {
        CanNm_MainFunction();
    }
}

static void
receive(uint8 cbv)
{
    uint8             bytes[LENGTH] = {0x1bu, cbv, 0xffu, 0xffu};
    const PduInfoType pdu           = {bytes, NULL_PTR, LENGTH};
    LSduR_CanIfRxIndication(17u, &pdu);
}

/* Verifies: SWS_CanNm_00091–00094, 00096, 00097, 00102, 00106, 00108, 00109 */
/* Verifies: SWS_CanNm_00114, 00126, 00141, 00143, 00144, 00147, 00314 */
/* Verifies[CanNm]: SWS_BSW_00071 */
static void
test_SWS_CanNm_00248_passive_start_and_timed_sleep_deliver_notices(void)
{
    tick(2u);
    expect_state(NM_STATE_BUS_SLEEP, NM_MODE_BUS_SLEEP);
    expect_notice(NONE);
    TEST_ASSERT_EQUAL_UINT(0u, sent);

    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_PassiveStartUp(NETWORK));
    tick(1u);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
    expect_notice(NETWORK_MODE);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_PassiveStartUp(NETWORK));
    tick(5u);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
    tick(1u);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    tick(1u);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    tick(1u);
    expect_state(NM_STATE_PREPARE_BUS_SLEEP, NM_MODE_PREPARE_BUS_SLEEP);
    expect_notice(PREPARE);
    tick(3u);
    expect_state(NM_STATE_PREPARE_BUS_SLEEP, NM_MODE_PREPARE_BUS_SLEEP);
    expect_notice(NONE);
    tick(1u);
    expect_state(NM_STATE_BUS_SLEEP, NM_MODE_BUS_SLEEP);
    expect_notice(SLEEP);
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    TEST_ASSERT_EQUAL_UINT(0u, runtime_errors);
}

/* Verifies: SWS_CanNm_00040, 00100, 00103, 00104, 00120, 00121, 00129 */
static void
test_SWS_CanNm_00005_repeat_message_uses_offset_and_cycle(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(1u);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
    expect_notice(NETWORK_MODE);
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(0u, sent);
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(1u, sent);
    const uint8 first[] = {0x5au, 0u, 0xffu, 0xffu};
    /* Verifies: SWS_CanNm_00013 */
    TEST_ASSERT_EQUAL_HEX8_ARRAY(first, payload, LENGTH);
    tick(2u);
    TEST_ASSERT_EQUAL_UINT(1u, sent);
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    tick(1u);
    expect_state(NM_STATE_NORMAL_OPERATION, NM_MODE_NETWORK);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_RepeatMessageRequest(NETWORK));
    tick(1u);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
    tick(2u);
    TEST_ASSERT_EQUAL_UINT(3u, sent);
    TEST_ASSERT_EQUAL_HEX8(1u, payload[1]);
    tick(6u);
    expect_state(NM_STATE_NORMAL_OPERATION, NM_MODE_NETWORK);
    TEST_ASSERT_EQUAL_UINT(5u, sent);
    TEST_ASSERT_EQUAL_HEX8(0u, payload[1]); /* Verifies: SWS_CanNm_00107 */
}

/* Verifies: SWS_CanNm_00105, 00118, 00315 */
static void
test_SWS_CanNm_00124_only_prepare_sleep_restarts_on_rx(void)
{
    receive(0u);
    tick(1u);
    expect_notice(START);
    expect_state(NM_STATE_BUS_SLEEP, NM_MODE_BUS_SLEEP);
    TEST_ASSERT_EQUAL_UINT(1u, runtime_errors);
    TEST_ASSERT_EQUAL_HEX8(0x42u, runtime_service);
    TEST_ASSERT_EQUAL_HEX8(0x04u, runtime_error);
    TEST_ASSERT_EQUAL_UINT(0u, sent);

    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(7u);
    expect_notice(NETWORK_MODE);
    expect_state(NM_STATE_NORMAL_OPERATION, NM_MODE_NETWORK);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRelease(NETWORK));
    tick(1u);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    tick(1u);
    expect_notice(PREPARE);
    receive(0u);
    tick(1u);
    expect_notice(NETWORK_MODE);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
}

/* Verifies: SWS_CanNm_00098, 00099, 00206, 00246 */
static void
test_SWS_CanNm_00109_sleep_deadline_restarts_on_rx_and_successful_tx(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_PassiveStartUp(NETWORK));
    tick(7u);
    expect_notice(NETWORK_MODE);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    receive(0u);
    tick(8u);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    expect_notice(NONE);
    LSduR_CanIfTxConfirmation(TX, E_OK);
    tick(8u);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    expect_notice(NONE);

    TEST_ASSERT_EQUAL_UINT(2u, sent);

    /* An unsuccessful confirmation reports failure without extending the deadline. */
    LSduR_CanIfTxConfirmation(TX, E_NOT_OK);
    expect_notice(TX_FAILURE);
    tick(1u);
    expect_state(NM_STATE_PREPARE_BUS_SLEEP, NM_MODE_PREPARE_BUS_SLEEP);
    expect_notice(PREPARE);
}

/* Verifies: SWS_CanNm_00132, 00133, 00138, 00219, 00220, 00222, 00231 */
/* Verifies[CanNm]: SWS_BSW_00239–00242 */
static void
test_last_accepted_frame(void)
{
    uint8       data[LENGTH]        = {0x34u, 0u, 0xaau, 0xbbu};
    uint8       output[LENGTH + 1u] = {0x55u, 0u, 0u, 0u, 0xccu};
    PduInfoType pdu                 = {data, NULL_PTR, LENGTH};
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_GetPduData(NETWORK, output));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_GetNodeIdentifier(NETWORK, output));
    TEST_ASSERT_EQUAL_HEX8(0x55u, output[0]);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_GetLocalNodeIdentifier(NETWORK, output));
    TEST_ASSERT_EQUAL_HEX8(0x5au, output[0]);
    LSduR_CanIfRxIndication(17u, &pdu);
    expect_notice(START);
    data[0]       = 0x78u;
    pdu.SduLength = LENGTH - 1u;
    LSduR_CanIfRxIndication(17u, &pdu);
    pdu.SduLength   = LENGTH;
    pdu.MetaDataPtr = data;
    LSduR_CanIfRxIndication(17u, &pdu);
    expect_notice(NONE);
    pdu.MetaDataPtr = NULL_PTR;
    CanNm_SetRxDisabled(NETWORK, TRUE);
    LSduR_CanIfRxIndication(17u, &pdu);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_GetPduData(NETWORK, output));
    const uint8 expected[] = {0x34u, 0u, 0xaau, 0xbbu, 0xccu};
    TEST_ASSERT_EQUAL_HEX8_ARRAY(expected, output, LENGTH + 1u);
    CanNm_SetRxDisabled(NETWORK, FALSE);
    LSduR_CanIfRxIndication(17u, &pdu);
    expect_notice(START);
    TEST_ASSERT_EQUAL_UINT(2u, runtime_errors);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_GetNodeIdentifier(NETWORK, output));
    TEST_ASSERT_EQUAL_HEX8(0x78u, output[0]);
    CanNm_Init(&active);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_GetPduData(NETWORK, output));
    TEST_ASSERT_EQUAL_HEX8(0x78u, output[0]);
}

/* Verifies: SWS_CanNm_00025, 00035, 00127, 00159, 00160, 00336, 00351, 91001 */
/* Verifies: SWS_CanNm_00217, 00218, 00266, 00268, 00352, 00501, 91002 */
/* Verifies[CanNm]: SWS_BSW_00072, 00156, 00243 */
static void
test_user_bytes_trigger_and_sleep_only_deinit(void)
{
    CanNm_ChannelConfigType selected = channel;
    selected.user_offset             = 2u;
    selected.user_length             = 2u;
    const CanNm_ConfigType config    = {&selected, 1u, &rx, 1u, FALSE};
    CanNm_Init(&config);
    uint8       data[5]         = {0xa5u, 0x81u, 0u, 0u, 0x77u};
    PduInfoType pdu             = {data, NULL_PTR, 3u};
    uint8       initial[LENGTH] = {0u};
    PduInfoType first           = {initial, NULL_PTR, LENGTH};
    TEST_ASSERT_EQUAL_UINT(E_OK, LSduR_CanIfTriggerTransmit(TX, &first));
    TEST_ASSERT_EQUAL_HEX8(0xffu, initial[2]);
    TEST_ASSERT_EQUAL_HEX8(0xffu, initial[3]);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_GetUserData(NETWORK, data));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_SetUserData(NETWORK, data));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, LSduR_CanIfTriggerTransmit(TX, &pdu));
    TEST_ASSERT_EQUAL_UINT(3u, pdu.SduLength);
    TEST_ASSERT_EQUAL_HEX8(0xa5u, data[0]);
    pdu.SduLength = 5u;
    TEST_ASSERT_EQUAL_UINT(E_OK, LSduR_CanIfTriggerTransmit(TX, &pdu));
    TEST_ASSERT_EQUAL_UINT(4u, pdu.SduLength);
    const uint8 expected[] = {0x5au, 0u, 0xa5u, 0x81u, 0x77u};
    TEST_ASSERT_EQUAL_HEX8_ARRAY(expected, data, 5u);
    LSduR_CanIfRxIndication(17u, &pdu);
    expect_notice(START);
    LSduR_CanIfRxIndication(17u, &pdu);
    expect_notice(START);
    TEST_ASSERT_EQUAL_UINT(2u, runtime_errors);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_GetUserData(NETWORK, data));
    TEST_ASSERT_EQUAL_HEX8_ARRAY(&expected[2], data, 2u);
    CanNm_DeInit();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_NetworkRequest(NETWORK));
    TEST_ASSERT_EQUAL_UINT(1u, dev_error);
    TEST_ASSERT_EQUAL_UINT(2u, dev_service);
    CanNm_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(1u);
    expect_notice(NETWORK_MODE);
    CanNm_DeInit();
    TEST_ASSERT_EQUAL_UINT(0x13u, dev_error);
    TEST_ASSERT_EQUAL_UINT(0x10u, dev_service);
    dev_error = 0u;
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
}

/* Verifies: SWS_CanNm_00334, 00335, 00401, 00156, 00157, 00069, 00071, 00073 */
/* Verifies: SWS_CanNm_00023, 00052, 00238, 00237, 00512 */
static void
test_burst_counts_only_admissions_and_reduction_is_normal_only(void)
{
    CanNm_ChannelConfigType selected = channel;
    selected.immediate               = 2u;
    selected.fast_cycle              = 2u;
    selected.reduced                 = 5u;
    selected.active_bit              = TRUE;
    selected.immediate_confirmation  = TRUE;
    const CanNm_ConfigType config    = {&selected, 1u, &rx, 1u, FALSE};
    CanNm_Init(&config);
    admission = E_NOT_OK;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(1u);
    expect_notice(NETWORK_MODE);
    TEST_ASSERT_EQUAL_HEX8(0x10u, payload[1]);
    TEST_ASSERT_EQUAL_UINT(1u, sent);
    admission = E_OK;
    tick(1u);
    receive(0u);
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(3u, sent);
    LSduR_CanIfTxConfirmation(TX, E_NOT_OK);
    expect_notice(NONE);
    tick(3u);
    TEST_ASSERT_EQUAL_UINT(4u, sent);
    expect_state(NM_STATE_NORMAL_OPERATION, NM_MODE_NETWORK);
    receive(0u);
    tick(4u);
    TEST_ASSERT_EQUAL_UINT(4u, sent);
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(5u, sent);
}

/* Verifies: SWS_CanNm_00130, 00149–00151, 00154, 00181, 00187, 00341, 00342, 00348, 00405–00408 */
/* Verifies: SWS_CanNm_00153, 00185, 00226, 00227, 00249, 00280, 00282, 00338, 00340 */
static void
test_sleep_edges_and_filtered_wakeup_use_the_current_frame(void)
{
    CanNm_ChannelConfigType selected = channel;
    selected.coordinator             = TRUE;
    selected.synchronize             = TRUE;
    selected.remote                  = 2u;
    selected.wake_mask               = 0x40u;
    selected.wake_byte               = 2u;
    selected.filter_wake             = TRUE;
    selected.wake_node               = 0x1bu;
    const CanNm_ConfigType config    = {&selected, 1u, &rx, 1u, FALSE};
    CanNm_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_RequestBusSynchronization(NETWORK));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(1u);
    expect_notice(NETWORK_MODE);
    boolean asleep = FALSE;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_CheckRemoteSleepIndication(NETWORK, &asleep));
    tick(8u);
    TEST_ASSERT_EQUAL_UINT(1u, remote);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_CheckRemoteSleepIndication(NETWORK, &asleep));
    TEST_ASSERT_TRUE(asleep);
    receive(8u);
    receive(8u);
    TEST_ASSERT_EQUAL_UINT(1u, cancelled);
    TEST_ASSERT_EQUAL_UINT(1u, ready);
    TEST_ASSERT_EQUAL_UINT(2u, wakes);
    TEST_ASSERT_EQUAL_HEX8(8u, wake_data[1]);
    uint8       other[] = {0x1cu, 0u, 0x40u, 0u};
    PduInfoType pdu     = {other, NULL_PTR, LENGTH};
    LSduR_CanIfRxIndication(17u, &pdu);
    TEST_ASSERT_EQUAL_UINT(2u, wakes);
    TEST_ASSERT_EQUAL_UINT(1u, withdrawn);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_SetSleepReadyBit(NETWORK, TRUE));
    TEST_ASSERT_EQUAL_HEX8(8u, payload[1]);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_RequestBusSynchronization(NETWORK));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_DisableCommunication(NETWORK));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_RequestBusSynchronization(NETWORK));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_EnableCommunication(NETWORK));
}

/* Verifies: SWS_CanNm_00409–00414, 00502, 00503, 00515–00518, 00064–00066, 00446 */
/* Verifies: SWS_CanNm_00061, 00344, 00346, 00500, 00228 */
static void
test_static_pn_relevance_confirmation_and_timeout(void)
{
    CanNm_ChannelConfigType selected = channel;
    selected.pn_length               = 1u;
    selected.message_timeout         = 2u;
    const CanNm_ConfigType config    = {&selected, 1u, &rx, 1u, FALSE};
    uint8                  bytes[]   = {0x51u, 0x40u, 0u, 1u};
    PduInfoType            rx_pdu    = {bytes, NULL_PTR, LENGTH};
    uint8                  id        = 0u;
    CanNm_Init(&config);
    uint8       initial[LENGTH] = {0u};
    PduInfoType next            = {initial, NULL_PTR, LENGTH};
    TEST_ASSERT_EQUAL_UINT(E_OK, LSduR_CanIfTriggerTransmit(TX, &next));
    TEST_ASSERT_EQUAL_UINT(0u, initial[3]);
    LSduR_CanIfRxIndication(17u, &next);
    expect_notice(NONE);
    LSduR_CanIfRxIndication(17u, &rx_pdu);
    expect_notice(START);
    CanNm_ConfirmPnAvailability(NETWORK);
    bytes[0] = 0x52u;
    LSduR_CanIfRxIndication(17u, &rx_pdu);
    expect_notice(NONE);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_GetNodeIdentifier(NETWORK, &id));
    TEST_ASSERT_EQUAL_UINT(0x51u, id);
    bytes[3] = 2u;
    LSduR_CanIfRxIndication(17u, &rx_pdu);
    expect_notice(START);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(3u);
    expect_notice(NETWORK_MODE);
    TEST_ASSERT_EQUAL_HEX8(0x40u, payload[1]);
    TEST_ASSERT_EQUAL_HEX8(0x82u, payload[3]);
    LSduR_CanIfTxConfirmation(TX, E_OK);
    TEST_ASSERT_EQUAL_HEX8(0x82u, transmitted_vector);
    TEST_ASSERT_EQUAL_UINT(E_OK, vector_status);
    admission = E_NOT_OK;
    tick(3u);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, vector_status);
    admission = E_OK;
    tick(3u);
    TEST_ASSERT_EQUAL_UINT(0u, sm_timeout);
    tick(2u);
    expect_notice(TX_FAILURE);
    TEST_ASSERT_EQUAL_UINT(1u, sm_timeout);
    LSduR_CanIfTxConfirmation(TX, E_NOT_OK);
    expect_notice(NONE);
}

/* Verifies: SWS_CanNm_00327–00330, 00333, 00450, 00510, 00512 */
/* Verifies: SWS_CanNm_00331 */
static void
test_user_ipdu_routes_both_ways_and_keeps_last_bytes(void)
{
    CanNm_ChannelConfigType selected = channel;
    selected.com_user                = TRUE;
    selected.user_pdu                = 7u;
    selected.user_offset             = 2u;
    selected.user_length             = 2u;
    const CanNm_ConfigType config    = {&selected, 1u, &rx, 1u, FALSE};
    CanNm_Init(&config);
    uint8       data[4] = {0u};
    PduInfoType pdu     = {data, NULL_PTR, 2u};
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_SetUserData(NETWORK, data));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, PduR_ComTransmit(19u, &pdu));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(1u);
    expect_notice(NETWORK_MODE);
    user_byte   = 0x81u;
    user_status = E_OK;
    TEST_ASSERT_EQUAL_UINT(E_OK, PduR_ComTransmit(19u, &pdu));
    TEST_ASSERT_EQUAL_UINT(1u, sent);
    TEST_ASSERT_EQUAL_HEX8(0x81u, payload[2]);
    TEST_ASSERT_EQUAL_HEX8(0x71u, payload[3]);
    LSduR_CanIfTxConfirmation(TX, E_OK);
    TEST_ASSERT_EQUAL_UINT(19u, user_confirmation);
    user_byte   = 0x91u;
    user_status = E_NOT_OK;
    tick(2u);
    TEST_ASSERT_EQUAL_HEX8(0x81u, payload[2]);
    user_status   = E_OK;
    pdu.SduLength = 4u;
    TEST_ASSERT_EQUAL_UINT(E_OK, LSduR_CanIfTriggerTransmit(TX, &pdu));
    TEST_ASSERT_EQUAL_HEX8(0x91u, data[2]);
}

/* Verifies: SWS_CanNm_00189, 00190, 00192, 00195, 00244, 00316, 00317, 00507 */
/* Verifies[CanNm]: SWS_BSW_00037, 00042, 00045, 00049, 00050, 00201, 00203, 00212, 00255 */
static void
rejected_services_preserve_state_and_report_the_service(void)
{
    CanNm_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(5u, dev_error);
    TEST_ASSERT_EQUAL_UINT(0u, dev_service);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_NetworkRequest(0xfeu));
    TEST_ASSERT_EQUAL_UINT(2u, dev_error);
    TEST_ASSERT_EQUAL_UINT(2u, dev_service);
    CanNm_RxIndication(99u, NULL_PTR);
    TEST_ASSERT_EQUAL_UINT(3u, dev_error);
    TEST_ASSERT_EQUAL_UINT(0x42u, dev_service);
    CanNm_TxConfirmation(99u, E_OK);
    TEST_ASSERT_EQUAL_UINT(3u, dev_error);
    TEST_ASSERT_EQUAL_UINT(0x40u, dev_service);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_GetPduData(NETWORK, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT(0x12u, dev_error);
    TEST_ASSERT_EQUAL_UINT(0x0au, dev_service);
    dev_error = 0u;
    tick(1u);
    expect_state(NM_STATE_BUS_SLEEP, NM_MODE_BUS_SLEEP);
    TEST_ASSERT_EQUAL_UINT(0u, sent);
}

/* Verifies: SWS_CanNm_00006, 00033, 00051, 00060, 00085, 00089, 00101, 00110, 00112, 00113 */
/* Verifies: SWS_CanNm_00116, 00117, 00119, 00122, 00123, 00128, 00137, 00193, 00194, 00402 */
/* Verifies: SWS_CanNm_00208, 00211, 00213, 00214, 00221, 00223, 00247, 00255 */
/* Verifies[CanNm]: SWS_BSW_00134, 00219, 00222 */
static void
repeat_timeouts_ready_request_and_immediate_restart(void)
{
    CanNm_ChannelConfigType selected = channel;
    selected.active_bit              = TRUE;
    selected.restart                 = TRUE;
    const CanNm_ConfigType config    = {&selected, 1u, &rx, 1u, FALSE};
    CanNm_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_RepeatMessageRequest(NETWORK));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(1u);
    expect_notice(NETWORK_MODE);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_RepeatMessageRequest(NETWORK));
    tick(8u);
    TEST_ASSERT_EQUAL_UINT(1u, runtime_errors);
    TEST_ASSERT_EQUAL_UINT(0x11u, runtime_error);
    expect_state(NM_STATE_NORMAL_OPERATION, NM_MODE_NETWORK);
    receive(1u);
    tick(1u);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
    tick(6u);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRelease(NETWORK));
    tick(1u);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    const uint8 before = sent;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(1u);
    expect_state(NM_STATE_NORMAL_OPERATION, NM_MODE_NETWORK);
    TEST_ASSERT_EQUAL_UINT(before + 1u, sent);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRelease(NETWORK));
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_RepeatMessageRequest(NETWORK));
    tick(1u);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
    tick(2u);
    TEST_ASSERT_EQUAL_HEX8(0x11u, payload[1]);
    tick(4u);
    /* No refresh: both timers expire together, so preparation is immediate. */
    expect_state(NM_STATE_PREPARE_BUS_SLEEP, NM_MODE_PREPARE_BUS_SLEEP);
    expect_notice(PREPARE);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanNm_RepeatMessageRequest(NETWORK));
    const uint8 count = sent;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(1u);
    expect_notice(NETWORK_MODE);
    TEST_ASSERT_EQUAL_UINT(count + 1u, sent);
    TEST_ASSERT_EQUAL_HEX8(0x10u, payload[1]);
    selected.repeat = 10u;
    CanNm_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_PassiveStartUp(NETWORK));
    tick(9u);
    expect_notice(NETWORK_MODE);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
    TEST_ASSERT_EQUAL_HEX8(0u, payload[1]);
    TEST_ASSERT_EQUAL_UINT(0x11u, runtime_error);
    TEST_ASSERT_EQUAL_UINT(3u, runtime_errors);
}

/* Verifies: SWS_CanNm_00152, 00175, 00180, 00444, 00454 */
static void
pn_repeat_cancels_remote_sleep_and_restarts_the_burst(void)
{
    CanNm_ChannelConfigType selected = channel;
    selected.remote                  = 2u;
    selected.pn_length               = 1u;
    selected.multiple                = TRUE;
    selected.immediate               = 2u;
    selected.fast_cycle              = 1u;
    const CanNm_ConfigType config    = {&selected, 1u, &rx, 1u, FALSE};
    CanNm_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(7u);
    expect_notice(NETWORK_MODE);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_DisableCommunication(NETWORK));
    tick(3u);
    TEST_ASSERT_EQUAL_UINT(0u, remote);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_EnableCommunication(NETWORK));
    tick(2u);
    TEST_ASSERT_EQUAL_UINT(1u, remote);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRelease(NETWORK));
    tick(1u);
    expect_state(NM_STATE_READY_SLEEP, NM_MODE_NETWORK);
    const uint8 count = sent;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(1u);
    expect_state(NM_STATE_REPEAT_MESSAGE, NM_MODE_NETWORK);
    TEST_ASSERT_EQUAL_UINT(1u, cancelled);
    TEST_ASSERT_EQUAL_UINT(count + 1u, sent);
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(count + 2u, sent);
}

static void
test_pni_clear_before_and_after_confirmation(void)
{
    CanNm_ChannelConfigType selected   = channel;
    selected.pn_length                 = 1u;
    selected.keep_awake                = FALSE;
    const CanNm_ConfigType config      = {&selected, 1u, &rx, 1u, FALSE};
    uint8                  bytes[]     = {0x51u, 0u, 0u, 2u};
    PduInfoType            pdu         = {bytes, NULL_PTR, LENGTH};
    uint8                  pnc_bytes[] = {0x52u, 0x40u, 0u, 1u};
    PduInfoType            pnc         = {pnc_bytes, NULL_PTR, LENGTH};
    CanNm_Init(&config);
    LSduR_CanIfRxIndication(17u, &pdu);
    /* SWS_CanNm_00411 applies without the PNC vector callback required by 00503. */
    expect_notice(NONE);
    LSduR_CanIfRxIndication(17u, &pnc);
    expect_notice(START);
    CanNm_ConfirmPnAvailability(NETWORK);
    LSduR_CanIfRxIndication(17u, &pdu);
    expect_notice(NONE);
}

/* SWS_CanNm_00064, SWS_CanNm_00065: fast burst overlaps within the normal cycle. */
static void
test_confirmation_stops_shared_timer(void)
{
    CanNm_ChannelConfigType selected = channel;
    selected.pn_length               = 1u;
    selected.immediate               = 2u;
    selected.fast_cycle              = 1u;
    selected.message_timeout         = 2u;
    const CanNm_ConfigType config    = {&selected, 1u, &rx, 1u, FALSE};
    CanNm_Init(&config);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanNm_NetworkRequest(NETWORK));
    tick(2u);
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    LSduR_CanIfTxConfirmation(TX, E_OK);
    tick(2u);
    TEST_ASSERT_EQUAL_UINT(2u, sent);
    TEST_ASSERT_EQUAL_UINT(0u, sm_timeout);
    LSduR_CanIfTxConfirmation(TX, E_OK);
}

int
main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(test_pni_clear_before_and_after_confirmation);
    RUN_TEST(rejected_services_preserve_state_and_report_the_service);
    RUN_TEST(repeat_timeouts_ready_request_and_immediate_restart);
    RUN_TEST(pn_repeat_cancels_remote_sleep_and_restarts_the_burst);
    RUN_TEST(test_user_ipdu_routes_both_ways_and_keeps_last_bytes);
    RUN_TEST(test_static_pn_relevance_confirmation_and_timeout);
    RUN_TEST(test_user_bytes_trigger_and_sleep_only_deinit);
    RUN_TEST(test_burst_counts_only_admissions_and_reduction_is_normal_only);
    RUN_TEST(test_sleep_edges_and_filtered_wakeup_use_the_current_frame);
    RUN_TEST(test_last_accepted_frame);
    RUN_TEST(test_SWS_CanNm_00248_passive_start_and_timed_sleep_deliver_notices);
    RUN_TEST(test_SWS_CanNm_00005_repeat_message_uses_offset_and_cycle);
    RUN_TEST(test_SWS_CanNm_00124_only_prepare_sleep_restarts_on_rx);
    RUN_TEST(test_SWS_CanNm_00109_sleep_deadline_restarts_on_rx_and_successful_tx);
    RUN_TEST(test_confirmation_stops_shared_timer);
    return UNITY_END();
}
