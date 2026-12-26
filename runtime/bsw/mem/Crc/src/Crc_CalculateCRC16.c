/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Crc_CalculateCRC16.c
 *  @module    Crc  (BSW / Memory)
 *  @brief     CRC16, polynomial 0x1021, MSB first.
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
#error "Crc_CalculateCRC16.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC16.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Crc_CalculateCRC16.c -> Crc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC16.c -> Crc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#if (CRC_16_MODE == CRC_TABLE)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_SEC_CODE uint16
Crc_CalculateCRC16(const uint8 *DataPtr, uint32 Length, uint16 StartValue16, boolean IsFirstCall)
{
    uint32 crc = IsFirstCall ? 0xFFFFu : (uint32)StartValue16;
    /* Four shifts per entry. The 16 remainders are local to this call. */
    const uint32 table[16] = {
        0x0000u,
        0x1021u,
        0x2042u,
        0x3063u,
        0x4084u,
        0x50A5u,
        0x60C6u,
        0x70E7u,
        0x8108u,
        0x9129u,
        0xA14Au,
        0xB16Bu,
        0xC18Cu,
        0xD1ADu,
        0xE1CEu,
        0xF1EFu};
    for (uint32 index = 0u; index < Length; ++index)
    {
        crc ^= (uint32)DataPtr[index] << 8u;
        for (uint32 nibble = 0u; nibble < 2u; ++nibble)
        {
            crc = ((crc << 4u) & 0xFFFFu) ^ table[crc >> 12u];
        }
    }
    return (uint16)crc;
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#elif (CRC_16_MODE == CRC_RUNTIME)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_SEC_CODE uint16
Crc_CalculateCRC16(const uint8 *DataPtr, uint32 Length, uint16 StartValue16, boolean IsFirstCall)
{
    uint32 crc = IsFirstCall ? 0xFFFFu : (uint32)StartValue16;
    for (uint32 index = 0u; index < Length; ++index)
    {
        crc ^= (uint32)DataPtr[index] << 8u;
        for (uint32 bit = 0u; bit < 8u; ++bit)
        {
            const uint32 feedback = ((crc & 0x8000u) != 0u) ? 0x1021u : 0u;
            crc                   = ((crc << 1u) & 0xFFFFu) ^ feedback;
        }
    }
    return (uint16)crc;
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#else
#error "Unsupported CRC_16_MODE"
#endif
