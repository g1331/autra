/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Arti_Version.h
 *  @module    Os  (OS / Runtime)
 *  @brief     Arti AUTOSAR release identity shared by its delivered headers.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ARTI_VERSION_H
#define ARTI_VERSION_H
/* R24-11 MOD DOC-REVISION; SWS_BSW_00059/00256 release identity.
 * Formal vendor identity remains unassigned. */
#define ARTI_AR_RELEASE_MAJOR_VERSION 4U
#define ARTI_AR_RELEASE_MINOR_VERSION 10U
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 requires these immutable published identity fields.
 */
#define ARTI_AR_RELEASE_REVISION_VERSION 0U
/** SWS_BSW_00059/00256: independently released ARTI tool implementation. */
#define ARTI_SW_MAJOR_VERSION 1U
#define ARTI_SW_MINOR_VERSION 0U
#define ARTI_SW_PATCH_VERSION 0U
/* SWS_BSW_00256, Appendix A.2: AUTOSAR Run-Time Interface. */
#define ARTI_MODULE_ID 5u
#endif
