/** @file AUTOSAR CP R24-11 CRC runtime calculation interfaces. */
#ifndef CRC_H
#define CRC_H
#include "Std_Types.h"
#define RTE_Crc_START_SEC_CODE
#include "Rte_MemMap.h"

/** Calculate SAE J1850 CRC8.
 * @param[in] Crc_DataPtr Read-only buffer of at least Crc_Length bytes.
 * @param[in] Crc_Length Byte count. Zero performs no reads.
 * @param[in] Crc_StartValue8 Result returned for the previous segment on continuation.
 * @param[in] Crc_IsFirstCall TRUE uses the polynomial’s initial value.
 * @return CRC after applying the polynomial’s final XOR.
 * Preconditions: Nonempty data has a readable buffer.
 * Context: Any caller context.
 * Reentrancy: Reentrant.
 * Ownership: No storage is retained.
 */
RTE_Crc_CODE uint8 Crc_CalculateCRC8(const uint8 *Crc_DataPtr,
                                     uint32 Crc_Length,
                                     uint8 Crc_StartValue8,
                                     boolean Crc_IsFirstCall);
/** Calculate CRC8 with polynomial 0x2F.
 * @param[in] Crc_DataPtr Read-only buffer of at least Crc_Length bytes.
 * @param[in] Crc_Length Byte count. Zero performs no reads.
 * @param[in] Crc_StartValue8H2F Result returned for the previous segment on continuation.
 * @param[in] Crc_IsFirstCall TRUE uses the polynomial’s initial value.
 * @return CRC after applying the polynomial’s final XOR.
 * Preconditions: Nonempty data has a readable buffer.
 * Context: Any caller context.
 * Reentrancy: Reentrant.
 * Ownership: No storage is retained.
 */
RTE_Crc_CODE uint8 Crc_CalculateCRC8H2F(const uint8 *Crc_DataPtr,
                                        uint32 Crc_Length,
                                        uint8 Crc_StartValue8H2F,
                                        boolean Crc_IsFirstCall);
/** Calculate CCITT-FALSE CRC16.
 * @param[in] Crc_DataPtr Read-only buffer of at least Crc_Length bytes.
 * @param[in] Crc_Length Byte count. Zero performs no reads.
 * @param[in] Crc_StartValue16 Result returned for the previous segment on continuation.
 * @param[in] Crc_IsFirstCall TRUE uses the polynomial’s initial value.
 * @return CRC after applying the polynomial’s final XOR.
 * Preconditions: Nonempty data has a readable buffer.
 * Context: Any caller context.
 * Reentrancy: Reentrant.
 * Ownership: No storage is retained.
 */
RTE_Crc_CODE uint16 Crc_CalculateCRC16(const uint8 *Crc_DataPtr,
                                       uint32 Crc_Length,
                                       uint16 Crc_StartValue16,
                                       boolean Crc_IsFirstCall);
/** Calculate IEEE 802.3 CRC32.
 * @param[in] Crc_DataPtr Read-only buffer of at least Crc_Length bytes.
 * @param[in] Crc_Length Byte count. Zero performs no reads.
 * @param[in] Crc_StartValue32 Result returned for the previous segment on continuation.
 * @param[in] Crc_IsFirstCall TRUE uses the polynomial’s initial value.
 * @return CRC after applying the polynomial’s final XOR.
 * Preconditions: Nonempty data has a readable buffer.
 * Context: Any caller context.
 * Reentrancy: Reentrant.
 * Ownership: No storage is retained.
 */
RTE_Crc_CODE uint32 Crc_CalculateCRC32(const uint8 *Crc_DataPtr,
                                       uint32 Crc_Length,
                                       uint32 Crc_StartValue32,
                                       boolean Crc_IsFirstCall);

#define RTE_Crc_STOP_SEC_CODE
#include "Rte_MemMap.h"
#endif
