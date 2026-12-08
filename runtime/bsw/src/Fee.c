/** @file Fee owns admission and completion for a single asynchronous slot operation. */
#include "Fee.h"
#include "Fee_HostStorage.h"
#include "SchM_Fee.h"

typedef enum { FEE_IDLE, FEE_READ, FEE_WRITE, FEE_INVALIDATE, FEE_EXECUTING } Fee_OperationType;
typedef struct {
    const Fee_BlockType *block;
    uint8 *destination;
    const uint8 *source;
    uint16 offset;
    uint16 length;
    Fee_OperationType operation;
} Fee_JobType;

#define RTE_FEE_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Rte_MemMap.h"
static RTE_FEE_VAR_CLEARED_UNSPECIFIED const Fee_ConfigType
    *fee_config; /**< Selected immutable slot table, NULL before initialization. */
static RTE_FEE_VAR_CLEARED_UNSPECIFIED Fee_JobType
    fee_job; /**< Single job queued or executing, protected by FEE_STATE. */
static RTE_FEE_VAR_CLEARED_UNSPECIFIED MemIf_JobResultType
    fee_result; /**< Result of the last accepted job. */
#define RTE_FEE_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Rte_MemMap.h"

#define RTE_FEE_START_SEC_CODE
#include "Rte_MemMap.h"
RTE_FEE_CODE void Fee_Init(const Fee_ConfigType *ConfigPtr)
{
    SchM_Enter_Fee_FEE_STATE();
    fee_config = ConfigPtr;
    fee_result = MEMIF_JOB_OK;
    SchM_Exit_Fee_FEE_STATE();
}

static RTE_FEE_CODE Std_ReturnType Fee_Queue(uint16 number, Fee_JobType job)
{
    Std_ReturnType accepted = E_NOT_OK;
    SchM_Enter_Fee_FEE_STATE();
    if ((fee_config != NULL_PTR) && (fee_job.operation == FEE_IDLE)) {
        for (uint16 i = 0u; i < fee_config->count; ++i) {
            const Fee_BlockType *block = &fee_config->blocks[i];
            if ((block->number == number) &&
                ((job.operation != FEE_READ) ||
                 ((job.offset < block->length) && (job.length <= (block->length - job.offset))))) {
                job.block = block;
                fee_job = job;
                fee_result = MEMIF_JOB_PENDING;
                accepted = E_OK;
                break;
            }
        }
    }
    SchM_Exit_Fee_FEE_STATE();
    return accepted;
}

RTE_FEE_CODE Std_ReturnType Fee_Read(uint16 BlockNumber,
                                     uint16 BlockOffset,
                                     uint8 *DataBufferPtr,
                                     uint16 Length)
{
    Std_ReturnType accepted = E_NOT_OK;
    const Fee_JobType job = {NULL_PTR, DataBufferPtr, NULL_PTR, BlockOffset, Length, FEE_READ};
    if ((DataBufferPtr != NULL_PTR) && (Length != 0u)) {
        accepted = Fee_Queue(BlockNumber, job);
    }
    return accepted;
}

RTE_FEE_CODE Std_ReturnType Fee_Write(uint16 BlockNumber, const uint8 *DataBufferPtr)
{
    Std_ReturnType accepted = E_NOT_OK;
    const Fee_JobType job = {NULL_PTR, NULL_PTR, DataBufferPtr, 0u, 0u, FEE_WRITE};
    if (DataBufferPtr != NULL_PTR) {
        accepted = Fee_Queue(BlockNumber, job);
    }
    return accepted;
}

RTE_FEE_CODE Std_ReturnType Fee_InvalidateBlock(uint16 BlockNumber)
{
    const Fee_JobType job = {NULL_PTR, NULL_PTR, NULL_PTR, 0u, 0u, FEE_INVALIDATE};
    return Fee_Queue(BlockNumber, job);
}

RTE_FEE_CODE MemIf_StatusType Fee_GetStatus(void)
{
    MemIf_StatusType status = MEMIF_UNINIT;
    SchM_Enter_Fee_FEE_STATE();
    if (fee_config != NULL_PTR) {
        status = (fee_job.operation == FEE_IDLE) ? MEMIF_IDLE : MEMIF_BUSY;
    }
    SchM_Exit_Fee_FEE_STATE();
    return status;
}

RTE_FEE_CODE MemIf_JobResultType Fee_GetJobResult(void)
{
    MemIf_JobResultType result;
    SchM_Enter_Fee_FEE_STATE();
    result = (fee_config != NULL_PTR) ? fee_result : MEMIF_JOB_FAILED;
    SchM_Exit_Fee_FEE_STATE();
    return result;
}

RTE_FEE_CODE void Fee_MainFunction(void)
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
#define RTE_FEE_STOP_SEC_CODE
#include "Rte_MemMap.h"
