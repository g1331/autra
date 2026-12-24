/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      NvM.c
 *  @module    NvM  (BSW / Memory)
 *  @brief     AUTOSAR R24-11 NVRAM Manager (NvM) runtime implementation.
 *  @details   NVM_STATE protects queue admission, admin state and active job
 *             transitions. All MemIf, Det, Dem, Crc and upper-layer callback
 *             calls execute outside NVM_STATE.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "NvM.h"
#include "Crc.h"
#include "MemIf.h"
#include "NvM_Cfg.h"
#include "Det.h"
#include "SchM_NvM.h"
#include <string.h>

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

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
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "NvM.c -> SchM_NvM.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.c -> SchM_NvM.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define NVM_API_SET_DATA_INDEX              0x01u
#define NVM_API_GET_DATA_INDEX              0x02u
#define NVM_API_SET_BLOCK_PROTECTION        0x03u
#define NVM_API_GET_ERROR_STATUS            0x04u
#define NVM_API_SET_RAM_BLOCK_STATUS        0x05u
#define NVM_API_READ_BLOCK                  0x06u
#define NVM_API_WRITE_BLOCK                 0x07u
#define NVM_API_RESTORE_BLOCK_DEFAULTS      0x08u
#define NVM_API_ERASE_NV_BLOCK              0x09u
#define NVM_API_CANCEL_WRITE_ALL            0x0Au
#define NVM_API_INVALIDATE_NV_BLOCK         0x0Bu
#define NVM_API_READ_ALL                    0x0Cu
#define NVM_API_WRITE_ALL                   0x0Du
#define NVM_API_CANCEL_JOBS                 0x10u
#define NVM_API_FIRST_INIT_ALL              0x14u
#define NVM_API_READ_PRAM_BLOCK             0x16u
#define NVM_API_WRITE_PRAM_BLOCK            0x17u
#define NVM_API_RESTORE_PRAM_BLOCK_DEFAULTS 0x18u
#define NVM_API_VALIDATE_ALL                0x19u

#define NVM_E_PARAM_BLOCK_ID            0x0Au
#define NVM_E_PARAM_BLOCK_DATA_IDX      0x0Cu
#define NVM_E_PARAM_DATA                0x0Eu
#define NVM_E_BLOCK_WITHOUT_DEFAULTS    0x11u
#define NVM_E_UNINIT                    0x14u
#define NVM_E_BLOCK_PENDING             0x15u
#define NVM_E_BLOCK_CONFIG              0x18u
#define NVM_E_WRITE_ONCE_STATUS_UNKNOWN 0x1Au
#define NVM_E_WRITE_PROTECTED           0x1Bu
#define NVM_E_QUEUE_FULL                0xA0u

#define NVM_MULTI_BLOCK_ID     0u
#define NVM_IMMEDIATE_PRIORITY 0u
#define NVM_CRC8_WIDTH         1u
#define NVM_CRC16_WIDTH        2u
#define NVM_CRC32_WIDTH        4u
#define NVM_BITS_PER_BYTE      8u
#define NVM_DEM_MASK_LOR_PASS  0x01u
#define NVM_DEM_MASK_LOR_FAIL  0x02u
#define NVM_DEM_MASK_INT_PASS  0x04u
#define NVM_DEM_MASK_INT_FAIL  0x08u
#define NVM_DEM_MASK_REQ_PASS  0x10u
#define NVM_DEM_MASK_REQ_FAIL  0x20u
#define NVM_DEM_MASK_WPROT     0x40u

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef enum
{
    NVM_OP_NONE       = 0u, /**< Idle slot with no request. */
    NVM_OP_READ       = 1u, /**< Single-block or ReadAll read request. */
    NVM_OP_WRITE      = 2u, /**< Single-block or WriteAll write request. */
    NVM_OP_RESTORE    = 3u, /**< RestoreBlockDefaults / RestorePRAMBlockDefaults. */
    NVM_OP_ERASE      = 4u, /**< EraseNvBlock immediate erase request. */
    NVM_OP_INVALIDATE = 5u  /**< InvalidateNvBlock request. */
} NvM_OperationType;

typedef enum
{
    NVM_PHASE_PRIMARY   = 0u, /**< Operating on primary slot (or dataset index). */
    NVM_PHASE_REDUNDANT = 1u, /**< Operating on redundant secondary copy (slot_b). */
    NVM_PHASE_REPAIR    = 2u  /**< Online read-recovery write repairing damaged slot_a. */
} NvM_JobPhaseType;

typedef enum
{
    NVM_LOWER_NONE  = 0u, /**< No lower-layer callback received yet. */
    NVM_LOWER_END   = 1u, /**< NvM_JobEndNotification received. */
    NVM_LOWER_ERROR = 2u  /**< NvM_JobErrorNotification received. */
} NvM_LowerEventType;

typedef struct
{
    NvM_RequestResultType result;          /**< Last or current per-block asynchronous result. */
    uint8                 data_index;      /**< Selected dataset index; reset to 0 in NvM_Init. */
    boolean               write_protected; /**< Active write protection state. */
    boolean write_once_unknown; /**< TRUE until first read/write establishes write-once state. */
    boolean ram_valid;          /**< Permanent RAM validity flag. */
    boolean ram_changed;        /**< Permanent RAM dirty flag for SetRamBlockStatus. */
    boolean loss_of_redundancy; /**< TRUE when redundant copy needs repair on WriteAll. */
} NvM_AdminType;

#if (NVM_API_CONFIG_CLASS >= NVM_API_CONFIG_CLASS_2)
typedef struct
{
    NvM_OperationType operation;   /**< Queued single-block operation kind. */
    uint16            index;       /**< Block descriptor index in active config. */
    void             *destination; /**< Temporary read/restore buffer, or NULL_PTR for RAM. */
    const void       *source;      /**< Temporary write buffer, or NULL_PTR for RAM. */
    uint8             data_index;  /**< Dataset index captured at request admission. */
} NvM_QueueEntryType;
#endif

typedef struct
{
    NvM_OperationType         operation;     /**< Active operation kind, or NVM_OP_NONE. */
    NvM_MultiBlockRequestType multi_request; /**< Active multi-block service selector. */
    NvM_JobPhaseType          phase;         /**< Current redundant/repair phase. */
    uint16                    index;         /**< Descriptor index currently processed. */
    void                     *destination;   /**< Temporary destination, or NULL_PTR. */
    const void               *source;        /**< Temporary source, or NULL_PTR. */
    uint8                     data_index;    /**< Dataset index or FirstInitAll sub-slot index. */
    uint8                     retries_left;  /**< Remaining retries for current lower-layer step. */
    boolean                   multi_block;   /**< TRUE while advancing across all blocks. */
    boolean                   immediate;     /**< TRUE for jobs popped from immediate queue. */
    boolean                   waiting;       /**< TRUE while waiting on lower-layer MemIf. */
    boolean                   copy_a_ok;     /**< TRUE if redundant Copy A succeeded. */
    boolean                   copy_a_invalid;   /**< TRUE if redundant Copy A was invalidated. */
    boolean                   crc_failed;       /**< TRUE if CRC verification failed during read. */
    boolean                   lower_failed;     /**< TRUE if MemIf failed during current job. */
    boolean                   write_once_valid; /**< TRUE if read recovered valid NV data. */
    boolean first_init_inval;  /**< TRUE when FirstInitAll invalidates current blk. */
    boolean first_init_failed; /**< TRUE when FirstInitAll failed any NV copy. */
} NvM_JobType;

typedef struct
{
    NvM_JobType job;            /**< Active job claimed for this MainFunction tick. */
    boolean     cancel_lower;   /**< TRUE when an interrupted job needs MemIf_Cancel first. */
    uint8       cancel_device;  /**< Device index passed to MemIf_Cancel on preemption. */
    uint8       write_once_det; /**< Non-zero DET error for WriteAll write-once unknown skip. */
    boolean     skip_completed; /**< TRUE when multi-block finished synchronously on skip/cancel. */
    NvM_MultiBlockRequestType done_multi_req; /**< Completed multi-block kind if skip_completed. */
    NvM_RequestResultType     done_multi_res; /**< Completed multi-block result. */
} NvM_ClaimType;

typedef struct
{
    NvM_RequestResultType result;    /**< Step result, or NVM_REQ_PENDING to continue. */
    uint8                 dem_flags; /**< Bitmask of NVM_DEM_MASK_* reports to emit outside lock. */
    boolean               set_lor;   /**< TRUE to latch loss_of_redundancy on admin state. */
    boolean               clear_lor; /**< TRUE to clear loss_of_redundancy on admin state. */
    boolean               mark_ram_valid; /**< TRUE to mark permanent RAM valid on completion. */
    boolean               mark_ram_clean; /**< TRUE to clear ram_changed on write completion. */
    boolean lock_write_once; /**< TRUE to lock write-once block after valid read/write. */
} NvM_StepOutcomeType;

typedef struct
{
    NvM_SingleBlockCallbackType single_cb;  /**< Single-block callback to invoke outside lock. */
    NvM_BlockRequestType        single_req; /**< Block request kind for single_cb. */
    NvM_MultiBlockCallbackType  multi_cb;   /**< Multi-block callback to invoke outside lock. */
    NvM_MultiBlockRequestType   multi_req;  /**< Multi-block request kind for multi_cb. */
    NvM_RequestResultType       multi_res;  /**< Multi-block result for multi_cb. */
    uint8                       write_once_det; /**< Optional DET error from WriteAll skip. */
} NvM_CommitNotifyType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define NVM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"
/** Active pre-compile configuration; owned by NVM_STATE, set in NvM_Init. */
static NVM_VAR_CLEARED const NvM_ConfigType *nvm_cfg;
/** Initialization state; owned by NVM_STATE, set in NvM_Init. */
static NVM_VAR_CLEARED boolean nvm_initialized;
/** Active MainFunction step guard; owned by NVM_STATE, cleared in NvM_Init. */
static NVM_VAR_CLEARED boolean nvm_running;
/** Current active job; owned by NVM_STATE, cleared in NvM_Init. */
static NVM_VAR_CLEARED NvM_JobType nvm_job;
/** Preempted job awaiting immediate completion; owned by NVM_STATE, cleared in NvM_Init. */
static NVM_VAR_CLEARED NvM_JobType nvm_suspended;
/** TRUE when nvm_suspended holds a preempted job; owned by NVM_STATE, cleared in NvM_Init. */
static NVM_VAR_CLEARED boolean nvm_has_suspended;
/** Lower-layer notification latch; owned by NVM_STATE, cleared in NvM_Init. */
static NVM_VAR_CLEARED NvM_LowerEventType nvm_lower_event;
/** Queued multi-block request flag; owned by NVM_STATE, cleared in NvM_Init. */
static NVM_VAR_CLEARED boolean nvm_multi_queued;
/** Queued multi-block service kind; owned by NVM_STATE, cleared in NvM_Init. */
static NVM_VAR_CLEARED NvM_MultiBlockRequestType nvm_multi_req;
/** Block 0 result of the last or active multi-block service; owned by NVM_STATE. */
static NVM_VAR_CLEARED NvM_RequestResultType nvm_multi_result;
/** Failure latch across blocks of active multi-block job; owned by NVM_STATE. */
static NVM_VAR_CLEARED boolean nvm_multi_failed;
/** Cancellation latch for running NvM_WriteAll; owned by NVM_STATE. */
static NVM_VAR_CLEARED boolean nvm_write_all_canceled;
/** Per-block administrative ledger; owned by NVM_STATE, reset in NvM_Init. */
static NVM_VAR_CLEARED NvM_AdminType nvm_admin[NVM_RESULT_CAPACITY];
#define NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"

#if (NVM_API_CONFIG_CLASS >= NVM_API_CONFIG_CLASS_2)
#define NVM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"
/** Standard single-block request queue; owned by NVM_STATE, cleared in NvM_Init. */
static NVM_VAR_CLEARED NvM_QueueEntryType nvm_std_queue[NVM_SIZE_STANDARD_JOB_QUEUE];
/** Occupancy of nvm_std_queue; owned by NVM_STATE, cleared in NvM_Init. */
static NVM_VAR_CLEARED uint16 nvm_std_count;
#define NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"
#endif

#if (NVM_API_CONFIG_CLASS >= NVM_API_CONFIG_CLASS_2) && (NVM_JOB_PRIORITIZATION == STD_ON)
#define NVM_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"
/** Immediate-priority single-block queue; owned by NVM_STATE, cleared in NvM_Init. */
static NVM_VAR_CLEARED NvM_QueueEntryType nvm_imm_queue[NVM_SIZE_IMMEDIATE_JOB_QUEUE];
/** Occupancy of nvm_imm_queue; owned by NVM_STATE, cleared in NvM_Init. */
static NVM_VAR_CLEARED uint16 nvm_imm_count;
#define NVM_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "NvM_MemMap.h"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "NvM.c -> NvM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.c -> NvM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#if (NVM_DEV_ERROR_DETECT == STD_ON)
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"
static NVM_CODE void NvM_ReportDet(uint8 api, uint8 error)
{
    if (error != 0u)
    {
        (void)Det_ReportError(NVM_MODULE_ID, 0u, api, error);
    }
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"
#else
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"
static NVM_CODE void NvM_ReportDet(uint8 api, uint8 error)
{
    (void)api;
    (void)error;
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"
#endif

#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"

static NVM_CODE void NvM_EmitOneDem(const NvM_DemEventsType *dem, uint16 event_id, uint8 status)
{
    if ((event_id != 0u) && (dem->report != NULL_PTR))
    {
        (void)dem->report(event_id, status);
    }
}

static NVM_CODE void NvM_EmitDemMask(const NvM_DemEventsType *dem, uint8 mask)
{
    if ((mask & NVM_DEM_MASK_LOR_PASS) != 0u)
    {
        NvM_EmitOneDem(dem, dem->loss_of_redundancy, NVM_DEM_EVENT_PASSED);
    }
    if ((mask & NVM_DEM_MASK_LOR_FAIL) != 0u)
    {
        NvM_EmitOneDem(dem, dem->loss_of_redundancy, NVM_DEM_EVENT_FAILED);
    }
    if ((mask & NVM_DEM_MASK_INT_PASS) != 0u)
    {
        NvM_EmitOneDem(dem, dem->integrity_failed, NVM_DEM_EVENT_PASSED);
    }
    if ((mask & NVM_DEM_MASK_INT_FAIL) != 0u)
    {
        NvM_EmitOneDem(dem, dem->integrity_failed, NVM_DEM_EVENT_FAILED);
    }
    if ((mask & NVM_DEM_MASK_REQ_PASS) != 0u)
    {
        NvM_EmitOneDem(dem, dem->req_failed, NVM_DEM_EVENT_PASSED);
    }
    if ((mask & NVM_DEM_MASK_REQ_FAIL) != 0u)
    {
        NvM_EmitOneDem(dem, dem->req_failed, NVM_DEM_EVENT_FAILED);
    }
    if ((mask & NVM_DEM_MASK_WPROT) != 0u)
    {
        NvM_EmitOneDem(dem, dem->write_protected, NVM_DEM_EVENT_FAILED);
    }
}

static NVM_CODE uint16 NvM_BlockCountLocked(void)
{
    uint16 count = 0u;
    if (nvm_cfg != NULL_PTR)
    {
        count = (nvm_cfg->block_count <= NVM_RESULT_CAPACITY) ? nvm_cfg->block_count
                                                              : (uint16)NVM_RESULT_CAPACITY;
    }
    return count;
}

static NVM_CODE uint16 NvM_FindLocked(NvM_BlockIdType id)
{
    const uint16 count = NvM_BlockCountLocked();
    uint16       index = 0u;
    while ((index < count) && (nvm_cfg->blocks[index].id != id))
    {
        ++index;
    }
    return (index < count) ? index : (uint16)NVM_RESULT_CAPACITY;
}

static NVM_CODE NvM_BlockRequestType NvM_BlockReqOf(const NvM_JobType *job)
{
    NvM_BlockRequestType req = NVM_READ_BLOCK;
    if (job->multi_block && (job->multi_request == NVM_READ_ALL))
    {
        req = NVM_READ_ALL_BLOCK;
    }
    else
    {
        switch (job->operation)
        {
            case NVM_OP_WRITE:
                req = NVM_WRITE_BLOCK;
                break;
            case NVM_OP_RESTORE:
                req = NVM_RESTORE_BLOCK_DEFAULTS;
                break;
            case NVM_OP_ERASE:
                req = NVM_ERASE_NV_BLOCK;
                break;
            case NVM_OP_INVALIDATE:
                req = NVM_INVALIDATE_NV_BLOCK;
                break;
            default:
                req = NVM_READ_BLOCK;
                break;
        }
    }
    return req;
}

static NVM_CODE boolean NvM_HasDefaults(const NvM_BlockType *block)
{
    return ((block->rom != NULL_PTR) && (block->rom_block_num > 0u)) ||
        (block->init_callback != NULL_PTR);
}

static NVM_CODE uint16 NvM_ActiveSlot(const NvM_JobType *job, const NvM_BlockType *block)
{
    uint16 slot = block->slot_a;
    if (block->management == NVM_BLOCK_REDUNDANT)
    {
        if (job->phase == NVM_PHASE_REDUNDANT)
        {
            slot = block->slot_b;
        }
    }
    else if (block->management == NVM_BLOCK_DATASET)
    {
        slot = (uint16)(block->slot_a + (uint16)job->data_index);
    }
    else
    {
        /* NATIVE uses slot_a directly. */
    }
    return slot;
}

static NVM_CODE uint32 NvM_Crc(const uint8 *buffer, const NvM_BlockType *block)
{
    uint32 checksum = 0u;
    switch (block->crc_bytes)
    {
        case NVM_CRC8_WIDTH:
            checksum = (uint32)Crc_CalculateCRC8(buffer, block->length, 0u, TRUE);
            break;
        case NVM_CRC16_WIDTH:
            checksum = (uint32)Crc_CalculateCRC16(buffer, block->length, 0u, TRUE);
            break;
        case NVM_CRC32_WIDTH:
            checksum = Crc_CalculateCRC32(buffer, block->length, 0u, TRUE);
            break;
        default:
            checksum = 0u;
            break;
    }
    return checksum;
}

static NVM_CODE boolean NvM_ValidCrc(const uint8 *buffer, const NvM_BlockType *block)
{
    boolean valid = TRUE;
    if (block->crc_bytes != 0u)
    {
        uint32 stored = 0u;
        for (uint32 i = 0u; i < (uint32)block->crc_bytes; ++i)
        {
            stored |= ((uint32)buffer[(uint32)block->length + i]) << (NVM_BITS_PER_BYTE * i);
        }
        valid = (stored == NvM_Crc(buffer, block));
    }
    return valid;
}

static NVM_CODE void NvM_CopyBytes(void *dst, const void *src, uint16 length)
{
    if (length > 0u)
    {
        (void)memcpy(dst, src, (size_t)length);
    }
}

static NVM_CODE void NvM_StageWriteBuffer(
    uint8               *buffer,
    const NvM_BlockType *block,
    const void          *source)
{
    if ((const void *)buffer != source)
    {
        NvM_CopyBytes((void *)buffer, source, block->length);
    }
    if (block->crc_bytes != 0u)
    {
        const uint32 crc = NvM_Crc(buffer, block);
        for (uint32 i = 0u; i < (uint32)block->crc_bytes; ++i)
        {
            buffer[(uint32)block->length + i] = (uint8)(crc >> (NVM_BITS_PER_BYTE * i));
        }
    }
}

static NVM_CODE boolean NvM_LoadDefaults(
    const NvM_BlockType     *block,
    uint8                    rom_index,
    void                    *destination,
    NvM_InitBlockRequestType init_req)
{
    boolean ok = FALSE;
    if ((block->rom != NULL_PTR) && (rom_index < block->rom_block_num))
    {
        const uint32 offset = (uint32)rom_index * (uint32)block->length;
        NvM_CopyBytes(destination, (const void *)&block->rom[offset], block->length);
        ok = TRUE;
    }
    else if (block->init_callback != NULL_PTR)
    {
        if (block->init_callback(init_req) == E_OK)
        {
            if ((block->ram != NULL_PTR) && (destination != (void *)block->ram))
            {
                NvM_CopyBytes(destination, (const void *)block->ram, block->length);
            }
            ok = TRUE;
        }
    }
    else
    {
        /* No default data configured. */
    }
    return ok;
}

static NVM_CODE MemIf_JobResultType NvM_PollLower(const NvM_ConfigType *cfg, uint8 device)
{
    MemIf_JobResultType lower = MEMIF_JOB_PENDING;
    if (cfg->polling_mode)
    {
        lower = MemIf_GetJobResult((uint16)device);
    }
    else
    {
        NvM_LowerEventType evt = NVM_LOWER_NONE;
        SchM_Enter_NvM_NVM_STATE();
        evt = nvm_lower_event;
        if (evt != NVM_LOWER_NONE)
        {
            nvm_lower_event = NVM_LOWER_NONE;
        }
        SchM_Exit_NvM_NVM_STATE();
        if (evt == NVM_LOWER_END)
        {
            lower = MEMIF_JOB_OK;
        }
        else if (evt == NVM_LOWER_ERROR)
        {
            lower = MemIf_GetJobResult((uint16)device);
            if ((lower == MEMIF_JOB_OK) || (lower == MEMIF_JOB_PENDING))
            {
                lower = MEMIF_JOB_FAILED;
            }
        }
        else
        {
            lower = MEMIF_JOB_PENDING;
        }
    }
    return lower;
}

static NVM_CODE Std_ReturnType
NvM_SubmitLower(const NvM_ConfigType *cfg, const NvM_JobType *job, const NvM_BlockType *block)
{
    const uint16   slot   = NvM_ActiveSlot(job, block);
    uint8 *const   buf    = cfg->transfer_buffer;
    Std_ReturnType status = E_NOT_OK;
    SchM_Enter_NvM_NVM_STATE();
    nvm_lower_event = NVM_LOWER_NONE;
    SchM_Exit_NvM_NVM_STATE();
    if (job->operation == NVM_OP_READ)
    {
        if (job->phase == NVM_PHASE_REPAIR)
        {
            const void *const dst =
                (job->destination == NULL_PTR) ? (const void *)block->ram : job->destination;
            if (dst != NULL_PTR)
            {
                NvM_StageWriteBuffer(buf, block, dst);
            }
            status = MemIf_Write((uint16)block->device_index, slot, buf);
        }
        else
        {
            const uint16 total = (uint16)(block->length + (uint16)block->crc_bytes);
            status             = MemIf_Read((uint16)block->device_index, slot, 0u, buf, total);
        }
    }
    else if (job->operation == NVM_OP_WRITE)
    {
        const void *src = (job->source == NULL_PTR) ? (const void *)block->ram : job->source;
        if (job->multi_block && (job->multi_request == NVM_FIRST_INIT_ALL))
        {
            src = (const void *)buf;
        }
        NvM_StageWriteBuffer(buf, block, src);
        status = MemIf_Write((uint16)block->device_index, slot, buf);
    }
    else if (job->operation == NVM_OP_ERASE)
    {
        status = MemIf_EraseImmediateBlock((uint16)block->device_index, slot);
    }
    else if (job->operation == NVM_OP_INVALIDATE)
    {
        status = MemIf_InvalidateBlock((uint16)block->device_index, slot);
    }
    else
    {
        status = E_NOT_OK;
    }
    return status;
}

static NVM_CODE void NvM_StepReadFailure(
    NvM_JobType         *job,
    const NvM_BlockType *block,
    MemIf_JobResultType  lower,
    NvM_StepOutcomeType *out)
{
    void *const dst = (job->destination == NULL_PTR) ? (void *)block->ram : job->destination;
    const NvM_InitBlockRequestType init_req =
        job->multi_block ? NVM_INIT_READ_ALL_BLOCK : NVM_INIT_READ_BLOCK;
    if (lower == MEMIF_JOB_OK)
    {
        job->crc_failed = TRUE;
    }
    else if (lower != MEMIF_BLOCK_INVALID)
    {
        job->lower_failed = TRUE;
    }
    else
    {
        /* Explicit invalidation does not trigger retries. */
    }
    if ((lower != MEMIF_BLOCK_INVALID) && (job->retries_left > 0u))
    {
        --job->retries_left;
        job->waiting = FALSE;
    }
    else if ((block->management == NVM_BLOCK_REDUNDANT) && (job->phase == NVM_PHASE_PRIMARY))
    {
        job->copy_a_invalid = (lower == MEMIF_BLOCK_INVALID);
        job->phase          = NVM_PHASE_REDUNDANT;
        job->retries_left   = block->max_read_retries;
        job->waiting        = FALSE;
    }
    else
    {
        if (job->crc_failed)
        {
            out->dem_flags |= NVM_DEM_MASK_INT_FAIL;
        }
        if (job->lower_failed)
        {
            out->dem_flags |= NVM_DEM_MASK_REQ_FAIL;
        }
        if ((lower == MEMIF_BLOCK_INVALID) &&
            ((block->management != NVM_BLOCK_REDUNDANT) || job->copy_a_invalid))
        {
            out->result = NVM_REQ_NV_INVALIDATED;
        }
        else if ((dst != NULL_PTR) && NvM_LoadDefaults(block, 0u, dst, init_req))
        {
            out->result         = NVM_REQ_RESTORED_DEFAULTS;
            out->mark_ram_valid = (job->destination == NULL_PTR);
        }
        else
        {
            out->result = job->crc_failed ? NVM_REQ_INTEGRITY_FAILED : NVM_REQ_NOT_OK;
        }
    }
}

static NVM_CODE void NvM_StepReadRepairResult(
    NvM_JobType         *job,
    const NvM_BlockType *block,
    MemIf_JobResultType  lower,
    NvM_StepOutcomeType *out)
{
    if (lower == MEMIF_JOB_OK)
    {
        out->clear_lor = TRUE;
        out->dem_flags |=
            (uint8)(NVM_DEM_MASK_LOR_PASS | NVM_DEM_MASK_INT_PASS | NVM_DEM_MASK_REQ_PASS);
        out->result = NVM_REQ_OK;
    }
    else if (job->retries_left > 0u)
    {
        --job->retries_left;
        job->waiting = FALSE;
    }
    else
    {
        /* SWS_NvM_00546 / 00868: report loss of redundancy when online repair fails. */
        out->set_lor = TRUE;
        out->dem_flags |= (uint8)(NVM_DEM_MASK_LOR_FAIL | NVM_DEM_MASK_REQ_FAIL);
        out->result = NVM_REQ_OK;
    }
    if (out->result == NVM_REQ_OK)
    {
        out->mark_ram_valid  = (job->destination == NULL_PTR);
        out->lock_write_once = job->write_once_valid && block->write_once;
    }
}

static NVM_CODE void NvM_StepReadWait(
    const NvM_ConfigType *cfg,
    NvM_JobType          *job,
    const NvM_BlockType  *block,
    NvM_StepOutcomeType  *out)
{
    const MemIf_JobResultType lower = NvM_PollLower(cfg, block->device_index);
    if (lower == MEMIF_JOB_PENDING)
    {
        /* Lower layer still busy. */
    }
    else if (job->phase == NVM_PHASE_REPAIR)
    {
        NvM_StepReadRepairResult(job, block, lower, out);
    }
    else if ((lower == MEMIF_JOB_OK) && NvM_ValidCrc(cfg->transfer_buffer, block))
    {
        void *const dst = (job->destination == NULL_PTR) ? (void *)block->ram : job->destination;
        if (dst != NULL_PTR)
        {
            NvM_CopyBytes(dst, (const void *)cfg->transfer_buffer, block->length);
        }
        job->write_once_valid = TRUE;
        if (job->phase == NVM_PHASE_REDUNDANT)
        {
            /* SWS_NvM_00531: online repair of damaged slot_a using valid slot_b data. */
            job->phase        = NVM_PHASE_REPAIR;
            job->retries_left = block->max_write_retries;
            job->waiting      = FALSE;
        }
        else
        {
            out->mark_ram_valid  = (job->destination == NULL_PTR);
            out->lock_write_once = block->write_once;
            out->dem_flags |= (uint8)(NVM_DEM_MASK_INT_PASS | NVM_DEM_MASK_REQ_PASS);
            if (block->management == NVM_BLOCK_REDUNDANT)
            {
                out->dem_flags |= NVM_DEM_MASK_LOR_PASS;
            }
            out->result = NVM_REQ_OK;
        }
    }
    else
    {
        NvM_StepReadFailure(job, block, lower, out);
    }
}

static NVM_CODE void NvM_StepRead(
    const NvM_ConfigType *cfg,
    NvM_JobType          *job,
    const NvM_BlockType  *block,
    NvM_StepOutcomeType  *out)
{
    void *const dst = (job->destination == NULL_PTR) ? (void *)block->ram : job->destination;
    if ((block->management == NVM_BLOCK_DATASET) && (job->data_index >= block->nv_block_num))
    {
        const uint8 rom_idx = (uint8)(job->data_index - block->nv_block_num);
        if ((dst != NULL_PTR) && NvM_LoadDefaults(block, rom_idx, dst, NVM_INIT_READ_BLOCK))
        {
            out->result         = NVM_REQ_OK;
            out->mark_ram_valid = (job->destination == NULL_PTR);
        }
        else
        {
            out->result = NVM_REQ_NOT_OK;
        }
    }
    else if (!job->waiting)
    {
        if (NvM_SubmitLower(cfg, job, block) == E_OK)
        {
            job->waiting = TRUE;
        }
        else if (job->phase == NVM_PHASE_REPAIR)
        {
            NvM_StepReadRepairResult(job, block, MEMIF_JOB_FAILED, out);
        }
        else
        {
            NvM_StepReadFailure(job, block, MEMIF_JOB_FAILED, out);
        }
    }
    else
    {
        NvM_StepReadWait(cfg, job, block, out);
    }
}

static NVM_CODE void NvM_StepWriteDone(
    NvM_JobType         *job,
    const NvM_BlockType *block,
    boolean              copy_ok,
    NvM_StepOutcomeType *out)
{
    if (block->management == NVM_BLOCK_REDUNDANT)
    {
        if (job->phase == NVM_PHASE_PRIMARY)
        {
            job->copy_a_ok    = copy_ok;
            job->phase        = NVM_PHASE_REDUNDANT;
            job->retries_left = block->max_write_retries;
            job->waiting      = FALSE;
        }
        else if (job->copy_a_ok && copy_ok)
        {
            out->clear_lor = TRUE;
            out->dem_flags |= (uint8)(NVM_DEM_MASK_REQ_PASS | NVM_DEM_MASK_LOR_PASS);
            out->result = NVM_REQ_OK;
        }
        else if (job->copy_a_ok || copy_ok)
        {
            out->set_lor = TRUE;
            out->dem_flags |= (uint8)(NVM_DEM_MASK_LOR_FAIL | NVM_DEM_MASK_REQ_FAIL);
            out->result = NVM_REQ_OK;
        }
        else
        {
            out->dem_flags |= NVM_DEM_MASK_REQ_FAIL;
            out->result = NVM_REQ_NOT_OK;
        }
    }
    else if (copy_ok)
    {
        out->dem_flags |= NVM_DEM_MASK_REQ_PASS;
        out->result = NVM_REQ_OK;
    }
    else
    {
        out->dem_flags |= NVM_DEM_MASK_REQ_FAIL;
        out->result = NVM_REQ_NOT_OK;
    }
    if (out->result == NVM_REQ_OK)
    {
        if ((job->source != NULL_PTR) && (block->ram != NULL_PTR))
        {
            NvM_CopyBytes(block->ram, job->source, block->length);
        }
        out->mark_ram_valid  = (block->ram != NULL_PTR);
        out->mark_ram_clean  = TRUE;
        out->lock_write_once = block->write_once;
    }
}

static NVM_CODE void NvM_StepWrite(
    const NvM_ConfigType *cfg,
    NvM_JobType          *job,
    const NvM_BlockType  *block,
    NvM_StepOutcomeType  *out)
{
    if (!job->waiting)
    {
        if (NvM_SubmitLower(cfg, job, block) == E_OK)
        {
            job->waiting = TRUE;
        }
        else if (job->retries_left > 0u)
        {
            --job->retries_left;
        }
        else
        {
            NvM_StepWriteDone(job, block, FALSE, out);
        }
    }
    else
    {
        const MemIf_JobResultType lower = NvM_PollLower(cfg, block->device_index);
        if (lower != MEMIF_JOB_PENDING)
        {
            if (lower == MEMIF_JOB_OK)
            {
                NvM_StepWriteDone(job, block, TRUE, out);
            }
            else if (job->retries_left > 0u)
            {
                --job->retries_left;
                job->waiting = FALSE;
            }
            else
            {
                NvM_StepWriteDone(job, block, FALSE, out);
            }
        }
    }
}

static NVM_CODE void NvM_StepEraseOrInvalidate(
    const NvM_ConfigType *cfg,
    NvM_JobType          *job,
    const NvM_BlockType  *block,
    NvM_StepOutcomeType  *out)
{
    if (!job->waiting)
    {
        if (NvM_SubmitLower(cfg, job, block) == E_OK)
        {
            job->waiting = TRUE;
        }
        else
        {
            out->dem_flags |= NVM_DEM_MASK_REQ_FAIL;
            out->result = NVM_REQ_NOT_OK;
        }
    }
    else
    {
        const MemIf_JobResultType lower = NvM_PollLower(cfg, block->device_index);
        if (lower != MEMIF_JOB_PENDING)
        {
            if (lower != MEMIF_JOB_OK)
            {
                out->dem_flags |= NVM_DEM_MASK_REQ_FAIL;
                out->result = NVM_REQ_NOT_OK;
            }
            else if (
                (block->management == NVM_BLOCK_REDUNDANT) && (job->phase == NVM_PHASE_PRIMARY))
            {
                job->phase   = NVM_PHASE_REDUNDANT;
                job->waiting = FALSE;
            }
            else
            {
                out->dem_flags |= NVM_DEM_MASK_REQ_PASS;
                out->result = NVM_REQ_OK;
            }
        }
    }
}

static NVM_CODE void NvM_StepFirstInit(
    const NvM_ConfigType *cfg,
    NvM_JobType          *job,
    const NvM_BlockType  *block,
    NvM_StepOutcomeType  *out)
{
    if (!job->waiting)
    {
        if (job->operation == NVM_OP_WRITE)
        {
            if (NvM_LoadDefaults(block, 0u, cfg->transfer_buffer, NVM_INIT_FIRST_INIT_ALL))
            {
                if (block->ram != NULL_PTR)
                {
                    NvM_CopyBytes(block->ram, cfg->transfer_buffer, block->length);
                }
            }
            else
            {
                job->operation        = NVM_OP_INVALIDATE;
                job->first_init_inval = TRUE;
            }
        }
        if (NvM_SubmitLower(cfg, job, block) == E_OK)
        {
            job->waiting = TRUE;
        }
        else
        {
            job->first_init_failed = TRUE;
            out->result            = NVM_REQ_NOT_OK;
        }
    }
    else
    {
        const MemIf_JobResultType lower = NvM_PollLower(cfg, block->device_index);
        if (lower != MEMIF_JOB_PENDING)
        {
            const boolean ok = (lower == MEMIF_JOB_OK);
            if (!ok)
            {
                job->first_init_failed = TRUE;
            }
            if ((block->management == NVM_BLOCK_REDUNDANT) && (job->phase == NVM_PHASE_PRIMARY))
            {
                job->copy_a_ok = ok;
                job->phase     = NVM_PHASE_REDUNDANT;
                job->waiting   = FALSE;
            }
            else if (
                (block->management == NVM_BLOCK_DATASET) &&
                (((uint16)job->data_index + 1u) < (uint16)block->nv_block_num))
            {
                ++job->data_index;
                job->waiting = FALSE;
            }
            else if (block->management == NVM_BLOCK_REDUNDANT)
            {
                out->result =
                    (job->first_init_inval ? (job->copy_a_ok && ok) : (job->copy_a_ok || ok))
                    ? NVM_REQ_OK
                    : NVM_REQ_NOT_OK;
            }
            else
            {
                out->result = job->first_init_failed ? NVM_REQ_NOT_OK : NVM_REQ_OK;
            }
        }
    }
}

static NVM_CODE NvM_StepOutcomeType NvM_Advance(const NvM_ConfigType *cfg, NvM_JobType *job)
{
    const NvM_BlockType *const block = &cfg->blocks[job->index];
    NvM_StepOutcomeType        out   = {NVM_REQ_PENDING, 0u, FALSE, FALSE, FALSE, FALSE, FALSE};
    if (job->multi_block && (job->multi_request == NVM_FIRST_INIT_ALL))
    {
        NvM_StepFirstInit(cfg, job, block, &out);
    }
    else if (job->operation == NVM_OP_READ)
    {
        NvM_StepRead(cfg, job, block, &out);
    }
    else if (job->operation == NVM_OP_WRITE)
    {
        NvM_StepWrite(cfg, job, block, &out);
    }
    else if (job->operation == NVM_OP_RESTORE)
    {
        void *const dst = (job->destination == NULL_PTR) ? (void *)block->ram : job->destination;
        const uint8 rom_idx =
            ((block->management == NVM_BLOCK_DATASET) && (job->data_index >= block->nv_block_num))
            ? (uint8)(job->data_index - block->nv_block_num)
            : 0u;
        if ((dst != NULL_PTR) &&
            NvM_LoadDefaults(block, rom_idx, dst, NVM_INIT_RESTORE_BLOCK_DEFAULTS))
        {
            out.result         = NVM_REQ_OK;
            out.mark_ram_valid = (job->destination == NULL_PTR);
        }
        else
        {
            out.result = NVM_REQ_NOT_OK;
        }
    }
    else if ((job->operation == NVM_OP_ERASE) || (job->operation == NVM_OP_INVALIDATE))
    {
        NvM_StepEraseOrInvalidate(cfg, job, block, &out);
    }
    else
    {
        out.result = NVM_REQ_NOT_OK;
    }
    return out;
}

static NVM_CODE boolean NvM_SelectWriteAllLocked(
    const NvM_BlockType *block,
    const NvM_AdminType *admin,
    NvM_JobType         *job,
    uint8               *write_once_det)
{
    boolean selected = FALSE;
    if (block->select_write_all && (block->management != NVM_BLOCK_DATASET) &&
        (block->ram != NULL_PTR))
    {
        if (block->write_once && admin->write_once_unknown)
        {
            *write_once_det = NVM_E_WRITE_ONCE_STATUS_UNKNOWN;
        }
        else
        {
            const boolean repair_needed =
                (block->management == NVM_BLOCK_REDUNDANT) && admin->loss_of_redundancy;
            const boolean ram_ready =
                (!block->use_set_ram_block_status) || (admin->ram_valid && admin->ram_changed);
            if (repair_needed || (ram_ready && (!admin->write_protected)))
            {
                job->operation    = NVM_OP_WRITE;
                job->retries_left = block->max_write_retries;
                selected          = TRUE;
            }
        }
    }
    return selected;
}

static NVM_CODE boolean NvM_SelectMultiBlockLocked(
    NvM_MultiBlockRequestType req,
    uint16                    idx,
    NvM_JobType              *job,
    uint8                    *write_once_det)
{
    const NvM_BlockType *const block    = &nvm_cfg->blocks[idx];
    NvM_AdminType *const       admin    = &nvm_admin[idx];
    boolean                    selected = FALSE;
    *job                                = (NvM_JobType){
        NVM_OP_NONE,
        req,
        NVM_PHASE_PRIMARY,
        idx,
        NULL_PTR,
        NULL_PTR,
        0u,
        0u,
        TRUE,
        FALSE,
        FALSE,
        FALSE,
        FALSE,
        FALSE,
        FALSE,
        FALSE,
        FALSE,
        FALSE};
    if (req == NVM_READ_ALL)
    {
        if (block->select_read_all && (block->management != NVM_BLOCK_DATASET) &&
            (block->ram != NULL_PTR))
        {
            job->operation    = NVM_OP_READ;
            job->retries_left = block->max_read_retries;
            selected          = TRUE;
        }
    }
    else if (req == NVM_WRITE_ALL)
    {
        selected = NvM_SelectWriteAllLocked(block, admin, job, write_once_det);
    }
    else if (req == NVM_VALIDATE_ALL)
    {
        if (block->auto_validation && (block->ram != NULL_PTR))
        {
            admin->ram_valid   = TRUE;
            admin->ram_changed = TRUE;
            admin->result      = NVM_REQ_OK;
        }
        else
        {
            admin->result = NVM_REQ_BLOCK_SKIPPED;
        }
    }
    else if (req == NVM_FIRST_INIT_ALL)
    {
        if (block->select_first_init_all)
        {
            job->operation        = NvM_HasDefaults(block) ? NVM_OP_WRITE : NVM_OP_INVALIDATE;
            job->first_init_inval = (job->operation == NVM_OP_INVALIDATE);
            job->retries_left     = block->max_write_retries;
            selected              = TRUE;
        }
    }
    else
    {
        /* Unsupported multi-block request. */
    }
    if ((!selected) && (req != NVM_VALIDATE_ALL))
    {
        admin->result = NVM_REQ_BLOCK_SKIPPED;
    }
    return selected;
}

static NVM_CODE boolean NvM_AdvanceMultiCursorLocked(
    NvM_MultiBlockRequestType req,
    uint16                    start_idx,
    NvM_JobType              *job,
    uint8                    *write_once_det)
{
    const uint16 count = NvM_BlockCountLocked();
    boolean      found = FALSE;
    uint16       idx   = start_idx;
    while ((idx < count) && (idx < NVM_RESULT_CAPACITY) && (!found))
    {
        if (NvM_SelectMultiBlockLocked(req, idx, job, write_once_det))
        {
            found = TRUE;
        }
        else
        {
            ++idx;
        }
    }
    return found;
}

static NVM_CODE void NvM_StartQueuedMultiLocked(NvM_ClaimType *claim)
{
    const NvM_MultiBlockRequestType req   = nvm_multi_req;
    const uint16                    count = NvM_BlockCountLocked();
    nvm_multi_queued                      = FALSE;
    for (uint16 i = 0u; (i < count) && (i < NVM_RESULT_CAPACITY); ++i)
    {
        nvm_admin[i].result = NVM_REQ_PENDING;
    }
    if ((req == NVM_WRITE_ALL) && nvm_write_all_canceled)
    {
        nvm_multi_result       = NVM_REQ_CANCELED;
        nvm_write_all_canceled = FALSE;
        claim->skip_completed  = TRUE;
        claim->done_multi_req  = req;
        claim->done_multi_res  = NVM_REQ_CANCELED;
    }
    else if (!NvM_AdvanceMultiCursorLocked(req, 0u, &nvm_job, &claim->write_once_det))
    {
        nvm_multi_result      = NVM_REQ_OK;
        claim->skip_completed = TRUE;
        claim->done_multi_req = req;
        claim->done_multi_res = NVM_REQ_OK;
    }
    else
    {
        /* First selected multi-block job is ready in nvm_job. */
    }
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"

#if (NVM_API_CONFIG_CLASS >= NVM_API_CONFIG_CLASS_2)
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"
static NVM_CODE void NvM_JobFromQueue(
    const NvM_QueueEntryType *entry,
    boolean                   immediate,
    NvM_JobType              *job)
{
    const NvM_BlockType *const block = &nvm_cfg->blocks[entry->index];
    const uint8                retries =
        (entry->operation == NVM_OP_READ) ? block->max_read_retries : block->max_write_retries;
    *job = (NvM_JobType){
        entry->operation,
        NVM_READ_ALL,
        NVM_PHASE_PRIMARY,
        entry->index,
        entry->destination,
        entry->source,
        entry->data_index,
        retries,
        FALSE,
        immediate,
        FALSE,
        FALSE,
        FALSE,
        FALSE,
        FALSE,
        FALSE,
        FALSE,
        FALSE};
}

static NVM_CODE NvM_QueueEntryType NvM_PopQueueLocked(NvM_QueueEntryType *queue, uint16 *count)
{
    const NvM_QueueEntryType front      = queue[0u];
    const uint16             next_count = (uint16)(*count - 1u);
    for (uint16 i = 0u; i < next_count; ++i)
    {
        queue[i] = queue[i + 1u];
    }
    *count = next_count;
    return front;
}

static NVM_CODE boolean NvM_RemoveFromQueueLocked(
    NvM_QueueEntryType *queue,
    uint16             *count,
    uint16              idx,
    NvM_OperationType  *op_out)
{
    boolean removed = FALSE;
    uint16  pos     = 0u;
    while (pos < *count)
    {
        if (queue[pos].index == idx)
        {
            *op_out = queue[pos].operation;
            for (uint16 j = pos; (j + 1u) < *count; ++j)
            {
                queue[j] = queue[j + 1u];
            }
            --(*count);
            removed = TRUE;
            break;
        }
        ++pos;
    }
    return removed;
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"
#endif

#if (NVM_API_CONFIG_CLASS >= NVM_API_CONFIG_CLASS_2) && (NVM_JOB_PRIORITIZATION == STD_ON)
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"
static NVM_CODE void NvM_ResetQueuesLocked(void)
{
    nvm_std_count = 0u;
    nvm_imm_count = 0u;
}

static NVM_CODE void NvM_CheckPreemptLocked(NvM_ClaimType *claim)
{
    if ((nvm_imm_count > 0u) && (nvm_job.operation != NVM_OP_NONE) && (!nvm_job.immediate) &&
        (!nvm_has_suspended))
    {
        claim->cancel_lower            = nvm_job.waiting;
        claim->cancel_device           = nvm_cfg->blocks[nvm_job.index].device_index;
        nvm_suspended                  = nvm_job;
        nvm_suspended.waiting          = FALSE;
        nvm_has_suspended              = TRUE;
        const NvM_QueueEntryType entry = NvM_PopQueueLocked(nvm_imm_queue, &nvm_imm_count);
        NvM_JobFromQueue(&entry, TRUE, &nvm_job);
    }
}

static NVM_CODE boolean NvM_PopNextSingleLocked(void)
{
    boolean popped = FALSE;
    if (nvm_imm_count > 0u)
    {
        const NvM_QueueEntryType entry = NvM_PopQueueLocked(nvm_imm_queue, &nvm_imm_count);
        NvM_JobFromQueue(&entry, TRUE, &nvm_job);
        popped = TRUE;
    }
    else if (nvm_has_suspended)
    {
        nvm_job           = nvm_suspended;
        nvm_has_suspended = FALSE;
        popped            = TRUE;
    }
    else if (nvm_std_count > 0u)
    {
        const NvM_QueueEntryType entry = NvM_PopQueueLocked(nvm_std_queue, &nvm_std_count);
        NvM_JobFromQueue(&entry, FALSE, &nvm_job);
        popped = TRUE;
    }
    else
    {
        /* No single-block job waiting. */
    }
    return popped;
}

static NVM_CODE Std_ReturnType NvM_InsertStandardLocked(NvM_QueueEntryType entry)
{
    Std_ReturnType status = E_NOT_OK;
    if (nvm_std_count < NVM_SIZE_STANDARD_JOB_QUEUE)
    {
        uint16 pos = nvm_std_count;
        if (nvm_cfg->job_prioritization)
        {
            const uint8 prio = nvm_cfg->blocks[entry.index].priority;
            while ((pos > 0u) && (nvm_cfg->blocks[nvm_std_queue[pos - 1u].index].priority > prio))
            {
                nvm_std_queue[pos] = nvm_std_queue[pos - 1u];
                --pos;
            }
        }
        nvm_std_queue[pos] = entry;
        ++nvm_std_count;
        status = E_OK;
    }
    return status;
}

static NVM_CODE Std_ReturnType NvM_PushToQueueLocked(NvM_QueueEntryType entry)
{
    Std_ReturnType status  = E_NOT_OK;
    const boolean  use_imm = nvm_cfg->job_prioritization &&
        (nvm_cfg->blocks[entry.index].priority == NVM_IMMEDIATE_PRIORITY) &&
        ((entry.operation == NVM_OP_WRITE) || (entry.operation == NVM_OP_ERASE));
    if (use_imm)
    {
        if (nvm_imm_count < NVM_SIZE_IMMEDIATE_JOB_QUEUE)
        {
            nvm_imm_queue[nvm_imm_count] = entry;
            ++nvm_imm_count;
            status = E_OK;
        }
    }
    else
    {
        status = NvM_InsertStandardLocked(entry);
    }
    return status;
}

static NVM_CODE boolean NvM_CancelQueuedLocked(uint16 idx, NvM_OperationType *op_out)
{
    boolean found = NvM_RemoveFromQueueLocked(nvm_std_queue, &nvm_std_count, idx, op_out);
    if (!found)
    {
        found = NvM_RemoveFromQueueLocked(nvm_imm_queue, &nvm_imm_count, idx, op_out);
    }
    return found;
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"
#elif (NVM_API_CONFIG_CLASS >= NVM_API_CONFIG_CLASS_2)
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"
static NVM_CODE void NvM_ResetQueuesLocked(void)
{
    nvm_std_count = 0u;
}

static NVM_CODE void NvM_CheckPreemptLocked(NvM_ClaimType *claim)
{
    (void)claim;
}

static NVM_CODE boolean NvM_PopNextSingleLocked(void)
{
    boolean popped = FALSE;
    if (nvm_has_suspended)
    {
        nvm_job           = nvm_suspended;
        nvm_has_suspended = FALSE;
        popped            = TRUE;
    }
    else if (nvm_std_count > 0u)
    {
        const NvM_QueueEntryType entry = NvM_PopQueueLocked(nvm_std_queue, &nvm_std_count);
        NvM_JobFromQueue(&entry, FALSE, &nvm_job);
        popped = TRUE;
    }
    else
    {
        /* No single-block job waiting. */
    }
    return popped;
}

static NVM_CODE Std_ReturnType NvM_PushToQueueLocked(NvM_QueueEntryType entry)
{
    Std_ReturnType status = E_NOT_OK;
    if (nvm_std_count < NVM_SIZE_STANDARD_JOB_QUEUE)
    {
        nvm_std_queue[nvm_std_count] = entry;
        ++nvm_std_count;
        status = E_OK;
    }
    return status;
}

static NVM_CODE boolean NvM_CancelQueuedLocked(uint16 idx, NvM_OperationType *op_out)
{
    return NvM_RemoveFromQueueLocked(nvm_std_queue, &nvm_std_count, idx, op_out);
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"
#else
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"
static NVM_CODE void NvM_ResetQueuesLocked(void)
{
}

static NVM_CODE void NvM_CheckPreemptLocked(NvM_ClaimType *claim)
{
    (void)claim;
}

static NVM_CODE boolean NvM_PopNextSingleLocked(void)
{
    return FALSE;
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"
#endif

#if (NVM_API_CONFIG_CLASS >= NVM_API_CONFIG_CLASS_2)
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"
static NVM_CODE uint8 NvM_ValidateSingleLocked(
    uint16            idx,
    NvM_OperationType op,
    const void       *dst,
    const void       *src,
    boolean           pram_only,
    boolean          *emit_wprot_dem)
{
    const NvM_BlockType *const block = &nvm_cfg->blocks[idx];
    const NvM_AdminType *const admin = &nvm_admin[idx];
    const boolean              is_write_like =
        (op == NVM_OP_WRITE) || (op == NVM_OP_ERASE) || (op == NVM_OP_INVALIDATE);
    const boolean dataset_rom =
        (block->management == NVM_BLOCK_DATASET) && (admin->data_index >= block->nv_block_num);
    uint8 error = 0u;
    if (admin->result == NVM_REQ_PENDING)
    {
        error = NVM_E_BLOCK_PENDING;
    }
    else if (
        ((op == NVM_OP_READ) || (op == NVM_OP_RESTORE)) && (dst == NULL_PTR) &&
        (block->ram == NULL_PTR))
    {
        error = NVM_E_PARAM_DATA;
    }
    else if ((op == NVM_OP_WRITE) && (src == NULL_PTR) && (block->ram == NULL_PTR))
    {
        error = NVM_E_PARAM_DATA;
    }
    else if (pram_only && (block->ram == NULL_PTR))
    {
        error = NVM_E_PARAM_DATA;
    }
    else if ((op == NVM_OP_RESTORE) && (!NvM_HasDefaults(block)))
    {
        error = NVM_E_BLOCK_WITHOUT_DEFAULTS;
    }
    else if ((op == NVM_OP_ERASE) && (block->priority != NVM_IMMEDIATE_PRIORITY))
    {
        error = NVM_E_BLOCK_CONFIG;
    }
    else if (is_write_like && block->write_once && admin->write_once_unknown)
    {
        error = NVM_E_WRITE_ONCE_STATUS_UNKNOWN;
    }
    else if (is_write_like && (admin->write_protected || dataset_rom))
    {
        error           = NVM_E_WRITE_PROTECTED;
        *emit_wprot_dem = TRUE;
    }
    else
    {
        /* Valid admission. */
    }
    return error;
}

static NVM_CODE Std_ReturnType NvM_PushSingleLocked(uint16 idx, NvM_QueueEntryType entry)
{
    const Std_ReturnType status = NvM_PushToQueueLocked(entry);
    if (status == E_OK)
    {
        nvm_admin[idx].result = NVM_REQ_PENDING;
        if (((entry.operation == NVM_OP_READ) || (entry.operation == NVM_OP_RESTORE)) &&
            (entry.destination == NULL_PTR))
        {
            nvm_admin[idx].ram_valid   = FALSE;
            nvm_admin[idx].ram_changed = FALSE;
        }
    }
    return status;
}

static NVM_CODE Std_ReturnType NvM_EnqueueSingle(
    uint8             api,
    NvM_BlockIdType   id,
    NvM_OperationType op,
    void             *dst,
    const void       *src,
    boolean           pram_only)
{
    Std_ReturnType    status         = E_NOT_OK;
    uint8             error          = 0u;
    boolean           emit_wprot_dem = FALSE;
    NvM_DemEventsType dem_copy       = {NULL_PTR, 0u, 0u, 0u, 0u};
    SchM_Enter_NvM_NVM_STATE();
    if ((!nvm_initialized) || (nvm_cfg == NULL_PTR))
    {
        error = NVM_E_UNINIT;
    }
    else
    {
        const uint16 idx = NvM_FindLocked(id);
        if (idx >= NVM_RESULT_CAPACITY)
        {
            error = NVM_E_PARAM_BLOCK_ID;
        }
        else
        {
            error = NvM_ValidateSingleLocked(idx, op, dst, src, pram_only, &emit_wprot_dem);
            if (emit_wprot_dem)
            {
                dem_copy = nvm_cfg->dem;
            }
            if (error == 0u)
            {
                const NvM_QueueEntryType entry = {op, idx, dst, src, nvm_admin[idx].data_index};
                status                         = NvM_PushSingleLocked(idx, entry);
                if (status != E_OK)
                {
                    error = NVM_E_QUEUE_FULL;
                }
            }
        }
    }
    SchM_Exit_NvM_NVM_STATE();
    if (emit_wprot_dem)
    {
        NvM_EmitDemMask(&dem_copy, NVM_DEM_MASK_WPROT);
    }
    if (error == NVM_E_QUEUE_FULL)
    {
        (void)Det_ReportRuntimeError(NVM_MODULE_ID, 0u, api, error);
    }
    else
    {
        NvM_ReportDet(api, error);
    }
    return status;
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"
#endif

#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"

static NVM_CODE NvM_ClaimType NvM_Claim(void)
{
    NvM_ClaimType claim = {
        {NVM_OP_NONE,
         NVM_READ_ALL,
         NVM_PHASE_PRIMARY,
         0u,
         NULL_PTR,
         NULL_PTR,
         0u,
         0u,
         FALSE,
         FALSE,
         FALSE,
         FALSE,
         FALSE,
         FALSE,
         FALSE,
         FALSE,
         FALSE,
         FALSE},
        FALSE,
        0u,
        0u,
        FALSE,
        NVM_READ_ALL,
        NVM_REQ_OK};
    SchM_Enter_NvM_NVM_STATE();
    if (nvm_initialized && (!nvm_running) && (nvm_cfg != NULL_PTR))
    {
        NvM_CheckPreemptLocked(&claim);
        if (nvm_job.operation == NVM_OP_NONE)
        {
            if (!NvM_PopNextSingleLocked() && nvm_multi_queued)
            {
                NvM_StartQueuedMultiLocked(&claim);
            }
        }
        claim.job   = nvm_job;
        nvm_running = (claim.job.operation != NVM_OP_NONE);
    }
    SchM_Exit_NvM_NVM_STATE();
    return claim;
}

static NVM_CODE void NvM_QueueMulti(uint8 api, NvM_MultiBlockRequestType req)
{
    uint8 error = 0u;
    SchM_Enter_NvM_NVM_STATE();
    if (!nvm_initialized)
    {
        error = NVM_E_UNINIT;
    }
    else if (nvm_multi_result == NVM_REQ_PENDING)
    {
        error = NVM_E_BLOCK_PENDING;
    }
    else if (NvM_BlockCountLocked() != 0u)
    {
        nvm_multi_result = NVM_REQ_PENDING;
        nvm_multi_failed = FALSE;
        nvm_multi_req    = req;
        nvm_multi_queued = TRUE;
        if (req == NVM_WRITE_ALL)
        {
            nvm_write_all_canceled = FALSE;
        }
    }
    else
    {
        /* Zero configured blocks: multi-block remains NVM_REQ_OK. */
    }
    SchM_Exit_NvM_NVM_STATE();
    NvM_ReportDet(api, error);
}

static NVM_CODE void NvM_ApplyAdminOutcomeLocked(uint16 idx, const NvM_StepOutcomeType *out)
{
    NvM_AdminType *const admin = &nvm_admin[idx];
    admin->result              = out->result;
    if (out->set_lor)
    {
        admin->loss_of_redundancy = TRUE;
    }
    if (out->clear_lor)
    {
        admin->loss_of_redundancy = FALSE;
    }
    if (out->mark_ram_valid)
    {
        admin->ram_valid = TRUE;
    }
    if (out->mark_ram_clean)
    {
        admin->ram_changed = FALSE;
    }
    if (out->lock_write_once)
    {
        admin->write_once_unknown = FALSE;
        admin->write_protected    = TRUE;
    }
}

static NVM_CODE NvM_CommitNotifyType
NvM_CommitOutcome(NvM_JobType *job, const NvM_StepOutcomeType *out)
{
    NvM_CommitNotifyType notify =
        {NULL_PTR, NVM_READ_BLOCK, NULL_PTR, NVM_READ_ALL, NVM_REQ_OK, 0u};
    SchM_Enter_NvM_NVM_STATE();
    if (out->result != NVM_REQ_PENDING)
    {
        NvM_ApplyAdminOutcomeLocked(job->index, out);
        notify.single_cb  = nvm_cfg->blocks[job->index].single_callback;
        notify.single_req = NvM_BlockReqOf(job);
        if (job->multi_block)
        {
            const NvM_MultiBlockRequestType req = job->multi_request;
            nvm_multi_failed                    = nvm_multi_failed || (out->result != NVM_REQ_OK);
            if ((req == NVM_WRITE_ALL) && nvm_write_all_canceled)
            {
                nvm_multi_result       = NVM_REQ_CANCELED;
                nvm_write_all_canceled = FALSE;
                notify.multi_cb        = nvm_cfg->multi_callback;
                notify.multi_req       = req;
                notify.multi_res       = NVM_REQ_CANCELED;
                job->operation         = NVM_OP_NONE;
            }
            else if (!NvM_AdvanceMultiCursorLocked(
                         req,
                         (uint16)(job->index + 1u),
                         job,
                         &notify.write_once_det))
            {
                nvm_multi_result = nvm_multi_failed ? NVM_REQ_NOT_OK : NVM_REQ_OK;
                notify.multi_cb  = nvm_cfg->multi_callback;
                notify.multi_req = req;
                notify.multi_res = nvm_multi_result;
                job->operation   = NVM_OP_NONE;
            }
            else
            {
                /* Next multi-block descriptor selected into job. */
            }
        }
        else
        {
            job->operation = NVM_OP_NONE;
        }
    }
    nvm_job     = *job;
    nvm_running = FALSE;
    SchM_Exit_NvM_NVM_STATE();
    return notify;
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"

NVM_CODE void NvM_Init(const NvM_ConfigType *ConfigPtr)
{
    const NvM_ConfigType *const selected = (ConfigPtr == NULL_PTR) ? &NvM_Config : ConfigPtr;
    SchM_Enter_NvM_NVM_STATE();
    if ((selected != NULL_PTR) && (selected->block_count <= NVM_RESULT_CAPACITY) &&
        ((selected->block_count == 0u) ||
         ((selected->blocks != NULL_PTR) && (selected->transfer_buffer != NULL_PTR))))
    {
        nvm_cfg                = selected;
        nvm_initialized        = TRUE;
        nvm_running            = FALSE;
        nvm_has_suspended      = FALSE;
        nvm_lower_event        = NVM_LOWER_NONE;
        nvm_multi_queued       = FALSE;
        nvm_multi_failed       = FALSE;
        nvm_write_all_canceled = FALSE;
        nvm_multi_result       = NVM_REQ_OK;
        NvM_ResetQueuesLocked();
        nvm_job.operation       = NVM_OP_NONE;
        nvm_suspended.operation = NVM_OP_NONE;
        for (uint16 i = 0u; i < NVM_RESULT_CAPACITY; ++i)
        {
            const boolean valid_blk = i < selected->block_count;
            nvm_admin[i]            = (NvM_AdminType){
                NVM_REQ_OK,
                0u,
                valid_blk ? selected->blocks[i].write_prot : FALSE,
                valid_blk ? selected->blocks[i].write_once : FALSE,
                FALSE,
                FALSE,
                FALSE};
        }
    }
    SchM_Exit_NvM_NVM_STATE();
}

NVM_CODE Std_ReturnType
NvM_GetErrorStatus(NvM_BlockIdType BlockId, NvM_RequestResultType *RequestResultPtr)
{
    Std_ReturnType status = E_NOT_OK;
    uint8          error  = 0u;
    SchM_Enter_NvM_NVM_STATE();
    if ((!nvm_initialized) || (nvm_cfg == NULL_PTR))
    {
        error = NVM_E_UNINIT;
    }
    else
    {
        const uint16 idx = NvM_FindLocked(BlockId);
        if ((BlockId != NVM_MULTI_BLOCK_ID) && (idx >= NVM_RESULT_CAPACITY))
        {
            error = NVM_E_PARAM_BLOCK_ID;
        }
        else if (RequestResultPtr == NULL_PTR)
        {
            error = NVM_E_PARAM_DATA;
        }
        else
        {
            *RequestResultPtr =
                (BlockId == NVM_MULTI_BLOCK_ID) ? nvm_multi_result : nvm_admin[idx].result;
            status = E_OK;
        }
    }
    SchM_Exit_NvM_NVM_STATE();
    NvM_ReportDet(NVM_API_GET_ERROR_STATUS, error);
    return status;
}

NVM_CODE void NvM_ReadAll(void)
{
    NvM_QueueMulti(NVM_API_READ_ALL, NVM_READ_ALL);
}

NVM_CODE void NvM_WriteAll(void)
{
    NvM_QueueMulti(NVM_API_WRITE_ALL, NVM_WRITE_ALL);
}

NVM_CODE void NvM_CancelWriteAll(void)
{
    uint8                      error = 0u;
    NvM_MultiBlockCallbackType cb    = NULL_PTR;
    SchM_Enter_NvM_NVM_STATE();
    if (!nvm_initialized)
    {
        error = NVM_E_UNINIT;
    }
    else if (nvm_multi_queued && (nvm_multi_req == NVM_WRITE_ALL))
    {
        nvm_multi_queued = FALSE;
        nvm_multi_result = NVM_REQ_CANCELED;
        if (nvm_cfg != NULL_PTR)
        {
            cb = nvm_cfg->multi_callback;
        }
    }
    else if (
        (nvm_job.operation != NVM_OP_NONE) && nvm_job.multi_block &&
        (nvm_job.multi_request == NVM_WRITE_ALL))
    {
        nvm_write_all_canceled = TRUE;
    }
    else if (
        nvm_has_suspended && nvm_suspended.multi_block &&
        (nvm_suspended.multi_request == NVM_WRITE_ALL))
    {
        nvm_write_all_canceled = TRUE;
    }
    else
    {
        /* No active or queued WriteAll to cancel. */
    }
    SchM_Exit_NvM_NVM_STATE();
    NvM_ReportDet(NVM_API_CANCEL_WRITE_ALL, error);
    if (cb != NULL_PTR)
    {
        cb(NVM_WRITE_ALL, NVM_REQ_CANCELED);
    }
}

NVM_CODE void NvM_JobEndNotification(void)
{
    SchM_Enter_NvM_NVM_STATE();
    if (nvm_initialized)
    {
        nvm_lower_event = NVM_LOWER_END;
    }
    SchM_Exit_NvM_NVM_STATE();
}

NVM_CODE void NvM_JobErrorNotification(void)
{
    SchM_Enter_NvM_NVM_STATE();
    if (nvm_initialized)
    {
        nvm_lower_event = NVM_LOWER_ERROR;
    }
    SchM_Exit_NvM_NVM_STATE();
}

NVM_CODE void NvM_MainFunction(void)
{
    NvM_ClaimType claim = NvM_Claim();
    if (claim.write_once_det != 0u)
    {
        NvM_ReportDet(NVM_API_WRITE_ALL, claim.write_once_det);
    }
    if (claim.skip_completed)
    {
        const NvM_MultiBlockCallbackType cb =
            (nvm_cfg != NULL_PTR) ? nvm_cfg->multi_callback : NULL_PTR;
        if (cb != NULL_PTR)
        {
            cb(claim.done_multi_req, claim.done_multi_res);
        }
    }
    else if (claim.job.operation != NVM_OP_NONE)
    {
        if (claim.cancel_lower)
        {
            MemIf_Cancel((uint16)claim.cancel_device);
        }
        const NvM_StepOutcomeType  out    = NvM_Advance(nvm_cfg, &claim.job);
        const NvM_CommitNotifyType notify = NvM_CommitOutcome(&claim.job, &out);
        if (notify.write_once_det != 0u)
        {
            NvM_ReportDet(NVM_API_WRITE_ALL, notify.write_once_det);
        }
        if (out.dem_flags != 0u)
        {
            NvM_EmitDemMask(&nvm_cfg->dem, out.dem_flags);
        }
        if ((out.result != NVM_REQ_PENDING) && (notify.single_cb != NULL_PTR))
        {
            (void)notify.single_cb(notify.single_req, out.result);
        }
        if (notify.multi_cb != NULL_PTR)
        {
            notify.multi_cb(notify.multi_req, notify.multi_res);
        }
    }
    else
    {
        /* Idle. */
    }
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"

#if (NVM_SET_RAM_BLOCK_STATUS_API == STD_ON)
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"
NVM_CODE Std_ReturnType NvM_SetRamBlockStatus(NvM_BlockIdType BlockId, boolean BlockChanged)
{
    Std_ReturnType status = E_NOT_OK;
    uint8          error  = 0u;
    SchM_Enter_NvM_NVM_STATE();
    if ((!nvm_initialized) || (nvm_cfg == NULL_PTR))
    {
        error = NVM_E_UNINIT;
    }
    else
    {
        const uint16 idx = NvM_FindLocked(BlockId);
        if (idx >= NVM_RESULT_CAPACITY)
        {
            error = NVM_E_PARAM_BLOCK_ID;
        }
        else if (nvm_admin[idx].result == NVM_REQ_PENDING)
        {
            error = NVM_E_BLOCK_PENDING;
        }
        else
        {
            if (nvm_cfg->blocks[idx].use_set_ram_block_status &&
                (nvm_cfg->blocks[idx].ram != NULL_PTR))
            {
                nvm_admin[idx].ram_valid   = BlockChanged;
                nvm_admin[idx].ram_changed = BlockChanged;
            }
            status = E_OK;
        }
    }
    SchM_Exit_NvM_NVM_STATE();
    NvM_ReportDet(NVM_API_SET_RAM_BLOCK_STATUS, error);
    return status;
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"
#endif

#if (NVM_API_CONFIG_CLASS >= NVM_API_CONFIG_CLASS_2)
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"
NVM_CODE Std_ReturnType NvM_SetDataIndex(NvM_BlockIdType BlockId, uint8 DataIndex)
{
    Std_ReturnType status = E_NOT_OK;
    uint8          error  = 0u;
    SchM_Enter_NvM_NVM_STATE();
    if ((!nvm_initialized) || (nvm_cfg == NULL_PTR))
    {
        error = NVM_E_UNINIT;
    }
    else
    {
        const uint16 idx = NvM_FindLocked(BlockId);
        if (idx >= NVM_RESULT_CAPACITY)
        {
            error = NVM_E_PARAM_BLOCK_ID;
        }
        else if (nvm_admin[idx].result == NVM_REQ_PENDING)
        {
            error = NVM_E_BLOCK_PENDING;
        }
        else if (nvm_cfg->blocks[idx].management != NVM_BLOCK_DATASET)
        {
            /* SWS_NvM_00264: non-dataset returns E_NOT_OK without side effects. */
        }
        else
        {
            const uint16 total = (uint16)nvm_cfg->blocks[idx].nv_block_num +
                (uint16)nvm_cfg->blocks[idx].rom_block_num;
            if ((uint16)DataIndex >= total)
            {
                error = NVM_E_PARAM_BLOCK_DATA_IDX;
            }
            else
            {
                nvm_admin[idx].data_index = DataIndex;
                status                    = E_OK;
            }
        }
    }
    SchM_Exit_NvM_NVM_STATE();
    NvM_ReportDet(NVM_API_SET_DATA_INDEX, error);
    return status;
}

NVM_CODE Std_ReturnType NvM_GetDataIndex(NvM_BlockIdType BlockId, uint8 *DataIndexPtr)
{
    Std_ReturnType status = E_NOT_OK;
    uint8          error  = 0u;
    SchM_Enter_NvM_NVM_STATE();
    if ((!nvm_initialized) || (nvm_cfg == NULL_PTR))
    {
        error = NVM_E_UNINIT;
    }
    else
    {
        const uint16 idx = NvM_FindLocked(BlockId);
        if (idx >= NVM_RESULT_CAPACITY)
        {
            error = NVM_E_PARAM_BLOCK_ID;
        }
        else if (DataIndexPtr == NULL_PTR)
        {
            error = NVM_E_PARAM_DATA;
        }
        else if (nvm_cfg->blocks[idx].management != NVM_BLOCK_DATASET)
        {
            *DataIndexPtr = 0u;
        }
        else
        {
            *DataIndexPtr = nvm_admin[idx].data_index;
            status        = E_OK;
        }
    }
    SchM_Exit_NvM_NVM_STATE();
    NvM_ReportDet(NVM_API_GET_DATA_INDEX, error);
    return status;
}

NVM_CODE Std_ReturnType NvM_ReadBlock(NvM_BlockIdType BlockId, void *DstPtr)
{
    return NvM_EnqueueSingle(NVM_API_READ_BLOCK, BlockId, NVM_OP_READ, DstPtr, NULL_PTR, FALSE);
}

NVM_CODE Std_ReturnType NvM_WriteBlock(NvM_BlockIdType BlockId, const void *SrcPtr)
{
    return NvM_EnqueueSingle(NVM_API_WRITE_BLOCK, BlockId, NVM_OP_WRITE, NULL_PTR, SrcPtr, FALSE);
}

NVM_CODE Std_ReturnType NvM_RestoreBlockDefaults(NvM_BlockIdType BlockId, void *DstPtr)
{
    return NvM_EnqueueSingle(
        NVM_API_RESTORE_BLOCK_DEFAULTS,
        BlockId,
        NVM_OP_RESTORE,
        DstPtr,
        NULL_PTR,
        FALSE);
}

NVM_CODE Std_ReturnType NvM_ReadPRAMBlock(NvM_BlockIdType BlockId)
{
    return NvM_EnqueueSingle(
        NVM_API_READ_PRAM_BLOCK,
        BlockId,
        NVM_OP_READ,
        NULL_PTR,
        NULL_PTR,
        TRUE);
}

NVM_CODE Std_ReturnType NvM_WritePRAMBlock(NvM_BlockIdType BlockId)
{
    return NvM_EnqueueSingle(
        NVM_API_WRITE_PRAM_BLOCK,
        BlockId,
        NVM_OP_WRITE,
        NULL_PTR,
        NULL_PTR,
        TRUE);
}

NVM_CODE Std_ReturnType NvM_RestorePRAMBlockDefaults(NvM_BlockIdType BlockId)
{
    return NvM_EnqueueSingle(
        NVM_API_RESTORE_PRAM_BLOCK_DEFAULTS,
        BlockId,
        NVM_OP_RESTORE,
        NULL_PTR,
        NULL_PTR,
        TRUE);
}

NVM_CODE Std_ReturnType NvM_CancelJobs(NvM_BlockIdType BlockId)
{
    Std_ReturnType              status     = E_NOT_OK;
    uint8                       error      = 0u;
    NvM_SingleBlockCallbackType cb         = NULL_PTR;
    NvM_OperationType           removed_op = NVM_OP_NONE;
    SchM_Enter_NvM_NVM_STATE();
    if ((!nvm_initialized) || (nvm_cfg == NULL_PTR))
    {
        error = NVM_E_UNINIT;
    }
    else
    {
        const uint16 idx = NvM_FindLocked(BlockId);
        if (idx >= NVM_RESULT_CAPACITY)
        {
            error = NVM_E_PARAM_BLOCK_ID;
        }
        else if (NvM_CancelQueuedLocked(idx, &removed_op))
        {
            nvm_admin[idx].result = NVM_REQ_CANCELED;
            cb                    = nvm_cfg->blocks[idx].single_callback;
            status                = E_OK;
        }
        else
        {
            /* Not queued. */
        }
    }
    SchM_Exit_NvM_NVM_STATE();
    NvM_ReportDet(NVM_API_CANCEL_JOBS, error);
    if ((status == E_OK) && (cb != NULL_PTR))
    {
        const NvM_JobType tmp = {
            removed_op,
            NVM_READ_ALL,
            NVM_PHASE_PRIMARY,
            0u,
            NULL_PTR,
            NULL_PTR,
            0u,
            0u,
            FALSE,
            FALSE,
            FALSE,
            FALSE,
            FALSE,
            FALSE,
            FALSE,
            FALSE,
            FALSE,
            FALSE};
        (void)cb(NvM_BlockReqOf(&tmp), NVM_REQ_CANCELED);
    }
    return status;
}

NVM_CODE void NvM_ValidateAll(void)
{
    NvM_QueueMulti(NVM_API_VALIDATE_ALL, NVM_VALIDATE_ALL);
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"
#endif

#if (NVM_API_CONFIG_CLASS == NVM_API_CONFIG_CLASS_3)
#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"
NVM_CODE Std_ReturnType NvM_SetBlockProtection(NvM_BlockIdType BlockId, boolean ProtectionEnabled)
{
    Std_ReturnType status = E_NOT_OK;
    uint8          error  = 0u;
    SchM_Enter_NvM_NVM_STATE();
    if ((!nvm_initialized) || (nvm_cfg == NULL_PTR))
    {
        error = NVM_E_UNINIT;
    }
    else
    {
        const uint16 idx = NvM_FindLocked(BlockId);
        if (idx >= NVM_RESULT_CAPACITY)
        {
            error = NVM_E_PARAM_BLOCK_ID;
        }
        else if (nvm_admin[idx].result == NVM_REQ_PENDING)
        {
            error = NVM_E_BLOCK_PENDING;
        }
        else if (nvm_cfg->blocks[idx].write_once)
        {
            error = NVM_E_BLOCK_CONFIG;
        }
        else
        {
            nvm_admin[idx].write_protected = ProtectionEnabled;
            status                         = E_OK;
        }
    }
    SchM_Exit_NvM_NVM_STATE();
    NvM_ReportDet(NVM_API_SET_BLOCK_PROTECTION, error);
    return status;
}

NVM_CODE Std_ReturnType NvM_EraseNvBlock(NvM_BlockIdType BlockId)
{
    return NvM_EnqueueSingle(
        NVM_API_ERASE_NV_BLOCK,
        BlockId,
        NVM_OP_ERASE,
        NULL_PTR,
        NULL_PTR,
        FALSE);
}

NVM_CODE Std_ReturnType NvM_InvalidateNvBlock(NvM_BlockIdType BlockId)
{
    return NvM_EnqueueSingle(
        NVM_API_INVALIDATE_NV_BLOCK,
        BlockId,
        NVM_OP_INVALIDATE,
        NULL_PTR,
        NULL_PTR,
        FALSE);
}

NVM_CODE void NvM_FirstInitAll(void)
{
    NvM_QueueMulti(NVM_API_FIRST_INIT_ALL, NVM_FIRST_INIT_ALL);
}
#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"
#endif
