/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      MemIf_Types.h
 *  @module    MemIf  (Common / Types)
 *  @brief     R24-11 memory abstraction status and job result types.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef MEMIF_TYPES_H
#define MEMIF_TYPES_H

/* ============================================================================
 *  [01] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

#define MEMIF_TYPES_AR_RELEASE_MAJOR_VERSION 4U    /**< R24-11 release major. */
#define MEMIF_TYPES_AR_RELEASE_MINOR_VERSION 10U   /**< R24-11 release minor. */
#define MEMIF_BROADCAST_ID                   0xFFu /**< Broadcast device index for MemIf_GetStatus. */

/* ============================================================================
 *  [02] PUBLIC TYPES
 * ============================================================================ */

/** Select normal or fast processing budgets. */
typedef enum
{
    MEMIF_MODE_SLOW, /**< Normal processing budget. */
    MEMIF_MODE_FAST  /**< Fast processing budget. */
} MemIf_ModeType;

/** State of the selected memory device. */
typedef enum
{
    MEMIF_UNINIT,       /**< Device initialization has not completed. */
    MEMIF_IDLE,         /**< Device can accept a new job. */
    MEMIF_BUSY,         /**< An upper-layer job is in flight. */
    MEMIF_BUSY_INTERNAL /**< Internal housekeeping is in flight. */
} MemIf_StatusType;

/** Result of the last accepted device job. */
typedef enum
{
    MEMIF_JOB_OK,             /**< Completed successfully. */
    MEMIF_JOB_FAILED,         /**< Processing failed. */
    MEMIF_JOB_PENDING,        /**< Processing is pending. */
    MEMIF_JOB_CANCELED,       /**< Processing was canceled. */
    MEMIF_BLOCK_INCONSISTENT, /**< Data failed a consistency check. */
    MEMIF_BLOCK_INVALID       /**< The requested data is invalidated. */
} MemIf_JobResultType;

#endif
