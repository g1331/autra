//! Check the rejected profile at its owning container in both planning and validation.
use super::single_component::rejected_at;
use crate::support::ecum_wdg_cantrcv::{
    ecum_module_xml, wdg_module_xml, wdgif_module_xml, wdgm_module_xml,
};
use crate::support::os_variants::{RES_SCHEDULER, counter_variant, insert_ecuc_module, insert_os};

// Rejects: ECUC_EcuM_00199 => SWS_EcuM_04054
// Rejects: ECUC_EcuM_00171 => SWS_EcuM_04137
// Rejects: ECUC_EcuM_00210 => SWS_EcuM_04085
#[test]
fn ecum_rejects_each_unsupported_flex_switch_at_flex_general() {
    for flags in [
        (true, false, false),
        (false, true, false),
        (false, false, true),
    ] {
        let mut sources = counter_variant(false, 65535);
        insert_os(&mut sources, RES_SCHEDULER);
        insert_ecuc_module(&mut sources, &ecum_module_xml(flags.0, flags.1, flags.2, 5));
        rejected_at(
            &sources,
            "TARGET_PARAMETER_UNSUPPORTED",
            "ecuc.arxml",
            "/Configuration/EcuM/EcuMFlexGeneral",
        );
    }
}

// Rejects: ECUC_WdgM_00365 => SWS_WdgM_00411
#[test]
fn wdgm_rejects_software_clusters_at_general() {
    let mut sources = counter_variant(false, 65535);
    insert_ecuc_module(
        &mut sources,
        &wdg_module_xml(true, "0.1", "0.5", "WDGIF_SLOW_MODE"),
    );
    insert_ecuc_module(
        &mut sources,
        &wdgif_module_xml("/Configuration/Wdg/WdgGeneral"),
    );
    insert_ecuc_module(
        &mut sources,
        &wdgm_module_xml(
            Some("ENABLE_SW_CLUSTER_SUPPORT"),
            "/Configuration/WdgM/WdgMGeneral/SeControl/CpWork",
        ),
    );
    rejected_at(
        &sources,
        "TARGET_PARAMETER_UNSUPPORTED",
        "ecuc.arxml",
        "/Configuration/WdgM/WdgMGeneral",
    );
}
