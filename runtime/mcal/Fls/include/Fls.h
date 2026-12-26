/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Fls.h
 *  @module    Fls  (MCAL)
 *  @brief     Asynchronous flash driver for the controlled virtual NOR target
 *             (R24-11 compat).
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef FLS_H
#define FLS_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Fls_Version.h"
#include "MemIf_Types.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FLS_AR_RELEASE_MAJOR_VERSION) || !defined(FLS_AR_RELEASE_MINOR_VERSION)
#error "Fls.h -> Fls_Version.h: missing AUTOSAR release"
#elif (FLS_AR_RELEASE_MAJOR_VERSION != 4U) || (FLS_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fls.h -> Fls_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Fls.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fls.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMIF_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(MEMIF_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Fls.h -> MemIf_Types.h: missing AUTOSAR release"
#elif (MEMIF_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMIF_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fls.h -> MemIf_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Fls.h -> Fls_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fls.h -> Fls_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/* Development errors (SWS_Fls_00004). */
#define FLS_E_PARAM_CONFIG        0x01u /**< Invalid configuration pointer or geometry. */
#define FLS_E_PARAM_ADDRESS       0x02u /**< Misaligned or out-of-range flash address. */
#define FLS_E_PARAM_LENGTH        0x03u /**< Zero, misaligned, or overflowing length. */
#define FLS_E_PARAM_DATA          0x04u /**< NULL data buffer pointer. */
#define FLS_E_UNINIT              0x05u /**< Service invoked before Fls_Init. */
#define FLS_E_PARAM_POINTER       0x0Au /**< NULL pointer passed to version info API. */
#define FLS_E_ALREADY_INITIALIZED 0x0Bu /**< Fls_Init called while already initialized. */

/* Runtime errors (SWS_Fls_91001). */
#define FLS_E_ERASE_FAILED        0x01u /**< Flash erase failed on target media. */
#define FLS_E_WRITE_FAILED        0x02u /**< Flash program failed on target media. */
#define FLS_E_READ_FAILED         0x03u /**< Flash read failed on target media. */
#define FLS_E_COMPARE_FAILED      0x04u /**< Flash compare failed on target media. */
#define FLS_E_UNEXPECTED_FLASH_ID 0x05u /**< Backing media open/identity fault. */
#define FLS_E_BUSY                0x06u /**< Service invoked while driver is busy. */
#define FLS_E_VERIFY_ERASE_FAILED 0x07u /**< Erase verification detected non-erased bytes. */
#define FLS_E_VERIFY_WRITE_FAILED 0x08u /**< Write verification detected mismatched bytes. */
#define FLS_E_TIMEOUT             0x09u /**< Timeout supervision expired. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Byte offset from the start of the configured flash device. */
typedef uint32 Fls_AddressType;

/** Number of bytes in a flash request. */
typedef uint32 Fls_LengthType;

/** Notification called after the driver publishes the completed job. */
typedef void (*Fls_NotificationType)(void);

/** Maximum work in one main function invocation for an operating mode. */
typedef struct
{
    Fls_LengthType read;  /**< Byte limit for read, compare and blank check. */
    Fls_LengthType write; /**< Byte limit for programming, capped at the current page boundary. */
} Fls_BudgetType;

/** Target-specific storage configuration supplied by the platform. */
typedef struct Fls_Storage Fls_StorageType;

/** Fixed geometry, processing budgets and storage for the virtual device. */
typedef struct
{
    Fls_LengthType         total_size;   /**< Byte length of image; a multiple of sector_size. */
    Fls_LengthType         sector_size;  /**< Erase granularity; a multiple of page_size. */
    Fls_LengthType         page_size;    /**< Write granularity in bytes. */
    Fls_BudgetType         slow;         /**< Budgets in MEMIF_MODE_SLOW. */
    Fls_BudgetType         fast;         /**< Budgets in MEMIF_MODE_FAST. */
    MemIf_ModeType         default_mode; /**< Mode selected by Init. */
    Fls_NotificationType   job_end;      /**< Optional success notification. */
    Fls_NotificationType   job_error;    /**< Optional failure or cancellation notification. */
    const Fls_StorageType *storage;      /**< Platform storage with at least total_size bytes. */
} Fls_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"

/** Initialize the device, loading the backing image or creating erased storage.
 * @param[in] ConfigPtr Immutable configuration borrowed while initialized.
 * @par Return
 * None.
 * Preconditions: The device is uninitialized or recovering from a file I/O failure.
 * Context: Startup, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The driver borrows the configuration, image and optional path.
 */
FLS_SEC_CODE void Fls_Init(const Fls_ConfigType *ConfigPtr);

/** Queue an erase of one or more whole sectors.
 * @param[in] TargetAddress Aligned sector offset.
 * @param[in] Length Nonzero sector-multiple byte count within flash.
 * @return E_OK when queued, E_NOT_OK when rejected.
 * Preconditions: Initialized and idle.
 * Context: Memory stack owner, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller buffer is retained.
 */
FLS_SEC_CODE Std_ReturnType Fls_Erase(Fls_AddressType TargetAddress, Fls_LengthType Length);

/** Queue programming without erasing any bytes.
 * @param[in] TargetAddress Aligned page offset.
 * @param[in] SourceAddressPtr Bytes to program.
 * @param[in] Length Nonzero page-multiple byte count within flash.
 * @return E_OK when queued, E_NOT_OK when rejected.
 * Preconditions: Initialized and idle.
 * Context: Memory stack owner, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The source stays readable and stable until the job terminates.
 */
FLS_SEC_CODE Std_ReturnType
Fls_Write(Fls_AddressType TargetAddress, const uint8 *SourceAddressPtr, Fls_LengthType Length);

/** Queue a copy from flash into caller memory.
 * @param[in] SourceAddress Byte offset.
 * @param[out] TargetAddressPtr Destination for Length bytes.
 * @param[in] Length Nonzero byte count within flash.
 * @return E_OK when queued, E_NOT_OK when rejected.
 * Preconditions: Initialized and idle.
 * Context: Memory stack owner, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The destination stays writable until the job terminates.
 */
FLS_SEC_CODE Std_ReturnType Fls_Read(Fls_AddressType SourceAddress, uint8 *TargetAddressPtr, Fls_LengthType Length);

/** Queue a comparison against caller memory.
 * @param[in] SourceAddress Byte offset.
 * @param[in] TargetAddressPtr Reference bytes.
 * @param[in] Length Nonzero byte count within flash.
 * @return E_OK when queued, E_NOT_OK when rejected.
 * Preconditions: Initialized and idle.
 * Context: Memory stack owner, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The reference stays readable and stable until the job terminates.
 */
FLS_SEC_CODE Std_ReturnType
Fls_Compare(Fls_AddressType SourceAddress, const uint8 *TargetAddressPtr, Fls_LengthType Length);

/** Queue verification of the erased value over a flash interval.
 * @param[in] TargetAddress Byte offset.
 * @param[in] Length Nonzero byte count within flash.
 * @return E_OK when queued, E_NOT_OK when rejected.
 * Preconditions: Initialized and idle.
 * Context: Memory stack owner, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller buffer is retained.
 */
FLS_SEC_CODE Std_ReturnType Fls_BlankCheck(Fls_AddressType TargetAddress, Fls_LengthType Length);

/** Cancel the active job, deferring settlement if a step is in flight.
 * @par Return
 * None.
 * Preconditions: Initialized.
 * Context: Memory stack owner, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: If a step is in flight, the job stays pending and retains its buffer until the step
 * returns. Terminal cancellation releases the buffer and invokes the error callback. Committed
 * writes and erases remain visible.
 */
FLS_SEC_CODE void Fls_Cancel(void);

/** Observe the current module status.
 * @return MEMIF_UNINIT, MEMIF_IDLE or MEMIF_BUSY.
 * Preconditions: Callable before initialization.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
FLS_SEC_CODE MemIf_StatusType Fls_GetStatus(void);

/** Observe the result of the last accepted job.
 * @return The current job result, or MEMIF_JOB_FAILED with a DET report before initialization.
 * Preconditions: Initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
FLS_SEC_CODE MemIf_JobResultType Fls_GetJobResult(void);

/** Select the byte budgets used in subsequent jobs.
 * @param[in] Mode Configured slow or fast operation.
 * @par Return
 * None.
 * Preconditions: Initialized and idle.
 * Context: Memory stack owner, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FLS_SEC_CODE void Fls_SetMode(MemIf_ModeType Mode);

/** Advance an active job by one bounded step.
 * @par Return
 * None.
 * Preconditions: Call cyclically while servicing flash.
 * Context: Memory stack owner, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Completes and releases the job buffer before invoking the terminal notification.
 */
FLS_SEC_CODE void Fls_MainFunction(void);

#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"

#endif
