/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Crc_CalculateCRC32.c
 *  @module    Crc  (BSW / Memory)
 *  @brief     CRC32, polynomial 0x04C11DB7, reflected register.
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
#error "Crc_CalculateCRC32.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC32.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Crc_CalculateCRC32.c -> Crc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC32.c -> Crc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#if (CRC_32_MODE == CRC_TABLE)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_SEC_CODE uint32
Crc_CalculateCRC32(const uint8 *DataPtr, uint32 Length, uint32 StartValue32, boolean IsFirstCall)
{
    uint32 crc = IsFirstCall ? 0xFFFFFFFFu : (StartValue32 ^ 0xFFFFFFFFu);
    /* Four shifts per entry. The 16 remainders are local to this call. */
    const uint32 table[16] = {
        0x00000000u,
        0x1DB71064u,
        0x3B6E20C8u,
        0x26D930ACu,
        0x76DC4190u,
        0x6B6B51F4u,
        0x4DB26158u,
        0x5005713Cu,
        0xEDB88320u,
        0xF00F9344u,
        0xD6D6A3E8u,
        0xCB61B38Cu,
        0x9B64C2B0u,
        0x86D3D2D4u,
        0xA00AE278u,
        0xBDBDF21Cu};
    for (uint32 index = 0u; index < Length; ++index)
    {
        crc ^= (uint32)DataPtr[index];
        for (uint32 nibble = 0u; nibble < 2u; ++nibble)
        {
            crc = (crc >> 4u) ^ table[crc & 0x0Fu];
        }
    }
    return (crc ^ 0xFFFFFFFFu);
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#elif (CRC_32_MODE == CRC_RUNTIME)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_SEC_CODE uint32
Crc_CalculateCRC32(const uint8 *DataPtr, uint32 Length, uint32 StartValue32, boolean IsFirstCall)
{
    uint32 crc = IsFirstCall ? 0xFFFFFFFFu : (StartValue32 ^ 0xFFFFFFFFu);
    for (uint32 index = 0u; index < Length; ++index)
    {
        crc ^= (uint32)DataPtr[index];
        for (uint32 bit = 0u; bit < 8u; ++bit)
        {
            const uint32 feedback = ((crc & 1u) != 0u) ? 0xEDB88320u : 0u;
            crc                   = (crc >> 1u) ^ feedback;
        }
    }
    return (crc ^ 0xFFFFFFFFu);
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#else
#error "Unsupported CRC_32_MODE"
#endif
