/** @file Bounded asynchronous job processing for virtual NOR flash. */
#include "Fls.h"
#include "Det.h"
#include "Fls_HostSector.h"
#include "SchM_Fls.h"
#include <string.h>

#define FLS_INIT_ID               0x00u
#define FLS_ERASE_ID              0x01u
#define FLS_WRITE_ID              0x02u
#define FLS_CANCEL_ID             0x03u
#define FLS_GET_RESULT_ID         0x05u
#define FLS_MAIN_ID               0x06u
#define FLS_READ_ID               0x07u
#define FLS_COMPARE_ID            0x08u
#define FLS_SET_MODE_ID           0x09u
#define FLS_BLANK_CHECK_ID        0x0Au
#define FLS_E_PARAM_CONFIG        0x01u
#define FLS_E_PARAM_ADDRESS       0x02u
#define FLS_E_PARAM_LENGTH        0x03u
#define FLS_E_PARAM_DATA          0x04u
#define FLS_E_UNINIT              0x05u
#define FLS_E_BUSY                0x06u
#define FLS_E_ALREADY_INITIALIZED 0x0Bu
#define FLS_E_ERASE_FAILED        0x01u
#define FLS_E_WRITE_FAILED        0x02u
#define FLS_E_UNEXPECTED_FLASH_ID 0x05u

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Fls.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fls.c -> Det.h: incompatible AUTOSAR release"
#endif
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Fls.c -> SchM_Fls.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fls.c -> SchM_Fls.h: incompatible AUTOSAR release"
#endif

typedef struct {
    Fls_AddressType address; /**< Start offset of the accepted interval. */
    Fls_LengthType length;   /**< Nonzero only for an accepted request. */
    const uint8 *input;      /**< Borrowed through completion for write and compare. */
    uint8 *output;           /**< Borrowed through completion for read. */
    uint8 service;           /**< Request service ID selects the scheduled operation. */
} Fls_JobType;

#define FLS_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Fls_MemMap.h"
static const Fls_ConfigType *configuration FLS_VAR_CLEARED; /**< NULL_PTR when uninitialized. */
static Fls_JobType job FLS_VAR_CLEARED; /**< Valid only while result is MEMIF_JOB_PENDING. */
static Fls_LengthType processed FLS_VAR_CLEARED;   /**< Completed bytes of the active job. */
static MemIf_ModeType mode FLS_VAR_CLEARED;        /**< Valid while configuration is installed. */
static MemIf_JobResultType result FLS_VAR_CLEARED; /**< Last accepted job or Init result. */
static boolean media_fault FLS_VAR_CLEARED; /**< File state is uncertain until a successful Init. */
#define FLS_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Fls_MemMap.h"

#define FLS_START_SEC_CODE
#include "Fls_MemMap.h"

static FLS_CODE boolean valid_mode(MemIf_ModeType requested)
{
    return (requested == MEMIF_MODE_SLOW) || (requested == MEMIF_MODE_FAST);
}

static FLS_CODE boolean valid_budget(const Fls_BudgetType *budget)
{
    return (budget->read != 0u) && (budget->write != 0u);
}

static FLS_CODE boolean valid_config(const Fls_ConfigType *config)
{
    return (config != NULL_PTR) && (config->storage != NULL_PTR) &&
        (config->storage->image != NULL_PTR) && (config->total_size != 0u) &&
        (config->sector_size != 0u) && (config->page_size != 0u) &&
        ((config->total_size % config->sector_size) == 0u) &&
        ((config->sector_size % config->page_size) == 0u) && valid_mode(config->default_mode) &&
        valid_budget(&config->slow) && valid_budget(&config->fast);
}

FLS_CODE void Fls_Init(const Fls_ConfigType *ConfigPtr)
{
    uint8 error = 0u;
    boolean media_failed = FALSE;
    SchM_Enter_Fls_FLS_STATE();
    if ((configuration != NULL_PTR) && !media_fault) {
        error = FLS_E_ALREADY_INITIALIZED;
    } else if (!valid_config(ConfigPtr)) {
        error = FLS_E_PARAM_CONFIG;
    } else if (Fls_HostSectorOpen(ConfigPtr->storage, ConfigPtr->total_size) != E_OK) {
        media_failed = TRUE;
    } else {
        configuration = ConfigPtr;
        mode = ConfigPtr->default_mode;
        result = MEMIF_JOB_OK;
        media_fault = FALSE;
    }
    SchM_Exit_Fls_FLS_STATE();
    if (error != 0u) {
        (void)Det_ReportError(FLS_MODULE_ID, 0u, FLS_INIT_ID, error);
    }
    if (media_failed) {
        (void)Det_ReportRuntimeError(FLS_MODULE_ID, 0u, FLS_INIT_ID, FLS_E_UNEXPECTED_FLASH_ID);
    }
}

/* Called under FLS_STATE with an installed configuration. */
static FLS_CODE uint8 request_error(const Fls_JobType *request)
{
    uint8 error = 0u;
    Fls_LengthType alignment = 1u;
    if (request->service == FLS_ERASE_ID) {
        alignment = configuration->sector_size;
    } else if (request->service == FLS_WRITE_ID) {
        alignment = configuration->page_size;
    } else {
        /* Read, compare and blank check are byte addressed. */
    }
    if ((request->address >= configuration->total_size) || ((request->address % alignment) != 0u)) {
        error = FLS_E_PARAM_ADDRESS;
    } else if (
        (request->length == 0u) ||
        (request->length > (configuration->total_size - request->address)) ||
        ((request->length % alignment) != 0u)) {
        error = FLS_E_PARAM_LENGTH;
    } else if (
        ((request->service == FLS_READ_ID) && (request->output == NULL_PTR)) ||
        (((request->service == FLS_WRITE_ID) || (request->service == FLS_COMPARE_ID)) &&
         (request->input == NULL_PTR))) {
        error = FLS_E_PARAM_DATA;
    } else {
        /* The complete range and its buffer have been validated. */
    }
    return error;
}

static FLS_CODE Std_ReturnType enqueue(const Fls_JobType *request)
{
    uint8 error = 0u;
    uint8 runtime_error = 0u;
    Std_ReturnType accepted = E_NOT_OK;
    SchM_Enter_Fls_FLS_STATE();
    if (configuration == NULL_PTR) {
        error = FLS_E_UNINIT;
    } else if (media_fault) {
        runtime_error = FLS_E_UNEXPECTED_FLASH_ID;
    } else if (result == MEMIF_JOB_PENDING) {
        runtime_error = FLS_E_BUSY;
    } else {
        error = request_error(request);
        if (error == 0u) {
            job = *request;
            processed = 0u;
            result = MEMIF_JOB_PENDING;
            accepted = E_OK;
        }
    }
    SchM_Exit_Fls_FLS_STATE();
    if (error != 0u) {
        (void)Det_ReportError(FLS_MODULE_ID, 0u, request->service, error);
    }
    if (runtime_error != 0u) {
        (void)Det_ReportRuntimeError(FLS_MODULE_ID, 0u, request->service, runtime_error);
    }
    return accepted;
}

FLS_CODE Std_ReturnType Fls_Erase(Fls_AddressType TargetAddress, Fls_LengthType Length)
{
    const Fls_JobType request = {TargetAddress, Length, NULL_PTR, NULL_PTR, FLS_ERASE_ID};
    return enqueue(&request);
}

FLS_CODE Std_ReturnType
Fls_Write(Fls_AddressType TargetAddress, const uint8 *SourceAddressPtr, Fls_LengthType Length)
{
    const Fls_JobType request = {TargetAddress, Length, SourceAddressPtr, NULL_PTR, FLS_WRITE_ID};
    return enqueue(&request);
}

FLS_CODE Std_ReturnType
Fls_Read(Fls_AddressType SourceAddress, uint8 *TargetAddressPtr, Fls_LengthType Length)
{
    const Fls_JobType request = {SourceAddress, Length, NULL_PTR, TargetAddressPtr, FLS_READ_ID};
    return enqueue(&request);
}

FLS_CODE Std_ReturnType
Fls_Compare(Fls_AddressType SourceAddress, const uint8 *TargetAddressPtr, Fls_LengthType Length)
{
    const Fls_JobType request = {SourceAddress, Length, TargetAddressPtr, NULL_PTR, FLS_COMPARE_ID};
    return enqueue(&request);
}

FLS_CODE Std_ReturnType Fls_BlankCheck(Fls_AddressType TargetAddress, Fls_LengthType Length)
{
    const Fls_JobType request = {TargetAddress, Length, NULL_PTR, NULL_PTR, FLS_BLANK_CHECK_ID};
    return enqueue(&request);
}

static FLS_CODE void finish_job(MemIf_JobResultType outcome)
{
    const Fls_JobType empty = {0u, 0u, NULL_PTR, NULL_PTR, 0u};
    result = outcome;
    job = empty;
    processed = 0u;
}

FLS_CODE void Fls_Cancel(void)
{
    Fls_NotificationType notify = NULL_PTR;
    SchM_Enter_Fls_FLS_STATE();
    const boolean ready = configuration != NULL_PTR;
    if (ready && (result == MEMIF_JOB_PENDING)) {
        notify = configuration->job_error;
        finish_job(MEMIF_JOB_CANCELED);
    }
    SchM_Exit_Fls_FLS_STATE();
    if (!ready) {
        (void)Det_ReportError(FLS_MODULE_ID, 0u, FLS_CANCEL_ID, FLS_E_UNINIT);
    }
    if (notify != NULL_PTR) {
        notify();
    }
}

FLS_CODE MemIf_StatusType Fls_GetStatus(void)
{
    MemIf_StatusType status = MEMIF_UNINIT;
    SchM_Enter_Fls_FLS_STATE();
    if (configuration != NULL_PTR) {
        status = (result == MEMIF_JOB_PENDING) ? MEMIF_BUSY : MEMIF_IDLE;
    }
    SchM_Exit_Fls_FLS_STATE();
    return status;
}

FLS_CODE MemIf_JobResultType Fls_GetJobResult(void)
{
    SchM_Enter_Fls_FLS_STATE();
    const boolean ready = configuration != NULL_PTR;
    const MemIf_JobResultType current = ready ? result : MEMIF_JOB_FAILED;
    SchM_Exit_Fls_FLS_STATE();
    if (!ready) {
        (void)Det_ReportError(FLS_MODULE_ID, 0u, FLS_GET_RESULT_ID, FLS_E_UNINIT);
    }
    return current;
}

FLS_CODE void Fls_SetMode(MemIf_ModeType Mode)
{
    uint8 error = 0u;
    boolean busy = FALSE;
    SchM_Enter_Fls_FLS_STATE();
    if (configuration == NULL_PTR) {
        error = FLS_E_UNINIT;
    } else if (result == MEMIF_JOB_PENDING) {
        busy = TRUE;
    } else if (!valid_mode(Mode)) {
        error = FLS_E_PARAM_CONFIG;
    } else {
        mode = Mode;
    }
    SchM_Exit_Fls_FLS_STATE();
    if (error != 0u) {
        (void)Det_ReportError(FLS_MODULE_ID, 0u, FLS_SET_MODE_ID, error);
    }
    if (busy) {
        (void)Det_ReportRuntimeError(FLS_MODULE_ID, 0u, FLS_SET_MODE_ID, FLS_E_BUSY);
    }
}

static FLS_CODE Fls_LengthType step_length(void)
{
    const Fls_BudgetType *budget =
        (mode == MEMIF_MODE_FAST) ? &configuration->fast : &configuration->slow;
    Fls_LengthType limit = budget->read;
    if (job.service == FLS_ERASE_ID) {
        limit = configuration->sector_size;
    } else if (job.service == FLS_WRITE_ID) {
        const Fls_LengthType page = configuration->page_size;
        const Fls_LengthType page_remaining = page - (processed % page);
        limit = (budget->write < page_remaining) ? budget->write : page_remaining;
    } else {
        /* Read, compare and blank check use the same budget. */
    }
    const Fls_LengthType remaining = job.length - processed;
    return (limit < remaining) ? limit : remaining;
}

static FLS_CODE boolean is_blank(const uint8 *data, Fls_LengthType length)
{
    boolean blank = TRUE;
    for (Fls_LengthType i = 0u; (i < length) && blank; ++i) {
        blank = data[i] == FLS_HOST_ERASED;
    }
    return blank;
}

static FLS_CODE MemIf_JobResultType read_step(Fls_AddressType address, Fls_LengthType count)
{
    const uint8 *bytes = &configuration->storage->image[address];
    MemIf_JobResultType outcome = MEMIF_JOB_OK;
    if (job.service == FLS_READ_ID) {
        (void)memcpy(&job.output[processed], bytes, count);
    } else if (job.service == FLS_COMPARE_ID) {
        if (memcmp(&job.input[processed], bytes, count) != 0) {
            outcome = MEMIF_BLOCK_INCONSISTENT;
        }
    } else {
        if (!is_blank(bytes, count)) {
            outcome = MEMIF_BLOCK_INCONSISTENT;
        }
    }
    return outcome;
}

FLS_CODE void Fls_MainFunction(void)
{
    Fls_NotificationType notify = NULL_PTR;
    uint8 error = 0u;
    SchM_Enter_Fls_FLS_STATE();
    if ((configuration != NULL_PTR) && (result == MEMIF_JOB_PENDING)) {
        const Fls_AddressType address = job.address + processed;
        const Fls_LengthType count = step_length();
        MemIf_JobResultType outcome = MEMIF_JOB_OK;
        if ((job.service == FLS_WRITE_ID) || (job.service == FLS_ERASE_ID)) {
            const uint8 *input = (job.service == FLS_WRITE_ID) ? &job.input[processed] : NULL_PTR;
            const Fls_HostResultType step =
                Fls_HostSectorCommit(configuration->storage, address, input, count);
            if (step == FLS_HOST_POWER_LOSS) {
                configuration = NULL_PTR;
                outcome = MEMIF_JOB_FAILED;
            } else if (step != FLS_HOST_COMMITTED) {
                media_fault = (step == FLS_HOST_MEDIA_FAILED);
                error = (job.service == FLS_WRITE_ID) ? FLS_E_WRITE_FAILED : FLS_E_ERASE_FAILED;
                outcome = MEMIF_JOB_FAILED;
            } else {
                /* The entire step was committed. */
            }
        } else {
            outcome = read_step(address, count);
        }
        processed += count;
        if ((outcome != MEMIF_JOB_OK) || (processed == job.length)) {
            if (configuration != NULL_PTR) {
                notify =
                    (outcome == MEMIF_JOB_OK) ? configuration->job_end : configuration->job_error;
            }
            finish_job(outcome);
        }
    }
    SchM_Exit_Fls_FLS_STATE();
    if (error != 0u) {
        (void)Det_ReportRuntimeError(FLS_MODULE_ID, 0u, FLS_MAIN_ID, error);
    }
    if (notify != NULL_PTR) {
        notify();
    }
}

#define FLS_STOP_SEC_CODE
#include "Fls_MemMap.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Fls.c -> Fls_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fls.c -> Fls_MemMap.h: incompatible AUTOSAR release"
#endif
