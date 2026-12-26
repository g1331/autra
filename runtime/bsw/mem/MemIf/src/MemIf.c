/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      MemIf.c
 *  @module    MemIf  (BSW / Memory)
 *  @brief     Memory Abstraction Interface (MemIf) static device router
 *             implementation.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "MemIf.h"
#include "Det.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMIF_AR_RELEASE_MAJOR_VERSION) || !defined(MEMIF_AR_RELEASE_MINOR_VERSION)
#error "MemIf.c -> MemIf.h: missing AUTOSAR release"
#elif (MEMIF_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemIf.c -> MemIf.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "MemIf.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemIf.c -> Det.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define MEMIF_INSTANCE_ID          0u
#define MEMIF_API_READ             0x02u
#define MEMIF_API_WRITE            0x03u
#define MEMIF_API_CANCEL           0x04u
#define MEMIF_API_GET_STATUS       0x05u
#define MEMIF_API_GET_JOB_RESULT   0x06u
#define MEMIF_API_INVALIDATE_BLOCK 0x07u
#define MEMIF_API_ERASE_IMMEDIATE  0x09u

/* ============================================================================
 *  [04] PRIVATE FUNCTIONS
 * ============================================================================ */

#define MEMIF_START_SEC_CODE
#include "MemIf_MemMap.h"

static MEMIF_SEC_CODE const MemIf_DeviceConfigType *
memif_find_device(uint16 device_index)
{
    const MemIf_DeviceConfigType *found = NULL_PTR;
    if ((MemIf_Config.devices != NULL_PTR) && (device_index < (uint16)MemIf_Config.device_count))
    {
        for (uint8 i = 0u; i < MemIf_Config.device_count; ++i)
        {
            if ((uint16)MemIf_Config.devices[i].device_index == device_index)
            {
                found = &MemIf_Config.devices[i];
                break;
            }
        }
    }
    return found;
}

static MEMIF_SEC_CODE void
memif_report_det(uint8 api_id, uint8 error_id)
{
    if (MemIf_Config.dev_error_detect == TRUE)
    {
        (void)Det_ReportError(MEMIF_MODULE_ID, MEMIF_INSTANCE_ID, api_id, error_id);
    }
}

static MEMIF_SEC_CODE MemIf_StatusType
memif_broadcast_status(void)
{
    MemIf_StatusType aggregated = MEMIF_IDLE;
    if ((MemIf_Config.devices == NULL_PTR) || (MemIf_Config.device_count == 0u))
    {
        aggregated = MEMIF_UNINIT;
    }
    else
    {
        for (uint8 i = 0u; i < MemIf_Config.device_count; ++i)
        {
            const MemIf_GetStatusFnType fn      = MemIf_Config.devices[i].get_status;
            const MemIf_StatusType      current = (fn != NULL_PTR) ? fn() : MEMIF_UNINIT;
            if (current == MEMIF_UNINIT)
            {
                aggregated = MEMIF_UNINIT;
                break;
            }
            else if (current == MEMIF_BUSY)
            {
                aggregated = MEMIF_BUSY;
            }
            else if ((current == MEMIF_BUSY_INTERNAL) && (aggregated != MEMIF_BUSY))
            {
                aggregated = MEMIF_BUSY_INTERNAL;
            }
            else
            {
                /* Keep existing higher-precedence state. */
            }
        }
    }
    return aggregated;
}

#define MEMIF_STOP_SEC_CODE
#include "MemIf_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "MemIf.c -> MemIf_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemIf.c -> MemIf_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define MEMIF_START_SEC_CODE
#include "MemIf_MemMap.h"

MEMIF_SEC_CODE Std_ReturnType
MemIf_Read(uint16 DeviceIndex, uint16 BlockNumber, uint16 BlockOffset, uint8 *DataBufferPtr, uint16 Length)
{
    Std_ReturnType                status = E_NOT_OK;
    const MemIf_DeviceConfigType *device = memif_find_device(DeviceIndex);
    if ((device == NULL_PTR) || (device->read == NULL_PTR))
    {
        memif_report_det(MEMIF_API_READ, MEMIF_E_PARAM_DEVICE);
    }
    else
    {
        status = device->read(BlockNumber, BlockOffset, DataBufferPtr, Length);
    }
    return status;
}

MEMIF_SEC_CODE Std_ReturnType
MemIf_Write(uint16 DeviceIndex, uint16 BlockNumber, const uint8 *DataBufferPtr)
{
    Std_ReturnType                status = E_NOT_OK;
    const MemIf_DeviceConfigType *device = memif_find_device(DeviceIndex);
    if ((device == NULL_PTR) || (device->write == NULL_PTR))
    {
        memif_report_det(MEMIF_API_WRITE, MEMIF_E_PARAM_DEVICE);
    }
    else
    {
        status = device->write(BlockNumber, DataBufferPtr);
    }
    return status;
}

MEMIF_SEC_CODE void
MemIf_Cancel(uint16 DeviceIndex)
{
    const MemIf_DeviceConfigType *device = memif_find_device(DeviceIndex);
    if ((device == NULL_PTR) || (device->cancel == NULL_PTR))
    {
        memif_report_det(MEMIF_API_CANCEL, MEMIF_E_PARAM_DEVICE);
    }
    else
    {
        device->cancel();
    }
}

MEMIF_SEC_CODE MemIf_StatusType
MemIf_GetStatus(uint16 DeviceIndex)
{
    MemIf_StatusType status = MEMIF_UNINIT;
    if (DeviceIndex == MEMIF_BROADCAST_ID)
    {
        status = memif_broadcast_status();
    }
    else
    {
        const MemIf_DeviceConfigType *device = memif_find_device(DeviceIndex);
        if ((device == NULL_PTR) || (device->get_status == NULL_PTR))
        {
            memif_report_det(MEMIF_API_GET_STATUS, MEMIF_E_PARAM_DEVICE);
        }
        else
        {
            status = device->get_status();
        }
    }
    return status;
}

MEMIF_SEC_CODE MemIf_JobResultType
MemIf_GetJobResult(uint16 DeviceIndex)
{
    MemIf_JobResultType           result = MEMIF_JOB_FAILED;
    const MemIf_DeviceConfigType *device = memif_find_device(DeviceIndex);
    if ((device == NULL_PTR) || (device->get_job_result == NULL_PTR))
    {
        memif_report_det(MEMIF_API_GET_JOB_RESULT, MEMIF_E_PARAM_DEVICE);
    }
    else
    {
        result = device->get_job_result();
    }
    return result;
}

MEMIF_SEC_CODE Std_ReturnType
MemIf_InvalidateBlock(uint16 DeviceIndex, uint16 BlockNumber)
{
    Std_ReturnType                status = E_NOT_OK;
    const MemIf_DeviceConfigType *device = memif_find_device(DeviceIndex);
    if ((device == NULL_PTR) || (device->invalidate_block == NULL_PTR))
    {
        memif_report_det(MEMIF_API_INVALIDATE_BLOCK, MEMIF_E_PARAM_DEVICE);
    }
    else
    {
        status = device->invalidate_block(BlockNumber);
    }
    return status;
}

MEMIF_SEC_CODE Std_ReturnType
MemIf_EraseImmediateBlock(uint16 DeviceIndex, uint16 BlockNumber)
{
    Std_ReturnType                status = E_NOT_OK;
    const MemIf_DeviceConfigType *device = memif_find_device(DeviceIndex);
    if ((device == NULL_PTR) || (device->erase_immediate_block == NULL_PTR))
    {
        memif_report_det(MEMIF_API_ERASE_IMMEDIATE, MEMIF_E_PARAM_DEVICE);
    }
    else
    {
        status = device->erase_immediate_block(BlockNumber);
    }
    return status;
}

#define MEMIF_STOP_SEC_CODE
#include "MemIf_MemMap.h"
