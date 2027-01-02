//! Memory Mapping outputs for the RTE, integration configuration and SWC contracts.
use super::c_layout;
use super::{PlanDescription, PlanDiagnostic};

/// The same selected Dcm mode owner supplies its storage, code and placement alias.
pub(in crate::integration) fn dcm_scope(
    composition: &super::composition::CompositionContract,
) -> &str {
    composition
        .components
        .iter()
        .find(|component| component.diagnostic_session_port.is_some())
        .map(|component| super::short_name(&component.component))
        .unwrap_or("Dcm")
}

/// RTE allocations shared by source generation and BSWMD memory descriptions.
pub(in crate::integration) fn rte_sections(
    plan: &PlanDescription,
) -> Result<Vec<(String, &'static str)>, Vec<PlanDiagnostic>> {
    rte_sections_for_mode(plan, crate::arxml::DeliveryMode::StandaloneVirtualEcu)
}

pub(in crate::integration) fn rte_sections_for_mode(
    plan: &PlanDescription,
    delivery_mode: crate::arxml::DeliveryMode,
) -> Result<Vec<(String, &'static str)>, Vec<PlanDiagnostic>> {
    let composition = plan.ecu_composition()?;
    let mut sections = vec![
        ("Rte".into(), "CODE"),
        ("Rte".into(), "VAR_CLEARED_UNSPECIFIED"),
        ("Rte".into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
    ];
    let receivers = super::rte_memory::receivers(composition);
    for component in composition.component_types() {
        let scope = super::short_name(&component.component);
        if !component.data_ports.is_empty()
            || composition
                .mode_machines
                .iter()
                .flat_map(|machine| &machine.apis)
                .any(|api| {
                    component
                        .mode_ports
                        .iter()
                        .any(|port| port.port == api.port)
                })
            || component.operations.iter().any(|operation| operation.read)
            || component
                .runnables
                .iter()
                .any(|runnable| runnable.event.is_none())
        {
            sections.push((scope.into(), "CODE"));
        }
        sections.push((scope.into(), "CONST_UNSPECIFIED"));
        if receivers
            .iter()
            .any(|receiver| receiver.scope == scope && receiver.queue_length.is_none())
        {
            sections.push((scope.into(), "VAR_INIT_UNSPECIFIED"));
        }
        if receivers.iter().any(|receiver| {
            receiver.scope == scope
                && (receiver.received || receiver.expired || receiver.queue_length.is_some())
        }) {
            sections.push((scope.into(), "VAR_CLEARED_UNSPECIFIED"));
        }
    }
    let mode_scope = dcm_scope(composition);
    sections.push((mode_scope.into(), "CODE"));
    sections.push((mode_scope.into(), "VAR_CLEARED_UNSPECIFIED"));
    sections.push((
        plan.ecu_communication()?.partition.name.clone(),
        "CALLOUT_CODE",
    ));
    let mode = plan.ecu_mode()?;
    if mode.network.car_wake_up_callout.is_some() {
        sections.push(("Nm".into(), "CALLOUT_CODE"));
    }
    if mode.network.can_sm.iter().any(|net| net.delay.is_some()) {
        sections.push(("CanSM".into(), "CALLOUT_CODE"));
    }
    if delivery_mode.is_config_only() {
        for scope in ["CanIf", "Com", "PduR", "LSduR"] {
            sections.push((scope.into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"));
        }
        for scope in ["Com", "ComM"] {
            sections.push((scope.into(), "CODE"));
        }
        if (mode.channels.iter().any(|channel| channel.is_cdd()) && !mode.network.can_sm.is_empty())
            || !mode.network.osek_nm.is_empty()
        {
            sections.push(("CanIf".into(), "CODE"));
        }
        if !mode.network.can_sm.is_empty() {
            sections.push(("CanSM".into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"));
        }
        if !mode.network.can_nm.is_empty() {
            sections.push(("CanNm".into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"));
        }
        if !mode.network.osek_nm.is_empty() {
            sections.push(("OsekNm".into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"));
        }
        if mode.network.has_nm() {
            sections.push(("Nm".into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"));
        }
    } else {
        // Integration configuration and RTE/SchM share RTE_<module> scopes. One header
        // owns every scope so a prefix has one unambiguous BSWMD artifact. Only the
        // allocations emitted for this configuration belong to its private table.
        for scope in [
            "Can",
            "CanIf",
            "Com",
            "PduR",
            "LSduR",
            "ComM",
            "BswM",
            "Det",
            "Ecu_HostBusSM",
            "Ecu",
        ] {
            sections.push((scope.into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"));
        }
        for scope in ["Com", "ComM", "Ecu"] {
            sections.push((scope.into(), "CODE"));
        }
        if !mode.network.can_sm.is_empty() {
            sections.push(("CanSM".into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"));
        }
        if !mode.network.can_nm.is_empty() {
            sections.push(("CanNm".into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"));
        }
        if !mode.network.osek_nm.is_empty() {
            sections.push(("OsekNm".into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"));
        }
        if mode.network.has_nm() {
            sections.push(("Nm".into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"));
        }
        sections.push(("ECUM".into(), "CODE"));
        if plan.has_transport() {
            sections.push(("CanTp".into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"));
        }
        if plan.diagnostic_transport.is_some() {
            sections.push(("Dcm".into(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"));
            sections.push(("Dcm".into(), "CODE"));
        }
    }
    sections.sort();
    sections.dedup();
    Ok(sections)
}

/// Memory classes used by the persistence stack and its lifecycle provider.
pub(in crate::integration) fn persistence_sections()
-> impl Iterator<Item = (&'static str, &'static str)> {
    [
        ("CRC", "CODE"),
        ("E2E", "CODE"),
        ("FEE", "CODE"),
        ("FEE", "VAR_CLEARED_UNSPECIFIED"),
        ("FEE", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("FLS", "CODE"),
        ("FLS", "VAR_CLEARED_UNSPECIFIED"),
        ("FLS", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("MEMIF", "CODE"),
        ("MEMIF", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("MEMACC", "CODE"),
        ("MEMACC", "VAR_CLEARED_UNSPECIFIED"),
        ("MEMACC", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("GPT", "CODE"),
        ("GPT", "VAR_CLEARED_UNSPECIFIED"),
        ("GPT", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("NVM", "CODE"),
        ("NVM", "VAR_CLEARED_UNSPECIFIED"),
        ("NVM", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("ECUM", "CODE"),
        ("ECUM", "VAR_CLEARED_UNSPECIFIED"),
        ("ECUM", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("WDGM", "CODE"),
        ("WDGM", "VAR_CLEARED_UNSPECIFIED"),
        ("WDGM", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("WDGIF", "CODE"),
        ("WDGIF", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("WDG", "CODE"),
        ("WDG", "VAR_CLEARED_UNSPECIFIED"),
        ("WDG", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("CANTRCV", "CODE"),
        ("CANTRCV", "VAR_CLEARED_UNSPECIFIED"),
        ("CANTRCV", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("DIO", "CODE"),
        ("DIO", "VAR_CLEARED_UNSPECIFIED"),
        ("DIO", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("ADC", "CODE"),
        ("ADC", "VAR_CLEARED_UNSPECIFIED"),
        ("ADC", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("PWM", "CODE"),
        ("PWM", "VAR_CLEARED_UNSPECIFIED"),
        ("PWM", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("IOHWAB", "CODE"),
        ("IOHWAB", "VAR_CLEARED_UNSPECIFIED"),
        ("IOHWAB", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("LIN", "CODE"),
        ("LIN", "VAR_CLEARED_UNSPECIFIED"),
        ("LIN", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("LINTRCV", "CODE"),
        ("LINTRCV", "VAR_CLEARED_UNSPECIFIED"),
        ("LINTRCV", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("LINIF", "CODE"),
        ("LINIF", "VAR_CLEARED_UNSPECIFIED"),
        ("LINIF", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("LINSM", "CODE"),
        ("LINSM", "VAR_CLEARED_UNSPECIFIED"),
        ("LINSM", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ("DEM", "CODE"),
        ("DEM", "VAR_CLEARED_UNSPECIFIED"),
        ("DEM", "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
    ]
    .into_iter()
}

/// `code_section` places every code segment in one executable section while
/// keeping the source-scoped AUTOSAR keywords; `None` keeps per-scope sections.
pub(in crate::integration) fn rte(
    scopes: &[(String, &str)],
    code_section: Option<&str>,
    mode_scope: &str,
) -> String {
    let mut mapping = format!(
        "{}#include \"MemMap_Compiler.h\"\n#include \"MemMap_Version.h\"\n",
        c_layout::generated_file_header(
            "Rte_MemMap.h",
            "Rte",
            None,
            Some(
                "Source-derived RTE scopes; controlled x64 section placement.\n\
                 MR12 DIR 4.10 VIOLATION: Re-enter for each required START/STOP request;\n\
                 consume the request, reject nested or mismatched RTE scopes, and clear\n\
                 section attributes at STOP."
            ),
        )
    );
    for (index, (scope, segment)) in scopes.iter().enumerate() {
        let class = if *segment == "VAR_CLEARED_UNSPECIFIED" {
            "VAR_CLEARED"
        } else if *segment == "CONST_UNSPECIFIED" {
            "CONST"
        } else if *segment == "VAR_INIT_UNSPECIFIED" {
            "VAR_INIT"
        } else if *segment == "CONFIG_DATA_PREBUILD_UNSPECIFIED" {
            "CONFIG_DATA_PREBUILD"
        } else {
            "CODE"
        };
        let section_name = if class == "VAR_CLEARED" {
            "bss"
        } else if class == "VAR_INIT" {
            "data"
        } else if class == "CONST" || class == "CONFIG_DATA_PREBUILD" {
            "data.rel.ro"
        } else {
            "text"
        };
        let placement = match code_section {
            Some(section) if class == "CODE" => section.to_owned(),
            _ => format!(".{section_name}.rte.{scope}.{segment}"),
        };
        let mapping_macro = match class {
            "CODE" => "MEMMAP_CODE",
            "CONST" | "CONFIG_DATA_PREBUILD" => "MEMMAP_CONST",
            _ => "MEMMAP_DATA",
        };
        let mut entries = vec![(
            format!("RTE_{scope}_SEC_{segment}"),
            format!("{mapping_macro}(\"{placement}\")"),
        )];
        // Existing SchM mode functions consume this short placement keyword.
        // Other scopes and memory classes have no consumer for a generic alias.
        let mode_alias = scope == mode_scope && *segment == "CODE";
        if mode_alias {
            entries.push(("RTE_SEC_CODE".into(), format!("RTE_{scope}_SEC_{segment}")));
        }
        let macros = c_layout::defines(&entries);
        mapping.push_str(&mapping_branch(
            index == 0,
            &format!("RTE_{scope}"),
            "RTE",
            segment,
            &placement,
            &macros,
            "RTE",
        ));
        if mode_alias {
            mapping.push_str("#undef RTE_SEC_CODE\n");
        }
    }
    mapping.push_str(
        r#"#else
#error "Unknown RTE memory section; Rte_MemMap requires exactly one supported marker"
#endif
"#,
    );
    let requests = scopes
        .iter()
        .flat_map(|(scope, segment)| {
            ["START", "STOP"]
                .map(|boundary| format!("defined(RTE_{scope}_{boundary}_SEC_{segment})"))
        })
        .collect::<Vec<_>>();
    mapping.push_str(&c_layout::condition("if", &requests));
    mapping.push_str("#error \"Rte_MemMap requires exactly one supported marker\"\n#endif\n");
    mapping
}

/// The default SWC sections (SWS_MemMap_00027/00029, SWS_Rte_07194).
/// The controlled target places runnable code beside RTE code; ownership stays with the SWC.
pub(in crate::integration) fn component(scope: &str) -> String {
    let mut output = format!(
        "{}#include \"MemMap_Compiler.h\"\n#include \"MemMap_Version.h\"\n",
        c_layout::generated_file_header(
            &format!("{scope}_MemMap.h"),
            scope,
            None,
            Some(
                "Default SWC sections for the controlled x64 target.\n\
                 MR12 DIR 4.10 VIOLATION: Re-enter for each required START/STOP request;\n\
                 consume the request, reject nested or mismatched component sections, and\n\
                 clear section attributes at STOP."
            ),
        )
    );
    for (index, (segment, mapping_macro, placement)) in [
        ("CODE", "MEMMAP_CODE", ".rte_code"),
        ("VAR_CLEARED_UNSPECIFIED", "MEMMAP_DATA", ".bss"),
    ]
    .iter()
    .enumerate()
    {
        let define = c_layout::defines(&[(
            format!("{scope}_SEC_{segment}"),
            format!("{mapping_macro}(\"{placement}\")"),
        )]);
        output.push_str(&mapping_branch(
            index == 0,
            scope,
            scope,
            segment,
            placement,
            &define,
            "SWC",
        ));
    }
    output.push_str(&format!(
        "#else\n#error \"Unknown SWC memory section; {scope}_MemMap requires exactly one supported marker\"\n#endif\n"
    ));
    let requests = [
        "START_SEC_CODE",
        "STOP_SEC_CODE",
        "START_SEC_VAR_CLEARED_UNSPECIFIED",
        "STOP_SEC_VAR_CLEARED_UNSPECIFIED",
    ]
    .map(|request| format!("defined({scope}_{request})"));
    output.push_str(&c_layout::condition("if", &requests));
    output.push_str(&format!(
        "#error \"{scope}_MemMap requires exactly one supported marker\"\n#endif\n"
    ));
    output
}

/// RTE scopes share one active section; each SWC owns its own active section.
fn mapping_branch(
    first: bool,
    prefix: &str,
    owner: &str,
    segment: &str,
    placement: &str,
    definitions: &str,
    kind: &str,
) -> String {
    let directive = if first { "if" } else { "elif" };
    // MSVC declaration attributes cannot follow the declarator. Use the
    // existing START/STOP pair so older application sources still compile.
    let (begin, end) = match segment {
        "VAR_CLEARED_UNSPECIFIED" if placement != ".bss" => Some("bss_seg"),
        "VAR_INIT_UNSPECIFIED" => Some("data_seg"),
        "CONST_UNSPECIFIED" | "CONFIG_DATA_PREBUILD_UNSPECIFIED" => Some("const_seg"),
        _ => None,
    }
    .map_or_else(
        || (String::new(), String::new()),
        |pragma| {
            let push = format!("MEMMAP_MSVC_PRAGMA({pragma}(push, \"{placement}\"))");
            let push_line = if push.len() <= 120 {
                format!("{push}\n")
            } else {
                format!("MEMMAP_MSVC_PRAGMA(\n    {pragma}(push, \"{placement}\"))\n")
            };
            (push_line, format!("MEMMAP_MSVC_PRAGMA({pragma}(pop))\n"))
        },
    );
    format!(
        r#"#{directive} defined({prefix}_START_SEC_{segment})
#undef {prefix}_START_SEC_{segment}
#ifdef {owner}_MEMMAP_ACTIVE
#error "Nested {kind} memory section"
#endif
#define {owner}_MEMMAP_ACTIVE
#define {prefix}_{segment}_ACTIVE
{begin}{definitions}#elif defined({prefix}_STOP_SEC_{segment})
#undef {prefix}_STOP_SEC_{segment}
#ifndef {prefix}_{segment}_ACTIVE
#error "Unmatched {kind} memory section"
#endif
{end}#undef {prefix}_{segment}_ACTIVE
#undef {owner}_MEMMAP_ACTIVE
#undef {prefix}_SEC_{segment}
"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_mode_code_alias_ends_at_its_own_stop_boundary() {
        let text = rte(
            &[("Modes".into(), "CODE"), ("Other".into(), "CODE")],
            Some(".rte_code"),
            "Modes",
        );
        assert!(text.contains("#define RTE_SEC_CODE"));
        assert!(text.contains(
            "#undef RTE_Modes_SEC_CODE\n#undef RTE_SEC_CODE\n#elif defined(RTE_Other_START_SEC_CODE)"
        ));
        assert_eq!(text.matches("#undef RTE_SEC_CODE\n").count(), 1);
        assert!(!component("Modes").contains("RTE_SEC_CODE"));
    }
}
