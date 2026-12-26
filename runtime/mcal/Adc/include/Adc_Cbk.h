/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Adc_Cbk.h
 *  @module    Adc  (MCAL)
 *  @brief     Target-neutral virtual analog stimulus and conversion hooks for
 *             the Adc MCAL driver.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */
#ifndef ADC_CBK_H
#define ADC_CBK_H

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Adc.h"

/* ============================================================================
 *  [02] VERSION CHECKS
 * ============================================================================ */

/* SWS_BSW_00036: imported AUTOSAR major/minor release. */
#if !defined(ADC_AR_RELEASE_MAJOR_VERSION) || !defined(ADC_AR_RELEASE_MINOR_VERSION)
#error "Adc_Cbk.h -> Adc.h: missing AUTOSAR release"
#elif (ADC_AR_RELEASE_MAJOR_VERSION != 4U) || (ADC_AR_RELEASE_MINOR_VERSION != 10U)
#error "Adc_Cbk.h -> Adc.h: incompatible AUTOSAR release"
#endif

/* ============================================================================
 *  [03] PUBLIC API
 * ============================================================================ */

#define ADC_START_SEC_CODE
#include "Adc_MemMap.h"

/** Inject a deterministic raw sample value for a virtual ADC channel.
 * @param[in] ChannelId Virtual ADC channel identifier (< ADC_MAX_CHANNELS).
 * @param[in] Value Raw unsigned conversion value to return on subsequent conversions.
 * @return E_OK on acceptance, or E_NOT_OK when ChannelId is out of range.
 * Preconditions: ChannelId < ADC_MAX_CHANNELS.
 * Context: Virtual stimulus or unit test outside ADC exclusive areas.
 * Reentrancy: Reentrant.
 * Ownership: No caller storage is retained.
 */
ADC_SEC_CODE Std_ReturnType Adc_SetVirtualChannelValue(Adc_ChannelType ChannelId, Adc_ValueGroupType Value);

/** Complete one deterministic virtual conversion round for an active ADC channel group.
 * @param[in] Group Configured numeric ADC group identifier.
 * @return E_OK when a sample round was committed, or E_NOT_OK when uninit/invalid/idle.
 * Preconditions: Driver initialized, result buffer bound, and group actively converting.
 * Context: Virtual conversion trigger or unit test outside ADC exclusive areas.
 * Reentrancy: Reentrant for different groups.
 * Ownership: Writes into the caller-registered result buffer; invokes notification outside lock.
 */
ADC_SEC_CODE Std_ReturnType Adc_CompleteVirtualGroupConversion(Adc_GroupType Group);

/** Clear all virtual ADC channel input samples back to zero.
 * @par Return
 * None.
 * Preconditions: None.
 * Context: Test setup or virtual ECU reset outside ADC exclusive areas.
 * Reentrancy: Non-reentrant.
 * Ownership: No caller storage is retained.
 */
ADC_SEC_CODE void Adc_ResetVirtualChannels(void);

#define ADC_STOP_SEC_CODE
#include "Adc_MemMap.h"

#endif
