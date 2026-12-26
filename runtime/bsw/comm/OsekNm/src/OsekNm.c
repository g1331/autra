/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      OsekNm.c
 *  @module    OsekNm  (BSW / Communication)
 *  @brief     OSEK/VDX Direct NM 2.5.3 (ISO 17356-5) logical-ring protocol,
 *             cooperative sleep handshake, and LimpHome state machine.
 *  @details   OSEKNM_STATE serializes channel state mutations; all external
 *             calls (LSduR, Nm, Det) execute strictly outside OSEKNM_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "OsekNm.h"
#include "Bsw_ProfileConfig.h"
#include "OsekNm_Cfg.h"
#include "LSduR_OsekNm.h"
#include "Can_GeneralTypes.h"
#include "Autra_CanHelpers.h"
#include "Det.h"
#include "SchM_OsekNm.h"
#include <string.h>

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(OSEKNM_AR_RELEASE_MAJOR_VERSION) || !defined(OSEKNM_AR_RELEASE_MINOR_VERSION)
#error "OsekNm.c -> OsekNm.h: missing AUTOSAR release"
#elif (OSEKNM_AR_RELEASE_MAJOR_VERSION != 4U) || (OSEKNM_AR_RELEASE_MINOR_VERSION != 10U)
#error "OsekNm.c -> OsekNm.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(OSEKNM_AR_RELEASE_MAJOR_VERSION) || !defined(OSEKNM_AR_RELEASE_MINOR_VERSION)
#error "OsekNm.c -> OsekNm_Cfg.h: missing AUTOSAR release"
#elif (OSEKNM_AR_RELEASE_MAJOR_VERSION != 4U) || (OSEKNM_AR_RELEASE_MINOR_VERSION != 10U)
#error "OsekNm.c -> OsekNm_Cfg.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LSDUR_AR_RELEASE_MAJOR_VERSION) || !defined(LSDUR_AR_RELEASE_MINOR_VERSION)
#error "OsekNm.c -> LSduR_OsekNm.h: missing AUTOSAR release"
#elif (LSDUR_AR_RELEASE_MAJOR_VERSION != 4U) || (LSDUR_AR_RELEASE_MINOR_VERSION != 10U)
#error "OsekNm.c -> LSduR_OsekNm.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "OsekNm.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "OsekNm.c -> Det.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "OsekNm.c -> SchM_OsekNm.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "OsekNm.c -> SchM_OsekNm.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(CAN_AR_RELEASE_MAJOR_VERSION) || !defined(CAN_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                            \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                            \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                           \
      defined(CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION) && defined(CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION))
#error "OsekNm.c -> Can_GeneralTypes.h: missing AUTOSAR release"
#elif defined(CAN_AR_RELEASE_MAJOR_VERSION) && defined(CAN_AR_RELEASE_MINOR_VERSION) && \
    ((CAN_AR_RELEASE_MAJOR_VERSION != 4U) ||                                            \
     ((CAN_AR_RELEASE_MINOR_VERSION != 10U) &&                                          \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                        \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                        \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                       \
        (CAN_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "OsekNm.c -> Can_GeneralTypes.h: incompatible AUTOSAR release"
#elif (!defined(CAN_AR_RELEASE_MAJOR_VERSION) || !defined(CAN_AR_RELEASE_MINOR_VERSION)) &&                        \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION) && \
    defined(CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION) &&                                                          \
    ((CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                          \
     (CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "OsekNm.c -> Can_GeneralTypes.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define OSEKNM_SID_INIT          0x00u
#define OSEKNM_SID_PASSIVE_START 0x01u
#if !(OSEKNM_PASSIVE_MODE_ENABLED == STD_ON)
#define OSEKNM_SID_REQUEST    0x02u
#define OSEKNM_SID_RELEASE    0x03u
#define OSEKNM_SID_TX_CONFIRM 0x40u
#if (OSEKNM_USER_DATA_ENABLED == STD_ON)
#define OSEKNM_SID_SET_USER 0x04u
#endif
#endif
#define OSEKNM_SID_GET_USER    0x05u
#define OSEKNM_SID_NODE        0x06u
#define OSEKNM_SID_LOCAL_NODE  0x07u
#define OSEKNM_SID_PDU         0x0Au
#define OSEKNM_SID_GET_STATE   0x0Bu
#define OSEKNM_SID_DISABLE_COM 0x0Cu
#define OSEKNM_SID_ENABLE_COM  0x0Du
#define OSEKNM_SID_DEINIT      0x10u
#if (OSEKNM_VERSION_INFO_API == STD_ON)
#define OSEKNM_SID_VERSION_INFO 0x11u
#endif
#define OSEKNM_SID_BUS_OFF 0x12u
#define OSEKNM_SID_RX      0x42u

#define OSEKNM_E_UNINIT           0x01u
#define OSEKNM_E_INVALID_CHANNEL  0x02u
#define OSEKNM_E_INVALID_PDUID    0x03u
#define OSEKNM_E_INIT_FAILED      0x05u
#define OSEKNM_E_PARAM_POINTER    0x12u
#define OSEKNM_E_NOT_IN_BUS_SLEEP 0x13u

#define OSEKNM_OPCODE_TYPE_MASK 0x07u
#define OSEKNM_OPCODE_ALIVE     0x01u
#define OSEKNM_OPCODE_RING      0x02u
#define OSEKNM_OPCODE_LIMPHOME  0x04u
#define OSEKNM_OPCODE_SLEEP_IND 0x10u
#define OSEKNM_OPCODE_SLEEP_ACK 0x20u

#define OSEKNM_RING_MODULUS    256u
#define OSEKNM_RING_MASK       0xFFu
#define OSEKNM_COUNTER_MAX     0xFFFFu
#define OSEKNM_CAN_ID_BYTES    4u
#define OSEKNM_MAX_NODE_OFFSET 255u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef uint8
    OsekNm_CanIdWidthCheckType[(sizeof(Can_IdType) == OSEKNM_CAN_ID_BYTES) ? 1 : -1]; /**< CAN_ID_32 metadata width
                                                                                         matches Can_IdType. */

/** Exact 8-state OSEK/VDX Direct NM 2.5.3 state machine (ISO 17356-5). */
typedef enum
{
    OSEKNM_STATE_OFF,                 /**< Uninitialized (NMOff). */
    OSEKNM_STATE_BUS_SLEEP,           /**< Bus-Sleep (NMBusSleep). */
    OSEKNM_STATE_NORMAL,              /**< Active logical ring (NMNormal). */
    OSEKNM_STATE_NORMAL_PREP_SLEEP,   /**< Ring cooperative sleep preparation (NMNormalPrepSleep). */
    OSEKNM_STATE_WAIT_BUS_SLEEP,      /**< Silent wait from normal operation (NMTwbsNormal). */
    OSEKNM_STATE_LIMPHOME,            /**< Faulted cyclic LimpHome state (NMLimpHome). */
    OSEKNM_STATE_LIMPHOME_PREP_SLEEP, /**< LimpHome sleep preparation (NMLimpHomePrepSleep). */
    OSEKNM_STATE_WAIT_BUS_SLEEP_LH    /**< Silent wait from LimpHome (NMTwbsLimpHome). */
} OsekNm_InternalStateType;

/** Kind of currently outstanding transmission awaiting TxConfirmation. */
typedef enum
{
    OSEKNM_TX_NONE,           /**< No transmission currently in flight. */
    OSEKNM_TX_ALIVE,          /**< Alive frame in flight. */
    OSEKNM_TX_RING,           /**< Ring frame without Sleep.Ind in flight. */
    OSEKNM_TX_RING_SLEEP_IND, /**< Ring(Sleep.Ind) frame in flight. */
    OSEKNM_TX_RING_SLEEP_ACK, /**< Ring(Sleep.Ind | Sleep.Ack) frame in flight. */
    OSEKNM_TX_LIMPHOME        /**< LimpHome frame in flight. */
} OsekNm_TxKindType;

/** Deferred upper-layer Nm notification dispatched outside OSEKNM_STATE. */
typedef enum
{
    OSEKNM_NOTICE_NONE,    /**< No Nm notification pending. */
    OSEKNM_NOTICE_START,   /**< Invoke Nm_NetworkStartIndication. */
    OSEKNM_NOTICE_NETWORK, /**< Invoke Nm_NetworkMode. */
    OSEKNM_NOTICE_PREPARE, /**< Invoke Nm_PrepareBusSleepMode. */
    OSEKNM_NOTICE_SLEEP    /**< Invoke Nm_BusSleepMode. */
} OsekNm_NoticeType;

/** Stack-local transmission plan assembled under OSEKNM_STATE and sent outside. */
typedef struct
{
    boolean   send;                           /**< TRUE when LSduR_OsekNmTransmit must be invoked. */
    PduIdType tx_pdu;                         /**< LSduR source PDU handle. */
    uint32    epoch;                          /**< Captured tx_epoch for synchronous failure rollback. */
    uint8     payload[OSEKNM_PDU_MAX_LENGTH]; /**< Encoded 8-byte OSEK NM frame. */
} OsekNm_TxPlanType;

/** Per-channel mutable protocol state protected exclusively by OSEKNM_STATE. */
typedef struct
{
    OsekNm_InternalStateType state;             /**< Current 8-state OSEK NM state; Init resets to BUS_SLEEP. */
    uint8                    logical_successor; /**< Current logical successor L; reset to R on NMReset. */
    boolean                  bus_sleep_req;     /**< TRUE when local app released or started passively. */
    boolean                  sleep_ind_sent;    /**< TRUE once local node sent Ring(Sleep.Ind) in current round. */
    boolean                  ack_pending;       /**< TRUE while Ring(Sleep.Ack) awaits TxConfirmation(E_OK). */
    boolean                  stable;     /**< TRUE after own Ring confirmed in NMNormal without topology reset. */
    uint16                   rx_cnt;     /**< Widened Rx error counter; exceeds rx_limit (<= 255) without wrap. */
    uint16                   tx_cnt;     /**< Widened Tx error counter; never incremented on suppressed Tx. */
    uint32                   t_typ;      /**< Remaining T_Typ ticks; 0 means timer stopped. */
    uint32                   t_max;      /**< Remaining T_Max ticks; 0 means timer stopped. */
    uint32                   t_error;    /**< Remaining T_Error ticks; 0 means timer stopped. */
    uint32                   t_wbs;      /**< Remaining T_WaitBusSleep ticks; 0 means timer stopped. */
    OsekNm_TxKindType        pending_tx; /**< Kind of in-flight Tx; cleared on BusOff, confirm, or sync reject. */
    uint32                   tx_epoch;   /**< Monotonic Tx sequence number guarding sync failure rollback. */
    boolean                  lh_tx_ok;   /**< Genuine current LimpHome TxConfirmation(E_OK) observed. */
    boolean                  lh_rx_ok;   /**< Valid peer NM frame (S != R) observed in current LimpHome episode. */
    boolean                  lh_sleep_announced; /**< TRUE after LimpHomePrepSleep emitted LimpHome(Sleep.Ind). */
    boolean                  tx_disabled;        /**< TRUE while CommunicationControl suppresses NM transmission. */
    boolean                  rx_disabled;        /**< TRUE while CommunicationControl suppresses NM reception. */
    boolean                  received;           /**< TRUE after at least one valid peer NM frame since Init. */
    uint8                    last_source_id;     /**< Decoded source node ID S of last accepted peer frame. */
    uint8 last_pdu[OSEKNM_PDU_MAX_LENGTH]; /**< Last accepted peer frame, padded with user_data_init if DLC < 8. */
    uint8 tx_user_data[OSEKNM_USER_DATA_LENGTH]; /**< Outgoing 6-byte user data buffer. */
} OsekNm_ChannelStateType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define OSEKNM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "OsekNm_MemMap.h"
static OSEKNM_SEC_VAR_CLEARED const OsekNm_ConfigType
    *oseknm_config; /**< Protected by OSEKNM_STATE; set by Init, cleared by DeInit. */
static OSEKNM_SEC_VAR_CLEARED OsekNm_ChannelStateType
    oseknm_state[OSEKNM_CHANNEL_CAPACITY]; /**< Protected by OSEKNM_STATE; Init resets all channels. */
#define OSEKNM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "OsekNm_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "OsekNm.c -> OsekNm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "OsekNm.c -> OsekNm_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#if (OSEKNM_DEV_ERROR_DETECT == STD_ON)
#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"
static OSEKNM_SEC_CODE void
OsekNm_Report(uint8 service, uint8 error)
{
    if (error != 0u)
    {
        (void)Det_ReportError(OSEKNM_MODULE_ID, 0u, service, error);
    }
}
#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
#else
#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"
static OSEKNM_SEC_CODE void
OsekNm_Report(uint8 service, uint8 error)
{
    (void)service;
    (void)error;
}
#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
#endif

#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

static OSEKNM_SEC_CODE Nm_StateType
OsekNm_MapState(OsekNm_InternalStateType internal)
{
    Nm_StateType mapped = NM_STATE_UNINIT;
    switch (internal)
    {
        case OSEKNM_STATE_BUS_SLEEP:
            mapped = NM_STATE_BUS_SLEEP;
            break;
        case OSEKNM_STATE_NORMAL:
        case OSEKNM_STATE_LIMPHOME:
            mapped = NM_STATE_NORMAL_OPERATION;
            break;
        case OSEKNM_STATE_NORMAL_PREP_SLEEP:
        case OSEKNM_STATE_LIMPHOME_PREP_SLEEP:
            mapped = NM_STATE_READY_SLEEP;
            break;
        case OSEKNM_STATE_WAIT_BUS_SLEEP:
        case OSEKNM_STATE_WAIT_BUS_SLEEP_LH:
            mapped = NM_STATE_PREPARE_BUS_SLEEP;
            break;
        case OSEKNM_STATE_OFF:
        default:
            mapped = NM_STATE_UNINIT;
            break;
    }
    return mapped;
}

static OSEKNM_SEC_CODE Nm_ModeType
OsekNm_MapMode(OsekNm_InternalStateType internal)
{
    Nm_ModeType mode = NM_MODE_BUS_SLEEP;
    switch (internal)
    {
        case OSEKNM_STATE_NORMAL:
        case OSEKNM_STATE_NORMAL_PREP_SLEEP:
        case OSEKNM_STATE_LIMPHOME:
        case OSEKNM_STATE_LIMPHOME_PREP_SLEEP:
            mode = NM_MODE_NETWORK;
            break;
        case OSEKNM_STATE_WAIT_BUS_SLEEP:
        case OSEKNM_STATE_WAIT_BUS_SLEEP_LH:
            mode = NM_MODE_PREPARE_BUS_SLEEP;
            break;
        case OSEKNM_STATE_OFF:
        case OSEKNM_STATE_BUS_SLEEP:
        default:
            mode = NM_MODE_BUS_SLEEP;
            break;
    }
    return mode;
}

static OSEKNM_SEC_CODE uint8
OsekNm_RingDist(uint8 from, uint8 to)
{
    return (uint8)(((uint16)OSEKNM_RING_MODULUS + (uint16)to - (uint16)from) & (uint16)OSEKNM_RING_MASK);
}

static OSEKNM_SEC_CODE uint8
OsekNm_DetermineLogicalSuccessor(uint8 local_id, uint8 current_succ, uint8 source_id)
{
    uint8 next_succ = current_succ;
    if ((current_succ == local_id) || (OsekNm_RingDist(local_id, source_id) < OsekNm_RingDist(local_id, current_succ)))
    {
        next_succ = source_id;
    }
    return next_succ;
}

static OSEKNM_SEC_CODE boolean
OsekNm_IsNodeSkipped(uint8 local_id, uint8 source_id, uint8 dest_id)
{
    boolean skipped = FALSE;
    if (dest_id == source_id)
    {
        skipped = TRUE;
    }
    else if (OsekNm_RingDist(source_id, local_id) < OsekNm_RingDist(source_id, dest_id))
    {
        skipped = TRUE;
    }
    else
    {
        /* Local node does not lie strictly between source and destination. */
    }
    return skipped;
}

static OSEKNM_SEC_CODE void
OsekNm_IncCounter(uint16 *counter)
{
    if (*counter < OSEKNM_COUNTER_MAX)
    {
        ++(*counter);
    }
}

static OSEKNM_SEC_CODE boolean
OsekNm_TickTimer(uint32 *remaining)
{
    boolean expired = FALSE;
    if (*remaining != 0u)
    {
        --(*remaining);
        expired = (*remaining == 0u);
    }
    return expired;
}

static OSEKNM_SEC_CODE boolean
OsekNm_ValidChannel(const OsekNm_ChannelConfigType *channel)
{
    const uint32 max_can_id = channel->extended ? AUTRA_CAN_ID_EXTENDED_MAX : AUTRA_CAN_ID_STANDARD_MAX;
    boolean      valid      = (channel->t_typ > 0u) && (channel->t_max > channel->t_typ) && (channel->t_error > 0u) &&
        (channel->t_wait_bus_sleep > 0u) && (channel->rx_limit >= 1u) && (channel->tx_limit >= 1u) &&
        (channel->base_id <= max_can_id) && ((max_can_id - channel->base_id) >= (uint32)channel->max_node_offset) &&
        (channel->node_id <= channel->max_node_offset);
    if (valid && (channel->id_mask != 0u))
    {
        const uint32 wildcard = (~channel->id_mask) & max_can_id;
        valid                 = ((channel->id_mask & ~max_can_id) == 0u) && ((wildcard & (wildcard + 1u)) == 0u) &&
            (wildcard <= OSEKNM_MAX_NODE_OFFSET) && (wildcard >= (uint32)channel->max_node_offset) &&
            ((channel->base_id & wildcard) == 0u);
    }
    return valid;
}

static OSEKNM_SEC_CODE boolean
OsekNm_ValidConfig(const OsekNm_ConfigType *config)
{
    boolean valid = (config != NULL_PTR) && (config->channels != NULL_PTR) && (config->channel_count > 0u) &&
        (config->channel_count <= OSEKNM_CHANNEL_CAPACITY) &&
        ((config->receive_count == 0u) || (config->receive != NULL_PTR));
    for (uint16 i = 0u; valid && (i < config->channel_count); ++i)
    {
        valid = OsekNm_ValidChannel(&config->channels[i]);
        for (uint16 j = 0u; valid && (j < i); ++j)
        {
            if (config->channels[i].network == config->channels[j].network)
            {
                valid = FALSE;
            }
        }
    }
    return valid;
}

static OSEKNM_SEC_CODE uint16
OsekNm_FindChannel(NetworkHandleType channel, uint8 *error)
{
    uint16 slot = OSEKNM_CHANNEL_CAPACITY;
    if (oseknm_config == NULL_PTR)
    {
        *error = OSEKNM_E_UNINIT;
    }
    else
    {
        for (uint16 i = 0u; (i < oseknm_config->channel_count) && (i < OSEKNM_CHANNEL_CAPACITY); ++i)
        {
            if (oseknm_config->channels[i].network == channel)
            {
                slot = i;
                break;
            }
        }
        if (slot == OSEKNM_CHANNEL_CAPACITY)
        {
            *error = OSEKNM_E_INVALID_CHANNEL;
        }
    }
    return slot;
}

static OSEKNM_SEC_CODE uint16
OsekNm_FindRxChannel(PduIdType pdu, uint8 *error)
{
    uint16 slot = OSEKNM_CHANNEL_CAPACITY;
    if (oseknm_config == NULL_PTR)
    {
        *error = OSEKNM_E_UNINIT;
    }
    else
    {
        *error = OSEKNM_E_INVALID_PDUID;
        for (uint16 i = 0u; i < oseknm_config->receive_count; ++i)
        {
            if (oseknm_config->receive[i].pdu == pdu)
            {
                *error = 0u;
                slot   = OsekNm_FindChannel(oseknm_config->receive[i].network, error);
                break;
            }
        }
    }
    return slot;
}

static OSEKNM_SEC_CODE boolean
OsekNm_DecodeSourceId(const OsekNm_ChannelConfigType *config, const uint8 *meta, uint8 *source_id)
{
    Can_IdType can_id = 0u;
    boolean    valid  = FALSE;
    (void)memcpy((void *)&can_id, meta, sizeof(can_id));
    const boolean is_fd       = (can_id & AUTRA_CAN_ID_FD_FLAG) != 0u;
    const boolean is_extended = (can_id & AUTRA_CAN_ID_EXTENDED_FLAG) != 0u;
    if ((!is_fd) && (is_extended == config->extended))
    {
        const uint32 max_can_id = config->extended ? AUTRA_CAN_ID_EXTENDED_MAX : AUTRA_CAN_ID_STANDARD_MAX;
        const uint32 raw_id     = (uint32)(can_id & ~(AUTRA_CAN_ID_EXTENDED_FLAG | AUTRA_CAN_ID_FD_FLAG));
        if ((raw_id <= max_can_id) && (raw_id >= config->base_id))
        {
            const uint32 offset = raw_id - config->base_id;
            if ((offset <= (uint32)config->max_node_offset) &&
                ((config->id_mask == 0u) || ((raw_id & config->id_mask) == config->base_id)))
            {
                *source_id = (uint8)offset;
                valid      = TRUE;
            }
        }
    }
    return valid;
}

static OSEKNM_SEC_CODE void
OsekNm_Notify(NetworkHandleType network, OsekNm_NoticeType notice)
{
    switch (notice)
    {
        case OSEKNM_NOTICE_START:
            Nm_NetworkStartIndication(network);
            break;
        case OSEKNM_NOTICE_NETWORK:
            Nm_NetworkMode(network);
            break;
        case OSEKNM_NOTICE_PREPARE:
            Nm_PrepareBusSleepMode(network);
            break;
        case OSEKNM_NOTICE_SLEEP:
            Nm_BusSleepMode(network);
            break;
        case OSEKNM_NOTICE_NONE:
        default:
            break;
    }
}

static OSEKNM_SEC_CODE void
OsekNm_PrepareTx(
    const OsekNm_ChannelConfigType *config,
    OsekNm_ChannelStateType        *state,
    uint8                           dest,
    uint8                           opcode,
    OsekNm_TxKindType               kind,
    OsekNm_TxPlanType              *plan)
{
    if ((!oseknm_config->passive) && (!state->tx_disabled))
    {
        ++state->tx_epoch;
        state->pending_tx = kind;
        plan->send        = TRUE;
        plan->tx_pdu      = config->transmit;
        plan->epoch       = state->tx_epoch;
        plan->payload[0]  = dest;
        plan->payload[1]  = opcode;
        for (uint8 i = 0u; i < OSEKNM_USER_DATA_LENGTH; ++i)
        {
            plan->payload[OSEKNM_USER_DATA_OFFSET + i] = state->tx_user_data[i];
        }
    }
}

static OSEKNM_SEC_CODE void
OsekNm_ExecuteTx(uint16 slot, OsekNm_TxPlanType *plan)
{
    if (plan->send)
    {
        const PduInfoType    pdu    = {plan->payload, NULL_PTR, OSEKNM_PDU_MAX_LENGTH};
        const Std_ReturnType status = LSduR_OsekNmTransmit(plan->tx_pdu, &pdu);
        if (status != E_OK)
        {
            SchM_Enter_OsekNm_OSEKNM_STATE();
            if ((oseknm_config != NULL_PTR) && (slot < oseknm_config->channel_count) &&
                (oseknm_state[slot].tx_epoch == plan->epoch))
            {
                oseknm_state[slot].pending_tx  = OSEKNM_TX_NONE;
                oseknm_state[slot].ack_pending = FALSE;
            }
            SchM_Exit_OsekNm_OSEKNM_STATE();
        }
    }
}

static OSEKNM_SEC_CODE void
OsekNm_EnterLimpHome(const OsekNm_ChannelConfigType *config, OsekNm_ChannelStateType *state)
{
    state->state              = state->bus_sleep_req ? OSEKNM_STATE_LIMPHOME_PREP_SLEEP : OSEKNM_STATE_LIMPHOME;
    state->t_typ              = 0u;
    state->t_max              = 0u;
    state->t_wbs              = 0u;
    state->t_error            = config->t_error;
    state->sleep_ind_sent     = FALSE;
    state->ack_pending        = FALSE;
    state->stable             = FALSE;
    state->lh_tx_ok           = FALSE;
    state->lh_rx_ok           = FALSE;
    state->lh_sleep_announced = FALSE;
    state->pending_tx         = OSEKNM_TX_NONE;
    ++state->tx_epoch;
}

static OSEKNM_SEC_CODE void
OsekNm_EnterReset(const OsekNm_ChannelConfigType *config, OsekNm_ChannelStateType *state, OsekNm_TxPlanType *plan)
{
    state->logical_successor = config->node_id;
    state->stable            = FALSE;
    state->sleep_ind_sent    = FALSE;
    state->ack_pending       = FALSE;
    state->t_wbs             = 0u;
    state->t_error           = 0u;
    OsekNm_IncCounter(&state->rx_cnt);
    if ((!oseknm_config->passive) && (!state->tx_disabled))
    {
        OsekNm_IncCounter(&state->tx_cnt);
    }
    if ((state->rx_cnt > (uint16)config->rx_limit) || (state->tx_cnt > (uint16)config->tx_limit))
    {
        OsekNm_EnterLimpHome(config, state);
    }
    else
    {
        state->state = OSEKNM_STATE_NORMAL;
        state->t_typ = config->t_typ;
        state->t_max = 0u;
        OsekNm_PrepareTx(config, state, config->node_id, OSEKNM_OPCODE_ALIVE, OSEKNM_TX_ALIVE, plan);
    }
}

static OSEKNM_SEC_CODE void
OsekNm_RecordPeerFrame(
    const OsekNm_ChannelConfigType *config,
    OsekNm_ChannelStateType        *state,
    uint8                           source_id,
    const PduInfoType              *info)
{
    for (uint8 i = OSEKNM_USER_DATA_OFFSET; i < OSEKNM_PDU_MAX_LENGTH; ++i)
    {
        state->last_pdu[i] = config->user_data_init;
    }
    const uint8 copy_len = (info->SduLength <= OSEKNM_PDU_MAX_LENGTH) ? (uint8)info->SduLength : OSEKNM_PDU_MAX_LENGTH;
    for (uint8 i = 0u; i < copy_len; ++i)
    {
        state->last_pdu[i] = info->SduDataPtr[i];
    }
    state->last_source_id = source_id;
    state->received       = TRUE;
}

static OSEKNM_SEC_CODE OsekNm_NoticeType
OsekNm_HandleRxRingNormal(
    const OsekNm_ChannelConfigType *config,
    OsekNm_ChannelStateType        *state,
    uint8                           source_id,
    uint8                           dest_id,
    uint8                           opcode,
    OsekNm_TxPlanType              *plan)
{
    OsekNm_NoticeType notice    = OSEKNM_NOTICE_NONE;
    const boolean     sleep_ind = (opcode & OSEKNM_OPCODE_SLEEP_IND) != 0u;
    const boolean     sleep_ack = (opcode & OSEKNM_OPCODE_SLEEP_ACK) != 0u;
    state->logical_successor = OsekNm_DetermineLogicalSuccessor(config->node_id, state->logical_successor, source_id);
    if (sleep_ack && state->bus_sleep_req)
    {
        state->t_typ       = 0u;
        state->t_max       = 0u;
        state->ack_pending = FALSE;
        state->t_wbs       = config->t_wait_bus_sleep;
        state->state       = OSEKNM_STATE_WAIT_BUS_SLEEP;
        notice             = OSEKNM_NOTICE_PREPARE;
    }
    else if (dest_id == config->node_id)
    {
        if ((state->state == OSEKNM_STATE_NORMAL_PREP_SLEEP) && state->sleep_ind_sent && sleep_ind)
        {
            if ((!oseknm_config->passive) && (!state->tx_disabled))
            {
                const uint8 ack_op = OSEKNM_OPCODE_RING | OSEKNM_OPCODE_SLEEP_IND | OSEKNM_OPCODE_SLEEP_ACK;
                state->t_typ       = 0u;
                state->t_max       = config->t_max;
                state->ack_pending = TRUE;
                OsekNm_PrepareTx(config, state, state->logical_successor, ack_op, OSEKNM_TX_RING_SLEEP_ACK, plan);
            }
            else
            {
                state->t_typ = 0u;
                state->t_max = config->t_max;
            }
        }
        else
        {
            if ((state->state == OSEKNM_STATE_NORMAL_PREP_SLEEP) && (!sleep_ind))
            {
                state->state          = OSEKNM_STATE_NORMAL;
                state->sleep_ind_sent = FALSE;
                state->ack_pending    = FALSE;
            }
            state->t_max = 0u;
            state->t_typ = config->t_typ;
        }
    }
    else
    {
        if ((state->state == OSEKNM_STATE_NORMAL_PREP_SLEEP) && ((!sleep_ind) || (dest_id == source_id)))
        {
            state->state          = OSEKNM_STATE_NORMAL;
            state->sleep_ind_sent = FALSE;
            state->ack_pending    = FALSE;
        }
        state->t_typ = 0u;
        state->t_max = config->t_max;
        if (OsekNm_IsNodeSkipped(config->node_id, source_id, dest_id))
        {
            const uint8 alive_op = ((state->state == OSEKNM_STATE_NORMAL_PREP_SLEEP) && state->bus_sleep_req)
                ? (OSEKNM_OPCODE_ALIVE | OSEKNM_OPCODE_SLEEP_IND)
                : OSEKNM_OPCODE_ALIVE;
            OsekNm_PrepareTx(config, state, config->node_id, alive_op, OSEKNM_TX_ALIVE, plan);
        }
    }
    return notice;
}

static OSEKNM_SEC_CODE OsekNm_NoticeType
OsekNm_HandleRxLimpHome(
    const OsekNm_ChannelConfigType *config,
    OsekNm_ChannelStateType        *state,
    uint8                           opcode,
    OsekNm_TxPlanType              *plan)
{
    OsekNm_NoticeType notice    = OSEKNM_NOTICE_NONE;
    const boolean     sleep_ind = (opcode & OSEKNM_OPCODE_SLEEP_IND) != 0u;
    const boolean     sleep_ack = (opcode & OSEKNM_OPCODE_SLEEP_ACK) != 0u;
    state->lh_rx_ok             = TRUE;
    if ((state->state == OSEKNM_STATE_LIMPHOME_PREP_SLEEP) && sleep_ack)
    {
        state->t_error            = 0u;
        state->t_max              = 0u;
        state->lh_sleep_announced = FALSE;
        state->t_wbs              = config->t_wait_bus_sleep;
        state->state              = OSEKNM_STATE_WAIT_BUS_SLEEP_LH;
        notice                    = OSEKNM_NOTICE_PREPARE;
    }
    else if (state->lh_tx_ok)
    {
        state->rx_cnt = 0u;
        state->tx_cnt = 0u;
        OsekNm_EnterReset(config, state, plan);
    }
    else if ((state->state == OSEKNM_STATE_LIMPHOME_PREP_SLEEP) && (!sleep_ind))
    {
        state->lh_sleep_announced = FALSE;
        state->t_max              = 0u;
        if (state->t_error == 0u)
        {
            state->t_error = config->t_error;
        }
    }
    else
    {
        /* Await genuine LimpHome TxConfirmation or LimpHome sleep timeout. */
    }
    return notice;
}

static OSEKNM_SEC_CODE OsekNm_NoticeType
OsekNm_HandleRxActive(
    const OsekNm_ChannelConfigType *config,
    OsekNm_ChannelStateType        *state,
    uint8                           source_id,
    uint8                           dest_id,
    uint8                           opcode,
    OsekNm_TxPlanType              *plan)
{
    OsekNm_NoticeType notice   = OSEKNM_NOTICE_NONE;
    const uint8       msg_type = opcode & OSEKNM_OPCODE_TYPE_MASK;
    state->rx_cnt              = 0u;
    if (msg_type == OSEKNM_OPCODE_ALIVE)
    {
        state->stable = FALSE;
        state->logical_successor =
            OsekNm_DetermineLogicalSuccessor(config->node_id, state->logical_successor, source_id);
        if (state->state == OSEKNM_STATE_NORMAL_PREP_SLEEP)
        {
            state->state          = OSEKNM_STATE_NORMAL;
            state->sleep_ind_sent = FALSE;
            state->ack_pending    = FALSE;
            if ((state->t_typ == 0u) && (state->t_max == 0u))
            {
                state->t_max = config->t_max;
            }
        }
    }
    else if (msg_type == OSEKNM_OPCODE_RING)
    {
        notice = OsekNm_HandleRxRingNormal(config, state, source_id, dest_id, opcode, plan);
    }
    else
    {
        /* Peer LimpHome frame refreshes rx_cnt without modifying the logical ring. */
        if ((state->state == OSEKNM_STATE_NORMAL_PREP_SLEEP) && ((opcode & OSEKNM_OPCODE_SLEEP_IND) == 0u))
        {
            state->state          = OSEKNM_STATE_NORMAL;
            state->sleep_ind_sent = FALSE;
            state->ack_pending    = FALSE;
        }
    }
    return notice;
}

static OSEKNM_SEC_CODE OsekNm_NoticeType
OsekNm_ProcessRx(
    const OsekNm_ChannelConfigType *config,
    OsekNm_ChannelStateType        *state,
    uint8                           source_id,
    uint8                           dest_id,
    uint8                           opcode,
    OsekNm_TxPlanType              *plan)
{
    OsekNm_NoticeType notice    = OSEKNM_NOTICE_NONE;
    const boolean     sleep_ack = (opcode & OSEKNM_OPCODE_SLEEP_ACK) != 0u;
    switch (state->state)
    {
        case OSEKNM_STATE_BUS_SLEEP:
            notice = OSEKNM_NOTICE_START;
            break;
        case OSEKNM_STATE_NORMAL:
        case OSEKNM_STATE_NORMAL_PREP_SLEEP:
            notice = OsekNm_HandleRxActive(config, state, source_id, dest_id, opcode, plan);
            break;
        case OSEKNM_STATE_WAIT_BUS_SLEEP:
            if (!sleep_ack)
            {
                state->rx_cnt = 0u;
                state->tx_cnt = 0u;
                OsekNm_EnterReset(config, state, plan);
                if (state->state == OSEKNM_STATE_NORMAL)
                {
                    state->logical_successor =
                        OsekNm_DetermineLogicalSuccessor(config->node_id, state->logical_successor, source_id);
                }
                notice = OSEKNM_NOTICE_NETWORK;
            }
            break;
        case OSEKNM_STATE_LIMPHOME:
        case OSEKNM_STATE_LIMPHOME_PREP_SLEEP:
            notice = OsekNm_HandleRxLimpHome(config, state, opcode, plan);
            break;
        case OSEKNM_STATE_WAIT_BUS_SLEEP_LH:
            if (!sleep_ack)
            {
                OsekNm_EnterLimpHome(config, state);
                state->lh_rx_ok = TRUE;
                notice          = OSEKNM_NOTICE_NETWORK;
            }
            break;
        case OSEKNM_STATE_OFF:
        default:
            break;
    }
    return notice;
}

static OSEKNM_SEC_CODE void
OsekNm_StepNormal(const OsekNm_ChannelConfigType *config, OsekNm_ChannelStateType *state, OsekNm_TxPlanType *plan)
{
    if (OsekNm_TickTimer(&state->t_typ))
    {
        if ((!oseknm_config->passive) && (!state->tx_disabled))
        {
            OsekNm_IncCounter(&state->tx_cnt);
        }
        if (state->tx_cnt > (uint16)config->tx_limit)
        {
            OsekNm_EnterLimpHome(config, state);
        }
        else if (state->bus_sleep_req)
        {
            const uint8 op        = OSEKNM_OPCODE_RING | OSEKNM_OPCODE_SLEEP_IND;
            state->state          = OSEKNM_STATE_NORMAL_PREP_SLEEP;
            state->sleep_ind_sent = TRUE;
            state->ack_pending    = FALSE;
            state->t_max          = config->t_max;
            state->t_typ          = (state->logical_successor == config->node_id) ? config->t_typ : 0u;
            OsekNm_PrepareTx(config, state, state->logical_successor, op, OSEKNM_TX_RING_SLEEP_IND, plan);
        }
        else
        {
            state->t_typ = 0u;
            state->t_max = config->t_max;
            OsekNm_PrepareTx(config, state, state->logical_successor, OSEKNM_OPCODE_RING, OSEKNM_TX_RING, plan);
        }
    }
    else if (OsekNm_TickTimer(&state->t_max))
    {
        OsekNm_EnterReset(config, state, plan);
    }
    else
    {
        /* Active normal timers continue counting down. */
    }
}

static OSEKNM_SEC_CODE void
OsekNm_StepPrepSleep(const OsekNm_ChannelConfigType *config, OsekNm_ChannelStateType *state, OsekNm_TxPlanType *plan)
{
    const boolean typ_expired = OsekNm_TickTimer(&state->t_typ);
    const boolean max_expired = OsekNm_TickTimer(&state->t_max);
    if (typ_expired && (!state->ack_pending))
    {
        if ((!oseknm_config->passive) && (!state->tx_disabled))
        {
            OsekNm_IncCounter(&state->tx_cnt);
        }
        if (state->tx_cnt > (uint16)config->tx_limit)
        {
            OsekNm_EnterLimpHome(config, state);
        }
        else if ((state->logical_successor == config->node_id) && state->sleep_ind_sent)
        {
            const uint8 op     = OSEKNM_OPCODE_RING | OSEKNM_OPCODE_SLEEP_IND | OSEKNM_OPCODE_SLEEP_ACK;
            state->t_typ       = 0u;
            state->t_max       = config->t_max;
            state->ack_pending = (!oseknm_config->passive) && (!state->tx_disabled);
            OsekNm_PrepareTx(config, state, config->node_id, op, OSEKNM_TX_RING_SLEEP_ACK, plan);
        }
        else
        {
            const uint8 op        = OSEKNM_OPCODE_RING | OSEKNM_OPCODE_SLEEP_IND;
            state->sleep_ind_sent = TRUE;
            state->t_typ          = (state->logical_successor == config->node_id) ? config->t_typ : 0u;
            state->t_max          = config->t_max;
            OsekNm_PrepareTx(config, state, state->logical_successor, op, OSEKNM_TX_RING_SLEEP_IND, plan);
        }
    }
    else if (max_expired)
    {
        OsekNm_EnterReset(config, state, plan);
    }
    else
    {
        /* Sleep-preparation watchdog continues running. */
    }
}

static OSEKNM_SEC_CODE OsekNm_NoticeType
OsekNm_StepLimpHome(const OsekNm_ChannelConfigType *config, OsekNm_ChannelStateType *state, OsekNm_TxPlanType *plan)
{
    OsekNm_NoticeType notice = OSEKNM_NOTICE_NONE;
    if (state->state == OSEKNM_STATE_LIMPHOME)
    {
        if (OsekNm_TickTimer(&state->t_error))
        {
            state->t_error = config->t_error;
            OsekNm_PrepareTx(config, state, config->node_id, OSEKNM_OPCODE_LIMPHOME, OSEKNM_TX_LIMPHOME, plan);
        }
    }
    else if (OsekNm_TickTimer(&state->t_error))
    {
        const uint8 op            = OSEKNM_OPCODE_LIMPHOME | OSEKNM_OPCODE_SLEEP_IND;
        state->lh_sleep_announced = TRUE;
        state->t_error            = 0u;
        state->t_max              = config->t_max;
        OsekNm_PrepareTx(config, state, config->node_id, op, OSEKNM_TX_LIMPHOME, plan);
    }
    else if (OsekNm_TickTimer(&state->t_max))
    {
        state->lh_sleep_announced = FALSE;
        state->t_wbs              = config->t_wait_bus_sleep;
        state->state              = OSEKNM_STATE_WAIT_BUS_SLEEP_LH;
        notice                    = OSEKNM_NOTICE_PREPARE;
    }
    else
    {
        /* LimpHome sleep timer continues counting down. */
    }
    return notice;
}

static OSEKNM_SEC_CODE Std_ReturnType
OsekNm_ReadData(NetworkHandleType network, uint8 service, uint8 *data)
{
    uint8          error  = 0u;
    Std_ReturnType status = E_NOT_OK;
    SchM_Enter_OsekNm_OSEKNM_STATE();
    const uint16 slot = OsekNm_FindChannel(network, &error);
    if (slot < OSEKNM_CHANNEL_CAPACITY)
    {
        const OsekNm_ChannelConfigType *config = &oseknm_config->channels[slot];
        const OsekNm_ChannelStateType  *state  = &oseknm_state[slot];
        if (data == NULL_PTR)
        {
            error = OSEKNM_E_PARAM_POINTER;
        }
        else if (service == OSEKNM_SID_LOCAL_NODE)
        {
            *data  = config->node_id;
            status = E_OK;
        }
        else if (state->received)
        {
            if (service == OSEKNM_SID_NODE)
            {
                *data = state->last_source_id;
            }
            else if (service == OSEKNM_SID_GET_USER)
            {
                for (uint8 i = 0u; i < OSEKNM_USER_DATA_LENGTH; ++i)
                {
                    data[i] = state->last_pdu[OSEKNM_USER_DATA_OFFSET + i];
                }
            }
            else
            {
                for (uint8 i = 0u; i < OSEKNM_PDU_MAX_LENGTH; ++i)
                {
                    data[i] = state->last_pdu[i];
                }
            }
            status = E_OK;
        }
        else
        {
            /* No peer NM frame has been accepted since initialization. */
        }
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    OsekNm_Report(service, error);
    return status;
}

static OSEKNM_SEC_CODE Std_ReturnType
OsekNm_SetComControl(NetworkHandleType channel, uint8 service, boolean disable_tx)
{
    uint8          error  = 0u;
    Std_ReturnType status = E_NOT_OK;
    SchM_Enter_OsekNm_OSEKNM_STATE();
    const uint16 slot = OsekNm_FindChannel(channel, &error);
    if (slot < OSEKNM_CHANNEL_CAPACITY)
    {
        OsekNm_ChannelStateType *state = &oseknm_state[slot];
        if (OsekNm_MapMode(state->state) == NM_MODE_NETWORK)
        {
            state->tx_disabled = disable_tx;
            status             = E_OK;
        }
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    OsekNm_Report(service, error);
    return status;
}

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

OSEKNM_SEC_CODE void
OsekNm_Init(const OsekNm_ConfigType *oseknmConfigPtr)
{
    uint8 error = 0u;
    SchM_Enter_OsekNm_OSEKNM_STATE();
    if (!OsekNm_ValidConfig(oseknmConfigPtr))
    {
        error = OSEKNM_E_INIT_FAILED;
    }
    else
    {
        oseknm_config = oseknmConfigPtr;
        for (uint16 i = 0u; i < OSEKNM_CHANNEL_CAPACITY; ++i)
        {
            oseknm_state[i] = (OsekNm_ChannelStateType){0};
            if (i < oseknmConfigPtr->channel_count)
            {
                const OsekNm_ChannelConfigType *channel = &oseknmConfigPtr->channels[i];
                oseknm_state[i].state                   = OSEKNM_STATE_BUS_SLEEP;
                oseknm_state[i].logical_successor       = channel->node_id;
                for (uint8 b = 0u; b < OSEKNM_USER_DATA_LENGTH; ++b)
                {
                    oseknm_state[i].tx_user_data[b]                       = channel->user_data_init;
                    oseknm_state[i].last_pdu[OSEKNM_USER_DATA_OFFSET + b] = channel->user_data_init;
                }
            }
        }
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    OsekNm_Report(OSEKNM_SID_INIT, error);
}

OSEKNM_SEC_CODE void
OsekNm_DeInit(void)
{
    uint8 error = 0u;
    SchM_Enter_OsekNm_OSEKNM_STATE();
    if (oseknm_config == NULL_PTR)
    {
        error = OSEKNM_E_UNINIT;
    }
    else
    {
        boolean all_sleep = TRUE;
        for (uint16 i = 0u; (i < oseknm_config->channel_count) && (i < OSEKNM_CHANNEL_CAPACITY); ++i)
        {
            if (oseknm_state[i].state != OSEKNM_STATE_BUS_SLEEP)
            {
                all_sleep = FALSE;
                break;
            }
        }
        if (!all_sleep)
        {
            error = OSEKNM_E_NOT_IN_BUS_SLEEP;
        }
        else
        {
            for (uint16 i = 0u; i < OSEKNM_CHANNEL_CAPACITY; ++i)
            {
                oseknm_state[i] = (OsekNm_ChannelStateType){0};
            }
            oseknm_config = NULL_PTR;
        }
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    OsekNm_Report(OSEKNM_SID_DEINIT, error);
}

OSEKNM_SEC_CODE Std_ReturnType
OsekNm_PassiveStartUp(NetworkHandleType nmChannelHandle)
{
    uint8             error  = 0u;
    Std_ReturnType    status = E_NOT_OK;
    OsekNm_NoticeType notice = OSEKNM_NOTICE_NONE;
    OsekNm_TxPlanType plan   = {0};
    SchM_Enter_OsekNm_OSEKNM_STATE();
    const uint16 slot = OsekNm_FindChannel(nmChannelHandle, &error);
    if (slot < OSEKNM_CHANNEL_CAPACITY)
    {
        const OsekNm_ChannelConfigType *config = &oseknm_config->channels[slot];
        OsekNm_ChannelStateType        *state  = &oseknm_state[slot];
        if ((state->state == OSEKNM_STATE_BUS_SLEEP) || (state->state == OSEKNM_STATE_WAIT_BUS_SLEEP))
        {
            state->bus_sleep_req = TRUE;
            state->rx_cnt        = 0u;
            state->tx_cnt        = 0u;
            OsekNm_EnterReset(config, state, &plan);
            notice = OSEKNM_NOTICE_NETWORK;
            status = E_OK;
        }
        else if (state->state == OSEKNM_STATE_WAIT_BUS_SLEEP_LH)
        {
            state->bus_sleep_req = TRUE;
            OsekNm_EnterLimpHome(config, state);
            notice = OSEKNM_NOTICE_NETWORK;
            status = E_OK;
        }
        else
        {
            /* Already in Network Mode; PassiveStartUp applies only from sleep/wait states. */
        }
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    OsekNm_Report(OSEKNM_SID_PASSIVE_START, error);
    OsekNm_Notify(nmChannelHandle, notice);
    OsekNm_ExecuteTx(slot, &plan);
    return status;
}

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"

#if !(OSEKNM_PASSIVE_MODE_ENABLED == STD_ON)
#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

OSEKNM_SEC_CODE Std_ReturnType
OsekNm_NetworkRequest(NetworkHandleType nmChannelHandle)
{
    uint8             error  = 0u;
    Std_ReturnType    status = E_NOT_OK;
    OsekNm_NoticeType notice = OSEKNM_NOTICE_NONE;
    OsekNm_TxPlanType plan   = {0};
    SchM_Enter_OsekNm_OSEKNM_STATE();
    const uint16 slot = OsekNm_FindChannel(nmChannelHandle, &error);
    if ((slot < OSEKNM_CHANNEL_CAPACITY) && (!oseknm_config->passive))
    {
        const OsekNm_ChannelConfigType *config = &oseknm_config->channels[slot];
        OsekNm_ChannelStateType        *state  = &oseknm_state[slot];
        state->bus_sleep_req                   = FALSE;
        status                                 = E_OK;
        switch (state->state)
        {
            case OSEKNM_STATE_BUS_SLEEP:
            case OSEKNM_STATE_WAIT_BUS_SLEEP:
                state->rx_cnt = 0u;
                state->tx_cnt = 0u;
                OsekNm_EnterReset(config, state, &plan);
                notice = OSEKNM_NOTICE_NETWORK;
                break;
            case OSEKNM_STATE_NORMAL_PREP_SLEEP:
                state->state          = OSEKNM_STATE_NORMAL;
                state->sleep_ind_sent = FALSE;
                state->ack_pending    = FALSE;
                break;
            case OSEKNM_STATE_LIMPHOME_PREP_SLEEP:
                state->state              = OSEKNM_STATE_LIMPHOME;
                state->lh_sleep_announced = FALSE;
                state->t_max              = 0u;
                if (state->t_error == 0u)
                {
                    state->t_error = config->t_error;
                }
                break;
            case OSEKNM_STATE_WAIT_BUS_SLEEP_LH:
                OsekNm_EnterLimpHome(config, state);
                notice = OSEKNM_NOTICE_NETWORK;
                break;
            case OSEKNM_STATE_NORMAL:
            case OSEKNM_STATE_LIMPHOME:
            case OSEKNM_STATE_OFF:
            default:
                break;
        }
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    OsekNm_Report(OSEKNM_SID_REQUEST, error);
    OsekNm_Notify(nmChannelHandle, notice);
    OsekNm_ExecuteTx(slot, &plan);
    return status;
}

OSEKNM_SEC_CODE Std_ReturnType
OsekNm_NetworkRelease(NetworkHandleType nmChannelHandle)
{
    uint8          error  = 0u;
    Std_ReturnType status = E_NOT_OK;
    SchM_Enter_OsekNm_OSEKNM_STATE();
    const uint16 slot = OsekNm_FindChannel(nmChannelHandle, &error);
    if ((slot < OSEKNM_CHANNEL_CAPACITY) && (!oseknm_config->passive))
    {
        const OsekNm_ChannelConfigType *config = &oseknm_config->channels[slot];
        OsekNm_ChannelStateType        *state  = &oseknm_state[slot];
        state->bus_sleep_req                   = TRUE;
        if (state->state == OSEKNM_STATE_LIMPHOME)
        {
            state->state              = OSEKNM_STATE_LIMPHOME_PREP_SLEEP;
            state->lh_sleep_announced = FALSE;
            state->t_max              = 0u;
            if (state->t_error == 0u)
            {
                state->t_error = config->t_error;
            }
        }
        status = E_OK;
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    OsekNm_Report(OSEKNM_SID_RELEASE, error);
    return status;
}

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
#endif

#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

OSEKNM_SEC_CODE Std_ReturnType
OsekNm_DisableCommunication(NetworkHandleType nmChannelHandle)
{
    return OsekNm_SetComControl(nmChannelHandle, OSEKNM_SID_DISABLE_COM, TRUE);
}

OSEKNM_SEC_CODE Std_ReturnType
OsekNm_EnableCommunication(NetworkHandleType nmChannelHandle)
{
    return OsekNm_SetComControl(nmChannelHandle, OSEKNM_SID_ENABLE_COM, FALSE);
}

OSEKNM_SEC_CODE void
OsekNm_SetRxDisabled(NetworkHandleType network, boolean disabled)
{
    uint8 error = 0u;
    SchM_Enter_OsekNm_OSEKNM_STATE();
    const uint16 slot = OsekNm_FindChannel(network, &error);
    if (slot < OSEKNM_CHANNEL_CAPACITY)
    {
        oseknm_state[slot].rx_disabled = disabled;
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    (void)error;
}

OSEKNM_SEC_CODE boolean
OsekNm_HasChannel(NetworkHandleType nmChannelHandle)
{
    uint8 error = 0u;
    SchM_Enter_OsekNm_OSEKNM_STATE();
    const boolean found = OsekNm_FindChannel(nmChannelHandle, &error) < OSEKNM_CHANNEL_CAPACITY;
    SchM_Exit_OsekNm_OSEKNM_STATE();
    (void)error;
    return found;
}

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"

#if !(OSEKNM_PASSIVE_MODE_ENABLED == STD_ON)
#if (OSEKNM_USER_DATA_ENABLED == STD_ON)
#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

OSEKNM_SEC_CODE Std_ReturnType
OsekNm_SetUserData(NetworkHandleType nmChannelHandle, const uint8 *nmUserDataPtr)
{
    uint8          error  = 0u;
    Std_ReturnType status = E_NOT_OK;
    SchM_Enter_OsekNm_OSEKNM_STATE();
    const uint16 slot = OsekNm_FindChannel(nmChannelHandle, &error);
    if (slot < OSEKNM_CHANNEL_CAPACITY)
    {
        if (nmUserDataPtr == NULL_PTR)
        {
            error = OSEKNM_E_PARAM_POINTER;
        }
        else if (!oseknm_config->passive)
        {
            for (uint8 i = 0u; i < OSEKNM_USER_DATA_LENGTH; ++i)
            {
                oseknm_state[slot].tx_user_data[i] = nmUserDataPtr[i];
            }
            status = E_OK;
        }
        else
        {
            /* Passive configuration cannot modify outgoing user data. */
        }
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    OsekNm_Report(OSEKNM_SID_SET_USER, error);
    return status;
}

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
#endif
#endif

#if (OSEKNM_USER_DATA_ENABLED == STD_ON)
#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

OSEKNM_SEC_CODE Std_ReturnType
OsekNm_GetUserData(NetworkHandleType nmChannelHandle, uint8 *nmUserDataPtr)
{
    return OsekNm_ReadData(nmChannelHandle, OSEKNM_SID_GET_USER, nmUserDataPtr);
}

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
#endif

#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

OSEKNM_SEC_CODE Std_ReturnType
OsekNm_GetPduData(NetworkHandleType nmChannelHandle, uint8 *nmPduDataPtr)
{
    return OsekNm_ReadData(nmChannelHandle, OSEKNM_SID_PDU, nmPduDataPtr);
}

OSEKNM_SEC_CODE Std_ReturnType
OsekNm_GetNodeIdentifier(NetworkHandleType nmChannelHandle, uint8 *nmNodeIdPtr)
{
    return OsekNm_ReadData(nmChannelHandle, OSEKNM_SID_NODE, nmNodeIdPtr);
}

OSEKNM_SEC_CODE Std_ReturnType
OsekNm_GetLocalNodeIdentifier(NetworkHandleType nmChannelHandle, uint8 *nmNodeIdPtr)
{
    return OsekNm_ReadData(nmChannelHandle, OSEKNM_SID_LOCAL_NODE, nmNodeIdPtr);
}

OSEKNM_SEC_CODE Std_ReturnType
OsekNm_GetState(NetworkHandleType nmChannelHandle, Nm_StateType *nmStatePtr, Nm_ModeType *nmModePtr)
{
    uint8 error = 0u;
    SchM_Enter_OsekNm_OSEKNM_STATE();
    const uint16 slot = OsekNm_FindChannel(nmChannelHandle, &error);
    if (slot < OSEKNM_CHANNEL_CAPACITY)
    {
        if ((nmStatePtr == NULL_PTR) || (nmModePtr == NULL_PTR))
        {
            error = OSEKNM_E_PARAM_POINTER;
        }
        else
        {
            const OsekNm_InternalStateType current = oseknm_state[slot].state;
            *nmStatePtr                            = OsekNm_MapState(current);
            *nmModePtr                             = OsekNm_MapMode(current);
        }
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    OsekNm_Report(OSEKNM_SID_GET_STATE, error);
    return (error == 0u) ? E_OK : E_NOT_OK;
}

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"

#if (OSEKNM_VERSION_INFO_API == STD_ON)
#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

OSEKNM_SEC_CODE void
OsekNm_GetVersionInfo(Std_VersionInfoType *versioninfo)
{
    uint8 error = 0u;
    if (versioninfo == NULL_PTR)
    {
        error = OSEKNM_E_PARAM_POINTER;
    }
    else
    {
        versioninfo->vendorID         = 0u;
        versioninfo->moduleID         = OSEKNM_MODULE_ID;
        versioninfo->sw_major_version = OSEKNM_SW_MAJOR_VERSION;
        versioninfo->sw_minor_version = OSEKNM_SW_MINOR_VERSION;
        versioninfo->sw_patch_version = OSEKNM_SW_PATCH_VERSION;
    }
    OsekNm_Report(OSEKNM_SID_VERSION_INFO, error);
}

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
#endif

#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

OSEKNM_SEC_CODE void
OsekNm_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr)
{
    uint8             error   = 0u;
    NetworkHandleType network = 0u;
    OsekNm_NoticeType notice  = OSEKNM_NOTICE_NONE;
    OsekNm_TxPlanType plan    = {0};
    SchM_Enter_OsekNm_OSEKNM_STATE();
    const uint16 slot = OsekNm_FindRxChannel(RxPduId, &error);
    if (slot < OSEKNM_CHANNEL_CAPACITY)
    {
        const OsekNm_ChannelConfigType *config = &oseknm_config->channels[slot];
        OsekNm_ChannelStateType        *state  = &oseknm_state[slot];
        if ((PduInfoPtr == NULL_PTR) || (PduInfoPtr->SduDataPtr == NULL_PTR) || (PduInfoPtr->MetaDataPtr == NULL_PTR))
        {
            error = OSEKNM_E_PARAM_POINTER;
        }
        else if (
            (!state->rx_disabled) && (PduInfoPtr->SduLength >= OSEKNM_PDU_MIN_LENGTH) &&
            (PduInfoPtr->SduLength <= OSEKNM_PDU_MAX_LENGTH))
        {
            uint8         source_id  = 0u;
            const uint8   dest_id    = PduInfoPtr->SduDataPtr[0];
            const uint8   opcode     = PduInfoPtr->SduDataPtr[1];
            const uint8   msg_type   = opcode & OSEKNM_OPCODE_TYPE_MASK;
            boolean       decoded    = FALSE;
            const boolean valid_type = (msg_type == OSEKNM_OPCODE_ALIVE) || (msg_type == OSEKNM_OPCODE_RING) ||
                (msg_type == OSEKNM_OPCODE_LIMPHOME);
            if (valid_type)
            {
                decoded = OsekNm_DecodeSourceId(config, PduInfoPtr->MetaDataPtr, &source_id);
            }
            if (decoded && (source_id != config->node_id))
            {
                network = config->network;
                OsekNm_RecordPeerFrame(config, state, source_id, PduInfoPtr);
                notice = OsekNm_ProcessRx(config, state, source_id, dest_id, opcode, &plan);
            }
        }
        else
        {
            /* Drop disabled Rx or malformed DLC outside [2..8]. */
        }
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    OsekNm_Report(OSEKNM_SID_RX, error);
    OsekNm_Notify(network, notice);
    OsekNm_ExecuteTx(slot, &plan);
}

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"

#if !(OSEKNM_PASSIVE_MODE_ENABLED == STD_ON)
#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

static OSEKNM_SEC_CODE OsekNm_NoticeType
OsekNm_HandleTxSuccess(
    const OsekNm_ChannelConfigType *config,
    OsekNm_ChannelStateType        *state,
    OsekNm_TxKindType               kind,
    OsekNm_TxPlanType              *plan)
{
    OsekNm_NoticeType notice = OSEKNM_NOTICE_NONE;
    state->tx_cnt            = 0u;
    if ((kind == OSEKNM_TX_RING) && (state->state == OSEKNM_STATE_NORMAL))
    {
        state->stable = TRUE;
    }
    else if (
        (kind == OSEKNM_TX_RING_SLEEP_ACK) && (state->state == OSEKNM_STATE_NORMAL_PREP_SLEEP) && state->ack_pending)
    {
        state->ack_pending = FALSE;
        state->t_typ       = 0u;
        state->t_max       = 0u;
        state->t_wbs       = config->t_wait_bus_sleep;
        state->state       = OSEKNM_STATE_WAIT_BUS_SLEEP;
        notice             = OSEKNM_NOTICE_PREPARE;
    }
    else if (
        (kind == OSEKNM_TX_LIMPHOME) && (!state->tx_disabled) &&
        ((state->state == OSEKNM_STATE_LIMPHOME) || (state->state == OSEKNM_STATE_LIMPHOME_PREP_SLEEP)))
    {
        state->lh_tx_ok = TRUE;
        if (state->lh_rx_ok)
        {
            state->rx_cnt = 0u;
            state->tx_cnt = 0u;
            OsekNm_EnterReset(config, state, plan);
        }
    }
    else
    {
        /* Alive or Ring(Sleep.Ind) confirmation only clears tx_cnt. */
    }
    return notice;
}

OSEKNM_SEC_CODE void
OsekNm_TxConfirmation(PduIdType TxPduId, Std_ReturnType result)
{
    uint8             error   = 0u;
    uint16            slot    = OSEKNM_CHANNEL_CAPACITY;
    NetworkHandleType network = 0u;
    OsekNm_NoticeType notice  = OSEKNM_NOTICE_NONE;
    OsekNm_TxPlanType plan    = {0};
    SchM_Enter_OsekNm_OSEKNM_STATE();
    if (oseknm_config == NULL_PTR)
    {
        error = OSEKNM_E_UNINIT;
    }
    else
    {
        for (uint16 i = 0u; (i < oseknm_config->channel_count) && (i < OSEKNM_CHANNEL_CAPACITY); ++i)
        {
            if (oseknm_config->channels[i].confirmation == TxPduId)
            {
                slot = i;
                break;
            }
        }
        if (slot == OSEKNM_CHANNEL_CAPACITY)
        {
            error = OSEKNM_E_INVALID_PDUID;
        }
        else if (!oseknm_config->passive)
        {
            const OsekNm_ChannelConfigType *config = &oseknm_config->channels[slot];
            OsekNm_ChannelStateType        *state  = &oseknm_state[slot];
            const OsekNm_TxKindType         kind   = state->pending_tx;
            network                                = config->network;
            state->pending_tx                      = OSEKNM_TX_NONE;
            if ((kind != OSEKNM_TX_NONE) && (result == E_OK))
            {
                notice = OsekNm_HandleTxSuccess(config, state, kind, &plan);
            }
            else if (kind == OSEKNM_TX_RING_SLEEP_ACK)
            {
                state->ack_pending = FALSE;
            }
            else
            {
                /* Ignore stale confirmation or failed non-ACK send. */
            }
        }
        else
        {
            /* Passive configuration ignores TxConfirmation. */
        }
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    OsekNm_Report(OSEKNM_SID_TX_CONFIRM, error);
    OsekNm_Notify(network, notice);
    OsekNm_ExecuteTx(slot, &plan);
}

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
#endif

#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

OSEKNM_SEC_CODE void
OsekNm_BusOff(NetworkHandleType nmChannelHandle)
{
    uint8             error  = 0u;
    OsekNm_NoticeType notice = OSEKNM_NOTICE_NONE;
    SchM_Enter_OsekNm_OSEKNM_STATE();
    const uint16 slot = OsekNm_FindChannel(nmChannelHandle, &error);
    if (slot < OSEKNM_CHANNEL_CAPACITY)
    {
        const OsekNm_ChannelConfigType *config = &oseknm_config->channels[slot];
        OsekNm_ChannelStateType        *state  = &oseknm_state[slot];
        if (state->state != OSEKNM_STATE_BUS_SLEEP)
        {
            const Nm_ModeType previous_mode = OsekNm_MapMode(state->state);
            OsekNm_EnterLimpHome(config, state);
            if (previous_mode == NM_MODE_PREPARE_BUS_SLEEP)
            {
                notice = OSEKNM_NOTICE_NETWORK;
            }
        }
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    OsekNm_Report(OSEKNM_SID_BUS_OFF, error);
    OsekNm_Notify(nmChannelHandle, notice);
}

OSEKNM_SEC_CODE void
OsekNm_MainFunction(void)
{
    uint16 count = 0u;
    SchM_Enter_OsekNm_OSEKNM_STATE();
    if (oseknm_config != NULL_PTR)
    {
        count = oseknm_config->channel_count;
    }
    SchM_Exit_OsekNm_OSEKNM_STATE();
    for (uint16 slot = 0u; slot < count; ++slot)
    {
        NetworkHandleType network = 0u;
        OsekNm_NoticeType notice  = OSEKNM_NOTICE_NONE;
        OsekNm_TxPlanType plan    = {0};
        SchM_Enter_OsekNm_OSEKNM_STATE();
        if ((oseknm_config != NULL_PTR) && (slot < oseknm_config->channel_count) && (slot < OSEKNM_CHANNEL_CAPACITY))
        {
            const OsekNm_ChannelConfigType *config = &oseknm_config->channels[slot];
            OsekNm_ChannelStateType        *state  = &oseknm_state[slot];
            network                                = config->network;
            switch (state->state)
            {
                case OSEKNM_STATE_NORMAL:
                    OsekNm_StepNormal(config, state, &plan);
                    break;
                case OSEKNM_STATE_NORMAL_PREP_SLEEP:
                    OsekNm_StepPrepSleep(config, state, &plan);
                    break;
                case OSEKNM_STATE_WAIT_BUS_SLEEP:
                case OSEKNM_STATE_WAIT_BUS_SLEEP_LH:
                    if (OsekNm_TickTimer(&state->t_wbs))
                    {
                        state->state = OSEKNM_STATE_BUS_SLEEP;
                        notice       = OSEKNM_NOTICE_SLEEP;
                    }
                    break;
                case OSEKNM_STATE_LIMPHOME:
                case OSEKNM_STATE_LIMPHOME_PREP_SLEEP:
                    notice = OsekNm_StepLimpHome(config, state, &plan);
                    break;
                case OSEKNM_STATE_OFF:
                case OSEKNM_STATE_BUS_SLEEP:
                default:
                    break;
            }
        }
        SchM_Exit_OsekNm_OSEKNM_STATE();
        OsekNm_Notify(network, notice);
        OsekNm_ExecuteTx(slot, &plan);
    }
}

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
