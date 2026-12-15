/** @file Network management interface for CanNm channels. */
#ifndef NM_H
#define NM_H

/* === Includes =========================================================== */
#include "Nm_Version.h"
#include "ComStack_Types.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || \
    !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)
#error "Nm.h -> ComStack_Types.h: missing AUTOSAR release"
#elif (COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION != 4U) || \
    (COMSTACKTYPE_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.h -> ComStack_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Nm.h -> Nm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Nm.h -> Nm_MemMap.h: incompatible AUTOSAR release"
#endif

/* === Public Types ======================================================= */
/** Shared network management modes (SWS_Nm_00274). */
typedef enum {
    NM_MODE_BUS_SLEEP,         /**< Physical network may sleep. */
    NM_MODE_PREPARE_BUS_SLEEP, /**< Awaiting expiry of the sleep timer. */
    NM_MODE_SYNCHRONIZE,       /**< Reserved for coordinated synchronization. */
    NM_MODE_NETWORK            /**< Communicating or preparing to release communication. */
} Nm_ModeType;

/** Shared network management states (SWS_Nm_00275). */
typedef enum {
    NM_STATE_UNINIT = 0,            /**< Module has no selected configuration. */
    NM_STATE_BUS_SLEEP = 1,         /**< Waiting for network start. */
    NM_STATE_PREPARE_BUS_SLEEP = 2, /**< Awaiting the bus-sleep timer. */
    NM_STATE_READY_SLEEP = 3,       /**< Communicating without cyclic NM transmission. */
    NM_STATE_NORMAL_OPERATION = 4,  /**< Locally requested communication. */
    NM_STATE_REPEAT_MESSAGE = 5,    /**< Announcing the network or answering repeat requests. */
    NM_STATE_SYNCHRONIZE = 6,       /**< Reserved for coordinated synchronization. */
    NM_STATE_OFFLINE = 7            /**< Reserved for a bus NM that supports offline. */
} Nm_StateType;

/** Selected CanNm-backed channels. Both layers use ComMChannelId as NetworkHandleType. */
typedef struct {
    const NetworkHandleType *channels; /**< Immutable list of distinct configured handles. */
    uint16 channel_count;              /**< Number of configured channels. */
} Nm_ConfigType;

/* === Public Functions & Callbacks ======================================= */
#define NM_START_SEC_CODE
#include "Nm_MemMap.h"

/** Select the immutable CanNm dispatch configuration.
 * @param[in] ConfigPtr Generated configuration.
 * @par Return
 * None.
 * Preconditions: Static ECU startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Retained for the initialized lifetime.
 */
NM_CODE void Nm_Init(const Nm_ConfigType *ConfigPtr);

/** Start the configured bus NM without a local request.
 * @param[in] NetworkHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_CODE Std_ReturnType Nm_PassiveStartUp(NetworkHandleType NetworkHandle);

/** Retain active communication on the configured bus NM.
 * @param[in] NetworkHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_CODE Std_ReturnType Nm_NetworkRequest(NetworkHandleType NetworkHandle);

/** Release the active request on the configured bus NM.
 * @param[in] NetworkHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_CODE Std_ReturnType Nm_NetworkRelease(NetworkHandleType NetworkHandle);

/** Forward received NM activity on a sleeping network to ComM.
 * @param[in] nmNetworkHandle Configured ComM channel handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_CODE void Nm_NetworkStartIndication(NetworkHandleType nmNetworkHandle);

/** Indicate entry to Network Mode to ComM.
 * @param[in] nmNetworkHandle Configured ComM channel handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_CODE void Nm_NetworkMode(NetworkHandleType nmNetworkHandle);

/** Indicate entry to Prepare Bus-Sleep Mode to ComM.
 * @param[in] nmNetworkHandle Configured ComM channel handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_CODE void Nm_PrepareBusSleepMode(NetworkHandleType nmNetworkHandle);

/** Indicate entry to Bus-Sleep Mode to ComM.
 * @param[in] nmNetworkHandle Configured ComM channel handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_CODE void Nm_BusSleepMode(NetworkHandleType nmNetworkHandle);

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
NM_CODE Std_ReturnType
Nm_GetState(NetworkHandleType nmNetworkHandle, Nm_StateType *nmStatePtr, Nm_ModeType *nmModePtr);

/** Publish an NM transmit confirmation timeout through the ECU runtime tracer.
 * @param[in] nmNetworkHandle Configured ComM channel handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
NM_CODE void Nm_TxTimeoutException(NetworkHandleType nmNetworkHandle);

/** Disable NM transmission for CommunicationControl.
 * @param[in] NetworkHandle Configured NM network.
 * @return E_OK if accepted, otherwise E_NOT_OK.
 * Preconditions: initialized in Network Mode.
 * Context: outside exclusive areas.
 * Reentrancy: reentrant for different channels.
 * Ownership: None.
 */
NM_CODE Std_ReturnType Nm_DisableCommunication(NetworkHandleType NetworkHandle);

/** Enable NM transmission for CommunicationControl.
 * @param[in] NetworkHandle Configured NM network.
 * @return E_OK if accepted, otherwise E_NOT_OK.
 * Preconditions: initialized in Network Mode.
 * Context: outside exclusive areas.
 * Reentrancy: reentrant for different channels.
 * Ownership: None.
 */
NM_CODE Std_ReturnType Nm_EnableCommunication(NetworkHandleType NetworkHandle);

#define NM_STOP_SEC_CODE
#include "Nm_MemMap.h"

#endif
