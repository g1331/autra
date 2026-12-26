/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanTp.h
 *  @module    CanTp  (BSW / Communication)
 *  @brief     Padded Classical CAN and CAN FD transport connections.
 *  @details   The receiver asks for the whole N-SDU with BS 0 and STmin 0;
 *             while the upper buffer is short it waits up to N_Br and then
 *             sends at most wait_frame_max FC(WAIT). Timer values are counts
 *             of the configured main-function period, never host time.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CANTP_H
#define CANTP_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanTp_Version.h"
#include "Std_Types.h"
#include "ComStack_Types.h"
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
#error "CanTp.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "CanTp.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "CanTp.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                              \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                              \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                             \
      defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMTYPE_AR_RELEASE_MINOR_VERSION))
#error "CanTp.h -> ComStack_Types.h: missing AUTOSAR release"
#elif defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION) && \
    ((COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                     \
     ((COMSTACKTYPE_AR_RELEASE_MINOR_VERSION != 10U) &&                                                   \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                          \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                          \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                         \
        (COMSTACKTYPE_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "CanTp.h -> ComStack_Types.h: incompatible AUTOSAR release"
#elif (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) &&     \
    defined(COMTYPE_AR_RELEASE_MINOR_VERSION) &&                                                              \
    ((COMTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                              \
     (COMTYPE_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "CanTp.h -> ComStack_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanTp.h -> CanTp_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanTp.h -> CanTp_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define CANTP_SID_MAIN_FUNCTION   0x06u /**< SWS_CanTp_00213: service ID. */
#define CANTP_SID_RX_INDICATION   0x42u /**< SWS_CanTp_00214: service ID. */
#define CANTP_SID_CANCEL_TRANSMIT 0x4au /**< SWS_CanTp_00246: service ID. */
#define CANTP_SID_CANCEL_RECEIVE  0x4cu /**< SWS_CanTp_00257: service ID. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** One padded, normal-addressed connection. N-SDU IDs belong to CanTp,
 * N-PDU IDs to the CanTp/LSduR interface, and upper IDs to PduR. The N-PDU IDs
 * identify routes including their physical channel. Each row maps Rx data and Rx FC
 * to one lower receive ID and Tx data and Tx FC to one lower transmit ID.
 * A functional receive entry has no transmit path. The n_* timers count calls of
 * CanTp_MainFunction.
 */
typedef struct
{
    PduIdType receive;        /**< Rx N-SDU (CanTpRxNSduId, ECUC_CanTp_00301). */
    PduIdType transmit;       /**< Tx N-SDU (CanTpTxNSduId, ECUC_CanTp_00268). */
    PduIdType lower_receive;  /**< Rx N-PDU (CanTpRxNPduId, ECUC_CanTp_00258). */
    PduIdType lower_transmit; /**< Tx N-PDU (CanTpTxNPduConfirmationPduId, ECUC_CanTp_00286). */
    uint32    maximum_length; /**< Largest Tx N-SDU or functional Rx SDU, in bytes. */
    uint32    n_as;           /**< N_As in periods (CanTpNas, ECUC_CanTp_00263). */
    uint32    n_ar;           /**< N_Ar in periods (CanTpNar, ECUC_CanTp_00277). */
    uint32    n_br;           /**< N_Br in periods (CanTpNbr, ECUC_CanTp_00245). */
    uint32    n_bs;           /**< N_Bs in periods (CanTpNbs, ECUC_CanTp_00264). */
    uint32    n_cr;           /**< N_Cr in periods (CanTpNcr, ECUC_CanTp_00279). */
    uint32    n_cs;           /**< N_Cs in periods (CanTpNcs, ECUC_CanTp_00265). */
    uint16    main_period_ms; /**< Period in ms (CanTpMainFunctionPeriod, ECUC_CanTp_00240). */
    uint8     wait_frame_max; /**< FC(WAIT) limit, 0: none (CanTpRxWftMax, ECUC_CanTp_00251). */
    uint8     padding;        /**< Fill byte (CanTpPaddingByte, ECUC_CanTp_00298). */
    PduIdType upper_receive;  /**< PduR ID of the Rx N-SDU, from its Pdu reference. */
    PduIdType upper_transmit; /**< PduR ID of the Tx N-SDU, from its Pdu reference. */
    uint8     tx_dl;          /**< TX_DL from the EcuC Tx data N-PDU PduLength. */
    uint8     rx_max_dl;      /**< Largest CAN_DL of the configured Rx N-PDU. */
    uint8     rx_block_size;  /**< CFs per receive block, or 0 for an unlimited block. */
    boolean   functional_rx;  /**< TRUE for a receive-only functional SF route. */
    boolean   cancel_tx;      /**< CanTpTc enables Tx cancellation (ECUC_CanTp_00282). */
} CanTp_ConnectionConfigType;

/** Generated CanTp configuration (SWS_CanTp_00340). */
typedef struct
{
    const CanTp_ConnectionConfigType *connections;      /**< Connection table retained by CanTp. */
    uint32                            connection_count; /**< Number of entries in connections. */
} CanTp_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define CANTP_START_SEC_CODE
#include "CanTp_MemMap.h"

/** Start the module with a generated configuration and drop all connections without
 * notification (SWS_CanTp_00208, 00273).
 * @param[in] CfgPtr Generated table with Tx capacity of at least eight bytes representable by
 * PduLengthType, timers of at least two periods and a nonzero period. Invalid configuration
 * leaves the state unchanged.
 * @par Return
 * None.
 * Preconditions: None; a repeated call restarts the module.
 * Context: startup task; not inside an exclusive area.
 * Reentrancy: not reentrant.
 * Ownership: the connection table is kept until CanTp_Shutdown or the next CanTp_Init.
 */
CANTP_SEC_CODE void CanTp_Init(const CanTp_ConfigType *CfgPtr);

/** Stop the module and drop all connections without notification (SWS_CanTp_00200).
 * @par Return
 * None.
 * Preconditions: None; later calls behave as before CanTp_Init.
 * Context: shutdown task; not inside an exclusive area.
 * Reentrancy: not reentrant.
 * Ownership: the configuration is released.
 */
CANTP_SEC_CODE void CanTp_Shutdown(void);

/** Request transmission of an N-SDU whose data is copied later via PduR (SWS_CanTp_00212).
 * @param[in] TxPduId The configured Tx N-SDU.
 * @param[in] PduInfoPtr Caller-owned; only SduLength (1 to the configured maximum) is read and
 * MetaDataPtr must be NULL.
 * @return E_OK when accepted; the final result is reported by PduR_CanTpTxConfirmation.
 * E_NOT_OK for an unknown ID, invalid length or while this N-SDU is still transmitting.
 * Preconditions: CanTp initialized; otherwise E_NOT_OK.
 * Context: task or upper-layer callback, including the final confirmation of the previous
 * N-SDU; not inside an exclusive area.
 * Reentrancy: reentrant; of concurrent requests for the N-SDU at most one is accepted.
 * Ownership: PduInfoPtr is not kept; the first frame may be sent before return.
 */
CANTP_SEC_CODE Std_ReturnType CanTp_Transmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr);

/** Abort an active transmission and notify PduR with E_NOT_OK (SWS_CanTp_00255).
 * @param[in] TxPduId Configured Tx N-SDU.
 * @return E_OK on cancellation, E_NOT_OK for an unknown, disabled or idle N-SDU.
 * Preconditions: None.
 * Context: task or upper-layer callback; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: None.
 */
CANTP_SEC_CODE Std_ReturnType CanTp_CancelTransmit(PduIdType TxPduId);

/** Abort the reception of an N-SDU and notify PduR with E_NOT_OK (SWS_CanTp_00257, 00263).
 * @param[in] RxPduId The configured Rx N-SDU.
 * @return E_OK when the reception was aborted. E_NOT_OK for an unknown ID, while an SF or
 * FF is being admitted, or while the last CF is awaited (SWS_CanTp_00262); E_NOT_OK with
 * CANTP_E_OPER_NOT_SUPPORTED when no cancellable reception exists (none, refused with
 * FC(OVFLW), or ended with its notification still owed).
 * Preconditions: CanTp initialized; otherwise E_NOT_OK.
 * Context: task or upper-layer callback; not inside an exclusive area.
 * Reentrancy: reentrant; at most one concurrent call aborts a given reception.
 * Ownership: None; an FC still in flight keeps the Tx N-PDU until its confirmation.
 */
CANTP_SEC_CODE Std_ReturnType CanTp_CancelReceive(PduIdType RxPduId);

/** Indicate reception of an N-PDU (SWS_CanTp_00214).
 * @param[in] RxPduId The configured Rx N-PDU; other IDs are ignored.
 * @param[in] PduInfoPtr Lower-layer-owned frame of 1 to 64 bytes without metadata; others
 * are ignored.
 * @par Return
 * None.
 * Preconditions: CanTp initialized; otherwise the frame is ignored.
 * Context: lower-layer callback, also in interrupt context (SWS_CanTp_00235); not inside
 * an exclusive area.
 * Reentrancy: reentrant; frames are processed in arrival order, and a frame beyond four
 * still unprocessed is dropped with CANTP_E_COM.
 * Ownership: the frame is copied before return and not kept.
 */
CANTP_SEC_CODE void CanTp_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr);

/** Confirm transmission of the N-PDU last passed to LSduR_CanTpTransmit (SWS_CanTp_00215).
 * @param[in] TxPduId The configured Tx N-PDU; other IDs are ignored.
 * @param[in] result E_OK when sent; otherwise the connection that sent it is aborted.
 * @par Return
 * None.
 * Preconditions: None; a confirmation without a frame in flight is ignored.
 * Context: lower-layer callback, also in interrupt context (SWS_CanTp_00236); not inside
 * an exclusive area. The next frame on the N-PDU waits for CanTp_MainFunction.
 * Reentrancy: reentrant.
 * Ownership: None.
 */
CANTP_SEC_CODE void CanTp_TxConfirmation(PduIdType TxPduId, Std_ReturnType result);

#define CANTP_STOP_SEC_CODE
#include "CanTp_MemMap.h"

#endif
