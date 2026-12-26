/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinIf.h
 *  @module    LinIf  (BSW / Communication)
 *  @brief     LIN Interface (LinIf) master schedule table and frame routing
 *             interface.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef LINIF_H
#define LINIF_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "LinIf_Version.h"
#include "ComStack_Types.h"
#include "Lin.h"
#include "LinTrcv.h"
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
#error "LinIf.h -> ComStack_Types.h: missing AUTOSAR release"
#elif defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) && defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION) && \
    ((COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                     \
     ((COMSTACKTYPE_AR_RELEASE_MINOR_VERSION != 10U) &&                                                   \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                          \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                          \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                         \
        (COMSTACKTYPE_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "LinIf.h -> ComStack_Types.h: incompatible AUTOSAR release"
#elif (!defined(COMSTACKTYPE_AR_RELEASE_MAJOR_VERSION) || !defined(COMSTACKTYPE_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(COMTYPE_AR_RELEASE_MAJOR_VERSION) &&     \
    defined(COMTYPE_AR_RELEASE_MINOR_VERSION) &&                                                              \
    ((COMTYPE_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                              \
     (COMTYPE_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "LinIf.h -> ComStack_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LIN_AR_RELEASE_MAJOR_VERSION) || !defined(LIN_AR_RELEASE_MINOR_VERSION)
#error "LinIf.h -> Lin.h: missing AUTOSAR release"
#elif (LIN_AR_RELEASE_MAJOR_VERSION != 4U) || (LIN_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinIf.h -> Lin.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(LINTRCV_AR_RELEASE_MAJOR_VERSION) || !defined(LINTRCV_AR_RELEASE_MINOR_VERSION)
#error "LinIf.h -> LinTrcv.h: missing AUTOSAR release"
#elif (LINTRCV_AR_RELEASE_MAJOR_VERSION != 4U) || (LINTRCV_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinIf.h -> LinTrcv.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "LinIf.h -> LinIf_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "LinIf.h -> LinIf_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define LINIF_MAX_CHANNELS           8u    /**< Maximum configured LIN interface channels. */
#define LINIF_INVALID_TX_BUFFER_SLOT 0xFFu /**< No staged payload for RX or internal frames. */
#define LINIF_MAX_TX_BUFFERS         32u   /**< Maximum staged TX frame buffers across channels. */
#define LINIF_NULL_SCHEDULE          0u    /**< Standard NULL_SCHEDULE table handle (SWS_LinIf_00197). */

/* Development errors (SWS_LinIf_00376) and runtime errors (SWS_LinIf_00729). */
#define LINIF_E_UNINIT                 0x00u /**< API called before LinIf_Init. */
#define LINIF_E_INIT_FAILED            0x10u /**< Invalid configuration passed to LinIf_Init. */
#define LINIF_E_NONEXISTENT_CHANNEL    0x20u /**< Unknown LIN network handle. */
#define LINIF_E_PARAMETER              0x30u /**< Invalid schedule table or PDU parameter. */
#define LINIF_E_PARAM_POINTER          0x40u /**< Null pointer argument passed to API. */
#define LINIF_E_SCHEDULE_REQUEST_ERROR 0x51u /**< Schedule requested while channel is asleep. */
#define LINIF_E_TRCV_INV_MODE          0x53u /**< Invalid transceiver mode parameter. */
#define LINIF_E_RESPONSE               0x60u /**< Runtime LIN frame response error. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** Schedule table handle (0 = NULL_SCHEDULE, 1..255 = configured tables, SWS_LinIf_00197). */
typedef uint8 LinIf_SchHandleType;

/** Supported LIN frame types handled by the master scheduler. */
typedef enum
{
    LINIF_FRAME_UNCONDITIONAL = 0u, /**< Standard unconditional frame. */
    LINIF_FRAME_MRF           = 1u, /**< Diagnostic master request frame (0x3C). */
    LINIF_FRAME_SRF           = 2u  /**< Diagnostic slave response frame (0x3D). */
} LinIf_FrameKindType;

/** PDU direction of a configured LIN frame. */
typedef enum
{
    LINIF_PDU_TX       = 0u, /**< Master transmits frame response. */
    LINIF_PDU_RX       = 1u, /**< Master receives slave response. */
    LINIF_PDU_INTERNAL = 2u  /**< Internal or slave-to-slave header only. */
} LinIf_PduDirectionType;

/** Schedule table run mode (ECUC_LinIf_00034). */
typedef enum
{
    LINIF_RUN_CONTINUOUS = 0u, /**< Loops continuously from entry 0 after the final entry. */
    LINIF_RUN_ONCE       = 1u  /**< Runs to completion, then resumes the last continuous table if any. */
} LinIf_RunModeType;

/** Schedule table resume position (ECUC_LinIf_00033). */
typedef enum
{
    LINIF_START_FROM_BEGINNING = 0u, /**< Restart at entry 0 whenever selected. */
    LINIF_CONTINUE_AT_IT_POINT = 1u  /**< Resume from the interrupted entry index. */
} LinIf_ResumePositionType;

/** Upper-layer RX indication callback (compatible with PduR_LinIfRxIndication). */
typedef void (*LinIf_RxIndicationType)(PduIdType RxPduId, const PduInfoType *PduInfoPtr);

/** Upper-layer TX confirmation callback (compatible with PduR_LinIfTxConfirmation). */
typedef void (*LinIf_TxConfirmationType)(PduIdType TxPduId, Std_ReturnType result);

/** Upper-layer trigger-transmit callback (compatible with PduR_LinIfTriggerTransmit). */
typedef Std_ReturnType (*LinIf_TriggerTransmitType)(PduIdType TxPduId, PduInfoType *PduInfoPtr);

/** Diagnostic 0x3D SRF reception hook for basic master diagnostic routing. */
typedef void (*LinIf_DiagRxHookType)(NetworkHandleType Channel, const PduInfoType *PduInfoPtr);

/** Diagnostic 0x3C MRF confirmation hook for basic master diagnostic routing. */
typedef void (*LinIf_DiagTxHookType)(NetworkHandleType Channel, Std_ReturnType result);

/** Upper-layer sleep/wakeup confirmation callback (compatible with LinSM_*Confirmation). */
typedef void (*LinIf_ModeConfirmationType)(NetworkHandleType Channel, boolean success);

/** Upper-layer schedule switch confirmation callback (LinSM_ScheduleRequestConfirmation). */
typedef void (*LinIf_ScheduleConfirmationType)(NetworkHandleType Channel, LinIf_SchHandleType ScheduleTable);

/** Immutable configuration for one LIN frame. */
typedef struct
{
    Lin_FramePidType       pid;                  /**< Protected identifier (with parity bits). */
    Lin_FrameCsModelType   cs_model;             /**< Checksum model (enhanced or classic). */
    Lin_FrameDlType        data_length;          /**< Payload length in bytes (1..8). */
    LinIf_FrameKindType    kind;                 /**< Unconditional, MRF (0x3C), or SRF (0x3D). */
    LinIf_PduDirectionType direction;            /**< TX, RX, or INTERNAL. */
    PduIdType              tx_pdu_id;            /**< LinIfTxPduId used by LinIf_Transmit. */
    PduIdType              upper_pdu_id;         /**< PduR handle passed to RX/TX/Trigger callbacks. */
    boolean                use_trigger_transmit; /**< TRUE to pull payload via trigger_transmit. */
    uint8                  tx_buffer_slot; /**< Global staging slot for TX, LINIF_INVALID_TX_BUFFER_SLOT otherwise. */
} LinIf_FrameConfigType;

/** One slot entry in a master schedule table. */
typedef struct
{
    uint16 frame_index; /**< Index into LinIf_ConfigType.frames[]. */
    uint16 delay_ticks; /**< Slot duration in LinIfMainFunctionPeriod ticks (>= 1). */
} LinIf_ScheduleEntryType;

/** One configured master schedule table (handle >= 1). */
typedef struct
{
    LinIf_SchHandleType      handle;       /**< Schedule table handle (1..255). */
    LinIf_RunModeType        run_mode;     /**< RUN_CONTINUOUS or RUN_ONCE. */
    LinIf_ResumePositionType resume_pos;   /**< START_FROM_BEGINNING or CONTINUE_AT_IT_POINT. */
    uint16                   entry_offset; /**< Starting index in LinIf_ConfigType.entries[]. */
    uint16                   entry_count;  /**< Number of schedule slots in this table. */
} LinIf_ScheduleTableType;

/** Immutable configuration for one LIN interface channel. */
typedef struct
{
    NetworkHandleType comm_channel;    /**< Associated ComM/LinSM network handle. */
    uint8             lin_channel;     /**< Underlying Lin MCAL channel ID. */
    boolean           has_trcv;        /**< TRUE when a LinTrcv channel is attached. */
    uint8             trcv_channel;    /**< Associated LinTrcv channel ID (when has_trcv). */
    uint16            frame_offset;    /**< Starting index in LinIf_ConfigType.frames[]. */
    uint16            frame_count;     /**< Number of frames owned by this channel. */
    uint16            schedule_offset; /**< Starting index in LinIf_ConfigType.schedules[]. */
    uint16            schedule_count;  /**< Number of schedule tables owned by this channel. */
} LinIf_ChannelConfigType;

/** Immutable configuration set passed to LinIf_Init (SWS_LinIf_00668). */
typedef struct
{
    const LinIf_ChannelConfigType *channels;             /**< Configured channels (1..8). */
    uint8                          channel_count;        /**< Number of channels. */
    const LinIf_FrameConfigType   *frames;               /**< Flat table of configured frames. */
    uint16                         frame_count;          /**< Total frame entries. */
    const LinIf_ScheduleTableType *schedules;            /**< Flat table of schedule tables. */
    uint16                         schedule_count;       /**< Total schedule tables. */
    const LinIf_ScheduleEntryType *entries;              /**< Flat table of schedule entries. */
    uint16                         entry_count;          /**< Total schedule entries. */
    LinIf_RxIndicationType         rx_indication;        /**< Optional PduR RX callback. */
    LinIf_TxConfirmationType       tx_confirmation;      /**< Optional PduR TX confirm callback. */
    LinIf_TriggerTransmitType      trigger_transmit;     /**< Optional PduR trigger callback. */
    LinIf_DiagRxHookType           diag_rx_indication;   /**< Optional 0x3D diagnostic RX hook. */
    LinIf_DiagTxHookType           diag_tx_confirmation; /**< Optional 0x3C diagnostic TX hook. */
    LinIf_ModeConfirmationType     wakeup_confirmation;  /**< Optional LinSM wakeup confirmation. */
    LinIf_ModeConfirmationType     sleep_confirmation;   /**< Optional LinSM sleep confirmation. */
    LinIf_ScheduleConfirmationType sched_confirmation;   /**< Optional LinSM schedule confirm. */
    boolean                        dev_error_detect;     /**< TRUE when DET reporting is enabled. */
} LinIf_ConfigType;

/** Exact schedule slot context captured while LinIf dispatches Lin_SendFrame. */
typedef struct
{
    boolean             valid;           /**< TRUE only while a scheduled slot is dispatching. */
    NetworkHandleType   comm_channel;    /**< Owning ComM/LinIf network handle. */
    LinIf_SchHandleType schedule_handle; /**< Schedule table handle executing this slot. */
    uint16              entry_index;     /**< Zero-based slot index within the schedule table. */
    uint16              frame_index;     /**< Flat frame index in LinIf_ConfigType.frames[]. */
} LinIf_SlotContextType;

/** Read-only snapshot of one LinIf master channel's runtime scheduling state. */
typedef struct
{
    boolean             operational;      /**< TRUE when channel state is OPERATIONAL. */
    LinIf_SchHandleType active_schedule;  /**< Currently active schedule table handle (0 = NULL). */
    LinIf_SchHandleType pending_schedule; /**< Queued schedule handle when schedule_pending. */
    boolean             schedule_pending; /**< TRUE while a schedule switch awaits slot boundary. */
    boolean             has_last_slot;    /**< TRUE after at least one slot has been executed. */
    LinIf_SchHandleType last_schedule;    /**< Schedule handle of the most recently executed slot. */
    uint16              last_entry;       /**< Zero-based entry index of the most recent slot. */
    uint16              next_entry;       /**< Next entry index to execute on active_schedule. */
    uint16              remaining_ticks;  /**< Remaining ticks before the next slot boundary. */
} LinIf_ChannelRuntimeStateType;

/* ============================================================================
 *  [05] PUBLIC API
 * ============================================================================ */

#define LINIF_START_SEC_CODE
#include "LinIf_MemMap.h"

/** Initialize the LIN Interface and set all configured channels to sleep (SWS_LinIf_00198).
 * @param[in] ConfigPtr Immutable configuration set borrowed for the active lifetime.
 * @par Return
 * None.
 * Preconditions: ConfigPtr is non-NULL with consistent channel, frame, and schedule indices.
 * Context: Startup, outside LinIf exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: The module borrows ConfigPtr and its nested arrays.
 */
LINIF_SEC_CODE void LinIf_Init(const LinIf_ConfigType *ConfigPtr);

/** Return the version information of the LinIf module (SWS_LinIf_00340).
 * @param[out] versioninfo Destination structure for module version fields.
 * @par Return
 * None.
 * Preconditions: Callable before or after initialization.
 * Context: Any context outside LinIf exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Caller owns versioninfo; no pointer is retained.
 */
LINIF_SEC_CODE void LinIf_GetVersionInfo(Std_VersionInfoType *versioninfo);

/** Advance all configured LIN master channels by one main-function tick.
 * @par Return
 * None.
 * Preconditions: Module initialized; no-op when uninitialized.
 * Context: Periodic BSW scheduler task, outside LinIf exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: None.
 */
LINIF_SEC_CODE void LinIf_MainFunction(void);

/** Advance one addressed LIN master channel by one main-function tick (SWS_LinIf_00384).
 * @param[in] Channel Configured ComM/LinIf network handle.
 * @par Return
 * None.
 * Preconditions: Module initialized; no-op when uninitialized or unknown channel.
 * Context: Periodic BSW scheduler task, outside LinIf exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: None.
 */
LINIF_SEC_CODE void LinIf_MainFunctionChannel(NetworkHandleType Channel);

/** Request a schedule table transition on an operational LIN channel (SWS_LinIf_00202).
 * @param[in] Channel Configured ComM/LinIf network handle.
 * @param[in] ScheduleTableIdx Target schedule handle (0 for NULL_SCHEDULE or configured table).
 * @return E_OK when accepted, or E_NOT_OK on uninit, unknown channel, sleep, or bad table ID.
 * Preconditions: Module initialized and channel is operational.
 * Context: LinSM or upper layer, outside LinIf exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: None.
 */
LINIF_SEC_CODE Std_ReturnType LinIf_ScheduleRequest(NetworkHandleType Channel, LinIf_SchHandleType ScheduleTableIdx);

/** Request transition of the addressed LIN channel into sleep state (SWS_LinIf_00204).
 * @param[in] Channel Configured ComM/LinIf network handle.
 * @return E_OK when accepted, or E_NOT_OK on uninit or unknown channel.
 * Preconditions: Module initialized.
 * Context: LinSM, outside LinIf exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: None.
 */
LINIF_SEC_CODE Std_ReturnType LinIf_GotoSleep(NetworkHandleType Channel);

/** Request wakeup of the addressed LIN channel into operational state (SWS_LinIf_00205).
 * @param[in] Channel Configured ComM/LinIf network handle.
 * @return E_OK when accepted, or E_NOT_OK on uninit or unknown channel.
 * Preconditions: Module initialized.
 * Context: LinSM, outside LinIf exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: None.
 */
LINIF_SEC_CODE Std_ReturnType LinIf_Wakeup(NetworkHandleType Channel);

/** Stage a transmit payload for a configured TX unconditional or diagnostic MRF (0x3C) PDU
 * (SWS_LinIf_00201).
 * @param[in] TxPduId Configured LinIfTxPduId.
 * @param[in] PduInfoPtr Borrowed descriptor containing payload pointer and length.
 * @return E_OK when staged, or E_NOT_OK on uninit, unknown PDU, NULL pointer, or invalid length.
 * Preconditions: Module initialized and PduInfoPtr valid.
 * Context: PduR or diagnostic caller, outside LinIf exclusive areas.
 * Reentrancy: Reentrant for different PDU IDs.
 * Ownership: Payload bytes are copied; no caller pointer is retained.
 */
LINIF_SEC_CODE Std_ReturnType LinIf_Transmit(PduIdType TxPduId, const PduInfoType *PduInfoPtr);

/** Forward a transceiver operating mode request to the channel's LinTrcv (SWS_LinIf_00544).
 * @param[in] Channel Configured ComM/LinIf network handle.
 * @param[in] TransceiverMode Target transceiver operating mode.
 * @return E_OK on success, or E_NOT_OK if uninitialized, unknown channel, or no transceiver.
 * Preconditions: Module initialized and channel has an attached transceiver.
 * Context: Mode manager or upper layer, outside LinIf exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: None.
 */
LINIF_SEC_CODE Std_ReturnType LinIf_SetTrcvMode(NetworkHandleType Channel, LinTrcv_TrcvModeType TransceiverMode);

/** Query the current transceiver operating mode of the addressed channel (SWS_LinIf_00545).
 * @param[in] Channel Configured ComM/LinIf network handle.
 * @param[out] TransceiverModePtr Caller-owned destination written on E_OK.
 * @return E_OK on success, or E_NOT_OK on error.
 * Preconditions: Module initialized and channel has an attached transceiver.
 * Context: Any context outside LinIf exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No pointer is retained.
 */
LINIF_SEC_CODE Std_ReturnType LinIf_GetTrcvMode(NetworkHandleType Channel, LinTrcv_TrcvModeType *TransceiverModePtr);

/** Query the transceiver wakeup reason of the addressed channel (SWS_LinIf_00547).
 * @param[in] Channel Configured ComM/LinIf network handle.
 * @param[out] TrcvWuReasonPtr Caller-owned destination written on E_OK.
 * @return E_OK on success, or E_NOT_OK on error.
 * Preconditions: Module initialized and channel has an attached transceiver.
 * Context: Any context outside LinIf exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No pointer is retained.
 */
LINIF_SEC_CODE Std_ReturnType
LinIf_GetTrcvWakeupReason(NetworkHandleType Channel, LinTrcv_TrcvWakeupReasonType *TrcvWuReasonPtr);

/** Configure the transceiver wakeup notification mode of the addressed channel (SWS_LinIf_00550).
 * @param[in] Channel Configured ComM/LinIf network handle.
 * @param[in] LinTrcvWakeupMode Target wakeup mode (ENABLE, DISABLE, or CLEAR).
 * @return E_OK on success, or E_NOT_OK on error.
 * Preconditions: Module initialized and channel has an attached transceiver.
 * Context: Mode manager or EcuM, outside LinIf exclusive areas.
 * Reentrancy: Reentrant for different channels.
 * Ownership: None.
 */
LINIF_SEC_CODE Std_ReturnType
LinIf_SetTrcvWakeupMode(NetworkHandleType Channel, LinTrcv_TrcvWakeupModeType LinTrcvWakeupMode);

/** Query the exact schedule slot currently dispatching on a Lin MCAL channel.
 * @param[in] LinChannel Configured numeric Lin MCAL channel identifier.
 * @param[out] ContextPtr Caller-owned destination written on E_OK.
 * @return E_OK on success (ContextPtr->valid may be FALSE outside slot dispatch), or E_NOT_OK.
 * Preconditions: Module initialized and ContextPtr is non-NULL.
 * Context: Observer invoked synchronously during Lin_SendFrame, outside LinIf exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Copies context into ContextPtr; no caller pointer is retained.
 */
LINIF_SEC_CODE Std_ReturnType LinIf_GetCurrentSlotContext(uint8 LinChannel, LinIf_SlotContextType *ContextPtr);

/** Read a snapshot of a configured LinIf channel's schedule runtime state.
 * @param[in] Channel Configured ComM/LinIf network handle.
 * @param[out] StatePtr Caller-owned destination written on E_OK.
 * @return E_OK on success, or E_NOT_OK on uninit, unknown channel, or NULL pointer.
 * Preconditions: Module initialized and StatePtr is non-NULL.
 * Context: Diagnostic or observer outside LinIf exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: Copies state into StatePtr; no caller pointer is retained.
 */
LINIF_SEC_CODE Std_ReturnType
LinIf_GetChannelRuntimeState(NetworkHandleType Channel, LinIf_ChannelRuntimeStateType *StatePtr);

#define LINIF_STOP_SEC_CODE
#include "LinIf_MemMap.h"

#endif
