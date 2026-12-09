use super::super::component::{c_name, name, one, referenced};
use super::super::graph::Graph;
use super::super::{PlanDiagnostic, diagnostic, rte_types, short_name};
use super::{CompositionContract, DcmModeDefinition, Operation, Runnable, fail, path};
use std::borrow::Cow;
use std::collections::BTreeMap;

// Fixed R24-11 Dcm declarations. Dormant groups do not enable their services.
pub(in crate::integration) const DCM_MODES: &[DcmModeDefinition] = &[
    DcmModeDefinition {
        group: Cow::Borrowed("DcmDiagnosticSessionControl"),
        port: Cow::Borrowed("DiagnosticSessionControlModeSwitchInterface"),
        prototype: Cow::Borrowed("diagnosticSession"),
        modes: &[
            "DCM_DEFAULT_SESSION",
            "DCM_PROGRAMMING_SESSION",
            "DCM_EXTENDED_DIAGNOSTIC_SESSION",
            "DCM_SAFETY_SYSTEM_DIAGNOSTIC_SESSION",
        ],
    },
    DcmModeDefinition {
        group: Cow::Borrowed("DcmEcuReset"),
        port: Cow::Borrowed("EcuResetModeSwitchInterface"),
        prototype: Cow::Borrowed("ecuReset"),
        modes: &[
            "DCM_NONE",
            "DCM_HARD",
            "DCM_KEYONOFF",
            "DCM_SOFT",
            "DCM_JUMPTOBOOTLOADER",
            "DCM_JUMPTOSYSSUPPLIERBOOTLOADER",
            "DCM_EXECUTE",
        ],
    },
    DcmModeDefinition {
        group: Cow::Borrowed("DcmModeRapidPowerShutDown"),
        port: Cow::Borrowed("ModeRapidPowerShutDownModeSwitchInterface"),
        prototype: Cow::Borrowed("modeRapidPowerShutDown"),
        modes: &[
            "DCM_ENABLE_RAPIDPOWERSHUTDOWN",
            "DCM_DISABLE_RAPIDPOWERSHUTDOWN",
        ],
    },
    DcmModeDefinition {
        group: Cow::Borrowed("DcmControlDTCSetting"),
        port: Cow::Borrowed("ControlDTCSettingModeSwitchInterface"),
        prototype: Cow::Borrowed("controlDTCSetting"),
        modes: &["DCM_ENABLEDTCSETTING", "DCM_DISABLEDTCSETTING"],
    },
    DcmModeDefinition {
        group: Cow::Borrowed("DcmSecurityAccess"),
        port: Cow::Borrowed("SecurityAccessModeSwitchInterface"),
        prototype: Cow::Borrowed("securityAccess"),
        modes: &["DCM_SEC_LEV_LOCKED"],
    },
];

pub(in crate::integration) fn dcm_data_type_names(data: &str) -> [String; 3] {
    let data = c_name(short_name(data));
    [
        format!("Dcm_DataElement_{data}Type"),
        format!("Dcm_DataElement_{data}_ArrayType"),
        format!("Dcm_DataArrayTypeUint8_{data}Type"),
    ]
}

impl CompositionContract {
    /// Standard names for the primary fixed-length synchronous Dcm data interface.
    pub(in crate::integration) fn diagnostic_types(
        &self,
        diagnostic: &diagnostic::DiagnosticContract,
    ) -> Result<(String, String), Vec<PlanDiagnostic>> {
        let native = self
            .components
            .iter()
            .flat_map(|component| &component.operations)
            .find(|operation| {
                operation.port == diagnostic.client_port
                    && short_name(&operation.operation) == "ReadData"
            })
            .and_then(|operation| operation.arguments.first())
            .map(|argument| argument.native_type.clone())
            .ok_or_else(|| PlanDiagnostic::plan_premise(&diagnostic.client_port))?;
        let mut parameter = native;
        let mut typedefs = String::new();
        for alias in dcm_data_type_names(&diagnostic.data) {
            // Rte_Type.h already declares source array types, checked against the configured data size.
            if !self.array_types.values().any(|native| native == &alias) {
                typedefs.push_str(&format!("/** Alias of the selected fixed-length synchronous diagnostic data element.\n * MR12 RULE 2.3 VIOLATION: the selected Dcm interface publishes each required array type name.\n */\ntypedef {parameter} {alias};\n"));
                parameter = alias;
            }
        }
        let declarations = if typedefs.is_empty() {
            typedefs
        } else {
            format!(
                "/** Selected UINT8_N data (SWS_Dcm_91051, SWS_Dcm_91063, SWS_Dcm_01121). */\n{typedefs}"
            )
        };
        Ok((declarations, parameter))
    }

    /// The Dcm authentication state mode group every planned composition declares.
    pub(in crate::integration) fn authentication_modes(
        &self,
    ) -> Result<&DcmModeDefinition, Vec<PlanDiagnostic>> {
        self.dcm_modes
            .iter()
            .find(|definition| definition.group.starts_with("DcmAuthenticationState_"))
            .ok_or_else(|| PlanDiagnostic::plan_premise(&self.composition))
    }
}

pub(in crate::integration) fn dcm_mode_definitions(
    graph: &Graph,
    context: usize,
) -> Result<Vec<DcmModeDefinition>, Vec<PlanDiagnostic>> {
    let connections = graph.of_kind("ECUC-CONTAINER-VALUE").into_iter().filter(|index| {
        graph.text(*index, "DEFINITION-REF") == Some("/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsl/DcmDslProtocol/DcmDslProtocolRow/DcmDslConnection/DcmDslMainConnection")
    });
    // The selected protocol exports one deauthenticated mode, bound by its BSW declaration.
    let declared: BTreeMap<_, _> = connections
        .map(|index| (name(graph, index), index))
        .filter(|(suffix, _)| {
            graph
                .objects
                .contains_key(&format!("/AUTOSAR_Dcm/DcmAuthenticationState_{suffix}"))
        })
        .collect();
    let connection = one(
        graph,
        context,
        declared.into_values().collect(),
        "DIAGNOSTIC_REFERENCE",
    )?;
    let suffix = name(graph, connection);
    let mut definitions = super::DCM_MODES.to_vec();
    definitions.push(DcmModeDefinition {
        group: Cow::Owned(format!("DcmAuthenticationState_{suffix}")),
        port: Cow::Owned(format!("AuthenticationStateModeSwitchInterface_{suffix}")),
        prototype: Cow::Borrowed("authenticationState"),
        modes: &["DCM_DEAUTHENTICATED", "DCM_AUTHENTICATED"],
    });
    Ok(definitions)
}

pub(super) fn inspect_dcm_declarations(
    graph: &Graph,
    context: usize,
    definitions: &[DcmModeDefinition],
) -> Result<(), Vec<PlanDiagnostic>> {
    let dcm = graph
        .objects
        .get("/AUTOSAR_Dcm/Dcm")
        .copied()
        .ok_or_else(|| fail(graph, context, "TYPE_CONFLICT"))?;
    let provided = graph.descendants(dcm, "MODE-DECLARATION-GROUP-PROTOTYPE");
    if provided.len() != definitions.len() {
        return Err(fail(graph, dcm, "TYPE_CONFLICT"));
    }
    for definition in definitions {
        let group = graph
            .objects
            .get(&format!("/AUTOSAR_Dcm/{}", definition.group))
            .copied()
            .ok_or_else(|| fail(graph, dcm, "TYPE_CONFLICT"))?;
        let prototype = one(
            graph,
            dcm,
            provided
                .iter()
                .copied()
                .filter(|index| name(graph, *index) == definition.group)
                .collect(),
            "TYPE_CONFLICT",
        )?;
        let modes = graph.descendants(group, "MODE-DECLARATION");
        if graph.target(prototype, "TYPE-TREF") != Some(group)
            || graph.text(group, "CATEGORY") != Some("EXPLICIT_ORDER")
            || graph.text(group, "ON-TRANSITION-VALUE") != Some("255")
            || graph.target(group, "INITIAL-MODE-REF").is_none_or(|index| {
                !modes.contains(&index) || name(graph, index) != definition.modes[0]
            })
            || modes.len() != definition.modes.len()
            || !definition.modes.iter().enumerate().all(|(value, mode)| {
                modes.iter().any(|index| {
                    name(graph, *index) == *mode
                        && graph.text(*index, "VALUE") == Some(value.to_string().as_str())
                })
            })
        {
            return Err(fail(graph, group, "TYPE_CONFLICT"));
        }
    }
    Ok(())
}

/// SWS_Dcm_00698 / 01030: the standard service is stricter than a C signature.
pub(super) fn inspect_dcm_services(
    graph: &Graph,
    component: usize,
    operations: &[Operation],
    runnables: &[Runnable],
    port_arguments: &BTreeMap<String, Vec<rte_types::PortDefinedArgument>>,
) -> Result<(), Vec<PlanDiagnostic>> {
    let port = one(
        graph,
        component,
        graph
            .descendants(component, "P-PORT-PROTOTYPE")
            .into_iter()
            .filter(|port| name(graph, *port) == "DCMServices")
            .collect(),
        "SERVICE_TYPE_CONFLICT",
    )?;
    let interface = referenced(
        graph,
        port,
        "PROVIDED-INTERFACE-TREF",
        "SERVICE_TYPE_CONFLICT",
    )?;
    if name(graph, interface) != "DCMServices"
        || graph.text(interface, "IS-SERVICE") != Some("true")
        || port_arguments
            .get(&path(graph, port))
            .is_some_and(|args| !args.is_empty())
    {
        return Err(fail(graph, port, "SERVICE_TYPE_CONFLICT"));
    }
    let errors: BTreeMap<_, _> = graph
        .descendants(interface, "APPLICATION-ERROR")
        .into_iter()
        .map(|error| {
            (
                name(graph, error),
                graph
                    .text(error, "ERROR-CODE")
                    .and_then(rte_types::integer_constant),
            )
        })
        .collect();
    if errors != BTreeMap::from([("E_OK".into(), Some(0)), ("E_NOT_OK".into(), Some(1))]) {
        return Err(fail(graph, interface, "SERVICE_TYPE_CONFLICT"));
    }
    let servers: Vec<_> = operations
        .iter()
        .filter(|op| op.port == path(graph, port))
        .collect();
    if servers.len() != 4 {
        return Err(fail(graph, interface, "SERVICE_TYPE_CONFLICT"));
    }
    for (operation, arguments) in [
        (
            "GetSecurityLevel",
            vec![("SecLevel", "Dcm_SecLevelType *", "OUT")],
        ),
        (
            "GetSesCtrlType",
            vec![("SesCtrlType", "Dcm_SesCtrlType *", "OUT")],
        ),
        ("ResetToDefaultSession", vec![]),
        ("SetActiveDiagnostic", vec![("active", "boolean", "IN")]),
    ] {
        let server = servers
            .iter()
            .find(|server| server.operation == format!("{}/{operation}", path(graph, interface)))
            .ok_or_else(|| fail(graph, interface, "SERVICE_TYPE_CONFLICT"))?;
        let source = graph.index(&format!("{}/{operation}", path(graph, interface)))?;
        let expected_errors = if operation == "SetActiveDiagnostic" {
            BTreeMap::from([("RTE_E_DCMServices_E_OK".into(), 0)])
        } else {
            BTreeMap::from([
                ("RTE_E_DCMServices_E_OK".into(), 0),
                ("RTE_E_DCMServices_E_NOT_OK".into(), 1),
            ])
        };
        if server
            .arguments
            .iter()
            .map(|arg| {
                (
                    arg.name.as_str(),
                    arg.native_type.as_str(),
                    arg.direction.as_str(),
                )
            })
            .ne(arguments)
            || server.application_errors != expected_errors
        {
            return Err(fail(graph, source, "SERVICE_TYPE_CONFLICT"));
        }
        let target = runnables
            .iter()
            .find(|runnable| runnable.path == server.runnable)
            .and_then(|runnable| runnable.bsw_target.as_ref());
        if target.is_none_or(|target| target.contract.symbol != format!("Dcm_{operation}")) {
            return Err(fail(graph, source, "BSW_MAPPING_INVALID"));
        }
    }
    Ok(())
}
