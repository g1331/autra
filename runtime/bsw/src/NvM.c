/** @file Asynchronous single-device NvM using configured permanent RAM and ROM defaults. */
#include "NvM.h"
#include "Crc.h"
#include "Fee.h"
#include "NvM_Cfg.h"
#include "SchM_NvM.h"

typedef enum { NVM_NO_REQUEST, NVM_READ, NVM_WRITE } NvM_OperationType;
typedef struct {
    NvM_OperationType operation;
    uint16 index;
    uint8 *destination;
    const uint8 *source;
    boolean multi_block;
    boolean second;
    boolean waiting;
} NvM_JobType;

#define RTE_NVM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Rte_MemMap.h"
static const RTE_NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint16 nvm_block_count =
    NVM_BLOCK_COUNT; /**< Number of configured block descriptors. */
#define RTE_NVM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Rte_MemMap.h"

#define RTE_NVM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Rte_MemMap.h"
static RTE_NVM_VAR_CLEARED_UNSPECIFIED boolean
    nvm_initialized; /**< Whether NvM_Init accepted the pre-compile selector. */
static RTE_NVM_VAR_CLEARED_UNSPECIFIED boolean
    nvm_running; /**< One MainFunction owns the current step when TRUE. */
static RTE_NVM_VAR_CLEARED_UNSPECIFIED boolean
    nvm_multi_failed; /**< Whether a block in the current multi-block request failed. */
static RTE_NVM_VAR_CLEARED_UNSPECIFIED NvM_OperationType
    nvm_multi; /**< Multi-block request queued behind the active job. */
static RTE_NVM_VAR_CLEARED_UNSPECIFIED NvM_JobType
    nvm_job; /**< Job and progress owned by NVM_STATE. */
static RTE_NVM_VAR_CLEARED_UNSPECIFIED NvM_RequestResultType
    nvm_multi_result; /**< Block 0 result of the last multi-block request. */
static RTE_NVM_VAR_CLEARED_UNSPECIFIED NvM_RequestResultType
    nvm_result[NVM_RESULT_CAPACITY]; /**< Per-block asynchronous result table. */
#define RTE_NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Rte_MemMap.h"

#define RTE_NVM_START_SEC_CODE
#include "Rte_MemMap.h"
static RTE_NVM_CODE uint16 NvM_Find(NvM_BlockIdType id)
{
    uint16 index = 0u;
    while ((index != nvm_block_count) && (NvM_Blocks[index].id != id)) {
        ++index;
    }
    return index;
}

RTE_NVM_CODE void NvM_Init(const NvM_ConfigType *ConfigPtr)
{
    SchM_Enter_NvM_NVM_STATE();
    if (ConfigPtr == NULL_PTR) {
        nvm_initialized = TRUE;
        nvm_multi = NVM_NO_REQUEST;
        nvm_multi_result = NVM_REQ_OK;
        nvm_job.operation = NVM_NO_REQUEST;
        for (uint16 i = 0u; i < NVM_RESULT_CAPACITY; ++i) {
            nvm_result[i] = NVM_REQ_OK;
        }
    }
    SchM_Exit_NvM_NVM_STATE();
}

static RTE_NVM_CODE void NvM_QueueAll(NvM_OperationType operation)
{
    SchM_Enter_NvM_NVM_STATE();
    if (nvm_initialized && (nvm_block_count != 0u) && (nvm_multi_result != NVM_REQ_PENDING)) {
        nvm_multi_result = NVM_REQ_PENDING;
        nvm_multi_failed = FALSE;
        nvm_multi = operation;
    }
    SchM_Exit_NvM_NVM_STATE();
}

RTE_NVM_CODE void NvM_ReadAll(void) { NvM_QueueAll(NVM_READ); }

RTE_NVM_CODE void NvM_WriteAll(void) { NvM_QueueAll(NVM_WRITE); }

static RTE_NVM_CODE Std_ReturnType NvM_Queue(NvM_BlockIdType id, NvM_JobType request)
{
    const uint16 index = NvM_Find(id);
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_NvM_NVM_STATE();
    if (nvm_initialized && (index != nvm_block_count) && (nvm_job.operation == NVM_NO_REQUEST) &&
        (nvm_multi == NVM_NO_REQUEST)) {
        request.index = index;
        nvm_job = request;
        nvm_result[index] = NVM_REQ_PENDING;
        result = E_OK;
    }
    SchM_Exit_NvM_NVM_STATE();
    return result;
}

RTE_NVM_CODE Std_ReturnType NvM_ReadBlock(NvM_BlockIdType BlockId, void *DstPtr)
{
    const NvM_JobType request = {NVM_READ, 0u, DstPtr, NULL_PTR, FALSE, FALSE, FALSE};
    return NvM_Queue(BlockId, request);
}

RTE_NVM_CODE Std_ReturnType NvM_WriteBlock(NvM_BlockIdType BlockId, const void *SrcPtr)
{
    const NvM_JobType request = {NVM_WRITE, 0u, NULL_PTR, SrcPtr, FALSE, FALSE, FALSE};
    return NvM_Queue(BlockId, request);
}

RTE_NVM_CODE Std_ReturnType NvM_GetErrorStatus(NvM_BlockIdType BlockId,
                                               NvM_RequestResultType *RequestResultPtr)
{
    const uint16 index = NvM_Find(BlockId);
    Std_ReturnType result = E_NOT_OK;
    SchM_Enter_NvM_NVM_STATE();
    if (nvm_initialized && (RequestResultPtr != NULL_PTR)) {
        if (BlockId == 0u) {
            *RequestResultPtr = nvm_multi_result;
            result = E_OK;
        } else if (index != nvm_block_count) {
            *RequestResultPtr = nvm_result[index];
            result = E_OK;
        } else {
            /* Unconfigured block. */
        }
    }
    SchM_Exit_NvM_NVM_STATE();
    return result;
}

static RTE_NVM_CODE uint32 NvM_Crc(const NvM_BlockType *block)
{
    uint32 checksum;
    switch (block->crc_bytes) {
        case 1u:
            checksum = Crc_CalculateCRC8(NvM_TransferBuffer, block->length, 0u, TRUE);
            break;
        case 2u:
            checksum = Crc_CalculateCRC16(NvM_TransferBuffer, block->length, 0u, TRUE);
            break;
        default:
            checksum = Crc_CalculateCRC32(NvM_TransferBuffer, block->length, 0u, TRUE);
            break;
    }
    return checksum;
}

static RTE_NVM_CODE boolean NvM_Valid(const NvM_BlockType *block)
{
    uint32 stored = 0u;
    for (uint32 i = 0u; i < block->crc_bytes; ++i) {
        stored |= (uint32)NvM_TransferBuffer[(uint32)block->length + i] << (8u * i);
    }
    return stored == NvM_Crc(block);
}

static RTE_NVM_CODE Std_ReturnType NvM_Submit(const NvM_JobType *job, const NvM_BlockType *block)
{
    const uint16 slot = job->second ? block->slot_b : block->slot_a;
    Std_ReturnType result;
    if (job->operation == NVM_READ) {
        const uint16 length = block->length + block->crc_bytes;
        result = Fee_Read(slot, 0u, NvM_TransferBuffer, length);
    } else {
        if (!job->second) {
            const uint8 *source = (job->source == NULL_PTR) ? block->ram : job->source;
            for (uint16 i = 0u; i < block->length; ++i) {
                NvM_TransferBuffer[i] = source[i];
            }
            const uint32 crc = NvM_Crc(block);
            for (uint32 i = 0u; i < block->crc_bytes; ++i) {
                NvM_TransferBuffer[(uint32)block->length + i] = (uint8)(crc >> (8u * i));
            }
        }
        result = Fee_Write(slot, NvM_TransferBuffer);
    }
    return result;
}

static RTE_NVM_CODE NvM_RequestResultType NvM_Advance(NvM_JobType *job)
{
    const NvM_BlockType *block = &NvM_Blocks[job->index];
    NvM_RequestResultType result = NVM_REQ_PENDING;
    if (!job->waiting) {
        if (NvM_Submit(job, block) == E_OK) {
            job->waiting = TRUE;
        } else {
            result = NVM_REQ_NOT_OK;
        }
    } else {
        const MemIf_JobResultType fee = Fee_GetJobResult();
        if (fee != MEMIF_JOB_PENDING) {
            if (job->operation == NVM_READ) {
                if ((fee == MEMIF_JOB_OK) && NvM_Valid(block)) {
                    result = NVM_REQ_OK;
                } else if ((!job->second) && (block->slot_b != 0u)) {
                    job->second = TRUE;
                    job->waiting = FALSE;
                } else {
                    result = NVM_REQ_RESTORED_DEFAULTS;
                }
                if (result != NVM_REQ_PENDING) {
                    uint8 *destination =
                        (job->destination == NULL_PTR) ? block->ram : job->destination;
                    const uint8 *data = (result == NVM_REQ_OK) ? NvM_TransferBuffer : block->rom;
                    for (uint16 i = 0u; i < block->length; ++i) {
                        destination[i] = data[i];
                    }
                }
            } else if (fee != MEMIF_JOB_OK) {
                result = NVM_REQ_NOT_OK;
            } else if ((!job->second) && (block->slot_b != 0u)) {
                job->second = TRUE;
                job->waiting = FALSE;
            } else {
                /* Explicit writes update the permanent image so WriteAll retains them. */
                if (job->source != NULL_PTR) {
                    for (uint16 i = 0u; i < block->length; ++i) {
                        block->ram[i] = NvM_TransferBuffer[i];
                    }
                }
                result = NVM_REQ_OK;
            }
        }
    }
    return result;
}

static RTE_NVM_CODE NvM_JobType NvM_Claim(void)
{
    NvM_JobType job = {NVM_NO_REQUEST, 0u, NULL_PTR, NULL_PTR, FALSE, FALSE, FALSE};
    SchM_Enter_NvM_NVM_STATE();
    if (!nvm_running) {
        if ((nvm_job.operation == NVM_NO_REQUEST) && (nvm_multi != NVM_NO_REQUEST)) {
            for (uint16 i = 0u; i < NVM_RESULT_CAPACITY; ++i) {
                nvm_result[i] = NVM_REQ_PENDING;
            }
            nvm_job = (NvM_JobType){nvm_multi, 0u, NULL_PTR, NULL_PTR, TRUE, FALSE, FALSE};
            nvm_multi = NVM_NO_REQUEST;
        }
        job = nvm_job;
        nvm_running = job.operation != NVM_NO_REQUEST;
    }
    SchM_Exit_NvM_NVM_STATE();
    return job;
}

RTE_NVM_CODE void NvM_MainFunction(void)
{
    NvM_JobType job = NvM_Claim();
    if (job.operation != NVM_NO_REQUEST) {
        const NvM_RequestResultType result = NvM_Advance(&job);
        SchM_Enter_NvM_NVM_STATE();
        if (result != NVM_REQ_PENDING) {
            nvm_result[job.index] = result;
            if (job.multi_block) {
                nvm_multi_failed = nvm_multi_failed || (result != NVM_REQ_OK);
                ++job.index;
                job.second = FALSE;
                job.waiting = FALSE;
                if (job.index == nvm_block_count) {
                    nvm_multi_result = nvm_multi_failed ? NVM_REQ_NOT_OK : NVM_REQ_OK;
                    job.operation = NVM_NO_REQUEST;
                }
            } else {
                job.operation = NVM_NO_REQUEST;
            }
        }
        nvm_job = job;
        nvm_running = FALSE;
        SchM_Exit_NvM_NVM_STATE();
    }
}
#define RTE_NVM_STOP_SEC_CODE
#include "Rte_MemMap.h"
