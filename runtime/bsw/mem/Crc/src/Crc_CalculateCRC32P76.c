/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Crc_CalculateCRC32P76.c
 *  @module    Crc  (BSW / Memory)
 *  @brief     CRC32P76, polynomial 0x6938392D, MSB first.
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
#error "Crc_CalculateCRC32P76.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC32P76.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Crc_CalculateCRC32P76.c -> Crc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC32P76.c -> Crc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#if (CRC_32P76_MODE == CRC_TABLE)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_CODE uint32 Crc_CalculateCRC32P76(
    const uint8 *Crc_DataPtr,
    uint32       Crc_Length,
    uint32       Crc_StartValue32,
    boolean      Crc_IsFirstCall)
{
    uint32 crc = Crc_IsFirstCall ? 0xFFFFFFFFu : Crc_StartValue32;
    /* Four shifts per entry. The 16 remainders are local to this call. */
    const uint32 table[16] = {
        0x00000000u,
        0x6938392Du,
        0xD270725Au,
        0xBB484B77u,
        0xCDD8DD99u,
        0xA4E0E4B4u,
        0x1FA8AFC3u,
        0x769096EEu,
        0xF289821Fu,
        0x9BB1BB32u,
        0x20F9F045u,
        0x49C1C968u,
        0x3F515F86u,
        0x566966ABu,
        0xED212DDCu,
        0x841914F1u};
    for (uint32 index = 0u; index < Crc_Length; ++index)
    {
        crc ^= (uint32)Crc_DataPtr[index] << 24u;
        for (uint32 nibble = 0u; nibble < 2u; ++nibble)
        {
            crc = (crc << 4u) ^ table[crc >> 28u];
        }
    }
    return crc;
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#elif (CRC_32P76_MODE == CRC_RUNTIME)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_CODE uint32 Crc_CalculateCRC32P76(
    const uint8 *Crc_DataPtr,
    uint32       Crc_Length,
    uint32       Crc_StartValue32,
    boolean      Crc_IsFirstCall)
{
    uint32 crc = Crc_IsFirstCall ? 0xFFFFFFFFu : Crc_StartValue32;
    for (uint32 index = 0u; index < Crc_Length; ++index)
    {
        crc ^= (uint32)Crc_DataPtr[index] << 24u;
        for (uint32 bit = 0u; bit < 8u; ++bit)
        {
            const uint32 feedback = ((crc & 0x80000000u) != 0u) ? 0x6938392Du : 0u;
            crc                   = (crc << 1u) ^ feedback;
        }
    }
    return crc;
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#else
#error "Unsupported CRC_32P76_MODE"
#endif
