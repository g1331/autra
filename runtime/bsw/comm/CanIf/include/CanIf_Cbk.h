/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      CanIf_Cbk.h
 *  @module    CanIf  (BSW / Communication)
 *  @brief     AUTOSAR R4.4 compatible lower-layer callback header forwarding
 *             to CanIf_Can.h and CanIf_CanTrcv.h without duplicate declarations.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef CANIF_CBK_H
#define CANIF_CBK_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "CanIf_Can.h"
#include "CanIf_CanTrcv.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(CANIF_AR_RELEASE_MAJOR_VERSION) || !defined(CANIF_AR_RELEASE_MINOR_VERSION)
#error "CanIf_Cbk.h -> CanIf_Can.h: missing AUTOSAR release"
#elif (CANIF_AR_RELEASE_MAJOR_VERSION != 4U) || (CANIF_AR_RELEASE_MINOR_VERSION != 10U)
#error "CanIf_Cbk.h -> CanIf_Can.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC MACROS & CONSTANTS
 * ============================================================================ */

/** Published boundary interface release for external Can MCAL version checks (SWS_BSW_00059). */
#define CANIF_CBK_AR_RELEASE_MAJOR_VERSION 4U
#if defined(AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION) && \
    ((AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 4U) || (AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION == 7U))
#define CANIF_CBK_AR_RELEASE_MINOR_VERSION AUTRA_EXTERNAL_MCAL_AR_RELEASE_MINOR_VERSION
#else
#define CANIF_CBK_AR_RELEASE_MINOR_VERSION 10U
#endif
#define CANIF_CBK_AR_RELEASE_REVISION_VERSION 0U

#endif
