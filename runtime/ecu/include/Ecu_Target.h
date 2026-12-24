/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_Target.h
 *  @module    Ecu  (ECU / Host Target)
 *  @brief     Controlled single-owner ECU target boundary (Windows and Linux
 *             hosts).
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ECU_TARGET_H
#define ECU_TARGET_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "ComStack_Types.h"
#include "Ecu_Status.h"
#include "Ecu_HostBatch.h"
#include "Std_Types.h"
#include "Os_Target.h"
#include <stddef.h>
#include <stdint.h>

/* ============================================================================
 *  [02] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define ECU_TARGET_UNPREPARED      0u   /**< Process-local target not prepared. */
#define ECU_TARGET_INITIALIZING    1u   /**< Preparation/startup in progress. */
#define ECU_TARGET_READY           2u   /**< Bootstrap and OS release complete. */
#define ECU_TARGET_FAILED          3u   /**< Terminal fault state. */
#define ECU_TARGET_CLOSED          4u   /**< Orderly terminal shutdown. */
#define ECU_TARGET_OUTPUT_CAPACITY 256u /**< Slots per copied output/failure queue. */

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** One immutable copied output; acknowledgment includes both identity fields. */
typedef struct
{
    uint64_t  ticket;             /**< Monotonic nonzero output or batch identity. */
    uint64_t  epoch;              /**< Owner logical time in milliseconds. */
    uint32_t  can_id;             /**< Encoded CAN identifier. */
    PduIdType pdu;                /**< Software PDU handle required for acknowledgment. */
    uint8_t   dlc;                /**< Valid payload bytes, 0..64. */
    uint8_t   data[64];           /**< Copied payload; unused bytes zero. */
    uint32    data_phase_bitrate; /**< Selected FD data phase rate in bit/s; zero for Classical. */
    boolean   brs;                /**< Bitrate switch selected for this FD frame. */
    uint8_t   channel;            /**< Driver channel that owns the frame and its confirmation. */
} Ecu_OutputRecordType;

/** Immutable owner-published transport failure; ordinary timeouts recover. */
typedef struct
{
    uint64_t       epoch;  /**< Owner logical time in milliseconds. */
    Ecu_StatusType status; /**< Actual transport failure at this epoch. */
} Ecu_ProtocolRecordType;

/** Completion published at the real owner waiting/empty boundary. */
typedef struct
{
    uint64_t       ticket;       /**< Monotonic nonzero output or batch identity. */
    uint64_t       epoch;        /**< Owner logical time in milliseconds. */
    uint16_t       input_count;  /**< Number of frames admitted, 0..256. */
    Ecu_StatusType input_status; /**< First input refusal, or ECU_OK. */
} Ecu_BatchCompletionType;

/** Observable network state at a completed batch boundary. */
typedef struct
{
    uint8_t network;    /**< ComM channel identifier. */
    uint8_t controller; /**< Driver controller identifier. */
    uint8_t comm_state; /**< ComM state and substate. */
    uint8_t comm_mode;  /**< Last actual bus mode seen by ComM. */
    uint8_t cansm;      /**< Latest CanSM state published to BswM. */
    uint8_t cannm;      /**< Nm_StateType, or NM_STATE_UNINIT if unconfigured. */
    uint8_t bor_count;  /**< Consecutive bus-off incidents. */
} Ecu_HostNetworkStateType;

/** Immutable same-slot LIN bus frame observation record published from the ECU owner. */
typedef struct
{
    uint64_t epoch;           /**< Owner logical time in milliseconds. */
    uint8_t  lin_channel;     /**< Configured numeric Lin MCAL channel ID. */
    uint8_t  comm_channel;    /**< Associated ComM/LinIf network handle. */
    uint8_t  frame_id;        /**< 6-bit LIN frame identifier (0..63). */
    uint8_t  pid;             /**< Protected identifier (with parity bits). */
    uint8_t  cs_model;        /**< Checksum model (0 = enhanced, 1 = classic). */
    uint8_t  drc;             /**< Direction (0 = TX, 1 = RX, 2 = IGNORE). */
    uint8_t  dl;              /**< Payload length in bytes (1..8). */
    uint8_t  data[8];         /**< Wire payload bytes when has_wire_bytes is TRUE. */
    uint8_t  checksum;        /**< Wire checksum byte (0xFF on no-response). */
    uint8_t  status;          /**< Exact same-slot Lin_StatusType value. */
    uint8_t  has_wire_bytes;  /**< Nonzero when response bytes were observed on the bus. */
    uint8_t  payload_valid;   /**< Nonzero only when checksum-valid payload bytes were observed. */
    uint8_t  is_sleep_frame;  /**< Nonzero for a 0x3C master sleep frame from Lin_GoToSleep. */
    uint8_t  has_slot;        /**< Nonzero when correlated to an active LinIf schedule slot. */
    uint8_t  schedule_handle; /**< Schedule table handle executing this slot (0 = NULL). */
    uint16_t entry_index;     /**< Zero-based slot index within schedule_handle. */
} Ecu_LinFrameRecordType;

/** Observable LIN channel, scheduler, and LinSM state at a completed batch boundary. */
typedef struct
{
    uint8_t  comm_channel;       /**< ComM/LinIf/LinSM network handle. */
    uint8_t  lin_channel;        /**< Numeric Lin MCAL channel ID. */
    uint8_t  lin_status;         /**< Current Lin_StatusType driver status. */
    uint8_t  linif_operational;  /**< Nonzero when LinIf channel is OPERATIONAL. */
    uint8_t  linsm_mode;         /**< Current LinSM mode (1 = FULL_COM, 2 = NO_COM, 0 = none). */
    uint8_t  active_schedule;    /**< Confirmed active schedule table handle. */
    uint8_t  requested_schedule; /**< Pending requested schedule handle when schedule_pending. */
    uint8_t  schedule_pending;   /**< Nonzero while a schedule switch awaits confirmation. */
    uint8_t  has_last_slot;      /**< Nonzero after at least one schedule slot has executed. */
    uint8_t  last_schedule;      /**< Schedule handle of the most recently executed slot. */
    uint16_t last_entry;         /**< Zero-based entry index of the most recent slot. */
    uint16_t next_entry;         /**< Next entry index in active_schedule. */
    uint16_t remaining_ticks;    /**< Ticks remaining before the next slot boundary. */
    uint8_t  wakeup_support;     /**< Configured LinChannelWakeupSupport flag. */
    uint8_t  wakeup_pending;     /**< Nonzero while a slave wakeup pulse is latched. */
    uint8_t  wakeup_pending_sm;  /**< Nonzero while LinSM awaits wakeup confirmation. */
    uint8_t  sleep_pending_sm;   /**< Nonzero while LinSM awaits sleep confirmation. */
    uint8_t  comm_mode;          /**< Last actual bus mode seen by ComM. */
    uint32_t dropped_frames;     /**< Count of LIN frame events dropped due to queue saturation. */
} Ecu_HostLinStateType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

/** Copy and retire the next transport failure on the sole native consumer.
 * @param[out] record Caller-owned storage, unchanged on empty/context refusal.
 * @return E_OK, E_OS_NOFUNC or standard context/pointer errors.
 * Queue overflow closes the target; records are never silently discarded.
 * Preconditions: Target READY; null storage or invalid native context refuses.
 * Context: Sole bound native control thread, outside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: Copies the record only on success; no caller pointer is retained.
 */
StatusType Ecu_TargetTakeProtocolFailure(Ecu_ProtocolRecordType *record);

/** Record a transport timeout at the current epoch from the owner context.
 * A call outside the owner or with a full queue closes the target.
 * @par Return
 * None.
 * Preconditions: Caller owns ECU state; invalid context or full queue closes the target.
 * Context: ECU initialization thread or generated owner task, outside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: Publishes an immutable copied failure; no pointer is retained.
 */
void Ecu_TargetReportTransportTimeout(void);

/** Validate every immutable frame before any automotive time/state change.
 * @param[in] frames Caller-owned array; NULL only for count zero.
 * @param[in] count Zero through 256.
 * @return E_OK or standard pointer/value/capacity refusal.
 * Preconditions: None; invalid pointers, shape or count refuse before automotive work.
 * Context: Any caller, outside exclusive areas.
 * Reentrancy: Reentrant; reads immutable generated configuration.
 * Ownership: Array is borrowed only until return; never retained.
 */
StatusType Ecu_TargetValidateFrames(const Ecu_BatchFrameType *frames, uint16_t count);

/** Native fault control for failed host output or its watchdog.
 * @param[in] reason Standard non-success shutdown reason.
 * Does not return; requests existing shutdown and bounds failed host cleanup.
 * @par Return
 * None.
 * Preconditions: Fault control after a native output/watchdog failure; E_OK maps to E_OS_STATE.
 * Context: Native control or its watchdog thread, outside exclusive areas.
 * Reentrancy: Concurrent native faults request the same process shutdown.
 * Ownership: No pointer is retained; requests shutdown and terminates without returning.
 */
void Ecu_TargetAbortNative(StatusType reason);

/** Prepare the generated process-local configuration once, before StartOS.
 * @return Standard configuration/state status; creates no OS threads.
 * Preconditions: Process-local target unprepared; repeated calls return E_OS_STATE.
 * Context: Native main before StartOS, outside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: Uses immutable generated configuration for process lifetime; no caller pointer.
 */
StatusType Ecu_TargetPrepare(void);

/** Read initialization/ready/failure publication from native control.
 * @return READY only when both initialization and OS release are complete.
 * Preconditions: None.
 * Context: Native control or automotive owner, including inside exclusive areas.
 * Reentrancy: Reentrant; reads atomic lifecycle publications.
 * Ownership: No pointer is retained or output written.
 */
uint8_t Ecu_TargetState(void);

/** Validate the current initialization thread or generated owner Task.
 * @return Nonzero only for the sole BSW/SWC owner.
 * Preconditions: None.
 * Context: Current native or automotive actor, including inside exclusive areas.
 * Reentrancy: Reentrant; checks current actor identity.
 * Ownership: No pointer is retained or output written.
 */
int Ecu_TargetIsOwner(void);

/** Enforce the single-owner proof at an internal BSW/SchM boundary.
 * @par Return
 * None.
 * Preconditions: Caller must be initialization thread or ECU owner; otherwise closes target.
 * Context: Internal BSW/SchM boundary, including inside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: No pointer is retained.
 */
void Ecu_TargetAssertOwner(void);

/** Check trusted startup (TRUE) or shutdown (FALSE) OS hook context.
 * @param[in] starting TRUE requires StartupHook; FALSE requires ShutdownHook.
 * @return E_OK for the matching hook context; E_NOT_OK without changing lifecycle state.
 * Preconditions: None; a nonmatching startup/shutdown hook refuses.
 * Context: Current actor, including inside exclusive areas.
 * Reentrancy: Reentrant; reads actor-local hook context.
 * Ownership: No pointer is retained or output written.
 */
Std_ReturnType Ecu_TargetCheckLifecycleContext(boolean starting);

/** Read the owner's explicitly delivered logical epoch.
 * @return Logical milliseconds; caller must own the ECU state.
 * Preconditions: Caller owns ECU state; otherwise closes target.
 * Context: ECU owner or initialization thread, including inside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: No pointer is retained or output written.
 */
uint64_t Ecu_TargetNow(void);

/** Copy a frame from native control into the existing OS input mailbox.
 * @param[in] at Last completed logical epoch or its successor, never below an
 * already accepted frame epoch. Frames refuse while a tick is unconfirmed.
 * @param[in] id Encoded Classical CAN identifier.
 * @param[in] dlc Length, 1 through 8.
 * @param[in] data Caller-owned frame copied before acceptance.
 * @param[out] ticket Accepted mailbox ticket; unchanged on refusal.
 * @return Standard mailbox/input status; never discards older input.
 * Preconditions: Target READY and no unconfirmed tick; invalid epoch/shape/context refuses.
 * Context: Sole bound native control thread, outside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: Copies payload into mailbox before acceptance; writes ticket only on success.
 */
StatusType Ecu_TargetPostFrame(
    uint64_t      at,
    uint32_t      id,
    uint8_t       dlc,
    const uint8_t data[8],
    uint64_t     *ticket);

/** Copy one complete batch before notifying the automotive owner.
 * @param[in] at Last completed logical epoch or its successor.
 * @param[in] frames Caller-owned frames; NULL allowed only for count zero.
 * @param[in] count Zero through 256; whole validation precedes notification.
 * @param[out] ticket Accepted batch ticket, unchanged on refusal.
 * @return Standard value/state/capacity/context status. One batch in flight.
 * Preconditions: Target READY and no in-flight batch; epoch/count/shape/context must validate.
 * Context: Sole bound native control thread, outside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: Copies all frames before notification; writes ticket only on acceptance.
 */
StatusType Ecu_TargetPostBatch(
    uint64_t                  at,
    const Ecu_BatchFrameType *frames,
    uint16_t                  count,
    uint64_t                 *ticket);

/** Read a completed batch after the owner is waiting with no pending IO.
 * @param[in] ticket Accepted batch identity.
 * @param[out] result Complete immutable record; unchanged until completion.
 * @return E_OK, E_OS_NOFUNC, E_OS_ID or standard context/pointer errors.
 * Preconditions: Target READY; accepted ticket required; pending completion returns E_OS_NOFUNC.
 * Context: Sole bound native control thread, outside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: Copies result only on success and releases the batch slot; retains no pointer.
 */
StatusType Ecu_TargetBatchCompletion(uint64_t ticket, Ecu_BatchCompletionType *result);

/** Copy the next published output from the sole native control consumer.
 * @param[out] record Caller-owned output, unchanged when empty or rejected.
 * @return E_OK, E_OS_NOFUNC, E_OS_ACCESS, E_OS_STATE, E_OS_ILLEGAL_ADDRESS, or
 * E_OS_CALLEVEL when called from the automotive owner.
 * Preconditions: Target READY; nonnull record and valid native context required.
 * Context: Sole bound native control thread, outside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: Copies one immutable record on success; caller owns its copy after return.
 */
StatusType Ecu_TargetTakeOutput(Ecu_OutputRecordType *record);

/** Submit a successful native output confirmation, in output order.
 * @param[in] ticket Previously taken output ticket.
 * @param[in] pdu Matching software PDU handle.
 * @return Standard mailbox/status result; duplicates and mismatches refuse.
 * Preconditions: Physical output succeeded; matching taken ticket/PDU in output order required.
 * Context: Sole bound native control thread, outside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: Queues identity only; mailbox refusal leaves the taken output retryable.
 */
StatusType Ecu_TargetConfirmOutput(uint64_t ticket, PduIdType pdu);

/** Publish a copy on the owner; called by the target Can Driver variant.
 * @param[in] pdu Software PDU handle retained by Can_Write.
 * @param[in] id CAN identifier.
 * @param[in] dlc Payload length, 0 through 64.
 * @param[in] data Payload copied before publication.
 * @param[in] brs Whether the frame selects bitrate switching.
 * @param[in] controller Driver channel on which the output was admitted.
 * @param[in] data_phase_bitrate Effective FD data phase rate in bit/s, zero for Classical.
 * @return ECU_OK for enqueue only; confirmation remains a separate message.
 * Preconditions: Owner required (else ECU_ERR_IO); bad shape/full queue/invalid token closes
 * target. Context: ECU initialization thread or generated owner task, outside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: Copies payload and driver token before publication; no caller pointer retained.
 */
Ecu_StatusType Ecu_TargetEnqueueTransmit(
    uint8          controller,
    PduIdType      pdu,
    uint32_t       id,
    uint8_t        dlc,
    const uint8_t *data,
    boolean        brs,
    uint32         data_phase_bitrate);

/** Generated sole extended Task entry.
 * @par Return
 * None.
 * Preconditions: Generated OS configuration activated this sole extended task.
 * Context: Generated ECU owner task, outside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: Consumes copied mailbox input and publishes output records; no caller storage.
 */
void Ecu_TargetTask(void);

/** Read one configured CAN network's state for HostBatchV3.
 * @param[in] ordinal Zero-based position in the generated CAN network list.
 * @param[out] state Caller storage, written only on success.
 * @return E_OK, E_OS_NOFUNC at the end of the list, or E_OS_STATE on a failed read.
 * Preconditions: Completed batch on an initialized target; state is non-NULL.
 * Context: Native producer outside exclusive areas.
 * Reentrancy: Sole native producer after the owner has reached quiescence.
 * Ownership: Borrows state until return.
 */
StatusType Ecu_TargetNetworkState(uint16_t ordinal, Ecu_HostNetworkStateType *state);

/** Copy and retire the next published LIN bus frame observation on the sole native consumer.
 * @param[out] record Caller-owned storage, unchanged on empty or refusal.
 * @return E_OK, E_OS_NOFUNC when empty, or standard context/pointer errors.
 * Preconditions: Target READY; non-NULL record and valid native context required.
 * Context: Sole bound native control thread, outside exclusive areas.
 * Reentrancy: Not reentrant on the same process-local target.
 * Ownership: Copies one immutable record on success; no caller pointer is retained.
 */
StatusType Ecu_TargetTakeLinFrame(Ecu_LinFrameRecordType *record);

/** Read one configured LIN channel's live state for HostBatchV3.
 * @param[in] ordinal Zero-based position in LinIf_Config.channels[].
 * @param[out] state Caller storage, written only on success.
 * @return E_OK, E_OS_NOFUNC at the end of the list, or E_OS_STATE on a failed read.
 * Preconditions: Completed batch on an initialized target; state is non-NULL.
 * Context: Native producer outside exclusive areas.
 * Reentrancy: Sole native producer after the owner has reached quiescence.
 * Ownership: Borrows state until return.
 */
StatusType Ecu_TargetLinState(uint16_t ordinal, Ecu_HostLinStateType *state);

#endif
