/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Adc_Host.h
 *  @module    Adc  (Host / Simulation Adapter)
 *  @brief     Controlled host analog stimulus and conversion trigger bridge
 *             for virtual Adc.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ADC_HOST_H
#define ADC_HOST_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Adc.h"
#include "MemMap_Version.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(ADC_AR_RELEASE_MAJOR_VERSION) || !defined(ADC_AR_RELEASE_MINOR_VERSION)
#error "Adc_Host.h -> Adc.h: missing AUTOSAR release"
#elif (ADC_AR_RELEASE_MAJOR_VERSION != 4U) || (ADC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Adc_Host.h -> Adc.h: incompatible AUTOSAR release"
#endif

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(MEMMAP_AR_RELEASE_MAJOR_VERSION) || !defined(MEMMAP_AR_RELEASE_MINOR_VERSION)
#error "Adc_Host.h -> Adc_MemMap.h: missing AUTOSAR release"
#elif (MEMMAP_AR_RELEASE_MAJOR_VERSION != 4U) || (MEMMAP_AR_RELEASE_MINOR_VERSION != 10U)
#error "Adc_Host.h -> Adc_MemMap.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define ADC_START_SEC_CODE
#include "Adc_MemMap.h"

/** Inject a deterministic raw sample value for a virtual ADC channel.
 * @param[in] ChannelId Virtual ADC channel identifier (< ADC_MAX_CHANNELS).
 * @param[in] Value Raw unsigned conversion value.
 * @return E_OK on acceptance, or E_NOT_OK when ChannelId is out of range.
 * Preconditions: ChannelId < ADC_MAX_CHANNELS.
 * Context: Controlled host test or virtual ECU stimulus, outside ADC exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
ADC_SEC_CODE Std_ReturnType Adc_HostSetChannelValue(Adc_ChannelType ChannelId, Adc_ValueGroupType Value);

/** Deterministically complete one conversion round for an active virtual ADC group.
 * @param[in] Group Configured numeric ADC group identifier.
 * @return E_OK on completion, or E_NOT_OK when uninitialized, invalid, or idle.
 * Preconditions: Driver initialized, result buffer bound, and group actively converting.
 * Context: Controlled host test or virtual ECU tick, outside ADC exclusive areas.
 * Reentrancy: Reentrant for different groups.
 * Ownership: Writes into the caller-registered result buffer; invokes notification outside lock.
 */
ADC_SEC_CODE Std_ReturnType Adc_HostCompleteGroupConversion(Adc_GroupType Group);

/** Reset all virtual ADC channel inputs back to zero.
 * @par Return
 * None.
 * Preconditions: None.
 * Context: Controlled host test setup, outside ADC exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
ADC_SEC_CODE void Adc_HostResetChannels(void);

#define ADC_STOP_SEC_CODE
#include "Adc_MemMap.h"

#endif
