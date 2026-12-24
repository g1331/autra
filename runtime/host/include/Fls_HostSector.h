/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Fls_HostSector.h
 *  @module    Fls  (Host / Simulation Adapter)
 *  @brief     Storage and fault injection for the virtual NOR flash driver.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef FLS_HOST_SECTOR_H
#define FLS_HOST_SECTOR_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Fls.h"

/* ============================================================================
 *  [02] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define FLS_HOST_ERASED 0xFFu /**< Erased NOR byte. */

/* ============================================================================
 *  [03] PUBLIC TYPES
 * ============================================================================ */

/** Storage for the virtual flash target. */
struct Fls_Storage
{
    uint8      *image;        /**< Exclusive mirror with at least total_size bytes. */
    const char *backing_file; /**< Optional path to an exclusively owned raw image. */
};

/** Result of one backend mutation. */
typedef enum
{
    FLS_HOST_COMMITTED,    /**< Entire step completed. */
    FLS_HOST_FAILED,       /**< The step attempted to program a zero bit back to one. */
    FLS_HOST_MEDIA_FAILED, /**< File I/O failed; reload before accepting new jobs. */
    FLS_HOST_POWER_LOSS    /**< Test cut triggered after the committed prefix. */
} Fls_HostResultType;

/* ============================================================================
 *  [04] PUBLIC API
 * ============================================================================ */

/** Load or initialize the exclusive RAM mirror.
 * @param[in] storage Target mirror and optional file.
 * @param[in] size Configured flash size.
 * @return E_OK on successful load or creation, E_NOT_OK on file failure.
 * Preconditions: The mirror has space for size bytes and the backing path is exclusively owned.
 * Context: Driver initialization outside exclusive areas, with sole ownership of the backend.
 * Reentrancy: Non-reentrant.
 * Ownership: The mirror may remain borrowed across a simulated power cycle.
 */
Std_ReturnType Fls_HostSectorOpen(const Fls_StorageType *storage, uint32 size);

/** Commit a range in the RAM mirror and optional file.
 * @param[in] storage Target mirror and optional file.
 * @param[in] offset Byte offset in the mirror and file.
 * @param[in] source Bytes to program, or NULL_PTR to erase.
 * @param[in] length Number of bytes in the scheduled step.
 * @return The mutation result, including simulated power loss.
 * Preconditions: The complete interval is inside the mirror and disjoint from the source.
 * Context: Driver main function outside exclusive areas, with sole ownership of the backend.
 * Reentrancy: Non-reentrant.
 * Ownership: The source is borrowed for this call.
 */
Fls_HostResultType Fls_HostSectorCommit(
    const Fls_StorageType *storage,
    uint32                 offset,
    const uint8           *source,
    uint32                 length);

/** Arm a one-shot cut after exactly the specified number of mutated bytes.
 * @param[in] remaining_bytes Number of bytes to commit before the cut (zero cuts before mutation).
 * @par Return
 * None.
 * Preconditions: Call outside exclusive areas.
 * Context: Host test control. The countdown is captured at the start of each mutation and is
 * cleared by Init. An injection during a mutation applies from the next mutation.
 * Reentrancy: Serialized by FLS_STATE.
 * Ownership: No caller storage is retained.
 */
void Fls_HostInjectPowerLossAfterBytes(uint32 remaining_bytes);

#endif
