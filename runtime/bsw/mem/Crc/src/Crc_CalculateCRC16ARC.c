/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Crc_CalculateCRC16ARC.c
 *  @module    Crc  (BSW / Memory)
 *  @brief     CRC16ARC, polynomial 0x8005, reflected register.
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
#error "Crc_CalculateCRC16ARC.c -> Crc.h: missing AUTOSAR release"
#elif (CRC_AR_RELEASE_MAJOR_VERSION != 4U) || (CRC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC16ARC.c -> Crc.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Crc_CalculateCRC16ARC.c -> Crc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Crc_CalculateCRC16ARC.c -> Crc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#if (CRC_16_ARC_MODE == CRC_TABLE)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_CODE uint16 Crc_CalculateCRC16ARC(
    const uint8 *Crc_DataPtr,
    uint32       Crc_Length,
    uint16       Crc_StartValue16,
    boolean      Crc_IsFirstCall)
{
    uint32 crc = Crc_IsFirstCall ? 0u : (uint32)Crc_StartValue16;
    /* Four shifts per entry. The 16 remainders are local to this call. */
    const uint32 table[16] = {
        0x0000u,
        0xCC01u,
        0xD801u,
        0x1400u,
        0xF001u,
        0x3C00u,
        0x2800u,
        0xE401u,
        0xA001u,
        0x6C00u,
        0x7800u,
        0xB401u,
        0x5000u,
        0x9C01u,
        0x8801u,
        0x4400u};
    for (uint32 index = 0u; index < Crc_Length; ++index)
    {
        crc ^= (uint32)Crc_DataPtr[index];
        for (uint32 nibble = 0u; nibble < 2u; ++nibble)
        {
            crc = (crc >> 4u) ^ table[crc & 0x0Fu];
        }
    }
    return (uint16)crc;
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#elif (CRC_16_ARC_MODE == CRC_RUNTIME)
#define CRC_START_SEC_CODE
#include "Crc_MemMap.h"
CRC_CODE uint16 Crc_CalculateCRC16ARC(
    const uint8 *Crc_DataPtr,
    uint32       Crc_Length,
    uint16       Crc_StartValue16,
    boolean      Crc_IsFirstCall)
{
    uint32 crc = Crc_IsFirstCall ? 0u : (uint32)Crc_StartValue16;
    for (uint32 index = 0u; index < Crc_Length; ++index)
    {
        crc ^= (uint32)Crc_DataPtr[index];
        for (uint32 bit = 0u; bit < 8u; ++bit)
        {
            const uint32 feedback = ((crc & 1u) != 0u) ? 0xA001u : 0u;
            crc                   = (crc >> 1u) ^ feedback;
        }
    }
    return (uint16)crc;
}
#define CRC_STOP_SEC_CODE
#include "Crc_MemMap.h"
#else
#error "Unsupported CRC_16_ARC_MODE"
#endif
