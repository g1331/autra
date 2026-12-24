/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Adc.c
 *  @module    Adc  (MCAL)
 *  @brief     Analog-to-Digital Converter (Adc) MCAL driver implementation.
 *  @details   ADC_STATE serializes group state machines and channel samples;
 *             DET and completion notifications always run outside ADC_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Adc_Cbk.h"
#include "Det.h"
#include "SchM_Adc.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Adc.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Adc.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Adc.c -> SchM_Adc.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Adc.c -> SchM_Adc.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define ADC_INSTANCE_ID             0u
#define ADC_VENDOR_ID               0u
#define ADC_ERROR_NONE              0u
#define ADC_SID_INIT                0x00u
#define ADC_SID_DEINIT              0x01u
#define ADC_SID_START_GROUP         0x02u
#define ADC_SID_STOP_GROUP          0x03u
#define ADC_SID_READ_GROUP          0x04u
#define ADC_SID_ENABLE_NOTIF        0x07u
#define ADC_SID_DISABLE_NOTIF       0x08u
#define ADC_SID_GET_GROUP_STATUS    0x09u
#define ADC_SID_GET_VERSION_INFO    0x0Au
#define ADC_SID_SETUP_RESULT_BUFFER 0x0Cu

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    Adc_StatusType      status;     /**< Current conversion status of this group slot. */
    Adc_ValueGroupType *result_buf; /**< Borrowed result buffer bound by Adc_SetupResultBuffer. */
    uint16  samples_completed;      /**< Number of completed sample rounds (0..stream_num). */
    uint16  latest_sample_index;    /**< Index of the most recently written sample round. */
    boolean has_completed_sample;   /**< TRUE once at least one round wrote into result_buf. */
    boolean notification_enabled;   /**< TRUE when group completion notifications are enabled. */
} Adc_GroupRuntimeType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define ADC_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Adc_MemMap.h"
/** Active driver configuration pointer; protected by ADC_STATE, set by Init, cleared by DeInit. */
static const Adc_ConfigType *adc_config ADC_VAR_CLEARED;
/** Per-slot group runtime state; protected by ADC_STATE, reset by Init and DeInit. */
static Adc_GroupRuntimeType adc_groups[ADC_MAX_GROUPS] ADC_VAR_CLEARED;
/** Virtual input sample values indexed by Adc_ChannelType; protected by ADC_STATE. */
static Adc_ValueGroupType adc_channel_inputs[ADC_MAX_CHANNELS] ADC_VAR_CLEARED;
#define ADC_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Adc_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Adc.c -> Adc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Adc.c -> Adc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define ADC_START_SEC_CODE
#include "Adc_MemMap.h"

static ADC_CODE boolean adc_valid_group_config(const Adc_GroupConfigType *grp)
{
    boolean ok = (grp->channels != NULL_PTR) && (grp->channel_count != 0u) &&
        (grp->stream_num_samples != 0u) &&
        ((grp->conv_mode == ADC_CONV_MODE_ONESHOT) ||
         (grp->conv_mode == ADC_CONV_MODE_CONTINUOUS)) &&
        ((grp->access_mode == ADC_ACCESS_MODE_SINGLE) ||
         (grp->access_mode == ADC_ACCESS_MODE_STREAMING)) &&
        ((grp->trigg_src == ADC_TRIGG_SRC_SW) || (grp->trigg_src == ADC_TRIGG_SRC_HW)) &&
        ((grp->stream_buffer_mode == ADC_STREAM_BUFFER_LINEAR) ||
         (grp->stream_buffer_mode == ADC_STREAM_BUFFER_CIRCULAR));
    if (ok == TRUE)
    {
        for (uint16 c = 0u; c < grp->channel_count; ++c)
        {
            if (grp->channels[c] >= ADC_MAX_CHANNELS)
            {
                ok = FALSE;
                break;
            }
        }
    }
    return ok;
}

static ADC_CODE boolean adc_valid_config(const Adc_ConfigType *config)
{
    boolean ok = (config != NULL_PTR) && (config->groups != NULL_PTR) &&
        (config->group_count != 0u) && (config->group_count <= ADC_MAX_GROUPS);
    for (uint16 i = 0u; (ok == TRUE) && (i < config->group_count); ++i)
    {
        const Adc_GroupConfigType *grp = &config->groups[i];
        ok                             = adc_valid_group_config(grp);
        for (uint16 j = 0u; (ok == TRUE) && (j < i); ++j)
        {
            if (config->groups[j].group_id == grp->group_id)
            {
                ok = FALSE;
            }
        }
    }
    return ok;
}

/* Called under ADC_STATE when adc_config != NULL_PTR. */
static ADC_CODE uint16 adc_find_group_slot(Adc_GroupType group_id)
{
    uint16 slot = ADC_MAX_GROUPS;
    for (uint16 i = 0u; i < adc_config->group_count; ++i)
    {
        if (adc_config->groups[i].group_id == group_id)
        {
            slot = i;
            break;
        }
    }
    return slot;
}

/* Called under ADC_STATE. */
static ADC_CODE void adc_reset_groups(void)
{
    const Adc_GroupRuntimeType cleared = {ADC_IDLE, NULL_PTR, 0u, 0u, FALSE, FALSE};
    for (uint16 i = 0u; i < ADC_MAX_GROUPS; ++i)
    {
        adc_groups[i] = cleared;
    }
}

static ADC_CODE void adc_report_det(boolean enabled, uint8 api_id, uint8 error_id)
{
    if ((enabled == TRUE) && (error_id != ADC_ERROR_NONE))
    {
        (void)Det_ReportError(ADC_MODULE_ID, ADC_INSTANCE_ID, api_id, error_id);
    }
}

static ADC_CODE void adc_set_notification(Adc_GroupType group_id, boolean enable, uint8 api_id)
{
    boolean det_enabled = TRUE;
    uint8   det_error   = ADC_ERROR_NONE;
    SchM_Enter_Adc_ADC_STATE();
    if (adc_config == NULL_PTR)
    {
        det_error = ADC_E_UNINIT;
    }
    else
    {
        det_enabled       = adc_config->dev_error_detect;
        const uint16 slot = adc_find_group_slot(group_id);
        if (slot >= ADC_MAX_GROUPS)
        {
            det_error = ADC_E_PARAM_GROUP;
        }
        else if (adc_config->groups[slot].notification == NULL_PTR)
        {
            det_error = ADC_E_NOTIF_CAPABILITY;
        }
        else
        {
            adc_groups[slot].notification_enabled = enable;
        }
    }
    SchM_Exit_Adc_ADC_STATE();
    adc_report_det(det_enabled, api_id, det_error);
}

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

ADC_CODE void Adc_Init(const Adc_ConfigType *ConfigPtr)
{
    boolean       det_enabled = TRUE;
    uint8         det_error   = ADC_ERROR_NONE;
    const boolean config_ok   = adc_valid_config(ConfigPtr);
    SchM_Enter_Adc_ADC_STATE();
    if (adc_config != NULL_PTR)
    {
        det_enabled = adc_config->dev_error_detect;
        det_error   = ADC_E_ALREADY_INITIALIZED;
    }
    else if (ConfigPtr == NULL_PTR)
    {
        det_error = ADC_E_PARAM_POINTER;
    }
    else if (config_ok == FALSE)
    {
        det_enabled = ConfigPtr->dev_error_detect;
        det_error   = ADC_E_PARAM_CONFIG;
    }
    else
    {
        adc_config = ConfigPtr;
        adc_reset_groups();
    }
    SchM_Exit_Adc_ADC_STATE();
    adc_report_det(det_enabled, ADC_SID_INIT, det_error);
}

ADC_CODE void Adc_DeInit(void)
{
    boolean det_enabled = TRUE;
    uint8   det_error   = ADC_ERROR_NONE;
    SchM_Enter_Adc_ADC_STATE();
    if (adc_config == NULL_PTR)
    {
        det_error = ADC_E_UNINIT;
    }
    else
    {
        det_enabled      = adc_config->dev_error_detect;
        boolean any_busy = FALSE;
        for (uint16 i = 0u; i < adc_config->group_count; ++i)
        {
            if (adc_groups[i].status == ADC_BUSY)
            {
                any_busy = TRUE;
                break;
            }
        }
        if (any_busy == TRUE)
        {
            det_error = ADC_E_BUSY;
        }
        else
        {
            adc_reset_groups();
            adc_config = NULL_PTR;
        }
    }
    SchM_Exit_Adc_ADC_STATE();
    adc_report_det(det_enabled, ADC_SID_DEINIT, det_error);
}

ADC_CODE void Adc_GetVersionInfo(Std_VersionInfoType *versioninfo)
{
    boolean det_enabled = TRUE;
    SchM_Enter_Adc_ADC_STATE();
    if (adc_config != NULL_PTR)
    {
        det_enabled = adc_config->dev_error_detect;
    }
    SchM_Exit_Adc_ADC_STATE();
    if (versioninfo == NULL_PTR)
    {
        adc_report_det(det_enabled, ADC_SID_GET_VERSION_INFO, ADC_E_PARAM_POINTER);
    }
    else
    {
        versioninfo->vendorID         = ADC_VENDOR_ID;
        versioninfo->moduleID         = ADC_MODULE_ID;
        versioninfo->sw_major_version = ADC_SW_MAJOR_VERSION;
        versioninfo->sw_minor_version = ADC_SW_MINOR_VERSION;
        versioninfo->sw_patch_version = ADC_SW_PATCH_VERSION;
    }
}

ADC_CODE Std_ReturnType
Adc_SetupResultBuffer(Adc_GroupType Group, Adc_ValueGroupType *DataBufferPtr)
{
    Std_ReturnType status      = E_NOT_OK;
    boolean        det_enabled = TRUE;
    uint8          det_error   = ADC_ERROR_NONE;
    SchM_Enter_Adc_ADC_STATE();
    if (adc_config == NULL_PTR)
    {
        det_error = ADC_E_UNINIT;
    }
    else
    {
        det_enabled       = adc_config->dev_error_detect;
        const uint16 slot = adc_find_group_slot(Group);
        if (DataBufferPtr == NULL_PTR)
        {
            det_error = ADC_E_PARAM_POINTER;
        }
        else if (slot >= ADC_MAX_GROUPS)
        {
            det_error = ADC_E_PARAM_GROUP;
        }
        else if (adc_groups[slot].status != ADC_IDLE)
        {
            det_error = ADC_E_BUSY;
        }
        else
        {
            adc_groups[slot].result_buf           = DataBufferPtr;
            adc_groups[slot].samples_completed    = 0u;
            adc_groups[slot].latest_sample_index  = 0u;
            adc_groups[slot].has_completed_sample = FALSE;
            status                                = E_OK;
        }
    }
    SchM_Exit_Adc_ADC_STATE();
    adc_report_det(det_enabled, ADC_SID_SETUP_RESULT_BUFFER, det_error);
    return status;
}

ADC_CODE void Adc_StartGroupConversion(Adc_GroupType Group)
{
    boolean det_enabled = TRUE;
    uint8   det_error   = ADC_ERROR_NONE;
    SchM_Enter_Adc_ADC_STATE();
    if (adc_config == NULL_PTR)
    {
        det_error = ADC_E_UNINIT;
    }
    else
    {
        det_enabled       = adc_config->dev_error_detect;
        const uint16 slot = adc_find_group_slot(Group);
        if (slot >= ADC_MAX_GROUPS)
        {
            det_error = ADC_E_PARAM_GROUP;
        }
        else if (adc_config->groups[slot].trigg_src != ADC_TRIGG_SRC_SW)
        {
            det_error = ADC_E_WRONG_TRIGG_SRC;
        }
        else if (adc_groups[slot].result_buf == NULL_PTR)
        {
            det_error = ADC_E_BUFFER_UNINIT;
        }
        else
        {
            const Adc_StatusType current     = adc_groups[slot].status;
            const boolean        can_restart = (current == ADC_IDLE) ||
                ((current == ADC_STREAM_COMPLETED) &&
                 (adc_config->groups[slot].conv_mode == ADC_CONV_MODE_ONESHOT));
            if (can_restart == FALSE)
            {
                det_error = ADC_E_BUSY;
            }
            else
            {
                adc_groups[slot].status               = ADC_BUSY;
                adc_groups[slot].samples_completed    = 0u;
                adc_groups[slot].latest_sample_index  = 0u;
                adc_groups[slot].has_completed_sample = FALSE;
            }
        }
    }
    SchM_Exit_Adc_ADC_STATE();
    adc_report_det(det_enabled, ADC_SID_START_GROUP, det_error);
}

ADC_CODE void Adc_StopGroupConversion(Adc_GroupType Group)
{
    boolean det_enabled = TRUE;
    uint8   det_error   = ADC_ERROR_NONE;
    SchM_Enter_Adc_ADC_STATE();
    if (adc_config == NULL_PTR)
    {
        det_error = ADC_E_UNINIT;
    }
    else
    {
        det_enabled       = adc_config->dev_error_detect;
        const uint16 slot = adc_find_group_slot(Group);
        if (slot >= ADC_MAX_GROUPS)
        {
            det_error = ADC_E_PARAM_GROUP;
        }
        else if (adc_config->groups[slot].trigg_src != ADC_TRIGG_SRC_SW)
        {
            det_error = ADC_E_WRONG_TRIGG_SRC;
        }
        else if (adc_groups[slot].status == ADC_IDLE)
        {
            det_error = ADC_E_IDLE;
        }
        else
        {
            adc_groups[slot].status               = ADC_IDLE;
            adc_groups[slot].notification_enabled = FALSE;
        }
    }
    SchM_Exit_Adc_ADC_STATE();
    adc_report_det(det_enabled, ADC_SID_STOP_GROUP, det_error);
}

ADC_CODE Std_ReturnType Adc_ReadGroup(Adc_GroupType Group, Adc_ValueGroupType *DataBufferPtr)
{
    Std_ReturnType status      = E_NOT_OK;
    boolean        det_enabled = TRUE;
    uint8          det_error   = ADC_ERROR_NONE;
    SchM_Enter_Adc_ADC_STATE();
    if (adc_config == NULL_PTR)
    {
        det_error = ADC_E_UNINIT;
    }
    else
    {
        det_enabled       = adc_config->dev_error_detect;
        const uint16 slot = adc_find_group_slot(Group);
        if (DataBufferPtr == NULL_PTR)
        {
            det_error = ADC_E_PARAM_POINTER;
        }
        else if (slot >= ADC_MAX_GROUPS)
        {
            det_error = ADC_E_PARAM_GROUP;
        }
        else if (
            (adc_groups[slot].status == ADC_IDLE) ||
            (adc_groups[slot].has_completed_sample == FALSE) ||
            (adc_groups[slot].result_buf == NULL_PTR))
        {
            det_error = ADC_E_IDLE;
        }
        else
        {
            const Adc_GroupConfigType *cfg        = &adc_config->groups[slot];
            const uint32               stride     = (uint32)cfg->stream_num_samples;
            const uint32               sample_idx = (uint32)adc_groups[slot].latest_sample_index;
            for (uint16 c = 0u; c < cfg->channel_count; ++c)
            {
                const uint32 offset = ((uint32)c * stride) + sample_idx;
                DataBufferPtr[c]    = adc_groups[slot].result_buf[offset];
            }
            if (adc_groups[slot].status == ADC_COMPLETED)
            {
                adc_groups[slot].status = ADC_BUSY;
            }
            else if (adc_groups[slot].status == ADC_STREAM_COMPLETED)
            {
                if ((cfg->conv_mode == ADC_CONV_MODE_CONTINUOUS) &&
                    (cfg->stream_buffer_mode == ADC_STREAM_BUFFER_CIRCULAR))
                {
                    adc_groups[slot].status = ADC_BUSY;
                }
                else
                {
                    adc_groups[slot].status = ADC_IDLE;
                }
            }
            else
            {
                /* Group remained ADC_BUSY with a previously latched sample. */
            }
            status = E_OK;
        }
    }
    SchM_Exit_Adc_ADC_STATE();
    adc_report_det(det_enabled, ADC_SID_READ_GROUP, det_error);
    return status;
}

ADC_CODE Adc_StatusType Adc_GetGroupStatus(Adc_GroupType Group)
{
    Adc_StatusType result      = ADC_IDLE;
    boolean        det_enabled = TRUE;
    uint8          det_error   = ADC_ERROR_NONE;
    SchM_Enter_Adc_ADC_STATE();
    if (adc_config == NULL_PTR)
    {
        det_error = ADC_E_UNINIT;
    }
    else
    {
        det_enabled       = adc_config->dev_error_detect;
        const uint16 slot = adc_find_group_slot(Group);
        if (slot >= ADC_MAX_GROUPS)
        {
            det_error = ADC_E_PARAM_GROUP;
        }
        else
        {
            result = adc_groups[slot].status;
        }
    }
    SchM_Exit_Adc_ADC_STATE();
    adc_report_det(det_enabled, ADC_SID_GET_GROUP_STATUS, det_error);
    return result;
}

ADC_CODE void Adc_EnableGroupNotification(Adc_GroupType Group)
{
    adc_set_notification(Group, TRUE, ADC_SID_ENABLE_NOTIF);
}

ADC_CODE void Adc_DisableGroupNotification(Adc_GroupType Group)
{
    adc_set_notification(Group, FALSE, ADC_SID_DISABLE_NOTIF);
}

ADC_CODE Std_ReturnType
Adc_SetVirtualChannelValue(Adc_ChannelType ChannelId, Adc_ValueGroupType Value)
{
    Std_ReturnType status = E_NOT_OK;
    if (ChannelId < ADC_MAX_CHANNELS)
    {
        SchM_Enter_Adc_ADC_STATE();
        adc_channel_inputs[ChannelId] = Value;
        SchM_Exit_Adc_ADC_STATE();
        status = E_OK;
    }
    return status;
}

ADC_CODE Std_ReturnType Adc_CompleteVirtualGroupConversion(Adc_GroupType Group)
{
    Std_ReturnType         status   = E_NOT_OK;
    Adc_NotificationFnType callback = NULL_PTR;
    SchM_Enter_Adc_ADC_STATE();
    if (adc_config != NULL_PTR)
    {
        const uint16 slot = adc_find_group_slot(Group);
        if ((slot < ADC_MAX_GROUPS) && (adc_groups[slot].result_buf != NULL_PTR))
        {
            const Adc_GroupConfigType *cfg    = &adc_config->groups[slot];
            const Adc_StatusType       st     = adc_groups[slot].status;
            const boolean              active = (st == ADC_BUSY) || (st == ADC_COMPLETED) ||
                ((st == ADC_STREAM_COMPLETED) && (cfg->conv_mode == ADC_CONV_MODE_CONTINUOUS) &&
                 (cfg->stream_buffer_mode == ADC_STREAM_BUFFER_CIRCULAR));
            if (active == TRUE)
            {
                const uint32 stride = (uint32)cfg->stream_num_samples;
                const uint16 write_idx =
                    (uint16)((uint32)adc_groups[slot].samples_completed % stride);
                for (uint16 c = 0u; c < cfg->channel_count; ++c)
                {
                    const Adc_ChannelType ch_id         = cfg->channels[c];
                    const uint32          offset        = ((uint32)c * stride) + (uint32)write_idx;
                    adc_groups[slot].result_buf[offset] = adc_channel_inputs[ch_id];
                }
                adc_groups[slot].latest_sample_index  = write_idx;
                adc_groups[slot].has_completed_sample = TRUE;
                if (adc_groups[slot].samples_completed < cfg->stream_num_samples)
                {
                    adc_groups[slot].samples_completed =
                        (uint16)((uint32)adc_groups[slot].samples_completed + 1u);
                }
                else
                {
                    adc_groups[slot].samples_completed =
                        (uint16)(((uint32)write_idx + 1u) % stride);
                }
                if ((adc_groups[slot].samples_completed >= cfg->stream_num_samples) ||
                    (st == ADC_STREAM_COMPLETED))
                {
                    adc_groups[slot].status = ADC_STREAM_COMPLETED;
                    if (adc_groups[slot].notification_enabled == TRUE)
                    {
                        callback = cfg->notification;
                    }
                }
                else
                {
                    adc_groups[slot].status = ADC_COMPLETED;
                }
                status = E_OK;
            }
        }
    }
    SchM_Exit_Adc_ADC_STATE();
    if (callback != NULL_PTR)
    {
        callback();
    }
    return status;
}

ADC_CODE void Adc_ResetVirtualChannels(void)
{
    SchM_Enter_Adc_ADC_STATE();
    for (uint16 i = 0u; i < ADC_MAX_CHANNELS; ++i)
    {
        adc_channel_inputs[i] = 0u;
    }
    SchM_Exit_Adc_ADC_STATE();
}

#define ADC_STOP_SEC_CODE
#include "Adc_MemMap.h"
