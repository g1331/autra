/** @file AUTOSAR CP R24-11 CRC runtime calculation interfaces. */
#ifndef CRC_H
#define CRC_H
#include "Crc_Version.h"
#include "Std_Types.h"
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
CRC_CODE uint8 Crc_CalculateCRC8(const uint8 *DataPtr,
                                 uint32 Length,
                                 uint8 StartValue8,
                                 boolean IsFirstCall);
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
CRC_CODE uint8 Crc_CalculateCRC8H2F(const uint8 *DataPtr,
                                    uint32 Length,
                                    uint8 StartValue8H2F,
                                    boolean IsFirstCall);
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
CRC_CODE uint16 Crc_CalculateCRC16(const uint8 *DataPtr,
                                   uint32 Length,
                                   uint16 StartValue16,
                                   boolean IsFirstCall);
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
CRC_CODE uint32 Crc_CalculateCRC32(const uint8 *DataPtr,
                                   uint32 Length,
                                   uint32 StartValue32,
                                   boolean IsFirstCall);

#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CRC_AR_RELEASE_MAJOR_VERSION) || !defined(CRC_AR_RELEASE_MINOR_VERSION)
#error "Crc.h -> Crc_Version.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc.h -> Crc_Version.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(STD_TYPES_AR_RELEASE_MAJOR_VERSION) || !defined(STD_TYPES_AR_RELEASE_MINOR_VERSION)
#error "Crc.h -> Std_Types.h: missing AUTOSAR release"
#elif (STD_TYPES_AR_RELEASE_MAJOR_VERSION != 4U) || (STD_TYPES_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc.h -> Std_Types.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Crc.h -> Crc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc.h -> Crc_MemMap.h: incompatible AUTOSAR release"
#endif
#endif
