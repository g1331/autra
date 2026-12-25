/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      OsekNm_Version.h
 *  @module    OsekNm  (BSW / Communication)
 *  @brief     OsekNm AUTOSAR release identity shared by its delivered headers.
 *  @details   Companion OSEK/VDX Direct NM 2.5.3 (ISO 17356-5) module identity.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef OSEKNM_VERSION_H
#define OSEKNM_VERSION_H
#include "Autra_Version.h"
/* Module identity (SWS_BSW_00059/00256, companion module ID).
 * MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define OSEKNM_MODULE_ID 2048U
/* R24-11 compatibility release identity (SWS_BSW_00059/00256).
 * Formal vendor identity remains unassigned. */
#define OSEKNM_AR_RELEASE_MAJOR_VERSION    4U
#define OSEKNM_AR_RELEASE_MINOR_VERSION    10U
#define OSEKNM_AR_RELEASE_REVISION_VERSION 0U
/** SWS_BSW_00059/00256: project implementation software release. */
#define OSEKNM_SW_MAJOR_VERSION AUTRA_SW_MAJOR_VERSION
#define OSEKNM_SW_MINOR_VERSION AUTRA_SW_MINOR_VERSION
#define OSEKNM_SW_PATCH_VERSION AUTRA_SW_PATCH_VERSION
#endif
