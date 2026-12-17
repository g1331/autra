//! ARXML fixtures and helpers for Dio, Adc, Pwm, and IoHwAb (C/S + S/R) tests.
use crate::support::mainline::{change, named, subtree, xml_edit};
use crate::support::os_variants::{counter_variant, insert_ecuc_module};
use autosar_config_core::integration::InputSource;
use std::fmt::Write;

pub(crate) fn dio_module_xml(masked_write_port_api: bool) -> String {
    let dio = "/AUTOSAR/EcucDefs/Dio";
    let general = format!("{dio}/DioGeneral");
    let cfg = format!("{dio}/DioConfig");
    let port = format!("{cfg}/DioPort");
    let ch = format!("{port}/DioChannel");
    let grp = format!("{port}/DioChannelGroup");
    format!(
        r#"<ECUC-MODULE-CONFIGURATION-VALUES>
  <SHORT-NAME>Dio</SHORT-NAME>
  <DEFINITION-REF DEST="ECUC-MODULE-DEF">{dio}</DEFINITION-REF>
  <IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT>
  <CONTAINERS>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>DioGeneral</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{general}</DEFINITION-REF>
      <PARAMETER-VALUES>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/DioDevErrorDetect</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/DioFlipChannelApi</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/DioMaskedWritePortApi</DEFINITION-REF><VALUE>{masked_write_port_api}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/DioVersionInfoApi</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
      </PARAMETER-VALUES>
    </ECUC-CONTAINER-VALUE>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>DioConfig</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{cfg}</DEFINITION-REF>
      <SUB-CONTAINERS>
        <ECUC-CONTAINER-VALUE>
          <SHORT-NAME>PortA</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{port}</DEFINITION-REF>
          <PARAMETER-VALUES>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{port}/DioPortId</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
          </PARAMETER-VALUES>
          <SUB-CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>ChIn0</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{ch}</DEFINITION-REF>
              <PARAMETER-VALUES>
                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ch}/DioChannelId</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
              </PARAMETER-VALUES>
            </ECUC-CONTAINER-VALUE>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>ChOut1</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{ch}</DEFINITION-REF>
              <PARAMETER-VALUES>
                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ch}/DioChannelId</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
              </PARAMETER-VALUES>
            </ECUC-CONTAINER-VALUE>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>ChOut2</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{ch}</DEFINITION-REF>
              <PARAMETER-VALUES>
                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ch}/DioChannelId</DEFINITION-REF><VALUE>2</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
              </PARAMETER-VALUES>
            </ECUC-CONTAINER-VALUE>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>GrpLow4</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{grp}</DEFINITION-REF>
              <PARAMETER-VALUES>
                <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-STRING-PARAM-DEF">{grp}/DioChannelGroupIdentification</DEFINITION-REF><VALUE>DioGrpLow4</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{grp}/DioPortMask</DEFINITION-REF><VALUE>15</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{grp}/DioPortOffset</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
              </PARAMETER-VALUES>
            </ECUC-CONTAINER-VALUE>
          </SUB-CONTAINERS>
        </ECUC-CONTAINER-VALUE>
      </SUB-CONTAINERS>
    </ECUC-CONTAINER-VALUE>
  </CONTAINERS>
</ECUC-MODULE-CONFIGURATION-VALUES>"#
    )
}

pub(crate) fn adc_module_xml(
    limit_check: bool,
    queuing: bool,
    hw_trigger_api: bool,
    priority: &str,
    trigg_src: &str,
) -> String {
    let adc = "/AUTOSAR/EcucDefs/Adc";
    let general = format!("{adc}/AdcGeneral");
    let pub_info = format!("{adc}/AdcPublishedInformation");
    let cfg = format!("{adc}/AdcConfigSet");
    let unit = format!("{cfg}/AdcHwUnit");
    let ch = format!("{unit}/AdcChannel");
    let grp = format!("{unit}/AdcGroup");
    format!(
        r#"<ECUC-MODULE-CONFIGURATION-VALUES>
  <SHORT-NAME>Adc</SHORT-NAME>
  <DEFINITION-REF DEST="ECUC-MODULE-DEF">{adc}</DEFINITION-REF>
  <IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT>
  <CONTAINERS>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>AdcGeneral</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{general}</DEFINITION-REF>
      <PARAMETER-VALUES>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/AdcDeInitApi</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/AdcDevErrorDetect</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/AdcEnableLimitCheck</DEFINITION-REF><VALUE>{limit_check}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/AdcEnableQueuing</DEFINITION-REF><VALUE>{queuing}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/AdcEnableStartStopGroupApi</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/AdcGrpNotifCapability</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/AdcHwTriggerApi</DEFINITION-REF><VALUE>{hw_trigger_api}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{general}/AdcPriorityImplementation</DEFINITION-REF><VALUE>{priority}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/AdcReadGroupApi</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{general}/AdcResultAlignment</DEFINITION-REF><VALUE>ADC_ALIGN_RIGHT</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/AdcVersionInfoApi</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
      </PARAMETER-VALUES>
    </ECUC-CONTAINER-VALUE>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>AdcPublishedInformation</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{pub_info}</DEFINITION-REF>
      <PARAMETER-VALUES>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{pub_info}/AdcChannelValueSigned</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{pub_info}/AdcGroupFirstChannelFixed</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{pub_info}/AdcMaxChannelResolution</DEFINITION-REF><VALUE>12</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
      </PARAMETER-VALUES>
    </ECUC-CONTAINER-VALUE>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>AdcConfigSet</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{cfg}</DEFINITION-REF>
      <SUB-CONTAINERS>
        <ECUC-CONTAINER-VALUE>
          <SHORT-NAME>Unit0</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{unit}</DEFINITION-REF>
          <SUB-CONTAINERS>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>AdcCh0</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{ch}</DEFINITION-REF>
              <PARAMETER-VALUES>
                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ch}/AdcChannelId</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ch}/AdcChannelResolution</DEFINITION-REF><VALUE>12</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
              </PARAMETER-VALUES>
            </ECUC-CONTAINER-VALUE>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>AdcCh1</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{ch}</DEFINITION-REF>
              <PARAMETER-VALUES>
                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ch}/AdcChannelId</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ch}/AdcChannelResolution</DEFINITION-REF><VALUE>12</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
              </PARAMETER-VALUES>
            </ECUC-CONTAINER-VALUE>
            <ECUC-CONTAINER-VALUE>
              <SHORT-NAME>AdcGrp0</SHORT-NAME>
              <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{grp}</DEFINITION-REF>
              <PARAMETER-VALUES>
                <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{grp}/AdcGroupAccessMode</DEFINITION-REF><VALUE>ADC_ACCESS_MODE_SINGLE</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
                <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{grp}/AdcGroupConversionMode</DEFINITION-REF><VALUE>ADC_CONV_MODE_ONESHOT</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{grp}/AdcGroupId</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
                <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{grp}/AdcGroupTriggSrc</DEFINITION-REF><VALUE>{trigg_src}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
                <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{grp}/AdcStreamingBufferMode</DEFINITION-REF><VALUE>ADC_STREAM_BUFFER_LINEAR</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
                <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{grp}/AdcStreamingNumSamples</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
              </PARAMETER-VALUES>
              <REFERENCE-VALUES>
                <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{grp}/AdcGroupDefinition</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Adc/AdcConfigSet/Unit0/AdcCh0</VALUE-REF></ECUC-REFERENCE-VALUE>
                <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{grp}/AdcGroupDefinition</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Adc/AdcConfigSet/Unit0/AdcCh1</VALUE-REF></ECUC-REFERENCE-VALUE>
              </REFERENCE-VALUES>
            </ECUC-CONTAINER-VALUE>
          </SUB-CONTAINERS>
        </ECUC-CONTAINER-VALUE>
      </SUB-CONTAINERS>
    </ECUC-CONTAINER-VALUE>
  </CONTAINERS>
</ECUC-MODULE-CONFIGURATION-VALUES>"#
    )
}

pub(crate) fn pwm_module_xml(
    channel_class: &str,
    notif_supported: bool,
    low_power: bool,
) -> String {
    let pwm = "/AUTOSAR/EcucDefs/Pwm";
    let general = format!("{pwm}/PwmGeneral");
    let opt = format!("{pwm}/PwmConfigurationOfOptApiServices");
    let cfg = format!("{pwm}/PwmChannelConfigSet");
    let ch = format!("{cfg}/PwmChannel");
    format!(
        r#"<ECUC-MODULE-CONFIGURATION-VALUES>
  <SHORT-NAME>Pwm</SHORT-NAME>
  <DEFINITION-REF DEST="ECUC-MODULE-DEF">{pwm}</DEFINITION-REF>
  <IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT>
  <CONTAINERS>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>PwmGeneral</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{general}</DEFINITION-REF>
      <PARAMETER-VALUES>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/PwmDevErrorDetect</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/PwmDutycycleUpdatedEndperiod</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{general}/PwmIndex</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/PwmLowPowerStatesSupport</DEFINITION-REF><VALUE>{low_power}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/PwmNotificationSupported</DEFINITION-REF><VALUE>{notif_supported}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/PwmPeriodUpdatedEndperiod</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
      </PARAMETER-VALUES>
    </ECUC-CONTAINER-VALUE>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>PwmConfigurationOfOptApiServices</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{opt}</DEFINITION-REF>
      <PARAMETER-VALUES>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{opt}/PwmDeInitApi</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{opt}/PwmGetOutputState</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{opt}/PwmSetDutyCycle</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{opt}/PwmSetOutputToIdle</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{opt}/PwmSetPeriodAndDuty</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{opt}/PwmVersionInfoApi</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
      </PARAMETER-VALUES>
    </ECUC-CONTAINER-VALUE>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>PwmChannelConfigSet</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{cfg}</DEFINITION-REF>
      <SUB-CONTAINERS>
        <ECUC-CONTAINER-VALUE>
          <SHORT-NAME>PwmCh0</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{ch}</DEFINITION-REF>
          <PARAMETER-VALUES>
            <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{ch}/PwmChannelClass</DEFINITION-REF><VALUE>{channel_class}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ch}/PwmChannelId</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ch}/PwmDutycycleDefault</DEFINITION-REF><VALUE>16384</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{ch}/PwmIdleState</DEFINITION-REF><VALUE>PWM_LOW</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">{ch}/PwmPeriodDefault</DEFINITION-REF><VALUE>0.001</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{ch}/PwmPolarity</DEFINITION-REF><VALUE>PWM_HIGH</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
          </PARAMETER-VALUES>
          <REFERENCE-VALUES>
            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{ch}/PwmMcuClockReferencePoint</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Mcu/Module/Clock/ClockReference</VALUE-REF></ECUC-REFERENCE-VALUE>
          </REFERENCE-VALUES>
        </ECUC-CONTAINER-VALUE>
        <ECUC-CONTAINER-VALUE>
          <SHORT-NAME>PwmCh1</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{ch}</DEFINITION-REF>
          <PARAMETER-VALUES>
            <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{ch}/PwmChannelClass</DEFINITION-REF><VALUE>PWM_FIXED_PERIOD</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ch}/PwmChannelId</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ch}/PwmDutycycleDefault</DEFINITION-REF><VALUE>8192</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{ch}/PwmIdleState</DEFINITION-REF><VALUE>PWM_HIGH</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">{ch}/PwmPeriodDefault</DEFINITION-REF><VALUE>0.002</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{ch}/PwmPolarity</DEFINITION-REF><VALUE>PWM_LOW</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
          </PARAMETER-VALUES>
          <REFERENCE-VALUES>
            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{ch}/PwmMcuClockReferencePoint</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Mcu/Module/Clock/ClockReference</VALUE-REF></ECUC-REFERENCE-VALUE>
          </REFERENCE-VALUES>
        </ECUC-CONTAINER-VALUE>
      </SUB-CONTAINERS>
    </ECUC-CONTAINER-VALUE>
  </CONTAINERS>
</ECUC-MODULE-CONFIGURATION-VALUES>"#
    )
}

pub(crate) fn iohwab_module_xml(
    dio_in_ref: &str,
    adc_grp_ref: &str,
    adc_ch_idx: u16,
    pwm_ch_ref: &str,
    sr_ports: Option<(&str, &str, &str, &str)>,
) -> String {
    let io = "/AUTOSAR/EcucDefs/IoHwAb";
    let general = format!("{io}/IoHwAbGeneral");
    let cfg = format!("{io}/IoHwAbConfigSet");
    let dig = format!("{cfg}/IoHwAbDigitalSignal");
    let ana = format!("{cfg}/IoHwAbAnalogSignal");
    let pwm = format!("{cfg}/IoHwAbPwmSignal");
    let port_param = |parent: &str, name: Option<&str>| {
        name.map_or_else(String::new, |p| {
            format!(
                r#"<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-STRING-PARAM-DEF">{parent}/IoHwAbRtePortName</DEFINITION-REF><VALUE>{p}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#
            )
        })
    };
    let (p_in, p_out, p_ana, p_pwm) = match sr_ports {
        Some((a, b, c, d)) => (Some(a), Some(b), Some(c), Some(d)),
        None => (None, None, None, None),
    };
    format!(
        r#"<ECUC-MODULE-CONFIGURATION-VALUES>
  <SHORT-NAME>IoHwAb</SHORT-NAME>
  <DEFINITION-REF DEST="ECUC-MODULE-DEF">{io}</DEFINITION-REF>
  <IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT>
  <CONTAINERS>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>IoHwAbGeneral</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{general}</DEFINITION-REF>
      <PARAMETER-VALUES>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/IoHwAbDevErrorDetect</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
        <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{general}/IoHwAbVersionInfoApi</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
      </PARAMETER-VALUES>
    </ECUC-CONTAINER-VALUE>
    <ECUC-CONTAINER-VALUE>
      <SHORT-NAME>IoHwAbConfigSet</SHORT-NAME>
      <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{cfg}</DEFINITION-REF>
      <SUB-CONTAINERS>
        <ECUC-CONTAINER-VALUE>
          <SHORT-NAME>DigIn</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{dig}</DEFINITION-REF>
          <PARAMETER-VALUES>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{dig}/IoHwAbSignalId</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{dig}/IoHwAbDirection</DEFINITION-REF><VALUE>IOHWAB_INPUT</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{dig}/IoHwAbActiveLow</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            {}
          </PARAMETER-VALUES>
          <REFERENCE-VALUES>
            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{dig}/IoHwAbDioChannelRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{dio_in_ref}</VALUE-REF></ECUC-REFERENCE-VALUE>
          </REFERENCE-VALUES>
        </ECUC-CONTAINER-VALUE>
        <ECUC-CONTAINER-VALUE>
          <SHORT-NAME>DigOut</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{dig}</DEFINITION-REF>
          <PARAMETER-VALUES>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{dig}/IoHwAbSignalId</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{dig}/IoHwAbDirection</DEFINITION-REF><VALUE>IOHWAB_OUTPUT</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{dig}/IoHwAbActiveLow</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
          </PARAMETER-VALUES>
          <REFERENCE-VALUES>
            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{dig}/IoHwAbDioChannelRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Dio/DioConfig/PortA/ChOut1</VALUE-REF></ECUC-REFERENCE-VALUE>
          </REFERENCE-VALUES>
        </ECUC-CONTAINER-VALUE>
        <ECUC-CONTAINER-VALUE>
          <SHORT-NAME>DigOutSr</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{dig}</DEFINITION-REF>
          <PARAMETER-VALUES>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{dig}/IoHwAbSignalId</DEFINITION-REF><VALUE>2</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            <ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{dig}/IoHwAbDirection</DEFINITION-REF><VALUE>IOHWAB_OUTPUT</VALUE></ECUC-TEXTUAL-PARAM-VALUE>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{dig}/IoHwAbActiveLow</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            {}
          </PARAMETER-VALUES>
          <REFERENCE-VALUES>
            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{dig}/IoHwAbDioChannelRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Dio/DioConfig/PortA/ChOut2</VALUE-REF></ECUC-REFERENCE-VALUE>
          </REFERENCE-VALUES>
        </ECUC-CONTAINER-VALUE>
        <ECUC-CONTAINER-VALUE>
          <SHORT-NAME>AnaVolt</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{ana}</DEFINITION-REF>
          <PARAMETER-VALUES>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ana}/IoHwAbSignalId</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{ana}/IoHwAbAdcChannelIndex</DEFINITION-REF><VALUE>{adc_ch_idx}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            {}
          </PARAMETER-VALUES>
          <REFERENCE-VALUES>
            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{ana}/IoHwAbAdcGroupRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{adc_grp_ref}</VALUE-REF></ECUC-REFERENCE-VALUE>
          </REFERENCE-VALUES>
        </ECUC-CONTAINER-VALUE>
        <ECUC-CONTAINER-VALUE>
          <SHORT-NAME>PwmFan</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{pwm}</DEFINITION-REF>
          <PARAMETER-VALUES>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{pwm}/IoHwAbSignalId</DEFINITION-REF><VALUE>0</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
          </PARAMETER-VALUES>
          <REFERENCE-VALUES>
            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{pwm}/IoHwAbPwmChannelRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{pwm_ch_ref}</VALUE-REF></ECUC-REFERENCE-VALUE>
          </REFERENCE-VALUES>
        </ECUC-CONTAINER-VALUE>
        <ECUC-CONTAINER-VALUE>
          <SHORT-NAME>PwmAux</SHORT-NAME>
          <DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{pwm}</DEFINITION-REF>
          <PARAMETER-VALUES>
            <ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{pwm}/IoHwAbSignalId</DEFINITION-REF><VALUE>1</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
            {}
          </PARAMETER-VALUES>
          <REFERENCE-VALUES>
            <ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{pwm}/IoHwAbPwmChannelRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Pwm/PwmChannelConfigSet/PwmCh1</VALUE-REF></ECUC-REFERENCE-VALUE>
          </REFERENCE-VALUES>
        </ECUC-CONTAINER-VALUE>
      </SUB-CONTAINERS>
    </ECUC-CONTAINER-VALUE>
  </CONTAINERS>
</ECUC-MODULE-CONFIGURATION-VALUES>"#,
        port_param(&dig, p_in),
        port_param(&dig, p_out),
        port_param(&ana, p_ana),
        port_param(&pwm, p_pwm),
    )
}

fn base(name: &str, native: &str, size: u8) -> String {
    format!(
        r#"<SW-BASE-TYPE><SHORT-NAME>{name}</SHORT-NAME><CATEGORY>FIXED_LENGTH</CATEGORY><BASE-TYPE-SIZE>{size}</BASE-TYPE-SIZE><BASE-TYPE-ENCODING>NONE</BASE-TYPE-ENCODING><NATIVE-DECLARATION>{native}</NATIVE-DECLARATION></SW-BASE-TYPE>"#
    )
}

fn properties(base_ref: &str) -> String {
    format!(
        r#"<SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><BASE-TYPE-REF DEST="SW-BASE-TYPE">{base_ref}</BASE-TYPE-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS>"#
    )
}

fn bsw_arg(name: &str, base_ref: &str, direction: &str) -> String {
    format!(
        "<SW-SERVICE-ARG><SHORT-NAME>{name}</SHORT-NAME><CATEGORY>VALUE</CATEGORY><DIRECTION>{direction}</DIRECTION>{}</SW-SERVICE-ARG>",
        properties(base_ref)
    )
}

struct CsOp {
    name: &'static str,
    // (arg_name, cs_impl_type_path, bsw_base_ref, direction)
    args: &'static [(&'static str, &'static str, &'static str, &'static str)],
}

struct CsService {
    interface: &'static str,
    port: &'static str,
    signal_id: u16,
    ops: &'static [CsOp],
}

const CS_SERVICES: &[CsService] = &[
    CsService {
        interface: "IoHwAb_DigitalIn",
        port: "CsDigIn",
        signal_id: 0,
        ops: &[CsOp {
            name: "ReadDigital",
            args: &[("Level", "/Types/uint8", "/AUTOSAR_IoHwAb/LevelPtr", "OUT")],
        }],
    },
    CsService {
        interface: "IoHwAb_DigitalOut",
        port: "CsDigOut",
        signal_id: 1,
        ops: &[CsOp {
            name: "WriteDigital",
            args: &[("Level", "/Types/uint8", "/AUTOSAR_IoHwAb/Level", "IN")],
        }],
    },
    CsService {
        interface: "IoHwAb_AnalogIn",
        port: "CsAnaVolt",
        signal_id: 0,
        ops: &[CsOp {
            name: "ReadAnalog",
            args: &[(
                "Value",
                "/IoHwAbServices/uint16",
                "/AUTOSAR_IoHwAb/AnalogValPtr",
                "OUT",
            )],
        }],
    },
    CsService {
        interface: "IoHwAb_PwmOut",
        port: "CsPwmFan",
        signal_id: 0,
        ops: &[
            CsOp {
                name: "SetPwmDuty",
                args: &[(
                    "DutyCycle",
                    "/IoHwAbServices/uint16",
                    "/AUTOSAR_IoHwAb/DutyCycle",
                    "IN",
                )],
            },
            CsOp {
                name: "SetPwmPeriodAndDuty",
                args: &[
                    ("Period", "/Types/uint32", "/AUTOSAR_IoHwAb/Period", "IN"),
                    (
                        "DutyCycle",
                        "/IoHwAbServices/uint16",
                        "/AUTOSAR_IoHwAb/DutyCycle",
                        "IN",
                    ),
                ],
            },
            CsOp {
                name: "SetPwmOutputToIdle",
                args: &[],
            },
        ],
    },
];

/// Wires the standard `SERVICE-SW-COMPONENT-TYPE` `/IoHwAbServices/IoHwAb` with BOTH
/// C/S ports (via `SWC-BSW-MAPPING` + `PORT-DEFINED-ARGUMENT-VALUE`) and S/R ports
/// (bridged by generated `IoHwAb_MainFunction`) to `/Application/Ingress`.
pub(crate) fn with_iohwab_services(mut sources: Vec<InputSource>) -> Vec<InputSource> {
    let mut bsw_entries = String::new();
    let mut bsw_refs = String::new();
    let mut bsw_entities = String::new();
    let mut port_options = String::new();
    let mut svc_events = String::new();
    let mut svc_runnables = String::new();
    let mut swc_bsw_mappings = String::new();
    let mut cs_interfaces = String::new();
    let mut svc_ports = String::new();
    let mut ingress_ports = String::new();
    let mut ingress_calls = String::new();
    let mut connectors = String::new();
    let mut rte_mappings = String::new();

    for service in CS_SERVICES {
        let iface = service.interface;
        let port = service.port;
        let mut operations = String::new();
        let mut servers = String::new();
        let mut clients = String::new();
        for op in service.ops {
            let symbol = format!("IoHwAb_{}", op.name);
            let entry_path = format!("/AUTOSAR_IoHwAb/BswModuleEntrys/{symbol}");
            let op_path = format!("/IoHwAbServices/{iface}/{}", op.name);
            let runnable_path = format!("/IoHwAbServices/IoHwAb/Behavior/{}", op.name);
            let mut bsw_args = bsw_arg("SignalId", "/AUTOSAR_IoHwAb/SignalId", "IN");
            let mut cs_args = String::new();
            for &(arg_name, ty_path, base_ref, dir) in op.args {
                bsw_args.push_str(&bsw_arg(arg_name, base_ref, dir));
                write!(
                    cs_args,
                    r#"<ARGUMENT-DATA-PROTOTYPE><SHORT-NAME>{arg_name}</SHORT-NAME><TYPE-TREF DEST="IMPLEMENTATION-DATA-TYPE">{ty_path}</TYPE-TREF><DIRECTION>{dir}</DIRECTION></ARGUMENT-DATA-PROTOTYPE>"#
                )
                .unwrap();
            }
            if !cs_args.is_empty() {
                cs_args = format!("<ARGUMENTS>{cs_args}</ARGUMENTS>");
            }
            write!(
                bsw_entries,
                r#"<BSW-MODULE-ENTRY><SHORT-NAME>{symbol}</SHORT-NAME><IS-REENTRANT>true</IS-REENTRANT><IS-SYNCHRONOUS>true</IS-SYNCHRONOUS><CALL-TYPE>REGULAR</CALL-TYPE><EXECUTION-CONTEXT>UNSPECIFIED</EXECUTION-CONTEXT><SW-SERVICE-IMPL-POLICY>STANDARD</SW-SERVICE-IMPL-POLICY><BSW-ENTRY-KIND>CONCRETE</BSW-ENTRY-KIND><RETURN-TYPE><SHORT-NAME>result</SHORT-NAME><CATEGORY>VALUE</CATEGORY>{}</RETURN-TYPE><ARGUMENTS>{bsw_args}</ARGUMENTS></BSW-MODULE-ENTRY>"#,
                properties("/SelectedBswTypes/Native1")
            )
            .unwrap();
            write!(
                bsw_refs,
                r#"<BSW-MODULE-ENTRY-REF-CONDITIONAL><BSW-MODULE-ENTRY-REF DEST="BSW-MODULE-ENTRY">{entry_path}</BSW-MODULE-ENTRY-REF></BSW-MODULE-ENTRY-REF-CONDITIONAL>"#
            )
            .unwrap();
            write!(
                bsw_entities,
                r#"<BSW-CALLED-ENTITY><SHORT-NAME>{symbol}Entity</SHORT-NAME><IMPLEMENTED-ENTRY-REF DEST="BSW-MODULE-ENTRY">{entry_path}</IMPLEMENTED-ENTRY-REF></BSW-CALLED-ENTITY>"#
            )
            .unwrap();
            write!(
                svc_runnables,
                r#"<RUNNABLE-ENTITY><SHORT-NAME>{}</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>true</CAN-BE-INVOKED-CONCURRENTLY><SYMBOL>{symbol}</SYMBOL></RUNNABLE-ENTITY>"#,
                op.name
            )
            .unwrap();
            write!(
                swc_bsw_mappings,
                r#"<SWC-BSW-RUNNABLE-MAPPING><BSW-ENTITY-REF DEST="BSW-CALLED-ENTITY">/AUTOSAR_IoHwAb/IoHwAb/Behavior/{symbol}Entity</BSW-ENTITY-REF><SWC-RUNNABLE-REF DEST="RUNNABLE-ENTITY">{runnable_path}</SWC-RUNNABLE-REF></SWC-BSW-RUNNABLE-MAPPING>"#
            )
            .unwrap();
            let err_refs = format!(
                r#"<POSSIBLE-ERROR-REF DEST="APPLICATION-ERROR">/IoHwAbServices/{iface}/E_OK</POSSIBLE-ERROR-REF><POSSIBLE-ERROR-REF DEST="APPLICATION-ERROR">/IoHwAbServices/{iface}/E_NOT_OK</POSSIBLE-ERROR-REF>"#
            );
            write!(
                operations,
                r#"<CLIENT-SERVER-OPERATION><SHORT-NAME>{}</SHORT-NAME>{cs_args}<POSSIBLE-ERROR-REFS>{err_refs}</POSSIBLE-ERROR-REFS></CLIENT-SERVER-OPERATION>"#,
                op.name
            )
            .unwrap();
            write!(
                servers,
                r#"<SERVER-COM-SPEC><OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{op_path}</OPERATION-REF><QUEUE-LENGTH>1</QUEUE-LENGTH></SERVER-COM-SPEC>"#
            )
            .unwrap();
            write!(
                clients,
                r#"<CLIENT-COM-SPEC><OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{op_path}</OPERATION-REF></CLIENT-COM-SPEC>"#
            )
            .unwrap();
            let p_path = format!("/IoHwAbServices/IoHwAb/{port}");
            let r_path = format!("/Application/Ingress/{port}");
            let ev_path = format!("/IoHwAbServices/IoHwAb/Behavior/Invoke{}", op.name);
            write!(
                svc_events,
                r#"<OPERATION-INVOKED-EVENT><SHORT-NAME>Invoke{}</SHORT-NAME><START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">{runnable_path}</START-ON-EVENT-REF><OPERATION-IREF><CONTEXT-P-PORT-REF DEST="P-PORT-PROTOTYPE">{p_path}</CONTEXT-P-PORT-REF><TARGET-PROVIDED-OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{op_path}</TARGET-PROVIDED-OPERATION-REF></OPERATION-IREF></OPERATION-INVOKED-EVENT>"#,
                op.name
            )
            .unwrap();
            write!(
                ingress_calls,
                r#"<SYNCHRONOUS-SERVER-CALL-POINT><SHORT-NAME>Call{}</SHORT-NAME><OPERATION-IREF><CONTEXT-R-PORT-REF DEST="R-PORT-PROTOTYPE">{r_path}</CONTEXT-R-PORT-REF><TARGET-REQUIRED-OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{op_path}</TARGET-REQUIRED-OPERATION-REF></OPERATION-IREF></SYNCHRONOUS-SERVER-CALL-POINT>"#,
                op.name
            )
            .unwrap();
            write!(
                rte_mappings,
                r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventIsMappedToTask</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventRef</DEFINITION-REF><VALUE-REF DEST="OPERATION-INVOKED-EVENT">{ev_path}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#,
                op.name
            )
            .unwrap();
        }
        write!(
            cs_interfaces,
            r#"<CLIENT-SERVER-INTERFACE><SHORT-NAME>{iface}</SHORT-NAME><IS-SERVICE>true</IS-SERVICE><OPERATIONS>{operations}</OPERATIONS><POSSIBLE-ERRORS><APPLICATION-ERROR><SHORT-NAME>E_OK</SHORT-NAME><ERROR-CODE>0</ERROR-CODE></APPLICATION-ERROR><APPLICATION-ERROR><SHORT-NAME>E_NOT_OK</SHORT-NAME><ERROR-CODE>1</ERROR-CODE></APPLICATION-ERROR></POSSIBLE-ERRORS></CLIENT-SERVER-INTERFACE>"#
        )
        .unwrap();
        let p_path = format!("/IoHwAbServices/IoHwAb/{port}");
        let r_path = format!("/Application/Ingress/{port}");
        write!(
            port_options,
            r#"<PORT-API-OPTION><PORT-ARG-VALUES><PORT-DEFINED-ARGUMENT-VALUE><VALUE><NUMERICAL-VALUE-SPECIFICATION><VALUE>{}</VALUE></NUMERICAL-VALUE-SPECIFICATION></VALUE><VALUE-TYPE-TREF DEST="IMPLEMENTATION-DATA-TYPE">/IoHwAbServices/uint16</VALUE-TYPE-TREF></PORT-DEFINED-ARGUMENT-VALUE></PORT-ARG-VALUES><PORT-REF DEST="P-PORT-PROTOTYPE">{p_path}</PORT-REF></PORT-API-OPTION>"#,
            service.signal_id
        )
        .unwrap();
        write!(
            svc_ports,
            r#"<P-PORT-PROTOTYPE><SHORT-NAME>{port}</SHORT-NAME><PROVIDED-COM-SPECS>{servers}</PROVIDED-COM-SPECS><PROVIDED-INTERFACE-TREF DEST="CLIENT-SERVER-INTERFACE">/IoHwAbServices/{iface}</PROVIDED-INTERFACE-TREF></P-PORT-PROTOTYPE>"#
        )
        .unwrap();
        write!(
            ingress_ports,
            r#"<R-PORT-PROTOTYPE><SHORT-NAME>{port}</SHORT-NAME><REQUIRED-COM-SPECS>{clients}</REQUIRED-COM-SPECS><REQUIRED-INTERFACE-TREF DEST="CLIENT-SERVER-INTERFACE">/IoHwAbServices/{iface}</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE>"#
        )
        .unwrap();
        write!(
            connectors,
            r#"<ASSEMBLY-SW-CONNECTOR><SHORT-NAME>IoHwAb_{port}</SHORT-NAME><PROVIDER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/IoHwAbService</CONTEXT-COMPONENT-REF><TARGET-P-PORT-REF DEST="P-PORT-PROTOTYPE">{p_path}</TARGET-P-PORT-REF></PROVIDER-IREF><REQUESTER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">/Application/Pipeline/IngressInstance</CONTEXT-COMPONENT-REF><TARGET-R-PORT-REF DEST="R-PORT-PROTOTYPE">{r_path}</TARGET-R-PORT-REF></REQUESTER-IREF></ASSEMBLY-SW-CONNECTOR>"#
        )
        .unwrap();
    }

    // S/R interfaces, ports, variable accesses, connectors, and IoHwAb_MainFunction timing event.
    let sr_app_types = r#"
<APPLICATION-PRIMITIVE-DATA-TYPE><SHORT-NAME>ApplicationUint8</SHORT-NAME><CATEGORY>VALUE</CATEGORY></APPLICATION-PRIMITIVE-DATA-TYPE>
<APPLICATION-PRIMITIVE-DATA-TYPE><SHORT-NAME>ApplicationUint16</SHORT-NAME><CATEGORY>VALUE</CATEGORY></APPLICATION-PRIMITIVE-DATA-TYPE>
<DATA-TYPE-MAPPING-SET><SHORT-NAME>IoHwAbTypes</SHORT-NAME><DATA-TYPE-MAPS>
<DATA-TYPE-MAP><APPLICATION-DATA-TYPE-REF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/IoHwAbServices/ApplicationUint8</APPLICATION-DATA-TYPE-REF><IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/uint8</IMPLEMENTATION-DATA-TYPE-REF></DATA-TYPE-MAP>
<DATA-TYPE-MAP><APPLICATION-DATA-TYPE-REF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/IoHwAbServices/ApplicationUint16</APPLICATION-DATA-TYPE-REF><IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/IoHwAbServices/uint16</IMPLEMENTATION-DATA-TYPE-REF></DATA-TYPE-MAP>
</DATA-TYPE-MAPS></DATA-TYPE-MAPPING-SET>"#;
    let sr_interfaces = r#"
<SENDER-RECEIVER-INTERFACE><SHORT-NAME>IoHwAb_LevelIf</SHORT-NAME><IS-SERVICE>true</IS-SERVICE><DATA-ELEMENTS><VARIABLE-DATA-PROTOTYPE><SHORT-NAME>Level</SHORT-NAME><TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/IoHwAbServices/ApplicationUint8</TYPE-TREF></VARIABLE-DATA-PROTOTYPE></DATA-ELEMENTS></SENDER-RECEIVER-INTERFACE>
<SENDER-RECEIVER-INTERFACE><SHORT-NAME>IoHwAb_AnalogIf</SHORT-NAME><IS-SERVICE>true</IS-SERVICE><DATA-ELEMENTS><VARIABLE-DATA-PROTOTYPE><SHORT-NAME>Value</SHORT-NAME><TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/IoHwAbServices/ApplicationUint16</TYPE-TREF></VARIABLE-DATA-PROTOTYPE></DATA-ELEMENTS></SENDER-RECEIVER-INTERFACE>
<SENDER-RECEIVER-INTERFACE><SHORT-NAME>IoHwAb_DutyIf</SHORT-NAME><IS-SERVICE>true</IS-SERVICE><DATA-ELEMENTS><VARIABLE-DATA-PROTOTYPE><SHORT-NAME>Duty</SHORT-NAME><TYPE-TREF DEST="APPLICATION-PRIMITIVE-DATA-TYPE">/IoHwAbServices/ApplicationUint16</TYPE-TREF></VARIABLE-DATA-PROTOTYPE></DATA-ELEMENTS></SENDER-RECEIVER-INTERFACE>"#;

    let sr_p_port = |port: &str, iface: &str, elem: &str| {
        format!(
            r#"<P-PORT-PROTOTYPE><SHORT-NAME>{port}</SHORT-NAME><PROVIDED-COM-SPECS><NONQUEUED-SENDER-COM-SPEC><DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/IoHwAbServices/{iface}/{elem}</DATA-ELEMENT-REF><INIT-VALUE><NUMERICAL-VALUE-SPECIFICATION><VALUE>0</VALUE></NUMERICAL-VALUE-SPECIFICATION></INIT-VALUE></NONQUEUED-SENDER-COM-SPEC></PROVIDED-COM-SPECS><PROVIDED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/IoHwAbServices/{iface}</PROVIDED-INTERFACE-TREF></P-PORT-PROTOTYPE>"#
        )
    };
    let sr_r_port = |port: &str, iface: &str, elem: &str| {
        format!(
            r#"<R-PORT-PROTOTYPE><SHORT-NAME>{port}</SHORT-NAME><REQUIRED-COM-SPECS><NONQUEUED-RECEIVER-COM-SPEC><DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/IoHwAbServices/{iface}/{elem}</DATA-ELEMENT-REF><ALIVE-TIMEOUT>0</ALIVE-TIMEOUT><HANDLE-NEVER-RECEIVED>false</HANDLE-NEVER-RECEIVED><HANDLE-TIMEOUT-TYPE>NONE</HANDLE-TIMEOUT-TYPE><INIT-VALUE><NUMERICAL-VALUE-SPECIFICATION><VALUE>0</VALUE></NUMERICAL-VALUE-SPECIFICATION></INIT-VALUE></NONQUEUED-RECEIVER-COM-SPEC></REQUIRED-COM-SPECS><REQUIRED-INTERFACE-TREF DEST="SENDER-RECEIVER-INTERFACE">/IoHwAbServices/{iface}</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE>"#
        )
    };
    let var_access = |short: &str, dest: &str, port_path: &str, elem_path: &str| {
        format!(
            r#"<VARIABLE-ACCESS><SHORT-NAME>{short}</SHORT-NAME><ACCESSED-VARIABLE><AUTOSAR-VARIABLE-IREF><PORT-PROTOTYPE-REF DEST="{dest}">{port_path}</PORT-PROTOTYPE-REF><TARGET-DATA-PROTOTYPE-REF DEST="VARIABLE-DATA-PROTOTYPE">{elem_path}</TARGET-DATA-PROTOTYPE-REF></AUTOSAR-VARIABLE-IREF></ACCESSED-VARIABLE></VARIABLE-ACCESS>"#
        )
    };

    // IoHwAb S/R ports: provides SrDigIn & SrAnaVolt, requires SrDigOut & SrPwmFan.
    svc_ports.push_str(&sr_p_port("SrDigIn", "IoHwAb_LevelIf", "Level"));
    svc_ports.push_str(&sr_r_port("SrDigOut", "IoHwAb_LevelIf", "Level"));
    svc_ports.push_str(&sr_p_port("SrAnaVolt", "IoHwAb_AnalogIf", "Value"));
    svc_ports.push_str(&sr_r_port("SrPwmFan", "IoHwAb_DutyIf", "Duty"));

    // Ingress S/R ports: requires SrDigIn & SrAnaVolt, provides SrDigOut & SrPwmFan.
    ingress_ports.push_str(&sr_r_port("SrDigIn", "IoHwAb_LevelIf", "Level"));
    ingress_ports.push_str(&sr_p_port("SrDigOut", "IoHwAb_LevelIf", "Level"));
    ingress_ports.push_str(&sr_r_port("SrAnaVolt", "IoHwAb_AnalogIf", "Value"));
    ingress_ports.push_str(&sr_p_port("SrPwmFan", "IoHwAb_DutyIf", "Duty"));

    let svc_rx_access = [
        var_access(
            "RSrDigOut",
            "R-PORT-PROTOTYPE",
            "/IoHwAbServices/IoHwAb/SrDigOut",
            "/IoHwAbServices/IoHwAb_LevelIf/Level",
        ),
        var_access(
            "RSrPwmFan",
            "R-PORT-PROTOTYPE",
            "/IoHwAbServices/IoHwAb/SrPwmFan",
            "/IoHwAbServices/IoHwAb_DutyIf/Duty",
        ),
    ]
    .concat();
    let svc_tx_access = [
        var_access(
            "PSrDigIn",
            "P-PORT-PROTOTYPE",
            "/IoHwAbServices/IoHwAb/SrDigIn",
            "/IoHwAbServices/IoHwAb_LevelIf/Level",
        ),
        var_access(
            "PSrAnaVolt",
            "P-PORT-PROTOTYPE",
            "/IoHwAbServices/IoHwAb/SrAnaVolt",
            "/IoHwAbServices/IoHwAb_AnalogIf/Value",
        ),
    ]
    .concat();
    svc_events.push_str(
        r#"<TIMING-EVENT><SHORT-NAME>IoHwAbMain10ms</SHORT-NAME><START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">/IoHwAbServices/IoHwAb/Behavior/MainFunction</START-ON-EVENT-REF><PERIOD>0.01</PERIOD></TIMING-EVENT>"#,
    );
    write!(
        svc_runnables,
        r#"<RUNNABLE-ENTITY><SHORT-NAME>MainFunction</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><DATA-RECEIVE-POINT-BY-ARGUMENTS>{svc_rx_access}</DATA-RECEIVE-POINT-BY-ARGUMENTS><DATA-SEND-POINTS>{svc_tx_access}</DATA-SEND-POINTS><SYMBOL>IoHwAb_MainFunction</SYMBOL></RUNNABLE-ENTITY>"#
    )
    .unwrap();
    rte_mappings.push_str(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>IoHwAbMain10ms</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventIsMappedToTask</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RtePositionInTask</DEFINITION-REF><VALUE>5</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventRef</DEFINITION-REF><VALUE-REF DEST="TIMING-EVENT">/IoHwAbServices/IoHwAb/Behavior/IoHwAbMain10ms</VALUE-REF></ECUC-REFERENCE-VALUE><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteMappedToTaskRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Task_Ecu</VALUE-REF></ECUC-REFERENCE-VALUE><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteUsedOsAlarmRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Alarm_App</VALUE-REF></ECUC-REFERENCE-VALUE><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteUsedOsEventRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Ev_App</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#,
    );

    // S/R assembly connectors between IoHwAbService and IngressInstance.
    for (name, prov_comp, prov_port, req_comp, req_port) in [
        (
            "IoHwAb_SrDigIn",
            "/Application/Pipeline/IoHwAbService",
            "/IoHwAbServices/IoHwAb/SrDigIn",
            "/Application/Pipeline/IngressInstance",
            "/Application/Ingress/SrDigIn",
        ),
        (
            "IoHwAb_SrAnaVolt",
            "/Application/Pipeline/IoHwAbService",
            "/IoHwAbServices/IoHwAb/SrAnaVolt",
            "/Application/Pipeline/IngressInstance",
            "/Application/Ingress/SrAnaVolt",
        ),
        (
            "IoHwAb_SrDigOut",
            "/Application/Pipeline/IngressInstance",
            "/Application/Ingress/SrDigOut",
            "/Application/Pipeline/IoHwAbService",
            "/IoHwAbServices/IoHwAb/SrDigOut",
        ),
        (
            "IoHwAb_SrPwmFan",
            "/Application/Pipeline/IngressInstance",
            "/Application/Ingress/SrPwmFan",
            "/Application/Pipeline/IoHwAbService",
            "/IoHwAbServices/IoHwAb/SrPwmFan",
        ),
    ] {
        write!(
            connectors,
            r#"<ASSEMBLY-SW-CONNECTOR><SHORT-NAME>{name}</SHORT-NAME><PROVIDER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">{prov_comp}</CONTEXT-COMPONENT-REF><TARGET-P-PORT-REF DEST="P-PORT-PROTOTYPE">{prov_port}</TARGET-P-PORT-REF></PROVIDER-IREF><REQUESTER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">{req_comp}</CONTEXT-COMPONENT-REF><TARGET-R-PORT-REF DEST="R-PORT-PROTOTYPE">{req_port}</TARGET-R-PORT-REF></REQUESTER-IREF></ASSEMBLY-SW-CONNECTOR>"#
        )
        .unwrap();
    }

    let iohwab_bsw_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd">
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>AUTOSAR_IoHwAb</SHORT-NAME>
      <ELEMENTS>
        {base_types}
        <BSW-MODULE-DESCRIPTION>
          <SHORT-NAME>IoHwAb</SHORT-NAME>
          <CATEGORY>BSW_MODULE</CATEGORY>
          <IMPLEMENTED-ENTRYS>{bsw_refs}</IMPLEMENTED-ENTRYS>
          <MODULE-ID>254</MODULE-ID>
          <INTERNAL-BEHAVIORS>
            <BSW-INTERNAL-BEHAVIOR>
              <SHORT-NAME>Behavior</SHORT-NAME>
              <ENTITYS>{bsw_entities}</ENTITYS>
            </BSW-INTERNAL-BEHAVIOR>
          </INTERNAL-BEHAVIORS>
        </BSW-MODULE-DESCRIPTION>
        <BSW-IMPLEMENTATION>
          <SHORT-NAME>IoHwAb_Implementation</SHORT-NAME>
          <PROGRAMMING-LANGUAGE>C</PROGRAMMING-LANGUAGE>
          <BEHAVIOR-REF DEST="BSW-INTERNAL-BEHAVIOR">/AUTOSAR_IoHwAb/IoHwAb/Behavior</BEHAVIOR-REF>
        </BSW-IMPLEMENTATION>
      </ELEMENTS>
      <AR-PACKAGES>
        <AR-PACKAGE>
          <SHORT-NAME>BswModuleEntrys</SHORT-NAME>
          <ELEMENTS>{bsw_entries}</ELEMENTS>
        </AR-PACKAGE>
      </AR-PACKAGES>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>"#,
        base_types = [
            base("SignalId", "IoHwAb_SignalIdType", 16),
            base("Level", "IoHwAb_LevelType", 8),
            base("LevelPtr", "IoHwAb_LevelType *", 64),
            base("AnalogValPtr", "IoHwAb_AnalogValueType *", 64),
            base("DutyCycle", "IoHwAb_DutyCycleType", 16),
            base("Period", "IoHwAb_PeriodType", 32),
            base("UInt16", "uint16", 16),
        ]
        .concat()
    );
    sources.push(InputSource::new("IoHwAb.arxml", iohwab_bsw_xml.into_bytes()).unwrap());

    let uint16_dt = format!(
        r#"<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>uint16</SHORT-NAME><CATEGORY>VALUE</CATEGORY>{}<TYPE-EMITTER>RTE</TYPE-EMITTER></IMPLEMENTATION-DATA-TYPE>"#,
        properties("/AUTOSAR_IoHwAb/UInt16")
    );
    let service_pkg = format!(
        r#"<AR-PACKAGE><SHORT-NAME>IoHwAbServices</SHORT-NAME><ELEMENTS>{uint16_dt}{sr_app_types}{cs_interfaces}{sr_interfaces}
<SERVICE-SW-COMPONENT-TYPE><SHORT-NAME>IoHwAb</SHORT-NAME><PORTS>{svc_ports}</PORTS><INTERNAL-BEHAVIORS><SWC-INTERNAL-BEHAVIOR><SHORT-NAME>Behavior</SHORT-NAME><DATA-TYPE-MAPPING-REFS><DATA-TYPE-MAPPING-REF DEST="DATA-TYPE-MAPPING-SET">/IoHwAbServices/IoHwAbTypes</DATA-TYPE-MAPPING-REF></DATA-TYPE-MAPPING-REFS><EVENTS>{svc_events}</EVENTS><PORT-API-OPTIONS>{port_options}</PORT-API-OPTIONS><RUNNABLES>{svc_runnables}</RUNNABLES><SUPPORTS-MULTIPLE-INSTANTIATION>false</SUPPORTS-MULTIPLE-INSTANTIATION></SWC-INTERNAL-BEHAVIOR></INTERNAL-BEHAVIORS></SERVICE-SW-COMPONENT-TYPE>
<SWC-IMPLEMENTATION><SHORT-NAME>IoHwAbImplementation</SHORT-NAME><PROGRAMMING-LANGUAGE>C</PROGRAMMING-LANGUAGE><BEHAVIOR-REF DEST="SWC-INTERNAL-BEHAVIOR">/IoHwAbServices/IoHwAb/Behavior</BEHAVIOR-REF></SWC-IMPLEMENTATION>
<SWC-BSW-MAPPING><SHORT-NAME>IoHwAbMethods</SHORT-NAME><BSW-BEHAVIOR-REF DEST="BSW-INTERNAL-BEHAVIOR">/AUTOSAR_IoHwAb/IoHwAb/Behavior</BSW-BEHAVIOR-REF><RUNNABLE-MAPPINGS>{swc_bsw_mappings}</RUNNABLE-MAPPINGS><SWC-BEHAVIOR-REF DEST="SWC-INTERNAL-BEHAVIOR">/IoHwAbServices/IoHwAb/Behavior</SWC-BEHAVIOR-REF></SWC-BSW-MAPPING>
</ELEMENTS></AR-PACKAGE>"#
    );
    change(
        &mut sources,
        "services.arxml",
        "<AR-PACKAGES>",
        &format!("<AR-PACKAGES>{service_pkg}"),
    );

    let ingress_rx = [
        var_access(
            "RSrDigIn",
            "R-PORT-PROTOTYPE",
            "/Application/Ingress/SrDigIn",
            "/IoHwAbServices/IoHwAb_LevelIf/Level",
        ),
        var_access(
            "RSrAnaVolt",
            "R-PORT-PROTOTYPE",
            "/Application/Ingress/SrAnaVolt",
            "/IoHwAbServices/IoHwAb_AnalogIf/Value",
        ),
    ]
    .concat();
    let ingress_tx = [
        var_access(
            "PSrDigOut",
            "P-PORT-PROTOTYPE",
            "/Application/Ingress/SrDigOut",
            "/IoHwAbServices/IoHwAb_LevelIf/Level",
        ),
        var_access(
            "PSrPwmFan",
            "P-PORT-PROTOTYPE",
            "/Application/Ingress/SrPwmFan",
            "/IoHwAbServices/IoHwAb_DutyIf/Duty",
        ),
    ]
    .concat();
    change(
        &mut sources,
        "ingress.arxml",
        "</PORTS>",
        &format!("{ingress_ports}</PORTS>"),
    );
    change(
        &mut sources,
        "ingress.arxml",
        "</DATA-TYPE-MAPPING-REFS>",
        r#"<DATA-TYPE-MAPPING-REF DEST="DATA-TYPE-MAPPING-SET">/IoHwAbServices/IoHwAbTypes</DATA-TYPE-MAPPING-REF></DATA-TYPE-MAPPING-REFS>"#,
    );
    xml_edit(
        &mut sources,
        "ingress.arxml",
        |node| named(node, "RUNNABLE-ENTITY", "Periodic"),
        |xml| {
            xml.replace(
                "</DATA-RECEIVE-POINT-BY-ARGUMENTS>",
                &format!("{ingress_rx}</DATA-RECEIVE-POINT-BY-ARGUMENTS>"),
            )
            .replace(
                "</DATA-SEND-POINTS>",
                &format!("{ingress_tx}</DATA-SEND-POINTS>"),
            )
            .replace(
                "<SYMBOL>",
                &format!("<SERVER-CALL-POINTS>{ingress_calls}</SERVER-CALL-POINTS><SYMBOL>"),
            )
        },
    );

    let dcm_proto = subtree(
        &sources,
        "composition.arxml",
        "SW-COMPONENT-PROTOTYPE",
        "DcmService",
    );
    let io_proto = dcm_proto
        .replace("DcmService", "IoHwAbService")
        .replace("/Services/IoHwAbService", "/IoHwAbServices/IoHwAb");
    change(
        &mut sources,
        "composition.arxml",
        &dcm_proto,
        &format!("{dcm_proto}{io_proto}"),
    );
    change(
        &mut sources,
        "composition.arxml",
        "</CONNECTORS>",
        &format!("{connectors}</CONNECTORS>"),
    );
    xml_edit(
        &mut sources,
        "extract.arxml",
        |node| {
            node.has_tag_name("COMPONENT-IREF")
                && node
                    .descendants()
                    .any(|child| child.text() == Some("/Application/Pipeline/DcmService"))
        },
        |xml| format!("{xml}{}", xml.replace("DcmService", "IoHwAbService")),
    );
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            node.has_tag_name("ECUC-INSTANCE-REFERENCE-VALUE")
                && node
                    .descendants()
                    .any(|child| child.text() == Some("/Application/Pipeline/DcmService"))
        },
        |xml| format!("{xml}{}", xml.replace("DcmService", "IoHwAbService")),
    );
    let dcm_inst = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "DcmService");
    let boundary = dcm_inst.find("<SUB-CONTAINERS>").unwrap();
    let io_inst = dcm_inst[..boundary].replace("DcmService", "IoHwAbService");
    change(
        &mut sources,
        "ecuc.arxml",
        &dcm_inst,
        &format!(
            "{dcm_inst}{io_inst}<SUB-CONTAINERS>{rte_mappings}</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>"
        ),
    );
    sources
}

pub(crate) fn full_io_stack_variant() -> Vec<InputSource> {
    let mut sources = counter_variant(false, 65535);
    insert_ecuc_module(&mut sources, &dio_module_xml(false));
    insert_ecuc_module(
        &mut sources,
        &adc_module_xml(false, false, false, "ADC_PRIORITY_NONE", "ADC_TRIGG_SRC_SW"),
    );
    insert_ecuc_module(
        &mut sources,
        &pwm_module_xml("PWM_VARIABLE_PERIOD", false, false),
    );
    insert_ecuc_module(
        &mut sources,
        &iohwab_module_xml(
            "/Configuration/Dio/DioConfig/PortA/ChIn0",
            "/Configuration/Adc/AdcConfigSet/Unit0/AdcGrp0",
            1,
            "/Configuration/Pwm/PwmChannelConfigSet/PwmCh0",
            Some(("SrDigIn", "SrDigOut", "SrAnaVolt", "SrPwmFan")),
        ),
    );
    with_iohwab_services(sources)
}
