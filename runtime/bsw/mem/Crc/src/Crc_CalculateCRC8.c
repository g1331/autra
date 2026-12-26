/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Crc_CalculateCRC8.c
 *  @module    Crc  (BSW / Memory)
 *  @brief     CRC8, polynomial 0x1D, MSB first.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Crc.h"
#include "Crc_Cfg.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CRC_AR_RELEASE_MAJOR_VERSION) || !defined(CRC_AR_RELEASE_MINOR_VERSION)
#error "Crc_CalculateCRC8.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC8.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Crc_CalculateCRC8.c -> Crc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC8.c -> Crc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#if (CRC_8_MODE == CRC_TABLE)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_SEC_CODE uint8
Crc_CalculateCRC8(const uint8 *DataPtr, uint32 Length, uint8 StartValue8, boolean IsFirstCall)
{
    uint32 crc = IsFirstCall ? 0xFFu : ((uint32)StartValue8 ^ 0xFFu);
    /* Four shifts per entry. The 16 remainders are local to this call. */
    const uint32 table[16] = {
        0x00u,
        0x1Du,
        0x3Au,
        0x27u,
        0x74u,
        0x69u,
        0x4Eu,
        0x53u,
        0xE8u,
        0xF5u,
        0xD2u,
        0xCFu,
        0x9Cu,
        0x81u,
        0xA6u,
        0xBBu};
    for (uint32 index = 0u; index < Length; ++index)
    {
        crc ^= (uint32)DataPtr[index];
        for (uint32 nibble = 0u; nibble < 2u; ++nibble)
        {
            crc = ((crc << 4u) & 0xFFu) ^ table[crc >> 4u];
        }
    }
    return (uint8)(crc ^ 0xFFu);
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#elif (CRC_8_MODE == CRC_RUNTIME)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_SEC_CODE uint8
Crc_CalculateCRC8(const uint8 *DataPtr, uint32 Length, uint8 StartValue8, boolean IsFirstCall)
{
    uint32 crc = IsFirstCall ? 0xFFu : ((uint32)StartValue8 ^ 0xFFu);
    for (uint32 index = 0u; index < Length; ++index)
    {
        crc ^= (uint32)DataPtr[index];
        for (uint32 bit = 0u; bit < 8u; ++bit)
        {
            const uint32 feedback = ((crc & 0x80u) != 0u) ? 0x1Du : 0u;
            crc                   = ((crc << 1u) & 0xFFu) ^ feedback;
        }
    }
    return (uint8)(crc ^ 0xFFu);
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#else
#error "Unsupported CRC_8_MODE"
#endif
