//! Native E2E execution for LDF-imported LIN stack (ComM <-> LinSM <-> LinIf <-> LinTrcv/Lin).
use super::*;
use crate::support::lin_stack::full_lin_stack_variant;
use crate::support::mainline::{build, single_component_project_from};

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn ldf_imported_lin_stack_comm_linsm_schedule_and_sleep_run_end_to_end() {
    let scratch = Scratch::new();
    let plan = build(&full_lin_stack_variant()).unwrap_or_else(|issues| panic!("{issues:#?}"));
    let (project_dir, _) =
        single_component_project_from(&scratch.0, tooling::native_target(), &plan);
    let binary = os::build_ecu(
        &project_dir,
        &scratch.0.join("build"),
        "test",
        Some(&fixture("os/lin_stack_main.c")),
    );
    let output = os::run(&binary, &[]);
    assert!(
        output.contains("lin_stack_e2e: LDF+ComM+LinSM+LinIf+LinTrcv+Lin verified"),
        "{output}"
    );
}
