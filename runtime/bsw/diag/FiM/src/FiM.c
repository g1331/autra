/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      FiM.c
 *  @module    FiM  (BSW / Diagnostic)
 *  @brief     Monitor-based function inhibition.
 *  @details   FIM_STATE protects all mutable state.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "FiM.h"
#include "FiM_Dem.h"
#include "Dem.h"
#include "Det.h"
#include "SchM_FiM.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FIM_AR_RELEASE_MAJOR_VERSION) || !defined(FIM_AR_RELEASE_MINOR_VERSION)
#error "FiM.c -> FiM.h: missing AUTOSAR release"
#elif (FIM_AR_RELEASE_MAJOR_VERSION != 4U) || (FIM_AR_RELEASE_MINOR_VERSION != 10U)
#error "FiM.c -> FiM.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FIM_AR_RELEASE_MAJOR_VERSION) || !defined(FIM_AR_RELEASE_MINOR_VERSION)
#error "FiM.c -> FiM_Dem.h: missing AUTOSAR release"
#elif (FIM_AR_RELEASE_MAJOR_VERSION != 4U) || (FIM_AR_RELEASE_MINOR_VERSION != 10U)
#error "FiM.c -> FiM_Dem.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DEM_AR_RELEASE_MAJOR_VERSION) || !defined(DEM_AR_RELEASE_MINOR_VERSION)
#error "FiM.c -> Dem.h: missing AUTOSAR release"
#elif (DEM_AR_RELEASE_MAJOR_VERSION != 4U) || (DEM_AR_RELEASE_MINOR_VERSION != 10U)
#error "FiM.c -> Dem.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "FiM.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "FiM.c -> Det.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "FiM.c -> SchM_FiM.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "FiM.c -> SchM_FiM.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define FIM_INSTANCE_ID                       0u
#define FIM_SID_INIT                          0x00u
#define FIM_SID_GET_FUNCTION_PERMISSION       0x01u
#define FIM_SID_DEM_TRIGGER_ON_MONITOR_STATUS 0x02u
#define FIM_SID_DEM_INIT                      0x03u
#define FIM_SID_GET_VERSION_INFO              0x04u
#define FIM_SID_SET_FUNCTION_AVAILABLE        0x07u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef enum
{
    FIM_OFF,
    FIM_PREPARED,
    FIM_READY
} FiM_PhaseType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define FIM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "FiM_MemMap.h"
static FIM_SEC_VAR_CLEARED FiM_PhaseType fim_phase;                     /**< Ready only after all initial reads. */
static FIM_SEC_VAR_CLEARED boolean       fim_inhibited[FIM_LINK_COUNT]; /**< One contribution per relation. */
static FIM_SEC_VAR_CLEARED uint32        fim_counts[FIM_FID_COUNT];     /**< Active contributions by FID index. */
static FIM_SEC_VAR_CLEARED uint32        fim_revision[FIM_EVENT_COUNT]; /**< Discard superseded monitor reads. */
static FIM_SEC_VAR_CLEARED boolean       fim_available[FIM_FID_COUNT];  /**< Independent availability gate. */
#define FIM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "FiM_MemMap.h"

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#if (FIM_DEV_ERROR_DETECT == STD_ON)
#define FIM_START_SEC_CODE
#include "FiM_MemMap.h"
static FIM_SEC_CODE void
FiM_Report(uint8 api, uint8 error)
{
    if (error != 0u)
    {
        /* Det reporting cannot alter the service result. */
        (void)Det_ReportError(FIM_MODULE_ID, FIM_INSTANCE_ID, api, error);
    }
}

#define FIM_STOP_SEC_CODE
#include "FiM_MemMap.h"
#else
#define FIM_START_SEC_CODE
#include "FiM_MemMap.h"
static FIM_SEC_CODE void
FiM_Report(uint8 api, uint8 error)
{
    (void)api;
    (void)error;
}
#define FIM_STOP_SEC_CODE
#include "FiM_MemMap.h"
#endif

#define FIM_START_SEC_CODE
#include "FiM_MemMap.h"
static FIM_SEC_CODE boolean
FiM_Matches(FiM_MaskType mask, Dem_MonitorStatusType status)
{
    const boolean failed = (status & DEM_MONITOR_STATUS_TF) != 0u;
    const boolean tested = (status & DEM_MONITOR_STATUS_TNCTOC) == 0u;
    boolean       match;
    switch (mask)
    {
        case FIM_LAST_FAILED:
            match = failed;
            break;
        case FIM_NOT_TESTED:
            match = !tested;
            break;
        case FIM_TESTED:
            match = tested;
            break;
        case FIM_TESTED_AND_FAILED:
            match = tested && failed;
            break;
        default:
            match = FALSE;
            break;
    }
    return match;
}

/* Called with FIM_STATE held. Release it across the Dem read. */
static FIM_SEC_CODE void
FiM_Update(uint32 event)
{
    ++fim_revision[event];
    const uint32 revision = fim_revision[event];
    SchM_Exit_FiM_FIM_STATE();
    Dem_MonitorStatusType status = 0u;
    const Std_ReturnType  result = Dem_GetMonitorStatus(FiM_Events[event], &status);
    SchM_Enter_FiM_FIM_STATE();
    if (revision == fim_revision[event])
    {
        for (uint32 i = 0u; i < FIM_LINK_COUNT; ++i)
        {
            const FiM_LinkType *const link = &FiM_Links[i];
            if (link->event == event)
            {
                const boolean match  = FiM_Matches(link->mask, status);
                const boolean active = (result == E_OK) && match;
                if (active != fim_inhibited[i])
                {
                    fim_inhibited[i] = active;
                    if (active)
                    {
                        ++fim_counts[link->function];
                    }
                    else
                    {
                        --fim_counts[link->function];
                    }
                }
            }
        }
    }
}

static FIM_SEC_CODE uint8
FiM_Find(FiM_FunctionIdType id, uint32 *index)
{
    uint8 error = FIM_E_UNINIT;
    if (fim_phase == FIM_READY)
    {
        error = FIM_E_FID_OUT_OF_RANGE;
        for (uint32 i = 0u; i < FIM_FID_COUNT; ++i)
        {
            if (FiM_Functions[i] == id)
            {
                *index = i;
                error  = 0u;
                break;
            }
        }
    }
    return error;
}

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

FIM_SEC_CODE void
FiM_Init(const FiM_ConfigType *FiMConfigPtr)
{
    SchM_Enter_FiM_FIM_STATE();
    fim_phase = FIM_OFF;
    /* Invalidate any in-flight reads from a previous activation. */
    for (uint32 i = 0u; i < FIM_EVENT_COUNT; ++i)
    {
        ++fim_revision[i];
    }
    if (FiMConfigPtr == NULL_PTR)
    {
        for (uint32 i = 0u; i < FIM_FID_COUNT; ++i)
        {
            fim_counts[i]    = 0u;
            fim_available[i] = TRUE;
        }
        for (uint32 i = 0u; i < FIM_LINK_COUNT; ++i)
        {
            fim_inhibited[i] = FALSE;
        }
        fim_phase = FIM_PREPARED;
    }
    SchM_Exit_FiM_FIM_STATE();
    if (FiMConfigPtr != NULL_PTR)
    {
        FiM_Report(FIM_SID_INIT, FIM_E_INIT_FAILED);
    }
}

FIM_SEC_CODE void
FiM_DemInit(void)
{
    SchM_Enter_FiM_FIM_STATE();
    const boolean initialized = fim_phase != FIM_OFF;
    if (initialized)
    {
        fim_phase = FIM_PREPARED;
        /* Invalidate any in-flight reads and clear stale inhibition counts before recomputing. */
        for (uint32 i = 0u; i < FIM_EVENT_COUNT; ++i)
        {
            ++fim_revision[i];
        }
        for (uint32 i = 0u; i < FIM_FID_COUNT; ++i)
        {
            fim_counts[i] = 0u;
        }
        for (uint32 i = 0u; i < FIM_LINK_COUNT; ++i)
        {
            fim_inhibited[i] = FALSE;
        }
        for (uint32 i = 0u; i < FIM_EVENT_COUNT; ++i)
        {
            FiM_Update(i);
        }
        fim_phase = FIM_READY;
    }
    SchM_Exit_FiM_FIM_STATE();
    if (!initialized)
    {
        FiM_Report(FIM_SID_DEM_INIT, FIM_E_UNINIT);
    }
}

FIM_SEC_CODE Std_ReturnType
FiM_GetFunctionPermission(FiM_FunctionIdType FID, boolean *Permission)
{
    uint32 index = 0u;
    SchM_Enter_FiM_FIM_STATE();
    uint8 error = FiM_Find(FID, &index);
    if ((error == 0u) && (Permission == NULL_PTR))
    {
        error = FIM_E_PARAM_POINTER;
    }
    const boolean permitted = (error == 0u) && (fim_counts[index] == 0u) && fim_available[index];
    SchM_Exit_FiM_FIM_STATE();
    if (Permission != NULL_PTR)
    {
        *Permission = permitted;
    }
    FiM_Report(FIM_SID_GET_FUNCTION_PERMISSION, error);
    return (error == 0u) ? E_OK : E_NOT_OK;
}

#define FIM_STOP_SEC_CODE
#include "FiM_MemMap.h"
#if (FIM_AVAILABILITY_SUPPORT == STD_ON)
#define FIM_START_SEC_CODE
#include "FiM_MemMap.h"
FIM_SEC_CODE Std_ReturnType
FiM_SetFunctionAvailable(FiM_FunctionIdType FID, boolean Availability)
{
    uint32 index = 0u;
    SchM_Enter_FiM_FIM_STATE();
    const uint8 error = FiM_Find(FID, &index);
    if (error == 0u)
    {
        fim_available[index] = Availability;
    }
    SchM_Exit_FiM_FIM_STATE();
    FiM_Report(FIM_SID_SET_FUNCTION_AVAILABLE, error);
    return (error == 0u) ? E_OK : E_NOT_OK;
}
#define FIM_STOP_SEC_CODE
#include "FiM_MemMap.h"
#endif
#define FIM_START_SEC_CODE
#include "FiM_MemMap.h"

FIM_SEC_CODE void
FiM_DemTriggerOnMonitorStatus(Dem_EventIdType EventId)
{
    uint8 error = FIM_E_UNINIT;
    SchM_Enter_FiM_FIM_STATE();
    if (fim_phase == FIM_READY)
    {
        error = FIM_E_EVENTID_OUT_OF_RANGE;
        for (uint32 i = 0u; i < FIM_EVENT_COUNT; ++i)
        {
            if (FiM_Events[i] == EventId)
            {
                error = 0u;
                if (FiM_Triggered)
                {
                    FiM_Update(i);
                }
                break;
            }
        }
    }
    SchM_Exit_FiM_FIM_STATE();
    FiM_Report(FIM_SID_DEM_TRIGGER_ON_MONITOR_STATUS, error);
}

FIM_SEC_CODE void
FiM_MainFunction(void)
{
    SchM_Enter_FiM_FIM_STATE();
    const boolean ready = fim_phase == FIM_READY;
    if (ready && !FiM_Triggered)
    {
        for (uint32 i = 0u; i < FIM_EVENT_COUNT; ++i)
        {
            FiM_Update(i);
        }
    }
    SchM_Exit_FiM_FIM_STATE();
}

#define FIM_STOP_SEC_CODE
#include "FiM_MemMap.h"
#if (FIM_VERSION_INFO_API == STD_ON)
#define FIM_START_SEC_CODE
#include "FiM_MemMap.h"
FIM_SEC_CODE void
FiM_GetVersionInfo(Std_VersionInfoType *versioninfo)
{
    if (versioninfo == NULL_PTR)
    {
        FiM_Report(FIM_SID_GET_VERSION_INFO, FIM_E_PARAM_POINTER);
    }
    else
    {
        versioninfo->vendorID         = 0u;
        versioninfo->moduleID         = FIM_MODULE_ID;
        versioninfo->sw_major_version = FIM_SW_MAJOR_VERSION;
        versioninfo->sw_minor_version = FIM_SW_MINOR_VERSION;
        versioninfo->sw_patch_version = FIM_SW_PATCH_VERSION;
    }
}
#define FIM_STOP_SEC_CODE
#include "FiM_MemMap.h"
#endif
