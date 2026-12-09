/** @file Fee owns admission and completion for a single asynchronous slot operation. */
#include "Fee.h"
#include "Det.h"
#include "Fee_HostStorage.h"
#include "SchM_Fee.h"

#define FEE_API_INIT             0x00u
#define FEE_API_READ             0x02u
#define FEE_API_WRITE            0x03u
#define FEE_API_GET_JOB_RESULT   0x06u
#define FEE_API_INVALIDATE_BLOCK 0x07u

#define FEE_E_UNINIT            0x01u
#define FEE_E_INVALID_BLOCK_NO  0x02u
#define FEE_E_INVALID_BLOCK_OFS 0x03u
#define FEE_E_PARAM_POINTER     0x04u
#define FEE_E_INVALID_BLOCK_LEN 0x05u
#define FEE_E_BUSY              0x06u

typedef enum {
    FEE_IDLE,
    FEE_READ,
    FEE_WRITE,
    FEE_INVALIDATE,
    FEE_EXECUTING /**< MainFunction owns a local copy; admission stays closed. */
} Fee_OperationType;
typedef struct {
    const Fee_BlockType *block; /**< Set only once the request is admitted. */
    uint8 *destination;         /**< Read buffer, valid through completion of FEE_READ. */
    const uint8 *source;        /**< Write buffer for FEE_WRITE; NULL for invalidation. */
    uint16 offset;              /**< Byte offset used only for FEE_READ. */
    uint16 length;              /**< Byte count used only for FEE_READ. */
    Fee_OperationType operation;
} Fee_JobType;

#define FEE_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Fee_MemMap.h"
static FEE_VAR_CLEARED const Fee_ConfigType
    *fee_config; /**< Selected immutable slot table, NULL before initialization. */
static FEE_VAR_CLEARED Fee_JobType
    fee_job; /**< Single job queued or executing, protected by FEE_STATE. */
static FEE_VAR_CLEARED MemIf_JobResultType fee_result; /**< Result of the last accepted job. */
#define FEE_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Fee_MemMap.h"

#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"
FEE_CODE void Fee_Init(const Fee_ConfigType *ConfigPtr)
{
    if ((ConfigPtr == NULL_PTR) || ((ConfigPtr->count != 0u) && (ConfigPtr->blocks == NULL_PTR))) {
        (void)Det_ReportError(FEE_MODULE_ID, 0u, FEE_API_INIT, FEE_E_PARAM_POINTER);
    } else {
        SchM_Enter_Fee_FEE_STATE();
        fee_config = ConfigPtr;
        fee_result = MEMIF_JOB_OK;
        SchM_Exit_Fee_FEE_STATE();
    }
}

static FEE_CODE const Fee_BlockType *Fee_Find(const Fee_ConfigType *config, uint16 number)
{
    const Fee_BlockType *match = NULL_PTR;
    for (uint16 i = 0u; i < config->count; ++i) {
        if (config->blocks[i].number == number) {
            match = &config->blocks[i];
            break;
        }
    }
    return match;
}

static FEE_CODE uint8 Fee_CheckJob(const Fee_JobType *job)
{
    uint8 error = 0u;
    if (job->block == NULL_PTR) {
        error = FEE_E_INVALID_BLOCK_NO;
    } else if ((job->operation == FEE_READ) && (job->offset >= job->block->length)) {
        error = FEE_E_INVALID_BLOCK_OFS;
    } else if (((job->operation == FEE_READ) && (job->destination == NULL_PTR)) ||
               ((job->operation == FEE_WRITE) && (job->source == NULL_PTR))) {
        error = FEE_E_PARAM_POINTER;
    } else if ((job->operation == FEE_READ) &&
               ((job->length == 0u) || (job->length > (job->block->length - job->offset)))) {
        error = FEE_E_INVALID_BLOCK_LEN;
    } else {
        /* The job fits its configured slot. */
    }
    return error;
}

static FEE_CODE Std_ReturnType Fee_Queue(uint8 api, uint16 number, Fee_JobType job)
{
    Std_ReturnType accepted = E_NOT_OK;
    uint8 error = 0u;
    SchM_Enter_Fee_FEE_STATE();
    if (fee_config == NULL_PTR) {
        error = FEE_E_UNINIT;
    } else if (fee_job.operation != FEE_IDLE) {
        error = FEE_E_BUSY;
    } else {
        job.block = Fee_Find(fee_config, number);
        error = Fee_CheckJob(&job);
        if (error == 0u) {
            fee_job = job;
            fee_result = MEMIF_JOB_PENDING;
            accepted = E_OK;
        }
    }
    SchM_Exit_Fee_FEE_STATE();
    if (error == FEE_E_BUSY) {
        (void)Det_ReportRuntimeError(FEE_MODULE_ID, 0u, api, error);
    } else if (error != 0u) {
        (void)Det_ReportError(FEE_MODULE_ID, 0u, api, error);
    } else {
        /* Accepted. */
    }
    return accepted;
}

FEE_CODE Std_ReturnType Fee_Read(uint16 BlockNumber,
                                 uint16 BlockOffset,
                                 uint8 *DataBufferPtr,
                                 uint16 Length)
{
    const Fee_JobType job = {NULL_PTR, DataBufferPtr, NULL_PTR, BlockOffset, Length, FEE_READ};
    return Fee_Queue(FEE_API_READ, BlockNumber, job);
}

FEE_CODE Std_ReturnType Fee_Write(uint16 BlockNumber, const uint8 *DataBufferPtr)
{
    const Fee_JobType job = {NULL_PTR, NULL_PTR, DataBufferPtr, 0u, 0u, FEE_WRITE};
    return Fee_Queue(FEE_API_WRITE, BlockNumber, job);
}

FEE_CODE Std_ReturnType Fee_InvalidateBlock(uint16 BlockNumber)
{
    const Fee_JobType job = {NULL_PTR, NULL_PTR, NULL_PTR, 0u, 0u, FEE_INVALIDATE};
    return Fee_Queue(FEE_API_INVALIDATE_BLOCK, BlockNumber, job);
}

FEE_CODE MemIf_StatusType Fee_GetStatus(void)
{
    MemIf_StatusType status = MEMIF_UNINIT;
    SchM_Enter_Fee_FEE_STATE();
    if (fee_config != NULL_PTR) {
        status = (fee_job.operation == FEE_IDLE) ? MEMIF_IDLE : MEMIF_BUSY;
    }
    SchM_Exit_Fee_FEE_STATE();
    return status;
}

FEE_CODE MemIf_JobResultType Fee_GetJobResult(void)
{
    SchM_Enter_Fee_FEE_STATE();
    const boolean initialized = fee_config != NULL_PTR;
    const MemIf_JobResultType result = initialized ? fee_result : MEMIF_JOB_FAILED;
    SchM_Exit_Fee_FEE_STATE();
    if (!initialized) {
        (void)Det_ReportError(FEE_MODULE_ID, 0u, FEE_API_GET_JOB_RESULT, FEE_E_UNINIT);
    }
    return result;
}

FEE_CODE void Fee_MainFunction(void)
{
    Fee_JobType job;
    SchM_Enter_Fee_FEE_STATE();
    job = fee_job;
    if ((job.operation != FEE_IDLE) && (job.operation != FEE_EXECUTING)) {
        fee_job.operation = FEE_EXECUTING;
    }
    SchM_Exit_Fee_FEE_STATE();
    if ((job.operation != FEE_IDLE) && (job.operation != FEE_EXECUTING)) {
        MemIf_JobResultType result;
        if (job.operation == FEE_READ) {
            result =
                Fee_HostStorageRead(job.block->offset, job.offset, job.destination, job.length);
        } else {
            result = Fee_HostStorageStage(job.block->offset, job.source, job.block->length);
        }
        SchM_Enter_Fee_FEE_STATE();
        fee_result = result;
        fee_job.operation = FEE_IDLE;
        SchM_Exit_Fee_FEE_STATE();
    }
}
#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FEE_AR_RELEASE_MAJOR_VERSION) || !defined(FEE_AR_RELEASE_MINOR_VERSION)
#error "Fee.c -> Fee.h: missing AUTOSAR release"
#elif (FEE_AR_RELEASE_MAJOR_VERSION != 4U) || (FEE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.c -> Fee.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Fee.c -> Fee_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.c -> Fee_MemMap.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Fee.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.c -> Det.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Fee.c -> SchM_Fee.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.c -> SchM_Fee.h: incompatible AUTOSAR release"
#endif
