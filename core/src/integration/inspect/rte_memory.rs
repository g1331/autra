//! RTE-owned receiver allocations shared by C emission and the BSW description.
use super::composition::{CompositionContract, Endpoint};

pub(in crate::integration) struct Receiver {
    pub endpoint: Endpoint,
    pub scope: String,
    pub name: String,
    pub native_type: String,
    pub initial_value: i64,
    pub array_initial: Vec<u8>,
    pub record_initial: Vec<String>,
    pub queue_length: Option<u16>,
    pub received: bool,
    pub expired: bool,
}

pub(in crate::integration) fn receivers(composition: &CompositionContract) -> Vec<Receiver> {
    let mut output = Vec::new();
    for component in &composition.components {
        for port in component.data_ports.iter().filter(|port| port.read) {
            let endpoint = Endpoint {
                instance: component.instance.clone(),
                port: port.path.clone(),
                member: port.element.clone(),
            };
            if port.queue_length.is_some() && !composition.data_connected(&endpoint) {
                continue;
            }
            let network = composition
                .network_endpoints
                .iter()
                .any(|network| network.endpoint == endpoint);
            output.push(Receiver {
                received: port.queue_length.is_none()
                    && (network
                        || (port.handle_never_received && composition.data_connected(&endpoint))),
                expired: network && port.queue_length.is_none(),
                endpoint,
                scope: super::short_name(&component.component).into(),
                name: format!("rte_value_{}", output.len()),
                native_type: port.c_type.clone(),
                initial_value: port.initial_value,
                array_initial: port.array_initial.clone(),
                record_initial: port
                    .record_members
                    .iter()
                    .map(|member| format!(".{} = {}", member.field, member.initializer))
                    .collect(),
                queue_length: port.queue_length,
            });
        }
    }
    output
}

#[derive(Default)]
pub(in crate::integration) struct Description {
    pub constants: String,
    pub variables: String,
    pub types: String,
}

/// InternalBehavior owns variables and constants; MemorySections alone do not describe objects.
pub(in crate::integration) fn description(
    plan: &super::PlanDescription,
) -> Result<Description, Vec<super::PlanDiagnostic>> {
    use std::collections::BTreeSet;
    let composition = plan.ecu_composition()?;
    let mut scalars = BTreeSet::from([
        "boolean".to_owned(),
        "uint8".to_owned(),
        "uint16".to_owned(),
    ]);
    let mut variables = String::new();
    let mut constants = String::new();
    let mut arrays = String::new();
    let props = |body: &str| {
        format!(
            "<SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL>{body}</SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS>"
        )
    };
    let object = |tag: &str, name: &str, datatype: &str| {
        let reference = if datatype.starts_with('/') {
            datatype.to_owned()
        } else {
            format!("/AUTOSAR_Rte/{datatype}")
        };
        format!(
            "<{tag}><SHORT-NAME>{name}</SHORT-NAME><TYPE-TREF DEST=\"IMPLEMENTATION-DATA-TYPE\">{reference}</TYPE-TREF></{tag}>"
        )
    };
    for (name, datatype) in [
        ("rte_lifecycle", "RteMemory_uint8"),
        ("schm_lifecycle", "RteMemory_uint8"),
    ] {
        variables.push_str(&object("VARIABLE-DATA-PROTOTYPE", name, datatype));
    }
    for activation in &plan.schedule.servers {
        let name = activation.storage_name();
        let operation = composition
            .components
            .iter()
            .filter(|c| c.instance == activation.instance)
            .flat_map(|c| &c.operations)
            .find(|op| op.event.as_ref() == Some(&activation.event))
            .ok_or_else(|| super::PlanDiagnostic::plan_premise(&activation.event))?;
        for (suffix, ty) in [
            ("pending", "RteMemory_boolean"),
            ("result", "RteMemory_uint8"),
        ] {
            variables.push_str(&object(
                "VARIABLE-DATA-PROTOTYPE",
                &format!("{name}_{suffix}"),
                ty,
            ));
        }
        for (index, identity) in operation.argument_types.iter().enumerate() {
            let ty = identity.rsplit(':').next().unwrap_or(identity);
            variables.push_str(&object(
                "VARIABLE-DATA-PROTOTYPE",
                &format!("{name}_arg_{index}"),
                ty,
            ));
        }
    }
    for receiver in receivers(composition) {
        let datatype = if receiver.array_initial.is_empty() && receiver.record_initial.is_empty() {
            scalars.insert(receiver.native_type.clone());
            format!("/AUTOSAR_Rte/RteMemory_{}", receiver.native_type)
        } else {
            let port = composition
                .components
                .iter()
                .flat_map(|component| &component.data_ports)
                .find(|port| port.path == receiver.endpoint.port)
                .ok_or_else(|| super::PlanDiagnostic::plan_premise(&receiver.endpoint.port))?;
            port.implementation_type.clone()
        };
        if let Some(depth) = receiver.queue_length {
            let name = receiver.name;
            let fifo_type = format!("RteMemory_{name}_fifo");
            let leaf = props(&format!(
                "<IMPLEMENTATION-DATA-TYPE-REF DEST=\"IMPLEMENTATION-DATA-TYPE\">{datatype}</IMPLEMENTATION-DATA-TYPE-REF>"
            ));
            arrays.push_str(&format!(
                "<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>{fifo_type}</SHORT-NAME><CATEGORY>ARRAY</CATEGORY><SUB-ELEMENTS><IMPLEMENTATION-DATA-TYPE-ELEMENT><SHORT-NAME>Sample</SHORT-NAME><CATEGORY>TYPE_REFERENCE</CATEGORY><ARRAY-SIZE>{depth}</ARRAY-SIZE><ARRAY-SIZE-SEMANTICS>FIXED-SIZE</ARRAY-SIZE-SEMANTICS>{leaf}</IMPLEMENTATION-DATA-TYPE-ELEMENT></SUB-ELEMENTS></IMPLEMENTATION-DATA-TYPE>"
            ));
            for (suffix, datatype) in [
                ("fifo", fifo_type.as_str()),
                ("head", "RteMemory_uint16"),
                ("count", "RteMemory_uint16"),
                ("lost", "RteMemory_boolean"),
            ] {
                variables.push_str(&object(
                    "VARIABLE-DATA-PROTOTYPE",
                    &format!("{name}_{suffix}"),
                    datatype,
                ));
            }
            continue;
        }
        variables.push_str(&object(
            "VARIABLE-DATA-PROTOTYPE",
            &receiver.name,
            &datatype,
        ));
        if receiver.received {
            variables.push_str(&object(
                "VARIABLE-DATA-PROTOTYPE",
                &format!("{}_received", receiver.name),
                "RteMemory_boolean",
            ));
        }
        if receiver.expired {
            variables.push_str(&object(
                "VARIABLE-DATA-PROTOTYPE",
                &format!("{}_expired", receiver.name),
                "RteMemory_boolean",
            ));
        }
    }
    for name in ["diagnostic_session_mode", "schm_authentication_mode"] {
        variables.push_str(&object("VARIABLE-DATA-PROTOTYPE", name, "RteMemory_uint8"));
    }
    for machine in composition.mode_machines.iter().filter(|machine| {
        !super::mode_binding::fixed_dcm(machine) && super::mode_binding::has_observer(machine)
    }) {
        scalars.insert(machine.base_type().to_owned());
        variables.push_str(&object(
            "VARIABLE-DATA-PROTOTYPE",
            &machine.variable,
            &format!("RteMemory_{}", machine.base_type()),
        ));
    }
    let mut types = String::new();
    for native in scalars {
        let underlying = composition
            .types
            .iter()
            .find(|datatype| datatype.symbol == native)
            .map_or(native.as_str(), |datatype| datatype.native_type.as_str());
        let bits = match underlying {
            "boolean" | "uint8" | "sint8" => 8,
            "uint16" | "sint16" => 16,
            "uint64" | "sint64" => 64,
            _ => 32,
        };
        let encoding = if underlying == "boolean" {
            "BOOLEAN"
        } else if underlying.starts_with("sint") {
            "2C"
        } else if underlying == "float32" {
            "IEEE754"
        } else {
            "NONE"
        };
        types.push_str(&format!("<SW-BASE-TYPE><SHORT-NAME>RteMemoryBase_{native}</SHORT-NAME><CATEGORY>FIXED_LENGTH</CATEGORY><BASE-TYPE-SIZE>{bits}</BASE-TYPE-SIZE><BASE-TYPE-ENCODING>{encoding}</BASE-TYPE-ENCODING><NATIVE-DECLARATION>{native}</NATIVE-DECLARATION></SW-BASE-TYPE><IMPLEMENTATION-DATA-TYPE><SHORT-NAME>RteMemory_{native}</SHORT-NAME><CATEGORY>VALUE</CATEGORY>{}</IMPLEMENTATION-DATA-TYPE>", props(&format!("<BASE-TYPE-REF DEST=\"SW-BASE-TYPE\">/AUTOSAR_Rte/RteMemoryBase_{native}</BASE-TYPE-REF>"))));
    }
    types.push_str(&arrays);
    let element = |name: &str, target: &str| {
        format!(
            "<IMPLEMENTATION-DATA-TYPE-ELEMENT><SHORT-NAME>{name}</SHORT-NAME><CATEGORY>TYPE_REFERENCE</CATEGORY>{}</IMPLEMENTATION-DATA-TYPE-ELEMENT>",
            props(&format!(
                "<IMPLEMENTATION-DATA-TYPE-REF DEST=\"IMPLEMENTATION-DATA-TYPE\">/AUTOSAR_Rte/{target}</IMPLEMENTATION-DATA-TYPE-REF>"
            ))
        )
    };
    types.push_str(&format!("<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>SchM_ConfigType</SHORT-NAME><CATEGORY>STRUCTURE</CATEGORY><SUB-ELEMENTS>{}</SUB-ELEMENTS></IMPLEMENTATION-DATA-TYPE>", element("partition", "RteMemory_uint16")));
    constants.push_str(&object(
        "PARAMETER-DATA-PROTOTYPE",
        "Ecu_SchMConfig",
        "SchM_ConfigType",
    ));
    let mut function_pointer = false;
    for component in composition.component_types() {
        let scope = super::short_name(&component.component);
        let cds = format!("Rte_CDS_{scope}");
        let mut fields = String::new();
        if component.instance_id.is_some() {
            let mut emitted = BTreeSet::new();
            for ((ty, port), entries) in component.port_tables() {
                if !function_pointer {
                    types.push_str("<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>RteMemory_FunctionPointer</SHORT-NAME><CATEGORY>FUNCTION_POINTER</CATEGORY></IMPLEMENTATION-DATA-TYPE>");
                    function_pointer = true;
                }
                if emitted.insert(ty.clone()) {
                    let members: String = entries
                        .keys()
                        .map(|name| element(name, "RteMemory_FunctionPointer"))
                        .collect();
                    types.push_str(&format!("<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>{ty}</SHORT-NAME><CATEGORY>STRUCTURE</CATEGORY><SUB-ELEMENTS>{members}</SUB-ELEMENTS></IMPLEMENTATION-DATA-TYPE>"));
                }
                fields.push_str(&element(&port, &ty));
            }
            fields.push_str(&element("Instance_Id", "RteMemory_uint8"));
        } else {
            fields.push_str(&element("Rte_Dummy", "RteMemory_uint8"));
        }
        types.push_str(&format!("<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>{cds}</SHORT-NAME><CATEGORY>STRUCTURE</CATEGORY><SUB-ELEMENTS>{fields}</SUB-ELEMENTS></IMPLEMENTATION-DATA-TYPE>"));
        for instance in composition
            .components
            .iter()
            .filter(|c| c.component == component.component)
        {
            constants.push_str(&object(
                "PARAMETER-DATA-PROTOTYPE",
                &format!("Rte_Instance_{}", instance.storage_scope()),
                &cds,
            ));
        }
    }
    Ok(Description {
        constants: format!("<CONSTANT-MEMORYS>{constants}</CONSTANT-MEMORYS>"),
        variables: format!("<STATIC-MEMORYS>{variables}</STATIC-MEMORYS>"),
        types,
    })
}
