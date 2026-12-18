/** @file Asynchronous single-device NvM using configured permanent RAM and ROM defaults.
 * NVM_STATE protects admission and progress of the single outstanding job.
 */

/* === Includes =========================================================== */
#include "NvM.h"
#include "Crc.h"
#include "MemIf.h"
#include "NvM_Cfg.h"
#include "Det.h"
#include "SchM_NvM.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(NVM_AR_RELEASE_MAJOR_VERSION) || !defined(NVM_AR_RELEASE_MINOR_VERSION)
#error "NvM.c -> NvM.h: missing AUTOSAR release"
#elif (NVM_AR_RELEASE_MAJOR_VERSION != 4U) || (NVM_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.c -> NvM.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CRC_AR_RELEASE_MAJOR_VERSION) || !defined(CRC_AR_RELEASE_MINOR_VERSION)
#error "NvM.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "NvM.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.c -> Det.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMIF_AR_RELEASE_MAJOR_VERSION) || !defined(MEMIF_AR_RELEASE_MINOR_VERSION)
#error "NvM.c -> MemIf.h: missing AUTOSAR release"
#elif (MEMIF_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.c -> MemIf.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(NVM_AR_RELEASE_MAJOR_VERSION) || !defined(NVM_AR_RELEASE_MINOR_VERSION)
#error "NvM.c -> NvM_Cfg.h: missing AUTOSAR release"
#elif (NVM_AR_RELEASE_MAJOR_VERSION != 4U) || (NVM_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.c -> NvM_Cfg.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "NvM.c -> SchM_NvM.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.c -> SchM_NvM.h: incompatible AUTOSAR release"
#endif

/* === Private Macros ===================================================== */
#define NVM_API_GET_ERROR_STATUS 0x04u
#define NVM_API_READ_BLOCK       0x06u
#define NVM_API_WRITE_BLOCK      0x07u
#define NVM_API_READ_ALL         0x0Cu
#define NVM_API_WRITE_ALL        0x0Du

#define NVM_E_PARAM_BLOCK_ID 0x0Au
#define NVM_E_PARAM_DATA     0x0Eu
#define NVM_E_UNINIT         0x14u
#define NVM_E_BLOCK_PENDING  0x15u
#define NVM_E_QUEUE_FULL     0xA0u

/* === Private Types ====================================================== */
typedef enum { NVM_NO_REQUEST, NVM_READ, NVM_WRITE } NvM_OperationType;
typedef struct {
    NvM_OperationType operation;
    uint16 index;        /**< Descriptor index while an operation is active. */
    uint8 *destination;  /**< Temporary read buffer; NULL selects permanent RAM. */
    const uint8 *source; /**< Temporary write buffer; NULL selects permanent RAM. */
    boolean multi_block; /**< TRUE when completion advances to the next descriptor. */
    boolean second;      /**< TRUE only when using the configured redundant copy. */
    boolean waiting;     /**< TRUE after Fee accepted this copy; poll before advancing. */
} NvM_JobType;

/* === Private Data ======================================================= */
#define NVM_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"
static const NVM_CONFIG_DATA_PREBUILD_UNSPECIFIED uint16 nvm_block_count =
    NVM_BLOCK_COUNT; /**< Number of configured block descriptors. */
#define NVM_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "NvM_MemMap.h"
#define NVM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"
static NVM_VAR_CLEARED boolean
    nvm_initialized; /**< Whether NvM_Init accepted the pre-compile selector. */
static NVM_VAR_CLEARED boolean
    nvm_running; /**< One MainFunction owns the current step when TRUE. */
static NVM_VAR_CLEARED boolean
    nvm_multi_failed; /**< Whether a block in the current multi-block request failed. */
static NVM_VAR_CLEARED NvM_OperationType
    nvm_multi; /**< Multi-block request queued behind the active job. */
static NVM_VAR_CLEARED NvM_JobType nvm_job; /**< Job and progress owned by NVM_STATE. */
static NVM_VAR_CLEARED NvM_RequestResultType
    nvm_multi_result; /**< Block 0 result of the last multi-block request. */
static NVM_VAR_CLEARED NvM_RequestResultType
    nvm_result[NVM_RESULT_CAPACITY]; /**< Per-block asynchronous result table. */
#define NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "NvM.c -> NvM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.c -> NvM_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Private Functions ================================================== */
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"
static NVM_CODE uint16 NvM_Find(NvM_BlockIdType id)
{
    uint16 index = 0u;
    while ((index != nvm_block_count) && (NvM_Blocks[index].id != id)) {
        ++index;
    }
    return index;
}

static NVM_CODE void NvM_QueueAll(uint8 api, NvM_OperationType operation)
{
    SchM_Enter_NvM_NVM_STATE();
    const boolean initialized = nvm_initialized;
    if (initialized && (nvm_block_count != 0u) && (nvm_multi_result != NVM_REQ_PENDING)) {
        nvm_multi_result = NVM_REQ_PENDING;
        nvm_multi_failed = FALSE;
        nvm_multi = operation;
    }
    SchM_Exit_NvM_NVM_STATE();
    if (!initialized) {
        (void)Det_ReportError(NVM_MODULE_ID, 0u, api, NVM_E_UNINIT);
    }
}

static NVM_CODE Std_ReturnType NvM_Queue(uint8 api, NvM_BlockIdType id, NvM_JobType request)
{
    const uint16 index = NvM_Find(id);
    Std_ReturnType result = E_NOT_OK;
    uint8 error = 0u;
    SchM_Enter_NvM_NVM_STATE();
    if (!nvm_initialized) {
        error = NVM_E_UNINIT;
    } else if (index == nvm_block_count) {
        error = NVM_E_PARAM_BLOCK_ID;
    } else if (nvm_result[index] == NVM_REQ_PENDING) {
        error = NVM_E_BLOCK_PENDING;
    } else if ((nvm_job.operation != NVM_NO_REQUEST) || (nvm_multi != NVM_NO_REQUEST)) {
        error = NVM_E_QUEUE_FULL;
    } else {
        request.index = index;
        nvm_job = request;
        nvm_result[index] = NVM_REQ_PENDING;
        result = E_OK;
    }
    SchM_Exit_NvM_NVM_STATE();
    if (error == NVM_E_QUEUE_FULL) {
        (void)Det_ReportRuntimeError(NVM_MODULE_ID, 0u, api, error);
    } else if (error != 0u) {
        (void)Det_ReportError(NVM_MODULE_ID, 0u, api, error);
    } else {
        /* Accepted. */
    }
    return result;
}

static NVM_CODE uint32 NvM_Crc(const NvM_BlockType *block)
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

static NVM_CODE boolean NvM_Valid(const NvM_BlockType *block)
{
    uint32 stored = 0u;
    for (uint32 i = 0u; i < block->crc_bytes; ++i) {
        stored |= (uint32)NvM_TransferBuffer[(uint32)block->length + i] << (8u * i);
    }
    return stored == NvM_Crc(block);
}

static NVM_CODE Std_ReturnType NvM_Submit(const NvM_JobType *job, const NvM_BlockType *block)
{
    const uint16 slot = job->second ? block->slot_b : block->slot_a;
    Std_ReturnType result;
    if (job->operation == NVM_READ) {
        const uint16 length = block->length + block->crc_bytes;
        result = MemIf_Read((uint16)block->device_index, slot, 0u, NvM_TransferBuffer, length);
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
        result = MemIf_Write((uint16)block->device_index, slot, NvM_TransferBuffer);
    }
    return result;
}

static NVM_CODE NvM_RequestResultType NvM_Advance(NvM_JobType *job)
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
        const MemIf_JobResultType lower = MemIf_GetJobResult((uint16)block->device_index);
        if (lower != MEMIF_JOB_PENDING) {
            if (job->operation == NVM_READ) {
                if ((lower == MEMIF_JOB_OK) && NvM_Valid(block)) {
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
            } else if (lower != MEMIF_JOB_OK) {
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

static NVM_CODE NvM_JobType NvM_Claim(void)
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
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"

/* === Public Functions & Callbacks ======================================= */
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"
NVM_CODE void NvM_Init(const NvM_ConfigType *ConfigPtr)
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

NVM_CODE void NvM_ReadAll(void) { NvM_QueueAll(NVM_API_READ_ALL, NVM_READ); }

NVM_CODE void NvM_WriteAll(void) { NvM_QueueAll(NVM_API_WRITE_ALL, NVM_WRITE); }

NVM_CODE Std_ReturnType NvM_ReadBlock(NvM_BlockIdType BlockId, void *DstPtr)
{
    const NvM_JobType request = {NVM_READ, 0u, DstPtr, NULL_PTR, FALSE, FALSE, FALSE};
    return NvM_Queue(NVM_API_READ_BLOCK, BlockId, request);
}

NVM_CODE Std_ReturnType NvM_WriteBlock(NvM_BlockIdType BlockId, const void *SrcPtr)
{
    const NvM_JobType request = {NVM_WRITE, 0u, NULL_PTR, SrcPtr, FALSE, FALSE, FALSE};
    return NvM_Queue(NVM_API_WRITE_BLOCK, BlockId, request);
}

NVM_CODE Std_ReturnType
NvM_GetErrorStatus(NvM_BlockIdType BlockId, NvM_RequestResultType *RequestResultPtr)
{
    const uint16 index = NvM_Find(BlockId);
    Std_ReturnType result = E_NOT_OK;
    uint8 error = 0u;
    SchM_Enter_NvM_NVM_STATE();
    if (!nvm_initialized) {
        error = NVM_E_UNINIT;
    } else if ((BlockId != 0u) && (index == nvm_block_count)) {
        error = NVM_E_PARAM_BLOCK_ID;
    } else if (RequestResultPtr == NULL_PTR) {
        error = NVM_E_PARAM_DATA;
    } else {
        *RequestResultPtr = (BlockId == 0u) ? nvm_multi_result : nvm_result[index];
        result = E_OK;
    }
    SchM_Exit_NvM_NVM_STATE();
    if (error != 0u) {
        (void)Det_ReportError(NVM_MODULE_ID, 0u, NVM_API_GET_ERROR_STATUS, error);
    }
    return result;
}

NVM_CODE void NvM_MainFunction(void)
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
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"
