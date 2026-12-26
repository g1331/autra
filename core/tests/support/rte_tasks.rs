//! A local fanout with unequal FIFO depths, two ordered consumers and a task server.
use super::{mainline::*, os_variants::*};
use autosar_config_core::{
    ApplicationSource, integration::InputSource, prepare_ecu_project_with_applications,
    target::BuildTarget,
};
use std::path::Path;

fn mapping(name: &str, kind: &str, task: &str, event: Option<&str>, position: u16) -> String {
    let path = "/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping";
    let reference = |field: &str, target: &str| {
        format!(
            r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{path}/{field}</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/{target}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
        )
    };
    let target = reference("RteMappedToTaskRef", task);
    let bit = event
        .map(|e| reference("RteUsedOsEventRef", e))
        .unwrap_or_default();
    format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{path}</DEFINITION-REF>
<PARAMETER-VALUES>
<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{path}/RteEventIsMappedToTask</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
<ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{path}/RtePositionInTask</DEFINITION-REF><VALUE>{position}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>
</PARAMETER-VALUES><REFERENCE-VALUES>
<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-FOREIGN-REFERENCE-DEF">{path}/RteEventRef</DEFINITION-REF><VALUE-REF DEST="{kind}">/Application/Process/Behavior/{name}</VALUE-REF></ECUC-REFERENCE-VALUE>
{target}{bit}</REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#
    )
}

fn queue_port(s: &mut [InputSource], file: &str, port: &str, depth: u16) {
    let tag = if depth == 0 { "P" } else { "R" };
    let role = if depth == 0 { "SENDER" } else { "RECEIVER" };
    let length = if depth == 0 {
        String::new()
    } else {
        format!("<QUEUE-LENGTH>{depth}</QUEUE-LENGTH>")
    };
    xml_edit(
        s,
        file,
        |n| named(n, &format!("{tag}-PORT-PROTOTYPE"), port),
        |xml| xml.replace("ValueInterface", "QueueInterface"),
    );
    xml_edit(
        s,
        file,
        |n| {
            n.has_tag_name(format!("NONQUEUED-{role}-COM-SPEC").as_str())
                && n.ancestors()
                    .any(|p| named(p, &format!("{tag}-PORT-PROTOTYPE"), port))
        },
        |_| {
            format!(
                r#"<QUEUED-{role}-COM-SPEC><DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/QueueInterface/Value</DATA-ELEMENT-REF>{length}</QUEUED-{role}-COM-SPEC>"#
            )
        },
    );
    xml_edit(
        s,
        file,
        |n| named(n, "VARIABLE-ACCESS", &format!("{tag}{port}")),
        |xml| xml.replace("ValueInterface", "QueueInterface"),
    );
}

pub(crate) fn sources(extended: bool) -> Vec<InputSource> {
    let mut s = inputs();
    xml_edit(
        &mut s,
        "types.arxml",
        |n| named(n, "SENDER-RECEIVER-INTERFACE", "ValueInterface"),
        |xml| {
            format!("{xml}{}",xml.replace("ValueInterface","QueueInterface").replace("<TYPE-TREF", "<SW-DATA-DEF-PROPS><SW-DATA-DEF-PROPS-VARIANTS><SW-DATA-DEF-PROPS-CONDITIONAL><SW-IMPL-POLICY>QUEUED</SW-IMPL-POLICY></SW-DATA-DEF-PROPS-CONDITIONAL></SW-DATA-DEF-PROPS-VARIANTS></SW-DATA-DEF-PROPS><TYPE-TREF"))
        },
    );
    queue_port(&mut s, "ingress.arxml", "Value", 0);
    queue_port(&mut s, "process.arxml", "Value", 1);
    queue_port(&mut s, "observe.arxml", "Value", 2);
    let worker = extended.then_some("Ev_Data");
    let server = (!extended).then_some("Ev_Data");
    for (name, priority, bit) in [("Receiver", "5", worker), ("Server", "6", server)] {
        insert_os(
            &mut s,
            &task(
                name,
                priority,
                "1",
                "FULL",
                bit,
                &[],
                if bit.is_some() {
                    &["OSDEFAULTAPPMODE"]
                } else {
                    &[]
                },
            ),
        );
    }
    xml_edit(
        &mut s,
        "ecuc.arxml",
        |n| named(n, "ECUC-CONTAINER-VALUE", "Ev_IO"),
        |xml| {
            format!(
                "{xml}{}",
                xml.replace("Ev_IO", "Ev_Data").replace(">4<", ">8<")
            )
        },
    );
    let mut mappings = mapping(
        "InvokeTransform",
        "OPERATION-INVOKED-EVENT",
        "Server",
        server,
        0,
    );
    let (pulse, mut events, mut runnables) = add_periodic_receiver(&mut s, extended);
    mappings.push_str(&pulse);
    for (name, position, bit) in [
        ("Consume", 65535, worker),
        ("Prepare", 0, extended.then_some("Ev_Prepare")),
    ] {
        mappings.push_str(&mapping(
            name,
            "DATA-RECEIVED-EVENT",
            "Receiver",
            bit,
            position,
        ));
        events.push_str(&format!(r#"<DATA-RECEIVED-EVENT><SHORT-NAME>{name}</SHORT-NAME><START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">/Application/Process/Behavior/{name}Value</START-ON-EVENT-REF><DATA-IREF><CONTEXT-R-PORT-REF DEST="R-PORT-PROTOTYPE">/Application/Process/Value</CONTEXT-R-PORT-REF><TARGET-DATA-ELEMENT-REF DEST="VARIABLE-DATA-PROTOTYPE">/Types/QueueInterface/Value</TARGET-DATA-ELEMENT-REF></DATA-IREF></DATA-RECEIVED-EVENT>"#));
        runnables.push_str(&format!("<RUNNABLE-ENTITY><SHORT-NAME>{name}Value</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><SYMBOL>Process_{name}</SYMBOL></RUNNABLE-ENTITY>"));
    }
    xml_edit(
        &mut s,
        "ecuc.arxml",
        |n| {
            named(n, "ECUC-CONTAINER-VALUE", "ReadApplicationValue")
                && n.ancestors()
                    .any(|a| named(a, "ECUC-CONTAINER-VALUE", "Process"))
        },
        |_| mappings.clone(),
    );
    change(
        &mut s,
        "process.arxml",
        "</EVENTS>",
        &format!("{events}</EVENTS>"),
    );
    change(
        &mut s,
        "process.arxml",
        "</RUNNABLES>",
        &format!("{runnables}</RUNNABLES>"),
    );
    let access = format!(
        "<DATA-RECEIVE-POINT-BY-ARGUMENTS>{}</DATA-RECEIVE-POINT-BY-ARGUMENTS>",
        subtree(&s, "process.arxml", "VARIABLE-ACCESS", "RValue")
    );
    xml_edit(
        &mut s,
        "process.arxml",
        |n| n.has_tag_name("DATA-RECEIVE-POINT-BY-ARGUMENTS"),
        |_| String::new(),
    );
    change(
        &mut s,
        "process.arxml",
        "<SYMBOL>Process_Consume",
        &format!("{access}<SYMBOL>Process_Consume"),
    );
    s
}

pub(crate) fn generate(output: &Path, target: BuildTarget, extended: bool) {
    let plan = build(&sources(extended)).unwrap_or_else(|e| panic!("{e:#?}"));
    let apps = ["Ingress", "Process", "Observe"].map(|name| ApplicationSource {
        component_instance: format!("/Application/Pipeline/{name}Instance"),
        path: fixture(&format!("rte-tasks/{name}.c")),
    });
    prepare_ecu_project_with_applications(&plan, target, &apps)
        .unwrap_or_else(|e| panic!("{e:#?}"))
        .generate(output)
        .unwrap();
}

fn add_periodic_receiver(s: &mut [InputSource], extended: bool) -> (String, String, String) {
    let (target, bit) = if extended {
        xml_edit(
            s,
            "ecuc.arxml",
            |n| named(n, "ECUC-CONTAINER-VALUE", "Ev_IO"),
            |xml| {
                format!(
                    "{xml}{}{}",
                    xml.replace("Ev_IO", "Ev_Pulse").replace(">4<", ">16<"),
                    xml.replace("Ev_IO", "Ev_Prepare").replace(">4<", ">32<")
                )
            },
        );
        xml_edit(
            s,
            "ecuc.arxml",
            |n| {
                n.has_tag_name("ECUC-REFERENCE-VALUE")
                    && n.ancestors()
                        .any(|a| named(a, "ECUC-CONTAINER-VALUE", "Receiver"))
                    && n.children()
                        .any(|c| c.text() == Some("/Configuration/Os/Ev_Data"))
            },
            |xml| {
                format!(
                    "{xml}{}{}",
                    xml.replace("Ev_Data", "Ev_Pulse"),
                    xml.replace("Ev_Data", "Ev_Prepare")
                )
            },
        );
        ("Receiver", Some("Ev_Pulse"))
    } else {
        insert_os(s, &task("Pulse", "4", "1", "FULL", None, &[], &[]));
        ("Pulse", None)
    };
    let alarm = subtree(s, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Alarm_App")
        .replace("Alarm_App", "Alarm_Pulse")
        .replace("Task_Ecu", target)
        .replace("Ev_App", "Ev_Pulse");
    let alarm = if extended {
        alarm
    } else {
        let action = "/AUTOSAR/EcucDefs/Os/OsAlarm/OsAlarmAction/OsAlarmActivateTask";
        let start = alarm.find("<SHORT-NAME>SetEvent").unwrap();
        let end = start + alarm[start..].find("</REFERENCE-VALUES>").unwrap();
        format!(
            r#"{}<SHORT-NAME>Activate</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{action}</DEFINITION-REF><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{action}/OsAlarmActivateTaskRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Pulse</VALUE-REF></ECUC-REFERENCE-VALUE>{}"#,
            &alarm[..start],
            &alarm[end..]
        )
    };
    insert_os(s, &alarm);
    let map=mapping("PulseEvent","TIMING-EVENT",target,bit,1).replace("</REFERENCE-VALUES>",r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Rte/RteSwComponentInstance/RteEventToTaskMapping/RteUsedOsAlarmRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Alarm_Pulse</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES>"#);
    let runnable = if extended { "PrepareValue" } else { "Pulse" };
    let event = format!(
        r#"<TIMING-EVENT><SHORT-NAME>PulseEvent</SHORT-NAME><START-ON-EVENT-REF DEST="RUNNABLE-ENTITY">/Application/Process/Behavior/{runnable}</START-ON-EVENT-REF><PERIOD>0.01</PERIOD></TIMING-EVENT>"#
    );
    let body = if extended {
        String::new()
    } else {
        "<RUNNABLE-ENTITY><SHORT-NAME>Pulse</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><SYMBOL>Process_Pulse</SYMBOL></RUNNABLE-ENTITY>".into()
    };
    (map, event, body)
}

pub(crate) fn multi_sources(queued: bool) -> Vec<InputSource> {
    let mut s = if queued { sources(true) } else { inputs() };
    for file in ["process.arxml", "observe.arxml"] {
        change(
            &mut s,
            file,
            "<SUPPORTS-MULTIPLE-INSTANTIATION>false",
            "<SUPPORTS-MULTIPLE-INSTANTIATION>true",
        );
        xml_edit(
            &mut s,
            file,
            |n| n.has_tag_name("PORTS"),
            |xml| {
                xml.replace(
                    "<REQUIRED-INTERFACE-TREF",
                    "<MAY-BE-UNCONNECTED>true</MAY-BE-UNCONNECTED><REQUIRED-INTERFACE-TREF",
                )
            },
        );
    }
    // Leave two positions between the original application and the BSW transmit group.
    xml_edit(
        &mut s,
        "ecuc.arxml",
        |n| n.has_tag_name("AUTOSAR"),
        |xml| {
            let mut result = xml.to_owned();
            for n in (7..=12).rev() {
                result = result.replace(
                    &format!(
                        "RteBswPositionInTask</DEFINITION-REF>\n                      <VALUE>{n}<"
                    ),
                    &format!(
                        "RteBswPositionInTask</DEFINITION-REF>\n                      <VALUE>{}<",
                        n + 2
                    ),
                );
            }
            result
        },
    );
    for (name, left, right, pos) in [
        ("Observe", "Left", "Right", 6),
        ("Process", "ServerLeft", "ServerRight", 5),
    ] {
        if queued && name == "Process" {
            continue;
        }
        s = replaced(&s, &format!("{name}Instance"), left);
        for (file, tag) in [
            ("composition.arxml", "SW-COMPONENT-PROTOTYPE"),
            ("extract.arxml", "COMPONENT-IREF"),
            ("ecuc.arxml", "ECUC-INSTANCE-REFERENCE-VALUE"),
            ("ecuc.arxml", "ECUC-CONTAINER-VALUE"),
        ] {
            xml_edit(
                &mut s,
                file,
                |n| match tag {
                    "SW-COMPONENT-PROTOTYPE" => named(n, tag, left),
                    "ECUC-CONTAINER-VALUE" => named(n, tag, name),
                    _ => {
                        n.has_tag_name(tag)
                            && n.descendants()
                                .any(|e| e.text().is_some_and(|t| t.ends_with(&format!("/{left}"))))
                    }
                },
                |xml| {
                    let second = xml
                        .replace(left, right)
                        .replace(
                            &format!("<SHORT-NAME>{name}</SHORT-NAME>"),
                            &format!("<SHORT-NAME>{name}Right</SHORT-NAME>"),
                        )
                        .replace(
                            &format!("<VALUE>{pos}</VALUE>"),
                            &format!("<VALUE>{}</VALUE>", pos + 2),
                        );
                    format!("{second}{xml}")
                },
            );
        }
    }
    if queued {
        queue_port(&mut s, "process.arxml", "Result", 0);
        queue_port(&mut s, "observe.arxml", "Result", 1);
        let event = subtree(&s, "process.arxml", "DATA-RECEIVED-EVENT", "Consume")
            .replace("/Application/Process/", "/Application/Observe/");
        change(
            &mut s,
            "observe.arxml",
            "</EVENTS>",
            &format!("{event}</EVENTS>"),
        );
        change(
            &mut s,
            "observe.arxml",
            "</RUNNABLES>",
            "<RUNNABLE-ENTITY><SHORT-NAME>ConsumeValue</SHORT-NAME><CAN-BE-INVOKED-CONCURRENTLY>false</CAN-BE-INVOKED-CONCURRENTLY><SYMBOL>Observe_Arrival</SYMBOL></RUNNABLE-ENTITY></RUNNABLES>",
        );
        for (instance, task_name, priority) in [
            ("Observe", "ArrivalLeft", "7"),
            ("ObserveRight", "ArrivalRight", "8"),
        ] {
            insert_os(
                &mut s,
                &task(task_name, priority, "1", "FULL", None, &[], &[]),
            );
            let activation = mapping("Consume", "DATA-RECEIVED-EVENT", task_name, None, 0)
                .replace("/Application/Process/", "/Application/Observe/");
            xml_edit(
                &mut s,
                "ecuc.arxml",
                |n| named(n, "ECUC-CONTAINER-VALUE", instance),
                |xml| {
                    xml.replace(
                        "</SUB-CONTAINERS>",
                        &format!("{activation}</SUB-CONTAINERS>"),
                    )
                },
            );
        }
    }
    s
}

// Wrap a pipeline prototype, keeping the application and its event mappings intact.
fn wrap(
    s: &mut Vec<InputSource>,
    child: &str,
    ty: &str,
    outer: &str,
    ports: &[(&str, &str)],
    queued: bool,
) {
    let file = "composition.arxml";
    let original = subtree(s, file, "SW-COMPONENT-PROTOTYPE", child);
    let prototype = format!(
        r#"<SW-COMPONENT-PROTOTYPE><SHORT-NAME>{outer}</SHORT-NAME><TYPE-TREF DEST="COMPOSITION-SW-COMPONENT-TYPE">/Application/{outer}</TYPE-TREF></SW-COMPONENT-PROTOTYPE>"#
    );
    change(s, file, &original, &prototype);
    let before = format!("/Application/Pipeline/{child}");
    let after = format!("/Application/Pipeline/{outer}");
    let inner = format!("/Application/{outer}/{child}");
    change(
        s,
        "ecuc.arxml",
        &format!("{before}</TARGET-REF>"),
        &format!("{after}</TARGET-REF>"),
    );
    let tag = if ty == "View" {
        "CONTEXT-COMPONENT-REF"
    } else {
        "TARGET-COMPONENT-REF"
    };
    change(
        s,
        "extract.arxml",
        &format!(r#"<{tag} DEST="SW-COMPONENT-PROTOTYPE">{before}"#),
        &format!(
            r#"<CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">{after}</CONTEXT-COMPONENT-REF><{tag} DEST="SW-COMPONENT-PROTOTYPE">{inner}"#
        ),
    );
    if !ports.is_empty() {
        xml_edit(
            s,
            file,
            |n| named(n, "COMPOSITION-SW-COMPONENT-TYPE", "Pipeline"),
            |xml| {
                xml.replace(&before, &after).replace(
                    &format!("/Application/{ty}/"),
                    &format!("/Application/{outer}/"),
                )
            },
        );
    }
    if ty != "View" {
        *s = replaced(s, &before, &inner);
    }
    let mut boundary = String::new();
    let mut connectors = String::new();
    for &(side, port) in ports {
        let role = if side == "P" { "PROVIDED" } else { "REQUIRED" };
        let (kind, interface) = if port == "ResultService" {
            ("CLIENT-SERVER", "ScalarService")
        } else {
            (
                "SENDER-RECEIVER",
                if queued {
                    "QueueInterface"
                } else {
                    "ValueInterface"
                },
            )
        };
        boundary.push_str(&format!(r#"<{side}-PORT-PROTOTYPE><SHORT-NAME>{port}</SHORT-NAME><{role}-INTERFACE-TREF DEST="{kind}-INTERFACE">/Types/{interface}</{role}-INTERFACE-TREF></{side}-PORT-PROTOTYPE>"#));
        connectors.push_str(&format!(r#"<DELEGATION-SW-CONNECTOR><SHORT-NAME>Expose{port}</SHORT-NAME>
<INNER-PORT-IREF><{side}-PORT-IN-COMPOSITION-INSTANCE-REF>
<CONTEXT-COMPONENT-REF DEST="SW-COMPONENT-PROTOTYPE">{inner}</CONTEXT-COMPONENT-REF>
<TARGET-{side}-PORT-REF DEST="{side}-PORT-PROTOTYPE">/Application/{ty}/{port}</TARGET-{side}-PORT-REF>
</{side}-PORT-IN-COMPOSITION-INSTANCE-REF></INNER-PORT-IREF>
<OUTER-PORT-REF DEST="{side}-PORT-PROTOTYPE">/Application/{outer}/{port}</OUTER-PORT-REF></DELEGATION-SW-CONNECTOR>"#));
    }
    let group = |tag: &str, content: String| {
        if content.is_empty() {
            String::new()
        } else {
            format!("<{tag}>{content}</{tag}>")
        }
    };
    change(
        s,
        file,
        "</ELEMENTS>",
        &format!(
            "<COMPOSITION-SW-COMPONENT-TYPE><SHORT-NAME>{outer}</SHORT-NAME>{}<COMPONENTS>{original}</COMPONENTS>{}</COMPOSITION-SW-COMPONENT-TYPE></ELEMENTS>",
            group("PORTS", boundary),
            group("CONNECTORS", connectors)
        ),
    );
}

pub(crate) fn delegated_sources(queued: bool) -> Vec<InputSource> {
    let mut s = multi_sources(queued);
    let receivers = [("R", "Value"), ("R", "Result"), ("R", "ResultService")];
    wrap(&mut s, "Left", "Observe", "View", &receivers, queued);
    wrap(&mut s, "View", "View", "A", &receivers, queued);
    wrap(&mut s, "Right", "Observe", "B", &[], queued);
    xml_edit(
        &mut s,
        "composition.arxml",
        |n| named(n, "SW-COMPONENT-PROTOTYPE", "Right"),
        |xml| xml.replace("Right", "Left"),
    );
    s = replaced(&s, "/Application/B/Right", "/Application/B/Left");
    wrap(
        &mut s,
        if queued {
            "ProcessInstance"
        } else {
            "ServerLeft"
        },
        "Process",
        "C",
        &[("R", "Value"), ("P", "Result"), ("P", "ResultService")],
        queued,
    );
    s
}

pub(crate) fn generate_multi(output: &Path, target: BuildTarget, queued: bool, delegated: bool) {
    let sources = if delegated {
        delegated_sources(queued)
    } else {
        multi_sources(queued)
    };
    let plan = build(&sources).unwrap_or_else(|e| panic!("{e:#?}"));
    let apps = [
        ("Ingress", "IngressInstance"),
        ("Observe", "Left"),
        (
            "Process",
            if queued {
                "ProcessInstance"
            } else {
                "ServerLeft"
            },
        ),
    ]
    .map(|(name, instance)| ApplicationSource {
        component_instance: format!(
            "/Application/{}/{instance}",
            match (delegated, name) {
                (true, "Observe") => "View",
                (true, "Process") => "C",
                _ => "Pipeline",
            }
        ),
        path: fixture(&format!(
            "{}/{name}.c",
            if queued && name == "Ingress" {
                "rte-tasks"
            } else {
                "rte-instances"
            }
        )),
    });
    prepare_ecu_project_with_applications(&plan, target, &apps)
        .unwrap_or_else(|e| panic!("{e:#?}"))
        .generate(output)
        .unwrap();
}

#[test]
fn shared_server_task_is_rejected_before_emission() {
    for extended in [true, false] {
        let mut inputs = sources(extended);
        for (file, tag) in [
            ("types.arxml", "CLIENT-SERVER-OPERATION"),
            ("process.arxml", "SERVER-COM-SPEC"),
            ("process.arxml", "OPERATION-INVOKED-EVENT"),
            ("process.arxml", "RUNNABLE-ENTITY"),
            ("observe.arxml", "CLIENT-COM-SPEC"),
            ("observe.arxml", "SYNCHRONOUS-SERVER-CALL-POINT"),
        ] {
            xml_edit(
                &mut inputs,
                file,
                |n| {
                    n.has_tag_name(tag)
                        && n.descendants()
                            .any(|c| c.text().is_some_and(|t| t.ends_with("Transform")))
                },
                |xml| format!("{xml}{}", xml.replace("Transform", "Double")),
            );
        }
        xml_edit(
            &mut inputs,
            "ecuc.arxml",
            |n| {
                n.has_tag_name("ECUC-CONTAINER-VALUE")
                    && n.children().any(|c| {
                        c.text()
                            .is_some_and(|t| t.ends_with("/RteEventToTaskMapping"))
                    })
                    && n.descendants()
                        .any(|c| c.text().is_some_and(|t| t.ends_with("/InvokeTransform")))
            },
            |xml| {
                format!(
                    "{xml}{}",
                    mapping(
                        "InvokeDouble",
                        "OPERATION-INVOKED-EVENT",
                        "Server",
                        (!extended).then_some("Ev_Data"),
                        1
                    )
                )
            },
        );

        let errors = build(&inputs)
            .err()
            .expect("each server operation requires a dedicated task");
        assert!(
            errors.iter().any(|d| d.code == "SERVER_TASK_MAPPING"
                && d.object
                    .as_deref()
                    .is_some_and(|p| p.contains("/Process/Behavior/Invoke"))),
            "{errors:?}"
        );
    }
}
