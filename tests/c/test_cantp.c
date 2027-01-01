/** @file Classical CAN transport segmentation and flow control tests. */
#include "CanTp.h"
#include "Det.h"
#include "LSduR_CanTp.h"
#include "PduR_CanTp.h"
#include "SchM_CanTp.h"
#include "unity.h"

enum
{
    RX_NSDU                      = 4u,
    TX_NSDU                      = 6u,
    RX_NPDU                      = 2u,
    TX_NPDU                      = 3u,
    UPPER_RX                     = 21u,
    UPPER_TX                     = 23u,
    FRAME_BYTES                  = 8u,
    PADDING                      = 0xCCu,
    FLOW_CONTROL_TIMEOUT_TICKS   = 5u,
    CANTP_RUNTIME_MODULE_ID      = 35u,
    CANTP_MAIN_SERVICE_ID        = 0x06u,
    CANTP_TX_COMMUNICATION_ERROR = 0xD0u
};

static const CanTp_ConnectionConfigType connection = {
    .receive        = RX_NSDU,
    .transmit       = TX_NSDU,
    .lower_receive  = RX_NPDU,
    .lower_transmit = TX_NPDU,
    .maximum_length = FRAME_BYTES,
    .n_as           = 5u,
    .n_ar           = 5u,
    .n_bs           = FLOW_CONTROL_TIMEOUT_TICKS,
    .n_br           = 5u,
    .n_cr           = 5u,
    .n_cs           = 5u,
    .main_period_ms = 1u,
    .wait_frame_max = 1u,
    .padding        = PADDING,
    .upper_receive  = UPPER_RX,
    .upper_transmit = UPPER_TX,
    .tx_dl          = FRAME_BYTES,
    .rx_max_dl      = FRAME_BYTES};
static const CanTp_ConfigType config      = {.connections = &connection, .connection_count = 1u};
static const uint8            payload[20] = {0xA1u, 0xA2u, 0xA3u, 0xA4u, 0xA5u, 0xA6u, 0xA7u, 0xA8u};

static struct
{
    PduIdType      target;
    uint8          last_frame[FRAME_BYTES];
    PduLengthType  payload_offset;
    uint8          frame_count;
    uint8          confirmation_count;
    Std_ReturnType confirmation_result;
    uint8          error_count;
    uint8          error_service;
    uint8          error_id;
    PduLengthType  rx_count;
    PduLengthType  rx_total;
    uint8          rx_indications;
    Std_ReturnType rx_result;
    boolean        allow_rx;
    boolean        hold_rx_buffer;
    uint32         copy_ticks;
    void (*during_copy)(void);
    boolean area_held;
} observed; /**< Single-threaded test double state, reset by setUp. */

void
SchM_Enter_CanTp_CANTP_STATE(void)
{
    TEST_ASSERT_FALSE(observed.area_held);
    observed.area_held = TRUE;
}

void
SchM_Exit_CanTp_CANTP_STATE(void)
{
    TEST_ASSERT_TRUE(observed.area_held);
    observed.area_held = FALSE;
}

Std_ReturnType
LSduR_CanTpTransmit(PduIdType id, const PduInfoType *info)
{
    TEST_ASSERT_FALSE(observed.area_held);
    TEST_ASSERT_EQUAL_UINT(TX_NPDU + observed.target, id);
    TEST_ASSERT_EQUAL_UINT(FRAME_BYTES, info->SduLength);
    TEST_ASSERT_NULL(info->MetaDataPtr);
    for (PduLengthType i = 0u; i < info->SduLength; ++i)
    {
        observed.last_frame[i] = info->SduDataPtr[i];
    }
    ++observed.frame_count;
    return E_OK;
}

BufReq_ReturnType
PduR_CanTpCopyTxData(PduIdType id, const PduInfoType *info, const RetryInfoType *retry, PduLengthType *available)
{
    TEST_ASSERT_FALSE(observed.area_held);
    TEST_ASSERT_EQUAL_UINT(UPPER_TX + observed.target, id);
    TEST_ASSERT_NULL(retry);
    TEST_ASSERT_UINT_WITHIN(sizeof(payload), 0u, observed.payload_offset + info->SduLength);
    for (PduLengthType i = 0u; i < info->SduLength; ++i)
    {
        info->SduDataPtr[i] = payload[observed.payload_offset + i];
    }
    observed.payload_offset += info->SduLength;
    *available = sizeof(payload) - observed.payload_offset;
    return BUFREQ_OK;
}

void
PduR_CanTpTxConfirmation(PduIdType id, Std_ReturnType result)
{
    TEST_ASSERT_FALSE(observed.area_held);
    TEST_ASSERT_EQUAL_UINT(UPPER_TX + observed.target, id);
    ++observed.confirmation_count;
    observed.confirmation_result = result;
}

BufReq_ReturnType
PduR_CanTpStartOfReception(PduIdType id, const PduInfoType *info, PduLengthType length, PduLengthType *available)
{
    TEST_ASSERT_FALSE(observed.area_held);
    TEST_ASSERT_TRUE(observed.allow_rx);
    TEST_ASSERT_EQUAL_UINT(UPPER_RX + observed.target, id);
    TEST_ASSERT_NULL(info->MetaDataPtr);
    observed.rx_total = length;
    observed.rx_count = 0u;
    *available        = length;
    return BUFREQ_OK;
}

BufReq_ReturnType
PduR_CanTpCopyRxData(PduIdType id, const PduInfoType *info, PduLengthType *available)
{
    TEST_ASSERT_FALSE(observed.area_held);
    TEST_ASSERT_TRUE(observed.allow_rx);
    TEST_ASSERT_EQUAL_UINT(UPPER_RX + observed.target, id);
    if (info->SduLength != 0u)
    {
        TEST_ASSERT_NOT_NULL(info->SduDataPtr);
        while (observed.copy_ticks > 0u)
        {
            --observed.copy_ticks;
            CanTp_MainFunction();
        }
        if (observed.during_copy != NULL_PTR)
        {
            void (*callback)(void) = observed.during_copy;
            observed.during_copy   = NULL_PTR;
            callback();
        }
    }
    observed.rx_count += info->SduLength;
    TEST_ASSERT_TRUE(observed.rx_count <= observed.rx_total);
    *available = observed.hold_rx_buffer ? 0u : (PduLengthType)(observed.rx_total - observed.rx_count);
    return BUFREQ_OK;
}

void
PduR_CanTpRxIndication(PduIdType id, Std_ReturnType result)
{
    TEST_ASSERT_FALSE(observed.area_held);
    TEST_ASSERT_TRUE(observed.allow_rx);
    TEST_ASSERT_EQUAL_UINT(UPPER_RX + observed.target, id);
    ++observed.rx_indications;
    observed.rx_result = result;
}

Std_ReturnType
Det_ReportRuntimeError(uint16_t module, uint8_t instance, uint8_t api, uint8_t error)
{
    TEST_ASSERT_FALSE(observed.area_held);
    TEST_ASSERT_EQUAL_UINT(CANTP_RUNTIME_MODULE_ID, module);
    TEST_ASSERT_EQUAL_UINT(0u, instance);
    ++observed.error_count;
    observed.error_service = api;
    observed.error_id      = error;
    return E_OK;
}

void
setUp(void)
{
    /* The previous test can abort at any assertion, including inside the area double. */
    observed.area_held          = FALSE;
    observed.copy_ticks         = 0u;
    observed.during_copy        = NULL_PTR;
    observed.target             = 0u;
    observed.payload_offset     = 0u;
    observed.frame_count        = 0u;
    observed.confirmation_count = 0u;
    observed.error_count        = 0u;
    observed.allow_rx           = FALSE;
    observed.hold_rx_buffer     = FALSE;
    observed.rx_indications     = 0u;
    observed.rx_total           = 0u;
    observed.rx_count           = 0u;
    CanTp_Shutdown();
}

void
tearDown(void)
{
}

static void
test_SWS_CanTp_00267_public_version_macros(void)
{
    TEST_ASSERT_EQUAL_UINT(4u, CANTP_AR_RELEASE_MAJOR_VERSION);
    TEST_ASSERT_EQUAL_UINT(10u, CANTP_AR_RELEASE_MINOR_VERSION);
    TEST_ASSERT_EQUAL_UINT(0u, CANTP_AR_RELEASE_REVISION_VERSION);
    TEST_ASSERT_EQUAL_UINT(AUTRA_SW_MAJOR_VERSION, CANTP_SW_MAJOR_VERSION);
    TEST_ASSERT_EQUAL_UINT(AUTRA_SW_MINOR_VERSION, CANTP_SW_MINOR_VERSION);
    TEST_ASSERT_EQUAL_UINT(AUTRA_SW_PATCH_VERSION, CANTP_SW_PATCH_VERSION);
}

static void
start_segmented_transmission(void)
{
    const PduInfoType request = {.SduLength = FRAME_BYTES};
    const uint8       first[] = {0x10u, FRAME_BYTES, 0xA1u, 0xA2u, 0xA3u, 0xA4u, 0xA5u, 0xA6u};
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTp_Transmit(TX_NSDU, &request));
    TEST_ASSERT_EQUAL_UINT(1u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(first, observed.last_frame, FRAME_BYTES);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
}

static void
test_SWS_CanTp_00282_waits_for_flow_control_and_pads_the_last_frame(void)
{
    uint8             flow[]   = {0x30u, 0u, 0u, PADDING, PADDING, PADDING, PADDING, PADDING};
    const PduInfoType received = {.SduDataPtr = flow, .SduLength = sizeof(flow)};
    const uint8       last[]   = {0x21u, 0xA7u, 0xA8u, PADDING, PADDING, PADDING, PADDING, PADDING};

    CanTp_Init(&config);
    start_segmented_transmission();
    CanTp_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, observed.frame_count);
    TEST_ASSERT_EQUAL_UINT(0u, observed.confirmation_count);

    CanTp_RxIndication(RX_NPDU, &received);
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(last, observed.last_frame, FRAME_BYTES);
    TEST_ASSERT_EQUAL_UINT(0u, observed.confirmation_count);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    TEST_ASSERT_EQUAL_UINT(1u, observed.confirmation_count);
    TEST_ASSERT_EQUAL_UINT(E_OK, observed.confirmation_result);
    TEST_ASSERT_EQUAL_UINT(0u, observed.error_count);
}

static void
cantp_times_out_without_flow_control(void)
{
    CanTp_Init(&config);
    start_segmented_transmission();
    for (uint8 tick = 1u; tick < FLOW_CONTROL_TIMEOUT_TICKS; ++tick)
    {
        CanTp_MainFunction();
    }
    TEST_ASSERT_EQUAL_UINT(0u, observed.confirmation_count);
    TEST_ASSERT_EQUAL_UINT(0u, observed.error_count);

    CanTp_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, observed.frame_count);
    TEST_ASSERT_EQUAL_UINT(1u, observed.confirmation_count);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, observed.confirmation_result);
    TEST_ASSERT_EQUAL_UINT(1u, observed.error_count);
    TEST_ASSERT_EQUAL_HEX8(CANTP_MAIN_SERVICE_ID, observed.error_service);
    TEST_ASSERT_EQUAL_HEX8(CANTP_TX_COMMUNICATION_ERROR, observed.error_id);
}

/* Verifies: SWS_CanTp_00340 */
static void
test_SWS_CanTp_00161_accepts_requests_only_with_a_valid_configuration(void)
{
    const PduInfoType      request = {.SduLength = FRAME_BYTES};
    const CanTp_ConfigType invalid = {.connections = NULL_PTR, .connection_count = 1u};

    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTp_Transmit(TX_NSDU, &request));
    CanTp_Init(&invalid);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTp_Transmit(TX_NSDU, &request));
    TEST_ASSERT_EQUAL_UINT(0u, observed.frame_count);
    CanTp_Init(&config);
    start_segmented_transmission();
    CanTp_Shutdown();
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTp_Transmit(TX_NSDU, &request));
}

static void
receive_frame(uint8 type, uint8 second_byte)
{
    uint8             bytes[FRAME_BYTES] = {type, second_byte};
    const PduInfoType frame              = {.SduDataPtr = bytes, .SduLength = FRAME_BYTES};
    CanTp_RxIndication(RX_NPDU, &frame);
}

/* Verifies: SWS_CanTp_00092, 00093 */
static void
functional_reception_accepts_only_single_frames(void)
{
    CanTp_ConnectionConfigType functional = connection;
    functional.functional_rx              = TRUE;
    functional.maximum_length             = 7u;
    const CanTp_ConfigType routes         = {.connections = &functional, .connection_count = 1u};
    CanTp_Init(&routes);
    observed.allow_rx = TRUE;
    receive_frame(0x02u, 0x3eu);
    TEST_ASSERT_EQUAL_UINT(2u, observed.rx_count);
    TEST_ASSERT_EQUAL_UINT(1u, observed.rx_indications);
    TEST_ASSERT_EQUAL_UINT(E_OK, observed.rx_result);
    receive_frame(0x10u, 0x21u);
    TEST_ASSERT_EQUAL_UINT(1u, observed.error_count);
    TEST_ASSERT_EQUAL_HEX8(0x90u, observed.error_id);
    receive_frame(0x21u, 0u);
    receive_frame(0x30u, 0u);
    TEST_ASSERT_EQUAL_UINT(1u, observed.error_count);
    TEST_ASSERT_EQUAL_UINT(1u, observed.rx_indications);
    TEST_ASSERT_EQUAL_UINT(0u, observed.frame_count);
}

/* Verifies: ECUC_CanTp_00276
 * Verifies: SWS_CanTp_00067, 00278
 */
static void
receive_block_sizes_apply_at_each_flow_control(void)
{
    CanTp_ConnectionConfigType segmented = connection;
    segmented.rx_block_size              = 1u;
    const CanTp_ConfigType routes        = {.connections = &segmented, .connection_count = 1u};
    CanTp_Init(&routes);
    observed.allow_rx = TRUE;
    receive_frame(0x10u, 20u);
    TEST_ASSERT_EQUAL_UINT(1u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8(0x30u, observed.last_frame[0]);
    TEST_ASSERT_EQUAL_UINT(1u, observed.last_frame[1]);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    receive_frame(0x21u, 0u);
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8(0x30u, observed.last_frame[0]);
    TEST_ASSERT_EQUAL_UINT(1u, observed.last_frame[1]);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    receive_frame(0x22u, 0u);
    TEST_ASSERT_EQUAL_UINT(20u, observed.rx_count);
    TEST_ASSERT_EQUAL_UINT(1u, observed.rx_indications);
    TEST_ASSERT_EQUAL_UINT(E_OK, observed.rx_result);
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
}

static void
wait_until_last_cr_tick(void)
{
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    for (uint32 i = 1u; i < connection.n_cr; ++i)
    {
        CanTp_MainFunction();
    }
}

static void
reject_final_cancel(void)
{
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTp_CancelReceive(RX_NSDU));
}

/* Verifies: SWS_CanTp_00166, 00312, 00262 */
static void
block_and_final_copy_stop_the_old_cr(void)
{
    CanTp_ConnectionConfigType segmented = connection;
    segmented.rx_block_size              = 1u;
    const CanTp_ConfigType routes        = {&segmented, 1u};
    CanTp_Init(&routes);
    observed.allow_rx = TRUE;
    receive_frame(0x10u, 20u);
    wait_until_last_cr_tick();
    observed.copy_ticks = 1u;
    receive_frame(0x21u, 0u);
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8(0x30u, observed.last_frame[0]);
    wait_until_last_cr_tick();
    observed.copy_ticks  = connection.n_cr;
    observed.during_copy = reject_final_cancel;
    receive_frame(0x22u, 0u);
    TEST_ASSERT_EQUAL_UINT(1u, observed.rx_indications);
    TEST_ASSERT_EQUAL_UINT(E_OK, observed.rx_result);
    TEST_ASSERT_EQUAL_UINT(0u, observed.error_count);
    CanTp_Shutdown();
}

/* Verifies: SWS_CanTp_00312, 00313 */
static void
in_block_cr_counts_copy_time(void)
{
    CanTp_Init(&config);
    observed.allow_rx = TRUE;
    receive_frame(0x10u, 20u);
    wait_until_last_cr_tick();
    observed.during_copy = reject_final_cancel;
    observed.copy_ticks  = connection.n_cr - 1u;
    receive_frame(0x21u, 0u);
    TEST_ASSERT_EQUAL_UINT(0u, observed.rx_indications);
    CanTp_MainFunction();
    TEST_ASSERT_EQUAL_UINT(1u, observed.rx_indications);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, observed.rx_result);
    TEST_ASSERT_EQUAL_UINT(1u, observed.error_count);
    TEST_ASSERT_EQUAL_HEX8(0xc0u, observed.error_id);
}

/* Verifies: SWS_CanTp_00341, 00223 */
static void
block_copy_expiry_obeys_wait_limit(void)
{
    CanTp_ConnectionConfigType segmented = connection;
    segmented.rx_block_size              = 1u;
    const CanTp_ConfigType routes        = {&segmented, 1u};
    CanTp_Init(&routes);
    observed.allow_rx = TRUE;
    receive_frame(0x10u, 20u);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    observed.hold_rx_buffer = TRUE;
    observed.copy_ticks     = connection.n_br;
    receive_frame(0x21u, 0u);
    TEST_ASSERT_EQUAL_UINT(0u, observed.rx_indications);
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8(0x31u, observed.last_frame[0]);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    for (uint32 i = 0u; i < connection.n_br; ++i)
    {
        CanTp_MainFunction();
    }
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    TEST_ASSERT_EQUAL_UINT(1u, observed.rx_indications);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, observed.rx_result);
    TEST_ASSERT_EQUAL_UINT(1u, observed.error_count);
    TEST_ASSERT_EQUAL_HEX8(0xc0u, observed.error_id);
    CanTp_Shutdown();
}

static void
queue_ff(void)
{
    receive_frame(0x10u, 9u);
}

static void
queued_ff_preempts_block_before_flow_control(void)
{
    CanTp_ConnectionConfigType segmented = connection;
    segmented.rx_block_size              = 1u;
    const CanTp_ConfigType routes        = {&segmented, 1u};
    CanTp_Init(&routes);
    observed.allow_rx = TRUE;
    receive_frame(0x10u, 20u);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    observed.during_copy = queue_ff;
    receive_frame(0x21u, 0u);
    TEST_ASSERT_EQUAL_UINT(1u, observed.rx_indications);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, observed.rx_result);
    TEST_ASSERT_EQUAL_UINT(9u, observed.rx_total);
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    receive_frame(0x21u, 0u);
    TEST_ASSERT_EQUAL_UINT(2u, observed.rx_indications);
    TEST_ASSERT_EQUAL_UINT(E_OK, observed.rx_result);
    TEST_ASSERT_EQUAL_UINT(0u, observed.error_count);
    CanTp_Shutdown();
}

static void
first_frame_copy_counts_towards_br(void)
{
    CanTp_Init(&config);
    observed.allow_rx       = TRUE;
    observed.copy_ticks     = connection.n_br;
    observed.hold_rx_buffer = TRUE;
    receive_frame(0x10u, 20u);
    TEST_ASSERT_EQUAL_UINT(1u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8(0x31u, observed.last_frame[0]);
    TEST_ASSERT_EQUAL_UINT(0u, observed.error_count);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    CanTp_Shutdown();
}

static void
cancel_and_queue_sf(void)
{
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTp_CancelReceive(RX_NSDU));
    receive_frame(0x02u, 0x51u);
}

static void
block_copy_cancellation_discards_stale_result(void)
{
    CanTp_ConnectionConfigType segmented = connection;
    segmented.rx_block_size              = 1u;
    const CanTp_ConfigType routes        = {&segmented, 1u};
    CanTp_Init(&routes);
    observed.allow_rx = TRUE;
    receive_frame(0x10u, 20u);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    observed.during_copy = cancel_and_queue_sf;
    receive_frame(0x21u, 0u);
    TEST_ASSERT_EQUAL_UINT(1u, observed.frame_count);
    TEST_ASSERT_EQUAL_UINT(2u, observed.rx_indications);
    TEST_ASSERT_EQUAL_UINT(2u, observed.rx_count);
    TEST_ASSERT_EQUAL_UINT(E_OK, observed.rx_result);
    TEST_ASSERT_EQUAL_UINT(0u, observed.error_count);
    CanTp_Shutdown();
}

/* Verifies: SWS_CanTp_00325 */
static void
temporarily_unavailable_block_uses_n_br_before_wait(void)
{
    CanTp_ConnectionConfigType segmented = connection;
    segmented.rx_block_size              = 1u;
    const CanTp_ConfigType routes        = {.connections = &segmented, .connection_count = 1u};
    CanTp_Init(&routes);
    observed.allow_rx = TRUE;
    receive_frame(0x10u, 20u);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    observed.hold_rx_buffer = TRUE;
    receive_frame(0x21u, 0u);
    for (uint32 tick = 1u; tick < segmented.n_br; ++tick)
    {
        CanTp_MainFunction();
    }
    TEST_ASSERT_EQUAL_UINT(1u, observed.frame_count);
    CanTp_MainFunction();
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8(0x31u, observed.last_frame[0]);
    TEST_ASSERT_EQUAL_UINT(1u, observed.last_frame[1]);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    observed.hold_rx_buffer = FALSE;
    CanTp_MainFunction();
    TEST_ASSERT_EQUAL_UINT(3u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8(0x30u, observed.last_frame[0]);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    receive_frame(0x22u, 0u);
    TEST_ASSERT_EQUAL_UINT(1u, observed.rx_indications);
    TEST_ASSERT_EQUAL_UINT(E_OK, observed.rx_result);
}

static void
wait_reloads_n_bs_between_transmit_blocks(void)
{
    const PduInfoType          request   = {.SduLength = sizeof(payload)};
    CanTp_ConnectionConfigType segmented = connection;
    segmented.maximum_length             = sizeof(payload);
    const CanTp_ConfigType routes        = {.connections = &segmented, .connection_count = 1u};
    CanTp_Init(&routes);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTp_Transmit(TX_NSDU, &request));
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    receive_frame(0x30u, 1u);
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8(0x21u, observed.last_frame[0]);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    for (uint8 tick = 1u; tick < FLOW_CONTROL_TIMEOUT_TICKS; ++tick)
    {
        CanTp_MainFunction();
    }
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    TEST_ASSERT_EQUAL_UINT(0u, observed.confirmation_count);
    receive_frame(0x31u, 1u);
    for (uint8 tick = 1u; tick < FLOW_CONTROL_TIMEOUT_TICKS; ++tick)
    {
        CanTp_MainFunction();
    }
    TEST_ASSERT_EQUAL_UINT(0u, observed.confirmation_count);
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    receive_frame(0x30u, 1u);
    TEST_ASSERT_EQUAL_UINT(3u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8(0x22u, observed.last_frame[0]);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    TEST_ASSERT_EQUAL_UINT(1u, observed.confirmation_count);
    TEST_ASSERT_EQUAL_UINT(E_OK, observed.confirmation_result);
    CanTp_Shutdown();
}

/* SWS_CanTp_00033, ISO 15765-2:2011 8.3 and 8.5.5.5: a new CTS can increase
 * STmin. Count from CF confirmation, including the period already spent waiting. */
static void
changed_stmin_uses_elapsed_time_at_block_boundary(void)
{
    const PduInfoType          request        = {.SduLength = sizeof(payload)};
    CanTp_ConnectionConfigType segmented      = connection;
    segmented.maximum_length                  = sizeof(payload);
    const CanTp_ConfigType routes             = {&segmented, 1u};
    uint8                  bytes[FRAME_BYTES] = {0x30u, 1u, 2u, PADDING, PADDING, PADDING, PADDING, PADDING};
    const PduInfoType      cts                = {.SduDataPtr = bytes, .SduLength = FRAME_BYTES};
    CanTp_Init(&routes);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTp_Transmit(TX_NSDU, &request));
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    receive_frame(0x30u, 1u);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    CanTp_MainFunction();
    CanTp_RxIndication(RX_NPDU, &cts);
    CanTp_MainFunction();
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    CanTp_MainFunction();
    TEST_ASSERT_EQUAL_UINT(3u, observed.frame_count);
    TEST_ASSERT_EQUAL_HEX8(0x22u, observed.last_frame[0]);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    TEST_ASSERT_EQUAL_UINT(1u, observed.confirmation_count);
    TEST_ASSERT_EQUAL_UINT(E_OK, observed.confirmation_result);
    TEST_ASSERT_EQUAL_UINT(0u, observed.error_count);
    CanTp_Shutdown();
}

static void
cancel_preserves_the_lower_owner_and_rejects_idle(void)
{
    CanTp_ConnectionConfigType client = connection;
    client.cancel_tx                  = TRUE;
    const CanTp_ConfigType routes     = {&client, 1u};
    const PduInfoType      request    = {.SduLength = FRAME_BYTES};
    CanTp_Init(&routes);
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTp_Transmit(TX_NSDU, &request));
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTp_Transmit(TX_NSDU, &request));
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTp_CancelTransmit(TX_NSDU));
    TEST_ASSERT_EQUAL_UINT(1u, observed.confirmation_count);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, observed.confirmation_result);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, CanTp_CancelTransmit(TX_NSDU));
    observed.payload_offset = 0u;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTp_Transmit(TX_NSDU, &request));
    TEST_ASSERT_EQUAL_UINT(1u, observed.frame_count);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    CanTp_MainFunction();
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    TEST_ASSERT_EQUAL_UINT(1u, observed.confirmation_count);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    receive_frame(0x32u, 0u);
    TEST_ASSERT_EQUAL_UINT(2u, observed.confirmation_count);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, observed.confirmation_result);
    CanTp_Shutdown();
}

static void
client_routes_isolate_target_flow_and_timeouts(void)
{
    CanTp_ConnectionConfigType clients[] = {connection, connection};
    ++clients[1].receive;
    ++clients[1].transmit;
    ++clients[1].lower_receive;
    ++clients[1].lower_transmit;
    ++clients[1].upper_receive;
    ++clients[1].upper_transmit;
    const CanTp_ConfigType routes  = {clients, 2u};
    const PduInfoType      request = {.SduLength = 3u};
    CanTp_Init(&routes);
    start_segmented_transmission();
    observed.target         = 1u;
    observed.payload_offset = 0u;
    TEST_ASSERT_EQUAL_UINT(E_OK, CanTp_Transmit(TX_NSDU + 1u, &request));
    TEST_ASSERT_EQUAL_HEX8(3u, observed.last_frame[0]);
    CanTp_TxConfirmation(TX_NPDU + 1u, E_OK);
    TEST_ASSERT_EQUAL_UINT(E_OK, observed.confirmation_result);
    uint8             cts[FRAME_BYTES] = {0x30u};
    const PduInfoType frame            = {.SduDataPtr = cts, .SduLength = FRAME_BYTES};
    CanTp_RxIndication(RX_NPDU + 1u, &frame);
    TEST_ASSERT_EQUAL_UINT(2u, observed.frame_count);
    observed.target         = 0u;
    observed.payload_offset = 6u;
    receive_frame(0x30u, 0u);
    TEST_ASSERT_EQUAL_HEX8(0x21u, observed.last_frame[0]);
    for (uint8 i = 0u; i < connection.n_as; ++i)
    {
        CanTp_MainFunction();
    }
    TEST_ASSERT_EQUAL_UINT(2u, observed.confirmation_count);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, observed.confirmation_result);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    observed.allow_rx = TRUE;
    receive_frame(0x10u, 20u);
    CanTp_TxConfirmation(TX_NPDU, E_OK);
    for (uint8 i = 0u; i < connection.n_cr; ++i)
    {
        CanTp_MainFunction();
    }
    TEST_ASSERT_EQUAL_UINT(1u, observed.rx_indications);
    TEST_ASSERT_EQUAL_UINT(E_NOT_OK, observed.rx_result);
    CanTp_Shutdown();
}

int
main(void)
{
    (void)UNITY_BEGIN();
    RUN_TEST(test_SWS_CanTp_00267_public_version_macros);
    RUN_TEST(test_SWS_CanTp_00161_accepts_requests_only_with_a_valid_configuration);
    RUN_TEST(test_SWS_CanTp_00282_waits_for_flow_control_and_pads_the_last_frame);
    RUN_TEST(cantp_times_out_without_flow_control);
    RUN_TEST(functional_reception_accepts_only_single_frames);
    RUN_TEST(receive_block_sizes_apply_at_each_flow_control);
    RUN_TEST(block_and_final_copy_stop_the_old_cr);
    RUN_TEST(in_block_cr_counts_copy_time);
    RUN_TEST(block_copy_expiry_obeys_wait_limit);
    RUN_TEST(first_frame_copy_counts_towards_br);
    RUN_TEST(queued_ff_preempts_block_before_flow_control);
    RUN_TEST(block_copy_cancellation_discards_stale_result);
    RUN_TEST(temporarily_unavailable_block_uses_n_br_before_wait);
    RUN_TEST(wait_reloads_n_bs_between_transmit_blocks);
    RUN_TEST(changed_stmin_uses_elapsed_time_at_block_boundary);
    RUN_TEST(cancel_preserves_the_lower_owner_and_rejects_idle);
    RUN_TEST(client_routes_isolate_target_flow_and_timeouts);
    return UNITY_END();
}
