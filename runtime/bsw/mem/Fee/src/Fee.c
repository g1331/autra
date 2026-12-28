/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Fee.c
 *  @module    Fee  (BSW / Memory)
 *  @brief     Asynchronous, dual-bank flash EEPROM emulation over the MemAcc
 *             service (R24-11). FEE_STATE protects job admission and lower
 *             notification state; MainFunction owns the engine.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Fee.h"
#include "Fee_Cfg.h"
#include "MemAcc.h"
#include "MemAcc_Cfg.h"
#include "Det.h"
#include "SchM_Fee.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FEE_AR_RELEASE_MAJOR_VERSION) || !defined(FEE_AR_RELEASE_MINOR_VERSION)
#error "Fee.c -> Fee.h: missing AUTOSAR release"
#elif (FEE_AR_RELEASE_MAJOR_VERSION != 4U) || (FEE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.c -> Fee.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMACC_AR_RELEASE_MAJOR_VERSION) || !defined(MEMACC_AR_RELEASE_MINOR_VERSION)
#error "Fee.c -> MemAcc.h: missing AUTOSAR release"
#elif (MEMACC_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMACC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.c -> MemAcc.h: incompatible AUTOSAR release"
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

/* ============================================================================
 *  [03] PRIVATE MACROS
 * ============================================================================ */

#define FEE_API_INIT                  0x00u
#define FEE_API_READ                  0x02u
#define FEE_API_WRITE                 0x03u
#define FEE_API_CANCEL                0x04u
#define FEE_API_GET_JOB_RESULT        0x06u
#define FEE_API_INVALIDATE_BLOCK      0x07u
#define FEE_API_ERASE_IMMEDIATE_BLOCK 0x09u

/* Metadata is five little-endian words: magic, two fields and their complements.
 * The bank metadata marks RECEIVING. A separate all-zero page publishes ACTIVE.
 * Records have the same metadata shape, then padded data, then a separate all-zero page.
 */
#define FEE_META_BYTES    20u
#define FEE_BANK_MAGIC    0x31454546u
#define FEE_RECORD_MAGIC  0x31434552u
#define FEE_ERASED_BYTE   0xFFu
#define FEE_NO_BANK       2u
#define FEE_INDEX_MISSING 0u
#define FEE_INDEX_INVALID 0xFFFFFFFFu
#define FEE_BLOCK_NO_MAX  0xFFFFu

/* ============================================================================
 *  [04] PRIVATE TYPES
 * ============================================================================ */

typedef enum
{
    FEE_IDLE,
    FEE_READ,
    FEE_WRITE,
    FEE_INVALIDATE,
    FEE_ERASE_IMMEDIATE
} Fee_OperationType;

typedef struct
{
    uint16            index;       /**< Configured block index once the request is admitted. */
    uint8            *destination; /**< Read buffer, valid through completion of FEE_READ. */
    const uint8      *source;      /**< Write buffer for FEE_WRITE; NULL for invalidation/erase. */
    uint16            offset;      /**< Byte offset used only for FEE_READ. */
    uint16            length;      /**< Byte count used only for FEE_READ. */
    Fee_OperationType operation;
} Fee_JobType;

typedef enum
{
    FEE_PROBE_BANK,
    FEE_SELECT_BANK,
    FEE_CHECK_STANDBY,
    FEE_PREPARE_BANK,
    FEE_PREPARED_BANK,
    FEE_SCAN_HEADER,
    FEE_SCAN_RECORD,
    FEE_SCAN_COMMIT,
    FEE_SCAN_TAIL,
    FEE_READY,
    FEE_DRAIN_CANCEL, /**< Wait for the previous transfer to release the address area and buffer. */
    FEE_CHECK_EQUAL,
    FEE_COPY_NEXT,
    FEE_PROGRAM_PAYLOAD,
    FEE_WRITE_PAYLOAD,
    FEE_WRITE_COMMIT,
    FEE_RECORD_DONE,
    FEE_PUBLISH_BANK,
    FEE_BANK_PUBLISHED,
    FEE_ROTATION_DONE,
    FEE_READ_DONE,
    FEE_FAILED
} Fee_PhaseType;

typedef struct
{
    Fee_PhaseType phase;
    boolean       running;       /**< MainFunction ownership, protected by FEE_STATE. */
    boolean       waiting;       /**< MemAcc owns the shared transfer while this is set. */
    boolean       scanning;      /**< Standby preparation leads to scan instead of transfer. */
    boolean       copying;       /**< Current record is a live/tombstone copy from the old bank. */
    uint8         active;        /**< Authoritative bank, or FEE_NO_BANK until first activation. */
    uint8         target;        /**< Bank being probed, prepared or written. */
    uint32        sequence;      /**< Active generation, incremented modulo 2^32 on rotation. */
    uint32        sequence_0;    /**< Bank 0 generation, valid when bank_0_active is set. */
    boolean       bank_0_active; /**< Bank 0 metadata and its activation marker both validated. */
    uint32        cursor;        /**< Next record address in the bank being scanned or written. */
    uint16        copy_index;    /**< Next configured block to consider for GC. */
    uint16        record;        /**< Index of the record currently being scanned or programmed. */
    uint32        length;        /**< Current record payload length, zero for an invalidation. */
} Fee_EngineType;

/* ============================================================================
 *  [05] PRIVATE DATA
 * ============================================================================ */

#define FEE_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Fee_MemMap.h"
static const Fee_ConfigType *fee_config FEE_SEC_VAR_CLEARED;   /**< Borrowed until the next Init. */
static Fee_JobType           fee_job FEE_SEC_VAR_CLEARED;      /**< Admission and buffer ownership under FEE_STATE. */
static MemIf_JobResultType   fee_result FEE_SEC_VAR_CLEARED;   /**< Last upper job result, under FEE_STATE. */
static boolean               fee_starting FEE_SEC_VAR_CLEARED; /**< Startup in progress, under FEE_STATE. */
static boolean              fee_notified FEE_SEC_VAR_CLEARED; /**< Lower completion callback latched under FEE_STATE. */
static MemAcc_JobResultType fee_notified_result
    FEE_SEC_VAR_CLEARED;                              /**< Latched MemAcc completion result under FEE_STATE. */
static Fee_EngineType fee_engine FEE_SEC_VAR_CLEARED; /**< Engine state owned by MainFunction. */
#define FEE_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Fee_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Fee.c -> Fee_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.c -> Fee_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [06] PRIVATE FUNCTIONS
 * ============================================================================ */

#if (FEE_DEV_ERROR_DETECT == STD_ON)
#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"
static FEE_SEC_CODE void
Fee_ReportDevError(uint8 api, uint8 error)
{
    (void)Det_ReportError(FEE_MODULE_ID, 0u, api, error);
}
#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"
#else
#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"
static FEE_SEC_CODE void
Fee_ReportDevError(uint8 api, uint8 error)
{
    (void)api;
    (void)error;
}
#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"
#endif

#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"

static FEE_SEC_CODE uint32
Fee_Align(uint32 bytes, uint32 page)
{
    return ((bytes + page - 1u) / page) * page;
}

static FEE_SEC_CODE uint32
Fee_RecordSize(const Fee_ConfigType *config, uint32 length)
{
    const uint32 page = config->page_size;
    return Fee_Align(FEE_META_BYTES, page) + Fee_Align(length, page) + page;
}

static FEE_SEC_CODE uint16
Fee_Find(const Fee_ConfigType *config, uint32 number)
{
    uint16 index = 0u;
    while ((index < config->count) && ((uint32)config->blocks[index].number != number))
    {
        ++index;
    }
    return index;
}

static FEE_SEC_CODE boolean
Fee_BlocksValid(const Fee_ConfigType *config)
{
    const uint32 header  = Fee_RecordSize(config, 0u);
    uint32       live    = header;
    uint32       largest = 0u;
    boolean      valid   = (header <= config->bank_size) && (header <= config->buffer_size);
    for (uint16 i = 0u; (i < config->count) && valid; ++i)
    {
        const uint16 num    = config->blocks[i].number;
        const uint32 length = config->blocks[i].length;
        const uint32 bytes  = Fee_RecordSize(config, length);
        valid = (num != 0u) && (num != FEE_BLOCK_NO_MAX) && (length != 0u) && (bytes <= (config->bank_size - live)) &&
            (Fee_Align(length, config->page_size) <= config->buffer_size);
        for (uint16 j = 0u; (j < i) && valid; ++j)
        {
            valid = config->blocks[j].number != num;
        }
        if (valid)
        {
            live += bytes;
            if (bytes > largest)
            {
                largest = bytes;
            }
        }
    }
    return valid && (largest <= (config->bank_size - live));
}

static FEE_SEC_CODE uint8
Fee_CheckConfig(const Fee_ConfigType *config)
{
    uint8 error = 0u;
    if ((config == NULL_PTR) || (config->blocks == NULL_PTR) || (config->index == NULL_PTR) ||
        (config->buffer == NULL_PTR))
    {
        error = FEE_E_PARAM_POINTER;
    }
    else if (
        (config->count == 0u) || (config->page_size == 0u) || (config->page_size > 0xFFFFu) ||
        (config->sector_size == 0u) || ((config->sector_size % config->page_size) != 0u) ||
        ((config->base % config->sector_size) != 0u) || ((config->bank_size % config->sector_size) != 0u) ||
        (config->bank_size > ((0xFFFFFFFFu - config->base) / 2u)) || !Fee_BlocksValid(config))
    {
        error = FEE_E_INVALID_BLOCK_LEN;
    }
    else
    {
        /* Geometry, block numbers and workspace cover the selected layout. */
    }
    return error;
}

static FEE_SEC_CODE uint8
Fee_CheckJob(const Fee_JobType *job, const Fee_BlockType *block)
{
    uint8 error = 0u;
    if (block == NULL_PTR)
    {
        error = FEE_E_INVALID_BLOCK_NO;
    }
    else if ((job->operation == FEE_ERASE_IMMEDIATE) && (block->immediate != TRUE))
    {
        error = FEE_E_INVALID_BLOCK_NO;
    }
    else if ((job->operation == FEE_READ) && (job->offset >= block->length))
    {
        error = FEE_E_INVALID_BLOCK_OFS;
    }
    else if (
        ((job->operation == FEE_READ) && (job->destination == NULL_PTR)) ||
        ((job->operation == FEE_WRITE) && (job->source == NULL_PTR)))
    {
        error = FEE_E_PARAM_POINTER;
    }
    else if ((job->operation == FEE_READ) && ((job->length == 0u) || (job->length > (block->length - job->offset))))
    {
        error = FEE_E_INVALID_BLOCK_LEN;
    }
    else
    {
        /* The job fits its configured slot. */
    }
    return error;
}

static FEE_SEC_CODE Std_ReturnType
Fee_Queue(uint8 api, uint16 number, Fee_JobType job)
{
    Std_ReturnType accepted = E_NOT_OK;
    uint8          error    = 0u;
    SchM_Enter_Fee_FEE_STATE();
    if (fee_config == NULL_PTR)
    {
        error = FEE_E_UNINIT;
    }
    else if (fee_job.operation != FEE_IDLE)
    {
        error = FEE_E_BUSY;
    }
    else
    {
        job.index                  = Fee_Find(fee_config, number);
        const Fee_BlockType *block = (job.index < fee_config->count) ? &fee_config->blocks[job.index] : NULL_PTR;
        error                      = Fee_CheckJob(&job, block);
        if (error == 0u)
        {
            fee_job    = job;
            fee_result = MEMIF_JOB_PENDING;
            accepted   = E_OK;
        }
    }
    SchM_Exit_Fee_FEE_STATE();
    if (error == FEE_E_BUSY)
    {
        (void)Det_ReportRuntimeError(FEE_MODULE_ID, 0u, api, error);
    }
    else if (error != 0u)
    {
        Fee_ReportDevError(api, error);
    }
    else
    {
        /* Accepted. */
    }
    return accepted;
}

static FEE_SEC_CODE void
Fee_Complete(MemIf_JobResultType result)
{
    Fee_NotificationType notify = NULL_PTR;
    SchM_Enter_Fee_FEE_STATE();
    const boolean had_job = fee_job.operation != FEE_IDLE;
    if (had_job)
    {
        fee_result        = result;
        fee_job.operation = FEE_IDLE;
        if (fee_config != NULL_PTR)
        {
            notify = (result == MEMIF_JOB_OK) ? fee_config->nvm_job_end : fee_config->nvm_job_error;
        }
    }
    fee_starting = FALSE;
    SchM_Exit_Fee_FEE_STATE();
    if (notify != NULL_PTR)
    {
        notify();
    }
}

static FEE_SEC_CODE void
Fee_Fail(void)
{
    /* The last mutation may have reached flash. Require a fresh scan before reuse. */
    fee_engine.phase = FEE_FAILED;
    Fee_Complete(MEMIF_JOB_FAILED);
}

static FEE_SEC_CODE void
Fee_Arm(Fee_PhaseType next)
{
    /* MemAcc may complete before its submission call returns. */
    SchM_Enter_Fee_FEE_STATE();
    fee_notified       = FALSE;
    fee_engine.phase   = next;
    fee_engine.waiting = TRUE;
    SchM_Exit_Fee_FEE_STATE();
}

static FEE_SEC_CODE void
Fee_CheckAdmission(Std_ReturnType accepted)
{
    if (accepted != E_OK)
    {
        SchM_Enter_Fee_FEE_STATE();
        fee_engine.waiting = FALSE;
        fee_notified       = FALSE;
        SchM_Exit_Fee_FEE_STATE();
        Fee_Fail();
    }
}

static FEE_SEC_CODE uint32
Fee_Bank(uint8 bank)
{
    return fee_config->base + (fee_config->bank_size * (uint32)bank);
}

static FEE_SEC_CODE uint32
Fee_HeaderSpan(void)
{
    return Fee_Align(FEE_META_BYTES, fee_config->page_size);
}

static FEE_SEC_CODE uint32
Fee_RecordsStart(uint8 bank)
{
    return Fee_Bank(bank) + Fee_RecordSize(fee_config, 0u);
}

static FEE_SEC_CODE uint32
Fee_Trailer(void)
{
    return fee_engine.cursor + Fee_HeaderSpan() + Fee_Align(fee_engine.length, fee_config->page_size);
}

static FEE_SEC_CODE void
Fee_Fill(uint8 value, uint32 length)
{
    for (uint32 i = 0u; i < length; ++i)
    {
        fee_config->buffer[i] = value;
    }
}

static FEE_SEC_CODE boolean
Fee_IsFilled(const uint8 *bytes, uint32 length, uint8 value)
{
    uint32 i = 0u;
    while ((i < length) && (bytes[i] == value))
    {
        ++i;
    }
    return i == length;
}

static FEE_SEC_CODE void
Fee_StoreWord(uint8 *bytes, uint32 word)
{
    for (uint32 i = 0u; i < 4u; ++i)
    {
        bytes[i] = (uint8)(word >> (8u * i));
    }
}

static FEE_SEC_CODE uint32
Fee_LoadWord(const uint8 *bytes)
{
    uint32 word = 0u;
    for (uint32 i = 0u; i < 4u; ++i)
    {
        word |= ((uint32)bytes[i]) << (8u * i);
    }
    return word;
}

static FEE_SEC_CODE void
Fee_Encode(uint32 magic, uint32 key, uint32 value)
{
    uint8 *bytes = fee_config->buffer;
    Fee_Fill(FEE_ERASED_BYTE, Fee_HeaderSpan());
    Fee_StoreWord(bytes, magic);
    Fee_StoreWord(&bytes[4], key);
    Fee_StoreWord(&bytes[8], value);
    Fee_StoreWord(&bytes[12], ~key);
    Fee_StoreWord(&bytes[16], ~value);
}

static FEE_SEC_CODE boolean
Fee_Metadata(uint32 magic, uint32 key, uint32 value)
{
    const uint8 *bytes = fee_config->buffer;
    return (Fee_LoadWord(bytes) == magic) && (Fee_LoadWord(&bytes[12]) == ~key) && (Fee_LoadWord(&bytes[16]) == ~value);
}

static FEE_SEC_CODE void
Fee_CheckStandby(void)
{
    Fee_Arm(FEE_PREPARE_BANK);
    Fee_CheckAdmission(
        MemAcc_BlankCheck(fee_config->address_area_id, Fee_Bank(fee_engine.target), fee_config->bank_size));
}

static FEE_SEC_CODE void
Fee_SelectBank(void)
{
    const uint8  *bytes    = fee_config->buffer;
    const uint32  layout   = Fee_LoadWord(&bytes[4]);
    const uint32  sequence = Fee_LoadWord(&bytes[8]);
    const boolean active   = Fee_Metadata(FEE_BANK_MAGIC, layout, sequence) && (layout == fee_config->layout_id) &&
        Fee_IsFilled(&bytes[Fee_HeaderSpan()], fee_config->page_size, 0u);
    if (fee_engine.target == 0u)
    {
        fee_engine.bank_0_active = active;
        fee_engine.sequence_0    = sequence;
        fee_engine.target        = 1u;
        fee_engine.phase         = FEE_PROBE_BANK;
    }
    else
    {
        /* An interrupted cleanup can leave both ACTIVE. Only a successor outranks bank 0. */
        if (active && (!fee_engine.bank_0_active || (sequence == (fee_engine.sequence_0 + 1u))))
        {
            fee_engine.active   = 1u;
            fee_engine.sequence = sequence;
        }
        else if (fee_engine.bank_0_active)
        {
            fee_engine.active   = 0u;
            fee_engine.sequence = fee_engine.sequence_0;
        }
        else
        {
            /* No published bank. Format bank 0 with generation zero. */
        }
        fee_engine.scanning = fee_engine.active != FEE_NO_BANK;
        fee_engine.target   = (fee_engine.active == 0u) ? 1u : 0u;
        fee_engine.phase    = FEE_CHECK_STANDBY;
    }
}

static FEE_SEC_CODE void
Fee_PreparedBank(void)
{
    if (fee_engine.scanning)
    {
        fee_engine.cursor = Fee_RecordsStart(fee_engine.active);
        fee_engine.phase  = FEE_SCAN_HEADER;
    }
    else
    {
        const uint32 next = (fee_engine.active == FEE_NO_BANK) ? 0u : (fee_engine.sequence + 1u);
        Fee_Encode(FEE_BANK_MAGIC, fee_config->layout_id, next);
        Fee_Arm(FEE_COPY_NEXT);
        Fee_CheckAdmission(MemAcc_Write(
            fee_config->address_area_id,
            Fee_Bank(fee_engine.target),
            fee_config->buffer,
            Fee_HeaderSpan()));
        fee_engine.cursor     = Fee_RecordsStart(fee_engine.target);
        fee_engine.copy_index = 0u;
    }
}

static FEE_SEC_CODE void
Fee_EndScan(void)
{
    fee_engine.phase = FEE_READY;
    SchM_Enter_Fee_FEE_STATE();
    fee_starting = FALSE;
    SchM_Exit_Fee_FEE_STATE();
}

static FEE_SEC_CODE uint32
Fee_Remaining(uint8 bank)
{
    return (Fee_Bank(bank) + fee_config->bank_size) - fee_engine.cursor;
}

static FEE_SEC_CODE void
Fee_ScanHeader(void)
{
    if (Fee_Remaining(fee_engine.active) < Fee_RecordSize(fee_config, 0u))
    {
        Fee_EndScan();
    }
    else
    {
        Fee_Arm(FEE_SCAN_RECORD);
        Fee_CheckAdmission(
            MemAcc_Read(fee_config->address_area_id, fee_engine.cursor, fee_config->buffer, FEE_META_BYTES));
    }
}

static FEE_SEC_CODE void
Fee_SealTail(void)
{
    fee_engine.cursor = Fee_Bank(fee_engine.active) + fee_config->bank_size;
    Fee_EndScan();
}

static FEE_SEC_CODE void
Fee_ScanRecord(void)
{
    const uint8 *bytes  = fee_config->buffer;
    const uint32 number = Fee_LoadWord(&bytes[4]);
    const uint32 length = Fee_LoadWord(&bytes[8]);
    const uint16 index  = Fee_Find(fee_config, number);
    if (Fee_IsFilled(bytes, FEE_META_BYTES, FEE_ERASED_BYTE))
    {
        Fee_Arm(FEE_SCAN_TAIL);
        Fee_CheckAdmission(
            MemAcc_BlankCheck(fee_config->address_area_id, fee_engine.cursor, Fee_Remaining(fee_engine.active)));
    }
    else if (
        Fee_Metadata(FEE_RECORD_MAGIC, number, length) && (index < fee_config->count) &&
        ((length == 0u) || (length == fee_config->blocks[index].length)) &&
        (Fee_RecordSize(fee_config, length) <= Fee_Remaining(fee_engine.active)))
    {
        fee_engine.record = index;
        fee_engine.length = length;
        Fee_Arm(FEE_SCAN_COMMIT);
        Fee_CheckAdmission(
            MemAcc_Read(fee_config->address_area_id, Fee_Trailer(), fee_config->buffer, fee_config->page_size));
    }
    else
    {
        /* The extent of a torn header is unknown. Never resynchronize through payload bytes. */
        Fee_SealTail();
    }
}

static FEE_SEC_CODE void
Fee_IndexRecord(void)
{
    fee_config->index[fee_engine.record] =
        (fee_engine.length == 0u) ? FEE_INDEX_INVALID : (fee_engine.cursor + Fee_HeaderSpan());
}

static FEE_SEC_CODE void
Fee_ScanCommit(void)
{
    if (Fee_IsFilled(fee_config->buffer, fee_config->page_size, 0u))
    {
        Fee_IndexRecord();
    }
    fee_engine.cursor += Fee_RecordSize(fee_config, fee_engine.length);
    fee_engine.phase   = FEE_SCAN_HEADER;
}

static FEE_SEC_CODE void
Fee_Rotate(void)
{
    fee_engine.target   = (fee_engine.active == 0u) ? 1u : 0u;
    fee_engine.scanning = FALSE;
    fee_engine.phase    = FEE_CHECK_STANDBY;
}

static FEE_SEC_CODE void
Fee_WriteHeader(void)
{
    Fee_Encode(FEE_RECORD_MAGIC, fee_config->blocks[fee_engine.record].number, fee_engine.length);
    Fee_Arm(FEE_WRITE_PAYLOAD);
    Fee_CheckAdmission(
        MemAcc_Write(fee_config->address_area_id, fee_engine.cursor, fee_config->buffer, Fee_HeaderSpan()));
}

static FEE_SEC_CODE boolean
Fee_HasPayload(uint32 entry)
{
    return (entry != FEE_INDEX_MISSING) && (entry != FEE_INDEX_INVALID);
}

static FEE_SEC_CODE void
Fee_StartAppend(const Fee_JobType *job)
{
    const uint32 length = (job->operation == FEE_INVALIDATE) ? 0u : fee_config->blocks[job->index].length;
    const uint32 bytes  = Fee_RecordSize(fee_config, length);
    fee_engine.record   = job->index;
    fee_engine.length   = length;
    fee_engine.copying  = FALSE;
    if (bytes > Fee_Remaining(fee_engine.active))
    {
        Fee_Rotate();
    }
    else if (job->operation == FEE_ERASE_IMMEDIATE)
    {
        /* Active bank already fits the immediate write without rotation. */
        Fee_Complete(MEMIF_JOB_OK);
    }
    else
    {
        fee_engine.target = fee_engine.active;
        /* Startup checked the tail. Each successful append consumes a disjoint prefix. */
        Fee_WriteHeader();
    }
}

#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"

#if (MEMACC_COMPARE_API == STD_ON)
#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"
static FEE_SEC_CODE void
Fee_BeginExistingWrite(const Fee_JobType *job)
{
    /* A cancelled transfer can outlive the caller's buffer ownership. */
    for (uint32 i = 0u; i < fee_config->blocks[job->index].length; ++i)
    {
        fee_config->buffer[i] = job->source[i];
    }
    Fee_Arm(FEE_CHECK_EQUAL);
    Fee_CheckAdmission(MemAcc_Compare(
        fee_config->address_area_id,
        fee_config->index[job->index],
        fee_config->buffer,
        fee_config->blocks[job->index].length));
}
#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"
#else
#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"
static FEE_SEC_CODE void
Fee_BeginExistingWrite(const Fee_JobType *job)
{
    Fee_StartAppend(job);
}
#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"
#endif

#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"

static FEE_SEC_CODE void
Fee_StartJob(const Fee_JobType *job)
{
    if (job->operation == FEE_READ)
    {
        const uint32 address = fee_config->index[job->index];
        if (address == FEE_INDEX_MISSING)
        {
            Fee_Complete(MEMIF_BLOCK_INCONSISTENT);
        }
        else if (address == FEE_INDEX_INVALID)
        {
            Fee_Complete(MEMIF_BLOCK_INVALID);
        }
        else
        {
            Fee_Arm(FEE_READ_DONE);
            Fee_CheckAdmission(
                MemAcc_Read(fee_config->address_area_id, address + job->offset, fee_config->buffer, job->length));
        }
    }
    else if ((job->operation == FEE_WRITE) && Fee_HasPayload(fee_config->index[job->index]))
    {
        Fee_BeginExistingWrite(job);
    }
    else if (job->operation != FEE_IDLE)
    {
        Fee_StartAppend(job);
    }
    else
    {
        /* No upper-layer request. */
    }
}

static FEE_SEC_CODE void
Fee_CheckEqual(const Fee_JobType *job, MemAcc_JobResultType result)
{
    if (result == MEMACC_OK)
    {
        fee_engine.phase = FEE_READY;
        Fee_Complete(MEMIF_JOB_OK);
    }
    else
    {
        Fee_StartAppend(job);
    }
}

static FEE_SEC_CODE void
Fee_CopyNext(const Fee_JobType *job)
{
    if (fee_engine.active == FEE_NO_BANK)
    {
        fee_engine.phase = FEE_PUBLISH_BANK;
    }
    else
    {
        uint16        index    = fee_engine.copy_index;
        const boolean skip_job = job->operation != FEE_ERASE_IMMEDIATE;
        while ((index < fee_config->count) &&
               ((skip_job && (index == job->index)) || (fee_config->index[index] == FEE_INDEX_MISSING)))
        {
            ++index;
        }
        if (index < fee_config->count)
        {
            fee_engine.copy_index = index + 1u;
            fee_engine.record     = index;
            fee_engine.length = (fee_config->index[index] == FEE_INDEX_INVALID) ? 0u : fee_config->blocks[index].length;
            fee_engine.copying = TRUE;
            Fee_WriteHeader();
        }
        else if (job->operation == FEE_ERASE_IMMEDIATE)
        {
            fee_engine.phase = FEE_PUBLISH_BANK;
        }
        else
        {
            fee_engine.record  = job->index;
            fee_engine.length  = (job->operation == FEE_INVALIDATE) ? 0u : fee_config->blocks[job->index].length;
            fee_engine.copying = FALSE;
            Fee_WriteHeader();
        }
    }
}

static FEE_SEC_CODE void
Fee_ProgramPayload(void)
{
    Fee_Arm(FEE_WRITE_COMMIT);
    Fee_CheckAdmission(MemAcc_Write(
        fee_config->address_area_id,
        fee_engine.cursor + Fee_HeaderSpan(),
        fee_config->buffer,
        Fee_Align(fee_engine.length, fee_config->page_size)));
}

static FEE_SEC_CODE void
Fee_WritePayload(const Fee_JobType *job)
{
    if (fee_engine.length == 0u)
    {
        fee_engine.phase = FEE_WRITE_COMMIT;
    }
    else
    {
        Fee_Fill(FEE_ERASED_BYTE, Fee_Align(fee_engine.length, fee_config->page_size));
        if (fee_engine.copying)
        {
            Fee_Arm(FEE_PROGRAM_PAYLOAD);
            Fee_CheckAdmission(MemAcc_Read(
                fee_config->address_area_id,
                fee_config->index[fee_engine.record],
                fee_config->buffer,
                fee_engine.length));
        }
        else
        {
            for (uint32 i = 0u; i < fee_engine.length; ++i)
            {
                fee_config->buffer[i] = job->source[i];
            }
            Fee_ProgramPayload();
        }
    }
}

static FEE_SEC_CODE void
Fee_WriteMarker(uint32 address, Fee_PhaseType next)
{
    Fee_Fill(0u, fee_config->page_size);
    Fee_Arm(next);
    Fee_CheckAdmission(MemAcc_Write(fee_config->address_area_id, address, fee_config->buffer, fee_config->page_size));
}

static FEE_SEC_CODE void
Fee_RecordDone(void)
{
    Fee_IndexRecord();
    fee_engine.cursor += Fee_RecordSize(fee_config, fee_engine.length);
    if (fee_engine.copying)
    {
        fee_engine.phase = FEE_COPY_NEXT;
    }
    else if (fee_engine.active != fee_engine.target)
    {
        fee_engine.phase = FEE_PUBLISH_BANK;
    }
    else
    {
        fee_engine.phase = FEE_READY;
        Fee_Complete(MEMIF_JOB_OK);
    }
}

static FEE_SEC_CODE void
Fee_BankPublished(void)
{
    const uint8 old   = fee_engine.active;
    fee_engine.active = fee_engine.target;
    if (old == FEE_NO_BANK)
    {
        fee_engine.scanning = TRUE;
        fee_engine.target   = 1u;
        fee_engine.phase    = FEE_CHECK_STANDBY;
    }
    else
    {
        ++fee_engine.sequence;
        /* The older ACTIVE marker is now obsolete. Its bank can be erased. */
        Fee_Arm(FEE_ROTATION_DONE);
        Fee_CheckAdmission(MemAcc_Erase(fee_config->address_area_id, Fee_Bank(old), fee_config->bank_size));
    }
}

static FEE_SEC_CODE void
Fee_AdvanceStartup(MemAcc_JobResultType result)
{
    switch (fee_engine.phase)
    {
        case FEE_PROBE_BANK:
            Fee_Arm(FEE_SELECT_BANK);
            Fee_CheckAdmission(MemAcc_Read(
                fee_config->address_area_id,
                Fee_Bank(fee_engine.target),
                fee_config->buffer,
                Fee_RecordSize(fee_config, 0u)));
            break;
        case FEE_SELECT_BANK:
            Fee_SelectBank();
            break;
        case FEE_CHECK_STANDBY:
            Fee_CheckStandby();
            break;
        case FEE_PREPARE_BANK:
            if (result == MEMACC_INCONSISTENT)
            {
                Fee_Arm(FEE_PREPARED_BANK);
                Fee_CheckAdmission(
                    MemAcc_Erase(fee_config->address_area_id, Fee_Bank(fee_engine.target), fee_config->bank_size));
            }
            else
            {
                Fee_PreparedBank();
            }
            break;
        case FEE_PREPARED_BANK:
            Fee_PreparedBank();
            break;
        case FEE_SCAN_HEADER:
            Fee_ScanHeader();
            break;
        case FEE_SCAN_RECORD:
            Fee_ScanRecord();
            break;
        case FEE_SCAN_COMMIT:
            Fee_ScanCommit();
            break;
        case FEE_SCAN_TAIL:
            if (result == MEMACC_INCONSISTENT)
            {
                Fee_SealTail();
            }
            else
            {
                Fee_EndScan();
            }
            break;
        default:
            Fee_Fail();
            break;
    }
}

static FEE_SEC_CODE void
Fee_AdvanceJob(const Fee_JobType *job, MemAcc_JobResultType result)
{
    switch (fee_engine.phase)
    {
        case FEE_DRAIN_CANCEL:
            if (MemAcc_GetJobStatus(fee_config->address_area_id) == MEMACC_JOB_IDLE)
            {
                fee_engine.phase = FEE_READY;
            }
            break;
        case FEE_READY:
            Fee_StartJob(job);
            break;
        case FEE_CHECK_EQUAL:
            Fee_CheckEqual(job, result);
            break;
        case FEE_COPY_NEXT:
            Fee_CopyNext(job);
            break;
        case FEE_PROGRAM_PAYLOAD:
            Fee_ProgramPayload();
            break;
        case FEE_WRITE_PAYLOAD:
            Fee_WritePayload(job);
            break;
        case FEE_WRITE_COMMIT:
            Fee_WriteMarker(Fee_Trailer(), FEE_RECORD_DONE);
            break;
        case FEE_RECORD_DONE:
            Fee_RecordDone();
            break;
        case FEE_PUBLISH_BANK:
            Fee_WriteMarker(Fee_Bank(fee_engine.target) + Fee_HeaderSpan(), FEE_BANK_PUBLISHED);
            break;
        case FEE_BANK_PUBLISHED:
            Fee_BankPublished();
            break;
        case FEE_READ_DONE:
            for (uint16 i = 0u; i < job->length; ++i)
            {
                job->destination[i] = fee_config->buffer[i];
            }
            fee_engine.phase = FEE_READY;
            Fee_Complete(MEMIF_JOB_OK);
            break;
        case FEE_ROTATION_DONE:
            fee_engine.phase = FEE_READY;
            Fee_Complete(MEMIF_JOB_OK);
            break;
        case FEE_FAILED:
            if (job->operation != FEE_IDLE)
            {
                Fee_Complete(MEMIF_JOB_FAILED);
            }
            break;
        default:
            Fee_AdvanceStartup(result);
            break;
    }
}

#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"

#if (FEE_POLLING_MODE == STD_ON)
#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"
static FEE_SEC_CODE boolean
Fee_PollMemAccFallback(boolean already_done, MemAcc_JobResultType *out_result)
{
    boolean done = already_done;
    if (!done)
    {
        const MemAcc_JobStatusType status = MemAcc_GetJobStatus(fee_config->address_area_id);
        if (status == MEMACC_JOB_IDLE)
        {
            *out_result = MemAcc_GetJobResult(fee_config->address_area_id);
            done        = TRUE;
        }
    }
    return done;
}
#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"
#else
#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"
static FEE_SEC_CODE boolean
Fee_PollMemAccFallback(boolean already_done, MemAcc_JobResultType *out_result)
{
    (void)out_result;
    return already_done;
}
#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"
#endif

#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"

static FEE_SEC_CODE boolean
Fee_PollMemAcc(MemAcc_JobResultType *out_result)
{
    boolean done = FALSE;
    SchM_Enter_Fee_FEE_STATE();
    if (fee_notified)
    {
        *out_result  = fee_notified_result;
        fee_notified = FALSE;
        done         = TRUE;
    }
    SchM_Exit_Fee_FEE_STATE();
    return Fee_PollMemAccFallback(done, out_result);
}

static FEE_SEC_CODE void
Fee_Tick(const Fee_JobType *job)
{
    MemAcc_JobResultType result = MEMACC_OK;
    if (fee_engine.waiting)
    {
        if (Fee_PollMemAcc(&result))
        {
            SchM_Enter_Fee_FEE_STATE();
            fee_engine.waiting = FALSE;
            SchM_Exit_Fee_FEE_STATE();
        }
    }
    if (!fee_engine.waiting)
    {
        const boolean comparing = (fee_engine.phase == FEE_PREPARE_BANK) || (fee_engine.phase == FEE_SCAN_TAIL) ||
            (fee_engine.phase == FEE_CHECK_EQUAL);
        const boolean ok = (result == MEMACC_OK) || (result == MEMACC_ECC_CORRECTED);
        if (!ok && !(comparing && (result == MEMACC_INCONSISTENT)))
        {
            Fee_Fail();
        }
        else
        {
            Fee_AdvanceJob(job, result);
        }
    }
}
#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"

/* ============================================================================
 *  [07] PUBLIC API
 * ============================================================================ */

#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"

FEE_SEC_CODE void
Fee_Init(const Fee_ConfigType *ConfigPtr)
{
    const uint8 error = Fee_CheckConfig(ConfigPtr);
    if (error != 0u)
    {
        Fee_ReportDevError(FEE_API_INIT, error);
    }
    else
    {
        const Fee_EngineType initial = {.phase = FEE_PROBE_BANK, .active = FEE_NO_BANK};
        for (uint16 i = 0u; i < ConfigPtr->count; ++i)
        {
            ConfigPtr->index[i] = FEE_INDEX_MISSING;
        }
        SchM_Enter_Fee_FEE_STATE();
        fee_config          = ConfigPtr;
        fee_engine          = initial;
        fee_job.operation   = FEE_IDLE;
        fee_result          = MEMIF_JOB_OK;
        fee_starting        = TRUE;
        fee_notified        = FALSE;
        fee_notified_result = MEMACC_OK;
        SchM_Exit_Fee_FEE_STATE();
    }
}

FEE_SEC_CODE Std_ReturnType
Fee_Read(uint16 BlockNumber, uint16 BlockOffset, uint8 *DataBufferPtr, uint16 Length)
{
    const Fee_JobType job = {0u, DataBufferPtr, NULL_PTR, BlockOffset, Length, FEE_READ};
    return Fee_Queue(FEE_API_READ, BlockNumber, job);
}

FEE_SEC_CODE Std_ReturnType
Fee_Write(uint16 BlockNumber, const uint8 *DataBufferPtr)
{
    const Fee_JobType job = {0u, NULL_PTR, DataBufferPtr, 0u, 0u, FEE_WRITE};
    return Fee_Queue(FEE_API_WRITE, BlockNumber, job);
}

FEE_SEC_CODE void
Fee_Cancel(void)
{
    uint8                    dev_error      = 0u;
    boolean                  invalid_cancel = FALSE;
    boolean                  do_cancel      = FALSE;
    MemAcc_AddressAreaIdType area_id        = 0u;
    Fee_NotificationType     notify         = NULL_PTR;
    SchM_Enter_Fee_FEE_STATE();
    if (fee_config == NULL_PTR)
    {
        dev_error = FEE_E_UNINIT;
    }
    else if (fee_job.operation == FEE_IDLE)
    {
        invalid_cancel = TRUE;
    }
    else
    {
        area_id           = fee_config->address_area_id;
        notify            = fee_config->nvm_job_error;
        fee_job.operation = FEE_IDLE;
        fee_result        = MEMIF_JOB_CANCELED;
        if (!fee_starting && (fee_engine.phase != FEE_DRAIN_CANCEL))
        {
            const boolean mutating = (fee_engine.phase != FEE_READY) && (fee_engine.phase != FEE_READ_DONE) &&
                (fee_engine.phase != FEE_CHECK_EQUAL);
            if (mutating && (fee_engine.active != FEE_NO_BANK))
            {
                /* Seal active tail so a torn write never overlaps subsequent records. */
                fee_engine.cursor = Fee_Bank(fee_engine.active) + fee_config->bank_size;
            }
            do_cancel          = fee_engine.waiting;
            fee_notified       = FALSE;
            fee_engine.waiting = FALSE;
            fee_engine.phase   = do_cancel ? FEE_DRAIN_CANCEL : FEE_READY;
        }
    }
    SchM_Exit_Fee_FEE_STATE();
    if (dev_error != 0u)
    {
        Fee_ReportDevError(FEE_API_CANCEL, dev_error);
    }
    else if (invalid_cancel)
    {
        (void)Det_ReportRuntimeError(FEE_MODULE_ID, 0u, FEE_API_CANCEL, FEE_E_INVALID_CANCEL);
    }
    else
    {
        if (do_cancel)
        {
            MemAcc_Cancel(area_id);
        }
        if (notify != NULL_PTR)
        {
            notify();
        }
    }
}

FEE_SEC_CODE MemIf_StatusType
Fee_GetStatus(void)
{
    MemIf_StatusType status = MEMIF_UNINIT;
    SchM_Enter_Fee_FEE_STATE();
    if (fee_config != NULL_PTR)
    {
        status = fee_starting ? MEMIF_BUSY_INTERNAL : MEMIF_IDLE;
        if (fee_job.operation != FEE_IDLE)
        {
            status = MEMIF_BUSY;
        }
    }
    SchM_Exit_Fee_FEE_STATE();
    return status;
}

FEE_SEC_CODE MemIf_JobResultType
Fee_GetJobResult(void)
{
    SchM_Enter_Fee_FEE_STATE();
    const boolean             ready  = fee_config != NULL_PTR;
    const MemIf_JobResultType result = ready ? fee_result : MEMIF_JOB_FAILED;
    SchM_Exit_Fee_FEE_STATE();
    if (!ready)
    {
        Fee_ReportDevError(FEE_API_GET_JOB_RESULT, FEE_E_UNINIT);
    }
    return result;
}

FEE_SEC_CODE Std_ReturnType
Fee_InvalidateBlock(uint16 BlockNumber)
{
    const Fee_JobType job = {0u, NULL_PTR, NULL_PTR, 0u, 0u, FEE_INVALIDATE};
    return Fee_Queue(FEE_API_INVALIDATE_BLOCK, BlockNumber, job);
}

FEE_SEC_CODE Std_ReturnType
Fee_EraseImmediateBlock(uint16 BlockNumber)
{
    const Fee_JobType job = {0u, NULL_PTR, NULL_PTR, 0u, 0u, FEE_ERASE_IMMEDIATE};
    return Fee_Queue(FEE_API_ERASE_IMMEDIATE_BLOCK, BlockNumber, job);
}

FEE_SEC_CODE void
Fee_JobEndNotification(void)
{
    MemAcc_AddressAreaIdType area = 0u;
    SchM_Enter_Fee_FEE_STATE();
    const boolean armed = (fee_config != NULL_PTR) && fee_engine.waiting;
    if (armed)
    {
        area = fee_config->address_area_id;
    }
    SchM_Exit_Fee_FEE_STATE();
    if (armed)
    {
        const MemAcc_JobStatusType status = MemAcc_GetJobStatus(area);
        if (status == MEMACC_JOB_IDLE)
        {
            Fee_MemAccJobEndNotification(area, MemAcc_GetJobResult(area));
        }
    }
}

FEE_SEC_CODE void
Fee_MemAccJobEndNotification(MemAcc_AddressAreaIdType AddressAreaId, MemAcc_JobResultType JobResult)
{
    SchM_Enter_Fee_FEE_STATE();
    if ((fee_config != NULL_PTR) && (fee_config->address_area_id == AddressAreaId) && fee_engine.waiting)
    {
        fee_notified        = TRUE;
        fee_notified_result = JobResult;
    }
    SchM_Exit_Fee_FEE_STATE();
}

FEE_SEC_CODE void
Fee_MainFunction(void)
{
    Fee_JobType job     = {0u, NULL_PTR, NULL_PTR, 0u, 0u, FEE_IDLE};
    boolean     claimed = FALSE;
    SchM_Enter_Fee_FEE_STATE();
    if ((fee_config != NULL_PTR) && !fee_engine.running)
    {
        fee_engine.running = TRUE;
        job                = fee_job;
        claimed            = TRUE;
    }
    SchM_Exit_Fee_FEE_STATE();
    if (claimed)
    {
        Fee_Tick(&job);
        SchM_Enter_Fee_FEE_STATE();
        fee_engine.running = FALSE;
        SchM_Exit_Fee_FEE_STATE();
    }
}

#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"
