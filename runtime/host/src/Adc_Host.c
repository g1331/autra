/** @file Host analog stimulus and conversion trigger bridge delegating to Adc_Cbk.h. */

/* === Includes =========================================================== */
#include "Adc_Host.h"
#include "Adc_Cbk.h"

/* === Public Functions & Callbacks ======================================= */
#define ADC_START_SEC_CODE
#include "Adc_MemMap.h"

ADC_CODE Std_ReturnType Adc_HostSetChannelValue(Adc_ChannelType ChannelId, Adc_ValueGroupType Value)
{
    return Adc_SetVirtualChannelValue(ChannelId, Value);
}

ADC_CODE Std_ReturnType Adc_HostCompleteGroupConversion(Adc_GroupType Group)
{
    return Adc_CompleteVirtualGroupConversion(Group);
}

ADC_CODE void Adc_HostResetChannels(void) { Adc_ResetVirtualChannels(); }

#define ADC_STOP_SEC_CODE
#include "Adc_MemMap.h"
