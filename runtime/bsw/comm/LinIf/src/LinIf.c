/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinIf.c
 *  @module    LinIf  (BSW / Communication)
 *  @brief     LIN Interface (LinIf) master schedule table engine and frame
 *             router.
 *  @details   LINIF_STATE serializes channel state, schedule cursors, and
 *             staged TX buffers; all Lin, LinTrcv, PduR, LinSM, and DET calls
 *             execute strictly outside LINIF_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "LinIf.h"
#include "LinIf_Cfg.h"
#include "Det.h"
#include "SchM_LinIf.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LINIF_AR_RELEASE_MAJOR_VERSION) || !defined(LINIF_AR_RELEASE_MINOR_VERSION)
#error "LinIf.c -> LinIf_Cfg.h: missing AUTOSAR release"
#elif (LINIF_AR_RELEASE_MAJOR_VERSION != 4U) || (LINIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinIf.c -> LinIf_Cfg.h: incompatible AUTOSAR release"
#endif
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "LinIf.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinIf.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "LinIf.c -> SchM_LinIf.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinIf.c -> SchM_LinIf.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define LINIF_INSTANCE_ID           0u
#define LINIF_VENDOR_ID             0u
#define LINIF_ERROR_NONE            0xFFu /**< LINIF_E_UNINIT uses zero. */
#define LINIF_INVALID_FRAME_IDX     0xFFFFu
#define LINIF_INIT_ID               0x01u
#define LINIF_GET_VERSION_INFO_ID   0x03u
#define LINIF_SCHEDULE_REQUEST_ID   0x05u
#define LINIF_GOTO_SLEEP_ID         0x06u
#define LINIF_WAKEUP_ID             0x07u
#define LINIF_SET_TRCV_MODE_ID      0x08u
#define LINIF_GET_TRCV_MODE_ID      0x09u
#define LINIF_GET_TRCV_WU_REASON_ID 0x0Au
#define LINIF_SET_TRCV_WU_MODE_ID   0x0Bu
#define LINIF_TRANSMIT_ID           0x49u
#define LINIF_MAIN_FUNCTION_ID      0x80u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    boolean valid;                    /**< TRUE when payload bytes have been staged. */
    boolean pending_once;             /**< TRUE while an MRF request awaits its next slot. */
    uint8   data[LIN_MAX_SDU_LENGTH]; /**< Staged TX payload bytes. */
} LinIf_TxBufferType;

typedef struct
{
    boolean             operational;       /**< TRUE while awake and able to execute schedule slots. */
    boolean             wakeup_pending;    /**< TRUE when LinIf_Wakeup awaits main tick. */
    boolean             sleep_pending;     /**< TRUE when LinIf_GotoSleep awaits main tick. */
    boolean             schedule_pending;  /**< TRUE when a schedule change is queued. */
    LinIf_SchHandleType active_schedule;   /**< Currently executing schedule handle. */
    LinIf_SchHandleType pending_schedule;  /**< Queued schedule handle for next slot boundary. */
    LinIf_SchHandleType resume_schedule;   /**< Last continuous table interrupted by RUN_ONCE, or NULL. */
    boolean             frame_in_flight;   /**< TRUE while previous frame awaits GetStatus. */
    uint16              resume_entry;      /**< Next position in resume_schedule, zero for restart. */
    uint16              active_entry;      /**< Next entry index within active schedule table. */
    uint16              remaining_ticks;   /**< Ticks remaining before next schedule slot. */
    uint16              last_frame_index;  /**< Config frame index of in-flight frame. */
    boolean             has_active_slot;   /**< TRUE while Lin_SendFrame is executing a slot. */
    LinIf_SchHandleType last_schedule;     /**< Most recent dispatch, NULL before the first slot. */
    uint16              last_entry;        /**< Entry index of the most recent slot. */
    uint16              active_slot_frame; /**< Frame index currently dispatching. */
} LinIf_ChannelRuntimeType;

typedef struct
{
    boolean               valid;                          /**< TRUE when a frame slot should be transmitted now. */
    uint16                frame_index;                    /**< Selected frame index in config->frames[]. */
    uint8                 lin_channel;                    /**< Underlying Lin channel ID. */
    LinIf_FrameConfigType frame;                          /**< Copied immutable frame descriptor. */
    uint8                 staged_sdu[LIN_MAX_SDU_LENGTH]; /**< Copied staged TX payload when applicable. */
    boolean               send_frame;                     /**< FALSE when an idle MRF slot is skipped. */
    boolean               notify_schedule;                /**< TRUE when schedule switch confirmation must fire. */
    LinIf_SchHandleType   confirmed_schedule;             /**< Schedule handle for confirmation callback. */
    LinIf_SchHandleType   executed_schedule;              /**< Schedule handle of the slot selected to run. */
    uint16                executed_entry;                 /**< Entry index of the slot selected to run. */
} LinIf_SlotActionType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define LINIF_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "LinIf_MemMap.h"
/** Active LinIf configuration; protected by LINIF_STATE, set by LinIf_Init. */
static const LinIf_ConfigType *linif_config LINIF_SEC_VAR_CLEARED;
/** Per-channel runtime state; protected by LINIF_STATE, reset by LinIf_Init. */
static LinIf_ChannelRuntimeType linif_channels[LINIF_MAX_CHANNELS] LINIF_SEC_VAR_CLEARED;
/** Per-frame staged TX buffers; protected by LINIF_STATE, reset by LinIf_Init. */
static LinIf_TxBufferType linif_tx_buffers[LINIF_MAX_TX_BUFFERS] LINIF_SEC_VAR_CLEARED;
#define LINIF_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "LinIf_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "LinIf.c -> LinIf_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinIf.c -> LinIf_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define LINIF_START_SEC_CODE
#include "LinIf_MemMap.h"

static LINIF_SEC_CODE void
linif_report_det(boolean enabled, uint8 api_id, uint8 error_id)
{
    if ((enabled == TRUE) && (error_id != LINIF_ERROR_NONE))
    {
        (void)Det_ReportError(LINIF_MODULE_ID, LINIF_INSTANCE_ID, api_id, error_id);
    }
}

static LINIF_SEC_CODE void
linif_copy_bytes(uint8 *dst, const uint8 *src, uint8 length)
{
    for (uint8 i = 0u; i < length; ++i)
    {
        dst[i] = src[i];
    }
}

static LINIF_SEC_CODE uint8
linif_find_channel(const LinIf_ConfigType *cfg, NetworkHandleType channel)
{
    uint8 slot = LINIF_MAX_CHANNELS;
    if (cfg != NULL_PTR)
    {
        for (uint8 i = 0u; i < cfg->channel_count; ++i)
        {
            if (cfg->channels[i].comm_channel == channel)
            {
                slot = i;
                break;
            }
        }
    }
    return slot;
}

static LINIF_SEC_CODE const LinIf_ScheduleTableType *
linif_find_schedule(const LinIf_ConfigType *cfg, const LinIf_ChannelConfigType *ch, LinIf_SchHandleType handle)
{
    const LinIf_ScheduleTableType *found = NULL_PTR;
    for (uint16 i = 0u; i < ch->schedule_count; ++i)
    {
        const LinIf_ScheduleTableType *tbl = &cfg->schedules[ch->schedule_offset + i];
        if (tbl->handle == handle)
        {
            found = tbl;
            break;
        }
    }
    return found;
}

static LINIF_SEC_CODE boolean
linif_valid_frames(const LinIf_ConfigType *cfg)
{
    uint16  tx_indices[LINIF_MAX_TX_BUFFERS] = {0};
    uint8   count                            = 0u;
    boolean ok                               = TRUE;
    for (uint16 i = 0u; ok && (i < cfg->frame_count); ++i)
    {
        const LinIf_FrameConfigType *frame = &cfg->frames[i];
        if ((frame->data_length == 0u) || (frame->data_length > LIN_MAX_SDU_LENGTH) ||
            ((frame->kind == LINIF_FRAME_MRF) &&
             ((frame->direction != LINIF_PDU_TX) || (frame->data_length != LIN_MAX_SDU_LENGTH))))
        {
            ok = FALSE;
        }
        else if (frame->direction == LINIF_PDU_TX)
        {
            ok = (count < LINIF_MAX_TX_BUFFERS) && (frame->tx_buffer_slot < LINIF_MAX_TX_BUFFERS);
            for (uint8 j = 0u; ok && (j < count); ++j)
            {
                const LinIf_FrameConfigType *prior = &cfg->frames[tx_indices[j]];
                ok = (prior->tx_buffer_slot != frame->tx_buffer_slot) && (prior->tx_pdu_id != frame->tx_pdu_id);
            }
            if (ok == TRUE)
            {
                tx_indices[count] = i;
                ++count;
            }
        }
        else
        {
            ok = (frame->tx_buffer_slot == LINIF_INVALID_TX_BUFFER_SLOT);
        }
    }
    return ok;
}

static LINIF_SEC_CODE boolean
linif_valid_config(const LinIf_ConfigType *cfg)
{
    boolean ok = (cfg != NULL_PTR) && (cfg->channels != NULL_PTR) && (cfg->channel_count != 0u) &&
        (cfg->channel_count <= LINIF_MAX_CHANNELS);
    ok = ok && ((cfg->frame_count == 0u) || (cfg->frames != NULL_PTR));
    ok = ok && linif_valid_frames(cfg);
    ok = ok && ((cfg->schedule_count == 0u) || (cfg->schedules != NULL_PTR));
    ok = ok && ((cfg->entry_count == 0u) || (cfg->entries != NULL_PTR));
    for (uint8 i = 0u; ok && (i < cfg->channel_count); ++i)
    {
        const LinIf_ChannelConfigType *ch = &cfg->channels[i];
        if (((uint32)ch->frame_offset + (uint32)ch->frame_count) > (uint32)cfg->frame_count)
        {
            ok = FALSE;
        }
        if (((uint32)ch->schedule_offset + (uint32)ch->schedule_count) > (uint32)cfg->schedule_count)
        {
            ok = FALSE;
        }
        for (uint8 j = 0u; ok && (j < i); ++j)
        {
            if (cfg->channels[j].comm_channel == ch->comm_channel)
            {
                ok = FALSE;
            }
        }
    }
    for (uint16 s = 0u; ok && (s < cfg->schedule_count); ++s)
    {
        const LinIf_ScheduleTableType *tbl = &cfg->schedules[s];
        if ((tbl->handle == LINIF_NULL_SCHEDULE) ||
            (((uint32)tbl->entry_offset + (uint32)tbl->entry_count) > (uint32)cfg->entry_count))
        {
            ok = FALSE;
        }
    }
    for (uint16 e = 0u; ok && (e < cfg->entry_count); ++e)
    {
        if ((cfg->entries[e].frame_index >= cfg->frame_count) || (cfg->entries[e].delay_ticks == 0u))
        {
            ok = FALSE;
        }
    }
    return ok;
}

static LINIF_SEC_CODE void
linif_exec_wakeup(
    uint8                      slot,
    uint8                      lin_channel,
    boolean                    has_trcv,
    uint8                      trcv_channel,
    NetworkHandleType          comm_channel,
    LinIf_ModeConfirmationType cb)
{
    uint8  *dummy_sdu = NULL_PTR;
    boolean ok        = TRUE;
    if (has_trcv == TRUE)
    {
        ok = (LinTrcv_SetOpMode(trcv_channel, LINTRCV_TRCV_MODE_NORMAL) == E_OK);
    }
    const Lin_StatusType st = Lin_GetStatus(lin_channel, &dummy_sdu);
    if (ok && (st == LIN_CH_SLEEP))
    {
        ok = (Lin_Wakeup(lin_channel) == E_OK);
    }
    SchM_Enter_LinIf_LINIF_STATE();
    if (ok == TRUE)
    {
        linif_channels[slot].operational = TRUE;
    }
    SchM_Exit_LinIf_LINIF_STATE();
    if (cb != NULL_PTR)
    {
        cb(comm_channel, ok);
    }
}

static LINIF_SEC_CODE void
linif_exec_sleep(
    uint8                      slot,
    uint8                      lin_channel,
    boolean                    has_trcv,
    uint8                      trcv_channel,
    NetworkHandleType          comm_channel,
    LinIf_ModeConfirmationType cb)
{
    boolean ok = (Lin_GoToSleep(lin_channel) == E_OK);
    if (ok && (has_trcv == TRUE))
    {
        ok = (LinTrcv_SetOpMode(trcv_channel, LINTRCV_TRCV_MODE_SLEEP) == E_OK);
    }
    SchM_Enter_LinIf_LINIF_STATE();
    linif_channels[slot].operational      = FALSE;
    linif_channels[slot].active_schedule  = LINIF_NULL_SCHEDULE;
    linif_channels[slot].resume_schedule  = LINIF_NULL_SCHEDULE;
    linif_channels[slot].resume_entry     = 0u;
    linif_channels[slot].pending_schedule = LINIF_NULL_SCHEDULE;
    linif_channels[slot].schedule_pending = FALSE;
    linif_channels[slot].active_entry     = 0u;
    linif_channels[slot].remaining_ticks  = 0u;
    linif_channels[slot].frame_in_flight  = FALSE;
    SchM_Exit_LinIf_LINIF_STATE();
    if (cb != NULL_PTR)
    {
        cb(comm_channel, ok);
    }
}

static LINIF_SEC_CODE boolean
linif_step_sleep_wakeup(uint8 slot)
{
    boolean                    handled      = FALSE;
    boolean                    do_wakeup    = FALSE;
    boolean                    do_sleep     = FALSE;
    boolean                    has_trcv     = FALSE;
    uint8                      lin_channel  = 0u;
    uint8                      trcv_channel = 0u;
    NetworkHandleType          comm_channel = 0u;
    LinIf_ModeConfirmationType cb           = NULL_PTR;

    SchM_Enter_LinIf_LINIF_STATE();
    if (linif_config != NULL_PTR)
    {
        const LinIf_ChannelConfigType *ch = &linif_config->channels[slot];
        LinIf_ChannelRuntimeType      *rt = &linif_channels[slot];
        comm_channel                      = ch->comm_channel;
        lin_channel                       = ch->lin_channel;
        has_trcv                          = ch->has_trcv;
        trcv_channel                      = ch->trcv_channel;
        if (rt->wakeup_pending == TRUE)
        {
            rt->wakeup_pending = FALSE;
            do_wakeup          = TRUE;
            cb                 = linif_config->wakeup_confirmation;
        }
        else if (rt->sleep_pending == TRUE)
        {
            rt->sleep_pending = FALSE;
            do_sleep          = TRUE;
            cb                = linif_config->sleep_confirmation;
        }
        else
        {
            /* No sleep or wakeup transition pending on this channel. */
        }
    }
    SchM_Exit_LinIf_LINIF_STATE();

    if (do_wakeup == TRUE)
    {
        linif_exec_wakeup(slot, lin_channel, has_trcv, trcv_channel, comm_channel, cb);
        handled = TRUE;
    }
    else if (do_sleep == TRUE)
    {
        linif_exec_sleep(slot, lin_channel, has_trcv, trcv_channel, comm_channel, cb);
        handled = TRUE;
    }
    else
    {
        /* Neither wakeup nor sleep requested. */
    }
    return handled;
}

static LINIF_SEC_CODE void
linif_notify_rx_done(
    NetworkHandleType            comm_channel,
    const LinIf_FrameConfigType *frame,
    Lin_StatusType               status,
    const uint8                 *sdu_ptr,
    LinIf_RxIndicationType       rx_cb,
    LinIf_DiagRxHookType         diag_rx_cb,
    boolean                      det_enabled)
{
    if ((status == LIN_RX_OK) && (sdu_ptr != NULL_PTR))
    {
        uint8       rx_copy[LIN_MAX_SDU_LENGTH] = {0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u};
        PduInfoType pdu                         = {rx_copy, NULL_PTR, frame->data_length};
        linif_copy_bytes(rx_copy, sdu_ptr, frame->data_length);
        if ((frame->kind == LINIF_FRAME_SRF) && (diag_rx_cb != NULL_PTR))
        {
            diag_rx_cb(comm_channel, &pdu);
        }
        else if ((frame->kind == LINIF_FRAME_UNCONDITIONAL) && (rx_cb != NULL_PTR))
        {
            rx_cb(frame->upper_pdu_id, &pdu);
        }
        else
        {
            /* No upper RX indication registered. */
        }
    }
    else if ((status == LIN_RX_ERROR) && (det_enabled == TRUE))
    {
        (void)Det_ReportRuntimeError(LINIF_MODULE_ID, LINIF_INSTANCE_ID, LINIF_MAIN_FUNCTION_ID, LINIF_E_RESPONSE);
    }
    else
    {
        /* No slave response or runtime reporting disabled. */
    }
}

static LINIF_SEC_CODE void
linif_complete_in_flight(uint8 slot)
{
    boolean               in_flight    = FALSE;
    uint8                 lin_channel  = 0u;
    NetworkHandleType     comm_channel = 0u;
    LinIf_FrameConfigType frame        = {
        0u,
        LIN_ENHANCED_CS,
        0u,
        LINIF_FRAME_UNCONDITIONAL,
        LINIF_PDU_INTERNAL,
        0u,
        0u,
        FALSE,
        LINIF_INVALID_TX_BUFFER_SLOT};
    LinIf_RxIndicationType   rx_cb       = NULL_PTR;
    LinIf_TxConfirmationType tx_cb       = NULL_PTR;
    LinIf_DiagRxHookType     diag_rx_cb  = NULL_PTR;
    LinIf_DiagTxHookType     diag_tx_cb  = NULL_PTR;
    boolean                  det_enabled = FALSE;

    SchM_Enter_LinIf_LINIF_STATE();
    if ((linif_config != NULL_PTR) && (linif_channels[slot].frame_in_flight == TRUE))
    {
        const uint16 idx                     = linif_channels[slot].last_frame_index;
        linif_channels[slot].frame_in_flight = FALSE;
        if (idx < linif_config->frame_count)
        {
            in_flight    = TRUE;
            lin_channel  = linif_config->channels[slot].lin_channel;
            comm_channel = linif_config->channels[slot].comm_channel;
            frame        = linif_config->frames[idx];
            rx_cb        = linif_config->rx_indication;
            tx_cb        = linif_config->tx_confirmation;
            diag_rx_cb   = linif_config->diag_rx_indication;
            diag_tx_cb   = linif_config->diag_tx_confirmation;
            det_enabled  = linif_config->dev_error_detect;
        }
    }
    SchM_Exit_LinIf_LINIF_STATE();

    if (in_flight == TRUE)
    {
        uint8               *sdu_ptr = NULL_PTR;
        const Lin_StatusType status  = Lin_GetStatus(lin_channel, &sdu_ptr);
        if (frame.direction == LINIF_PDU_TX)
        {
            const Std_ReturnType res = (status == LIN_TX_OK) ? E_OK : E_NOT_OK;
            if ((frame.kind == LINIF_FRAME_MRF) && (diag_tx_cb != NULL_PTR))
            {
                diag_tx_cb(comm_channel, res);
            }
            else if ((frame.kind == LINIF_FRAME_UNCONDITIONAL) && (tx_cb != NULL_PTR))
            {
                tx_cb(frame.upper_pdu_id, res);
            }
            else
            {
                /* No upper TX confirmation registered. */
            }
        }
        else if (frame.direction == LINIF_PDU_RX)
        {
            linif_notify_rx_done(comm_channel, &frame, status, sdu_ptr, rx_cb, diag_rx_cb, det_enabled);
        }
        else
        {
            /* Internal frame requires no upper callback. */
        }
    }
}

static LINIF_SEC_CODE void
linif_stage_slot_entry_locked(
    const LinIf_ChannelConfigType *ch,
    LinIf_ChannelRuntimeType      *rt,
    const LinIf_ScheduleTableType *tbl,
    LinIf_SlotActionType          *action)
{
    if (rt->active_entry >= tbl->entry_count)
    {
        rt->active_entry = 0u;
    }
    const LinIf_ScheduleEntryType *entry = &linif_config->entries[tbl->entry_offset + rt->active_entry];
    action->valid                        = TRUE;
    action->frame_index                  = entry->frame_index;
    action->lin_channel                  = ch->lin_channel;
    action->frame                        = linif_config->frames[entry->frame_index];
    action->send_frame                   = TRUE;
    action->executed_schedule            = tbl->handle;
    action->executed_entry               = rt->active_entry;
    if (action->frame.direction == LINIF_PDU_TX)
    {
        const uint8 slot   = action->frame.tx_buffer_slot;
        action->send_frame = FALSE;
        if (slot < LINIF_MAX_TX_BUFFERS)
        {
            LinIf_TxBufferType *buf = &linif_tx_buffers[slot];
            if (action->frame.kind == LINIF_FRAME_MRF)
            {
                action->send_frame = (buf->valid == TRUE) && (buf->pending_once == TRUE);
                buf->pending_once  = FALSE;
            }
            else
            {
                action->send_frame = (buf->valid == TRUE) ||
                    ((action->frame.use_trigger_transmit == TRUE) && (linif_config->trigger_transmit != NULL_PTR));
            }
            if ((action->send_frame == TRUE) && (buf->valid == TRUE))
            {
                linif_copy_bytes(action->staged_sdu, buf->data, action->frame.data_length);
            }
        }
    }
    rt->remaining_ticks = entry->delay_ticks;
    ++rt->active_entry;
    if ((rt->active_entry >= tbl->entry_count) && (tbl->run_mode == LINIF_RUN_CONTINUOUS))
    {
        rt->active_entry = 0u;
    }
}

/* At a slot boundary only NULL can interrupt RUN_ONCE. Chained one-shot tables
 * retain a single return position (SWS_LinIf_00393, 00397, 00444, 00485). */
static LINIF_SEC_CODE const LinIf_ScheduleTableType *
linif_select_schedule_locked(
    const LinIf_ChannelConfigType *ch,
    LinIf_ChannelRuntimeType      *rt,
    LinIf_SlotActionType          *action)
{
    const LinIf_ScheduleTableType *current  = linif_find_schedule(linif_config, ch, rt->active_schedule);
    const boolean                  once     = (current != NULL_PTR) && (current->run_mode == LINIF_RUN_ONCE);
    const boolean                  finished = once && (rt->active_entry >= current->entry_count);
    if (rt->schedule_pending && ((!once) || finished || (rt->pending_schedule == LINIF_NULL_SCHEDULE)))
    {
        const LinIf_ScheduleTableType *next = linif_find_schedule(linif_config, ch, rt->pending_schedule);
        if ((next == NULL_PTR) || (next->run_mode == LINIF_RUN_CONTINUOUS))
        {
            rt->resume_schedule = LINIF_NULL_SCHEDULE;
            rt->resume_entry    = 0u;
        }
        else if ((current != NULL_PTR) && (!once))
        {
            rt->resume_schedule = current->handle;
            rt->resume_entry    = (current->resume_pos == LINIF_CONTINUE_AT_IT_POINT) ? rt->active_entry : 0u;
        }
        else
        {
            /* No continuous table was interrupted at this boundary. */
        }
        rt->schedule_pending    = FALSE;
        rt->active_schedule     = rt->pending_schedule;
        rt->active_entry        = 0u;
        current                 = next;
        action->notify_schedule = TRUE;
    }
    else if (finished)
    {
        rt->active_schedule     = rt->resume_schedule;
        rt->active_entry        = rt->resume_entry;
        rt->resume_schedule     = LINIF_NULL_SCHEDULE;
        rt->resume_entry        = 0u;
        current                 = linif_find_schedule(linif_config, ch, rt->active_schedule);
        action->notify_schedule = TRUE;
    }
    else
    {
        /* Continue the current schedule. */
    }
    action->confirmed_schedule = rt->active_schedule;
    return current;
}

static LINIF_SEC_CODE void
linif_prepare_slot_locked(uint8 slot, LinIf_SlotActionType *action)
{
    const LinIf_ChannelConfigType *ch       = &linif_config->channels[slot];
    LinIf_ChannelRuntimeType      *rt       = &linif_channels[slot];
    boolean                        slot_due = FALSE;

    action->valid           = FALSE;
    action->send_frame      = FALSE;
    action->notify_schedule = FALSE;
    if (rt->operational == TRUE)
    {
        if (rt->remaining_ticks > 0u)
        {
            --rt->remaining_ticks;
        }
        slot_due = (rt->remaining_ticks == 0u);
    }
    if (slot_due == TRUE)
    {
        const LinIf_ScheduleTableType *tbl = linif_select_schedule_locked(ch, rt, action);
        if ((tbl != NULL_PTR) && (tbl->entry_count > 0u))
        {
            linif_stage_slot_entry_locked(ch, rt, tbl, action);
        }
    }
}

static LINIF_SEC_CODE void
linif_execute_slot_action(
    uint8                          slot,
    NetworkHandleType              comm_channel,
    LinIf_SlotActionType          *action,
    LinIf_TriggerTransmitType      trigger_cb,
    LinIf_ScheduleConfirmationType sched_cb)
{
    if ((action->notify_schedule == TRUE) && (sched_cb != NULL_PTR))
    {
        sched_cb(comm_channel, action->confirmed_schedule);
    }
    if ((action->valid == TRUE) && (action->send_frame == TRUE))
    {
        Lin_PduType pdu;
        boolean     ready = TRUE;
        pdu.Pid           = action->frame.pid;
        pdu.Cs            = action->frame.cs_model;
        /* cppcheck-suppress misra-c2012-7.3 ; Cppcheck 2.21 rawTokens regex falsely matches AUTOSAR
         * SWS_Lin_00232 field name Dl */
        pdu.Dl     = action->frame.data_length;
        pdu.SduPtr = action->staged_sdu;
        if (action->frame.direction == LINIF_PDU_TX)
        {
            pdu.Drc = LIN_FRAMERESPONSE_TX;
            if ((action->frame.use_trigger_transmit == TRUE) && (trigger_cb != NULL_PTR))
            {
                PduInfoType info = {action->staged_sdu, NULL_PTR, action->frame.data_length};
                ready            = (trigger_cb(action->frame.upper_pdu_id, &info) == E_OK);
                ready =
                    ready && (info.SduLength == action->frame.data_length) && (info.SduDataPtr == action->staged_sdu);
            }
        }
        else if (action->frame.direction == LINIF_PDU_RX)
        {
            pdu.Drc    = LIN_FRAMERESPONSE_RX;
            pdu.SduPtr = NULL_PTR;
        }
        else
        {
            pdu.Drc    = LIN_FRAMERESPONSE_IGNORE;
            pdu.SduPtr = NULL_PTR;
        }
        if (ready == TRUE)
        {
            Std_ReturnType send_status;
            SchM_Enter_LinIf_LINIF_STATE();
            linif_channels[slot].has_active_slot   = TRUE;
            linif_channels[slot].active_slot_frame = action->frame_index;
            linif_channels[slot].last_schedule     = action->executed_schedule;
            linif_channels[slot].last_entry        = action->executed_entry;
            SchM_Exit_LinIf_LINIF_STATE();

            send_status = Lin_SendFrame(action->lin_channel, &pdu);

            SchM_Enter_LinIf_LINIF_STATE();
            linif_channels[slot].has_active_slot = FALSE;
            if (send_status == E_OK)
            {
                linif_channels[slot].frame_in_flight  = TRUE;
                linif_channels[slot].last_frame_index = action->frame_index;
            }
            SchM_Exit_LinIf_LINIF_STATE();
        }
    }
}

#define LINIF_STOP_SEC_CODE
#include "LinIf_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define LINIF_START_SEC_CODE
#include "LinIf_MemMap.h"

LINIF_SEC_CODE void
LinIf_Init(const LinIf_ConfigType *ConfigPtr)
{
    boolean det_enabled = (LINIF_DEV_ERROR_DETECT == STD_ON);
    uint8   det_error   = LINIF_ERROR_NONE;

    if (linif_valid_config(ConfigPtr) == FALSE)
    {
        if (ConfigPtr != NULL_PTR)
        {
            det_enabled = ConfigPtr->dev_error_detect;
        }
        det_error = LINIF_E_INIT_FAILED;
    }
    else
    {
        SchM_Enter_LinIf_LINIF_STATE();
        linif_config = ConfigPtr;
        for (uint8 i = 0u; i < LINIF_MAX_CHANNELS; ++i)
        {
            linif_channels[i].operational       = FALSE;
            linif_channels[i].wakeup_pending    = FALSE;
            linif_channels[i].sleep_pending     = FALSE;
            linif_channels[i].schedule_pending  = FALSE;
            linif_channels[i].active_schedule   = LINIF_NULL_SCHEDULE;
            linif_channels[i].resume_schedule   = LINIF_NULL_SCHEDULE;
            linif_channels[i].resume_entry      = 0u;
            linif_channels[i].pending_schedule  = LINIF_NULL_SCHEDULE;
            linif_channels[i].active_entry      = 0u;
            linif_channels[i].remaining_ticks   = 0u;
            linif_channels[i].frame_in_flight   = FALSE;
            linif_channels[i].last_frame_index  = LINIF_INVALID_FRAME_IDX;
            linif_channels[i].last_schedule     = LINIF_NULL_SCHEDULE;
            linif_channels[i].last_entry        = 0u;
            linif_channels[i].has_active_slot   = FALSE;
            linif_channels[i].active_slot_frame = LINIF_INVALID_FRAME_IDX;
        }
        for (uint16 b = 0u; b < LINIF_MAX_TX_BUFFERS; ++b)
        {
            linif_tx_buffers[b].valid        = FALSE;
            linif_tx_buffers[b].pending_once = FALSE;
            for (uint8 k = 0u; k < LIN_MAX_SDU_LENGTH; ++k)
            {
                linif_tx_buffers[b].data[k] = 0u;
            }
        }
        SchM_Exit_LinIf_LINIF_STATE();
    }
    linif_report_det(det_enabled, LINIF_INIT_ID, det_error);
}

LINIF_SEC_CODE void
LinIf_GetVersionInfo(Std_VersionInfoType *versioninfo)
{
    if (versioninfo == NULL_PTR)
    {
        boolean det_enabled = (LINIF_DEV_ERROR_DETECT == STD_ON);
        SchM_Enter_LinIf_LINIF_STATE();
        if (linif_config != NULL_PTR)
        {
            det_enabled = linif_config->dev_error_detect;
        }
        SchM_Exit_LinIf_LINIF_STATE();
        linif_report_det(det_enabled, LINIF_GET_VERSION_INFO_ID, LINIF_E_PARAM_POINTER);
    }
    else
    {
        versioninfo->vendorID         = LINIF_VENDOR_ID;
        versioninfo->moduleID         = LINIF_MODULE_ID;
        versioninfo->sw_major_version = LINIF_SW_MAJOR_VERSION;
        versioninfo->sw_minor_version = LINIF_SW_MINOR_VERSION;
        versioninfo->sw_patch_version = LINIF_SW_PATCH_VERSION;
    }
}

LINIF_SEC_CODE void
LinIf_MainFunctionChannel(NetworkHandleType Channel)
{
    uint8                          slot       = LINIF_MAX_CHANNELS;
    LinIf_TriggerTransmitType      trigger_cb = NULL_PTR;
    LinIf_ScheduleConfirmationType sched_cb   = NULL_PTR;

    SchM_Enter_LinIf_LINIF_STATE();
    if (linif_config != NULL_PTR)
    {
        slot       = linif_find_channel(linif_config, Channel);
        trigger_cb = linif_config->trigger_transmit;
        sched_cb   = linif_config->sched_confirmation;
    }
    SchM_Exit_LinIf_LINIF_STATE();

    if (slot < LINIF_MAX_CHANNELS)
    {
        linif_complete_in_flight(slot);
        if (linif_step_sleep_wakeup(slot) == FALSE)
        {
            LinIf_SlotActionType action = {0};
            SchM_Enter_LinIf_LINIF_STATE();
            if (linif_config != NULL_PTR)
            {
                linif_prepare_slot_locked(slot, &action);
            }
            SchM_Exit_LinIf_LINIF_STATE();
            linif_execute_slot_action(slot, Channel, &action, trigger_cb, sched_cb);
        }
    }
}

LINIF_SEC_CODE void
LinIf_MainFunction(void)
{
    NetworkHandleType handles[LINIF_MAX_CHANNELS];
    uint8             count = 0u;
    for (uint8 i = 0u; i < LINIF_MAX_CHANNELS; ++i)
    {
        handles[i] = 0u;
    }

    SchM_Enter_LinIf_LINIF_STATE();
    if (linif_config != NULL_PTR)
    {
        count = linif_config->channel_count;
        for (uint8 i = 0u; i < count; ++i)
        {
            handles[i] = linif_config->channels[i].comm_channel;
        }
    }
    SchM_Exit_LinIf_LINIF_STATE();

    for (uint8 i = 0u; i < count; ++i)
    {
        LinIf_MainFunctionChannel(handles[i]);
    }
}

LINIF_SEC_CODE Std_ReturnType
LinIf_ScheduleRequest(NetworkHandleType Channel, LinIf_SchHandleType ScheduleTableIdx)
{
    Std_ReturnType status      = E_NOT_OK;
    boolean        det_enabled = (LINIF_DEV_ERROR_DETECT == STD_ON);
    uint8          det_error   = LINIF_ERROR_NONE;

    SchM_Enter_LinIf_LINIF_STATE();
    if (linif_config == NULL_PTR)
    {
        det_error = LINIF_E_UNINIT;
    }
    else
    {
        det_enabled      = linif_config->dev_error_detect;
        const uint8 slot = linif_find_channel(linif_config, Channel);
        if (slot >= LINIF_MAX_CHANNELS)
        {
            det_error = LINIF_E_NONEXISTENT_CHANNEL;
        }
        else if (linif_channels[slot].operational == FALSE)
        {
            det_error = LINIF_E_SCHEDULE_REQUEST_ERROR;
        }
        else if (
            (ScheduleTableIdx != LINIF_NULL_SCHEDULE) &&
            (linif_find_schedule(linif_config, &linif_config->channels[slot], ScheduleTableIdx) == NULL_PTR))
        {
            det_error = LINIF_E_PARAMETER;
        }
        else
        {
            linif_channels[slot].pending_schedule = ScheduleTableIdx;
            linif_channels[slot].schedule_pending = TRUE;
            status                                = E_OK;
        }
    }
    SchM_Exit_LinIf_LINIF_STATE();

    linif_report_det(det_enabled, LINIF_SCHEDULE_REQUEST_ID, det_error);
    return status;
}

LINIF_SEC_CODE Std_ReturnType
LinIf_GotoSleep(NetworkHandleType Channel)
{
    Std_ReturnType status      = E_NOT_OK;
    boolean        det_enabled = (LINIF_DEV_ERROR_DETECT == STD_ON);
    uint8          det_error   = LINIF_ERROR_NONE;

    SchM_Enter_LinIf_LINIF_STATE();
    if (linif_config == NULL_PTR)
    {
        det_error = LINIF_E_UNINIT;
    }
    else
    {
        det_enabled      = linif_config->dev_error_detect;
        const uint8 slot = linif_find_channel(linif_config, Channel);
        if (slot >= LINIF_MAX_CHANNELS)
        {
            det_error = LINIF_E_NONEXISTENT_CHANNEL;
        }
        else
        {
            linif_channels[slot].sleep_pending  = TRUE;
            linif_channels[slot].wakeup_pending = FALSE;
            status                              = E_OK;
        }
    }
    SchM_Exit_LinIf_LINIF_STATE();

    linif_report_det(det_enabled, LINIF_GOTO_SLEEP_ID, det_error);
    return status;
}

LINIF_SEC_CODE Std_ReturnType
LinIf_Wakeup(NetworkHandleType Channel)
{
    Std_ReturnType status      = E_NOT_OK;
    boolean        det_enabled = (LINIF_DEV_ERROR_DETECT == STD_ON);
    uint8          det_error   = LINIF_ERROR_NONE;

    SchM_Enter_LinIf_LINIF_STATE();
    if (linif_config == NULL_PTR)
    {
        det_error = LINIF_E_UNINIT;
    }
    else
    {
        det_enabled      = linif_config->dev_error_detect;
        const uint8 slot = linif_find_channel(linif_config, Channel);
        if (slot >= LINIF_MAX_CHANNELS)
        {
            det_error = LINIF_E_NONEXISTENT_CHANNEL;
        }
        else
        {
            linif_channels[slot].wakeup_pending = TRUE;
            linif_channels[slot].sleep_pending  = FALSE;
            status                              = E_OK;
        }
    }
    SchM_Exit_LinIf_LINIF_STATE();

    linif_report_det(det_enabled, LINIF_WAKEUP_ID, det_error);
    return status;
}

LINIF_SEC_CODE Std_ReturnType
LinIf_Transmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr)
{
    Std_ReturnType status      = E_NOT_OK;
    boolean        det_enabled = (LINIF_DEV_ERROR_DETECT == STD_ON);
    uint8          det_error   = LINIF_ERROR_NONE;

    SchM_Enter_LinIf_LINIF_STATE();
    if (linif_config == NULL_PTR)
    {
        det_error = LINIF_E_UNINIT;
    }
    else
    {
        det_enabled = linif_config->dev_error_detect;
        if ((PduInfoPtr == NULL_PTR) || (PduInfoPtr->SduDataPtr == NULL_PTR))
        {
            det_error = LINIF_E_PARAM_POINTER;
        }
        else
        {
            const LinIf_FrameConfigType *found = NULL_PTR;
            for (uint16 i = 0u; i < linif_config->frame_count; ++i)
            {
                if ((linif_config->frames[i].direction == LINIF_PDU_TX) &&
                    (linif_config->frames[i].tx_pdu_id == TxPduId))
                {
                    found = &linif_config->frames[i];
                    break;
                }
            }
            if ((found == NULL_PTR) || (found->tx_buffer_slot >= LINIF_MAX_TX_BUFFERS) ||
                (PduInfoPtr->SduLength == 0u) || (PduInfoPtr->SduLength > (PduLengthType)found->data_length))
            {
                det_error = LINIF_E_PARAMETER;
            }
            else
            {
                LinIf_TxBufferType *buf      = &linif_tx_buffers[found->tx_buffer_slot];
                const uint8         copy_len = (uint8)PduInfoPtr->SduLength;
                for (uint8 k = 0u; k < LIN_MAX_SDU_LENGTH; ++k)
                {
                    buf->data[k] = 0xFFu;
                }
                linif_copy_bytes(buf->data, PduInfoPtr->SduDataPtr, copy_len);
                buf->valid        = TRUE;
                buf->pending_once = TRUE;
                status            = E_OK;
            }
        }
    }
    SchM_Exit_LinIf_LINIF_STATE();

    linif_report_det(det_enabled, LINIF_TRANSMIT_ID, det_error);
    return status;
}

LINIF_SEC_CODE Std_ReturnType
LinIf_SetTrcvMode(NetworkHandleType Channel, LinTrcv_TrcvModeType TransceiverMode)
{
    Std_ReturnType status       = E_NOT_OK;
    boolean        det_enabled  = (LINIF_DEV_ERROR_DETECT == STD_ON);
    uint8          det_error    = LINIF_ERROR_NONE;
    boolean        has_trcv     = FALSE;
    uint8          trcv_channel = 0u;

    SchM_Enter_LinIf_LINIF_STATE();
    if (linif_config == NULL_PTR)
    {
        det_error = LINIF_E_UNINIT;
    }
    else
    {
        det_enabled      = linif_config->dev_error_detect;
        const uint8 slot = linif_find_channel(linif_config, Channel);
        if (slot >= LINIF_MAX_CHANNELS)
        {
            det_error = LINIF_E_NONEXISTENT_CHANNEL;
        }
        else if (linif_config->channels[slot].has_trcv == FALSE)
        {
            det_error = LINIF_E_PARAMETER;
        }
        else
        {
            has_trcv     = TRUE;
            trcv_channel = linif_config->channels[slot].trcv_channel;
        }
    }
    SchM_Exit_LinIf_LINIF_STATE();

    if (has_trcv == TRUE)
    {
        status = LinTrcv_SetOpMode(trcv_channel, TransceiverMode);
        if (status != E_OK)
        {
            det_error = LINIF_E_TRCV_INV_MODE;
        }
    }
    linif_report_det(det_enabled, LINIF_SET_TRCV_MODE_ID, det_error);
    return status;
}

LINIF_SEC_CODE Std_ReturnType
LinIf_GetTrcvMode(NetworkHandleType Channel, LinTrcv_TrcvModeType *TransceiverModePtr)
{
    Std_ReturnType status       = E_NOT_OK;
    boolean        det_enabled  = (LINIF_DEV_ERROR_DETECT == STD_ON);
    uint8          det_error    = LINIF_ERROR_NONE;
    boolean        has_trcv     = FALSE;
    uint8          trcv_channel = 0u;

    SchM_Enter_LinIf_LINIF_STATE();
    if (linif_config == NULL_PTR)
    {
        det_error = LINIF_E_UNINIT;
    }
    else
    {
        det_enabled      = linif_config->dev_error_detect;
        const uint8 slot = linif_find_channel(linif_config, Channel);
        if (slot >= LINIF_MAX_CHANNELS)
        {
            det_error = LINIF_E_NONEXISTENT_CHANNEL;
        }
        else if (TransceiverModePtr == NULL_PTR)
        {
            det_error = LINIF_E_PARAM_POINTER;
        }
        else if (linif_config->channels[slot].has_trcv == FALSE)
        {
            det_error = LINIF_E_PARAMETER;
        }
        else
        {
            has_trcv     = TRUE;
            trcv_channel = linif_config->channels[slot].trcv_channel;
        }
    }
    SchM_Exit_LinIf_LINIF_STATE();

    if (has_trcv == TRUE)
    {
        status = LinTrcv_GetOpMode(trcv_channel, TransceiverModePtr);
    }
    linif_report_det(det_enabled, LINIF_GET_TRCV_MODE_ID, det_error);
    return status;
}

LINIF_SEC_CODE Std_ReturnType
LinIf_GetTrcvWakeupReason(NetworkHandleType Channel, LinTrcv_TrcvWakeupReasonType *TrcvWuReasonPtr)
{
    Std_ReturnType status       = E_NOT_OK;
    boolean        det_enabled  = (LINIF_DEV_ERROR_DETECT == STD_ON);
    uint8          det_error    = LINIF_ERROR_NONE;
    boolean        has_trcv     = FALSE;
    uint8          trcv_channel = 0u;

    SchM_Enter_LinIf_LINIF_STATE();
    if (linif_config == NULL_PTR)
    {
        det_error = LINIF_E_UNINIT;
    }
    else
    {
        det_enabled      = linif_config->dev_error_detect;
        const uint8 slot = linif_find_channel(linif_config, Channel);
        if (slot >= LINIF_MAX_CHANNELS)
        {
            det_error = LINIF_E_NONEXISTENT_CHANNEL;
        }
        else if (TrcvWuReasonPtr == NULL_PTR)
        {
            det_error = LINIF_E_PARAM_POINTER;
        }
        else if (linif_config->channels[slot].has_trcv == FALSE)
        {
            det_error = LINIF_E_PARAMETER;
        }
        else
        {
            has_trcv     = TRUE;
            trcv_channel = linif_config->channels[slot].trcv_channel;
        }
    }
    SchM_Exit_LinIf_LINIF_STATE();

    if (has_trcv == TRUE)
    {
        status = LinTrcv_GetBusWuReason(trcv_channel, TrcvWuReasonPtr);
    }
    linif_report_det(det_enabled, LINIF_GET_TRCV_WU_REASON_ID, det_error);
    return status;
}

LINIF_SEC_CODE Std_ReturnType
LinIf_SetTrcvWakeupMode(NetworkHandleType Channel, LinTrcv_TrcvWakeupModeType LinTrcvWakeupMode)
{
    Std_ReturnType status       = E_NOT_OK;
    boolean        det_enabled  = (LINIF_DEV_ERROR_DETECT == STD_ON);
    uint8          det_error    = LINIF_ERROR_NONE;
    boolean        has_trcv     = FALSE;
    uint8          trcv_channel = 0u;

    SchM_Enter_LinIf_LINIF_STATE();
    if (linif_config == NULL_PTR)
    {
        det_error = LINIF_E_UNINIT;
    }
    else
    {
        det_enabled      = linif_config->dev_error_detect;
        const uint8 slot = linif_find_channel(linif_config, Channel);
        if (slot >= LINIF_MAX_CHANNELS)
        {
            det_error = LINIF_E_NONEXISTENT_CHANNEL;
        }
        else if (linif_config->channels[slot].has_trcv == FALSE)
        {
            det_error = LINIF_E_PARAMETER;
        }
        else
        {
            has_trcv     = TRUE;
            trcv_channel = linif_config->channels[slot].trcv_channel;
        }
    }
    SchM_Exit_LinIf_LINIF_STATE();

    if (has_trcv == TRUE)
    {
        status = LinTrcv_SetWakeupMode(trcv_channel, LinTrcvWakeupMode);
    }
    linif_report_det(det_enabled, LINIF_SET_TRCV_WU_MODE_ID, det_error);
    return status;
}

LINIF_SEC_CODE Std_ReturnType
LinIf_GetCurrentSlotContext(uint8 LinChannel, LinIf_SlotContextType *ContextPtr)
{
    Std_ReturnType status = E_NOT_OK;
    if (ContextPtr != NULL_PTR)
    {
        SchM_Enter_LinIf_LINIF_STATE();
        if (linif_config != NULL_PTR)
        {
            for (uint8 i = 0u; i < linif_config->channel_count; ++i)
            {
                if (linif_config->channels[i].lin_channel == LinChannel)
                {
                    ContextPtr->valid           = linif_channels[i].has_active_slot;
                    ContextPtr->comm_channel    = linif_config->channels[i].comm_channel;
                    ContextPtr->schedule_handle = linif_channels[i].last_schedule;
                    ContextPtr->entry_index     = linif_channels[i].last_entry;
                    ContextPtr->frame_index     = linif_channels[i].active_slot_frame;
                    status                      = E_OK;
                    break;
                }
            }
        }
        SchM_Exit_LinIf_LINIF_STATE();
    }
    return status;
}

LINIF_SEC_CODE Std_ReturnType
LinIf_GetChannelRuntimeState(NetworkHandleType Channel, LinIf_ChannelRuntimeStateType *StatePtr)
{
    Std_ReturnType status = E_NOT_OK;
    if (StatePtr != NULL_PTR)
    {
        SchM_Enter_LinIf_LINIF_STATE();
        if (linif_config != NULL_PTR)
        {
            const uint8 slot = linif_find_channel(linif_config, Channel);
            if (slot < LINIF_MAX_CHANNELS)
            {
                const LinIf_ChannelRuntimeType *rt = &linif_channels[slot];
                StatePtr->operational              = rt->operational;
                StatePtr->active_schedule          = rt->active_schedule;
                StatePtr->pending_schedule         = rt->pending_schedule;
                StatePtr->schedule_pending         = rt->schedule_pending;
                StatePtr->has_last_slot            = (rt->last_schedule != LINIF_NULL_SCHEDULE);
                StatePtr->last_schedule            = rt->last_schedule;
                StatePtr->last_entry               = rt->last_entry;
                StatePtr->next_entry               = rt->active_entry;
                StatePtr->remaining_ticks          = rt->remaining_ticks;
                status                             = E_OK;
            }
        }
        SchM_Exit_LinIf_LINIF_STATE();
    }
    return status;
}

#define LINIF_STOP_SEC_CODE
#include "LinIf_MemMap.h"
