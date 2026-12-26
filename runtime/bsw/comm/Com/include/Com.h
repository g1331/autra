/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Com.h
 *  @module    Com  (BSW / Communication)
 *  @brief     Selected R24-11 immediate integer COM interface and immutable
 *             configuration.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef COM_H
#define COM_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Com_Version.h"
#include "Com_Cfg.h"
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
#error "Com.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Com.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Com.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                              \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                              \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                             \
      defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMTYPE_AR_RELEASE_MINOR_VERSION))
#error "Com.h -> ComStack_Types.h: missing AUTOSAR release"
#elif defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION) && \
    ((COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                     \
     ((COMSTACKTYPE_AR_RELEASE_MINOR_VERSION != 10U) &&                                                   \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                          \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                          \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                         \
        (COMSTACKTYPE_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Com.h -> ComStack_Types.h: incompatible AUTOSAR release"
#elif (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) &&     \
    defined(COMTYPE_AR_RELEASE_MINOR_VERSION) &&                                                              \
    ((COMTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                              \
     (COMTYPE_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Com.h -> ComStack_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Com.h -> Com_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Com.h -> Com_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define COM_SERVICE_NOT_AVAILABLE 0x80u /**< Service unavailable (SWS_Com_00865). */
/* MR12 RULE 2.5 VIOLATION: standard return code (SWS_Com_00865) that is never returned,
 * because the selected profile has no large or TP I-PDUs; see the Com deviation record. */
#define COM_BUSY 0x81u /**< Large/TP buffer busy (SWS_Com_00865); not returned here. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** COM initialization state (SWS_Com_00819). */
typedef enum
{
    COM_UNINIT = 0, /**< No valid configuration; reset state. */
    COM_INIT   = 1  /**< Configuration is valid and services are usable. */
} Com_StatusType;

/** Zero-based generated signal handle (SWS_Com_00820). */
typedef uint16 Com_SignalIdType;

/** Generated ComSignalGroup handle (SWS_Com_00821). */
typedef uint16 Com_SignalGroupIdType;

/** Zero-based I-PDU group handle (SWS_Com_00822); one Rx group is selected. */
typedef uint16 Com_IpduGroupIdType;

/** Generated native representation of ComSignalType. */
typedef enum
{
    COM_UINT8,   /**< Native uint8. */
    COM_UINT16,  /**< Native uint16. */
    COM_UINT32,  /**< Native uint32. */
    COM_SINT8,   /**< Native sint8. */
    COM_SINT16,  /**< Native sint16. */
    COM_SINT32,  /**< Native sint32. */
    COM_BOOLEAN, /**< Native boolean; one bit on the network. */
    COM_FLOAT32, /**< IEEE 754 binary32, packed as 32 bits. */
    COM_UINT8_N  /**< Byte-aligned array in network byte order (OPAQUE). */
} Com_IntegerType;

/** Signal layout in its logical I-PDU. The generator validates the occupied bit set. */
typedef struct
{
    Com_SignalIdType signal_id;          /**< ComSignal symbolic handle. */
    Com_IntegerType  type;               /**< Native type passed to signal services. */
    uint16           start_bit;          /**< LSB for Intel, MSB for Motorola. */
    uint16           bit_length;         /**< Network width, including array bytes × 8. */
    boolean          big_endian;         /**< TRUE for Motorola sawtooth ordering. */
    uint32           initial_value;      /**< ComSignalInitValue encoded in bit_length bits. */
    uint32           timeout_ticks;      /**< ComTimeout in Rx-main periods; 0 disables it. */
    CbkHandleIdType  callback_handle;    /**< ComUserCbkHandleId for the configured notification. */
    const uint8     *array_initial;      /**< Array initial bytes; NULL selects zero bytes. */
    uint16           notification_depth; /**< Frame snapshots reserved for a queued receiver. */
} Com_SignalConfigType;

/** One logical I-PDU and its signal table slice. */
typedef struct
{
    PduIdType pdu;            /**< Generated COM Rx or PduR Tx handle. */
    boolean   receive;        /**< TRUE for RECEIVE; FALSE for SEND. */
    uint8     length;         /**< Logical I-PDU length in bytes. */
    uint8     unused_byte;    /**< ComTxIPduUnusedAreasDefault repeated over unused PDU bits. */
    uint16    first_signal;   /**< First signal table index for this I-PDU. */
    uint16    signal_count;   /**< Number of consecutive signal rows. */
    uint16    deferred_depth; /**< Number of receive frames retained for the Rx main function. */
#if (COM_FIRST_TIMEOUT == STD_ON)
    uint32 first_ticks; /**< Minimum first deadline in Rx periods, zero waits for reception. */
#endif
} Com_PduConfigType;

/** One signal group occupies a consecutive slice of its I-PDU signal table. */
typedef struct
{
    Com_SignalGroupIdType id;           /**< Symbolic group handle. */
    uint16                first_signal; /**< First member; also supplies the Rx callback handle. */
    uint16                signal_count; /**< Number of members in the slice. */
} Com_SignalGroupConfigType;

/** Generated RTE receive/timeout callback; handle is ComUserCbkHandleId, called outside COM_STATE.
 */
typedef void (*Com_NotificationType)(CbkHandleIdType handle);

/** Generated PduR transmit binding; borrows the logical I-PDU snapshot only until return. */
typedef Std_ReturnType (*Com_TransmitType)(PduIdType id, const PduInfoType *info);

/** Synchronous lower-refusal observer; called once per non-E_OK transmit result, outside
 * COM_STATE, after lower return. Task/ISR safe, no retry or synchronous I/O. Values are copied;
 * callback code remains valid for the process lifetime, including in-flight reinitialization. */
typedef void (*Com_TxRejectionType)(PduIdType id, Std_ReturnType result);

#if (COM_EXTENDED == STD_ON)
/** Direction-specific application callouts borrow the snapshot until return. */
typedef boolean (*Com_TxCalloutType)(PduIdType id, PduInfoType *info);
/** Read-only receive descriptor borrowed during the filter. */
typedef boolean (*Com_RxCalloutType)(PduIdType id, const PduInfoType *info);

/** Selected wire formats for the COM protection adapter. */
typedef enum
{
    COM_P01, /**< DataID BOTH, four-bit counter modulo 15. */
    COM_P02, /**< Counter-indexed DataID list. */
    COM_P05  /**< Little-endian CRC16 and eight-bit counter. */
} Com_ProfileType;

/** Validated header positions within the logical I-PDU. */
typedef struct
{
    Com_ProfileType profile;     /**< Wire format. */
    uint8           crc_byte;    /**< Byte offset of first CRC byte. */
    uint16          counter_bit; /**< Counter offset, aligned to its width. */
    uint8           delta;       /**< Maximum accepted forward distance. */
    uint16          data_id;     /**< P01 or P05 identifier. */
    const uint8    *ids;         /**< P02 list of sixteen identifiers. */
} Com_ProtectionType;

/** Last result of checking a received protected I-PDU. */
typedef enum
{
    COM_E2E_ERROR,         /**< Absent frame, length, header or CRC error. */
    COM_E2E_OK,            /**< Accepted sequence. */
    COM_E2E_REPEATED,      /**< Same counter. */
    COM_E2E_WRONG_SEQUENCE /**< Forward distance exceeds the window. */
} Com_CheckType;

/** Shared Tx supervision for the configured signal or group (ticks in Tx main calls). */
typedef struct
{
    uint32               first;             /**< First Tx window after start. Zero selects timeout. */
    uint32               timeout;           /**< Subsequent transmissions. */
    CbkHandleIdType      handle;            /**< ComUserCbkHandleId of the monitored sender. */
    Com_NotificationType notify;            /**< Optional ComUser_CbkTxTOut. */
    Std_ReturnType (*cancel)(PduIdType id); /**< Optional PduR_ComCancelTransmit. */
} Com_TxDeadlineType;

/** Optional policy per PDU, indexed in the same order as pdus. */
typedef struct
{
    uint32                    period;     /**< Cyclic interval in main calls, zero disables. */
    uint32                    delay;      /**< Minimum spacing in main calls. */
    uint32                    repetition; /**< Spacing of repeated requests. */
    boolean                   direct;     /**< Direct component enabled for DIRECT and MIXED. */
    uint8                     count;      /**< Additional confirmations required. */
    Com_TxCalloutType         tx;         /**< Optional transmit veto. */
    Com_RxCalloutType         rx;         /**< Optional receive filter. */
    const Com_ProtectionType *protection; /**< Optional E2E wire format. */
    const Com_TxDeadlineType *deadline;   /**< NULL when Tx deadline monitoring is disabled. */
} Com_PolicyType;

/** Transfer property and acknowledgement for a signal or group leader. */
typedef struct
{
    boolean              triggered; /**< A successful write schedules a direct request. */
    Com_NotificationType ack;       /**< Optional successful transmission notification. */
} Com_TransferType;
#endif

/** Implementation configuration (SWS_Com_00825); counts and callback bindings are derived from the
 * validated COM/PduR plan, not independent ECUC parameters. */
typedef struct
{
    const Com_PduConfigType    *pdus;                 /**< Immutable PDU table; must be non-NULL. */
    uint16                      pdu_count;            /**< Number of PDU rows within generated capacity. */
    const Com_SignalConfigType *signals;              /**< Immutable signal table; must be non-NULL. */
    uint16                      signal_count;         /**< Number of signal rows within generated capacity. */
    Com_IpduGroupIdType         receive_group;        /**< The configured ComIPduGroup handle; contains Rx PDUs only. */
    Com_NotificationType        receive_notification; /**< Required when any Rx PDU exists; called outside COM_STATE. */
    Com_NotificationType        timeout_notification; /**< Required when any Rx PDU exists; called outside COM_STATE. */
    Com_TransmitType            transmit;             /**< Required when any Tx PDU exists; called outside COM_STATE. */
    Com_TxRejectionType         tx_rejection;         /**< Required for Tx; snapshots with transmit. */
    const Com_SignalGroupConfigType *groups;          /**< Optional group table. */
    uint16                           group_count;     /**< Number of group rows within generated capacity. */
#if (COM_EXTENDED == STD_ON)
    const Com_PolicyType   *policies;  /**< Optional table of pdu_count policies. */
    const Com_TransferType *transfers; /**< Optional table of signal_count bindings. */
#endif
} Com_ConfigType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define COM_START_SEC_CODE
#include "Com_MemMap.h"

/** Reset COM state and install the selected integer configuration (SWS_Com_00432).
 * @param[in] config Immutable configuration within generated capacity and one Rx group; invalid or
 * NULL leaves COM_UNINIT.
 * @par Return
 * None.
 * Preconditions: None; reinitialization replaces the previous configuration and restarts reception
 * state. Context: startup task; not inside an exclusive area. Reentrancy: not reentrant. Ownership:
 * The configuration and its tables remain valid until DeInit or the next Init; callback code
 * remains valid for the process lifetime; signal data is copied into COM storage.
 */
COM_SEC_CODE void Com_Init(const Com_ConfigType *config);

/** Reset signal and monitoring state and release the configuration (SWS_Com_00130).
 * @par Return
 * None.
 * Preconditions: None; repeated deinitialization is harmless.
 * Context: shutdown task; not inside an exclusive area.
 * Reentrancy: not reentrant.
 * Ownership: The configuration pointer is released; a notification already in flight completes
 * outside COM_STATE.
 */
COM_SEC_CODE void Com_DeInit(void);

/** Read whether COM has a valid configuration (SWS_Com_00194).
 * @return COM_INIT when configured, COM_UNINIT otherwise.
 * Preconditions: None.
 * Context: task, interrupt or upper-layer callback; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: None.
 */
COM_SEC_CODE Com_StatusType Com_GetStatus(void);

/** Copy one integer Tx signal into COM storage (SWS_Com_00197).
 * @param[in] SignalId A configured Tx signal handle.
 * @param[in] SignalDataPtr Non-NULL caller-owned storage of the configured native integer type.
 * @return E_OK on update; COM_SERVICE_NOT_AVAILABLE when uninitialized; E_NOT_OK for an unknown/Rx
 * signal, NULL data or a value outside the configured network width. Rejection preserves the
 * previous signal. Preconditions: Initialized; otherwise COM_SERVICE_NOT_AVAILABLE.
 * Transmission occurs separately in the Tx main function. Context: task or upper-layer callback;
 * not inside an exclusive area. Reentrancy: reentrant. Ownership: Signal data is copied before
 * return; the pointer is never retained.
 */
COM_SEC_CODE uint8 Com_SendSignal(Com_SignalIdType SignalId, const void *SignalDataPtr);

/** Copy the current integer Rx signal to the caller (SWS_Com_00198).
 * @param[in] SignalId A configured Rx signal handle.
 * @param[out] SignalDataPtr Non-NULL caller-owned output of the configured integer type; receives
 * current/initial data even when the Rx group is stopped.
 * @return E_OK for a started Rx group; COM_SERVICE_NOT_AVAILABLE when stopped or uninitialized;
 * E_NOT_OK for invalid arguments. Preconditions: A valid configuration is required to write output;
 * otherwise output is preserved. Context: task or upper-layer callback; not inside an exclusive
 * area. Reentrancy: reentrant. Ownership: The output is written before return when the configured
 * Rx signal exists, including stopped-group status; it is not retained.
 */
COM_SEC_CODE uint8 Com_ReceiveSignal(Com_SignalIdType SignalId, void *SignalDataPtr);

/** Commit a Tx group's shadow values to its I-PDU (SWS_Com_00200).
 * @param[in] SignalGroupId Configured Tx signal group handle.
 * @return E_OK on commit; COM_SERVICE_NOT_AVAILABLE when uninitialized;
 * E_NOT_OK for an invalid handle or direction.
 * Preconditions: The caller has staged all members through Com_SendSignal.
 * Context: Task or upper-layer callback outside exclusive areas.
 * Reentrancy: For different groups. Ownership: COM owns the shadow and I-PDU.
 */
COM_SEC_CODE uint8 Com_SendSignalGroup(Com_SignalGroupIdType SignalGroupId);

/** Refresh an Rx group's shadow values from its I-PDU (SWS_Com_00201).
 * @param[in] SignalGroupId Configured Rx signal group handle.
 * @return E_OK on refresh; COM_SERVICE_NOT_AVAILABLE when stopped or uninitialized;
 * E_NOT_OK for an invalid handle or direction. Stopped Rx still refreshes the shadow.
 * Preconditions: None. Context: Task or upper-layer callback outside exclusive areas.
 * Reentrancy: For different groups. Ownership: COM owns the shadow and I-PDU.
 */
COM_SEC_CODE uint8 Com_ReceiveSignalGroup(Com_SignalGroupIdType SignalGroupId);

/** No invalid values are configured, so no signal can be invalidated (SWS_Com_00203/00643).
 * @param[in] SignalId Any signal handle; none has a configured invalid value.
 * @return COM_SERVICE_NOT_AVAILABLE without changing signal data.
 * Preconditions: None.
 * Context: task or upper-layer callback; not inside an exclusive area.
 * Reentrancy: reentrant.
 * Ownership: None.
 */
COM_SEC_CODE uint8 Com_InvalidateSignal(Com_SignalIdType SignalId);

/** Start the single Rx I-PDU group (SWS_Com_91001). Starting an already started group has no
 * effect; first timeout is zero.
 * @param[in] IpduGroupId The configured Rx group ID; unknown groups are ignored.
 * @param[in] Initialize TRUE reloads initial signal values on the stopped-to-started transition;
 * FALSE preserves current values.
 * @par Return
 * None.
 * Preconditions: Initialized and the configured group; otherwise no action.
 * Context: task or upper-layer callback; not inside an exclusive area.
 * Reentrancy: reentrant for different I-PDU groups; not for the same group.
 * Ownership: None.
 */
COM_SEC_CODE void Com_IpduGroupStart(Com_IpduGroupIdType IpduGroupId, boolean Initialize);

/** Stop the single Rx I-PDU group (SWS_Com_91002). Retain the current signal values and reset
 * receive deadlines.
 * @param[in] IpduGroupId The configured Rx group ID; unknown groups are ignored.
 * @par Return
 * None.
 * Preconditions: Initialized and the configured group; otherwise no action.
 * Context: task or upper-layer callback; not inside an exclusive area.
 * Reentrancy: reentrant for different I-PDU groups; not for the same group.
 * Ownership: None.
 */
COM_SEC_CODE void Com_IpduGroupStop(Com_IpduGroupIdType IpduGroupId);

/** Enable reception deadline monitoring (SWS_Com_91004). No first timeout runs until a reception;
 * enabling an enabled monitor has no effect.
 * @param[in] IpduGroupId The configured Rx group ID; unknown groups are ignored.
 * @par Return
 * None.
 * Preconditions: Initialized and the configured group; otherwise no action.
 * Context: task or upper-layer callback; not inside an exclusive area.
 * Reentrancy: reentrant for different I-PDU groups; not for the same group.
 * Ownership: None.
 */
COM_SEC_CODE void Com_EnableReceptionDM(Com_IpduGroupIdType IpduGroupId);

/** Disable reception deadline monitoring (SWS_Com_91003). The group start/stop state and current
 * signal values are unchanged.
 * @param[in] IpduGroupId The configured Rx group ID; unknown groups are ignored.
 * @par Return
 * None.
 * Preconditions: Initialized and the configured group; otherwise no action.
 * Context: task or upper-layer callback; not inside an exclusive area.
 * Reentrancy: reentrant for different I-PDU groups; not for the same group.
 * Ownership: None.
 */
COM_SEC_CODE void Com_DisableReceptionDM(Com_IpduGroupIdType IpduGroupId);

/** Update reception timing and unpack a complete configured-length signal (SWS_Com_00123).
 * @param[in] RxPduId A configured Rx I-PDU handle.
 * @param[in] PduInfoPtr Borrowed descriptor and bytes. A short PDU resets deadline monitoring and
 * updates only signals whose complete bit sets are present.
 * @par Return
 * None.
 * Preconditions: Initialized and the Rx group started; invalid inputs and unknown PDUs are ignored.
 * Context: lower-layer callback, including interrupt context; not inside an exclusive area.
 * Reentrancy: reentrant for different PDU IDs; not reentrant for the same PDU ID.
 * Ownership: Data is copied before return and not retained; reception notifications run outside
 * COM_STATE in recorded order.
 */
COM_SEC_CODE void Com_RxIndication(PduIdType RxPduId, const PduInfoType *PduInfoPtr);

/** Send current data, postponing when the minimum delay is running (SWS_Com_00348/00840).
 * @param[in] PduId A configured Tx I-PDU handle; selected Tx PDUs have no group and are started by
 * Init.
 * @return E_OK for an initialized Tx PDU; E_NOT_OK otherwise. The lower refusal is not reported
 * here. Retry is selected by ECUC_Com_00780. Preconditions: Initialized; otherwise E_NOT_OK. Context: task,
 * interrupt or upper-layer callback; not inside an exclusive area. Reentrancy: not reentrant.
 * Ownership: The configured-length snapshot is borrowed by the lower transmit callback only until
 * it returns, outside COM_STATE. Each non-E_OK lower result is synchronously observed after lower
 * return.
 */
COM_SEC_CODE Std_ReturnType Com_TriggerIPDUSend(PduIdType PduId);

/** Select the configured mode for TRUE or the absent FALSE mode NONE (SWS_Com_00784).
 * @param[in] PduId A configured Tx I-PDU handle.
 * @param[in] Mode TRUE enables the configured mode; FALSE disables it,
 * but explicit triggering still sends.
 * @par Return
 * None.
 * Preconditions: Initialized and a Tx PDU; otherwise no action.
 * Context: task or upper-layer callback; not inside an exclusive area.
 * Reentrancy: reentrant for different PDU IDs; not reentrant for the same PDU ID.
 * Ownership: None.
 */
COM_SEC_CODE void Com_SwitchIpduTxMode(PduIdType PduId, boolean Mode);

/** Copy the current configured-length Tx PDU into a lower buffer (SWS_Com_00001).
 * @param[in] TxPduId A configured Tx I-PDU handle.
 * @param[in,out] PduInfoPtr Non-NULL caller-owned descriptor and destination; input capacity must
 * be at least the configured I-PDU length. Success writes the payload and sets SduLength to that
 * length.
 * @return E_OK after copying; E_NOT_OK preserves the descriptor and payload.
 * Preconditions: Initialized, a configured Tx PDU and adequate non-NULL output; otherwise E_NOT_OK.
 * Context: lower-layer callback, including interrupt context; not inside an exclusive area.
 * Reentrancy: reentrant for different PDU IDs; not reentrant for the same PDU ID.
 * Ownership: No pointer is retained; all successful output writes occur before return.
 */
COM_SEC_CODE Std_ReturnType Com_TriggerTransmit(PduIdType TxPduId, PduInfoType *PduInfoPtr);

/** Process confirmations and publish configured Tx acknowledgements (SWS_Com_00124).
 * @param[in] TxPduId Configured Tx I-PDU handle.
 * @param[in] result E_OK or E_NOT_OK; neither suppresses the next periodic request.
 * @par Return
 * None.
 * Preconditions: None.
 * Context: lower-layer callback, including interrupt context; not inside an exclusive area.
 * Reentrancy: reentrant for different PDU IDs; not reentrant for the same PDU ID.
 * Ownership: None.
 */
COM_SEC_CODE void Com_TxConfirmation(PduIdType TxPduId, Std_ReturnType result);

#define COM_STOP_SEC_CODE
#include "Com_MemMap.h"

#endif
