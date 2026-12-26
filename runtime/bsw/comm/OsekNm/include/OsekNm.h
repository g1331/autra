/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      OsekNm.h
 *  @module    OsekNm  (BSW / Communication)
 *  @brief     OSEK/VDX Direct NM 2.5.3 (ISO 17356-5) logical-ring network
 *             management services and channel configuration.
 *  @details   Provides clean-room logical-ring token passing, cooperative
 *             sleep handshake, and LimpHome fallback over Classical CAN.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef OSEKNM_H
#define OSEKNM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "OsekNm_Version.h"
#include "OsekNm_Api_Cfg.h"
#include "Nm.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(NM_AR_RELEASE_MAJOR_VERSION) || !defined(NM_AR_RELEASE_MINOR_VERSION)
#error "OsekNm.h -> Nm.h: missing AUTOSAR release"
#elif (NM_AR_RELEASE_MAJOR_VERSION != 4U) || (NM_AR_RELEASE_MINOR_VERSION != 10U)
#error "OsekNm.h -> Nm.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "OsekNm.h -> OsekNm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "OsekNm.h -> OsekNm_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define OSEKNM_PDU_MIN_LENGTH   2u /**< Minimum accepted OSEK NM payload (dest + opcode). */
#define OSEKNM_PDU_MAX_LENGTH   8u /**< Classical CAN OSEK NM frame capacity in bytes. */
#define OSEKNM_USER_DATA_OFFSET 2u /**< Offset of the 6-byte NM user data payload. */
#define OSEKNM_USER_DATA_LENGTH 6u /**< Fixed user data byte count in an 8-byte NM frame. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Routing of one OsekNm Rx PDU. */
typedef struct
{
    PduIdType         pdu;     /**< OsekNmRxPduId. */
    NetworkHandleType network; /**< Destination ComM channel handle. */
} OsekNm_RxPduType;

/** Parameters of one OSEK Direct NM 2.5.3 channel, with timers in main-function ticks. */
typedef struct
{
    NetworkHandleType network;          /**< ComM handle shared with Nm. */
    PduIdType         transmit;         /**< LSduR source handle, used only in active mode. */
    PduIdType         confirmation;     /**< OsekNmTxConfirmationPduId in active mode. */
    uint8             node_id;          /**< Local node identifier R in [0, max_node_offset]. */
    uint32            base_id;          /**< Raw numeric base CAN ID without IDE or FD flags. */
    uint32            id_mask;          /**< Optional aligned fixed-bit mask; 0 selects range-only matching. */
    uint8             max_node_offset;  /**< Maximum accepted node-ID offset above base_id (<= 255). */
    boolean           extended;         /**< TRUE for 29-bit extended Classical CAN IDs, FALSE for 11-bit. */
    uint32            t_typ;            /**< Typical token hold time in ticks (0 < t_typ < t_max). */
    uint32            t_max;            /**< Maximum ring round-trip watchdog in ticks. */
    uint32            t_error;          /**< Cyclic LimpHome retry interval in ticks (> 0). */
    uint32            t_wait_bus_sleep; /**< Silent wait before Bus-Sleep in ticks (> 0). */
    uint8             rx_limit;         /**< Rx error counter threshold before LimpHome (1..255). */
    uint8             tx_limit;         /**< Tx error counter threshold before LimpHome (1..255). */
    uint8             user_data_init;   /**< Initial fill byte for outgoing and short-Rx user bytes. */
} OsekNm_ChannelConfigType;

/** Immutable configuration of one ECU's OsekNm provider. */
typedef struct
{
    const OsekNm_ChannelConfigType *channels;      /**< Per-channel addressing, timing and transmit routing. */
    uint16                          channel_count; /**< Number of distinct channels. */
    const OsekNm_RxPduType         *receive;       /**< Receive PDU routes. */
    uint16                          receive_count; /**< Number of distinct receive IDs. */
    boolean                         passive;       /**< OsekNmPassiveModeEnabled for the entire ECU. */
} OsekNm_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

/** Select the configuration and reset all channels to NMBusSleep.
 * @param[in] oseknmConfigPtr Generated immutable configuration.
 * @par Return
 * None.
 * Preconditions: Static ECU startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Retained for the initialized lifetime.
 */
OSEKNM_SEC_CODE void OsekNm_Init(const OsekNm_ConfigType *oseknmConfigPtr);

/** Release the configuration when all channels are in NMBusSleep.
 * @par Return
 * None.
 * Preconditions: Initialized with all channels sleeping.
 * Context: Outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: None.
 */
OSEKNM_SEC_CODE void OsekNm_DeInit(void);

/** Start a sleeping or wait-bus-sleep channel without holding it awake.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
OSEKNM_SEC_CODE Std_ReturnType OsekNm_PassiveStartUp(NetworkHandleType nmChannelHandle);

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"

#if !(OSEKNM_PASSIVE_MODE_ENABLED == STD_ON)
#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

/** Request or retain active network participation on the channel.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup in active mode.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
OSEKNM_SEC_CODE Std_ReturnType OsekNm_NetworkRequest(NetworkHandleType nmChannelHandle);

/** Release local network demand and allow cooperative sleep.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup in active mode.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
OSEKNM_SEC_CODE Std_ReturnType OsekNm_NetworkRelease(NetworkHandleType nmChannelHandle);

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
#endif

#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

/** Disable OSEK NM transmission for CommunicationControl.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized in Network Mode.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: None.
 */
OSEKNM_SEC_CODE Std_ReturnType OsekNm_DisableCommunication(NetworkHandleType nmChannelHandle);

/** Re-enable OSEK NM transmission for CommunicationControl.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @return E_OK if accepted, E_NOT_OK otherwise.
 * Preconditions: Module initialized in Network Mode.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: None.
 */
OSEKNM_SEC_CODE Std_ReturnType OsekNm_EnableCommunication(NetworkHandleType nmChannelHandle);

/** Apply the NM receive disable policy for CommunicationControl.
 * @param[in] network Configured ComM channel handle.
 * @param[in] disabled Ignore future NM indications when TRUE.
 * @par Return
 * None.
 * Preconditions: Module initialized.
 * Context: BswM action outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: None.
 */
OSEKNM_SEC_CODE void OsekNm_SetRxDisabled(NetworkHandleType network, boolean disabled);

/** Report whether a ComM channel handle is managed by OsekNm without reporting DET.
 * @param[in] nmChannelHandle ComM channel handle to query.
 * @return TRUE when initialized and configured on OsekNm, FALSE otherwise.
 * Preconditions: None.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: None.
 */
OSEKNM_SEC_CODE boolean OsekNm_HasChannel(NetworkHandleType nmChannelHandle);

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"

#if !(OSEKNM_PASSIVE_MODE_ENABLED == STD_ON)
#if (OSEKNM_USER_DATA_ENABLED == STD_ON)
#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

/** Set the 6 user-data bytes carried in subsequent outgoing NM frames.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[in] nmUserDataPtr Six-byte source buffer.
 * @return E_OK on success, E_NOT_OK on rejection.
 * Preconditions: Module initialized in active mode.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
OSEKNM_SEC_CODE Std_ReturnType OsekNm_SetUserData(NetworkHandleType nmChannelHandle, const uint8 *nmUserDataPtr);

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
#endif
#endif

#if (OSEKNM_USER_DATA_ENABLED == STD_ON)
#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

/** Copy the 6 user-data bytes from the last accepted peer NM frame.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[out] nmUserDataPtr Six-byte destination buffer.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized and at least one peer frame received.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
OSEKNM_SEC_CODE Std_ReturnType OsekNm_GetUserData(NetworkHandleType nmChannelHandle, uint8 *nmUserDataPtr);

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
#endif

#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

/** Copy the last accepted peer NM PDU (8 bytes, padded with user_data_init if short).
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[out] nmPduDataPtr Eight-byte destination buffer.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized and at least one peer frame received.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
OSEKNM_SEC_CODE Std_ReturnType OsekNm_GetPduData(NetworkHandleType nmChannelHandle, uint8 *nmPduDataPtr);

/** Read the decoded source node identifier of the last accepted peer NM frame.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[out] nmNodeIdPtr Destination for the source node identifier.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized and at least one peer frame received.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
OSEKNM_SEC_CODE Std_ReturnType OsekNm_GetNodeIdentifier(NetworkHandleType nmChannelHandle, uint8 *nmNodeIdPtr);

/** Read the configured local node identifier.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[out] nmNodeIdPtr Destination for the local node identifier.
 * @return E_OK on success, E_NOT_OK on rejection without modifying outputs.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
OSEKNM_SEC_CODE Std_ReturnType OsekNm_GetLocalNodeIdentifier(NetworkHandleType nmChannelHandle, uint8 *nmNodeIdPtr);

/** Read the AUTOSAR-mapped state and mode of the channel.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @param[out] nmStatePtr Mapped Nm state on success.
 * @param[out] nmModePtr Mapped Nm mode on success.
 * @return E_OK if both outputs were written, E_NOT_OK otherwise.
 * Preconditions: Module initialized at startup.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No caller buffer retained.
 */
OSEKNM_SEC_CODE Std_ReturnType
OsekNm_GetState(NetworkHandleType nmChannelHandle, Nm_StateType *nmStatePtr, Nm_ModeType *nmModePtr);

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"

#if (OSEKNM_VERSION_INFO_API == STD_ON)
#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

/** Return the OsekNm module version information.
 * @param[out] versioninfo Destination version structure.
 * @par Return
 * None.
 * Preconditions: None.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller buffer retained.
 */
OSEKNM_SEC_CODE void OsekNm_GetVersionInfo(Std_VersionInfoType *versioninfo);

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
#endif

#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

/** Process an incoming OSEK Direct NM frame carrying CAN_ID_32 metadata.
 * @param[in] RxPduId Configured OsekNm receive handle.
 * @param[in] PduInfoPtr Borrowed PDU descriptor with payload (DLC 2..8) and 4-byte CAN_ID_32 metadata.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: Lower layer callback outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
OSEKNM_SEC_CODE void OsekNm_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr);

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"

#if !(OSEKNM_PASSIVE_MODE_ENABLED == STD_ON)
#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

/** Settle an outstanding OSEK NM transmission confirmation.
 * @param[in] TxPduId Configured OsekNm confirmation handle.
 * @param[in] result Lower layer transmission status.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup in active mode.
 * Context: Lower layer callback outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
OSEKNM_SEC_CODE void OsekNm_TxConfirmation(PduIdType TxPduId, Std_ReturnType result);

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"
#endif

#define OSEKNM_START_SEC_CODE
#include "OsekNm_MemMap.h"

/** Handle a CAN controller Bus-Off notification by entering LimpHome.
 * @param[in] nmChannelHandle Configured ComM channel handle.
 * @par Return
 * None.
 * Preconditions: Module initialized at startup.
 * Context: CanIf Bus-Off callback outside exclusive areas.
 * Reentrancy: Reentrant for distinct channels.
 * Ownership: No pointer retained.
 */
OSEKNM_SEC_CODE void OsekNm_BusOff(NetworkHandleType nmChannelHandle);

#define OSEKNM_STOP_SEC_CODE
#include "OsekNm_MemMap.h"

#endif
