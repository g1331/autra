/** @file Classical CAN network management services and selected-channel configuration. */
#ifndef CANNM_H
#define CANNM_H

/* === Includes =========================================================== */
#include "CanNm_Version.h"
#include "Nm.h"
#include "MemMap_Version.h"

/* === Version Checks ===================================================== */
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

/* === Public Macros ====================================================== */
#define CANNM_PDU_CAPACITY 8u /**< Largest selected Classical CAN PDU. */

/* === Public Types ======================================================= */
/** Position encoding of CanNmPduNidPosition and CanNmPduCbvPosition. */
typedef enum {
    CANNM_PDU_BYTE_0, /**< Position at offset zero. */
    CANNM_PDU_BYTE_1, /**< Position at offset one. */
    CANNM_PDU_OFF     /**< The field is absent. */
} CanNm_PduPositionType;

/** Routing of one CanNm Rx PDU. */
typedef struct {
    PduIdType pdu;             /**< CanNmRxPduId. */
    NetworkHandleType network; /**< Destination ComM channel. */
} CanNm_RxPduType;

/** Parameters of a channel, with times converted to CanNm main-function ticks. */
typedef struct {
    NetworkHandleType network; /**< ComM handle shared with Nm. */
    PduIdType transmit;        /**< CanIf Tx handle, used only in active mode. */
    PduIdType confirmation;    /**< CanNmTxConfirmationPduId in active mode. */
    uint8 length;              /**< Exact Classical CAN NM PDU payload size. */
    uint8 node_id;             /**< CanNmNodeId. */
    CanNm_PduPositionType nid; /**< Node identifier position. */
    CanNm_PduPositionType cbv; /**< Control Bit Vector position. */
    boolean node_detection;    /**< Enables repeat message requests. */
    uint32 cycle;              /**< CanNmMsgCycleTime. */
    uint32 offset;             /**< CanNmMsgCycleOffset. */
    uint32 repeat;             /**< CanNmRepeatMessageTime. */
    uint32 timeout;            /**< CanNmTimeoutTime. */
    uint32 wait_sleep;         /**< CanNmWaitBusSleepTime. */
} CanNm_ChannelConfigType;

/** Immutable configuration of a single ECU's CanNm provider. */
typedef struct {
    const CanNm_ChannelConfigType *channels; /**< Per-channel timing and transmit routing. */
    uint16 channel_count;                    /**< Number of distinct channels. */
    const CanNm_RxPduType *receive;          /**< Receive PDU routes. */
    uint16 receive_count;                    /**< Number of distinct receive IDs. */
    boolean passive;                         /**< CanNmPassiveModeEnabled for the entire ECU. */
} CanNm_ConfigType;

/* === Public Functions & Callbacks ======================================= */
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
CANNM_CODE void CanNm_Init(const CanNm_ConfigType *cannmConfigPtr);

/** Start a sleeping channel without holding it awake.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANNM_CODE Std_ReturnType CanNm_PassiveStartUp(NetworkHandleType nmChannelHandle);

/** Request or retain Network Mode in an active configuration.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANNM_CODE Std_ReturnType CanNm_NetworkRequest(NetworkHandleType nmChannelHandle);

/** Release the local communication request in an active configuration.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANNM_CODE Std_ReturnType CanNm_NetworkRelease(NetworkHandleType nmChannelHandle);

/** Request Repeat Message State and set the outgoing repeat bit.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
CANNM_CODE Std_ReturnType CanNm_RepeatMessageRequest(NetworkHandleType nmChannelHandle);

/** Copy the last accepted NM PDU.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[out] nmPduDataPtr Buffer for the configured PDU length.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No pointer retained.
 */
CANNM_CODE Std_ReturnType CanNm_GetPduData(NetworkHandleType nmChannelHandle, uint8 *nmPduDataPtr);

/** Read the sender of the last accepted NM PDU.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[out] nmNodeIdPtr One node identifier.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No pointer retained.
 */
CANNM_CODE Std_ReturnType
CanNm_GetNodeIdentifier(NetworkHandleType nmChannelHandle, uint8 *nmNodeIdPtr);

/** Read the configured local node identifier.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[out] nmNodeIdPtr One node identifier.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No pointer retained.
 */
CANNM_CODE Std_ReturnType
CanNm_GetLocalNodeIdentifier(NetworkHandleType nmChannelHandle, uint8 *nmNodeIdPtr);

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
CANNM_CODE Std_ReturnType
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
CANNM_CODE void CanNm_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr);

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
CANNM_CODE void CanNm_TxConfirmation(PduIdType TxPduId, Std_ReturnType result);

/** Resolve an NM-owned CanIf transmit handle for direct confirmation dispatch.
 * @param[in] id Configured CanIf transmit handle.
 * @param[out] confirmation CanNm confirmation handle, written only for an NM-owned route.
 * @return TRUE for an active NM route, FALSE otherwise.
 * Preconditions: ECU startup installed the CanNm configuration before traffic.
 * Context: CanIf callback outside exclusive areas.
 * Reentrancy: reentrant.
 * Ownership: No pointer retained.
 */
CANNM_CODE boolean CanNm_ConfirmationId(PduIdType id, PduIdType *confirmation);

/** Disable NM transmission for CommunicationControl.
 * @param[in] nmChannelHandle Configured NM network.
 * @return E_OK if accepted, otherwise E_NOT_OK.
 * Preconditions: initialized in Network Mode.
 * Context: outside exclusive areas.
 * Reentrancy: reentrant for different channels.
 * Ownership: None.
 */
CANNM_CODE Std_ReturnType CanNm_DisableCommunication(NetworkHandleType nmChannelHandle);

/** Enable NM transmission for CommunicationControl.
 * @param[in] nmChannelHandle Configured NM network.
 * @return E_OK if accepted, otherwise E_NOT_OK.
 * Preconditions: initialized in Network Mode.
 * Context: outside exclusive areas.
 * Reentrancy: reentrant for different channels.
 * Ownership: None.
 */
CANNM_CODE Std_ReturnType CanNm_EnableCommunication(NetworkHandleType nmChannelHandle);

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
CANNM_CODE void CanNm_SetRxDisabled(NetworkHandleType network, boolean disabled);

#define CANNM_STOP_SEC_CODE
#include "CanNm_MemMap.h"

#endif
