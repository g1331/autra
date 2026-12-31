/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      EcuM.c
 *  @module    EcuM  (BSW / System)
 *  @brief     ECU State Manager (EcuM) Flex lifecycle and wakeup validation
 *             implementation. ECUM_STATE serializes lifecycle state, user
 *             requests, and wakeup event masks; DET, ComM wakeup
 *             notifications, and phase callouts always execute outside
 *             ECUM_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "EcuM.h"
#include "Det.h"
#include "SchM_EcuM.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "EcuM.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "EcuM.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "EcuM.c -> SchM_EcuM.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "EcuM.c -> SchM_EcuM.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define ECUM_INSTANCE_ID             0u
#define ECUM_VENDOR_ID               0u
#define ECUM_ERROR_NONE              0u
#define ECUM_GET_VERSION_INFO_ID     0x00u
#define ECUM_INIT_ID                 0x01u
#define ECUM_SHUTDOWN_ID             0x02u
#define ECUM_REQUEST_RUN_ID          0x03u
#define ECUM_RELEASE_RUN_ID          0x04u
#define ECUM_SELECT_TARGET_ID        0x06u
#define ECUM_GET_TARGET_ID           0x09u
#define ECUM_REQUEST_POST_RUN_ID     0x0Au
#define ECUM_RELEASE_POST_RUN_ID     0x0Bu
#define ECUM_SET_WAKEUP_ID           0x0Cu
#define ECUM_GET_PENDING_WAKEUP_ID   0x0Du
#define ECUM_VALIDATE_WAKEUP_ID      0x14u
#define ECUM_GET_VALIDATED_WAKEUP_ID 0x15u
#define ECUM_CLEAR_WAKEUP_ID         0x16u
#define ECUM_MAIN_FUNCTION_ID        0x18u
#define ECUM_GET_EXPIRED_WAKEUP_ID   0x19u
#define ECUM_STARTUP_TWO_ID          0x1Au
#define ECUM_GODOWN_HALT_POLL_ID     0x2Cu
#define ECUM_GET_STATE_ID            0x2Du

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    boolean                 initialized;                                /**< TRUE after valid EcuM_Init. */
    EcuM_StateType          state;                                      /**< Current ECU lifecycle state. */
    EcuM_ShutdownTargetType shutdown_target;                            /**< Active selected shutdown target. */
    EcuM_ShutdownModeType   shutdown_mode;                              /**< Active selected sleep/reset mode. */
    uint32                  run_request_mask;                           /**< Bitmask of users holding RUN. */
    uint32                  post_run_request_mask;                      /**< Bitmask of users holding POST_RUN. */
    EcuM_WakeupSourceType   known_wakeup_mask;                          /**< Standard + configured wakeup bits. */
    EcuM_WakeupSourceType   pending_wakeups;                            /**< Wakeup sources awaiting validation. */
    EcuM_WakeupSourceType   validated_wakeups;                          /**< Wakeup sources already validated. */
    EcuM_WakeupSourceType   expired_wakeups;                            /**< Wakeup sources timed out unvalidated. */
    uint16                  validation_timers[ECUM_MAX_WAKEUP_SOURCES]; /**< Remaining cycles per source slot. */
} EcuM_RuntimeStateType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define ECUM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "EcuM_MemMap.h"
/** Active post-build config pointer; protected by ECUM_STATE, set by EcuM_Init. */
static const EcuM_ConfigType *ecum_config ECUM_SEC_VAR_CLEARED;
/** Mutable EcuM Flex lifecycle state; protected by ECUM_STATE, reset by EcuM_Init. */
static EcuM_RuntimeStateType ecum_state ECUM_SEC_VAR_CLEARED;
#define ECUM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "EcuM_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "EcuM.c -> EcuM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "EcuM.c -> EcuM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#define ECUM_START_SEC_CODE
#include "EcuM_MemMap.h"

static ECUM_SEC_CODE void
ecum_report_det(boolean enabled, uint8 api_id, uint8 error_id)
{
    if ((enabled == TRUE) && (error_id != ECUM_ERROR_NONE))
    {
        (void)Det_ReportError(ECUM_MODULE_ID, ECUM_INSTANCE_ID, api_id, error_id);
    }
}

static ECUM_SEC_CODE void
ecum_report_runtime(uint8 api_id, uint8 error_id)
{
    if (error_id != ECUM_ERROR_NONE)
    {
        (void)Det_ReportRuntimeError(ECUM_MODULE_ID, ECUM_INSTANCE_ID, api_id, error_id);
    }
}

static ECUM_SEC_CODE uint8
ecum_find_user_slot(const EcuM_ConfigType *cfg, EcuM_UserType user_id)
{
    uint8 slot = ECUM_MAX_USERS;
    if ((cfg != NULL_PTR) && (cfg->users != NULL_PTR))
    {
        for (uint8 i = 0u; i < cfg->user_count; ++i)
        {
            if (cfg->users[i].user_id == user_id)
            {
                slot = i;
                break;
            }
        }
    }
    return slot;
}

static ECUM_SEC_CODE boolean
ecum_valid_target_mode(const EcuM_ConfigType *cfg, EcuM_ShutdownTargetType target, EcuM_ShutdownModeType mode)
{
    boolean ok = FALSE;
    if (cfg != NULL_PTR)
    {
        if (target == ECUM_SHUTDOWN_TARGET_OFF)
        {
            ok = TRUE;
        }
        else if ((target == ECUM_SHUTDOWN_TARGET_SLEEP) && (cfg->sleep_modes != NULL_PTR))
        {
            for (uint8 i = 0u; i < cfg->sleep_mode_count; ++i)
            {
                if (cfg->sleep_modes[i] == mode)
                {
                    ok = TRUE;
                    break;
                }
            }
        }
        else if ((target == ECUM_SHUTDOWN_TARGET_RESET) && (cfg->reset_modes != NULL_PTR))
        {
            for (uint8 i = 0u; i < cfg->reset_mode_count; ++i)
            {
                if (cfg->reset_modes[i] == mode)
                {
                    ok = TRUE;
                    break;
                }
            }
        }
        else
        {
            /* Unsupported shutdown target value. */
        }
    }
    return ok;
}

static ECUM_SEC_CODE boolean
ecum_valid_config(const EcuM_ConfigType *cfg, EcuM_WakeupSourceType *known_mask)
{
    EcuM_WakeupSourceType mask = ECUM_WKSOURCE_STANDARD_MASK;
    boolean               ok   = (cfg != NULL_PTR) && (cfg->user_count <= ECUM_MAX_USERS) &&
        (cfg->sleep_mode_count <= ECUM_MAX_SLEEP_MODES) && (cfg->reset_mode_count <= ECUM_MAX_RESET_MODES) &&
        (cfg->wakeup_source_count <= ECUM_MAX_WAKEUP_SOURCES);
    if (ok && (cfg->user_count != 0u) && (cfg->users == NULL_PTR))
    {
        ok = FALSE;
    }
    if (ok && (cfg->wakeup_source_count != 0u) && (cfg->wakeup_sources == NULL_PTR))
    {
        ok = FALSE;
    }
    if (ok && (!ecum_valid_target_mode(cfg, cfg->default_shutdown_target, cfg->default_shutdown_mode)))
    {
        ok = FALSE;
    }
    for (uint8 i = 0u; ok && (i < cfg->wakeup_source_count); ++i)
    {
        if (cfg->wakeup_sources[i].mask == 0u)
        {
            ok = FALSE;
        }
        else
        {
            mask |= cfg->wakeup_sources[i].mask;
        }
    }
    if (known_mask != NULL_PTR)
    {
        *known_mask = mask;
    }
    return ok;
}

static ECUM_SEC_CODE uint8
ecum_collect_comm_channels(const EcuM_ConfigType *cfg, EcuM_WakeupSourceType validated_bits, uint8 *channels)
{
    uint8 count = 0u;
    if ((cfg != NULL_PTR) && (cfg->wakeup_sources != NULL_PTR))
    {
        for (uint8 i = 0u; i < cfg->wakeup_source_count; ++i)
        {
            const EcuM_WakeupSourceConfigType *src = &cfg->wakeup_sources[i];
            if (((validated_bits & src->mask) != 0u) && (src->has_comm_channel == TRUE))
            {
                channels[count] = src->comm_channel;
                ++count;
            }
        }
    }
    return count;
}

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

ECUM_SEC_CODE void
EcuM_GetVersionInfo(Std_VersionInfoType *versioninfo)
{
    if (versioninfo == NULL_PTR)
    {
        boolean det_enabled = TRUE;
        SchM_Enter_EcuM_ECUM_STATE();
        if (ecum_config != NULL_PTR)
        {
            det_enabled = ecum_config->dev_error_detect;
        }
        SchM_Exit_EcuM_ECUM_STATE();
        ecum_report_det(det_enabled, ECUM_GET_VERSION_INFO_ID, ECUM_E_NULL_POINTER);
    }
    else
    {
        versioninfo->vendorID         = ECUM_VENDOR_ID;
        versioninfo->moduleID         = ECUM_MODULE_ID;
        versioninfo->sw_major_version = ECUM_SW_MAJOR_VERSION;
        versioninfo->sw_minor_version = ECUM_SW_MINOR_VERSION;
        versioninfo->sw_patch_version = ECUM_SW_PATCH_VERSION;
    }
}

ECUM_SEC_CODE void
EcuM_Init(void)
{
    const EcuM_ConfigType *cfg         = EcuM_DeterminePbConfiguration();
    EcuM_WakeupSourceType  known_mask  = ECUM_WKSOURCE_STANDARD_MASK;
    const boolean          det_enabled = (cfg != NULL_PTR) ? cfg->dev_error_detect : TRUE;
    if (!ecum_valid_config(cfg, &known_mask))
    {
        ecum_report_det(det_enabled, ECUM_INIT_ID, ECUM_E_INIT_FAILED);
    }
    else
    {
        SchM_Enter_EcuM_ECUM_STATE();
        ecum_config                      = cfg;
        ecum_state.initialized           = TRUE;
        ecum_state.state                 = ECUM_STATE_STARTUP_ONE;
        ecum_state.shutdown_target       = cfg->default_shutdown_target;
        ecum_state.shutdown_mode         = cfg->default_shutdown_mode;
        ecum_state.run_request_mask      = 0u;
        ecum_state.post_run_request_mask = 0u;
        ecum_state.known_wakeup_mask     = known_mask;
        ecum_state.pending_wakeups       = 0u;
        ecum_state.validated_wakeups     = ECUM_WKSOURCE_RESET;
        ecum_state.expired_wakeups       = 0u;
        for (uint8 i = 0u; i < ECUM_MAX_WAKEUP_SOURCES; ++i)
        {
            ecum_state.validation_timers[i] = 0u;
        }
        SchM_Exit_EcuM_ECUM_STATE();
    }
}

ECUM_SEC_CODE void
EcuM_StartupTwo(void)
{
    uint8                 det_error   = ECUM_ERROR_NONE;
    boolean               det_enabled = TRUE;
    EcuM_PhaseCalloutType callout     = NULL_PTR;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        det_enabled      = ecum_config->dev_error_detect;
        ecum_state.state = ECUM_STATE_STARTUP_TWO;
        callout          = ecum_config->startup_two_callout;
    }
    SchM_Exit_EcuM_ECUM_STATE();
    if (det_error != ECUM_ERROR_NONE)
    {
        ecum_report_det(det_enabled, ECUM_STARTUP_TWO_ID, det_error);
    }
    else
    {
        if (callout != NULL_PTR)
        {
            callout();
        }
        SchM_Enter_EcuM_ECUM_STATE();
        if (ecum_state.state == ECUM_STATE_STARTUP_TWO)
        {
            ecum_state.state = ECUM_STATE_RUN;
        }
        SchM_Exit_EcuM_ECUM_STATE();
    }
}

ECUM_SEC_CODE Std_ReturnType
EcuM_RequestRUN(EcuM_UserType user)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = ECUM_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        const uint8 slot = ecum_find_user_slot(ecum_config, user);
        det_enabled      = ecum_config->dev_error_detect;
        if (slot >= ECUM_MAX_USERS)
        {
            det_error = ECUM_E_INVALID_PAR;
        }
        else
        {
            const uint32 bit = UINT32_C(1) << (uint32)slot;
            if ((ecum_state.run_request_mask & bit) != 0u)
            {
                det_error = ECUM_E_MULTIPLE_RUN_REQUESTS;
            }
            else
            {
                ecum_state.run_request_mask |= bit;
                if ((ecum_state.state == ECUM_STATE_STARTUP_TWO) || (ecum_state.state == ECUM_STATE_WAKEUP) ||
                    (ecum_state.state == ECUM_STATE_POST_RUN))
                {
                    ecum_state.state = ECUM_STATE_RUN;
                }
                status = E_OK;
            }
        }
    }
    SchM_Exit_EcuM_ECUM_STATE();
    ecum_report_det(det_enabled, ECUM_REQUEST_RUN_ID, det_error);
    return status;
}

ECUM_SEC_CODE Std_ReturnType
EcuM_ReleaseRUN(EcuM_UserType user)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = ECUM_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        const uint8 slot = ecum_find_user_slot(ecum_config, user);
        det_enabled      = ecum_config->dev_error_detect;
        if (slot >= ECUM_MAX_USERS)
        {
            det_error = ECUM_E_INVALID_PAR;
        }
        else
        {
            const uint32 bit = UINT32_C(1) << (uint32)slot;
            if ((ecum_state.run_request_mask & bit) == 0u)
            {
                det_error = ECUM_E_MISMATCHED_RUN_RELEASE;
            }
            else
            {
                ecum_state.run_request_mask &= ~bit;
                if ((ecum_state.run_request_mask == 0u) && (ecum_state.state == ECUM_STATE_RUN))
                {
                    ecum_state.state = ECUM_STATE_POST_RUN;
                }
                status = E_OK;
            }
        }
    }
    SchM_Exit_EcuM_ECUM_STATE();
    ecum_report_det(det_enabled, ECUM_RELEASE_RUN_ID, det_error);
    return status;
}

ECUM_SEC_CODE Std_ReturnType
EcuM_RequestPOST_RUN(EcuM_UserType user)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = ECUM_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        const uint8 slot = ecum_find_user_slot(ecum_config, user);
        det_enabled      = ecum_config->dev_error_detect;
        if (slot >= ECUM_MAX_USERS)
        {
            det_error = ECUM_E_INVALID_PAR;
        }
        else
        {
            const uint32 bit = UINT32_C(1) << (uint32)slot;
            if ((ecum_state.post_run_request_mask & bit) != 0u)
            {
                det_error = ECUM_E_MULTIPLE_RUN_REQUESTS;
            }
            else
            {
                ecum_state.post_run_request_mask |= bit;
                status = E_OK;
            }
        }
    }
    SchM_Exit_EcuM_ECUM_STATE();
    ecum_report_det(det_enabled, ECUM_REQUEST_POST_RUN_ID, det_error);
    return status;
}

ECUM_SEC_CODE Std_ReturnType
EcuM_ReleasePOST_RUN(EcuM_UserType user)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = ECUM_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        const uint8 slot = ecum_find_user_slot(ecum_config, user);
        det_enabled      = ecum_config->dev_error_detect;
        if (slot >= ECUM_MAX_USERS)
        {
            det_error = ECUM_E_INVALID_PAR;
        }
        else
        {
            const uint32 bit = UINT32_C(1) << (uint32)slot;
            if ((ecum_state.post_run_request_mask & bit) == 0u)
            {
                det_error = ECUM_E_MISMATCHED_RUN_RELEASE;
            }
            else
            {
                ecum_state.post_run_request_mask &= ~bit;
                if ((ecum_state.run_request_mask == 0u) && (ecum_state.post_run_request_mask == 0u) &&
                    (ecum_state.state == ECUM_STATE_POST_RUN))
                {
                    ecum_state.state = ECUM_STATE_PREP_SHUTDOWN;
                }
                status = E_OK;
            }
        }
    }
    SchM_Exit_EcuM_ECUM_STATE();
    ecum_report_det(det_enabled, ECUM_RELEASE_POST_RUN_ID, det_error);
    return status;
}

ECUM_SEC_CODE Std_ReturnType
EcuM_SelectShutdownTarget(EcuM_ShutdownTargetType shutdownTarget, EcuM_ShutdownModeType shutdownMode)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = ECUM_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        det_enabled = ecum_config->dev_error_detect;
        if (!ecum_valid_target_mode(ecum_config, shutdownTarget, shutdownMode))
        {
            det_error = ECUM_E_INVALID_PAR;
        }
        else
        {
            ecum_state.shutdown_target = shutdownTarget;
            ecum_state.shutdown_mode   = shutdownMode;
            status                     = E_OK;
        }
    }
    SchM_Exit_EcuM_ECUM_STATE();
    ecum_report_det(det_enabled, ECUM_SELECT_TARGET_ID, det_error);
    return status;
}

ECUM_SEC_CODE Std_ReturnType
EcuM_GetShutdownTarget(EcuM_ShutdownTargetType *shutdownTarget, EcuM_ShutdownModeType *shutdownMode)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = ECUM_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        det_enabled = ecum_config->dev_error_detect;
        if ((shutdownTarget == NULL_PTR) || (shutdownMode == NULL_PTR))
        {
            det_error = ECUM_E_NULL_POINTER;
        }
        else
        {
            *shutdownTarget = ecum_state.shutdown_target;
            *shutdownMode   = ecum_state.shutdown_mode;
            status          = E_OK;
        }
    }
    SchM_Exit_EcuM_ECUM_STATE();
    ecum_report_det(det_enabled, ECUM_GET_TARGET_ID, det_error);
    return status;
}

ECUM_SEC_CODE Std_ReturnType
EcuM_GoDownHaltPoll(EcuM_UserType UserID)
{
    Std_ReturnType        status      = E_NOT_OK;
    uint8                 det_error   = ECUM_ERROR_NONE;
    boolean               det_enabled = TRUE;
    EcuM_PhaseCalloutType callout     = NULL_PTR;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        const uint8 slot = ecum_find_user_slot(ecum_config, UserID);
        det_enabled      = ecum_config->dev_error_detect;
        if ((slot >= ECUM_MAX_USERS) || (ecum_config->users[slot].godown_allowed == FALSE))
        {
            det_error = ECUM_E_INVALID_PAR;
        }
        else if (ecum_state.shutdown_target == ECUM_SHUTDOWN_TARGET_SLEEP)
        {
            ecum_state.state = ECUM_STATE_SLEEP;
            callout          = ecum_config->go_sleep_callout;
            status           = E_OK;
        }
        else
        {
            ecum_state.state = ECUM_STATE_SHUTDOWN;
            callout          = ecum_config->go_down_callout;
            status           = E_OK;
        }
    }
    SchM_Exit_EcuM_ECUM_STATE();
    if ((status == E_OK) && (callout != NULL_PTR))
    {
        callout();
    }
    ecum_report_det(det_enabled, ECUM_GODOWN_HALT_POLL_ID, det_error);
    return status;
}

ECUM_SEC_CODE void
EcuM_Shutdown(void)
{
    uint8                 det_error   = ECUM_ERROR_NONE;
    boolean               det_enabled = TRUE;
    EcuM_PhaseCalloutType callout     = NULL_PTR;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        det_enabled = ecum_config->dev_error_detect;
        if (ecum_state.shutdown_target == ECUM_SHUTDOWN_TARGET_RESET)
        {
            ecum_state.state = ECUM_STATE_RESET;
        }
        else if (ecum_state.shutdown_target == ECUM_SHUTDOWN_TARGET_OFF)
        {
            ecum_state.state = ECUM_STATE_OFF;
        }
        else
        {
            ecum_state.state = ECUM_STATE_SHUTDOWN;
        }
        callout = ecum_config->shutdown_callout;
    }
    SchM_Exit_EcuM_ECUM_STATE();
    if ((det_error == ECUM_ERROR_NONE) && (callout != NULL_PTR))
    {
        callout();
    }
    ecum_report_det(det_enabled, ECUM_SHUTDOWN_ID, det_error);
}

ECUM_SEC_CODE void
EcuM_SetWakeupEvent(EcuM_WakeupSourceType sources)
{
    uint8                       det_error   = ECUM_ERROR_NONE;
    boolean                     det_enabled = TRUE;
    EcuM_ComMWakeupCallbackType comm_cb     = NULL_PTR;
    uint8                       comm_channels[ECUM_MAX_WAKEUP_SOURCES];
    uint8                       comm_count = 0u;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        det_enabled = ecum_config->dev_error_detect;
        if ((sources == 0u) || ((sources & ~ecum_state.known_wakeup_mask) != 0u))
        {
            det_error = ECUM_E_UNKNOWN_WAKEUP_SOURCE;
        }
        else
        {
            EcuM_WakeupSourceType instant_bits = sources & ECUM_WKSOURCE_STANDARD_MASK;
            EcuM_WakeupSourceType pending_bits = 0u;
            for (uint8 i = 0u; i < ecum_config->wakeup_source_count; ++i)
            {
                const EcuM_WakeupSourceConfigType *src = &ecum_config->wakeup_sources[i];
                if ((sources & src->mask) != 0u)
                {
                    if (src->validation_timeout_cycles == 0u)
                    {
                        instant_bits |= src->mask;
                    }
                    else
                    {
                        instant_bits &= ~src->mask;
                        pending_bits |= src->mask;
                        ecum_state.validation_timers[i] = src->validation_timeout_cycles;
                    }
                }
            }
            ecum_state.expired_wakeups &= ~sources;
            ecum_state.validated_wakeups &= ~pending_bits;
            ecum_state.pending_wakeups |= pending_bits;
            ecum_state.validated_wakeups |= instant_bits;
            if ((ecum_state.state == ECUM_STATE_SLEEP) || (ecum_state.state == ECUM_STATE_WAKEUP))
            {
                ecum_state.state = (instant_bits != 0u) ? ECUM_STATE_RUN : ECUM_STATE_WAKEUP;
            }
            comm_cb    = ecum_config->comm_wakeup_indication;
            comm_count = ecum_collect_comm_channels(ecum_config, instant_bits, comm_channels);
        }
    }
    SchM_Exit_EcuM_ECUM_STATE();
    if (comm_cb != NULL_PTR)
    {
        for (uint8 i = 0u; i < comm_count; ++i)
        {
            comm_cb(comm_channels[i]);
        }
    }
    ecum_report_det(det_enabled, ECUM_SET_WAKEUP_ID, det_error);
}

ECUM_SEC_CODE void
EcuM_ValidateWakeupEvent(EcuM_WakeupSourceType sources)
{
    uint8                       det_error   = ECUM_ERROR_NONE;
    boolean                     det_enabled = TRUE;
    EcuM_ComMWakeupCallbackType comm_cb     = NULL_PTR;
    uint8                       comm_channels[ECUM_MAX_WAKEUP_SOURCES];
    uint8                       comm_count = 0u;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        det_enabled = ecum_config->dev_error_detect;
        if ((sources == 0u) || ((sources & ~ecum_state.known_wakeup_mask) != 0u))
        {
            det_error = ECUM_E_UNKNOWN_WAKEUP_SOURCE;
        }
        else
        {
            const EcuM_WakeupSourceType newly_validated = sources & ecum_state.pending_wakeups;
            ecum_state.pending_wakeups &= ~sources;
            ecum_state.validated_wakeups |= newly_validated;
            for (uint8 i = 0u; i < ecum_config->wakeup_source_count; ++i)
            {
                if ((sources & ecum_config->wakeup_sources[i].mask) != 0u)
                {
                    ecum_state.validation_timers[i] = 0u;
                }
            }
            if ((newly_validated != 0u) &&
                ((ecum_state.state == ECUM_STATE_WAKEUP) || (ecum_state.state == ECUM_STATE_SLEEP)))
            {
                ecum_state.state = ECUM_STATE_RUN;
            }
            comm_cb    = ecum_config->comm_wakeup_indication;
            comm_count = ecum_collect_comm_channels(ecum_config, newly_validated, comm_channels);
        }
    }
    SchM_Exit_EcuM_ECUM_STATE();
    if (comm_cb != NULL_PTR)
    {
        for (uint8 i = 0u; i < comm_count; ++i)
        {
            comm_cb(comm_channels[i]);
        }
    }
    ecum_report_det(det_enabled, ECUM_VALIDATE_WAKEUP_ID, det_error);
}

ECUM_SEC_CODE EcuM_WakeupSourceType
EcuM_GetPendingWakeupEvents(void)
{
    EcuM_WakeupSourceType events    = 0u;
    uint8                 det_error = ECUM_ERROR_NONE;
    SchM_Enter_EcuM_ECUM_STATE();
    if (ecum_state.initialized == FALSE)
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        events = ecum_state.pending_wakeups;
    }
    SchM_Exit_EcuM_ECUM_STATE();
    ecum_report_det(TRUE, ECUM_GET_PENDING_WAKEUP_ID, det_error);
    return events;
}

ECUM_SEC_CODE EcuM_WakeupSourceType
EcuM_GetValidatedWakeupEvents(void)
{
    EcuM_WakeupSourceType events    = 0u;
    uint8                 det_error = ECUM_ERROR_NONE;
    SchM_Enter_EcuM_ECUM_STATE();
    if (ecum_state.initialized == FALSE)
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        events = ecum_state.validated_wakeups;
    }
    SchM_Exit_EcuM_ECUM_STATE();
    ecum_report_det(TRUE, ECUM_GET_VALIDATED_WAKEUP_ID, det_error);
    return events;
}

ECUM_SEC_CODE EcuM_WakeupSourceType
EcuM_GetExpiredWakeupEvents(void)
{
    EcuM_WakeupSourceType events    = 0u;
    uint8                 det_error = ECUM_ERROR_NONE;
    SchM_Enter_EcuM_ECUM_STATE();
    if (ecum_state.initialized == FALSE)
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        events = ecum_state.expired_wakeups;
    }
    SchM_Exit_EcuM_ECUM_STATE();
    ecum_report_det(TRUE, ECUM_GET_EXPIRED_WAKEUP_ID, det_error);
    return events;
}

ECUM_SEC_CODE void
EcuM_ClearWakeupEvent(EcuM_WakeupSourceType sources)
{
    uint8   det_error   = ECUM_ERROR_NONE;
    boolean det_enabled = TRUE;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        det_enabled = ecum_config->dev_error_detect;
        if ((sources == 0u) || ((sources & ~ecum_state.known_wakeup_mask) != 0u))
        {
            det_error = ECUM_E_UNKNOWN_WAKEUP_SOURCE;
        }
        else
        {
            ecum_state.pending_wakeups &= ~sources;
            ecum_state.validated_wakeups &= ~sources;
            ecum_state.expired_wakeups &= ~sources;
            for (uint8 i = 0u; i < ecum_config->wakeup_source_count; ++i)
            {
                if ((sources & ecum_config->wakeup_sources[i].mask) != 0u)
                {
                    ecum_state.validation_timers[i] = 0u;
                }
            }
        }
    }
    SchM_Exit_EcuM_ECUM_STATE();
    ecum_report_det(det_enabled, ECUM_CLEAR_WAKEUP_ID, det_error);
}

ECUM_SEC_CODE Std_ReturnType
EcuM_GetState(EcuM_StateType *state)
{
    Std_ReturnType status      = E_NOT_OK;
    uint8          det_error   = ECUM_ERROR_NONE;
    boolean        det_enabled = TRUE;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == FALSE) || (ecum_config == NULL_PTR))
    {
        det_error = ECUM_E_UNINIT;
    }
    else
    {
        det_enabled = ecum_config->dev_error_detect;
        if (state == NULL_PTR)
        {
            det_error = ECUM_E_NULL_POINTER;
        }
        else
        {
            *state = ecum_state.state;
            status = E_OK;
        }
    }
    SchM_Exit_EcuM_ECUM_STATE();
    ecum_report_det(det_enabled, ECUM_GET_STATE_ID, det_error);
    return status;
}

ECUM_SEC_CODE void
EcuM_MainFunction(void)
{
    boolean timed_out     = FALSE;
    boolean entered_sleep = FALSE;
    SchM_Enter_EcuM_ECUM_STATE();
    if ((ecum_state.initialized == TRUE) && (ecum_config != NULL_PTR))
    {
        for (uint8 i = 0u; i < ecum_config->wakeup_source_count; ++i)
        {
            const EcuM_WakeupSourceType bit = ecum_config->wakeup_sources[i].mask;
            if (((ecum_state.pending_wakeups & bit) != 0u) && (ecum_state.validation_timers[i] > 0u))
            {
                --ecum_state.validation_timers[i];
                if (ecum_state.validation_timers[i] == 0u)
                {
                    ecum_state.pending_wakeups &= ~bit;
                    ecum_state.expired_wakeups |= bit;
                    timed_out = TRUE;
                }
            }
        }

        /* The last pending source may have been cleared between ticks. */
        if ((ecum_state.state == ECUM_STATE_WAKEUP) && (ecum_state.pending_wakeups == 0u))
        {
            if (ecum_state.validated_wakeups == 0u)
            {
                ecum_state.state = ECUM_STATE_SLEEP;
                entered_sleep    = TRUE;
            }
            else
            {
                ecum_state.state = ECUM_STATE_RUN;
            }
        }
        if ((ecum_state.state == ECUM_STATE_POST_RUN) && (ecum_state.run_request_mask == 0u) &&
            (ecum_state.post_run_request_mask == 0u))
        {
            ecum_state.state = ECUM_STATE_PREP_SHUTDOWN;
        }
    }
    SchM_Exit_EcuM_ECUM_STATE();

    /* Report before a potentially blocking sleep callout. Det may reenter EcuM. */
    if (timed_out == TRUE)
    {
        ecum_report_runtime(ECUM_MAIN_FUNCTION_ID, ECUM_E_WAKEUP_TIMEOUT);
    }
    if (entered_sleep == TRUE)
    {
        EcuM_PhaseCalloutType sleep_callout = NULL_PTR;
        SchM_Enter_EcuM_ECUM_STATE();
        if ((ecum_state.initialized == TRUE) && (ecum_config != NULL_PTR) && (ecum_state.state == ECUM_STATE_SLEEP))
        {
            /* RequestRUN records the request without changing SLEEP. */
            if (ecum_state.run_request_mask != 0u)
            {
                ecum_state.state = ECUM_STATE_RUN;
            }
            else
            {
                sleep_callout = ecum_config->go_sleep_callout;
            }
        }
        SchM_Exit_EcuM_ECUM_STATE();

        if (sleep_callout != NULL_PTR)
        {
            sleep_callout();
        }
    }
}

#define ECUM_STOP_SEC_CODE
#include "EcuM_MemMap.h"
