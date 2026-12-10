/** @file Asynchronous, dual-bank flash EEPROM emulation over the Fls service.
 * FEE_STATE protects job admission; MainFunction owns the flash engine.
 */

/* === Includes =========================================================== */
#include "Fee.h"
#include "Fls.h"
#include "Det.h"
#include "SchM_Fee.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FEE_AR_RELEASE_MAJOR_VERSION) || !defined(FEE_AR_RELEASE_MINOR_VERSION)
#error "Fee.c -> Fee.h: missing AUTOSAR release"
#elif (FEE_AR_RELEASE_MAJOR_VERSION != 4U) || (FEE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.c -> Fee.h: incompatible AUTOSAR release"
#endif
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(DET_AR_RELEASE_MAJOR_VERSION) || !defined(DET_AR_RELEASE_MINOR_VERSION)
#error "Fee.c -> Det.h: missing AUTOSAR release"
#elif (DET_AR_RELEASE_MAJOR_VERSION != 4U) || (DET_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.c -> Det.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FLS_AR_RELEASE_MAJOR_VERSION) || !defined(FLS_AR_RELEASE_MINOR_VERSION)
#error "Fee.c -> Fls.h: missing AUTOSAR release"
#elif (FLS_AR_RELEASE_MAJOR_VERSION != 4U) || (FLS_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.c -> Fls.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "Fee.c -> SchM_Fee.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.c -> SchM_Fee.h: incompatible AUTOSAR release"
#endif

/* === Private Macros ===================================================== */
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
/* Metadata is five little-endian words: magic, two fields and their complements.
 * The bank metadata marks RECEIVING. A separate all-zero page publishes ACTIVE.
 * Records have the same metadata shape, then padded data, then a separate all-zero page.
 */
#define FEE_META_BYTES   20u
#define FEE_BANK_MAGIC   0x31454546u
#define FEE_RECORD_MAGIC 0x31434552u
#define FEE_ERASED_BYTE  0xffu
#define FEE_NO_BANK      2u

/* === Private Types ====================================================== */
typedef enum { FEE_IDLE, FEE_READ, FEE_WRITE, FEE_INVALIDATE } Fee_OperationType;
typedef struct {
    uint16 index;        /**< Configured block index once the request is admitted. */
    uint8 *destination;  /**< Read buffer, valid through completion of FEE_READ. */
    const uint8 *source; /**< Write buffer for FEE_WRITE; NULL for invalidation. */
    uint16 offset;       /**< Byte offset used only for FEE_READ. */
    uint16 length;       /**< Byte count used only for FEE_READ. */
    Fee_OperationType operation;
} Fee_JobType;
typedef enum {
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

typedef struct {
    Fee_PhaseType phase;
    boolean running;       /**< MainFunction ownership, protected by FEE_STATE. */
    boolean waiting;       /**< Fls owns the shared buffer while this is set. */
    boolean scanning;      /**< Standby preparation leads to scan instead of transfer. */
    boolean copying;       /**< Current record is a live copy from the old bank. */
    uint8 active;          /**< Authoritative bank, or FEE_NO_BANK until first activation. */
    uint8 target;          /**< Bank being probed, prepared or written. */
    uint32 sequence;       /**< Active generation, incremented modulo 2^32 on rotation. */
    uint32 sequence_0;     /**< Bank 0 generation, valid when bank_0_active is set. */
    boolean bank_0_active; /**< Bank 0 metadata and its activation marker both validated. */
    uint32 cursor;         /**< Next record address in the bank being scanned or written. */
    uint16 copy_index;     /**< Next configured block to consider for GC. */
    uint16 record;         /**< Index of the record currently being scanned or programmed. */
    uint32 length;         /**< Current record payload length, zero for an invalidation. */
} Fee_EngineType;

/* === Private Data ======================================================= */
#define FEE_START_SEC_VAR_CLEARED_UNSPECIFIED
#include "Fee_MemMap.h"
static const Fee_ConfigType *fee_config FEE_VAR_CLEARED; /**< Borrowed until the next Init. */
static Fee_JobType fee_job FEE_VAR_CLEARED; /**< Admission and buffer ownership under FEE_STATE. */
static MemIf_JobResultType fee_result FEE_VAR_CLEARED; /**< Last accepted job, under FEE_STATE. */
static boolean fee_starting FEE_VAR_CLEARED;           /**< Startup in progress, under FEE_STATE. */
static Fee_EngineType fee_engine FEE_VAR_CLEARED;      /**< Engine state owned by MainFunction. */
#define FEE_STOP_SEC_VAR_CLEARED_UNSPECIFIED
#include "Fee_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Fee.c -> Fee_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.c -> Fee_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Private Functions ================================================== */
#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"
static FEE_CODE uint32 Fee_Align(uint32 bytes, uint32 page)
{
    return ((bytes + page - 1u) / page) * page;
}

static FEE_CODE uint32 Fee_RecordSize(const Fee_ConfigType *config, uint32 length)
{
    const uint32 page = config->page_size;
    return Fee_Align(FEE_META_BYTES, page) + Fee_Align(length, page) + page;
}

static FEE_CODE uint16 Fee_Find(const Fee_ConfigType *config, uint32 number)
{
    uint16 index = 0u;
    while ((index < config->count) && (config->blocks[index].number != number)) {
        ++index;
    }
    return index;
}

static FEE_CODE boolean Fee_CheckCapacity(const Fee_ConfigType *config)
{
    const uint32 header = Fee_RecordSize(config, 0u);
    uint32 live = header;
    uint32 largest = 0u;
    boolean valid = (header <= config->bank_size) && (header <= config->buffer_size);
    for (uint16 i = 0u; (i < config->count) && valid; ++i) {
        const uint32 length = config->blocks[i].length;
        const uint32 bytes = Fee_RecordSize(config, length);
        valid = (length != 0u) && (bytes <= (config->bank_size - live)) &&
            (Fee_Align(length, config->page_size) <= config->buffer_size);
        if (valid) {
            live += bytes;
            if (bytes > largest) {
                largest = bytes;
            }
        }
    }
    return valid && (largest <= (config->bank_size - live));
}

static FEE_CODE uint8 Fee_CheckConfig(const Fee_ConfigType *config)
{
    uint8 error = 0u;
    if ((config == NULL_PTR) || (config->blocks == NULL_PTR) || (config->index == NULL_PTR) ||
        (config->buffer == NULL_PTR)) {
        error = FEE_E_PARAM_POINTER;
    } else if (
        (config->count == 0u) || (config->page_size == 0u) || (config->page_size > 0xffffu) ||
        (config->sector_size == 0u) || ((config->sector_size % config->page_size) != 0u) ||
        ((config->base % config->sector_size) != 0u) ||
        ((config->bank_size % config->sector_size) != 0u) ||
        (config->bank_size > ((0xffffffffu - config->base) / 2u)) || !Fee_CheckCapacity(config)) {
        error = FEE_E_INVALID_BLOCK_LEN;
    } else {
        /* Geometry and workspace cover the selected layout. */
    }
    return error;
}

static FEE_CODE uint8 Fee_CheckJob(const Fee_JobType *job, const Fee_BlockType *block)
{
    uint8 error = 0u;
    if (block == NULL_PTR) {
        error = FEE_E_INVALID_BLOCK_NO;
    } else if ((job->operation == FEE_READ) && (job->offset >= block->length)) {
        error = FEE_E_INVALID_BLOCK_OFS;
    } else if (
        ((job->operation == FEE_READ) && (job->destination == NULL_PTR)) ||
        ((job->operation == FEE_WRITE) && (job->source == NULL_PTR))) {
        error = FEE_E_PARAM_POINTER;
    } else if (
        (job->operation == FEE_READ) &&
        ((job->length == 0u) || (job->length > (block->length - job->offset)))) {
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
        job.index = Fee_Find(fee_config, number);
        const Fee_BlockType *block =
            (job.index < fee_config->count) ? &fee_config->blocks[job.index] : NULL_PTR;
        error = Fee_CheckJob(&job, block);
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

static FEE_CODE void Fee_Complete(MemIf_JobResultType result)
{
    SchM_Enter_Fee_FEE_STATE();
    fee_result = result;
    fee_job.operation = FEE_IDLE;
    fee_starting = FALSE;
    SchM_Exit_Fee_FEE_STATE();
}

static FEE_CODE void Fee_Fail(void)
{
    /* The last mutation may have reached flash. Require a fresh scan before reuse. */
    fee_engine.phase = FEE_FAILED;
    Fee_Complete(MEMIF_JOB_FAILED);
}

static FEE_CODE void Fee_Issue(Std_ReturnType accepted, Fee_PhaseType next)
{
    if (accepted == E_OK) {
        fee_engine.phase = next;
        fee_engine.waiting = TRUE;
    } else {
        Fee_Fail();
    }
}

static FEE_CODE uint32 Fee_Bank(uint8 bank)
{
    return fee_config->base + (fee_config->bank_size * bank);
}

static FEE_CODE uint32 Fee_HeaderSpan(void)
{
    return Fee_Align(FEE_META_BYTES, fee_config->page_size);
}

static FEE_CODE uint32 Fee_RecordsStart(uint8 bank)
{
    return Fee_Bank(bank) + Fee_RecordSize(fee_config, 0u);
}

static FEE_CODE uint32 Fee_Trailer(void)
{
    return fee_engine.cursor + Fee_HeaderSpan() +
        Fee_Align(fee_engine.length, fee_config->page_size);
}

static FEE_CODE void Fee_Fill(uint8 value, uint32 length)
{
    for (uint32 i = 0u; i < length; ++i) {
        fee_config->buffer[i] = value;
    }
}

static FEE_CODE boolean Fee_IsFilled(const uint8 *bytes, uint32 length, uint8 value)
{
    uint32 i = 0u;
    while ((i < length) && (bytes[i] == value)) {
        ++i;
    }
    return i == length;
}

static FEE_CODE void Fee_StoreWord(uint8 *bytes, uint32 word)
{
    for (uint32 i = 0u; i < 4u; ++i) {
        bytes[i] = (uint8)(word >> (8u * i));
    }
}

static FEE_CODE uint32 Fee_LoadWord(const uint8 *bytes)
{
    uint32 word = 0u;
    for (uint32 i = 0u; i < 4u; ++i) {
        word |= ((uint32)bytes[i]) << (8u * i);
    }
    return word;
}

static FEE_CODE void Fee_Encode(uint32 magic, uint32 key, uint32 value)
{
    uint8 *bytes = fee_config->buffer;
    Fee_Fill(FEE_ERASED_BYTE, Fee_HeaderSpan());
    Fee_StoreWord(bytes, magic);
    Fee_StoreWord(&bytes[4], key);
    Fee_StoreWord(&bytes[8], value);
    Fee_StoreWord(&bytes[12], ~key);
    Fee_StoreWord(&bytes[16], ~value);
}

static FEE_CODE boolean Fee_Metadata(uint32 magic, uint32 key, uint32 value)
{
    const uint8 *bytes = fee_config->buffer;
    return (Fee_LoadWord(bytes) == magic) && (Fee_LoadWord(&bytes[12]) == ~key) &&
        (Fee_LoadWord(&bytes[16]) == ~value);
}

static FEE_CODE void Fee_CheckStandby(void)
{
    Fee_Issue(Fls_BlankCheck(Fee_Bank(fee_engine.target), fee_config->bank_size), FEE_PREPARE_BANK);
}

static FEE_CODE void Fee_SelectBank(void)
{
    const uint8 *bytes = fee_config->buffer;
    const uint32 layout = Fee_LoadWord(&bytes[4]);
    const uint32 sequence = Fee_LoadWord(&bytes[8]);
    const boolean active = Fee_Metadata(FEE_BANK_MAGIC, layout, sequence) &&
        (layout == fee_config->layout_id) &&
        Fee_IsFilled(&bytes[Fee_HeaderSpan()], fee_config->page_size, 0u);
    if (fee_engine.target == 0u) {
        fee_engine.bank_0_active = active;
        fee_engine.sequence_0 = sequence;
        fee_engine.target = 1u;
        fee_engine.phase = FEE_PROBE_BANK;
    } else {
        /* An interrupted cleanup can leave both ACTIVE. Only a successor outranks bank 0. */
        if (active && (!fee_engine.bank_0_active || (sequence == (fee_engine.sequence_0 + 1u)))) {
            fee_engine.active = 1u;
            fee_engine.sequence = sequence;
        } else if (fee_engine.bank_0_active) {
            fee_engine.active = 0u;
            fee_engine.sequence = fee_engine.sequence_0;
        } else {
            /* No published bank. Format bank 0 with generation zero. */
        }
        fee_engine.scanning = fee_engine.active != FEE_NO_BANK;
        fee_engine.target = (fee_engine.active == 0u) ? 1u : 0u;
        fee_engine.phase = FEE_CHECK_STANDBY;
    }
}

static FEE_CODE void Fee_PreparedBank(void)
{
    if (fee_engine.scanning) {
        fee_engine.cursor = Fee_RecordsStart(fee_engine.active);
        fee_engine.phase = FEE_SCAN_HEADER;
    } else {
        const uint32 next = (fee_engine.active == FEE_NO_BANK) ? 0u : (fee_engine.sequence + 1u);
        Fee_Encode(FEE_BANK_MAGIC, fee_config->layout_id, next);
        Fee_Issue(
            Fls_Write(Fee_Bank(fee_engine.target), fee_config->buffer, Fee_HeaderSpan()),
            FEE_COPY_NEXT);
        fee_engine.cursor = Fee_RecordsStart(fee_engine.target);
        fee_engine.copy_index = 0u;
    }
}

static FEE_CODE void Fee_EndScan(void)
{
    fee_engine.phase = FEE_READY;
    SchM_Enter_Fee_FEE_STATE();
    fee_starting = FALSE;
    if (fee_job.operation == FEE_IDLE) {
        fee_result = MEMIF_JOB_OK;
    }
    SchM_Exit_Fee_FEE_STATE();
}

static FEE_CODE uint32 Fee_Remaining(uint8 bank)
{
    return (Fee_Bank(bank) + fee_config->bank_size) - fee_engine.cursor;
}

static FEE_CODE void Fee_ScanHeader(void)
{
    if (Fee_Remaining(fee_engine.active) < Fee_RecordSize(fee_config, 0u)) {
        Fee_EndScan();
    } else {
        Fee_Issue(Fls_Read(fee_engine.cursor, fee_config->buffer, FEE_META_BYTES), FEE_SCAN_RECORD);
    }
}

static FEE_CODE void Fee_SealTail(void)
{
    fee_engine.cursor = Fee_Bank(fee_engine.active) + fee_config->bank_size;
    Fee_EndScan();
}

static FEE_CODE void Fee_ScanRecord(void)
{
    const uint8 *bytes = fee_config->buffer;
    const uint32 number = Fee_LoadWord(&bytes[4]);
    const uint32 length = Fee_LoadWord(&bytes[8]);
    const uint16 index = Fee_Find(fee_config, number);
    if (Fee_IsFilled(bytes, FEE_META_BYTES, FEE_ERASED_BYTE)) {
        Fee_Issue(
            Fls_BlankCheck(fee_engine.cursor, Fee_Remaining(fee_engine.active)),
            FEE_SCAN_TAIL);
    } else if (
        Fee_Metadata(FEE_RECORD_MAGIC, number, length) && (index < fee_config->count) &&
        ((length == 0u) || (length == fee_config->blocks[index].length)) &&
        (Fee_RecordSize(fee_config, length) <= Fee_Remaining(fee_engine.active))) {
        fee_engine.record = index;
        fee_engine.length = length;
        Fee_Issue(
            Fls_Read(Fee_Trailer(), fee_config->buffer, fee_config->page_size),
            FEE_SCAN_COMMIT);
    } else {
        /* The extent of a torn header is unknown. Never resynchronize through payload bytes. */
        Fee_SealTail();
    }
}

static FEE_CODE void Fee_IndexRecord(void)
{
    fee_config->index[fee_engine.record] =
        (fee_engine.length == 0u) ? 0u : (fee_engine.cursor + Fee_HeaderSpan());
}

static FEE_CODE void Fee_ScanCommit(void)
{
    if (Fee_IsFilled(fee_config->buffer, fee_config->page_size, 0u)) {
        Fee_IndexRecord();
    }
    fee_engine.cursor += Fee_RecordSize(fee_config, fee_engine.length);
    fee_engine.phase = FEE_SCAN_HEADER;
}

static FEE_CODE void Fee_Rotate(void)
{
    fee_engine.target = (fee_engine.active == 0u) ? 1u : 0u;
    fee_engine.scanning = FALSE;
    fee_engine.phase = FEE_CHECK_STANDBY;
}

static FEE_CODE void Fee_WriteHeader(void)
{
    Fee_Encode(FEE_RECORD_MAGIC, fee_config->blocks[fee_engine.record].number, fee_engine.length);
    Fee_Issue(
        Fls_Write(fee_engine.cursor, fee_config->buffer, Fee_HeaderSpan()),
        FEE_WRITE_PAYLOAD);
}

static FEE_CODE void Fee_StartAppend(const Fee_JobType *job)
{
    const uint32 length =
        (job->operation == FEE_INVALIDATE) ? 0u : fee_config->blocks[job->index].length;
    const uint32 bytes = Fee_RecordSize(fee_config, length);
    fee_engine.record = job->index;
    fee_engine.length = length;
    fee_engine.copying = FALSE;
    if (bytes > Fee_Remaining(fee_engine.active)) {
        Fee_Rotate();
    } else {
        fee_engine.target = fee_engine.active;
        /* Startup checked the tail. Each successful append consumes a disjoint prefix. */
        Fee_WriteHeader();
    }
}

static FEE_CODE void Fee_StartJob(const Fee_JobType *job)
{
    if (job->operation == FEE_READ) {
        const uint32 address = fee_config->index[job->index];
        if (address == 0u) {
            Fee_Complete(MEMIF_BLOCK_INVALID);
        } else {
            Fee_Issue(
                Fls_Read(address + job->offset, job->destination, job->length),
                FEE_READ_DONE);
        }
    } else if ((job->operation == FEE_WRITE) && (fee_config->index[job->index] != 0u)) {
        Fee_Issue(
            Fls_Compare(
                fee_config->index[job->index],
                job->source,
                fee_config->blocks[job->index].length),
            FEE_CHECK_EQUAL);
    } else if (job->operation != FEE_IDLE) {
        Fee_StartAppend(job);
    } else {
        /* No upper-layer request. */
    }
}

static FEE_CODE void Fee_CheckEqual(const Fee_JobType *job, MemIf_JobResultType result)
{
    if (result == MEMIF_JOB_OK) {
        fee_engine.phase = FEE_READY;
        Fee_Complete(MEMIF_JOB_OK);
    } else {
        Fee_StartAppend(job);
    }
}

static FEE_CODE void Fee_CopyNext(const Fee_JobType *job)
{
    if (fee_engine.active == FEE_NO_BANK) {
        fee_engine.phase = FEE_PUBLISH_BANK;
    } else {
        uint16 index = fee_engine.copy_index;
        while ((index < fee_config->count) &&
               ((index == job->index) || (fee_config->index[index] == 0u))) {
            ++index;
        }
        if (index < fee_config->count) {
            fee_engine.copy_index = index + 1u;
            fee_engine.record = index;
            fee_engine.length = fee_config->blocks[index].length;
            fee_engine.copying = TRUE;
        } else {
            fee_engine.record = job->index;
            fee_engine.length =
                (job->operation == FEE_INVALIDATE) ? 0u : fee_config->blocks[job->index].length;
            fee_engine.copying = FALSE;
        }
        Fee_WriteHeader();
    }
}

static FEE_CODE void Fee_ProgramPayload(void)
{
    Fee_Issue(
        Fls_Write(
            fee_engine.cursor + Fee_HeaderSpan(),
            fee_config->buffer,
            Fee_Align(fee_engine.length, fee_config->page_size)),
        FEE_WRITE_COMMIT);
}

static FEE_CODE void Fee_WritePayload(const Fee_JobType *job)
{
    if (fee_engine.length == 0u) {
        fee_engine.phase = FEE_WRITE_COMMIT;
    } else {
        Fee_Fill(FEE_ERASED_BYTE, Fee_Align(fee_engine.length, fee_config->page_size));
        if (fee_engine.copying) {
            Fee_Issue(
                Fls_Read(
                    fee_config->index[fee_engine.record],
                    fee_config->buffer,
                    fee_engine.length),
                FEE_PROGRAM_PAYLOAD);
        } else {
            for (uint32 i = 0u; i < fee_engine.length; ++i) {
                fee_config->buffer[i] = job->source[i];
            }
            Fee_ProgramPayload();
        }
    }
}

static FEE_CODE void Fee_WriteMarker(uint32 address, Fee_PhaseType next)
{
    Fee_Fill(0u, fee_config->page_size);
    Fee_Issue(Fls_Write(address, fee_config->buffer, fee_config->page_size), next);
}

static FEE_CODE void Fee_RecordDone(void)
{
    Fee_IndexRecord();
    fee_engine.cursor += Fee_RecordSize(fee_config, fee_engine.length);
    if (fee_engine.copying) {
        fee_engine.phase = FEE_COPY_NEXT;
    } else if (fee_engine.active != fee_engine.target) {
        fee_engine.phase = FEE_PUBLISH_BANK;
    } else {
        fee_engine.phase = FEE_READY;
        Fee_Complete(MEMIF_JOB_OK);
    }
}

static FEE_CODE void Fee_BankPublished(void)
{
    const uint8 old = fee_engine.active;
    fee_engine.active = fee_engine.target;
    if (old == FEE_NO_BANK) {
        fee_engine.scanning = TRUE;
        fee_engine.target = 1u;
        fee_engine.phase = FEE_CHECK_STANDBY;
    } else {
        ++fee_engine.sequence;
        /* The older ACTIVE marker is now obsolete. Its bank can be erased. */
        Fee_Issue(Fls_Erase(Fee_Bank(old), fee_config->bank_size), FEE_ROTATION_DONE);
    }
}

static FEE_CODE void Fee_AdvanceStartup(MemIf_JobResultType result)
{
    switch (fee_engine.phase) {
        case FEE_PROBE_BANK:
            Fee_Issue(
                Fls_Read(
                    Fee_Bank(fee_engine.target),
                    fee_config->buffer,
                    Fee_RecordSize(fee_config, 0u)),
                FEE_SELECT_BANK);
            break;
        case FEE_SELECT_BANK:
            Fee_SelectBank();
            break;
        case FEE_CHECK_STANDBY:
            Fee_CheckStandby();
            break;
        case FEE_PREPARE_BANK:
            if (result == MEMIF_BLOCK_INCONSISTENT) {
                Fee_Issue(
                    Fls_Erase(Fee_Bank(fee_engine.target), fee_config->bank_size),
                    FEE_PREPARED_BANK);
            } else {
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
            if (result == MEMIF_BLOCK_INCONSISTENT) {
                Fee_SealTail();
            } else {
                Fee_EndScan();
            }
            break;
        default:
            Fee_Fail();
            break;
    }
}

static FEE_CODE void Fee_AdvanceJob(const Fee_JobType *job, MemIf_JobResultType result)
{
    switch (fee_engine.phase) {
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
        case FEE_ROTATION_DONE:
        case FEE_READ_DONE:
            fee_engine.phase = FEE_READY;
            Fee_Complete(MEMIF_JOB_OK);
            break;
        case FEE_FAILED:
            if (job->operation != FEE_IDLE) {
                Fee_Complete(MEMIF_JOB_FAILED);
            }
            break;
        default:
            Fee_AdvanceStartup(result);
            break;
    }
}

static FEE_CODE void Fee_Tick(const Fee_JobType *job)
{
    MemIf_JobResultType result = MEMIF_JOB_OK;
    if (fee_engine.waiting) {
        const MemIf_StatusType status = Fls_GetStatus();
        if (status == MEMIF_IDLE) {
            result = Fls_GetJobResult();
            fee_engine.waiting = FALSE;
        } else if (status == MEMIF_UNINIT) {
            fee_engine.waiting = FALSE;
            result = MEMIF_JOB_FAILED;
        } else {
            /* Fls still owns the transfer buffer. */
        }
    }
    if (!fee_engine.waiting) {
        const boolean comparing = (fee_engine.phase == FEE_PREPARE_BANK) ||
            (fee_engine.phase == FEE_SCAN_TAIL) || (fee_engine.phase == FEE_CHECK_EQUAL);
        if ((result != MEMIF_JOB_OK) && !(comparing && (result == MEMIF_BLOCK_INCONSISTENT))) {
            Fee_Fail();
        } else {
            Fee_AdvanceJob(job, result);
        }
    }
}
#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"

/* === Public Functions & Callbacks ======================================= */
#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"
FEE_CODE void Fee_Init(const Fee_ConfigType *ConfigPtr)
{
    const uint8 error = Fee_CheckConfig(ConfigPtr);
    if (error != 0u) {
        (void)Det_ReportError(FEE_MODULE_ID, 0u, FEE_API_INIT, error);
    } else {
        const Fee_EngineType initial = {.phase = FEE_PROBE_BANK, .active = FEE_NO_BANK};
        for (uint16 i = 0u; i < ConfigPtr->count; ++i) {
            ConfigPtr->index[i] = 0u;
        }
        SchM_Enter_Fee_FEE_STATE();
        fee_config = ConfigPtr;
        fee_engine = initial;
        fee_job.operation = FEE_IDLE;
        fee_result = MEMIF_JOB_PENDING;
        fee_starting = TRUE;
        SchM_Exit_Fee_FEE_STATE();
    }
}

FEE_CODE Std_ReturnType
Fee_Read(uint16 BlockNumber, uint16 BlockOffset, uint8 *DataBufferPtr, uint16 Length)
{
    const Fee_JobType job = {0u, DataBufferPtr, NULL_PTR, BlockOffset, Length, FEE_READ};
    return Fee_Queue(FEE_API_READ, BlockNumber, job);
}

FEE_CODE Std_ReturnType Fee_Write(uint16 BlockNumber, const uint8 *DataBufferPtr)
{
    const Fee_JobType job = {0u, NULL_PTR, DataBufferPtr, 0u, 0u, FEE_WRITE};
    return Fee_Queue(FEE_API_WRITE, BlockNumber, job);
}

FEE_CODE Std_ReturnType Fee_InvalidateBlock(uint16 BlockNumber)
{
    const Fee_JobType job = {0u, NULL_PTR, NULL_PTR, 0u, 0u, FEE_INVALIDATE};
    return Fee_Queue(FEE_API_INVALIDATE_BLOCK, BlockNumber, job);
}

FEE_CODE MemIf_StatusType Fee_GetStatus(void)
{
    MemIf_StatusType status = MEMIF_UNINIT;
    SchM_Enter_Fee_FEE_STATE();
    if (fee_config != NULL_PTR) {
        status = fee_starting ? MEMIF_BUSY_INTERNAL : MEMIF_IDLE;
        if (fee_job.operation != FEE_IDLE) {
            status = MEMIF_BUSY;
        }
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
    SchM_Enter_Fee_FEE_STATE();
    const boolean run = (fee_config != NULL_PTR) && !fee_engine.running;
    const Fee_JobType job = fee_job;
    if (run) {
        fee_engine.running = TRUE;
    }
    SchM_Exit_Fee_FEE_STATE();
    if (run) {
        if ((fee_engine.phase == FEE_PROBE_BANK) && (Fls_GetStatus() != MEMIF_IDLE)) {
            Fee_Fail();
        } else {
            Fee_Tick(&job);
        }
        SchM_Enter_Fee_FEE_STATE();
        fee_engine.running = FALSE;
        SchM_Exit_Fee_FEE_STATE();
    }
}
#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"
