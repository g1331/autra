use super::*;
use autosar_config_core::target::BuildTarget;

#[test]
fn persistence_emits_three_periodic_groups_and_rejects_bad_rom_layout() {
    let mut sources = crate::support::persistence::sources();
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let contract = plan.description().persistence.as_ref().unwrap();
    assert_eq!(contract.blocks.len(), 3);
    assert_eq!(contract.blocks[0].slot_b, Some(3));
    assert_eq!(plan.description().events.len(), 4);
    let scratch = Scratch::new();
    let _ = single_component_project_from(&scratch.0, BuildTarget::LinuxX64ControlledV1, &plan);
    parameter(&mut sources, "Redundant", "AutraNvMRomDefaultHex", "012");
    rejects_in_both(&sources, "NVM_CONFIGURATION");
}

#[test]
fn persistence_rejects_dataset_blocks_and_a_second_device() {
    for (parameter_name, value) in [
        // Rejects: ECUC_NvM_00062 => SWS_NvM_00559, 00006, 00144, 00444, 00445
        ("NvMBlockManagementType", "NVM_BLOCK_DATASET"),
        // Rejects: ECUC_NvM_00035 => ECUC_NvM_00035
        ("NvMNvramDeviceId", "1"),
    ] {
        let mut sources = crate::support::persistence::sources();
        parameter(&mut sources, "Redundant", parameter_name, value);
        super::single_component::rejected_at(
            &sources,
            "NVM_CONFIGURATION",
            "ecuc.arxml",
            "/Configuration/NvM/Redundant",
        );
    }
}
