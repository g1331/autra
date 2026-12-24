/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Pwm.c
 *  @module    Pwm  (MCAL)
 *  @brief     Pulse Width Modulation (Pwm) MCAL driver implementation.
 *  @details   PWM_STATE serializes per-channel period, duty cycle, and idle
 *             state; DET reporting always runs outside PWM_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Pwm_Cbk.h"
#include "Det.h"
#include "SchM_Pwm.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Pwm.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Pwm.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Pwm.c -> SchM_Pwm.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Pwm.c -> SchM_Pwm.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define PWM_INSTANCE_ID             0u
#define PWM_VENDOR_ID               0u
#define PWM_ERROR_NONE              0u
#define PWM_SID_INIT                0x00u
#define PWM_SID_DEINIT              0x01u
#define PWM_SID_SET_DUTY_CYCLE      0x02u
#define PWM_SID_SET_PERIOD_AND_DUTY 0x03u
#define PWM_SID_SET_OUTPUT_TO_IDLE  0x04u
#define PWM_SID_GET_OUTPUT_STATE    0x05u
#define PWM_SID_GET_VERSION_INFO    0x08u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    Pwm_PeriodType      period;       /**< Current active period in ticks. */
    uint16              duty_cycle;   /**< Current clamped duty cycle in [0x0000..0x8000]. */
    Pwm_OutputStateType output_state; /**< Current effective output level. */
    boolean             in_idle;      /**< TRUE when forced idle or period == 0u. */
} Pwm_ChannelRuntimeType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define PWM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Pwm_MemMap.h"
/** Active driver configuration pointer; protected by PWM_STATE, set by Init, cleared by DeInit. */
static const Pwm_ConfigType *pwm_config PWM_VAR_CLEARED;
/** Per-slot channel runtime state; protected by PWM_STATE, initialized by Init and DeInit. */
static Pwm_ChannelRuntimeType pwm_channels[PWM_MAX_CHANNELS] PWM_VAR_CLEARED;
#define PWM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Pwm_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Pwm.c -> Pwm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Pwm.c -> Pwm_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define PWM_START_SEC_CODE
#include "Pwm_MemMap.h"

static PWM_CODE Pwm_OutputStateType pwm_invert(Pwm_OutputStateType state)
{
    return (state == PWM_HIGH) ? PWM_LOW : PWM_HIGH;
}

static PWM_CODE uint16 pwm_clamp_duty(uint16 duty)
{
    return (duty >= PWM_DUTY_MAX) ? PWM_DUTY_MAX : duty;
}

static PWM_CODE Pwm_OutputStateType
pwm_compute_output(const Pwm_ChannelConfigType *cfg, Pwm_PeriodType period, uint16 duty)
{
    Pwm_OutputStateType output = cfg->idle_state;
    if (period != 0u)
    {
        output = (duty == PWM_DUTY_MIN) ? pwm_invert(cfg->polarity) : cfg->polarity;
    }
    return output;
}

static PWM_CODE boolean pwm_valid_output(Pwm_OutputStateType state)
{
    return (state == PWM_LOW) || (state == PWM_HIGH);
}

static PWM_CODE boolean pwm_valid_config(const Pwm_ConfigType *config)
{
    boolean ok = (config != NULL_PTR) && (config->channels != NULL_PTR) &&
        (config->channel_count != 0u) && (config->channel_count <= PWM_MAX_CHANNELS);
    for (uint16 i = 0u; (ok == TRUE) && (i < config->channel_count); ++i)
    {
        const Pwm_ChannelConfigType *ch = &config->channels[i];
        ok                              = ((ch->channel_class == PWM_VARIABLE_PERIOD) ||
                                           (ch->channel_class == PWM_FIXED_PERIOD)) &&
            (ch->default_duty_cycle <= PWM_DUTY_MAX) && pwm_valid_output(ch->polarity) &&
            pwm_valid_output(ch->idle_state);
        for (uint16 j = 0u; (ok == TRUE) && (j < i); ++j)
        {
            if (config->channels[j].channel_id == ch->channel_id)
            {
                ok = FALSE;
            }
        }
    }
    return ok;
}

/* Called under PWM_STATE when pwm_config != NULL_PTR. */
static PWM_CODE uint16 pwm_find_slot(Pwm_ChannelType channel)
{
    uint16 slot = PWM_MAX_CHANNELS;
    for (uint16 i = 0u; i < pwm_config->channel_count; ++i)
    {
        if (pwm_config->channels[i].channel_id == channel)
        {
            slot = i;
            break;
        }
    }
    return slot;
}

static PWM_CODE void pwm_report_det(boolean enabled, uint8 api_id, uint8 error_id)
{
    if ((enabled == TRUE) && (error_id != PWM_ERROR_NONE))
    {
        (void)Det_ReportError(PWM_MODULE_ID, PWM_INSTANCE_ID, api_id, error_id);
    }
}

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

PWM_CODE void Pwm_Init(const Pwm_ConfigType *ConfigPtr)
{
    boolean       det_enabled = TRUE;
    uint8         det_error   = PWM_ERROR_NONE;
    const boolean config_ok   = pwm_valid_config(ConfigPtr);
    SchM_Enter_Pwm_PWM_STATE();
    if (pwm_config != NULL_PTR)
    {
        det_enabled = pwm_config->dev_error_detect;
        det_error   = PWM_E_ALREADY_INITIALIZED;
    }
    else if (config_ok == FALSE)
    {
        if (ConfigPtr != NULL_PTR)
        {
            det_enabled = ConfigPtr->dev_error_detect;
        }
        det_error = PWM_E_INIT_FAILED;
    }
    else
    {
        pwm_config = ConfigPtr;
        for (uint16 i = 0u; i < ConfigPtr->channel_count; ++i)
        {
            const Pwm_ChannelConfigType *ch   = &ConfigPtr->channels[i];
            const uint16                 duty = pwm_clamp_duty(ch->default_duty_cycle);
            pwm_channels[i].period            = ch->default_period;
            pwm_channels[i].duty_cycle        = (ch->default_period == 0u) ? PWM_DUTY_MIN : duty;
            pwm_channels[i].in_idle           = (ch->default_period == 0u) ? TRUE : FALSE;
            pwm_channels[i].output_state =
                pwm_compute_output(ch, ch->default_period, pwm_channels[i].duty_cycle);
        }
    }
    SchM_Exit_Pwm_PWM_STATE();
    pwm_report_det(det_enabled, PWM_SID_INIT, det_error);
}

PWM_CODE void Pwm_DeInit(void)
{
    boolean det_enabled = TRUE;
    uint8   det_error   = PWM_ERROR_NONE;
    SchM_Enter_Pwm_PWM_STATE();
    if (pwm_config == NULL_PTR)
    {
        det_error = PWM_E_UNINIT;
    }
    else
    {
        det_enabled = pwm_config->dev_error_detect;
        for (uint16 i = 0u; i < pwm_config->channel_count; ++i)
        {
            pwm_channels[i].period       = 0u;
            pwm_channels[i].duty_cycle   = PWM_DUTY_MIN;
            pwm_channels[i].output_state = pwm_config->channels[i].idle_state;
            pwm_channels[i].in_idle      = TRUE;
        }
        pwm_config = NULL_PTR;
    }
    SchM_Exit_Pwm_PWM_STATE();
    pwm_report_det(det_enabled, PWM_SID_DEINIT, det_error);
}

PWM_CODE void Pwm_GetVersionInfo(Std_VersionInfoType *versioninfo)
{
    boolean det_enabled = TRUE;
    SchM_Enter_Pwm_PWM_STATE();
    if (pwm_config != NULL_PTR)
    {
        det_enabled = pwm_config->dev_error_detect;
    }
    SchM_Exit_Pwm_PWM_STATE();
    if (versioninfo == NULL_PTR)
    {
        pwm_report_det(det_enabled, PWM_SID_GET_VERSION_INFO, PWM_E_PARAM_POINTER);
    }
    else
    {
        versioninfo->vendorID         = PWM_VENDOR_ID;
        versioninfo->moduleID         = PWM_MODULE_ID;
        versioninfo->sw_major_version = PWM_SW_MAJOR_VERSION;
        versioninfo->sw_minor_version = PWM_SW_MINOR_VERSION;
        versioninfo->sw_patch_version = PWM_SW_PATCH_VERSION;
    }
}

PWM_CODE void Pwm_SetDutyCycle(Pwm_ChannelType ChannelNumber, uint16 DutyCycle)
{
    boolean det_enabled = TRUE;
    uint8   det_error   = PWM_ERROR_NONE;
    SchM_Enter_Pwm_PWM_STATE();
    if (pwm_config == NULL_PTR)
    {
        det_error = PWM_E_UNINIT;
    }
    else
    {
        det_enabled       = pwm_config->dev_error_detect;
        const uint16 slot = pwm_find_slot(ChannelNumber);
        if (slot >= PWM_MAX_CHANNELS)
        {
            det_error = PWM_E_PARAM_CHANNEL;
        }
        else
        {
            const Pwm_ChannelConfigType *cfg  = &pwm_config->channels[slot];
            const uint16                 duty = pwm_clamp_duty(DutyCycle);
            pwm_channels[slot].duty_cycle = (pwm_channels[slot].period == 0u) ? PWM_DUTY_MIN : duty;
            pwm_channels[slot].in_idle    = (pwm_channels[slot].period == 0u) ? TRUE : FALSE;
            pwm_channels[slot].output_state =
                pwm_compute_output(cfg, pwm_channels[slot].period, pwm_channels[slot].duty_cycle);
        }
    }
    SchM_Exit_Pwm_PWM_STATE();
    pwm_report_det(det_enabled, PWM_SID_SET_DUTY_CYCLE, det_error);
}

PWM_CODE void Pwm_SetPeriodAndDuty(
    Pwm_ChannelType ChannelNumber,
    Pwm_PeriodType  Period,
    uint16          DutyCycle)
{
    boolean det_enabled = TRUE;
    uint8   det_error   = PWM_ERROR_NONE;
    SchM_Enter_Pwm_PWM_STATE();
    if (pwm_config == NULL_PTR)
    {
        det_error = PWM_E_UNINIT;
    }
    else
    {
        det_enabled       = pwm_config->dev_error_detect;
        const uint16 slot = pwm_find_slot(ChannelNumber);
        if (slot >= PWM_MAX_CHANNELS)
        {
            det_error = PWM_E_PARAM_CHANNEL;
        }
        else if (pwm_config->channels[slot].channel_class != PWM_VARIABLE_PERIOD)
        {
            det_error = PWM_E_PERIOD_UNCHANGEABLE;
        }
        else
        {
            const Pwm_ChannelConfigType *cfg = &pwm_config->channels[slot];
            const uint16 duty         = (Period == 0u) ? PWM_DUTY_MIN : pwm_clamp_duty(DutyCycle);
            pwm_channels[slot].period = Period;
            pwm_channels[slot].duty_cycle   = duty;
            pwm_channels[slot].in_idle      = (Period == 0u) ? TRUE : FALSE;
            pwm_channels[slot].output_state = pwm_compute_output(cfg, Period, duty);
        }
    }
    SchM_Exit_Pwm_PWM_STATE();
    pwm_report_det(det_enabled, PWM_SID_SET_PERIOD_AND_DUTY, det_error);
}

PWM_CODE void Pwm_SetOutputToIdle(Pwm_ChannelType ChannelNumber)
{
    boolean det_enabled = TRUE;
    uint8   det_error   = PWM_ERROR_NONE;
    SchM_Enter_Pwm_PWM_STATE();
    if (pwm_config == NULL_PTR)
    {
        det_error = PWM_E_UNINIT;
    }
    else
    {
        det_enabled       = pwm_config->dev_error_detect;
        const uint16 slot = pwm_find_slot(ChannelNumber);
        if (slot >= PWM_MAX_CHANNELS)
        {
            det_error = PWM_E_PARAM_CHANNEL;
        }
        else
        {
            pwm_channels[slot].in_idle      = TRUE;
            pwm_channels[slot].output_state = pwm_config->channels[slot].idle_state;
        }
    }
    SchM_Exit_Pwm_PWM_STATE();
    pwm_report_det(det_enabled, PWM_SID_SET_OUTPUT_TO_IDLE, det_error);
}

PWM_CODE Pwm_OutputStateType Pwm_GetOutputState(Pwm_ChannelType ChannelNumber)
{
    Pwm_OutputStateType state       = PWM_LOW;
    boolean             det_enabled = TRUE;
    uint8               det_error   = PWM_ERROR_NONE;
    SchM_Enter_Pwm_PWM_STATE();
    if (pwm_config == NULL_PTR)
    {
        det_error = PWM_E_UNINIT;
    }
    else
    {
        det_enabled       = pwm_config->dev_error_detect;
        const uint16 slot = pwm_find_slot(ChannelNumber);
        if (slot >= PWM_MAX_CHANNELS)
        {
            det_error = PWM_E_PARAM_CHANNEL;
        }
        else
        {
            state = pwm_channels[slot].output_state;
        }
    }
    SchM_Exit_Pwm_PWM_STATE();
    pwm_report_det(det_enabled, PWM_SID_GET_OUTPUT_STATE, det_error);
    return state;
}

PWM_CODE Std_ReturnType
Pwm_GetVirtualChannelState(Pwm_ChannelType ChannelNumber, Pwm_ChannelStateType *StatePtr)
{
    Std_ReturnType status = E_NOT_OK;
    if (StatePtr != NULL_PTR)
    {
        SchM_Enter_Pwm_PWM_STATE();
        if (pwm_config != NULL_PTR)
        {
            const uint16 slot = pwm_find_slot(ChannelNumber);
            if (slot < PWM_MAX_CHANNELS)
            {
                StatePtr->initialized   = TRUE;
                StatePtr->in_idle       = pwm_channels[slot].in_idle;
                StatePtr->period        = pwm_channels[slot].period;
                StatePtr->duty_cycle    = pwm_channels[slot].duty_cycle;
                StatePtr->output_state  = pwm_channels[slot].output_state;
                StatePtr->channel_class = pwm_config->channels[slot].channel_class;
                status                  = E_OK;
            }
        }
        SchM_Exit_Pwm_PWM_STATE();
    }
    return status;
}

#define PWM_STOP_SEC_CODE
#include "Pwm_MemMap.h"
