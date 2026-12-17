//! AUTOSAR CP R24-11 ECUC vocabulary for Dio, Adc, Pwm, and Autra IoHwAb signal mappings.

use super::{Author, ROOT, U8, U16, U32, U64};
use crate::message::LocalizedText;
use crate::project_model::ValueKind;

const MCU_CLOCK_REF: &str =
    "Mcu/McuModuleConfiguration/McuClockSettingConfig/McuClockReferencePoint";

pub(super) fn populate(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    dio(a)?;
    adc(a)?;
    pwm(a)?;
    io_hw_ab(a)
}

fn dio(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("Dio", 0, Some(1))?;

    let general = "Dio/DioGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "DioDevErrorDetect DioFlipChannelApi DioMaskedWritePortApi DioVersionInfoApi",
        1,
    )?;
    a.default(general, "DioDevErrorDetect", "false");
    a.default(general, "DioMaskedWritePortApi", "false");
    a.default(general, "DioVersionInfoApi", "false");

    let cfg = "Dio/DioConfig";
    a.container(cfg, 1, Some(1))?;
    let port = "Dio/DioConfig/DioPort";
    a.container(port, 1, None)?;
    a.integers(port, "DioPortId", "0", U32, 1)?;

    let channel = "Dio/DioConfig/DioPort/DioChannel";
    a.container(channel, 0, None)?;
    a.integers(channel, "DioChannelId", "0", U32, 1)?;

    let group = "Dio/DioConfig/DioPort/DioChannelGroup";
    a.container(group, 0, None)?;
    a.field(group, "DioChannelGroupIdentification", ValueKind::String, 1)?;
    a.integers(group, "DioPortMask", "0", U32, 1)?;
    a.integers(group, "DioPortOffset", "0", "31", 1)
}

fn adc(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("Adc", 0, Some(1))?;

    let general = "Adc/AdcGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "AdcDeInitApi AdcDevErrorDetect AdcEnableLimitCheck AdcEnableQueuing \
         AdcEnableStartStopGroupApi AdcGrpNotifCapability AdcHwTriggerApi \
         AdcReadGroupApi AdcVersionInfoApi",
        1,
    )?;
    a.booleans(
        general,
        "AdcLowPowerStatesSupport AdcPowerStateAsynchTransitionMode",
        0,
    )?;
    a.default(general, "AdcDevErrorDetect", "false");
    a.default(general, "AdcLowPowerStatesSupport", "false");
    a.default(general, "AdcPowerStateAsynchTransitionMode", "false");
    a.default(general, "AdcVersionInfoApi", "false");
    a.enumeration(
        general,
        "AdcPriorityImplementation",
        "ADC_PRIORITY_HW ADC_PRIORITY_HW_SW ADC_PRIORITY_NONE",
        1,
    )?;
    a.enumeration(
        general,
        "AdcResultAlignment",
        "ADC_ALIGN_LEFT ADC_ALIGN_RIGHT",
        1,
    )?;

    let pub_info = "Adc/AdcPublishedInformation";
    a.container(pub_info, 1, Some(1))?;
    a.booleans(
        pub_info,
        "AdcChannelValueSigned AdcGroupFirstChannelFixed",
        1,
    )?;
    a.integers(pub_info, "AdcMaxChannelResolution", "1", "63", 1)?;

    let cfg_set = "Adc/AdcConfigSet";
    a.container(cfg_set, 1, Some(1))?;
    let hw_unit = "Adc/AdcConfigSet/AdcHwUnit";
    a.container(hw_unit, 1, None)?;
    a.integers(hw_unit, "AdcPrescale", "0", U16, 0)?;

    let channel = "Adc/AdcConfigSet/AdcHwUnit/AdcChannel";
    a.container(channel, 1, None)?;
    a.integers(channel, "AdcChannelId", "0", "1024", 1)?;
    a.booleans(channel, "AdcChannelLimitCheck", 0)?;
    a.integers(channel, "AdcChannelResolution", "1", "63", 0)?;

    let group = "Adc/AdcConfigSet/AdcHwUnit/AdcGroup";
    a.container(group, 1, None)?;
    a.enumeration(
        group,
        "AdcGroupAccessMode",
        "ADC_ACCESS_MODE_SINGLE ADC_ACCESS_MODE_STREAMING",
        1,
    )?;
    a.enumeration(
        group,
        "AdcGroupConversionMode",
        "ADC_CONV_MODE_CONTINUOUS ADC_CONV_MODE_ONESHOT",
        1,
    )?;
    a.integers(group, "AdcGroupId", "0", "1023", 1)?;
    a.integers(group, "AdcGroupPriority", "0", U8, 0)?;
    a.enumeration(
        group,
        "AdcGroupReplacement",
        "ADC_GROUP_REPL_ABORT_RESTART ADC_GROUP_REPL_SUSPEND_RESUME",
        0,
    )?;
    a.enumeration(
        group,
        "AdcGroupTriggSrc",
        "ADC_TRIGG_SRC_HW ADC_TRIGG_SRC_SW",
        1,
    )?;
    a.enumeration(
        group,
        "AdcHwTrigSignal",
        "ADC_HW_TRIG_BOTH_EDGES ADC_HW_TRIG_FALLING_EDGE ADC_HW_TRIG_RISING_EDGE",
        0,
    )?;
    a.integers(group, "AdcHwTrigTimer", "0", U64, 0)?;
    a.field(group, "AdcNotification", ValueKind::FunctionName, 0)?;
    a.enumeration(
        group,
        "AdcStreamingBufferMode",
        "ADC_STREAM_BUFFER_CIRCULAR ADC_STREAM_BUFFER_LINEAR",
        1,
    )?;
    a.integers(group, "AdcStreamingNumSamples", "1", U8, 1)?;
    a.default(group, "AdcStreamingNumSamples", "1");
    a.reference(group, "AdcGroupDefinition", channel, 1, None)
}

fn pwm(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("Pwm", 0, None)?;

    let general = "Pwm/PwmGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "PwmDevErrorDetect PwmDutycycleUpdatedEndperiod PwmNotificationSupported \
         PwmPeriodUpdatedEndperiod",
        1,
    )?;
    a.booleans(
        general,
        "PwmLowPowerStatesSupport PwmPowerStateAsynchTransitionMode",
        0,
    )?;
    a.default(general, "PwmDevErrorDetect", "false");
    a.default(general, "PwmLowPowerStatesSupport", "false");
    a.default(general, "PwmPowerStateAsynchTransitionMode", "false");
    a.integers(general, "PwmIndex", "0", U32, 1)?;

    let opt = "Pwm/PwmConfigurationOfOptApiServices";
    a.container(opt, 1, Some(1))?;
    a.booleans(
        opt,
        "PwmDeInitApi PwmGetOutputState PwmSetDutyCycle PwmSetOutputToIdle \
         PwmSetPeriodAndDuty PwmVersionInfoApi",
        1,
    )?;
    a.default(opt, "PwmVersionInfoApi", "false");

    let cfg_set = "Pwm/PwmChannelConfigSet";
    a.container(cfg_set, 1, Some(1))?;
    let channel = "Pwm/PwmChannelConfigSet/PwmChannel";
    a.container(channel, 1, None)?;
    a.enumeration(
        channel,
        "PwmChannelClass",
        "PWM_FIXED_PERIOD PWM_FIXED_PERIOD_SHIFTED PWM_VARIABLE_PERIOD",
        0,
    )?;
    a.integers(channel, "PwmChannelId", "0", U32, 1)?;
    a.integers(channel, "PwmDutycycleDefault", "0", "32768", 1)?;
    a.enumeration(channel, "PwmIdleState", "PWM_HIGH PWM_LOW", 1)?;
    a.field(channel, "PwmNotification", ValueKind::FunctionName, 0)?;
    a.floats(channel, "PwmPeriodDefault", None, 1)?;
    a.enumeration(channel, "PwmPolarity", "PWM_HIGH PWM_LOW", 1)?;
    a.reference(
        channel,
        "PwmMcuClockReferencePoint",
        MCU_CLOCK_REF,
        1,
        Some(1),
    )
}

fn io_hw_ab(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("IoHwAb", 0, Some(1))?;

    let general = "IoHwAb/IoHwAbGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(general, "IoHwAbDevErrorDetect IoHwAbVersionInfoApi", 1)?;
    a.default(general, "IoHwAbDevErrorDetect", "false");
    a.default(general, "IoHwAbVersionInfoApi", "false");

    let cfg_set = "IoHwAb/IoHwAbConfigSet";
    a.container(cfg_set, 1, Some(1))?;

    let digital = "IoHwAb/IoHwAbConfigSet/IoHwAbDigitalSignal";
    a.container(digital, 0, None)?;
    a.integers(digital, "IoHwAbSignalId", "0", U16, 1)?;
    a.reference(
        digital,
        "IoHwAbDioChannelRef",
        "Dio/DioConfig/DioPort/DioChannel",
        1,
        Some(1),
    )?;
    a.enumeration(digital, "IoHwAbDirection", "IOHWAB_INPUT IOHWAB_OUTPUT", 1)?;
    a.booleans(digital, "IoHwAbActiveLow", 0)?;
    a.default(digital, "IoHwAbActiveLow", "false");
    a.field(digital, "IoHwAbRtePortName", ValueKind::String, 0)?;

    let analog = "IoHwAb/IoHwAbConfigSet/IoHwAbAnalogSignal";
    a.container(analog, 0, None)?;
    a.integers(analog, "IoHwAbSignalId", "0", U16, 1)?;
    a.reference(
        analog,
        "IoHwAbAdcGroupRef",
        "Adc/AdcConfigSet/AdcHwUnit/AdcGroup",
        1,
        Some(1),
    )?;
    a.integers(analog, "IoHwAbAdcChannelIndex", "0", "15", 1)?;
    a.field(analog, "IoHwAbRtePortName", ValueKind::String, 0)?;

    let pwm_sig = "IoHwAb/IoHwAbConfigSet/IoHwAbPwmSignal";
    a.container(pwm_sig, 0, None)?;
    a.integers(pwm_sig, "IoHwAbSignalId", "0", U16, 1)?;
    a.reference(
        pwm_sig,
        "IoHwAbPwmChannelRef",
        "Pwm/PwmChannelConfigSet/PwmChannel",
        1,
        Some(1),
    )?;
    a.field(pwm_sig, "IoHwAbRtePortName", ValueKind::String, 0)?;

    let _ = ROOT;
    Ok(())
}
