/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanTrcv.h
 *  @module    CanTrcv  (BSW / Communication)
 *  @brief     CAN Transceiver Driver (CanTrcv) public state machine interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CANTRCV_H
#define CANTRCV_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanTrcv_Version.h"
#include "Can_GeneralTypes.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANTRCV_AR_RELEASE_MAJOR_VERSION) || !defined(CANTRCV_AR_RELEASE_MINOR_VERSION)
#error "CanTrcv.h -> CanTrcv_Version.h: missing AUTOSAR release"
#elif (CANTRCV_AR_RELEASE_MAJOR_VERSION != 4U) || (CANTRCV_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanTrcv.h -> CanTrcv_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(CAN_AR_RELEASE_MAJOR_VERSION) || !defined(CAN_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                            \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                            \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                           \
      defined(CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION) && defined(CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION))
#error "CanTrcv.h -> Can_GeneralTypes.h: missing AUTOSAR release"
#elif defined(CAN_AR_RELEASE_MAJOR_VERSION) && defined(CAN_AR_RELEASE_MINOR_VERSION) && \
    ((CAN_AR_RELEASE_MAJOR_VERSION != 4U) ||                                            \
     ((CAN_AR_RELEASE_MINOR_VERSION != 10U) &&                                          \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                        \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                        \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                       \
        (CAN_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "CanTrcv.h -> Can_GeneralTypes.h: incompatible AUTOSAR release"
#elif (!defined(CAN_AR_RELEASE_MAJOR_VERSION) || !defined(CAN_AR_RELEASE_MINOR_VERSION)) &&                        \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION) && \
    defined(CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION) &&                                                          \
    ((CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                          \
     (CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "CanTrcv.h -> Can_GeneralTypes.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanTrcv.h -> CanTrcv_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanTrcv.h -> CanTrcv_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define CANTRCV_MAX_CHANNELS 8u /**< Maximum configured CAN transceiver channels. */

/* Development errors (SWS_CanTrcv_91000). */
#define CANTRCV_E_INVALID_TRANSCEIVER    0x01u /**< Invalid transceiver channel ID. */
#define CANTRCV_E_PARAM_POINTER          0x02u /**< Null pointer argument passed to API. */
#define CANTRCV_E_UNINIT                 0x11u /**< API called before CanTrcv_Init. */
#define CANTRCV_E_TRCV_NOT_STANDBY       0x21u /**< STANDBY mode required before SLEEP. */
#define CANTRCV_E_TRCV_NOT_NORMAL        0x22u /**< NORMAL mode required before STANDBY. */
#define CANTRCV_E_PARAM_TRCV_WAKEUP_MODE 0x23u /**< Invalid CanTrcv_TrcvWakeupModeType value. */
#define CANTRCV_E_PARAM_TRCV_OPMODE      0x24u /**< Invalid CanTrcv_TrcvModeType value. */
#define CANTRCV_E_NO_TRCV_CONTROL        0x26u /**< Runtime loss of communication with the transceiver. */
#define CANTRCV_E_INIT_FAILED            0x27u /**< Invalid configuration passed to CanTrcv_Init. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Optional wakeup event notification callback (compatible with EcuM_SetWakeupEvent). */
typedef void (*CanTrcv_WakeupNotificationType)(uint32 WakeupSource);

/** Optional CanIf mode indication (SWS_CanTrcv_00158, SWS_CanTrcv_00161). */
typedef void (*CanTrcv_ModeIndicationType)(uint8 TransceiverId, CanTrcv_TrcvModeType TransceiverMode);

/** Immutable configuration for one CAN transceiver channel. */
typedef struct
{
    uint8                          channel_id;          /**< Configured CanTrcvChannelId. */
    boolean                        channel_used;        /**< TRUE when channel is active. */
    CanTrcv_TrcvModeType           init_state;          /**< Initial SLEEP or STANDBY mode. */
    uint16                         max_baudrate_kbps;   /**< Configured maximum baudrate, kbps. */
    boolean                        wakeup_by_bus_used;  /**< TRUE when bus wakeup is enabled. */
    uint32                         wakeup_source_mask;  /**< Associated EcuM wakeup bitmask. */
    CanTrcv_WakeupNotificationType wakeup_notification; /**< Optional EcuM callback, or NULL_PTR. */
    boolean                        can_if_bound;        /**< TRUE when a CanIfTrcvCfg references this channel. */
    uint8                          can_if_id;           /**< Abstract CanIfTrcvId, valid only when bound. */
} CanTrcv_ChannelConfigType;

/** Configuration set passed to CanTrcv_Init (SWS_CanTrcv_00210). */
typedef struct
{
    const CanTrcv_ChannelConfigType *channels;          /**< Array of channel_count descriptors. */
    uint8                            channel_count;     /**< Number of configured channels (1..8). */
    boolean                          dev_error_detect;  /**< TRUE when DET reporting is enabled. */
    boolean                          wakeup_by_polling; /**< TRUE for CANTRCV_WAKEUP_BY_POLLING. */
    CanTrcv_ModeIndicationType       mode_indication;   /**< Optional CanIf binding. */
    boolean (*control_available)(uint8 channel); /**< Optional virtual link probe, invoked outside CANTRCV_STATE. */
} CanTrcv_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define CANTRCV_START_SEC_CODE
#include "CanTrcv_MemMap.h"

/** Initialize the CanTrcv driver and place channels in their configured init state
 * (SWS_CanTrcv_00001).
 * @param[in] ConfigPtr Immutable configuration set borrowed for the active driver lifetime.
 * @par Return
 * None.
 * Preconditions: ConfigPtr is non-NULL with valid channels and init states (SLEEP or STANDBY).
 * Context: Startup, outside CanTrcv exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The driver borrows ConfigPtr and its channel array.
 */
CANTRCV_SEC_CODE void CanTrcv_Init(const CanTrcv_ConfigType *ConfigPtr);

/** Return the version information of the CanTrcv module (SWS_CanTrcv_00008).
 * @param[out] versioninfo Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable before or after initialization.
 * Context: Any context outside CanTrcv exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns versioninfo; no pointer is retained.
 */
CANTRCV_SEC_CODE void CanTrcv_GetVersionInfo(Std_VersionInfoType *versioninfo);

/** Transition the addressed CAN transceiver channel to a new operating mode (SWS_CanTrcv_00002).
 * @param[in] Transceiver Configured numeric CAN transceiver channel identifier.
 * @param[in] OpMode Requested mode (NORMAL, STANDBY, or SLEEP).
 * @return E_OK on valid transition, or E_NOT_OK on uninit, invalid channel, or illegal transition.
 * Preconditions: Driver is initialized; SLEEP requires STANDBY, STANDBY requires NORMAL.
 * Context: CanIf or mode manager, outside CanTrcv exclusive areas.
 * Reentrancy: Reentrant for different transceivers.
 * Ownership: No caller storage is retained.
 */
CANTRCV_SEC_CODE Std_ReturnType CanTrcv_SetOpMode(uint8 Transceiver, CanTrcv_TrcvModeType OpMode);

/** Read the current operating mode of the addressed CAN transceiver channel (SWS_CanTrcv_00005).
 * @param[in] Transceiver Configured numeric CAN transceiver channel identifier.
 * @param[out] OpMode Caller-owned destination written only on E_OK.
 * @return E_OK on success, or E_NOT_OK on uninit, invalid channel, or NULL pointer.
 * Preconditions: Driver is initialized.
 * Context: Any task or callback outside CanTrcv exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns OpMode; no pointer is retained.
 */
CANTRCV_SEC_CODE Std_ReturnType CanTrcv_GetOpMode(uint8 Transceiver, CanTrcv_TrcvModeType *OpMode);

/** Read the most recently detected wakeup reason of the addressed channel (SWS_CanTrcv_00007).
 * @param[in] Transceiver Configured numeric CAN transceiver channel identifier.
 * @param[out] reason Caller-owned destination written only on E_OK.
 * @return E_OK on success, or E_NOT_OK on uninit, invalid channel, or NULL pointer.
 * Preconditions: Driver is initialized.
 * Context: Any task or callback outside CanTrcv exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns reason; no pointer is retained.
 */
CANTRCV_SEC_CODE Std_ReturnType CanTrcv_GetBusWuReason(uint8 Transceiver, CanTrcv_TrcvWakeupReasonType *reason);

/** Enable, disable, or clear wakeup notification handling on a channel (SWS_CanTrcv_00009).
 * @param[in] Transceiver Configured numeric CAN transceiver channel identifier.
 * @param[in] TrcvWakeupMode Requested wakeup mode (ENABLE, DISABLE, or CLEAR).
 * @return E_OK on success, or E_NOT_OK on uninit, invalid channel, or invalid wakeup mode.
 * Preconditions: Driver is initialized.
 * Context: CanIf or EcuM, outside CanTrcv exclusive areas.
 * Reentrancy: Reentrant for different transceivers.
 * Ownership: No caller storage is retained.
 */
CANTRCV_SEC_CODE Std_ReturnType CanTrcv_SetWakeupMode(uint8 Transceiver, CanTrcv_TrcvWakeupModeType TrcvWakeupMode);

/** Check whether a bus wakeup event is pending on the addressed channel (SWS_CanTrcv_00143).
 * @param[in] Transceiver Configured numeric CAN transceiver channel identifier.
 * @return E_OK when a wakeup event was detected and reported, or E_NOT_OK otherwise.
 * Preconditions: Driver is initialized.
 * Context: CanIf or EcuM wakeup polling, outside CanTrcv exclusive areas.
 * Reentrancy: Reentrant for different transceivers.
 * Ownership: No caller storage is retained.
 */
CANTRCV_SEC_CODE Std_ReturnType CanTrcv_CheckWakeup(uint8 Transceiver);

/** Poll all configured channels for pending bus wakeup events (SWS_CanTrcv_00013).
 * @par Return
 * None.
 * Preconditions: Driver is initialized; no-op when uninitialized or polling disabled.
 * Context: Periodic BSW scheduler task, outside CanTrcv exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
CANTRCV_SEC_CODE void CanTrcv_MainFunction(void);

#define CANTRCV_STOP_SEC_CODE
#include "CanTrcv_MemMap.h"

#endif
