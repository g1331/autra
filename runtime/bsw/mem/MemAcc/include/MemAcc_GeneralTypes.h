/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      MemAcc_GeneralTypes.h
 *  @module    MemAcc  (BSW / Memory)
 *  @brief     Standard R24-11 Memory Access (MemAcc) public general data
 *             types.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef MEMACC_GENERALTYPES_H
#define MEMACC_GENERALTYPES_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "MemAcc_Version.h"
#include "Std_Types.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMACC_AR_RELEASE_MAJOR_VERSION) || !defined(MEMACC_AR_RELEASE_MINOR_VERSION)
#error "MemAcc_GeneralTypes.h -> MemAcc_Version.h: missing AUTOSAR release"
#elif (MEMACC_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMACC_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemAcc_GeneralTypes.h -> MemAcc_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "MemAcc_GeneralTypes.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemAcc_GeneralTypes.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Unique numeric address area identifier (SWS_MemAcc_10000). */
typedef uint16 MemAcc_AddressAreaIdType;

/** Logical memory address in the 32-bit controlled profile (SWS_MemAcc_10001). */
typedef uint32 MemAcc_AddressType;

/** Job transfer length in bytes (SWS_MemAcc_10007). */
typedef uint32 MemAcc_LengthType;

/** General byte data type for MemAcc buffers (SWS_MemAcc_10004). */
typedef uint8 MemAcc_DataType;

/** Unique numeric identifier of a configured memory hardware instance (SWS_MemAcc_10010). */
typedef uint32 MemAcc_HwIdType;

/** Consolidated result of the last asynchronous MemAcc job (SWS_MemAcc_10039). */
typedef enum
{
    MEMACC_OK              = 0x00u, /**< Last job finished successfully. */
    MEMACC_FAILED          = 0x01u, /**< Last job failed with a general error. */
    MEMACC_INCONSISTENT    = 0x02u, /**< Compare mismatch or non-blank check result. */
    MEMACC_CANCELED        = 0x03u, /**< Last job was canceled. */
    MEMACC_ECC_UNCORRECTED = 0x04u, /**< Uncorrectable ECC error during read. */
    MEMACC_ECC_CORRECTED   = 0x05u  /**< Correctable ECC error repaired during read. */
} MemAcc_JobResultType;

/** Current asynchronous job execution status for an address area (SWS_MemAcc_10009). */
typedef enum
{
    MEMACC_JOB_IDLE    = 0x00u, /**< No job currently pending on the address area. */
    MEMACC_JOB_PENDING = 0x01u  /**< A job is queued or actively running on the address area. */
} MemAcc_JobStatusType;

/** Classification of the active MemAcc job (SWS_MemAcc_10011). */
typedef enum
{
    MEMACC_NO_JOB            = 0x00u, /**< No job pending. */
    MEMACC_WRITE_JOB         = 0x01u, /**< Write operation pending. */
    MEMACC_READ_JOB          = 0x02u, /**< Read operation pending. */
    MEMACC_COMPARE_JOB       = 0x03u, /**< Compare operation pending. */
    MEMACC_ERASE_JOB         = 0x04u, /**< Erase operation pending. */
    MEMACC_MEMHWSPECIFIC_JOB = 0x05u, /**< Hardware-specific driver service pending. */
    MEMACC_BLANKCHECK_JOB    = 0x06u, /**< Blank check operation pending. */
    MEMACC_REQUESTLOCK_JOB   = 0x07u  /**< Exclusive address area lock request pending. */
} MemAcc_JobType;

/** Physical and logical geometry of a configured sub-address area (SWS_MemAcc_10012). */
typedef struct
{
    MemAcc_AddressType LogicalStartAddress;  /**< Logical start address of the sub-area. */
    MemAcc_AddressType PhysicalStartAddress; /**< Physical start address on the memory device. */
    MemAcc_LengthType  MaxOffset;            /**< Byte size of the sub-address area. */
    uint32             EraseSectorSize;      /**< Normal erase sector size in bytes. */
    uint32             EraseSectorBurstSize; /**< Erase burst size in bytes. */
    uint32             ReadPageSize;         /**< Minimum read granularity in bytes. */
    uint32             WritePageSize;        /**< Normal write page granularity in bytes. */
    uint32             WritePageBurstSize;   /**< Write burst size in bytes. */
    MemAcc_HwIdType    HwId;                 /**< Hardware driver instance identifier. */
} MemAcc_MemoryInfoType;

/** Detailed runtime snapshot of the current or latest job on an address area (SWS_MemAcc_10013). */
typedef struct
{
    MemAcc_AddressType   LogicalAddress; /**< Logical start address of the job. */
    MemAcc_LengthType    Length;         /**< Requested total length in bytes. */
    MemAcc_HwIdType      HwId;           /**< Bound hardware instance ID. */
    uint32               MemInstanceId;  /**< Lower memory driver instance ID. */
    uint32               MemAddress;     /**< Translated physical address of the job. */
    uint32               MemLength;      /**< Physical transfer length in bytes. */
    MemAcc_JobType       CurrentJob;     /**< Active or last job kind. */
    MemAcc_JobResultType MemResult;      /**< Last consolidated job result. */
} MemAcc_JobInfoType;

/** Notification invoked when an address area lock request is granted (SWS_MemAcc_91021). */
typedef void (*MemAcc_ApplicationLockNotificationType)(void);

/** Notification invoked when an asynchronous job on an address area completes. */
typedef void (*MemAcc_AddressAreaJobEndNotificationType)(
    MemAcc_AddressAreaIdType AddressAreaId,
    MemAcc_JobResultType     JobResult);

#endif
