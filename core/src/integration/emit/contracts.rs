use super::c_layout;
use super::{DiagnosticCategory, PlanDiagnostic, ValidatedIntegrationPlan};
use crate::{GenerationPreview, GenerationReport, generator};
use std::collections::BTreeMap;
use std::path::Path;

pub(in crate::integration) fn reserved_identifier(name: &str) -> bool {
    name.starts_with('_') || "auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while _Bool _Complex _Imaginary"
        .split_whitespace().any(|keyword| keyword == name)
}

/// Deterministic component artifacts from a validated integration plan.
/// Contract generation provides declarations; runtime generation also supplies
/// actual RTE producers. Neither entry generates application algorithms.
pub struct ComponentContractFiles {
    files: Vec<(String, Vec<u8>)>,
}

impl ComponentContractFiles {
    pub fn files(&self) -> &[(String, Vec<u8>)] {
        &self.files
    }

    /// Inspect all proposed files and existing-output integrity without writing.
    pub fn preview(
        &self,
        output: &Path,
    ) -> Result<GenerationPreview, crate::message::LocalizedText> {
        generator::output::preview_prepared(&self.files, output)
    }

    /// Install exactly the previewed bytes. The existing generator preserves
    /// prior output and refuses stale previews or modified/user-owned files.
    pub fn generate_previewed(
        &self,
        output: &Path,
        revision: &str,
    ) -> Result<GenerationReport, crate::message::LocalizedText> {
        generator::output::generate_prepared(self.files.clone(), output, Some(revision))
    }
}

fn header(guard: &str, body: &str) -> Vec<u8> {
    format!(
        r#"/** @file
 * @brief Generated component contract; runtime implementation is separate.
 */
{}"#,
        c_layout::header(
            guard,
            &format!(
                "{}#include \"Rte_Version.h\"\n{body}",
                c_layout::banner("Includes")
            )
        )
    )
    .into_bytes()
}

fn declaration(
    output: &mut String,
    brief: &str,
    prototype: &str,
    parameters: &str,
    suppression: Option<(&str, &str)>,
) {
    let lines = parameters.lines().map(|line| {
        let line = line.trim_start().trim_start_matches('*').trim_start();
        for field in c_layout::CONTRACT_FIELDS {
            if let Some(value) = line
                .strip_prefix(field)
                .and_then(|text| text.strip_prefix(": "))
            {
                return c_layout::ContractLine::Condition(field, value);
            }
        }
        c_layout::ContractLine::Detail(line)
    });
    output.push_str(&c_layout::contract_comment(
        &format!("@brief {brief}"),
        lines,
        true,
    ));
    if let Some((rule, reason)) = suppression {
        if prototype.contains('\n') {
            output.push_str(&format!(
                "/* cppcheck-suppress-begin {rule} ; {reason} */\n"
            ));
            output.push_str(&format!("{prototype}\n"));
            output.push_str(&format!("/* cppcheck-suppress-end {rule} */\n\n"));
            return;
        }
        output.push_str(&format!("/* cppcheck-suppress {rule} ; {reason} */\n"));
    }
    output.push_str(&format!("{prototype}\n\n"));
}

fn reject(
    plan: &ValidatedIntegrationPlan,
    message: crate::message::LocalizedText,
) -> Vec<PlanDiagnostic> {
    let description = plan.description();
    let object = description
        .composition
        .as_ref()
        .map(|composition| composition.composition.as_str())
        .unwrap_or("/");
    vec![PlanDiagnostic {
        category: DiagnosticCategory::Input,
        code: "CONTRACT_NAME_COLLISION".into(),
        file: plan
            .description()
            .objects
            .iter()
            .find(|identity| identity.path == object)
            .map(|object| object.file.clone()),
        object: Some(object.into()),
        message,
        remedy: crate::product_message!(
            "backend.integration.contracts.distinct_nonreserved_names_required"
        ),
    }]
}

impl ValidatedIntegrationPlan {
    /// Generate the standalone contract from this same checked plan. No XML
    /// is reparsed and no destination is touched until an explicit preview install.
    pub fn component_contract_files(&self) -> Result<ComponentContractFiles, Vec<PlanDiagnostic>> {
        let composition = self.description().composition.as_ref().ok_or_else(|| {
            reject(
                self,
                crate::product_message!("backend.integration.composition.consumer_unsupported"),
            )
        })?;
        self.composition_contract_files(composition)
    }
}

impl ValidatedIntegrationPlan {
    fn composition_contract_files(
        &self,
        composition: &super::composition::CompositionContract,
    ) -> Result<ComponentContractFiles, Vec<PlanDiagnostic>> {
        let mut files = Vec::new();
        // The same platform and standard types the delivered ECU compiles with.
        for name in [
            "Autra_Version.h",
            "Platform_Types.h",
            "Std_Types.h",
            "ComStack_Types.h",
            "ComStack_Version.h",
            "Rte_Version.h",
            "Rte_ComM_Type.h",
            "MemMap_Compiler.h",
            "MemMap_Version.h",
        ] {
            let asset = super::outputs::trusted_asset(&format!("runtime/common/include/{name}"))?;
            files.push((format!("include/{name}"), asset.bytes.to_vec()));
        }
        let dcm_version =
            super::outputs::trusted_asset("runtime/bsw/diag/Dcm/include/Dcm_Version.h")?;
        files.push(("include/Dcm_Version.h".into(), dcm_version.bytes.to_vec()));
        files.extend(super::can_runtime::type_headers(
            self.description().ecu_communication()?,
        ));
        if self.description().dem.is_some() {
            for name in ["Dem_Types.h", "Dem_Version.h"] {
                let asset =
                    super::outputs::trusted_asset(&format!("runtime/bsw/diag/Dem/include/{name}"))?;
                files.push((format!("include/{name}"), asset.bytes.to_vec()));
            }
        }
        if self
            .description()
            .dem
            .as_ref()
            .is_some_and(|d| d.fim.is_some())
        {
            for name in ["FiM_Types.h", "FiM_Version.h"] {
                let asset =
                    super::outputs::trusted_asset(&format!("runtime/bsw/diag/FiM/include/{name}"))?;
                files.push((format!("include/{name}"), asset.bytes.to_vec()));
            }
        }
        let symbolic = super::symbolic_names::Names::new(self.description())?;
        files.extend(self.contract_headers(composition, &symbolic)?);
        let mut sections = vec![
            ("Rte".to_owned(), "CODE"),
            ("Rte".to_owned(), "CONFIG_DATA_PREBUILD_UNSPECIFIED"),
        ];
        for component in composition.component_types() {
            let scope = super::short_name(&component.component).to_owned();
            sections.extend([(scope.clone(), "CODE"), (scope, "CONST_UNSPECIFIED")]);
        }
        sections.sort();
        sections.dedup();
        files.push((
            "include/Rte_MemMap.h".into(),
            super::memmap::rte(
                &sections,
                Some(".rte_code"),
                super::memmap::dcm_scope(composition),
            )
            .into_bytes(),
        ));
        files.push((
            "include/Rte_Dcm_Type.h".into(),
            self.dcm_type_header(composition)?.into_bytes(),
        ));
        files.push(("README.md".into(), br#"# Component contracts

Include the generated header for your component in each application translation unit. Standard component API macros select unique implementation symbols. Shared application types are declared in Rte_Type.h. Synchronous servers with no application errors return void; their RTE clients return Std_ReturnType. OUT and INOUT arguments require non-NULL writable caller-owned storage. Fixed byte arrays use the configured length.

This delivery contains component-level declarations and selected relationships from the validated source-derived plan, not the complete ECU plan. contract.json records component, endpoint, type, selected mapping/schedule, symbol ownership and validation-source identities. Runtime implementation and OS execution are separate stages. Local Read retains each receiver's initial value until publication; handleNeverReceived selects whether it reports RTE_E_NEVER_RECEIVED before that publication. Unconnected Read returns its initial value and RTE_E_UNCONNECTED; unconnected Write discards and succeeds; unconnected Call preserves OUT/INOUT and returns RTE_E_UNCONNECTED. Network Read retains initial/last values and reports reception/age status; COM_SERVICE_NOT_AVAILABLE maps to RTE_E_COM_STOPPED. This contract kit contains declarations; generate the ECU project to obtain these runtime implementations. Keep user sources outside this generated directory.
"#.to_vec()));
        files.sort_by(|left, right| left.0.cmp(&right.0));
        Ok(ComponentContractFiles { files })
    }

    /// The same trusted Dcm type producer is imported by both delivery stages.
    pub(in crate::integration) fn dcm_type_header(
        &self,
        composition: &super::composition::CompositionContract,
    ) -> Result<String, Vec<PlanDiagnostic>> {
        let group = &composition.authentication_modes()?.group;
        let declarations = self
            .description()
            .diagnostic
            .as_ref()
            .map(|diagnostic| composition.diagnostic_types(diagnostic))
            .transpose()?
            .map_or(String::new(), |types| types.0);
        let types = format!(
            r#"
{declarations}/** Authentication mode for the selected Dcm connection (SWS_Dcm_91067). */
typedef uint8 Rte_ModeType_{group};
"#
        );
        let macros = format!(
            "\n/** Connection authentication modes and transition sentinel (SWS_Dcm_91067). */\n{}",
            c_layout::retained_defines(
                &[
                    (format!("RTE_MODE_{group}_DCM_DEAUTHENTICATED"), "0u"),
                    (format!("RTE_MODE_{group}_DCM_AUTHENTICATED"), "1u"),
                    (format!("RTE_TRANSITION_{group}"), "255u"),
                ],
                "Auth mode.",
                if group == "DcmAuthenticationState_Physical" {
                    &[
                        "RTE_MODE_DcmAuthenticationState_Physical_DCM_DEAUTHENTICATED",
                        "RTE_MODE_DcmAuthenticationState_Physical_DCM_AUTHENTICATED",
                        "RTE_TRANSITION_DcmAuthenticationState_Physical",
                    ]
                } else {
                    &[]
                }
            )
        );
        let asset = super::outputs::trusted_asset("runtime/common/include/Rte_Dcm_Type.h")?;
        let rendered = super::outputs::render(
            &String::from_utf8_lossy(asset.bytes),
            "include/Rte_Dcm_Type.h",
            &[
                super::outputs::Edit::Once(
                    "#include \"Std_Types.h\"",
                    "#include \"Std_Types.h\"\n#include \"Rte_Type.h\"",
                ),
                super::outputs::Edit::Once(
                    c_layout::section_divider(3, "Public Macros").trim_end(),
                    &format!(
                        "{}{}",
                        c_layout::release_check("Rte_Dcm_Type.h", "Rte_Type.h", "RTE"),
                        c_layout::section_divider(3, "Public Macros").trim_end()
                    ),
                ),
                super::outputs::Edit::Once(
                    c_layout::section_divider(4, "Public Types").trim_end(),
                    &format!(
                        "{macros}{}",
                        c_layout::section_divider(4, "Public Types").trim_end()
                    ),
                ),
                super::outputs::Edit::Once(
                    "/** SWS_Dcm_00984: standard public Dcm_OpStatusType. */",
                    "/** SWS_Dcm_00984: standard public Dcm_OpStatusType.\n * MR12 RULE 2.3 VIOLATION: publish the required type even when unused by this application.\n */",
                ),
                super::outputs::Edit::Once(
                    "/** SWS_Dcm_00983: standard public Dcm_ConfirmationStatusType. */",
                    "/** SWS_Dcm_00983: standard public Dcm_ConfirmationStatusType.\n * MR12 RULE 2.3 VIOLATION: publish the required type even when unused by this application.\n */",
                ),
                super::outputs::Edit::Once(
                    "/** SWS_Dcm_00979: standard public Dcm_ProtocolType. */",
                    "/** SWS_Dcm_00979: standard public Dcm_ProtocolType.\n * MR12 RULE 2.3 VIOLATION: publish the required type even when unused by this application.\n */",
                ),
                super::outputs::Edit::BeforeGuardEnd(&types),
            ],
        )?;
        Ok(c_layout::stamp_generated_file(
            "include/Rte_Dcm_Type.h",
            Some("Rte / Dcm"),
            Some(super::short_name(&composition.composition)),
            &rendered,
        ))
    }

    /// Component headers, shared RTE types and provenance. The ECU variant of
    /// shares the same public interface as the standalone contract.
    pub(in crate::integration) fn contract_headers(
        &self,
        composition: &super::composition::CompositionContract,
        symbolic: &super::symbolic_names::Names,
    ) -> Result<Vec<(String, Vec<u8>)>, Vec<PlanDiagnostic>> {
        let description = self.description();
        let application_slots = super::ecu::application_slots(composition, &description.symbols);
        let (mode_macros, mut types) = super::mode_binding::type_declarations(composition);
        for datatype in &composition.types {
            if !datatype.record_fields.is_empty() {
                types.push_str(
                    "\n/** Flat record carried by a COM signal group. */\ntypedef struct\n{\n",
                );
                for (field, datatype) in &datatype.record_fields {
                    types.push_str(&format!(
                        "    {datatype} {field}; /**< COM group member. */\n"
                    ));
                }
                types.push_str(&format!("}} {};\n", datatype.symbol));
                continue;
            }
            if datatype.symbol == datatype.native_type && datatype.array_length.is_none() {
                continue;
            }
            let suffix = datatype
                .array_length
                .map(|length| format!("[{length}]"))
                .unwrap_or_default();
            types.push_str(&format!(
                r#"
/** Application type selected by the source implementation-data-type. */
typedef {} {}{suffix};
"#,
                datatype.native_type, datatype.symbol
            ));
        }
        if let Some(dem) = &description.dem
            && !composition
                .types
                .iter()
                .any(|data| data.symbol == "Dem_MaxDataValueType")
        {
            let width = dem.max_data_size();
            types.push_str(&format!("\n/** Largest configured event record, one byte for an empty selection. */\ntypedef uint8 Dem_MaxDataValueType[{width}];\n"));
        }
        let additional_types = if self
            .description()
            .dem
            .as_ref()
            .is_some_and(|d| d.fim.is_some())
        {
            "\n#include \"Dem_Types.h\"\n#include \"FiM_Types.h\""
        } else if self.description().dem.is_some() {
            "\n#include \"Dem_Types.h\""
        } else {
            ""
        };
        let mut files = vec![
            (
                "include/Rte_Cfg.h".into(),
                super::outputs::render(
                    &String::from_utf8_lossy(
                        super::outputs::trusted_asset("runtime/ecu/include/Rte_Cfg.h")?.bytes,
                    ),
                    "include/Rte_Cfg.h",
                    &[super::outputs::Edit::BeforeGuardEnd(&{
                        let mut macros = String::new();
                        c_layout::append_banner(
                            &mut macros,
                            "Public Macros",
                            &c_layout::commented_defines(
                                symbolic.headers.get("Rte").map_or(&[][..], Vec::as_slice),
                                "Generated handle.",
                            ),
                        );
                        macros
                    })],
                )?
                .into_bytes(),
            ),
            (
                "include/Rte_Type.h".into(),
                super::outputs::render(
                    super::outputs::trusted_text("runtime/os/include/Rte_Type.h")?,
                    "include/Rte_Type.h",
                    &[
                        super::outputs::Edit::Once(
                            "#include \"Rte_Version.h\"\n#include \"Std_Types.h\"\n",
                            &format!("{}#include \"Rte_Version.h\"\n#include \"Std_Types.h\"\n#include \"Rte.h\"\n#include \"Rte_ComM_Type.h\"{additional_types}\n{}", c_layout::banner("Includes"), c_layout::banner("Version Checks")),
                        ),
                        super::outputs::Edit::Once(
                            "/** SWS_Os_00786",
                            &{
                                let mut sections = String::new();
                                c_layout::append_banner(&mut sections, "Public Macros", &mode_macros);
                                sections.push_str(&c_layout::banner("Public Types"));
                                sections.push_str("/** SWS_Os_00786");
                                sections
                            },
                        ),
                        super::outputs::Edit::Once(
                            "/** SWS_Os_00794",
                            "\n/** SWS_Os_00794",
                        ),
                        super::outputs::Edit::BeforeGuardEnd(&types),
                    ],
                )?
                .into_bytes(),
            ),
            (
                "include/Rte.h".into(),
                super::rte_types::standard()?.into_bytes(),
            ),
            (
                "include/Rte_Main.h".into(),
                super::outputs::trusted_asset("runtime/ecu/include/Rte_Main.h")?
                    .bytes
                    .to_vec(),
            ),
            (
                "include/Rte_DataHandleType.h".into(),
                super::outputs::trusted_asset("runtime/ecu/include/Rte_DataHandleType.h")?
                    .bytes
                    .to_vec(),
            ),
        ];
        for component in composition.component_types() {
            let scope = super::short_name(&component.component);
            let multi = component.instance_id.is_some();
            let instance_disposition = if application_slots.len() > 1
                && application_slots
                    .iter()
                    .any(|slot| slot.component_path == component.component)
            {
                "/* cppcheck-suppress misra-c2012-5.6 ; MR12 RULE 5.6 VIOLATION: SWS_Rte_01150 fixes the name for\n * distinct component CDS types. Separate application headers preserve type isolation. */\n"
            } else {
                ""
            };
            let (types, data, mut macros) = if multi {
                let mut macros = application_guard().to_owned();
                let types = multi_types(
                    component,
                    &description.symbols,
                    &composition.array_types,
                    &mut macros,
                    instance_disposition,
                )?;
                let mut data = String::from("#ifdef RTE_CORE\n");
                data.push_str(&c_layout::section(
                    &format!("RTE_{scope}"),
                    "Rte",
                    "CONST_UNSPECIFIED",
                    true,
                ));
                for c in composition
                    .components
                    .iter()
                    .filter(|c| c.component == component.component)
                {
                    let instance = format!(
                        "extern const Rte_CDS_{scope} Rte_Instance_{}",
                        c.storage_scope()
                    );
                    let attribute = format!("RTE_{scope}_SEC_CONST_UNSPECIFIED;");
                    if instance.len() + 1 + attribute.len() <= 120 {
                        data.push_str(&format!("{instance} {attribute}\n"));
                    } else {
                        data.push_str(&format!("{instance}\n    {attribute}\n"));
                    }
                }
                data.push_str(&c_layout::section(
                    &format!("RTE_{scope}"),
                    "Rte",
                    "CONST_UNSPECIFIED",
                    false,
                ));
                data.push_str("#endif\n");
                (types, data, macros)
            } else {
                let instance = format!("extern const Rte_CDS_{scope} Rte_Instance_{scope}");
                let attribute = format!("RTE_{scope}_SEC_CONST_UNSPECIFIED;");
                let instance = if instance.len() + 1 + attribute.len() <= 120 {
                    format!("{instance} {attribute}")
                } else {
                    format!("{instance}\n    {attribute}")
                };
                let types = format!(
                    r#"struct Rte_CDS_{scope}
{{
    uint8 Rte_Dummy; /**< Empty CDS for the source, single-instance component. */
}};

/** Component data structure for the selected single instance. */
typedef struct Rte_CDS_{scope} Rte_CDS_{scope};
#ifndef RTE_CORE
/** Borrowed component instance; immutable for the ECU lifetime.
 * MR12 RULE 2.3 VIOLATION: SWS_Rte_01007 requires this type even when unused.
 */
{instance_disposition}typedef const Rte_CDS_{scope} *Rte_Instance;
#endif
"#,
                );
                let data = format!(
                    "{start}{instance}\n{stop}",
                    start = c_layout::section(
                        &format!("RTE_{scope}"),
                        "Rte",
                        "CONST_UNSPECIFIED",
                        true
                    ),
                    stop = c_layout::section(
                        &format!("RTE_{scope}"),
                        "Rte",
                        "CONST_UNSPECIFIED",
                        false
                    ),
                );
                let macros = format!(
                    r#"{}/** SWS_Rte_03793: pointer to the unique const CDS.
 * MR12 RULE 2.5 VIOLATION: retain an address-constant handle without pointer storage.
 */
#define Rte_Inst_{scope} (&Rte_Instance_{scope})
"#,
                    application_guard(),
                );
                (types, data, macros)
            };
            let init_values: Vec<_> = component
                .data_ports
                .iter()
                .filter(|port| !port.queued_sender && port.queue_length.is_none())
                .map(|port| {
                    (
                        format!("Rte_InitValue_{}_{}", port.name, port.element_name),
                        {
                            let value = port.initial_value;
                            let native = composition
                                .types
                                .iter()
                                .find(|datatype| datatype.symbol == port.c_type)
                                .map(|datatype| datatype.native_type.as_str())
                                .unwrap_or("");
                            match native {
                                "boolean" | "float32" => {
                                    super::component::scalar_initializer(native, value)
                                }
                                _ if !port.array_initial.is_empty() => {
                                    let bytes = port
                                        .array_initial
                                        .iter()
                                        .map(|byte| format!("{byte}u"))
                                        .collect::<Vec<_>>()
                                        .join(", ");
                                    format!("{{{bytes}}}")
                                }
                                _ if !port.record_members.is_empty() => {
                                    let fields = port
                                        .record_members
                                        .iter()
                                        .map(|member| {
                                            format!(".{} = {}", member.field, member.initializer)
                                        })
                                        .collect::<Vec<_>>()
                                        .join(", ");
                                    format!("{{{fields}}}")
                                }
                                _ if native.starts_with("sint") => format!("({value}L)"),
                                _ => format!("{value}UL"),
                            }
                        },
                    )
                })
                .collect();
            let runnables: Vec<_> = component
                .runnables
                .iter()
                .filter(|runnable| runnable.bsw_target.is_none())
                .map(|runnable| {
                    (
                        format!("RTE_RUNNABLE_{}", super::short_name(&runnable.path)),
                        runnable.symbol.clone(),
                    )
                })
                .collect();
            if !init_values.is_empty() || !runnables.is_empty() {
                macros.push_str("#ifndef RTE_CORE\n");
                macros.push_str(&c_layout::required_defines(
                    &init_values,
                    "Initial data element value.",
                    "SWS_Rte_05078",
                ));
                macros.push('\n');
                macros.push_str(&c_layout::required_defines(
                    &runnables,
                    "Runnable symbol alias.",
                    "SWS_Rte_06713",
                ));
                macros.push('\n');
                macros.push_str("#endif\n");
            }
            let errors: std::collections::BTreeSet<_> = component
                .operations
                .iter()
                .filter(|operation| {
                    operation.read
                        || component
                            .runnables
                            .iter()
                            .find(|runnable| runnable.path == operation.runnable)
                            .is_none_or(|runnable| runnable.bsw_target.is_none())
                })
                .flat_map(|operation| &operation.application_errors)
                .collect();
            // Mapped BSW servers have no application implementation in Rte.c.
            // Publish their errors to application consumers (SWS_Rte_02575),
            // alongside the other public aliases hidden from RTE_CORE.
            let provided_errors: Vec<_> = component
                .operations
                .iter()
                .flat_map(|operation| &operation.application_errors)
                .filter(|error| !errors.contains(error))
                .collect::<std::collections::BTreeSet<_>>()
                .into_iter()
                .map(|(name, code)| (name.as_str(), format!("{code}U")))
                .collect();
            if !provided_errors.is_empty() {
                macros.push_str("#ifndef RTE_CORE\n");
                macros.push_str(&c_layout::commented_defines(
                    &provided_errors,
                    "Selected application error.",
                ));
                macros.push_str("#endif\n");
            }
            let values: Vec<_> = errors
                .iter()
                .map(|(name, code)| (name.as_str(), format!("{code}U")))
                .collect();
            let errors: Vec<_> = values
                .iter()
                .map(|(name, value)| (*name, value.as_str()))
                .collect();
            macros.push_str(&c_layout::retained_defines(
                &errors,
                "Selected application error.",
                if scope == "Ingress" {
                    &["RTE_E_DataServices_ApplicationValue_E_NOT_OK"]
                } else {
                    &[]
                },
            ));
            let mut functions = String::new();
            for symbol in description
                .symbols
                .iter()
                .filter(|symbol| symbol.declaration_owner == component.header)
            {
                let port = component
                    .data_ports
                    .iter()
                    .find(|port| super::composition::data_symbol(component, port) == symbol.symbol);
                let parameters = if symbol.arguments.is_empty() {
                    vec!["void".into()]
                } else {
                    symbol
                        .arguments
                        .iter()
                        .map(|argument| c_layout::parameter(&argument.native_type, &argument.name))
                        .collect()
                };
                let runnable = component
                    .runnables
                    .iter()
                    .any(|runnable| runnable.symbol == symbol.symbol);
                let unnamed = runnable && symbol.definition_owner.starts_with("application/");
                let mut docs = String::new();
                for (index, argument) in symbol.arguments.iter().enumerate() {
                    if multi && runnable && index == 0 {
                        docs.push_str(
                            " * @param[in] self Valid RTE handle borrowed for this activation.\n",
                        );
                        continue;
                    }
                    if unnamed && index == usize::from(multi) {
                        docs.push_str(" * @par Parameters\n");
                    }
                    let direction = if argument.direction == "INOUT" {
                        "in,out".to_owned()
                    } else {
                        argument.direction.to_lowercase()
                    };
                    docs.push_str(&format!(
                        " * {} {}\n",
                        if unnamed {
                            format!("{}. [{}]", index + 1, direction)
                        } else {
                            format!("@param[{}] {}", direction, argument.name)
                        },
                        if composition.array_types.values().any(|native| native == argument.native_type.trim_start_matches("const ")) {
                            "Non-NULL caller-owned fixed UINT8 array; borrowed for this call."
                        } else if argument.native_type.contains('*') {
                            "Non-NULL caller storage for one referenced value; borrowed for this call."
                        } else {
                            "Input value."
                        }
                    ));
                }
                if symbol.return_type != "void" {
                    let mode_api = composition
                        .mode_machines
                        .iter()
                        .flat_map(|machine| &machine.apis)
                        .find(|api| api.symbol == symbol.symbol);
                    let status = if let Some(api) = mode_api {
                        if api.switch {
                            "SCHM_E_OK after immediate publication.".to_owned()
                        } else {
                            "Current mode declaration value from the shared SchM machine."
                                .to_owned()
                        }
                    } else if let Some(port) = port {
                        let network = composition.network_endpoints.iter().any(|endpoint| {
                            endpoint.endpoint.instance == component.instance
                                && endpoint.endpoint.port == port.path
                        });
                        if port.queued_sender {
                            "RTE_E_OK on delivery, RTE_E_LIMIT if any local receiver discarded this sample.".to_owned()
                        } else if port.queue_length.is_some() {
                            "RTE_E_OK with the oldest sample, RTE_E_LOST_DATA with a sample and a loss indication, or RTE_E_NO_DATA with output untouched.".to_owned()
                        } else if network && port.read {
                            "E_OK or configured RTE_E_NEVER_RECEIVED with initial/last value. RTE_E_MAX_AGE_EXCEEDED overlays that status on expiry, including an enabled first deadline; COM_SERVICE_NOT_AVAILABLE maps to RTE_E_COM_STOPPED.".to_owned()
                        } else if network {
                            "E_OK for buffer update; COM_SERVICE_NOT_AVAILABLE maps to RTE_E_COM_STOPPED; lower transmission failure is separate.".to_owned()
                        } else if port.read {
                            format!(
                                "E_OK with initial value {} until publication, then the last published value. Configured RTE_E_NEVER_RECEIVED marks no publication; an unconnected Read returns its initial value and RTE_E_UNCONNECTED.",
                                port.initial_value
                            )
                        } else {
                            "E_OK on publication, or when an unconnected port discards the value."
                                .to_owned()
                        }
                    } else if symbol.definition_owner.starts_with("application/") {
                        if description.diagnostic.as_ref().is_some_and(|diagnostic| {
                            symbol.consumers.contains(&diagnostic.client_port)
                        }) {
                            "E_OK with valid data, including replacement data on application failure (SWS_Dcm_00686).".to_owned()
                        } else {
                            "E_OK on success, or the configured application error on rejection."
                                .to_owned()
                        }
                    } else {
                        "Connected calls propagate the server status, or E_OK for a void server. RTE_E_UNCONNECTED preserves OUT/INOUT without a server call. RTE_E_COM_STOPPED before start; E_NOT_OK outside the owner or for NULL storage.".to_owned()
                    };
                    docs.push_str(&c_layout::comment(" * ", &format!("@return {status}")));
                }
                if symbol.return_type == "void" {
                    docs.push_str(
                        r#" * @par Return
 * None.
"#,
                    );
                }
                if unnamed {
                    docs.push_str(" * Preconditions: called by the configured RTE activation or synchronous server dispatch with valid argument storage; the application implements this role.\n");
                } else if port.is_some_and(|p| p.queued_sender || p.queue_length.is_some()) {
                    docs.push_str(" * Preconditions: started RTE and valid storage. Queue access is protected across tasks. A stopped RTE returns RTE_E_COM_STOPPED.\n");
                } else if composition
                    .mode_machines
                    .iter()
                    .any(|machine| machine.apis.iter().any(|api| api.symbol == symbol.symbol))
                {
                    docs.push_str(" * Preconditions: SchM initialized; publishing requires a declared mode value.\n");
                } else {
                    docs.push_str(" * Preconditions: ECU initialized; RTE data APIs and connected calls require a started RTE and the owner task. Guard rejection preserves outputs; stopped RTE returns RTE_E_COM_STOPPED, invalid context/storage returns E_NOT_OK.\n");
                }
                docs.push_str(" * Context: configured component task, outside exclusive areas.\n");
                docs.push_str(if multi {
                    " * Reentrancy: not reentrant for the same component instance."
                } else {
                    " * Reentrancy: not reentrant for the same single-instance component."
                });
                let has_pointer_param =
                    symbol
                        .arguments
                        .iter()
                        .enumerate()
                        .any(|(index, argument)| {
                            (multi && runnable && index == 0)
                                || composition.array_types.values().any(|native| {
                                    native == argument.native_type.trim_start_matches("const ")
                                })
                                || argument.native_type.contains('*')
                        });
                docs.push_str(if has_pointer_param {
                    "\n * Ownership: pointer storage is borrowed for this call; no pointer is retained.\n"
                } else {
                    "\n * Ownership: None.\n"
                });
                let scope = super::short_name(&component.component);
                if !runnable {
                    if multi {
                        functions.push_str("#ifdef RTE_CORE\n");
                    } else {
                        functions.push_str(&api_visibility(component, symbol));
                    }
                }
                let parameters = if runnable && symbol.definition_owner.starts_with("application/")
                {
                    symbol
                        .arguments
                        .iter()
                        .map(|argument| argument.native_type.trim().to_owned())
                        .collect::<Vec<_>>()
                } else {
                    parameters
                };
                let mut parameters = if parameters.is_empty() {
                    vec!["void".into()]
                } else {
                    parameters
                };
                let memmap_prefix = if scope == "IoHwAb" { "IOHWAB" } else { scope };
                let prefix = if runnable {
                    format!("{memmap_prefix}_SEC_CODE {}", symbol.return_type)
                } else {
                    format!("RTE_{scope}_SEC_CODE {}", symbol.return_type)
                };
                let signature = |params: &[String]| {
                    c_layout::signature(&prefix, &symbol.symbol, params, ";", true)
                };
                let suppression = (unnamed && symbol.arguments.len() > usize::from(multi)).then_some((
                    "misra-c2012-8.2",
                    "MR12 RULE 8.2 VIOLATION: SWS_Rte_06705 requires\n * nameless parameters; ordered parameter contracts and typed consumers preserve the interface.",
                ));
                let brief = if let Some(port) = port {
                    if port.queued_sender {
                        "Enqueue a sample for each connected receiver."
                    } else if port.queue_length.is_some() {
                        "Read the oldest queued sample for this receiver."
                    } else if port.read {
                        "Read this receiver's current value and reception status."
                    } else {
                        "Publish the selected sender value."
                    }
                } else if runnable {
                    "Execute the configured component runnable or synchronous server role."
                } else {
                    "Call the selected synchronous component server."
                };
                if runnable {
                    let emit = |output: &mut String, parameters: &[String]| {
                        c_layout::begin_section(output, memmap_prefix, scope, "CODE");
                        output.push('\n');
                        declaration(output, brief, &signature(parameters), &docs, suppression);
                        output.push_str(&c_layout::section(memmap_prefix, scope, "CODE", false));
                        output.push('\n');
                    };
                    if multi {
                        functions.push_str("#ifdef RTE_CORE\n");
                        parameters[0] = format!("const Rte_CDS_{scope} *self");
                        emit(&mut functions, &parameters);
                        functions.push_str("#else\n");
                        parameters[0] = "Rte_Instance self".into();
                    }
                    emit(&mut functions, &parameters);
                    if multi {
                        functions.push_str("#endif\n");
                    }
                } else {
                    let prefix = format!("RTE_{scope}");
                    c_layout::begin_section(&mut functions, &prefix, "Rte", "CODE");
                    functions.push('\n');
                    declaration(
                        &mut functions,
                        brief,
                        &signature(&parameters),
                        &docs,
                        suppression,
                    );
                    functions.push_str(&c_layout::section(&prefix, "Rte", "CODE", false));
                }
                if !runnable {
                    if multi {
                        functions.push_str("#endif\n");
                        continue;
                    }
                    let alias = component
                        .data_ports
                        .iter()
                        .find(|port| {
                            super::composition::data_symbol(component, port) == symbol.symbol
                        })
                        .map(|port| port.api_symbol.as_str())
                        .or_else(|| {
                            component
                                .operations
                                .iter()
                                .find(|operation| {
                                    operation.read
                                        && operation.implementation_symbol == symbol.symbol
                                })
                                .map(|operation| operation.api_symbol.as_str())
                        })
                        .or_else(|| {
                            composition
                                .mode_machines
                                .iter()
                                .flat_map(|machine| &machine.apis)
                                .find(|api| api.symbol == symbol.symbol)
                                .map(|api| api.alias.as_str())
                        });
                    if let Some(alias) = alias {
                        macros.push_str(&api_visibility(component, symbol));
                        macros.push_str(&format!(
                            r#"#ifndef RTE_CORE
{}#endif
"#,
                            c_layout::retained_defines(
                                &[(alias, symbol.symbol.as_str())],
                                "Alias.",
                                if scope == "DcmService"
                                    && symbol.symbol == "Rte_Call_DcmService_DataServices_ApplicationValue_ReadData"
                                {
                                    &["Rte_Call_DataServices_ApplicationValue_ReadData"]
                                } else { &[] },
                            )
                        ));
                        macros.push_str("#endif\n");
                    }
                    functions.push_str("#endif\n");
                }
            }
            let name = component
                .header
                .trim_start_matches("include/Rte_")
                .trim_end_matches(".h");
            let checks =
                c_layout::release_check(&format!("Rte_{name}.h"), "Rte_MemMap.h", "MEMMAP");
            let guard = format!("RTE_{}_H", name.to_uppercase());
            let mut body = format!(
                r#"{includes}#include "Rte_Version.h"
#include "Rte_{scope}_Type.h"
#include "Rte_DataHandleType.h"
#include "MemMap_Version.h"
{versions}{checks}"#,
                includes = c_layout::banner("Includes"),
                versions = c_layout::banner("Version Checks"),
            );
            body.push_str(&c_layout::banner("Public Macros"));
            body.push_str(&macros);
            body.push('\n');
            body.push_str(c_layout::linkage(true));
            for (title, content) in [
                ("Public Types", types.as_str()),
                ("Public Data", data.as_str()),
                ("Public Functions & Callbacks", functions.as_str()),
            ] {
                c_layout::append_banner(&mut body, title, content);
            }
            body.push('\n');
            body.push_str(c_layout::linkage(false));
            let application_header = format!(
                "/** @file Application contract for {name}. */\n{}",
                c_layout::header(&guard, &body)
            );
            files.push((component.header.clone(), application_header.into_bytes()));
            if name == "Dem" {
                // The mapped service uses the diagnostic module's existing memory sections.
                continue;
            }
            files.push((
                format!("include/Rte_{name}_Type.h"),
                header(
                    &format!("RTE_{name}_TYPE_H"),
                    &format!(
                        "#include \"Rte_Type.h\"\n#include \"Rte_Dcm_Type.h\"\n{}{}",
                        c_layout::banner("Version Checks"),
                        c_layout::release_check(
                            &format!("Rte_{name}_Type.h"),
                            "Rte_Dcm_Type.h",
                            "DCM"
                        ),
                    ),
                ),
            ));
            if matches!(name, "IoHwAb" | "FiM") {
                // The service uses its own delivered BSW memory sections.
                continue;
            }
            files.push((
                format!("include/{name}_MemMap.h"),
                super::memmap::component(name).into_bytes(),
            ));
        }
        if description.dem.is_some() {
            files.push((
                "include/Rte_Dem_Type.h".into(),
                super::outputs::trusted_asset("runtime/os/include/Rte_Dem_Type.h")?
                    .bytes
                    .to_vec(),
            ));
        }
        let project = super::short_name(&composition.composition);
        for (path, bytes) in &mut files {
            if (path.ends_with(".c") || path.ends_with(".h"))
                && let Ok(text) = std::str::from_utf8(bytes)
            {
                *bytes =
                    c_layout::stamp_generated_file(path, None, Some(project), text).into_bytes();
            }
        }
        let provenance = serde_json::json!({ "format": "autosar-component-contract-v2", "profile": description.profile,
            "sources": description.sources, "validationDependencies": description.validation_dependencies,
            "ruleSetIdentity": description.rule_set_identity, "requiredExtensionDefinitions": description.required_extension_definitions,
            "composition": composition, "schedule": description.schedule,
            "symbols": description.symbols,
            "declarationOwners": description.symbols.iter().filter(|symbol| symbol.declaration_owner.starts_with("include/Rte_")).map(|symbol| (&symbol.symbol, &symbol.declaration_owner)).collect::<BTreeMap<_, _>>() });
        let mut bytes = serde_json::to_vec_pretty(&provenance)
            .map_err(|error| reject(self, error.to_string().into()))?;
        bytes.push(b'\n');
        files.push(("contract.json".into(), bytes));
        Ok(files)
    }
}

fn api_visibility(
    component: &super::composition::Component,
    symbol: &super::SymbolContract,
) -> String {
    let selectors: Vec<_> = component
        .runnables
        .iter()
        .filter(|runnable| runnable.bsw_target.is_none())
        .map(|runnable| {
            format!(
                "defined(RTE_RUNNABLEAPI_{})",
                super::short_name(&runnable.path)
            )
        })
        .collect();
    let mut conditions = vec![
        "defined(RTE_CORE)".to_owned(),
        format!(
            "({})",
            selectors
                .iter()
                .map(|selector| format!("!{selector}"))
                .collect::<Vec<_>>()
                .join(" && ")
        ),
    ];
    conditions.extend(
        component
            .runnables
            .iter()
            .filter(|runnable| symbol.consumers.contains(&runnable.path))
            .map(|runnable| {
                format!(
                    "defined(RTE_RUNNABLEAPI_{})",
                    super::short_name(&runnable.path)
                )
            }),
    );
    c_layout::condition("if", &conditions)
}

fn application_guard() -> &'static str {
    r#"#ifndef RTE_CORE
#ifdef RTE_APPLICATION_HEADER_FILE
#error Multiple application header files included.
#endif
/** Application-header singleton marker (SWS_Rte_01006). */
#define RTE_APPLICATION_HEADER_FILE
#endif

"#
}

// SWS_Rte_03706: only the public API takes self. Each PDS entry is
// already bound to one prototype's generated implementation.
fn multi_types(
    component: &super::composition::Component,
    symbols: &[super::SymbolContract],
    array_types: &std::collections::BTreeMap<String, String>,
    macros: &mut String,
    instance_disposition: &str,
) -> Result<String, Vec<PlanDiagnostic>> {
    let scope = super::short_name(&component.component);
    let mut types = String::new();
    let mut fields = String::new();
    let mut emitted = std::collections::BTreeSet::new();
    for ((ty, port), entries) in component.port_tables() {
        let define = emitted.insert(ty.clone());
        if define {
            types.push_str(&format!(
                "/** Bound port API functions. */\nstruct {ty}\n{{\n"
            ));
        }
        for (field, entry) in entries {
            let symbol = symbols
                .iter()
                .find(|s| s.symbol == entry.symbol)
                .ok_or_else(|| PlanDiagnostic::plan_premise(&entry.symbol))?;
            if define {
                let mut parameters = symbol
                    .arguments
                    .iter()
                    .map(|a| c_layout::parameter(&a.native_type, &a.name))
                    .collect::<Vec<_>>();
                if parameters.is_empty() {
                    parameters.push("void".into());
                }
                types.push_str(&format!(
                    "    /** Instance-bound {field} implementation. */\n"
                ));
                types.push_str(&c_layout::signature(
                    "    Std_ReturnType",
                    &format!("(*{field})"),
                    &parameters,
                    ";\n",
                    false,
                ));
            }
            // Avoid substituting a port token that happens to match a macro parameter.
            let handle = if port == "self" { "instance" } else { "self" };
            let mut formal = handle.to_owned();
            let mut values = Vec::new();
            let mut docs = format!("@param[in] {handle} Handle supplied to this runnable.\n");
            for (i, argument) in symbol.arguments.iter().enumerate() {
                let mut arg = format!("arg{i}");
                if arg == port {
                    arg.push('_');
                }
                let direction = match argument.direction.as_str() {
                    "OUT" => "out",
                    "INOUT" => "in,out",
                    _ => "in",
                };
                docs.push_str(&format!(
                    "@param[{direction}] {arg} Port argument {}.\n",
                    argument.name
                ));
                formal.push_str(&format!(", {arg}"));
                values.push(format!("({arg})"));
            }
            let status = if field.starts_with("Receive_") {
                "RTE_E_OK or RTE_E_LOST_DATA with a sample, RTE_E_NO_DATA or RTE_E_UNCONNECTED without a sample."
            } else if field.starts_with("Send_") {
                "RTE_E_LIMIT on queue overflow, otherwise RTE_E_OK including an unconnected sender."
            } else if field.starts_with("Read_") {
                "RTE_E_OK with the current value, RTE_E_NEVER_RECEIVED before first publication if enabled, or RTE_E_UNCONNECTED with the initial value."
            } else if field.starts_with("Write_") {
                "RTE_E_OK on publication or discard by an unconnected sender."
            } else {
                "Server status or RTE_E_OK for a void server. RTE_E_UNCONNECTED leaves outputs untouched."
            };
            let has_pointer_arg = symbol.arguments.iter().any(|argument| {
                array_types
                    .values()
                    .any(|native| native == argument.native_type.trim_start_matches("const "))
                    || argument.native_type.contains('*')
            });
            let ownership = if has_pointer_arg {
                "the RTE borrows argument storage until return."
            } else {
                "self handle is borrowed for this call; no pointer is retained."
            };
            docs.push_str(&format!("@return {status}\nPreconditions: started RTE, current instance and valid argument storage.\nContext: configured runnable outside exclusive areas.\nReentrancy: not reentrant for the same instance.\nOwnership: {ownership}"));
            macros.push_str(&api_visibility(component, symbol));
            macros.push_str("#ifndef RTE_CORE\n");
            let macro_one = format!(
                "#define {}({formal}) ((({handle})->{port}.{field})({}))",
                entry.alias,
                values.join(", ")
            );
            let macro_def = if macro_one.len() <= 120 {
                macro_one
            } else {
                format!(
                    "#define {}({formal}) \\\n    ((({handle})->{port}.{field})({}))",
                    entry.alias,
                    values.join(", ")
                )
            };
            declaration(
                macros,
                &format!("Invoke {field} on port {port}."),
                &macro_def,
                &docs,
                None,
            );
            macros.push_str("#endif\n#endif\n");
        }
        if define {
            types.push_str("};\n");
        }
        fields.push_str(&format!(
            "    /** Bindings for port {port}. */\n    struct {ty} {port};\n"
        ));
    }
    types.push_str(&format!(
        r#"/** Immutable port bindings and prototype ordinal (SWS_Rte_07838). */
struct Rte_CDS_{scope}
{{
{fields}    uint8 Instance_Id; /**< Zero-based prototype ordinal. */
}};
/** Read-only instance descriptor type. */
typedef struct Rte_CDS_{scope} Rte_CDS_{scope};
#ifndef RTE_CORE
/** Valid only for the instance supplied to the runnable. */
{instance_disposition}typedef const Rte_CDS_{scope} *Rte_Instance;
#endif
"#
    ));
    Ok(types)
}
