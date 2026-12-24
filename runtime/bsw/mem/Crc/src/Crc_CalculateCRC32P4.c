/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Crc_CalculateCRC32P4.c
 *  @module    Crc  (BSW / Memory)
 *  @brief     CRC32P4, polynomial 0xF4ACFB13, reflected register.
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
#error "Crc_CalculateCRC32P4.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC32P4.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Crc_CalculateCRC32P4.c -> Crc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC32P4.c -> Crc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#if (CRC_32P4_MODE == CRC_TABLE)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_CODE uint32 Crc_CalculateCRC32P4(
    const uint8 *Crc_DataPtr,
    uint32       Crc_Length,
    uint32       Crc_StartValue32,
    boolean      Crc_IsFirstCall)
{
    uint32 crc = Crc_IsFirstCall ? 0xFFFFFFFFu : (Crc_StartValue32 ^ 0xFFFFFFFFu);
    /* Four shifts per entry. The 16 remainders are local to this call. */
    const uint32 table[16] = {
        0x00000000u,
        0x2B2C2BEEu,
        0x565857DCu,
        0x7D747C32u,
        0xACB0AFB8u,
        0x879C8456u,
        0xFAE8F864u,
        0xD1C4D38Au,
        0xC8DF352Fu,
        0xE3F31EC1u,
        0x9E8762F3u,
        0xB5AB491Du,
        0x646F9A97u,
        0x4F43B179u,
        0x3237CD4Bu,
        0x191BE6A5u};
    for (uint32 index = 0u; index < Crc_Length; ++index)
    {
        crc ^= (uint32)Crc_DataPtr[index];
        for (uint32 nibble = 0u; nibble < 2u; ++nibble)
        {
            crc = (crc >> 4u) ^ table[crc & 0x0Fu];
        }
    }
    return (crc ^ 0xFFFFFFFFu);
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#elif (CRC_32P4_MODE == CRC_RUNTIME)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_CODE uint32 Crc_CalculateCRC32P4(
    const uint8 *Crc_DataPtr,
    uint32       Crc_Length,
    uint32       Crc_StartValue32,
    boolean      Crc_IsFirstCall)
{
    uint32 crc = Crc_IsFirstCall ? 0xFFFFFFFFu : (Crc_StartValue32 ^ 0xFFFFFFFFu);
    for (uint32 index = 0u; index < Crc_Length; ++index)
    {
        crc ^= (uint32)Crc_DataPtr[index];
        for (uint32 bit = 0u; bit < 8u; ++bit)
        {
            const uint32 feedback = ((crc & 1u) != 0u) ? 0xC8DF352Fu : 0u;
            crc                   = (crc >> 1u) ^ feedback;
        }
    }
    return (crc ^ 0xFFFFFFFFu);
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#else
#error "Unsupported CRC_32P4_MODE"
#endif
