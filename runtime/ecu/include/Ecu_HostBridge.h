/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Ecu_HostBridge.h
 *  @module    Ecu  (ECU / Host Target)
 *  @brief     HostBatchV2 execution and receipt on the sole native producer.
 *  @details   The codec (Ecu_HostBatch.h) stages a batch; this bridge admits
 *             it, drives the target owner tick by tick and publishes outputs
 *             and the final receipt.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ECU_HOST_BRIDGE_H
#define ECU_HOST_BRIDGE_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Ecu_HostBatch.h"
#include "Ecu_Target.h"

/* ============================================================================
 *  [02] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define ECU_BATCH_WATCHDOG_MS 5000u /**< Maximum native progress wait, host milliseconds. */

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Native output operation: nonzero means the actual write/flush succeeded.
 * A NULL output is the final completed/error batch receipt.
 * @param[in] output Immutable copied frame, or NULL for final receipt.
 * @param[in] batch Native staging/sequence and actual completed epoch.
 * @param[in] status Receipt status: E_OK for COMMIT_OK, E_OS_VALUE for COMMIT_ERROR.
 * @param[in,out] context Caller-owned sink context, retained only during execution.
 * @return Nonzero for successful physical host output, zero for failure.
 */
typedef int (*Ecu_HostSinkType)(
    const Ecu_OutputRecordType *output,
    const Ecu_HostBatchType    *batch,
    StatusType                  status,
    void                       *context);

/** Optional native sink for same-slot LIN bus frame observations.
 * @param[in] frame Immutable copied LIN frame observation record.
 * @param[in] batch Native staging/sequence context.
 * @param[in,out] context Caller-owned sink context.
 * @return Nonzero for successful physical host output, zero for failure.
 */
typedef int (*Ecu_HostLinSinkType)(
    const Ecu_LinFrameRecordType *frame,
    const Ecu_HostBatchType      *batch,
    void                         *context);

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

/** Execute one previously decoded complete batch on its sole native producer.
 * @param[in,out] batch Valid initialized staging in executing state.
 * @param[in] sink Actual output/receipt writer; called outside automotive tasks.
 * @param[in,out] context Caller-owned callback context.
 * @return E_OK once the batch has executed and its receipt went to the sink,
 * whatever the receipt status. Any other status is an admission refusal: no
 * automotive state changed, the staged inputs are discarded and the sink was
 * not called. E_OS_ILLEGAL_ADDRESS and E_OS_STATE for a nonexecuting batch
 * leave the staging untouched. Output and watchdog faults close the process
 * through the target fault control instead of returning, and never roll back.
 * Preconditions: Initialized executing staging and actual output sink; invalid admission refuses.
 * Context: Sole bound native control thread, outside exclusive areas.
 * Reentrancy: Not reentrant on the same target or staging object.
 * Ownership: Borrows staging, sink and context through synchronous execution only; no pointer
 * retained.
 */
StatusType Ecu_HostBatchExecute(Ecu_HostBatchType *batch, Ecu_HostSinkType sink, void *context);

/** Register or clear an optional native sink for LIN frame observations drained during batches.
 * @param[in] sink Callback invoked for each observed LIN frame, or NULL to clear.
 * @par Return
 * None.
 * Preconditions: Called on the sole native producer thread outside execution.
 * Context: Native control thread, outside exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: Function pointer is retained until cleared or overwritten.
 */
void Ecu_HostBridgeSetLinSink(Ecu_HostLinSinkType sink);

#endif
