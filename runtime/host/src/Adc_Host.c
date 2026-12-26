/**
 * ============================================================================
 *      ___     __  __  ______   ____     ___
 *     /   |   / / / / /_  __/  / __ \   /   |
 *    / /| |  / / / /   / /    / /_/ /  / /| |
 *   / ___ | / /_/ /   / /    / _, _/  / ___ |
 *  /_/  |_| \____/   /_/    /_/ |_|  /_/  |_|   Classic AUTOSAR R24-11 Runtime
 * ----------------------------------------------------------------------------
 *  @file      Adc_Host.c
 *  @module    Adc  (Host / Simulation Adapter)
 *  @brief     Host analog stimulus and conversion trigger bridge delegating to
 *             Adc_Cbk.h.
 *  @standard  AUTOSAR CP R24-11  |  MISRA C:2012
 *  @license   SPDX-License-Identifier: Apache-2.0
 * ============================================================================
 */

/* ============================================================================
 *  [01] INCLUDES
 * ============================================================================ */

#include "Adc_Host.h"
#include "Adc_Cbk.h"

/* ============================================================================
 *  [02] PUBLIC API
 * ============================================================================ */

#define ADC_START_SEC_CODE
#include "Adc_MemMap.h"

ADC_SEC_CODE Std_ReturnType
Adc_HostSetChannelValue(Adc_ChannelType ChannelId, Adc_ValueGroupType Value)
{
    return Adc_SetVirtualChannelValue(ChannelId, Value);
}

ADC_SEC_CODE Std_ReturnType
Adc_HostCompleteGroupConversion(Adc_GroupType Group)
{
    return Adc_CompleteVirtualGroupConversion(Group);
}

ADC_SEC_CODE void
Adc_HostResetChannels(void)
{
    Adc_ResetVirtualChannels();
}

#define ADC_STOP_SEC_CODE
#include "Adc_MemMap.h"
