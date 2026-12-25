/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Autra_CanHelpers.h
 *  @module    Autra  (Common / CAN)
 *  @brief     Namespaced CAN identifier and FD length helpers independent of
 *             vendor Can_GeneralTypes.h extensions.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef AUTRA_CAN_HELPERS_H
#define AUTRA_CAN_HELPERS_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "ComStack_Types.h"
#include "Can_GeneralTypes.h"

/* ============================================================================
 *  [02] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/** Can_IdType bit layout (SWS_Can_00416). Bit 29 is reserved. */
#define AUTRA_CAN_ID_EXTENDED_FLAG     0x80000000u /**< Extended 29-bit CAN ID selector bit. */
#define AUTRA_CAN_ID_FD_FLAG           0x40000000u /**< CAN FD frame selector bit. */
#define AUTRA_CAN_ID_EXTENDED_MAX      0x1fffffffu /**< Maximum 29-bit extended identifier. */
#define AUTRA_CAN_ID_STANDARD_MAX      0x7ffu      /**< Maximum 11-bit standard identifier. */
#define AUTRA_CAN_CLASSICAL_MAX_LENGTH 8u          /**< Maximum Classical CAN payload in bytes. */
#define AUTRA_CAN_FD_MAX_LENGTH        64u         /**< Maximum CAN FD payload in bytes. */
#define AUTRA_CAN_FD_MAX_DLC           15u         /**< Largest raw CAN FD DLC value. */
#define AUTRA_CAN_INVALID_DLC          0xffu       /**< Sentinel returned for an oversized FD length. */

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

/** Check an encoded Classical CAN identifier at a driver or host boundary.
 * @param[in] id Encoded CAN identifier.
 * @return TRUE for standard or extended Classical CAN, FALSE for other encodings.
 * Preconditions: None.
 * Context: Any.
 * Reentrancy: Reentrant.
 * Ownership: No shared state or retained references.
 */
static inline boolean
Autra_CanIsClassicalId(Can_IdType id)
{
    const boolean extended = ((id & AUTRA_CAN_ID_EXTENDED_FLAG) != 0u) ? TRUE : FALSE;
    return (extended == TRUE) ? (((id & ~AUTRA_CAN_ID_EXTENDED_FLAG) <= AUTRA_CAN_ID_EXTENDED_MAX) ? TRUE : FALSE)
                              : ((id <= AUTRA_CAN_ID_STANDARD_MAX) ? TRUE : FALSE);
}

/** Check an encoded CAN identifier.
 * @param[in] id Encoded CAN identifier including the FD flag.
 * @return TRUE for the four supported formats with an in-range numeric identifier.
 * Preconditions: None.
 * Context: Any.
 * Reentrancy: Reentrant.
 * Ownership: No shared state or retained references.
 */
static inline boolean
Autra_CanIsValidId(Can_IdType id)
{
    return Autra_CanIsClassicalId(id & ~AUTRA_CAN_ID_FD_FLAG);
}

/** Decode a raw CAN FD DLC into a wire payload length.
 * @param[in] dlc Raw DLC, 0 through AUTRA_CAN_FD_MAX_DLC.
 * @return Wire payload bytes, or zero for an out-of-range DLC.
 * Preconditions: None.
 * Context: Any.
 * Reentrancy: Reentrant.
 * Ownership: No shared state or retained references.
 */
static inline uint8
Autra_CanFdDlcToLength(uint8 dlc)
{
    static const uint8 lengths[AUTRA_CAN_FD_MAX_DLC + 1u] =
        {0u, 1u, 2u, 3u, 4u, 5u, 6u, 7u, 8u, 12u, 16u, 20u, 24u, 32u, 48u, 64u};
    return (dlc <= AUTRA_CAN_FD_MAX_DLC) ? lengths[dlc] : 0u;
}

/** Encode an FD request length, rounding up to the next available DLC.
 * @param[in] length Logical payload bytes.
 * @return Raw DLC, or AUTRA_CAN_INVALID_DLC when length exceeds AUTRA_CAN_FD_MAX_LENGTH.
 * Preconditions: None.
 * Context: Any.
 * Reentrancy: Reentrant.
 * Ownership: No shared state or retained references.
 */
static inline uint8
Autra_CanFdLengthToDlc(uint8 length)
{
    uint8 dlc = length;
    if (length > AUTRA_CAN_FD_MAX_LENGTH)
    {
        dlc = AUTRA_CAN_INVALID_DLC;
    }
    else if (length > AUTRA_CAN_CLASSICAL_MAX_LENGTH)
    {
        dlc = AUTRA_CAN_CLASSICAL_MAX_LENGTH + 1u;
        while ((dlc < AUTRA_CAN_FD_MAX_DLC) && (Autra_CanFdDlcToLength(dlc) < length))
        {
            ++dlc;
        }
    }
    else
    {
        /* The byte count is already the DLC. */
    }
    return dlc;
}

/** Check the byte count of an already encoded wire frame.
 * @param[in] id Encoded CAN identifier; only the FD flag is used.
 * @param[in] length Payload bytes on the wire.
 * @return TRUE if this frame format can carry exactly that byte count.
 * Preconditions: None.
 * Context: Any.
 * Reentrancy: Reentrant.
 * Ownership: No shared state or retained references.
 */
static inline boolean
Autra_CanIsWireLength(Can_IdType id, PduLengthType length)
{
    boolean valid = (length <= AUTRA_CAN_CLASSICAL_MAX_LENGTH) ? TRUE : FALSE;
    if ((valid == FALSE) && ((id & AUTRA_CAN_ID_FD_FLAG) != 0u) && (length <= AUTRA_CAN_FD_MAX_LENGTH))
    {
        valid = (Autra_CanFdDlcToLength(Autra_CanFdLengthToDlc((uint8)length)) == (uint8)length) ? TRUE : FALSE;
    }
    return valid;
}

#endif
