/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      WdgM.h
 *  @module    WdgM  (BSW / System)
 *  @brief     Watchdog Manager (WdgM) Alive, Deadline, and Logical supervision
 *             interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef WDGM_H
#define WDGM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "WdgM_Version.h"
#include "WdgIf_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(WDGM_AR_RELEASE_MAJOR_VERSION) || !defined(WDGM_AR_RELEASE_MINOR_VERSION)
#error "WdgM.h -> WdgM_Version.h: missing AUTOSAR release"
#elif (WDGM_AR_RELEASE_MAJOR_VERSION != 4U) || (WDGM_AR_RELEASE_MINOR_VERSION != 10U)
#error "WdgM.h -> WdgM_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(WDGIF_AR_RELEASE_MAJOR_VERSION) || !defined(WDGIF_AR_RELEASE_MINOR_VERSION)
#error "WdgM.h -> WdgIf_Types.h: missing AUTOSAR release"
#elif (WDGIF_AR_RELEASE_MAJOR_VERSION != 4U) || (WDGIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "WdgM.h -> WdgIf_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "WdgM.h -> WdgM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "WdgM.h -> WdgM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define WDGM_MAX_SUPERVISED_ENTITIES 16u /**< Maximum configured supervised entities. */
#define WDGM_MAX_ALIVE_SUPERVISIONS  16u /**< Maximum alive supervision rules per mode. */
#define WDGM_MAX_DEADLINES           16u /**< Maximum deadline supervision rules per mode. */
#define WDGM_MAX_LOGICAL_GRAPHS      16u /**< Maximum logical supervision graphs per mode. */
#define WDGM_MAX_TRIGGERS            8u  /**< Maximum watchdog trigger entries per mode. */

/* Local supervision status values (SWS_WdgM_91003). */
#define WDGM_LOCAL_STATUS_OK          0u /**< Supervised entity shows no supervision failures. */
#define WDGM_LOCAL_STATUS_FAILED      1u /**< Recoverable failure within allowed tolerance. */
#define WDGM_LOCAL_STATUS_EXPIRED     2u /**< Permanent supervision failure; cannot heal. */
#define WDGM_LOCAL_STATUS_DEACTIVATED 4u /**< Supervision deactivated in the current mode. */

/* Global supervision status values (SWS_WdgM_91004). */
#define WDGM_GLOBAL_STATUS_OK          0u /**< All active supervised entities are OK. */
#define WDGM_GLOBAL_STATUS_FAILED      1u /**< At least one SE failed within tolerance. */
#define WDGM_GLOBAL_STATUS_EXPIRED     2u /**< At least one SE expired; within global tolerance. */
#define WDGM_GLOBAL_STATUS_STOPPED     3u /**< Global tolerance exceeded; feeding stopped. */
#define WDGM_GLOBAL_STATUS_DEACTIVATED 4u /**< WdgM is uninitialized or deinitialized. */

/* Development errors (SWS_WdgM_00004). */
#define WDGM_E_UNINIT        0x10u /**< API called before WdgM_Init. */
#define WDGM_E_PARAM_CONFIG  0x11u /**< Invalid configuration passed to WdgM_Init. */
#define WDGM_E_PARAM_MODE    0x12u /**< Invalid mode identifier passed to API. */
#define WDGM_E_PARAM_SEID    0x13u /**< Invalid supervised entity identifier. */
#define WDGM_E_INV_POINTER   0x14u /**< Invalid or NULL pointer passed to API. */
#define WDGM_E_CPID          0x16u /**< Invalid checkpoint identifier for SE. */
#define WDGM_E_NO_DEINIT     0x1Au /**< WdgM_Init called while already initialized. */
#define WDGM_E_INIT_FAILED   0x1Bu /**< WdgM_Init failed due to invalid configuration. */
#define WDGM_E_PARAM_POINTER 0x1Cu /**< NULL pointer passed to WdgM_GetVersionInfo. */

/* Runtime errors (SWS_WdgM_00004). */
#define WDGM_E_DISABLE_NOT_ALLOWED 0x15u /**< OFF mode requested when WdgMOffModeEnabled is FALSE. */
#define WDGM_E_SEDEACTIVATED       0x19u /**< Checkpoint reached for a deactivated SE. */
#define WDGM_E_SET_MODE            0x1Du /**< Lower-layer WdgIf_SetMode failed. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Numeric identifier of a Supervised Entity (SWS_WdgM_91001). */
typedef uint16 WdgM_SupervisedEntityIdType;

/** Numeric identifier of a Checkpoint within a Supervised Entity (SWS_WdgM_91002). */
typedef uint16 WdgM_CheckpointIdType;

/** Local supervision status of one Supervised Entity (SWS_WdgM_91003). */
typedef uint8 WdgM_LocalStatusType;

/** Global supervision status of WdgM (SWS_WdgM_91004). */
typedef uint8 WdgM_GlobalStatusType;

/** Numeric identifier of a configured WdgM mode (SWS_WdgM_91005). */
typedef uint8 WdgM_ModeType;

/** Counter identifier matching AUTOSAR OS CounterType for deadline supervision. */
typedef uint8 WdgM_CounterIdType;

/** Monotonic tick value matching AUTOSAR OS TickType for deadline supervision. */
typedef uint32 WdgM_TickType;

/** OS counter read hook compatible with AUTOSAR OS GetCounterValue. */
typedef Std_ReturnType (*WdgM_GetCounterValueFnType)(WdgM_CounterIdType CounterID, WdgM_TickType *Value);

/** OS elapsed counter tick hook compatible with AUTOSAR OS GetElapsedValue. */
typedef Std_ReturnType (
    *WdgM_GetElapsedValueFnType)(WdgM_CounterIdType CounterID, WdgM_TickType *Value, WdgM_TickType *ElapsedValue);

/** Static descriptor for one Supervised Entity and its valid checkpoints. */
typedef struct
{
    WdgM_SupervisedEntityIdType  se_id;            /**< Unique numeric SE identifier. */
    const WdgM_CheckpointIdType *checkpoints;      /**< Array of valid checkpoint IDs for this SE. */
    uint16                       checkpoint_count; /**< Number of checkpoints in this SE (>= 1). */
} WdgM_SupervisedEntityConfigType;

/** Per-mode local status activation and alive failure tolerance for one SE. */
typedef struct
{
    WdgM_SupervisedEntityIdType se_id;                      /**< Target supervised entity ID. */
    uint8                       failed_alive_ref_cycle_tol; /**< Allowed consecutive failed alive ref cycles. */
} WdgM_LocalStatusParamType;

/** Per-mode Alive Supervision rule bound to one checkpoint. */
typedef struct
{
    WdgM_SupervisedEntityIdType se_id;                 /**< Target supervised entity ID. */
    WdgM_CheckpointIdType       checkpoint_id;         /**< Monitored checkpoint ID. */
    uint16                      expected_indications;  /**< Expected checkpoint count per reference cycle. */
    uint8                       min_margin;            /**< Allowed count below expected_indications. */
    uint8                       max_margin;            /**< Allowed count above expected_indications. */
    uint16                      supervision_ref_cycle; /**< Number of MainFunction cycles per evaluation (>= 1). */
} WdgM_AliveSupervisionConfigType;

/** Per-mode Deadline Supervision rule between a start and stop checkpoint pair. */
typedef struct
{
    WdgM_SupervisedEntityIdType se_id;         /**< Target supervised entity ID. */
    WdgM_CheckpointIdType       start_cp_id;   /**< Checkpoint starting the deadline measurement. */
    WdgM_CheckpointIdType       stop_cp_id;    /**< Checkpoint stopping the deadline measurement. */
    WdgM_CounterIdType          os_counter_id; /**< OS counter used for elapsed tick measurement. */
    WdgM_TickType               min_ticks;     /**< Minimum allowed elapsed counter ticks. */
    WdgM_TickType               max_ticks;     /**< Maximum allowed elapsed counter ticks. */
} WdgM_DeadlineSupervisionConfigType;

/** Node entry in a Logical Supervision graph (internal or external). */
typedef struct
{
    WdgM_SupervisedEntityIdType se_id;         /**< Supervised entity owning this checkpoint. */
    WdgM_CheckpointIdType       checkpoint_id; /**< Checkpoint identifier within se_id. */
    boolean                     is_initial;    /**< TRUE when graph execution may start here. */
    boolean                     is_final;      /**< TRUE when graph execution may terminate here. */
} WdgM_LogicalNodeConfigType;

/** Directed legal transition between two checkpoints in a Logical Supervision graph. */
typedef struct
{
    WdgM_SupervisedEntityIdType src_se_id; /**< Source supervised entity ID. */
    WdgM_CheckpointIdType       src_cp_id; /**< Source checkpoint ID. */
    WdgM_SupervisedEntityIdType dst_se_id; /**< Destination supervised entity ID. */
    WdgM_CheckpointIdType       dst_cp_id; /**< Destination checkpoint ID. */
} WdgM_LogicalTransitionConfigType;

/** Logical Supervision graph covering either internal or external transitions. */
typedef struct
{
    const WdgM_LogicalNodeConfigType       *nodes;            /**< Participating checkpoints. */
    uint16                                  node_count;       /**< Number of nodes in this graph. */
    const WdgM_LogicalTransitionConfigType *transitions;      /**< Legal directed transitions. */
    uint16                                  transition_count; /**< Number of directed transitions. */
} WdgM_LogicalGraphConfigType;

/** Per-mode watchdog trigger parameters routed through WdgIf. */
typedef struct
{
    uint8          wdg_device_index;     /**< Target WdgIf device index. */
    WdgIf_ModeType wdg_mode;             /**< Watchdog mode selected for this WdgM mode. */
    uint16         trigger_condition_ms; /**< Trigger timeout window in ms (>= 1). */
} WdgM_TriggerConfigType;

/** Complete supervision and trigger configuration for one WdgM mode. */
typedef struct
{
    WdgM_ModeType                             mode_id;                       /**< Unique numeric mode ID. */
    uint16                                    expired_supervision_cycle_tol; /**< Allowed global EXPIRED cycles. */
    const WdgM_LocalStatusParamType          *local_status_params;           /**< Active SEs in this mode. */
    uint8                                     local_status_param_count;      /**< Number of active SE entries. */
    const WdgM_AliveSupervisionConfigType    *alive_supervisions;            /**< Alive supervision rules. */
    uint8                                     alive_count;                   /**< Number of alive rules. */
    const WdgM_DeadlineSupervisionConfigType *deadlines;                     /**< Deadline supervision rules. */
    uint8                                     deadline_count;                /**< Number of deadline rules. */
    const WdgM_LogicalGraphConfigType        *logical_graphs;                /**< Logical supervision graphs. */
    uint8                                     logical_graph_count;           /**< Number of logical graphs. */
    const WdgM_TriggerConfigType             *triggers;                      /**< Watchdog trigger entries. */
    uint8                                     trigger_count;                 /**< Number of trigger entries. */
} WdgM_ModeConfigType;

/** Top-level configuration set passed to WdgM_Init (SWS_WdgM_91006). */
typedef struct
{
    WdgM_ModeType                          initial_mode;             /**< Mode activated on WdgM_Init. */
    const WdgM_SupervisedEntityConfigType *entities;                 /**< All configured SEs. */
    uint8                                  entity_count;             /**< Number of SEs (1..16). */
    const WdgM_ModeConfigType             *modes;                    /**< All configured modes. */
    uint8                                  mode_count;               /**< Number of modes (>= 1). */
    boolean                                dev_error_detect;         /**< TRUE to report DET errors. */
    boolean                                off_mode_enabled;         /**< TRUE to permit WDGIF_OFF_MODE. */
    boolean                                enable_timeout_detection; /**< TRUE to check deadline timeouts. */
    boolean                                immediate_reset;          /**< TRUE for immediate stop on expiry. */
    WdgM_GetCounterValueFnType             get_counter_value;        /**< OS GetCounterValue hook. */
    WdgM_GetElapsedValueFnType             get_elapsed_value;        /**< OS GetElapsedValue hook. */
} WdgM_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define WDGM_START_SEC_CODE
#include "WdgM_MemMap.h"

/** Initialize the Watchdog Manager with the selected configuration set (SWS_WdgM_00151).
 * @param[in] ConfigPtr Immutable configuration borrowed until WdgM_DeInit.
 * @par Return
 * None.
 * Preconditions: WdgM is uninitialized (WDGM_GLOBAL_STATUS_DEACTIVATED).
 * Context: Startup, outside WdgM exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: WdgM borrows ConfigPtr and its tables until WdgM_DeInit.
 */
WDGM_SEC_CODE void WdgM_Init(const WdgM_ConfigType *ConfigPtr);

/** Deinitialize the Watchdog Manager and deactivate supervision (SWS_WdgM_00261).
 * @par Return
 * None.
 * Preconditions: WdgM is initialized.
 * Context: Shutdown, outside WdgM exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Releases the borrowed configuration pointer.
 */
WDGM_SEC_CODE void WdgM_DeInit(void);

/** Return the version information of the WdgM module (SWS_WdgM_00153).
 * @param[out] VersionInfo Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable before or after initialization.
 * Context: Any context outside WdgM exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns VersionInfo; no pointer is retained.
 */
WDGM_SEC_CODE void WdgM_GetVersionInfo(Std_VersionInfoType *VersionInfo);

/** Switch the Watchdog Manager and configured watchdogs to a new mode (SWS_WdgM_00154).
 * @param[in] Mode Configured target WdgM mode identifier.
 * @return E_OK on mode switch success, or E_NOT_OK on uninit, invalid mode, or driver error.
 * Preconditions: WdgM is initialized and global status is not STOPPED.
 * Context: Mode manager or startup task, outside WdgM exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
WDGM_SEC_CODE Std_ReturnType WdgM_SetMode(WdgM_ModeType Mode);

/** Return the current active Watchdog Manager mode identifier (SWS_WdgM_00168).
 * @param[out] Mode Caller-owned destination written only on E_OK.
 * @return E_OK on success, or E_NOT_OK on uninit or NULL pointer.
 * Preconditions: WdgM is initialized.
 * Context: Any task outside WdgM exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns Mode; no pointer is retained.
 */
WDGM_SEC_CODE Std_ReturnType WdgM_GetMode(WdgM_ModeType *Mode);

/** Report that a Supervised Entity reached one of its checkpoints (SWS_WdgM_00263).
 * @param[in] SEID Configured Supervised Entity identifier.
 * @param[in] CheckpointID Configured Checkpoint identifier within SEID.
 * @return E_OK when processed, or E_NOT_OK on uninit, invalid ID, or deactivated SE.
 * Preconditions: WdgM is initialized and SEID is active in the current mode.
 * Context: Supervised SWC/BSW task, outside WdgM exclusive areas.
 * Reentrancy: Reentrant for different supervised entities.
 * Ownership: No caller storage is retained.
 */
WDGM_SEC_CODE Std_ReturnType
WdgM_CheckpointReached(WdgM_SupervisedEntityIdType SEID, WdgM_CheckpointIdType CheckpointID);

/** Read the local supervision status of one Supervised Entity (SWS_WdgM_00169).
 * @param[in] SEID Configured Supervised Entity identifier.
 * @param[out] Status Caller-owned destination written only on E_OK.
 * @return E_OK on success, or E_NOT_OK on uninit, invalid SEID, or NULL pointer.
 * Preconditions: WdgM is initialized.
 * Context: Any task outside WdgM exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns Status; no pointer is retained.
 */
WDGM_SEC_CODE Std_ReturnType WdgM_GetLocalStatus(WdgM_SupervisedEntityIdType SEID, WdgM_LocalStatusType *Status);

/** Read the global supervision status of the Watchdog Manager (SWS_WdgM_00175).
 * @param[out] Status Caller-owned destination written only on E_OK.
 * @return E_OK on success, or E_NOT_OK on NULL pointer (DEACTIVATED reported when uninit).
 * Preconditions: Status is non-NULL.
 * Context: Any task outside WdgM exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns Status; no pointer is retained.
 */
WDGM_SEC_CODE Std_ReturnType WdgM_GetGlobalStatus(WdgM_GlobalStatusType *Status);

/** Instruct all configured watchdogs to stop triggering immediately (SWS_WdgM_00264).
 * @par Return
 * None.
 * Preconditions: WdgM is initialized.
 * Context: Fault handler or application task, outside WdgM exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
WDGM_SEC_CODE void WdgM_PerformReset(void);

/** Return the identifier of the first SE that entered EXPIRED status (SWS_WdgM_00346).
 * @param[out] SEID Caller-owned destination written only when an SE has expired.
 * @return E_OK when an expired SE is recorded, or E_NOT_OK if none expired or NULL pointer.
 * Preconditions: SEID is non-NULL.
 * Context: Any task outside WdgM exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns SEID; no pointer is retained.
 */
WDGM_SEC_CODE Std_ReturnType WdgM_GetFirstExpiredSEID(WdgM_SupervisedEntityIdType *SEID);

/** Run one cyclic supervision evaluation and refresh or stop watchdogs (SWS_WdgM_00159).
 * @par Return
 * None.
 * Preconditions: WdgM is initialized; no-op when uninitialized.
 * Context: Periodic BSW scheduler task, outside WdgM exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
WDGM_SEC_CODE void WdgM_MainFunction(void);

#define WDGM_STOP_SEC_CODE
#include "WdgM_MemMap.h"

#endif
