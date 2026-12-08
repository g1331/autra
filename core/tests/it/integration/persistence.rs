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
