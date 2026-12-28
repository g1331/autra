/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Gpt.c
 *  @module    Gpt  (MCAL)
 *  @brief     Deterministic General Purpose Timer (GPT) MCAL channel driver.
 *  @details   GPT_STATE serializes channel state transitions; DET and
 *             notification callbacks always run outside GPT_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Gpt.h"
#include "Gpt_Host.h"
#include "Det.h"
#include "SchM_Gpt.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Gpt.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Gpt.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Gpt.c -> SchM_Gpt.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Gpt.c -> SchM_Gpt.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define GPT_INSTANCE_ID             0u
#define GPT_VENDOR_ID               0u
#define GPT_ERROR_NONE              0u
#define GPT_GET_VERSION_INFO_ID     0x00u
#define GPT_INIT_ID                 0x01u
#define GPT_DEINIT_ID               0x02u
#define GPT_GET_TIME_ELAPSED_ID     0x03u
#define GPT_GET_TIME_REMAINING_ID   0x04u
#define GPT_START_TIMER_ID          0x05u
#define GPT_STOP_TIMER_ID           0x06u
#define GPT_ENABLE_NOTIFICATION_ID  0x07u
#define GPT_DISABLE_NOTIFICATION_ID 0x08u
#define GPT_SET_MODE_ID             0x09u
#define GPT_NS_PER_SECOND           UINT64_C(1000000000)
#define GPT_MAX_FREQUENCY_HZ        1000000000u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef enum
{
    GPT_CH_STATE_INITIALIZED = 0u, /**< Configured and never started since Gpt_Init. */
    GPT_CH_STATE_RUNNING     = 1u, /**< Actively counting toward target ticks. */
    GPT_CH_STATE_STOPPED     = 2u, /**< Stopped by Gpt_StopTimer or sleep mode; retains elapsed. */
    GPT_CH_STATE_EXPIRED     = 3u  /**< One-shot channel reached target ticks. */
} Gpt_ChannelStateType;

typedef struct
{
    Gpt_ChannelStateType state;                /**< Current lifecycle state of this channel slot. */
    Gpt_ValueType        target;               /**< Configured target tick count; valid when started. */
    Gpt_ValueType        elapsed;              /**< Elapsed ticks since start or last continuous reload. */
    uint64               ns_remainder;         /**< Sub-tick fractional numerator modulo GPT_NS_PER_SECOND. */
    boolean              notification_enabled; /**< TRUE when expiry notifications are enabled for this slot. */
} Gpt_ChannelRuntimeType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define GPT_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Gpt_MemMap.h"
/** Active driver configuration pointer; protected by GPT_STATE, set by Init, cleared by DeInit. */
static const Gpt_ConfigType *gpt_configuration GPT_SEC_VAR_CLEARED;
/** Driver operating mode; protected by GPT_STATE, reset to GPT_MODE_NORMAL by Init. */
static Gpt_ModeType gpt_driver_mode GPT_SEC_VAR_CLEARED;
/** Per-slot channel runtime state; protected by GPT_STATE, cleared by Init and DeInit. */
static Gpt_ChannelRuntimeType gpt_channel_states[GPT_MAX_CHANNELS] GPT_SEC_VAR_CLEARED;
#define GPT_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Gpt_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Gpt.c -> Gpt_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Gpt.c -> Gpt_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define GPT_START_SEC_CODE
#include "Gpt_MemMap.h"

static GPT_SEC_CODE boolean
gpt_valid_channel_mode(Gpt_ChannelModeType mode)
{
    return (mode == GPT_CH_MODE_CONTINUOUS) || (mode == GPT_CH_MODE_ONESHOT);
}

static GPT_SEC_CODE boolean
gpt_valid_config(const Gpt_ConfigType *config)
{
    boolean ok = (config != NULL_PTR) && (config->channels != NULL_PTR) && (config->channel_count != 0u) &&
        (config->channel_count <= GPT_MAX_CHANNELS);
    for (uint32 i = 0u; ok && (i < config->channel_count); ++i)
    {
        const Gpt_ChannelConfigType *ch = &config->channels[i];
        ok                              = gpt_valid_channel_mode(ch->mode) && (ch->tick_frequency_hz != 0u) &&
            (ch->tick_frequency_hz <= GPT_MAX_FREQUENCY_HZ) && (ch->tick_value_max != 0u);
        for (uint32 j = 0u; ok && (j < i); ++j)
        {
            if (config->channels[j].channel_id == ch->channel_id)
            {
                ok = FALSE;
            }
        }
    }
    return ok;
}

/* Called under GPT_STATE when gpt_configuration != NULL_PTR. */
static GPT_SEC_CODE uint32
gpt_find_channel_slot(Gpt_ChannelType channel_id)
{
    uint32 found = GPT_MAX_CHANNELS;
    for (uint32 i = 0u; i < gpt_configuration->channel_count; ++i)
    {
        if (gpt_configuration->channels[i].channel_id == channel_id)
        {
            found = i;
            break;
        }
    }
    return found;
}

/* Called under GPT_STATE. */
static GPT_SEC_CODE void
gpt_reset_channel_states(void)
{
    const Gpt_ChannelRuntimeType cleared = {GPT_CH_STATE_INITIALIZED, 0u, 0u, 0u, FALSE};
    for (uint32 i = 0u; i < GPT_MAX_CHANNELS; ++i)
    {
        gpt_channel_states[i] = cleared;
    }
}

static GPT_SEC_CODE void
gpt_report_dev_error(uint8 service_id, uint8 error_code)
{
    if (error_code != GPT_ERROR_NONE)
    {
        (void)Det_ReportError(GPT_MODULE_ID, GPT_INSTANCE_ID, service_id, error_code);
    }
}

static GPT_SEC_CODE void
gpt_report_runtime_error(uint8 service_id, uint8 error_code)
{
    if (error_code != GPT_ERROR_NONE)
    {
        (void)Det_ReportRuntimeError(GPT_MODULE_ID, GPT_INSTANCE_ID, service_id, error_code);
    }
}

static GPT_SEC_CODE void
gpt_set_notification_state(Gpt_ChannelType channel, boolean enabled, uint8 service)
{
    uint8 error = GPT_ERROR_NONE;
    SchM_Enter_Gpt_GPT_STATE();
    if (gpt_configuration == NULL_PTR)
    {
        error = GPT_E_UNINIT;
    }
    else
    {
        const uint32 slot = gpt_find_channel_slot(channel);
        if ((slot == GPT_MAX_CHANNELS) || (gpt_configuration->channels[slot].notification == NULL_PTR))
        {
            error = GPT_E_PARAM_CHANNEL;
        }
        else
        {
            gpt_channel_states[slot].notification_enabled = enabled;
        }
    }
    SchM_Exit_Gpt_GPT_STATE();
    gpt_report_dev_error(service, error);
}

/* Advance one slot by up to remaining ticks; returns optional callback to invoke outside lock. */
static GPT_SEC_CODE Gpt_NotificationType
gpt_step_channel_slot(uint32 slot, uint64 *remaining_ticks)
{
    Gpt_NotificationType callback = NULL_PTR;
    SchM_Enter_Gpt_GPT_STATE();
    if ((gpt_configuration == NULL_PTR) || (gpt_driver_mode != GPT_MODE_NORMAL) ||
        (slot >= gpt_configuration->channel_count) || (gpt_channel_states[slot].state != GPT_CH_STATE_RUNNING))
    {
        *remaining_ticks = 0u;
    }
    else
    {
        const Gpt_ChannelConfigType *cfg  = &gpt_configuration->channels[slot];
        Gpt_ChannelRuntimeType      *rt   = &gpt_channel_states[slot];
        const uint64                 need = (uint64)rt->target - (uint64)rt->elapsed;
        if (*remaining_ticks < need)
        {
            rt->elapsed      = (Gpt_ValueType)((uint64)rt->elapsed + *remaining_ticks);
            *remaining_ticks = 0u;
        }
        else if (cfg->mode == GPT_CH_MODE_ONESHOT)
        {
            rt->elapsed      = rt->target;
            rt->state        = GPT_CH_STATE_EXPIRED;
            *remaining_ticks = 0u;
            if (rt->notification_enabled == TRUE)
            {
                callback = cfg->notification;
            }
        }
        else if ((rt->notification_enabled == TRUE) && (cfg->notification != NULL_PTR))
        {
            rt->elapsed       = 0u;
            *remaining_ticks -= need;
            callback          = cfg->notification;
        }
        else
        {
            const uint64 total = (uint64)rt->elapsed + *remaining_ticks;
            rt->elapsed        = (Gpt_ValueType)(total % (uint64)rt->target);
            *remaining_ticks   = 0u;
        }
    }
    SchM_Exit_Gpt_GPT_STATE();
    return callback;
}

static GPT_SEC_CODE void
gpt_advance_slot_ticks(uint32 slot, uint64 ticks)
{
    uint64 remaining = ticks;
    while (remaining != 0u)
    {
        const Gpt_NotificationType callback = gpt_step_channel_slot(slot, &remaining);
        if (callback != NULL_PTR)
        {
            callback();
        }
    }
}

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

GPT_SEC_CODE void
Gpt_GetVersionInfo(Std_VersionInfoType *VersionInfoPtr)
{
    if (VersionInfoPtr == NULL_PTR)
    {
        gpt_report_dev_error(GPT_GET_VERSION_INFO_ID, GPT_E_PARAM_POINTER);
    }
    else
    {
        VersionInfoPtr->vendorID         = GPT_VENDOR_ID;
        VersionInfoPtr->moduleID         = GPT_MODULE_ID;
        VersionInfoPtr->sw_major_version = GPT_SW_MAJOR_VERSION;
        VersionInfoPtr->sw_minor_version = GPT_SW_MINOR_VERSION;
        VersionInfoPtr->sw_patch_version = GPT_SW_PATCH_VERSION;
    }
}

GPT_SEC_CODE void
Gpt_Init(const Gpt_ConfigType *ConfigPtr)
{
    uint8 error = GPT_ERROR_NONE;
    SchM_Enter_Gpt_GPT_STATE();
    if (gpt_configuration != NULL_PTR)
    {
        error = GPT_E_ALREADY_INITIALIZED;
    }
    else if (gpt_valid_config(ConfigPtr) == FALSE)
    {
        error = GPT_E_INIT_FAILED;
    }
    else
    {
        gpt_configuration = ConfigPtr;
        gpt_driver_mode   = GPT_MODE_NORMAL;
        gpt_reset_channel_states();
    }
    SchM_Exit_Gpt_GPT_STATE();
    gpt_report_dev_error(GPT_INIT_ID, error);
}

GPT_SEC_CODE void
Gpt_DeInit(void)
{
    uint8 dev_error     = GPT_ERROR_NONE;
    uint8 runtime_error = GPT_ERROR_NONE;
    SchM_Enter_Gpt_GPT_STATE();
    if (gpt_configuration == NULL_PTR)
    {
        dev_error = GPT_E_UNINIT;
    }
    else
    {
        for (uint32 i = 0u; i < gpt_configuration->channel_count; ++i)
        {
            if (gpt_channel_states[i].state == GPT_CH_STATE_RUNNING)
            {
                runtime_error = GPT_E_BUSY;
                break;
            }
        }
        if (runtime_error == GPT_ERROR_NONE)
        {
            gpt_reset_channel_states();
            gpt_driver_mode   = GPT_MODE_NORMAL;
            gpt_configuration = NULL_PTR;
        }
    }
    SchM_Exit_Gpt_GPT_STATE();
    gpt_report_dev_error(GPT_DEINIT_ID, dev_error);
    gpt_report_runtime_error(GPT_DEINIT_ID, runtime_error);
}

GPT_SEC_CODE Gpt_ValueType
Gpt_GetTimeElapsed(Gpt_ChannelType Channel)
{
    uint8         error = GPT_ERROR_NONE;
    Gpt_ValueType value = 0u;
    SchM_Enter_Gpt_GPT_STATE();
    if (gpt_configuration == NULL_PTR)
    {
        error = GPT_E_UNINIT;
    }
    else
    {
        const uint32 slot = gpt_find_channel_slot(Channel);
        if (slot == GPT_MAX_CHANNELS)
        {
            error = GPT_E_PARAM_CHANNEL;
        }
        else if (gpt_channel_states[slot].state != GPT_CH_STATE_INITIALIZED)
        {
            value = gpt_channel_states[slot].elapsed;
        }
        else
        {
            /* Unstarted channel returns 0u per SWS_Gpt_00295. */
        }
    }
    SchM_Exit_Gpt_GPT_STATE();
    gpt_report_dev_error(GPT_GET_TIME_ELAPSED_ID, error);
    return value;
}

GPT_SEC_CODE Gpt_ValueType
Gpt_GetTimeRemaining(Gpt_ChannelType Channel)
{
    uint8         error = GPT_ERROR_NONE;
    Gpt_ValueType value = 0u;
    SchM_Enter_Gpt_GPT_STATE();
    if (gpt_configuration == NULL_PTR)
    {
        error = GPT_E_UNINIT;
    }
    else
    {
        const uint32 slot = gpt_find_channel_slot(Channel);
        if (slot == GPT_MAX_CHANNELS)
        {
            error = GPT_E_PARAM_CHANNEL;
        }
        else if (
            (gpt_channel_states[slot].state == GPT_CH_STATE_RUNNING) ||
            (gpt_channel_states[slot].state == GPT_CH_STATE_STOPPED))
        {
            value = gpt_channel_states[slot].target - gpt_channel_states[slot].elapsed;
        }
        else
        {
            /* Unstarted or expired channel returns 0u per SWS_Gpt_00301/00305. */
        }
    }
    SchM_Exit_Gpt_GPT_STATE();
    gpt_report_dev_error(GPT_GET_TIME_REMAINING_ID, error);
    return value;
}

GPT_SEC_CODE void
Gpt_StartTimer(Gpt_ChannelType Channel, Gpt_ValueType Value)
{
    uint8 dev_error     = GPT_ERROR_NONE;
    uint8 runtime_error = GPT_ERROR_NONE;
    SchM_Enter_Gpt_GPT_STATE();
    if (gpt_configuration == NULL_PTR)
    {
        dev_error = GPT_E_UNINIT;
    }
    else
    {
        const uint32 slot = gpt_find_channel_slot(Channel);
        if (slot == GPT_MAX_CHANNELS)
        {
            dev_error = GPT_E_PARAM_CHANNEL;
        }
        else if ((Value == 0u) || (Value > gpt_configuration->channels[slot].tick_value_max))
        {
            dev_error = GPT_E_PARAM_VALUE;
        }
        else if (gpt_channel_states[slot].state == GPT_CH_STATE_RUNNING)
        {
            runtime_error = GPT_E_BUSY;
        }
        else
        {
            gpt_channel_states[slot].state        = GPT_CH_STATE_RUNNING;
            gpt_channel_states[slot].target       = Value;
            gpt_channel_states[slot].elapsed      = 0u;
            gpt_channel_states[slot].ns_remainder = 0u;
        }
    }
    SchM_Exit_Gpt_GPT_STATE();
    gpt_report_dev_error(GPT_START_TIMER_ID, dev_error);
    gpt_report_runtime_error(GPT_START_TIMER_ID, runtime_error);
}

GPT_SEC_CODE void
Gpt_StopTimer(Gpt_ChannelType Channel)
{
    uint8 error = GPT_ERROR_NONE;
    SchM_Enter_Gpt_GPT_STATE();
    if (gpt_configuration == NULL_PTR)
    {
        error = GPT_E_UNINIT;
    }
    else
    {
        const uint32 slot = gpt_find_channel_slot(Channel);
        if (slot == GPT_MAX_CHANNELS)
        {
            error = GPT_E_PARAM_CHANNEL;
        }
        else if (gpt_channel_states[slot].state == GPT_CH_STATE_RUNNING)
        {
            gpt_channel_states[slot].state = GPT_CH_STATE_STOPPED;
        }
        else
        {
            /* Stopping an already non-running channel is a no-op per SWS_Gpt_00099/00344. */
        }
    }
    SchM_Exit_Gpt_GPT_STATE();
    gpt_report_dev_error(GPT_STOP_TIMER_ID, error);
}

GPT_SEC_CODE void
Gpt_EnableNotification(Gpt_ChannelType Channel)
{
    gpt_set_notification_state(Channel, TRUE, GPT_ENABLE_NOTIFICATION_ID);
}

GPT_SEC_CODE void
Gpt_DisableNotification(Gpt_ChannelType Channel)
{
    gpt_set_notification_state(Channel, FALSE, GPT_DISABLE_NOTIFICATION_ID);
}

GPT_SEC_CODE void
Gpt_SetMode(Gpt_ModeType Mode)
{
    uint8 error = GPT_ERROR_NONE;
    SchM_Enter_Gpt_GPT_STATE();
    if (gpt_configuration == NULL_PTR)
    {
        error = GPT_E_UNINIT;
    }
    else if ((Mode != GPT_MODE_NORMAL) && (Mode != GPT_MODE_SLEEP))
    {
        error = GPT_E_PARAM_MODE;
    }
    else
    {
        gpt_driver_mode = Mode;
        if (Mode == GPT_MODE_SLEEP)
        {
            for (uint32 i = 0u; i < gpt_configuration->channel_count; ++i)
            {
                if (gpt_channel_states[i].state == GPT_CH_STATE_RUNNING)
                {
                    gpt_channel_states[i].state = GPT_CH_STATE_STOPPED;
                }
            }
        }
    }
    SchM_Exit_Gpt_GPT_STATE();
    gpt_report_dev_error(GPT_SET_MODE_ID, error);
}

GPT_SEC_CODE void
Gpt_HostAdvanceTicks(Gpt_ChannelType Channel, Gpt_ValueType Ticks)
{
    if (Ticks != 0u)
    {
        uint32 slot = GPT_MAX_CHANNELS;
        SchM_Enter_Gpt_GPT_STATE();
        if ((gpt_configuration != NULL_PTR) && (gpt_driver_mode == GPT_MODE_NORMAL))
        {
            slot = gpt_find_channel_slot(Channel);
        }
        SchM_Exit_Gpt_GPT_STATE();
        if (slot != GPT_MAX_CHANNELS)
        {
            gpt_advance_slot_ticks(slot, (uint64)Ticks);
        }
    }
}

GPT_SEC_CODE void
Gpt_HostAdvanceNanoseconds(uint64 ElapsedNs)
{
    if (ElapsedNs != 0u)
    {
        uint32       count     = 0u;
        const uint64 whole_sec = ElapsedNs / GPT_NS_PER_SECOND;
        const uint64 sub_ns    = ElapsedNs % GPT_NS_PER_SECOND;
        SchM_Enter_Gpt_GPT_STATE();
        if ((gpt_configuration != NULL_PTR) && (gpt_driver_mode == GPT_MODE_NORMAL))
        {
            count = gpt_configuration->channel_count;
        }
        SchM_Exit_Gpt_GPT_STATE();
        for (uint32 slot = 0u; slot < count; ++slot)
        {
            uint64 ticks = 0u;
            SchM_Enter_Gpt_GPT_STATE();
            if ((gpt_configuration != NULL_PTR) && (gpt_driver_mode == GPT_MODE_NORMAL) &&
                (slot < gpt_configuration->channel_count) && (gpt_channel_states[slot].state == GPT_CH_STATE_RUNNING))
            {
                const uint64 freq                     = (uint64)gpt_configuration->channels[slot].tick_frequency_hz;
                const uint64 acc                      = gpt_channel_states[slot].ns_remainder + (sub_ns * freq);
                ticks                                 = (whole_sec * freq) + (acc / GPT_NS_PER_SECOND);
                gpt_channel_states[slot].ns_remainder = acc % GPT_NS_PER_SECOND;
            }
            SchM_Exit_Gpt_GPT_STATE();
            if (ticks != 0u)
            {
                gpt_advance_slot_ticks(slot, ticks);
            }
        }
    }
}

#define GPT_STOP_SEC_CODE
#include "Gpt_MemMap.h"
