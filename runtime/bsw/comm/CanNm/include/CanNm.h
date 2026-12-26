/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanNm.h
 *  @module    CanNm  (BSW / Communication)
 *  @brief     Classical CAN network management services and selected-channel
 *             configuration.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CANNM_H
#define CANNM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanNm_Version.h"
#include "CanNm_Api_Cfg.h"
#include "Nm.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(NM_AR_RELEASE_MAJOR_VERSION) || !defined(NM_AR_RELEASE_MINOR_VERSION)
#error "CanNm.h -> Nm.h: missing AUTOSAR release"
#elif (NM_AR_RELEASE_MAJOR_VERSION != 4U) || (NM_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanNm.h -> Nm.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanNm.h -> CanNm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanNm.h -> CanNm_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define CANNM_PDU_CAPACITY 8u /**< Largest selected Classical CAN PDU. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Position encoding of CanNmPduNidPosition and CanNmPduCbvPosition. */
typedef enum
{
    CANNM_PDU_BYTE_0, /**< Position at offset zero. */
    CANNM_PDU_BYTE_1, /**< Position at offset one. */
    CANNM_PDU_OFF     /**< The field is absent. */
} CanNm_PduPositionType;

/** Routing of one CanNm Rx PDU. */
typedef struct
{
    PduIdType         pdu;     /**< CanNmRxPduId. */
    NetworkHandleType network; /**< Destination ComM channel. */
} CanNm_RxPduType;

/** Parameters of a channel, with times converted to CanNm main-function ticks. */
typedef struct
{
    NetworkHandleType     network;                /**< ComM handle shared with Nm. */
    PduIdType             transmit;               /**< LSduR source handle, used only in active mode. */
    PduIdType             confirmation;           /**< CanNmTxConfirmationPduId in active mode. */
    uint8                 length;                 /**< Exact Classical CAN NM PDU payload size. */
    uint8                 node_id;                /**< CanNmNodeId. */
    CanNm_PduPositionType nid;                    /**< Node identifier position. */
    CanNm_PduPositionType cbv;                    /**< Control Bit Vector position. */
    boolean               node_detection;         /**< Enables repeat message requests. */
    uint32                cycle;                  /**< CanNmMsgCycleTime. */
    uint32                offset;                 /**< CanNmMsgCycleOffset. */
    uint32                repeat;                 /**< CanNmRepeatMessageTime. */
    uint32                timeout;                /**< CanNmTimeoutTime. */
    uint32                wait_sleep;             /**< CanNmWaitBusSleepTime. */
    uint8                 user_offset;            /**< First byte following the system fields. */
    uint8                 user_length;            /**< User bytes before the PNC vector. */
    uint8                 immediate;              /**< Accepted transmissions required on active wakeup. */
    uint32                fast_cycle;             /**< Interval between immediate requests in ticks. */
    uint32                reduced;                /**< Normal operation reception delay, zero disables reduction. */
    boolean               restart;                /**< Send immediately on local restart from Prepare Bus-Sleep. */
    boolean               active_bit;             /**< Indicate a local wakeup in the CBV. */
    boolean               immediate_confirmation; /**< Accept lower admission as success. */
    uint32                remote;                 /**< Silence interval in ticks, zero disables detection. */
    boolean               coordinator;            /**< Process the coordinator sleep-ready bit. */
    boolean               synchronize;            /**< Permit on-demand synchronization. */
    uint8                 wake_byte;              /**< Byte containing the car wakeup bit. */
    uint8                 wake_mask;              /**< Zero disables car wakeup. */
    boolean               filter_wake;            /**< Require the configured source node. */
    uint8                 wake_node;              /**< Allowed source when filtering is enabled. */
    uint8                 pn_length;              /**< Number of trailing PNC bytes. */
    boolean               keep_awake;             /**< Accept even unrelated NM frames. */
    boolean               multiple;               /**< Restart Repeat Message on new network requests. */
    uint32                message_timeout;        /**< PN confirmation deadline in ticks. */
    boolean               com_user;               /**< User data is owned by Com and routed by PduR. */
    PduIdType             user_pdu;               /**< CanNmTxUserDataPduId for the configured Com I-PDU. */
} CanNm_ChannelConfigType;

/** Immutable configuration of a single ECU's CanNm provider. */
typedef struct
{
    const CanNm_ChannelConfigType *channels;      /**< Per-channel timing and transmit routing. */
    uint16                         channel_count; /**< Number of distinct channels. */
    const CanNm_RxPduType         *receive;       /**< Receive PDU routes. */
    uint16                         receive_count; /**< Number of distinct receive IDs. */
    boolean                        passive;       /**< CanNmPassiveModeEnabled for the entire ECU. */
} CanNm_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Select the configuration and reset channels to Bus-Sleep.
 * @param[in] cannmConfigPtr Generated configuration.
 * @par Return
 * None.
 * Preconditions: Static ECU startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Retained for the initialized lifetime.
 */
CANNM_SEC_CODE void CanNm_Init(const CanNm_ConfigType *cannmConfigPtr);

/** Start a sleeping channel without holding it awake.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_PassiveStartUp(NetworkHandleType nmChannelHandle);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Request or retain Network Mode in an active configuration.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_NetworkRequest(NetworkHandleType nmChannelHandle);

/** Release the local communication request in an active configuration.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_NetworkRelease(NetworkHandleType nmChannelHandle);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Request Repeat Message State and set the outgoing repeat bit.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_RepeatMessageRequest(NetworkHandleType nmChannelHandle);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Copy the last accepted NM PDU.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[out] nmPduDataPtr Buffer for the configured PDU length.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No pointer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_GetPduData(NetworkHandleType nmChannelHandle, uint8 *nmPduDataPtr);

/** Read the sender of the last accepted NM PDU.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[out] nmNodeIdPtr One node identifier.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No pointer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_GetNodeIdentifier(NetworkHandleType nmChannelHandle, uint8 *nmNodeIdPtr);

/** Read the configured local node identifier.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[out] nmNodeIdPtr One node identifier.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No pointer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_GetLocalNodeIdentifier(NetworkHandleType nmChannelHandle, uint8 *nmNodeIdPtr);

/** Read the current network management state and mode.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[out] nmStatePtr Current state on success.
 * @param[out] nmModePtr Current mode on success.
 * @return E_OK if both outputs were written, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANNM_SEC_CODE Std_ReturnType
CanNm_GetState(NetworkHandleType nmChannelHandle, Nm_StateType *nmStatePtr, Nm_ModeType *nmModePtr);

/** Accept a received network management PDU.
 * @param[in] RxPduId Configured CanNm receive handle.
 * @param[in] PduInfoPtr Complete immutable received PDU.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Lower layer callback outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANNM_SEC_CODE void CanNm_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON) && !(CANNM_IMMEDIATE_TXCONF_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Settle the outstanding transmit and renew network time after successful transmission.
 * @param[in] TxPduId Configured CanNm confirmation handle.
 * @param[in] result Outcome of the corresponding transmission.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Lower layer callback outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANNM_SEC_CODE void CanNm_TxConfirmation(PduIdType TxPduId, Std_ReturnType result);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Disable NM transmission for CommunicationControl.
 * @param[in] nmChannelHandle Configured NM network.
 * @return E_OK if accepted, otherwise E_NOT_OK.
 * Preconditions: initialized in Network Mode.
 * Context: outside exclusive areas.
 * Reentrancy: reentrant for different channels.
 * Ownership: None.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_DisableCommunication(NetworkHandleType nmChannelHandle);

/** Enable NM transmission for CommunicationControl.
 * @param[in] nmChannelHandle Configured NM network.
 * @return E_OK if accepted, otherwise E_NOT_OK.
 * Preconditions: initialized in Network Mode.
 * Context: outside exclusive areas.
 * Reentrancy: reentrant for different channels.
 * Ownership: None.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_EnableCommunication(NetworkHandleType nmChannelHandle);

/** Apply the project-specific 0x28 NM receive policy.
 * @param[in] network Configured CAN network.
 * @param[in] disabled Ignore future NM indications when true.
 * @par Return
 * None.
 * Preconditions: initialized.
 * Context: BswM action outside exclusive areas.
 * Reentrancy: reentrant for different channels.
 * Ownership: None.
 */
CANNM_SEC_CODE void CanNm_SetRxDisabled(NetworkHandleType network, boolean disabled);

/** Release the configuration when all networks sleep.
 * @par Return
 * None.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller buffer retained.
 */
CANNM_SEC_CODE void CanNm_DeInit(void);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#if (CANNM_USER_DATA_ENABLED == STD_ON) && !(CANNM_COM_USER_DATA_SUPPORT == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Set user bytes for subsequent transmissions.
 * @param[in] nmChannelHandle Configured ComM channel.
 * @param[in] nmUserDataPtr Buffer for the configured user bytes.
 * @return E_OK on success, E_NOT_OK on rejection.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_SetUserData(NetworkHandleType nmChannelHandle, const uint8 *nmUserDataPtr);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#endif
#if (CANNM_USER_DATA_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Copy user bytes of the last accepted frame.
 * @param[in] nmChannelHandle Configured ComM channel.
 * @param[out] nmUserDataPtr Buffer for the configured user bytes.
 * @return E_OK on success, E_NOT_OK on rejection.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_GetUserData(NetworkHandleType nmChannelHandle, uint8 *nmUserDataPtr);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Copy the current NM frame if the caller provides sufficient space.
 * @param[in] TxPduId Configured transmit handle.
 * @param[in,out] PduInfoPtr Borrowed PDU descriptor and payload.
 * @return E_OK on success, E_NOT_OK on rejection.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_TriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#if (CANNM_BUS_SYNCHRONIZATION_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Request an additional transmission in Network Mode.
 * @param[in] nmChannelHandle Configured ComM channel.
 * @return E_OK on success, E_NOT_OK on rejection.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_RequestBusSynchronization(NetworkHandleType nmChannelHandle);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#endif
#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#if (CANNM_REMOTE_SLEEP_IND_ENABLED == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Read the remote sleep indication.
 * @param[in] nmChannelHandle Configured ComM channel.
 * @param[out] nmRemoteSleepIndPtr Remote sleep indication status.
 * @return E_OK on success, E_NOT_OK on rejection.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
CANNM_SEC_CODE Std_ReturnType
CanNm_CheckRemoteSleepIndication(NetworkHandleType nmChannelHandle, boolean *nmRemoteSleepIndPtr);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#endif
#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#if (CANNM_COORDINATOR_SYNC_SUPPORT == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Set the outgoing coordinator ready bit.
 * @param[in] nmChannelHandle Configured ComM channel.
 * @param[in] nmSleepReadyBit Requested coordinator ready bit.
 * @return E_OK on success, E_NOT_OK on rejection.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_SetSleepReadyBit(NetworkHandleType nmChannelHandle, boolean nmSleepReadyBit);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#endif
#if (CANNM_GLOBAL_PN_SUPPORT == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Enable relevance filtering for this network.
 * @param[in] nmChannelHandle Configured ComM channel.
 * @par Return
 * None.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
CANNM_SEC_CODE void CanNm_ConfirmPnAvailability(NetworkHandleType nmChannelHandle);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#if !(CANNM_PASSIVE_MODE_ENABLED == STD_ON)
#if (CANNM_COM_USER_DATA_SUPPORT == STD_ON) || (CANNM_GLOBAL_PN_SUPPORT == STD_ON)
#define CANNM_START_SEC_CODE
#include "CanNm_MemMap.h"
/** Request an additional NM transmission from Com.
 * @param[in] TxPduId Configured transmit handle.
 * @param[in] PduInfoPtr Borrowed PDU descriptor and payload.
 * @return E_OK on success, E_NOT_OK on rejection.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
CANNM_SEC_CODE Std_ReturnType CanNm_Transmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr);
#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
#endif

#endif
