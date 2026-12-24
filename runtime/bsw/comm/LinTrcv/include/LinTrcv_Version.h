/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      LinTrcv_Version.h
 *  @module    LinTrcv  (BSW / Communication)
 *  @brief     LinTrcv AUTOSAR release identity shared by its delivered
 *             headers.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef LINTRCV_VERSION_H
#define LINTRCV_VERSION_H
#include "Autra_Version.h"
/* Module identity (SWS_BSW_00059/00256, Appendix A.2). */
#define LINTRCV_MODULE_ID 64u
/* R24-11 MOD DOC-REVISION; SWS_BSW_00059/00256 release identity.
 * Formal vendor identity remains unassigned. */
#define LINTRCV_AR_RELEASE_MAJOR_VERSION 4U
#define LINTRCV_AR_RELEASE_MINOR_VERSION 10U
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define LINTRCV_AR_RELEASE_REVISION_VERSION 0U
/** SWS_BSW_00059/00256: project implementation software release.
 * MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define LINTRCV_SW_MAJOR_VERSION AUTRA_SW_MAJOR_VERSION
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define LINTRCV_SW_MINOR_VERSION AUTRA_SW_MINOR_VERSION
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define LINTRCV_SW_PATCH_VERSION AUTRA_SW_PATCH_VERSION
#endif
