//! Generates the mainline projects that static analysis and CI check.
use autosar_config_core::Workspace;
use autosar_config_core::prepared::prepare_ecu_project_for_workspace;
use autosar_config_core::target::BuildTarget;
use std::fs;
use std::path::Path;

use super::packages;

/// Writes every analysis sample into the new directory `output`, one
/// subdirectory per sample, using `scratch` for the live projects.
pub(crate) fn generate(output: &Path, scratch: &super::workspace::Scratch) {
    fs::create_dir_all(output).unwrap();
    let target = if cfg!(windows) {
        BuildTarget::WindowsX64ControlledV1
    } else {
        BuildTarget::LinuxX64ControlledV1
    };
    super::production_can::generate(
        &output.join("production-can"),
        &scratch.0.join("production-can-source"),
        target,
    );
    super::production_can::generate_client(
        &output.join("host-cantp"),
        &scratch.0.join("host-cantp-source"),
        target,
        true,
        true,
    );
    for user in [false, true] {
        let case = if user {
            "user-application"
        } else {
            "standard-ecu"
        };
        let live = scratch.0.join(case);
        let preview =
            Workspace::preview_project_creation(&live, "Application", "standard-ecu").unwrap();
        let mut workspace = Workspace::create_project_previewed(&preview).unwrap();
        let initialization = workspace.preview_application_initialization().unwrap();
        workspace
            .initialize_application_previewed(&initialization)
            .unwrap();
        if user {
            let application = workspace.generation_snapshot().unwrap().applications[0].clone();
            let original = String::from_utf8(application.bytes).unwrap();
            let changed = original.replace(
                "Data[3] = (uint8)committed;",
                "Data[3] = (uint8)(committed + 1u);",
            );
            assert_ne!(original, changed);
            fs::write(application.disk_path, changed).unwrap();
            workspace = Workspace::open_project_manifest(
                &live.join("Application.autra"),
                &scratch.0.join("cache"),
            )
            .unwrap();
        }
        let plan = workspace.saved_integration_plan().unwrap();
        prepare_ecu_project_for_workspace(&workspace, &plan, target, true)
            .unwrap()
            .generate(&output.join(case))
            .unwrap();
    }
    let mut sources = super::mainline::inputs();
    super::mainline::configure_crc(
        &mut sources,
        &[
            ("Crc8Mode", "CRC_8_RUNTIME"),
            ("Crc8H2FMode", "CRC_8H2F_RUNTIME"),
            ("Crc16Mode", "CRC_16_RUNTIME"),
            ("Crc16ARCMode", "CRC_16_ARC_RUNTIME"),
            ("Crc32Mode", "CRC_32_RUNTIME"),
            ("Crc32P4Mode", "CRC_32P4_RUNTIME"),
            ("Crc32P76Mode", "CRC_32P76_RUNTIME"),
            ("Crc64Mode", "CRC_64_RUNTIME"),
        ],
    );
    // Exercise the supported non-default communication widths through the same
    // delivered programs and imported application sources as the normal pipeline.
    super::mainline::parameter(&mut sources, "Pdus", "PduIdTypeEnum", "UINT8");
    super::mainline::parameter(&mut sources, "Pdus", "PduLengthTypeEnum", "UINT32");
    let plan = super::mainline::build(&sources).unwrap();
    let applications = pipeline_applications(&plan);
    let live = scratch.0.join("author");
    let mut workspace = super::mainline::live_pipeline_workspace(&live, &sources);
    let manifest_path = live.join("workbench-project.json");
    let preview = workspace.preview_application_initialization().unwrap();
    workspace
        .initialize_application_previewed(&preview)
        .unwrap();
    for (slot, application) in plan
        .application_slot_descriptors()
        .unwrap()
        .iter()
        .zip(&applications)
    {
        fs::copy(&application.path, live.join(&slot.source_paths[0])).unwrap();
    }
    let workspace =
        Workspace::open_project_manifest(&manifest_path, &scratch.0.join("cache")).unwrap();
    let plan = workspace.saved_integration_plan().unwrap();
    let original = scratch.0.join("author-package");
    prepare_ecu_project_for_workspace(&workspace, &plan, target, true)
        .unwrap()
        .generate(&original)
        .unwrap();
    let package = scratch.0.join("moved-package");
    fs::rename(&original, &package).unwrap();
    fs::remove_dir_all(&live).unwrap();
    assert!(!original.exists() && !live.exists());
    let imported = autosar_config_core::generator::delivery::open_handoff(
        &package,
        &scratch.0.join("received"),
        &autosar_config_core::definitions::DefinitionCatalog::builtin().unwrap(),
    )
    .unwrap();
    let plan = imported.workspace.saved_integration_plan().unwrap();
    let regenerated = output.join("component-pipeline");
    prepare_ecu_project_for_workspace(&imported.workspace, &plan, target, true)
        .unwrap()
        .generate(&regenerated)
        .unwrap();
    assert_eq!(packages::payload(&package), packages::payload(&regenerated));
    // Without application DIDs or diagnostic routes the PduR, RTE and SchM
    // configuration takes its no-diagnostic branches, which no other sample reaches.
    let mut sources = super::mainline::sources_without_application_did(false);
    super::mainline::parameter(&mut sources, "Pdus", "PduIdTypeEnum", "UINT8");
    super::mainline::parameter(&mut sources, "Pdus", "PduLengthTypeEnum", "UINT8");
    let plan = super::mainline::build(&sources).unwrap();
    assert!(plan.description().diagnostic_transport.is_none());
    autosar_config_core::prepare_ecu_project_with_applications(
        &plan,
        target,
        &pipeline_applications(&plan),
    )
    .unwrap()
    .generate(&output.join("no-diagnostic"))
    .unwrap();
    let plan = super::mainline::build(&super::nm::xcp_sources(false)).unwrap();
    super::mainline::single_component_project_into(
        &scratch.0,
        &output.join("host-xcp"),
        target,
        &plan,
    );
    let plan = super::mainline::build(&super::persistence::sources()).unwrap();
    super::mainline::single_component_project_into(
        &scratch.0,
        &output.join("host-persistence"),
        target,
        &plan,
    );
    let plan = super::mainline::build(&super::dem::with_fim(super::dem::sources())).unwrap();
    super::mainline::single_component_project_into(
        &scratch.0,
        &output.join("host-dem"),
        target,
        &plan,
    );
    let plan = super::mainline::build(&super::uds::snapshot_records(
        super::uds::deadline_sources("1"),
        "2",
    ))
    .unwrap();
    autosar_config_core::prepare_ecu_project_with_applications(
        &plan,
        target,
        &[super::uds::application()],
    )
    .unwrap()
    .generate(&output.join("host-uds"))
    .unwrap();
    let plan = super::mainline::build(&super::uds::control_sources()).unwrap();
    autosar_config_core::prepare_ecu_project_with_applications(
        &plan,
        target,
        &[super::uds::application()],
    )
    .unwrap()
    .generate(&output.join("host-control"))
    .unwrap();
    let plan = super::mainline::build(&super::nm::cansm_services(true)).unwrap();
    super::mainline::single_component_project_into(
        &scratch.0,
        &output.join("host-nm"),
        target,
        &plan,
    );
    super::os_variants::sc1_tasks_project(&scratch.0.join("sc1-tasks"), target)
        .generate(&output.join("sc1-tasks"))
        .unwrap();
    super::os_variants::sc1_timing_project(&scratch.0.join("sc1-timing"), target)
        .generate(&output.join("sc1-timing"))
        .unwrap();
    super::os_variants::sc1_isr_project(&scratch.0.join("sc1-isr"), target)
        .generate(&output.join("sc1-isr"))
        .unwrap();
    super::com_phase_two::generate_analysis(&output.join("com-group-queue"), scratch, target);
    super::com_protection::generate(
        &output.join("com-protection"),
        scratch,
        target,
        super::com_protection::PROFILES[1],
    );
    super::rte_tasks::generate(&output.join("rte-tasks"), target, true);
    super::rte_tasks::generate_multi(&output.join("rte-instances"), target, true, false);
    super::rte_tasks::generate_multi(&output.join("rte-instances-direct"), target, false, false);
    super::rte_tasks::generate_multi(&output.join("rte-delegation"), target, true, true);
    super::rte_tasks::generate_multi(&output.join("rte-delegation-direct"), target, false, true);
    let plan = super::mainline::build(&super::nm::transceiver()).unwrap();
    super::mainline::single_component_project_into(
        &scratch.0,
        &output.join("host-can-transceiver"),
        target,
        &plan,
    );
    let plan = super::mainline::build(&super::ecum_wdg_cantrcv::full_stack_variant()).unwrap();
    super::mainline::single_component_project_into(
        &scratch.0,
        &output.join("host-ecum-wdg-cantrcv"),
        target,
        &plan,
    );
    let plan = super::mainline::build(&super::io_mcal::full_io_stack_variant()).unwrap();
    super::mainline::single_component_project_into(
        &scratch.0,
        &output.join("host-io-mcal"),
        target,
        &plan,
    );
    let plan = super::mainline::build(&super::lin_stack::full_lin_stack_variant()).unwrap();
    super::mainline::single_component_project_into(
        &scratch.0,
        &output.join("host-lin-stack"),
        target,
        &plan,
    );
    let plan = super::mainline::build(&super::nm::osek_nm_sources(
        &super::nm::OsekNmFixtureSpec::default(),
    ))
    .unwrap();
    super::mainline::single_component_project_into(
        &scratch.0,
        &output.join("host-osek-nm"),
        target,
        &plan,
    );
    let plan = super::mainline::build(&super::nm::dual_bus_nm_sources(
        &super::nm::OsekNmFixtureSpec::default(),
    ))
    .unwrap();
    super::mainline::single_component_project_into(
        &scratch.0,
        &output.join("host-dual-bus-nm"),
        target,
        &plan,
    );
    assert_eq!(fs::read_dir(output).unwrap().count(), 28);
}

/// The fixture application sources for each component slot of `plan`.
fn pipeline_applications(
    plan: &autosar_config_core::integration::ValidatedIntegrationPlan,
) -> Vec<autosar_config_core::ApplicationSource> {
    plan.application_slot_descriptors()
        .unwrap()
        .iter()
        .map(|slot| autosar_config_core::ApplicationSource {
            component_instance: slot
                .producer_slot
                .strip_prefix("singlecore-ecu-v1:")
                .unwrap()
                .into(),
            path: Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("tests/fixtures/component-pipeline/applications")
                .join(slot.source_paths[0].rsplit('/').next().unwrap()),
        })
        .collect()
}
