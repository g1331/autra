/** @file Flash EEPROM emulation APIs for the configured logical slots. */
#ifndef FEE_H
#define FEE_H

/* === Includes =========================================================== */
#include "Fee_Version.h"
#include "MemIf_Types.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FEE_AR_RELEASE_MAJOR_VERSION) || !defined(FEE_AR_RELEASE_MINOR_VERSION)
#error "Fee.h -> Fee_Version.h: missing AUTOSAR release"
#elif (FEE_AR_RELEASE_MAJOR_VERSION != 4U) || (FEE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.h -> Fee_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Fee.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Fee.h -> Fee_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.h -> Fee_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Types ======================================================= */
/** Persistent identity and length of a logical block. */
typedef struct {
    uint16 number; /**< Unique logical Fee block number. */
    uint16 length; /**< Full payload length in bytes. */
} Fee_BlockType;

/** Selected layout and statically allocated workspace for two consecutive flash banks.
 * Reserve the complete range exclusively for Fee in the configured Fls device.
 * With H = 20 rounded up to a write page, the bank header uses H + page_size bytes.
 * Each record uses that overhead plus the payload rounded up to a write page.
 * Each bank must fit one complete block set and one additional largest record.
 */
typedef struct {
    const Fee_BlockType *blocks; /**< Immutable table of configured blocks. */
    uint16 count;                /**< Positive number of configured blocks. */
    uint32 base;                 /**< Bank 0 byte address, erase-sector aligned. */
    uint32 bank_size;            /**< Bytes per bank, a multiple of sector_size. */
    uint32 sector_size;          /**< Configured Fls erase sector size in bytes. */
    uint32 page_size;            /**< Configured Fls write page size in bytes. */
    uint32 layout_id;            /**< Changes when the persisted layout becomes incompatible. */
    uint32 *index;               /**< Fee-owned workspace with one address per configured block. */
    uint8 *buffer;               /**< Fee-owned DMA-compatible transfer workspace. */
    uint32 buffer_size;          /**< Bytes in buffer, enough for padded payload or bank header. */
} Fee_ConfigType;

/* === Public Functions & Callbacks ======================================= */
#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"

/** Select the flash layout and queue an asynchronous bank scan.
 * @param[in] ConfigPtr Immutable layout, descriptors and writable workspace.
 * @par Return
 * None.
 * Preconditions: Fls is initialized and no Fee/Fls servicing is concurrent with initialization.
 * Context: Serialized startup.
 * Reentrancy: Non-reentrant.
 * Ownership: Borrows the configuration and exclusively uses its workspace.
 */
FEE_CODE void Fee_Init(const Fee_ConfigType *ConfigPtr);

/** Queue a slice read.
 * @param[in] BlockNumber Configured logical block number.
 * @param[in] BlockOffset Offset inside the block.
 * @param[out] DataBufferPtr Destination for the requested bytes.
 * @param[in] Length Positive byte count within the remaining block.
 * @return E_OK when queued, E_NOT_OK for invalid arguments or an occupied queue.
 * Preconditions: Initialized Fee and a valid buffer.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: The destination remains writable until completion.
 */
FEE_CODE Std_ReturnType
Fee_Read(uint16 BlockNumber, uint16 BlockOffset, uint8 *DataBufferPtr, uint16 Length);

/** Queue a full slot write.
 * @param[in] BlockNumber Configured logical block number.
 * @param[in] DataBufferPtr Source containing the full configured block.
 * @return E_OK when queued, E_NOT_OK for invalid arguments or an occupied queue.
 * Preconditions: Initialized Fee and a valid buffer.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: The caller keeps the source stable until completion.
 */
FEE_CODE Std_ReturnType Fee_Write(uint16 BlockNumber, const uint8 *DataBufferPtr);

/** Queue logical invalidation.
 * @param[in] BlockNumber Configured logical block number.
 * @return E_OK when queued, E_NOT_OK for an invalid block or occupied queue.
 * Preconditions: Initialized Fee.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_CODE Std_ReturnType Fee_InvalidateBlock(uint16 BlockNumber);

/** Observe initialization and execution state.
 * @return MEMIF_UNINIT, MEMIF_BUSY_INTERNAL during startup, MEMIF_IDLE or MEMIF_BUSY.
 * Preconditions: May be called before initialization.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_CODE MemIf_StatusType Fee_GetStatus(void);

/** Observe completion of the last accepted job.
 * @return The most recent job result. Before initialization, reports FEE_E_UNINIT.
 * Preconditions: Fee initialized.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_CODE MemIf_JobResultType Fee_GetJobResult(void);

/** Advance startup, a logical block job or bank rotation over Fls.
 * @par Return
 * None.
 * Preconditions: Outside all exclusive areas. Call cyclically alongside Fls_MainFunction.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: Retains job buffers until the corresponding Fls operation settles.
 */
FEE_CODE void Fee_MainFunction(void);

#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"

#endif
