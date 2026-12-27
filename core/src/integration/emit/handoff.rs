use super::ValidatedIntegrationPlan;
use crate::execution::{CompletionPolicy, ProcessOwner, ProcessResult, ProcessSpec, ProcessStatus};
use crate::generator;
use crate::integration::{FORMAT_VERSION, INTEGRATION_FORMAT};
use crate::target::{
    BuildTarget, ExecutionSettings, is_executable_file, is_msvc_cl_compiler,
    strip_windows_verbatim_prefix,
};
use crate::{BuildReport, RunReport, VerificationOutcome};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

pub(crate) const MULTI_CONFIG_BUILD_CONFIG: &str = "Debug";
const MULTI_CONFIG_SUBDIRS: [&str; 4] = ["Debug", "Release", "RelWithDebInfo", "MinSizeRel"];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum HostVerificationPrerequisiteCode {
    SingleApplicationComponent,
    SinglePeriodicRunnable,
    SingleFourByteRxSignal,
    SingleFourByteTxSignal,
    SingleFourByteApplicationDid,
    NoAdditionalUdsServices,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct HostVerificationPrerequisite {
    pub code: HostVerificationPrerequisiteCode,
    pub satisfied: bool,
    pub message: crate::message::LocalizedText,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct HostVerificationApplicability {
    pub applicable: bool,
    pub summary: crate::message::LocalizedText,
    pub prerequisites: Vec<HostVerificationPrerequisite>,
}

fn is_reference_u32_signal(signal: &super::SignalChannel) -> bool {
    signal.dlc == 4
        && signal.pdu_length == 4
        && signal.frame_offset == 0
        && signal.start_bit == 0
        && signal.bit_length == 32
        && !signal.big_endian
        && signal.native_type == "uint32"
}

fn diagnose_reference_signal_mismatch(
    signal: &super::SignalChannel,
    is_rx: bool,
    single_component: Option<&super::composition::Component>,
) -> crate::message::LocalizedText {
    let Some(component) = single_component else {
        return if is_rx {
            crate::product_message!("backend.integration.handoff.prereq_rx_signal_needs_single_swc")
        } else {
            crate::product_message!("backend.integration.handoff.prereq_tx_signal_needs_single_swc")
        };
    };
    let port_bound = component
        .data_ports
        .iter()
        .any(|port| port.read == is_rx && port.path == signal.port);
    if !port_bound {
        return if is_rx {
            crate::product_message!("backend.integration.handoff.prereq_rx_signal_port_mismatch")
        } else {
            crate::product_message!("backend.integration.handoff.prereq_tx_signal_port_mismatch")
        };
    }
    if signal.big_endian {
        return if is_rx {
            crate::product_message!("backend.integration.handoff.prereq_rx_signal_endian_mismatch")
        } else {
            crate::product_message!("backend.integration.handoff.prereq_tx_signal_endian_mismatch")
        };
    }
    if signal.bit_length != 32 || signal.native_type != "uint32" {
        return if is_rx {
            crate::product_message!(
                "backend.integration.handoff.prereq_rx_signal_type_mismatch",
                "bits" => signal.bit_length,
                "type" => signal.native_type.as_str()
            )
        } else {
            crate::product_message!(
                "backend.integration.handoff.prereq_tx_signal_type_mismatch",
                "bits" => signal.bit_length,
                "type" => signal.native_type.as_str()
            )
        };
    }
    if is_rx {
        crate::product_message!(
            "backend.integration.handoff.prereq_rx_signal_layout_mismatch",
            "dlc" => signal.dlc,
            "startBit" => signal.start_bit
        )
    } else {
        crate::product_message!(
            "backend.integration.handoff.prereq_tx_signal_layout_mismatch",
            "dlc" => signal.dlc,
            "startBit" => signal.start_bit
        )
    }
}

/// Single source of truth for both `reference_shape` and `host_verification_applicability`,
/// eliminating any release-build drift between applicability reporting and verifier execution.
fn evaluate_reference_topology(
    plan: &ValidatedIntegrationPlan,
) -> (
    Option<ReferenceShape<'_>>,
    Vec<HostVerificationPrerequisite>,
) {
    let d = plan.description();
    let slots = plan.application_slot_descriptors().ok();
    let slot_count = slots.as_ref().map_or(0, Vec::len);
    let single_component = slots.as_deref().and_then(|entries| match entries {
        [slot] => d
            .composition
            .as_ref()?
            .components
            .iter()
            .find(|component| component.component == slot.component_path),
        _ => None,
    });

    let swc_prereq = if let Some(component) = single_component {
        HostVerificationPrerequisite {
            code: HostVerificationPrerequisiteCode::SingleApplicationComponent,
            satisfied: true,
            message: crate::product_message!(
                "backend.integration.handoff.prereq_single_swc_ok",
                "component" => component.component
            ),
        }
    } else {
        HostVerificationPrerequisite {
            code: HostVerificationPrerequisiteCode::SingleApplicationComponent,
            satisfied: false,
            message: crate::product_message!(
                "backend.integration.handoff.prereq_single_swc_missing",
                "count" => slot_count
            ),
        }
    };

    let (periodic_match, periodic_prereq) = if let Some(component) = single_component {
        let periodic: Vec<(u32, &str)> = component
            .runnables
            .iter()
            .filter_map(|runnable| Some((runnable.period_ms?, runnable.symbol.as_str())))
            .collect();
        if let [(period_ms, periodic_symbol)] = periodic.as_slice() {
            (
                Some((*period_ms, *periodic_symbol)),
                HostVerificationPrerequisite {
                    code: HostVerificationPrerequisiteCode::SinglePeriodicRunnable,
                    satisfied: true,
                    message: crate::product_message!(
                        "backend.integration.handoff.prereq_single_periodic_ok",
                        "period" => *period_ms
                    ),
                },
            )
        } else {
            (
                None,
                HostVerificationPrerequisite {
                    code: HostVerificationPrerequisiteCode::SinglePeriodicRunnable,
                    satisfied: false,
                    message: crate::product_message!(
                        "backend.integration.handoff.prereq_single_periodic_missing",
                        "count" => periodic.len()
                    ),
                },
            )
        }
    } else {
        (
            None,
            HostVerificationPrerequisite {
                code: HostVerificationPrerequisiteCode::SinglePeriodicRunnable,
                satisfied: false,
                message: crate::product_message!(
                    "backend.integration.handoff.prereq_periodic_needs_single_swc"
                ),
            },
        )
    };

    let (receive, transmit): (Vec<_>, Vec<_>) = d.signals.iter().partition(|signal| signal.receive);
    let (rx_match, rx_prereq) = match receive.as_slice() {
        [rx] => {
            let read_port = single_component.and_then(|component| {
                component
                    .data_ports
                    .iter()
                    .find(|port| port.read && port.path == rx.port)
            });
            if is_reference_u32_signal(rx)
                && let Some(port) = read_port
            {
                (
                    Some((*rx, port)),
                    HostVerificationPrerequisite {
                        code: HostVerificationPrerequisiteCode::SingleFourByteRxSignal,
                        satisfied: true,
                        message: crate::product_message!(
                            "backend.integration.handoff.prereq_rx_signal_ok",
                            "port" => rx.port.as_str()
                        ),
                    },
                )
            } else {
                (
                    None,
                    HostVerificationPrerequisite {
                        code: HostVerificationPrerequisiteCode::SingleFourByteRxSignal,
                        satisfied: false,
                        message: diagnose_reference_signal_mismatch(rx, true, single_component),
                    },
                )
            }
        }
        _ => (
            None,
            HostVerificationPrerequisite {
                code: HostVerificationPrerequisiteCode::SingleFourByteRxSignal,
                satisfied: false,
                message: crate::product_message!(
                    "backend.integration.handoff.prereq_rx_signal_missing",
                    "count" => receive.len()
                ),
            },
        ),
    };

    let (tx_match, tx_prereq) = match transmit.as_slice() {
        [tx] => {
            let write_port = single_component.and_then(|component| {
                component
                    .data_ports
                    .iter()
                    .find(|port| !port.read && port.path == tx.port)
            });
            if is_reference_u32_signal(tx)
                && let Some(port) = write_port
            {
                (
                    Some((*tx, port)),
                    HostVerificationPrerequisite {
                        code: HostVerificationPrerequisiteCode::SingleFourByteTxSignal,
                        satisfied: true,
                        message: crate::product_message!(
                            "backend.integration.handoff.prereq_tx_signal_ok",
                            "port" => tx.port.as_str()
                        ),
                    },
                )
            } else {
                (
                    None,
                    HostVerificationPrerequisite {
                        code: HostVerificationPrerequisiteCode::SingleFourByteTxSignal,
                        satisfied: false,
                        message: diagnose_reference_signal_mismatch(tx, false, single_component),
                    },
                )
            }
        }
        _ => (
            None,
            HostVerificationPrerequisite {
                code: HostVerificationPrerequisiteCode::SingleFourByteTxSignal,
                satisfied: false,
                message: crate::product_message!(
                    "backend.integration.handoff.prereq_tx_signal_missing",
                    "count" => transmit.len()
                ),
            },
        ),
    };

    let read_dids = d
        .diagnostic_transport
        .as_ref()
        .map(|tp| tp.uds.reads.as_slice())
        .unwrap_or(&[]);
    let (did_match, did_prereq) = match (&d.diagnostic, read_dids) {
        (Some(diagnostic), [read]) if read.length == 4 => (
            Some(diagnostic),
            HostVerificationPrerequisite {
                code: HostVerificationPrerequisiteCode::SingleFourByteApplicationDid,
                satisfied: true,
                message: crate::product_message!(
                    "backend.integration.handoff.prereq_did_ok",
                    "did" => format!("{:04X}", diagnostic.did)
                ),
            },
        ),
        (_, [read]) if read.length != 4 => (
            None,
            HostVerificationPrerequisite {
                code: HostVerificationPrerequisiteCode::SingleFourByteApplicationDid,
                satisfied: false,
                message: crate::product_message!(
                    "backend.integration.handoff.prereq_did_length_mismatch",
                    "bytes" => read.length
                ),
            },
        ),
        (None, [_]) => (
            None,
            HostVerificationPrerequisite {
                code: HostVerificationPrerequisiteCode::SingleFourByteApplicationDid,
                satisfied: false,
                message: crate::product_message!(
                    "backend.integration.handoff.prereq_did_contract_missing"
                ),
            },
        ),
        _ => (
            None,
            HostVerificationPrerequisite {
                code: HostVerificationPrerequisiteCode::SingleFourByteApplicationDid,
                satisfied: false,
                message: crate::product_message!(
                    "backend.integration.handoff.prereq_did_missing",
                    "count" => read_dids.len()
                ),
            },
        ),
    };

    let extra_uds_services = d
        .diagnostic_transport
        .as_ref()
        .map_or(0, |tp| tp.uds.services.len());
    let has_transport = d.diagnostic_transport.is_some();
    let uds_ok = has_transport && extra_uds_services == 0;
    let uds_prereq = if uds_ok {
        HostVerificationPrerequisite {
            code: HostVerificationPrerequisiteCode::NoAdditionalUdsServices,
            satisfied: true,
            message: crate::product_message!("backend.integration.handoff.prereq_no_extra_uds_ok"),
        }
    } else if !has_transport {
        HostVerificationPrerequisite {
            code: HostVerificationPrerequisiteCode::NoAdditionalUdsServices,
            satisfied: false,
            message: crate::product_message!(
                "backend.integration.handoff.prereq_diag_transport_missing"
            ),
        }
    } else {
        HostVerificationPrerequisite {
            code: HostVerificationPrerequisiteCode::NoAdditionalUdsServices,
            satisfied: false,
            message: crate::product_message!(
                "backend.integration.handoff.prereq_no_extra_uds_missing",
                "count" => extra_uds_services
            ),
        }
    };

    let shape = match (periodic_match, rx_match, tx_match, did_match, uds_ok) {
        (
            Some((period_ms, periodic_symbol)),
            Some((rx, read)),
            Some((tx, write)),
            Some(diagnostic),
            true,
        ) => Some(ReferenceShape {
            period_ms,
            periodic_symbol,
            rx,
            tx,
            diagnostic,
            read,
            write,
        }),
        _ => None,
    };

    let prerequisites = vec![
        swc_prereq,
        periodic_prereq,
        rx_prereq,
        tx_prereq,
        did_prereq,
        uds_prereq,
    ];
    (shape, prerequisites)
}

/// Evaluates upfront whether the validated plan matches the reference echo
/// topology checked by the independent built-in host verifier.
pub fn host_verification_applicability(
    plan: &ValidatedIntegrationPlan,
) -> HostVerificationApplicability {
    let (shape, prerequisites) = evaluate_reference_topology(plan);
    let applicable = shape.is_some();
    let summary = if applicable {
        crate::product_message!("backend.integration.handoff.applicability_supported")
    } else {
        crate::product_message!("backend.integration.handoff.applicability_not_applicable")
    };
    HostVerificationApplicability {
        applicable,
        summary,
        prerequisites,
    }
}

/// The single reference echo application shape checked by the independent
/// verifier: one application component with one periodic runnable, exactly one
/// 32-bit COM Rx/Tx pair on its ports, and an application DID.
pub(in crate::integration) struct ReferenceShape<'a> {
    pub period_ms: u32,
    pub periodic_symbol: &'a str,
    pub rx: &'a super::SignalChannel,
    pub tx: &'a super::SignalChannel,
    pub diagnostic: &'a super::DiagnosticContract,
    pub read: &'a super::component::DataPort,
    pub write: &'a super::component::DataPort,
}

pub(in crate::integration) fn reference_shape(
    plan: &ValidatedIntegrationPlan,
) -> Option<ReferenceShape<'_>> {
    evaluate_reference_topology(plan).0
}

/// Endpoints for the independent reference-behaviour verifier, emitted only
/// for the reference shape.
pub(in crate::integration) fn verification_files(
    plan: &ValidatedIntegrationPlan,
) -> Result<BTreeMap<String, Vec<u8>>, crate::message::LocalizedText> {
    let shape = reference_shape(plan);
    let description = plan.description();
    let Some(communication) = &description.communication_runtime else {
        return Ok(BTreeMap::new());
    };
    if shape.is_none() && communication.channels.len() == 1 {
        return Ok(BTreeMap::new());
    }
    let transport = description.diagnostic_transport.as_ref();
    let channels = communication
        .channels
        .iter()
        .map(|channel| (channel.controller_id.to_string(), &channel.physical_channel))
        .collect::<BTreeMap<_, _>>();
    let fd_timing = communication
        .channels
        .iter()
        .filter_map(|channel| {
            Some((
                channel.controller_id.to_string(),
                json!({
                    "nominalBitrate": channel.nominal_bitrate,
                    "dataBitrate": channel.data_bitrate?,
                    "brs": channel.brs,
                }),
            ))
        })
        .collect::<BTreeMap<_, _>>();
    let channel_id = |physical: &str| {
        communication
            .channels
            .iter()
            .find(|entry| entry.physical_channel == physical)
            .map(|entry| entry.controller_id)
    };
    let signal_channel = |signal: &super::SignalChannel| {
        description
            .composition
            .as_ref()?
            .network_endpoints
            .iter()
            .find(|entry| entry.transport.can_if_pdu == signal.can_if_pdu)
            .and_then(|entry| channel_id(&entry.channel))
    };
    let endpoint = |direction,
                    channel,
                    handle,
                    id,
                    accepts_fd,
                    [logical, wire, offset]: [u8; 3]| {
        json!({
            "module": "CanIf", "direction": direction, "handle": handle, "channel": channel,
            "format": if id & super::can_id::EXTENDED != 0 { "EXTENDED" } else { "STANDARD" },
            "fdPolicy": if id & super::can_id::FD != 0 { "FD" }
                else if accepts_fd { "CLASSICAL_OR_FD" } else { "CLASSICAL" },
            "id": id & super::can_id::EXTENDED_MAX, "logicalLength": logical, "wireLength": wire,
            "frameOffset": offset,
        })
    };
    let missing_binding = || crate::product_message!("backend.integration.composition.contract_invalid", "code" => "CONTROLLER_MAPPING");
    let mut configured = BTreeMap::new();
    for signal in super::signals::pdus(&description.signals) {
        let channel = signal_channel(signal).ok_or_else(missing_binding)?;
        configured.insert(
            &signal.can_if_pdu,
            endpoint(
                if signal.receive { "RX" } else { "TX" },
                channel,
                signal.can_if_handle,
                signal.encoded_id(),
                signal.accepts_fd,
                [signal.pdu_length, signal.dlc, signal.frame_offset],
            ),
        );
    }
    for gateway in description
        .routes
        .iter()
        .filter_map(|route| route.gateway.as_ref())
    {
        for (direction, bus) in [("RX", &gateway.receive), ("TX", &gateway.transmit)] {
            let channel = channel_id(&bus.channel).ok_or_else(missing_binding)?;
            configured.insert(
                &bus.can_if_pdu,
                endpoint(
                    direction,
                    channel,
                    bus.handle,
                    bus.can_id,
                    bus.accepts_fd,
                    [bus.length, bus.length, 0],
                ),
            );
        }
    }
    for tp in transport.into_iter().flat_map(|tp| tp.connections()) {
        let channel = channel_id(&tp.physical_channel).ok_or_else(missing_binding)?;
        configured.insert(
            &tp.can_if_rx_pdu,
            endpoint(
                "RX",
                channel,
                tp.request_can_if_handle,
                tp.encoded_request_id(),
                false,
                [tp.rx_max_dl, tp.rx_max_dl, 0],
            ),
        );
        configured.insert(
            &tp.can_if_tx_pdu,
            endpoint(
                "TX",
                channel,
                tp.response_can_if_handle,
                tp.encoded_response_id(),
                false,
                [tp.tx_dl, tp.tx_dl, 0],
            ),
        );
    }
    let mut inputs = json!({
        "format": "autosar-ecu-test-inputs-v2",
        "canFd": !fd_timing.is_empty(),
        "fdTimingByChannel": fd_timing,
        "channels": channels,
        "configuredEndpoints": configured,
        "scope": "Actual configured endpoints for independent checks. The package supplies input metadata, not a verification result.",
    });
    if let (Some(shape), Some(tp)) = (shape, transport) {
        let tx = signal_channel(shape.tx)
            .ok_or_else(missing_binding)?
            .to_string();
        inputs["fdTiming"] = json!(fd_timing.get(&tx).or_else(|| fd_timing.values().next()));
        inputs["periodMs"] = json!(shape.period_ms);
        inputs["endpoints"] = json!({
            "receive": configured[&shape.rx.can_if_pdu],
            "transmit": configured[&shape.tx.can_if_pdu],
            "request": configured[&tp.can_if_rx_pdu],
            "response": configured[&tp.can_if_tx_pdu],
        });
        inputs["did"] = json!(shape.diagnostic.did);
        inputs["initialReceiveValue"] = json!(shape.read.initial_value);
        inputs["receiveTimeoutMs"] = json!(shape.diagnostic.n_cr_ms);
        inputs["diagnosticPaddingByte"] = json!(tp.padding);
    }
    Ok(BTreeMap::from([(
        super::outputs::VERIFICATION_INPUTS_PATH.into(),
        serde_json::to_vec_pretty(&inputs).map_err(|error| error.to_string())?,
    )]))
}

fn checked_project(
    expected: &[(String, Vec<u8>)],
    project: &Path,
) -> Result<BuildTarget, crate::message::LocalizedText> {
    if !project.join("CMakeLists.txt").is_file() || !project.join("target.json").is_file() {
        return Err(crate::product_message!(
            "backend.generation.build_inventory_missing",
            "error" => "CMakeLists.txt or target.json missing"
        ));
    }
    let integration = |bytes: &[u8]| -> Result<Value, crate::message::LocalizedText> {
        Ok(serde_json::from_slice(bytes).map_err(|error| error.to_string())?)
    };
    let data = integration(
        &fs::read(project.join(super::outputs::INTEGRATION_PATH))
            .map_err(|error| error.to_string())?,
    )?;
    if data["format"] != INTEGRATION_FORMAT || data["plan"]["formatVersion"] != FORMAT_VERSION {
        return Err(crate::product_message!(
            "backend.integration.handoff.integration_format_unsupported"
        ));
    }
    let selected = expected
        .iter()
        .find(|(path, _)| path == super::outputs::INTEGRATION_PATH)
        .map(|(_, bytes)| integration(bytes))
        .transpose()?;
    if selected.is_none_or(|selected| data["plan"]["profile"] != selected["plan"]["profile"]) {
        return Err(crate::product_message!(
            "backend.integration.handoff.source_directory_integration_profile_mismatch"
        ));
    }
    let target: BuildTarget =
        serde_json::from_value(data["target"].clone()).map_err(|error| error.to_string())?;
    Ok(target)
}

fn private_logs(private: &Path, name: &str) -> Result<PathBuf, crate::message::LocalizedText> {
    let logs = private.join(name);
    fs::create_dir_all(&logs).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&logs, fs::Permissions::from_mode(0o700))
            .map_err(|error| error.to_string())?;
    }
    Ok(logs)
}

fn run_owned(
    argv: Vec<OsString>,
    cwd: &Path,
    logs: &Path,
    timeout: Duration,
    owner: &ProcessOwner,
) -> Result<String, crate::message::LocalizedText> {
    run_owned_with_options(
        argv,
        cwd,
        Vec::new(),
        logs,
        timeout,
        CompletionPolicy::RequireTreeExit,
        owner,
    )
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CmakeStep {
    Stage,
    Configure,
    Build,
}

#[derive(Debug)]
pub(crate) struct CmakeStepFailure {
    pub(crate) step: CmakeStep,
    pub(crate) summary: crate::message::LocalizedText,
    pub(crate) full_log: String,
    pub(crate) cancelled: bool,
}

#[derive(Debug)]
pub(crate) struct OwnedCaptureFailure {
    pub(crate) summary: crate::message::LocalizedText,
    pub(crate) full_log: String,
    pub(crate) cancelled: bool,
    pub(crate) command_failed: bool,
}

#[derive(Debug, PartialEq, Eq)]
struct CapturedProcessOutput {
    combined: String,
    read_errors: Vec<String>,
}

fn is_cancelled_execution_error(err: &crate::message::LocalizedText) -> bool {
    *err == crate::product_message!("backend.execution.owner_cancelled")
        || *err == crate::product_message!("backend.execution.cancelled_before_release")
}

fn capture_process_streams(stdout_path: &Path, stderr_path: &Path) -> CapturedProcessOutput {
    let mut sections = Vec::new();
    let mut read_errors = Vec::new();
    for (stream_name, path) in [("stdout", stdout_path), ("stderr", stderr_path)] {
        match fs::read(path) {
            Ok(bytes) => {
                if !bytes.is_empty() {
                    sections.push(String::from_utf8_lossy(&bytes).into_owned());
                }
            }
            Err(error) => {
                let note = format!(
                    "[failed to read {stream_name} log at {}: {error}]",
                    path.display()
                );
                read_errors.push(note.clone());
                sections.push(note);
            }
        }
    }
    CapturedProcessOutput {
        combined: sections.join("\n"),
        read_errors,
    }
}

pub(crate) fn finalize_captured_process_result(
    command: &str,
    cwd_display: &str,
    stdout_path: &Path,
    stderr_path: &Path,
    wait_result: Result<ProcessResult, crate::message::LocalizedText>,
) -> Result<String, OwnedCaptureFailure> {
    let result = match wait_result {
        Ok(result) => result,
        Err(err) => {
            let cancelled = is_cancelled_execution_error(&err);
            let captured = capture_process_streams(stdout_path, stderr_path);
            let full_log = if captured.combined.trim().is_empty() {
                err.to_string()
            } else {
                format!(
                    "{err}\n\n--- Captured process output before wait failure ---\n{}",
                    captured.combined
                )
            };
            return Err(OwnedCaptureFailure {
                summary: err,
                full_log,
                cancelled,
                command_failed: false,
            });
        }
    };
    let captured = capture_process_streams(&result.stdout, &result.stderr);
    if !result.success() {
        let cancelled = result.status == ProcessStatus::Cancelled;
        let err = crate::product_message!(
            "backend.execution.command_failed",
            "command" => command,
            "cwd" => cwd_display,
            "status" => format!("{:?}", result.status),
            "exitCode" => format!("{:?}", result.exit_code),
            "scope" => &result.scope,
            "pid" => result.pid,
            "stdout" => result.stdout.display(),
            "stderr" => result.stderr.display(),
            "output" => result.output_tail()
        );
        let combined_log = if captured.combined.trim().is_empty() {
            err.to_string()
        } else {
            format!(
                "{err}\n\n--- Full process output ---\n{}",
                captured.combined
            )
        };
        return Err(OwnedCaptureFailure {
            summary: err,
            full_log: combined_log,
            cancelled,
            command_failed: true,
        });
    }
    if !captured.read_errors.is_empty() {
        return Err(OwnedCaptureFailure {
            summary: crate::message::LocalizedText::from(captured.read_errors.join("; ")),
            full_log: captured.combined,
            cancelled: false,
            command_failed: false,
        });
    }
    Ok(captured.combined)
}

pub(crate) fn map_build_capture_failure(
    configure_log: &str,
    failure: OwnedCaptureFailure,
) -> CmakeStepFailure {
    let combined = if configure_log.trim().is_empty() {
        failure.full_log
    } else {
        format!("{configure_log}\n{}", failure.full_log)
    };
    CmakeStepFailure {
        step: if failure.command_failed {
            CmakeStep::Build
        } else {
            CmakeStep::Stage
        },
        summary: failure.summary,
        full_log: combined,
        cancelled: failure.cancelled,
    }
}

fn run_owned_capture_full(
    argv: Vec<OsString>,
    cwd: &Path,
    env: Vec<(OsString, OsString)>,
    logs: &Path,
    timeout: Duration,
    completion: CompletionPolicy,
    owner: &ProcessOwner,
) -> Result<String, OwnedCaptureFailure> {
    let command = format!("{argv:?}");
    let cwd_display = cwd.display().to_string();
    let mut spec =
        ProcessSpec::for_duration(argv, cwd.to_path_buf(), env, timeout, logs.to_path_buf())
            .map_err(|err| OwnedCaptureFailure {
                cancelled: is_cancelled_execution_error(&err),
                full_log: err.to_string(),
                summary: err,
                command_failed: false,
            })?;
    spec.completion = completion;
    let mut process = owner.spawn(spec, None).map_err(|err| OwnedCaptureFailure {
        cancelled: is_cancelled_execution_error(&err),
        full_log: err.to_string(),
        summary: err,
        command_failed: false,
    })?;
    let stdout_path = process.stdout_path().to_path_buf();
    let stderr_path = process.stderr_path().to_path_buf();
    let wait_result = process.wait();
    finalize_captured_process_result(
        &command,
        &cwd_display,
        &stdout_path,
        &stderr_path,
        wait_result,
    )
}

fn run_owned_with_options(
    argv: Vec<OsString>,
    cwd: &Path,
    env: Vec<(OsString, OsString)>,
    logs: &Path,
    timeout: Duration,
    completion: CompletionPolicy,
    owner: &ProcessOwner,
) -> Result<String, crate::message::LocalizedText> {
    let mut spec =
        ProcessSpec::for_duration(argv, cwd.to_path_buf(), env, timeout, logs.to_path_buf())?;
    spec.completion = completion;
    let result = owner.run(spec)?;
    Ok(format!(
        "{}{}",
        fs::read_to_string(result.stdout).map_err(|error| error.to_string())?,
        fs::read_to_string(result.stderr).map_err(|error| error.to_string())?
    ))
}

/// Inspect the text of a `CMakeCache.txt` file to determine whether CMake
/// configured a multi-config generator (Visual Studio, Xcode, Ninja Multi-Config).
pub(crate) fn is_multi_config_cmake_cache(cache: &str) -> bool {
    let mut generator: Option<&str> = None;
    for line in cache.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("CMAKE_CONFIGURATION_TYPES:")
            && let Some((_, value)) = rest.split_once('=')
            && !value.trim().is_empty()
        {
            return true;
        }
        if let Some(rest) = trimmed.strip_prefix("CMAKE_GENERATOR:")
            && let Some((_, value)) = rest.split_once('=')
        {
            generator = Some(value.trim());
        }
    }
    generator.is_some_and(|name| {
        name.starts_with("Visual Studio ")
            || name.eq_ignore_ascii_case("Xcode")
            || name.eq_ignore_ascii_case("Ninja Multi-Config")
    })
}

/// Inspect `CMakeCache.txt` inside `build_dir` to determine whether CMake
/// configured a multi-config generator.
pub(crate) fn is_multi_config_build_dir(build_dir: &Path) -> bool {
    let Ok(cache) = fs::read_to_string(build_dir.join("CMakeCache.txt")) else {
        return false;
    };
    is_multi_config_cmake_cache(&cache)
}

/// Find `mingw32-make` sitting alongside a Windows MinGW compiler when Ninja is absent.
pub(crate) fn find_sibling_mingw_make(compiler_path: &Path) -> Option<PathBuf> {
    let parent = compiler_path.parent()?;
    for name in ["mingw32-make.exe", "mingw32-make"] {
        let candidate = parent.join(name);
        if is_executable_file(&candidate) {
            return Some(strip_windows_verbatim_prefix(&candidate));
        }
    }
    None
}

/// Environment overrides for CMake invocations.
///
/// For MSVC `cl.exe` (Visual Studio generator), disable MSBuild node reuse so
/// worker daemons exit cleanly and clear ambient `CMAKE_GENERATOR`/`CC`/launcher
/// variables that would otherwise hijack CMake's default Visual Studio generator.
pub(crate) fn cmake_process_env(compiler: &Path) -> Vec<(OsString, OsString)> {
    if is_msvc_cl_compiler(compiler) {
        vec![
            (
                OsString::from("MSBUILDDISABLENODEREUSE"),
                OsString::from("1"),
            ),
            (OsString::from("CMAKE_GENERATOR"), OsString::new()),
            (OsString::from("CC"), OsString::new()),
            (OsString::from("CMAKE_C_COMPILER_LAUNCHER"), OsString::new()),
        ]
    } else {
        Vec::new()
    }
}

pub(crate) fn cmake_configure_argv(
    cmake: &Path,
    project: &Path,
    build_dir: &Path,
    ninja: Option<&Path>,
    compiler: &Path,
) -> Vec<OsString> {
    let cmake = strip_windows_verbatim_prefix(cmake);
    let project = strip_windows_verbatim_prefix(project);
    let build_dir = strip_windows_verbatim_prefix(build_dir);
    let compiler = strip_windows_verbatim_prefix(compiler);
    let mut configure: Vec<OsString> = vec![
        cmake.into_os_string(),
        "-S".into(),
        project.into_os_string(),
        "-B".into(),
        build_dir.into_os_string(),
    ];
    if !is_msvc_cl_compiler(&compiler) {
        if let Some(ninja_path) = ninja {
            let ninja_path = strip_windows_verbatim_prefix(ninja_path);
            configure.push("-G".into());
            configure.push("Ninja".into());
            let mut make_arg = OsString::from("-DCMAKE_MAKE_PROGRAM=");
            make_arg.push(ninja_path.as_os_str());
            configure.push(make_arg);
        }
        let mut cc_arg = OsString::from("-DCMAKE_C_COMPILER=");
        cc_arg.push(compiler.as_os_str());
        configure.push(cc_arg);
    }
    configure.push("-DCMAKE_EXPORT_COMPILE_COMMANDS=ON".into());
    configure
}

pub(crate) fn cmake_configure_argv_with_mingw_fallback(
    cmake: &Path,
    project: &Path,
    build_dir: &Path,
    ninja: Option<&Path>,
    compiler: &Path,
    is_windows: bool,
    mingw_make: Option<&Path>,
) -> Vec<OsString> {
    let mut configure = cmake_configure_argv(cmake, project, build_dir, ninja, compiler);
    if is_windows
        && ninja.is_none()
        && !is_msvc_cl_compiler(compiler)
        && let Some(make_path) = mingw_make
    {
        let make_path = strip_windows_verbatim_prefix(make_path);
        configure.push("-G".into());
        configure.push("MinGW Makefiles".into());
        let mut make_arg = OsString::from("-DCMAKE_MAKE_PROGRAM=");
        make_arg.push(make_path.as_os_str());
        configure.push(make_arg);
    }
    configure
}

pub(crate) fn cmake_build_argv(
    cmake: &Path,
    build_dir: &Path,
    targets: &[&str],
    config: Option<&str>,
) -> Vec<OsString> {
    let cmake = strip_windows_verbatim_prefix(cmake);
    let build_dir = strip_windows_verbatim_prefix(build_dir);
    let mut build: Vec<OsString> = vec![
        cmake.into_os_string(),
        "--build".into(),
        build_dir.into_os_string(),
    ];
    if let Some(config) = config {
        build.push("--config".into());
        build.push(config.into());
    }
    build.push("--parallel".into());
    if !targets.is_empty() {
        build.push("--target".into());
        for target in targets {
            build.push((*target).into());
        }
    }
    build
}

pub(crate) fn ctest_argv(ctest: &Path, build_dir: &Path, config: Option<&str>) -> Vec<OsString> {
    let ctest = strip_windows_verbatim_prefix(ctest);
    let build_dir = strip_windows_verbatim_prefix(build_dir);
    let mut args = vec![
        ctest.into_os_string(),
        "--test-dir".into(),
        build_dir.into_os_string(),
    ];
    if let Some(config) = config {
        args.push("-C".into());
        args.push(config.into());
    }
    args.push("--output-on-failure".into());
    args
}

fn is_single_normal_filename(name: &str) -> bool {
    if name.is_empty() || name.contains('/') || name.contains('\\') {
        return false;
    }
    let mut components = Path::new(name).components();
    matches!(components.next(), Some(Component::Normal(_))) && components.next().is_none()
}

/// Locate a built native executable inside `build_dir`, supporting both
/// single-config (`<build>/<binary>`) and multi-config (`<build>/<config>/<binary>`)
/// CMake generators.
pub fn resolve_built_binary_path(
    build_dir: &Path,
    binary_name: &str,
    preferred_config: Option<&str>,
) -> Option<PathBuf> {
    if !is_single_normal_filename(binary_name) {
        return None;
    }
    let build_dir = strip_windows_verbatim_prefix(build_dir);
    let mut candidates = Vec::with_capacity(MULTI_CONFIG_SUBDIRS.len() + 2);
    if let Some(config) = preferred_config.filter(|cfg| is_single_normal_filename(cfg)) {
        candidates.push(build_dir.join(config).join(binary_name));
        for subdir in MULTI_CONFIG_SUBDIRS {
            if !subdir.eq_ignore_ascii_case(config) {
                candidates.push(build_dir.join(subdir).join(binary_name));
            }
        }
        candidates.push(build_dir.join(binary_name));
    } else {
        candidates.push(build_dir.join(binary_name));
        for subdir in MULTI_CONFIG_SUBDIRS {
            candidates.push(build_dir.join(subdir).join(binary_name));
        }
    }
    candidates.into_iter().find(|path| path.is_file())
}

fn validate_safe_relative_path(relative: &Path) -> Option<PathBuf> {
    let mut components = relative.components();
    let first = components.next()?;
    if !matches!(first, Component::Normal(_)) {
        return None;
    }
    if components.all(|part| matches!(part, Component::Normal(_))) {
        Some(relative.to_path_buf())
    } else {
        None
    }
}

/// Extract the safe relative path of a built executable under `build_dir`,
/// preserving multi-config subdirectories (such as `Debug/ecu_host_batch.exe`)
/// while rejecting traversal or out-of-tree paths.
pub fn relative_built_binary_path(
    build_dir: &Path,
    binary_path: &Path,
) -> Result<PathBuf, crate::message::LocalizedText> {
    let missing = || crate::product_message!("backend.delivery.binary_name_missing");
    let build_dir = strip_windows_verbatim_prefix(build_dir);
    let binary_path = strip_windows_verbatim_prefix(binary_path);

    if binary_path
        .components()
        .any(|part| matches!(part, Component::ParentDir))
    {
        return Err(missing());
    }

    if let Ok(rel) = binary_path.strip_prefix(&build_dir)
        && let Some(valid) = validate_safe_relative_path(rel)
    {
        return Ok(valid);
    }

    if let (Ok(canon_dir), Ok(canon_bin)) =
        (fs::canonicalize(&build_dir), fs::canonicalize(&binary_path))
    {
        let canon_dir = strip_windows_verbatim_prefix(&canon_dir);
        let canon_bin = strip_windows_verbatim_prefix(&canon_bin);
        if let Ok(rel) = canon_bin.strip_prefix(&canon_dir)
            && let Some(valid) = validate_safe_relative_path(rel)
        {
            return Ok(valid);
        }
    }

    Err(missing())
}

pub(crate) fn run_cmake_build(
    project: &Path,
    build_dir: &Path,
    targets: &[&str],
    settings: &ExecutionSettings,
    private: &Path,
    owner: &ProcessOwner,
) -> Result<String, crate::message::LocalizedText> {
    run_cmake_build_with_extra_args(project, build_dir, targets, &[], settings, private, owner)
}

pub(crate) struct CmakeBuildRequest<'a> {
    pub(crate) project: &'a Path,
    pub(crate) build_dir: &'a Path,
    pub(crate) targets: &'a [&'a str],
    pub(crate) extra_configure_args: &'a [OsString],
    pub(crate) settings: &'a ExecutionSettings,
    pub(crate) private: &'a Path,
    pub(crate) owner: &'a ProcessOwner,
}

pub(crate) struct CmakeRunOptions {
    pub(crate) cmake_override: Option<Result<PathBuf, crate::message::LocalizedText>>,
    pub(crate) configure_timeout: Duration,
    pub(crate) build_timeout: Duration,
}

impl Default for CmakeRunOptions {
    fn default() -> Self {
        Self {
            cmake_override: None,
            configure_timeout: Duration::from_secs(120),
            build_timeout: Duration::from_secs(300),
        }
    }
}

pub(crate) fn run_cmake_build_staged(
    request: &CmakeBuildRequest<'_>,
    options: CmakeRunOptions,
) -> Result<String, CmakeStepFailure> {
    let project = strip_windows_verbatim_prefix(request.project);
    let build_dir = strip_windows_verbatim_prefix(request.build_dir);
    let cmake_resolved = match options.cmake_override {
        Some(res) => res,
        None => crate::target::resolve_build_tool("CMAKE", "cmake", request.settings),
    }
    .map_err(|summary| CmakeStepFailure {
        step: CmakeStep::Configure,
        full_log: summary.to_string(),
        summary,
        cancelled: false,
    })?;
    let cmake = strip_windows_verbatim_prefix(&cmake_resolved);
    let ninja = crate::target::find_build_tool("NINJA", "ninja", request.settings)
        .map(|path| strip_windows_verbatim_prefix(&path));
    let mingw_make =
        if cfg!(windows) && ninja.is_none() && !is_msvc_cl_compiler(&request.settings.compiler) {
            find_sibling_mingw_make(&request.settings.compiler)
        } else {
            None
        };
    let logs = strip_windows_verbatim_prefix(
        &private_logs(request.private, "cmake-logs").map_err(|summary| CmakeStepFailure {
            step: CmakeStep::Stage,
            full_log: summary.to_string(),
            summary,
            cancelled: false,
        })?,
    );
    let env = cmake_process_env(&request.settings.compiler);
    let mut configure = cmake_configure_argv_with_mingw_fallback(
        &cmake,
        &project,
        &build_dir,
        ninja.as_deref(),
        &request.settings.compiler,
        cfg!(windows),
        mingw_make.as_deref(),
    );
    configure.extend(request.extra_configure_args.iter().cloned());
    let mut log = run_owned_capture_full(
        configure,
        &project,
        env.clone(),
        &logs,
        options.configure_timeout,
        CompletionPolicy::CloseTreeOnExit,
        request.owner,
    )
    .map_err(|failure| CmakeStepFailure {
        step: CmakeStep::Configure,
        summary: failure.summary,
        full_log: failure.full_log,
        cancelled: failure.cancelled,
    })?;

    let build_config = is_multi_config_build_dir(&build_dir).then_some(MULTI_CONFIG_BUILD_CONFIG);
    let build = cmake_build_argv(&cmake, &build_dir, request.targets, build_config);
    let build_log = run_owned_capture_full(
        build,
        &project,
        env,
        &logs,
        options.build_timeout,
        CompletionPolicy::CloseTreeOnExit,
        request.owner,
    )
    .map_err(|failure| map_build_capture_failure(&log, failure))?;
    log.push_str(&build_log);
    Ok(log)
}

pub(crate) fn run_cmake_build_with_extra_args(
    project: &Path,
    build_dir: &Path,
    targets: &[&str],
    extra_configure_args: &[OsString],
    settings: &ExecutionSettings,
    private: &Path,
    owner: &ProcessOwner,
) -> Result<String, crate::message::LocalizedText> {
    run_cmake_build_staged(
        &CmakeBuildRequest {
            project,
            build_dir,
            targets,
            extra_configure_args,
            settings,
            private,
            owner,
        },
        CmakeRunOptions::default(),
    )
    .map_err(|failure| failure.summary)
}

pub(crate) fn run_ctest(
    build_dir: &Path,
    settings: &ExecutionSettings,
    private: &Path,
    owner: &ProcessOwner,
) -> Result<String, crate::message::LocalizedText> {
    let build_dir = strip_windows_verbatim_prefix(build_dir);
    let ctest = strip_windows_verbatim_prefix(&crate::target::resolve_build_tool(
        "CTEST", "ctest", settings,
    )?);
    let logs = strip_windows_verbatim_prefix(&private_logs(private, "ctest-logs")?);
    let config = is_multi_config_build_dir(&build_dir).then_some(MULTI_CONFIG_BUILD_CONFIG);
    run_owned(
        ctest_argv(&ctest, &build_dir, config),
        &build_dir,
        &logs,
        Duration::from_secs(120),
        owner,
    )
}

pub fn build_ecu_project(
    expected: &[(String, Vec<u8>)],
    project: &Path,
    output: &Path,
    settings: &ExecutionSettings,
    owner: &ProcessOwner,
) -> Result<BuildReport, crate::message::LocalizedText> {
    let project = strip_windows_verbatim_prefix(project);
    let output = strip_windows_verbatim_prefix(output);
    let target = checked_project(expected, &project)?;
    let capture = strip_windows_verbatim_prefix(&generator::output::reserve_directory(
        &std::env::temp_dir(),
        "ecu-build",
        OsStr::new("private"),
    )?);
    let log = run_cmake_build(
        &project,
        &output,
        &["ecu_host_batch"],
        settings,
        &capture,
        owner,
    )
    .map_err(|error| {
        crate::message::LocalizedText::messages([
            error,
            crate::product_message!(
                "backend.integration.handoff.source_build_diagnostics_retained",
                "path" => capture.display()
            ),
        ])
    })?;
    let preferred_config = is_multi_config_build_dir(&output).then_some(MULTI_CONFIG_BUILD_CONFIG);
    let Some(binary) =
        resolve_built_binary_path(&output, target.spec().binary_name, preferred_config)
    else {
        return Err(crate::product_message!(
            "backend.integration.handoff.declared_native_binary_missing"
        ));
    };
    generator::write_build_marker(&output, &project)?;
    fs::remove_dir_all(capture).map_err(|error| error.to_string())?;
    Ok(BuildReport {
        binary_path: binary.display().to_string(),
        log,
    })
}

fn run_host_batch_script(
    binary: &Path,
    script: &str,
    logs: &Path,
    owner: &ProcessOwner,
) -> Result<String, crate::message::LocalizedText> {
    let binary = strip_windows_verbatim_prefix(binary);
    let logs = strip_windows_verbatim_prefix(logs);
    let mut spec = ProcessSpec::for_duration(
        vec![binary.into_os_string()],
        logs.clone(),
        Vec::new(),
        Duration::from_secs(60),
        logs,
    )?;
    spec.stdin_stream = true;
    let mut child = owner.spawn(spec, None)?;
    child.write_stdin(script.as_bytes())?;
    child.close_stdin();
    let result = child.wait()?;
    let stdout = fs::read_to_string(&result.stdout).map_err(|error| error.to_string())?;
    let stderr = fs::read_to_string(&result.stderr).map_err(|error| error.to_string())?;
    if !result.success() {
        return Err(format!("ecu_host_batch failed: {stdout}{stderr}").into());
    }
    Ok(stdout)
}

fn verify_reference_host_batch(
    binary: &Path,
    inputs: &Value,
    logs: &Path,
    owner: &ProcessOwner,
) -> Result<String, crate::message::LocalizedText> {
    let period = inputs["periodMs"]
        .as_u64()
        .ok_or_else(|| crate::LocalizedText::from("missing periodMs"))?;
    let did = inputs["did"]
        .as_u64()
        .ok_or_else(|| crate::LocalizedText::from("missing did"))?;
    let n_cr = inputs["receiveTimeoutMs"]
        .as_u64()
        .ok_or_else(|| crate::LocalizedText::from("missing receiveTimeoutMs"))?;
    let padding = inputs["diagnosticPaddingByte"].as_u64().unwrap_or(0) as u8;
    let endpoints = &inputs["endpoints"];
    let rx_ep = &endpoints["receive"];
    let tx_ep = &endpoints["transmit"];
    let req_ep = &endpoints["request"];
    let rsp_ep = &endpoints["response"];
    let fd_flag = |ep: &Value| -> u8 {
        if ep["fdPolicy"].as_str() == Some("FD") {
            1
        } else {
            0
        }
    };
    let rx_line = |ep: &Value, data: &str| -> String {
        format!(
            "RX {} {} {} {} {} {}",
            ep["channel"].as_u64().unwrap_or(0),
            ep["format"].as_str().unwrap_or("STANDARD"),
            fd_flag(ep),
            ep["id"].as_u64().unwrap_or(0),
            data.len() / 2,
            data
        )
    };
    let pad = |raw: &str| -> String {
        let len = raw.len() / 2;
        let wire = [8usize, 12, 16, 20, 24, 32, 48, 64]
            .into_iter()
            .find(|&size| size >= len)
            .unwrap_or(len);
        let mut out = raw.to_owned();
        for _ in len..wire {
            out.push_str(&format!("{padding:02x}"));
        }
        out
    };
    let did_hex = format!("{did:04x}");
    let req_single = pad(&format!("0322{did_hex}"));
    let expected_rsp = format!("0762{did_hex}12345678");
    let tx_id = tx_ep["id"].as_u64().unwrap_or(0);
    let rsp_id = rsp_ep["id"].as_u64().unwrap_or(0);

    // 1. Echo + ReadDataByIdentifier
    let echo_script = format!(
        "PROTOCOL HostBatchV2\nBEGIN {period}\n{}\nCOMMIT\nBEGIN {}\n{}\n{}\nCOMMIT\n",
        rx_line(rx_ep, "78563412"),
        period + 1,
        rx_line(rx_ep, "78563412"),
        rx_line(req_ep, &req_single),
    );
    let echo_out = run_host_batch_script(binary, &echo_script, logs, owner)?;
    if !matches!(
        echo_out.lines().next(),
        Some("READY HostBatchV2" | "READY HostBatchV3")
    ) || !echo_out
        .lines()
        .any(|line| line == "PROTOCOL_OK HostBatchV2")
        || !echo_out.contains(&format!("id={tx_id} length=4 data=78563412"))
        || !echo_out.contains(&format!("id={rsp_id} length=8 data={expected_rsp}"))
        || !echo_out.contains("lifecycle=Closed state=Ready reason=0 ")
    {
        return Err(format!("Reference echo verification failed:\n{echo_out}").into());
    }

    // 2. N_Cr timeout + recovery
    let deadline = 1 + n_cr;
    let recovery = (deadline / period + 1) * period;
    let ncr_script = format!(
        "PROTOCOL HostBatchV2\nBEGIN 1\n{}\nCOMMIT\nBEGIN {deadline}\nCOMMIT\nBEGIN {recovery}\n{}\nCOMMIT\nBEGIN {}\n{}\n{}\nCOMMIT\n",
        rx_line(req_ep, &format!("100922{did_hex}{did_hex}12")),
        rx_line(rx_ep, "78563412"),
        recovery + 1,
        rx_line(rx_ep, "78563412"),
        rx_line(req_ep, &req_single),
    );
    let ncr_out = run_host_batch_script(binary, &ncr_script, logs, owner)?;
    if !ncr_out.contains("COMMIT_ERROR ")
        || !ncr_out.contains(&format!("transport_status=10 transport_epoch={deadline}"))
        || !ncr_out.contains(&format!("id={rsp_id} length=8 data={expected_rsp}"))
    {
        return Err(format!("Reference N_Cr recovery verification failed:\n{ncr_out}").into());
    }

    // 3. Malformed admission
    let malformed_out =
        run_host_batch_script(binary, "PROTOCOL HostBatchV2\nBEGIN -1\n", logs, owner)?;
    if !malformed_out.contains("REJECT ") || !malformed_out.contains("epoch=0 sequence=0") {
        return Err(format!("Malformed admission verification failed:\n{malformed_out}").into());
    }

    Ok("protocol=echo PASS\nprotocol=ncr-recovery PASS\nprotocol=malformed PASS\nECU_HANDOFF_VERIFY PASS: CMake + CTest + HostBatchV2 reference echo, N_Cr recovery, and malformed admission passed.\n".into())
}

pub fn verify_ecu_project(
    expected: &[(String, Vec<u8>)],
    project: &Path,
    settings: &ExecutionSettings,
    owner: &ProcessOwner,
) -> Result<RunReport, crate::message::LocalizedText> {
    let project = strip_windows_verbatim_prefix(project);
    let target = checked_project(expected, &project)?;
    let inputs: Value = expected
        .iter()
        .find(|(path, _)| path == super::outputs::VERIFICATION_INPUTS_PATH)
        .and_then(|(_, bytes)| serde_json::from_slice(bytes).ok())
        .filter(|value: &Value| value["endpoints"].is_object())
        .ok_or_else(|| {
            crate::product_message!(
                "backend.integration.handoff.reference_verification_inputs_missing"
            )
        })?;
    let scratch = strip_windows_verbatim_prefix(&generator::output::reserve_directory(
        &std::env::temp_dir(),
        "ecu-verify",
        OsStr::new("private"),
    )?);
    let output = scratch.join("build");
    let mut log = run_cmake_build(
        &project,
        &output,
        &["ecu_host_batch", "ecu_probe"],
        settings,
        &scratch,
        owner,
    )
    .map_err(|error| {
        crate::message::LocalizedText::messages([
            error,
            crate::product_message!(
                "backend.integration.handoff.verification_diagnostics_retained",
                "path" => scratch.display()
            ),
        ])
    })?;
    log.push_str(
        &run_ctest(&output, settings, &scratch, owner).map_err(|error| {
            crate::message::LocalizedText::messages([
                error,
                crate::product_message!(
                    "backend.integration.handoff.verification_diagnostics_retained",
                    "path" => scratch.display()
                ),
            ])
        })?,
    );
    let preferred_config = is_multi_config_build_dir(&output).then_some(MULTI_CONFIG_BUILD_CONFIG);
    let binary = resolve_built_binary_path(&output, target.spec().binary_name, preferred_config)
        .ok_or_else(|| {
            crate::message::LocalizedText::messages([
                crate::product_message!(
                    "backend.integration.handoff.declared_native_binary_missing"
                ),
                crate::product_message!(
                    "backend.integration.handoff.verification_diagnostics_retained",
                    "path" => scratch.display()
                ),
            ])
        })?;
    let logs = private_logs(&scratch, "verify-logs")?;
    let protocol_log =
        verify_reference_host_batch(&binary, &inputs, &logs, owner).map_err(|error| {
            crate::message::LocalizedText::messages([
                error,
                crate::product_message!(
                    "backend.integration.handoff.verification_diagnostics_retained",
                    "path" => scratch.display()
                ),
            ])
        })?;
    log.push_str(&protocol_log);
    fs::remove_dir_all(scratch).map_err(|error| error.to_string())?;
    Ok(RunReport {
        passed: true,
        outcome: VerificationOutcome::Passed,
        applicability: None,
        log: log.into(),
        events: vec![crate::product_message!(
            "backend.integration.handoff.host_behavior_checks_passed"
        )],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checked_project_accepts_v4_and_rejects_either_v3_identity() {
        let project = generator::output::reserve_directory(
            &std::env::temp_dir(),
            "ecu-metadata-test",
            OsStr::new("project"),
        )
        .unwrap();
        let path = project.join(super::super::outputs::INTEGRATION_PATH);
        fs::create_dir(path.parent().unwrap()).unwrap();
        fs::write(project.join("CMakeLists.txt"), "").unwrap();
        fs::write(project.join("target.json"), "").unwrap();
        let target = BuildTarget::LinuxX64ControlledV1;
        let mut metadata = json!({
            "format": "autosar-ecu-integration-v4",
            "plan": {"formatVersion": 4, "profile": "singlecore-ecu-v1"},
            "target": target.spec().id,
        });
        let expected = [(
            super::super::outputs::INTEGRATION_PATH.into(),
            serde_json::to_vec(&metadata).unwrap(),
        )];
        fs::write(&path, &expected[0].1).unwrap();
        let accepted = checked_project(&expected, &project);
        let rejected = [
            ("autosar-ecu-integration-v3", 4),
            ("autosar-ecu-integration-v4", 3),
        ]
        .map(|(format, version)| {
            metadata["format"] = json!(format);
            metadata["plan"]["formatVersion"] = json!(version);
            fs::write(&path, serde_json::to_vec(&metadata).unwrap()).unwrap();
            checked_project(&expected, &project)
        });
        generator::remove_dir_all_best_effort(&project);
        assert_eq!(accepted.unwrap(), target);
        for result in rejected {
            assert_eq!(
                result.unwrap_err(),
                crate::product_message!(
                    "backend.integration.handoff.integration_format_unsupported"
                )
            );
        }
    }

    #[test]
    fn cmake_and_ctest_arguments_strip_windows_verbatim_prefixes() {
        let cmake = Path::new(r"\\?\D:\Program Files\CMake\bin\cmake.exe");
        let project = Path::new(r"\\?\D:\project\code");
        let build_dir = Path::new(r"\\?\D:\project\.autosar-config-build-stage-33028-0\build");
        let ninja = Path::new(r"\\?\D:\Tools\ninja.exe");
        let compiler = Path::new(r"\\?\C:\msys64\mingw64\bin\gcc.exe");

        let configure = cmake_configure_argv(cmake, project, build_dir, Some(ninja), compiler);
        let configure_strs: Vec<String> = configure
            .iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            configure_strs,
            vec![
                r"D:\Program Files\CMake\bin\cmake.exe",
                "-S",
                r"D:\project\code",
                "-B",
                r"D:\project\.autosar-config-build-stage-33028-0\build",
                "-G",
                "Ninja",
                r"-DCMAKE_MAKE_PROGRAM=D:\Tools\ninja.exe",
                r"-DCMAKE_C_COMPILER=C:\msys64\mingw64\bin\gcc.exe",
                "-DCMAKE_EXPORT_COMPILE_COMMANDS=ON",
            ]
        );

        let build = cmake_build_argv(cmake, build_dir, &["ecu_host_batch"], None);
        let build_strs: Vec<String> = build
            .iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            build_strs,
            vec![
                r"D:\Program Files\CMake\bin\cmake.exe",
                "--build",
                r"D:\project\.autosar-config-build-stage-33028-0\build",
                "--parallel",
                "--target",
                "ecu_host_batch",
            ]
        );

        let ctest = Path::new(r"\\?\D:\Program Files\CMake\bin\ctest.exe");
        let unc_build = Path::new(r"\\?\UNC\server\share\build");
        let ctest_args = ctest_argv(ctest, unc_build, None);
        let ctest_strs: Vec<String> = ctest_args
            .iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            ctest_strs,
            vec![
                r"D:\Program Files\CMake\bin\ctest.exe",
                "--test-dir",
                r"\\server\share\build",
                "--output-on-failure",
            ]
        );
    }

    #[test]
    fn multi_config_cmake_cache_detection_and_argv_builders() {
        for multi_cache in [
            "CMAKE_GENERATOR:INTERNAL=Visual Studio 17 2022\nCMAKE_CONFIGURATION_TYPES:STRING=Debug;Release;MinSizeRel;RelWithDebInfo\n",
            "CMAKE_GENERATOR:INTERNAL=Visual Studio 18 2026\n",
            "CMAKE_GENERATOR:INTERNAL=Ninja Multi-Config\nCMAKE_CONFIGURATION_TYPES:STRING=Debug;Release\n",
            "CMAKE_GENERATOR:INTERNAL=Xcode\n",
        ] {
            assert!(
                is_multi_config_cmake_cache(multi_cache),
                "expected multi-config for cache: {multi_cache:?}"
            );
        }

        for single_cache in [
            "CMAKE_GENERATOR:INTERNAL=Ninja\nCMAKE_BUILD_TYPE:STRING=Debug\n",
            "CMAKE_GENERATOR:INTERNAL=MinGW Makefiles\nCMAKE_CONFIGURATION_TYPES:STRING=\n",
            "CMAKE_GENERATOR:INTERNAL=Unix Makefiles\n",
            "",
        ] {
            assert!(
                !is_multi_config_cmake_cache(single_cache),
                "expected single-config for cache: {single_cache:?}"
            );
        }

        let cmake = Path::new(r"C:\Program Files\CMake\bin\cmake.exe");
        let ctest = Path::new(r"C:\Program Files\CMake\bin\ctest.exe");
        let project = Path::new(r"C:\project\code");
        let build_dir = Path::new(r"C:\project\build");
        let ninja = Path::new(r"C:\Tools\ninja.exe");
        let cl = Path::new(
            r"C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC\14.42.34433\bin\Hostx64\x64\cl.exe",
        );

        // MSVC cl.exe must omit `-G Ninja` and `-DCMAKE_C_COMPILER` so CMake uses its
        // default Visual Studio multi-config generator even outside Developer Command Prompt.
        let msvc_configure: Vec<String> =
            cmake_configure_argv(cmake, project, build_dir, Some(ninja), cl)
                .into_iter()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect();
        assert_eq!(
            msvc_configure,
            vec![
                r"C:\Program Files\CMake\bin\cmake.exe",
                "-S",
                r"C:\project\code",
                "-B",
                r"C:\project\build",
                "-DCMAKE_EXPORT_COMPILE_COMMANDS=ON",
            ]
        );

        let multi_build: Vec<String> = cmake_build_argv(
            cmake,
            build_dir,
            &["ecu_host_batch", "ecu_probe"],
            Some("Debug"),
        )
        .into_iter()
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect();
        assert_eq!(
            multi_build,
            vec![
                r"C:\Program Files\CMake\bin\cmake.exe",
                "--build",
                r"C:\project\build",
                "--config",
                "Debug",
                "--parallel",
                "--target",
                "ecu_host_batch",
                "ecu_probe",
            ]
        );

        let multi_ctest: Vec<String> = ctest_argv(ctest, build_dir, Some("Debug"))
            .into_iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            multi_ctest,
            vec![
                r"C:\Program Files\CMake\bin\ctest.exe",
                "--test-dir",
                r"C:\project\build",
                "-C",
                "Debug",
                "--output-on-failure",
            ]
        );
    }

    #[test]
    fn resolve_and_relative_built_binary_path_handle_single_and_multi_config_safely() {
        let root = generator::output::reserve_directory(
            &std::env::temp_dir(),
            "ecu-binary-resolve-test",
            OsStr::new("build"),
        )
        .unwrap();

        // 1. Multi-config layout: <build>/Debug/ecu_host_batch.exe
        let debug_dir = root.join("Debug");
        fs::create_dir_all(&debug_dir).unwrap();
        let debug_bin = debug_dir.join("ecu_host_batch.exe");
        fs::write(&debug_bin, b"pe").unwrap();

        assert_eq!(
            resolve_built_binary_path(&root, "ecu_host_batch.exe", Some("Debug")),
            Some(debug_bin.clone())
        );
        assert_eq!(
            resolve_built_binary_path(&root, "ecu_host_batch.exe", None),
            Some(debug_bin.clone())
        );
        assert_eq!(
            relative_built_binary_path(&root, &debug_bin).unwrap(),
            PathBuf::from("Debug").join("ecu_host_batch.exe")
        );

        // 2. When both flat and multi-config outputs exist, preferred_config selects Debug/
        //    while None selects the single-config root binary.
        let flat_bin = root.join("ecu_host_batch.exe");
        fs::write(&flat_bin, b"flat").unwrap();
        assert_eq!(
            resolve_built_binary_path(&root, "ecu_host_batch.exe", Some("Debug")),
            Some(debug_bin.clone())
        );
        assert_eq!(
            resolve_built_binary_path(&root, "ecu_host_batch.exe", None),
            Some(flat_bin.clone())
        );
        assert_eq!(
            relative_built_binary_path(&root, &flat_bin).unwrap(),
            PathBuf::from("ecu_host_batch.exe")
        );

        // 3. Reject traversal, nested binary names, build_dir itself, and out-of-tree paths.
        assert_eq!(
            resolve_built_binary_path(&root, "../ecu_host_batch.exe", None),
            None
        );
        assert_eq!(
            resolve_built_binary_path(&root, "Debug/ecu_host_batch.exe", None),
            None
        );
        assert_eq!(resolve_built_binary_path(&root, "", None), None);
        assert!(relative_built_binary_path(&root, &root).is_err());
        assert!(
            relative_built_binary_path(
                &root,
                &root.join("Debug").join("..").join("ecu_host_batch.exe")
            )
            .is_err()
        );
        assert!(
            relative_built_binary_path(&root, &std::env::temp_dir().join("outside.exe")).is_err()
        );

        generator::remove_dir_all_best_effort(&root);
    }

    #[test]
    fn capture_process_streams_distinguishes_empty_from_unreadable_and_preserves_wait_error_logs() {
        let root = crate::generator::output::reserve_directory(
            &std::env::temp_dir(),
            "autra-stream-capture-unit",
            OsStr::new("private"),
        )
        .unwrap();

        // 1. Truly empty files produce empty combined output with zero read errors.
        let empty_out = root.join("empty-stdout.log");
        let empty_err = root.join("empty-stderr.log");
        fs::write(&empty_out, b"").unwrap();
        fs::write(&empty_err, b"").unwrap();
        let empty_captured = capture_process_streams(&empty_out, &empty_err);
        assert!(empty_captured.combined.is_empty());
        assert!(empty_captured.read_errors.is_empty());

        // 2. Unreadable stdout + readable stderr records which stream failed while retaining stderr,
        //    and propagates the read failure on a success-exit ProcessResult.
        let unreadable_stdout = root.join("stdout-is-a-directory");
        fs::create_dir_all(&unreadable_stdout).unwrap();
        let readable_stderr = root.join("readable-stderr.log");
        fs::write(&readable_stderr, b"REAL_STDERR_MARKER_1184\n").unwrap();

        let partial = capture_process_streams(&unreadable_stdout, &readable_stderr);
        assert_eq!(partial.read_errors.len(), 1);
        assert!(partial.read_errors[0].contains("stdout"));
        assert!(partial.combined.contains("REAL_STDERR_MARKER_1184"));
        assert!(partial.combined.contains("failed to read stdout log"));

        let success_with_unreadable_stream = finalize_captured_process_result(
            "[\"cmake\"]",
            "/tmp",
            &unreadable_stdout,
            &readable_stderr,
            Ok(ProcessResult {
                scope: "test".to_owned(),
                pid: 1,
                pgid: None,
                exit_code: Some(0),
                status: ProcessStatus::Exited,
                stdout: unreadable_stdout.clone(),
                stderr: readable_stderr.clone(),
                descendants_reclaimed: true,
            }),
        )
        .unwrap_err();
        assert!(
            success_with_unreadable_stream
                .summary
                .to_string()
                .contains("stdout"),
            "success path must propagate unreadable stream error: {}",
            success_with_unreadable_stream.summary
        );
        assert!(
            success_with_unreadable_stream
                .full_log
                .contains("REAL_STDERR_MARKER_1184")
        );

        assert!(!success_with_unreadable_stream.command_failed);
        assert_eq!(
            map_build_capture_failure("cfg ok", success_with_unreadable_stream).step,
            CmakeStep::Stage
        );

        // 3. process.wait() error retains both primary error and best-effort captured stream contents,
        //    and maps to Stage (not Build) because compilation outcome is unconfirmed.
        let wait_stdout = root.join("wait-stdout.log");
        let wait_stderr = root.join("wait-stderr.log");
        fs::write(&wait_stdout, b"STDOUT_BEFORE_WAIT_ERR_1184\n").unwrap();
        fs::write(&wait_stderr, b"STDERR_BEFORE_WAIT_ERR_1184\n").unwrap();
        let wait_err = crate::product_message!("backend.execution.already_completed");
        let wait_failure = finalize_captured_process_result(
            "[\"cmake\", \"--build\"]",
            "/tmp",
            &wait_stdout,
            &wait_stderr,
            Err(wait_err.clone()),
        )
        .unwrap_err();
        assert_eq!(wait_failure.summary, wait_err);
        assert!(!wait_failure.command_failed);
        assert!(
            wait_failure
                .full_log
                .contains("STDOUT_BEFORE_WAIT_ERR_1184")
        );
        assert!(
            wait_failure
                .full_log
                .contains("STDERR_BEFORE_WAIT_ERR_1184")
        );
        assert!(wait_failure.full_log.contains(&wait_err.to_string()));
        assert_eq!(
            map_build_capture_failure("cfg ok", wait_failure).step,
            CmakeStep::Stage
        );

        generator::remove_dir_all_best_effort(&root);
    }
}
