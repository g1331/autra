/** @file CanIf software-buffer and raw receive filtering behavior. */
#include "CanIf.h"
#include "Can.h"
#include "Autra_CanHelpers.h"
#include "CanNm.h"
#include "Det.h"
#include "LSduR_CanIf.h"
#include "SchM_CanIf.h"
#include "unity.h"

enum
{
    HRH        = 0u,
    HTH        = 1u,
    SECOND_HTH = 2u,
    RANGE      = 0u,
    MASK       = 1u,
    EXACT      = 2u
};

static struct
{
    boolean area;
    boolean busy;
    boolean confirm_during_write;
    void (*before_write)(void);
    Can_HwHandleType transmit_handle;
    Can_IdType       transmitted;
    uint8            byte;
    uint8            writes;
    uint8            confirmed;
    uint8            received;
    PduIdType        route;
    Can_IdType       received_id;
    PduLengthType    length;
} seen;

void
SchM_Enter_CanIf_CANIF_STATE(void)
{
    TEST_ASSERT_FALSE(seen.area);
    seen.area = TRUE;
}

void
SchM_Exit_CanIf_CANIF_STATE(void)
{
    TEST_ASSERT_TRUE(seen.area);
    seen.area = FALSE;
}

Std_ReturnType
Can_Write(Can_HwHandleType handle, const Can_PduType *info)
{
    TEST_ASSERT_FALSE(seen.area);
    TEST_ASSERT_TRUE((handle == HTH) || (handle == SECOND_HTH));
    if (seen.busy)
    {
        return CAN_BUSY;
    }
    if (seen.before_write != NULL_PTR)
    {
        void (*const interleave)(void) = seen.before_write;
        seen.before_write              = NULL_PTR;
        interleave();
    }
    seen.busy            = TRUE;
    seen.transmit_handle = handle;
    seen.transmitted     = info->id;
    seen.byte            = info->sdu[0];
    ++seen.writes;
    if (seen.confirm_during_write)
    {
        seen.confirm_during_write = FALSE;
        seen.busy                 = FALSE;
        CanIf_TxConfirmation(info->swPduHandle);
    }
    return E_OK;
}

Std_ReturnType
Can_SetBaudrate(uint8 id, uint16 rate)
{
    return ((id == 0u) && (rate == 1u)) ? E_OK : E_NOT_OK;
}

Std_ReturnType
Can_SetControllerMode(uint8 id, Can_ControllerStateType mode)
{
    TEST_ASSERT_EQUAL_UINT(0u, id);
    (void)mode;
    return E_OK;
}

Std_ReturnType
Can_GetControllerMode(uint8 id, Can_ControllerStateType *mode)
{
    TEST_ASSERT_EQUAL_UINT(0u, id);
    *mode = CAN_CS_STARTED;
    return E_OK;
}

Std_ReturnType
Can_GetControllerErrorState(uint8 id, Can_ErrorStateType *state)
{
    (void)id;
    (void)state;
    return E_NOT_OK;
}

Std_ReturnType
Can_GetControllerRxErrorCounter(uint8 id, uint8 *counter)
{
    (void)id;
    (void)counter;
    return E_NOT_OK;
}

Std_ReturnType
Can_GetControllerTxErrorCounter(uint8 id, uint8 *counter)
{
    (void)id;
    (void)counter;
    return E_NOT_OK;
}

Std_ReturnType
LSduR_CanIfTriggerTransmit(PduIdType id, PduInfoType *info)
{
    TEST_ASSERT_FALSE(seen.area);
    TEST_ASSERT_EQUAL_UINT(2u, id);
    info->SduDataPtr[0] = 0x3au;
    info->SduLength     = 1u;
    return E_OK;
}

void
LSduR_CanIfTxConfirmation(PduIdType id, Std_ReturnType result)
{
    TEST_ASSERT_FALSE(seen.area);
    TEST_ASSERT_TRUE(id < 4u);
    TEST_ASSERT_EQUAL_UINT(E_OK, result);
    ++seen.confirmed;
}

void
LSduR_CanIfRxIndication(PduIdType id, const PduInfoType *info)
{
    TEST_ASSERT_FALSE(seen.area);
    ++seen.received;
    seen.route  = id;
    seen.length = info->SduLength;
    seen.byte   = info->SduDataPtr[0];
    if (id == EXACT)
    {
        TEST_ASSERT_NULL(info->MetaDataPtr);
    }
    else
    {
        TEST_ASSERT_NOT_NULL(info->MetaDataPtr);
        seen.received_id = (uint32)info->MetaDataPtr[0] | ((uint32)info->MetaDataPtr[1] << 8u) |
            ((uint32)info->MetaDataPtr[2] << 16u) | ((uint32)info->MetaDataPtr[3] << 24u);
    }
}

Std_ReturnType
Det_ReportRuntimeError(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    (void)module;
    (void)instance;
    (void)api;
    (void)error;
    TEST_FAIL_MESSAGE("Unexpected runtime error");
    return E_OK;
}

static void
mode(uint8 id, Can_ControllerStateType state)
{
    TEST_ASSERT_EQUAL_UINT(0u, id);
    (void)state;
}

static void
busoff(uint8 id)
{
    TEST_ASSERT_EQUAL_UINT(0u, id);
}

static const CanIf_RxPduConfigType rx[] = {
    {0x100u,                                   RANGE, 0u, FALSE, 0u, HRH, 0u, 0u, CANIF_UL_LSDUR},
    {AUTRA_CAN_ID_EXTENDED_FLAG | 0x18DB3300u, MASK,  0u, FALSE, 0u, HRH, 0u, 0u, CANIF_UL_LSDUR},
    {0x102u,                                   EXACT, 0u, FALSE, 0u, HRH, 0u, 0u, CANIF_UL_LSDUR}
};
static const CanIf_RxFilterType filters[] = {
    {RANGE, CANIF_RX_RANGE, 0x10Fu     },
    {MASK,  CANIF_RX_MASK,  0x1FFFFF00u}
};
static const CanIf_TxPduConfigType tx[] = {
    {0x180u, 0u, 8u, 0u, HTH, 0u, 0u},
    {0x200u, 1u, 8u, 0u, HTH, 0u, 0u},
    {0x100u, 2u, 8u, 0u, HTH, 0u, 0u},
    {0x110u, 3u, 8u, 0u, HTH, 0u, 0u}
};
static const CanIf_TxBufferRouteType buffers[] = {
    {1u, 0u, 2u},
    {2u, 0u, 2u},
    {3u, 0u, 2u}
};
static const CanIf_ControllerConfigType controllers[] = {
    {0u, 0u}
};
static const CanIf_ConfigType config = {
    .receive            = rx,
    .receive_count      = 3u,
    .transmit           = tx,
    .transmit_count     = 4u,
    .controller_mode    = mode,
    .bus_off            = busoff,
    .controllers        = controllers,
    .controller_count   = 1u,
    .buffer_routes      = buffers,
    .buffer_route_count = 3u,
    .filters            = filters,
    .filter_count       = 2u,
    .transceivers       = NULL_PTR,
    .transceiver_count  = 0u,
};

static void
start(const CanIf_ConfigType *selected)
{
    seen.area                 = FALSE;
    seen.busy                 = FALSE;
    seen.confirm_during_write = FALSE;
    seen.before_write         = NULL_PTR;
    seen.writes               = 0u;
    seen.confirmed            = 0u;
    seen.received             = 0u;
    CanIf_Init(selected);
    CanIf_ControllerModeIndication(0u, CAN_CS_STARTED);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanIf_SetPduMode(0u, CANIF_ONLINE));
}

void
setUp(void)
{
    start(&config);
}

void
tearDown(void)
{
    CanIf_DeInit();
}

static Std_ReturnType
send(PduIdType id, uint8 byte)
{
    uint8             payload[] = {byte};
    const PduInfoType info      = {.SduDataPtr = payload, .SduLength = sizeof(payload)};
    return CanIf_Transmit(id, &info);
}

static void
confirm(PduIdType id)
{
    seen.busy = FALSE;
    CanIf_TxConfirmation(id);
}

/* Verifies: ECUC_CanIf_00618, 00834
 * Verifies: SWS_CANIF_00063, 00381, 00835, 00836, 00068, 00837, 00386, 00668, 00070, 00183, 00387
 */
static void
buffers_busy_pdus_and_drains_in_can_priority_order(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, send(0u, 0xA0u));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, send(0u, 0xA1u)); /* Unbuffered route. */
    TEST_ASSERT_EQUAL_UINT(E_OK, send(1u, 0xB0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, send(2u, 0xC0u));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, send(3u, 0xD0u)); /* Full; no slot overwritten. */
    TEST_ASSERT_EQUAL_UINT(E_OK, send(2u, 0xC1u));
    TEST_ASSERT_EQUAL_UINT(1u, seen.writes);
    confirm(0u);
    TEST_ASSERT_EQUAL_HEX32(0x100u, seen.transmitted);
    TEST_ASSERT_EQUAL_HEX8(0xC1u, seen.byte);
    confirm(2u);
    TEST_ASSERT_EQUAL_HEX32(0x200u, seen.transmitted);
    TEST_ASSERT_EQUAL_HEX8(0xB0u, seen.byte);
    confirm(1u);
    TEST_ASSERT_EQUAL_UINT(3u, seen.writes);
    TEST_ASSERT_EQUAL_UINT(3u, seen.confirmed);
}

static void
shared_driver_slot_drains_both_hths_in_can_priority_order(void)
{
    static const CanIf_TxPduConfigType routes[] = {
        {0x180u, 0u, 8u, 0u, HTH,        0u, 0u},
        {0x200u, 1u, 8u, 0u, HTH,        0u, 0u},
        {0x100u, 2u, 8u, 0u, SECOND_HTH, 0u, 0u}
    };
    static const CanIf_TxBufferRouteType slices[] = {
        {1u, 0u, 1u},
        {2u, 1u, 1u}
    };
    static const CanIf_ConfigType selected = {
        .receive            = rx,
        .receive_count      = 3u,
        .transmit           = routes,
        .transmit_count     = 3u,
        .controller_mode    = mode,
        .bus_off            = busoff,
        .controllers        = controllers,
        .controller_count   = 1u,
        .buffer_routes      = slices,
        .buffer_route_count = 2u,
        .filters            = filters,
        .filter_count       = 2u,
        .transceivers       = NULL_PTR,
        .transceiver_count  = 0u,
    };
    start(&selected);
    TEST_ASSERT_EQUAL_UINT(E_OK, send(0u, 0xA0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, send(1u, 0xB0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, send(2u, 0xC0u));
    TEST_ASSERT_EQUAL_UINT(1u, seen.writes);
    confirm(0u);
    TEST_ASSERT_EQUAL_UINT(SECOND_HTH, seen.transmit_handle);
    TEST_ASSERT_EQUAL_HEX32(0x100u, seen.transmitted);
    confirm(2u);
    TEST_ASSERT_EQUAL_UINT(HTH, seen.transmit_handle);
    TEST_ASSERT_EQUAL_HEX32(0x200u, seen.transmitted);
    confirm(1u);
    TEST_ASSERT_EQUAL_UINT(3u, seen.writes);
    TEST_ASSERT_EQUAL_UINT(3u, seen.confirmed);
}

static void
refresh_online_mode(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, CanIf_SetPduMode(0u, CANIF_ONLINE));
}

static void
accepted_direct_write_supersedes_older_pending_payload(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, send(0u, 0xA0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, send(1u, 0xB0u));
    seen.busy         = FALSE; /* Driver has released the slot, with confirmation still to deliver. */
    seen.before_write = &refresh_online_mode;
    TEST_ASSERT_EQUAL_UINT(E_OK, send(1u, 0xB1u));
    TEST_ASSERT_EQUAL_HEX8(0xB1u, seen.byte);
    CanIf_TxConfirmation(0u);
    confirm(1u);
    TEST_ASSERT_EQUAL_UINT(2u, seen.writes);
    TEST_ASSERT_EQUAL_UINT(2u, seen.confirmed);
}

static void
early_direct_confirmation_cannot_drain_older_payload(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, send(0u, 0xA0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, send(1u, 0xB0u));
    seen.busy                 = FALSE;
    seen.confirm_during_write = TRUE;
    TEST_ASSERT_EQUAL_UINT(E_OK, send(1u, 0xB1u));
    CanIf_TxConfirmation(0u);
    TEST_ASSERT_EQUAL_UINT(2u, seen.writes);
    TEST_ASSERT_EQUAL_HEX8(0xB1u, seen.byte);
    TEST_ASSERT_EQUAL_UINT(2u, seen.confirmed);
}

static void
request_newer_payload(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, send(1u, 0xB1u));
}

static void
newer_payload_waits_behind_an_in_progress_buffered_write(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, send(0u, 0xA0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, send(1u, 0xB0u));
    seen.before_write = &request_newer_payload;
    confirm(0u);
    TEST_ASSERT_EQUAL_UINT(2u, seen.writes);
    TEST_ASSERT_EQUAL_HEX8(0xB0u, seen.byte);
    confirm(1u);
    TEST_ASSERT_EQUAL_UINT(3u, seen.writes);
    TEST_ASSERT_EQUAL_HEX8(0xB1u, seen.byte);
    confirm(1u);
    TEST_ASSERT_EQUAL_UINT(3u, seen.confirmed);
}

/* Verifies: SWS_CANIF_00485 */
static void
leaving_online_clears_pending_buffers(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, send(0u, 0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, send(1u, 1u));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanIf_SetPduMode(0u, CANIF_TX_OFFLINE));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanIf_SetPduMode(0u, CANIF_ONLINE));
    confirm(0u);
    TEST_ASSERT_EQUAL_UINT(1u, seen.writes);
}

static void
receive(Can_IdType id)
{
    uint8             payload[] = {0x5Eu, 0x15u, 0x44u};
    const Can_HwType  mailbox   = {.CanId = id, .Hoh = HRH, .ControllerId = 0u};
    const PduInfoType info      = {.SduDataPtr = payload, .SduLength = sizeof(payload)};
    CanIf_RxIndication(&mailbox, &info);
}

/* Verifies: SWS_CANIF_00847, 00848 */
static void
exact_routes_win_and_range_mask_publish_real_identifier(void)
{
    receive(0x102u);
    TEST_ASSERT_EQUAL_UINT(EXACT, seen.route);
    receive(0x10Fu);
    TEST_ASSERT_EQUAL_UINT(RANGE, seen.route);
    TEST_ASSERT_EQUAL_HEX32(0x10Fu, seen.received_id);
    receive(0x110u);
    const Can_IdType extended = AUTRA_CAN_ID_EXTENDED_FLAG | 0x18DB339Au;
    receive(extended);
    TEST_ASSERT_EQUAL_UINT(MASK, seen.route);
    TEST_ASSERT_EQUAL_HEX32(extended, seen.received_id);
    TEST_ASSERT_EQUAL_UINT(3u, seen.length);
    TEST_ASSERT_EQUAL_HEX8(0x5Eu, seen.byte);
    receive(AUTRA_CAN_ID_EXTENDED_FLAG | 0x18DB349Au);
    TEST_ASSERT_EQUAL_UINT(3u, seen.received);
}

static void
passive_confirms_without_driver_or_polling_success(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, CanIf_SetBaudrate(0u, 1u));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_SetBaudrate(9u, 1u));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanIf_SetPduMode(0u, CANIF_TX_OFFLINE_ACTIVE));
    TEST_ASSERT_EQUAL_UINT(E_OK, send(1u, 0x31u));
    TEST_ASSERT_EQUAL_UINT(0u, seen.writes);
    TEST_ASSERT_EQUAL_UINT(1u, seen.confirmed);
    TEST_ASSERT_EQUAL_UINT(CANIF_NO_NOTIFICATION, CanIf_GetTxConfirmationState(0u));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanIf_SetPduMode(0u, CANIF_ONLINE));
    TEST_ASSERT_EQUAL_UINT(E_OK, send(1u, 0x32u));
    confirm(1u);
    TEST_ASSERT_EQUAL_UINT(CANIF_TX_RX_NOTIFICATION, CanIf_GetTxConfirmationState(0u));
    CanIf_Init(&config);
    TEST_ASSERT_EQUAL_UINT(CANIF_NO_NOTIFICATION, CanIf_GetTxConfirmationState(0u));
    CanIf_ControllerModeIndication(0u, CAN_CS_STARTED);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanIf_SetPduMode(0u, CANIF_ONLINE));
    TEST_ASSERT_EQUAL_UINT(E_OK, send(1u, 0x33u));
    confirm(1u);
    TEST_ASSERT_EQUAL_UINT(CANIF_TX_RX_NOTIFICATION, CanIf_GetTxConfirmationState(0u));
    CanIf_ControllerModeIndication(0u, CAN_CS_STOPPED);
    CanIf_ControllerModeIndication(0u, CAN_CS_STARTED);
    TEST_ASSERT_EQUAL_UINT(CANIF_NO_NOTIFICATION, CanIf_GetTxConfirmationState(0u));
}

static void
trigger_requires_an_online_route(void)
{
    uint8       bytes[8] = {0u};
    PduInfoType info     = {bytes, NULL_PTR, 8u};
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_TriggerTransmit(99u, &info));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanIf_TriggerTransmit(2u, &info));
    TEST_ASSERT_EQUAL_UINT(0x3au, bytes[0]);
    TEST_ASSERT_EQUAL_UINT(1u, info.SduLength);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanIf_SetPduMode(0u, CANIF_TX_OFFLINE));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_TriggerTransmit(2u, &info));
}

static uint8          trcv_error;
static unsigned       trcv_confirmations;
static Std_ReturnType trcv_result;

Std_ReturnType
Det_ReportError(uint16 module, uint8 instance, uint8 api, uint8 error)
{
    TEST_ASSERT_FALSE(seen.area);
    TEST_ASSERT_EQUAL_UINT(CANIF_MODULE_ID, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    TEST_ASSERT_TRUE((api == 0x0Du) || (api == 0x0Eu) || (api == 0x22u));
    trcv_error = error;
    return E_OK;
}

static Std_ReturnType
set_mode(uint8 channel, CanTrcv_TrcvModeType target)
{
    TEST_ASSERT_FALSE(seen.area);
    TEST_ASSERT_EQUAL_UINT(7u, channel);
    TEST_ASSERT_EQUAL_UINT(CANTRCV_TRCVMODE_NORMAL, target);
    return trcv_result;
}

static Std_ReturnType
get_mode(uint8 channel, CanTrcv_TrcvModeType *actual)
{
    TEST_ASSERT_FALSE(seen.area);
    TEST_ASSERT_EQUAL_UINT(7u, channel);
    *actual = CANTRCV_TRCVMODE_STANDBY;
    return trcv_result;
}

static void
indicate(uint8 id, CanTrcv_TrcvModeType actual)
{
    TEST_ASSERT_FALSE(seen.area);
    TEST_ASSERT_EQUAL_UINT(0u, id);
    TEST_ASSERT_EQUAL_UINT(CANTRCV_TRCVMODE_NORMAL, actual);
    ++trcv_confirmations;
}

static const CanIf_TransceiverType binding =
    {.channel = 7u, .set_mode = set_mode, .get_mode = get_mode, .indicate = indicate};

static void
trcv_configuration_is_validated(void)
{
    CanIf_ConfigType      selected = config;
    CanIf_TransceiverType bad      = binding;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_SetTrcvMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(CANIF_E_PARAM_TRCV, trcv_error);
    selected.transceiver_count = 1u;
    CanIf_Init(&selected);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_SetTrcvMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(CANIF_E_UNINIT, trcv_error);
    selected.transceivers      = &bad;
    selected.transceiver_count = 2u;
    CanIf_Init(&selected);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_SetTrcvMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(CANIF_E_UNINIT, trcv_error);
    selected.transceiver_count = 1u;
    bad.set_mode               = NULL_PTR;
    CanIf_Init(&selected);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_SetTrcvMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(CANIF_E_UNINIT, trcv_error);
    bad          = binding;
    bad.get_mode = NULL_PTR;
    CanIf_Init(&selected);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_SetTrcvMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(CANIF_E_UNINIT, trcv_error);
    CanIf_DeInit();
}

/* Verifies: SWS_CANIF_00287, 00288, 00358, 00363, 00364, 00538, 00648, 00650, 00706, 00708, 00764 */
static void
trcv_acceptance_is_not_confirmation(void)
{
    CanTrcv_TrcvModeType actual   = CANTRCV_TRCVMODE_SLEEP;
    CanIf_ConfigType     selected = config;
    selected.transceivers         = &binding;
    selected.transceiver_count    = 1u;
    CanIf_Init(&selected);
    trcv_result = E_NOT_OK;
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_SetTrcvMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_GetTrcvMode(0u, &actual));
    TEST_ASSERT_EQUAL_UINT(CANTRCV_TRCVMODE_SLEEP, actual);
    trcv_result = E_OK;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanIf_SetTrcvMode(0u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanIf_GetTrcvMode(0u, &actual));
    TEST_ASSERT_EQUAL_UINT(CANTRCV_TRCVMODE_STANDBY, actual);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_SetTrcvMode(7u, CANTRCV_TRCVMODE_NORMAL));
    TEST_ASSERT_EQUAL_UINT(17u, trcv_error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_SetTrcvMode(0u, (CanTrcv_TrcvModeType)99));
    TEST_ASSERT_EQUAL_UINT(18u, trcv_error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_GetTrcvMode(7u, &actual));
    TEST_ASSERT_EQUAL_UINT(17u, trcv_error);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanIf_GetTrcvMode(0u, NULL_PTR));
    TEST_ASSERT_EQUAL_UINT(20u, trcv_error);
    CanIf_TrcvModeIndication(7u, CANTRCV_TRCVMODE_NORMAL);
    TEST_ASSERT_EQUAL_UINT(17u, trcv_error);
    TEST_ASSERT_EQUAL_UINT(0u, trcv_confirmations);
    CanIf_TrcvModeIndication(0u, CANTRCV_TRCVMODE_NORMAL);
    CanIf_DeInit();
    CanIf_TrcvModeIndication(0u, CANTRCV_TRCVMODE_NORMAL);
    TEST_ASSERT_EQUAL_UINT(30u, trcv_error);
    TEST_ASSERT_EQUAL_UINT(1u, trcv_confirmations);
}

int
main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(trcv_configuration_is_validated);
    RUN_TEST(trcv_acceptance_is_not_confirmation);
    RUN_TEST(trigger_requires_an_online_route);
    RUN_TEST(buffers_busy_pdus_and_drains_in_can_priority_order);
    RUN_TEST(shared_driver_slot_drains_both_hths_in_can_priority_order);
    RUN_TEST(accepted_direct_write_supersedes_older_pending_payload);
    RUN_TEST(early_direct_confirmation_cannot_drain_older_payload);
    RUN_TEST(newer_payload_waits_behind_an_in_progress_buffered_write);
    RUN_TEST(leaving_online_clears_pending_buffers);
    RUN_TEST(exact_routes_win_and_range_mask_publish_real_identifier);
    RUN_TEST(passive_confirms_without_driver_or_polling_success);
    return UNITY_END();
}
