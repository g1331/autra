/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      EcuM.h
 *  @module    EcuM  (BSW / System)
 *  @brief     ECU State Manager (EcuM) Flex lifecycle and wakeup validation
 *             interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ECUM_H
#define ECUM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "EcuM_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(ECUM_AR_RELEASE_MAJOR_VERSION) || !defined(ECUM_AR_RELEASE_MINOR_VERSION)
#error "EcuM.h -> EcuM_Version.h: missing AUTOSAR release"
#elif (ECUM_AR_RELEASE_MAJOR_VERSION != 4U) || (ECUM_AR_RELEASE_MINOR_VERSION != 10U)
#error "EcuM.h -> EcuM_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "EcuM.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "EcuM.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "EcuM.h -> EcuM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "EcuM.h -> EcuM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define ECUM_MAX_USERS          32u /**< Maximum configured EcuM Flex users. */
#define ECUM_MAX_SLEEP_MODES    16u /**< Maximum configured EcuM sleep modes. */
#define ECUM_MAX_RESET_MODES    16u /**< Maximum configured EcuM reset modes. */
#define ECUM_MAX_WAKEUP_SOURCES 32u /**< Maximum configured wakeup source descriptors. */

/* Standard ECU states (SWS_EcuM_02664). */
#define ECUM_SUBSTATE_MASK       0x0Fu /**< Substate bitmask within EcuM_StateType. */
#define ECUM_STATE_STARTUP       0x10u /**< Generic startup phase. */
#define ECUM_STATE_STARTUP_ONE   0x11u /**< Startup phase prior to EcuM_StartupTwo. */
#define ECUM_STATE_STARTUP_TWO   0x12u /**< Post-OS startup phase inside EcuM_StartupTwo. */
#define ECUM_STATE_WAKEUP        0x20u /**< Wakeup validation in progress after SLEEP. */
#define ECUM_STATE_RUN           0x32u /**< Normal ECU RUN state. */
#define ECUM_STATE_POST_RUN      0x33u /**< Post-RUN state after all RUN users released. */
#define ECUM_STATE_SHUTDOWN      0x40u /**< Generic shutdown phase. */
#define ECUM_STATE_PREP_SHUTDOWN 0x44u /**< Shutdown preparation after POST_RUN release. */
#define ECUM_STATE_SLEEP         0x50u /**< Low-power SLEEP state awaiting wakeup event. */
#define ECUM_STATE_OFF           0x80u /**< Final OFF shutdown target reached. */
#define ECUM_STATE_RESET         0x90u /**< Final RESET shutdown target reached. */

/* Shutdown target identifiers (SWS_EcuM_04040). */
#define ECUM_SHUTDOWN_TARGET_SLEEP 0x00u /**< Enter configured sleep mode on GoDownHaltPoll. */
#define ECUM_SHUTDOWN_TARGET_RESET 0x01u /**< Perform configured reset on Shutdown. */
#define ECUM_SHUTDOWN_TARGET_OFF   0x02u /**< Power off ECU on Shutdown. */

/* Standard predefined wakeup sources (SWS_EcuM_04040, bits 0..4). */
#define ECUM_WKSOURCE_POWER          UINT32_C(0x00000001) /**< Power cycle wakeup (bit 0). */
#define ECUM_WKSOURCE_RESET          UINT32_C(0x00000002) /**< Hardware reset wakeup (bit 1). */
#define ECUM_WKSOURCE_INTERNAL_RESET UINT32_C(0x00000004) /**< Internal MCU reset (bit 2). */
#define ECUM_WKSOURCE_INTERNAL_WDG   UINT32_C(0x00000008) /**< Internal watchdog reset (bit 3). */
#define ECUM_WKSOURCE_EXTERNAL_WDG   UINT32_C(0x00000010) /**< External watchdog reset (bit 4). */
#define ECUM_WKSOURCE_STANDARD_MASK  UINT32_C(0x0000001F) /**< Mask of standard bits 0..4. */

/* Development and runtime errors (SWS_EcuM_02984 / SWS_EcuM_04065). */
#define ECUM_E_UNINIT                 0x10u /**< Service called before EcuM_Init. */
#define ECUM_E_SERVICE_DISABLED       0x11u /**< Disabled service called. */
#define ECUM_E_NULL_POINTER           0x12u /**< Null pointer argument passed to API. */
#define ECUM_E_INVALID_PAR            0x13u /**< Invalid parameter value (user, mode, target). */
#define ECUM_E_MULTIPLE_RUN_REQUESTS  0x14u /**< Duplicate RUN or POST_RUN request by same user. */
#define ECUM_E_MISMATCHED_RUN_RELEASE 0x15u /**< Release called without an active request. */
#define ECUM_E_STATE_PAR_OUT_OF_RANGE 0x16u /**< State argument out of valid range. */
#define ECUM_E_UNKNOWN_WAKEUP_SOURCE  0x17u /**< Unconfigured wakeup source bitmask passed. */
#define ECUM_E_INIT_FAILED            0x18u /**< EcuM_Init configuration validation failed. */
#define ECUM_E_WAKEUP_TIMEOUT         0x20u /**< Wakeup validation timed out before validation. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** ECU lifecycle state value (SWS_EcuM_02664). */
typedef uint8 EcuM_StateType;

/** Selected shutdown target type (SWS_EcuM_04040). */
typedef uint8 EcuM_ShutdownTargetType;

/** Configured sleep or reset mode identifier (SWS_EcuM_04040). */
typedef uint16 EcuM_ShutdownModeType;

/** Bitmask of one or more wakeup sources (SWS_EcuM_04040). */
typedef uint32 EcuM_WakeupSourceType;

/** Unique numeric identifier of an EcuM Flex user (SWS_EcuM_04040). */
typedef uint8 EcuM_UserType;

/** Optional lifecycle phase callout invoked outside ECUM_STATE. */
typedef void (*EcuM_PhaseCalloutType)(void);

/** Optional ComM wakeup indication callback invoked on validated wakeup. */
typedef void (*EcuM_ComMWakeupCallbackType)(uint8 Channel);

/** Static descriptor for one configured EcuM wakeup source. */
typedef struct
{
    EcuM_WakeupSourceType mask;                      /**< Single-bit wakeup source mask (1u << source_id). */
    uint16                validation_timeout_cycles; /**< MainFunction cycles allowed for validation (0=instant). */
    boolean               polling;                   /**< TRUE when wakeup source requires periodic polling. */
    boolean               has_comm_channel;          /**< TRUE when comm_channel is bound to ComM. */
    uint8                 comm_channel;              /**< ComM channel handle notified on wakeup validation. */
} EcuM_WakeupSourceConfigType;

/** Static descriptor for one configured EcuM Flex user. */
typedef struct
{
    EcuM_UserType user_id;        /**< Configured EcuMFlexUser numeric identifier. */
    boolean       godown_allowed; /**< TRUE when user may invoke EcuM_GoDownHaltPoll. */
} EcuM_UserConfigType;

/** Post-build configuration structure returned by EcuM_DeterminePbConfiguration (SWS_EcuM_04038).
 */
typedef struct
{
    EcuM_ShutdownTargetType            default_shutdown_target;      /**< Default target applied on Init. */
    EcuM_ShutdownModeType              default_shutdown_mode;        /**< Default sleep or reset mode ID. */
    const EcuM_UserConfigType         *users;                        /**< Configured EcuM Flex users. */
    uint8                              user_count;                   /**< Number of configured users. */
    const EcuM_ShutdownModeType       *sleep_modes;                  /**< Valid configured sleep mode IDs. */
    uint8                              sleep_mode_count;             /**< Number of configured sleep modes. */
    const EcuM_ShutdownModeType       *reset_modes;                  /**< Valid configured reset mode IDs. */
    uint8                              reset_mode_count;             /**< Number of configured reset modes. */
    const EcuM_WakeupSourceConfigType *wakeup_sources;               /**< Configured wakeup sources. */
    uint8                              wakeup_source_count;          /**< Number of wakeup sources. */
    boolean                            dev_error_detect;             /**< TRUE when DET reporting enabled. */
    boolean                            ignore_wakeup_val_off_pre_os; /**< Configured pre-OS wakeup flag. */
    EcuM_PhaseCalloutType              startup_two_callout;          /**< Optional StartupTwo BSW hook. */
    EcuM_PhaseCalloutType              go_sleep_callout;             /**< Optional sleep entry hook. */
    EcuM_PhaseCalloutType              go_down_callout;              /**< Optional shutdown prep hook. */
    EcuM_PhaseCalloutType              shutdown_callout;             /**< Optional final shutdown hook. */
    EcuM_ComMWakeupCallbackType        comm_wakeup_indication;       /**< Optional ComM wakeup callback. */
} EcuM_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define ECUM_START_SEC_CODE
#include "EcuM_MemMap.h"

/** Select the post-build configuration pointer used by EcuM_Init (SWS_EcuM_02821).
 * @return Pointer to an immutable EcuM_ConfigType, or NULL_PTR on configuration failure.
 * Preconditions: Provided by generated EcuM_PBcfg.c or test fixture.
 * Context: Startup inside EcuM_Init, outside ECUM_STATE.
 * Reentrancy: Non-reentrant.
 * Ownership: Returned pointer remains valid for the ECU lifetime.
 */
ECUM_SEC_CODE const EcuM_ConfigType *EcuM_DeterminePbConfiguration(void);

/** Return the version information of the EcuM module (SWS_EcuM_02813).
 * @param[out] versioninfo Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable before or after initialization.
 * Context: Any context outside ECUM_STATE.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns versioninfo; no pointer is retained.
 */
ECUM_SEC_CODE void EcuM_GetVersionInfo(Std_VersionInfoType *versioninfo);

/** Initialize the ECU State Manager and enter STARTUP_ONE (SWS_EcuM_02811).
 * @par Return
 * None.
 * Preconditions: EcuM_DeterminePbConfiguration returns a valid configuration.
 * Context: Pre-OS or startup bootstrap, outside ECUM_STATE.
 * Reentrancy: Non-reentrant.
 * Ownership: Borrows the configuration returned by EcuM_DeterminePbConfiguration.
 */
ECUM_SEC_CODE void EcuM_Init(void);

/** Complete post-OS BSW initialization and enter RUN (SWS_EcuM_02838).
 * @par Return
 * None.
 * Preconditions: EcuM_Init completed (or standalone persistence bootstrap).
 * Context: Autostart ECU task, outside ECUM_STATE.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE void EcuM_StartupTwo(void);

/** Request that the ECU remain in RUN state for the given user (SWS_EcuM_02816).
 * @param[in] user Configured EcuM user identifier.
 * @return E_OK on acceptance, or E_NOT_OK on uninit, invalid user, or duplicate request.
 * Preconditions: EcuM is initialized and user does not already hold a RUN request.
 * Context: Task or SWC outside ECUM_STATE.
 * Reentrancy: Reentrant for different users.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE Std_ReturnType EcuM_RequestRUN(EcuM_UserType user);

/** Release an active RUN request held by the given user (SWS_EcuM_02817).
 * @param[in] user Configured EcuM user identifier.
 * @return E_OK on release, or E_NOT_OK on uninit, invalid user, or missing request.
 * Preconditions: EcuM is initialized and user currently holds a RUN request.
 * Context: Task or SWC outside ECUM_STATE.
 * Reentrancy: Reentrant for different users.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE Std_ReturnType EcuM_ReleaseRUN(EcuM_UserType user);

/** Request that the ECU remain in POST_RUN state for the given user (SWS_EcuM_02819).
 * @param[in] user Configured EcuM user identifier.
 * @return E_OK on acceptance, or E_NOT_OK on uninit, invalid user, or duplicate request.
 * Preconditions: EcuM is initialized and user does not already hold a POST_RUN request.
 * Context: Task or SWC outside ECUM_STATE.
 * Reentrancy: Reentrant for different users.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE Std_ReturnType EcuM_RequestPOST_RUN(EcuM_UserType user);

/** Release an active POST_RUN request held by the given user (SWS_EcuM_02820).
 * @param[in] user Configured EcuM user identifier.
 * @return E_OK on release, or E_NOT_OK on uninit, invalid user, or missing request.
 * Preconditions: EcuM is initialized and user currently holds a POST_RUN request.
 * Context: Task or SWC outside ECUM_STATE.
 * Reentrancy: Reentrant for different users.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE Std_ReturnType EcuM_ReleasePOST_RUN(EcuM_UserType user);

/** Select the shutdown target and sleep/reset mode for the next shutdown (SWS_EcuM_02822).
 * @param[in] shutdownTarget Target state (SLEEP, RESET, or OFF).
 * @param[in] shutdownMode Configured sleep mode ID or reset mode ID (ignored for OFF).
 * @return E_OK on valid selection, or E_NOT_OK on uninit or invalid target/mode.
 * Preconditions: EcuM is initialized.
 * Context: Mode manager or SWC outside ECUM_STATE.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE Std_ReturnType
EcuM_SelectShutdownTarget(EcuM_ShutdownTargetType shutdownTarget, EcuM_ShutdownModeType shutdownMode);

/** Read the currently selected shutdown target and mode (SWS_EcuM_02824).
 * @param[out] shutdownTarget Caller storage populated with the selected target.
 * @param[out] shutdownMode Caller storage populated with the selected sleep/reset mode.
 * @return E_OK on success, or E_NOT_OK on uninit or NULL pointer.
 * Preconditions: EcuM is initialized and both output pointers are non-NULL.
 * Context: Any task outside ECUM_STATE.
 * Reentrancy: Reentrant.
 * Ownership: Copies target and mode into caller storage; no pointer retained.
 */
ECUM_SEC_CODE Std_ReturnType
EcuM_GetShutdownTarget(EcuM_ShutdownTargetType *shutdownTarget, EcuM_ShutdownModeType *shutdownMode);

/** Transition the ECU toward the selected SLEEP or SHUTDOWN target (SWS_EcuM_04046).
 * @param[in] UserID Authorized EcuM Flex user identifier requesting shutdown/sleep.
 * @return E_OK on valid transition, or E_NOT_OK on uninit or unauthorized user.
 * Preconditions: EcuM is initialized and UserID is authorized in configuration.
 * Context: BswM or shutdown owner task outside ECUM_STATE.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE Std_ReturnType EcuM_GoDownHaltPoll(EcuM_UserType UserID);

/** Execute final OFF or RESET shutdown transition (SWS_EcuM_02812).
 * @par Return
 * None.
 * Preconditions: EcuM is initialized.
 * Context: ShutdownHook or final shutdown path, outside ECUM_STATE.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE void EcuM_Shutdown(void);

/** Record one or more detected wakeup events for validation (SWS_EcuM_02826).
 * @param[in] sources Bitmask of configured or standard wakeup sources.
 * @par Return
 * None.
 * Preconditions: EcuM is initialized and all bits in sources are known.
 * Context: Transceiver/driver callback or ISR outside ECUM_STATE.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE void EcuM_SetWakeupEvent(EcuM_WakeupSourceType sources);

/** Mark pending wakeup events as validated and notify mapped ComM channels (SWS_EcuM_02829).
 * @param[in] sources Bitmask of wakeup sources to validate.
 * @par Return
 * None.
 * Preconditions: EcuM is initialized and all bits in sources are known.
 * Context: Driver/transceiver validation callback outside ECUM_STATE.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE void EcuM_ValidateWakeupEvent(EcuM_WakeupSourceType sources);

/** Return the bitmask of wakeup events currently awaiting validation (SWS_EcuM_02827).
 * @return Pending wakeup source bitmask, or 0u when uninitialized.
 * Preconditions: EcuM is initialized.
 * Context: Any task outside ECUM_STATE.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE EcuM_WakeupSourceType EcuM_GetPendingWakeupEvents(void);

/** Return the bitmask of wakeup events that have been validated (SWS_EcuM_02830).
 * @return Validated wakeup source bitmask, or 0u when uninitialized.
 * Preconditions: EcuM is initialized.
 * Context: Any task outside ECUM_STATE.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE EcuM_WakeupSourceType EcuM_GetValidatedWakeupEvents(void);

/** Return the bitmask of wakeup events whose validation timeout expired (SWS_EcuM_02831).
 * @return Expired wakeup source bitmask, or 0u when uninitialized.
 * Preconditions: EcuM is initialized.
 * Context: Any task outside ECUM_STATE.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE EcuM_WakeupSourceType EcuM_GetExpiredWakeupEvents(void);

/** Clear pending, validated, and expired status for the given wakeup sources (SWS_EcuM_02828).
 * @param[in] sources Bitmask of wakeup sources to clear.
 * @par Return
 * None.
 * Preconditions: EcuM is initialized and all bits in sources are known.
 * Context: Mode manager or startup/sleep task outside ECUM_STATE.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE void EcuM_ClearWakeupEvent(EcuM_WakeupSourceType sources);

/** Read the current EcuM lifecycle state.
 * @param[out] state Caller storage populated with the active EcuM_StateType.
 * @return E_OK on success, or E_NOT_OK on uninit or NULL pointer.
 * Preconditions: EcuM is initialized and state is non-NULL.
 * Context: Any task outside ECUM_STATE.
 * Reentrancy: Reentrant.
 * Ownership: Copies current state into caller storage; no pointer retained.
 */
ECUM_SEC_CODE Std_ReturnType EcuM_GetState(EcuM_StateType *state);

/** Run one cyclic EcuM wakeup validation and lifecycle housekeeping step (SWS_EcuM_02837).
 * @par Return
 * None.
 * Preconditions: EcuM is initialized; no-op when uninitialized.
 * Context: Periodic BSW scheduler task outside ECUM_STATE.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
ECUM_SEC_CODE void EcuM_MainFunction(void);

#define ECUM_STOP_SEC_CODE
#include "EcuM_MemMap.h"

#endif
