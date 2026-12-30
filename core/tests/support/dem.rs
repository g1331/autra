//! Active Dem ECUC on the same generated host/NvM profile as the persistence tests.
use super::mainline::{change, named, parameter, subtree, xml_edit};
use autosar_config_core::integration::InputSource;

fn field(def: &str, name: &str, kind: &str, value: &str) -> String {
    let node = if kind == "ENUMERATION" {
        "TEXTUAL"
    } else {
        "NUMERICAL"
    };
    format!(
        r#"<ECUC-{node}-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{kind}-PARAM-DEF">/AUTOSAR/EcucDefs/Dem/{def}/{name}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-{node}-PARAM-VALUE>"#
    )
}

fn reference(def: &str, name: &str, target: &str, choice: bool) -> String {
    let kind = if choice { "CHOICE-" } else { "" };
    format!(
        r#"<ECUC-REFERENCE-VALUE><DEFINITION-REF DEST="ECUC-{kind}REFERENCE-DEF">/AUTOSAR/EcucDefs/Dem/{def}/{name}</DEFINITION-REF><VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/{target}</VALUE-REF></ECUC-REFERENCE-VALUE>"#
    )
}

fn container(name: &str, def: &str, params: &str, refs: &str) -> String {
    let params = if params.is_empty() {
        String::new()
    } else {
        format!("<PARAMETER-VALUES>{params}</PARAMETER-VALUES>")
    };
    let refs = if refs.is_empty() {
        String::new()
    } else {
        format!("<REFERENCE-VALUES>{refs}</REFERENCE-VALUES>")
    };
    format!(
        r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/Dem/{def}</DEFINITION-REF>{params}{refs}</ECUC-CONTAINER-VALUE>"#
    )
}

fn append_children(parent: &str, children: &str) -> String {
    let end = parent.rfind("</SUB-CONTAINERS>").unwrap();
    format!("{}{children}{}", &parent[..end], &parent[end..])
}

fn schedule(sources: &mut Vec<InputSource>) {
    let bsw = sources
        .iter()
        .find(|source| source.logical_path() == "NvM.arxml")
        .unwrap();
    let xml = std::str::from_utf8(bsw.bytes())
        .unwrap()
        .replace("NvM", "Dem")
        .replace("<MODULE-ID>20", "<MODULE-ID>54");
    sources.push(InputSource::new("Dem.arxml", xml.into_bytes()).unwrap());
    let nvm = subtree(sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "NvM");
    // NvM appears first as the RTE BSW instance mapping; the actual module is a different tag.
    let dem = nvm.replace("NvM", "Dem");
    change(sources, "ecuc.arxml", &nvm, &format!("{dem}{nvm}"));
    for (name, position) in [
        ("NvM", "10"),
        ("Fee", "11"),
        ("Can_MainFunction_Read", "12"),
        ("Can_MainFunction_Write", "13"),
        ("Can_MainFunction_Mode", "14"),
        ("Can_MainFunction_BusOff", "15"),
    ] {
        parameter(sources, name, "RteBswPositionInTask", position);
    }
}

fn monitor(base: &str, name: &str, code: &str, id: &str, counter: bool) -> String {
    let event = "DemConfigSet/DemEventParameter";
    let with_dtc = base.replacen(
        "</REFERENCE-VALUES>",
        &format!(
            "{}</REFERENCE-VALUES>",
            reference(event, "DemDTCRef", &format!("Dem/Config/{code}"), false)
        ),
        1,
    );
    let with_dtc = with_dtc.replacen("UnavailableControllerEvent", name, 1);
    if counter {
        let choice = format!("{event}/DemDebounceAlgorithmClass/DemDebounceCounterBased");
        let input = container(
            "Counter",
            &choice,
            "",
            &reference(
                &choice,
                "DemDebounceCounterBasedClassRef",
                "Dem/Config/DebounceClass",
                false,
            ),
        );
        let old = with_dtc
            .find("<SHORT-NAME>MonitorInternal</SHORT-NAME>")
            .unwrap();
        let start = with_dtc[..old].rfind("<ECUC-CONTAINER-VALUE>").unwrap();
        let end = old
            + with_dtc[old..].find("</ECUC-CONTAINER-VALUE>").unwrap()
            + "</ECUC-CONTAINER-VALUE>".len();
        format!("{}{}{}", &with_dtc[..start], input, &with_dtc[end..]).replacen(
            "</REFERENCE-VALUES>",
            &format!(
                "{}</REFERENCE-VALUES>",
                reference(
                    event,
                    "DemEnableConditionGroupRef",
                    "Dem/General/AllConditions",
                    false
                )
            ),
            1,
        )
    } else {
        // The cloned fixture has exactly one integer value 1 for EventId following its definition.
        let definition = format!("{event}/DemEventId</DEFINITION-REF>");
        let field = with_dtc.find(&definition).unwrap();
        let start = field + with_dtc[field..].find("<VALUE>").unwrap();
        format!(
            "{}{}",
            &with_dtc[..start],
            with_dtc[start..].replacen("<VALUE>1</VALUE>", &format!("<VALUE>{id}</VALUE>"), 1)
        )
    }
}

pub(crate) fn sources() -> Vec<InputSource> {
    super::dem_services::with_services(without_services())
}

pub(super) fn without_services() -> Vec<InputSource> {
    let mut sources = super::persistence::sources();
    schedule(&mut sources);
    for (object, name, value) in [
        (
            "General",
            "DemClearDTCBehavior",
            "DEM_CLRRESP_NONVOLATILE_FINISH",
        ),
        ("General", "DemDevErrorDetect", "true"),
        ("General", "DemAvailabilitySupport", "DEM_NO_AVAILABILITY"),
        ("General", "DemDebounceCounterBasedSupport", "true"),
        ("General", "DemTaskTime", "0.002"),
        ("Primary", "DemDtcStatusAvailabilityMask", "127"),
        ("Primary", "DemMaxNumberEventEntryPrimary", "2"),
        ("Redundant", "NvMNvBlockLength", "24"),
        ("Redundant", "AutraNvMRomDefaultHex", &"00".repeat(24)),
    ] {
        parameter(&mut sources, object, name, value);
    }
    let block = "DemGeneral/DemNvRamBlockId";
    let condition = "DemGeneral/DemEnableCondition";
    let group = "DemGeneral/DemEnableConditionGroup";
    let general = [
        container(
            "Storage",
            block,
            "",
            &reference(block, "DemNvRamBlockIdRef", "NvM/Redundant", false),
        ),
        container(
            "Enabled",
            condition,
            &format!(
                "{}{}",
                field(condition, "DemEnableConditionId", "INTEGER", "3"),
                field(condition, "DemEnableConditionStatus", "BOOLEAN", "false")
            ),
            "",
        ),
        container(
            "AllConditions",
            group,
            "",
            &reference(group, "DemEnableConditionRef", "Dem/General/Enabled", false),
        ),
    ]
    .concat();
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| {
            named(node, "ECUC-CONTAINER-VALUE", "General")
                && node.children().any(|child| {
                    child
                        .text()
                        .is_some_and(|text| text == "/AUTOSAR/EcucDefs/Dem/DemGeneral")
                })
        },
        |xml| append_children(xml, &general),
    );
    let attrs = "DemConfigSet/DemDTCAttributes";
    let config = "DemConfigSet/DemDTC";
    let mut dtcs = container(
        "Attributes",
        attrs,
        &field(attrs, "DemDTCPriority", "INTEGER", "1"),
        &reference(
            attrs,
            "DemMemoryDestinationRef",
            "Dem/General/MemorySet/Primary",
            true,
        ),
    );
    for (name, id, policy) in [
        ("Immediate", "1193046", "IMMEDIATE_AT_FIRST_OCCURRENCE"),
        ("Deferred", "6636321", "DURING_SHUTDOWN"),
    ] {
        dtcs.push_str(&container(
            name,
            config,
            &format!(
                "{}{}",
                field(config, "DemDtcValue", "INTEGER", id),
                field(config, "DemNvStorageStrategy", "ENUMERATION", policy)
            ),
            &reference(
                config,
                "DemDTCAttributesRef",
                "Dem/Config/Attributes",
                false,
            ),
        ));
    }
    let class = "DemConfigSet/DemDebounceCounterBasedClass";
    let thresholds = [
        ("DemDebounceCounterFailedThreshold", "2"),
        ("DemDebounceCounterPassedThreshold", "-2"),
        ("DemDebounceCounterIncrementStepSize", "1"),
        ("DemDebounceCounterDecrementStepSize", "1"),
    ]
    .into_iter()
    .map(|(name, value)| field(class, name, "INTEGER", value))
    .collect::<String>()
        + &field(class, "DemDebounceCounterJumpDown", "BOOLEAN", "false")
        + &field(class, "DemDebounceCounterJumpUp", "BOOLEAN", "false")
        + &field(class, "DemDebounceCounterStorage", "BOOLEAN", "false")
        + &field(
            class,
            "DemDebounceBehavior",
            "ENUMERATION",
            "DEM_DEBOUNCE_FREEZE",
        );
    dtcs.push_str(&container("DebounceClass", class, &thresholds, ""));
    let base = subtree(
        &sources,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "UnavailableControllerEvent",
    );
    let immediate = monitor(&base, "CounterMonitor", "Immediate", "1", true);
    let deferred = monitor(&base, "ShutdownMonitor", "Deferred", "2", false);
    change(
        &mut sources,
        "ecuc.arxml",
        &base,
        &format!("{immediate}{deferred}{dtcs}"),
    );
    parameter(
        &mut sources,
        "CounterMonitor",
        "DemEventConfirmationThreshold",
        "2",
    );
    parameter(&mut sources, "CounterMonitor", "DemEventAvailable", "true");
    parameter(&mut sources, "ShutdownMonitor", "DemEventAvailable", "true");
    sources
}

pub(crate) fn with_callbacks() -> Vec<InputSource> {
    let mut sources = sources();
    let base = subtree(
        &sources,
        "ecuc.arxml",
        "ECUC-CONTAINER-VALUE",
        "CounterMonitor",
    );
    let mut bindings = String::new();
    for (kind, symbol) in [
        ("InitMForE", "App_DemInitMonitorForCounter"),
        ("EventUdsStatusChanged", "App_DemTriggerOnEventUdsStatus"),
        ("MonitorStatusChanged", "App_DemTriggerOnMonitorStatus"),
    ] {
        let path = format!("DemConfigSet/DemEventParameter/DemCallback{kind}");
        let param = format!(
            r#"<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FUNCTION-NAME-DEF">/AUTOSAR/EcucDefs/Dem/{path}/DemCallback{kind}Fnc</DEFINITION-REF><VALUE>{symbol}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#
        );
        bindings.push_str(&container(kind, &path, &param, ""));
    }
    change(
        &mut sources,
        "ecuc.arxml",
        &base,
        &append_children(&base, &bindings),
    );
    sources
}

pub(crate) fn with_fim(mut sources: Vec<InputSource>) -> Vec<InputSource> {
    parameter(&mut sources, "General", "DemTriggerFiMReports", "true");
    let nvm = sources
        .iter()
        .find(|s| s.logical_path() == "NvM.arxml")
        .unwrap();
    let xml = std::str::from_utf8(nvm.bytes())
        .unwrap()
        .replace("NvM", "FiM")
        .replace("<MODULE-ID>20", "<MODULE-ID>11");
    sources.push(InputSource::new("FiM.arxml", xml.into_bytes()).unwrap());
    let mapping = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Dem");
    change(
        &mut sources,
        "ecuc.arxml",
        &mapping,
        &format!("{mapping}{}", mapping.replace("Dem", "FiM")),
    );
    for (name, position) in [
        ("FiM", "10"),
        ("NvM", "11"),
        ("Fee", "12"),
        ("Can_MainFunction_Read", "13"),
        ("Can_MainFunction_Write", "14"),
        ("Can_MainFunction_Mode", "15"),
        ("Can_MainFunction_BusOff", "16"),
    ] {
        parameter(&mut sources, name, "RteBswPositionInTask", position);
    }
    let general = container(
        "FimGeneral",
        "FiMGeneral",
        &[
            field("FiMGeneral", "FiMAvailabilitySupport", "BOOLEAN", "true"),
            field("FiMGeneral", "FiMVersionInfoApi", "BOOLEAN", "true"),
            field("FiMGeneral", "FiMDevErrorDetect", "BOOLEAN", "true"),
            field(
                "FiMGeneral",
                "FiMEventUpdateTriggeredByDem",
                "BOOLEAN",
                "true",
            ),
            field("FiMGeneral", "FiMMainFunctionPeriod", "FLOAT", "0.002"),
            field("FiMGeneral", "FiMMaxSummaryEvents", "INTEGER", "1"),
        ]
        .concat(),
        "",
    );
    let fid = "FiMConfigSet/FiMFID";
    let group = "FiMConfigSet/FiMSummaryEvent";
    let rule = "FiMConfigSet/FiMInhibitionConfiguration";
    let children = [
        container(
            "Drive",
            fid,
            &field(fid, "FiMFunctionId", "INTEGER", "42"),
            "",
        ),
        container(
            "Brake",
            fid,
            &field(fid, "FiMFunctionId", "INTEGER", "17"),
            "",
        ),
        container(
            "Summary",
            group,
            "",
            &[
                reference(
                    group,
                    "FiMInputEventRef",
                    "Dem/Config/CounterMonitor",
                    false,
                ),
                reference(
                    group,
                    "FiMInputEventRef",
                    "Dem/Config/ShutdownMonitor",
                    false,
                ),
            ]
            .concat(),
        ),
        container(
            "DisableDrive",
            rule,
            &field(
                rule,
                "FiMInhInhibitionMask",
                "ENUMERATION",
                "FIM_LAST_FAILED",
            ),
            &[
                reference(rule, "FiMInhFunctionIdRef", "FiM/Set/Drive", false),
                reference(rule, "FiMInhSumRef", "FiM/Set/Summary", false),
            ]
            .concat(),
        ),
        container(
            "DisableBrake",
            rule,
            &field(
                rule,
                "FiMInhInhibitionMask",
                "ENUMERATION",
                "FIM_TESTED_AND_FAILED",
            ),
            &[
                reference(rule, "FiMInhFunctionIdRef", "FiM/Set/Brake", false),
                reference(rule, "FiMInhEventRef", "Dem/Config/CounterMonitor", false),
            ]
            .concat(),
        ),
    ]
    .concat();
    let set = container("Set", "FiMConfigSet", "", "").replace(
        "</ECUC-CONTAINER-VALUE>",
        &format!("<SUB-CONTAINERS>{children}</SUB-CONTAINERS></ECUC-CONTAINER-VALUE>"),
    );
    let dem = subtree(
        &sources,
        "ecuc.arxml",
        "ECUC-MODULE-CONFIGURATION-VALUES",
        "Dem",
    );
    let (prefix, _) = dem.split_once("<CONTAINERS>").unwrap();
    let fim = format!(
        "{}<CONTAINERS>{general}{set}</CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>",
        prefix.replace("Dem", "FiM")
    )
    .replace("/EcucDefs/Dem/", "/EcucDefs/FiM/");
    change(&mut sources, "ecuc.arxml", &dem, &format!("{dem}{fim}"));
    super::dem_services::with_permission(sources)
}
