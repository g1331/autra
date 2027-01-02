/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanNm.c
 *  @module    CanNm  (BSW / Communication)
 *  @brief     CanNm channel timing, wake-up, repeat requests and cyclic
 *             transmission.
 *  @details   CANNM_STATE serializes channel state and cyclic transmission
 *             decisions.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanNm.h"
#include "Bsw_ProfileConfig.h"
#include "CanNm_Cfg.h"
#include "LSduR_CanNm.h"
#include "CanSM_CanIf.h"
#include "PduR_CanNm.h"
#include "Det.h"
#include "SchM_CanNm.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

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
#if !defined(LSDUR_AR_RELEASE_MAJOR_VERSION) || !defined(LSDUR_AR_RELEASE_MINOR_VERSION)
#error "CanNm.c -> LSduR_CanNm.h: missing AUTOSAR release"
#elif (LSDUR_AR_RELEASE_MAJOR_VERSION != 4U) || (LSDUR_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanNm.c -> LSduR_CanNm.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANSM_AR_RELEASE_MAJOR_VERSION) || !defined(CANSM_AR_RELEASE_MINOR_VERSION)
#error "CanNm.c -> CanSM_CanIf.h: missing AUTOSAR release"
#elif (CANSM_AR_RELEASE_MAJOR_VERSION != 4U) || (CANSM_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanNm.c -> CanSM_CanIf.h: incompatible AUTOSAR release"
#endif
#if !defined(PDUR_AR_RELEASE_MAJOR_VERSION) || !defined(PDUR_AR_RELEASE_MINOR_VERSION)
#error "CanNm.c -> PduR_CanNm.h: missing AUTOSAR release"
#elif (PDUR_AR_RELEASE_MAJOR_VERSION != 4U) || (PDUR_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanNm.c -> PduR_CanNm.h: incompatible AUTOSAR release"
#endif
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

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define CANNM_SID_SET_USER       0x04u
#define CANNM_SID_GET_USER       0x05u
#define CANNM_SID_DEINIT         0x10u
#define CANNM_SID_TRIGGER        0x41u
#define CANNM_E_NOT_IN_BUS_SLEEP 0x13u
#define CANNM_ACTIVE_BIT         0x10u
#define CANNM_READY_BIT          0x08u
#define CANNM_PNI_BIT            0x40u
#define CANNM_SID_INIT           0x00u
#define CANNM_SID_PASSIVE_START  0x01u
#define CANNM_SID_REQUEST        0x02u
#define CANNM_SID_RELEASE        0x03u
#define CANNM_SID_NODE           0x06u
#define CANNM_SID_LOCAL_NODE     0x07u
#define CANNM_SID_PDU            0x0au
#define CANNM_SID_REPEAT         0x08u
#define CANNM_SID_GET_STATE      0x0bu
#define CANNM_SID_MAIN           0x13u
#define CANNM_SID_TX_CONFIRM     0x40u
#define CANNM_SID_RX             0x42u
#define CANNM_E_UNINIT           0x01u
#define CANNM_E_INVALID_CHANNEL  0x02u
#define CANNM_E_INVALID_PDUID    0x03u
#define CANNM_E_NET_START_IND    0x04u
#define CANNM_E_INIT_FAILED      0x05u
#define CANNM_E_NETWORK_TIMEOUT  0x11u
#define CANNM_E_PARAM_POINTER    0x12u
#define CANNM_REPEAT_BIT         0x01u
#define CANNM_UNUSED_BYTE        0xffu

#if (NM_CAR_WAKE_UP_RX_ENABLED == STD_ON)
#define CANNM_CAR_WAKE_UP_INDICATION Nm_CarWakeUpIndication
#else
#define CANNM_CAR_WAKE_UP_INDICATION(network) ((void)(network))
#endif
#if (NM_TX_TIMEOUT_EXCEPTION_ENABLED == STD_ON)
#define CANNM_TX_TIMEOUT_EXCEPTION Nm_TxTimeoutException
#else
#define CANNM_TX_TIMEOUT_EXCEPTION(network) ((void)(network))
#endif
#if (NM_REMOTE_SLEEP_IND_ENABLED == STD_ON)
#define CANNM_REMOTE_SLEEP_INDICATION   Nm_RemoteSleepIndication
#define CANNM_REMOTE_SLEEP_CANCELLATION Nm_RemoteSleepCancellation
#else
#define CANNM_REMOTE_SLEEP_INDICATION(network)   ((void)(network))
#define CANNM_REMOTE_SLEEP_CANCELLATION(network) ((void)(network))
#endif
#if (NM_COORDINATOR_SYNC_SUPPORT == STD_ON)
#define CANNM_COORD_READY_TO_SLEEP_INDICATION   Nm_CoordReadyToSleepIndication
#define CANNM_COORD_READY_TO_SLEEP_CANCELLATION Nm_CoordReadyToSleepCancellation
#else
#define CANNM_COORD_READY_TO_SLEEP_INDICATION(network)   ((void)(network))
#define CANNM_COORD_READY_TO_SLEEP_CANCELLATION(network) ((void)(network))
#endif
#if (NM_PARTIAL_NETWORK_SUPPORT_ENABLED == STD_ON)
#define CANNM_PNC_BIT_VECTOR_RX_INDICATION   Nm_PncBitVectorRxIndication
#define CANNM_PNC_BIT_VECTOR_TX_INDICATION   Nm_PncBitVectorTxIndication
#define CANNM_PNC_BIT_VECTOR_TX_CONFIRMATION Nm_PncBitVectorTxConfirmation
#else
#define CANNM_PNC_BIT_VECTOR_RX_INDICATION   CanNm_Prv_IgnorePnRx
#define CANNM_PNC_BIT_VECTOR_TX_INDICATION   CanNm_Prv_IgnorePnTx
#define CANNM_PNC_BIT_VECTOR_TX_CONFIRMATION CanNm_Prv_IgnorePnConfirmation
#endif

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    Nm_StateType state;                        /**< Updated only by main function after Init. */
    uint32       state_time;                   /**< Repeat Message or Prepare Bus-Sleep time remaining. */
    uint32       network_time;                 /**< Network timeout, valid only in Network Mode. */
    uint32       cycle_time;                   /**< Until next transmission in a transmitting state. */
    boolean      tx_disabled;                  /**< Freeze the NM cycle and timeout while disabled. */
    boolean      rx_disabled;                  /**< Project integration policy, independent of NM transmission. */
    boolean      requested;                    /**< Local request, only in active mode. */
    boolean      passive_start;                /**< Accepted start to consume in the next main call. */
    boolean      repeat_requested;             /**< A local request sets the outgoing CBV bit. */
    boolean      tx_confirmed;                 /**< Successful confirmation renews the network timeout. */
    boolean      rx_pending;                   /**< A valid NM PDU arrived since the last main call. */
    uint8        last_pdu[CANNM_PDU_CAPACITY]; /**< Owned copy of the last accepted frame. */
    boolean      received;                     /**< Snapshot valid until Init, independent of pending wakeup. */
    boolean      received_repeat;              /**< OR of RMR bits since the last main call. */
    uint8        outgoing[CANNM_PDU_CAPACITY]; /**< Current frame, including user bytes. */
    uint8        burst;                        /**< Remaining successful immediate requests. */
    uint32       outstanding;                  /**< Accepted requests awaiting completion. */
    uint8        pn_sent;                      /**< Latest vector awaiting confirmation. */
    uint32       deadline;                     /**< Remaining confirmation ticks, zero when stopped. */
    uint32       silence;                      /**< Remaining remote sleep ticks. */
    boolean      active;                       /**< Network entered through local demand. */
    boolean      remote;                       /**< Remote sleep has been indicated. */
    boolean      ready;                        /**< Local coordinator bit. */
    boolean      peer_ready;                   /**< Last indicated remote coordinator bit. */
    boolean      pn_available;                 /**< Transceiver filtering confirmed. */
    boolean      restart;                      /**< New network request restarts an active sequence. */
} CanNm_ChannelStateType;

typedef enum
{
    CANNM_NOTICE_NONE,
    CANNM_NOTICE_START,
    CANNM_NOTICE_NETWORK,
    CANNM_NOTICE_PREPARE,
    CANNM_NOTICE_SLEEP,
    CANNM_NOTICE_TIMEOUT
} CanNm_NoticeType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define CANNM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanNm_MemMap.h"
static CANNM_SEC_VAR_CLEARED const CanNm_ConfigType *cannm_config; /**< Cleared at startup; selected once. */
static CANNM_SEC_VAR_CLEARED CanNm_ChannelStateType
    cannm_state[CANNM_CHANNEL_CAPACITY]; /**< CANNM_STATE protects all fields; Init resets. */
#define CANNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "CanNm_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanNm.c -> CanNm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanNm.c -> CanNm_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#if !(NM_PARTIAL_NETWORK_SUPPORT_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
static CANNM_SEC_CODE void
CanNm_Prv_IgnorePnRx(NetworkHandleType network, const uint8 *vector, boolean *relevant)
{
    (void)network;
    (void)vector;
    (void)relevant;
}

static CANNM_SEC_CODE void
CanNm_Prv_IgnorePnTx(NetworkHandleType network, uint8 *vector)
{
    (void)network;
    (void)vector;
}

static CANNM_SEC_CODE void
CanNm_Prv_IgnorePnConfirmation(NetworkHandleType network, const uint8 *vector, Std_ReturnType result)
{
    (void)network;
    (void)vector;
    (void)result;
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"
#endif

#if (CANNM_DEV_ERROR_DETECT == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
static CANNM_SEC_CODE void
CanNm_Report(uint8 service, uint8 error)
{
    if (error != 0u)
    {
        (void)Det_ReportError(CANNM_MODULE_ID, 0u, service, error);
    }
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#else
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
static CANNM_SEC_CODE void
CanNm_Report(uint8 service, uint8 error)
{
    (void)service;
    (void)error;
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
static CANNM_SEC_CODE uint16
CanNm_Channel(NetworkHandleType channel, uint8 *error)
{
    uint16 slot = CANNM_CHANNEL_CAPACITY;
    if (cannm_config == NULL_PTR)
    {
        *error = CANNM_E_UNINIT;
    }
    else
    {
        for (uint16 i = 0u; i < CANNM_CHANNEL_CAPACITY; ++i)
        {
            if (cannm_config->channels[i].network == channel)
            {
                slot = i;
                break;
            }
        }
        if (slot == CANNM_CHANNEL_CAPACITY)
        {
            *error = CANNM_E_INVALID_CHANNEL;
        }
    }
    return slot;
}

static CANNM_SEC_CODE Std_ReturnType
CanNm_Read(NetworkHandleType network, uint8 service, uint8 *data)
{
    uint8          error  = 0u;
    Std_ReturnType status = E_NOT_OK;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(network, &error);
    if (slot < CANNM_CHANNEL_CAPACITY)
    {
        const CanNm_ChannelConfigType *config = &cannm_config->channels[slot];
        const CanNm_ChannelStateType  *state  = &cannm_state[slot];
        if (data == NULL_PTR)
        {
            error = CANNM_E_PARAM_POINTER;
        }
        else if (service == CANNM_SID_GET_USER)
        {
            if (state->received && (config->user_length != 0u))
            {
                for (uint8 i = 0u; i < config->user_length; ++i)
                {
                    data[i] = state->last_pdu[config->user_offset + i];
                }
                status = E_OK;
            }
        }
        else if ((config->nid != CANNM_PDU_OFF) || ((service == CANNM_SID_PDU) && (config->user_length != 0u)))
        {
            if (service == CANNM_SID_LOCAL_NODE)
            {
                *data  = config->node_id;
                status = E_OK;
            }
            else if (state->received)
            {
                if (service == CANNM_SID_NODE)
                {
                    *data = state->last_pdu[config->nid];
                }
                else
                {
                    for (uint8 i = 0u; i < config->length; ++i)
                    {
                        data[i] = state->last_pdu[i];
                    }
                }
                status = E_OK;
            }
            else
            {
                /* No accepted frame since initialization. */
            }
        }
        else
        {
            /* This channel has no node identifier. */
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(service, error);
    return status;
}

static CANNM_SEC_CODE boolean
CanNm_ValidPosition(CanNm_PduPositionType position, uint8 length)
{
    return (position == CANNM_PDU_OFF) ||
        (((position == CANNM_PDU_BYTE_0) || (position == CANNM_PDU_BYTE_1)) && ((uint8)position < length));
}

static CANNM_SEC_CODE boolean
CanNm_ValidConfig(const CanNm_ConfigType *config)
{
    boolean valid = (config != NULL_PTR) && (config->channels != NULL_PTR) &&
        (config->channel_count == CANNM_CHANNEL_CAPACITY) &&
        ((config->receive_count == 0u) || (config->receive != NULL_PTR));
    for (uint16 i = 0u; (i < CANNM_CHANNEL_CAPACITY) && valid; ++i)
    {
        const CanNm_ChannelConfigType *channel = &config->channels[i];
        valid = (channel->pn_length <= 1u) && ((channel->pn_length == 0u) || (channel->cbv != CANNM_PDU_OFF)) &&
            (channel->length != 0u) && (channel->length <= CANNM_PDU_CAPACITY) &&
            ((channel->user_offset + channel->user_length + channel->pn_length) <= channel->length) &&
            ((channel->wake_mask == 0u) || (channel->wake_byte < channel->length)) &&
            ((!channel->filter_wake) || (channel->nid != CANNM_PDU_OFF)) &&
            CanNm_ValidPosition(channel->nid, channel->length) && CanNm_ValidPosition(channel->cbv, channel->length);
    }
    return valid;
}

static CANNM_SEC_CODE boolean
CanNm_CanRepeat(const CanNm_ChannelStateType *state)
{
    return (state->state == NM_STATE_NORMAL_OPERATION) || (state->state == NM_STATE_READY_SLEEP);
}

static CANNM_SEC_CODE Std_ReturnType
CanNm_Request(NetworkHandleType channel, uint8 service)
{
    Std_ReturnType status = E_NOT_OK;
    uint8          error  = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(channel, &error);
    if (slot < CANNM_CHANNEL_CAPACITY)
    {
        CanNm_ChannelStateType *state = &cannm_state[slot];
        if (service == CANNM_SID_PASSIVE_START)
        {
            if ((state->state == NM_STATE_BUS_SLEEP) || (state->state == NM_STATE_PREPARE_BUS_SLEEP))
            {
                state->passive_start = TRUE;
                status               = E_OK;
            }
        }
        else if (service == CANNM_SID_REPEAT)
        {
            if ((!cannm_config->passive) && cannm_config->channels[slot].node_detection && CanNm_CanRepeat(state))
            {
                state->repeat_requested = TRUE;
                status                  = E_OK;
            }
        }
        else if (!cannm_config->passive)
        {
            state->requested = (service == CANNM_SID_REQUEST);
            state->restart   = state->requested && cannm_config->channels[slot].multiple;
            status           = E_OK;
        }
        else
        {
            /* A passive ECU cannot change local network demand. */
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(service, error);
    return status;
}

static CANNM_SEC_CODE Nm_ModeType
CanNm_Mode(Nm_StateType state)
{
    Nm_ModeType mode = NM_MODE_NETWORK;
    if (state == NM_STATE_BUS_SLEEP)
    {
        mode = NM_MODE_BUS_SLEEP;
    }
    else if (state == NM_STATE_PREPARE_BUS_SLEEP)
    {
        mode = NM_MODE_PREPARE_BUS_SLEEP;
    }
    else
    {
        /* All other initialized states are within Network Mode. */
    }
    return mode;
}

static CANNM_SEC_CODE uint16
CanNm_ReceiveChannel(PduIdType pdu, uint8 *error)
{
    uint16 slot = CANNM_CHANNEL_CAPACITY;
    if (cannm_config == NULL_PTR)
    {
        *error = CANNM_E_UNINIT;
    }
    else
    {
        *error = CANNM_E_INVALID_PDUID;
        for (uint16 i = 0u; i < cannm_config->receive_count; ++i)
        {
            if (cannm_config->receive[i].pdu == pdu)
            {
                *error = 0u;
                slot   = CanNm_Channel(cannm_config->receive[i].network, error);
                break;
            }
        }
    }
    return slot;
}

static CANNM_SEC_CODE boolean
CanNm_Elapsed(uint32 *remaining)
{
    if (*remaining != 0u)
    {
        --(*remaining);
    }
    return *remaining == 0u;
}

static CANNM_SEC_CODE void
CanNm_EnterRepeat(CanNm_ChannelStateType *state, const CanNm_ChannelConfigType *config)
{
    state->state         = NM_STATE_REPEAT_MESSAGE;
    state->state_time    = config->repeat;
    const boolean waking = (state->network_time == 0u) || state->restart;
    state->burst         = (waking && state->requested) ? config->immediate : 0u;
    state->cycle_time    = (state->burst > 0u) ? 0u : config->offset;
}

static CANNM_SEC_CODE CanNm_NoticeType
CanNm_NetworkStep(CanNm_ChannelStateType *state, const CanNm_ChannelConfigType *config)
{
    CanNm_NoticeType notice = CANNM_NOTICE_NONE;
    if (state->restart || (CanNm_CanRepeat(state) && (state->repeat_requested || state->received_repeat)))
    {
        CanNm_EnterRepeat(state, config);
    }
    else if (state->state == NM_STATE_REPEAT_MESSAGE)
    {
        if (CanNm_Elapsed(&state->state_time))
        {
            state->state            = state->requested ? NM_STATE_NORMAL_OPERATION : NM_STATE_READY_SLEEP;
            state->repeat_requested = FALSE;
        }
    }
    else if ((state->state == NM_STATE_READY_SLEEP) && state->requested)
    {
        state->state      = NM_STATE_NORMAL_OPERATION;
        state->cycle_time = 0u;
    }
    else if ((state->state == NM_STATE_NORMAL_OPERATION) && !state->requested)
    {
        state->state = NM_STATE_READY_SLEEP;
    }
    else
    {
        /* No request or repeat timer changes the Network state. */
    }
    if (state->tx_disabled)
    {
        /* SWS_CanNm_00174: keep repeat time running but suspend network timeout. */
    }
    else if (state->rx_pending || state->tx_confirmed)
    {
        state->network_time = config->timeout;
    }
    else if (CanNm_Elapsed(&state->network_time))
    {
        if (state->state == NM_STATE_READY_SLEEP)
        {
            state->state      = NM_STATE_PREPARE_BUS_SLEEP;
            state->state_time = config->wait_sleep;
            notice            = CANNM_NOTICE_PREPARE;
        }
        else
        {
            state->network_time = config->timeout;
            notice              = CANNM_NOTICE_TIMEOUT;
        }
    }
    else
    {
        /* The Network Timeout Timer continues running. */
    }
    return notice;
}

static CANNM_SEC_CODE CanNm_NoticeType
CanNm_Step(CanNm_ChannelStateType *state, const CanNm_ChannelConfigType *config)
{
    CanNm_NoticeType notice = CANNM_NOTICE_NONE;
    if (CanNm_Mode(state->state) == NM_MODE_NETWORK)
    {
        notice = CanNm_NetworkStep(state, config);
    }
    else if (
        state->requested || state->passive_start || ((state->state == NM_STATE_PREPARE_BUS_SLEEP) && state->rx_pending))
    {
        const boolean restart = (state->state == NM_STATE_PREPARE_BUS_SLEEP) && state->requested && config->restart;
        state->active         = state->requested && config->active_bit;
        state->network_time   = 0u;
        CanNm_EnterRepeat(state, config);
        if (restart)
        {
            state->cycle_time = 0u;
        }
        state->network_time = config->timeout;
        notice              = CANNM_NOTICE_NETWORK;
    }
    else if (state->state == NM_STATE_PREPARE_BUS_SLEEP)
    {
        if (CanNm_Elapsed(&state->state_time))
        {
            state->state = NM_STATE_BUS_SLEEP;
            notice       = CANNM_NOTICE_SLEEP;
        }
    }
    else
    {
        /* Bus-Sleep waits for a local start or a received PDU. */
    }
    state->restart         = FALSE;
    state->passive_start   = FALSE;
    state->rx_pending      = FALSE;
    state->received_repeat = FALSE;
    state->tx_confirmed    = FALSE;
    return notice;
}

static CANNM_SEC_CODE void
CanNm_Notify(NetworkHandleType network, CanNm_NoticeType notice)
{
    switch (notice)
    {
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
            (void)Det_ReportRuntimeError(CANNM_MODULE_ID, 0u, CANNM_SID_MAIN, CANNM_E_NETWORK_TIMEOUT);
            break;
        default:
            break;
    }
}

static CANNM_SEC_CODE uint8
CanNm_ControlBits(const CanNm_ChannelStateType *state, const CanNm_ChannelConfigType *channel)
{
    uint8 bits = state->repeat_requested ? CANNM_REPEAT_BIT : 0u;
    if (state->active)
    {
        bits |= CANNM_ACTIVE_BIT;
    }
    if (state->ready)
    {
        bits |= CANNM_READY_BIT;
    }
    if (channel->pn_length != 0u)
    {
        bits |= CANNM_PNI_BIT;
    }
    return bits;
}

static CANNM_SEC_CODE void
CanNm_Fetch(const CanNm_ChannelConfigType *channel, uint16 slot)
{
    if (channel->com_user)
    {
        uint8                bytes[CANNM_PDU_CAPACITY];
        PduInfoType          info   = {bytes, NULL_PTR, channel->user_length};
        const Std_ReturnType status = PduR_CanNmTriggerTransmit(channel->user_pdu, &info);
        if ((status == E_OK) && (info.SduLength == channel->user_length))
        {
            SchM_Enter_CanNm_CANNM_STATE();
            for (uint8 i = 0u; i < channel->user_length; ++i)
            {
                cannm_state[slot].outgoing[channel->user_offset + i] = bytes[i];
            }
            SchM_Exit_CanNm_CANNM_STATE();
        }
    }
}

static CANNM_SEC_CODE Std_ReturnType
CanNm_TransmitPdu(const CanNm_ChannelConfigType *channel, uint16 slot)
{
    CanNm_Fetch(channel, slot);
    uint8 payload[CANNM_PDU_CAPACITY];
    uint8 vector = 0u;
    if (channel->pn_length != 0u)
    {
        CANNM_PNC_BIT_VECTOR_TX_INDICATION(channel->network, &vector);
    }
    CanNm_ChannelStateType *state = &cannm_state[slot];
    SchM_Enter_CanNm_CANNM_STATE();
    const boolean allowed =
        (cannm_config != NULL_PTR) && !state->tx_disabled && (CanNm_Mode(state->state) == NM_MODE_NETWORK);
    if (allowed)
    {
        if (channel->cbv != CANNM_PDU_OFF)
        {
            state->outgoing[channel->cbv] = CanNm_ControlBits(state, channel);
        }
        if (channel->pn_length != 0u)
        {
            state->pn_sent                        = vector;
            state->outgoing[channel->length - 1u] = vector;
        }
        for (uint8 i = 0u; i < channel->length; ++i)
        {
            payload[i] = state->outgoing[i];
        }
        if (!channel->immediate_confirmation)
        {
            ++state->outstanding;
            state->deadline = channel->message_timeout;
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    Std_ReturnType status = E_NOT_OK;
    if (allowed)
    {
        const PduInfoType pdu = {payload, NULL_PTR, channel->length};
        status                = LSduR_CanNmTransmit(channel->transmit, &pdu);
        if (channel->com_user && channel->immediate_confirmation && (status == E_OK))
        {
            PduR_CanNmTxConfirmation(channel->user_pdu, status);
        }
        if ((channel->pn_length != 0u) && ((status != E_OK) || channel->immediate_confirmation))
        {
            CANNM_PNC_BIT_VECTOR_TX_CONFIRMATION(channel->network, &vector, status);
        }
        SchM_Enter_CanNm_CANNM_STATE();
        if (status == E_OK)
        {
            if (channel->immediate_confirmation)
            {
                state->tx_confirmed = TRUE;
            }
        }
        else if (!channel->immediate_confirmation && (state->outstanding != 0u))
        {
            --state->outstanding;
            if (state->outstanding == 0u)
            {
                state->deadline = 0u;
            }
        }
        else
        {
            /* No unconfirmed admission to undo. */
        }
        SchM_Exit_CanNm_CANNM_STATE();
    }
    return status;
}

static CANNM_SEC_CODE boolean
CanNm_Cycle(CanNm_ChannelStateType *state, const CanNm_ChannelConfigType *channel, boolean entered)
{
    boolean send = FALSE;
    if (!state->tx_disabled &&
        ((state->state == NM_STATE_REPEAT_MESSAGE) || (state->state == NM_STATE_NORMAL_OPERATION)))
    {
        if (!entered && (state->cycle_time != 0u))
        {
            --state->cycle_time;
        }
        send = state->cycle_time == 0u;
        if (send)
        {
            state->cycle_time = channel->cycle;
        }
    }
    else
    {
        state->cycle_time = 0u;
        state->burst      = 0u;
    }
    return send;
}

static CANNM_SEC_CODE boolean
CanNm_RemoteSleep(CanNm_ChannelStateType *state, const CanNm_ChannelConfigType *channel, Nm_StateType previous)
{
    boolean indicate = FALSE;
    if ((state->state == NM_STATE_NORMAL_OPERATION) && !state->tx_disabled && (channel->remote != 0u))
    {
        if (previous != state->state)
        {
            state->silence = channel->remote;
        }
        else if (!state->remote)
        {
            indicate      = CanNm_Elapsed(&state->silence);
            state->remote = indicate;
        }
        else
        {
            /* Wait for traffic or a repeat request. */
        }
    }
    return indicate;
}

static CANNM_SEC_CODE void
CanNm_RunChannel(const CanNm_ConfigType *config, uint16 slot)
{
    const CanNm_ChannelConfigType *channel = &config->channels[slot];
    CanNm_ChannelStateType        *state   = &cannm_state[slot];
    SchM_Enter_CanNm_CANNM_STATE();
    const Nm_StateType     previous = state->state;
    const boolean          restart  = state->restart;
    const CanNm_NoticeType notice   = CanNm_Step(state, channel);
    const boolean          entered =
        restart || ((previous != NM_STATE_REPEAT_MESSAGE) && (state->state == NM_STATE_REPEAT_MESSAGE));
    const boolean cancel = entered && state->remote;
    if (entered || (notice == CANNM_NOTICE_PREPARE))
    {
        state->remote     = FALSE;
        state->peer_ready = FALSE;
        if (notice == CANNM_NOTICE_PREPARE)
        {
            state->active       = FALSE;
            state->ready        = FALSE;
            state->pn_available = FALSE;
        }
    }
    const boolean indicate = CanNm_RemoteSleep(state, channel, previous);
    boolean       expired  = FALSE;
    if (state->deadline != 0u)
    {
        expired = CanNm_Elapsed(&state->deadline);
        if (expired)
        {
            state->outstanding = 0u;
        }
    }
    const boolean send = CanNm_Cycle(state, channel, entered);
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Notify(channel->network, notice);
    if (expired)
    {
        CANNM_TX_TIMEOUT_EXCEPTION(channel->network);
        CanSM_TxTimeoutException(channel->network);
    }
    if (cancel)
    {
        CANNM_REMOTE_SLEEP_CANCELLATION(channel->network);
    }
    if (indicate)
    {
        CANNM_REMOTE_SLEEP_INDICATION(channel->network);
    }
    if (send && !config->passive)
    {
        const Std_ReturnType status = CanNm_TransmitPdu(channel, slot);
        SchM_Enter_CanNm_CANNM_STATE();
        if (state->burst != 0u)
        {
            if (status == E_OK)
            {
                --state->burst;
                state->cycle_time = (state->burst == 0u) ? channel->cycle : channel->fast_cycle;
            }
            else
            {
                state->cycle_time = 1u;
            }
        }
        SchM_Exit_CanNm_CANNM_STATE();
    }
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#if (CANNM_BUS_SYNCHRONIZATION_ENABLED == STD_ON) || (CANNM_COORDINATOR_SYNC_SUPPORT == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
static CANNM_SEC_CODE Std_ReturnType
CanNm_Single(NetworkHandleType network, boolean ready, boolean synchronize)
{
    uint8                          error = 0u;
    const CanNm_ChannelConfigType *send  = NULL_PTR;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(network, &error);
    if ((slot < CANNM_CHANNEL_CAPACITY) && !cannm_config->passive)
    {
        const CanNm_ChannelConfigType *channel = &cannm_config->channels[slot];
        CanNm_ChannelStateType        *state   = &cannm_state[slot];
        if (!state->tx_disabled && (CanNm_Mode(state->state) == NM_MODE_NETWORK) &&
            (synchronize ? channel->synchronize : channel->coordinator))
        {
            if (!synchronize)
            {
                state->ready = ready;
            }
            send = channel;
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(synchronize ? 0xc0u : 0x17u, error);
    return (send == NULL_PTR) ? E_NOT_OK : CanNm_TransmitPdu(send, slot);
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE void
CanNm_Init(const CanNm_ConfigType *cannmConfigPtr)
{
    if (!CanNm_ValidConfig(cannmConfigPtr))
    {
        CanNm_Report(CANNM_SID_INIT, CANNM_E_INIT_FAILED);
    }
    else
    {
        SchM_Enter_CanNm_CANNM_STATE();
        for (uint16 i = 0u; i < CANNM_CHANNEL_CAPACITY; ++i)
        {
            CanNm_ChannelStateType        *state   = &cannm_state[i];
            const CanNm_ChannelConfigType *channel = &cannmConfigPtr->channels[i];
            *state                                 = (CanNm_ChannelStateType){.state = NM_STATE_BUS_SLEEP};
            for (uint8 j = 0u; j < channel->length; ++j)
            {
                state->outgoing[j] = CANNM_UNUSED_BYTE;
            }
            if (channel->nid != CANNM_PDU_OFF)
            {
                state->outgoing[channel->nid] = channel->node_id;
            }
            if (channel->cbv != CANNM_PDU_OFF)
            {
                state->outgoing[channel->cbv] = 0u;
            }
            for (uint8 j = 0u; j < channel->pn_length; ++j)
            {
                state->outgoing[channel->length - 1u - j] = 0u;
            }
        }
        cannm_config = cannmConfigPtr;
        SchM_Exit_CanNm_CANNM_STATE();
    }
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#if (CANNM_BUS_SYNCHRONIZATION_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE Std_ReturnType
CanNm_RequestBusSynchronization(NetworkHandleType nmChannelHandle)
{
    return CanNm_Single(nmChannelHandle, FALSE, TRUE);
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#if (CANNM_COORDINATOR_SYNC_SUPPORT == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE Std_ReturnType
CanNm_SetSleepReadyBit(NetworkHandleType nmChannelHandle, boolean nmSleepReadyBit)
{
    return CanNm_Single(nmChannelHandle, nmSleepReadyBit, FALSE);
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#if (CANNM_REMOTE_SLEEP_IND_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE Std_ReturnType
CanNm_CheckRemoteSleepIndication(NetworkHandleType nmChannelHandle, boolean *nmRemoteSleepIndPtr)
{
    uint8          error  = 0u;
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(nmChannelHandle, &error);
    if (slot < CANNM_CHANNEL_CAPACITY)
    {
        if (nmRemoteSleepIndPtr == NULL_PTR)
        {
            error = CANNM_E_PARAM_POINTER;
        }
        else if ((cannm_config->channels[slot].remote != 0u) && CanNm_CanRepeat(&cannm_state[slot]))
        {
            *nmRemoteSleepIndPtr = cannm_state[slot].remote;
            result               = E_OK;
        }
        else
        {
            /* Remote sleep is only meaningful in Normal Operation and Ready Sleep. */
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(0xd0u, error);
    return result;
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#endif
#if (CANNM_GLOBAL_PN_SUPPORT == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE void
CanNm_ConfirmPnAvailability(NetworkHandleType nmChannelHandle)
{
    uint8 error = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(nmChannelHandle, &error);
    if (slot < CANNM_CHANNEL_CAPACITY)
    {
        cannm_state[slot].pn_available = TRUE;
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(0x16u, error);
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE void
CanNm_DeInit(void)
{
    uint8 error = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    if (cannm_config == NULL_PTR)
    {
        error = CANNM_E_UNINIT;
    }
    else
    {
        for (uint16 i = 0u; i < CANNM_CHANNEL_CAPACITY; ++i)
        {
            if (cannm_state[i].state != NM_STATE_BUS_SLEEP)
            {
                error = CANNM_E_NOT_IN_BUS_SLEEP;
            }
        }
        if (error == 0u)
        {
            cannm_config = NULL_PTR;
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(CANNM_SID_DEINIT, error);
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#if (CANNM_USER_DATA_ENABLED == STD_ON) && !(CANNM_COM_USER_DATA_SUPPORT == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE Std_ReturnType
CanNm_SetUserData(NetworkHandleType nmChannelHandle, const uint8 *nmUserDataPtr)
{
    uint8          error  = 0u;
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(nmChannelHandle, &error);
    if (slot < CANNM_CHANNEL_CAPACITY)
    {
        const CanNm_ChannelConfigType *channel = &cannm_config->channels[slot];
        if (nmUserDataPtr == NULL_PTR)
        {
            error = CANNM_E_PARAM_POINTER;
        }
        else if (!cannm_config->passive && !channel->com_user && (channel->user_length > 0u))
        {
            for (uint8 i = 0u; i < channel->user_length; ++i)
            {
                cannm_state[slot].outgoing[channel->user_offset + i] = nmUserDataPtr[i];
            }
            result = E_OK;
        }
        else
        {
            /* No writable user data on this channel. */
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(CANNM_SID_SET_USER, error);
    return result;
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#endif
#if (CANNM_USER_DATA_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE Std_ReturnType
CanNm_GetUserData(NetworkHandleType nmChannelHandle, uint8 *nmUserDataPtr)
{
    return CanNm_Read(nmChannelHandle, CANNM_SID_GET_USER, nmUserDataPtr);
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
static CANNM_SEC_CODE const CanNm_ChannelConfigType *
CanNm_TxChannel(PduIdType id, boolean user, uint16 *slot, uint8 *error)
{
    const CanNm_ChannelConfigType *match = NULL_PTR;
    SchM_Enter_CanNm_CANNM_STATE();
    if (cannm_config == NULL_PTR)
    {
        *error = CANNM_E_UNINIT;
    }
    else if (!cannm_config->passive)
    {
        *error = CANNM_E_INVALID_PDUID;
        for (uint16 i = 0u; i < CANNM_CHANNEL_CAPACITY; ++i)
        {
            const CanNm_ChannelConfigType *channel = &cannm_config->channels[i];
            if ((user && channel->com_user && (channel->user_pdu == id)) || (!user && (channel->confirmation == id)))
            {
                *slot  = i;
                match  = channel;
                *error = 0u;
                break;
            }
        }
    }
    else
    {
        *error = CANNM_E_INVALID_PDUID;
    }
    SchM_Exit_CanNm_CANNM_STATE();
    return match;
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#if (CANNM_COM_USER_DATA_SUPPORT == STD_ON) || (CANNM_GLOBAL_PN_SUPPORT == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE Std_ReturnType
CanNm_Transmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr)
{
    uint8                          error   = 0u;
    uint16                         slot    = 0u;
    Std_ReturnType                 result  = E_NOT_OK;
    const CanNm_ChannelConfigType *channel = CanNm_TxChannel(TxPduId, TRUE, &slot, &error);
    if (channel != NULL_PTR)
    {
        if ((PduInfoPtr == NULL_PTR) || (PduInfoPtr->SduDataPtr == NULL_PTR))
        {
            error = CANNM_E_PARAM_POINTER;
        }
        else if (PduInfoPtr->SduLength == channel->user_length)
        {
            SchM_Enter_CanNm_CANNM_STATE();
            const Nm_StateType state = cannm_state[slot].state;
            SchM_Exit_CanNm_CANNM_STATE();
            if ((state == NM_STATE_REPEAT_MESSAGE) || (state == NM_STATE_NORMAL_OPERATION))
            {
                result = CanNm_TransmitPdu(channel, slot);
            }
        }
        else
        {
            /* The Com I-PDU must fill exactly the configured user range. */
        }
    }
    CanNm_Report(0x49u, error);
    return result;
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE Std_ReturnType
CanNm_TriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr)
{
    uint8                          error   = 0u;
    uint16                         slot    = 0u;
    Std_ReturnType                 result  = E_NOT_OK;
    const CanNm_ChannelConfigType *channel = CanNm_TxChannel(TxPduId, FALSE, &slot, &error);
    if (channel != NULL_PTR)
    {
        if ((PduInfoPtr == NULL_PTR) || (PduInfoPtr->SduDataPtr == NULL_PTR))
        {
            error = CANNM_E_PARAM_POINTER;
        }
        else if (PduInfoPtr->SduLength >= channel->length)
        {
            CanNm_Fetch(channel, slot);
            SchM_Enter_CanNm_CANNM_STATE();
            for (uint8 j = 0u; j < channel->length; ++j)
            {
                PduInfoPtr->SduDataPtr[j] = cannm_state[slot].outgoing[j];
            }
            PduInfoPtr->SduLength = channel->length;
            SchM_Exit_CanNm_CANNM_STATE();
            result = E_OK;
        }
        else
        {
            /* On a short buffer both length and payload remain untouched. */
        }
    }
    CanNm_Report(CANNM_SID_TRIGGER, error);
    return result;
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE Std_ReturnType
CanNm_PassiveStartUp(NetworkHandleType nmChannelHandle)
{
    return CanNm_Request(nmChannelHandle, CANNM_SID_PASSIVE_START);
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE Std_ReturnType
CanNm_NetworkRequest(NetworkHandleType nmChannelHandle)
{
    return CanNm_Request(nmChannelHandle, CANNM_SID_REQUEST);
}

CANNM_SEC_CODE Std_ReturnType
CanNm_NetworkRelease(NetworkHandleType nmChannelHandle)
{
    return CanNm_Request(nmChannelHandle, CANNM_SID_RELEASE);
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE Std_ReturnType
CanNm_GetLocalNodeIdentifier(NetworkHandleType nmChannelHandle, uint8 *nmNodeIdPtr)
{
    return CanNm_Read(nmChannelHandle, CANNM_SID_LOCAL_NODE, nmNodeIdPtr);
}

CANNM_SEC_CODE Std_ReturnType
CanNm_GetNodeIdentifier(NetworkHandleType nmChannelHandle, uint8 *nmNodeIdPtr)
{
    return CanNm_Read(nmChannelHandle, CANNM_SID_NODE, nmNodeIdPtr);
}

CANNM_SEC_CODE Std_ReturnType
CanNm_GetPduData(NetworkHandleType nmChannelHandle, uint8 *nmPduDataPtr)
{
    return CanNm_Read(nmChannelHandle, CANNM_SID_PDU, nmPduDataPtr);
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE Std_ReturnType
CanNm_RepeatMessageRequest(NetworkHandleType nmChannelHandle)
{
    return CanNm_Request(nmChannelHandle, CANNM_SID_REPEAT);
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE Std_ReturnType
CanNm_GetState(NetworkHandleType nmChannelHandle, Nm_StateType *nmStatePtr, Nm_ModeType *nmModePtr)
{
    uint8 error = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(nmChannelHandle, &error);
    if (slot < CANNM_CHANNEL_CAPACITY)
    {
        if ((nmStatePtr == NULL_PTR) || (nmModePtr == NULL_PTR))
        {
            error = CANNM_E_PARAM_POINTER;
        }
        else
        {
            *nmStatePtr = cannm_state[slot].state;
            *nmModePtr  = CanNm_Mode(*nmStatePtr);
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(CANNM_SID_GET_STATE, error);
    return (error == 0u) ? E_OK : E_NOT_OK;
}

static CANNM_SEC_CODE boolean
CanNm_Relevant(PduIdType id, const PduInfoType *info)
{
    uint8             error     = 0u;
    boolean           accept    = TRUE;
    boolean           check     = FALSE;
    boolean           available = FALSE;
    boolean           keep      = FALSE;
    NetworkHandleType network   = 0u;
    uint8             vector    = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_ReceiveChannel(id, &error);
    if (slot < CANNM_CHANNEL_CAPACITY)
    {
        const CanNm_ChannelConfigType *channel = &cannm_config->channels[slot];
        if ((channel->pn_length != 0u) && (channel->cbv != CANNM_PDU_OFF) && !cannm_state[slot].rx_disabled &&
            (info != NULL_PTR) && (info->SduDataPtr != NULL_PTR) && (info->MetaDataPtr == NULL_PTR) &&
            (info->SduLength == channel->length))
        {
            available = cannm_state[slot].pn_available;
            keep      = channel->keep_awake;
            check     = (info->SduDataPtr[channel->cbv] & CANNM_PNI_BIT) != 0u;
            accept    = keep;
            network   = channel->network;
            vector    = info->SduDataPtr[channel->length - 1u];
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    if (check)
    {
        boolean relevant = FALSE;
        CANNM_PNC_BIT_VECTOR_RX_INDICATION(network, &vector, &relevant);
        accept = keep || !available || relevant;
    }
    return accept;
}

static CANNM_SEC_CODE void
CanNm_RecordFrame(CanNm_ChannelStateType *state, const CanNm_ChannelConfigType *config, const uint8 *data)
{
    const uint8 cbv = (uint8)config->cbv;
    for (uint8 i = 0u; i < config->length; ++i)
    {
        state->last_pdu[i] = data[i];
    }
    state->received = TRUE;
    state->remote   = FALSE;
    state->silence  = config->remote;
    if ((state->state == NM_STATE_NORMAL_OPERATION) && !state->tx_disabled && (config->reduced != 0u))
    {
        state->cycle_time = config->reduced;
    }
    if (config->node_detection && (config->cbv != CANNM_PDU_OFF) && (cbv < config->length) &&
        ((data[cbv] & CANNM_REPEAT_BIT) != 0u))
    {
        state->received_repeat = TRUE;
    }
}

static CANNM_SEC_CODE void
CanNm_Accept(PduIdType RxPduId, const PduInfoType *PduInfoPtr)
{
    uint8 error = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16      slot    = CanNm_ReceiveChannel(RxPduId, &error);
    boolean           wake    = FALSE;
    boolean           start   = FALSE;
    boolean           cancel  = FALSE;
    boolean           changed = FALSE;
    boolean           peer    = FALSE;
    NetworkHandleType network = 0u;
    if (slot < CANNM_CHANNEL_CAPACITY)
    {
        const CanNm_ChannelConfigType *config = &cannm_config->channels[slot];
        CanNm_ChannelStateType        *state  = &cannm_state[slot];
        if ((PduInfoPtr == NULL_PTR) || (PduInfoPtr->SduDataPtr == NULL_PTR))
        {
            error = CANNM_E_PARAM_POINTER;
        }
        else if (state->rx_disabled)
        {
            /* Project 0x28 policy: no wakeup, timer refresh or repeat from this frame. */
        }
        else if ((PduInfoPtr->SduLength == config->length) && (PduInfoPtr->MetaDataPtr == NULL_PTR))
        {
            const uint8 cbv = (uint8)config->cbv;
            cancel          = state->remote;
            CanNm_RecordFrame(state, config, PduInfoPtr->SduDataPtr);
            network           = config->network;
            start             = state->state == NM_STATE_BUS_SLEEP;
            state->rx_pending = !start;
            wake = (config->wake_mask != 0u) && ((state->last_pdu[config->wake_byte] & config->wake_mask) != 0u) &&
                (!config->filter_wake || (state->last_pdu[config->nid] == config->wake_node));
            if (config->coordinator && (config->cbv != CANNM_PDU_OFF) && (CanNm_Mode(state->state) == NM_MODE_NETWORK))
            {
                peer              = (state->last_pdu[cbv] & CANNM_READY_BIT) != 0u;
                changed           = state->peer_ready != peer;
                state->peer_ready = peer;
            }
        }
        else
        {
            /* Exact NM payload length is part of the selected route. */
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(CANNM_SID_RX, error);
    if (wake)
    {
        CANNM_CAR_WAKE_UP_INDICATION(network);
    }
    if (start)
    {
        CanNm_Notify(network, CANNM_NOTICE_START);
    }
    if (cancel)
    {
        CANNM_REMOTE_SLEEP_CANCELLATION(network);
    }
    if (changed)
    {
        if (peer)
        {
            CANNM_COORD_READY_TO_SLEEP_INDICATION(network);
        }
        else
        {
            CANNM_COORD_READY_TO_SLEEP_CANCELLATION(network);
        }
    }
}

CANNM_SEC_CODE void
CanNm_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr)
{
    if (CanNm_Relevant(RxPduId, PduInfoPtr))
    {
        CanNm_Accept(RxPduId, PduInfoPtr);
    }
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON) && !(CANNM_IMMEDIATE_TXCONF_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE void
CanNm_TxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    uint8             error   = CANNM_E_INVALID_PDUID;
    boolean           failed  = FALSE;
    boolean           pn      = FALSE;
    boolean           com     = FALSE;
    PduIdType         user    = 0u;
    uint8             vector  = 0u;
    NetworkHandleType network = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    if (cannm_config == NULL_PTR)
    {
        error = CANNM_E_UNINIT;
    }
    else if (!cannm_config->passive)
    {
        for (uint16 i = 0u; i < CANNM_CHANNEL_CAPACITY; ++i)
        {
            if (cannm_config->channels[i].confirmation == TxPduId)
            {
                CanNm_ChannelStateType *state = &cannm_state[i];
                if (state->outstanding != 0u)
                {
                    --state->outstanding;
                    state->deadline     = 0u;
                    state->tx_confirmed = state->tx_confirmed || (result == E_OK);
                    failed              = result != E_OK;
                    pn                  = cannm_config->channels[i].pn_length != 0u;
                    vector              = state->pn_sent;
                    com                 = cannm_config->channels[i].com_user;
                    user                = cannm_config->channels[i].user_pdu;
                }
                network = cannm_config->channels[i].network;
                error   = 0u;
                break;
            }
        }
    }
    else
    {
        /* Passive mode owns no transmit handles. */
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(CANNM_SID_TX_CONFIRM, error);
    if (com)
    {
        PduR_CanNmTxConfirmation(user, result);
    }
    if (pn)
    {
        CANNM_PNC_BIT_VECTOR_TX_CONFIRMATION(network, &vector, result);
    }
    if (failed)
    {
        CANNM_TX_TIMEOUT_EXCEPTION(network);
    }
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
CANNM_SEC_CODE void
CanNm_MainFunction(void)
{
    SchM_Enter_CanNm_CANNM_STATE();
    const CanNm_ConfigType *config = cannm_config;
    SchM_Exit_CanNm_CANNM_STATE();
    if (config == NULL_PTR)
    {
        CanNm_Report(CANNM_SID_MAIN, CANNM_E_UNINIT);
    }
    else
    {
        for (uint16 i = 0u; i < CANNM_CHANNEL_CAPACITY; ++i)
        {
            CanNm_RunChannel(config, i);
        }
    }
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#if defined(DCM_COMM_CONTROL) && (DCM_COMM_CONTROL == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
static CANNM_SEC_CODE Std_ReturnType
CanNm_Control(NetworkHandleType network, boolean disabled)
{
    Std_ReturnType result = E_NOT_OK;
    uint8          error  = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(network, &error);
    if (slot < CANNM_CHANNEL_CAPACITY)
    {
        CanNm_ChannelStateType *state = &cannm_state[slot];
        if ((CanNm_Mode(state->state) == NM_MODE_NETWORK) && (disabled || state->tx_disabled))
        {
            state->tx_disabled  = disabled;
            state->silence      = cannm_config->channels[slot].remote;
            state->remote       = FALSE;
            state->cycle_time   = 0u;
            state->network_time = cannm_config->channels[slot].timeout;
            result              = E_OK;
        }
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(disabled ? 0x0cu : 0x0du, error);
    return result;
}

CANNM_SEC_CODE void
CanNm_SetRxDisabled(NetworkHandleType network, boolean disabled)
{
    uint8 error = 0u;
    SchM_Enter_CanNm_CANNM_STATE();
    const uint16 slot = CanNm_Channel(network, &error);
    if (slot < CANNM_CHANNEL_CAPACITY)
    {
        cannm_state[slot].rx_disabled = disabled;
    }
    SchM_Exit_CanNm_CANNM_STATE();
    CanNm_Report(CANNM_SID_RX, error);
}

CANNM_SEC_CODE Std_ReturnType
CanNm_DisableCommunication(NetworkHandleType nmChannelHandle)
{
    return CanNm_Control(nmChannelHandle, TRUE);
}

CANNM_SEC_CODE Std_ReturnType
CanNm_EnableCommunication(NetworkHandleType nmChannelHandle)
{
    return CanNm_Control(nmChannelHandle, FALSE);
}
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
