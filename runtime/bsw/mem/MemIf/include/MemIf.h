/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      MemIf.h
 *  @module    MemIf  (BSW / Memory)
 *  @brief     Memory Abstraction Interface (MemIf) device-indexed routing APIs
 *             (R24-11).
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef MEMIF_H
#define MEMIF_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "MemIf_Version.h"
#include "MemIf_Types.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMIF_AR_RELEASE_MAJOR_VERSION) || !defined(MEMIF_AR_RELEASE_MINOR_VERSION)
#error "MemIf.h -> MemIf_Version.h: missing AUTOSAR release"
#elif (MEMIF_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemIf.h -> MemIf_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMIF_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(MEMIF_TYPES_AR_RELEASE_MINOR_VERSION)
#error "MemIf.h -> MemIf_Types.h: missing AUTOSAR release"
#elif (MEMIF_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMIF_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemIf.h -> MemIf_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "MemIf.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemIf.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "MemIf.h -> MemIf_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemIf.h -> MemIf_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/* Development errors (SWS_MemIf_00006). */
#define MEMIF_E_PARAM_DEVICE  0x01u /**< API service called with an invalid device index. */
#define MEMIF_E_PARAM_POINTER 0x02u /**< API service called with a NULL pointer parameter. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Lower-layer memory abstraction Read entry point. */
typedef Std_ReturnType (*MemIf_ReadFnType)(uint16 BlockNumber, uint16 BlockOffset, uint8 *DataBufferPtr, uint16 Length);

/** Lower-layer memory abstraction Write entry point. */
typedef Std_ReturnType (*MemIf_WriteFnType)(uint16 BlockNumber, const uint8 *DataBufferPtr);

/** Lower-layer memory abstraction Cancel entry point. */
typedef void (*MemIf_CancelFnType)(void);

/** Lower-layer memory abstraction GetStatus entry point. */
typedef MemIf_StatusType (*MemIf_GetStatusFnType)(void);

/** Lower-layer memory abstraction GetJobResult entry point. */
typedef MemIf_JobResultType (*MemIf_GetJobResultFnType)(void);

/** Lower-layer memory abstraction InvalidateBlock entry point. */
typedef Std_ReturnType (*MemIf_InvalidateBlockFnType)(uint16 BlockNumber);

/** Lower-layer memory abstraction EraseImmediateBlock entry point. */
typedef Std_ReturnType (*MemIf_EraseImmediateBlockFnType)(uint16 BlockNumber);

/** Static routing descriptor binding one MemIf device index to an underlying abstraction module. */
typedef struct
{
    uint8                           device_index;          /**< Zero-based MemIf device index. */
    MemIf_ReadFnType                read;                  /**< Target Read dispatch. */
    MemIf_WriteFnType               write;                 /**< Target Write dispatch. */
    MemIf_CancelFnType              cancel;                /**< Target Cancel dispatch. */
    MemIf_GetStatusFnType           get_status;            /**< Target GetStatus dispatch. */
    MemIf_GetJobResultFnType        get_job_result;        /**< Target GetJobResult dispatch. */
    MemIf_InvalidateBlockFnType     invalidate_block;      /**< Target InvalidateBlock dispatch. */
    MemIf_EraseImmediateBlockFnType erase_immediate_block; /**< Target EraseImmediateBlock dispatch. */
} MemIf_DeviceConfigType;

/** Static pre-compile routing configuration for MemIf. */
typedef struct
{
    const MemIf_DeviceConfigType *devices;          /**< Array of device_count device routing entries. */
    uint8                         device_count;     /**< Configured MemIfNumberOfDevices count. */
    boolean                       dev_error_detect; /**< TRUE when MemIfDevErrorDetect is enabled. */
} MemIf_ConfigType;

/* ============================================================================
 *  [05] PUBLIC DATA
 * ============================================================================ */

#define MEMIF_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemIf_MemMap.h"
/** Active pre-compile routing table provided by MemIf_PBcfg.c or test fixture. */
extern const MEMIF_SEC_CONFIG_DATA MemIf_ConfigType MemIf_Config;
#define MEMIF_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemIf_MemMap.h"

/* ============================================================================
 *  [06] PUBLIC API
 * ============================================================================ */

#define MEMIF_START_SEC_CODE
#include "MemIf_MemMap.h"

/** Invoke the Read service of the underlying memory abstraction module (SWS_MemIf_00039).
 * @param[in] DeviceIndex Configured zero-based memory device index.
 * @param[in] BlockNumber Logical block number inside the selected device.
 * @param[in] BlockOffset Byte offset inside the logical block.
 * @param[out] DataBufferPtr Destination buffer for read bytes.
 * @param[in] Length Number of bytes to read.
 * @return E_OK when accepted by the underlying module, or E_NOT_OK on error.
 * Preconditions: Selected underlying memory abstraction module is initialized.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Caller retains DataBufferPtr until the asynchronous read settles.
 */
MEMIF_SEC_CODE Std_ReturnType
MemIf_Read(uint16 DeviceIndex, uint16 BlockNumber, uint16 BlockOffset, uint8 *DataBufferPtr, uint16 Length);

/** Invoke the Write service of the underlying memory abstraction module (SWS_MemIf_00040).
 * @param[in] DeviceIndex Configured zero-based memory device index.
 * @param[in] BlockNumber Logical block number inside the selected device.
 * @param[in] DataBufferPtr Source buffer containing the full logical block payload.
 * @return E_OK when accepted by the underlying module, or E_NOT_OK on error.
 * Preconditions: Selected underlying memory abstraction module is initialized.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Caller keeps DataBufferPtr stable until the asynchronous write settles.
 */
MEMIF_SEC_CODE Std_ReturnType MemIf_Write(uint16 DeviceIndex, uint16 BlockNumber, const uint8 *DataBufferPtr);

/** Invoke the Cancel service of the underlying memory abstraction module (SWS_MemIf_00041).
 * @param[in] DeviceIndex Configured zero-based memory device index.
 * @par Return
 * None.
 * Preconditions: Selected underlying memory abstraction module is initialized.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
MEMIF_SEC_CODE void MemIf_Cancel(uint16 DeviceIndex);

/** Invoke GetStatus of one underlying device or aggregate all devices on broadcast
 * (SWS_MemIf_00042).
 * @param[in] DeviceIndex Configured zero-based device index, or MEMIF_BROADCAST_ID.
 * @return Underlying device status, or aggregated broadcast status, or MEMIF_UNINIT on error.
 * Preconditions: Callable before or after underlying device initialization.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
MEMIF_SEC_CODE MemIf_StatusType MemIf_GetStatus(uint16 DeviceIndex);

/** Invoke the GetJobResult service of the underlying memory abstraction module (SWS_MemIf_00043).
 * @param[in] DeviceIndex Configured zero-based memory device index.
 * @return Most recent job result of the selected device, or MEMIF_JOB_FAILED on invalid device.
 * Preconditions: Selected underlying memory abstraction module is initialized.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
MEMIF_SEC_CODE MemIf_JobResultType MemIf_GetJobResult(uint16 DeviceIndex);

/** Invoke InvalidateBlock on the selected memory abstraction module (SWS_MemIf_00044).
 * @param[in] DeviceIndex Configured zero-based memory device index.
 * @param[in] BlockNumber Logical block number inside the selected device.
 * @return E_OK when accepted by the underlying module, or E_NOT_OK on error.
 * Preconditions: Selected underlying memory abstraction module is initialized.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
MEMIF_SEC_CODE Std_ReturnType MemIf_InvalidateBlock(uint16 DeviceIndex, uint16 BlockNumber);

/** Invoke EraseImmediateBlock on the selected memory abstraction module (SWS_MemIf_00046).
 * @param[in] DeviceIndex Configured zero-based memory device index.
 * @param[in] BlockNumber Logical block number configured for immediate data.
 * @return E_OK when accepted by the underlying module, or E_NOT_OK on error.
 * Preconditions: Selected underlying memory abstraction module is initialized.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
MEMIF_SEC_CODE Std_ReturnType MemIf_EraseImmediateBlock(uint16 DeviceIndex, uint16 BlockNumber);

#define MEMIF_STOP_SEC_CODE
#include "MemIf_MemMap.h"

#endif
