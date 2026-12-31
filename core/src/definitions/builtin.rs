//! Authored product configuration vocabulary. This is deliberately not an XML
//! conversion or a runtime dependency on the official MOD archive. Numeric bounds
//! remain text so the unsigned 64-bit OS domain survives every consumer unchanged.
use super::{DefinitionCatalog, descriptor};
use crate::project_model::{DefinitionDescriptor, TypedValue, ValueKind};

const ROOT: &str = "/AUTOSAR/EcucDefs/";
const AUTRA_ROOT: &str = "/AUTOSAR_Autra/EcucDefs/";
const U8: &str = "255";
const U16: &str = "65535";
const U32: &str = "4294967295";
const U64: &str = "18446744073709551615";
const PDU: &str = "EcuC/EcucConfigSet/EcucPduCollection/Pdu";

struct Author<'a>(&'a mut DefinitionCatalog, &'static str);
#[path = "builtin_io.rs"]
mod io;
#[path = "builtin_lin.rs"]
mod lin;
#[path = "builtin_network_management.rs"]
mod network_management;
#[path = "builtin_storage.rs"]
mod storage;
#[path = "builtin_system_watchdog.rs"]
mod system_watchdog;
impl Author<'_> {
    fn with_root(&mut self, root: &'static str) -> Author<'_> {
        Author(self.0, root)
    }

    fn id(&self, path: &str) -> String {
        format!("{}{path}", self.1)
    }

    fn id_field(&self, path: &str, name: &str) -> String {
        format!("{}{path}/{name}", self.1)
    }

    fn container(
        &mut self,
        path: &str,
        lower: u32,
        upper: Option<u32>,
    ) -> Result<(), crate::message::LocalizedText> {
        let id = self.id(path);
        if let Some((parent, _)) = path.rsplit_once('/')
            && self.0.get(&self.id(parent)).is_none()
        {
            self.container(parent, 0, None)?;
        }
        let element = if path.contains('/') {
            "ECUC-PARAM-CONF-CONTAINER-DEF"
        } else {
            "ECUC-MODULE-DEF"
        };
        let entry = self
            .0
            .entries_mut()
            .entry(id.clone())
            .or_insert_with(|| descriptor(id, element, None));
        entry.lower_multiplicity = lower;
        entry.upper_multiplicity = upper;
        Ok(())
    }

    fn entry_mut(
        &mut self,
        id: &str,
    ) -> Result<&mut DefinitionDescriptor, crate::message::LocalizedText> {
        self.0
            .entries_mut()
            .get_mut(id)
            .ok_or_else(|| crate::message::LocalizedText::from(format!("missing definition {id}")))
    }

    fn choice(
        &mut self,
        path: &str,
        lower: u32,
        upper: Option<u32>,
    ) -> Result<(), crate::message::LocalizedText> {
        self.container(path, lower, upper)?;
        let id = self.id(path);
        self.entry_mut(&id)?.element_kind = "ECUC-CHOICE-CONTAINER-DEF".into();
        Ok(())
    }

    fn field(
        &mut self,
        path: &str,
        name: &str,
        kind: ValueKind,
        lower: u32,
    ) -> Result<(), crate::message::LocalizedText> {
        let tag = match kind {
            ValueKind::Integer => "ECUC-INTEGER-PARAM-DEF",
            ValueKind::Float => "ECUC-FLOAT-PARAM-DEF",
            ValueKind::Boolean => "ECUC-BOOLEAN-PARAM-DEF",
            ValueKind::Enumeration => "ECUC-ENUMERATION-PARAM-DEF",
            ValueKind::String => "ECUC-STRING-PARAM-DEF",
            ValueKind::FunctionName => "ECUC-FUNCTION-NAME-DEF",
            ValueKind::Reference => "ECUC-REFERENCE-DEF",
        };
        if self.0.get(&self.id(path)).is_none() {
            self.container(path, 0, None)?;
        }
        let mut entry = descriptor(self.id_field(path, name), tag, Some(kind));
        entry.lower_multiplicity = lower;
        entry.description = super::descriptions::parameter(name);
        self.0.insert(entry, Vec::new())
    }

    fn booleans(
        &mut self,
        path: &str,
        names: &str,
        lower: u32,
    ) -> Result<(), crate::message::LocalizedText> {
        for name in names.split_whitespace() {
            self.field(path, name, ValueKind::Boolean, lower)?;
        }
        Ok(())
    }

    fn integers(
        &mut self,
        path: &str,
        names: &str,
        minimum: &str,
        maximum: &str,
        lower: u32,
    ) -> Result<(), crate::message::LocalizedText> {
        for name in names.split_whitespace() {
            self.field(path, name, ValueKind::Integer, lower)?;
            let id = self.id_field(path, name);
            let entry = self.entry_mut(&id)?;
            entry.minimum = Some(minimum.into());
            entry.maximum = Some(maximum.into());
        }
        Ok(())
    }

    fn floats(
        &mut self,
        path: &str,
        names: &str,
        maximum: Option<&str>,
        lower: u32,
    ) -> Result<(), crate::message::LocalizedText> {
        self.floats_min(path, names, "0", maximum, lower)
    }

    fn floats_min(
        &mut self,
        path: &str,
        names: &str,
        minimum: &str,
        maximum: Option<&str>,
        lower: u32,
    ) -> Result<(), crate::message::LocalizedText> {
        for name in names.split_whitespace() {
            self.field(path, name, ValueKind::Float, lower)?;
            let id = self.id_field(path, name);
            let entry = self.entry_mut(&id)?;
            entry.minimum = Some(minimum.into());
            entry.maximum = maximum.map(str::to_string);
            entry.unit = Some("s".into());
        }
        Ok(())
    }

    fn enumeration(
        &mut self,
        path: &str,
        names: &str,
        literals: &str,
        lower: u32,
    ) -> Result<(), crate::message::LocalizedText> {
        for name in names.split_whitespace() {
            self.field(path, name, ValueKind::Enumeration, lower)?;
            let id = self.id_field(path, name);
            self.entry_mut(&id)?.enumeration =
                literals.split_whitespace().map(str::to_string).collect();
        }
        Ok(())
    }

    fn reference(
        &mut self,
        path: &str,
        name: &str,
        target: &str,
        lower: u32,
        upper: Option<u32>,
    ) -> Result<(), crate::message::LocalizedText> {
        self.field(path, name, ValueKind::Reference, lower)?;
        let id = self.id_field(path, name);
        let entry = self.entry_mut(&id)?;
        entry.upper_multiplicity = upper;
        entry.reference_destinations = vec!["ECUC-CONTAINER-VALUE".into()];
        self.0.targets_mut().insert(
            id,
            target
                .split_whitespace()
                .map(|path| format!("{ROOT}{path}"))
                .collect(),
        );
        Ok(())
    }

    fn foreign(
        &mut self,
        path: &str,
        name: &str,
        destinations: &str,
        lower: u32,
        upper: Option<u32>,
    ) -> Result<(), crate::message::LocalizedText> {
        self.field(path, name, ValueKind::Reference, lower)?;
        let id = self.id_field(path, name);
        let entry = self.entry_mut(&id)?;
        entry.element_kind = "ECUC-FOREIGN-REFERENCE-DEF".into();
        entry.upper_multiplicity = upper;
        entry.reference_destinations = destinations
            .split_whitespace()
            .map(str::to_string)
            .collect();
        Ok(())
    }

    fn instance(&mut self, path: &str, name: &str) -> Result<(), crate::message::LocalizedText> {
        self.field(path, name, ValueKind::Reference, 0)?;
        let id = self.id_field(path, name);
        let entry = self.entry_mut(&id)?;
        entry.element_kind = "ECUC-INSTANCE-REFERENCE-DEF".into();
        entry.upper_multiplicity = None;
        entry.reference_destinations = vec!["SW-COMPONENT-PROTOTYPE".into()];
        Ok(())
    }

    fn default(&mut self, path: &str, name: &str, lexeme: &str) {
        let id = self.id_field(path, name);
        let origin = if self.1 == ROOT {
            "builtin:product-ecuc-r24-11"
        } else {
            "builtin:product-ecuc-autra"
        };
        if let Some(entry) = self.0.entries_mut().get_mut(&id)
            && let Some(kind) = entry.kind
        {
            entry.default_value = Some(TypedValue {
                kind,
                lexeme: lexeme.into(),
            });
            entry.default_origin = Some(origin.into());
        }
    }
}

pub(super) fn populate(
    catalog: &mut DefinitionCatalog,
) -> Result<(), crate::message::LocalizedText> {
    let mut a = Author(catalog, ROOT);
    for module in [
        "Can", "CanIf", "CanTp", "Com", "Dcm", "EcuC", "Gpt", "Os", "PduR", "Rte", "Mcu", "Dem",
        "NvM", "FiM", "Xcp",
    ] {
        a.container(module, 0, if module == "Can" { None } else { Some(1) })?;
    }
    communication(&mut a)?;
    mode_management(&mut a)?;
    network_management::populate(&mut a)?;
    storage::populate(&mut a)?;
    system_watchdog::populate(&mut a)?;
    io::populate(&mut a)?;
    lin::populate(&mut a)?;
    diagnostic(&mut a)?;
    function_inhibition(&mut a)?;
    xcp(&mut a)?;
    error_tracing(&mut a)?;
    gpt(&mut a)?;
    operating_system(&mut a)?;
    rte(&mut a)?;
    persistence(&mut a)?;
    a.container("Crc", 0, Some(1))?;
    let general = "Crc/CrcGeneral";
    a.container(general, 1, Some(1))?;
    for (parameter, prefix) in super::CRC_MODES {
        a.enumeration(
            general,
            parameter,
            &format!("{prefix}_HARDWARE {prefix}_RUNTIME {prefix}_TABLE"),
            0,
        )?;
    }
    // Only the draft parameter carries an explicit DEFAULT-VALUE in the MOD.
    a.default(general, "Crc32P76Mode", "CRC_32P76_TABLE");
    defaults(&mut a);
    Ok(())
}

fn xcp(a: &mut Author<'_>) -> Result<(), crate::message::LocalizedText> {
    let general = "Xcp/XcpGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "XcpOnCanEnabled XcpFlashProgrammingEnabled XcpDevErrorDetect",
        1,
    )?;
    a.default(general, "XcpDevErrorDetect", "false");
    a.integers(general, "XcpMaxCto", "8", U8, 1)?;
    a.integers(general, "XcpMaxDto", "8", U16, 1)?;
    a.container("Xcp/XcpConfig", 1, Some(1))?;
    a.choice("Xcp/XcpConfig/XcpPdu", 1, None)?;
    for direction in ["Rx", "Tx"] {
        let path = format!("Xcp/XcpConfig/XcpPdu/Xcp{direction}Pdu");
        a.container(&path, 0, Some(1))?;
        a.integers(&path, &format!("Xcp{direction}PduId"), "0", U16, 1)?;
        a.reference(&path, &format!("Xcp{direction}PduRef"), PDU, 1, Some(1))?;
    }
    // Autra host extension: the container short name identifies the generated RAM symbol.
    // Multiplicity starts at 0 so standard R24-11 Xcp configs stay valid; inspect::xcp
    // enforces at least one allowlisted region for the Autra host profile.
    let ram = "Xcp/XcpConfig/AutraXcpMemoryRegion";
    a.container(ram, 0, Some(65535))?;
    a.integers(ram, "AutraXcpAddress", "0", U32, 1)?;
    a.integers(ram, "AutraXcpSize", "1", U16, 1)?;
    a.booleans(ram, "AutraXcpWritable", 1)
}

fn function_inhibition(a: &mut Author<'_>) -> Result<(), crate::message::LocalizedText> {
    let general = "FiM/FiMGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "FiMAvailabilitySupport FiMDevErrorDetect FiMEventUpdateTriggeredByDem FiMVersionInfoApi",
        1,
    )?;
    for field in [
        "FiMAvailabilitySupport",
        "FiMDevErrorDetect",
        "FiMVersionInfoApi",
    ] {
        a.default(general, field, "false");
    }
    a.floats(general, "FiMMainFunctionPeriod", None, 1)?;
    a.integers(general, "FiMMaxSummaryEvents", "0", U16, 1)?;
    a.integers(general, "FiMMaxEventsPerFidInhibitionConfiguration FiMMaxFiMInhibitionConfigurations FiMMaxInputEventsPerSummaryEvents FiMMaxSumEventsPerFidInhibitionConfiguration", "1", U16, 0)?;
    let fid = "FiM/FiMConfigSet/FiMFID";
    let summary = "FiM/FiMConfigSet/FiMSummaryEvent";
    let rule = "FiM/FiMConfigSet/FiMInhibitionConfiguration";
    let event = "Dem/DemConfigSet/DemEventParameter";
    a.container("FiM/FiMConfigSet", 1, Some(1))?;
    a.container(fid, 1, None)?;
    a.integers(fid, "FiMFunctionId", "0", U16, 1)?;
    a.container(summary, 0, None)?;
    a.reference(summary, "FiMInputEventRef", event, 1, None)?;
    a.container(rule, 1, None)?;
    a.enumeration(
        rule,
        "FiMInhInhibitionMask",
        "FIM_LAST_FAILED FIM_NOT_TESTED FIM_TESTED FIM_TESTED_AND_FAILED",
        1,
    )?;
    a.reference(rule, "FiMInhFunctionIdRef", fid, 1, Some(1))?;
    a.reference(rule, "FiMInhEventRef", event, 0, None)?;
    a.reference(rule, "FiMInhSumRef", summary, 0, None)
}

fn error_tracing(a: &mut Author<'_>) -> Result<(), crate::message::LocalizedText> {
    a.container("Det", 0, Some(1))?;
    let general = "Det/DetGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(general, "DetVersionInfoApi", 1)?;
    a.default(general, "DetVersionInfoApi", "false");
    a.booleans(general, "DetForwardToDlt", 0)?;
    let notification = "Det/DetNotification";
    a.container(notification, 0, Some(1))?;
    for name in ["DetErrorHook", "DetReportRuntimeErrorCallout"] {
        a.field(notification, name, ValueKind::FunctionName, 0)?;
        a.entry_mut(&format!("{ROOT}{notification}/{name}"))?
            .upper_multiplicity = None;
    }
    a.container("Det/DetConfigSet", 0, Some(1))?;
    let module = "Det/DetConfigSet/DetModule";
    a.container(module, 0, None)?;
    a.integers(module, "DetModuleId", "4096", "65535", 1)?;
    let instance = "Det/DetConfigSet/DetModule/DetModuleInstance";
    a.container(instance, 1, None)?;
    a.integers(instance, "DetInstanceId", "0", "255", 1)?;
    a.default(instance, "DetInstanceId", "0");
    Ok(())
}

fn mode_management(a: &mut Author<'_>) -> Result<(), crate::message::LocalizedText> {
    a.container("ComM", 0, Some(1))?;
    let general = "ComM/ComMGeneral";
    a.container(general, 1, Some(1))?;
    let disabled = "ComMDevErrorDetect ComMDynamicPncToChannelMappingSupport ComMModeLimitationEnabled ComMPncSupport ComMResetAfterForcingNoComm ComMVersionInfoApi ComMWakeupInhibitionEnabled";
    a.booleans(general, disabled, 1)?;
    for name in disabled.split_whitespace() {
        a.default(general, name, "false");
    }
    a.booleans(general, "ComMSynchronousWakeUp", 1)?;
    a.default(general, "ComMSynchronousWakeUp", "true");
    a.integers(general, "ComMEcuGroupClassification", "0", U8, 1)?;
    a.default(general, "ComMEcuGroupClassification", "3");
    a.floats(general, "ComMTMinFullComModeDuration", Some("65"), 1)?;
    a.entry_mut(&format!("{ROOT}{general}/ComMTMinFullComModeDuration"))?
        .minimum = Some("0.001".into());
    a.default(general, "ComMTMinFullComModeDuration", "5");
    a.container("ComM/ComMConfigSet", 1, Some(1))?;
    let channel = "ComM/ComMConfigSet/ComMChannel";
    let user = "ComM/ComMConfigSet/ComMUser";
    a.container(channel, 1, Some(256))?;
    a.container(user, 0, Some(65535))?;
    a.integers(user, "ComMUserIdentifier", "0", "65534", 1)?;
    a.enumeration(channel, "ComMBusType", "COMM_BUS_TYPE_CAN COMM_BUS_TYPE_CDD COMM_BUS_TYPE_ETH COMM_BUS_TYPE_FR COMM_BUS_TYPE_INTERNAL COMM_BUS_TYPE_LIN", 1)?;
    a.integers(channel, "ComMChannelId", "0", U8, 1)?;
    a.field(channel, "ComMCDDBusPrefix", ValueKind::String, 0)?;
    a.floats(channel, "ComMMainFunctionPeriod", None, 1)?;
    a.default(channel, "ComMMainFunctionPeriod", "0.02");
    let flags = "ComMFullCommRequestNotificationEnabled ComMNoCom ComMNoWakeup";
    a.booleans(channel, flags, 1)?;
    for name in flags.split_whitespace() {
        a.default(channel, name, "false");
    }
    a.booleans(channel, "ComMNoWakeUpInhibitionNvmStorage", 1)?;
    let management = format!("{channel}/ComMNetworkManagement");
    a.container(&management, 1, Some(1))?;
    a.enumeration(
        &management,
        "ComMNmVariant",
        "FULL LIGHT NONE PASSIVE SLAVE_ACTIVE SLAVE_PASSIVE",
        1,
    )?;
    a.default(&management, "ComMNmVariant", "FULL");
    let users = format!("{channel}/ComMUserPerChannel");
    a.container(&users, 0, Some(255))?;
    a.reference(&users, "ComMUserChannel", user, 1, Some(1))?;
    let main = "Dcm/DcmConfigSet/DcmDsl/DcmDslProtocol/DcmDslProtocolRow/DcmDslConnection/DcmDslMainConnection";
    a.reference(main, "DcmDslProtocolComMChannelRef", channel, 1, Some(1))?;

    a.container("BswM", 0, Some(1))?;
    let general = "BswM/BswMGeneral";
    a.container(general, 1, Some(1))?;
    let flags = "BswMCanSMEnabled BswMComMEnabled BswMDcmEnabled BswMDevErrorDetect BswMEcuMEnabled BswMEthIfEnabled BswMEthSMEnabled BswMFrSMEnabled BswMGenericRequestEnabled BswMJ1939DcmEnabled BswMJ1939NmEnabled BswMLinSMEnabled BswMLinTPEnabled BswMNmEnabled BswMNvMEnabled BswMSdControlEnabled BswMSdEnabled BswMVersionInfoApi";
    a.booleans(general, flags, 1)?;
    for name in flags.split_whitespace() {
        a.default(general, name, "false");
    }
    a.floats(general, "BswMMainFunctionPeriod", None, 0)?;
    a.container("BswM/BswMGeneral/BswMUserIncludeFiles", 0, Some(1))?;
    a.field(
        "BswM/BswMGeneral/BswMUserIncludeFiles",
        "BswMUserIncludeFile",
        ValueKind::String,
        1,
    )?;
    a.entry_mut(&format!(
        "{ROOT}BswM/BswMGeneral/BswMUserIncludeFiles/BswMUserIncludeFile"
    ))?
    .upper_multiplicity = None;
    let config = "BswM/BswMConfig";
    a.container(config, 1, None)?;
    let arbitration = format!("{config}/BswMArbitration");
    let control = format!("{config}/BswMModeControl");
    a.container(&arbitration, 1, Some(1))?;
    a.container(&control, 1, Some(1))?;
    let input = format!("{arbitration}/BswMModeRequestPort");
    a.container(&input, 0, None)?;
    a.enumeration(
        &input,
        "BswMRequestProcessing",
        "BSWM_DEFERRED BSWM_IMMEDIATE",
        1,
    )?;
    let source = format!("{input}/BswMModeRequestSource");
    a.choice(&source, 1, Some(1))?;
    let indication = format!("{source}/BswMComMIndication");
    a.container(&indication, 0, Some(1))?;
    a.reference(&indication, "BswMComMChannelRef", channel, 1, Some(1))?;
    let dcm_input = format!("{source}/BswMDcmComModeRequest");
    a.container(&dcm_input, 0, Some(1))?;
    a.reference(&dcm_input, "BswMDcmComMChannelRef", channel, 1, Some(1))?;
    let sm_indication = format!("{source}/BswMCanSMIndication");
    a.container(&sm_indication, 0, Some(1))?;
    a.reference(&sm_indication, "BswMCanSMChannelRef", channel, 1, Some(1))?;
    let initial = format!("{input}/BswMModeInitValue");
    a.container(&initial, 0, Some(1))?;
    a.field(&initial, "BswMBswModeInitValue", ValueKind::String, 0)?;
    let condition = format!("{arbitration}/BswMModeCondition");
    a.container(&condition, 0, None)?;
    a.enumeration(
        &condition,
        "BswMConditionType",
        "BSWM_EQUALS BSWM_EQUALS_NOT BSWM_EVENT_IS_CLEARED BSWM_EVENT_IS_SET",
        1,
    )?;
    a.reference(
        &condition,
        "BswMConditionMode",
        &format!("{input} {arbitration}/BswMEventRequestPort"),
        1,
        Some(1),
    )?;
    a.entry_mut(&format!("{ROOT}{condition}/BswMConditionMode"))?
        .element_kind = "ECUC-CHOICE-REFERENCE-DEF".into();
    let expected = format!("{condition}/BswMConditionValue");
    a.choice(&expected, 0, Some(1))?;
    let mode = format!("{expected}/BswMBswMode");
    a.container(&mode, 0, Some(1))?;
    a.field(&mode, "BswMBswRequestedMode", ValueKind::String, 1)?;
    let expression = format!("{arbitration}/BswMLogicalExpression");
    a.container(&expression, 0, None)?;
    a.enumeration(
        &expression,
        "BswMLogicalOperator",
        "BSWM_AND BSWM_NAND BSWM_NOT BSWM_OR BSWM_XOR",
        0,
    )?;
    a.reference(
        &expression,
        "BswMArgumentRef",
        &format!("{expression} {condition}"),
        1,
        None,
    )?;
    a.entry_mut(&format!("{ROOT}{expression}/BswMArgumentRef"))?
        .element_kind = "ECUC-CHOICE-REFERENCE-DEF".into();
    let rule = format!("{arbitration}/BswMRule");
    let action = format!("{control}/BswMAction");
    let list = format!("{control}/BswMActionList");
    a.container(&rule, 0, None)?;
    a.booleans(&rule, "BswMNestedExecutionOnly", 1)?;
    a.default(&rule, "BswMNestedExecutionOnly", "false");
    a.enumeration(
        &rule,
        "BswMRuleInitState",
        "BSWM_FALSE BSWM_TRUE BSWM_UNDEFINED",
        1,
    )?;
    a.reference(&rule, "BswMRuleExpressionRef", &expression, 1, Some(1))?;
    for name in ["BswMRuleTrueActionList", "BswMRuleFalseActionList"] {
        a.reference(&rule, name, &list, 0, Some(1))?;
    }
    a.container(&action, 0, None)?;
    let available = format!("{action}/BswMAvailableActions");
    a.choice(&available, 1, Some(1))?;
    let callout = format!("{available}/BswMUserCallout");
    a.container(&callout, 0, Some(1))?;
    a.field(&callout, "BswMUserCalloutFunction", ValueKind::String, 1)?;
    a.container(&list, 0, None)?;
    a.enumeration(
        &list,
        "BswMActionListExecution",
        "BSWM_CONDITION BSWM_TRIGGER",
        1,
    )?;
    a.integers(&list, "BswMActionListPriority", "0", U8, 0)?;
    a.default(&list, "BswMActionListPriority", "0");
    let item = format!("{list}/BswMActionListItem");
    a.container(&item, 1, None)?;
    a.integers(&item, "BswMActionListItemIndex", "0", U8, 1)?;
    a.booleans(&item, "BswMAbortOnFail", 1)?;
    a.default(&item, "BswMAbortOnFail", "false");
    a.reference(
        &item,
        "BswMActionListItemRef",
        &format!("{action} {list} {rule}"),
        1,
        Some(1),
    )?;
    a.entry_mut(&format!("{ROOT}{item}/BswMActionListItemRef"))?
        .element_kind = "ECUC-CHOICE-REFERENCE-DEF".into();
    Ok(())
}

fn communication(a: &mut Author<'_>) -> Result<(), crate::message::LocalizedText> {
    a.container("EcuC/EcucConfigSet", 0, Some(1))?;
    a.container("EcuC/EcucConfigSet/EcucPduCollection", 0, Some(1))?;
    a.container(PDU, 0, None)?;
    a.integers(PDU, "PduLength", "0", U32, 1)?;
    let metadata = "EcuC/EcucConfigSet/EcucPduCollection/MetaDataType";
    a.container(metadata, 0, None)?;
    let item = "EcuC/EcucConfigSet/EcucPduCollection/MetaDataType/MetaDataItem";
    a.container(item, 1, None)?;
    a.integers(item, "MetaDataItemLength", "1", "64", 1)?;
    a.enumeration(
        item,
        "MetaDataItemType",
        "ACCEPTANCEFIELD_32 ADDRESS_EXTENSION_8 BROADCAST_8 CAN_ID_32 CAN_ID_PROPS_8 \
         ETHERNET_MAC_64 FILTER_RULE_ID_16 IEEE1722TP_COMMON_STREAM_HEADER_PTR \
         IEEE1722TP_RX_AAF_AES3_PTR IEEE1722TP_RX_AAF_PCM_PTR IEEE1722TP_RX_CRF_PTR \
         IEEE1722TP_RX_IEC68133_CIP_NO_SPH_PTR IEEE1722TP_RX_IEC68133_CIP_WITH_SPH_PTR \
         IEEE1722TP_RX_IEC68133_IIDC_PTR IEEE1722TP_RX_IEC68133_PTR IEEE1722TP_RX_RVF_PTR \
         IEEE1722TP_TX_AAF_AES3_PTR IEEE1722TP_TX_AAF_PCM_PTR IEEE1722TP_TX_CRF_PTR \
         IEEE1722TP_TX_IEC68133_CIP_NO_SPH_PTR IEEE1722TP_TX_IEC68133_CIP_WITH_SPH_PTR \
         IEEE1722TP_TX_IEC68133_IIDC_PTR IEEE1722TP_TX_IEC68133_PTR IEEE1722TP_TX_RVF_PTR \
         LIN_NAD_8 LISTELEM_PTR MESSAGE_TIMESTAMP_64 MESSAGE_TIMESTAMP_VALID_8 \
         PRIORITY_16 PRIORITY_8 SDUTYPE_8 SOCKET_CONNECTION_ID_16 SOURCE_ADDRESS_16 \
         TARGET_ADDRESS_16 TIMETUPLE_TYPE_PTR VLAN_16",
        1,
    )?;
    a.reference(PDU, "MetaDataTypeRef", metadata, 0, Some(1))?;
    a.booleans(PDU, "DynamicLength", 0)?;
    a.foreign(
        PDU,
        "SysTPduToFrameTriggeringRef",
        "CAN-FRAME-TRIGGERING",
        0,
        Some(1),
    )?;
    a.foreign(
        PDU,
        "SysTPduToPduTriggeringRef",
        "PDU-TRIGGERING",
        0,
        Some(1),
    )?;
    let collection = "EcuC/EcucConfigSet/EcucPduCollection";
    a.enumeration(collection, "PduIdTypeEnum", "UINT8 UINT16", 1)?;
    a.enumeration(collection, "PduLengthTypeEnum", "UINT8 UINT16 UINT32", 1)?;
    a.container("EcuC/EcucHardware", 1, Some(1))?;
    a.container("EcuC/EcucHardware/EcucCoreDefinition", 1, None)?;
    a.integers(
        "EcuC/EcucHardware/EcucCoreDefinition",
        "EcucCoreId",
        "0",
        U16,
        1,
    )?;
    a.foreign(
        "EcuC/EcucHardware/EcucCoreDefinition",
        "EcucCoreHwRef",
        "HW-ELEMENT",
        0,
        Some(1),
    )?;
    a.container("EcuC/EcucPartitionCollection", 0, Some(1))?;
    let partition = "EcuC/EcucPartitionCollection/EcucPartition";
    a.container(partition, 0, None)?;
    a.integers(partition, "EcucPartitionId", "0", U16, 1)?;
    a.reference(
        partition,
        "EcucPartitionCoreRef",
        "EcuC/EcucHardware/EcucCoreDefinition",
        1,
        Some(1),
    )?;
    a.instance(partition, "EcucPartitionSoftwareComponentInstanceRef")?;
    a.container("Can/CanConfigSet", 1, Some(1))?;
    let controller = "Can/CanConfigSet/CanController";
    a.container(controller, 1, None)?;
    a.booleans(
        controller,
        "CanControllerActivation CanHwPnSupport CanWakeupSupport",
        1,
    )?;
    a.integers(controller, "CanControllerId", "0", U8, 1)?;
    a.integers(controller, "CanControllerBaseAddress", "0", U32, 1)?;
    a.enumeration(
        controller,
        "CanBusoffProcessing CanWakeupProcessing",
        "INTERRUPT POLLING",
        1,
    )?;
    a.enumeration(
        controller,
        "CanRxProcessing CanTxProcessing",
        "INTERRUPT MIXED POLLING",
        1,
    )?;
    let baud = "Can/CanConfigSet/CanController/CanControllerBaudrateConfig";
    a.container(baud, 1, None)?;
    a.floats(baud, "CanControllerBaudRate", Some("2000"), 1)?;
    a.entry_mut(&format!("{ROOT}{baud}/CanControllerBaudRate"))?
        .unit = Some("kbit/s".into());
    a.integers(baud, "CanControllerBaudRateConfigID", "0", U16, 1)?;
    a.integers(baud, "CanControllerPropSeg", "0", "384", 1)?;
    a.integers(
        baud,
        "CanControllerSeg1 CanControllerSeg2 CanControllerSyncJumpWidth",
        "0",
        U8,
        1,
    )?;
    a.reference(controller, "CanControllerDefaultBaudrate", baud, 1, Some(1))?;
    a.reference(
        controller,
        "CanCpuClockRef",
        "Mcu/McuModuleConfiguration/McuClockSettingConfig/McuClockReferencePoint",
        1,
        Some(1),
    )?;
    let fd =
        "Can/CanConfigSet/CanController/CanControllerBaudrateConfig/CanControllerFdBaudrateConfig";
    a.container(fd, 0, Some(1))?;
    a.floats(fd, "CanControllerFdBaudRate", Some("16000"), 1)?;
    a.entry_mut(&format!("{ROOT}{fd}/CanControllerFdBaudRate"))?
        .unit = Some("kbit/s".into());
    a.integers(fd, "CanControllerPropSeg", "0", U8, 1)?;
    a.integers(
        fd,
        "CanControllerSeg1 CanControllerSeg2 CanControllerSyncJumpWidth",
        "0",
        U8,
        1,
    )?;
    a.integers(fd, "CanControllerSspOffset", "0", U8, 0)?;
    a.booleans(fd, "CanControllerTxBitRateSwitch", 1)?;
    a.default(fd, "CanControllerTxBitRateSwitch", "true");
    let hardware = "Can/CanConfigSet/CanHardwareObject";
    a.container(hardware, 0, None)?;
    a.integers(hardware, "CanFdPaddingValue", "0", U8, 0)?;
    a.default(hardware, "CanFdPaddingValue", "0");
    a.integers(hardware, "CanObjectId", "0", U16, 1)?;
    a.integers(hardware, "CanHwObjectCount", "1", U16, 1)?;
    a.enumeration(hardware, "CanHandleType", "BASIC FULL", 1)?;
    a.enumeration(hardware, "CanIdType", "EXTENDED MIXED STANDARD", 1)?;
    a.enumeration(hardware, "CanObjectType", "RECEIVE TRANSMIT", 1)?;
    a.enumeration(hardware, "CanObjectPayloadLength", "CAN_OBJECT_PL_8 CAN_OBJECT_PL_12 CAN_OBJECT_PL_16 CAN_OBJECT_PL_20 CAN_OBJECT_PL_24 CAN_OBJECT_PL_32 CAN_OBJECT_PL_48 CAN_OBJECT_PL_64", 0)?;
    a.reference(hardware, "CanControllerRef", controller, 1, Some(1))?;
    a.booleans(hardware, "CanTriggerTransmitEnable", 0)?;
    a.default(hardware, "CanTriggerTransmitEnable", "false");
    a.reference(
        hardware,
        "CanMainFunctionRWPeriodRef",
        "Can/CanGeneral/CanMainFunctionRWPeriods",
        0,
        Some(1),
    )?;
    let general = "Can/CanGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(general, "CanDevErrorDetect CanEnableSecurityEventReporting CanGlobalTimeSupport CanMultiplexedTransmission CanVersionInfoApi", 1)?;
    a.integers(general, "CanIndex", "0", U8, 1)?;
    a.floats(general, "CanMainFunctionModePeriod", None, 1)?;
    a.floats(general, "CanMainFunctionBusoffPeriod", None, 0)?;
    let rw = "Can/CanGeneral/CanMainFunctionRWPeriods";
    a.container(rw, 0, None)?;
    a.floats(rw, "CanMainFunctionPeriod", None, 1)?;
    a.floats(general, "CanTimeoutDuration", Some("65.535"), 1)?;
    a.entry_mut(&format!("{ROOT}{general}/CanTimeoutDuration"))?
        .minimum = Some("1E-6".into());
    a.reference(
        general,
        "CanSupportTTCANRef",
        "CanIf/CanIfPrivateCfg",
        1,
        Some(1),
    )?;
    a.default(general, "CanDevErrorDetect", "false");

    let trcv = "CanIf/CanIfTrcvDrvCfg/CanIfTrcvCfg";
    a.container("CanIf/CanIfTrcvDrvCfg", 0, None)?;
    a.container(trcv, 1, None)?;
    a.integers(trcv, "CanIfTrcvId", "0", U8, 1)?;
    a.booleans(trcv, "CanIfTrcvWakeupSupport", 1)?;
    a.default(trcv, "CanIfTrcvWakeupSupport", "false");
    a.reference(
        trcv,
        "CanIfTrcvCanTrcvRef",
        "CanTrcv/CanTrcvConfigSet/CanTrcvChannel",
        1,
        Some(1),
    )?;
    let ctrl = "CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg";
    a.container("CanIf/CanIfCtrlDrvCfg", 1, None)?;
    a.container(ctrl, 1, None)?;
    a.integers(ctrl, "CanIfCtrlId", "0", U8, 1)?;
    a.booleans(ctrl, "CanIfCtrlWakeupSupport", 1)?;
    a.reference(ctrl, "CanIfCtrlCanCtrlRef", controller, 1, Some(1))?;
    a.reference(
        "CanIf/CanIfCtrlDrvCfg",
        "CanIfCtrlDrvInitHohConfigRef",
        "CanIf/CanIfInitCfg/CanIfInitHohCfg",
        1,
        Some(1),
    )?;
    a.reference(
        "CanIf/CanIfCtrlDrvCfg",
        "CanIfCtrlDrvNameRef",
        general,
        1,
        Some(1),
    )?;
    a.container("CanIf/CanIfDispatchCfg", 1, Some(1))?;
    a.enumeration(
        "CanIf/CanIfDispatchCfg",
        "CanIfDispatchUserTrcvModeIndicationUL",
        "CAN_SM CDD",
        0,
    )?;
    a.field(
        "CanIf/CanIfDispatchCfg",
        "CanIfDispatchUserTrcvModeIndicationName",
        ValueKind::FunctionName,
        0,
    )?;
    a.enumeration(
        "CanIf/CanIfDispatchCfg",
        "CanIfDispatchUserCtrlBusOffUL CanIfDispatchUserCtrlModeIndicationUL",
        "CAN_SM CDD",
        1,
    )?;
    for name in [
        "CanIfDispatchUserCtrlBusOffName",
        "CanIfDispatchUserCtrlModeIndicationName",
    ] {
        a.field("CanIf/CanIfDispatchCfg", name, ValueKind::FunctionName, 0)?;
    }
    let init = "CanIf/CanIfInitCfg";
    a.container(init, 1, Some(1))?;
    a.field(init, "CanIfInitCfgSet", ValueKind::String, 1)?;
    let hoh = "CanIf/CanIfInitCfg/CanIfInitHohCfg";
    a.container(hoh, 0, None)?;
    let hrh = "CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg";
    let hth = "CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHthCfg";
    for (path, prefix) in [(hrh, "CanIfHrh"), (hth, "CanIfHth")] {
        a.container(path, 0, None)?;
        a.reference(path, &format!("{prefix}CanCtrlIdRef"), ctrl, 1, Some(1))?;
        a.reference(path, &format!("{prefix}IdSymRef"), hardware, 1, Some(1))?;
        a.entry_mut(&format!("{ROOT}{path}/{prefix}IdSymRef"))?
            .element_kind = "ECUC-CHOICE-REFERENCE-DEF".into();
    }
    a.booleans(hrh, "CanIfHrhSoftwareFilter", 1)?;
    let range = "CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg/CanIfHrhRangeCfg";
    a.container(range, 0, None)?;
    a.integers(range, "CanIfHrhRangeRxPduLowerCanId CanIfHrhRangeRxPduUpperCanId CanIfHrhRangeBaseId CanIfHrhRangeMask", "0", "536870911", 0)?;
    a.enumeration(
        range,
        "CanIfHrhRangeRxPduRangeCanIdType",
        "EXTENDED STANDARD",
        1,
    )?;
    let buffer = "CanIf/CanIfInitCfg/CanIfBufferCfg";
    a.container(buffer, 0, None)?;
    a.integers(buffer, "CanIfBufferSize", "0", U8, 1)?;
    a.reference(buffer, "CanIfBufferHthRef", hth, 1, Some(1))?;
    let rx = "CanIf/CanIfInitCfg/CanIfRxPduCfg";
    let tx = "CanIf/CanIfInitCfg/CanIfTxPduCfg";
    for (path, prefix) in [(rx, "CanIfRxPdu"), (tx, "CanIfTxPdu")] {
        a.container(path, 0, None)?;
        a.integers(path, &format!("{prefix}CanId"), "0", "536870911", 0)?;
        a.integers(path, &format!("{prefix}Id"), "0", U32, 1)?;
        a.reference(path, &format!("{prefix}Ref"), PDU, 1, Some(1))?;
    }
    a.enumeration(rx, "CanIfRxPduCanIdType", "EXTENDED_CAN EXTENDED_FD_CAN EXTENDED_NO_FD_CAN STANDARD_CAN STANDARD_FD_CAN STANDARD_NO_FD_CAN", 0)?;
    a.integers(rx, "CanIfRxPduCanIdMask", "0", "536870911", 0)?;
    a.default(rx, "CanIfRxPduCanIdMask", "536870911");
    let rx_range = "CanIf/CanIfInitCfg/CanIfRxPduCfg/CanIfRxPduCanIdRange";
    a.container(rx_range, 0, Some(1))?;
    a.integers(
        rx_range,
        "CanIfRxPduCanIdRangeLowerCanId CanIfRxPduCanIdRangeUpperCanId",
        "0",
        "536870911",
        1,
    )?;
    a.enumeration(
        tx,
        "CanIfTxPduCanIdType",
        "EXTENDED_CAN EXTENDED_FD_CAN STANDARD_CAN STANDARD_FD_CAN",
        0,
    )?;
    a.integers(rx, "CanIfRxPduDataLength", "0", "2048", 1)?;
    a.booleans(
        rx,
        "CanIfRxPduDataLengthCheck CanIfRxPduReadData CanIfRxPduReadNotifyStatus",
        1,
    )?;
    a.booleans(tx, "CanIfTxPduReadNotifyStatus CanIfTxPduTruncation", 1)?;
    a.enumeration(tx, "CanIfTxPduType", "DYNAMIC STATIC", 1)?;
    a.reference(rx, "CanIfRxPduHrhIdRef", hrh, 1, Some(1))?;
    a.reference(tx, "CanIfTxPduBufferRef", buffer, 1, Some(1))?;
    let private = "CanIf/CanIfPrivateCfg";
    a.container(private, 1, Some(1))?;
    a.booleans(
        private,
        "CanIfFixedBuffer CanIfPrivateDataLengthCheck CanIfSupportTTCAN",
        1,
    )?;
    a.enumeration(
        private,
        "CanIfPrivateSoftwareFilterType",
        "BINARY INDEX LINEAR TABLE",
        1,
    )?;
    let public = "CanIf/CanIfPublicCfg";
    a.container(public, 1, Some(1))?;
    a.booleans(public, "CanIfMetaDataSupport", 0)?;
    a.default(public, "CanIfMetaDataSupport", "false");
    a.booleans(public, "CanIfBusMirroringSupport CanIfDevErrorDetect CanIfEnableSecurityEventReporting CanIfGlobalTimeSupport CanIfPublicCtrlPnEnable CanIfPublicMultipleDrvSupport CanIfPublicPnSupport CanIfPublicReadRxPduDataApi CanIfPublicReadRxPduNotifyStatusApi CanIfPublicReadTxPduNotifyStatusApi CanIfPublicSetDynamicTxIdApi CanIfPublicTrcvPnEnable CanIfPublicTxBuffering CanIfPublicTxConfirmPollingSupport CanIfPublicWakeupCheckValidSupport CanIfTriggerTransmitSupport CanIfTxOfflineActiveSupport CanIfVersionInfoApi CanIfWakeupSupport", 1)?;
    a.enumeration(public, "CanIfPublicHandleTypeEnum", "UINT8 UINT16", 1)?;

    a.container("CanTp/CanTpConfig", 1, Some(1))?;
    a.floats("CanTp/CanTpConfig", "CanTpMainFunctionPeriod", None, 1)?;
    a.container("CanTp/CanTpConfig/CanTpChannel", 1, None)?;
    for (path, prefix) in [
        ("CanTp/CanTpConfig/CanTpChannel/CanTpRxNSdu", "CanTpRx"),
        ("CanTp/CanTpConfig/CanTpChannel/CanTpTxNSdu", "CanTpTx"),
    ] {
        a.container(path, 0, None)?;
        a.integers(path, &format!("{prefix}NSduId"), "0", U16, 1)?;
        a.enumeration(
            path,
            &format!("{prefix}AddressingFormat"),
            "CANTP_EXTENDED CANTP_MIXED CANTP_MIXED29BIT CANTP_NORMALFIXED CANTP_STANDARD",
            1,
        )?;
        a.enumeration(
            path,
            &format!("{prefix}PaddingActivation"),
            "CANTP_OFF CANTP_ON",
            1,
        )?;
        a.enumeration(
            path,
            &format!("{prefix}TaType"),
            "CANTP_FUNCTIONAL CANTP_PHYSICAL",
            1,
        )?;
        a.reference(path, &format!("{prefix}NSduRef"), PDU, 1, Some(1))?;
    }
    let rx = "CanTp/CanTpConfig/CanTpChannel/CanTpRxNSdu";
    let tx = "CanTp/CanTpConfig/CanTpChannel/CanTpTxNSdu";
    a.integers(rx, "CanTpBs", "0", U8, 0)?;
    a.integers(rx, "CanTpRxWftMax", "0", U16, 0)?;
    a.floats(rx, "CanTpNar CanTpNbr CanTpNcr CanTpSTmin", None, 0)?;
    a.floats(tx, "CanTpNas", None, 1)?;
    a.floats(tx, "CanTpNbs CanTpNcs", None, 0)?;
    a.booleans(tx, "CanTpTc", 1)?;
    for (path, name, handle, lower) in [
        (
            format!("{rx}/CanTpRxNPdu"),
            "CanTpRxNPduRef",
            "CanTpRxNPduId",
            1,
        ),
        (
            format!("{rx}/CanTpTxFcNPdu"),
            "CanTpTxFcNPduRef",
            "CanTpTxFcNPduConfirmationPduId",
            0,
        ),
        (
            format!("{tx}/CanTpTxNPdu"),
            "CanTpTxNPduRef",
            "CanTpTxNPduConfirmationPduId",
            1,
        ),
        (
            format!("{tx}/CanTpRxFcNPdu"),
            "CanTpRxFcNPduRef",
            "CanTpRxFcNPduId",
            0,
        ),
    ] {
        a.container(&path, lower, Some(1))?;
        a.integers(&path, handle, "0", U16, 1)?;
        a.reference(&path, name, PDU, 1, Some(1))?;
    }
    let general = "CanTp/CanTpGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(general, "CanTpChangeParameterApi CanTpDevErrorDetect CanTpEnableSecurityEventReporting CanTpReadParameterApi CanTpVersionInfoApi", 1)?;
    a.integers(general, "CanTpPaddingByte", "0", U8, 1)?;

    a.container("Com/ComConfig", 1, Some(1))?;
    let signal = "Com/ComConfig/ComSignal";
    a.container(signal, 0, None)?;
    a.integers(signal, "ComBitPosition", "0", U32, 1)?;
    a.integers(signal, "ComBitSize", "0", "64", 0)?;
    a.integers(signal, "ComSignalLength", "0", U32, 0)?;
    a.integers(signal, "ComHandleId", "0", U16, 0)?;
    a.enumeration(signal, "ComSignalType", "BOOLEAN FLOAT32 FLOAT64 SINT8 SINT16 SINT32 SINT64 UINT8 UINT16 UINT32 UINT64 UINT8_DYN UINT8_N", 1)?;
    a.enumeration(
        signal,
        "ComSignalEndianness",
        "BIG_ENDIAN LITTLE_ENDIAN OPAQUE",
        1,
    )?;
    a.enumeration(signal, "ComTransferProperty", "PENDING TRIGGERED TRIGGERED_ON_CHANGE TRIGGERED_ON_CHANGE_WITHOUT_REPETITION TRIGGERED_WITHOUT_REPETITION", 0)?;
    a.enumeration(
        signal,
        "ComRxDataTimeoutAction",
        "NONE REPLACE SUBSTITUTE",
        0,
    )?;
    a.field(signal, "ComSignalInitValue", ValueKind::String, 0)?;
    a.floats(signal, "ComTimeout ComFirstTimeout", Some("3600"), 0)?;
    a.foreign(
        signal,
        "ComSystemTemplateSystemSignalRef",
        "I-SIGNAL-TO-I-PDU-MAPPING",
        0,
        Some(1),
    )?;
    let signal_group = "Com/ComConfig/ComSignalGroup";
    let member = "Com/ComConfig/ComSignalGroup/ComGroupSignal";
    a.container(signal_group, 0, None)?;
    a.container(member, 0, None)?;
    for container in [signal_group, member] {
        a.integers(container, "ComHandleId", "0", U16, 0)?;
    }
    a.floats(signal_group, "ComTimeout ComFirstTimeout", Some("3600"), 0)?;
    for owner in [signal, signal_group] {
        a.reference(
            owner,
            "AutraComTimeoutEventRef",
            "Dem/DemConfigSet/DemEventParameter",
            0,
            Some(1),
        )?;
    }
    a.enumeration(
        signal_group,
        "ComRxDataTimeoutAction",
        "NONE REPLACE SUBSTITUTE",
        0,
    )?;
    a.enumeration(signal_group, "ComTransferProperty", "PENDING TRIGGERED TRIGGERED_ON_CHANGE TRIGGERED_ON_CHANGE_WITHOUT_REPETITION TRIGGERED_WITHOUT_REPETITION", 0)?;
    a.foreign(
        signal_group,
        "ComSystemTemplateSignalGroupRef",
        "I-SIGNAL-TO-I-PDU-MAPPING",
        0,
        Some(1),
    )?;
    a.integers(member, "ComBitPosition", "0", U32, 1)?;
    a.integers(member, "ComBitSize", "0", "64", 0)?;
    a.integers(member, "ComSignalLength", "0", U32, 0)?;
    a.enumeration(member, "ComSignalType", "BOOLEAN FLOAT32 FLOAT64 SINT8 SINT16 SINT32 SINT64 UINT8 UINT16 UINT32 UINT64 UINT8_DYN UINT8_N", 1)?;
    a.enumeration(
        member,
        "ComSignalEndianness",
        "BIG_ENDIAN LITTLE_ENDIAN OPAQUE",
        1,
    )?;
    a.field(member, "ComSignalInitValue", ValueKind::String, 0)?;
    a.foreign(
        member,
        "ComSystemTemplateSystemSignalRef",
        "I-SIGNAL-TO-I-PDU-MAPPING",
        0,
        Some(1),
    )?;
    let pdu = "Com/ComConfig/ComIPdu";
    a.container(pdu, 0, None)?;
    a.enumeration(pdu, "ComIPduDirection", "RECEIVE SEND", 1)?;
    a.enumeration(pdu, "ComIPduSignalProcessing", "DEFERRED IMMEDIATE", 1)?;
    a.enumeration(pdu, "ComIPduType", "NORMAL TP", 1)?;
    a.integers(pdu, "ComIPduHandleId", "0", U16, 0)?;
    a.reference(pdu, "ComIPduSignalRef", signal, 0, None)?;
    a.reference(pdu, "ComIPduSignalGroupRef", signal_group, 0, None)?;
    a.field(pdu, "ComIPduCallout", ValueKind::FunctionName, 0)?;
    let group = "Com/ComConfig/ComIPduGroup";
    a.container(group, 0, None)?;
    a.integers(group, "ComIPduGroupHandleId", "0", U16, 1)?;
    a.reference(group, "ComIPduGroupGroupRef", group, 0, None)?;
    a.reference(pdu, "ComIPduGroupRef", group, 0, None)?;
    for (kind, timebase) in [("Rx", "ComMainRxTimeBase"), ("Tx", "ComMainTxTimeBase")] {
        let path = format!("Com/ComConfig/ComMainFunction{kind}");
        a.container(&path, 0, None)?;
        a.floats(&path, timebase, None, 1)?;
        a.reference(
            &path,
            &format!("ComMain{kind}PartitionRef"),
            "EcuC/EcucPartitionCollection/EcucPartition",
            0,
            Some(1),
        )?;
    }
    a.reference(
        pdu,
        "ComIPduMainFunctionRef",
        "Com/ComConfig/ComMainFunctionRx Com/ComConfig/ComMainFunctionTx",
        0,
        Some(1),
    )?;
    a.entry_mut(&format!("{ROOT}{pdu}/ComIPduMainFunctionRef"))?
        .element_kind = "ECUC-CHOICE-REFERENCE-DEF".into();
    a.reference(pdu, "ComPduIdRef", PDU, 1, Some(1))?;
    let tx = "Com/ComConfig/ComIPdu/ComTxIPdu";
    a.container(tx, 0, Some(1))?;
    a.integers(tx, "ComTxIPduUnusedAreasDefault", "0", U8, 1)?;
    a.floats(tx, "ComMinimumDelayTime", Some("3600"), 0)?;
    for branch in ["ComTxModeTrue", "ComTxModeFalse"] {
        let path = format!("{tx}/{branch}");
        a.container(&path, 0, Some(1))?;
        let mode = format!("{path}/ComTxMode");
        a.container(&mode, 1, Some(1))?;
        a.enumeration(&mode, "ComTxModeMode", "DIRECT MIXED NONE PERIODIC", 1)?;
        a.integers(&mode, "ComTxModeNumberOfRepetitions", "0", U8, 0)?;
        a.floats(&mode, "ComTxModeRepetitionPeriod", Some("3600"), 0)?;
        a.floats(&mode, "ComTxModeTimePeriod", Some("3600"), 0)?;
    }
    let gw_mapping = "Com/ComConfig/ComGwMapping";
    a.container(gw_mapping, 0, None)?;
    for (branch, upper) in [("ComGwSource", Some(1)), ("ComGwDestination", None)] {
        let choice_path = format!("{gw_mapping}/{branch}");
        a.choice(&choice_path, 1, upper)?;
        let gw_signal = format!("{choice_path}/ComGwSignal");
        a.container(&gw_signal, 0, Some(1))?;
        a.reference(
            &gw_signal,
            "ComGwSignalRef",
            "Com/ComConfig/ComSignal Com/ComConfig/ComSignalGroup/ComGroupSignal",
            1,
            Some(1),
        )?;
        a.entry_mut(&format!("{ROOT}{gw_signal}/ComGwSignalRef"))?
            .element_kind = "ECUC-CHOICE-REFERENCE-DEF".into();
    }
    let general = "Com/ComGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "ComEnableSecurityEventReporting ComEnableSignalGroupArrayApi ComVersionInfoApi",
        1,
    )?;
    a.booleans(general, "ComRetryFailedTransmitRequests", 0)?;
    a.integers(general, "ComSupportedIPduGroups", "0", U16, 1)?;
    Ok(())
}

fn diagnostic(a: &mut Author<'_>) -> Result<(), crate::message::LocalizedText> {
    let base = "Dcm/DcmConfigSet";
    a.container(base, 1, Some(1))?;
    let dsd = format!("{base}/DcmDsd");
    a.container(&dsd, 1, Some(1))?;
    let table = format!("{dsd}/DcmDsdServiceTable");
    a.container(&table, 1, Some(256))?;
    a.integers(&table, "DcmDsdSidTabId", "0", U8, 1)?;
    let service = format!("{table}/DcmDsdService");
    a.container(&service, 1, None)?;
    a.integers(&service, "DcmDsdSidTabServiceId", "0", U8, 1)?;
    a.booleans(&service, "DcmDsdServiceUsed DcmDsdSidTabSubfuncAvail", 1)?;
    let session = format!("{base}/DcmDsp/DcmDspSession/DcmDspSessionRow");
    let security = format!("{base}/DcmDsp/DcmDspSecurity/DcmDspSecurityRow");
    a.reference(&service, "DcmDsdSidTabSessionLevelRef", &session, 0, None)?;
    a.reference(&service, "DcmDsdSidTabSecurityLevelRef", &security, 0, None)?;
    let subservice = format!("{service}/DcmDsdSubService");
    a.container(&subservice, 0, None)?;
    a.integers(&subservice, "DcmDsdSubServiceId", "0", "127", 1)?;
    a.booleans(&subservice, "DcmDsdSubServiceUsed", 1)?;
    a.reference(
        &subservice,
        "DcmDsdSubServiceSessionLevelRef",
        &session,
        0,
        None,
    )?;
    a.reference(
        &subservice,
        "DcmDsdSubServiceSecurityLevelRef",
        &security,
        0,
        None,
    )?;
    let dsl = format!("{base}/DcmDsl");
    a.container(&dsl, 1, Some(1))?;
    let buffer = format!("{dsl}/DcmDslBuffer");
    a.container(&buffer, 1, Some(256))?;
    a.integers(&buffer, "DcmDslBufferSize", "8", "4294967294", 1)?;
    let diag_resp = format!("{dsl}/DcmDslDiagResp");
    a.container(&diag_resp, 1, Some(1))?;
    a.booleans(&diag_resp, "DcmDslDiagRespOnSecondDeclinedRequest", 1)?;
    let protocol = format!("{dsl}/DcmDslProtocol");
    a.container(&protocol, 1, Some(1))?;
    let row = format!("{protocol}/DcmDslProtocolRow");
    a.container(&row, 1, None)?;
    a.integers(&row, "DcmDslProtocolPriority", "0", U8, 1)?;
    a.booleans(&row, "DcmDslProtocolRowUsed DcmSendRespPendOnRestart", 1)?;
    a.enumeration(&row, "DcmDslProtocolType", "DCM_OBD_ON_CAN DCM_OBD_ON_FLEXRAY DCM_OBD_ON_IP DCM_PERIODICTRANS_ON_CAN DCM_PERIODICTRANS_ON_FLEXRAY DCM_PERIODICTRANS_ON_IP DCM_ROE_ON_CAN DCM_ROE_ON_FLEXRAY DCM_ROE_ON_IP DCM_UDS_ON_CAN DCM_UDS_ON_FLEXRAY DCM_UDS_ON_IP DCM_UDS_ON_LIN DCM_SUPPLIER_1 DCM_SUPPLIER_2 DCM_SUPPLIER_3 DCM_SUPPLIER_4 DCM_SUPPLIER_5 DCM_SUPPLIER_6 DCM_SUPPLIER_7 DCM_SUPPLIER_8 DCM_SUPPLIER_9 DCM_SUPPLIER_10 DCM_SUPPLIER_11 DCM_SUPPLIER_12 DCM_SUPPLIER_13 DCM_SUPPLIER_14 DCM_SUPPLIER_15", 1)?;
    a.floats(&row, "DcmTimStrP2ServerAdjust", Some("1"), 1)?;
    a.floats(&row, "DcmTimStrP2StarServerAdjust", Some("5"), 1)?;
    a.reference(&row, "DcmDslProtocolRxBufferRef", &buffer, 1, Some(1))?;
    a.reference(&row, "DcmDslProtocolTxBufferRef", &buffer, 1, Some(1))?;
    a.reference(&row, "DcmDslProtocolSIDTable", &table, 1, Some(1))?;
    a.reference(
        &row,
        "DcmDemClientRef",
        "Dem/DemGeneral/DemClient",
        1,
        Some(1),
    )?;
    let connection = format!("{row}/DcmDslConnection");
    a.choice(&connection, 1, None)?;
    let main = format!("{connection}/DcmDslMainConnection");
    a.container(&main, 0, Some(1))?;
    a.integers(&main, "DcmDslProtocolRxConnectionId", "0", U16, 1)?;
    a.integers(&main, "DcmDslProtocolRxTesterSourceAddr", "0", U16, 0)?;
    let rx = format!("{main}/DcmDslProtocolRx");
    a.container(&rx, 1, None)?;
    a.enumeration(
        &rx,
        "DcmDslProtocolRxAddrType",
        "DCM_FUNCTIONAL_TYPE DCM_PHYSICAL_TYPE",
        1,
    )?;
    a.integers(&rx, "DcmDslProtocolRxPduId", "0", U16, 1)?;
    a.reference(&rx, "DcmDslProtocolRxPduRef", PDU, 1, Some(1))?;
    let tx = format!("{main}/DcmDslProtocolTx");
    a.container(&tx, 0, Some(1))?;
    a.integers(&tx, "DcmDslTxConfirmationPduId", "0", U16, 1)?;
    a.reference(&tx, "DcmDslProtocolTxPduRef", PDU, 1, Some(1))?;
    let dsp = format!("{base}/DcmDsp");
    a.container(&dsp, 0, Some(1))?;
    let control = format!("{dsp}/DcmDspComControl");
    a.container(&control, 0, Some(1))?;
    for kind in ["All", "Specific"] {
        let row = format!("{control}/DcmDspComControl{kind}Channel");
        a.container(&row, 0, None)?;
        a.booleans(&row, &format!("DcmDspComControl{kind}ChannelUsed"), 1)?;
        a.reference(
            &row,
            &format!("DcmDsp{kind}ComMChannelRef"),
            "ComM/ComMConfigSet/ComMChannel",
            1,
            Some(1),
        )?;
        if kind == "Specific" {
            a.integers(&row, "DcmDspSubnetNumber", "1", "14", 1)?;
        }
    }
    let reset = format!("{dsp}/DcmDspEcuReset");
    a.container(&reset, 0, Some(1))?;
    let reset_row = format!("{reset}/DcmDspEcuResetRow");
    a.container(&reset_row, 1, None)?;
    a.integers(&reset_row, "DcmDspEcuResetId", "0", "127", 1)?;
    a.enumeration(
        &reset_row,
        "DcmResponseToEcuReset",
        "BEFORE_RESET AFTER_RESET",
        1,
    )?;
    a.enumeration(
        &dsp,
        "DcmDspDataDefaultEndianness",
        "BIG_ENDIAN LITTLE_ENDIAN OPAQUE",
        1,
    )?;
    a.booleans(&dsp, "DcmDspEnableObdMirror", 1)?;
    a.integers(&dsp, "DcmDspMaxDidToRead", "1", U16, 0)?;
    let data = format!("{dsp}/DcmDspData");
    a.container(&data, 0, None)?;
    a.integers(&data, "DcmDspDataByteSize", "0", U16, 0)?;
    a.booleans(&data, "DcmDspDataConditionCheckReadFncUsed", 0)?;
    a.enumeration(&data, "DcmDspDataType", "BOOLEAN FLOAT FLOAT_N SINT8 SINT8_N SINT16 SINT16_N SINT32 SINT32_N UINT8 UINT8_N UINT8_DYN UINT16 UINT16_N UINT32 UINT32_N", 1)?;
    a.enumeration(&data, "DcmDspDataUsePort", "USE_DATA_ASYNCH_CLIENT_SERVER USE_DATA_ASYNCH_CLIENT_SERVER_ERROR USE_DATA_ASYNCH_FNC USE_DATA_ASYNCH_FNC_ERROR USE_DATA_ASYNCH_FNC_PROXY USE_DATA_SENDER_RECEIVER USE_DATA_SENDER_RECEIVER_AS_SERVICE USE_DATA_SYNCH_CLIENT_SERVER USE_DATA_SYNCH_FNC USE_DATA_SYNCH_FNC_PROXY USE_ECU_SIGNAL", 1)?;
    a.enumeration(
        &data,
        "DcmDspDataEndianness",
        "BIG_ENDIAN LITTLE_ENDIAN OPAQUE",
        0,
    )?;
    for function in ["DcmDspDataReadFnc", "DcmDspDataWriteFnc"] {
        a.field(&data, function, ValueKind::FunctionName, 0)?;
    }
    let data_info = format!("{dsp}/DcmDspDataInfo");
    a.container(&data_info, 0, None)?;
    a.integers(&data_info, "DcmDspDataScalingInfoSize", "0", U32, 0)?;
    a.reference(&data, "DcmDspDataInfoRef", &data_info, 0, Some(1))?;
    let did = format!("{dsp}/DcmDspDid");
    a.container(&did, 0, None)?;
    a.integers(&did, "DcmDspDidIdentifier", "0", U16, 1)?;
    a.integers(&did, "DcmDspDidSize", "0", U16, 0)?;
    a.booleans(&did, "DcmDspDidUsed", 1)?;
    a.enumeration(&did, "DcmDspDidUsePort", "USE_ATOMIC_BNDM USE_ATOMIC_NV_DATA_INTERFACE USE_ATOMIC_SENDER_RECEIVER_INTERFACE USE_ATOMIC_SENDER_RECEIVER_INTERFACE_AS_SERVICE USE_DATA_ELEMENT_SPECIFIC_INTERFACES", 1)?;
    let info = format!("{dsp}/DcmDspDidInfo");
    a.container(&info, 0, None)?;
    a.booleans(&info, "DcmDspDidDynamicallyDefined", 1)?;
    a.reference(&did, "DcmDspDidInfoRef", &info, 1, Some(1))?;
    let signal = format!("{did}/DcmDspDidSignal");
    a.container(&signal, 0, None)?;
    a.integers(&signal, "DcmDspDidByteOffset", "0", U16, 1)?;
    a.reference(&signal, "DcmDspDidDataRef", &data, 0, Some(1))?;
    for (name, prefix) in [
        ("DcmDspDidRead", "DcmDspDidRead"),
        ("DcmDspDidWrite", "DcmDspDidWrite"),
    ] {
        let path = format!("{info}/{name}");
        a.container(&path, 0, Some(1))?;
        a.reference(&path, &format!("{prefix}SessionRef"), &session, 0, None)?;
        if name == "DcmDspDidWrite" {
            a.reference(&path, "DcmDspDidWriteSecurityLevelRef", &security, 0, None)?;
        }
    }
    a.container(&format!("{dsp}/DcmDspSession"), 1, Some(1))?;
    a.container(&session, 0, Some(31))?;
    a.integers(&session, "DcmDspSessionLevel", "1", "126", 1)?;
    a.enumeration(
        &session,
        "DcmDspSessionForBoot",
        "DCM_NO_BOOT DCM_OEM_BOOT DCM_OEM_BOOT_RESPAPP DCM_SYS_BOOT DCM_SYS_BOOT_RESPAPP",
        1,
    )?;
    a.floats(&session, "DcmDspSessionP2ServerMax", Some("1"), 1)?;
    a.floats(&session, "DcmDspSessionP2StarServerMax", Some("100"), 1)?;
    let security_root = format!("{dsp}/DcmDspSecurity");
    a.container(&security_root, 1, Some(1))?;
    a.booleans(
        &security_root,
        "DcmDspSecurityResetAttemptCounterOnTimeout",
        0,
    )?;
    a.container(&security, 0, Some(31))?;
    a.integers(&security, "DcmDspSecurityLevel", "1", "63", 1)?;
    a.integers(
        &security,
        "DcmDspSecuritySeedSize DcmDspSecurityKeySize",
        "1",
        U32,
        1,
    )?;
    a.integers(&security, "DcmDspSecurityNumAttDelay", "1", U8, 0)?;
    a.booleans(&security, "DcmDspSecurityAttemptCounterEnabled", 1)?;
    a.enumeration(
        &security,
        "DcmDspSecurityUsePort",
        "USE_ASYNCH_CLIENT_SERVER USE_ASYNCH_FNC",
        1,
    )?;
    a.floats(
        &security,
        "DcmDspSecurityDelayTime DcmDspSecurityDelayTimeOnBoot",
        Some("65535"),
        1,
    )?;
    for name in [
        "DcmDspSecurityGetSeedFnc",
        "DcmDspSecurityCompareKeyFnc",
        "DcmDspSecurityGetAttemptCounterFnc",
        "DcmDspSecuritySetAttemptCounterFnc",
    ] {
        a.field(&security, name, ValueKind::FunctionName, 0)?;
    }
    let authorization = format!("{dsp}/DcmDspCommonAuthorization");
    a.container(&authorization, 0, None)?;
    a.reference(
        &authorization,
        "DcmDspCommonAuthorizationSessionRef",
        &session,
        0,
        None,
    )?;
    a.reference(
        &authorization,
        "DcmDspCommonAuthorizationSecurityLevelRef",
        &security,
        0,
        None,
    )?;
    let routine = format!("{dsp}/DcmDspRoutine");
    a.container(&routine, 0, None)?;
    a.integers(&routine, "DcmDspRoutineIdentifier", "0", U16, 1)?;
    a.booleans(&routine, "DcmDspRoutineUsed DcmDspRoutineUsePort", 1)?;
    for operation in ["StartRoutine", "StopRoutine", "RequestRoutineResults"] {
        let action = format!("{routine}/DcmDsp{operation}");
        a.container(&action, 0, Some(1))?;
        a.reference(
            &action,
            &format!("DcmDsp{operation}CommonAuthorizationRef"),
            &authorization,
            0,
            Some(1),
        )?;
        for direction in ["In", "Out"] {
            let data = format!("{action}/DcmDsp{operation}{direction}");
            let signal = format!("{data}/DcmDsp{operation}{direction}Signal");
            a.container(&data, 0, Some(1))?;
            a.container(&signal, 1, None)?;
            a.integers(&signal, "DcmDspRoutineParameterSize", "0", U16, 0)?;
            let pos_lower = u32::from(!(operation == "StartRoutine" && direction == "Out"));
            a.integers(&signal, "DcmDspRoutineSignalPos", "0", U16, pos_lower)?;
            a.enumeration(
                &signal,
                "DcmDspRoutineSignalType",
                "BOOLEAN FLOAT FLOAT_N SINT16 SINT16_N SINT32 SINT32_N SINT8 SINT8_N \
                 UINT16 UINT16_N UINT32 UINT32_N UINT8 UINT8_N VARIABLE_LENGTH",
                0,
            )?;
            a.enumeration(
                &signal,
                "DcmDspRoutineSignalEndianness",
                "BIG_ENDIAN LITTLE_ENDIAN OPAQUE",
                0,
            )?;
        }
    }
    for name in [
        "DcmDspClearDTC",
        "DcmDspReadDTCInformation",
        "DcmDspControlDTCSetting",
    ] {
        a.container(&format!("{dsp}/{name}"), 0, Some(1))?;
    }
    a.booleans(
        &format!("{dsp}/DcmDspControlDTCSetting"),
        "DcmSupportDTCSettingControlOptionRecord",
        0,
    )?;
    let page = format!("{base}/DcmPageBufferCfg");
    a.container(&page, 1, Some(1))?;
    a.booleans(&page, "DcmPagedBufferEnabled", 1)?;
    let general = "Dcm/DcmGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "DcmDevErrorDetect DcmEnableSecurityEventReporting DcmRespondAllRequest DcmVersionInfoApi",
        1,
    )?;
    a.floats(general, "DcmTaskTime", None, 1)?;
    a.floats(general, "DcmS3ServerTimeoutOverwrite", None, 0)?;
    a.entry_mut(&format!("{ROOT}{general}/DcmS3ServerTimeoutOverwrite"))?
        .minimum = Some("5".into());
    Ok(())
}

fn gpt(a: &mut Author<'_>) -> Result<(), crate::message::LocalizedText> {
    let config_set = "Gpt/GptChannelConfigSet";
    a.container(config_set, 1, Some(1))?;
    let channel = "Gpt/GptChannelConfigSet/GptChannelConfiguration";
    a.container(channel, 1, None)?;
    a.integers(channel, "GptChannelId", "0", U32, 1)?;
    a.enumeration(
        channel,
        "GptChannelMode",
        "GPT_CH_MODE_CONTINUOUS GPT_CH_MODE_ONESHOT",
        1,
    )?;
    a.floats(channel, "GptChannelTickFrequency", None, 1)?;
    a.entry_mut(&format!("{ROOT}{channel}/GptChannelTickFrequency"))?
        .unit = Some("Hz".into());
    a.integers(channel, "GptChannelTickValueMax", "0", U64, 1)?;
    a.booleans(channel, "GptEnableWakeup", 1)?;
    a.field(channel, "GptNotification", ValueKind::FunctionName, 0)?;
    a.reference(
        channel,
        "GptChannelClkSrcRef",
        "Gpt/GptDriverConfiguration/GptClockReferencePoint",
        1,
        Some(1),
    )?;

    let opt_api = "Gpt/GptConfigurationOfOptApiServices";
    a.container(opt_api, 1, Some(1))?;
    a.booleans(
        opt_api,
        "GptDeinitApi GptEnableDisableNotificationApi GptTimeElapsedApi GptTimeRemainingApi GptVersionInfoApi GptWakeupFunctionalityApi",
        1,
    )?;
    a.default(opt_api, "GptVersionInfoApi", "false");

    let driver = "Gpt/GptDriverConfiguration";
    a.container(driver, 1, Some(1))?;
    a.booleans(
        driver,
        "GptDevErrorDetect GptPredefTimer100us32bitEnable GptReportWakeupSource",
        1,
    )?;
    a.default(driver, "GptDevErrorDetect", "false");
    a.enumeration(
        driver,
        "GptPredefTimer1usEnablingGrade",
        "GPT_PREDEF_TIMER_1US_16BIT_ENABLED GPT_PREDEF_TIMER_1US_16_24BIT_ENABLED GPT_PREDEF_TIMER_1US_16_24_32BIT_ENABLED GPT_PREDEF_TIMER_1US_DISABLED",
        1,
    )?;
    let clock = "Gpt/GptDriverConfiguration/GptClockReferencePoint";
    a.container(clock, 1, None)?;
    a.reference(
        clock,
        "GptClockReference",
        "Mcu/McuModuleConfiguration/McuClockSettingConfig/McuClockReferencePoint",
        1,
        Some(1),
    )?;
    Ok(())
}

fn operating_system(a: &mut Author<'_>) -> Result<(), crate::message::LocalizedText> {
    a.container("Os/OsAppMode", 1, None)?;
    let os = "Os/OsOS";
    a.container(os, 1, Some(1))?;
    a.enumeration(os, "OsStatus", "EXTENDED STANDARD", 1)?;
    a.enumeration(os, "OsScalabilityClass", "SC1 SC2 SC3 SC4", 0)?;
    a.booleans(
        os,
        "OsLockTrustedFunctionCall OsStackMonitoring OsUseArti OsUseGetServiceId OsUseParameterAccess OsUseResScheduler",
        1,
    )?;
    a.default(os, "OsLockTrustedFunctionCall", "true");
    let hooks = "Os/OsOS/OsHooks";
    a.container(hooks, 1, Some(1))?;
    a.booleans(
        hooks,
        "OsErrorHook OsPostTaskHook OsPreTaskHook OsShutdownHook OsStartupHook",
        1,
    )?;
    a.booleans(hooks, "OsProtectionHook", 0)?;
    a.container("Os/OsResource", 0, None)?;
    a.enumeration(
        "Os/OsResource",
        "OsResourceProperty",
        "INTERNAL LINKED STANDARD",
        1,
    )?;
    a.reference(
        "Os/OsResource",
        "OsResourceLinkedResourceRef",
        "Os/OsResource",
        0,
        Some(1),
    )?;
    let task = "Os/OsTask";
    a.container(task, 0, None)?;
    a.foreign(
        task,
        "OsMemoryMappingCodeLocationRef",
        "SW-ADDR-METHOD",
        0,
        Some(1),
    )?;
    a.integers(task, "OsTaskActivation", "1", U32, 1)?;
    a.integers(task, "OsTaskPriority", "0", U32, 1)?;
    a.enumeration(task, "OsTaskSchedule", "FULL NON", 1)?;
    a.reference(task, "OsTaskEventRef", "Os/OsEvent", 0, None)?;
    a.reference(task, "OsTaskResourceRef", "Os/OsResource", 0, None)?;
    let autostart = "Os/OsTask/OsTaskAutostart";
    a.container(autostart, 0, Some(1))?;
    a.reference(autostart, "OsTaskAppModeRef", "Os/OsAppMode", 1, None)?;
    let isr = "Os/OsIsr";
    a.container(isr, 0, None)?;
    a.enumeration(isr, "OsIsrCategory", "CATEGORY_1 CATEGORY_2", 1)?;
    a.reference(isr, "OsIsrResourceRef", "Os/OsResource", 0, None)?;
    // R24-11 leaves the interrupt controller binding implementation-specific.
    a.integers(isr, "AutraIsrVector AutraIsrSource", "0", U32, 0)?;
    a.integers(isr, "AutraIsrPriority", "0", U32, 1)?;
    a.container("Os/OsEvent", 0, None)?;
    a.integers("Os/OsEvent", "OsEventMask", "0", U64, 0)?;
    let counter = "Os/OsCounter";
    a.container(counter, 0, None)?;
    a.integers(
        counter,
        "OsCounterMaxAllowedValue OsCounterMinCycle",
        "1",
        U64,
        1,
    )?;
    a.integers(counter, "OsCounterTicksPerBase", "1", U32, 1)?;
    a.enumeration(counter, "OsCounterType", "HARDWARE SOFTWARE", 1)?;
    a.floats(counter, "OsSecondsPerTick", None, 0)?;
    let constant = "Os/OsCounter/OsTimeConstant";
    a.container(constant, 0, None)?;
    a.floats(constant, "OsTimeValue", None, 1)?;
    let driver = "Os/OsCounter/OsDriver";
    a.container(driver, 0, Some(1))?;
    a.reference(
        driver,
        "OsGptChannelRef",
        "Gpt/GptChannelConfigSet/GptChannelConfiguration",
        0,
        Some(1),
    )?;
    let alarm = "Os/OsAlarm";
    a.container(alarm, 0, None)?;
    a.reference(alarm, "OsAlarmCounterRef", counter, 1, Some(1))?;
    let autostart = "Os/OsAlarm/OsAlarmAutostart";
    a.container(autostart, 0, Some(1))?;
    a.integers(autostart, "OsAlarmAlarmTime OsAlarmCycleTime", "0", U64, 1)?;
    a.enumeration(autostart, "OsAlarmAutostartType", "ABSOLUTE RELATIVE", 1)?;
    a.reference(autostart, "OsAlarmAppModeRef", "Os/OsAppMode", 1, None)?;
    a.choice("Os/OsAlarm/OsAlarmAction", 1, Some(1))?;
    let activate = "Os/OsAlarm/OsAlarmAction/OsAlarmActivateTask";
    a.container(activate, 0, Some(1))?;
    a.reference(activate, "OsAlarmActivateTaskRef", task, 1, Some(1))?;
    let callback = "Os/OsAlarm/OsAlarmAction/OsAlarmCallback";
    a.container(callback, 0, Some(1))?;
    a.field(callback, "OsAlarmCallbackName", ValueKind::FunctionName, 1)?;
    a.foreign(
        callback,
        "OsMemoryMappingCodeLocationRef",
        "SW-ADDR-METHOD",
        0,
        Some(1),
    )?;
    let increment = "Os/OsAlarm/OsAlarmAction/OsAlarmIncrementCounter";
    a.container(increment, 0, Some(1))?;
    a.reference(increment, "OsAlarmIncrementCounterRef", counter, 1, Some(1))?;
    let action = "Os/OsAlarm/OsAlarmAction/OsAlarmSetEvent";
    a.container(action, 0, Some(1))?;
    a.reference(action, "OsAlarmSetEventTaskRef", task, 1, Some(1))?;
    a.reference(action, "OsAlarmSetEventRef", "Os/OsEvent", 1, Some(1))?;
    let schedule = "Os/OsScheduleTable";
    a.container(schedule, 0, None)?;
    a.integers(schedule, "OsScheduleTableDuration", "0", U64, 1)?;
    a.booleans(schedule, "OsScheduleTableRepeating", 1)?;
    a.reference(schedule, "OsScheduleTableCounterRef", counter, 1, Some(1))?;
    let autostart = "Os/OsScheduleTable/OsScheduleTableAutostart";
    a.container(autostart, 0, Some(1))?;
    a.enumeration(
        autostart,
        "OsScheduleTableAutostartType",
        "ABSOLUTE RELATIVE SYNCHRON",
        1,
    )?;
    a.integers(autostart, "OsScheduleTableStartValue", "0", U64, 0)?;
    a.reference(
        autostart,
        "OsScheduleTableAppModeRef",
        "Os/OsAppMode",
        1,
        None,
    )?;
    let expiry = "Os/OsScheduleTable/OsScheduleTableExpiryPoint";
    a.container(expiry, 1, None)?;
    a.integers(expiry, "OsScheduleTblExpPointOffset", "0", U64, 1)?;
    let activation = "Os/OsScheduleTable/OsScheduleTableExpiryPoint/OsScheduleTableTaskActivation";
    a.container(activation, 0, None)?;
    a.reference(
        activation,
        "OsScheduleTableActivateTaskRef",
        task,
        1,
        Some(1),
    )?;
    let event = "Os/OsScheduleTable/OsScheduleTableExpiryPoint/OsScheduleTableEventSetting";
    a.container(event, 0, None)?;
    a.reference(event, "OsScheduleTableSetEventTaskRef", task, 1, Some(1))?;
    a.reference(
        event,
        "OsScheduleTableSetEventRef",
        "Os/OsEvent",
        1,
        Some(1),
    )?;
    let sync = "Os/OsScheduleTable/OsScheduleTableSync";
    a.container(sync, 0, Some(1))?;
    a.enumeration(
        sync,
        "OsScheduleTblSyncStrategy",
        "EXPLICIT IMPLICIT NONE",
        1,
    )?;
    a.default(sync, "OsScheduleTblSyncStrategy", "NONE");

    let general = "PduR/PduRGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(
        general,
        "PduRDevErrorDetect PduRVersionInfoApi PduRZeroCostOperation",
        1,
    )?;
    a.booleans(general, "PduRMetaDataSupport", 0)?;
    let modules = "PduR/PduRBswModules";
    a.container(modules, 0, None)?;
    a.booleans(modules, "PduRCancelReceive PduRCancelTransmit PduRCommunicationInterface PduRCopyRxData PduRCopyTxData PduRLowerModule PduRReleaseRxBuffer PduRRetransmission PduRRxIndication PduRStartOfReception PduRTpRxIndication PduRTpTransmit PduRTpTxConfirmation PduRTransmit PduRTransportProtocol PduRTriggertransmit PduRTxConfirmation PduRUpperModule", 1)?;
    a.foreign(
        modules,
        "PduRBswModuleRef",
        "ECUC-MODULE-CONFIGURATION-VALUES",
        1,
        Some(1),
    )?;
    let routes = "PduR/PduRRoutingPaths";
    a.container(routes, 1, Some(1))?;
    a.integers(routes, "PduRConfigurationId", "0", U16, 1)?;
    let source = "PduR/PduRRoutingPaths/PduRSrcPdu";
    let destination = "PduR/PduRRoutingPaths/PduRDestPdu";
    let route = "PduR/PduRRoutingPaths/PduRRoutingPath";
    for path in [source, destination, route] {
        a.container(path, 0, None)?;
    }
    a.integers(source, "PduRSourcePduHandleId", "0", U16, 1)?;
    a.booleans(source, "PduRSrcPduUpTxConf", 1)?;
    a.reference(source, "PduRSrcPduRef", PDU, 1, Some(1))?;
    a.integers(destination, "PduRDestPduHandleId", "0", U16, 0)?;
    a.booleans(destination, "PduRTransmissionConfirmation", 1)?;
    a.enumeration(
        destination,
        "PduRDestPduDataProvision",
        "PDUR_DIRECT PDUR_TRIGGERTRANSMIT",
        0,
    )?;
    a.reference(destination, "PduRDestPduRef", PDU, 1, Some(1))?;
    a.reference(route, "PduRDestPduRRef", destination, 1, Some(1))?;
    a.reference(route, "PduRSrcPduRRef", source, 1, Some(1))?;

    for (path, mapping, prefix) in [
        ("Rte/RteSwComponentInstance", "RteEventToTaskMapping", "Rte"),
        (
            "Rte/RteBswModuleInstance",
            "RteBswEventToTaskMapping",
            "RteBsw",
        ),
    ] {
        a.container(path, 0, None)?;
        let map = format!("{path}/{mapping}");
        a.container(&map, 0, None)?;
        a.integers(&map, &format!("{prefix}PositionInTask"), "0", U16, 0)?;
        a.reference(&map, &format!("{prefix}MappedToTaskRef"), task, 0, Some(1))?;
        a.reference(&map, &format!("{prefix}UsedOsAlarmRef"), alarm, 0, Some(1))?;
        a.reference(
            &map,
            &format!("{prefix}UsedOsEventRef"),
            "Os/OsEvent",
            0,
            Some(1),
        )?;
        a.reference(
            &map,
            &format!("{prefix}UsedOsSchTblExpiryPointRef"),
            expiry,
            0,
            Some(1),
        )?;
        a.booleans(&map, &format!("{prefix}EventIsMappedToTask"), 0)?;
        a.default(&map, &format!("{prefix}EventIsMappedToTask"), "false");
        if prefix == "Rte" {
            a.foreign(
                path,
                "RteSoftwareComponentInstanceRef",
                "SW-COMPONENT-PROTOTYPE",
                0,
                Some(1),
            )?;
            a.foreign(
                &map,
                "RteEventRef",
                "TIMING-EVENT OPERATION-INVOKED-EVENT DATA-RECEIVED-EVENT INIT-EVENT",
                1,
                None,
            )?;
        } else {
            a.foreign(
                path,
                "RteBswImplementationRef",
                "BSW-IMPLEMENTATION",
                1,
                Some(1),
            )?;
            a.foreign(
                &map,
                "RteBswEventRef",
                "BSW-TIMING-EVENT BSW-MODE-SWITCH-EVENT BSW-INTERNAL-TRIGGER-OCCURRED-EVENT",
                1,
                None,
            )?;
        }
    }
    let user = "Rte/RteComUser";
    a.container(user, 0, None)?;
    a.reference(
        user,
        "RteComUserEcucPartitionRef",
        "EcuC/EcucPartitionCollection/EcucPartition",
        0,
        None,
    )?;
    let config = "Rte/RteComUser/ComUserModuleCnf";
    a.container(config, 0, Some(1))?;
    a.field(config, "ComUserHeaderInclude", ValueKind::String, 0)?;
    let callback = "Rte/RteComUser/ComUserModuleCnf/ComUserCallback";
    a.container(callback, 0, None)?;
    a.field(callback, "ComUserCallbackName", ValueKind::FunctionName, 1)?;
    a.enumeration(
        callback,
        "ComUserCallbackType",
        "COM_RX_ACK COM_RX_INV COM_RX_TOUT COM_TX_ACK COM_TX_ERR COM_TX_TOUT",
        1,
    )?;
    let signal = "Rte/RteComUser/ComUserModuleCnf/ComUserSignal";
    a.container(signal, 0, None)?;
    a.integers(signal, "ComUserCbkHandleId", "0", U16, 0)?;
    a.reference(signal, "ComUserCallbackRef", callback, 0, None)?;
    a.foreign(
        signal,
        "ComUserSystemTemplateSystemSignalRef",
        "I-SIGNAL-TO-I-PDU-MAPPING",
        0,
        Some(1),
    )?;
    let group = "Rte/RteComUser/ComUserModuleCnf/ComUserSignalGroup";
    a.container(group, 0, None)?;
    a.integers(group, "ComUserCbkHandleId", "0", U16, 0)?;
    a.reference(group, "ComUserCallbackRef", callback, 0, None)?;
    a.foreign(
        group,
        "ComUserSystemTemplateSignalGroupRef",
        "I-SIGNAL-TO-I-PDU-MAPPING",
        0,
        Some(1),
    )?;
    Ok(())
}

fn rte(a: &mut Author<'_>) -> Result<(), crate::message::LocalizedText> {
    let generation = "Rte/RteGeneration";
    a.container(generation, 1, Some(1))?;
    a.booleans(generation, "RteDevErrorDetect RteDevErrorDetectUninit RteInExclusiveAreaCheckEnabled RteMeasurementSupport RteValueRangeCheckEnabled RteVfbTraceAnonymousClientEnabled RteVfbTraceEnabled", 1)?;
    a.integers(generation, "RteCodeVendorId", "0", U16, 1)?;
    a.integers(generation, "RteToolChainSignificantCharacters", "0", U16, 0)?;
    for (name, literals, default) in [
        (
            "RteBypassSupport",
            "COMPONENT_WRAPPER EXTENDED_BUFFER_ACCESS NONE",
            "NONE",
        ),
        (
            "RteCalibrationSupport",
            "DOUBLE_POINTERED INITIALIZED_RAM NONE SINGLE_POINTERED",
            "NONE",
        ),
        (
            "RteGenerationMode",
            "COMPATIBILITY_MODE VENDOR_MODE",
            "COMPATIBILITY_MODE",
        ),
        ("RteOptimizationMode", "MEMORY RUNTIME", "RUNTIME"),
    ] {
        a.enumeration(generation, name, literals, 1)?;
        a.default(generation, name, default);
    }
    for name in "RteDevErrorDetect RteDevErrorDetectUninit RteMeasurementSupport RteValueRangeCheckEnabled RteVfbTraceAnonymousClientEnabled RteVfbTraceEnabled".split_whitespace() {
        a.default(generation, name, "false");
    }
    a.default(generation, "RteInExclusiveAreaCheckEnabled", "true");
    a.default(generation, "RteToolChainSignificantCharacters", "31");
    let bsw = "Rte/RteBswGeneral";
    a.container(bsw, 1, Some(1))?;
    a.booleans(bsw, "RteSchMVersionInfoApi", 1)?;
    a.default(bsw, "RteSchMVersionInfoApi", "false");
    let initialization = "Rte/RteInitializationBehavior";
    a.container(initialization, 1, None)?;
    a.enumeration(
        initialization,
        "RteInitializationStrategy",
        "RTE_INITIALIZATION_STRATEGY_AT_DATA_DECLARATION RTE_INITIALIZATION_STRATEGY_NONE",
        1,
    )?;
    a.field(
        initialization,
        "RteSectionInitializationPolicy",
        ValueKind::String,
        1,
    )?;
    a.entry_mut(&format!(
        "{ROOT}{initialization}/RteSectionInitializationPolicy"
    ))?
    .upper_multiplicity = None;
    Ok(())
}

fn persistence(a: &mut Author<'_>) -> Result<(), crate::message::LocalizedText> {
    let general = "Mcu/McuGeneralConfiguration";
    a.container(general, 1, Some(1))?;
    a.booleans(general, "McuDevErrorDetect McuGetRamStateApi McuInitClock McuNoPll McuPerformResetApi McuVersionInfoApi", 1)?;
    let config = "Mcu/McuModuleConfiguration";
    a.container(config, 1, Some(1))?;
    a.enumeration(
        config,
        "McuClockSrcFailureNotification",
        "DISABLED ENABLED",
        1,
    )?;
    a.integers(config, "McuNumberOfMcuModes", "1", U8, 1)?;
    a.integers(config, "McuRamSectors", "0", U32, 1)?;
    let clock = "Mcu/McuModuleConfiguration/McuClockSettingConfig";
    a.container(clock, 1, None)?;
    a.integers(clock, "McuClockSettingId", "0", U8, 1)?;
    let point = "Mcu/McuModuleConfiguration/McuClockSettingConfig/McuClockReferencePoint";
    a.container(point, 1, None)?;
    a.floats(point, "McuClockReferencePointFrequency", None, 1)?;
    a.entry_mut(&format!("{ROOT}{point}/McuClockReferencePointFrequency"))?
        .unit = Some("Hz".into());
    let mode = "Mcu/McuModuleConfiguration/McuModeSettingConf";
    a.container(mode, 1, None)?;
    a.integers(mode, "McuMode", "0", U8, 1)?;
    a.container("Mcu/McuPublishedInformation", 1, Some(1))?;
    a.container("Mcu/McuPublishedInformation/McuResetReasonConf", 1, None)?;
    a.integers(
        "Mcu/McuPublishedInformation/McuResetReasonConf",
        "McuResetReason",
        "0",
        U8,
        1,
    )?;
    // CP R24-11 ECUC_Mcu_00186 fixes this value as Published Information.
    a.0.published_information.insert(format!(
        "{ROOT}Mcu/McuPublishedInformation/McuResetReasonConf/McuResetReason"
    ));

    let general = "Dem/DemGeneral";
    a.container(general, 1, Some(1))?;
    a.booleans(general, "DemAgingRequiresNotFailedCycle DemAgingRequiresTestedCycle DemDebounceCounterBasedSupport DemDebounceTimeBasedSupport DemDevErrorDetect DemGeneralInterfaceSupport DemPTOSupport DemResetConfirmedBitOnOverflow DemResetPendingBitOnOverflow DemStatusBitStorageTestFailed DemTriggerFiMReports DemTriggerMonitorInitBeforeClearOk DemVersionInfoApi", 1)?;
    a.enumeration(
        general,
        "DemAvailabilitySupport",
        "DEM_NO_AVAILABILITY DEM_EVENT_AVAILABILITY",
        1,
    )?;
    a.enumeration(
        general,
        "DemClearDTCBehavior",
        "DEM_CLRRESP_NONVOLATILE_FINISH DEM_CLRRESP_NONVOLATILE_TRIGGER DEM_CLRRESP_VOLATILE",
        1,
    )?;
    a.enumeration(
        general,
        "DemClearDTCLimitation",
        "DEM_ALL_SUPPORTED_DTCS DEM_ONLY_CLEAR_ALL_DTCS",
        1,
    )?;
    a.enumeration(
        general,
        "DemDataElementDefaultEndianness",
        "BIG_ENDIAN LITTLE_ENDIAN OPAQUE",
        1,
    )?;
    a.enumeration(
        general,
        "DemEventCombinationSupport",
        "DEM_EVCOMB_DISABLED DEM_EVCOMB_ONRETRIEVAL DEM_EVCOMB_ONSTORAGE",
        1,
    )?;
    a.enumeration(
        general,
        "DemOBDSupport",
        "DEM_OBD_DEP_SEC_ECU DEM_OBD_MASTER_ECU DEM_OBD_NO_OBD_SUPPORT DEM_OBD_PRIMARY_ECU",
        1,
    )?;
    a.enumeration(
        general,
        "DemStatusBitHandlingTestFailedSinceLastClear",
        "DEM_STATUS_BIT_AGING_AND_DISPLACEMENT DEM_STATUS_BIT_NORMAL",
        1,
    )?;
    a.enumeration(
        general,
        "DemSuppressionSupport",
        "DEM_DTC_SUPPRESSION DEM_NO_SUPPRESSION",
        1,
    )?;
    a.integers(general, "DemMaxNumberPrestoredFF", "0", U8, 1)?;
    a.floats(general, "DemTaskTime", None, 1)?;
    let memory = "Dem/DemGeneral/DemEventMemorySet";
    a.container(memory, 1, Some(255))?;
    a.integers(memory, "DemMaxNumberEventEntryPermanent", "0", U8, 1)?;
    a.enumeration(memory, "DemTypeOfDTCSupported", "DEM_DTC_TRANSLATION_ISO11992_4 DEM_DTC_TRANSLATION_ISO14229_1 DEM_DTC_TRANSLATION_ISO15031_6 DEM_DTC_TRANSLATION_SAEJ1939_73 DEM_DTC_TRANSLATION_SAE_J2012_DA_DTCFORMAT_04", 1)?;
    let primary = "Dem/DemGeneral/DemEventMemorySet/DemPrimaryMemory";
    a.container(primary, 1, Some(1))?;
    a.integers(primary, "DemDtcStatusAvailabilityMask", "0", U8, 1)?;
    a.integers(primary, "DemMaxNumberEventEntryPrimary", "1", U8, 1)?;
    a.enumeration(
        primary,
        "DemEventDisplacementStrategy",
        "DEM_DISPLACEMENT_FULL DEM_DISPLACEMENT_NONE DEM_DISPLACEMENT_PRIO_OCC",
        1,
    )?;
    a.enumeration(
        primary,
        "DemEventMemoryEntryStorageTrigger",
        "DEM_TRIGGER_ON_CONFIRMED DEM_TRIGGER_ON_FDC_THRESHOLD DEM_TRIGGER_ON_TEST_FAILED",
        1,
    )?;
    a.enumeration(
        primary,
        "DemOccurrenceCounterProcessing",
        "DEM_PROCESS_OCCCTR_CDTC DEM_PROCESS_OCCCTR_TF",
        1,
    )?;
    a.enumeration(
        primary,
        "DemTypeOfFreezeFrameRecordNumeration",
        "DEM_FF_RECNUM_CALCULATED DEM_FF_RECNUM_CONFIGURED",
        1,
    )?;
    let cycle = "Dem/DemGeneral/DemOperationCycle";
    a.container(cycle, 1, Some(256))?;
    a.integers(cycle, "DemOperationCycleId", "0", U8, 1)?;
    let condition = "Dem/DemGeneral/DemEnableCondition";
    a.container(condition, 0, Some(255))?;
    a.integers(condition, "DemEnableConditionId", "0", U8, 1)?;
    a.booleans(condition, "DemEnableConditionStatus", 1)?;
    let group = "Dem/DemGeneral/DemEnableConditionGroup";
    a.container(group, 0, Some(255))?;
    a.reference(group, "DemEnableConditionRef", condition, 1, Some(255))?;
    let client = "Dem/DemGeneral/DemClient";
    a.container(client, 1, Some(255))?;
    a.integers(client, "DemClientId", "0", U8, 1)?;
    a.booleans(client, "DemClientUsesRte", 1)?;
    a.enumeration(
        client,
        "DemClientFunctionality",
        "DEM_CLIENT_USES_FULL_FUNCTIONALITY DEM_CLIENT_ONLY_USES_EVENTOVERFLOW_INTERFACE",
        1,
    )?;
    a.reference(client, "DemEventMemorySetRef", memory, 1, Some(1))?;
    let block = "Dem/DemGeneral/DemNvRamBlockId";
    a.container(block, 0, None)?;
    a.reference(
        block,
        "DemNvRamBlockIdRef",
        "NvM/NvMBlockDescriptor",
        1,
        Some(1),
    )?;
    a.container("Dem/DemConfigSet", 1, Some(1))?;
    let attrs = "Dem/DemConfigSet/DemDTCAttributes";
    a.container(attrs, 0, Some(65535))?;
    a.integers(attrs, "DemAgingCycleCounterThreshold", "1", U8, 0)?;
    a.reference(attrs, "DemAgingCycleRef", cycle, 0, Some(1))?;
    let element = "Dem/DemGeneral/DemDataElementClass";
    a.choice(element, 0, Some(65535))?;
    let external = format!("{element}/DemExternalCSDataElementClass");
    a.container(&external, 0, Some(1))?;
    a.integers(&external, "DemDataElementArraySize", "1", U32, 0)?;
    a.enumeration(
        &external,
        "DemDataElementDataType",
        "BOOLEAN FLOAT FLOAT_N SINT16 SINT16_N SINT32 SINT32_N SINT8 SINT8_N UINT16 UINT16_N UINT32 UINT32_N UINT8 UINT8_N",
        1,
    )?;
    a.booleans(
        &external,
        "DemDataElementUsePort DemDataElementProvideMonitorData",
        1,
    )?;
    a.field(
        &external,
        "DemDataElementReadFnc",
        ValueKind::FunctionName,
        0,
    )?;
    let did = "Dem/DemGeneral/DemDidClass";
    a.container(did, 0, Some(65535))?;
    a.integers(did, "DemDidIdentifier", "0", U16, 1)?;
    a.reference(did, "DemDidDataElementClassRef", &external, 1, Some(255))?;
    let frame = "Dem/DemGeneral/DemFreezeFrameClass";
    a.container(frame, 0, Some(65535))?;
    a.reference(frame, "DemDidClassRef", did, 1, Some(255))?;
    let record = "Dem/DemGeneral/DemFreezeFrameRecordClass";
    a.container(record, 0, Some(65535))?;
    a.integers(record, "DemFreezeFrameRecordNumber", "0", "254", 1)?;
    a.enumeration(
        record,
        "DemFreezeFrameRecordTrigger",
        "DEM_TRIGGER_ON_CONFIRMED DEM_TRIGGER_ON_EVERY_TEST_FAILED DEM_TRIGGER_ON_FDC_THRESHOLD DEM_TRIGGER_ON_PENDING DEM_TRIGGER_ON_TEST_FAILED DEM_TRIGGER_ON_TEST_FAILED_THIS_OPERATION_CYCLE",
        1,
    )?;
    a.enumeration(
        record,
        "DemFreezeFrameRecordUpdate",
        "DEM_UPDATE_RECORD_NO DEM_UPDATE_RECORD_YES",
        1,
    )?;
    let numbers = "Dem/DemGeneral/DemFreezeFrameRecNumClass";
    a.container(numbers, 0, Some(65535))?;
    a.reference(
        numbers,
        "DemFreezeFrameRecordClassRef",
        record,
        1,
        Some(254),
    )?;
    a.reference(attrs, "DemFreezeFrameClassRef", frame, 0, Some(1))?;
    a.reference(attrs, "DemFreezeFrameRecNumClassRef", numbers, 0, Some(1))?;
    a.integers(attrs, "DemDTCPriority", "1", U8, 1)?;
    a.reference(attrs, "DemMemoryDestinationRef", primary, 1, Some(1))?;
    a.entry_mut(&format!("{ROOT}{attrs}/DemMemoryDestinationRef"))?
        .element_kind = "ECUC-CHOICE-REFERENCE-DEF".into();
    let dtc = "Dem/DemConfigSet/DemDTC";
    a.container(dtc, 0, Some(65535))?;
    a.integers(dtc, "DemDtcValue", "256", "16777214", 0)?;
    a.enumeration(
        dtc,
        "DemNvStorageStrategy",
        "DURING_SHUTDOWN IMMEDIATE_AT_FIRST_OCCURRENCE",
        0,
    )?;
    a.reference(dtc, "DemDTCAttributesRef", attrs, 1, Some(1))?;
    let event = "Dem/DemConfigSet/DemEventParameter";
    a.container(event, 1, Some(65535))?;
    for (name, limit) in [
        ("DemCallbackInitMForE", Some(1)),
        ("DemCallbackEventUdsStatusChanged", None),
        ("DemCallbackMonitorStatusChanged", None),
    ] {
        let path = format!("{event}/{name}");
        a.container(&path, 0, limit)?;
        a.field(&path, &format!("{name}Fnc"), ValueKind::FunctionName, 0)?;
    }
    a.booleans(event, "DemEventAvailable DemFFPrestorageSupported", 1)?;
    a.integers(event, "DemEventConfirmationThreshold", "1", U8, 1)?;
    a.integers(event, "DemEventId", "1", U16, 1)?;
    a.enumeration(
        event,
        "DemEventKind",
        "DEM_EVENT_KIND_BSW DEM_EVENT_KIND_SWC",
        1,
    )?;
    a.enumeration(
        event,
        "DemEventReportingType",
        "STANDARD_REPORTING STANDARD_REPORTING_WITH_MONITOR_DATA",
        1,
    )?;
    a.reference(event, "DemDTCRef", dtc, 0, Some(1))?;
    a.reference(event, "DemOperationCycleRef", cycle, 1, Some(1))?;
    a.reference(event, "DemEnableConditionGroupRef", group, 0, Some(1))?;
    a.choice(
        "Dem/DemConfigSet/DemEventParameter/DemDebounceAlgorithmClass",
        1,
        Some(1),
    )?;
    a.container(
        "Dem/DemConfigSet/DemEventParameter/DemDebounceAlgorithmClass/DemDebounceMonitorInternal",
        0,
        Some(1),
    )?;
    let debounce = "Dem/DemConfigSet/DemDebounceCounterBasedClass";
    a.container(debounce, 0, Some(65535))?;
    a.integers(
        debounce,
        "DemDebounceCounterPassedThreshold",
        "-32768",
        "-1",
        1,
    )?;
    a.integers(
        debounce,
        "DemDebounceCounterFailedThreshold",
        "1",
        "32767",
        1,
    )?;
    a.integers(
        debounce,
        "DemDebounceCounterIncrementStepSize",
        "1",
        "32767",
        1,
    )?;
    a.integers(
        debounce,
        "DemDebounceCounterDecrementStepSize",
        "1",
        "32768",
        1,
    )?;
    a.booleans(
        debounce,
        "DemDebounceCounterJumpDown DemDebounceCounterJumpUp DemDebounceCounterStorage",
        1,
    )?;
    a.default(debounce, "DemDebounceCounterStorage", "false");
    a.enumeration(
        debounce,
        "DemDebounceBehavior",
        "DEM_DEBOUNCE_FREEZE DEM_DEBOUNCE_RESET",
        1,
    )?;
    a.default(debounce, "DemDebounceBehavior", "DEM_DEBOUNCE_RESET");
    let counter =
        "Dem/DemConfigSet/DemEventParameter/DemDebounceAlgorithmClass/DemDebounceCounterBased";
    a.container(counter, 0, Some(1))?;
    a.reference(
        counter,
        "DemDebounceCounterBasedClassRef",
        debounce,
        1,
        Some(1),
    )?;
    Ok(())
}

fn defaults(a: &mut Author<'_>) {
    for (path, lexeme, names) in [
        (
            "Can/CanGeneral",
            "false",
            "CanEnableSecurityEventReporting CanVersionInfoApi",
        ),
        ("Can/CanConfigSet/CanController", "false", "CanHwPnSupport"),
        (
            "Can/CanConfigSet/CanController/CanControllerBaudrateConfig",
            "0",
            "CanControllerBaudRateConfigID",
        ),
        (
            "PduR/PduRGeneral",
            "false",
            "PduRDevErrorDetect PduRMetaDataSupport PduRVersionInfoApi",
        ),
        (
            "Can/CanConfigSet/CanHardwareObject",
            "1",
            "CanHwObjectCount",
        ),
        (
            "CanIf/CanIfCtrlDrvCfg/CanIfCtrlCfg",
            "false",
            "CanIfCtrlWakeupSupport",
        ),
        ("CanIf/CanIfInitCfg/CanIfBufferCfg", "0", "CanIfBufferSize"),
        (
            "CanIf/CanIfInitCfg/CanIfInitHohCfg/CanIfHrhCfg",
            "true",
            "CanIfHrhSoftwareFilter",
        ),
        (
            "CanIf/CanIfInitCfg/CanIfRxPduCfg",
            "true",
            "CanIfRxPduDataLengthCheck",
        ),
        (
            "CanIf/CanIfInitCfg/CanIfRxPduCfg",
            "false",
            "CanIfRxPduReadData CanIfRxPduReadNotifyStatus",
        ),
        (
            "CanIf/CanIfInitCfg/CanIfTxPduCfg",
            "false",
            "CanIfTxPduReadNotifyStatus",
        ),
        (
            "CanIf/CanIfInitCfg/CanIfTxPduCfg",
            "true",
            "CanIfTxPduTruncation",
        ),
        (
            "CanIf/CanIfPrivateCfg",
            "false",
            "CanIfFixedBuffer CanIfSupportTTCAN",
        ),
        (
            "CanIf/CanIfPrivateCfg",
            "true",
            "CanIfPrivateDataLengthCheck",
        ),
        (
            "CanIf/CanIfPublicCfg",
            "false",
            "CanIfBusMirroringSupport CanIfDevErrorDetect CanIfEnableSecurityEventReporting CanIfPublicCtrlPnEnable CanIfPublicPnSupport CanIfPublicReadRxPduDataApi CanIfPublicReadRxPduNotifyStatusApi CanIfPublicReadTxPduNotifyStatusApi CanIfPublicSetDynamicTxIdApi CanIfPublicTrcvPnEnable CanIfPublicTxBuffering CanIfPublicWakeupCheckValidSupport CanIfTxOfflineActiveSupport CanIfVersionInfoApi",
        ),
        (
            "CanIf/CanIfPublicCfg",
            "true",
            "CanIfPublicMultipleDrvSupport CanIfTriggerTransmitSupport CanIfWakeupSupport",
        ),
        (
            "CanTp/CanTpGeneral",
            "false",
            "CanTpDevErrorDetect CanTpEnableSecurityEventReporting CanTpVersionInfoApi",
        ),
        (
            "Com/ComGeneral",
            "false",
            "ComEnableSecurityEventReporting ComEnableSignalGroupArrayApi ComVersionInfoApi ComRetryFailedTransmitRequests",
        ),
        (
            "Dcm/DcmGeneral",
            "false",
            "DcmDevErrorDetect DcmEnableSecurityEventReporting DcmVersionInfoApi",
        ),
        (
            "Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService",
            "true",
            "DcmDsdServiceUsed",
        ),
        (
            "Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService/DcmDsdSubService",
            "true",
            "DcmDsdSubServiceUsed",
        ),
        (
            "Dcm/DcmConfigSet/DcmDsl/DcmDslProtocol/DcmDslProtocolRow",
            "true",
            "DcmDslProtocolRowUsed DcmSendRespPendOnRestart",
        ),
        (
            "Dcm/DcmConfigSet/DcmDsp/DcmDspDid",
            "USE_DATA_ELEMENT_SPECIFIC_INTERFACES",
            "DcmDspDidUsePort",
        ),
        ("Dcm/DcmConfigSet/DcmDsp", "false", "DcmDspEnableObdMirror"),
        (
            "Dcm/DcmConfigSet/DcmDsp/DcmDspComControl/DcmDspComControlAllChannel",
            "true",
            "DcmDspComControlAllChannelUsed",
        ),
        (
            "Dcm/DcmConfigSet/DcmDsp/DcmDspComControl/DcmDspComControlSpecificChannel",
            "true",
            "DcmDspComControlSpecificChannelUsed",
        ),
        (
            "Dcm/DcmConfigSet/DcmDsp/DcmDspControlDTCSetting",
            "false",
            "DcmSupportDTCSettingControlOptionRecord",
        ),
        (
            "Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity",
            "false",
            "DcmDspSecurityResetAttemptCounterOnTimeout",
        ),
        (
            "Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow",
            "DCM_NO_BOOT",
            "DcmDspSessionForBoot",
        ),
        (
            "Mcu/McuGeneralConfiguration",
            "false",
            "McuDevErrorDetect McuVersionInfoApi",
        ),
        (
            "Mcu/McuGeneralConfiguration",
            "true",
            "McuInitClock McuNoPll",
        ),
        (
            "Dem/DemGeneral",
            "false",
            "DemAgingRequiresNotFailedCycle DemDevErrorDetect DemVersionInfoApi",
        ),
        (
            "Dem/DemGeneral",
            "true",
            "DemResetConfirmedBitOnOverflow DemResetPendingBitOnOverflow",
        ),
        (
            "Dem/DemGeneral",
            "DEM_ALL_SUPPORTED_DTCS",
            "DemClearDTCLimitation",
        ),
        (
            "Dem/DemGeneral",
            "DEM_STATUS_BIT_NORMAL",
            "DemStatusBitHandlingTestFailedSinceLastClear",
        ),
        (
            "Dem/DemGeneral/DemClient",
            "DEM_CLIENT_USES_FULL_FUNCTIONALITY",
            "DemClientFunctionality",
        ),
        ("Dem/DemGeneral/DemClient", "false", "DemClientUsesRte"),
        (
            "Dem/DemGeneral/DemDataElementClass/DemExternalCSDataElementClass",
            "false",
            "DemDataElementProvideMonitorData",
        ),
        (
            "Dem/DemGeneral/DemEventMemorySet/DemPrimaryMemory",
            "DEM_TRIGGER_ON_TEST_FAILED",
            "DemEventMemoryEntryStorageTrigger",
        ),
        (
            "Dem/DemConfigSet/DemDTC",
            "DURING_SHUTDOWN",
            "DemNvStorageStrategy",
        ),
        (
            "Dem/DemConfigSet/DemEventParameter",
            "1",
            "DemEventConfirmationThreshold",
        ),
        (
            "Dem/DemConfigSet/DemEventParameter",
            "DEM_EVENT_KIND_SWC",
            "DemEventKind",
        ),
        (
            "Dem/DemConfigSet/DemEventParameter",
            "STANDARD_REPORTING",
            "DemEventReportingType",
        ),
        (
            "Dem/DemConfigSet/DemEventParameter",
            "false",
            "DemFFPrestorageSupported",
        ),
        ("Os/OsOS", "true", "OsUseResScheduler"),
        (
            "PduR/PduRRoutingPaths/PduRSrcPdu",
            "true",
            "PduRSrcPduUpTxConf",
        ),
    ] {
        for name in names.split_whitespace() {
            a.default(path, name, lexeme);
        }
    }
}
