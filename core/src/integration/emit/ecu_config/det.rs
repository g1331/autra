//! One ordered notification selection drives placement, prototypes and the Det tables.
use super::super::{PlanDiagnostic, c_layout, configuration::DetNotifications, outputs};
use super::configuration_data::{config_data, init_data, values};
use crate::arxml::DeliveryMode;

fn mapping(
    selection: &DetNotifications<'_>,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    let path = "include/Det_MemMap.h";
    let mut branches = String::new();
    let mut pending = String::new();
    for (index, name) in selection.names().enumerate() {
        let section = DetNotifications::section(name);
        // The active ordinal distinguishes a STOP for another notification.
        let id = index + 1;
        branches.push_str(&format!(
            r#"#elif defined(DET_START_SEC_{section})
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DET_START_SEC_{section}
#if defined(DET_MEMMAP_VAR_ACTIVE) || defined(DET_MEMMAP_CODE_ACTIVE) || defined(DET_MEMMAP_CALLOUT_ACTIVE) || \
    defined(DET_MEMMAP_TLS_ACTIVE)
#error "Nested Det memory section"
#endif
#define DET_MEMMAP_CALLOUT_ACTIVE {id}U
#define DET_SEC_CALLOUT_CODE MEMMAP_CODE(".text.det.{name}")
#elif defined(DET_STOP_SEC_{section})
/* MR12 RULE 20.5 VIOLATION: Clear the handled request; check each later mapping pair. */
#undef DET_STOP_SEC_{section}
#if !defined(DET_MEMMAP_CALLOUT_ACTIVE) || (DET_MEMMAP_CALLOUT_ACTIVE != {id}U)
#error "Unmatched Det callout section"
#endif
#undef DET_MEMMAP_CALLOUT_ACTIVE
#undef DET_SEC_CALLOUT_CODE
"#
        ));
        pending.push_str(&c_layout::condition(
            "if",
            &[
                format!("defined(DET_START_SEC_{section})"),
                format!("defined(DET_STOP_SEC_{section})"),
            ],
        ));
        pending.push_str("#error \"Det_MemMap requires exactly one supported marker\"\n#endif\n");
    }
    let text = outputs::render(
        outputs.template(outputs::MEMMAP, path)?,
        path,
        &[
            outputs::Edit::Once("/* @NOTIFICATIONS@ */\n", &branches),
            outputs::Edit::Once("/* @PENDING_REQUESTS@ */\n", &pending),
        ],
    )?;
    outputs.emit_rendered(outputs::MEMMAP, path, text)
}

pub(super) fn emit(
    selection: DetNotifications<'_>,
    mode: DeliveryMode,
    outputs: &mut outputs::EcuOutputs,
) -> Result<(), Vec<PlanDiagnostic>> {
    mapping(&selection, outputs)?;
    if mode.is_config_only() {
        return Ok(());
    }
    let mut declarations = String::new();
    let mut definitions = String::new();
    for name in selection.names() {
        let section = DetNotifications::section(name);
        let start = c_layout::section("DET", "Det", &section, true);
        let stop = c_layout::section("DET", "Det", &section, false);
        let params = [
            "uint16 ModuleId".to_owned(),
            "uint8 InstanceId".to_owned(),
            "uint8 ApiId".to_owned(),
            "uint8 ErrorId".to_owned(),
        ];
        let prototype = c_layout::signature(
            "DET_SEC_CALLOUT_CODE Std_ReturnType",
            name,
            &params,
            ";",
            true,
        );
        let definition = c_layout::signature(
            "DET_SEC_CALLOUT_CODE Std_ReturnType",
            name,
            &params,
            "",
            true,
        );
        declarations.push_str(&format!(
            r#"{start}
/** Forward the selected CanTp timeout to the ECU receipt.
 * @param[in] ModuleId Reporting module, 0..65535.
 * @param[in] InstanceId Reporting instance, 0..255.
 * @param[in] ApiId Reporting API, 0..255.
 * @param[in] ErrorId Reported error, 0..255.
 * @return E_OK; other reports have no receipt side effect.
 * Preconditions: Selected CanTp timeouts are reported by the ECU owner.
 * Context: Called by Det outside DET_STATE.
 * Reentrancy: Filtering is stateless; receipt publication uses the ECU owner.
 * Ownership: No parameter is retained.
 */
{prototype}

{stop}"#
        ));
        // SWS_CanTp_00229: the sole supported provider is the ECU timeout receipt.
        definitions.push_str(&format!(
            r#"{start}{definition}
{{
    (void)InstanceId;
    if ((ModuleId == 35u) && (ApiId == 0x06u) && ((ErrorId == 0xc0u) || (ErrorId == 0xd0u)))
    {{
        Ecu_TargetReportTransportTimeout();
    }}
    return E_OK;
}}
{stop}"#
        ));
    }
    let checks = c_layout::banner("Version Checks");
    let functions = c_layout::banner("Public Functions & Callbacks");
    let header = super::headers::header(
        "Det",
        "DET_EXTERNALS_H",
        "#include \"Std_Types.h\"\n#include \"MemMap_Version.h\"\n",
        &format!(
            "{checks}{}\n{}{functions}{declarations}",
            c_layout::release_check("Det_Externals.h", "Std_Types.h", "STD_TYPES"),
            c_layout::release_check("Det_Externals.h", "Det_MemMap.h", "MEMMAP")
        ),
    );
    outputs.emit(outputs::ECU, "include/Det_Externals.h", header)?;
    let source = format!(
        "/** @file Configured Det notifications for controlled ECU receipts. */\n{}#include \"Det_Externals.h\"\n#include \"Ecu_Target.h\"\n{checks}{}{functions}{definitions}\n{}",
        c_layout::banner("Includes"),
        c_layout::release_check("Det_Callouts.c", "Det_Externals.h", "DET"),
        c_layout::release_check("Det_Callouts.c", "Det_MemMap.h", "MEMMAP")
    );
    outputs.emit(outputs::ECU, "src/Det_Callouts.c", source)
}

pub(super) fn tables(selection: DetNotifications<'_>, config: &mut String) {
    let mut table = |symbol: &str, names: &[String]| {
        if names.is_empty() {
            return "NULL_PTR, 0u".to_owned();
        }
        let count = names.len();
        let entries = names
            .iter()
            .map(|name| c_layout::Item::Value(format!("&{name}")))
            .collect::<Vec<_>>();
        config_data(
            config,
            "Det",
            &format!("static const Det_ErrorHookType {symbol}[{count}]"),
            &entries,
        );
        format!("{symbol}, {count}u")
    };
    let development = table("det_error_hooks", selection.development);
    let runtime = table("det_runtime_callouts", selection.runtime);
    init_data(
        config,
        "Det",
        "static const Det_ConfigType det_config",
        &values(&format!("{development}, {runtime}")),
    );
}
