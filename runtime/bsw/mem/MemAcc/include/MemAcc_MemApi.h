/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      MemAcc_MemApi.h
 *  @module    MemAcc  (BSW / Memory)
 *  @brief     Standard R24-11 MemAcc lower-layer memory driver interface
 *             types.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef MEMACC_MEMAPI_H
#define MEMACC_MEMAPI_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "MemAcc_GeneralTypes.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMACC_AR_RELEASE_MAJOR_VERSION) || !defined(MEMACC_AR_RELEASE_MINOR_VERSION)
#error "MemAcc_MemApi.h -> MemAcc_GeneralTypes.h: missing AUTOSAR release"
#elif (MEMACC_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMACC_AR_RELEASE_MINOR_VERSION != 10U)
#error "MemAcc_MemApi.h -> MemAcc_GeneralTypes.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Physical memory device address type (SWS_MemAcc_91013). */
typedef MemAcc_AddressType MemAcc_MemAddressType;

/** Physical memory device length type (SWS_MemAcc_91014). */
typedef MemAcc_LengthType MemAcc_MemLengthType;

/** General lower driver byte type (SWS_MemAcc_91020). */
typedef uint8 MemAcc_MemDataType;

/** Lower memory driver instance identifier (SWS_MemAcc_91011). */
typedef uint32 MemAcc_MemInstanceIdType;

/** Hardware-specific service identifier passed to lower drivers (SWS_MemAcc_10008). */
typedef uint32 MemAcc_MemHwServiceIdType;

/** Result code reported by an underlying Mem driver (SWS_MemAcc_91016). */
typedef enum
{
    MEM_JOB_OK          = 0x00u, /**< Underlying driver finished successfully. */
    MEM_JOB_PENDING     = 0x01u, /**< Underlying driver job is still in progress. */
    MEM_JOB_FAILED      = 0x02u, /**< Underlying driver job failed. */
    MEM_INCONSISTENT    = 0x03u, /**< Underlying driver detected inconsistent/non-blank data. */
    MEM_ECC_UNCORRECTED = 0x04u, /**< Underlying driver detected uncorrectable ECC error. */
    MEM_ECC_CORRECTED   = 0x05u  /**< Underlying driver corrected ECC error. */
} MemAcc_MemJobResultType;

/** Lower driver Read function pointer (SWS_MemAcc_91003). */
typedef Std_ReturnType (*MemAcc_MemReadFuncType)(
    MemAcc_MemInstanceIdType InstanceId,
    MemAcc_MemAddressType    SourceAddress,
    MemAcc_MemDataType      *DestinationDataPtr,
    MemAcc_MemLengthType     Length);

/** Lower driver Write function pointer (SWS_MemAcc_91004). */
typedef Std_ReturnType (*MemAcc_MemWriteFuncType)(
    MemAcc_MemInstanceIdType  InstanceId,
    MemAcc_MemAddressType     TargetAddress,
    const MemAcc_MemDataType *SourceDataPtr,
    MemAcc_MemLengthType      Length);

/** Lower driver Erase function pointer (SWS_MemAcc_91005). */
typedef Std_ReturnType (*MemAcc_MemEraseFuncType)(
    MemAcc_MemInstanceIdType InstanceId,
    MemAcc_MemAddressType    TargetAddress,
    MemAcc_MemLengthType     Length);

/** Lower driver BlankCheck function pointer (SWS_MemAcc_91007). */
typedef Std_ReturnType (*MemAcc_MemBlankCheckFuncType)(
    MemAcc_MemInstanceIdType InstanceId,
    MemAcc_MemAddressType    TargetAddress,
    MemAcc_MemLengthType     Length);

/** Lower driver GetJobResult function pointer (SWS_MemAcc_91002). */
typedef MemAcc_MemJobResultType (*MemAcc_MemGetJobResultFuncType)(
    MemAcc_MemInstanceIdType InstanceId);

/** Lower driver PropagateError / cancel notification function pointer (SWS_MemAcc_91006). */
typedef void (*MemAcc_MemPropagateErrorFuncType)(MemAcc_MemInstanceIdType InstanceId);

/** Lower driver HwSpecificService function pointer (SWS_MemAcc_91010). */
typedef Std_ReturnType (*MemAcc_MemHwSpecificServiceFuncType)(
    MemAcc_MemInstanceIdType  InstanceId,
    MemAcc_MemHwServiceIdType HwServiceId,
    MemAcc_MemDataType       *DataPtr,
    MemAcc_MemLengthType     *LengthPtr);

/** Lower driver MainFunction pointer (SWS_MemAcc_91001). */
typedef void (*MemAcc_MemMainFuncType)(void);

/** Function table binding a custom lower Mem driver to MemAcc. */
typedef struct
{
    MemAcc_MemReadFuncType              read;            /**< Lower Read entry point. */
    MemAcc_MemWriteFuncType             write;           /**< Lower Write entry point. */
    MemAcc_MemEraseFuncType             erase;           /**< Lower Erase entry point. */
    MemAcc_MemBlankCheckFuncType        blank_check;     /**< Lower BlankCheck entry point. */
    MemAcc_MemGetJobResultFuncType      get_job_result;  /**< Lower job status/result query. */
    MemAcc_MemPropagateErrorFuncType    propagate_error; /**< Lower error/cancel hook. */
    MemAcc_MemHwSpecificServiceFuncType hw_specific;     /**< Optional hardware-specific service. */
    MemAcc_MemMainFuncType              main_function;   /**< Optional lower main function. */
} MemAcc_MemDriverType;

#endif
