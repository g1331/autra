/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Fls.c
 *  @module    Fls  (MCAL)
 *  @brief     Bounded asynchronous job processing for virtual NOR flash.
 *  @details   FLS_STATE serializes job admission and reserves the backend for
 *             one Init or job step.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Fls.h"
#include "Fls_Cfg.h"
#include "Fls_HostSector.h"
#include <string.h>
#include "Det.h"
#include "SchM_Fls.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FLS_AR_RELEASE_MAJOR_VERSION) || !defined(FLS_AR_RELEASE_MINOR_VERSION)
#error "Fls.c -> Fls.h: missing AUTOSAR release"
#elif (FLS_AR_RELEASE_MAJOR_VERSION != 4U) || (FLS_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fls.c -> Fls.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Fls.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fls.c -> Det.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Fls.c -> SchM_Fls.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fls.c -> SchM_Fls.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define FLS_INIT_ID        0x00u
#define FLS_ERASE_ID       0x01u
#define FLS_WRITE_ID       0x02u
#define FLS_CANCEL_ID      0x03u
#define FLS_GET_RESULT_ID  0x05u
#define FLS_MAIN_ID        0x06u
#define FLS_READ_ID        0x07u
#define FLS_COMPARE_ID     0x08u
#define FLS_SET_MODE_ID    0x09u
#define FLS_BLANK_CHECK_ID 0x0Au

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef struct
{
    Fls_AddressType address; /**< Start offset of the accepted interval. */
    Fls_LengthType  length;  /**< Nonzero only for an accepted request. */
    const uint8    *input;   /**< Borrowed through completion for write and compare. */
    uint8          *output;  /**< Borrowed through completion for read. */
    uint8           service; /**< Request service ID selects the scheduled operation. */
} Fls_JobType;

typedef struct
{
    const Fls_StorageType *storage;   /**< Borrowed by the in-flight step. */
    Fls_JobType            job;       /**< Accepted job snapshot. */
    Fls_LengthType         processed; /**< Completed bytes before this step. */
    Fls_LengthType         count;     /**< Maximum bytes borrowed by this step. */
} Fls_StepType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define FLS_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Fls_MemMap.h"
static const Fls_ConfigType *configuration FLS_SEC_VAR_CLEARED; /**< NULL_PTR when uninitialized. */
static Fls_JobType           job FLS_SEC_VAR_CLEARED;           /**< Valid only while result is MEMIF_JOB_PENDING. */
static Fls_LengthType        processed FLS_SEC_VAR_CLEARED;     /**< Completed bytes of the active job. */
static MemIf_ModeType        mode FLS_SEC_VAR_CLEARED;          /**< Valid while configuration is installed. */
static MemIf_JobResultType   result FLS_SEC_VAR_CLEARED;        /**< Last accepted job or Init result. */
static boolean               media_fault FLS_SEC_VAR_CLEARED;   /**< File state is uncertain until a successful Init. */
static boolean               init_in_flight FLS_SEC_VAR_CLEARED; /**< One Init owns the backend until it returns. */
static boolean               step_in_flight FLS_SEC_VAR_CLEARED; /**< One MainFunction owns the job and backend. */
static boolean               cancel_pending FLS_SEC_VAR_CLEARED; /**< Cancel requested while a step owns the job. */
#define FLS_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Fls_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Fls.c -> Fls_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fls.c -> Fls_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#if (FLS_DEV_ERROR_DETECT == STD_ON)
#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
static FLS_SEC_CODE void
report_dev_error(uint8 service, uint8 error)
{
    (void)Det_ReportError(FLS_MODULE_ID, 0u, service, error);
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#else
#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
static FLS_SEC_CODE void
report_dev_error(uint8 service, uint8 error)
{
    (void)service;
    (void)error;
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#endif

#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"

static FLS_SEC_CODE boolean
valid_mode(MemIf_ModeType requested)
{
    return (requested == MEMIF_MODE_SLOW) || (requested == MEMIF_MODE_FAST);
}

static FLS_SEC_CODE boolean
valid_budget(const Fls_BudgetType *budget)
{
    return (budget->read != 0u) && (budget->write != 0u);
}

static FLS_SEC_CODE boolean
valid_config(const Fls_ConfigType *config)
{
    return (config != NULL_PTR) && (config->storage != NULL_PTR) && (config->storage->image != NULL_PTR) &&
        (config->total_size != 0u) && (config->sector_size != 0u) && (config->page_size != 0u) &&
        ((config->total_size % config->sector_size) == 0u) && ((config->sector_size % config->page_size) == 0u) &&
        valid_mode(config->default_mode) && valid_budget(&config->slow) && valid_budget(&config->fast);
}

/* Called under FLS_STATE with an installed configuration. */
static FLS_SEC_CODE uint8
request_error(const Fls_JobType *request)
{
    uint8          error     = 0u;
    Fls_LengthType alignment = 1u;
    if (request->service == FLS_ERASE_ID)
    {
        alignment = configuration->sector_size;
    }
    else if (request->service == FLS_WRITE_ID)
    {
        alignment = configuration->page_size;
    }
    else
    {
        /* Read, compare and blank check are byte addressed. */
    }
    if ((request->address >= configuration->total_size) || ((request->address % alignment) != 0u))
    {
        error = FLS_E_PARAM_ADDRESS;
    }
    else if (
        (request->length == 0u) || (request->length > (configuration->total_size - request->address)) ||
        ((request->length % alignment) != 0u))
    {
        error = FLS_E_PARAM_LENGTH;
    }
    else if (
        ((request->service == FLS_READ_ID) && (request->output == NULL_PTR)) ||
        (((request->service == FLS_WRITE_ID) || (request->service == FLS_COMPARE_ID)) && (request->input == NULL_PTR)))
    {
        error = FLS_E_PARAM_DATA;
    }
    else
    {
        /* The complete range and its buffer have been validated. */
    }
    return error;
}

static FLS_SEC_CODE Std_ReturnType
enqueue(const Fls_JobType *request)
{
    uint8          error         = 0u;
    uint8          runtime_error = 0u;
    Std_ReturnType accepted      = E_NOT_OK;
    SchM_Enter_Fls_FLS_STATE();
    if (configuration == NULL_PTR)
    {
        error = FLS_E_UNINIT;
    }
    else if (media_fault)
    {
        runtime_error = FLS_E_UNEXPECTED_FLASH_ID;
    }
    else if (result == MEMIF_JOB_PENDING)
    {
        runtime_error = FLS_E_BUSY;
    }
    else
    {
        error = request_error(request);
        if (error == 0u)
        {
            job       = *request;
            processed = 0u;
            result    = MEMIF_JOB_PENDING;
            accepted  = E_OK;
        }
    }
    SchM_Exit_Fls_FLS_STATE();
    if (error != 0u)
    {
        report_dev_error(request->service, error);
    }
    if (runtime_error != 0u)
    {
        (void)Det_ReportRuntimeError(FLS_MODULE_ID, 0u, request->service, runtime_error);
    }
    return accepted;
}

static FLS_SEC_CODE void
finish_job(MemIf_JobResultType outcome)
{
    const Fls_JobType empty = {0u, 0u, NULL_PTR, NULL_PTR, 0u};
    result                  = outcome;
    job                     = empty;
    processed               = 0u;
    cancel_pending          = FALSE;
}

static FLS_SEC_CODE Fls_LengthType
step_length(void)
{
    const Fls_BudgetType *budget = (mode == MEMIF_MODE_FAST) ? &configuration->fast : &configuration->slow;
    Fls_LengthType        limit  = budget->read;
    if (job.service == FLS_ERASE_ID)
    {
        limit = configuration->sector_size;
    }
    else if (job.service == FLS_WRITE_ID)
    {
        const Fls_LengthType page           = configuration->page_size;
        const Fls_LengthType page_remaining = page - (processed % page);
        limit                               = (budget->write < page_remaining) ? budget->write : page_remaining;
    }
    else
    {
        /* Read, compare and blank check use the same budget. */
    }
    const Fls_LengthType remaining = job.length - processed;
    return (limit < remaining) ? limit : remaining;
}

static FLS_SEC_CODE boolean
is_blank(const uint8 *data, Fls_LengthType length)
{
    boolean blank = TRUE;
    for (Fls_LengthType i = 0u; (i < length) && blank; ++i)
    {
        blank = data[i] == FLS_HOST_ERASED;
    }
    return blank;
}

static FLS_SEC_CODE MemIf_JobResultType
read_step(const Fls_StepType *step, Fls_AddressType address)
{
    const uint8        *bytes   = &step->storage->image[address];
    MemIf_JobResultType outcome = MEMIF_JOB_OK;
    if (step->job.service == FLS_READ_ID)
    {
        (void)memcpy(&step->job.output[step->processed], bytes, step->count);
    }
    else if (step->job.service == FLS_COMPARE_ID)
    {
        if (memcmp(&step->job.input[step->processed], bytes, step->count) != 0)
        {
            outcome = MEMIF_BLOCK_INCONSISTENT;
        }
    }
    else
    {
        if (!is_blank(bytes, step->count))
        {
            outcome = MEMIF_BLOCK_INCONSISTENT;
        }
    }
    return outcome;
}

static FLS_SEC_CODE boolean
begin_step(Fls_StepType *step)
{
    SchM_Enter_Fls_FLS_STATE();
    const boolean accepted = (configuration != NULL_PTR) && (result == MEMIF_JOB_PENDING) && !step_in_flight;
    if (accepted)
    {
        step->storage   = configuration->storage;
        step->job       = job;
        step->processed = processed;
        step->count     = step_length();
        step_in_flight  = TRUE;
    }
    SchM_Exit_Fls_FLS_STATE();
    return accepted;
}

static FLS_SEC_CODE void
settle_step(Fls_LengthType count, Fls_HostResultType mutation, MemIf_JobResultType step_outcome, uint8 verify_error)
{
    Fls_NotificationType notify = NULL_PTR;
    uint8                error  = verify_error;
    SchM_Enter_Fls_FLS_STATE();
    step_in_flight = FALSE;
    if (mutation == FLS_HOST_POWER_LOSS)
    {
        configuration = NULL_PTR;
        finish_job(MEMIF_JOB_FAILED);
    }
    else
    {
        MemIf_JobResultType outcome = step_outcome;
        if (error != 0u)
        {
            outcome = MEMIF_JOB_FAILED;
        }
        else if (mutation != FLS_HOST_COMMITTED)
        {
            media_fault = (mutation == FLS_HOST_MEDIA_FAILED);
            error       = (job.service == FLS_WRITE_ID) ? FLS_E_WRITE_FAILED : FLS_E_ERASE_FAILED;
            outcome     = MEMIF_JOB_FAILED;
        }
        else
        {
            processed += count;
        }
        if (cancel_pending)
        {
            outcome = MEMIF_JOB_CANCELED;
        }
        if ((outcome != MEMIF_JOB_OK) || (processed == job.length))
        {
            notify = (outcome == MEMIF_JOB_OK) ? configuration->job_end : configuration->job_error;
            finish_job(outcome);
        }
    }
    SchM_Exit_Fls_FLS_STATE();
    if (error != 0u)
    {
        (void)Det_ReportRuntimeError(FLS_MODULE_ID, 0u, FLS_MAIN_ID, error);
    }
    if (notify != NULL_PTR)
    {
        notify();
    }
}

#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"

#if (FLS_ERASE_VERIFICATION_ENABLED == STD_ON)
#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
static FLS_SEC_CODE uint8
fls_commit_with_erase_verify(
    const Fls_StepType *step,
    Fls_AddressType     address,
    const uint8        *input,
    Fls_HostResultType *out_mutation)
{
    uint8 verify_error = 0u;
    *out_mutation      = FLS_HOST_COMMITTED;
    if ((step->job.service == FLS_WRITE_ID) && !is_blank(&step->storage->image[address], step->count))
    {
        verify_error = FLS_E_VERIFY_ERASE_FAILED;
    }
    else
    {
        *out_mutation = Fls_HostSectorCommit(step->storage, address, input, step->count);
        if ((*out_mutation == FLS_HOST_COMMITTED) && (step->job.service == FLS_ERASE_ID) &&
            !is_blank(&step->storage->image[address], step->count))
        {
            verify_error = FLS_E_VERIFY_ERASE_FAILED;
        }
    }
    return verify_error;
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#else
#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
static FLS_SEC_CODE uint8
fls_commit_with_erase_verify(
    const Fls_StepType *step,
    Fls_AddressType     address,
    const uint8        *input,
    Fls_HostResultType *out_mutation)
{
    *out_mutation = Fls_HostSectorCommit(step->storage, address, input, step->count);
    return 0u;
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#endif

#if (FLS_WRITE_VERIFICATION_ENABLED == STD_ON)
#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
static FLS_SEC_CODE uint8
fls_check_write_verify(
    const Fls_StepType *step,
    Fls_AddressType     address,
    const uint8        *input,
    Fls_HostResultType  mutation,
    uint8               prior_error)
{
    uint8 verify_error = prior_error;
    if ((verify_error == 0u) && (mutation == FLS_HOST_COMMITTED) && (step->job.service == FLS_WRITE_ID) &&
        (memcmp(&step->storage->image[address], input, step->count) != 0))
    {
        verify_error = FLS_E_VERIFY_WRITE_FAILED;
    }
    return verify_error;
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#else
#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
static FLS_SEC_CODE uint8
fls_check_write_verify(
    const Fls_StepType *step,
    Fls_AddressType     address,
    const uint8        *input,
    Fls_HostResultType  mutation,
    uint8               prior_error)
{
    (void)step;
    (void)address;
    (void)input;
    (void)mutation;
    return prior_error;
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#endif

#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
static FLS_SEC_CODE uint8
mutate_step(const Fls_StepType *step, Fls_AddressType address, Fls_HostResultType *out_mutation)
{
    const uint8 *input        = (step->job.service == FLS_WRITE_ID) ? &step->job.input[step->processed] : NULL_PTR;
    const uint8  verify_error = fls_commit_with_erase_verify(step, address, input, out_mutation);
    return fls_check_write_verify(step, address, input, *out_mutation, verify_error);
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"

FLS_SEC_CODE void
Fls_Init(const Fls_ConfigType *ConfigPtr)
{
    uint8   error = 0u;
    boolean busy  = FALSE;
    SchM_Enter_Fls_FLS_STATE();
    if (init_in_flight)
    {
        busy = TRUE;
    }
    else if ((configuration != NULL_PTR) && !media_fault)
    {
        error = FLS_E_ALREADY_INITIALIZED;
    }
    else if (!valid_config(ConfigPtr))
    {
        error = FLS_E_PARAM_CONFIG;
    }
    else
    {
        init_in_flight = TRUE;
    }
    SchM_Exit_Fls_FLS_STATE();
    if (error != 0u)
    {
        report_dev_error(FLS_INIT_ID, error);
    }
    else if (busy)
    {
        (void)Det_ReportRuntimeError(FLS_MODULE_ID, 0u, FLS_INIT_ID, FLS_E_BUSY);
    }
    else
    {
        const Std_ReturnType opened = Fls_HostSectorOpen(ConfigPtr->storage, ConfigPtr->total_size);
        SchM_Enter_Fls_FLS_STATE();
        if (opened == E_OK)
        {
            configuration = ConfigPtr;
            mode          = ConfigPtr->default_mode;
            result        = MEMIF_JOB_OK;
            media_fault   = FALSE;
        }
        init_in_flight = FALSE;
        SchM_Exit_Fls_FLS_STATE();
        if (opened != E_OK)
        {
            (void)Det_ReportRuntimeError(FLS_MODULE_ID, 0u, FLS_INIT_ID, FLS_E_UNEXPECTED_FLASH_ID);
        }
    }
}

FLS_SEC_CODE Std_ReturnType
Fls_Erase(Fls_AddressType TargetAddress, Fls_LengthType Length)
{
    const Fls_JobType request = {TargetAddress, Length, NULL_PTR, NULL_PTR, FLS_ERASE_ID};
    return enqueue(&request);
}

FLS_SEC_CODE Std_ReturnType
Fls_Write(Fls_AddressType TargetAddress, const uint8 *SourceAddressPtr, Fls_LengthType Length)
{
    const Fls_JobType request = {TargetAddress, Length, SourceAddressPtr, NULL_PTR, FLS_WRITE_ID};
    return enqueue(&request);
}

FLS_SEC_CODE Std_ReturnType
Fls_Read(Fls_AddressType SourceAddress, uint8 *TargetAddressPtr, Fls_LengthType Length)
{
    const Fls_JobType request = {SourceAddress, Length, NULL_PTR, TargetAddressPtr, FLS_READ_ID};
    return enqueue(&request);
}

#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"

#if (FLS_COMPARE_API == STD_ON)
#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
FLS_SEC_CODE Std_ReturnType
Fls_Compare(Fls_AddressType SourceAddress, const uint8 *TargetAddressPtr, Fls_LengthType Length)
{
    const Fls_JobType request = {SourceAddress, Length, TargetAddressPtr, NULL_PTR, FLS_COMPARE_ID};
    return enqueue(&request);
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#endif

#if (FLS_BLANK_CHECK_API == STD_ON)
#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
FLS_SEC_CODE Std_ReturnType
Fls_BlankCheck(Fls_AddressType TargetAddress, Fls_LengthType Length)
{
    const Fls_JobType request = {TargetAddress, Length, NULL_PTR, NULL_PTR, FLS_BLANK_CHECK_ID};
    return enqueue(&request);
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#endif

#if (FLS_CANCEL_API == STD_ON)
#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
FLS_SEC_CODE void
Fls_Cancel(void)
{
    Fls_NotificationType notify = NULL_PTR;
    SchM_Enter_Fls_FLS_STATE();
    const boolean ready = configuration != NULL_PTR;
    if (ready && (result == MEMIF_JOB_PENDING))
    {
        if (step_in_flight)
        {
            cancel_pending = TRUE;
        }
        else
        {
            notify = configuration->job_error;
            finish_job(MEMIF_JOB_CANCELED);
        }
    }
    SchM_Exit_Fls_FLS_STATE();
    if (!ready)
    {
        report_dev_error(FLS_CANCEL_ID, FLS_E_UNINIT);
    }
    if (notify != NULL_PTR)
    {
        notify();
    }
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#endif

#if (FLS_GET_STATUS_API == STD_ON)
#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
FLS_SEC_CODE MemIf_StatusType
Fls_GetStatus(void)
{
    MemIf_StatusType status = MEMIF_UNINIT;
    SchM_Enter_Fls_FLS_STATE();
    if (configuration != NULL_PTR)
    {
        status = (result == MEMIF_JOB_PENDING) ? MEMIF_BUSY : MEMIF_IDLE;
    }
    SchM_Exit_Fls_FLS_STATE();
    return status;
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#endif

#if (FLS_GET_JOB_RESULT_API == STD_ON)
#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
FLS_SEC_CODE MemIf_JobResultType
Fls_GetJobResult(void)
{
    SchM_Enter_Fls_FLS_STATE();
    const boolean             ready   = configuration != NULL_PTR;
    const MemIf_JobResultType current = ready ? result : MEMIF_JOB_FAILED;
    SchM_Exit_Fls_FLS_STATE();
    if (!ready)
    {
        report_dev_error(FLS_GET_RESULT_ID, FLS_E_UNINIT);
    }
    return current;
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#endif

#if (FLS_SET_MODE_API == STD_ON)
#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"
FLS_SEC_CODE void
Fls_SetMode(MemIf_ModeType Mode)
{
    uint8   error = 0u;
    boolean busy  = FALSE;
    SchM_Enter_Fls_FLS_STATE();
    if (configuration == NULL_PTR)
    {
        error = FLS_E_UNINIT;
    }
    else if (init_in_flight || (result == MEMIF_JOB_PENDING))
    {
        busy = TRUE;
    }
    else if (!valid_mode(Mode))
    {
        error = FLS_E_PARAM_CONFIG;
    }
    else
    {
        mode = Mode;
    }
    SchM_Exit_Fls_FLS_STATE();
    if (error != 0u)
    {
        report_dev_error(FLS_SET_MODE_ID, error);
    }
    if (busy)
    {
        (void)Det_ReportRuntimeError(FLS_MODULE_ID, 0u, FLS_SET_MODE_ID, FLS_E_BUSY);
    }
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
#endif

#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"

FLS_SEC_CODE void
Fls_MainFunction(void)
{
    Fls_StepType step;
    if (begin_step(&step))
    {
        const Fls_AddressType address      = step.job.address + step.processed;
        Fls_HostResultType    mutation     = FLS_HOST_COMMITTED;
        MemIf_JobResultType   outcome      = MEMIF_JOB_OK;
        uint8                 verify_error = 0u;
        if ((step.job.service == FLS_WRITE_ID) || (step.job.service == FLS_ERASE_ID))
        {
            verify_error = mutate_step(&step, address, &mutation);
        }
        else
        {
            outcome = read_step(&step, address);
        }
        settle_step(step.count, mutation, outcome, verify_error);
    }
}
#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
