/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Std_Types.h
 *  @module    Std  (Common / Types)
 *  @brief     Standard BSW statuses for the controlled multi-component stack.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef STD_TYPES_H
#define STD_TYPES_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Autra_Version.h"
#include "Platform_Types.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(PLATFORM_AR_RELEASE_MAJOR_VERSION) || !defined(PLATFORM_AR_RELEASE_MINOR_VERSION)
#error "Std_Types.h -> Platform_Types.h: missing AUTOSAR release"
#elif (PLATFORM_AR_RELEASE_MAJOR_VERSION != 4U) ||               \
    ((PLATFORM_AR_RELEASE_MINOR_VERSION != 10U) &&               \
     !(defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) &&  \
       ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) ||  \
        (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U)) && \
       (PLATFORM_AR_RELEASE_MINOR_VERSION == AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION)))
#error "Std_Types.h -> Platform_Types.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/** Published information (SWS_BSW_00059): fixed R24-11 interface release, 4.10.0. */
#define STD_TYPES_AR_RELEASE_MAJOR_VERSION 4U
#define STD_TYPES_AR_RELEASE_MINOR_VERSION 10U
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define STD_TYPES_AR_RELEASE_REVISION_VERSION 0U
/** SWS_BSW_00059/00256: project implementation software release.
 * MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define STD_TYPES_SW_MAJOR_VERSION AUTRA_SW_MAJOR_VERSION
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define STD_TYPES_SW_MINOR_VERSION AUTRA_SW_MINOR_VERSION
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define STD_TYPES_SW_PATCH_VERSION AUTRA_SW_PATCH_VERSION
#define NULL_PTR                   ((void *)0) /**< SWS_Std_00031: null void pointer. */
#define E_OK                       0x00u       /**< SWS_Std_00006: operation succeeded. */
#define E_NOT_OK                   0x01u       /**< SWS_Std_00006: operation failed. */
/* MR12 RULE 2.5 VIOLATION: SWS_Std_00007/00013 requires these public state macros and values. */
#define STD_HIGH 0x01u /**< SWS_Std_00007: physical high level. */
/* MR12 RULE 2.5 VIOLATION: SWS_Std_00007/00013 requires these public state macros and values. */
#define STD_LOW 0x00u /**< SWS_Std_00007: physical low level. */
/* MR12 RULE 2.5 VIOLATION: SWS_Std_00007/00013 requires these public state macros and values. */
#define STD_ACTIVE 0x01u /**< SWS_Std_00013: logical active state. */
/* MR12 RULE 2.5 VIOLATION: SWS_Std_00007/00013 requires these public state macros and values. */
#define STD_IDLE 0x00u /**< SWS_Std_00013: logical idle state. */
#define STD_ON   0x01u /**< SWS_Std_00010: enabled configuration value. */
#define STD_OFF  0x00u /**< SWS_Std_00010: disabled configuration value. */

/* ============================================================================
 *  [04] PUBLIC TYPES
 * ============================================================================ */

/** SWS_Std_00005: API return: E_OK/E_NOT_OK; 0x02..0x3f for module errors. */
typedef uint8 Std_ReturnType;

#ifndef STATUSTYPEDEFINED
#define STATUSTYPEDEFINED /**< SWS_Std_00006: OSEK StatusType inclusion guard. */
/** SWS_Std_00006: OSEK OS service status type. */
typedef uint8 StatusType;
#endif

/** SWS_Std_00015: vendor/module and software version returned by GetVersionInfo. */
typedef struct
{
    uint16 vendorID;         /**< Registered vendor identifier. */
    uint16 moduleID;         /**< AUTOSAR BSW module identifier. */
    uint8  sw_major_version; /**< Software major version. */
    uint8  sw_minor_version; /**< Software minor version. */
    uint8  sw_patch_version; /**< Software patch version. */
} Std_VersionInfoType;

#endif
