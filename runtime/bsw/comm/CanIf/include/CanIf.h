/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanIf.h
 *  @module    CanIf  (BSW / Communication)
 *  @brief     Standard CanIf for one CAN controller and immutable routes.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CANIF_H
#define CANIF_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanIf_Version.h"
#include "Std_Types.h"
#include "ComStack_Types.h"
#include "Can_GeneralTypes.h"
#include "MemMap_Version.h"
#include "Bsw_ProfileConfig.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                        \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                        \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                       \
      defined(STD_AR_RELEASE_MAJOR_VERSION) && defined(STD_AR_RELEASE_MINOR_VERSION))
#error "CanIf.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "CanIf.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "CanIf.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                              \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                              \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                             \
      defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMTYPE_AR_RELEASE_MINOR_VERSION))
#error "CanIf.h -> ComStack_Types.h: missing AUTOSAR release"
#elif defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION) && \
    ((COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                     \
     ((COMSTACKTYPE_AR_RELEASE_MINOR_VERSION != 10U) &&                                                   \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                          \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                          \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                         \
        (COMSTACKTYPE_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "CanIf.h -> ComStack_Types.h: incompatible AUTOSAR release"
#elif (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) &&     \
    defined(COMTYPE_AR_RELEASE_MINOR_VERSION) &&                                                              \
    ((COMTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                              \
     (COMTYPE_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "CanIf.h -> ComStack_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(CAN_AR_RELEASE_MAJOR_VERSION) || !defined(CAN_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                            \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                            \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                           \
      defined(CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION) && defined(CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION))
#error "CanIf.h -> Can_GeneralTypes.h: missing AUTOSAR release"
#elif defined(CAN_AR_RELEASE_MAJOR_VERSION) && defined(CAN_AR_RELEASE_MINOR_VERSION) && \
    ((CAN_AR_RELEASE_MAJOR_VERSION != 4U) ||                                            \
     ((CAN_AR_RELEASE_MINOR_VERSION != 10U) &&                                          \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                        \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                        \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                       \
        (CAN_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "CanIf.h -> Can_GeneralTypes.h: incompatible AUTOSAR release"
#elif (!defined(CAN_AR_RELEASE_MAJOR_VERSION) || !defined(CAN_AR_RELEASE_MINOR_VERSION)) &&                        \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION) && \
    defined(CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION) &&                                                          \
    ((CAN_GENERALTYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                          \
     (CAN_GENERALTYPES_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "CanIf.h -> Can_GeneralTypes.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "CanIf.h -> CanIf_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanIf.h -> CanIf_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#if (CANIF_TRCV_COUNT > 0u)
#define CANIF_SID_SET_TRCV_MODE   0x0Du /**< SWS_CANIF_00287. */
#define CANIF_SID_GET_TRCV_MODE   0x0Eu /**< SWS_CANIF_00288. */
#define CANIF_SID_TRCV_INDICATION 0x22u /**< SWS_CANIF_00764. */
#define CANIF_E_PARAM_TRCV        17u   /**< Invalid abstract handle. */
#define CANIF_E_PARAM_TRCVMODE    18u   /**< Invalid mode. */
#define CANIF_E_PARAM_POINTER     20u   /**< Missing output. */
#define CANIF_E_UNINIT            30u   /**< Service used before initialization. */
#endif

#define CANIF_SID_TRANSMIT      0x49u /**< SWS_CANIF_00005: service ID. */
#define CANIF_SID_RX_INDICATION 0x14u /**< SWS_CANIF_00006: service ID. */
/* Runtime errors reported to Det (SWS_CANIF_91007). */
#define CANIF_E_INVALID_DATA_LENGTH   61u /**< Received DLC fails the data length check. */
#define CANIF_E_DATA_LENGTH_MISMATCH  62u /**< Transmit length exceeds the CAN frame. */
#define CANIF_E_STOPPED               70u /**< Transmit requested on an offline PDU channel. */
#define CANIF_E_TXPDU_LENGTH_EXCEEDED 90u /**< Transmit length exceeds the configured PDU. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

typedef enum
{
    CANIF_NO_NOTIFICATION,   /**< No frame confirmed since the last start. */
    CANIF_TX_RX_NOTIFICATION /**< A frame has been confirmed. */
} CanIf_NotifStatusType;

/** Channel activity (SWS_CANIF_00137); TX_OFFLINE_ACTIVE simulates confirmation. */
typedef enum
{
    CANIF_OFFLINE           = 0, /**< Neither transmit nor receive is forwarded. */
    CANIF_TX_OFFLINE        = 1, /**< Receive is enabled; transmit and confirmations are suppressed. */
    CANIF_TX_OFFLINE_ACTIVE = 2, /**< Receive and simulate successful transmission. */
    CANIF_ONLINE            = 3  /**< Transmit and receive are enabled. */
} CanIf_PduModeType;

/** Configured upper-layer destination for a CAN receive route. */
typedef enum
{
    CANIF_UL_LSDUR /**< Forward the PDU to LSduR. */
} CanIf_UpperLayerType;

/** One software-filter route, generated from CanIfRxPduCfg and its referenced PDU. */
typedef struct
{
    Can_IdType           can_id;         /**< Encoded acceptance ID (CanIfRxPduCanId). */
    PduIdType            pdu;            /**< CanIf Rx handle (CanIfRxPduId), passed to LSduR. */
    uint8                minimum_length; /**< Minimum accepted payload bytes, 0..64 (CanIfRxPduDataLength). */
    boolean              accepts_fd;     /**< TRUE accepts both formats with this width and ID. */
    uint8                controller;     /**< Abstract controller owning the receive route. */
    Can_HwHandleType     hoh;            /**< Driver HRH for this route. */
    uint8                frame_offset;   /**< Byte offset of the logical PDU within the frame. */
    uint8                frame_length;   /**< Mapped frame length, or 0 for an identity mapping. */
    CanIf_UpperLayerType upper_layer;    /**< Rx dispatch destination. */
} CanIf_RxPduConfigType;

/** One fixed-ID transmit route, generated from CanIfTxPduCfg and its referenced PDU. */
typedef struct
{
    Can_IdType can_id; /**< Encoded transmitted ID (CanIfTxPduCanId). */
    PduIdType  pdu;    /**< CanIf Tx handle (CanIfTxPduId), used for confirmations. */
    /** Maximum logical payload bytes, 1..64, from the referenced PDU length. */
    uint8            maximum_length;
    uint8            controller;   /**< Abstract controller owning the transmit route. */
    Can_HwHandleType hoh;          /**< Driver HTH for this route. */
    uint8            frame_offset; /**< Byte offset of the logical PDU within the frame. */
    uint8            frame_length; /**< Mapped frame length, or 0 for an identity mapping. */
} CanIf_TxPduConfigType;

/** Generated dispatch callback; called after releasing CANIF_STATE with the abstract controller ID.
 */
typedef void (*CanIf_ModeNotificationType)(uint8 controller, Can_ControllerStateType mode);

/** Generated bus-off dispatch callback; called outside CANIF_STATE with the abstract controller ID.
 */
typedef void (*CanIf_BusOffNotificationType)(uint8 controller);

/** Explicit CanIfCtrlCanCtrlRef binding. */
typedef struct
{
    uint8 controller;        /**< Abstract CanIfCtrlId. */
    uint8 driver_controller; /**< Lower CanControllerId. */
} CanIf_ControllerConfigType;

/** Slice of the static Tx pool assigned to one configured L-PDU. L-PDUs sharing
 * the same CanIfBufferCfg repeat the same slice.
 */
typedef struct
{
    PduIdType pdu;   /**< CanIf Tx L-PDU handle. */
    uint32    first; /**< First slot in the generated pool. */
    uint8     count; /**< Number of slots in the slice. */
} CanIf_TxBufferRouteType;

/** Selection of an L-PDU that publishes CAN_ID_32 metadata. */
typedef enum
{
    CANIF_RX_EXACT, /**< Match the configured ID. */
    CANIF_RX_RANGE, /**< Match an inclusive range. */
    CANIF_RX_MASK   /**< Compare the bits selected by the mask. */
} CanIf_RxMatchType;

/** One Rx filter attached to an L-PDU that passes the received CAN ID to its user. */
typedef struct
{
    PduIdType         pdu;   /**< Matching CanIf Rx L-PDU handle. */
    CanIf_RxMatchType kind;  /**< Selection applied after checking frame type. */
    Can_IdType        limit; /**< Inclusive upper bound or mask, without ID-type flags. */
} CanIf_RxFilterType;

/** Implementation-owned configuration (SWS_CANIF_00144). Route counts and callback pointers are
 * derived from the validated plan, not independent ECUC parameters. All storage is immutable while
 * published. */
typedef struct
{
    const CanIf_RxPduConfigType      *receive;            /**< Rx routes; NULL only when receive_count is zero. */
    uint16                            receive_count;      /**< Configured Rx route count. */
    const CanIf_TxPduConfigType      *transmit;           /**< Tx routes; NULL only when transmit_count is zero. */
    uint16                            transmit_count;     /**< Configured Tx route count. */
    CanIf_ModeNotificationType        controller_mode;    /**< Required CanIfDispatchUserCtrlModeIndication callback. */
    CanIf_BusOffNotificationType      bus_off;            /**< Required CanIfDispatchUserCtrlBusOff callback. */
    const CanIf_ControllerConfigType *controllers;        /**< Immutable controller mappings. */
    uint16                            controller_count;   /**< Number of controller mappings. */
    const CanIf_TxBufferRouteType    *buffer_routes;      /**< Nullable table of buffered Tx L-PDUs. */
    uint16                            buffer_route_count; /**< Number of buffered Tx L-PDUs. */
    const CanIf_RxFilterType         *filters;            /**< Nullable CAN_ID_32 routes. */
    uint16                            filter_count;       /**< Number of entries in filters. */
} CanIf_ConfigType;

#if (CANIF_TRCV_COUNT > 0u)
/** Immutable pre-compile bindings indexed by CanIfTrcvId. */
typedef struct
{
    uint8 channel;                                                         /**< Driver-local CanTrcvChannelId. */
    Std_ReturnType (*set_mode)(uint8 channel, CanTrcv_TrcvModeType mode);  /**< Submit request. */
    Std_ReturnType (*get_mode)(uint8 channel, CanTrcv_TrcvModeType *mode); /**< Read driver state. */
    void (*indicate)(uint8 id, CanTrcv_TrcvModeType mode);                 /**< Optional CanSM dispatch. */
} CanIf_TransceiverType;

/* ============================================================================
 *  [05] PUBLIC DATA
 * ============================================================================ */

/** Generated only for a configured CanIfTrcvDrvCfg. */
extern const CanIf_TransceiverType CanIf_Transceivers[CANIF_TRCV_COUNT];
#endif

/* ============================================================================
 *  [06] PUBLIC API
 * ============================================================================ */

#define CANIF_START_SEC_CODE
#include "CanIf_MemMap.h"

/** Initialize the configured controllers and reset all pending results (SWS_CANIF_00001).
 * @param[in] ConfigPtr Generated immutable configuration; invalid or NULL sets CanIf to UNINIT.
 * @par Return
 * None.
 * Preconditions: None; a repeated call silently ends the previous lifetime.
 * Context: startup task; not inside an exclusive area.
 * Reentrancy: not reentrant.
 * Ownership: Configuration, route tables and callbacks remain valid until DeInit or the next Init.
 */
CANIF_SEC_CODE void CanIf_Init(const CanIf_ConfigType *ConfigPtr);

/** Release configuration and silently end pending requests (SWS_CANIF_91002).
 * @par Return
 * None.
 * Preconditions: None; calling while uninitialized has no further effect.
 * Context: shutdown task; not inside an exclusive area.
 * Reentrancy: not reentrant.
 * Ownership: The configuration pointer is released; no completion is published for discarded
 * requests.
 */
CANIF_SEC_CODE void CanIf_DeInit(void);

/** Request one CAN frame without CanIf buffering (SWS_CANIF_00005).
 * @param[in] TxPduId A configured Tx L-PDU handle.
 * @param[in] PduInfoPtr Non-NULL caller-owned descriptor and payload, 0 to the configured maximum
 * of at most 8 bytes; metadata is unused.
 * @return E_OK when the driver accepts; E_NOT_OK for invalid inputs, a stopped/offline channel or
 * driver refusal, including CAN_BUSY. Preconditions: Initialized, controller STARTED and PDU mode
 * ONLINE; otherwise E_NOT_OK. Context: task or upper-layer callback; not inside an exclusive area.
 * Reentrancy: reentrant for different PDU IDs; not reentrant for the same PDU ID.
 * Ownership: Neither descriptor nor payload is retained; the driver copies accepted data before
 * return. Completion may precede return.
 */
CANIF_SEC_CODE Std_ReturnType CanIf_Transmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr);

/** Fetch a configured transmit payload through LSduR.
 * @param[in] TxPduId Lower transmit handle.
 * @param[in,out] PduInfoPtr Caller-supplied payload storage and capacity.
 * @return E_OK when the upper layer supplied a payload, E_NOT_OK otherwise.
 * Preconditions: CanIf initialized with an online transmit route.
 * Context: driver callback outside exclusive areas.
 * Reentrancy: Reentrant for distinct handles.
 * Ownership: Caller retains storage.
 */
CANIF_SEC_CODE Std_ReturnType CanIf_TriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr);

/** Request the mapped driver mode transition (SWS_CANIF_00003).
 * @param[in] ControllerId A configured abstract CanIf controller.
 * @param[in] ControllerMode CAN_CS_STARTED, CAN_CS_STOPPED or CAN_CS_SLEEP, subject to the driver
 * state machine.
 * @return E_OK if the driver accepts; E_NOT_OK otherwise. Completion is reported by
 * ControllerModeIndication. Preconditions: CanIf initialized; otherwise E_NOT_OK. Context: task or
 * upper-layer callback; not inside an exclusive area. Reentrancy: reentrant for different
 * controllers; not for the same controller. Ownership: None.
 */
CANIF_SEC_CODE Std_ReturnType CanIf_SetControllerMode(uint8 ControllerId, Can_ControllerStateType ControllerMode);

/** Read the mapped driver mode (SWS_CANIF_00229).
 * @param[in] ControllerId A configured abstract CanIf controller.
 * @param[out] ControllerModePtr Non-NULL caller storage; written only when the driver returns E_OK.
 * @return E_OK with the queried value; E_NOT_OK for an unknown controller, NULL output or
 * unavailable driver value. Preconditions: CanIf initialized; otherwise E_NOT_OK with output
 * unchanged. Context: task or upper-layer callback; not inside an exclusive area. Reentrancy: not
 * reentrant for the same controller. Ownership: Output storage
 * is borrowed for this call and never retained; refusal preserves it.
 */
CANIF_SEC_CODE Std_ReturnType CanIf_GetControllerMode(uint8 ControllerId, Can_ControllerStateType *ControllerModePtr);

/** Read the mapped driver error state (SWS_CANIF_91001).
 * @param[in] ControllerId A configured abstract CanIf controller.
 * @param[out] ErrorStatePtr Non-NULL caller storage; written only when the driver returns E_OK.
 * @return E_OK with the queried value; E_NOT_OK for an unknown controller, NULL output or
 * unavailable driver value. Preconditions: CanIf initialized; otherwise E_NOT_OK with output
 * unchanged. Context: task or upper-layer callback; not inside an exclusive area. Reentrancy: not
 * reentrant for the same controller. Ownership: Output storage
 * is borrowed for this call and never retained; refusal preserves it.
 */
CANIF_SEC_CODE Std_ReturnType CanIf_GetControllerErrorState(uint8 ControllerId, Can_ErrorStateType *ErrorStatePtr);

/** Read the mapped driver receive error count.
 * @param[in] ControllerId A configured abstract CanIf controller.
 * @param[out] RxErrorCounterPtr Non-NULL caller storage; written only when the driver returns E_OK.
 * @return E_OK with the queried value; E_NOT_OK for an unknown controller, NULL output or
 * unavailable driver value. Preconditions: CanIf initialized; otherwise E_NOT_OK with output
 * unchanged. Context: task or upper-layer callback; not inside an exclusive area. Reentrancy: not
 * reentrant for the same controller. Ownership: Output storage
 * is borrowed for this call and never retained; refusal preserves it.
 */
CANIF_SEC_CODE Std_ReturnType CanIf_GetControllerRxErrorCounter(uint8 ControllerId, uint8 *RxErrorCounterPtr);

/** Read the mapped driver transmit error count.
 * @param[in] ControllerId A configured abstract CanIf controller.
 * @param[out] TxErrorCounterPtr Non-NULL caller storage; written only when the driver returns E_OK.
 * @return E_OK with the queried value; E_NOT_OK for an unknown controller, NULL output or
 * unavailable driver value. Preconditions: CanIf initialized; otherwise E_NOT_OK with output
 * unchanged. Context: task or upper-layer callback; not inside an exclusive area. Reentrancy: not
 * reentrant for the same controller. Ownership: Output storage
 * is borrowed for this call and never retained; refusal preserves it.
 */
CANIF_SEC_CODE Std_ReturnType CanIf_GetControllerTxErrorCounter(uint8 ControllerId, uint8 *TxErrorCounterPtr);

/** Change PDU gating on the started controller (SWS_CANIF_00008).
 * @param[in] ControllerId A configured abstract CanIf controller.
 * @param[in] PduModeRequest OFFLINE, TX_OFFLINE or ONLINE; TX_OFFLINE_ACTIVE simulates
 * confirmation.
 * @return E_OK when committed in this lifetime; E_NOT_OK for an invalid mode/controller,
 * uninitialized or non-started driver. Preconditions: Initialized and actual driver STARTED;
 * otherwise E_NOT_OK. Context: task or upper-layer callback; not inside an exclusive area.
 * Reentrancy: not reentrant.
 * Ownership: None.
 */
CANIF_SEC_CODE Std_ReturnType CanIf_SetPduMode(uint8 ControllerId, CanIf_PduModeType PduModeRequest);

/** Read this controller's current PDU gating mode (SWS_CANIF_00009).
 * @param[in] ControllerId A configured abstract CanIf controller.
 * @param[out] PduModePtr Non-NULL caller storage; written only on E_OK.
 * @return E_OK with the current mode; E_NOT_OK preserves output.
 * Preconditions: Initialized and a valid controller; otherwise E_NOT_OK.
 * Context: task or upper-layer callback; not inside an exclusive area.
 * Reentrancy: reentrant for different channels; not for the same channel.
 * Ownership: The output pointer is borrowed only for this call.
 */
CANIF_SEC_CODE Std_ReturnType CanIf_GetPduMode(uint8 ControllerId, CanIf_PduModeType *PduModePtr);

/** Filter a received frame and synchronously route accepted data (SWS_CANIF_00006).
 * @param[in] Mailbox Non-NULL descriptor of the configured CanIf controller/HRH and encoded CAN ID.
 * @param[in] PduInfoPtr Non-NULL received descriptor and payload, 0 to 64 bytes; metadata is
 * unused.
 * @par Return
 * None.
 * Preconditions: Initialized and receive-enabled; invalid, unknown or short frames are not
 * forwarded. Context: lower-layer callback, including interrupt context; not inside an exclusive
 * area. Reentrancy: reentrant. Ownership: The descriptors and frame are borrowed until return;
 * accepted data is forwarded outside CANIF_STATE, never retained.
 */
CANIF_SEC_CODE void CanIf_RxIndication(const Can_HwType *Mailbox, const PduInfoType *PduInfoPtr);

/** Settle at most one accepted transmission (SWS_CANIF_00007).
 * @param[in] CanTxPduId Configured Tx L-PDU; unknown, duplicate or already-cancelled completions
 * are ignored.
 * @par Return
 * None.
 * Preconditions: Initialized; otherwise no action. A disabled Tx path consumes the result without
 * forwarding. Context: lower-layer callback, including interrupt context; not inside an exclusive
 * area. Reentrancy: reentrant. Ownership: No storage is retained; any upper confirmation runs
 * outside CANIF_STATE.
 */
CANIF_SEC_CODE void CanIf_TxConfirmation(PduIdType CanTxPduId);

/** Publish a driver state transition and cancel stopped requests (SWS_CANIF_00699).
 * @param[in] ControllerId A configured abstract CanIf controller.
 * @param[in] ControllerMode Completed STARTED, STOPPED or SLEEP transition; other modes are
 * ignored.
 * @par Return
 * None.
 * Preconditions: Initialized and configured controller; otherwise no action.
 * Context: lower-layer callback, including interrupt context; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: No storage is retained; mode and cancelled-request callbacks run outside CANIF_STATE.
 */
CANIF_SEC_CODE void CanIf_ControllerModeIndication(uint8 ControllerId, Can_ControllerStateType ControllerMode);

/** Apply bus-off gating and publish the driver event (SWS_CANIF_00218).
 * @param[in] ControllerId A configured abstract CanIf controller.
 * @par Return
 * None.
 * Preconditions: Initialized and configured controller; otherwise no action.
 * Context: lower-layer callback, including interrupt context; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: No storage is retained; upper callbacks run outside CANIF_STATE.
 */
CANIF_SEC_CODE void CanIf_ControllerBusOff(uint8 ControllerId);

/** Read latched transmit confirmation for a controller.
 * @param[in] ControllerId Abstract CanIf controller.
 * @return Confirmation state since the last controller start.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct instances.
 * Ownership: No pointer retained.
 */
CANIF_SEC_CODE CanIf_NotifStatusType CanIf_GetTxConfirmationState(uint8 ControllerId);

/** Select a configured controller baud rate.
 * @param[in] ControllerId Abstract CanIf controller.
 * @param[in] BaudRateConfigID Configured baud rate identifier.
 * @return E_OK on success, E_NOT_OK on rejection.
 * Preconditions: Module initialized.
 * Context: Outside exclusive areas.
 * Reentrancy: Reentrant for distinct instances.
 * Ownership: No pointer retained.
 */
CANIF_SEC_CODE Std_ReturnType CanIf_SetBaudrate(uint8 ControllerId, uint16 BaudRateConfigID);

#define CANIF_STOP_SEC_CODE
#include "CanIf_MemMap.h"

#if (CANIF_TRCV_COUNT > 0u)
#define CANIF_START_SEC_CODE
#include "CanIf_MemMap.h"

/** Request a mode transition. Acceptance does not confirm completion.
 * @param[in] TransceiverId Abstract CanIf handle.
 * @param[in] TransceiverMode Requested or reached mode.
 * @return E_OK on acceptance or successful read, E_NOT_OK otherwise.
 * Preconditions: CanIf and the driver are initialized.
 * Context: Task or ISR.
 * Reentrancy: Non-reentrant.
 * Ownership: No pointers retained.
 */
CANIF_SEC_CODE Std_ReturnType CanIf_SetTrcvMode(uint8 TransceiverId, CanTrcv_TrcvModeType TransceiverMode);

/** Read the current mode. Leave the output unchanged on failure.
 * @param[in] TransceiverId Abstract CanIf handle.
 * @param[out] TransceiverModePtr Current driver mode.
 * @return E_OK on acceptance or successful read, E_NOT_OK otherwise.
 * Preconditions: CanIf and the driver are initialized.
 * Context: Task or ISR.
 * Reentrancy: Non-reentrant.
 * Ownership: No pointers retained.
 */
CANIF_SEC_CODE Std_ReturnType CanIf_GetTrcvMode(uint8 TransceiverId, CanTrcv_TrcvModeType *TransceiverModePtr);

/** Dispatch the reached mode to the configured upper layer.
 * @param[in] TransceiverId Abstract CanIf handle.
 * @param[in] TransceiverMode Requested or reached mode.
 * @par Return
 * None.
 * Preconditions: CanIf and the driver are initialized.
 * Context: Task or ISR.
 * Reentrancy: Reentrant.
 * Ownership: No pointers retained.
 */
CANIF_SEC_CODE void CanIf_TrcvModeIndication(uint8 TransceiverId, CanTrcv_TrcvModeType TransceiverMode);

#define CANIF_STOP_SEC_CODE
#include "CanIf_MemMap.h"
#endif

#endif
