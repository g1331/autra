/** @file OSEK/VDX Direct NM 2.5.3 runtime unit tests (logical ring, sleep, LimpHome, metadata). */
#include "OsekNm.h"
#include "LSduR_OsekNm.h"
#include "Autra_CanHelpers.h"
#include "Det.h"
#include "SchM_OsekNm.h"
#include "unity.h"
#include <string.h>

enum
{
    NETWORK     = 4u,
    RX_PDU      = 21u,
    TX_PDU      = 22u,
    CONF_PDU    = 23u,
    BASE_CAN_ID = 0x400u
};

#define TEST_OP_ALIVE     0x01u
#define TEST_OP_RING      0x02u
#define TEST_OP_LIMPHOME  0x04u
#define TEST_OP_SLEEP_IND 0x10u
#define TEST_OP_SLEEP_ACK 0x20u

typedef enum
{
    NOTICE_NONE,
    NOTICE_START,
    NOTICE_NETWORK,
    NOTICE_PREPARE,
    NOTICE_SLEEP
} TestNoticeType;

static boolean        area_locked;
static TestNoticeType last_notice;
static uint32         notice_count;
static uint32         tx_count;
static uint8          last_tx[OSEKNM_PDU_MAX_LENGTH];
static Std_ReturnType tx_result;
static boolean        tx_auto_confirm;
static uint32         det_count;
static uint8          det_service;
static uint8          det_error;

void
SchM_Enter_OsekNm_OSEKNM_STATE(void)
{
    TEST_ASSERT_FALSE(area_locked);
    area_locked = TRUE;
}

void
SchM_Exit_OsekNm_OSEKNM_STATE(void)
{
    TEST_ASSERT_TRUE(area_locked);
    area_locked = FALSE;
}

Std_ReturnType
LSduR_OsekNmTransmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr)
{
    TEST_ASSERT_FALSE(area_locked);
    TEST_ASSERT_EQUAL_UINT(TX_PDU, TxPduId);
    TEST_ASSERT_NOT_NULL(PduInfoPtr);
    TEST_ASSERT_NOT_NULL(PduInfoPtr->SduDataPtr);
    TEST_ASSERT_NULL(PduInfoPtr->MetaDataPtr);
    TEST_ASSERT_EQUAL_UINT(OSEKNM_PDU_MAX_LENGTH, PduInfoPtr->SduLength);
    (void)memcpy(last_tx, PduInfoPtr->SduDataPtr, OSEKNM_PDU_MAX_LENGTH);
    ++tx_count;
    if ((tx_result == E_OK) && tx_auto_confirm)
    {
        OsekNm_TxConfirmation(CONF_PDU, E_OK);
    }
    return tx_result;
}

void
Nm_NetworkStartIndication(NetworkHandleType network)
{
    TEST_ASSERT_FALSE(area_locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    last_notice = NOTICE_START;
    ++notice_count;
}

void
Nm_NetworkMode(NetworkHandleType network)
{
    TEST_ASSERT_FALSE(area_locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    last_notice = NOTICE_NETWORK;
    ++notice_count;
}

void
Nm_PrepareBusSleepMode(NetworkHandleType network)
{
    TEST_ASSERT_FALSE(area_locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    last_notice = NOTICE_PREPARE;
    ++notice_count;
}

void
Nm_BusSleepMode(NetworkHandleType network)
{
    TEST_ASSERT_FALSE(area_locked);
    TEST_ASSERT_EQUAL_UINT(NETWORK, network);
    last_notice = NOTICE_SLEEP;
    ++notice_count;
}

Std_ReturnType
Det_ReportError(uint16 module, uint8 instance, uint8 service, uint8 error)
{
    TEST_ASSERT_FALSE(area_locked);
    TEST_ASSERT_EQUAL_UINT16(OSEKNM_MODULE_ID, module);
    TEST_ASSERT_EQUAL_UINT8(0u, instance);
    ++det_count;
    det_service = service;
    det_error   = error;
    return E_OK;
}

static OsekNm_ChannelConfigType
make_channel(uint8 node_id)
{
    OsekNm_ChannelConfigType ch = {
        .network          = NETWORK,
        .transmit         = TX_PDU,
        .confirmation     = CONF_PDU,
        .node_id          = node_id,
        .base_id          = BASE_CAN_ID,
        .id_mask          = 0x700u,
        .max_node_offset  = 0xFFu,
        .extended         = FALSE,
        .t_typ            = 3u,
        .t_max            = 8u,
        .t_error          = 4u,
        .t_wait_bus_sleep = 5u,
        .rx_limit         = 4u,
        .tx_limit         = 8u,
        .user_data_init   = 0xAAu,
    };
    return ch;
}

static void
inject_rx(Can_IdType can_id, uint8 dest, uint8 opcode, const uint8 *user, PduLengthType length)
{
    uint8 data[OSEKNM_PDU_MAX_LENGTH] = {0u};
    uint8 meta[4]                     = {0u};
    (void)memcpy(meta, &can_id, sizeof(can_id));
    if (length >= 1u)
    {
        data[0] = dest;
    }
    if (length >= 2u)
    {
        data[1] = opcode;
    }
    if ((user != NULL_PTR) && (length > 2u))
    {
        const PduLengthType user_len = (length <= 8u) ? (length - 2u) : 6u;
        (void)memcpy(&data[2], user, (size_t)user_len);
    }
    const PduInfoType pdu = {data, meta, length};
    OsekNm_RxIndication(RX_PDU, &pdu);
}

static void
tick(uint32 count)
{
    for (uint32 i = 0u; i < count; ++i)
    {
        OsekNm_MainFunction();
    }
}

void
setUp(void)
{
    area_locked     = FALSE;
    last_notice     = NOTICE_NONE;
    notice_count    = 0u;
    tx_count        = 0u;
    tx_result       = E_OK;
    tx_auto_confirm = FALSE;
    det_count       = 0u;
    det_service     = 0u;
    det_error       = 0u;
    (void)memset(last_tx, 0, sizeof(last_tx));
}

void
tearDown(void)
{
    TEST_ASSERT_FALSE(area_locked);
}

static void
test_init_deinit_det_version_and_config_validation(void)
{
    Nm_StateType        state                      = NM_STATE_NORMAL_OPERATION;
    Nm_ModeType         mode                       = NM_MODE_NETWORK;
    uint8               byte                       = 0x55u;
    uint8               buf[OSEKNM_PDU_MAX_LENGTH] = {0u};
    Std_VersionInfoType ver                        = {0};

    /* Uninitialized DET checks. */
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_HEX8(0x01u, det_error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, OsekNm_NetworkRequest(NETWORK));
    OsekNm_DeInit();
    TEST_ASSERT_EQUAL_UINT(3u, det_count);

    /* GetVersionInfo works before Init and rejects NULL_PTR. */
    OsekNm_GetVersionInfo(NULL_PTR);
    TEST_ASSERT_EQUAL_HEX8(0x12u, det_error);
    OsekNm_GetVersionInfo(&ver);
    TEST_ASSERT_EQUAL_UINT16(OSEKNM_MODULE_ID, ver.moduleID);
    TEST_ASSERT_EQUAL_UINT8(OSEKNM_SW_MAJOR_VERSION, ver.sw_major_version);

    /* Invalid configurations rejected (NULL, t_typ >= t_max, misaligned base/mask, non-contiguous mask). */
    OsekNm_Init(NULL_PTR);
    TEST_ASSERT_EQUAL_HEX8(0x05u, det_error);

    OsekNm_ChannelConfigType bad = make_channel(1u);
    OsekNm_RxPduType         rx  = {RX_PDU, NETWORK};
    OsekNm_ConfigType        cfg = {&bad, 1u, &rx, 1u, FALSE};

    bad.base_id = 0x401u; /* Misaligned base_id with id_mask = 0x700. */
    OsekNm_Init(&cfg);
    TEST_ASSERT_EQUAL_HEX8(0x05u, det_error);

    bad         = make_channel(1u);
    bad.id_mask = 0x705u; /* Non-contiguous wildcard. */
    OsekNm_Init(&cfg);
    TEST_ASSERT_EQUAL_HEX8(0x05u, det_error);

    bad       = make_channel(1u);
    bad.t_max = bad.t_typ; /* Must satisfy t_typ < t_max. */
    OsekNm_Init(&cfg);
    TEST_ASSERT_EQUAL_HEX8(0x05u, det_error);

    /* Valid initialization. */
    OsekNm_ChannelConfigType good = make_channel(0x12u);
    cfg.channels                  = &good;
    det_count                     = 0u;
    OsekNm_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT(0u, det_count);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_BUS_SLEEP, state);
    TEST_ASSERT_EQUAL_UINT(NM_MODE_BUS_SLEEP, mode);

    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetLocalNodeIdentifier(NETWORK, &byte));
    TEST_ASSERT_EQUAL_HEX8(0x12u, byte);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, OsekNm_GetNodeIdentifier(NETWORK, &byte));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, OsekNm_GetPduData(NETWORK, buf));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, OsekNm_GetUserData(NETWORK, buf));

    const uint8 user[6] = {1u, 2u, 3u, 4u, 5u, 6u};
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_SetUserData(NETWORK, user));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, OsekNm_SetUserData(NETWORK, NULL_PTR));
    TEST_ASSERT_EQUAL_HEX8(0x12u, det_error);

    /* DeInit fails when not in Bus-Sleep, succeeds once back in Bus-Sleep. */
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRequest(NETWORK));
    det_count = 0u;
    OsekNm_DeInit();
    TEST_ASSERT_EQUAL_UINT(1u, det_count);
    TEST_ASSERT_EQUAL_HEX8(0x13u, det_error);

    OsekNm_Init(&cfg);
    det_count = 0u;
    OsekNm_DeInit();
    TEST_ASSERT_EQUAL_UINT(0u, det_count);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, OsekNm_GetState(NETWORK, &state, &mode));
}

static void
test_ring_wraparound_skipped_d_eq_s_and_rx_guards(void)
{
    const OsekNm_ChannelConfigType ch  = make_channel(250u);
    const OsekNm_RxPduType         rx  = {RX_PDU, NETWORK};
    const OsekNm_ConfigType        cfg = {&ch, 1u, &rx, 1u, FALSE};
    OsekNm_Init(&cfg);

    const uint8 user_tx[6] = {0x11u, 0x22u, 0x33u, 0x44u, 0x55u, 0x66u};
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_SetUserData(NETWORK, user_tx));
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRequest(NETWORK));
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(250u, last_tx[0]);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_ALIVE, last_tx[1]);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(user_tx, &last_tx[2], 6u);
    OsekNm_TxConfirmation(CONF_PDU, E_OK);

    /* Wrap-around successor ordering: R=250 receives S=5 then S=252 -> successor must become 252. */
    inject_rx(BASE_CAN_ID + 5u, 5u, TEST_OP_ALIVE, NULL_PTR, 2u);
    inject_rx(BASE_CAN_ID + 252u, 252u, TEST_OP_ALIVE, NULL_PTR, 2u);
    tick(3u); /* T_Typ fires -> Ring addressed to logical successor 252. */
    TEST_ASSERT_EQUAL_UINT(2u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(252u, last_tx[0]);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_RING, last_tx[1]);
    OsekNm_TxConfirmation(CONF_PDU, E_OK);

    /* Self-echo (S == R == 250) must be dropped without modifying last_source_id. */
    uint8 src = 0u;
    inject_rx(BASE_CAN_ID + 250u, 250u, TEST_OP_ALIVE, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetNodeIdentifier(NETWORK, &src));
    TEST_ASSERT_EQUAL_UINT8(252u, src);

    /* Skipped node: S=245 -> D=5 skips R=250 -> immediately transmits Alive(dest=250). */
    tx_count = 0u;
    inject_rx(BASE_CAN_ID + 245u, 5u, TEST_OP_RING, NULL_PTR, 4u);
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(250u, last_tx[0]);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_ALIVE, last_tx[1]);
    OsekNm_TxConfirmation(CONF_PDU, E_OK);

    /* Non-skipped: S=252 -> D=5 does NOT skip R=250. */
    tx_count = 0u;
    inject_rx(BASE_CAN_ID + 252u, 5u, TEST_OP_RING, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(0u, tx_count);

    /* Explicit D == S: peer S=10 thinks it is alone -> R=250 is skipped and sends Alive(dest=250). */
    inject_rx(BASE_CAN_ID + 10u, 10u, TEST_OP_RING, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(250u, last_tx[0]);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_ALIVE, last_tx[1]);

    /* Short DLC < 2, DLC > 8, FD flag, out-of-range ID, and NULL MetaDataPtr guards. */
    const uint8 short_user[2] = {0xDEu, 0xADu};
    inject_rx(BASE_CAN_ID + 7u, 250u, TEST_OP_ALIVE, short_user, 4u);
    uint8 pdu_out[OSEKNM_PDU_MAX_LENGTH]   = {0u};
    uint8 usr_out[OSEKNM_USER_DATA_LENGTH] = {0u};
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetPduData(NETWORK, pdu_out));
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetUserData(NETWORK, usr_out));
    TEST_ASSERT_EQUAL_HEX8(0xDEu, usr_out[0]);
    TEST_ASSERT_EQUAL_HEX8(0xADu, usr_out[1]);
    TEST_ASSERT_EQUAL_HEX8(0xAAu, usr_out[2]); /* Padded with user_data_init. */
    TEST_ASSERT_EQUAL_HEX8(0xAAu, usr_out[5]);

    /* DLC 1 dropped; CAN FD frame dropped; out-of-range ID dropped; last source stays 7. */
    inject_rx(BASE_CAN_ID + 9u, 250u, TEST_OP_ALIVE, NULL_PTR, 1u);
    inject_rx((BASE_CAN_ID + 9u) | AUTRA_CAN_ID_FD_FLAG, 250u, TEST_OP_ALIVE, NULL_PTR, 8u);
    inject_rx(0x500u + 9u, 250u, TEST_OP_ALIVE, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetNodeIdentifier(NETWORK, &src));
    TEST_ASSERT_EQUAL_UINT8(7u, src);

    uint8             raw[2]  = {250u, TEST_OP_ALIVE};
    const PduInfoType no_meta = {raw, NULL_PTR, 2u};
    det_count                 = 0u;
    OsekNm_RxIndication(RX_PDU, &no_meta);
    TEST_ASSERT_EQUAL_UINT(1u, det_count);
    TEST_ASSERT_EQUAL_HEX8(0x12u, det_error);
}

static void
test_t_max_ring_stall_triggers_reset(void)
{
    const OsekNm_ChannelConfigType ch  = make_channel(1u);
    const OsekNm_RxPduType         rx  = {RX_PDU, NETWORK};
    const OsekNm_ConfigType        cfg = {&ch, 1u, &rx, 1u, FALSE};
    OsekNm_Init(&cfg);

    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRequest(NETWORK));
    OsekNm_TxConfirmation(CONF_PDU, E_OK);
    inject_rx(BASE_CAN_ID + 2u, 2u, TEST_OP_ALIVE, NULL_PTR, 8u);
    tick(3u); /* Sends Ring to 2, arms T_Max = 8. */
    TEST_ASSERT_EQUAL_HEX8(2u, last_tx[0]);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_RING, last_tx[1]);
    OsekNm_TxConfirmation(CONF_PDU, E_OK);

    tx_count = 0u;
    tick(7u);
    TEST_ASSERT_EQUAL_UINT(0u, tx_count);
    tick(1u); /* T_Max expires -> NMReset -> Alive(dest=1), L reset to 1. */
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(1u, last_tx[0]);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_ALIVE, last_tx[1]);
}

static void
test_single_node_l_eq_r_sleep_without_deadlock(void)
{
    const OsekNm_ChannelConfigType ch  = make_channel(1u);
    const OsekNm_RxPduType         rx  = {RX_PDU, NETWORK};
    const OsekNm_ConfigType        cfg = {&ch, 1u, &rx, 1u, FALSE};
    Nm_StateType                   state;
    Nm_ModeType                    mode;

    OsekNm_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRequest(NETWORK));
    OsekNm_TxConfirmation(CONF_PDU, E_OK);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRelease(NETWORK));

    /* T_Typ expires -> NMNormalPrepSleep, sends Ring(dest=1, RING|SLEEP_IND), keeps T_Typ armed. */
    tx_count = 0u;
    tick(3u);
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(1u, last_tx[0]);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_RING | TEST_OP_SLEEP_IND, last_tx[1]);
    OsekNm_TxConfirmation(CONF_PDU, E_OK);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_READY_SLEEP, state);

    /* Next T_Typ expires -> sends Ring(dest=1, RING|SLEEP_IND|SLEEP_ACK); stays READY_SLEEP until confirmed! */
    tick(3u);
    TEST_ASSERT_EQUAL_UINT(2u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_RING | TEST_OP_SLEEP_IND | TEST_OP_SLEEP_ACK, last_tx[1]);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_READY_SLEEP, state);

    /* Confirmation enters NMTwbsNormal and notifies Nm_PrepareBusSleepMode. */
    last_notice = NOTICE_NONE;
    OsekNm_TxConfirmation(CONF_PDU, E_OK);
    TEST_ASSERT_EQUAL_UINT(NOTICE_PREPARE, last_notice);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_PREPARE_BUS_SLEEP, state);
    TEST_ASSERT_EQUAL_UINT(NM_MODE_PREPARE_BUS_SLEEP, mode);

    /* T_WaitBusSleep (5 ticks) -> NMBusSleep. */
    tick(4u);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_PREPARE_BUS_SLEEP, state);
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(NOTICE_SLEEP, last_notice);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_BUS_SLEEP, state);
    TEST_ASSERT_EQUAL_UINT(NM_MODE_BUS_SLEEP, mode);
}

static void
test_multi_node_sleep_partial_refusal_rejected_ack_and_twbs_wake(void)
{
    const OsekNm_ChannelConfigType ch  = make_channel(1u);
    const OsekNm_RxPduType         rx  = {RX_PDU, NETWORK};
    const OsekNm_ConfigType        cfg = {&ch, 1u, &rx, 1u, FALSE};
    Nm_StateType                   state;
    Nm_ModeType                    mode;

    OsekNm_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRequest(NETWORK));
    OsekNm_TxConfirmation(CONF_PDU, E_OK);
    inject_rx(BASE_CAN_ID + 2u, 2u, TEST_OP_ALIVE, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRelease(NETWORK));

    /* Peer sends Ring(Sleep.Ind) before local participated: must NOT emit Sleep.Ack prematurely. */
    tx_count = 0u;
    inject_rx(BASE_CAN_ID + 2u, 1u, TEST_OP_RING | TEST_OP_SLEEP_IND, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(0u, tx_count);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_NORMAL_OPERATION, state);

    /* Local T_Typ sends Ring(dest=2, RING|SLEEP_IND) -> NMNormalPrepSleep. */
    tick(3u);
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(2u, last_tx[0]);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_RING | TEST_OP_SLEEP_IND, last_tx[1]);
    OsekNm_TxConfirmation(CONF_PDU, E_OK);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_READY_SLEEP, state);

    /* Awake peer refuses sleep with Ring(Sleep.Ind == 0) -> returns to NMNormal. */
    inject_rx(BASE_CAN_ID + 2u, 1u, TEST_OP_RING, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_NORMAL_OPERATION, state);

    /* Next round: local sends Ring(Sleep.Ind), peer agrees with Ring(Sleep.Ind), but ACK Tx is rejected! */
    tick(3u);
    OsekNm_TxConfirmation(CONF_PDU, E_OK);
    tx_result   = E_NOT_OK;
    last_notice = NOTICE_NONE;
    inject_rx(BASE_CAN_ID + 2u, 1u, TEST_OP_RING | TEST_OP_SLEEP_IND, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_RING | TEST_OP_SLEEP_IND | TEST_OP_SLEEP_ACK, last_tx[1]);
    TEST_ASSERT_EQUAL_UINT(NOTICE_NONE, last_notice);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_READY_SLEEP, state);

    /* Watchdog T_Max recovers from rejected ACK -> NMReset -> NMNormal (re-announces Alive). */
    tx_result = E_OK;
    tx_count  = 0u;
    tick(8u);
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_ALIVE, last_tx[1]);
    OsekNm_TxConfirmation(CONF_PDU, E_OK);

    /* Complete sleep round with accepted ACK -> NMTwbsNormal, then wake mid-T_WaitBusSleep. */
    inject_rx(BASE_CAN_ID + 2u, 2u, TEST_OP_ALIVE, NULL_PTR, 8u);
    tick(3u);
    OsekNm_TxConfirmation(CONF_PDU, E_OK);
    tx_auto_confirm = TRUE;
    inject_rx(BASE_CAN_ID + 2u, 1u, TEST_OP_RING | TEST_OP_SLEEP_IND, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(NOTICE_PREPARE, last_notice);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_PREPARE_BUS_SLEEP, state);

    tick(2u);
    last_notice = NOTICE_NONE;
    inject_rx(BASE_CAN_ID + 2u, 2u, TEST_OP_ALIVE, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(NOTICE_NETWORK, last_notice);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_NORMAL_OPERATION, state);
}

static void
test_counter_255_boundary_and_suppressed_tx(void)
{
    OsekNm_ChannelConfigType ch = make_channel(1u);
    ch.t_typ                    = 1u;
    ch.t_max                    = 2u;
    ch.t_error                  = 3u;
    ch.rx_limit                 = 255u;
    ch.tx_limit                 = 255u;
    const OsekNm_RxPduType rx   = {RX_PDU, NETWORK};
    OsekNm_ConfigType      cfg  = {&ch, 1u, &rx, 1u, FALSE};

    OsekNm_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRequest(NETWORK));
    OsekNm_TxConfirmation(CONF_PDU, E_OK);

    /* 254 additional T_Max resets bring rx_cnt to 255 (== rx_limit): still NMNormal (sends Alive). */
    for (uint16 n = 1u; n < 255u; ++n)
    {
        tick(1u); /* T_Typ -> Ring */
        OsekNm_TxConfirmation(CONF_PDU, E_OK);
        tick(2u); /* T_Max -> NMReset (rx_cnt == n + 1) */
        TEST_ASSERT_EQUAL_HEX8(TEST_OP_ALIVE, last_tx[1]);
        OsekNm_TxConfirmation(CONF_PDU, E_OK);
    }

    /* Next T_Max reset brings rx_cnt to 256 (> 255): enters NMLimpHome (no Alive, T_Error sends LimpHome). */
    tick(1u);
    OsekNm_TxConfirmation(CONF_PDU, E_OK);
    tx_count = 0u;
    tick(2u);
    TEST_ASSERT_EQUAL_UINT(0u, tx_count);
    tick(3u); /* T_Error fires -> LimpHome frame! */
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_LIMPHOME, last_tx[1]);

    /* DisableCommunication suppresses Tx and must NOT increment tx_cnt into LimpHome. */
    ch.rx_limit = 255u;
    ch.tx_limit = 2u;
    OsekNm_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRequest(NETWORK));
    OsekNm_TxConfirmation(CONF_PDU, E_OK);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_DisableCommunication(NETWORK));
    tx_count = 0u;
    for (uint8 i = 0u; i < 6u; ++i)
    {
        inject_rx(BASE_CAN_ID + 2u, 1u, TEST_OP_RING, NULL_PTR, 8u);
        tick(1u); /* T_Typ expires while disabled -> suppressed! */
    }
    TEST_ASSERT_EQUAL_UINT(0u, tx_count);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_EnableCommunication(NETWORK));
    inject_rx(BASE_CAN_ID + 2u, 1u, TEST_OP_RING, NULL_PTR, 8u);
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_RING, last_tx[1]);

    /* Passive ECU config never transmits and never increments tx_cnt. */
    cfg.passive = TRUE;
    OsekNm_Init(&cfg);
    tx_count = 0u;
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_PassiveStartUp(NETWORK));
    tick(1u);
    TEST_ASSERT_EQUAL_UINT(0u, tx_count);
}

static void
test_limphome_busoff_release_sleep_wake_and_recovery_orders(void)
{
    const OsekNm_ChannelConfigType ch  = make_channel(1u);
    const OsekNm_RxPduType         rx  = {RX_PDU, NETWORK};
    const OsekNm_ConfigType        cfg = {&ch, 1u, &rx, 1u, FALSE};
    Nm_StateType                   state;
    Nm_ModeType                    mode;

    /* 1. Bus-Off invalidates stale pre-Bus-Off TxConfirmation. */
    OsekNm_Init(&cfg);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRequest(NETWORK));
    /* Do NOT confirm initial Alive yet -> pending_tx == ALIVE. */
    OsekNm_BusOff(NETWORK);
    OsekNm_TxConfirmation(CONF_PDU, E_OK); /* Stale pre-Bus-Off confirmation! */
    inject_rx(BASE_CAN_ID + 2u, 2u, TEST_OP_ALIVE, NULL_PTR, 8u);
    /* Must still be in LimpHome (T_Error emits LimpHome, not Ring). */
    tx_count = 0u;
    tick(4u);
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_LIMPHOME, last_tx[1]);

    /* 2. Recovery Order A (Rx-first, then LimpHome TxConfirmation) -> NMReset -> Alive. */
    tx_count = 0u;
    OsekNm_TxConfirmation(CONF_PDU, E_OK);
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_ALIVE, last_tx[1]);
    OsekNm_TxConfirmation(CONF_PDU, E_OK);

    /* 3. Recovery Order B (Tx-first, then Rx) with bus_sleep_req == TRUE (NMLimpHomePrepSleep). */
    OsekNm_BusOff(NETWORK);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRelease(NETWORK));
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_READY_SLEEP, state);
    tick(4u); /* T_Error emits LimpHome | Sleep.Ind. */
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_LIMPHOME | TEST_OP_SLEEP_IND, last_tx[1]);
    OsekNm_TxConfirmation(CONF_PDU, E_OK);
    tx_count = 0u;
    inject_rx(BASE_CAN_ID + 2u, 1u, TEST_OP_RING | TEST_OP_SLEEP_IND, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_ALIVE, last_tx[1]);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_NORMAL_OPERATION, state);

    /* 4. LimpHome release under held BOR (no peer, Tx fails) -> T_Error -> T_Max -> NMTwbsLimpHome -> NMBusSleep. */
    OsekNm_BusOff(NETWORK);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRelease(NETWORK));
    tx_result   = E_NOT_OK;
    last_notice = NOTICE_NONE;
    tick(4u); /* T_Error tries LimpHome|Sleep.Ind (fails), arms T_Max = 8. */
    TEST_ASSERT_EQUAL_UINT(NOTICE_NONE, last_notice);
    tick(8u); /* T_Max expires -> NMTwbsLimpHome -> Nm_PrepareBusSleepMode. */
    TEST_ASSERT_EQUAL_UINT(NOTICE_PREPARE, last_notice);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_PREPARE_BUS_SLEEP, state);

    /* 5. Wake from NMTwbsLimpHome returns to NMLimpHome (NOT NMNormal!). */
    tx_result   = E_OK;
    last_notice = NOTICE_NONE;
    tx_count    = 0u;
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRequest(NETWORK));
    TEST_ASSERT_EQUAL_UINT(NOTICE_NETWORK, last_notice);
    TEST_ASSERT_EQUAL_UINT(0u, tx_count); /* No immediate Alive; waits T_Error for LimpHome. */
    tick(4u);
    TEST_ASSERT_EQUAL_UINT(1u, tx_count);
    TEST_ASSERT_EQUAL_HEX8(TEST_OP_LIMPHOME, last_tx[1]);

    /* 6. Finish NMTwbsLimpHome -> NMBusSleep via peer Sleep.Ack in NMLimpHomePrepSleep. */
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_NetworkRelease(NETWORK));
    last_notice = NOTICE_NONE;
    inject_rx(BASE_CAN_ID + 2u, 1u, TEST_OP_RING | TEST_OP_SLEEP_IND | TEST_OP_SLEEP_ACK, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(NOTICE_PREPARE, last_notice);
    tick(5u);
    TEST_ASSERT_EQUAL_UINT(NOTICE_SLEEP, last_notice);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_BUS_SLEEP, state);
}

static void
test_bus_sleep_rx_notifies_start_without_state_change_and_rx_disable(void)
{
    const OsekNm_ChannelConfigType ch  = make_channel(1u);
    const OsekNm_RxPduType         rx  = {RX_PDU, NETWORK};
    const OsekNm_ConfigType        cfg = {&ch, 1u, &rx, 1u, FALSE};
    Nm_StateType                   state;
    Nm_ModeType                    mode;
    uint8                          src = 0u;

    OsekNm_Init(&cfg);
    OsekNm_SetRxDisabled(NETWORK, TRUE);
    TEST_ASSERT_TRUE(OsekNm_HasChannel(NETWORK));
    TEST_ASSERT_FALSE(OsekNm_HasChannel(0x99u));
    TEST_ASSERT_EQUAL_UINT(0u, det_count);
    inject_rx(BASE_CAN_ID + 3u, 3u, TEST_OP_ALIVE, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(0u, notice_count);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, OsekNm_GetNodeIdentifier(NETWORK, &src));

    OsekNm_SetRxDisabled(NETWORK, FALSE);
    inject_rx(BASE_CAN_ID + 3u, 3u, TEST_OP_ALIVE, NULL_PTR, 8u);
    TEST_ASSERT_EQUAL_UINT(1u, notice_count);
    TEST_ASSERT_EQUAL_UINT(NOTICE_START, last_notice);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_BUS_SLEEP, state);
    TEST_ASSERT_EQUAL_UINT(NM_MODE_BUS_SLEEP, mode);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetNodeIdentifier(NETWORK, &src));
    TEST_ASSERT_EQUAL_UINT8(3u, src);

    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_PassiveStartUp(NETWORK));
    TEST_ASSERT_EQUAL_UINT(NOTICE_NETWORK, last_notice);
    TEST_ASSERT_EQUAL_UINT(E_OK, OsekNm_GetState(NETWORK, &state, &mode));
    TEST_ASSERT_EQUAL_UINT(NM_STATE_NORMAL_OPERATION, state);
}

int
main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(test_init_deinit_det_version_and_config_validation);
    RUN_TEST(test_ring_wraparound_skipped_d_eq_s_and_rx_guards);
    RUN_TEST(test_t_max_ring_stall_triggers_reset);
    RUN_TEST(test_single_node_l_eq_r_sleep_without_deadlock);
    RUN_TEST(test_multi_node_sleep_partial_refusal_rejected_ack_and_twbs_wake);
    RUN_TEST(test_counter_255_boundary_and_suppressed_tx);
    RUN_TEST(test_limphome_busoff_release_sleep_wake_and_recovery_orders);
    RUN_TEST(test_bus_sleep_rx_notifies_start_without_state_change_and_rx_disable);
    return UNITY_END();
}
