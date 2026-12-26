/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      IoHwAb.c
 *  @module    IoHwAb  (BSW / I/O)
 *  @brief     I/O Hardware Abstraction (IoHwAb) implementation.
 *  @details   IOHWAB_STATE protects only the active configuration pointer
 *             snapshot; all Det reports and lower-layer Dio, Adc, and Pwm
 *             driver calls run strictly outside IOHWAB_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "IoHwAb.h"
#include "Det.h"
#include "SchM_IoHwAb.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "IoHwAb.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "IoHwAb.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "IoHwAb.c -> SchM_IoHwAb.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "IoHwAb.c -> SchM_IoHwAb.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define IOHWAB_INSTANCE_ID             0u
#define IOHWAB_VENDOR_ID               0u
#define IOHWAB_ERROR_NONE              0u
#define IOHWAB_SID_INIT                0x01u
#define IOHWAB_SID_DEINIT              0x02u
#define IOHWAB_SID_GET_VERSION_INFO    0x03u
#define IOHWAB_SID_READ_DIGITAL        0x10u
#define IOHWAB_SID_WRITE_DIGITAL       0x11u
#define IOHWAB_SID_READ_ANALOG         0x20u
#define IOHWAB_SID_SET_PWM_DUTY        0x30u
#define IOHWAB_SID_SET_PWM_PERIOD_DUTY 0x31u
#define IOHWAB_SID_SET_PWM_IDLE        0x32u

/* ============================================================================
 *  [04] PRIVATE DATA
 * ============================================================================ */

#define IOHWAB_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "IoHwAb_MemMap.h"
/** Active immutable configuration pointer; protected by IOHWAB_STATE, reset by DeInit. */
static const IoHwAb_ConfigType *iohwab_config IOHWAB_SEC_VAR_CLEARED;
#define IOHWAB_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "IoHwAb_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "IoHwAb.c -> IoHwAb_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "IoHwAb.c -> IoHwAb_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [05] PRIVATE FUNCTIONS
 * ============================================================================ */

#define IOHWAB_START_SEC_CODE
#include "IoHwAb_MemMap.h"

static IOHWAB_SEC_CODE boolean
iohwab_valid_config(const IoHwAb_ConfigType *config)
{
    boolean ok = (config != NULL_PTR) && (config->digital_count <= IOHWAB_MAX_SIGNALS) &&
        (config->analog_count <= IOHWAB_MAX_SIGNALS) && (config->pwm_count <= IOHWAB_MAX_SIGNALS);
    if ((ok == TRUE) && (config->digital_count != 0u) && (config->digital_signals == NULL_PTR))
    {
        ok = FALSE;
    }
    if ((ok == TRUE) && (config->analog_count != 0u) && (config->analog_signals == NULL_PTR))
    {
        ok = FALSE;
    }
    if ((ok == TRUE) && (config->pwm_count != 0u) && (config->pwm_signals == NULL_PTR))
    {
        ok = FALSE;
    }
    for (uint16 i = 0u; (ok == TRUE) && (i < config->analog_count); ++i)
    {
        const IoHwAb_AnalogSignalConfigType *sig = &config->analog_signals[i];
        if ((sig->group_channel_count == 0u) || (sig->group_channel_count > IOHWAB_MAX_ADC_GROUP_CHANNELS) ||
            (sig->channel_index >= sig->group_channel_count))
        {
            ok = FALSE;
        }
    }
    return ok;
}

static IOHWAB_SEC_CODE const IoHwAb_ConfigType *
iohwab_snapshot_config(void)
{
    SchM_Enter_IoHwAb_IOHWAB_STATE();
    const IoHwAb_ConfigType *cfg = iohwab_config;
    SchM_Exit_IoHwAb_IOHWAB_STATE();
    return cfg;
}

static IOHWAB_SEC_CODE void
iohwab_report_det(const IoHwAb_ConfigType *cfg, uint8 api_id, uint8 err)
{
    const boolean enabled = (cfg == NULL_PTR) ? TRUE : cfg->dev_error_detect;
    if ((enabled == TRUE) && (err != IOHWAB_ERROR_NONE))
    {
        (void)Det_ReportError(IOHWAB_MODULE_ID, IOHWAB_INSTANCE_ID, api_id, err);
    }
}

static IOHWAB_SEC_CODE const IoHwAb_DigitalSignalConfigType *
iohwab_find_digital(const IoHwAb_ConfigType *cfg, IoHwAb_SignalIdType signal_id)
{
    const IoHwAb_DigitalSignalConfigType *found = NULL_PTR;
    for (uint16 i = 0u; i < cfg->digital_count; ++i)
    {
        if (cfg->digital_signals[i].signal_id == signal_id)
        {
            found = &cfg->digital_signals[i];
            break;
        }
    }
    return found;
}

static IOHWAB_SEC_CODE const IoHwAb_AnalogSignalConfigType *
iohwab_find_analog(const IoHwAb_ConfigType *cfg, IoHwAb_SignalIdType signal_id)
{
    const IoHwAb_AnalogSignalConfigType *found = NULL_PTR;
    for (uint16 i = 0u; i < cfg->analog_count; ++i)
    {
        if (cfg->analog_signals[i].signal_id == signal_id)
        {
            found = &cfg->analog_signals[i];
            break;
        }
    }
    return found;
}

static IOHWAB_SEC_CODE const IoHwAb_PwmSignalConfigType *
iohwab_find_pwm(const IoHwAb_ConfigType *cfg, IoHwAb_SignalIdType signal_id)
{
    const IoHwAb_PwmSignalConfigType *found = NULL_PTR;
    for (uint16 i = 0u; i < cfg->pwm_count; ++i)
    {
        if (cfg->pwm_signals[i].signal_id == signal_id)
        {
            found = &cfg->pwm_signals[i];
            break;
        }
    }
    return found;
}

static IOHWAB_SEC_CODE IoHwAb_LevelType
iohwab_apply_polarity(IoHwAb_LevelType raw, boolean active_low)
{
    const IoHwAb_LevelType normalized = (raw == STD_LOW) ? STD_LOW : STD_HIGH;
    IoHwAb_LevelType       result     = normalized;
    if (active_low == TRUE)
    {
        result = (normalized == STD_HIGH) ? STD_LOW : STD_HIGH;
    }
    return result;
}

/* ============================================================================
 *  [06] PUBLIC API
 * ============================================================================ */

IOHWAB_SEC_CODE void
IoHwAb_Init(const IoHwAb_ConfigType *ConfigPtr)
{
    const boolean config_ok = iohwab_valid_config(ConfigPtr);
    uint8         det_error = IOHWAB_ERROR_NONE;
    SchM_Enter_IoHwAb_IOHWAB_STATE();
    if (config_ok == FALSE)
    {
        det_error = IOHWAB_E_PARAM_CONFIG;
    }
    else
    {
        iohwab_config = ConfigPtr;
    }
    SchM_Exit_IoHwAb_IOHWAB_STATE();
    iohwab_report_det(ConfigPtr, IOHWAB_SID_INIT, det_error);
}

IOHWAB_SEC_CODE void
IoHwAb_DeInit(void)
{
    const IoHwAb_ConfigType *cfg       = NULL_PTR;
    uint8                    det_error = IOHWAB_ERROR_NONE;
    SchM_Enter_IoHwAb_IOHWAB_STATE();
    cfg = iohwab_config;
    if (cfg == NULL_PTR)
    {
        det_error = IOHWAB_E_UNINIT;
    }
    else
    {
        iohwab_config = NULL_PTR;
    }
    SchM_Exit_IoHwAb_IOHWAB_STATE();
    iohwab_report_det(cfg, IOHWAB_SID_DEINIT, det_error);
}

IOHWAB_SEC_CODE void
IoHwAb_GetVersionInfo(Std_VersionInfoType *VersionInfoPtr)
{
    const IoHwAb_ConfigType *cfg = iohwab_snapshot_config();
    if (VersionInfoPtr == NULL_PTR)
    {
        iohwab_report_det(cfg, IOHWAB_SID_GET_VERSION_INFO, IOHWAB_E_PARAM_POINTER);
    }
    else
    {
        VersionInfoPtr->vendorID         = IOHWAB_VENDOR_ID;
        VersionInfoPtr->moduleID         = IOHWAB_MODULE_ID;
        VersionInfoPtr->sw_major_version = IOHWAB_SW_MAJOR_VERSION;
        VersionInfoPtr->sw_minor_version = IOHWAB_SW_MINOR_VERSION;
        VersionInfoPtr->sw_patch_version = IOHWAB_SW_PATCH_VERSION;
    }
}

IOHWAB_SEC_CODE Std_ReturnType
IoHwAb_ReadDigital(IoHwAb_SignalIdType SignalId, IoHwAb_LevelType *Level)
{
    Std_ReturnType           status    = E_NOT_OK;
    const IoHwAb_ConfigType *cfg       = iohwab_snapshot_config();
    uint8                    det_error = IOHWAB_ERROR_NONE;
    if (cfg == NULL_PTR)
    {
        det_error = IOHWAB_E_UNINIT;
    }
    else if (Level == NULL_PTR)
    {
        det_error = IOHWAB_E_PARAM_POINTER;
    }
    else
    {
        const IoHwAb_DigitalSignalConfigType *sig = iohwab_find_digital(cfg, SignalId);
        if (sig == NULL_PTR)
        {
            det_error = IOHWAB_E_PARAM_SIGNAL;
        }
        else if (cfg->dio_read_channel == NULL_PTR)
        {
            det_error = IOHWAB_E_UNAVAILABLE;
        }
        else
        {
            const IoHwAb_LevelType raw = cfg->dio_read_channel(sig->dio_channel_id);
            *Level                     = iohwab_apply_polarity(raw, sig->active_low);
            status                     = E_OK;
        }
    }
    iohwab_report_det(cfg, IOHWAB_SID_READ_DIGITAL, det_error);
    return status;
}

IOHWAB_SEC_CODE Std_ReturnType
IoHwAb_WriteDigital(IoHwAb_SignalIdType SignalId, IoHwAb_LevelType Level)
{
    Std_ReturnType           status    = E_NOT_OK;
    const IoHwAb_ConfigType *cfg       = iohwab_snapshot_config();
    uint8                    det_error = IOHWAB_ERROR_NONE;
    if (cfg == NULL_PTR)
    {
        det_error = IOHWAB_E_UNINIT;
    }
    else
    {
        const IoHwAb_DigitalSignalConfigType *sig = iohwab_find_digital(cfg, SignalId);
        if (sig == NULL_PTR)
        {
            det_error = IOHWAB_E_PARAM_SIGNAL;
        }
        else if (sig->direction != IOHWAB_OUTPUT)
        {
            det_error = IOHWAB_E_DIRECTION;
        }
        else if (cfg->dio_write_channel == NULL_PTR)
        {
            det_error = IOHWAB_E_UNAVAILABLE;
        }
        else
        {
            const IoHwAb_LevelType physical = iohwab_apply_polarity(Level, sig->active_low);
            cfg->dio_write_channel(sig->dio_channel_id, physical);
            status = E_OK;
        }
    }
    iohwab_report_det(cfg, IOHWAB_SID_WRITE_DIGITAL, det_error);
    return status;
}

IOHWAB_SEC_CODE Std_ReturnType
IoHwAb_ReadAnalog(IoHwAb_SignalIdType SignalId, IoHwAb_AnalogValueType *Value)
{
    Std_ReturnType           status    = E_NOT_OK;
    const IoHwAb_ConfigType *cfg       = iohwab_snapshot_config();
    uint8                    det_error = IOHWAB_ERROR_NONE;
    if (cfg == NULL_PTR)
    {
        det_error = IOHWAB_E_UNINIT;
    }
    else if (Value == NULL_PTR)
    {
        det_error = IOHWAB_E_PARAM_POINTER;
    }
    else
    {
        const IoHwAb_AnalogSignalConfigType *sig = iohwab_find_analog(cfg, SignalId);
        if (sig == NULL_PTR)
        {
            det_error = IOHWAB_E_PARAM_SIGNAL;
        }
        else if (cfg->adc_read_group == NULL_PTR)
        {
            det_error = IOHWAB_E_UNAVAILABLE;
        }
        else
        {
            IoHwAb_AnalogValueType samples[IOHWAB_MAX_ADC_GROUP_CHANNELS];
            uint16                 idx = 0u;
            for (idx = 0u; idx < IOHWAB_MAX_ADC_GROUP_CHANNELS; ++idx)
            {
                samples[idx] = 0u;
            }
            if (cfg->adc_read_group(sig->adc_group_id, samples) == E_OK)
            {
                *Value = samples[sig->channel_index];
                status = E_OK;
            }
        }
    }
    iohwab_report_det(cfg, IOHWAB_SID_READ_ANALOG, det_error);
    return status;
}

IOHWAB_SEC_CODE Std_ReturnType
IoHwAb_SetPwmDuty(IoHwAb_SignalIdType SignalId, IoHwAb_DutyCycleType DutyCycle)
{
    Std_ReturnType           status    = E_NOT_OK;
    const IoHwAb_ConfigType *cfg       = iohwab_snapshot_config();
    uint8                    det_error = IOHWAB_ERROR_NONE;
    if (cfg == NULL_PTR)
    {
        det_error = IOHWAB_E_UNINIT;
    }
    else
    {
        const IoHwAb_PwmSignalConfigType *sig = iohwab_find_pwm(cfg, SignalId);
        if (sig == NULL_PTR)
        {
            det_error = IOHWAB_E_PARAM_SIGNAL;
        }
        else if (cfg->pwm_set_duty_cycle == NULL_PTR)
        {
            det_error = IOHWAB_E_UNAVAILABLE;
        }
        else
        {
            cfg->pwm_set_duty_cycle(sig->pwm_channel_id, DutyCycle);
            status = E_OK;
        }
    }
    iohwab_report_det(cfg, IOHWAB_SID_SET_PWM_DUTY, det_error);
    return status;
}

IOHWAB_SEC_CODE Std_ReturnType
IoHwAb_SetPwmPeriodAndDuty(IoHwAb_SignalIdType SignalId, IoHwAb_PeriodType Period, IoHwAb_DutyCycleType DutyCycle)
{
    Std_ReturnType           status    = E_NOT_OK;
    const IoHwAb_ConfigType *cfg       = iohwab_snapshot_config();
    uint8                    det_error = IOHWAB_ERROR_NONE;
    if (cfg == NULL_PTR)
    {
        det_error = IOHWAB_E_UNINIT;
    }
    else
    {
        const IoHwAb_PwmSignalConfigType *sig = iohwab_find_pwm(cfg, SignalId);
        if (sig == NULL_PTR)
        {
            det_error = IOHWAB_E_PARAM_SIGNAL;
        }
        else if (cfg->pwm_set_period_and_duty == NULL_PTR)
        {
            det_error = IOHWAB_E_UNAVAILABLE;
        }
        else
        {
            cfg->pwm_set_period_and_duty(sig->pwm_channel_id, Period, DutyCycle);
            status = E_OK;
        }
    }
    iohwab_report_det(cfg, IOHWAB_SID_SET_PWM_PERIOD_DUTY, det_error);
    return status;
}

IOHWAB_SEC_CODE Std_ReturnType
IoHwAb_SetPwmOutputToIdle(IoHwAb_SignalIdType SignalId)
{
    Std_ReturnType           status    = E_NOT_OK;
    const IoHwAb_ConfigType *cfg       = iohwab_snapshot_config();
    uint8                    det_error = IOHWAB_ERROR_NONE;
    if (cfg == NULL_PTR)
    {
        det_error = IOHWAB_E_UNINIT;
    }
    else
    {
        const IoHwAb_PwmSignalConfigType *sig = iohwab_find_pwm(cfg, SignalId);
        if (sig == NULL_PTR)
        {
            det_error = IOHWAB_E_PARAM_SIGNAL;
        }
        else if (cfg->pwm_set_output_to_idle == NULL_PTR)
        {
            det_error = IOHWAB_E_UNAVAILABLE;
        }
        else
        {
            cfg->pwm_set_output_to_idle(sig->pwm_channel_id);
            status = E_OK;
        }
    }
    iohwab_report_det(cfg, IOHWAB_SID_SET_PWM_IDLE, det_error);
    return status;
}

#define IOHWAB_STOP_SEC_CODE
#include "IoHwAb_MemMap.h"
