//! OS configuration variants of the mainline fixture.
use super::mainline::*;
use autosar_config_core::integration::InputSource;
use autosar_config_core::target::BuildTarget;
use std::path::{Path, PathBuf};

pub(crate) fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(name)
}

pub(crate) fn replaced(sources: &[InputSource], before: &str, after: &str) -> Vec<InputSource> {
    let mut changed = false;
    let result = sources
        .iter()
        .map(|source| {
            let text = std::str::from_utf8(source.bytes()).unwrap();
            changed |= text.contains(before);
            InputSource::new(
                source.logical_path(),
                text.replace(before, after).into_bytes(),
            )
            .unwrap()
        })
        .collect();
    assert!(changed, "{before} is absent from the real input");
    result
}

/// Prepared files of `sources` with the reference echo application (the same
/// application as `single_component_project`), written to `root/project`.
pub(crate) fn project(
    sources: &[InputSource],
    root: &Path,
    target: BuildTarget,
) -> (PathBuf, Vec<(String, Vec<u8>)>) {
    let directory = root.join("project");
    let files = prepared(sources, root, target).into_files();
    write_files(&directory, &files);
    (directory, files)
}

/// The preparation `project` writes; its application source is `root/Ingress.c`.
pub(crate) fn prepared(
    sources: &[InputSource],
    root: &Path,
    target: BuildTarget,
) -> autosar_config_core::prepared::PreparedProject<'static> {
    prepare_with_task_bodies(sources, root, target, "")
}

fn prepare_with_task_bodies(
    sources: &[InputSource],
    root: &Path,
    target: BuildTarget,
    task_bodies: &str,
) -> autosar_config_core::prepared::PreparedProject<'static> {
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};
    let plan = build(sources).unwrap_or_else(|issues| panic!("{issues:?}"));
    let fixture_text =
        std::fs::read_to_string(fixture("component-pipeline/applications/Ingress.c")).unwrap();
    let application = root.join("Ingress.c");
    std::fs::write(
        &application,
        format!(
            "{}{task_bodies}",
            fixture_text.replace("        (void)Rte_Write_Value_Value(value);\n", "")
        ),
    )
    .unwrap();
    prepare_ecu_project_with_applications(
        &plan,
        target,
        &[ApplicationSource {
            component_instance: "/Application/Pipeline/IngressInstance".into(),
            path: application,
        }],
    )
    .unwrap_or_else(|issues| panic!("{issues:?}"))
}

const OS: &str = "/AUTOSAR/EcucDefs/Os";

fn container(name: &str, kind: &str, content: &str) -> String {
    format!(
        "<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{OS}/{kind}</DEFINITION-REF>{content}</ECUC-CONTAINER-VALUE>"
    )
}

fn reference(kind: &str, name: &str, target: &str) -> String {
    format!(
        "<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">{OS}/{kind}/{name}</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">/Configuration/Os/{target}</VALUE-REF></ECUC-REFERENCE-VALUE>"
    )
}

fn setting(kind: &str, name: &str, value: &str, integer: bool) -> String {
    let (format, definition) = if integer {
        ("NUMERICAL", "INTEGER")
    } else {
        ("TEXTUAL", "ENUMERATION")
    };
    typed_setting(kind, name, value, format, definition)
}

fn typed_setting(kind: &str, name: &str, value: &str, format: &str, definition: &str) -> String {
    let dest = if definition == "FUNCTION-NAME" {
        "ECUC-FUNCTION-NAME-DEF".into()
    } else {
        format!("ECUC-{definition}-PARAM-DEF")
    };
    format!(
        "<ECUC-{format}-PARAM-VALUE><DEFINITION-REF DEST=\"{dest}\">{OS}/{kind}/{name}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-{format}-PARAM-VALUE>"
    )
}

pub(crate) fn isr(
    name: &str,
    category: &str,
    vector: Option<&str>,
    source: Option<&str>,
    priority: &str,
    resources: &[&str],
) -> String {
    let kind = "OsIsr";
    let mut params = setting(kind, "OsIsrCategory", category, false);
    params.push_str(&setting(kind, "AutraIsrPriority", priority, true));
    for (field, value) in [("AutraIsrVector", vector), ("AutraIsrSource", source)] {
        if let Some(value) = value {
            params.push_str(&setting(kind, field, value, true));
        }
    }
    let refs = resources
        .iter()
        .map(|resource| reference(kind, "OsIsrResourceRef", resource))
        .collect::<String>();
    let mut content = format!("<PARAMETER-VALUES>{params}</PARAMETER-VALUES>");
    if !refs.is_empty() {
        content.push_str(&format!("<REFERENCE-VALUES>{refs}</REFERENCE-VALUES>"));
    }
    container(name, kind, &content)
}

pub(crate) fn sc1_isr_variant() -> Vec<InputSource> {
    let mut sources = single_component_sources();
    let objects = [
        container("Ev_Probe", "OsEvent", ""),
        resource("Gate", "STANDARD", None),
        resource("GateAlias", "LINKED", Some("Gate")),
        task(
            "Task_Probe",
            "8",
            "1",
            "FULL",
            Some("Ev_Probe"),
            &["Gate"],
            &["OSDEFAULTAPPMODE"],
        ),
        isr("ProbeCat1", "CATEGORY_1", Some("4"), None, "8", &[]),
        isr(
            "ProbeCat2",
            "CATEGORY_2",
            Some("31"),
            Some("31"),
            "5",
            &["GateAlias"],
        ),
    ];
    insert_os(&mut sources, &objects.concat());
    sources
}

pub(crate) fn sc1_isr_project(
    root: &Path,
    target: BuildTarget,
) -> autosar_config_core::prepared::PreparedProject<'static> {
    std::fs::create_dir_all(root).unwrap();
    prepare_with_task_bodies(
        &sc1_isr_variant(),
        root,
        target,
        include_str!("../fixtures/os/sc1_isr_application.c"),
    )
}

pub(crate) fn insert_os(sources: &mut [InputSource], objects: &str) {
    // Extra tasks precede the owner to exercise selection by the RTE mapping.
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "Task_Ecu"),
        |text| format!("{objects}{text}"),
    );
}

pub(crate) fn task(
    name: &str,
    priority: &str,
    activations: &str,
    scheduling: &str,
    event: Option<&str>,
    resources: &[&str],
    modes: &[&str],
) -> String {
    let kind = "OsTask";
    let priority = setting(kind, "OsTaskPriority", priority, true);
    let activation = setting(kind, "OsTaskActivation", activations, true);
    let schedule = setting(kind, "OsTaskSchedule", scheduling, false);
    let references = event
        .map(|event| reference(kind, "OsTaskEventRef", event))
        .into_iter()
        .chain(
            resources
                .iter()
                .map(|name| reference(kind, "OsTaskResourceRef", name)),
        )
        .collect::<String>();
    let autostart = if modes.is_empty() {
        String::new()
    } else {
        let kind = "OsTask/OsTaskAutostart";
        let refs: String = modes
            .iter()
            .map(|name| reference(kind, "OsTaskAppModeRef", name))
            .collect();
        format!(
            "<SUB-CONTAINERS>{}</SUB-CONTAINERS>",
            container(
                "Autostart",
                kind,
                &format!("<REFERENCE-VALUES>{refs}</REFERENCE-VALUES>")
            )
        )
    };
    let references = if references.is_empty() {
        references
    } else {
        format!("<REFERENCE-VALUES>{references}</REFERENCE-VALUES>")
    };
    container(
        name,
        kind,
        &format!(
            "<PARAMETER-VALUES>{priority}{activation}{schedule}</PARAMETER-VALUES>{references}{autostart}"
        ),
    )
}

pub(crate) fn resource(name: &str, property: &str, link: Option<&str>) -> String {
    let kind = "OsResource";
    let property = setting(kind, "OsResourceProperty", property, false);
    let link = link.map_or_else(String::new, |target| {
        format!(
            "<REFERENCE-VALUES>{}</REFERENCE-VALUES>",
            reference(kind, "OsResourceLinkedResourceRef", target)
        )
    });
    container(
        name,
        kind,
        &format!("<PARAMETER-VALUES>{property}</PARAMETER-VALUES>{link}"),
    )
}

pub(crate) fn sc1_tasks_variant() -> Vec<InputSource> {
    let mut sources = counter_variant(false, 65535);
    let mode = "Service";
    let objects = [
        container(mode, "OsAppMode", ""),
        container("Ev_Service", "OsEvent", ""),
        resource("Gate", "STANDARD", None),
        resource("GateAlias", "LINKED", Some("Gate")),
        resource("GateService", "LINKED", Some("GateAlias")),
        resource("WorkGroup", "INTERNAL", None),
        task(
            "Task_Default",
            "8",
            "1",
            "FULL",
            None,
            &["WorkGroup"],
            &["OSDEFAULTAPPMODE"],
        ),
        task(
            "Task_Driver",
            "10",
            "1",
            "NON",
            None,
            &["Gate", "GateService"],
            &[mode],
        ),
        task(
            "Task_Worker",
            "20",
            "2",
            "FULL",
            None,
            &["WorkGroup", "GateService"],
            &[],
        ),
        task(
            "Task_Event",
            "1000",
            "1",
            "FULL",
            Some("Ev_Service"),
            &["Gate"],
            &["OSDEFAULTAPPMODE", mode],
        ),
    ];
    insert_os(&mut sources, &objects.concat());
    owner_service_mode(&mut sources, mode);
    sources
}

pub(crate) fn owner_service_mode(sources: &mut [InputSource], mode: &str) {
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "Autostart")
                && node
                    .ancestors()
                    .any(|node| named(node, "ECUC-CONTAINER-VALUE", "Task_Ecu"))
        },
        |text| {
            text.replacen(
                "<REFERENCE-VALUES>",
                &format!(
                    "<REFERENCE-VALUES>{}",
                    reference("OsTask/OsTaskAutostart", "OsTaskAppModeRef", mode)
                ),
                1,
            )
        },
    );
}

pub(crate) fn sc1_tasks_project(
    root: &Path,
    target: BuildTarget,
) -> autosar_config_core::prepared::PreparedProject<'static> {
    std::fs::create_dir_all(root).unwrap();
    prepare_with_task_bodies(
        &sc1_tasks_variant(),
        root,
        target,
        include_str!("../fixtures/os/sc1_tasks_application.c"),
    )
}

pub(crate) fn timing_counter(name: &str, hardware: bool, seconds: &str, children: &str) -> String {
    let def = "OsCounter";
    let kind = if hardware { "HARDWARE" } else { "SOFTWARE" };
    let parameters = [
        setting(def, "OsCounterType", kind, false),
        setting(def, "OsCounterMaxAllowedValue", "31", true),
        setting(def, "OsCounterMinCycle", "2", true),
        setting(def, "OsCounterTicksPerBase", "7", true),
        typed_setting(def, "OsSecondsPerTick", seconds, "NUMERICAL", "FLOAT"),
    ]
    .concat();
    container(
        name,
        def,
        &format!("<PARAMETER-VALUES>{parameters}</PARAMETER-VALUES>{children}"),
    )
}

fn timing_start(
    kind: &str,
    style: &str,
    start: &str,
    cycle: Option<&str>,
    modes: &[&str],
) -> String {
    let def = format!("{kind}/{kind}Autostart");
    let (start_field, cycle) = if let Some(cycle) = cycle {
        (
            "OsAlarmAlarmTime",
            setting(&def, "OsAlarmCycleTime", cycle, true),
        )
    } else {
        ("OsScheduleTableStartValue", String::new())
    };
    let style = setting(&def, &format!("{kind}AutostartType"), style, false);
    let start = setting(&def, start_field, start, true);
    let refs: String = modes
        .iter()
        .map(|mode| reference(&def, &format!("{kind}AppModeRef"), mode))
        .collect();
    container(
        "Autostart",
        &def,
        &format!(
            "<PARAMETER-VALUES>{style}{start}{cycle}</PARAMETER-VALUES><REFERENCE-VALUES>{refs}</REFERENCE-VALUES>"
        ),
    )
}

fn timing_alarm(name: &str, counter: &str, action: &str, autostart: &str) -> String {
    let def = "OsAlarm";
    let choice = format!(
        "<ECUC-CONTAINER-VALUE><SHORT-NAME>Action</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-CHOICE-CONTAINER-DEF\">{OS}/OsAlarm/OsAlarmAction</DEFINITION-REF><SUB-CONTAINERS>{action}</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>"
    );
    let counter = reference(def, "OsAlarmCounterRef", counter);
    container(
        name,
        def,
        &format!(
            "<REFERENCE-VALUES>{counter}</REFERENCE-VALUES><SUB-CONTAINERS>{autostart}{choice}</SUB-CONTAINERS>"
        ),
    )
}

fn timing_table(name: &str, counter: &str, repeat: bool, modes: &[&str], task: &str) -> String {
    let def = "OsScheduleTable";
    let point_def = "OsScheduleTable/OsScheduleTableExpiryPoint";
    let task_def = "OsScheduleTable/OsScheduleTableExpiryPoint/OsScheduleTableTaskActivation";
    let activate = container(
        "Activate",
        task_def,
        &format!(
            "<REFERENCE-VALUES>{}</REFERENCE-VALUES>",
            reference(task_def, "OsScheduleTableActivateTaskRef", task)
        ),
    );
    // Exercise sorting from source offsets, independent of XML declaration order.
    let points: String = [(if repeat { "RepeatLast" } else { "Last" }, "2"), ("First", "0")].into_iter().map(|(point, offset)| {
        let offset = setting(point_def, "OsScheduleTblExpPointOffset", offset, true);
        let mut actions = activate.clone();
        if !repeat && point == "First" {
            let field = "OsScheduleTable/OsScheduleTableExpiryPoint/OsScheduleTableEventSetting";
            let task = reference(field, "OsScheduleTableSetEventTaskRef", "Task_Observer");
            let event = reference(field, "OsScheduleTableSetEventRef", "Ev_First");
            actions.push_str(&container("Signal", field, &format!("<REFERENCE-VALUES>{task}{event}</REFERENCE-VALUES>")));
        }
        container(point, point_def, &format!(
            "<PARAMETER-VALUES>{offset}</PARAMETER-VALUES><SUB-CONTAINERS>{actions}</SUB-CONTAINERS>"
        ))
    }).collect();
    let start = timing_start(
        def,
        if repeat { "ABSOLUTE" } else { "RELATIVE" },
        "1",
        None,
        modes,
    );
    let duration = setting(
        def,
        "OsScheduleTableDuration",
        if repeat { "4" } else { "2" },
        true,
    );
    let repeating = typed_setting(
        def,
        "OsScheduleTableRepeating",
        if repeat { "true" } else { "false" },
        "NUMERICAL",
        "BOOLEAN",
    );
    let counter = reference(def, "OsScheduleTableCounterRef", counter);
    container(
        name,
        def,
        &format!(
            "<PARAMETER-VALUES>{duration}{repeating}</PARAMETER-VALUES><REFERENCE-VALUES>{counter}</REFERENCE-VALUES><SUB-CONTAINERS>{start}{points}</SUB-CONTAINERS>"
        ),
    )
}

pub(crate) fn sc1_timing_variant() -> Vec<InputSource> {
    let mut sources = counter_variant(false, 65535);
    let modes = ["OSDEFAULTAPPMODE", "Service"];
    let tc = "OsCounter/OsTimeConstant";
    let time_constant = container(
        "SecondaryThreshold",
        tc,
        &format!(
            "<PARAMETER-VALUES>{}</PARAMETER-VALUES>",
            typed_setting(tc, "OsTimeValue", "0.00625", "NUMERICAL", "FLOAT")
        ),
    );
    let activate = "OsAlarm/OsAlarmAction/OsAlarmActivateTask";
    let event = "OsAlarm/OsAlarmAction/OsAlarmSetEvent";
    let callback = "OsAlarm/OsAlarmAction/OsAlarmCallback";
    let increment = "OsAlarm/OsAlarmAction/OsAlarmIncrementCounter";
    let reference_action = |name, def, refs: String| {
        container(
            name,
            def,
            &format!("<REFERENCE-VALUES>{refs}</REFERENCE-VALUES>"),
        )
    };
    let objects = [
        container("Service", "OsAppMode", ""),
        container("Ev_Timing", "OsEvent", ""),
        container("Ev_First", "OsEvent", ""),
        task(
            "Task_Observer",
            "20",
            "1",
            "FULL",
            Some("Ev_Timing"),
            &[],
            &modes,
        )
        .replacen(
            "<REFERENCE-VALUES>",
            &format!(
                "<REFERENCE-VALUES>{}",
                reference("OsTask", "OsTaskEventRef", "Ev_First")
            ),
            1,
        ),
        task("Task_Activation", "21", "1", "FULL", None, &[], &[]),
        task("Task_Once", "22", "1", "FULL", None, &[], &[]),
        task("Task_Repeat", "23", "1", "FULL", None, &[], &[]),
        timing_counter("Hardware", true, "0.001", ""),
        timing_counter(
            "Secondary",
            false,
            "0.0025",
            &format!("<SUB-CONTAINERS>{time_constant}</SUB-CONTAINERS>"),
        ),
        timing_alarm(
            "Alarm_Drive",
            "SystemCounter",
            &reference_action(
                "Increment",
                increment,
                reference(increment, "OsAlarmIncrementCounterRef", "Secondary"),
            ),
            &timing_start("OsAlarm", "RELATIVE", "1", Some("1"), &modes),
        ),
        timing_alarm(
            "Alarm_Activation",
            "Hardware",
            &reference_action(
                "Activate",
                activate,
                reference(activate, "OsAlarmActivateTaskRef", "Task_Activation"),
            ),
            &timing_start("OsAlarm", "ABSOLUTE", "2", Some("0"), &modes),
        ),
        timing_alarm(
            "Alarm_Observer",
            "Secondary",
            &reference_action(
                "SetEvent",
                event,
                reference(event, "OsAlarmSetEventTaskRef", "Task_Observer")
                    + &reference(event, "OsAlarmSetEventRef", "Ev_Timing"),
            ),
            &timing_start("OsAlarm", "ABSOLUTE", "3", Some("0"), &modes[1..]),
        ),
        timing_alarm(
            "Alarm_Manual",
            "Secondary",
            &container(
                "Callback",
                callback,
                &format!(
                    "<PARAMETER-VALUES>{}</PARAMETER-VALUES>",
                    typed_setting(
                        callback,
                        "OsAlarmCallbackName",
                        "TimingCallback",
                        "TEXTUAL",
                        "FUNCTION-NAME"
                    )
                ),
            ),
            "",
        ),
        timing_table("Table_Once", "Secondary", false, &modes, "Task_Once"),
        timing_table("Table_Repeat", "Hardware", true, &modes, "Task_Repeat"),
    ];
    insert_os(&mut sources, &objects.concat());
    owner_service_mode(&mut sources, "Service");
    sources
}

pub(crate) fn sc1_timing_project(
    root: &Path,
    target: BuildTarget,
) -> autosar_config_core::prepared::PreparedProject<'static> {
    std::fs::create_dir_all(root).unwrap();
    prepare_with_task_bodies(
        &sc1_timing_variant(),
        root,
        target,
        include_str!("../fixtures/os/sc1_timing_application.c"),
    )
}

pub(crate) fn insert_ecuc_module(sources: &mut [InputSource], module_xml: &str) {
    xml_edit(
        sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-MODULE-CONFIGURATION-VALUES", "Os"),
        |text| format!("{module_xml}{text}"),
    );
}

pub(crate) fn gpt_channel_xml(
    name: &str,
    id: &str,
    mode: &str,
    freq_hz: &str,
    max_val: &str,
    wakeup: &str,
    notification: Option<&str>,
) -> String {
    let clk_ref = "/Configuration/Gpt/DriverConfiguration/ClockRef0";
    let base = "/AUTOSAR/EcucDefs/Gpt/GptChannelConfigSet/GptChannelConfiguration";
    let notif = notification.map_or_else(String::new, |sym| {
        format!(
            "<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-FUNCTION-NAME-DEF\">{base}/GptNotification</DEFINITION-REF><VALUE>{sym}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"
        )
    });
    format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{base}</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{base}/GptChannelId</DEFINITION-REF><VALUE>{id}</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{base}/GptChannelMode</DEFINITION-REF><VALUE>{mode}</VALUE></ECUC-TEXTUAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FLOAT-PARAM-DEF">{base}/GptChannelTickFrequency</DEFINITION-REF><VALUE>{freq_hz}</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-INTEGER-PARAM-DEF">{base}/GptChannelTickValueMax</DEFINITION-REF><VALUE>{max_val}</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{base}/GptEnableWakeup</DEFINITION-REF><VALUE>{wakeup}</VALUE></ECUC-NUMERICAL-PARAM-VALUE>{notif}</PARAMETER-VALUES><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{base}/GptChannelClkSrcRef</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">{clk_ref}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE>"#
    )
}

pub(crate) fn gpt_module_xml(
    channels_xml: &str,
    enable_notif_api: &str,
    wakeup_api: &str,
    predef_100us: &str,
    predef_1us: &str,
    report_wakeup: &str,
) -> String {
    let gpt = "/AUTOSAR/EcucDefs/Gpt";
    let opt = format!("{gpt}/GptConfigurationOfOptApiServices");
    let drv = format!("{gpt}/GptDriverConfiguration");
    let clk = format!("{drv}/GptClockReferencePoint");
    format!(
        r#"<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Gpt</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">{gpt}</DEFINITION-REF><IMPLEMENTATION-CONFIG-VARIANT>VARIANT-PRE-COMPILE</IMPLEMENTATION-CONFIG-VARIANT><CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>ChannelConfigSet</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{gpt}/GptChannelConfigSet</DEFINITION-REF><SUB-CONTAINERS>{channels_xml}</SUB-CONTAINERS></ECUC-CONTAINER-VALUE><ECUC-CONTAINER-VALUE><SHORT-NAME>OptApiServices</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{opt}</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{opt}/GptDeinitApi</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{opt}/GptEnableDisableNotificationApi</DEFINITION-REF><VALUE>{enable_notif_api}</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{opt}/GptTimeElapsedApi</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{opt}/GptTimeRemainingApi</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{opt}/GptVersionInfoApi</DEFINITION-REF><VALUE>false</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{opt}/GptWakeupFunctionalityApi</DEFINITION-REF><VALUE>{wakeup_api}</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES></ECUC-CONTAINER-VALUE><ECUC-CONTAINER-VALUE><SHORT-NAME>DriverConfiguration</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{drv}</DEFINITION-REF><PARAMETER-VALUES><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{drv}/GptDevErrorDetect</DEFINITION-REF><VALUE>true</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{drv}/GptPredefTimer100us32bitEnable</DEFINITION-REF><VALUE>{predef_100us}</VALUE></ECUC-NUMERICAL-PARAM-VALUE><ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-ENUMERATION-PARAM-DEF">{drv}/GptPredefTimer1usEnablingGrade</DEFINITION-REF><VALUE>{predef_1us}</VALUE></ECUC-TEXTUAL-PARAM-VALUE><ECUC-NUMERICAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-BOOLEAN-PARAM-DEF">{drv}/GptReportWakeupSource</DEFINITION-REF><VALUE>{report_wakeup}</VALUE></ECUC-NUMERICAL-PARAM-VALUE></PARAMETER-VALUES><SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>ClockRef0</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">{clk}</DEFINITION-REF><REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-REFERENCE-DEF">{clk}/GptClockReference</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Mcu/Module/Clock/ClockReference</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES></ECUC-CONTAINER-VALUE></SUB-CONTAINERS></ECUC-CONTAINER-VALUE></CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>"#
    )
}

pub(crate) fn os_driver_xml(channel_path: Option<&str>) -> String {
    let driver = "/AUTOSAR/EcucDefs/Os/OsCounter/OsDriver";
    let refs = channel_path.map_or_else(String::new, |target| {
        format!(
            "<REFERENCE-VALUES><ECUC-REFERENCE-VALUE><DEFINITION-REF DEST=\"ECUC-REFERENCE-DEF\">{driver}/OsGptChannelRef</DEFINITION-REF><VALUE-REF DEST=\"ECUC-CONTAINER-VALUE\">{target}</VALUE-REF></ECUC-REFERENCE-VALUE></REFERENCE-VALUES>"
        )
    });
    format!(
        "<SUB-CONTAINERS><ECUC-CONTAINER-VALUE><SHORT-NAME>OsDriver</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">{driver}</DEFINITION-REF>{refs}</ECUC-CONTAINER-VALUE></SUB-CONTAINERS>"
    )
}

pub(crate) fn gpt_hardware_counter_variant() -> Vec<InputSource> {
    let mut sources = counter_variant(false, 65535);
    let ch_os = gpt_channel_xml(
        "GptCh_Os2ms",
        "0",
        "GPT_CH_MODE_CONTINUOUS",
        "1000",
        "1000",
        "false",
        None,
    );
    let ch_oneshot = gpt_channel_xml(
        "GptCh_OneShot",
        "1",
        "GPT_CH_MODE_ONESHOT",
        "10000",
        "500",
        "false",
        None,
    );
    insert_ecuc_module(
        &mut sources,
        &gpt_module_xml(
            &format!("{ch_os}{ch_oneshot}"),
            "true",
            "false",
            "false",
            "GPT_PREDEF_TIMER_1US_DISABLED",
            "false",
        ),
    );
    let modes = ["OSDEFAULTAPPMODE"];
    let activate = "OsAlarm/OsAlarmAction/OsAlarmActivateTask";
    let objects = [
        task("Task_GptVerify", "20", "1", "FULL", None, &[], &modes),
        task("Task_GptAlarm", "21", "1", "FULL", None, &[], &[]),
        task("Task_GptTable", "22", "1", "FULL", None, &[], &[]),
        timing_counter(
            "GptHwCounter",
            true,
            "0.002",
            &os_driver_xml(Some("/Configuration/Gpt/ChannelConfigSet/GptCh_Os2ms")),
        ),
        timing_counter("InternalHwCounter", true, "0.001", ""),
        timing_alarm(
            "Alarm_Gpt",
            "GptHwCounter",
            &container(
                "Activate",
                activate,
                &format!(
                    "<REFERENCE-VALUES>{}</REFERENCE-VALUES>",
                    reference(activate, "OsAlarmActivateTaskRef", "Task_GptAlarm")
                ),
            ),
            &timing_start("OsAlarm", "ABSOLUTE", "2", Some("0"), &modes),
        ),
        timing_table("Table_Gpt", "GptHwCounter", true, &modes, "Task_GptTable"),
    ];
    insert_os(&mut sources, &objects.concat());
    sources
}

pub(crate) fn gpt_hardware_counter_project(
    root: &Path,
    target: BuildTarget,
) -> autosar_config_core::prepared::PreparedProject<'static> {
    std::fs::create_dir_all(root).unwrap();
    prepare_with_task_bodies(
        &gpt_hardware_counter_variant(),
        root,
        target,
        include_str!("../fixtures/os/gpt_hardware_counter_application.c"),
    )
}

pub(crate) fn file<'a>(files: &'a [(String, Vec<u8>)], name: &str) -> &'a str {
    std::str::from_utf8(
        &files
            .iter()
            .find(|(path, _)| path == name)
            .unwrap_or_else(|| panic!("{name} is not delivered"))
            .1,
    )
    .unwrap()
}

pub(crate) fn counter_variant(renamed: bool, maximum: u32) -> Vec<InputSource> {
    let mut sources = if renamed {
        replaced(
            &single_component_sources(),
            "SystemCounter",
            "RenamedCounter",
        )
    } else {
        single_component_sources()
    };
    if maximum != 65535 {
        parameter(
            &mut sources,
            if renamed {
                "RenamedCounter"
            } else {
                "SystemCounter"
            },
            "OsCounterMaxAllowedValue",
            &maximum.to_string(),
        );
    }
    sources
}

pub(crate) const RES_SCHEDULER: &str = "<ECUC-CONTAINER-VALUE><SHORT-NAME>RES_SCHEDULER</SHORT-NAME><DEFINITION-REF DEST=\"ECUC-PARAM-CONF-CONTAINER-DEF\">/AUTOSAR/EcucDefs/Os/OsResource</DEFINITION-REF><PARAMETER-VALUES><ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST=\"ECUC-ENUMERATION-PARAM-DEF\">/AUTOSAR/EcucDefs/Os/OsResource/OsResourceProperty</DEFINITION-REF><VALUE>STANDARD</VALUE></ECUC-TEXTUAL-PARAM-VALUE></PARAMETER-VALUES></ECUC-CONTAINER-VALUE>";

/// OsUseResScheduler (ECUC_Os_00049) with an optional explicit RES_SCHEDULER
/// OsResource in the selected OS module.
pub(crate) fn scheduler_variant(value: &str, resource: bool) -> Vec<InputSource> {
    let mut sources = single_component_sources();
    parameter(&mut sources, "OperatingSystem", "OsUseResScheduler", value);
    if resource {
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| named(node, "ECUC-MODULE-CONFIGURATION-VALUES", "Os"),
            |text| {
                let at = text.rfind("</CONTAINERS>").unwrap();
                format!("{}{RES_SCHEDULER}{}", &text[..at], &text[at..])
            },
        );
    }
    sources
}

/// Every OS trigger of the single-application project moved from alarms to
/// repeating schedule tables (expiry point offset 0, sync strategy NONE), as
/// in `os-timing/schedule_tables.arxml`.
pub(crate) fn schedule_table_variant() -> Vec<InputSource> {
    let tables = [InputSource::new(
        "tables.arxml",
        std::fs::read(fixture("os-timing/schedule_tables.arxml")).unwrap(),
    )
    .unwrap()];
    let mut sources = single_component_sources();
    for (alarm, table) in [("Alarm_Work", "Table_Work"), ("Alarm_App", "Table_App")] {
        let replacement = subtree(&tables, "tables.arxml", "ECUC-CONTAINER-VALUE", table);
        xml_edit(
            &mut sources,
            "ecuc.arxml",
            |node| named(node, "ECUC-CONTAINER-VALUE", alarm),
            |_| replacement.clone(),
        );
        sources = replaced(
            &sources,
            &format!("/Configuration/Os/{alarm}</VALUE-REF>"),
            &format!("/Configuration/Os/{table}/Point</VALUE-REF>"),
        );
    }
    sources = replaced(
        &sources,
        "/RteUsedOsAlarmRef<",
        "/RteUsedOsSchTblExpiryPointRef<",
    );
    replaced(
        &sources,
        "/RteBswUsedOsAlarmRef<",
        "/RteBswUsedOsSchTblExpiryPointRef<",
    )
}

/// An OS module renamed to `OsAlt` with OsUseResScheduler TRUE.
#[cfg(any(
    feature = "official-oracles",
    all(feature = "native-tests", any(windows, target_os = "linux"))
))]
pub(crate) fn renamed_os_variant() -> Vec<InputSource> {
    let mut sources = scheduler_variant("true", false);
    sources = replaced(
        &sources,
        "<SHORT-NAME>Os</SHORT-NAME>",
        "<SHORT-NAME>OsAlt</SHORT-NAME>",
    );
    replaced(&sources, "/Configuration/Os/", "/Configuration/OsAlt/")
}
