/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Nm.h
 *  @module    Nm  (BSW / Communication)
 *  @brief     Network management interface for CanNm and OsekNm channels.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef NM_H
#define NM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Nm_Version.h"
#include "Nm_Api_Cfg.h"
#include "NmStack_types.h"
#include "Std_Types.h"
#include "ComStack_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                              \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                              \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                             \
      defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMTYPE_AR_RELEASE_MINOR_VERSION))
#error "Nm.h -> ComStack_Types.h: missing AUTOSAR release"
#elif defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION) && \
    ((COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                     \
     ((COMSTACKTYPE_AR_RELEASE_MINOR_VERSION != 10U) &&                                                   \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                          \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                          \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                         \
        (COMSTACKTYPE_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Nm.h -> ComStack_Types.h: incompatible AUTOSAR release"
#elif (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) &&     \
    defined(COMTYPE_AR_RELEASE_MINOR_VERSION) &&                                                              \
    ((COMTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                              \
     (COMTYPE_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Nm.h -> ComStack_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Nm.h -> Nm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.h -> Nm_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Immutable selection for one ComM channel. */
typedef struct
{
    NetworkHandleType network;   /**< ComMChannelId. */
    Nm_BusNmType      bus;       /**< Selected provider. */
    uint16            partition; /**< Bus provider owner. */
    boolean           passive;   /**< Reject active requests before forwarding. */
    uint8             filter;    /**< Static relevance mask of the single configured vector byte. */
    uint32            reset;     /**< Number of Nm ticks before releasing a request. */
} Nm_ChannelConfigType;

/** Synchronous invocation frame. Only the output selected by service is used. */
typedef struct
{
    NetworkHandleType network; /**< Validated channel. */
    uint8             service; /**< Nm service ID. */
    uint8            *data;    /**< Caller buffer for PDU or node ID reads. */
    Nm_StateType     *state;   /**< GetState output only. */
    Nm_ModeType      *mode;    /**< GetState output only. */
} Nm_CallType;

/** Execute once on the destination owner, returning the service result. */
typedef Std_ReturnType (*Nm_ExecuteType)(const Nm_CallType *invocation);

/** Integration transport for shared address spaces. Forward must join before
 * returning and must not execute or retain the invocation on transport failure. */
typedef struct
{
    uint16 (*current)(void); /**< Executing partition. */
    /** Invoke execute synchronously in the target partition. */
    Std_ReturnType (*forward)(uint16 target, Nm_ExecuteType execute, const Nm_CallType *invocation);
    /** Recover a rejected void indication in the caller's context. */
    void (*indication_failed)(NetworkHandleType network, uint8 service);
} Nm_PartitionType;

/** Linked pre-compile configuration. */
typedef struct
{
    const Nm_ChannelConfigType *channels;         /**< Distinct configured handles. */
    uint16                      channel_count;    /**< Number of configured channels. */
    uint16                      kernel_partition; /**< Shared owner of the Nm and ComM kernels. */
    const Nm_PartitionType     *transport;        /**< NULL only for single-partition execution. */
} Nm_ConfigType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
/** Select the immutable BusNm dispatch configuration.
 * @param[in] ConfigPtr Must be NULL_PTR. A non-null argument leaves the selection unchanged.
 * @par Return
 * None.
 * Preconditions: Static ECU startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The linked Nm_Config has static lifetime.
 */
NM_SEC_CODE void Nm_Init(const Nm_ConfigType *ConfigPtr);

/** Start the configured bus NM without a local request.
 * @param[in] NetworkHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE Std_ReturnType Nm_PassiveStartUp(NetworkHandleType NetworkHandle);

/** Retain active communication on the configured bus NM.
 * @param[in] NetworkHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE Std_ReturnType Nm_NetworkRequest(NetworkHandleType NetworkHandle);

/** Release the active request on the configured bus NM.
 * @param[in] NetworkHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE Std_ReturnType Nm_NetworkRelease(NetworkHandleType NetworkHandle);
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#if (NM_PDU_DATA_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
/** Copy the last accepted NM PDU.
 * @param[in] NetworkHandle Configured ComM channel handle.
 * @param[out] nmPduData Buffer for the configured PDU length.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE Std_ReturnType Nm_GetPduData(NetworkHandleType NetworkHandle, uint8 *nmPduData);
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_NODE_ID_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
/** Read the sender of the last accepted NM PDU.
 * @param[in] NetworkHandle Configured ComM channel handle.
 * @param[out] nmNodeIdPtr One node identifier.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE Std_ReturnType Nm_GetNodeIdentifier(NetworkHandleType NetworkHandle, uint8 *nmNodeIdPtr);

/** Read the configured local node identifier.
 * @param[in] NetworkHandle Configured ComM channel handle.
 * @param[out] nmNodeIdPtr One node identifier.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE Std_ReturnType Nm_GetLocalNodeIdentifier(NetworkHandleType NetworkHandle, uint8 *nmNodeIdPtr);
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_NODE_DETECTION_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
/** Request Repeat Message transmission on an active channel.
 * @param[in] NetworkHandle Configured ComM channel handle.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE Std_ReturnType Nm_RepeatMessageRequest(NetworkHandleType NetworkHandle);
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
/** Forward received NM activity on a sleeping network to ComM.
 * @param[in] nmNetworkHandle Configured ComM channel handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE void Nm_NetworkStartIndication(NetworkHandleType nmNetworkHandle);

/** Indicate entry to Network Mode to ComM.
 * @param[in] nmNetworkHandle Configured ComM channel handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE void Nm_NetworkMode(NetworkHandleType nmNetworkHandle);

/** Indicate entry to Prepare Bus-Sleep Mode to ComM.
 * @param[in] nmNetworkHandle Configured ComM channel handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE void Nm_PrepareBusSleepMode(NetworkHandleType nmNetworkHandle);

/** Indicate entry to Bus-Sleep Mode to ComM.
 * @param[in] nmNetworkHandle Configured ComM channel handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE void Nm_BusSleepMode(NetworkHandleType nmNetworkHandle);

/** Read the state and mode of the configured bus NM.
 * @param[in] nmNetworkHandle Configured ComM channel handle.
 * @param[out] nmStatePtr Current state on success.
 * @param[out] nmModePtr Current mode on success.
 * @return E_OK if both outputs were written, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE Std_ReturnType
Nm_GetState(NetworkHandleType nmNetworkHandle, Nm_StateType *nmStatePtr, Nm_ModeType *nmModePtr);
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#if (NM_TX_TIMEOUT_EXCEPTION_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
/** Publish an NM transmit confirmation timeout through the ECU runtime tracer.
 * @param[in] nmNetworkHandle Configured ComM channel handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_SEC_CODE void Nm_TxTimeoutException(NetworkHandleType nmNetworkHandle);
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_COM_CONTROL_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
/** Disable NM transmission for CommunicationControl.
 * @param[in] NetworkHandle Configured NM network.
 * @return E_OK if accepted, otherwise E_NOT_OK.
 * Preconditions: initialized in Network Mode.
 * Context: outside exclusive areas.
 * Reentrancy: reentrant for different channels.
 * Ownership: None.
 */
NM_SEC_CODE Std_ReturnType Nm_DisableCommunication(NetworkHandleType NetworkHandle);

/** Enable NM transmission for CommunicationControl.
 * @param[in] NetworkHandle Configured NM network.
 * @return E_OK if accepted, otherwise E_NOT_OK.
 * Preconditions: initialized in Network Mode.
 * Context: outside exclusive areas.
 * Reentrancy: reentrant for different channels.
 * Ownership: None.
 */
NM_SEC_CODE Std_ReturnType Nm_EnableCommunication(NetworkHandleType NetworkHandle);
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_REMOTE_SLEEP_IND_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
/** Record remote silence.
 * @param[in] nmChannelHandle Configured ComM channel.
 * @par Return
 * None.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
NM_SEC_CODE void Nm_RemoteSleepIndication(NetworkHandleType nmChannelHandle);

/** Clear remote silence.
 * @param[in] nmChannelHandle Configured ComM channel.
 * @par Return
 * None.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
NM_SEC_CODE void Nm_RemoteSleepCancellation(NetworkHandleType nmChannelHandle);
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_COORDINATOR_SYNC_SUPPORT == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
/** Record the peer sleep request.
 * @param[in] nmChannelHandle Configured ComM channel.
 * @par Return
 * None.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
NM_SEC_CODE void Nm_CoordReadyToSleepIndication(NetworkHandleType nmChannelHandle);

/** Withdraw the peer sleep request.
 * @param[in] nmChannelHandle Configured ComM channel.
 * @par Return
 * None.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
NM_SEC_CODE void Nm_CoordReadyToSleepCancellation(NetworkHandleType nmChannelHandle);
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_CAR_WAKE_UP_RX_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
/** Deliver a filtered car wakeup request.
 * @param[in] nmChannelHandle Configured ComM channel.
 * @par Return
 * None.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
NM_SEC_CODE void Nm_CarWakeUpIndication(NetworkHandleType nmChannelHandle);
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif
#if (NM_PARTIAL_NETWORK_SUPPORT_ENABLED == STD_ON)
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"
/** Filter received requests and collect external PNC activity.
 * @param[in] NetworkHandle Configured ComM channel.
 * @param[in] PncBitVectorPtr Configured PNC request vector.
 * @param[out] RelevantPncRequestDetectedPtr Whether any requested PNC is relevant.
 * @par Return
 * None.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
NM_SEC_CODE void Nm_PncBitVectorRxIndication(
    NetworkHandleType NetworkHandle,
    const uint8      *PncBitVectorPtr,
    boolean          *RelevantPncRequestDetectedPtr);

/** Supply aggregated internal requests for transmission.
 * @param[in] NetworkHandle Configured ComM channel.
 * @param[out] PncBitVectorPtr Configured PNC request vector.
 * @par Return
 * None.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
NM_SEC_CODE void Nm_PncBitVectorTxIndication(NetworkHandleType NetworkHandle, uint8 *PncBitVectorPtr);

/** Settle the vector associated with a transmission.
 * @param[in] NetworkHandle Configured ComM channel.
 * @param[in] PncBitVectorPtr Configured PNC request vector.
 * @param[in] result Lower transmission result.
 * @par Return
 * None.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
NM_SEC_CODE void
Nm_PncBitVectorTxConfirmation(NetworkHandleType NetworkHandle, const uint8 *PncBitVectorPtr, Std_ReturnType result);

/** Replace the internal PNC request vector.
 * @param[in] NetworkHandle Configured ComM channel.
 * @param[in] PncBitVectorPtr Configured PNC request vector.
 * @par Return
 * None.
 * Preconditions: Initialized with the selected channel configuration.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
NM_SEC_CODE void Nm_UpdateIRA(NetworkHandleType NetworkHandle, const uint8 *PncBitVectorPtr);
#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"
#endif

#endif
