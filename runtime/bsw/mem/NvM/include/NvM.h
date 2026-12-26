/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      NvM.h
 *  @module    NvM  (BSW / Memory)
 *  @brief     AUTOSAR R24-11 NVRAM Manager (NvM) public types, configuration
 *             and services.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef NVM_H
#define NVM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "NvM_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(NVM_AR_RELEASE_MAJOR_VERSION) || !defined(NVM_AR_RELEASE_MINOR_VERSION)
#error "NvM.h -> NvM_Version.h: missing AUTOSAR release"
#elif (NVM_AR_RELEASE_MAJOR_VERSION != 4U) || (NVM_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.h -> NvM_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "NvM.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "NvM.h -> NvM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "NvM.h -> NvM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define NVM_API_CONFIG_CLASS_1 1u /**< Multi-block and status API class. */
#define NVM_API_CONFIG_CLASS_2 2u /**< Single-block read, write, restore, dataset, cancel. */
#define NVM_API_CONFIG_CLASS_3 3u /**< Full API with protection, erase, invalidate, init. */

#define NVM_REQ_OK                ((NvM_RequestResultType)0u) /**< Completed successfully. */
#define NVM_REQ_NOT_OK            ((NvM_RequestResultType)1u) /**< Completed with failure. */
#define NVM_REQ_PENDING           ((NvM_RequestResultType)2u) /**< Waiting for async completion. */
#define NVM_REQ_INTEGRITY_FAILED  ((NvM_RequestResultType)3u) /**< CRC check failed. */
#define NVM_REQ_BLOCK_SKIPPED     ((NvM_RequestResultType)4u) /**< Skipped during multi-block op. */
#define NVM_REQ_NV_INVALIDATED    ((NvM_RequestResultType)5u) /**< Underlying NV block is invalid. */
#define NVM_REQ_CANCELED          ((NvM_RequestResultType)6u) /**< Job canceled before execution. */
#define NVM_REQ_RESTORED_DEFAULTS ((NvM_RequestResultType)8u) /**< Recovered from ROM defaults. */

#define NVM_READ_BLOCK             ((NvM_BlockRequestType)0u) /**< ReadBlock / ReadPRAMBlock. */
#define NVM_WRITE_BLOCK            ((NvM_BlockRequestType)1u) /**< WriteBlock / WritePRAMBlock. */
#define NVM_RESTORE_BLOCK_DEFAULTS ((NvM_BlockRequestType)2u) /**< Restore(P)RAMBlockDefaults. */
#define NVM_ERASE_NV_BLOCK         ((NvM_BlockRequestType)3u) /**< EraseNvBlock. */
#define NVM_INVALIDATE_NV_BLOCK    ((NvM_BlockRequestType)4u) /**< InvalidateNvBlock. */
#define NVM_READ_ALL_BLOCK         ((NvM_BlockRequestType)5u) /**< ReadAll block completion. */

#define NVM_READ_ALL         ((NvM_MultiBlockRequestType)0u) /**< NvM_ReadAll completed. */
#define NVM_WRITE_ALL        ((NvM_MultiBlockRequestType)1u) /**< NvM_WriteAll completed. */
#define NVM_VALIDATE_ALL     ((NvM_MultiBlockRequestType)2u) /**< NvM_ValidateAll completed. */
#define NVM_FIRST_INIT_ALL   ((NvM_MultiBlockRequestType)3u) /**< NvM_FirstInitAll completed. */
#define NVM_CANCEL_WRITE_ALL ((NvM_MultiBlockRequestType)4u) /**< NvM_CancelWriteAll completed. */

#define NVM_INIT_READ_BLOCK             ((NvM_InitBlockRequestType)0u) /**< Init on ReadBlock. */
#define NVM_INIT_RESTORE_BLOCK_DEFAULTS ((NvM_InitBlockRequestType)1u) /**< Init on Restore. */
#define NVM_INIT_READ_ALL_BLOCK         ((NvM_InitBlockRequestType)2u) /**< Init on ReadAll. */
#define NVM_INIT_FIRST_INIT_ALL         ((NvM_InitBlockRequestType)3u) /**< Init on FirstInit. */

#define NVM_DEM_EVENT_PASSED 0u /**< Passed status value matching DEM_EVENT_STATUS_PASSED. */
#define NVM_DEM_EVENT_FAILED 1u /**< Failed status value matching DEM_EVENT_STATUS_FAILED. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Logical application block identifier (SWS_NvM_00471). */
typedef uint16 NvM_BlockIdType;

/** Asynchronous request result from the NvM ledger (SWS_NvM_00470). */
typedef uint8 NvM_RequestResultType;

/** Single-block request kind for job completion callbacks (SWS_NvM_91002). */
typedef uint8 NvM_BlockRequestType;

/** Multi-block request kind for multi-block callbacks (SWS_NvM_91003). */
typedef uint8 NvM_MultiBlockRequestType;

/** Default-data initialization request kind (SWS_NvM_91123). */
typedef uint8 NvM_InitBlockRequestType;

/** NVRAM block management category (SWS_NvM_00137). */
typedef enum
{
    NVM_BLOCK_NATIVE    = 0u, /**< Single NV block with optional ROM default. */
    NVM_BLOCK_REDUNDANT = 1u, /**< Dual NV copies with online read repair. */
    NVM_BLOCK_DATASET   = 2u  /**< Indexed array of NV and optional ROM datasets. */
} NvM_BlockManagementType;

/** Per-block job completion callback signature (SWS_NvM_00467). */
typedef Std_ReturnType (
    *NvM_SingleBlockCallbackType)(NvM_BlockRequestType BlockRequest, NvM_RequestResultType JobResult);

/** Multi-block job completion callback signature (SWS_NvM_00468). */
typedef void (
    *NvM_MultiBlockCallbackType)(NvM_MultiBlockRequestType MultiBlockRequest, NvM_RequestResultType JobResult);

/** Block default-data initialization callback signature (SWS_NvM_00469). */
typedef Std_ReturnType (*NvM_InitBlockCallbackType)(NvM_InitBlockRequestType InitBlockRequest);

/** Dem_SetEventStatus-compatible production error reporting provider. */
typedef Std_ReturnType (*NvM_ReportEventType)(uint16 EventId, uint8 EventStatus);

/** Optional Dem event identifiers and reporter bound to NvM production errors. */
typedef struct
{
    NvM_ReportEventType report;             /**< Dem_SetEventStatus or NULL_PTR when unbound. */
    uint16              loss_of_redundancy; /**< NVM_E_LOSS_OF_REDUNDANCY Dem event ID, or 0u. */
    uint16              integrity_failed;   /**< NVM_E_INTEGRITY_FAILED Dem event ID, or 0u. */
    uint16              req_failed;         /**< NVM_E_REQ_FAILED Dem event ID, or 0u. */
    uint16              write_protected;    /**< NVM_E_WRITE_PROTECTED Dem event ID, or 0u. */
} NvM_DemEventsType;

/** Pre-compile block descriptor binding logical block attributes and storage slots. */
typedef struct
{
    NvM_BlockIdType             id;                       /**< Application block identifier (>= 2). */
    uint16                      slot_a;                   /**< Base physical Fee block number (base << bits). */
    uint16                      slot_b;                   /**< Second Fee block number for REDUNDANT, or 0u. */
    uint16                      length;                   /**< Payload byte count. */
    uint8                       crc_bytes;                /**< Serialized checksum width (0, 1, 2 or 4). */
    uint8                       device_index;             /**< Target MemIf device index. */
    NvM_BlockManagementType     management;               /**< Native, redundant or dataset storage type. */
    uint8                       nv_block_num;             /**< Number of NV copies/datasets (1..255). */
    uint8                       rom_block_num;            /**< Number of ROM datasets (0..254). */
    uint8                       priority;                 /**< Job priority (0 = immediate, 1..255 = standard). */
    uint8                       max_read_retries;         /**< Additional read retries on error/CRC fail (0..7). */
    uint8                       max_write_retries;        /**< Additional write retries on write fail (0..7). */
    boolean                     write_prot;               /**< Initial write protection enabled. */
    boolean                     write_once;               /**< Lock write protection after first valid read/write. */
    boolean                     select_read_all;          /**< Process block during NvM_ReadAll. */
    boolean                     select_write_all;         /**< Process block during NvM_WriteAll. */
    boolean                     select_first_init_all;    /**< Process block during NvM_FirstInitAll. */
    boolean                     use_set_ram_block_status; /**< Gate WriteAll on RAM valid/changed state. */
    boolean                     auto_validation;          /**< Enable RAM validation in NvM_ValidateAll. */
    uint8                      *ram;                      /**< Permanent RAM image, or NULL_PTR. */
    const uint8                *rom;                      /**< Default ROM payload array, or NULL_PTR. */
    NvM_SingleBlockCallbackType single_callback;          /**< Optional single-block completion hook. */
    NvM_InitBlockCallbackType   init_callback;            /**< Optional default-data init hook. */
} NvM_BlockType;

/** Pre-compile NvM module configuration selector (SWS_NvM_00447). */
typedef struct
{
    const NvM_BlockType       *blocks;                 /**< Configured block descriptor table. */
    uint16                     block_count;            /**< Number of configured descriptors. */
    uint8                     *transfer_buffer;        /**< Shared transfer buffer for max slot size. */
    uint8                      dataset_selection_bits; /**< Shift width for dataset/redundant indexing. */
    boolean                    polling_mode;           /**< TRUE for MemIf polling, FALSE for callbacks. */
    boolean                    job_prioritization;     /**< TRUE to enable immediate queue & priorities. */
    NvM_MultiBlockCallbackType multi_callback;         /**< Optional multi-block completion hook. */
    NvM_DemEventsType          dem;                    /**< Optional Dem production error bindings. */
} NvM_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define NVM_START_SEC_CODE
#include "NvM_MemMap.h"

/** Initialize the NvM request queues, admin states and configuration selector.
 * @param[in] ConfigPtr Configuration pointer, or NULL_PTR for pre-compile NvM_Config.
 * @par Return
 * None.
 * Preconditions: Underlying MemIf/Fee/MemAcc/Fls stack initialized; no job in flight.
 * Context: Serialized startup.
 * Reentrancy: Non-reentrant.
 * Ownership: ConfigPtr, if non-NULL, must remain valid while NvM is initialized.
 */
NVM_SEC_CODE void NvM_Init(const NvM_ConfigType *ConfigPtr);

/** Observe the current or last asynchronous request result of a block or multi-block job.
 * @param[in] BlockId Configured block ID, or 0 for the multi-block result.
 * @param[out] RequestResultPtr Destination receiving the result status.
 * @return E_OK on success, E_NOT_OK leaves RequestResultPtr untouched.
 * Preconditions: Initialized NvM and valid output pointer.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: No caller pointer is retained.
 */
NVM_SEC_CODE Std_ReturnType NvM_GetErrorStatus(NvM_BlockIdType BlockId, NvM_RequestResultType *RequestResultPtr);

/** Update the valid/changed status of a permanent RAM block (SWS_NvM_00453).
 * @param[in] BlockId Configured block identifier.
 * @param[in] BlockChanged TRUE marks RAM valid and changed; FALSE marks invalid/unchanged.
 * @return E_OK on acceptance, E_NOT_OK on rejection.
 * Preconditions: Initialized NvM, NVM_SET_RAM_BLOCK_STATUS_API enabled, block not pending.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: None.
 */
NVM_SEC_CODE Std_ReturnType NvM_SetRamBlockStatus(NvM_BlockIdType BlockId, boolean BlockChanged);

/** Queue restoration of selected permanent RAM blocks (SWS_NvM_00460).
 * @par Return
 * None.
 * Preconditions: Initialized NvM and no pending multi-block request.
 * Context: ECU startup or integration task.
 * Reentrancy: Non-reentrant.
 * Ownership: Permanent RAM blocks remain owned by NvM while pending.
 */
NVM_SEC_CODE void NvM_ReadAll(void);

/** Queue persistence of selected permanent RAM blocks (SWS_NvM_00461).
 * @par Return
 * None.
 * Preconditions: Initialized NvM and no pending multi-block request.
 * Context: ECU task or serialized graceful shutdown.
 * Reentrancy: Non-reentrant.
 * Ownership: Permanent RAM blocks stay stable until completion.
 */
NVM_SEC_CODE void NvM_WriteAll(void);

/** Request cancellation of a pending or running NvM_WriteAll job (SWS_NvM_00458).
 * @par Return
 * None.
 * Preconditions: Initialized NvM.
 * Context: ECU task or shutdown handler.
 * Reentrancy: Non-reentrant.
 * Ownership: None.
 */
NVM_SEC_CODE void NvM_CancelWriteAll(void);

/** Select the active dataset index for a dataset NVRAM block (SWS_NvM_00448).
 * @param[in] BlockId Configured dataset block identifier.
 * @param[in] DataIndex Zero-based index across NV and optional ROM datasets.
 * @return E_OK on success, E_NOT_OK on rejection or non-dataset block.
 * Preconditions: Initialized NvM, API Class >= 2, block not pending.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: None.
 */
NVM_SEC_CODE Std_ReturnType NvM_SetDataIndex(NvM_BlockIdType BlockId, uint8 DataIndex);

/** Read the currently selected dataset index of a dataset NVRAM block (SWS_NvM_00449).
 * @param[in] BlockId Configured block identifier.
 * @param[out] DataIndexPtr Destination for the dataset index (set to 0 for non-dataset).
 * @return E_OK for dataset blocks, E_NOT_OK on rejection or non-dataset block.
 * Preconditions: Initialized NvM, API Class >= 2, non-NULL output pointer.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: No caller pointer is retained.
 */
NVM_SEC_CODE Std_ReturnType NvM_GetDataIndex(NvM_BlockIdType BlockId, uint8 *DataIndexPtr);

/** Queue an asynchronous block read with CRC verification and redundant recovery (SWS_NvM_00454).
 * @param[in] BlockId Configured block identifier.
 * @param[out] DstPtr Temporary destination of block length, or NULL_PTR for permanent RAM.
 * @return E_OK when queued, E_NOT_OK on rejection.
 * Preconditions: Initialized NvM, API Class >= 2, valid destination or permanent RAM.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: Supplied DstPtr must remain writable until completion.
 */
NVM_SEC_CODE Std_ReturnType NvM_ReadBlock(NvM_BlockIdType BlockId, void *DstPtr);

/** Queue an asynchronous block write with CRC generation and write retries (SWS_NvM_00455).
 * @param[in] BlockId Configured block identifier.
 * @param[in] SrcPtr Temporary source of block length, or NULL_PTR for permanent RAM.
 * @return E_OK when queued, E_NOT_OK on rejection.
 * Preconditions: Initialized NvM, API Class >= 2, block writable and not pending.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: Supplied SrcPtr must remain stable until completion.
 */
NVM_SEC_CODE Std_ReturnType NvM_WriteBlock(NvM_BlockIdType BlockId, const void *SrcPtr);

/** Queue asynchronous restoration of ROM/InitCallback defaults to RAM (SWS_NvM_00456).
 * @param[in] BlockId Configured block identifier.
 * @param[out] DstPtr Temporary destination of block length, or NULL_PTR for permanent RAM.
 * @return E_OK when queued, E_NOT_OK on rejection.
 * Preconditions: Initialized NvM, API Class >= 2, block has default ROM or InitCallback.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: Supplied DstPtr must remain writable until completion.
 */
NVM_SEC_CODE Std_ReturnType NvM_RestoreBlockDefaults(NvM_BlockIdType BlockId, void *DstPtr);

/** Queue an asynchronous read directly into the configured permanent RAM block (SWS_NvM_00764).
 * @param[in] BlockId Configured block identifier with permanent RAM.
 * @return E_OK when queued, E_NOT_OK on rejection.
 * Preconditions: Initialized NvM, API Class >= 2, permanent RAM configured.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: Permanent RAM remains owned by NvM while pending.
 */
NVM_SEC_CODE Std_ReturnType NvM_ReadPRAMBlock(NvM_BlockIdType BlockId);

/** Queue an asynchronous write directly from the configured permanent RAM block (SWS_NvM_00793).
 * @param[in] BlockId Configured block identifier with permanent RAM.
 * @return E_OK when queued, E_NOT_OK on rejection.
 * Preconditions: Initialized NvM, API Class >= 2, permanent RAM configured and block writable.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: Permanent RAM remains stable until completion.
 */
NVM_SEC_CODE Std_ReturnType NvM_WritePRAMBlock(NvM_BlockIdType BlockId);

/** Queue asynchronous restoration of defaults into the permanent RAM block (SWS_NvM_00813).
 * @param[in] BlockId Configured block identifier with permanent RAM and defaults.
 * @return E_OK when queued, E_NOT_OK on rejection.
 * Preconditions: Initialized NvM, API Class >= 2, permanent RAM and defaults configured.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: Permanent RAM remains owned by NvM while pending.
 */
NVM_SEC_CODE Std_ReturnType NvM_RestorePRAMBlockDefaults(NvM_BlockIdType BlockId);

/** Cancel all queued (not yet active) single-block jobs for a block (SWS_NvM_00535).
 * @param[in] BlockId Configured block identifier.
 * @return E_OK if a queued job was canceled, E_NOT_OK otherwise.
 * Preconditions: Initialized NvM, API Class >= 2.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: None.
 */
NVM_SEC_CODE Std_ReturnType NvM_CancelJobs(NvM_BlockIdType BlockId);

/** Queue auto-validation of permanent RAM blocks configured for ValidateAll (SWS_NvM_00855).
 * @par Return
 * None.
 * Preconditions: Initialized NvM, API Class >= 2, no pending multi-block request.
 * Context: ECU or integration task.
 * Reentrancy: Non-reentrant.
 * Ownership: None.
 */
NVM_SEC_CODE void NvM_ValidateAll(void);

/** Enable or disable runtime write protection for a block (SWS_NvM_00450).
 * @param[in] BlockId Configured block identifier.
 * @param[in] ProtectionEnabled TRUE enables write protection, FALSE disables it.
 * @return E_OK on success, E_NOT_OK on rejection or write-once block.
 * Preconditions: Initialized NvM, API Class == 3, block not pending and not write-once.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: None.
 */
NVM_SEC_CODE Std_ReturnType NvM_SetBlockProtection(NvM_BlockIdType BlockId, boolean ProtectionEnabled);

/** Queue an asynchronous erase of an immediate-priority NV block (SWS_NvM_00457).
 * @param[in] BlockId Configured immediate block identifier (priority == 0).
 * @return E_OK when queued, E_NOT_OK on rejection.
 * Preconditions: Initialized NvM, API Class == 3, block priority == 0 and writable.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: None.
 */
NVM_SEC_CODE Std_ReturnType NvM_EraseNvBlock(NvM_BlockIdType BlockId);

/** Queue an asynchronous invalidation of an NV block (SWS_NvM_00459).
 * @param[in] BlockId Configured block identifier.
 * @return E_OK when queued, E_NOT_OK on rejection.
 * Preconditions: Initialized NvM, API Class == 3, block writable and not pending.
 * Context: ECU or integration task.
 * Reentrancy: Reentrant via NVM_STATE.
 * Ownership: None.
 */
NVM_SEC_CODE Std_ReturnType NvM_InvalidateNvBlock(NvM_BlockIdType BlockId);

/** Queue first-time initialization of selected NV blocks with defaults or invalidation
 * (SWS_NvM_91001).
 * @par Return
 * None.
 * Preconditions: Initialized NvM, API Class == 3, no pending multi-block request.
 * Context: ECU manufacturing/commissioning task.
 * Reentrancy: Non-reentrant.
 * Ownership: None.
 */
NVM_SEC_CODE void NvM_FirstInitAll(void);

/** Notification callback invoked by the lower layer on job completion (SWS_NvM_00462).
 * @par Return
 * None.
 * Preconditions: Initialized NvM.
 * Context: Lower-layer completion callback outside NVM_STATE.
 * Reentrancy: Non-reentrant.
 * Ownership: None.
 */
NVM_SEC_CODE void NvM_JobEndNotification(void);

/** Notification callback invoked by the lower layer on job error (SWS_NvM_00463).
 * @par Return
 * None.
 * Preconditions: Initialized NvM.
 * Context: Lower-layer error callback outside NVM_STATE.
 * Reentrancy: Non-reentrant.
 * Ownership: None.
 */
NVM_SEC_CODE void NvM_JobErrorNotification(void);

/** Advance queued and active NvM requests by one lower-layer step (SWS_NvM_00464).
 * @par Return
 * None.
 * Preconditions: May run while idle. Called outside all exclusive areas.
 * Context: Owner task or serialized lifecycle polling.
 * Reentrancy: Non-reentrant.
 * Ownership: None.
 */
NVM_SEC_CODE void NvM_MainFunction(void);

#define NVM_STOP_SEC_CODE
#include "NvM_MemMap.h"

#endif
