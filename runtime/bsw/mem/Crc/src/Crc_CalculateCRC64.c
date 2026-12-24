/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Crc_CalculateCRC64.c
 *  @module    Crc  (BSW / Memory)
 *  @brief     CRC64, polynomial 0x42F0E1EBA9EA3693, reflected register.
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
#error "Crc_CalculateCRC64.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC64.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Crc_CalculateCRC64.c -> Crc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC64.c -> Crc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#if (CRC_64_MODE == CRC_TABLE)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_CODE uint64 Crc_CalculateCRC64(
    const uint8 *Crc_DataPtr,
    uint32       Crc_Length,
    uint64       Crc_StartValue64,
    boolean      Crc_IsFirstCall)
{
    uint64 crc = Crc_IsFirstCall ? 0xFFFFFFFFFFFFFFFFu : (Crc_StartValue64 ^ 0xFFFFFFFFFFFFFFFFu);
    /* Four shifts per entry. The 16 remainders are local to this call. */
    const uint64 table[16] = {
        0x0000000000000000u,
        0x7D9BA13851336649u,
        0xFB374270A266CC92u,
        0x86ACE348F355AADBu,
        0x64B62BCAEBC387A1u,
        0x192D8AF2BAF0E1E8u,
        0x9F8169BA49A54B33u,
        0xE21AC88218962D7Au,
        0xC96C5795D7870F42u,
        0xB4F7F6AD86B4690Bu,
        0x325B15E575E1C3D0u,
        0x4FC0B4DD24D2A599u,
        0xADDA7C5F3C4488E3u,
        0xD041DD676D77EEAAu,
        0x56ED3E2F9E224471u,
        0x2B769F17CF112238u};
    for (uint32 index = 0u; index < Crc_Length; ++index)
    {
        crc ^= (uint64)Crc_DataPtr[index];
        for (uint32 nibble = 0u; nibble < 2u; ++nibble)
        {
            crc = (crc >> 4u) ^ table[crc & 0x0Fu];
        }
    }
    return (crc ^ 0xFFFFFFFFFFFFFFFFu);
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#elif (CRC_64_MODE == CRC_RUNTIME)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_CODE uint64 Crc_CalculateCRC64(
    const uint8 *Crc_DataPtr,
    uint32       Crc_Length,
    uint64       Crc_StartValue64,
    boolean      Crc_IsFirstCall)
{
    uint64 crc = Crc_IsFirstCall ? 0xFFFFFFFFFFFFFFFFu : (Crc_StartValue64 ^ 0xFFFFFFFFFFFFFFFFu);
    for (uint32 index = 0u; index < Crc_Length; ++index)
    {
        crc ^= (uint64)Crc_DataPtr[index];
        for (uint32 bit = 0u; bit < 8u; ++bit)
        {
            const uint64 feedback = ((crc & 1u) != 0u) ? 0xC96C5795D7870F42u : 0u;
            crc                   = (crc >> 1u) ^ feedback;
        }
    }
    return (crc ^ 0xFFFFFFFFFFFFFFFFu);
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#else
#error "Unsupported CRC_64_MODE"
#endif
