use super::*;
use autosar_config_core::target::BuildTarget;

#[test]
fn dem_refuses_nonvolatile_debounce_counter_storage() {
    let mut sources = crate::support::dem::sources();
    // Rejects: ECUC_Dem_00791 => SWS_Dem_00674–00676
    parameter(
        &mut sources,
        "DebounceClass",
        "DemDebounceCounterStorage",
        "true",
    );
    let issues = build(&sources).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "DEM_DEBOUNCE_CONFIGURATION"
                && issue
                    .object
                    .as_deref()
                    .is_some_and(|path| path.ends_with("/Dem/Config/DebounceClass"))),
        "{issues:?}"
    );
}

#[test]
fn dem_refuses_the_optional_version_info_api() {
    let mut sources = crate::support::dem::sources();
    // Rejects: ECUC_Dem_00721 => SWS_Dem_00177
    parameter(&mut sources, "General", "DemVersionInfoApi", "true");
    let issues = build(&sources).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "DEM_RUNTIME_PROFILE"
                && issue
                    .object
                    .as_deref()
                    .is_some_and(|path| path.ends_with("/Dem/General"))),
        "{issues:?}"
    );
}

#[test]
fn dem_configuration_is_resolved_before_emission() {
    let sources = crate::support::dem::sources();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let config = plan.description().dem.as_ref().unwrap();
    assert_eq!(config.block_id, 2);
    assert_eq!(config.events.len(), 2);
    assert_eq!(config.events[0].dtc, 0x12_34_56);
    assert_eq!(config.events[0].confirmation, 2);
    assert_eq!(config.events[0].conditions, [0]);
    assert!(config.events[0].immediate);
    assert!(!config.events[1].immediate);
    let scratch = Scratch::new();
    let (project, _) =
        single_component_project_from(&scratch.0, BuildTarget::LinuxX64ControlledV1, &plan);
    let rte = std::fs::read_to_string(project.join("generated/src/Rte.c")).unwrap();
    for (operation, handle) in [
        ("SetEventStatus", "(Dem_EventIdType)1U"),
        ("SetEnableCondition", "(uint8)3U"),
        ("RestartOperationCycle", "(uint8)0U"),
    ] {
        assert!(
            rte.contains(&format!("Dem_{operation}({handle}")),
            "{operation}"
        );
    }
    for (owner, name, value, expected, subject) in [
        (
            "ShutdownMonitor",
            "DemEventId",
            "1",
            "DEM_DUPLICATE_OR_INVALID_EVENT_ID",
            "/Dem/Config/ShutdownMonitor",
        ),
        (
            "Deferred",
            "DemDtcValue",
            "1193046",
            "DEM_DUPLICATE_OR_INVALID_DTC",
            "/Dem/Config/Deferred",
        ),
    ] {
        let mut invalid = sources.clone();
        parameter(&mut invalid, owner, name, value);
        let issues = build(&invalid).err().unwrap();
        assert!(
            issues.iter().any(|issue| issue.code == expected
                && issue
                    .object
                    .as_deref()
                    .is_some_and(|path| path.ends_with(subject))),
            "{issues:?}"
        );
    }
    let mut invalid = sources.clone();
    change(
        &mut invalid,
        "ecuc.arxml",
        ">/Configuration/NvM/Redundant<",
        ">/Configuration/NvM/Missing<",
    );
    let issues = build(&invalid).err().unwrap();
    assert!(
        issues
            .iter()
            .any(|issue| issue.code == "DEM_NVM_BLOCK_REFERENCE"
                || issue
                    .object
                    .as_deref()
                    .is_some_and(|path| path.contains("/Dem/General/Storage"))),
        "{issues:?}"
    );
}
