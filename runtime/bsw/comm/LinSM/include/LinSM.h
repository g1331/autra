/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinSM.h
 *  @module    LinSM  (BSW / Communication)
 *  @brief     LIN State Manager (LinSM) public state machine interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef LINSM_H
#define LINSM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "LinSM_Version.h"
#include "LinIf.h"
#include "Rte_ComM_Type.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LINIF_AR_RELEASE_MAJOR_VERSION) || !defined(LINIF_AR_RELEASE_MINOR_VERSION)
#error "LinSM.h -> LinIf.h: missing AUTOSAR release"
#elif (LINIF_AR_RELEASE_MAJOR_VERSION != 4U) || (LINIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinSM.h -> LinIf.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(RTE_AR_RELEASE_MAJOR_VERSION) || !defined(RTE_AR_RELEASE_MINOR_VERSION)
#error "LinSM.h -> Rte_ComM_Type.h: missing AUTOSAR release"
#elif (RTE_AR_RELEASE_MAJOR_VERSION != 4U) || (RTE_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinSM.h -> Rte_ComM_Type.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "LinSM.h -> LinSM_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinSM.h -> LinSM_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define LINSM_MAX_CHANNELS 8u /**< Maximum configured LIN state manager channels. */

/* Standard LinSM_ModeType values (SWS_LinSM_00220). */
#define LINSM_FULL_COM 0x01u /**< Full LIN communication active. */
#define LINSM_NO_COM   0x02u /**< No LIN communication; bus asleep. */

/* Development errors (SWS_LinSM_00053) and runtime errors (SWS_LinSM_00224). */
#define LINSM_E_UNINIT               0x00u /**< API called before LinSM_Init. */
#define LINSM_E_NONEXISTENT_NETWORK  0x20u /**< Referenced LIN network handle does not exist. */
#define LINSM_E_PARAMETER            0x30u /**< Invalid mode or schedule table index. */
#define LINSM_E_PARAM_POINTER        0x40u /**< Null pointer argument passed to API. */
#define LINSM_E_INIT_FAILED          0x50u /**< Invalid configuration passed to LinSM_Init. */
#define LINSM_E_CONFIRMATION_TIMEOUT 0x00u /**< Runtime timeout awaiting LinIf confirmation. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** LinSM communication state reported to BswM (SWS_LinSM_00220). */
typedef uint8 LinSM_ModeType;

/** ComM bus mode indication callback (compatible with ComM_BusSM_ModeIndication). */
typedef void (*LinSM_ComMModeIndicationType)(NetworkHandleType Channel, ComM_ModeType ComMode);

/** BswM state indication callback (compatible with BswM_LinSM_CurrentState). */
typedef void (*LinSM_BswMStateIndicationType)(NetworkHandleType Network, LinSM_ModeType CurrentState);

/** BswM schedule indication callback (compatible with BswM_LinSM_CurrentSchedule). */
typedef void (*LinSM_BswMScheduleIndicationType)(NetworkHandleType Network, LinIf_SchHandleType CurrentSchedule);

/** Immutable configuration for one LinSM channel. */
typedef struct
{
    NetworkHandleType network;              /**< Configured ComM/LinSM network handle. */
    uint32            confirmation_timeout; /**< Confirmation timeout in LinSM_MainFunction ticks. */
    boolean           trcv_passive_mode;    /**< TRUE for STANDBY, FALSE for SLEEP in NO_COM. */
    uint8             max_schedule_index;   /**< Highest valid configured schedule table handle. */
} LinSM_ChannelConfigType;

/** Immutable configuration set passed to LinSM_Init (SWS_LinSM_00221). */
typedef struct
{
    const LinSM_ChannelConfigType   *channels;                   /**< Configured LIN networks (1..8). */
    uint8                            channel_count;              /**< Number of configured networks. */
    uint8                            repetition_max;             /**< Mode request retry count on timeout. */
    boolean                          overwrite_pending_schedule; /**< Allow overwriting pending schedule. */
    boolean                          dev_error_detect;           /**< TRUE when DET reporting is enabled. */
    LinSM_ComMModeIndicationType     comm_mode_indication;       /**< Optional ComM indication callback. */
    LinSM_BswMStateIndicationType    bswm_state_ind;             /**< Optional BswM state callback. */
    LinSM_BswMScheduleIndicationType bswm_sched_ind;             /**< Optional BswM schedule callback. */
} LinSM_ConfigType;

/** Read-only snapshot of one LinSM channel's runtime state. */
typedef struct
{
    LinSM_ModeType      mode;             /**< Current LINSM_NO_COM or LINSM_FULL_COM state. */
    LinIf_SchHandleType active_schedule;  /**< Confirmed active schedule table handle. */
    LinIf_SchHandleType pending_schedule; /**< Requested schedule handle when schedule_pending. */
    boolean             schedule_pending; /**< TRUE while awaiting schedule confirmation. */
    boolean             wakeup_pending;   /**< TRUE while awaiting wakeup confirmation. */
    boolean             sleep_pending;    /**< TRUE while awaiting sleep confirmation. */
} LinSM_ChannelDiagStateType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define LINSM_START_SEC_CODE
#include "LinSM_MemMap.h"

/** Initialize LinSM and set all configured channels to LINSM_NO_COM (SWS_LinSM_00155).
 * @param[in] ConfigPtr Immutable configuration set borrowed for the active lifetime.
 * @par Return
 * None.
 * Preconditions: ConfigPtr is non-NULL with unique network handles.
 * Context: Startup, outside LinSM exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The module borrows ConfigPtr and its channel array.
 */
LINSM_CODE void LinSM_Init(const LinSM_ConfigType *ConfigPtr);

/** Return the version information of the LinSM module (SWS_LinSM_00117).
 * @param[out] versioninfo Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable before or after initialization.
 * Context: Any context outside LinSM exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns versioninfo; no pointer is retained.
 */
LINSM_CODE void LinSM_GetVersionInfo(Std_VersionInfoType *versioninfo);

/** Advance confirmation timeout timers and retry timed-out LinIf requests (SWS_LinSM_00156).
 * @par Return
 * None.
 * Preconditions: Module initialized; no-op when uninitialized.
 * Context: Periodic BSW scheduler task, outside LinSM exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: None.
 */
LINSM_CODE void LinSM_MainFunction(void);

/** Request a ComM communication mode transition for a LIN network (SWS_LinSM_00126).
 * @param[in] network Configured LIN network handle.
 * @param[in] mode Requested ComM mode (COMM_NO_COMMUNICATION or COMM_FULL_COMMUNICATION).
 * @return E_OK when accepted, or E_NOT_OK on uninit, unknown network, or invalid mode.
 * Preconditions: Module initialized.
 * Context: ComM, outside LinSM exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: None.
 */
LINSM_CODE Std_ReturnType LinSM_RequestComMode(NetworkHandleType network, ComM_ModeType mode);

/** Query the current ComM communication mode of a LIN network (SWS_LinSM_00122).
 * @param[in] network Configured LIN network handle.
 * @param[out] mode Receives the mode on E_OK or COMM_NO_COMMUNICATION before initialization if non-NULL.
 * @return E_OK on success, or E_NOT_OK on uninit, unknown network, or NULL pointer.
 * Preconditions: Module initialized.
 * Context: ComM or upper layer, outside LinSM exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No pointer is retained.
 */
LINSM_CODE Std_ReturnType LinSM_GetCurrentComMode(NetworkHandleType network, ComM_ModeType *mode);

/** Request a master schedule table change on a LIN network in FULL_COM (SWS_LinSM_00113).
 * @param[in] network Configured LIN network handle.
 * @param[in] schedule Target schedule table handle (0 for NULL_SCHEDULE or configured table).
 * @return E_OK when accepted, or E_NOT_OK for invalid input, unavailable mode or conflicting transition.
 * Preconditions: Module initialized and channel is in LINSM_FULL_COM.
 * Context: BswM or application mode requester, outside LinSM exclusive areas.
 * Reentrancy: Reentrant for different networks.
 * Ownership: None.
 */
LINSM_CODE Std_ReturnType LinSM_ScheduleRequest(NetworkHandleType network, LinIf_SchHandleType schedule);

/** Read a snapshot of a configured LIN network's LinSM state.
 * @param[in] network Configured LIN network handle.
 * @param[out] state Receives the mode on E_OK or COMM_NO_COMMUNICATION before initialization if non-NULL.
 * @return E_OK on success, or E_NOT_OK on uninit, unknown network, or NULL pointer.
 * Preconditions: Module initialized and state is non-NULL.
 * Context: Diagnostic or observer outside LinSM exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Copies state into caller storage; no pointer is retained.
 */
LINSM_CODE Std_ReturnType LinSM_GetChannelState(NetworkHandleType network, LinSM_ChannelDiagStateType *state);

#define LINSM_STOP_SEC_CODE
#include "LinSM_MemMap.h"

#endif
