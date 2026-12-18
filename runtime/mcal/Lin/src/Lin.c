/** @file LIN MCAL Driver (Lin) protocol and virtual bus channel implementation.
 * LIN_STATE serializes per-channel frame state and staged slave responses; DET, EcuM wakeup
 * notifications, and virtual bus observers always execute outside LIN_STATE.
 */

/* === Includes =========================================================== */
#include "Lin_Cbk.h"
#include "Det.h"
#include "SchM_Lin.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Lin.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Lin.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Lin.c -> SchM_Lin.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Lin.c -> SchM_Lin.h: incompatible AUTOSAR release"
#endif

/* === Private Macros ===================================================== */
#define LIN_INSTANCE_ID             0u
#define LIN_VENDOR_ID               0u
#define LIN_ERROR_NONE              0u
#define LIN_BAUDRATE_MIN            1000u
#define LIN_BAUDRATE_MAX            20000u
#define LIN_FRAME_SLOTS             64u
#define LIN_SLEEP_FRAME_ID          0x3Cu
#define LIN_SLEEP_FILL_BYTE         0xFFu
#define LIN_INIT_ID                 0x00u
#define LIN_GET_VERSION_INFO_ID     0x01u
#define LIN_SEND_FRAME_ID           0x04u
#define LIN_GO_TO_SLEEP_ID          0x06u
#define LIN_WAKEUP_ID               0x07u
#define LIN_GET_STATUS_ID           0x08u
#define LIN_GO_TO_SLEEP_INTERNAL_ID 0x09u
#define LIN_CHECK_WAKEUP_ID         0x0Au
#define LIN_WAKEUP_INTERNAL_ID      0x0Bu

/* === Private Types ====================================================== */
typedef struct {
    boolean valid;                  /**< TRUE when a slave response is staged for this ID. */
    boolean corrupt_checksum;       /**< TRUE to simulate a checksum error on reception. */
    Lin_FrameDlType length;         /**< Staged payload length (1..8). */
    uint8 data[LIN_MAX_SDU_LENGTH]; /**< Staged slave response bytes. */
} Lin_SlaveSlotType;

typedef struct {
    Lin_StatusType status;                          /**< Current LIN channel/frame status. */
    boolean wakeup_pending;                         /**< TRUE while a bus wakeup is latched. */
    uint8 rx_buf[LIN_MAX_SDU_LENGTH];               /**< Last received slave payload bytes. */
    Lin_SlaveSlotType slave_slots[LIN_FRAME_SLOTS]; /**< Staged virtual slave responses by ID. */
} Lin_ChannelStateType;

/* === Private Data ======================================================= */
#define LIN_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Lin_MemMap.h"
/** Active driver configuration pointer; protected by LIN_STATE, set by Lin_Init. */
static const Lin_ConfigType *lin_config LIN_VAR_CLEARED;
/** Optional virtual bus observer callback; protected by LIN_STATE, preserved across Lin_Init. */
static Lin_BusTxObserverType lin_bus_observer LIN_VAR_CLEARED;
/** Optional structured same-slot bus observer; protected by LIN_STATE, preserved across Lin_Init.
 */
static Lin_BusEventObserverType lin_bus_event_observer LIN_VAR_CLEARED;
/** Per-slot channel runtime state; protected by LIN_STATE, reset by Lin_Init. */
static Lin_ChannelStateType lin_states[LIN_MAX_CHANNELS] LIN_VAR_CLEARED;
#define LIN_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Lin_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Lin.c -> Lin_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Lin.c -> Lin_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Private Functions ================================================== */
#define LIN_START_SEC_CODE
#include "Lin_MemMap.h"

static LIN_CODE boolean lin_valid_config(const Lin_ConfigType *config)
{
    boolean ok = (config != NULL_PTR) && (config->channels != NULL_PTR) &&
        (config->channel_count != 0u) && (config->channel_count <= LIN_MAX_CHANNELS);
    for (uint8 i = 0u; ok && (i < config->channel_count); ++i) {
        const Lin_ChannelConfigType *ch = &config->channels[i];
        if ((ch->baudrate < LIN_BAUDRATE_MIN) || (ch->baudrate > LIN_BAUDRATE_MAX)) {
            ok = FALSE;
        }
        for (uint8 j = 0u; ok && (j < i); ++j) {
            if (config->channels[j].channel_id == ch->channel_id) {
                ok = FALSE;
            }
        }
    }
    return ok;
}

static LIN_CODE uint8 lin_find_slot(uint8 channel)
{
    uint8 slot = LIN_MAX_CHANNELS;
    if (lin_config != NULL_PTR) {
        for (uint8 i = 0u; i < lin_config->channel_count; ++i) {
            if (lin_config->channels[i].channel_id == channel) {
                slot = i;
                break;
            }
        }
    }
    return slot;
}

static LIN_CODE void lin_report_det(boolean enabled, uint8 api_id, uint8 error_id)
{
    if ((enabled == TRUE) && (error_id != LIN_ERROR_NONE)) {
        (void)Det_ReportError(LIN_MODULE_ID, LIN_INSTANCE_ID, api_id, error_id);
    }
}

static LIN_CODE void lin_copy_bytes(uint8 *dst, const uint8 *src, Lin_FrameDlType length)
{
    for (uint8 i = 0u; i < length; ++i) {
        dst[i] = src[i];
    }
}

static LIN_CODE void lin_reset_channel_state(Lin_ChannelStateType *state)
{
    state->status = LIN_OPERATIONAL;
    state->wakeup_pending = FALSE;
    for (uint8 b = 0u; b < LIN_MAX_SDU_LENGTH; ++b) {
        state->rx_buf[b] = 0u;
    }
    for (uint8 id = 0u; id < LIN_FRAME_SLOTS; ++id) {
        state->slave_slots[id].valid = FALSE;
        state->slave_slots[id].corrupt_checksum = FALSE;
        state->slave_slots[id].length = 0u;
    }
}

static LIN_CODE Std_ReturnType lin_enter_sleep(uint8 channel, boolean send_frame, uint8 api_id)
{
    Std_ReturnType status = E_NOT_OK;
    boolean det_enabled = FALSE;
    uint8 det_error = LIN_ERROR_NONE;
    Lin_BusTxObserverType observer = NULL_PTR;
    Lin_BusEventObserverType event_observer = NULL_PTR;
    Lin_BusEventType bus_event = {0};
    const uint8 sleep_sdu[LIN_MAX_SDU_LENGTH] = {
        0x00u,
        LIN_SLEEP_FILL_BYTE,
        LIN_SLEEP_FILL_BYTE,
        LIN_SLEEP_FILL_BYTE,
        LIN_SLEEP_FILL_BYTE,
        LIN_SLEEP_FILL_BYTE,
        LIN_SLEEP_FILL_BYTE,
        LIN_SLEEP_FILL_BYTE};

    SchM_Enter_Lin_LIN_STATE();
    if (lin_config == NULL_PTR) {
        det_error = LIN_E_UNINIT;
    } else {
        det_enabled = lin_config->dev_error_detect;
        const uint8 slot = lin_find_slot(channel);
        if (slot >= LIN_MAX_CHANNELS) {
            det_error = LIN_E_INVALID_CHANNEL;
        } else {
            lin_states[slot].status = LIN_CH_SLEEP;
            lin_states[slot].wakeup_pending = FALSE;
            if (send_frame == TRUE) {
                observer = lin_bus_observer;
                event_observer = lin_bus_event_observer;
            }
            status = E_OK;
        }
    }
    SchM_Exit_Lin_LIN_STATE();

    if ((observer != NULL_PTR) || (event_observer != NULL_PTR)) {
        const Lin_FramePidType pid = Lin_ComputePid(LIN_SLEEP_FRAME_ID);
        const uint8 cs = Lin_ComputeChecksum(pid, sleep_sdu, LIN_MAX_SDU_LENGTH, LIN_CLASSIC_CS);
        if (observer != NULL_PTR) {
            observer(
                channel,
                pid,
                LIN_CLASSIC_CS,
                LIN_FRAMERESPONSE_TX,
                LIN_MAX_SDU_LENGTH,
                sleep_sdu,
                cs);
        }
        if (event_observer != NULL_PTR) {
            bus_event.channel = channel;
            bus_event.pid = pid;
            bus_event.cs_model = LIN_CLASSIC_CS;
            bus_event.drc = LIN_FRAMERESPONSE_TX;
            bus_event.dl = LIN_MAX_SDU_LENGTH;
            lin_copy_bytes(bus_event.sdu, sleep_sdu, LIN_MAX_SDU_LENGTH);
            bus_event.checksum = cs;
            bus_event.status = LIN_CH_SLEEP;
            bus_event.has_wire_bytes = TRUE;
            bus_event.payload_valid = TRUE;
            bus_event.is_sleep_frame = TRUE;
            event_observer(&bus_event);
        }
    }
    lin_report_det(det_enabled, api_id, det_error);
    return status;
}

static LIN_CODE Std_ReturnType lin_leave_sleep(uint8 channel, uint8 api_id)
{
    Std_ReturnType status = E_NOT_OK;
    boolean det_enabled = FALSE;
    uint8 det_error = LIN_ERROR_NONE;

    SchM_Enter_Lin_LIN_STATE();
    if (lin_config == NULL_PTR) {
        det_error = LIN_E_UNINIT;
    } else {
        det_enabled = lin_config->dev_error_detect;
        const uint8 slot = lin_find_slot(channel);
        if (slot >= LIN_MAX_CHANNELS) {
            det_error = LIN_E_INVALID_CHANNEL;
        } else if (lin_states[slot].status != LIN_CH_SLEEP) {
            det_error = LIN_E_STATE_TRANSITION;
        } else {
            lin_states[slot].status = LIN_OPERATIONAL;
            lin_states[slot].wakeup_pending = FALSE;
            status = E_OK;
        }
    }
    SchM_Exit_Lin_LIN_STATE();

    lin_report_det(det_enabled, api_id, det_error);
    return status;
}

static LIN_CODE Lin_FrameDlType lin_pdu_dl(const Lin_PduType *pdu)
{
    /* cppcheck-suppress misra-c2012-7.3 ; Cppcheck 2.21 rawTokens regex falsely matches AUTOSAR
     * SWS_Lin_00232 field name Dl */
    return pdu->Dl;
}

static LIN_CODE void lin_process_rx_slot(
    Lin_ChannelStateType *state,
    const Lin_PduType *pdu,
    uint8 *obs_sdu,
    uint8 *obs_cs,
    boolean *obs_has_wire,
    boolean *obs_valid)
{
    const uint8 frame_id = (uint8)((uint32)pdu->Pid & (uint32)LIN_FRAME_ID_MASK);
    const Lin_FrameDlType data_len = lin_pdu_dl(pdu);
    const Lin_SlaveSlotType *slave = &state->slave_slots[frame_id];
    if ((slave->valid == FALSE) || (slave->length != data_len)) {
        state->status = LIN_RX_NO_RESPONSE;
        *obs_cs = 0xFFu;
        *obs_has_wire = FALSE;
        *obs_valid = FALSE;
    } else {
        const uint8 expected = Lin_ComputeChecksum(pdu->Pid, slave->data, slave->length, pdu->Cs);
        const uint8 wire_cs =
            (slave->corrupt_checksum == TRUE) ? (uint8)(expected ^ 0xFFu) : expected;
        *obs_cs = wire_cs;
        *obs_has_wire = TRUE;
        lin_copy_bytes(obs_sdu, slave->data, slave->length);
        if (wire_cs == expected) {
            lin_copy_bytes(state->rx_buf, slave->data, slave->length);
            state->status = LIN_RX_OK;
            *obs_valid = TRUE;
        } else {
            state->status = LIN_RX_ERROR;
            *obs_valid = FALSE;
        }
    }
}

static LIN_CODE boolean lin_valid_pdu(const Lin_PduType *pdu)
{
    const Lin_FrameDlType data_len = lin_pdu_dl(pdu);
    boolean ok = (data_len >= 1u) && (data_len <= LIN_MAX_SDU_LENGTH);
    ok = ok && ((pdu->Cs == LIN_ENHANCED_CS) || (pdu->Cs == LIN_CLASSIC_CS));
    ok = ok &&
        ((pdu->Drc == LIN_FRAMERESPONSE_TX) || (pdu->Drc == LIN_FRAMERESPONSE_RX) ||
         (pdu->Drc == LIN_FRAMERESPONSE_IGNORE));
    if (ok && (pdu->Drc == LIN_FRAMERESPONSE_TX) && (pdu->SduPtr == NULL_PTR)) {
        ok = FALSE;
    }
    return ok;
}

#define LIN_STOP_SEC_CODE
#include "Lin_MemMap.h"

/* === Public Functions & Callbacks ======================================= */
#define LIN_START_SEC_CODE
#include "Lin_MemMap.h"

LIN_CODE Lin_FramePidType Lin_ComputePid(uint8 FrameId)
{
    const uint32 id = (uint32)FrameId & (uint32)LIN_FRAME_ID_MASK;
    const uint32 b0 = id & 1u;
    const uint32 b1 = (id >> 1u) & 1u;
    const uint32 b2 = (id >> 2u) & 1u;
    const uint32 b3 = (id >> 3u) & 1u;
    const uint32 b4 = (id >> 4u) & 1u;
    const uint32 b5 = (id >> 5u) & 1u;
    const uint32 p0 = (b0 ^ b1 ^ b2 ^ b4) & 1u;
    const uint32 p1 = ((b1 ^ b3 ^ b4 ^ b5) ^ 1u) & 1u;
    return (Lin_FramePidType)(id | (p0 << 6u) | (p1 << 7u));
}

LIN_CODE uint8 Lin_ComputeChecksum(
    Lin_FramePidType Pid,
    const uint8 *Data,
    Lin_FrameDlType Length,
    Lin_FrameCsModelType CsModel)
{
    uint32 sum = 0u;
    if (CsModel == LIN_ENHANCED_CS) {
        sum = (uint32)Pid;
    }
    if (Data != NULL_PTR) {
        for (uint8 i = 0u; i < Length; ++i) {
            sum += (uint32)Data[i];
            if (sum >= 256u) {
                sum -= 255u;
            }
        }
    }
    return (uint8)(255u - (sum & 0xFFu));
}

LIN_CODE void Lin_Init(const Lin_ConfigType *Config)
{
    boolean det_enabled = FALSE;
    uint8 det_error = LIN_ERROR_NONE;

    if (lin_valid_config(Config) == FALSE) {
        if (Config != NULL_PTR) {
            det_enabled = Config->dev_error_detect;
        }
        det_error = LIN_E_INVALID_POINTER;
    } else {
        SchM_Enter_Lin_LIN_STATE();
        lin_config = Config;
        for (uint8 i = 0u; i < LIN_MAX_CHANNELS; ++i) {
            lin_reset_channel_state(&lin_states[i]);
        }
        SchM_Exit_Lin_LIN_STATE();
    }
    lin_report_det(det_enabled, LIN_INIT_ID, det_error);
}

LIN_CODE void Lin_GetVersionInfo(Std_VersionInfoType *versioninfo)
{
    if (versioninfo == NULL_PTR) {
        boolean det_enabled = FALSE;
        SchM_Enter_Lin_LIN_STATE();
        if (lin_config != NULL_PTR) {
            det_enabled = lin_config->dev_error_detect;
        }
        SchM_Exit_Lin_LIN_STATE();
        lin_report_det(det_enabled, LIN_GET_VERSION_INFO_ID, LIN_E_PARAM_POINTER);
    } else {
        versioninfo->vendorID = LIN_VENDOR_ID;
        versioninfo->moduleID = LIN_MODULE_ID;
        versioninfo->sw_major_version = LIN_SW_MAJOR_VERSION;
        versioninfo->sw_minor_version = LIN_SW_MINOR_VERSION;
        versioninfo->sw_patch_version = LIN_SW_PATCH_VERSION;
    }
}

LIN_CODE Std_ReturnType Lin_SendFrame(uint8 Channel, const Lin_PduType *PduInfoPtr)
{
    Std_ReturnType status = E_NOT_OK;
    boolean det_enabled = FALSE;
    uint8 det_error = LIN_ERROR_NONE;
    Lin_BusTxObserverType observer = NULL_PTR;
    Lin_BusEventObserverType event_observer = NULL_PTR;
    Lin_BusEventType bus_event = {0};
    uint8 obs_sdu[LIN_MAX_SDU_LENGTH] = {0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u};
    uint8 obs_cs = 0xFFu;
    Lin_FrameDlType obs_len = 0u;
    Lin_StatusType obs_status = LIN_NOT_OK;
    boolean obs_has_wire = FALSE;
    boolean obs_valid = FALSE;

    SchM_Enter_Lin_LIN_STATE();
    if (lin_config == NULL_PTR) {
        det_error = LIN_E_UNINIT;
    } else {
        det_enabled = lin_config->dev_error_detect;
        const uint8 slot = lin_find_slot(Channel);
        if (slot >= LIN_MAX_CHANNELS) {
            det_error = LIN_E_INVALID_CHANNEL;
        } else if (PduInfoPtr == NULL_PTR) {
            det_error = LIN_E_PARAM_POINTER;
        } else if (lin_states[slot].status == LIN_CH_SLEEP) {
            det_error = LIN_E_STATE_TRANSITION;
        } else if (lin_valid_pdu(PduInfoPtr) == FALSE) {
            det_error = LIN_E_PARAM_POINTER;
        } else if (
            Lin_ComputePid((uint8)((uint32)PduInfoPtr->Pid & (uint32)LIN_FRAME_ID_MASK)) !=
            PduInfoPtr->Pid) {
            lin_states[slot].status = LIN_TX_HEADER_ERROR;
            det_error = LIN_E_PARAM_POINTER;
        } else {
            observer = lin_bus_observer;
            event_observer = lin_bus_event_observer;
            obs_len = lin_pdu_dl(PduInfoPtr);
            if (PduInfoPtr->Drc == LIN_FRAMERESPONSE_TX) {
                lin_copy_bytes(obs_sdu, PduInfoPtr->SduPtr, obs_len);
                obs_cs = Lin_ComputeChecksum(PduInfoPtr->Pid, obs_sdu, obs_len, PduInfoPtr->Cs);
                lin_states[slot].status = LIN_TX_OK;
                obs_has_wire = TRUE;
                obs_valid = TRUE;
            } else if (PduInfoPtr->Drc == LIN_FRAMERESPONSE_RX) {
                lin_process_rx_slot(
                    &lin_states[slot],
                    PduInfoPtr,
                    obs_sdu,
                    &obs_cs,
                    &obs_has_wire,
                    &obs_valid);
            } else {
                lin_states[slot].status = LIN_OPERATIONAL;
                obs_has_wire = FALSE;
                obs_valid = FALSE;
            }
            obs_status = lin_states[slot].status;
            status = E_OK;
        }
    }
    SchM_Exit_Lin_LIN_STATE();

    if ((status == E_OK) && (PduInfoPtr != NULL_PTR)) {
        if (observer != NULL_PTR) {
            observer(
                Channel,
                PduInfoPtr->Pid,
                PduInfoPtr->Cs,
                PduInfoPtr->Drc,
                obs_len,
                obs_sdu,
                obs_cs);
        }
        if (event_observer != NULL_PTR) {
            bus_event.channel = Channel;
            bus_event.pid = PduInfoPtr->Pid;
            bus_event.cs_model = PduInfoPtr->Cs;
            bus_event.drc = PduInfoPtr->Drc;
            bus_event.dl = obs_len;
            lin_copy_bytes(bus_event.sdu, obs_sdu, obs_len);
            bus_event.checksum = obs_cs;
            bus_event.status = obs_status;
            bus_event.has_wire_bytes = obs_has_wire;
            bus_event.payload_valid = obs_valid;
            bus_event.is_sleep_frame = FALSE;
            event_observer(&bus_event);
        }
    }
    lin_report_det(det_enabled, LIN_SEND_FRAME_ID, det_error);
    return status;
}

LIN_CODE Std_ReturnType Lin_GoToSleep(uint8 Channel)
{
    return lin_enter_sleep(Channel, TRUE, LIN_GO_TO_SLEEP_ID);
}

LIN_CODE Std_ReturnType Lin_GoToSleepInternal(uint8 Channel)
{
    return lin_enter_sleep(Channel, FALSE, LIN_GO_TO_SLEEP_INTERNAL_ID);
}

LIN_CODE Std_ReturnType Lin_Wakeup(uint8 Channel)
{
    return lin_leave_sleep(Channel, LIN_WAKEUP_ID);
}

LIN_CODE Std_ReturnType Lin_WakeupInternal(uint8 Channel)
{
    return lin_leave_sleep(Channel, LIN_WAKEUP_INTERNAL_ID);
}

LIN_CODE Lin_StatusType Lin_GetStatus(uint8 Channel, uint8 **Lin_SduPtr)
{
    Lin_StatusType result = LIN_NOT_OK;
    boolean det_enabled = FALSE;
    uint8 det_error = LIN_ERROR_NONE;

    SchM_Enter_Lin_LIN_STATE();
    if (lin_config == NULL_PTR) {
        det_error = LIN_E_UNINIT;
    } else {
        det_enabled = lin_config->dev_error_detect;
        const uint8 slot = lin_find_slot(Channel);
        if (slot >= LIN_MAX_CHANNELS) {
            det_error = LIN_E_INVALID_CHANNEL;
        } else if ((const void *)Lin_SduPtr == NULL_PTR) {
            det_error = LIN_E_PARAM_POINTER;
        } else {
            result = lin_states[slot].status;
            if (result == LIN_RX_OK) {
                *Lin_SduPtr = lin_states[slot].rx_buf;
            }
        }
    }
    SchM_Exit_Lin_LIN_STATE();

    lin_report_det(det_enabled, LIN_GET_STATUS_ID, det_error);
    return result;
}

LIN_CODE Std_ReturnType Lin_CheckWakeup(uint8 Channel)
{
    Std_ReturnType status = E_NOT_OK;
    boolean det_enabled = FALSE;
    uint8 det_error = LIN_ERROR_NONE;
    Lin_WakeupNotificationType notify = NULL_PTR;
    uint32 source_mask = 0u;

    SchM_Enter_Lin_LIN_STATE();
    if (lin_config == NULL_PTR) {
        det_error = LIN_E_UNINIT;
    } else {
        det_enabled = lin_config->dev_error_detect;
        const uint8 slot = lin_find_slot(Channel);
        if (slot >= LIN_MAX_CHANNELS) {
            det_error = LIN_E_INVALID_CHANNEL;
        } else {
            const Lin_ChannelConfigType *cfg = &lin_config->channels[slot];
            if ((cfg->wakeup_support == TRUE) && (lin_states[slot].wakeup_pending == TRUE)) {
                lin_states[slot].wakeup_pending = FALSE;
                notify = cfg->wakeup_notification;
                source_mask = cfg->wakeup_source_mask;
                status = E_OK;
            }
        }
    }
    SchM_Exit_Lin_LIN_STATE();

    if ((status == E_OK) && (notify != NULL_PTR) && (source_mask != 0u)) {
        notify(source_mask);
    }
    lin_report_det(det_enabled, LIN_CHECK_WAKEUP_ID, det_error);
    return status;
}

LIN_CODE void Lin_RegisterBusObserver(Lin_BusTxObserverType Observer)
{
    SchM_Enter_Lin_LIN_STATE();
    lin_bus_observer = Observer;
    SchM_Exit_Lin_LIN_STATE();
}

LIN_CODE void Lin_RegisterBusEventObserver(Lin_BusEventObserverType Observer)
{
    SchM_Enter_Lin_LIN_STATE();
    lin_bus_event_observer = Observer;
    SchM_Exit_Lin_LIN_STATE();
}

LIN_CODE Std_ReturnType Lin_GetChannelDiagState(uint8 Channel, Lin_ChannelDiagStateType *StatePtr)
{
    Std_ReturnType status = E_NOT_OK;
    if (StatePtr != NULL_PTR) {
        SchM_Enter_Lin_LIN_STATE();
        if (lin_config != NULL_PTR) {
            const uint8 slot = lin_find_slot(Channel);
            if (slot < LIN_MAX_CHANNELS) {
                StatePtr->initialized = TRUE;
                StatePtr->status = lin_states[slot].status;
                StatePtr->wakeup_support = lin_config->channels[slot].wakeup_support;
                StatePtr->wakeup_pending = lin_states[slot].wakeup_pending;
                status = E_OK;
            }
        }
        SchM_Exit_Lin_LIN_STATE();
    }
    return status;
}

LIN_CODE Std_ReturnType Lin_ProvideSlaveResponse(
    uint8 Channel,
    uint8 FrameId,
    const uint8 *Data,
    Lin_FrameDlType Length,
    boolean CorruptChecksum)
{
    Std_ReturnType status = E_NOT_OK;
    if ((Data != NULL_PTR) && (FrameId <= LIN_FRAME_ID_MASK) && (Length >= 1u) &&
        (Length <= LIN_MAX_SDU_LENGTH)) {
        SchM_Enter_Lin_LIN_STATE();
        const uint8 slot = lin_find_slot(Channel);
        if (slot < LIN_MAX_CHANNELS) {
            Lin_SlaveSlotType *entry = &lin_states[slot].slave_slots[FrameId];
            entry->valid = TRUE;
            entry->corrupt_checksum = CorruptChecksum;
            entry->length = Length;
            lin_copy_bytes(entry->data, Data, Length);
            status = E_OK;
        }
        SchM_Exit_Lin_LIN_STATE();
    }
    return status;
}

LIN_CODE Std_ReturnType Lin_ClearSlaveResponse(uint8 Channel, uint8 FrameId)
{
    Std_ReturnType status = E_NOT_OK;
    if (FrameId <= LIN_FRAME_ID_MASK) {
        SchM_Enter_Lin_LIN_STATE();
        const uint8 slot = lin_find_slot(Channel);
        if (slot < LIN_MAX_CHANNELS) {
            lin_states[slot].slave_slots[FrameId].valid = FALSE;
            lin_states[slot].slave_slots[FrameId].corrupt_checksum = FALSE;
            lin_states[slot].slave_slots[FrameId].length = 0u;
            status = E_OK;
        }
        SchM_Exit_Lin_LIN_STATE();
    }
    return status;
}

LIN_CODE Std_ReturnType Lin_IndicateBusWakeup(uint8 Channel)
{
    Std_ReturnType status = E_NOT_OK;
    SchM_Enter_Lin_LIN_STATE();
    const uint8 slot = lin_find_slot(Channel);
    if (slot < LIN_MAX_CHANNELS) {
        const Lin_ChannelConfigType *cfg = &lin_config->channels[slot];
        if ((cfg->wakeup_support == TRUE) && (lin_states[slot].status == LIN_CH_SLEEP)) {
            lin_states[slot].wakeup_pending = TRUE;
            status = E_OK;
        }
    }
    SchM_Exit_Lin_LIN_STATE();
    return status;
}

#define LIN_STOP_SEC_CODE
#include "Lin_MemMap.h"
