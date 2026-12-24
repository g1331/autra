/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      E2E_Version.h
 *  @module    E2E  (BSW / Library)
 *  @brief     E2E module identity.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef E2E_VERSION_H
#define E2E_VERSION_H
#include "Autra_Version.h"
/** Published library identity. Vendor 0 is unassigned, module 207 follows BSWGeneral A.2. */
#define E2E_VENDOR_ID                0u
#define E2E_MODULE_ID                207u
#define E2E_AR_RELEASE_MAJOR_VERSION 4U
#define E2E_AR_RELEASE_MINOR_VERSION 10U
/* MR12 RULE 2.5 VIOLATION: SWS_BSW_00059/00256 publishes revision even for major/minor checks. */
#define E2E_AR_RELEASE_REVISION_VERSION 0U
#define E2E_SW_MAJOR_VERSION            AUTRA_SW_MAJOR_VERSION
#define E2E_SW_MINOR_VERSION            AUTRA_SW_MINOR_VERSION
#define E2E_SW_PATCH_VERSION            AUTRA_SW_PATCH_VERSION
#endif
