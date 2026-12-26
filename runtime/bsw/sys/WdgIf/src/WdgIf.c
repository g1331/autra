/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      WdgIf.c
 *  @module    WdgIf  (BSW / System)
 *  @brief     Watchdog Interface (WdgIf) static device router implementation.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "WdgIf.h"
#include "Det.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "WdgIf.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "WdgIf.c -> Det.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define WDGIF_INSTANCE_ID         0u
#define WDGIF_VENDOR_ID           0u
#define WDGIF_SET_MODE_ID         0x01u
#define WDGIF_SET_TRIGGER_ID      0x02u
#define WDGIF_GET_VERSION_INFO_ID 0x03u

/* ============================================================================
 *  [04] PRIVATE FUNCTIONS
 * ============================================================================ */

#define WDGIF_START_SEC_CODE
#include "WdgIf_MemMap.h"

static WDGIF_SEC_CODE const WdgIf_DeviceType *
wdgif_find_device(uint8 device_index)
{
    const WdgIf_DeviceType *found = NULL_PTR;
    if (WdgIf_Config.devices != NULL_PTR)
    {
        for (uint8 i = 0u; i < WdgIf_Config.device_count; ++i)
        {
            if (WdgIf_Config.devices[i].device_index == device_index)
            {
                found = &WdgIf_Config.devices[i];
                break;
            }
        }
    }
    return found;
}

static WDGIF_SEC_CODE void
wdgif_report_det(uint8 api_id, uint8 error_id)
{
    if (WdgIf_Config.dev_error_detect == TRUE)
    {
        (void)Det_ReportError(WDGIF_MODULE_ID, WDGIF_INSTANCE_ID, api_id, error_id);
    }
}

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

WDGIF_SEC_CODE void
WdgIf_GetVersionInfo(Std_VersionInfoType *VersionInfoPtr)
{
    if (VersionInfoPtr == NULL_PTR)
    {
        wdgif_report_det(WDGIF_GET_VERSION_INFO_ID, WDGIF_E_PARAM_POINTER);
    }
    else
    {
        VersionInfoPtr->vendorID         = WDGIF_VENDOR_ID;
        VersionInfoPtr->moduleID         = WDGIF_MODULE_ID;
        VersionInfoPtr->sw_major_version = WDGIF_SW_MAJOR_VERSION;
        VersionInfoPtr->sw_minor_version = WDGIF_SW_MINOR_VERSION;
        VersionInfoPtr->sw_patch_version = WDGIF_SW_PATCH_VERSION;
    }
}

WDGIF_SEC_CODE Std_ReturnType
WdgIf_SetMode(uint8 DeviceIndex, WdgIf_ModeType WdgMode)
{
    Std_ReturnType          status = E_NOT_OK;
    const WdgIf_DeviceType *device = wdgif_find_device(DeviceIndex);
    if ((device == NULL_PTR) || (device->set_mode == NULL_PTR))
    {
        wdgif_report_det(WDGIF_SET_MODE_ID, WDGIF_E_PARAM_DEVICE);
    }
    else
    {
        status = device->set_mode(WdgMode);
    }
    return status;
}

WDGIF_SEC_CODE void
WdgIf_SetTriggerCondition(uint8 DeviceIndex, uint16 Timeout)
{
    const WdgIf_DeviceType *device = wdgif_find_device(DeviceIndex);
    if ((device == NULL_PTR) || (device->set_trigger_condition == NULL_PTR))
    {
        wdgif_report_det(WDGIF_SET_TRIGGER_ID, WDGIF_E_PARAM_DEVICE);
    }
    else
    {
        device->set_trigger_condition(Timeout);
    }
}

#define WDGIF_STOP_SEC_CODE
#include "WdgIf_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "WdgIf.c -> WdgIf_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "WdgIf.c -> WdgIf_MemMap.h: incompatible AUTOSAR release"
#endif
