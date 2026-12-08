//! Source fixtures for host-emulated nonvolatile storage.
use super::mainline::{change, named, parameter, single_component_sources, subtree, xml_edit};
use autosar_config_core::integration::InputSource;

pub(crate) fn sources() -> Vec<InputSource> {
    let mut sources = single_component_sources();
    let dcm = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Dcm");
    let alarm = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Alarm_Work")
        .replace("Alarm_Work", "Alarm_Nv")
        .replace("Ev_Work", "Ev_Nv")
        .replace("<VALUE>1</VALUE>", "<VALUE>2</VALUE>");
    let event = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Ev_Work")
        .replace("Ev_Work", "Ev_Nv")
        .replace("<VALUE>1</VALUE>", "<VALUE>8</VALUE>");
    let existing_alarm = subtree(&sources, "ecuc.arxml", "ECUC-CONTAINER-VALUE", "Alarm_Work");
    change(
        &mut sources,
        "ecuc.arxml",
        &existing_alarm,
        &format!("{existing_alarm}{alarm}{event}"),
    );
    xml_edit(
        &mut sources,
        "ecuc.arxml",
        |node| named(node, "ECUC-CONTAINER-VALUE", "Task_Ecu"),
        |task| {
            task.replacen("</REFERENCE-VALUES>", r#"<ECUC-REFERENCE-VALUE>
<DEFINITION-REF DEST="ECUC-REFERENCE-DEF">/AUTOSAR/EcucDefs/Os/OsTask/OsTaskEventRef</DEFINITION-REF>
<VALUE-REF DEST="ECUC-CONTAINER-VALUE">/Configuration/Os/Ev_Nv</VALUE-REF>
</ECUC-REFERENCE-VALUE></REFERENCE-VALUES>"#, 1)
        },
    );

    for (module, position, id) in [("NvM", 9, 20), ("Fee", 10, 21)] {
        let mapping = dcm
            .replace("Dcm", module)
            .replace("1ms", "2ms")
            .replace("<VALUE>8</VALUE>", &format!("<VALUE>{position}</VALUE>"))
            .replace("Alarm_Work", "Alarm_Nv")
            .replace("Ev_Work", "Ev_Nv");
        change(&mut sources, "ecuc.arxml", &dcm, &format!("{dcm}{mapping}"));
        let bsw = format!(
            r#"<AUTOSAR xmlns="http://autosar.org/schema/r4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://autosar.org/schema/r4.0 AUTOSAR_00053.xsd"><AR-PACKAGES>
<AR-PACKAGE><SHORT-NAME>AUTOSAR_{module}</SHORT-NAME><ELEMENTS>
<BSW-MODULE-DESCRIPTION><SHORT-NAME>{module}</SHORT-NAME><CATEGORY>BSW_MODULE</CATEGORY>
<IMPLEMENTED-ENTRYS><BSW-MODULE-ENTRY-REF-CONDITIONAL><BSW-MODULE-ENTRY-REF DEST="BSW-MODULE-ENTRY">/AUTOSAR_{module}/BswModuleEntrys/{module}_MainFunction</BSW-MODULE-ENTRY-REF></BSW-MODULE-ENTRY-REF-CONDITIONAL></IMPLEMENTED-ENTRYS><MODULE-ID>{id}</MODULE-ID>
<INTERNAL-BEHAVIORS><BSW-INTERNAL-BEHAVIOR><SHORT-NAME>Behavior</SHORT-NAME>
<ENTITYS><BSW-SCHEDULABLE-ENTITY><SHORT-NAME>Main</SHORT-NAME><IMPLEMENTED-ENTRY-REF DEST="BSW-MODULE-ENTRY">/AUTOSAR_{module}/BswModuleEntrys/{module}_MainFunction</IMPLEMENTED-ENTRY-REF></BSW-SCHEDULABLE-ENTITY></ENTITYS>
<EVENTS><BSW-TIMING-EVENT><SHORT-NAME>{module}_MainFunction_2ms</SHORT-NAME><STARTS-ON-EVENT-REF DEST="BSW-SCHEDULABLE-ENTITY">/AUTOSAR_{module}/{module}/Behavior/Main</STARTS-ON-EVENT-REF><PERIOD>0.002</PERIOD></BSW-TIMING-EVENT></EVENTS>
</BSW-INTERNAL-BEHAVIOR></INTERNAL-BEHAVIORS></BSW-MODULE-DESCRIPTION>
<BSW-IMPLEMENTATION><SHORT-NAME>{module}_Implementation</SHORT-NAME><PROGRAMMING-LANGUAGE>C</PROGRAMMING-LANGUAGE><SW-VERSION>0.1.0</SW-VERSION><AR-RELEASE-VERSION>4.10.0</AR-RELEASE-VERSION><BEHAVIOR-REF DEST="BSW-INTERNAL-BEHAVIOR">/AUTOSAR_{module}/{module}/Behavior</BEHAVIOR-REF></BSW-IMPLEMENTATION>
</ELEMENTS><AR-PACKAGES><AR-PACKAGE><SHORT-NAME>BswModuleEntrys</SHORT-NAME><ELEMENTS>
<BSW-MODULE-ENTRY><SHORT-NAME>{module}_MainFunction</SHORT-NAME><IS-REENTRANT>false</IS-REENTRANT><IS-SYNCHRONOUS>true</IS-SYNCHRONOUS><CALL-TYPE>SCHEDULED</CALL-TYPE><EXECUTION-CONTEXT>TASK</EXECUTION-CONTEXT><SW-SERVICE-IMPL-POLICY>STANDARD</SW-SERVICE-IMPL-POLICY></BSW-MODULE-ENTRY>
</ELEMENTS></AR-PACKAGE></AR-PACKAGES></AR-PACKAGE></AR-PACKAGES></AUTOSAR>"#
        );
        sources.push(InputSource::new(format!("{module}.arxml"), bsw.into_bytes()).unwrap());
    }
    for (main, position) in [
        ("Read", "11"),
        ("Write", "12"),
        ("Mode", "13"),
        ("BusOff", "14"),
    ] {
        parameter(
            &mut sources,
            &format!("Can_MainFunction_{main}"),
            "RteBswPositionInTask",
            position,
        );
    }
    let parameters = |container: &str, values: &[(&str, &str, &str)]| {
        values.iter().map(|(name, kind, value)| {
            let element = if matches!(*kind, "STRING" | "ENUMERATION") { "TEXTUAL" } else { "NUMERICAL" };
            format!(r#"<ECUC-{element}-PARAM-VALUE><DEFINITION-REF DEST="ECUC-{kind}-PARAM-DEF">/AUTOSAR/EcucDefs/NvM/{container}/{name}</DEFINITION-REF><VALUE>{value}</VALUE></ECUC-{element}-PARAM-VALUE>"#)
        }).collect::<String>()
    };
    let common = parameters(
        "NvMCommon",
        &[
            ("NvMCompiledConfigId", "INTEGER", "1"),
            ("NvMDatasetSelectionBits", "INTEGER", "1"),
        ],
    );
    let blocks = [
        ("Redundant", "2", "1", "2", "NVM_BLOCK_REDUNDANT", "NVM_CRC8", "1122"),
        ("Native16", "3", "2", "1", "NVM_BLOCK_NATIVE", "NVM_CRC16", "3344"),
        ("Native32", "4", "3", "1", "NVM_BLOCK_NATIVE", "NVM_CRC32", "5566"),
    ].into_iter().map(|(name, id, base, copies, management, crc, rom)| {
        let values = parameters("NvMBlockDescriptor", &[
            ("NvMNvramBlockIdentifier", "INTEGER", id),
            ("NvMNvBlockBaseNumber", "INTEGER", base),
            ("NvMBlockJobPriority", "INTEGER", "0"),
            ("NvMMaxNumOfReadRetries", "INTEGER", "0"),
            ("NvMMaxNumOfWriteRetries", "INTEGER", "0"),
            ("NvMWriteVerificationDataSize", "INTEGER", "1"),
            ("NvMBlockUseAutoValidation", "BOOLEAN", "false"),
            ("NvMBlockUseCompression", "BOOLEAN", "false"),
            ("NvMBlockUseCRCCompMechanism", "BOOLEAN", "false"),
            ("NvMBlockUsePort", "BOOLEAN", "false"),
            ("NvMBlockUseSetRamBlockStatus", "BOOLEAN", "false"),
            ("NvMBlockUseSyncMechanism", "BOOLEAN", "false"),
            ("NvMBlockWriteProt", "BOOLEAN", "false"),
            ("NvMBswMBlockStatusInformation", "BOOLEAN", "false"),
            ("NvMResistantToChangedSw", "BOOLEAN", "false"),
            ("NvMStaticBlockIDCheck", "BOOLEAN", "false"),
            ("NvMWriteBlockOnce", "BOOLEAN", "false"),
            ("NvMWriteVerification", "BOOLEAN", "false"),
            ("NvMNvBlockLength", "INTEGER", "2"),
            ("NvMNvBlockNum", "INTEGER", copies),
            ("NvMNvramDeviceId", "INTEGER", "0"),
            ("NvMRomBlockNum", "INTEGER", "1"),
            ("NvMBlockUseCrc", "BOOLEAN", "true"),
            ("NvMBlockManagementType", "ENUMERATION", management),
            ("NvMBlockCrcType", "ENUMERATION", crc),
            ("AutraNvMRomDefaultHex", "STRING", rom),
        ]);
        format!(r#"<ECUC-CONTAINER-VALUE><SHORT-NAME>{name}</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor</DEFINITION-REF><PARAMETER-VALUES>{values}</PARAMETER-VALUES></ECUC-CONTAINER-VALUE>"#)
    }).collect::<String>();
    change(
        &mut sources,
        "ecuc.arxml",
        "<ELEMENTS>",
        &format!(
            r#"<ELEMENTS>
<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>Fee</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/Fee</DEFINITION-REF></ECUC-MODULE-CONFIGURATION-VALUES>
<ECUC-MODULE-CONFIGURATION-VALUES><SHORT-NAME>NvM</SHORT-NAME><DEFINITION-REF DEST="ECUC-MODULE-DEF">/AUTOSAR/EcucDefs/NvM</DEFINITION-REF><CONTAINERS>
<ECUC-CONTAINER-VALUE><SHORT-NAME>Common</SHORT-NAME><DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">/AUTOSAR/EcucDefs/NvM/NvMCommon</DEFINITION-REF><PARAMETER-VALUES>{common}</PARAMETER-VALUES></ECUC-CONTAINER-VALUE>
{blocks}</CONTAINERS></ECUC-MODULE-CONFIGURATION-VALUES>"#
        ),
    );
    sources
}
