use super::*;
use std::fmt::Write;
pub(super) fn argument(name: &str, kind: &str, direction: &str) -> String {
    format!(
        r#"<ARGUMENT-DATA-PROTOTYPE><SHORT-NAME>{name}</SHORT-NAME><TYPE-TREF DEST="IMPLEMENTATION-DATA-TYPE">/Types/{kind}</TYPE-TREF><DIRECTION>{direction}</DIRECTION><SERVER-ARGUMENT-IMPL-POLICY>USE-ARGUMENT-TYPE</SERVER-ARGUMENT-IMPL-POLICY></ARGUMENT-DATA-PROTOTYPE>"#
    )
}

pub(super) fn array_type(name: &str, length: u16) -> String {
    format!(
        r#"<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>{name}</SHORT-NAME><CATEGORY>ARRAY</CATEGORY><SUB-ELEMENTS><IMPLEMENTATION-DATA-TYPE-ELEMENT><SHORT-NAME>Byte</SHORT-NAME><CATEGORY>TYPE_REFERENCE</CATEGORY><ARRAY-SIZE>{length}</ARRAY-SIZE><ARRAY-SIZE-SEMANTICS>FIXED-SIZE</ARRAY-SIZE-SEMANTICS><SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><IMPLEMENTATION-DATA-TYPE-REF DEST="IMPLEMENTATION-DATA-TYPE">/Types/uint8</IMPLEMENTATION-DATA-TYPE-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS></IMPLEMENTATION-DATA-TYPE-ELEMENT></SUB-ELEMENTS></IMPLEMENTATION-DATA-TYPE>"#
    )
}

fn operation(name: &str, interface: &str, args: &str) -> String {
    let mut e = format!(
        r#"<POSSIBLE-ERROR-REF DEST="APPLICATION-ERROR">/Types/{interface}/E_NOT_OK</POSSIBLE-ERROR-REF>"#
    );
    if name == "CompareKey" {
        e.push_str(&format!(r#"<POSSIBLE-ERROR-REF DEST="APPLICATION-ERROR">/Types/{interface}/DCM_E_COMPARE_KEY_FAILED</POSSIBLE-ERROR-REF>"#));
    }
    format!(
        "<CLIENT-SERVER-OPERATION><SHORT-NAME>{name}</SHORT-NAME><ARGUMENTS>{args}</ARGUMENTS><POSSIBLE-ERROR-REFS>{e}</POSSIBLE-ERROR-REFS></CLIENT-SERVER-OPERATION>"
    )
}

pub(super) struct Op<'a>(pub &'a str, pub String, pub Option<&'a str>);
impl<'a> Edit<'a> {
    fn provider(&self) -> Result<(N<'a>, String, String, N<'a>)> {
        // Follow the existing DCM connector to its application provider and instance.
        let c = self
            .paths
            .values()
            .find(|n| {
                n.has_tag_name("ASSEMBLY-SW-CONNECTOR")
                    && n.descendants().any(|v| {
                        v.has_tag_name("TARGET-R-PORT-REF")
                            && v.text().is_some_and(|s| {
                                s.starts_with("/Services/DcmService/DataServices_")
                            })
                    })
            })
            .ok_or_else(|| invalid("DataServices"))?;
        let ctx = |tag| {
            child(*c, tag)
                .and_then(|n| child_text(n, "CONTEXT-COMPONENT-REF"))
                .ok_or_else(|| invalid(tag))
        };
        let instance = ctx("PROVIDER-IREF")?;
        let app =
            child_text(self.get(&instance)?, "TYPE-TREF").ok_or_else(|| invalid("TYPE-TREF"))?;
        let rte = self
            .all("RteSwComponentInstance")
            .into_iter()
            .find(|n| value(*n, "RteSoftwareComponentInstanceRef") == Ok(instance.as_str()))
            .ok_or_else(|| invalid(&instance))?;
        Ok((self.get(&app)?, instance, ctx("REQUESTER-IREF")?, rte))
    }
    pub fn bind(&mut self, interface: &str, mut types: String, operations: Vec<Op>) -> Result<()> {
        let (app_node, instance, client_instance, rte) = self.provider()?;
        let app = path_of(app_node);
        let behavior = app_node
            .descendants()
            .find(|n| n.has_tag_name("SWC-INTERNAL-BEHAVIOR"))
            .ok_or_else(|| invalid(&app))?;
        let behavior_path = path_of(behavior);
        let service = self.get("/Services/DcmService")?;
        let port = interface;
        for ty in ["Dcm_OpStatusType", "Dcm_NegativeResponseCodeType"] {
            if operations.iter().any(|op| op.1.contains(ty))
                && !self.paths.contains_key(&format!("/Types/{ty}"))
            {
                types.push_str(&format!(r#"<IMPLEMENTATION-DATA-TYPE><SHORT-NAME>{ty}</SHORT-NAME><CATEGORY>VALUE</CATEGORY><SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><BASE-TYPE-REF DEST="SW-BASE-TYPE">/Types/Base_uint8</BASE-TYPE-REF></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS><TYPE-EMITTER>Rte_Dcm_Type.h</TYPE-EMITTER></IMPLEMENTATION-DATA-TYPE>"#));
            }
        }
        let mut server_runnables = String::new();
        let mut client_runnables = String::new();
        let mut server_events = String::new();
        let mut mappings = String::new();

        let mut connectors = String::new();
        let mut specs = String::new();
        let mut clients = String::new();
        let mut declarations = String::new();
        for Op(name, args, callback) in operations {
            let symbol = callback
                .map(String::from)
                .unwrap_or_else(|| format!("App_{interface}_{name}"));
            if !valid_name(&symbol) {
                return Err(invalid(symbol));
            }

            let op = format!("/Types/{interface}/{name}");
            declarations.push_str(&operation(name, interface, &args));
            write!(specs, r#"<SERVER-COM-SPEC><OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{op}</OPERATION-REF><QUEUE-LENGTH>1</QUEUE-LENGTH></SERVER-COM-SPEC>"#).map_err(|_|invalid(interface))?;
            write!(clients, r#"<CLIENT-COM-SPEC><OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{op}</OPERATION-REF></CLIENT-COM-SPEC>"#).map_err(|_|invalid(interface))?;
            write!(client_runnables, r#"<RUNNABLE-ENTITY><SHORT-NAME>Dcm{interface}_{name}</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><SERVER-CALL-POINTS><SYNCHRONOUS-SERVER-CALL-POINT><SHORT-NAME>Call{name}</SHORT-NAME><OPERATION-IREF><CONTEXT-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Services/DcmService/{interface}</CONTEXT-R-PORT-REF><TARGET-REQUIRED-OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{op}</TARGET-REQUIRED-OPERATION-REF></OPERATION-IREF></SYNCHRONOUS-SERVER-CALL-POINT></SERVER-CALL-POINTS><SYMBOL>DcmService_{interface}_{name}</SYMBOL></RUNNABLE-ENTITY>"#).map_err(|_|invalid(interface))?;
            write!(server_runnables, r#"<RUNNABLE-ENTITY><SHORT-NAME>Server{interface}_{name}</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><SYMBOL>{symbol}</SYMBOL></RUNNABLE-ENTITY>"#).map_err(|_|invalid(interface))?;
            let event = format!("{behavior_path}/Invoke{interface}_{name}");
            write!(server_events, r#"<OPERATION-INVOKED-EVENT><SHORT-NAME>Invoke{interface}_{name}</SHORT-NAME><START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">{behavior_path}/Server{interface}_{name}</START-ON-EVENT-REF><OPERATION-IREF><CONTEXT-P-PORT-REF DEST="P-PORT-PROTOTYPE">{app}/{port}</CONTEXT-P-PORT-REF><TARGET-PROVIDED-OPERATION-REF DEST="CLIENT-SERVER-OPERATION">{op}</TARGET-PROVIDED-OPERATION-REF></OPERATION-IREF></OPERATION-INVOKED-EVENT>"#).map_err(|_|invalid(interface))?;
            write!(mappings, r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>Invoke{interface}_{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventIsMappedToTask</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteEventRef</DEFINITION-REF><VALUE-REF DEST="OPERATION-INVOKED-EVENT">{event}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#).map_err(|_|invalid(interface))?;
        }

        let bad_key = if interface.starts_with("SecurityAccess_") {
            "<APPLICATION-ERROR><SHORT-NAME>DCM_E_COMPARE_KEY_FAILED</SHORT-NAME><ERROR-CODE>11</ERROR-CODE></APPLICATION-ERROR>"
        } else {
            ""
        };
        write!(types, r#"<CLIENT-SERVER-INTERFACE><SHORT-NAME>{interface}</SHORT-NAME><IS-SERVICE>true</IS-SERVICE><SERVICE-KIND>DIAGNOSTIC-COMMUNICATION-MANAGER</SERVICE-KIND><OPERATIONS>{declarations}</OPERATIONS><POSSIBLE-ERRORS><APPLICATION-ERROR><SHORT-NAME>E_NOT_OK</SHORT-NAME><ERROR-CODE>1</ERROR-CODE></APPLICATION-ERROR>{bad_key}</POSSIBLE-ERRORS></CLIENT-SERVER-INTERFACE>"#).map_err(|_|invalid(interface))?;

        self.add(service,"PORTS",&format!(r#"<R-PORT-PROTOTYPE><SHORT-NAME>{interface}</SHORT-NAME><REQUIRED-COM-SPECS>{clients}</REQUIRED-COM-SPECS><REQUIRED-INTERFACE-TREF DEST="CLIENT-SERVER-INTERFACE">/Types/{interface}</REQUIRED-INTERFACE-TREF></R-PORT-PROTOTYPE>"#))?;
        self.add(app_node,"PORTS",&format!(r#"<P-PORT-PROTOTYPE><SHORT-NAME>{port}</SHORT-NAME><PROVIDED-COM-SPECS>{specs}</PROVIDED-COM-SPECS><PROVIDED-INTERFACE-TREF DEST="CLIENT-SERVER-INTERFACE">/Types/{interface}</PROVIDED-INTERFACE-TREF></P-PORT-PROTOTYPE>"#))?;
        write!(connectors, r#"<ASSEMBLY-SW-CONNECTOR><SHORT-NAME>Dcm{port}</SHORT-NAME><PROVIDER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">{instance}</CONTEXT-COMPONENT-REF><TARGET-P-PORT-REF DEST="P-PORT-PROTOTYPE">{app}/{port}</TARGET-P-PORT-REF></PROVIDER-IREF><REQUESTER-IREF><CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">{client_instance}</CONTEXT-COMPONENT-REF><TARGET-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Services/DcmService/{interface}</TARGET-R-PORT-REF></REQUESTER-IREF></ASSEMBLY-SW-CONNECTOR>"#).map_err(|_|invalid(interface))?;

        self.add(self.get("/Types")?, "ELEMENTS", &types)?;
        self.add(
            self.get("/Services/DcmService/Behavior")?,
            "RUNNABLES",
            &client_runnables,
        )?;
        self.add(behavior, "RUNNABLES", &server_runnables)?;
        self.add(behavior, "EVENTS", &server_events)?;
        self.add(rte, "SUB-CONTAINERS", &mappings)?;
        self.add(
            self.get(
                instance
                    .rsplit_once('/')
                    .ok_or_else(|| invalid(&instance))?
                    .0,
            )?,
            "CONNECTORS",
            &connectors,
        )
    }
    pub fn unbind(&mut self, interface: &str) -> Result<()> {
        let intf = self.get(&format!("/Types/{interface}"))?;
        // Resolve both ends and their operation events from actual references.
        // Any other consumer (including a second connector) remains a blocker.
        let requester = format!("/Services/DcmService/{interface}");
        let connector = self
            .paths
            .values()
            .find(|n| {
                n.has_tag_name("ASSEMBLY-SW-CONNECTOR")
                    && n.descendants().any(|v| {
                        v.has_tag_name("TARGET-R-PORT-REF") && v.text() == Some(&requester)
                    })
            })
            .copied()
            .ok_or_else(|| invalid(&requester))?;
        let port = connector
            .descendants()
            .find(|v| v.has_tag_name("TARGET-P-PORT-REF"))
            .and_then(|v| v.text())
            .ok_or_else(|| invalid(interface))?;
        self.remove(self.get(port)?)?;
        self.remove(self.get(&requester)?)?;
        self.remove(connector)?;
        let mut arrays = BTreeSet::new();
        for op in intf
            .descendants()
            .filter(|n| n.has_tag_name("CLIENT-SERVER-OPERATION"))
        {
            let operation = path_of(op);
            let owner = |tag: &str, target: &str| {
                self.paths
                    .values()
                    .copied()
                    .find(|n| {
                        n.has_tag_name(tag)
                            && n.descendants().any(|v| v.text() == Some(&operation))
                            && n.descendants().any(|v| v.text() == Some(target))
                    })
                    .ok_or_else(|| invalid(&operation))
            };
            let client = owner("RUNNABLE-ENTITY", &requester)?;
            let event = owner("OPERATION-INVOKED-EVENT", port)?;
            let event_path = path_of(event);
            let mapping = self
                .all("RteEventToTaskMapping")
                .into_iter()
                .find(|m| value(*m, "RteEventRef") == Ok(event_path.as_str()))
                .ok_or_else(|| invalid(&event_path))?;
            let server =
                child_text(event, "START-ON-EVENT-REF").ok_or_else(|| invalid(&event_path))?;
            for n in [client, event, mapping, self.get(&server)?] {
                self.remove(n)?;
            }
            for ty in op
                .descendants()
                .filter(|n| n.has_tag_name("TYPE-TREF"))
                .filter_map(|n| n.text())
            {
                let n = self.get(ty)?;
                if child_text(n, "CATEGORY").as_deref() == Some("ARRAY") {
                    arrays.insert(ty);
                }
            }
        }
        self.remove(intf)?;
        for p in arrays {
            self.remove(self.get(p)?)?;
        }
        for p in [
            "/Types/Dcm_OpStatusType",
            "/Types/Dcm_NegativeResponseCodeType",
        ] {
            if let Ok(n) = self.get(p)
                && intf.descendants().any(|v| v.text() == Some(p))
                && !self.paths.values().any(|other| {
                    other.has_tag_name("CLIENT-SERVER-INTERFACE")
                        && *other != intf
                        && other.descendants().any(|v| v.text() == Some(p))
                })
            {
                self.remove(n)?;
            }
        }
        Ok(())
    }
}
