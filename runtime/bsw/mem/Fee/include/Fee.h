/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Fee.h
 *  @module    Fee  (BSW / Memory)
 *  @brief     Flash EEPROM emulation (Fee) APIs over MemAcc (R24-11).
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef FEE_H
#define FEE_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Fee_Version.h"
#include "MemAcc_GeneralTypes.h"
#include "MemIf_Types.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(FEE_AR_RELEASE_MAJOR_VERSION) || !defined(FEE_AR_RELEASE_MINOR_VERSION)
#error "Fee.h -> Fee_Version.h: missing AUTOSAR release"
#elif (FEE_AR_RELEASE_MAJOR_VERSION != 4U) || (FEE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.h -> Fee_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMACC_AR_RELEASE_MAJOR_VERSION) || !defined(MEMACC_AR_RELEASE_MINOR_VERSION)
#error "Fee.h -> MemAcc_GeneralTypes.h: missing AUTOSAR release"
#elif (MEMACC_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMACC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.h -> MemAcc_GeneralTypes.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMIF_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(MEMIF_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Fee.h -> MemIf_Types.h: missing AUTOSAR release"
#elif (MEMIF_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMIF_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Fee.h -> MemIf_Types.h: incompatible AUTOSAR release"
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

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/* Development and runtime errors (SWS_Fee_00010, SWS_Fee_91002). */
#define FEE_E_UNINIT            0x01u /**< Service called when Fee is uninitialized. */
#define FEE_E_INVALID_BLOCK_NO  0x02u /**< Unknown, reserved, or non-immediate block number. */
#define FEE_E_INVALID_BLOCK_OFS 0x03u /**< Block read offset outside block length. */
#define FEE_E_PARAM_POINTER     0x04u /**< NULL pointer argument. */
#define FEE_E_INVALID_BLOCK_LEN 0x05u /**< Invalid block length or geometry. */
#define FEE_E_BUSY              0x06u /**< Service called while a job is already pending. */
#define FEE_E_INVALID_CANCEL    0x08u /**< Fee_Cancel called when status is not MEMIF_BUSY. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Upper-layer completion or error notification callback (FeeNvmJobEnd/ErrorNotification). */
typedef void (*Fee_NotificationType)(void);

/** Persistent identity, length and wear attributes of a logical block. */
typedef struct
{
    uint16  number;       /**< Unique logical Fee block number (excluding 0x0000 and 0xFFFF). */
    uint16  length;       /**< Full payload length in bytes. */
    boolean immediate;    /**< TRUE for immediate data blocks supporting EraseImmediateBlock. */
    uint32  write_cycles; /**< Configured expected write/erase cycles for wear management. */
} Fee_BlockType;

/** Selected layout, MemAcc binding, callbacks and statically allocated workspace for two banks.
 * With H = 20 rounded up to a virtual/write page, the bank header uses H + page_size bytes.
 * Each record uses that overhead plus the payload rounded up to a page.
 * Each bank must fit one complete block set and one additional largest record.
 */
typedef struct
{
    const Fee_BlockType     *blocks;          /**< Immutable table of configured blocks. */
    uint16                   count;           /**< Positive number of configured blocks. */
    uint32                   base;            /**< Bank 0 logical address inside address_area_id. */
    uint32                   bank_size;       /**< Bytes per bank, a multiple of sector_size. */
    uint32                   sector_size;     /**< Configured erase sector size in bytes. */
    uint32                   page_size;       /**< Configured virtual/write page size in bytes. */
    uint32                   layout_id;       /**< Changes when persisted layout becomes incompatible. */
    uint32                  *index;           /**< Fee-owned workspace with one entry per block. */
    uint8                   *buffer;          /**< Fee-owned aligned transfer workspace. */
    uint32                   buffer_size;     /**< Bytes in buffer, enough for padded payload/header. */
    MemAcc_AddressAreaIdType address_area_id; /**< Bound MemAcc address area identifier. */
    Fee_NotificationType     nvm_job_end;     /**< Optional upper success notification callback. */
    Fee_NotificationType     nvm_job_error;   /**< Optional upper failure/cancel notification callback. */
} Fee_ConfigType;

/* ============================================================================
 *  [05] PUBLIC DATA
 * ============================================================================ */

#define FEE_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Fee_MemMap.h"
/** Active pre-compile Fee layout provided by Fee_PBcfg.c when generated. */
extern const FEE_SEC_CONFIG_DATA Fee_ConfigType Fee_Config;
#define FEE_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED
#include "Fee_MemMap.h"

/* ============================================================================
 *  [06] PUBLIC API
 * ============================================================================ */

#define FEE_START_SEC_CODE
#include "Fee_MemMap.h"

/** Select the flash layout and queue an asynchronous bank scan over MemAcc (SWS_Fee_00085).
 * @param[in] ConfigPtr Immutable layout, descriptors, MemAcc binding and writable workspace.
 * @par Return
 * None.
 * Preconditions: MemAcc and its lower driver are initialized; no concurrent Fee servicing.
 * Context: Serialized startup outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Borrows the configuration and exclusively uses its workspace.
 */
FEE_SEC_CODE void Fee_Init(const Fee_ConfigType *ConfigPtr);

/** Queue a slice read (SWS_Fee_00087).
 * @param[in] BlockNumber Configured logical block number.
 * @param[in] BlockOffset Offset inside the block.
 * @param[out] DataBufferPtr Destination for the requested bytes.
 * @param[in] Length Positive byte count within the remaining block.
 * @return E_OK when queued, E_NOT_OK for invalid arguments or an occupied queue.
 * Preconditions: Initialized Fee and a valid buffer.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The destination remains writable until completion.
 */
FEE_SEC_CODE Std_ReturnType Fee_Read(uint16 BlockNumber, uint16 BlockOffset, uint8 *DataBufferPtr, uint16 Length);

/** Queue a full slot write (SWS_Fee_00088).
 * @param[in] BlockNumber Configured logical block number.
 * @param[in] DataBufferPtr Source containing the full configured block.
 * @return E_OK when queued, E_NOT_OK for invalid arguments or an occupied queue.
 * Preconditions: Initialized Fee and a valid buffer.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The caller keeps the source stable until completion.
 */
FEE_SEC_CODE Std_ReturnType Fee_Write(uint16 BlockNumber, const uint8 *DataBufferPtr);

/** Cancel an ongoing upper-layer Fee job and forward cancellation to MemAcc (SWS_Fee_00089).
 * @par Return
 * None.
 * Preconditions: Initialized Fee; reports FEE_E_INVALID_CANCEL if status is not MEMIF_BUSY.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Releases caller buffers and notifies nvm_job_error if configured.
 */
FEE_SEC_CODE void Fee_Cancel(void);

/** Observe initialization and execution state (SWS_Fee_00090).
 * @return MEMIF_UNINIT, MEMIF_BUSY_INTERNAL during startup, MEMIF_IDLE or MEMIF_BUSY.
 * Preconditions: May be called before initialization.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_SEC_CODE MemIf_StatusType Fee_GetStatus(void);

/** Observe completion of the last accepted upper-layer job (SWS_Fee_00091).
 * @return The most recent job result; before initialization reports FEE_E_UNINIT.
 * Preconditions: Fee initialized.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_SEC_CODE MemIf_JobResultType Fee_GetJobResult(void);

/** Queue logical invalidation (SWS_Fee_00092).
 * @param[in] BlockNumber Configured logical block number.
 * @return E_OK when queued, E_NOT_OK for an invalid block or occupied queue.
 * Preconditions: Initialized Fee.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_SEC_CODE Std_ReturnType Fee_InvalidateBlock(uint16 BlockNumber);

/** Ensure space is pre-erased for an immediate data block (SWS_Fee_00094).
 * @param[in] BlockNumber Configured immediate logical block number.
 * @return E_OK when queued, E_NOT_OK for invalid/non-immediate block or busy state.
 * Preconditions: Initialized Fee and block configured with immediate = TRUE.
 * Context: Memory stack owner task outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_SEC_CODE Std_ReturnType Fee_EraseImmediateBlock(uint16 BlockNumber);

/** Standard R24-11 lower completion callback for Fee (SWS_Fee_00095).
 * @par Return
 * None.
 * Preconditions: Called outside FEE_STATE upon lower asynchronous operation completion.
 * Context: Lower memory notification callback or test harness.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_SEC_CODE void Fee_JobEndNotification(void);

/** MemAcc AddressAreaJobEndNotification adapter forwarding results into Fee.
 * @param[in] AddressAreaId Completing MemAcc address area identifier.
 * @param[in] JobResult Consolidated MemAcc job result.
 * @par Return
 * None.
 * Preconditions: Configured as MemAccJobEndNotificationName for the Fee address area.
 * Context: MemAcc completion callback outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
FEE_SEC_CODE void Fee_MemAccJobEndNotification(MemAcc_AddressAreaIdType AddressAreaId, MemAcc_JobResultType JobResult);

/** Advance startup, a logical block job or bank rotation over MemAcc (SWS_Fee_00097).
 * @par Return
 * None.
 * Preconditions: Outside all exclusive areas. Call cyclically alongside MemAcc/Fls main functions.
 * Context: Memory stack owner task.
 * Reentrancy: Non-reentrant.
 * Ownership: Retains job buffers until the corresponding MemAcc operation settles.
 */
FEE_SEC_CODE void Fee_MainFunction(void);

#define FEE_STOP_SEC_CODE
#include "Fee_MemMap.h"

#endif
