/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Crc.h
 *  @module    Crc  (BSW / Memory)
 *  @brief     AUTOSAR CP R24-11 CRC runtime calculation interfaces.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CRC_H
#define CRC_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Crc_Version.h"
#include "Std_Types.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CRC_AR_RELEASE_MAJOR_VERSION) || !defined(CRC_AR_RELEASE_MINOR_VERSION)
#error "Crc.h -> Crc_Version.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc.h -> Crc_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                        \
      ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                        \
       (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                       \
      defined(STD_AR_RELEASE_MAJOR_VERSION) && defined(STD_AR_RELEASE_MINOR_VERSION))
#error "Crc.h -> Std_Types.h: missing AUTOSAR release"
#elif defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) && defined(STD_TYPES_AR_RELEASE_MINOR_VERSION) && \
    ((STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                  \
     ((STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U) &&                                                \
      !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&                                    \
        ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||                                    \
         (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) &&                                   \
        (STD_TYPES_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))))
#error "Crc.h -> Std_Types.h: incompatible AUTOSAR release"
#elif (!defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)) && \
    defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && defined(STD_AR_RELEASE_MAJOR_VERSION) &&   \
    defined(STD_AR_RELEASE_MINOR_VERSION) &&                                                            \
    ((STD_AR_RELEASE_MAJOR_VERSION != 4U) ||                                                            \
     (STD_AR_RELEASE_MINOR_VERSION != AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION))
#error "Crc.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Crc.h -> Crc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc.h -> Crc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"

/** Calculate SAE J1850 CRC8.
 * @param[in] DataPtr Read-only buffer of at least Length bytes.
 * @param[in] Length Byte count. Zero performs no reads.
 * @param[in] StartValue8 Result returned for the previous segment on continuation.
 * @param[in] IsFirstCall TRUE uses the polynomial’s initial value.
 * @return CRC after applying the polynomial’s final XOR.
 * Preconditions: Nonempty data has a readable buffer.
 * Context: Any caller context.
 * Reentrancy: Reentrant.
 * Ownership: No storage is retained.
 */
CRC_SEC_CODE uint8 Crc_CalculateCRC8(const uint8 *DataPtr, uint32 Length, uint8 StartValue8, boolean IsFirstCall);

/** Calculate CRC8 with polynomial 0x2F.
 * @param[in] DataPtr Read-only buffer of at least Length bytes.
 * @param[in] Length Byte count. Zero performs no reads.
 * @param[in] StartValue8H2F Result returned for the previous segment on continuation.
 * @param[in] IsFirstCall TRUE uses the polynomial’s initial value.
 * @return CRC after applying the polynomial’s final XOR.
 * Preconditions: Nonempty data has a readable buffer.
 * Context: Any caller context.
 * Reentrancy: Reentrant.
 * Ownership: No storage is retained.
 */
CRC_SEC_CODE uint8 Crc_CalculateCRC8H2F(const uint8 *DataPtr, uint32 Length, uint8 StartValue8H2F, boolean IsFirstCall);

/** Calculate CCITT-FALSE CRC16.
 * @param[in] DataPtr Read-only buffer of at least Length bytes.
 * @param[in] Length Byte count. Zero performs no reads.
 * @param[in] StartValue16 Result returned for the previous segment on continuation.
 * @param[in] IsFirstCall TRUE uses the polynomial’s initial value.
 * @return CRC after applying the polynomial’s final XOR.
 * Preconditions: Nonempty data has a readable buffer.
 * Context: Any caller context.
 * Reentrancy: Reentrant.
 * Ownership: No storage is retained.
 */
CRC_SEC_CODE uint16 Crc_CalculateCRC16(const uint8 *DataPtr, uint32 Length, uint16 StartValue16, boolean IsFirstCall);

/** Calculate IEEE 802.3 CRC32.
 * @param[in] DataPtr Read-only buffer of at least Length bytes.
 * @param[in] Length Byte count. Zero performs no reads.
 * @param[in] StartValue32 Result returned for the previous segment on continuation.
 * @param[in] IsFirstCall TRUE uses the polynomial’s initial value.
 * @return CRC after applying the polynomial’s final XOR.
 * Preconditions: Nonempty data has a readable buffer.
 * Context: Any caller context.
 * Reentrancy: Reentrant.
 * Ownership: No storage is retained.
 */
CRC_SEC_CODE uint32 Crc_CalculateCRC32(const uint8 *DataPtr, uint32 Length, uint32 StartValue32, boolean IsFirstCall);

/** Calculate CRC-16/ARC.
 * @param[in] Crc_DataPtr Read-only buffer of at least Crc_Length bytes.
 * @param[in] Crc_Length Byte count. Zero performs no reads.
 * @param[in] Crc_StartValue16 Previous result on continuation.
 * @param[in] Crc_IsFirstCall TRUE ignores the supplied start value.
 * @return CRC after applying the final XOR.
 * Preconditions: Nonempty data has a readable buffer.
 * Context: Any caller context.
 * Reentrancy: Reentrant.
 * Ownership: No storage is retained.
 */
CRC_SEC_CODE uint16
Crc_CalculateCRC16ARC(const uint8 *Crc_DataPtr, uint32 Crc_Length, uint16 Crc_StartValue16, boolean Crc_IsFirstCall);

/** Calculate CRC32P4.
 * @param[in] Crc_DataPtr Read-only buffer of at least Crc_Length bytes.
 * @param[in] Crc_Length Byte count. Zero performs no reads.
 * @param[in] Crc_StartValue32 Previous result on continuation.
 * @param[in] Crc_IsFirstCall TRUE ignores the supplied start value.
 * @return CRC after applying the final XOR.
 * Preconditions: Nonempty data has a readable buffer.
 * Context: Any caller context.
 * Reentrancy: Reentrant.
 * Ownership: No storage is retained.
 */
CRC_SEC_CODE uint32
Crc_CalculateCRC32P4(const uint8 *Crc_DataPtr, uint32 Crc_Length, uint32 Crc_StartValue32, boolean Crc_IsFirstCall);

/** Calculate SAE J1939-76 CRC32P76 (R24-11 draft).
 * @param[in] Crc_DataPtr Read-only buffer of at least Crc_Length bytes.
 * @param[in] Crc_Length Byte count. Zero performs no reads.
 * @param[in] Crc_StartValue32 Previous result on continuation.
 * @param[in] Crc_IsFirstCall TRUE ignores the supplied start value.
 * @return CRC after applying the final XOR.
 * Preconditions: Nonempty data has a readable buffer.
 * Context: Any caller context.
 * Reentrancy: Reentrant.
 * Ownership: No storage is retained.
 */
CRC_SEC_CODE uint32
Crc_CalculateCRC32P76(const uint8 *Crc_DataPtr, uint32 Crc_Length, uint32 Crc_StartValue32, boolean Crc_IsFirstCall);

/** Calculate CRC64.
 * @param[in] Crc_DataPtr Read-only buffer of at least Crc_Length bytes.
 * @param[in] Crc_Length Byte count. Zero performs no reads.
 * @param[in] Crc_StartValue64 Previous result on continuation.
 * @param[in] Crc_IsFirstCall TRUE ignores the supplied start value.
 * @return CRC after applying the final XOR.
 * Preconditions: Nonempty data has a readable buffer.
 * Context: Any caller context.
 * Reentrancy: Reentrant.
 * Ownership: No storage is retained.
 */
CRC_SEC_CODE uint64
Crc_CalculateCRC64(const uint8 *Crc_DataPtr, uint32 Crc_Length, uint64 Crc_StartValue64, boolean Crc_IsFirstCall);

/** Read the library identity. No BSW service is called for a null pointer.
 * @param[out] Versioninfo Caller-owned output or NULL_PTR.
 * @par Return
 * None.
 * Preconditions: A non-null pointer designates writable storage.
 * Context: Any caller context.
 * Reentrancy: Reentrant with separate outputs.
 * Ownership: The caller retains the output.
 */
CRC_SEC_CODE void Crc_GetVersionInfo(Std_VersionInfoType *Versioninfo);

#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"

#endif
