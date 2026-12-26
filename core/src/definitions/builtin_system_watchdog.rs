//! AUTOSAR CP R24-11 ECUC vocabulary for EcuM, WdgM, WdgIf, Wdg, and CanTrcv.

use super::{Author, ROOT, U8, U16};
use crate::message::LocalizedText;
use crate::project_model::ValueKind;

const ECUM_WAKEUP: &str = "EcuM/EcuMConfiguration/EcuMCommonConfiguration/EcuMWakeupSource";
const MCU_MODE: &str = "Mcu/McuModuleConfiguration/McuModeSettingConf";
const WDGM_SE: &str = "WdgM/WdgMGeneral/WdgMSupervisedEntity";
const WDGM_CP: &str = "WdgM/WdgMGeneral/WdgMSupervisedEntity/WdgMCheckpoint";

pub(super) fn populate(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    ecu_m(a)?;
    wdg(a)?;
    wdg_if(a)?;
    wdg_m(a)?;
    can_trcv(a)
}

fn ecu_m(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("EcuM", 0, Some(1))?;

    let general = "EcuM/EcuMGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(general, "EcuMDevErrorDetect EcuMVersionInfoApi", 1)?;
    a.default(general, "EcuMDevErrorDetect", "false");
    a.default(general, "EcuMVersionInfoApi", "false");
    a.floats(general, "EcuMMainFunctionPeriod", None, 1)?;

    let flex_general = "EcuM/EcuMFlexGeneral";
    a.container(flex_general, 0, Some(1))?;
    a.booleans(flex_general, "EcuMAlarmClockPresent", 1)?;
    a.booleans(
        flex_general,
        "EcuMModeHandling EcuMResetLoopDetection EcuMSetProgrammableInterrupts",
        0,
    )?;

    let cfg = "EcuM/EcuMConfiguration";
    a.container(cfg, 1, Some(1))?;

    let common = "EcuM/EcuMConfiguration/EcuMCommonConfiguration";
    a.container(common, 1, Some(1))?;
    a.booleans(common, "EcuMIgnoreWakeupEvValOffPreOS", 1)?;
    a.default(common, "EcuMIgnoreWakeupEvValOffPreOS", "false");
    a.reference(common, "EcuMDefaultAppMode", "Os/OsAppMode", 1, Some(1))?;
    a.reference(common, "EcuMOSResource", "Os/OsResource", 1, None)?;

    let target = format!("{common}/EcuMDefaultShutdownTarget");
    a.container(&target, 1, Some(1))?;
    a.enumeration(
        &target,
        "EcuMDefaultShutdownTarget",
        "EcuMShutdownTargetOff EcuMShutdownTargetReset EcuMShutdownTargetSleep",
        1,
    )?;
    // The selected target requires its own mode in inspect_default_target.
    // The supported profile permits omitting unused references.
    a.reference(
        &target,
        "EcuMDefaultResetModeRef",
        "EcuM/EcuMConfiguration/EcuMFlexConfiguration/EcuMResetMode",
        0,
        Some(1),
    )?;
    a.reference(
        &target,
        "EcuMDefaultSleepModeRef",
        "EcuM/EcuMConfiguration/EcuMCommonConfiguration/EcuMSleepMode",
        0,
        Some(1),
    )?;

    let sleep = format!("{common}/EcuMSleepMode");
    a.container(&sleep, 1, Some(256))?;
    a.integers(&sleep, "EcuMSleepModeId", "0", U8, 1)?;
    a.booleans(&sleep, "EcuMSleepModeSuspend", 1)?;
    a.reference(&sleep, "EcuMSleepModeMcuModeRef", MCU_MODE, 1, Some(1))?;
    a.reference(&sleep, "EcuMWakeupSourceMask", ECUM_WAKEUP, 1, None)?;

    a.container(ECUM_WAKEUP, 1, Some(32))?;
    a.floats(ECUM_WAKEUP, "EcuMCheckWakeupTimeout", Some("10"), 0)?;
    a.default(ECUM_WAKEUP, "EcuMCheckWakeupTimeout", "0");
    a.floats(ECUM_WAKEUP, "EcuMValidationTimeout", None, 0)?;
    a.integers(ECUM_WAKEUP, "EcuMWakeupSourceId", "5", "31", 1)?;
    a.booleans(ECUM_WAKEUP, "EcuMWakeupSourcePolling", 1)?;
    a.reference(
        ECUM_WAKEUP,
        "EcuMComMChannelRef",
        "ComM/ComMConfigSet/ComMChannel",
        0,
        None,
    )?;
    a.reference(
        ECUM_WAKEUP,
        "EcuMResetReasonRef",
        "Mcu/McuPublishedInformation/McuResetReasonConf",
        0,
        None,
    )?;

    let flex = "EcuM/EcuMConfiguration/EcuMFlexConfiguration";
    a.container(flex, 0, Some(1))?;
    a.reference(flex, "EcuMNormalMcuModeRef", MCU_MODE, 1, Some(1))?;

    let user = format!("{flex}/EcuMFlexUserConfig");
    a.container(&user, 1, Some(256))?;
    a.integers(&user, "EcuMFlexUser", "0", U8, 1)?;

    let godown = format!("{flex}/EcuMGoDownAllowedUsers");
    a.container(&godown, 0, Some(1))?;
    a.reference(&godown, "EcuMGoDownAllowedUserRef", &user, 1, None)?;

    let reset = format!("{flex}/EcuMResetMode");
    a.container(&reset, 1, Some(256))?;
    a.integers(&reset, "EcuMResetModeId", "0", U8, 1)?;

    let cause = format!("{flex}/EcuMShutdownCause");
    a.container(&cause, 1, Some(256))?;
    a.integers(&cause, "EcuMShutdownCauseId", "0", U8, 1)
}

fn wdg(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("Wdg", 0, None)?;

    let general = "Wdg/WdgGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "WdgDevErrorDetect WdgDisableAllowed WdgVersionInfoApi",
        1,
    )?;
    a.default(general, "WdgDevErrorDetect", "false");
    a.default(general, "WdgVersionInfoApi", "false");
    a.integers(general, "WdgIndex", "0", U8, 1)?;
    a.floats(
        general,
        "WdgInitialTimeout WdgMaxTimeout",
        Some("65.535"),
        1,
    )?;
    a.enumeration(general, "WdgRunArea", "RAM ROM", 1)?;

    let pub_info = "Wdg/WdgPublishedInformation";
    a.container(pub_info, 1, Some(1))?;
    a.enumeration(
        pub_info,
        "WdgTriggerMode",
        "WDG_BOTH WDG_TOGGLE WDG_WINDOW",
        1,
    )?;

    let settings = "Wdg/WdgSettingsConfig";
    a.container(settings, 1, Some(1))?;
    a.enumeration(
        settings,
        "WdgDefaultMode",
        "WDGIF_FAST_MODE WDGIF_OFF_MODE WDGIF_SLOW_MODE",
        1,
    )?;
    a.container("Wdg/WdgSettingsConfig/WdgSettingsFast", 1, Some(1))?;
    a.container("Wdg/WdgSettingsConfig/WdgSettingsOff", 1, Some(1))?;
    a.container("Wdg/WdgSettingsConfig/WdgSettingsSlow", 1, Some(1))
}

fn wdg_if(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("WdgIf", 0, Some(1))?;

    let general = "WdgIf/WdgIfGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(general, "WdgIfDevErrorDetect WdgIfVersionInfoApi", 1)?;
    a.default(general, "WdgIfDevErrorDetect", "false");
    a.default(general, "WdgIfVersionInfoApi", "false");

    let device = "WdgIf/WdgIfDevice";
    a.container(device, 1, None)?;
    a.integers(device, "WdgIfDeviceIndex", "0", U8, 1)?;
    a.reference(device, "WdgIfDriverRef", "Wdg/WdgGeneral", 1, Some(1))
}

fn wdg_m(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("WdgM", 0, Some(1))?;

    let general = "WdgM/WdgMGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "WdgMDevErrorDetect WdgMEnableTimeoutDetection WdgMVersionInfoApi",
        1,
    )?;
    a.default(general, "WdgMDevErrorDetect", "false");
    a.default(general, "WdgMEnableTimeoutDetection", "false");
    a.default(general, "WdgMVersionInfoApi", "false");
    a.booleans(general, "WdgMImmediateReset WdgMOffModeEnabled", 0)?;
    a.enumeration(
        general,
        "WdgMSwClusterSupport",
        "DISABLE_SW_CLUSTER_SUPPORT ENABLE_SW_CLUSTER_SUPPORT",
        0,
    )?;
    a.default(
        general,
        "WdgMSwClusterSupport",
        "DISABLE_SW_CLUSTER_SUPPORT",
    );

    a.container(WDGM_SE, 0, Some(65535))?;
    a.integers(WDGM_SE, "WdgMSupervisedEntityId", "0", U16, 1)?;
    a.reference(
        WDGM_SE,
        "WdgMInternalCheckpointInitialRef",
        WDGM_CP,
        0,
        Some(65535),
    )?;
    a.reference(
        WDGM_SE,
        "WdgMInternallCheckpointFinalRef",
        WDGM_CP,
        0,
        Some(65535),
    )?;
    a.reference(WDGM_SE, "WdgMOSCounter", "Os/OsCounter", 0, Some(1))?;

    a.container(WDGM_CP, 1, Some(65535))?;
    a.integers(WDGM_CP, "WdgMCheckpointId", "0", U16, 1)?;

    let int_tr = format!("{WDGM_SE}/WdgMInternalTransition");
    a.container(&int_tr, 0, Some(65535))?;
    a.reference(
        &int_tr,
        "WdgMInternalTransitionSourceRef",
        WDGM_CP,
        1,
        Some(1),
    )?;
    a.reference(
        &int_tr,
        "WdgMInternalTransitionDestRef",
        WDGM_CP,
        1,
        Some(1),
    )?;

    let wdg_ref = "WdgM/WdgMGeneral/WdgMWatchdog";
    a.container(wdg_ref, 0, Some(255))?;
    a.field(wdg_ref, "WdgMWatchdogName", ValueKind::String, 1)?;
    a.reference(
        wdg_ref,
        "WdgMWatchdogDeviceRef",
        "WdgIf/WdgIfDevice",
        1,
        Some(1),
    )?;

    let cfg_set = "WdgM/WdgMConfigSet";
    let mode = "WdgM/WdgMConfigSet/WdgMMode";
    a.container(cfg_set, 1, Some(1))?;
    a.container(mode, 1, Some(255))?;
    a.reference(cfg_set, "WdgMInitialMode", mode, 1, Some(1))?;
    a.integers(mode, "WdgMExpiredSupervisionCycleTol", "0", U16, 1)?;
    a.integers(mode, "WdgMModeId", "0", U8, 1)?;

    let alive = format!("{mode}/WdgMAliveSupervision");
    a.container(&alive, 0, Some(65535))?;
    a.integers(&alive, "WdgMExpectedAliveIndications", "0", U16, 1)?;
    a.integers(&alive, "WdgMMaxMargin WdgMMinMargin", "0", U8, 1)?;
    a.integers(&alive, "WdgMSupervisionReferenceCycle", "1", U16, 1)?;
    a.reference(
        &alive,
        "WdgMAliveSupervisionCheckpointRef",
        WDGM_CP,
        1,
        Some(1),
    )?;

    let deadline = format!("{mode}/WdgMDeadlineSupervision");
    a.container(&deadline, 0, Some(65535))?;
    a.floats(&deadline, "WdgMDeadlineMax WdgMDeadlineMin", None, 1)?;
    a.reference(&deadline, "WdgMDeadlineStartRef", WDGM_CP, 1, Some(1))?;
    a.reference(&deadline, "WdgMDeadlineStopRef", WDGM_CP, 1, Some(1))?;

    let ext_log = format!("{mode}/WdgMExternalLogicalSupervision");
    a.container(&ext_log, 0, Some(65535))?;
    for name in [
        "WdgMExternalCheckpointInitialRef",
        "WdgMExternalCheckpointFinalRef",
    ] {
        a.reference(&ext_log, name, WDGM_CP, 1, Some(65535))?;
        a.entry_mut(&format!("{ROOT}{ext_log}/{name}"))?
            .element_kind = "ECUC-CHOICE-REFERENCE-DEF".into();
    }
    let ext_tr = format!("{ext_log}/WdgMExternalTransition");
    a.container(&ext_tr, 0, Some(65535))?;
    a.reference(
        &ext_tr,
        "WdgMExternalTransitionSourceRef",
        WDGM_CP,
        1,
        Some(1),
    )?;
    a.reference(
        &ext_tr,
        "WdgMExternalTransitionDestRef",
        WDGM_CP,
        1,
        Some(1),
    )?;

    let local = format!("{mode}/WdgMLocalStatusParams");
    a.container(&local, 0, Some(65535))?;
    a.integers(&local, "WdgMFailedAliveSupervisionRefCycleTol", "0", U8, 1)?;
    a.reference(
        &local,
        "WdgMLocalStatusSupervisedEntityRef",
        WDGM_SE,
        1,
        Some(1),
    )?;

    let trigger = format!("{mode}/WdgMTrigger");
    a.container(&trigger, 0, Some(255))?;
    a.integers(&trigger, "WdgMTriggerConditionValue", "1", U16, 1)?;
    a.enumeration(
        &trigger,
        "WdgMWatchdogMode",
        "WDGIF_FAST_MODE WDGIF_OFF_MODE WDGIF_SLOW_MODE",
        1,
    )?;
    a.reference(&trigger, "WdgMTriggerWatchdogRef", wdg_ref, 1, Some(1))
}

fn can_trcv(a: &mut Author<'_>) -> Result<(), LocalizedText> {
    a.container("CanTrcv", 0, None)?;

    let general = "CanTrcv/CanTrcvGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(general, "CanTrcvDevErrorDetect CanTrcvVersionInfoApi", 1)?;
    a.default(general, "CanTrcvDevErrorDetect", "false");
    a.default(general, "CanTrcvVersionInfoApi", "false");
    a.integers(general, "CanTrcvIndex", "0", U8, 1)?;
    a.floats(general, "CanTrcvMainFunctionPeriod", None, 0)?;
    a.enumeration(
        general,
        "CanTrcvWakeUpSupport",
        "CANTRCV_WAKEUP_BY_POLLING CANTRCV_WAKEUP_NOT_SUPPORTED",
        1,
    )?;

    let cfg_set = "CanTrcv/CanTrcvConfigSet";
    a.container(cfg_set, 1, Some(1))?;
    let channel = "CanTrcv/CanTrcvConfigSet/CanTrcvChannel";
    a.container(channel, 1, None)?;
    a.integers(channel, "CanTrcvChannelId", "0", U8, 1)?;
    a.booleans(
        channel,
        "CanTrcvChannelUsed CanTrcvControlsPowerSupply CanTrcvHwPnSupport",
        1,
    )?;
    a.default(channel, "CanTrcvChannelUsed", "true");
    a.default(channel, "CanTrcvControlsPowerSupply", "false");
    a.default(channel, "CanTrcvHwPnSupport", "false");
    a.enumeration(
        channel,
        "CanTrcvInitState",
        "CANTRCV_OP_MODE_SLEEP CANTRCV_OP_MODE_STANDBY",
        1,
    )?;
    a.integers(channel, "CanTrcvMaxBaudrate", "0", "20000", 1)?;
    a.booleans(channel, "CanTrcvWakeupByBusUsed", 0)?;
    a.default(channel, "CanTrcvWakeupByBusUsed", "false");
    a.reference(channel, "CanTrcvWakeupSourceRef", ECUM_WAKEUP, 0, Some(1))
}
