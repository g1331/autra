/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Dcm.h
 *  @module    Dcm  (BSW / Diagnostic)
 *  @brief     One physical UDS connection with synchronous reads and
 *             caller-owned configuration.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef DCM_H
#define DCM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Dcm_Version.h"
#include "Std_Types.h"
#include "ComStack_Types.h"
#include "Rte_Dcm_Type.h"
#include "Dcm_DspTypes.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                        \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                        \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                       \
      defined(STD_AR_RELEASE_MAJOR_VERSION) && defined(STD_AR_RELEASE_MINOR_VERSION))
#error "Dcm.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Dcm.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Dcm.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                              \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                              \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                             \
      defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMTYPE_AR_RELEASE_MINOR_VERSION))
#error "Dcm.h -> ComStack_Types.h: missing AUTOSAR release"
#elif defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION) && \
    ((COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                     \
     ((COMSTACKTYPE_AR_RELEASE_MINOR_VERSION != 10U) &&                                                   \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                          \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                          \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                         \
        (COMSTACKTYPE_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Dcm.h -> ComStack_Types.h: incompatible AUTOSAR release"
#elif (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) &&     \
    defined(COMTYPE_AR_RELEASE_MINOR_VERSION) &&                                                              \
    ((COMTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                              \
     (COMTYPE_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Dcm.h -> ComStack_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Dcm.h -> Dcm_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Dcm.h -> Dcm_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** SWS_Dcm_00989: one diagnostic payload byte. */
typedef uint8 Dcm_MsgItemType;

/** SWS_Dcm_00990: mutable diagnostic payload. */
typedef Dcm_MsgItemType *Dcm_MsgType;

/** SWS_Dcm_00991: payload length in bytes, excluding the service identifier. */
typedef uint32 Dcm_MsgLenType;

/** SWS_Dcm_00993: request/confirmation context identity within one protocol. */
typedef uint8 Dcm_IdContextType;

/** SWS_Dcm_00992: request attributes; the selected connection is always physical. */
typedef struct
{
    uint8 reqType             : 1; /**< 0 physical, 1 functional, at LSB+0. */
    uint8 suppressPosResponse : 1; /**< 1 suppresses a positive response, at LSB+1. */
} Dcm_MsgAddInfoType;

/** SWS_Dcm_00994: call-local DSL/DSD/DSP message; payloads exclude the SID.
 * Dcm retains its own request/response arrays until this execution returns and
 * copies only a current request's completed response into the transport buffer.
 */
typedef struct
{
    Dcm_MsgType        reqData;       /**< First request byte after SID. */
    Dcm_MsgLenType     reqDataLen;    /**< Request payload bytes. */
    Dcm_MsgType        resData;       /**< First response byte after SID. */
    Dcm_MsgLenType     resDataLen;    /**< Completed response payload bytes. */
    Dcm_MsgAddInfoType msgAddInfo;    /**< Addressing and suppression attributes. */
    Dcm_MsgLenType     resMaxDataLen; /**< Response capacity after SID. */
    Dcm_IdContextType  idContext;     /**< 0 for the selected single protocol context. */
    PduIdType          dcmRxPduId;    /**< Receiving Dcm PDU ID. */
} Dcm_MsgContextType;

/** Generated connection-specific SchM publisher; no authentication service is selected. */
typedef void (*Ecu_DcmAuthenticationModeType)(uint8 state);

/** One Dcm UDS connection with a physical Rx and optional functional Rx routes. */
typedef struct
{
    PduIdType         receive;                  /**< Dcm Rx ID (DcmDslProtocolRxPduId). */
    PduIdType         transmit;                 /**< Dcm confirmation ID (DcmDslTxConfirmationPduId). */
    NetworkHandleType channel;                  /**< ComM channel (DcmDslProtocolComMChannelRef). */
    PduIdType         router_transmit;          /**< PduR transmit ID, distinct from Dcm's confirmation ID. */
    const PduIdType  *functional_receives;      /**< Additional receive IDs of this connection. */
    uint16            functional_receive_count; /**< Number of functional receive IDs. */
} Dcm_ConnectionConfigType;

/** Timing, service and physical connection table for the selected UDS protocol.
 * The main function runs every millisecond in generated profiles. P2* is advertised
 * for the selected sessions. A lower-layer refusal or failed confirmation ends the response.
 */
typedef struct
{
    const Dcm_ConnectionConfigType *connections;      /**< Immutable physical connections. */
    uint32                          connection_count; /**< Number of configured connections. */
    uint16                          did;        /**< Data DID; excludes F186/OBD availability (DcmDspDidIdentifier). */
    Dcm_ReadDidType                 read;       /**< Synchronous read adapter; NULL selects only internal F186. */
    uint16                          p2_ticks;   /**< Positive FullCom wait, in main periods (P2ServerMax). */
    uint16                          p2_ms;      /**< Advertised P2, in ms (DcmDspSessionP2ServerMax). */
    uint32                          p2_star_ms; /**< Advertised P2*, in ms (DcmDspSessionP2StarServerMax). */
    uint32                          s3_ticks;   /**< Positive idle session timeout, in main periods (S3Server). */
    uint16                          buffer_length;       /**< Rx/Tx capacity, representable by PduLengthType. */
    Ecu_DcmAuthenticationModeType   authentication_mode; /**< Non-NULL mode publisher; state 0. */
    uint16                          max_did_to_read; /**< DcmDspMaxDidToRead; 0 means absent, with no count limit. */
    const Dcm_UdsConfigType        *uds;             /**< Optional extensions; NULL retains the read-only profile. */
} Dcm_ConfigType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

#define DCM_START_SEC_CODE
#include "Dcm_MemMap.h"

/** Initialize the connection, default session and deauthenticated mode (SWS_Dcm_00037).
 * @param[in] ConfigPtr Immutable selected configuration; NULL or an invalid configuration
 * leaves the module unchanged. Buffers must hold 8 bytes through the generated capacity,
 * representable by PduLengthType, timers must be positive, did must differ from F186, and
 * authentication_mode must not be NULL.
 * @par Return
 * None.
 * Preconditions: the old transport lifetime is quiesced before restarting an accepted
 * transmission; stop/reinitialize CanTp so it cannot later confirm an old response.
 * Context: startup task; not inside an exclusive area.
 * Reentrancy: not reentrant. A restart may overtake an application call; its result is
 * discarded and the next application call waits for the old one to return.
 * Ownership: ConfigPtr and its callbacks are retained; keep old configurations valid
 * until any calls already using them have returned.
 */
DCM_SEC_CODE void Dcm_Init(const Dcm_ConfigType *ConfigPtr);

/** Read the active security level (SWS_Dcm_00338).
 * @param[out] SecLevel Receives the active level when initialized and non-NULL.
 * @return E_OK, including before Init or for NULL regardless of DCM_DEV_ERROR_DETECT.
 * Preconditions: None; invalid calls preserve output.
 * Context: task or callback, including interrupt; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: output is written before return; no pointer is retained.
 */
DCM_SEC_CODE Std_ReturnType Dcm_GetSecurityLevel(Dcm_SecLevelType *SecLevel);

/** Read the active diagnostic session (SWS_Dcm_00339).
 * @param[out] SesCtrlType Receives session 1 or 3 when initialized and non-NULL.
 * @return E_OK, including before Init or for NULL regardless of DCM_DEV_ERROR_DETECT.
 * Preconditions: None; invalid calls preserve output.
 * Context: task or callback, including interrupt; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: output is written before return; no pointer is retained.
 */
DCM_SEC_CODE Std_ReturnType Dcm_GetSesCtrlType(Dcm_SesCtrlType *SesCtrlType);

/** Reset the session and veto an older request's queued session change (SWS_Dcm_00520).
 * @return E_OK.
 * Preconditions: None; before Init no action is taken.
 * Context: task or callback, including interrupt; not inside an exclusive area.
 * Reentrancy: reentrant; a reentrant mode publication is drained by the active publisher.
 * Ownership: None.
 */
DCM_SEC_CODE Std_ReturnType Dcm_ResetToDefaultSession(void);

/** Enable or disable future ComM active-diagnostic notifications (SWS_Dcm_01068).
 * @param[in] active FALSE disables ActiveDiagnostic, TRUE enables it; inactive
 * notifications and the FullCom transmit gate remain effective in either state.
 * @return E_OK.
 * Preconditions: None; before Init no action is taken.
 * Context: task or callback, including interrupt; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: None.
 */
DCM_SEC_CODE Std_ReturnType Dcm_SetActiveDiagnostic(boolean active);

/** Reserve the connection's receive buffer (SWS_Dcm_00094).
 * @param[in] id The configured Dcm Rx ID.
 * @param[in] info Optional first payload information; NULL is allowed. Metadata must be
 * NULL, length cannot exceed TpSduLength, and nonempty payload requires a data pointer.
 * The payload bytes are supplied by CopyRxData.
 * @param[in] TpSduLength Positive total size. A busy connection declines every further
 * request without a response (SWS_Dcm_00241, SWS_Dcm_01678).
 * @param[out] bufferSizePtr Non-NULL; receives the reserved capacity on success.
 * @return BUFREQ_OK when reserved, BUFREQ_E_OVFL when idle capacity is insufficient,
 * BUFREQ_E_NOT_OK for invalid input, NoCom, an unknown ID or an occupied reservation.
 * Preconditions: initialized; otherwise BUFREQ_E_NOT_OK, with output unchanged.
 * Context: TP callback, including interrupt; not inside an exclusive area.
 * Reentrancy: reentrant; at most one reservation succeeds.
 * Ownership: info is not retained; output changes only on success.
 */
DCM_SEC_CODE BufReq_ReturnType
Dcm_StartOfReception(PduIdType id, const PduInfoType *info, PduLengthType TpSduLength, PduLengthType *bufferSizePtr);

/** Copy the next segment into the reserved Rx buffer (SWS_Dcm_00556).
 * @param[in] id The configured Dcm Rx ID.
 * @param[in] info Non-NULL; SduLength 0 queries capacity and allows NULL SduDataPtr.
 * Nonzero length requires readable bytes and cannot exceed the reservation.
 * @param[out] bufferSizePtr Non-NULL; receives the remaining capacity after the copy.
 * @return BUFREQ_OK on success; BUFREQ_E_NOT_OK for invalid input, NoCom, wrong ID or
 * no matching reservation. Failure preserves the receive buffer and output size.
 * Preconditions: successful StartOfReception; otherwise BUFREQ_E_NOT_OK.
 * Context: TP callback, including interrupt; not inside an exclusive area.
 * Reentrancy: reentrant; the TP orders segments belonging to the same reception.
 * Ownership: source bytes are copied before return; no pointer is retained.
 */
DCM_SEC_CODE BufReq_ReturnType Dcm_CopyRxData(PduIdType id, const PduInfoType *info, PduLengthType *bufferSizePtr);

/** Complete the reserved Rx message (SWS_Dcm_00093).
 * @param[in] id The configured Dcm Rx ID; other IDs are ignored.
 * @param[in] result E_OK publishes a complete request; any other value discards it.
 * @par Return
 * None.
 * Preconditions: initialized and receiving; otherwise no action.
 * Context: TP callback, including interrupt; not inside an exclusive area.
 * Reentrancy: reentrant; application ReadData runs only from Dcm_MainFunction.
 * Ownership: the request stays Dcm-owned until completion; no pointer is retained.
 */
DCM_SEC_CODE void Dcm_TpRxIndication(PduIdType id, Std_ReturnType result);

/** Copy/retry the immutable response owned by an accepted TP transmission (SWS_Dcm_00092).
 * @param[in] id The configured Dcm confirmation ID.
 * @param[in] info Non-NULL destination description; SduLength 0 allows NULL SduDataPtr.
 * @param[in] retry NULL acknowledges copied bytes immediately; TP_CONFPENDING retains
 * them, TP_DATACONF confirms earlier copies, and TP_DATARETRY rewinds unconfirmed bytes.
 * @param[out] availableDataPtr Non-NULL; receives bytes remaining after this copy.
 * @return BUFREQ_OK on success; BUFREQ_E_BUSY if too many bytes were requested;
 * BUFREQ_E_NOT_OK for invalid input/state/ID or a retry outside retained data.
 * Preconditions: the current response is transmitting; otherwise BUFREQ_E_NOT_OK.
 * Context: TP callback, including interrupt; not inside an exclusive area.
 * Reentrancy: reentrant; the TP orders copies for the same response.
 * Ownership: no pointer is retained; failed copies preserve data and size outputs.
 */
DCM_SEC_CODE BufReq_ReturnType
Dcm_CopyTxData(PduIdType id, const PduInfoType *info, const RetryInfoType *retry, PduLengthType *availableDataPtr);

/** Complete the outstanding TP transmission exactly once (SWS_Dcm_00351).
 * @param[in] id The reserved Dcm confirmation ID; other IDs are ignored.
 * @param[in] result E_OK commits an uncancelled session change; other values discard it.
 * @par Return
 * None.
 * Preconditions: outstanding TP request; otherwise no action.
 * Context: TP callback, including interrupt; not inside an exclusive area.
 * Reentrancy: reentrant; stale admission results cannot change a successor request.
 * Ownership: releases the response buffer; no pointer is retained.
 */
DCM_SEC_CODE void Dcm_TpTxConfirmation(PduIdType id, Std_ReturnType result);

#define DCM_STOP_SEC_CODE
#include "Dcm_MemMap.h"

#endif
