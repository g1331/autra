/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Arti_Types.h
 *  @module    Os  (OS / Runtime)
 *  @brief     Native ARTI publication cells types.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef AUTOSAR_ARTI_TYPES_H
#define AUTOSAR_ARTI_TYPES_H
#include "Arti_Version.h"
#include "Std_Types.h"
#include <stddef.h>
#ifdef _WIN32
/** Native four-byte aligned cell type required by the controlled host Interlocked ABI. */
typedef long Arti_Atomic32Type;
#else
/** Native four-byte aligned cell type required by the controlled host Interlocked ABI. */
typedef int32_t Arti_Atomic32Type;
#endif
enum
{
    ARTI_ATOMIC32_WIDTH = sizeof(char[(sizeof(Arti_Atomic32Type) == 4u) ? 1 : -1]), /**< Reject incompatible
                                                                               publication cells. */
};

#endif
