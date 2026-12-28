/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Det.c
 *  @module    Det  (BSW / Diagnostic)
 *  @brief     R24-11 reporting behavior for the selected no-storage DET.
 *  @details   DET_STATE protects configuration publication; reporting invokes
 *             hooks outside the area.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Det_Platform.h"
#include "Det.h"
#include "SchM_Det.h"

/* ============================================================================
 *  [02] PRIVATE DATA
 * ============================================================================ */

#define DET_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Det_MemMap.h"
static const Det_ConfigType *det_configuration DET_SEC_VAR_CLEARED; /**< DET_STATE; reset by Init. */
static boolean               det_ready DET_SEC_VAR_CLEARED; /**< DET_STATE; Init publishes configuration first. */
#define DET_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Det_MemMap.h"

/* ============================================================================
 *  [03] PRIVATE FUNCTIONS
 * ============================================================================ */

#define DET_START_SEC_CODE
#include "Det_MemMap.h"
static DET_SEC_CODE boolean
Det_ValidConfig(const Det_ConfigType *ConfigPtr)
{
    const Det_ErrorHookType *const no_hooks = NULL_PTR;
    boolean                        valid    = TRUE;
    if ((ConfigPtr->error_hook_count != 0u) && (ConfigPtr->error_hooks == no_hooks))
    {
        valid = FALSE;
    }
    else
    {
        for (uint16 index = 0u; index < ConfigPtr->error_hook_count; ++index)
        {
            if (ConfigPtr->error_hooks[index] == NULL_PTR)
            {
                valid = FALSE;
            }
        }
    }
    if ((ConfigPtr->runtime_callout_count != 0u) && (ConfigPtr->runtime_callouts == no_hooks))
    {
        valid = FALSE;
    }
    else
    {
        for (uint16 index = 0u; index < ConfigPtr->runtime_callout_count; ++index)
        {
            if (ConfigPtr->runtime_callouts[index] == NULL_PTR)
            {
                valid = FALSE;
            }
        }
    }
    return valid;
}
#define DET_STOP_SEC_CODE
#include "Det_MemMap.h"

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define DET_START_SEC_CODE
#include "Det_MemMap.h"
DET_SEC_CODE void
Det_Init(const Det_ConfigType *ConfigPtr)
{
    SchM_Enter_Det_DET_STATE();
    det_ready         = FALSE;
    det_configuration = NULL_PTR;
    SchM_Exit_Det_DET_STATE();
    if (ConfigPtr != NULL_PTR)
    {
        if (Det_ValidConfig(ConfigPtr) == FALSE)
        {
            Det_PlatformHalt();
        }
    }
    SchM_Enter_Det_DET_STATE();
    det_configuration = ConfigPtr;
    det_ready         = TRUE;
    SchM_Exit_Det_DET_STATE();
}

DET_SEC_CODE void
Det_Start(void)
{
    /* SWS_Det_00025 permits no action when startup storage is not selected. */
}

DET_SEC_CODE Std_ReturnType
Det_ReportRuntimeError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    const Det_ConfigType *config = NULL_PTR;
    SchM_Enter_Det_DET_STATE();
    if (det_ready == TRUE)
    {
        config = det_configuration;
    }
    SchM_Exit_Det_DET_STATE();
    /* Callouts are caller code: they run outside the area, and may report again. */
    if (config != NULL_PTR)
    {
        uint16 index;
        for (index = 0u; index < config->runtime_callout_count; ++index)
        {
            (void)config->runtime_callouts[index](ModuleId, InstanceId, ApiId, ErrorId);
        }
    }
    return E_OK;
}

/* MR12 RULE 8.7 VIOLATION: the library export retains its original interface, state owner and error
 * controls. */
DET_SEC_CODE Std_ReturnType
Det_ReportError(uint16 ModuleId, uint8 InstanceId, uint8 ApiId, uint8 ErrorId)
{
    const Det_ConfigType *config = NULL_PTR;
    SchM_Enter_Det_DET_STATE();
    if (det_ready == TRUE)
    {
        config = det_configuration;
    }
    SchM_Exit_Det_DET_STATE();
    if (config != NULL_PTR)
    {
        if (Det_PlatformEnterDevelopmentReport() == TRUE)
        {
            uint16 index;
            for (index = 0u; index < config->error_hook_count; ++index)
            {
                (void)config->error_hooks[index](ModuleId, InstanceId, ApiId, ErrorId);
            }
        }
    }
    Det_PlatformHalt();
    /* The platform halt never returns. Retain the standard signature without a
     * fabricated return status even if an invalid adapter were linked.
     */
    for (;;)
    {
    }
}
#define DET_STOP_SEC_CODE
#include "Det_MemMap.h"
