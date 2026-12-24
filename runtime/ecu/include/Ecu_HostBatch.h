/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_HostBatch.h
 *  @module    Ecu  (ECU / Host Target)
 *  @brief     HostBatchV2 and HostBatchV3 staging; no automotive state access.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ECU_HOST_BATCH_H
#define ECU_HOST_BATCH_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Os_Types.h"
#include "Ecu_Status.h"
#include <stddef.h>
#include <stdint.h>
#include <string.h>

/* ============================================================================
 *  [02] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define ECU_BATCH_PROTOCOL      "HostBatchV2"  /**< Exact protocol handshake token. */
#define ECU_BATCH_PROTOCOL_NM   "HostBatchV3"  /**< Version providing NM controls and state. */
#define ECU_BATCH_VERSION_2     2u             /**< Legacy frame and controller commands. */
#define ECU_BATCH_VERSION_3     3u             /**< Adds channel and sustained bus-off controls. */
#define ECU_BATCH_CAPACITY      256u           /**< Maximum staged input frames. */
#define ECU_BATCH_MAX_SPAN      UINT64_C(1000) /**< Maximum batch time advance, ms. */
#define ECU_BATCH_LINE_CAPACITY 160u           /**< Maximum command length in bytes. */

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Operation staged for the ECU owner. */
typedef enum
{
    ECU_BATCH_FRAME = 0,     /**< Receive a CAN frame. */
    ECU_BATCH_STOPPED,       /**< Stop the selected driver controller. */
    ECU_BATCH_OFFLINE,       /**< Disable the selected CanIf PDU channel. */
    ECU_BATCH_BUS_OFF,       /**< Simulate a physical bus-off on the selected controller. */
    ECU_BATCH_STARTED,       /**< Explicitly restart the selected driver controller. */
    ECU_BATCH_COMM_FULL,     /**< Request Full Communication on the ComM channel. */
    ECU_BATCH_COMM_NO,       /**< Release the host request on the ComM channel. */
    ECU_BATCH_BUS_OFF_HOLD,  /**< Reinject bus-off after each controller restart. */
    ECU_BATCH_BUS_OFF_CLEAR, /**< Permit the selected controller to recover. */
    ECU_BATCH_LIN_RESP,      /**< Stage a virtual LIN slave response on a LIN channel. */
    ECU_BATCH_LIN_CLEAR,     /**< Clear a staged virtual LIN slave response. */
    ECU_BATCH_LIN_WAKEUP,    /**< Inject a virtual LIN bus wakeup pulse on a sleeping channel. */
    ECU_BATCH_LIN_SCHED,     /**< Request a LIN schedule table switch via LinSM/LinIf. */
    ECU_BATCH_LIN_MODE_FULL, /**< Request LinSM FULL_COMMUNICATION on a LIN network. */
    ECU_BATCH_LIN_MODE_NO    /**< Request LinSM NO_COMMUNICATION (sleep) on a LIN network. */
} Ecu_BatchInputType;

/** One copied CAN/LIN input or channel action staged before automotive admission. */
typedef struct
{
    uint32_t           id;       /**< Encoded CAN identifier, LIN 6-bit frame ID, or schedule handle. */
    uint8_t            dlc;      /**< Payload length in bytes, 0..64 (1..8 for LIN_RESP). */
    uint8_t            data[64]; /**< Copied payload; bytes beyond dlc are ignored. */
    uint8_t            channel;  /**< Driver channel identifier, or ComM handle for COMM/LIN_SCHED. */
    uint8_t            flags;    /**< Action flags (e.g. corrupt checksum for ECU_BATCH_LIN_RESP). */
    Ecu_BatchInputType kind;     /**< Operation to run in the batch input phase. */
} Ecu_BatchFrameType;

/** HostBatchV2/V3 command accepted by the bounded ASCII codec. */
typedef enum
{
    ECU_BATCH_NEGOTIATE, /**< Accept the exact protocol version. */
    ECU_BATCH_BEGIN,     /**< Open a batch at an explicit logical epoch. */
    ECU_BATCH_RX,        /**< Append one copied input frame. */
    ECU_BATCH_MODE,      /**< Append one controller mode change. */
    ECU_BATCH_COMMIT,    /**< Close staging and request whole-batch execution. */
    ECU_BATCH_COMM,      /**< Append one ComM channel request or release. */
    ECU_BATCH_LIN        /**< Append one LIN slave response, wakeup, or schedule command. */
} Ecu_BatchCommandType;

/** One native producer owns this staging state. Initialize before use.
 * Completed epoch changes only through Ecu_HostBatchComplete after execution;
 * Ecu_HostBatchExecute (Ecu_HostBridge.h) owns execution and the receipt.
 */
typedef struct
{
    uint64_t           completed_epoch;            /**< Last completed logical epoch, ms; initially zero. */
    uint64_t           epoch;                      /**< Requested current batch epoch, ms. */
    uint64_t           batch_id;                   /**< Completed batch count; initially zero. */
    uint64_t           sequence;                   /**< Last reserved input/output/receipt sequence. */
    uint64_t           first_input_sequence;       /**< First reserved input sequence; zero for no inputs. */
    uint16_t           count;                      /**< Staged frame count, 0..256. */
    uint8_t            negotiated;                 /**< Exact version number, or zero before negotiation. */
    uint8_t            open;                       /**< Nonzero between accepted BEGIN and COMMIT. */
    uint8_t            rejected;                   /**< Nonzero rejects the open batch until COMMIT. */
    uint8_t            executing;                  /**< Nonzero after valid COMMIT until completion/refusal. */
    uint8_t            input_sequences_reserved;   /**< Nonzero when bridge reserved all input sequences. */
    Ecu_StatusType     input_status;               /**< First actual input refusal, or ECU_OK. */
    Ecu_StatusType     transport_status;           /**< First observed transport failure, or ECU_OK. */
    uint64_t           transport_epoch;            /**< Logical epoch of first transport failure, ms. */
    uint16_t           transport_count;            /**< Observed transport failure count; overflow closes target. */
    Ecu_BatchFrameType frames[ECU_BATCH_CAPACITY]; /**< Native-owned copied frame storage. */
} Ecu_HostBatchType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

/** Initialize caller-owned native staging with epoch/id/sequence zero.
 * @param[out] batch Caller-owned staging; NULL is ignored.
 * @par Return
 * None.
 * Preconditions: None; NULL is ignored.
 * Context: Native producer, outside exclusive areas.
 * Reentrancy: Not concurrent with another operation on the same staging object.
 * Ownership: Writes the complete object during the call; retains no pointer.
 */
static inline void
Ecu_HostBatchInitialize(Ecu_HostBatchType *batch)
{
    if (batch != NULL)
    {
        (void)memset(batch, 0, sizeof(*batch));
    }
}

/** Decode one exact ASCII command without executing automotive work.
 * @param[in,out] batch Single native producer's initialized staging.
 * @param[in] line Complete caller-owned line, without CR/LF terminators.
 * @param[in] length Exact byte count; embedded NUL/control bytes refuse.
 * @param[out] command Decoded command, unchanged on refusal.
 * @return E_OK or E_OS_VALUE/LIMIT/STATE/ILLEGAL_ADDRESS. Any malformed
 * active batch stays rejected until COMMIT discards it; no prefix executes.
 * Preconditions: Initialized staging, not executing; null pointers or invalid input refuse.
 * Context: Sole native producer, outside exclusive areas.
 * Reentrancy: Not reentrant for the same staging object; independent objects may run concurrently.
 * Ownership: Borrows line until return; copies accepted frames; writes command only on success.
 */
StatusType Ecu_HostBatchParse(Ecu_HostBatchType *batch, const char *line, size_t length, Ecu_BatchCommandType *command);

/** Publish successful execution after a real complete/quiescent boundary.
 * @param[in,out] batch Executing single-producer staging.
 * @return E_OK or E_OS_STATE/ILLEGAL_ADDRESS; refuses a nonexecuting batch.
 * Preconditions: Caller proved real execution/quiescence; staging executing, else refuses.
 * Context: Sole native producer, outside exclusive areas.
 * Reentrancy: Not reentrant for the same staging object.
 * Ownership: Updates completion epoch/identity/sequence on success; retains no pointer.
 */
StatusType Ecu_HostBatchComplete(Ecu_HostBatchType *batch);

#endif
