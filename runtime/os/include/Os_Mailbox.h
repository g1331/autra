/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Os_Mailbox.h
 *  @module    Os  (OS / Runtime)
 *  @brief     Single-producer native input mailbox between the host bridge and
 *             an owner Task.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef AUTOSAR_OS_MAILBOX_H
#define AUTOSAR_OS_MAILBOX_H
#include "Os_Version.h"
#include "Os.h"
#define OS_INPUT_CAPACITY  256u /**< Maximum simultaneously queued input records. */
#define OS_INPUT_PAYLOAD   32u  /**< Maximum bytes in one input record. */
#define OS_INPUT_INTERRUPT 30u  /**< Native vector reserved for mailbox notification. */
/** Owned mailbox record copied between the native producer and configured automotive owner Task. */
typedef struct
{
    uint64 ticket;                 /**< Accepted monotonic input ticket. */
    uint8  length;                 /**< Payload bytes, 1 through OS_INPUT_PAYLOAD. */
    uint8  data[OS_INPUT_PAYLOAD]; /**< Owned payload storage; only length bytes contain the
                                      submitted input. */
} Os_InputRecordType;

#define OS_START_SEC_CODE
#include "Os_MemMap.h"
/** Copy one input record from the single native bridge producer.
 * @param[in] data Caller-owned bytes, copied before acceptance; never retained.
 * @param[in] length Number of bytes, 1 through OS_INPUT_PAYLOAD.
 * @param[out] ticket Accepted monotonic ticket; unchanged on rejection.
 * @return E_OK, E_OS_LIMIT (full/ticket exhausted), E_OS_ACCESS (other producer),
 * E_OS_CALLEVEL (Task/ISR), E_OS_STATE (not ready/closed/disabled),
 * E_OS_VALUE or E_OS_ILLEGAL_ADDRESS. No old record is discarded.
 * Preconditions: ready mailbox configuration and the bound native producer; documented refusals
 * preserve the queue. Context: single native producer, outside OS/BSW critical or exclusive areas.
 * Reentrancy: non-reentrant for the producer; atomic publication coordinates with the owner Task.
 * Ownership: copies data before acceptance and writes ticket on success; neither pointer is
 * retained.
 */
OS_MEMMAP StatusType Os_TargetPostInput(const uint8 *data, uint8 length, uint64 *ticket);

/** Consume the oldest complete input on the configured owner Task.
 * @param[out] record Output copy; unchanged when no record or on rejection.
 * @return E_OK, E_OS_NOFUNC (empty), E_OS_ACCESS (other Task),
 * E_OS_CALLEVEL, E_OS_STATE or E_OS_ILLEGAL_ADDRESS.
 * Preconditions: ready mailbox configuration and the configured owner Task; refusal preserves
 * output. Context: configured automotive owner Task, outside BSW exclusive areas. Reentrancy:
 * owner-only operation; producer/consumer publication is atomic. Ownership: caller owns output
 * storage, borrowed until return and written only on success.
 */
OS_MEMMAP StatusType Os_TargetTakeInput(Os_InputRecordType *record);

/** Inspect published input count on the configured owner Task.
 * @param[out] count Output count, unchanged on rejection.
 * @return E_OK, E_OS_ACCESS, E_OS_CALLEVEL, E_OS_STATE or E_OS_ILLEGAL_ADDRESS.
 * Preconditions: ready mailbox configuration and the configured owner Task; refusal preserves
 * output. Context: configured automotive owner Task, outside BSW exclusive areas. Reentrancy:
 * owner-only operation; producer/consumer publication is atomic. Ownership: caller owns output
 * storage, borrowed until return and written only on success.
 */
OS_MEMMAP StatusType Os_TargetInputCount(uint32 *count);
#define OS_STOP_SEC_CODE
#include "Os_MemMap.h"
/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Os_Mailbox.h -> Os_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Os_Mailbox.h -> Os_MemMap.h: incompatible AUTOSAR release"
#endif
#endif
