//! Native E2E execution for generated EcuM, WdgM/WdgIf/Wdg, and CanTrcv stack.
use super::*;
use crate::support::ecum_wdg_cantrcv::full_stack_variant;
use crate::support::mainline::{build, single_component_project_into};

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn ecum_wdg_stack_and_cantrcv_run_end_to_end() {
    let scratch = Scratch::new();
    let project_dir = scratch.0.join("project");
    let plan = build(&full_stack_variant()).unwrap();
    single_component_project_into(&scratch.0, &project_dir, tooling::native_target(), &plan);
    let binary = os::build_ecu(
        &project_dir,
        &scratch.0.join("build"),
        "test",
        Some(&fixture("os/ecum_wdg_cantrcv_main.c")),
    );
    let output = os::run(&binary, &[]);
    assert!(
        output.contains("ecum_wdg_cantrcv_e2e: all 5 modules verified"),
        "{output}"
    );
}
