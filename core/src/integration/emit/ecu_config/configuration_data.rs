use super::super::c_layout::Item;
use super::super::{PlanDiagnostic, c_layout};

#[derive(Default)]
pub(super) struct RuntimeConfigSource {
    pub includes: String,
    pub scheduler_includes: String,
    pub versions: String,
    pub private_data: String,
    pub public_data: String,
    pub private_functions: String,
    pub public_functions: String,
}

impl RuntimeConfigSource {
    pub fn render(self) -> String {
        let mut output = String::from(
            "/** @file Immutable communication configuration and single-owner stack dispatch. */\n#define RTE_CORE\n",
        );
        for (title, body) in [
            (
                "Includes",
                self.includes
                    + "#include \"Det.h\"\n#include \"Det_Externals.h\"\n"
                    + &self.scheduler_includes,
            ),
            ("Version Checks", self.versions),
            ("Private Data", self.private_data),
            ("Public Data", self.public_data),
            ("Private Functions", self.private_functions),
            ("Public Functions & Callbacks", self.public_functions),
        ] {
            c_layout::append_banner(&mut output, title, &body);
        }
        output
    }
}

/// Declare mapped callbacks before the configuration tables that take their addresses.
pub(super) fn config_callbacks(output: &mut String, scope: &str, declarations: &str) {
    let prefix = format!("RTE_{scope}");
    output.push_str(&c_layout::section(&prefix, "Rte", "CODE", true));
    output.push_str(declarations);
    output.push_str(&c_layout::section(&prefix, "Rte", "CODE", false));
}

/// Writes one constant in its module's pre-build configuration data section.
pub(super) fn config_data(output: &mut String, scope: &str, declaration: &str, items: &[Item]) {
    config_data_with_reason(output, scope, declaration, items, false);
}

/// Init-only configuration objects keep their required file-scope mapping.
pub(super) fn init_data(output: &mut String, scope: &str, declaration: &str, items: &[Item]) {
    config_data_with_reason(output, scope, declaration, items, true);
}

fn config_data_with_reason(
    output: &mut String,
    scope: &str,
    declaration: &str,
    items: &[Item],
    init_only: bool,
) {
    // Long positional routes have adjacent handles of identical type.
    let labels: &[&str] = match declaration.split_whitespace().nth(2) {
        Some("CanIf_RxPduConfigType") => &[
            "can_id",
            "pdu",
            "minimum_length",
            "accepts_fd",
            "controller",
            "hoh",
            "frame_offset",
            "frame_length",
            "upper_layer",
        ],
        Some("CanIf_TxPduConfigType") => &[
            "can_id",
            "pdu",
            "maximum_length",
            "controller",
            "hoh",
            "frame_offset",
            "frame_length",
        ],
        Some("LSduR_TxRouteType") => &["module", "upper", "lower", "confirmation", "trigger"],
        Some("PduR_TxRouteType") => &[
            "module",
            "upper",
            "lower_module",
            "lower",
            "transmit",
            "confirmation",
            "trigger",
        ],
        Some("PduR_TpRouteType") => &[
            "lower_rx",
            "upper_rx",
            "lower_tx",
            "upper_tx",
            "start",
            "copy_rx",
            "receive",
            "copy_tx",
            "confirmation",
            "receive_only",
        ],
        _ => &[],
    };
    let definition = c_layout::labeled_initializer(
        declaration,
        &format!("RTE_{scope}_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        items,
        labels,
    );
    let stop = c_layout::section(
        &format!("RTE_{scope}"),
        "Rte",
        "CONFIG_DATA_PREBUILD_UNSPECIFIED",
        false,
    );
    c_layout::begin_section(
        output,
        &format!("RTE_{scope}"),
        "Rte",
        "CONFIG_DATA_PREBUILD_UNSPECIFIED",
    );
    if init_only {
        output.push_str(
            "/* MR12 RULE 8.9 VIOLATION: retained Init configuration keeps its own mapped section.\n \
             * SWS_MemMap_00023 forbids including mapping headers inside the function body. */\n",
        );
    }
    output.push_str(&definition);
    output.push('\n');
    output.push_str(&stop);
}

#[cfg(test)]
#[test]
fn configuration_sections_merge_only_adjacent_objects_of_the_same_scope() {
    let mut source = String::new();
    config_data(
        &mut source,
        "CanIf",
        "static const uint8 first[]",
        &[Item::Value("1u".into())],
    );
    config_data(
        &mut source,
        "CanIf",
        "static const uint8 second[]",
        &[Item::Value("2u".into())],
    );
    assert_eq!(
        source.matches("#define RTE_CanIf_START_SEC_").count(),
        1,
        "adjacent CanIf objects need one section"
    );
    assert_eq!(source.matches("#define RTE_CanIf_STOP_SEC_").count(), 1);
    assert!(source.find("first[]").unwrap() < source.find("second[]").unwrap());
    assert!(source.contains("{1u}") && source.contains("{2u}"));
    source.push_str("#if SELECTED\n#endif\n");
    config_data(
        &mut source,
        "CanIf",
        "static const uint8 third[]",
        &[Item::Value("3u".into())],
    );
    assert_eq!(
        source.matches("#define RTE_CanIf_START_SEC_").count(),
        2,
        "preprocessor content must separate sections"
    );
    config_data(
        &mut source,
        "PduR",
        "static const uint8 fourth[]",
        &[Item::Value("4u".into())],
    );
    config_data(
        &mut source,
        "CanIf",
        "static const uint8 fifth[]",
        &[Item::Value("5u".into())],
    );
    assert_eq!(
        source.matches("#define RTE_CanIf_START_SEC_").count(),
        3,
        "different scopes must separate sections"
    );
    assert_eq!(source.matches("#define RTE_CanIf_STOP_SEC_").count(), 3);
    assert_eq!(source.matches("#define RTE_PduR_START_SEC_").count(), 1);
    assert_eq!(source.matches("#define RTE_PduR_STOP_SEC_").count(), 1);
}

/// The items of a comma-separated list of plain values.
pub(super) fn values(list: &str) -> Vec<Item> {
    list.split(", ")
        .map(|value| Item::Value(value.into()))
        .collect()
}

/// A table row of plain values.
pub(super) fn row(list: &str) -> Item {
    Item::Row(list.split(", ").map(str::to_owned).collect())
}

/// Whole periods of `period_ms` in `value_ms`; a zero period cannot be
/// scheduled and is reported at the object that defines it.
pub(super) fn periods(
    value_ms: u32,
    period_ms: u32,
    object: &str,
) -> Result<u32, Vec<PlanDiagnostic>> {
    value_ms
        .checked_div(period_ms)
        .ok_or_else(|| PlanDiagnostic::plan_premise(object))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_zero_period_is_a_located_plan_premise() {
        assert_eq!(super::periods(1500, 10, "/Os/Counter").unwrap(), 150);
        let zero = super::periods(1500, 0, "/Os/Counter").unwrap_err();
        assert_eq!(zero[0].code, "PLAN_PREMISE");
        assert_eq!(zero[0].object.as_deref(), Some("/Os/Counter"));
    }
}
