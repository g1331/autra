/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Crc_CalculateCRC8H2F.c
 *  @module    Crc  (BSW / Memory)
 *  @brief     CRC8H2F, polynomial 0x2F, MSB first.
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
#error "Crc_CalculateCRC8H2F.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC8H2F.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Crc_CalculateCRC8H2F.c -> Crc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC8H2F.c -> Crc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#if (CRC_8H2F_MODE == CRC_TABLE)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_SEC_CODE uint8
Crc_CalculateCRC8H2F(const uint8 *DataPtr, uint32 Length, uint8 StartValue8H2F, boolean IsFirstCall)
{
    uint32 crc = IsFirstCall ? 0xFFu : ((uint32)StartValue8H2F ^ 0xFFu);
    /* Four shifts per entry. The 16 remainders are local to this call. */
    const uint32 table[16] = {
        0x00u,
        0x2Fu,
        0x5Eu,
        0x71u,
        0xBCu,
        0x93u,
        0xE2u,
        0xCDu,
        0x57u,
        0x78u,
        0x09u,
        0x26u,
        0xEBu,
        0xC4u,
        0xB5u,
        0x9Au};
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
#elif (CRC_8H2F_MODE == CRC_RUNTIME)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_SEC_CODE uint8
Crc_CalculateCRC8H2F(const uint8 *DataPtr, uint32 Length, uint8 StartValue8H2F, boolean IsFirstCall)
{
    uint32 crc = IsFirstCall ? 0xFFu : ((uint32)StartValue8H2F ^ 0xFFu);
    for (uint32 index = 0u; index < Length; ++index)
    {
        crc ^= (uint32)DataPtr[index];
        for (uint32 bit = 0u; bit < 8u; ++bit)
        {
            const uint32 feedback = ((crc & 0x80u) != 0u) ? 0x2Fu : 0u;
            crc                   = ((crc << 1u) & 0xFFu) ^ feedback;
        }
    }
    return (uint8)(crc ^ 0xFFu);
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#else
#error "Unsupported CRC_8H2F_MODE"
#endif
