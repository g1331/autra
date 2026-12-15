use super::{PlanDiagnostic, definition_is, reference, value, values};
use crate::integration::composition::{CompositionContract, Operation};
use crate::integration::graph::Graph;
use std::collections::{BTreeMap, BTreeSet};

const ROUTINE_OPERATIONS: [(&str, &str, &str); 3] = [
    ("StartRoutine", "StartRoutine", "Start"),
    ("StopRoutine", "StopRoutine", "Stop"),
    (
        "RequestRoutineResults",
        "RequestRoutineResults",
        "RequestResults",
    ),
];

#[derive(Clone, Debug, Default)]
pub(in crate::integration) struct UdsContract {
    pub control: Control,
    pub services: Vec<Service>,
    pub reads: Vec<ReadDid>,
    pub writes: Vec<WriteDid>,
    pub security: Vec<Security>,
    pub routines: Vec<Routine>,
    pub dem_client: Option<u8>,
    pub dev_error_detect: bool,
}

#[derive(Clone, Copy, Debug, Default)]
pub(in crate::integration) struct Access {
    pub sessions: u8,
    pub security: u64,
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct Service {
    pub sid: u8,
    pub subfunctions: u64,
    pub access: Access,
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct Binding {
    origin: usize,
    interface: String,
    operation: &'static str,
    arguments: Vec<Argument>,
    pub symbol: String,
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct ReadDid {
    pub id: u16,
    pub name: String,
    pub length: u16,
    pub symbol: String,
}

pub(in crate::integration) fn read_pairs(
    graph: &Graph,
) -> Result<Vec<(usize, usize)>, Vec<PlanDiagnostic>> {
    let mut dids = BTreeMap::new();
    let mut ids = BTreeSet::new();
    for did in containers(graph, "DcmDspDid") {
        let signal = child(graph, did, "DcmDspDidSignal")?
            .ok_or_else(|| invalid(graph, did, "DIAGNOSTIC_REFERENCE"))?;
        let data = reference(graph, signal, "DcmDspDidDataRef")?;
        let id = number(graph, did, "DcmDspDidIdentifier")?;
        if !definition_is(graph, data, "DcmDspData") {
            return Err(invalid(graph, signal, "DIAGNOSTIC_REFERENCE"));
        }
        if !ids.insert(id) {
            return Err(invalid(graph, did, "DIAGNOSTIC_NOT_UNIQUE"));
        }
        dids.entry(data).or_insert_with(Vec::new).push(did);
    }
    // Distinct read identifiers can share one checked data service. Preserve
    // data declaration order and reject data with no consuming signal.
    containers(graph, "DcmDspData")
        .into_iter()
        .map(|data| {
            dids.remove(&data)
                .map(|rows| rows.into_iter().map(move |did| (data, did)))
                .ok_or_else(|| invalid(graph, data, "DIAGNOSTIC_NOT_UNIQUE"))
        })
        .collect::<Result<Vec<_>, _>>()
        .map(|groups| groups.into_iter().flatten().collect())
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct WriteDid {
    pub id: u16,
    pub name: String,
    pub length: u16,
    pub access: Access,
    pub write: Binding,
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct Security {
    pub level: u8,
    pub name: String,
    pub seed_length: u16,
    pub key_length: u16,
    pub max_attempts: u8,
    pub delay_ms: u32,
    pub reset_attempts: bool,
    pub seed: Binding,
    pub compare: Binding,
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct Routine {
    pub id: u16,
    pub name: String,
    pub actions: [Option<RoutineAction>; 3],
}

#[derive(Clone, Debug)]
pub(in crate::integration) struct RoutineAction {
    pub request_length: u16,
    pub response_length: u16,
    pub access: Access,
    pub invoke: Binding,
}

#[derive(Clone, Debug)]
enum Argument {
    Array(String, u16, &'static str),
    OpStatus,
    ErrorCode,
}

fn invalid(graph: &Graph, index: usize, code: &str) -> Vec<PlanDiagnostic> {
    super::reject(
        graph,
        index,
        code,
        crate::product_message!("backend.integration.composition.contract_invalid", "code" => code),
    )
}

pub(super) fn containers(graph: &Graph, kind: &str) -> Vec<usize> {
    graph
        .of_kind("ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|index| definition_is(graph, *index, kind))
        .collect()
}

fn child(graph: &Graph, index: usize, kind: &str) -> Result<Option<usize>, Vec<PlanDiagnostic>> {
    let rows: Vec<_> = graph
        .descendants(index, "ECUC-CONTAINER-VALUE")
        .into_iter()
        .filter(|row| definition_is(graph, *row, kind))
        .collect();
    match rows.as_slice() {
        [] => Ok(None),
        [row] => Ok(Some(*row)),
        _ => Err(invalid(graph, index, "DIAGNOSTIC_NOT_UNIQUE")),
    }
}

fn number(graph: &Graph, index: usize, key: &str) -> Result<u16, Vec<PlanDiagnostic>> {
    value(graph, index, key, false)
        .and_then(crate::definitions::unsigned_integer)
        .and_then(|value| u16::try_from(value).ok())
        .ok_or_else(|| invalid(graph, index, "DIAGNOSTIC_IDENTIFIER"))
}

fn enabled(graph: &Graph, index: usize, key: &str) -> bool {
    matches!(value(graph, index, key, false), Some("true" | "1"))
}

fn access(
    graph: &Graph,
    index: usize,
    sessions: &str,
    security: &str,
) -> Result<Access, Vec<PlanDiagnostic>> {
    let mut result = Access::default();
    for path in values(graph, index, sessions, true) {
        let row = graph.index(path)?;
        let session = number(graph, row, "DcmDspSessionLevel")?;
        if !definition_is(graph, row, "DcmDspSessionRow")
            || !matches!(session, 1 | 3)
            || result.sessions & (1 << session) != 0
        {
            return Err(invalid(graph, index, "DIAGNOSTIC_SESSION"));
        }
        result.sessions |= 1 << session;
    }
    for path in values(graph, index, security, true) {
        let row = graph.index(path)?;
        let level = number(graph, row, "DcmDspSecurityLevel")?;
        if !definition_is(graph, row, "DcmDspSecurityRow")
            || !(1..=63).contains(&level)
            || result.security & (1 << level) != 0
        {
            return Err(invalid(graph, index, "DIAGNOSTIC_SECURITY"));
        }
        result.security |= 1 << level;
    }
    Ok(result)
}

fn binding(
    graph: &Graph,
    origin: usize,
    kind: &str,
    context: usize,
    operation: &'static str,
    arguments: Vec<Argument>,
) -> Binding {
    Binding {
        origin,
        interface: format!("{kind}_{}", super::super::component::name(graph, context)),
        operation,
        arguments,
        symbol: String::new(),
    }
}

fn writes(graph: &Graph, capacity: u32) -> Result<Vec<WriteDid>, Vec<PlanDiagnostic>> {
    let mut result = Vec::new();
    for did in containers(graph, "DcmDspDid") {
        let info = reference(graph, did, "DcmDspDidInfoRef")?;
        let Some(write) = child(graph, info, "DcmDspDidWrite")? else {
            continue;
        };
        let signal = child(graph, did, "DcmDspDidSignal")?
            .ok_or_else(|| invalid(graph, did, "DIAGNOSTIC_REFERENCE"))?;
        let data = reference(graph, signal, "DcmDspDidDataRef")?;
        let id = number(graph, did, "DcmDspDidIdentifier")?;
        let length = number(graph, data, "DcmDspDataByteSize")?;
        if length == 0
            || u32::from(length) + 3 > capacity
            || result.iter().any(|entry: &WriteDid| entry.id == id)
        {
            return Err(invalid(graph, write, "DIAGNOSTIC_WRITE_DID"));
        }
        result.push(WriteDid {
            id,
            name: super::super::component::name(graph, did).to_owned(),
            length,
            access: access(
                graph,
                write,
                "DcmDspDidWriteSessionRef",
                "DcmDspDidWriteSecurityLevelRef",
            )?,
            write: binding(
                graph,
                write,
                "DataServices",
                data,
                "WriteData",
                vec![
                    Argument::Array("Data".into(), length, "IN"),
                    Argument::ErrorCode,
                ],
            ),
        });
    }
    Ok(result)
}

fn security(graph: &Graph, capacity: u32) -> Result<Vec<Security>, Vec<PlanDiagnostic>> {
    let reset_attempts = containers(graph, "DcmDspSecurity")
        .into_iter()
        .any(|index| enabled(graph, index, "DcmDspSecurityResetAttemptCounterOnTimeout"));
    let mut result = Vec::new();
    for row in containers(graph, "DcmDspSecurityRow") {
        let level = number(graph, row, "DcmDspSecurityLevel")?;
        let seed_length = number(graph, row, "DcmDspSecuritySeedSize")?;
        let key_length = number(graph, row, "DcmDspSecurityKeySize")?;
        let max_attempts = number(graph, row, "DcmDspSecurityNumAttDelay")?;
        let delay_ms = value(graph, row, "DcmDspSecurityDelayTime", false)
            .and_then(super::milliseconds)
            .filter(|delay| *delay > 0)
            .ok_or_else(|| invalid(graph, row, "DIAGNOSTIC_SECURITY"))?;
        if !(1..=63).contains(&level)
            || !(1..=255).contains(&max_attempts)
            || seed_length == 0
            || key_length == 0
            || u32::from(seed_length.max(key_length)) + 2 > capacity
            || value(graph, row, "DcmDspSecurityUsePort", false) != Some("USE_ASYNCH_CLIENT_SERVER")
            || !matches!(
                value(graph, row, "DcmDspSecurityAttemptCounterEnabled", false),
                Some("false" | "0")
            )
            || value(graph, row, "DcmDspSecurityDelayTimeOnBoot", false).is_none_or(|raw| {
                raw.split(['e', 'E']).next().is_none_or(|mantissa| {
                    mantissa
                        .trim_start_matches('+')
                        .chars()
                        .any(|digit| !matches!(digit, '0' | '.'))
                })
            })
            || result
                .iter()
                .any(|entry: &Security| u16::from(entry.level) == level)
        {
            return Err(invalid(graph, row, "DIAGNOSTIC_SECURITY"));
        }
        result.push(Security {
            level: level as u8,
            name: super::super::component::name(graph, row).to_owned(),
            seed_length,
            key_length,
            max_attempts: max_attempts as u8,
            delay_ms,
            reset_attempts,
            seed: binding(
                graph,
                row,
                "SecurityAccess",
                row,
                "GetSeed",
                vec![
                    Argument::OpStatus,
                    Argument::Array("Seed".into(), seed_length, "OUT"),
                    Argument::ErrorCode,
                ],
            ),
            compare: binding(
                graph,
                row,
                "SecurityAccess",
                row,
                "CompareKey",
                vec![
                    Argument::Array("Key".into(), key_length, "IN"),
                    Argument::OpStatus,
                    Argument::ErrorCode,
                ],
            ),
        });
    }
    Ok(result)
}

fn routine_argument(
    graph: &Graph,
    action: usize,
    container: &str,
    signal: &str,
    direction: &'static str,
    capacity: u32,
) -> Result<(u16, Option<Argument>), Vec<PlanDiagnostic>> {
    let Some(container) = child(graph, action, container)? else {
        return Ok((0, None));
    };
    let signal = child(graph, container, signal)?
        .ok_or_else(|| invalid(graph, container, "DIAGNOSTIC_ROUTINE"))?;
    let size = number(graph, signal, "DcmDspRoutineParameterSize")?;
    if size == 0
        || u32::from(size) + 4 > capacity
        || number(graph, signal, "DcmDspRoutineSignalPos")? != 0
        || value(graph, signal, "DcmDspRoutineSignalType", false) != Some("UINT8_N")
        || value(graph, signal, "DcmDspRoutineSignalEndianness", false) != Some("OPAQUE")
    {
        return Err(invalid(graph, signal, "DIAGNOSTIC_ROUTINE"));
    }
    let name = super::super::component::name(graph, signal);
    let parameter = if direction == "IN" {
        "DataIn"
    } else {
        "DataOut"
    };
    Ok((
        size,
        Some(Argument::Array(
            format!("{parameter}_{name}"),
            size,
            direction,
        )),
    ))
}

fn routines(graph: &Graph, capacity: u32) -> Result<Vec<Routine>, Vec<PlanDiagnostic>> {
    let mut result = Vec::new();
    for row in containers(graph, "DcmDspRoutine") {
        let id = number(graph, row, "DcmDspRoutineIdentifier")?;
        if !enabled(graph, row, "DcmDspRoutineUsed")
            || !enabled(graph, row, "DcmDspRoutineUsePort")
            || result.iter().any(|entry: &Routine| entry.id == id)
        {
            return Err(invalid(graph, row, "DIAGNOSTIC_ROUTINE"));
        }
        let mut actions = [None, None, None];
        for (slot, (kind, container, operation)) in actions.iter_mut().zip(ROUTINE_OPERATIONS) {
            let Some(action) = child(graph, row, &format!("DcmDsp{kind}"))? else {
                continue;
            };
            let reference_key = format!("DcmDsp{kind}CommonAuthorizationRef");
            let authorization = match values(graph, action, &reference_key, true).as_slice() {
                [] => Access::default(),
                [path] => {
                    let auth = graph.index(path)?;
                    if !definition_is(graph, auth, "DcmDspCommonAuthorization") {
                        return Err(invalid(graph, action, "DIAGNOSTIC_REFERENCE"));
                    }
                    access(
                        graph,
                        auth,
                        "DcmDspCommonAuthorizationSessionRef",
                        "DcmDspCommonAuthorizationSecurityLevelRef",
                    )?
                }
                _ => return Err(invalid(graph, action, "DIAGNOSTIC_REFERENCE")),
            };
            let (request_length, input) = routine_argument(
                graph,
                action,
                &format!("DcmDsp{container}In"),
                &format!("DcmDsp{kind}InSignal"),
                "IN",
                capacity,
            )?;
            let (response_length, output) = routine_argument(
                graph,
                action,
                &format!("DcmDsp{container}Out"),
                &format!("DcmDsp{kind}OutSignal"),
                "OUT",
                capacity,
            )?;
            let arguments = input
                .into_iter()
                .chain([Argument::OpStatus])
                .chain(output)
                .chain([Argument::ErrorCode])
                .collect();
            *slot = Some(RoutineAction {
                request_length,
                response_length,
                access: authorization,
                invoke: binding(graph, action, "RoutineServices", row, operation, arguments),
            });
        }
        if actions[0].is_none() {
            return Err(invalid(graph, row, "DIAGNOSTIC_ROUTINE"));
        }
        result.push(Routine {
            id,
            name: super::super::component::name(graph, row).to_owned(),
            actions,
        });
    }
    Ok(result)
}

#[derive(Clone, Debug, Default)]
pub(in crate::integration) struct Control {
    pub sub: Vec<(u8, u16, Access)>,
    pub boot: u8,
    pub after: u8,
    pub connection: u16,
    pub tester: u16,
    pub subnets: u16,
}

fn control(
    graph: &Graph,
    protocol: usize,
    rows: &BTreeMap<u8, (usize, BTreeSet<u8>)>,
) -> Result<Control, Vec<PlanDiagnostic>> {
    let mut result = Control::default();
    let error = || invalid(graph, protocol, "DIAGNOSTIC_SERVICE_CONFIGURATION");
    for row in containers(graph, "DcmDspSessionRow") {
        let boot = value(graph, row, "DcmDspSessionForBoot", false);
        if number(graph, row, "DcmDspSessionLevel")? == 2 {
            result.boot = match boot {
                Some("DCM_OEM_BOOT" | "DCM_OEM_BOOT_RESPAPP") => 4,
                Some("DCM_SYS_BOOT" | "DCM_SYS_BOOT_RESPAPP") => 5,
                _ => return Err(error()),
            };
            if matches!(boot, Some("DCM_OEM_BOOT" | "DCM_SYS_BOOT")) {
                result.after |= 1 << 2;
            }
        } else if boot != Some("DCM_NO_BOOT") {
            return Err(invalid(graph, row, "TARGET_PARAMETER_UNSUPPORTED"));
        }
    }
    let mut resets = BTreeSet::new();
    for row in containers(graph, "DcmDspEcuResetRow") {
        let id = number(graph, row, "DcmDspEcuResetId")?;
        if !matches!(id, 1 | 3) || !resets.insert(id as u8) {
            return Err(error());
        }
        match value(graph, row, "DcmResponseToEcuReset", false) {
            Some("AFTER_RESET") => result.after |= 1 << id,
            Some("BEFORE_RESET") => {}
            _ => return Err(error()),
        }
    }
    if rows.get(&0x11).map(|(_, s)| s) != (!resets.is_empty()).then_some(&resets)
        || rows.contains_key(&0x11) != (!containers(graph, "DcmDspEcuReset").is_empty())
    {
        return Err(error());
    }
    let comm = rows.contains_key(&0x28);
    if comm != (!containers(graph, "DcmDspComControl").is_empty())
        || comm
            != containers(graph, "NmGlobalFeatures")
                .into_iter()
                .any(|row| enabled(graph, row, "NmComControlEnabled"))
        || comm
            != containers(graph, "CanNmGlobalConfig")
                .into_iter()
                .any(|row| enabled(graph, row, "CanNmComControlEnabled"))
    {
        return Err(error());
    }
    if result.boot != 0 || !resets.is_empty() || comm {
        let [main] = containers(graph, "DcmDslMainConnection")[..] else {
            return Err(error());
        };
        if result.boot != 0 || !resets.is_empty() {
            result.connection = number(graph, main, "DcmDslProtocolRxConnectionId")?;
            result.tester = number(graph, main, "DcmDslProtocolRxTesterSourceAddr")?;
        }
        if comm {
            let [channel] = containers(graph, "ComMChannel")[..] else {
                return Err(error());
            };
            let [port] = containers(graph, "BswMDcmComModeRequest")[..] else {
                return Err(error());
            };
            let [nm] = containers(graph, "CanNmChannelConfig")[..] else {
                return Err(error());
            };
            if reference(graph, main, "DcmDslProtocolComMChannelRef")? != channel
                || reference(graph, port, "BswMDcmComMChannelRef")? != channel
                || reference(graph, nm, "CanNmComMNetworkHandleRef")? != channel
                || value(
                    graph,
                    child(graph, channel, "ComMNetworkManagement")?.ok_or_else(error)?,
                    "ComMNmVariant",
                    false,
                ) != Some("FULL")
            {
                return Err(error());
            }
            result.subnets = 1 << 15;
            for kind in ["All", "Specific"] {
                for row in containers(graph, &format!("DcmDspComControl{kind}Channel")) {
                    if !enabled(graph, row, &format!("DcmDspComControl{kind}ChannelUsed"))
                        || reference(graph, row, &format!("DcmDsp{kind}ComMChannelRef"))? != channel
                    {
                        return Err(error());
                    }
                    let n = if kind == "All" {
                        0
                    } else {
                        let subnet = number(graph, row, "DcmDspSubnetNumber")?;
                        if !(1..=14).contains(&subnet) {
                            return Err(error());
                        }
                        subnet
                    };
                    if result.subnets & (1 << n) != 0 {
                        return Err(error());
                    }
                    result.subnets |= 1 << n;
                }
            }
            if result.subnets & 1 == 0 {
                return Err(error());
            }
        }
    }
    for (&sid, (service, _)) in rows {
        for row in graph
            .descendants(*service, "ECUC-CONTAINER-VALUE")
            .into_iter()
            .filter(|r| definition_is(graph, *r, "DcmDsdSubService"))
        {
            let rights = access(
                graph,
                row,
                "DcmDsdSubServiceSessionLevelRef",
                "DcmDsdSubServiceSecurityLevelRef",
            )?;
            if matches!(sid, 0x11 | 0x28) || (sid == 0x10 && result.boot != 0) {
                result
                    .sub
                    .push((sid, number(graph, row, "DcmDsdSubServiceId")?, rights));
            } else if rights.sessions != 0 || rights.security != 0 {
                return Err(invalid(graph, row, "DIAGNOSTIC_SERVICE_CONFIGURATION"));
            }
        }
    }
    Ok(result)
}

pub(super) fn inspect(
    graph: &Graph,
    protocol: usize,
    rows: BTreeMap<u8, (usize, BTreeSet<u8>)>,
    capacity: u32,
) -> Result<UdsContract, Vec<PlanDiagnostic>> {
    for authorization in containers(graph, "DcmDspCommonAuthorization") {
        let path = &graph.elements[authorization].object;
        let used = ROUTINE_OPERATIONS.iter().any(|(kind, _, _)| {
            let key = format!("DcmDsp{kind}CommonAuthorizationRef");
            containers(graph, &format!("DcmDsp{kind}"))
                .into_iter()
                .any(|row| value(graph, row, &key, true) == Some(path))
        });
        if !used {
            return Err(invalid(graph, authorization, "DIAGNOSTIC_ROUTINE"));
        }
    }
    let writes = writes(graph, capacity)?;
    let security = security(graph, capacity)?;
    let routines = routines(graph, capacity)?;
    for (sid, present) in [
        (0x2e, !writes.is_empty()),
        (0x27, !security.is_empty()),
        (0x31, !routines.is_empty()),
    ] {
        if rows.contains_key(&sid) != present {
            return Err(invalid(graph, protocol, "DIAGNOSTIC_SERVICE_CONFIGURATION"));
        }
    }
    if let Some((row, expected)) = rows.get(&0x31) {
        let actual = routines
            .iter()
            .flat_map(|routine| {
                routine
                    .actions
                    .iter()
                    .enumerate()
                    .filter(|(_, action)| action.is_some())
                    .map(|(index, _)| (index + 1) as u8)
            })
            .collect::<BTreeSet<_>>();
        if actual != *expected {
            return Err(invalid(graph, *row, "DIAGNOSTIC_ROUTINE"));
        }
    }
    for (sid, kind) in [
        (0x14, "DcmDspClearDTC"),
        (0x19, "DcmDspReadDTCInformation"),
        (0x85, "DcmDspControlDTCSetting"),
    ] {
        let configs = containers(graph, kind);
        if configs.len() != usize::from(rows.contains_key(&sid))
            || (sid == 0x85
                && configs
                    .iter()
                    .any(|index| enabled(graph, *index, "DcmSupportDTCSettingControlOptionRecord")))
        {
            return Err(invalid(graph, protocol, "DIAGNOSTIC_SERVICE_CONFIGURATION"));
        }
    }
    let dem_client = if [0x14, 0x19, 0x85].iter().any(|sid| rows.contains_key(sid)) {
        let client = reference(graph, protocol, "DcmDemClientRef")?;
        if !definition_is(graph, client, "DemClient") {
            return Err(invalid(graph, protocol, "DEM_SERVICE_BINDING"));
        }
        let id = number(graph, client, "DemClientId")?;
        Some(u8::try_from(id).map_err(|_| invalid(graph, client, "DEM_SERVICE_BINDING"))?)
    } else {
        None
    };
    let control = control(graph, protocol, &rows)?;
    let mut services = Vec::new();
    for (sid, (row, subfunctions)) in rows {
        let access = access(
            graph,
            row,
            "DcmDsdSidTabSessionLevelRef",
            "DcmDsdSidTabSecurityLevelRef",
        )?;
        if matches!(sid, 0x22 | 0x3e) || (sid == 0x10 && control.boot == 0) {
            // Older samples declare both session references and no security restriction.
            if !matches!(access.sessions, 0 | 10) || access.security != 0 {
                return Err(invalid(graph, row, "DIAGNOSTIC_SERVICE_CONFIGURATION"));
            }
        } else {
            if (sid == 0x85 && access.sessions != 8) || (sid == 0x27 && access.security != 0) {
                return Err(invalid(graph, row, "DIAGNOSTIC_SERVICE_CONFIGURATION"));
            }
            services.push(Service {
                sid,
                access,
                subfunctions: if sid == 0x27 {
                    0
                } else {
                    subfunctions.into_iter().map(|sub| 1u64 << sub).sum()
                },
            });
        }
    }
    let dev_error_detect = containers(graph, "DcmGeneral")
        .into_iter()
        .any(|row| enabled(graph, row, "DcmDevErrorDetect"));
    Ok(UdsContract {
        control,
        reads: Vec::new(),
        services,
        writes,
        security,
        routines,
        dem_client,
        dev_error_detect,
    })
}

impl Argument {
    fn matches(
        &self,
        arg: &crate::integration::ContractArgument,
        plan: &CompositionContract,
    ) -> bool {
        match self {
            Self::OpStatus => {
                arg.name == "OpStatus"
                    && arg.direction == "IN"
                    && arg.native_type == "Dcm_OpStatusType"
            }
            Self::ErrorCode => {
                arg.name == "ErrorCode"
                    && arg.direction == "OUT"
                    && arg.native_type == "Dcm_NegativeResponseCodeType *"
            }
            Self::Array(name, len, direction) => {
                arg.name == *name
                    && arg.direction == *direction
                    && plan.types.iter().any(|kind| {
                        kind.symbol == arg.native_type.trim_start_matches("const ")
                            && kind.array_length == Some(u32::from(*len))
                    })
            }
        }
    }
}

impl Binding {
    fn check_operation(&self, operation: &Operation, plan: &CompositionContract) -> bool {
        let not_ok = format!("RTE_E_{}_E_NOT_OK", self.interface);
        let allowed = [
            (format!("RTE_E_{}_E_OK", self.interface), 0),
            (not_ok.clone(), 1),
            (format!("RTE_E_{}_DCM_E_PENDING", self.interface), 10),
            (
                format!("RTE_E_{}_DCM_E_COMPARE_KEY_FAILED", self.interface),
                11,
            ),
            (format!("RTE_E_{}_DCM_E_FORCE_RCRRP", self.interface), 12),
        ];
        operation.application_errors.get(&not_ok) == Some(&1)
            && (self.operation != "CompareKey"
                || operation
                    .application_errors
                    .values()
                    .any(|code| *code == 11))
            && operation.application_errors.iter().all(|(name, code)| {
                let operation_allows_error = match code {
                    10 => self.operation != "WriteData",
                    11 => self.operation == "CompareKey",
                    12 => self.interface.starts_with("RoutineServices_"),
                    _ => true,
                };
                operation_allows_error
                    && allowed
                        .iter()
                        .any(|(key, value)| key == name && value == code)
            })
            && self.arguments.len() == operation.arguments.len()
            && self
                .arguments
                .iter()
                .zip(&operation.arguments)
                .all(|(expected, arg)| expected.matches(arg, plan))
    }

    fn bind(
        &mut self,
        graph: &Graph,
        plan: &CompositionContract,
        used: &mut BTreeSet<String>,
    ) -> Result<(), Vec<PlanDiagnostic>> {
        let fail = || invalid(graph, self.origin, "DIAGNOSTIC_SERVICE_BINDING");
        let mut matched = Vec::new();
        for component in &plan.components {
            if graph.elements[graph.index(&component.component)?].tag != "SERVICE-SW-COMPONENT-TYPE"
            {
                continue;
            }
            for operation in component.operations.iter().filter(|op| op.read) {
                if super::super::short_name(&operation.port) != self.interface
                    || super::super::short_name(&operation.interface) != self.interface
                    || super::super::short_name(&operation.operation) != self.operation
                {
                    continue;
                }
                let interface = graph.index(&operation.interface)?;
                if !matches!(graph.text(interface, "IS-SERVICE"), Some("true" | "1"))
                    || graph.text(interface, "SERVICE-KIND")
                        != Some("DIAGNOSTIC-COMMUNICATION-MANAGER")
                    || !self.check_operation(operation, plan)
                {
                    return Err(fail());
                }
                let connected = plan.connections.iter().any(|connection| {
                    connection.service
                        && connection.requester.instance == component.instance
                        && connection.requester.port == operation.port
                        && connection.requester.member == operation.operation
                });
                let runnable = component.runnables.iter().find(|runnable| {
                    runnable.event.is_none()
                        && operation.callers.as_slice() == [runnable.path.as_str()]
                });
                if let Some(runnable) = runnable.filter(|_| connected) {
                    matched.push(runnable);
                }
            }
        }
        let [selected] = matched.as_slice() else {
            return Err(fail());
        };
        if !used.insert(selected.path.clone()) {
            return Err(fail());
        }
        self.symbol.clone_from(&selected.symbol);
        Ok(())
    }
}

impl UdsContract {
    pub(in crate::integration) fn bind(
        &mut self,
        graph: &Graph,
        plan: &CompositionContract,
        dem: Option<&crate::integration::inspect::dem::DemContract>,
    ) -> Result<BTreeSet<String>, Vec<PlanDiagnostic>> {
        if self
            .dem_client
            .is_some_and(|client| dem.is_none_or(|config| config.client_id != client))
        {
            let protocol = super::one(graph, graph.index(&plan.composition)?, "DcmDslProtocolRow")?;
            return Err(invalid(graph, protocol, "DEM_SERVICE_BINDING"));
        }
        let mut used = BTreeSet::new();
        for binding in self
            .writes
            .iter_mut()
            .map(|write| &mut write.write)
            .chain(
                self.security
                    .iter_mut()
                    .flat_map(|security| [&mut security.seed, &mut security.compare]),
            )
            .chain(self.routines.iter_mut().flat_map(|routine| {
                routine
                    .actions
                    .iter_mut()
                    .flatten()
                    .map(|action| &mut action.invoke)
            }))
        {
            binding.bind(graph, plan, &mut used)?;
        }
        Ok(used)
    }
}
