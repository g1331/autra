/** @file CanNm channel timing, wake-up, repeat requests and cyclic transmission.
 * CANNM_STATE serializes channel state and cyclic transmission decisions.
 */

/* === Includes =========================================================== */
#include "CanNm.h"
#include "Ecu_ProfileConfig.h"
#include "CanNm_Cfg.h"
#include "CanIf.h"
#include "Det.h"
#include "SchM_CanNm.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANNM_AR_RELEASE_MAJOR_VERSION) || !defined(CANNM_AR_RELEASE_MINOR_VERSION)
#error "CanNm.c -> CanNm.h: missing AUTOSAR release"
#elif (CANNM_AR_RELEASE_MAJOR_VERSION != 4U) || (CANNM_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanNm.c -> CanNm.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANNM_AR_RELEASE_MAJOR_VERSION) || !defined(CANNM_AR_RELEASE_MINOR_VERSION)
#error "CanNm.c -> CanNm_Cfg.h: missing AUTOSAR release"
#elif (CANNM_AR_RELEASE_MAJOR_VERSION != 4U) || (CANNM_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanNm.c -> CanNm_Cfg.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANIF_AR_RELEASE_MAJOR_VERSION) || !defined(CANIF_AR_RELEASE_MINOR_VERSION)
#error "CanNm.c -> CanIf.h: missing AUTOSAR release"
#elif (CANIF_AR_RELEASE_MAJOR_VERSION != 4U) || (CANIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanNm.c -> CanIf.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "CanNm.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanNm.c -> Det.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "CanNm.c -> SchM_CanNm.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanNm.c -> SchM_CanNm.h: incompatible AUTOSAR release"
#endif

/* === Private Macros ===================================================== */
#define CANNM_SID_INIT          0x00u
#define CANNM_SID_PASSIVE_START 0x01u
#define CANNM_SID_REQUEST       0x02u
#define CANNM_SID_RELEASE       0x03u
#define CANNM_SID_NODE          0x06u
#define CANNM_SID_LOCAL_NODE    0x07u
#define CANNM_SID_PDU           0x0au
#define CANNM_SID_REPEAT        0x08u
#define CANNM_SID_GET_STATE     0x0bu
#define CANNM_SID_MAIN          0x13u
#define CANNM_SID_TX_CONFIRM    0x40u
#define CANNM_SID_RX            0x42u
#define CANNM_E_UNINIT          0x01u
#define CANNM_E_INVALID_CHANNEL 0x02u
#define CANNM_E_INVALID_PDUID   0x03u
#define CANNM_E_NET_START_IND   0x04u
#define CANNM_E_INIT_FAILED     0x05u
#define CANNM_E_NETWORK_TIMEOUT 0x11u
#define CANNM_E_PARAM_POINTER   0x12u
#define CANNM_REPEAT_BIT        0x01u
#define CANNM_UNUSED_BYTE       0xffu

/* === Private Types ====================================================== */
typedef struct {
    Nm_StateType state;       /**< Updated only by main function after Init. */
    uint32 state_time;        /**< Repeat Message or Prepare Bus-Sleep time remaining. */
    uint32 network_time;      /**< Network timeout, valid only in Network Mode. */
    uint32 cycle_time;        /**< Until next transmission in a transmitting state. */
    boolean tx_disabled;      /**< Freeze the NM cycle and timeout while disabled. */
    boolean rx_disabled;      /**< Project integration policy, independent of NM transmission. */
    boolean requested;        /**< Local request, only in active mode. */
    boolean passive_start;    /**< Accepted start to consume in the next main call. */
    boolean repeat_requested; /**< A local request sets the outgoing CBV bit. */
    boolean tx_confirmed;     /**< Successful confirmation renews the network timeout. */
    boolean rx_pending;       /**< A valid NM PDU arrived since the last main call. */
    uint8 last_pdu[CANNM_PDU_CAPACITY]; /**< Owned copy of the last accepted frame. */
    boolean received;        /**< Snapshot valid until Init, independent of pending wakeup. */
    boolean received_repeat; /**< OR of RMR bits since the last main call. */
} CanNm_ChannelStateType;

typedef enum {
    CANNM_NOTICE_NONE,
    CANNM_NOTICE_START,
    CANNM_NOTICE_NETWORK,
    CANNM_NOTICE_PREPARE,
    CANNM_NOTICE_SLEEP,
    CANNM_NOTICE_TIMEOUT
} CanNm_NoticeType;

/* === Private Data ======================================================= */
#define CANNM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanNm_MemMap.h"
static CANNM_VAR_CLEARED const CanNm_ConfigType
    *cannm_config; /**< Cleared at startup; selected once. */
static CANNM_VAR_CLEARED CanNm_ChannelStateType
    cannm_state[CANNM_CHANNEL_CAPACITY]; /**< CANNM_STATE protects all fields; Init resets. */
#define CANNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanNm_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanNm.c -> CanNm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanNm.c -> CanNm_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Private Functions ================================================== */
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
static CANNM_CODE void CanNm_Report(uint8 service, uint8 error)
{
    if (error != 0u) {
        (void)Det_ReportError(CANNM_MODULE_ID, 0u, service, error);
    }
}

static CANNM_CODE uint16 CanNm_Channel(NetworkHandleType channel, uint8 *error)
{
    uint16 slot = CANNM_CHANNEL_CAPACITY;
    if (cannm_config == NULL_PTR) {
        *error = CANNM_E_UNINIT;
    } else {
        for (uint16 i = 0u; i < CANNM_CHANNEL_CAPACITY; ++i) {
            if (cannm_config->channels[i].network == channel) {
                slot = i;
                break;
            }
        }
        if (slot == CANNM_CHANNEL_CAPACITY) {
            *error = CANNM_E_INVALID_CHANNEL;
        }
    }
    return slot;
}

static CANNM_CODE Std_ReturnType CanNm_Read(NetworkHandleType network, uint8 service, uint8 *data)
{
    uint8 error = 0u;
    Std_ReturnType status = E_NOT_OK;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(network, &error);
    if (slot < CANNM_CHANNEL_CAPACITY) {
        const CanNm_ChannelConfigType *config = &cannm_config->channels[slot];
        const CanNm_ChannelStateType *state = &cannm_state[slot];
        if (data == NULL_PTR) {
            error = CANNM_E_PARAM_POINTER;
        } else if (config->nid != CANNM_PDU_OFF) {
            /* Node ID is the selected PDU access feature. User data is unsupported. */
            if (service == CANNM_SID_LOCAL_NODE) {
                *data = config->node_id;
                status = E_OK;
            } else if (state->received) {
                if (service == CANNM_SID_NODE) {
                    *data = state->last_pdu[config->nid];
                } else {
                    for (uint8 i = 0u; i < config->length; ++i) {
                        data[i] = state->last_pdu[i];
                    }
                }
                status = E_OK;
            } else {
                /* No accepted frame since initialization. */
            }
        } else {
            /* This channel has no node identifier. */
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(service, error);
    return status;
}

static CANNM_CODE boolean CanNm_ValidPosition(CanNm_PduPositionType position, uint8 length)
{
    return (position == CANNM_PDU_OFF) ||
        (((position == CANNM_PDU_BYTE_0) || (position == CANNM_PDU_BYTE_1)) &&
         ((uint8)position < length));
}

static CANNM_CODE boolean CanNm_ValidConfig(const CanNm_ConfigType *config)
{
    boolean valid = (config != NULL_PTR) && (config->channels != NULL_PTR) &&
        (config->channel_count == CANNM_CHANNEL_CAPACITY) &&
        ((config->receive_count == 0u) || (config->receive != NULL_PTR));
    for (uint16 i = 0u; (i < CANNM_CHANNEL_CAPACITY) && valid; ++i) {
        const CanNm_ChannelConfigType *channel = &config->channels[i];
        valid = (channel->length != 0u) && (channel->length <= CANNM_PDU_CAPACITY) &&
            CanNm_ValidPosition(channel->nid, channel->length) &&
            CanNm_ValidPosition(channel->cbv, channel->length);
    }
    return valid;
}

static CANNM_CODE boolean CanNm_CanRepeat(const CanNm_ChannelStateType *state)
{
    return (state->state == NM_STATE_NORMAL_OPERATION) || (state->state == NM_STATE_READY_SLEEP);
}

static CANNM_CODE Std_ReturnType CanNm_Request(NetworkHandleType channel, uint8 service)
{
    Std_ReturnType status = E_NOT_OK;
    uint8 error = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(channel, &error);
    if (slot < CANNM_CHANNEL_CAPACITY) {
        CanNm_ChannelStateType *state = &cannm_state[slot];
        if (service == CANNM_SID_PASSIVE_START) {
            if ((state->state == NM_STATE_BUS_SLEEP) ||
                (state->state == NM_STATE_PREPARE_BUS_SLEEP)) {
                state->passive_start = TRUE;
                status = E_OK;
            }
        } else if (service == CANNM_SID_REPEAT) {
            if ((!cannm_config->passive) && cannm_config->channels[slot].node_detection &&
                CanNm_CanRepeat(state)) {
                state->repeat_requested = TRUE;
                status = E_OK;
            }
        } else if (!cannm_config->passive) {
            state->requested = (service == CANNM_SID_REQUEST);
            status = E_OK;
        } else {
            /* A passive ECU cannot change local network demand. */
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(service, error);
    return status;
}

static CANNM_CODE Nm_ModeType CanNm_Mode(Nm_StateType state)
{
    Nm_ModeType mode = NM_MODE_NETWORK;
    if (state == NM_STATE_BUS_SLEEP) {
        mode = NM_MODE_BUS_SLEEP;
    } else if (state == NM_STATE_PREPARE_BUS_SLEEP) {
        mode = NM_MODE_PREPARE_BUS_SLEEP;
    } else {
        /* All other initialized states are within Network Mode. */
    }
    return mode;
}

static CANNM_CODE uint16 CanNm_ReceiveChannel(PduIdType pdu, uint8 *error)
{
    uint16 slot = CANNM_CHANNEL_CAPACITY;
    if (cannm_config == NULL_PTR) {
        *error = CANNM_E_UNINIT;
    } else {
        *error = CANNM_E_INVALID_PDUID;
        for (uint16 i = 0u; i < cannm_config->receive_count; ++i) {
            if (cannm_config->receive[i].pdu == pdu) {
                *error = 0u;
                slot = CanNm_Channel(cannm_config->receive[i].network, error);
                break;
            }
        }
    }
    return slot;
}

static CANNM_CODE boolean CanNm_Elapsed(uint32 *remaining)
{
    if (*remaining != 0u) {
        --(*remaining);
    }
    return *remaining == 0u;
}

static CANNM_CODE void CanNm_EnterRepeat(
    CanNm_ChannelStateType *state,
    const CanNm_ChannelConfigType *config)
{
    state->state = NM_STATE_REPEAT_MESSAGE;
    state->state_time = config->repeat;
    state->cycle_time = config->offset;
}

static CANNM_CODE CanNm_NoticeType
CanNm_NetworkStep(CanNm_ChannelStateType *state, const CanNm_ChannelConfigType *config)
{
    CanNm_NoticeType notice = CANNM_NOTICE_NONE;
    if (CanNm_CanRepeat(state) && (state->repeat_requested || state->received_repeat)) {
        CanNm_EnterRepeat(state, config);
    } else if (state->state == NM_STATE_REPEAT_MESSAGE) {
        if (CanNm_Elapsed(&state->state_time)) {
            state->state = state->requested ? NM_STATE_NORMAL_OPERATION : NM_STATE_READY_SLEEP;
            state->repeat_requested = FALSE;
        }
    } else if ((state->state == NM_STATE_READY_SLEEP) && state->requested) {
        state->state = NM_STATE_NORMAL_OPERATION;
        state->cycle_time = 0u;
    } else if ((state->state == NM_STATE_NORMAL_OPERATION) && !state->requested) {
        state->state = NM_STATE_READY_SLEEP;
    } else {
        /* No request or repeat timer changes the Network state. */
    }
    if (state->tx_disabled) {
        /* SWS_CanNm_00174: keep repeat time running but suspend network timeout. */
    } else if (state->rx_pending || state->tx_confirmed) {
        state->network_time = config->timeout;
    } else if (CanNm_Elapsed(&state->network_time)) {
        if (state->state == NM_STATE_READY_SLEEP) {
            state->state = NM_STATE_PREPARE_BUS_SLEEP;
            state->state_time = config->wait_sleep;
            notice = CANNM_NOTICE_PREPARE;
        } else {
            state->network_time = config->timeout;
            notice = CANNM_NOTICE_TIMEOUT;
        }
    } else {
        /* The Network Timeout Timer continues running. */
    }
    return notice;
}

static CANNM_CODE CanNm_NoticeType
CanNm_Step(CanNm_ChannelStateType *state, const CanNm_ChannelConfigType *config)
{
    CanNm_NoticeType notice = CANNM_NOTICE_NONE;
    if (CanNm_Mode(state->state) == NM_MODE_NETWORK) {
        notice = CanNm_NetworkStep(state, config);
    } else if (
        state->requested || state->passive_start ||
        ((state->state == NM_STATE_PREPARE_BUS_SLEEP) && state->rx_pending)) {
        CanNm_EnterRepeat(state, config);
        state->network_time = config->timeout;
        notice = CANNM_NOTICE_NETWORK;
    } else if (state->state == NM_STATE_PREPARE_BUS_SLEEP) {
        if (CanNm_Elapsed(&state->state_time)) {
            state->state = NM_STATE_BUS_SLEEP;
            notice = CANNM_NOTICE_SLEEP;
        }
    } else if (state->rx_pending) {
        notice = CANNM_NOTICE_START;
    } else {
        /* Bus-Sleep waits for a local start or a received PDU. */
    }
    state->passive_start = FALSE;
    state->rx_pending = FALSE;
    state->received_repeat = FALSE;
    state->tx_confirmed = FALSE;
    return notice;
}

static CANNM_CODE void CanNm_Notify(NetworkHandleType network, CanNm_NoticeType notice)
{
    switch (notice) {
        case CANNM_NOTICE_START:
            Nm_NetworkStartIndication(network);
            (void)Det_ReportRuntimeError(CANNM_MODULE_ID, 0u, CANNM_SID_RX, CANNM_E_NET_START_IND);
            break;
        case CANNM_NOTICE_NETWORK:
            Nm_NetworkMode(network);
            break;
        case CANNM_NOTICE_PREPARE:
            Nm_PrepareBusSleepMode(network);
            break;
        case CANNM_NOTICE_SLEEP:
            Nm_BusSleepMode(network);
            break;
        case CANNM_NOTICE_TIMEOUT:
            (void)Det_ReportRuntimeError(
                CANNM_MODULE_ID,
                0u,
                CANNM_SID_MAIN,
                CANNM_E_NETWORK_TIMEOUT);
            break;
        default:
            break;
    }
}

static CANNM_CODE void CanNm_TransmitPdu(const CanNm_ChannelConfigType *config, uint8 cbv)
{
    uint8 payload[CANNM_PDU_CAPACITY];
    for (uint8 i = 0u; i < config->length; ++i) {
        payload[i] = CANNM_UNUSED_BYTE;
    }
    if (config->nid != CANNM_PDU_OFF) {
        payload[config->nid] = config->node_id;
    }
    if (config->cbv != CANNM_PDU_OFF) {
        payload[config->cbv] = cbv;
    }
    const PduInfoType pdu = {payload, NULL_PTR, config->length};
    /* CanIf owns accepted requests and their confirmations. A refused periodic
     * request leaves the NM timeout in force and the cycle timer still running. */
    (void)CanIf_Transmit(config->transmit, &pdu);
}

static CANNM_CODE void CanNm_RunChannel(const CanNm_ConfigType *config, uint16 slot)
{
    const CanNm_ChannelConfigType *channel = &config->channels[slot];
    CanNm_ChannelStateType *state = &cannm_state[slot];
    SchM_Enter_CanNm_CANNM_STATE();
    const Nm_StateType previous = state->state;
    const CanNm_NoticeType notice = CanNm_Step(state, channel);
    const boolean transmitting =
        (state->state == NM_STATE_REPEAT_MESSAGE) || (state->state == NM_STATE_NORMAL_OPERATION);
    const boolean started_repeat =
        (previous != NM_STATE_REPEAT_MESSAGE) && (state->state == NM_STATE_REPEAT_MESSAGE);
    const boolean send = (!config->passive) && !state->tx_disabled && transmitting &&
        (started_repeat ? (state->cycle_time == 0u) : CanNm_Elapsed(&state->cycle_time));
    const uint8 cbv = state->repeat_requested ? CANNM_REPEAT_BIT : 0u;
    if (send) {
        state->cycle_time = channel->cycle;
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Notify(channel->network, notice);
    if (send) {
        CanNm_TransmitPdu(channel, cbv);
    }
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

/* === Public Functions & Callbacks ======================================= */
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_CODE void CanNm_Init(const CanNm_ConfigType *cannmConfigPtr)
{
    if (!CanNm_ValidConfig(cannmConfigPtr)) {
        CanNm_Report(CANNM_SID_INIT, CANNM_E_INIT_FAILED);
    } else {
        SchM_Enter_CanNm_CANNM_STATE();
        for (uint16 i = 0u; i < CANNM_CHANNEL_CAPACITY; ++i) {
            cannm_state[i] = (CanNm_ChannelStateType){.state = NM_STATE_BUS_SLEEP};
        }
        cannm_config = cannmConfigPtr;
        SchM_Exit_CanNm_CANNM_STATE();
    }
}

CANNM_CODE Std_ReturnType CanNm_PassiveStartUp(NetworkHandleType nmChannelHandle)
{
    return CanNm_Request(nmChannelHandle, CANNM_SID_PASSIVE_START);
}

CANNM_CODE Std_ReturnType CanNm_NetworkRequest(NetworkHandleType nmChannelHandle)
{
    return CanNm_Request(nmChannelHandle, CANNM_SID_REQUEST);
}

CANNM_CODE Std_ReturnType CanNm_NetworkRelease(NetworkHandleType nmChannelHandle)
{
    return CanNm_Request(nmChannelHandle, CANNM_SID_RELEASE);
}

CANNM_CODE Std_ReturnType
CanNm_GetLocalNodeIdentifier(NetworkHandleType nmChannelHandle, uint8 *nmNodeIdPtr)
{
    return CanNm_Read(nmChannelHandle, CANNM_SID_LOCAL_NODE, nmNodeIdPtr);
}

CANNM_CODE Std_ReturnType
CanNm_GetNodeIdentifier(NetworkHandleType nmChannelHandle, uint8 *nmNodeIdPtr)
{
    return CanNm_Read(nmChannelHandle, CANNM_SID_NODE, nmNodeIdPtr);
}

CANNM_CODE Std_ReturnType CanNm_GetPduData(NetworkHandleType nmChannelHandle, uint8 *nmPduDataPtr)
{
    return CanNm_Read(nmChannelHandle, CANNM_SID_PDU, nmPduDataPtr);
}

CANNM_CODE Std_ReturnType CanNm_RepeatMessageRequest(NetworkHandleType nmChannelHandle)
{
    return CanNm_Request(nmChannelHandle, CANNM_SID_REPEAT);
}

CANNM_CODE Std_ReturnType
CanNm_GetState(NetworkHandleType nmChannelHandle, Nm_StateType *nmStatePtr, Nm_ModeType *nmModePtr)
{
    uint8 error = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(nmChannelHandle, &error);
    if (slot < CANNM_CHANNEL_CAPACITY) {
        if ((nmStatePtr == NULL_PTR) || (nmModePtr == NULL_PTR)) {
            error = CANNM_E_PARAM_POINTER;
        } else {
            *nmStatePtr = cannm_state[slot].state;
            *nmModePtr = CanNm_Mode(*nmStatePtr);
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(CANNM_SID_GET_STATE, error);
    return (error == 0u) ? E_OK : E_NOT_OK;
}

CANNM_CODE void CanNm_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr)
{
    uint8 error = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_ReceiveChannel(RxPduId, &error);
    if (slot < CANNM_CHANNEL_CAPACITY) {
        const CanNm_ChannelConfigType *config = &cannm_config->channels[slot];
        CanNm_ChannelStateType *state = &cannm_state[slot];
        if ((PduInfoPtr == NULL_PTR) || (PduInfoPtr->SduDataPtr == NULL_PTR)) {
            error = CANNM_E_PARAM_POINTER;
        } else if (state->rx_disabled) {
            /* Project 0x28 policy: no wakeup, timer refresh or repeat from this frame. */
        } else if (PduInfoPtr->SduLength == config->length) {
            const uint8 cbv = (uint8)config->cbv;
            for (uint8 i = 0u; i < config->length; ++i) {
                state->last_pdu[i] = PduInfoPtr->SduDataPtr[i];
            }
            state->received = TRUE;
            state->rx_pending = TRUE;
            if (config->node_detection && (config->cbv != CANNM_PDU_OFF) &&
                (cbv < config->length) &&
                ((PduInfoPtr->SduDataPtr[cbv] & CANNM_REPEAT_BIT) != 0u)) {
                state->received_repeat = TRUE;
            }
        } else {
            /* Exact NM payload length is part of the selected route. */
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(CANNM_SID_RX, error);
}

CANNM_CODE void CanNm_TxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    uint8 error = CANNM_E_INVALID_PDUID;
    boolean failed = FALSE;
    NetworkHandleType network = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    if (cannm_config == NULL_PTR) {
        error = CANNM_E_UNINIT;
    } else if (!cannm_config->passive) {
        for (uint16 i = 0u; i < CANNM_CHANNEL_CAPACITY; ++i) {
            if (cannm_config->channels[i].confirmation == TxPduId) {
                CanNm_ChannelStateType *state = &cannm_state[i];
                state->tx_confirmed = state->tx_confirmed || (result == E_OK);
                failed = result != E_OK;
                network = cannm_config->channels[i].network;
                error = 0u;
                break;
            }
        }
    } else {
        /* Passive mode owns no transmit handles. */
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(CANNM_SID_TX_CONFIRM, error);
    if (failed) {
        Nm_TxTimeoutException(network);
    }
}

CANNM_CODE boolean CanNm_ConfirmationId(PduIdType id, PduIdType *confirmation)
{
    boolean found = FALSE;
    SchM_Enter_CanNm_CANNM_STATE();
    if ((confirmation != NULL_PTR) && (cannm_config != NULL_PTR) && (!cannm_config->passive)) {
        for (uint16 i = 0u; i < CANNM_CHANNEL_CAPACITY; ++i) {
            const CanNm_ChannelConfigType *channel = &cannm_config->channels[i];
            if (channel->transmit == id) {
                *confirmation = channel->confirmation;
                found = TRUE;
                break;
            }
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    return found;
}

CANNM_CODE void CanNm_MainFunction(void)
{
    SchM_Enter_CanNm_CANNM_STATE();
    const CanNm_ConfigType *config = cannm_config;
    SchM_Exit_CanNm_CANNM_STATE();
    if (config == NULL_PTR) {
        CanNm_Report(CANNM_SID_MAIN, CANNM_E_UNINIT);
    } else {
        for (uint16 i = 0u; i < CANNM_CHANNEL_CAPACITY; ++i) {
            CanNm_RunChannel(config, i);
        }
    }
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"
#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
static CANNM_CODE Std_ReturnType CanNm_Control(NetworkHandleType network, boolean disabled)
{
    Std_ReturnType result = E_NOT_OK;
    uint8 error = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(network, &error);
    if (slot < CANNM_CHANNEL_CAPACITY) {
        CanNm_ChannelStateType *state = &cannm_state[slot];
        if ((CanNm_Mode(state->state) == NM_MODE_NETWORK) && (disabled || state->tx_disabled)) {
            state->tx_disabled = disabled;
            state->cycle_time = 0u;
            state->network_time = cannm_config->channels[slot].timeout;
            result = E_OK;
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(disabled ? 0x04u : 0x05u, error);
    return result;
}

CANNM_CODE void CanNm_SetRxDisabled(NetworkHandleType network, boolean disabled)
{
    uint8 error = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(network, &error);
    if (slot < CANNM_CHANNEL_CAPACITY) {
        cannm_state[slot].rx_disabled = disabled;
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(CANNM_SID_RX, error);
}

CANNM_CODE Std_ReturnType CanNm_DisableCommunication(NetworkHandleType nmChannelHandle)
{
    return CanNm_Control(nmChannelHandle, TRUE);
}

CANNM_CODE Std_ReturnType CanNm_EnableCommunication(NetworkHandleType nmChannelHandle)
{
    return CanNm_Control(nmChannelHandle, FALSE);
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"
#endif
