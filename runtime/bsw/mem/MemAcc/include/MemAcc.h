/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      MemAcc.h
 *  @module    MemAcc  (BSW / Memory)
 *  @brief     Memory Access (MemAcc) address-area abstraction and driver
 *             arbitration APIs (R24-11).
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef MEMACC_H
#define MEMACC_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "MemAcc_Version.h"
#include "MemAcc_GeneralTypes.h"
#include "MemAcc_MemApi.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMACC_AR_RELEASE_MAJOR_VERSION) || !defined(MEMACC_AR_RELEASE_MINOR_VERSION)
#error "MemAcc.h -> MemAcc_Version.h: missing AUTOSAR release"
#elif (MEMACC_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMACC_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemAcc.h -> MemAcc_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "MemAcc.h -> MemAcc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemAcc.h -> MemAcc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/* Development errors (SWS_MemAcc_10038). */
#define MEMACC_E_UNINIT                0x01u /**< Service called prior to MemAcc_Init. */
#define MEMACC_E_PARAM_POINTER         0x02u /**< Service called with a NULL pointer parameter. */
#define MEMACC_E_PARAM_ADDRESS_AREA_ID 0x03u /**< Unknown or unconfigured AddressAreaId. */
#define MEMACC_E_PARAM_ADDRESS_LENGTH  0x04u /**< Out-of-range or misaligned address/length. */
#define MEMACC_E_PARAM_HW_ID           0x05u /**< Unknown hardware instance identifier. */
#define MEMACC_E_BUSY                  0x06u /**< Address area already has a pending job. */
#define MEMACC_E_MEM_INIT_FAILED       0x07u /**< Lower driver activation or init failed. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Logical-to-physical sub-address area mapping and driver binding. */
typedef struct
{
    MemAcc_AddressType          logical_start;   /**< Start address in the area logical space. */
    MemAcc_AddressType          physical_start;  /**< Corresponding start offset in the lower driver. */
    MemAcc_LengthType           length;          /**< Byte length of the sub-address area. */
    uint32                      sector_size;     /**< Erase sector granularity in bytes. */
    uint32                      write_page_size; /**< Write page granularity in bytes. */
    uint32                      read_page_size;  /**< Minimum read granularity in bytes. */
    MemAcc_HwIdType             hw_id;           /**< Hardware instance ID reported by GetMemoryInfo. */
    uint32                      mem_instance_id; /**< Lower driver instance ID. */
    uint8                       erase_retries;   /**< Maximum erase retry attempts on failure. */
    uint8                       write_retries;   /**< Maximum write retry attempts on failure. */
    boolean                     use_fls_backend; /**< TRUE to bind the host-compatible Fls driver. */
    const MemAcc_MemDriverType *driver;          /**< Optional custom Mem driver when use_fls_backend=FALSE. */
} MemAcc_SubAddressAreaConfigType;

/** Static configuration for one MemAcc logical address area. */
typedef struct
{
    MemAcc_AddressAreaIdType                 area_id;              /**< Unique area identifier. */
    uint16                                   priority;             /**< Higher value = higher priority. */
    uint8                                    buffer_alignment;     /**< Required buffer alignment. */
    MemAcc_AddressAreaJobEndNotificationType job_end_notification; /**< Optional completion callback. */
    const MemAcc_SubAddressAreaConfigType   *sub_areas;            /**< Contiguous sub-area table. */
    uint16                                   sub_area_count;       /**< Positive sub-area count. */
} MemAcc_AddressAreaConfigType;

/** Immutable MemAcc module configuration passed to MemAcc_Init (SWS_MemAcc_10002). */
typedef struct
{
    const MemAcc_AddressAreaConfigType *areas;      /**< Array of configured address areas. */
    uint16                              area_count; /**< Positive count <= MEMACC_MAX_ADDRESS_AREAS. */
} MemAcc_ConfigType;

/* ============================================================================
 *  [05] PUBLIC DATA
 * ============================================================================ */

#define MEMACC_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemAcc_MemMap.h"
/** Active pre-compile configuration provided by MemAcc_PBcfg.c when generated. */
extern const MEMACC_SEC_CONFIG_DATA MemAcc_ConfigType MemAcc_Config;
#define MEMACC_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "MemAcc_MemMap.h"

/* ============================================================================
 *  [06] PUBLIC API
 * ============================================================================ */

#define MEMACC_START_SEC_CODE
#include "MemAcc_MemMap.h"

/** Initialize MemAcc and bind its configured address areas (SWS_MemAcc_10015).
 * @param[in] ConfigPtr Immutable configuration borrowed until MemAcc_DeInit.
 * @par Return
 * None.
 * Preconditions: Underlying Fls/Mem drivers are initialized or activated.
 * Context: Serialized startup outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Borrows ConfigPtr and its sub-tables until MemAcc_DeInit.
 */
MEMACC_SEC_CODE void MemAcc_Init(const MemAcc_ConfigType *ConfigPtr);

/** De-initialize MemAcc and release address area bindings (SWS_MemAcc_10041).
 * @par Return
 * None.
 * Preconditions: No active lower driver job in flight.
 * Context: Serialized shutdown outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Releases borrowed configuration pointer.
 */
MEMACC_SEC_CODE void MemAcc_DeInit(void);

/** Cancel an ongoing asynchronous job on the given address area (SWS_MemAcc_10018).
 * @param[in] AddressAreaId Configured address area identifier.
 * @par Return
 * None.
 * Preconditions: MemAcc initialized.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Reentrant for different address areas.
 * Ownership: No caller storage is retained.
 */
MEMACC_SEC_CODE void MemAcc_Cancel(MemAcc_AddressAreaIdType AddressAreaId);

/** Return the consolidated result of the last job on an address area (SWS_MemAcc_10019).
 * @param[in] AddressAreaId Configured address area identifier.
 * @return Most recent MemAcc_JobResultType, or MEMACC_FAILED on invalid state/ID.
 * Preconditions: MemAcc initialized.
 * Context: Any task outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
MEMACC_SEC_CODE MemAcc_JobResultType MemAcc_GetJobResult(MemAcc_AddressAreaIdType AddressAreaId);

/** Return whether an address area currently has a pending job (SWS_MemAcc_10040).
 * @param[in] AddressAreaId Configured address area identifier.
 * @return MEMACC_JOB_PENDING if busy, otherwise MEMACC_JOB_IDLE.
 * Preconditions: MemAcc initialized.
 * Context: Any task outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
MEMACC_SEC_CODE MemAcc_JobStatusType MemAcc_GetJobStatus(MemAcc_AddressAreaIdType AddressAreaId);

/** Return the number of bytes processed in the current or last job (SWS_MemAcc_10021).
 * @param[in] AddressAreaId Configured address area identifier.
 * @return Processed byte count, or 0u on error.
 * Preconditions: MemAcc initialized.
 * Context: Any task outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
MEMACC_SEC_CODE MemAcc_LengthType MemAcc_GetProcessedLength(MemAcc_AddressAreaIdType AddressAreaId);

/** Query geometry and hardware binding of the sub-area containing Address (SWS_MemAcc_10020).
 * @param[in] AddressAreaId Configured address area identifier.
 * @param[in] Address Logical address inside the address area.
 * @param[out] MemoryInfoPtr Destination structure receiving memory geometry.
 * @return E_OK on success, or E_NOT_OK on error.
 * Preconditions: MemAcc initialized and MemoryInfoPtr non-NULL.
 * Context: Any task outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns MemoryInfoPtr; no pointer is retained.
 */
MEMACC_SEC_CODE Std_ReturnType MemAcc_GetMemoryInfo(
    MemAcc_AddressAreaIdType AddressAreaId,
    MemAcc_AddressType       Address,
    MemAcc_MemoryInfoType   *MemoryInfoPtr);

/** Query full runtime job metadata for an address area (SWS_MemAcc_10022).
 * @param[in] AddressAreaId Configured address area identifier.
 * @param[out] JobInfoPtr Destination structure receiving current job info.
 * @par Return
 * None.
 * Preconditions: MemAcc initialized and JobInfoPtr non-NULL.
 * Context: Any task outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns JobInfoPtr; no pointer is retained.
 */
MEMACC_SEC_CODE void MemAcc_GetJobInfo(MemAcc_AddressAreaIdType AddressAreaId, MemAcc_JobInfoType *JobInfoPtr);

/** Trigger an asynchronous read from a logical address area (SWS_MemAcc_10023).
 * @param[in] AddressAreaId Configured address area identifier.
 * @param[in] SourceAddress Logical byte address to read from.
 * @param[out] DestinationDataPtr Caller buffer receiving Length bytes.
 * @param[in] Length Nonzero byte count aligned to read_page_size.
 * @return E_OK when queued, or E_NOT_OK on rejection.
 * Preconditions: MemAcc initialized and address area idle.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Reentrant for different address areas.
 * Ownership: DestinationDataPtr must remain valid until job completion.
 */
MEMACC_SEC_CODE Std_ReturnType MemAcc_Read(
    MemAcc_AddressAreaIdType AddressAreaId,
    MemAcc_AddressType       SourceAddress,
    MemAcc_DataType         *DestinationDataPtr,
    MemAcc_LengthType        Length);

/** Trigger an asynchronous write to a logical address area (SWS_MemAcc_10024).
 * @param[in] AddressAreaId Configured address area identifier.
 * @param[in] TargetAddress Logical byte address aligned to write_page_size.
 * @param[in] SourceDataPtr Caller source buffer containing Length bytes.
 * @param[in] Length Nonzero byte count aligned to write_page_size.
 * @return E_OK when queued, or E_NOT_OK on rejection.
 * Preconditions: MemAcc initialized and address area idle.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Reentrant for different address areas.
 * Ownership: SourceDataPtr must remain stable until job completion.
 */
MEMACC_SEC_CODE Std_ReturnType MemAcc_Write(
    MemAcc_AddressAreaIdType AddressAreaId,
    MemAcc_AddressType       TargetAddress,
    const MemAcc_DataType   *SourceDataPtr,
    MemAcc_LengthType        Length);

/** Trigger an asynchronous sector erase on a logical address area (SWS_MemAcc_10025).
 * @param[in] AddressAreaId Configured address area identifier.
 * @param[in] TargetAddress Logical byte address aligned to sector_size.
 * @param[in] Length Nonzero byte count aligned to sector_size.
 * @return E_OK when queued, or E_NOT_OK on rejection.
 * Preconditions: MemAcc initialized and address area idle.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Reentrant for different address areas.
 * Ownership: No caller storage is retained.
 */
MEMACC_SEC_CODE Std_ReturnType
MemAcc_Erase(MemAcc_AddressAreaIdType AddressAreaId, MemAcc_AddressType TargetAddress, MemAcc_LengthType Length);

/** Trigger an asynchronous comparison between memory and caller data (SWS_MemAcc_10026).
 * @param[in] AddressAreaId Configured address area identifier.
 * @param[in] SourceAddress Logical byte address to compare.
 * @param[in] DataPtr Reference bytes to compare against.
 * @param[in] Length Nonzero byte count aligned to read_page_size.
 * @return E_OK when queued, or E_NOT_OK on rejection.
 * Preconditions: MemAcc initialized and address area idle.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Reentrant for different address areas.
 * Ownership: DataPtr must remain stable until job completion.
 */
MEMACC_SEC_CODE Std_ReturnType MemAcc_Compare(
    MemAcc_AddressAreaIdType AddressAreaId,
    MemAcc_AddressType       SourceAddress,
    const MemAcc_DataType   *DataPtr,
    MemAcc_LengthType        Length);

/** Trigger an asynchronous erased-state check on a logical address range (SWS_MemAcc_10027).
 * @param[in] AddressAreaId Configured address area identifier.
 * @param[in] TargetAddress Logical byte address to check.
 * @param[in] Length Nonzero byte count within the sub-address area.
 * @return E_OK when queued, or E_NOT_OK on rejection.
 * Preconditions: MemAcc initialized and address area idle.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Reentrant for different address areas.
 * Ownership: No caller storage is retained.
 */
MEMACC_SEC_CODE Std_ReturnType
MemAcc_BlankCheck(MemAcc_AddressAreaIdType AddressAreaId, MemAcc_AddressType TargetAddress, MemAcc_LengthType Length);

/** Trigger a hardware-specific service on the bound memory driver (SWS_MemAcc_10028).
 * @param[in] AddressAreaId Configured address area identifier.
 * @param[in] HwId Hardware instance ID matching a sub-area of AddressAreaId.
 * @param[in] HwServiceId Lower driver hardware service identifier.
 * @param[in,out] DataPtr Optional payload buffer passed to the lower driver.
 * @param[in,out] LengthPtr Optional length pointer updated by the lower driver.
 * @return E_OK when queued, or E_NOT_OK on rejection.
 * Preconditions: MemAcc initialized and bound driver provides hw_specific.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Reentrant for different address areas.
 * Ownership: Buffers remain valid until job completion.
 */
MEMACC_SEC_CODE Std_ReturnType MemAcc_HwSpecificService(
    MemAcc_AddressAreaIdType  AddressAreaId,
    MemAcc_HwIdType           HwId,
    MemAcc_MemHwServiceIdType HwServiceId,
    MemAcc_DataType          *DataPtr,
    MemAcc_LengthType        *LengthPtr);

/** Request an exclusive application lock on an address range (SWS_MemAcc_10030).
 * @param[in] AddressAreaId Configured address area identifier.
 * @param[in] Address Logical start address to lock.
 * @param[in] Length Byte length of the locked range.
 * @param[in] LockNotificationFctPtr Callback notified once the lock is granted.
 * @return E_OK when queued, or E_NOT_OK on rejection.
 * Preconditions: MemAcc initialized and address area not already locked.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Reentrant for different address areas.
 * Ownership: No caller storage is retained.
 */
MEMACC_SEC_CODE Std_ReturnType MemAcc_RequestLock(
    MemAcc_AddressAreaIdType               AddressAreaId,
    MemAcc_AddressType                     Address,
    MemAcc_LengthType                      Length,
    MemAcc_ApplicationLockNotificationType LockNotificationFctPtr);

/** Release a previously granted application lock on an address range (SWS_MemAcc_10031).
 * @param[in] AddressAreaId Configured address area identifier.
 * @param[in] Address Logical start address matching the active lock.
 * @param[in] Length Byte length matching the active lock.
 * @return E_OK when released, or E_NOT_OK on rejection.
 * Preconditions: MemAcc initialized and matching lock held.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Reentrant for different address areas.
 * Ownership: No caller storage is retained.
 */
MEMACC_SEC_CODE Std_ReturnType
MemAcc_ReleaseLock(MemAcc_AddressAreaIdType AddressAreaId, MemAcc_AddressType Address, MemAcc_LengthType Length);

/** Activate a configured hardware driver instance (SWS_MemAcc_10033).
 * @param[in] HeaderAddress Driver header address (0u for statically linked drivers).
 * @param[in] HwId Configured hardware instance identifier.
 * @return E_OK when recognized and active, or E_NOT_OK on invalid HwId.
 * Preconditions: MemAcc initialized.
 * Context: Startup or mode management outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
MEMACC_SEC_CODE Std_ReturnType MemAcc_ActivateMem(MemAcc_AddressType HeaderAddress, MemAcc_HwIdType HwId);

/** Deactivate a configured hardware driver instance (SWS_MemAcc_10034).
 * @param[in] HeaderAddress Driver header address (0u for statically linked drivers).
 * @param[in] HwId Configured hardware instance identifier.
 * @return E_OK when recognized and idle, or E_NOT_OK on invalid HwId or busy driver.
 * Preconditions: MemAcc initialized and no pending job on HwId.
 * Context: Shutdown or mode management outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
MEMACC_SEC_CODE Std_ReturnType MemAcc_DeactivateMem(MemAcc_AddressType HeaderAddress, MemAcc_HwIdType HwId);

/** Advance active MemAcc address-area jobs and arbitration (SWS_MemAcc_10017).
 * @par Return
 * None.
 * Preconditions: Outside all exclusive areas. Call cyclically alongside Fee and Fls main functions.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: Retains active job buffers until lower driver operations complete.
 */
MEMACC_SEC_CODE void MemAcc_MainFunction(void);

#define MEMACC_STOP_SEC_CODE
#include "MemAcc_MemMap.h"

#endif
