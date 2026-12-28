use autosar_config_core::integration::external_sdk::ExternalMcalArMinor;
use autosar_config_core::integration::testbench::{TestbenchBridgeTransport, TestbenchTraceFormat};
use autosar_config_core::report::ReportFormat;
use autosar_config_core::target::BuildTarget;
use autosar_config_core::{DeliveryMode, NetworkTextEncoding};
use std::path::PathBuf;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ValidateOutputFormat {
    Text,
    Json,
    Sarif,
    Html,
}

impl ValidateOutputFormat {
    pub(crate) fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "text" | "txt" => Some(Self::Text),
            "json" => Some(Self::Json),
            "sarif" | "sarif2" | "sarif-2.1.0" => Some(Self::Sarif),
            "html" | "htm" => Some(Self::Html),
            _ => None,
        }
    }

    pub(crate) fn infer_from_path(path: &std::path::Path) -> Option<Self> {
        let ext = path.extension()?.to_str()?.to_ascii_lowercase();
        match ext.as_str() {
            "json" => Some(Self::Json),
            "sarif" => Some(Self::Sarif),
            "html" | "htm" => Some(Self::Html),
            "txt" => Some(Self::Text),
            _ => None,
        }
    }

    pub(crate) fn as_report_format(self) -> Option<ReportFormat> {
        match self {
            Self::Text => None,
            Self::Json => Some(ReportFormat::Json),
            Self::Sarif => Some(ReportFormat::Sarif),
            Self::Html => Some(ReportFormat::Html),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum DbcMode {
    Check,
    Create {
        out: String,
        ecu: Option<String>,
    },
    Sync {
        project: PathBuf,
        channel: Option<String>,
        write: bool,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Command {
    Help(Option<&'static str>),
    Version,
    Validate {
        project: PathBuf,
        format: ValidateOutputFormat,
        report: Option<PathBuf>,
    },
    Generate {
        project: PathBuf,
        out: PathBuf,
        mode: Option<DeliveryMode>,
        target: BuildTarget,
        handoff: bool,
        with_app_tests: bool,
    },
    ExportDbc {
        project: PathBuf,
        out: PathBuf,
    },
    ExportOdx {
        project: PathBuf,
        out: PathBuf,
    },
    Inspect {
        project: PathBuf,
        json: bool,
    },
    Bridge {
        project: PathBuf,
        transport: TestbenchBridgeTransport,
        endpoint: String,
        channel_id: u8,
        tick_ms: u32,
        binary: Option<PathBuf>,
        duration_ms: Option<u64>,
    },
    Replay {
        project: PathBuf,
        trace: PathBuf,
        format: TestbenchTraceFormat,
        out: Option<PathBuf>,
        chunk_ms: Option<u32>,
        max_batch: Option<u16>,
        binary: Option<PathBuf>,
        json: bool,
    },
    SdkCheck {
        project: PathBuf,
        sdk_dir: Option<PathBuf>,
        external_mcal_ar_minor: Option<ExternalMcalArMinor>,
        json: bool,
        verify_build: bool,
    },
    ImportDbc {
        paths: Vec<String>,
        mode: DbcMode,
        encoding: NetworkTextEncoding,
        json: bool,
    },
    ImportLdf {
        ldf: PathBuf,
        project: Option<PathBuf>,
        out: Option<PathBuf>,
        check: bool,
        write: bool,
        json: bool,
    },
}

fn default_host_target() -> BuildTarget {
    if cfg!(windows) {
        BuildTarget::WindowsX64ControlledV1
    } else {
        BuildTarget::LinuxX64ControlledV1
    }
}

fn parse_target(raw: &str) -> Result<BuildTarget, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "linux" | "linux-x64" | "linux-x64-controlled-v1" => Ok(BuildTarget::LinuxX64ControlledV1),
        "windows" | "windows-x64" | "windows-x64-controlled-v1" => {
            Ok(BuildTarget::WindowsX64ControlledV1)
        }
        other => Err(format!(
            "unsupported --target value '{other}' (expected linux-x64-controlled-v1 or windows-x64-controlled-v1)"
        )),
    }
}

fn take_flag_value(
    args: &[String],
    index: &mut usize,
    flag_name: &str,
    inline_value: Option<&str>,
) -> Result<String, String> {
    if let Some(value) = inline_value {
        if value.is_empty() {
            return Err(format!("option '{flag_name}' requires a non-empty value"));
        }
        return Ok(value.to_owned());
    }
    *index += 1;
    let Some(next) = args.get(*index) else {
        return Err(format!("option '{flag_name}' requires a value"));
    };
    if next.is_empty() {
        return Err(format!("option '{flag_name}' requires a non-empty value"));
    }
    Ok(next.clone())
}

fn split_long_flag(arg: &str) -> (&str, Option<&str>) {
    match arg.split_once('=') {
        Some((name, value)) => (name, Some(value)),
        None => (arg, None),
    }
}

pub(crate) fn parse_args(raw_args: &[String]) -> Result<Command, String> {
    let Some(first) = raw_args.first().map(String::as_str) else {
        return Ok(Command::Help(None));
    };

    match first {
        "-h" | "--help" | "help" => {
            let topic = match raw_args.get(1).map(String::as_str) {
                Some("validate") => Some("validate"),
                Some("generate") => Some("generate"),
                Some("export-dbc") => Some("export-dbc"),
                Some("export-odx") => Some("export-odx"),
                Some("inspect") => Some("inspect"),
                Some("bridge") => Some("bridge"),
                Some("replay") => Some("replay"),
                Some("sdk-check") => Some("sdk-check"),
                Some("import-dbc") => Some("import-dbc"),
                Some("import-ldf") => Some("import-ldf"),
                Some(unknown) => {
                    return Err(format!("unknown subcommand '{unknown}'"));
                }
                None => None,
            };
            Ok(Command::Help(topic))
        }
        "-V" | "--version" => {
            if raw_args.len() > 1 {
                return Err(format!(
                    "unexpected argument '{}' after {first}",
                    raw_args[1]
                ));
            }
            Ok(Command::Version)
        }
        "validate" => parse_validate(&raw_args[1..]),
        "generate" => parse_generate(&raw_args[1..]),
        "export-dbc" => parse_export_dbc(&raw_args[1..]),
        "export-odx" => parse_export_odx(&raw_args[1..]),
        "inspect" => parse_inspect(&raw_args[1..]),
        "bridge" => parse_bridge(&raw_args[1..]),
        "replay" => parse_replay(&raw_args[1..]),
        "sdk-check" => parse_sdk_check(&raw_args[1..]),
        "import-dbc" => parse_import_dbc(&raw_args[1..]),
        "import-ldf" => parse_import_ldf(&raw_args[1..]),
        other if other.starts_with('-') => Err(format!("unknown option '{other}'")),
        other => Err(format!(
            "unknown subcommand '{other}' (expected validate, generate, export-dbc, export-odx, inspect, bridge, replay, sdk-check, import-dbc, or import-ldf)"
        )),
    }
}

fn parse_validate(args: &[String]) -> Result<Command, String> {
    let mut project: Option<PathBuf> = None;
    let mut format: Option<ValidateOutputFormat> = None;
    let mut report: Option<PathBuf> = None;
    let mut positional_only = false;
    let mut index = 0;

    while index < args.len() {
        let token = &args[index];
        if !positional_only && token == "--" {
            positional_only = true;
            index += 1;
            continue;
        }
        if !positional_only && (token == "-h" || token == "--help") {
            return Ok(Command::Help(Some("validate")));
        }
        if !positional_only && token.starts_with('-') {
            let (flag, inline) = split_long_flag(token);
            match flag {
                "--format" | "-f" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    let parsed = ValidateOutputFormat::parse(&raw).ok_or_else(|| {
                        format!(
                            "invalid --format value '{raw}' (expected text, json, sarif, or html)"
                        )
                    })?;
                    format = Some(parsed);
                }
                "--report" | "-r" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    report = Some(PathBuf::from(raw));
                }
                _ => return Err(format!("unknown option '{flag}' for validate")),
            }
        } else if project.is_none() {
            project = Some(PathBuf::from(token));
        } else {
            return Err(format!("unexpected positional argument '{token}'"));
        }
        index += 1;
    }

    let project = project.ok_or_else(|| {
        "missing required <project> path (usage: autra validate <project> [--format text|json|sarif|html] [--report <path>])".to_owned()
    })?;
    let resolved_format = format
        .or_else(|| {
            report
                .as_deref()
                .and_then(ValidateOutputFormat::infer_from_path)
        })
        .unwrap_or(ValidateOutputFormat::Text);

    Ok(Command::Validate {
        project,
        format: resolved_format,
        report,
    })
}

fn parse_generate(args: &[String]) -> Result<Command, String> {
    let mut project: Option<PathBuf> = None;
    let mut out: Option<PathBuf> = None;
    let mut mode: Option<DeliveryMode> = None;
    let mut target = default_host_target();
    let mut handoff = false;
    let mut with_app_tests = false;
    let mut positional_only = false;
    let mut index = 0;

    while index < args.len() {
        let token = &args[index];
        if !positional_only && token == "--" {
            positional_only = true;
            index += 1;
            continue;
        }
        if !positional_only && (token == "-h" || token == "--help") {
            return Ok(Command::Help(Some("generate")));
        }
        if !positional_only && token.starts_with('-') {
            let (flag, inline) = split_long_flag(token);
            match flag {
                "--out" | "-o" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    out = Some(PathBuf::from(raw));
                }
                "--mode" | "-m" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    mode = Some(match raw.trim().to_ascii_lowercase().as_str() {
                        "standalone" | "standalone-virtual-ecu" => {
                            DeliveryMode::StandaloneVirtualEcu
                        }
                        "config-only" => DeliveryMode::ConfigOnly,
                        other => {
                            return Err(format!(
                                "invalid --mode value '{other}' (expected standalone, standalone-virtual-ecu, or config-only)"
                            ));
                        }
                    });
                }
                "--target" | "-t" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    target = parse_target(&raw)?;
                }
                "--handoff" => {
                    if inline.is_some() {
                        return Err("option '--handoff' does not accept a value".to_owned());
                    }
                    handoff = true;
                }
                "--with-app-tests" => {
                    if inline.is_some() {
                        return Err("option '--with-app-tests' does not accept a value".to_owned());
                    }
                    with_app_tests = true;
                }
                _ => return Err(format!("unknown option '{flag}' for generate")),
            }
        } else if project.is_none() {
            project = Some(PathBuf::from(token));
        } else {
            return Err(format!("unexpected positional argument '{token}'"));
        }
        index += 1;
    }

    let project = project.ok_or_else(|| {
        "missing required <project> path (usage: autra generate <project> --out <dir> [--mode standalone|standalone-virtual-ecu|config-only])".to_owned()
    })?;
    let out = out.ok_or_else(|| "missing required --out <dir> option for generate".to_owned())?;

    if with_app_tests && mode.is_some_and(DeliveryMode::is_config_only) {
        return Err(
            "conflicting options: '--with-app-tests' cannot be used with '--mode config-only' (switch to standalone-virtual-ecu mode)".to_owned(),
        );
    }

    Ok(Command::Generate {
        project,
        out,
        mode,
        target,
        handoff,
        with_app_tests,
    })
}

fn parse_export_dbc(args: &[String]) -> Result<Command, String> {
    let mut project: Option<PathBuf> = None;
    let mut out: Option<PathBuf> = None;
    let mut positional_only = false;
    let mut index = 0;

    while index < args.len() {
        let token = &args[index];
        if !positional_only && token == "--" {
            positional_only = true;
            index += 1;
            continue;
        }
        if !positional_only && (token == "-h" || token == "--help") {
            return Ok(Command::Help(Some("export-dbc")));
        }
        if !positional_only && token.starts_with('-') {
            let (flag, inline) = split_long_flag(token);
            match flag {
                "--out" | "-o" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    out = Some(PathBuf::from(raw));
                }
                _ => return Err(format!("unknown option '{flag}' for export-dbc")),
            }
        } else if project.is_none() {
            project = Some(PathBuf::from(token));
        } else {
            return Err(format!("unexpected positional argument '{token}'"));
        }
        index += 1;
    }

    let project = project.ok_or_else(|| {
        "missing required <project> path (usage: autra export-dbc <project> --out <dir>)".to_owned()
    })?;
    let out = out.ok_or_else(|| "missing required --out <dir> option for export-dbc".to_owned())?;

    Ok(Command::ExportDbc { project, out })
}

fn parse_export_odx(args: &[String]) -> Result<Command, String> {
    let mut project: Option<PathBuf> = None;
    let mut out: Option<PathBuf> = None;
    let mut positional_only = false;
    let mut index = 0;

    while index < args.len() {
        let token = &args[index];
        if !positional_only && token == "--" {
            positional_only = true;
            index += 1;
            continue;
        }
        if !positional_only && (token == "-h" || token == "--help") {
            return Ok(Command::Help(Some("export-odx")));
        }
        if !positional_only && token.starts_with('-') {
            let (flag, inline) = split_long_flag(token);
            match flag {
                "--out" | "-o" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    out = Some(PathBuf::from(raw));
                }
                _ => return Err(format!("unknown option '{flag}' for export-odx")),
            }
        } else if project.is_none() {
            project = Some(PathBuf::from(token));
        } else {
            return Err(format!("unexpected positional argument '{token}'"));
        }
        index += 1;
    }

    let project = project.ok_or_else(|| {
        "missing required <project> path (usage: autra export-odx <project> --out <path>)"
            .to_owned()
    })?;
    let out =
        out.ok_or_else(|| "missing required --out <path> option for export-odx".to_owned())?;

    Ok(Command::ExportOdx { project, out })
}

fn parse_inspect(args: &[String]) -> Result<Command, String> {
    let mut project: Option<PathBuf> = None;
    let mut json = false;
    let mut positional_only = false;
    let mut index = 0;

    while index < args.len() {
        let token = &args[index];
        if !positional_only && token == "--" {
            positional_only = true;
            index += 1;
            continue;
        }
        if !positional_only && (token == "-h" || token == "--help") {
            return Ok(Command::Help(Some("inspect")));
        }
        if !positional_only && token.starts_with('-') {
            let (flag, inline) = split_long_flag(token);
            match flag {
                "--json" => {
                    if inline.is_some() {
                        return Err("option '--json' does not accept a value".to_owned());
                    }
                    json = true;
                }
                _ => return Err(format!("unknown option '{flag}' for inspect")),
            }
        } else if project.is_none() {
            project = Some(PathBuf::from(token));
        } else {
            return Err(format!("unexpected positional argument '{token}'"));
        }
        index += 1;
    }

    let project = project.ok_or_else(|| {
        "missing required <project> path (usage: autra inspect <project> [--json])".to_owned()
    })?;

    Ok(Command::Inspect { project, json })
}

fn parse_bridge(args: &[String]) -> Result<Command, String> {
    let mut project: Option<PathBuf> = None;
    let mut socketcan: Option<String> = None;
    let mut tcp: Option<String> = None;
    let mut channel_id: u8 = 0;
    let mut tick_ms: u32 = 10;
    let mut binary: Option<PathBuf> = None;
    let mut duration_ms: Option<u64> = None;
    let mut positional_only = false;
    let mut index = 0;

    while index < args.len() {
        let token = &args[index];
        if !positional_only && token == "--" {
            positional_only = true;
            index += 1;
            continue;
        }
        if !positional_only && (token == "-h" || token == "--help") {
            return Ok(Command::Help(Some("bridge")));
        }
        if !positional_only && token.starts_with('-') {
            let (flag, inline) = split_long_flag(token);
            match flag {
                "--socketcan" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    socketcan = Some(raw);
                }
                "--tcp" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    tcp = Some(raw);
                }
                "--channel" | "-c" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    channel_id = raw.parse::<u8>().map_err(|_| {
                        format!("invalid --channel value '{raw}' (expected 0..=255)")
                    })?;
                }
                "--tick-ms" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    let parsed = raw
                        .parse::<u32>()
                        .map_err(|_| format!("invalid --tick-ms value '{raw}'"))?;
                    if !(1..=200).contains(&parsed) {
                        return Err(format!(
                            "invalid --tick-ms value '{raw}' (expected 1..=200)"
                        ));
                    }
                    tick_ms = parsed;
                }
                "--binary" | "-b" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    binary = Some(PathBuf::from(raw));
                }
                "--duration-ms" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    let parsed = raw
                        .parse::<u64>()
                        .map_err(|_| format!("invalid --duration-ms value '{raw}'"))?;
                    duration_ms = Some(parsed);
                }
                _ => return Err(format!("unknown option '{flag}' for bridge")),
            }
        } else if project.is_none() {
            project = Some(PathBuf::from(token));
        } else {
            return Err(format!("unexpected positional argument '{token}'"));
        }
        index += 1;
    }

    let project = project.ok_or_else(|| {
        "missing required <project> path (usage: autra bridge <project> [--socketcan <iface> | --tcp <addr>])".to_owned()
    })?;
    let (transport, endpoint) = match (socketcan, tcp) {
        (Some(_), Some(_)) => {
            return Err(
                "conflicting options: specify either --socketcan or --tcp, not both".to_owned(),
            );
        }
        (Some(iface), None) => (TestbenchBridgeTransport::SocketCan, iface),
        (None, Some(addr)) => (TestbenchBridgeTransport::TcpJsonl, addr),
        (None, None) => {
            return Err(
                "missing bridge transport: specify --socketcan <iface> or --tcp <host:port>"
                    .to_owned(),
            );
        }
    };

    Ok(Command::Bridge {
        project,
        transport,
        endpoint,
        channel_id,
        tick_ms,
        binary,
        duration_ms,
    })
}

fn parse_replay(args: &[String]) -> Result<Command, String> {
    let mut project: Option<PathBuf> = None;
    let mut trace: Option<PathBuf> = None;
    let mut format = TestbenchTraceFormat::Auto;
    let mut out: Option<PathBuf> = None;
    let mut chunk_ms: Option<u32> = None;
    let mut max_batch: Option<u16> = None;
    let mut binary: Option<PathBuf> = None;
    let mut json = false;
    let mut positional_only = false;
    let mut index = 0;

    while index < args.len() {
        let token = &args[index];
        if !positional_only && token == "--" {
            positional_only = true;
            index += 1;
            continue;
        }
        if !positional_only && (token == "-h" || token == "--help") {
            return Ok(Command::Help(Some("replay")));
        }
        if !positional_only && token.starts_with('-') {
            let (flag, inline) = split_long_flag(token);
            match flag {
                "--trace" | "-t" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    trace = Some(PathBuf::from(raw));
                }
                "--format" | "-f" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    format = match raw.trim().to_ascii_lowercase().as_str() {
                        "auto" => TestbenchTraceFormat::Auto,
                        "asc" => TestbenchTraceFormat::Asc,
                        "jsonl" | "json" => TestbenchTraceFormat::Jsonl,
                        other => {
                            return Err(format!(
                                "invalid --format value '{other}' (expected auto, asc, or jsonl)"
                            ));
                        }
                    };
                }
                "--out" | "-o" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    out = Some(PathBuf::from(raw));
                }
                "--chunk-ms" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    let parsed = raw
                        .parse::<u32>()
                        .map_err(|_| format!("invalid --chunk-ms value '{raw}'"))?;
                    if !(1..=900).contains(&parsed) {
                        return Err(format!(
                            "invalid --chunk-ms value '{raw}' (expected 1..=900)"
                        ));
                    }
                    chunk_ms = Some(parsed);
                }
                "--max-batch" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    let parsed = raw
                        .parse::<u16>()
                        .map_err(|_| format!("invalid --max-batch value '{raw}'"))?;
                    if !(1..=200).contains(&parsed) {
                        return Err(format!(
                            "invalid --max-batch value '{raw}' (expected 1..=200)"
                        ));
                    }
                    max_batch = Some(parsed);
                }
                "--binary" | "-b" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    binary = Some(PathBuf::from(raw));
                }
                "--json" => {
                    if inline.is_some() {
                        return Err("option '--json' does not accept a value".to_owned());
                    }
                    json = true;
                }
                _ => return Err(format!("unknown option '{flag}' for replay")),
            }
        } else if project.is_none() {
            project = Some(PathBuf::from(token));
        } else {
            return Err(format!("unexpected positional argument '{token}'"));
        }
        index += 1;
    }

    let project = project.ok_or_else(|| {
        "missing required <project> path (usage: autra replay <project> --trace <path>)".to_owned()
    })?;
    let trace =
        trace.ok_or_else(|| "missing required --trace <path> option for replay".to_owned())?;

    Ok(Command::Replay {
        project,
        trace,
        format,
        out,
        chunk_ms,
        max_batch,
        binary,
        json,
    })
}

fn parse_sdk_check(args: &[String]) -> Result<Command, String> {
    let mut project: Option<PathBuf> = None;
    let mut sdk_dir: Option<PathBuf> = None;
    let mut external_mcal_ar_minor: Option<ExternalMcalArMinor> = None;
    let mut json = false;
    let mut verify_build = false;
    let mut positional_only = false;
    let mut index = 0;

    while index < args.len() {
        let token = &args[index];
        if !positional_only && token == "--" {
            positional_only = true;
            index += 1;
            continue;
        }
        if !positional_only && (token == "-h" || token == "--help") {
            return Ok(Command::Help(Some("sdk-check")));
        }
        if !positional_only && token.starts_with('-') {
            let (flag, inline) = split_long_flag(token);
            match flag {
                "--sdk-dir" | "-s" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    sdk_dir = Some(PathBuf::from(raw));
                }
                "--external-mcal-ar-minor" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    let parsed = ExternalMcalArMinor::parse_minor(&raw).ok_or_else(|| {
                        format!(
                            "invalid --external-mcal-ar-minor value '{raw}' (expected 4 for R4.4, 7 for R21-11 4.7, or 10 for strict R24-11 4.10)"
                        )
                    })?;
                    external_mcal_ar_minor = Some(parsed);
                }
                "--json" => {
                    if inline.is_some() {
                        return Err("option '--json' does not accept a value".to_owned());
                    }
                    json = true;
                }
                "--verify-build" => {
                    if inline.is_some() {
                        return Err("option '--verify-build' does not accept a value".to_owned());
                    }
                    verify_build = true;
                }
                _ => return Err(format!("unknown option '{flag}' for sdk-check")),
            }
        } else if project.is_none() {
            project = Some(PathBuf::from(token));
        } else {
            return Err(format!("unexpected positional argument '{token}'"));
        }
        index += 1;
    }

    let project = project.ok_or_else(|| {
        "missing required <project> path (usage: autra sdk-check <project> --sdk-dir <path> [--external-mcal-ar-minor <4|7|10>] [--json] [--verify-build])".to_owned()
    })?;

    Ok(Command::SdkCheck {
        project,
        sdk_dir,
        external_mcal_ar_minor,
        json,
        verify_build,
    })
}

fn parse_import_dbc(args: &[String]) -> Result<Command, String> {
    let mut paths = Vec::new();
    let (mut out, mut project, mut ecu, mut channel) = (None, None, None, None);
    let (mut check, mut write, mut json) = (false, false, false);
    let mut encoding = NetworkTextEncoding::Auto;
    let mut index = 0;
    while index < args.len() {
        let token = &args[index];
        if token == "--" {
            paths.extend_from_slice(&args[index + 1..]);
            break;
        }
        if !token.starts_with('-') {
            paths.push(token.clone());
            index += 1;
            continue;
        }
        let (flag, inline) = split_long_flag(token);
        match flag {
            "-h" | "--help" => return Ok(Command::Help(Some("import-dbc"))),
            "--check" | "--write" | "--json" if inline.is_some() => {
                return Err(format!("option '{flag}' does not accept a value"));
            }
            "--check" => check = true,
            "--write" => write = true,
            "--json" => json = true,
            "--out" | "-o" | "--project" | "-p" | "--ecu" | "--channel" | "--encoding" => {
                let value = take_flag_value(args, &mut index, flag, inline)?;
                if value.trim().is_empty() || (inline.is_none() && value.starts_with('-')) {
                    return Err(format!("option '{flag}' requires a value"));
                }
                match flag {
                    "--out" | "-o" => out = Some(value),
                    "--project" | "-p" => project = Some(PathBuf::from(value)),
                    "--ecu" => ecu = Some(value),
                    "--channel" => channel = Some(value),
                    _ => {
                        encoding = NetworkTextEncoding::parse_str(&value)
                            .ok_or_else(|| format!("unknown --encoding '{value}'"))?
                    }
                }
            }
            _ => return Err(format!("unknown option '{flag}' for import-dbc")),
        }
        index += 1;
    }
    if paths.is_empty() {
        return Err("missing required <file.dbc> path".into());
    }
    if (write || channel.is_some()) && project.is_none() {
        return Err("--write and --channel require --project".into());
    }
    if ecu.is_some() && out.is_none() {
        return Err("--ecu requires --out".into());
    }
    let mode = match (check, out, project) {
        (true, None, None) => DbcMode::Check,
        (false, Some(out), None) => DbcMode::Create { out, ecu },
        (false, None, Some(project)) => {
            if paths.len() != 1 {
                return Err("--project requires exactly one DBC file".into());
            }
            DbcMode::Sync {
                project,
                channel,
                write,
            }
        }
        _ => return Err("specify exactly one of --check, --out, or --project".into()),
    };
    Ok(Command::ImportDbc {
        paths,
        mode,
        encoding,
        json,
    })
}

fn parse_import_ldf(args: &[String]) -> Result<Command, String> {
    let mut ldf: Option<PathBuf> = None;
    let mut project: Option<PathBuf> = None;
    let mut out: Option<PathBuf> = None;
    let mut check = false;
    let mut write = false;
    let mut json = false;
    let mut positional_only = false;
    let mut index = 0;

    while index < args.len() {
        let token = &args[index];
        if !positional_only && token == "--" {
            positional_only = true;
            index += 1;
            continue;
        }
        if !positional_only && (token == "-h" || token == "--help") {
            return Ok(Command::Help(Some("import-ldf")));
        }
        if !positional_only && token.starts_with('-') {
            let (flag, inline) = split_long_flag(token);
            match flag {
                "--project" | "-p" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    project = Some(PathBuf::from(raw));
                }
                "--out" | "-o" => {
                    let raw = take_flag_value(args, &mut index, flag, inline)?;
                    out = Some(PathBuf::from(raw));
                }
                "--check" => {
                    if inline.is_some() {
                        return Err("option '--check' does not accept a value".to_owned());
                    }
                    check = true;
                }
                "--write" => {
                    if inline.is_some() {
                        return Err("option '--write' does not accept a value".to_owned());
                    }
                    write = true;
                }
                "--json" => {
                    if inline.is_some() {
                        return Err("option '--json' does not accept a value".to_owned());
                    }
                    json = true;
                }
                _ => return Err(format!("unknown option '{flag}' for import-ldf")),
            }
        } else if ldf.is_none() {
            ldf = Some(PathBuf::from(token));
        } else {
            return Err(format!("unexpected positional argument '{token}'"));
        }
        index += 1;
    }

    let ldf = ldf.ok_or_else(|| {
        "missing required <file.ldf> path (usage: autra import-ldf <file.ldf> [--project <path> | --out <dir>] [--check | --write] [--json])".to_owned()
    })?;
    if check && write {
        return Err("conflicting options: '--check' and '--write' cannot be combined".to_owned());
    }
    if project.is_some() && out.is_some() {
        return Err("options '--project' and '--out' are mutually exclusive".to_owned());
    }
    if write && project.is_none() && out.is_none() {
        return Err(
            "option '--write' requires either '--project <path>' or '--out <dir>'".to_owned(),
        );
    }

    Ok(Command::ImportLdf {
        ldf,
        project,
        out,
        check,
        write,
        json,
    })
}

pub(crate) fn usage_text(topic: Option<&str>) -> &'static str {
    match topic {
        Some("validate") => {
            "Usage: autra validate <project> [--format text|json|sarif|html] [--report <path>]\n\n\
             Validate an Autra project (.autra, workbench-project.json, directory, or .arxml).\n\n\
             Options:\n  \
               -f, --format <fmt>    Output format: text (default), json, sarif, or html\n  \
               -r, --report <path>   Write the rendered report to <path>\n  \
               -h, --help            Print help\n\n\
             Exit codes:\n  \
               0  Validation passed with 0 blocking errors\n  \
               1  Validation found one or more blocking errors\n  \
               2  Invalid CLI arguments\n  \
               3  Failed to load project or write report\n"
        }
        Some("generate") => {
            "Usage: autra generate <project> --out <dir> [--mode standalone|standalone-virtual-ecu|config-only] [--target <id>] [--handoff] [--with-app-tests]\n\n\
             Generate an offline C99 AUTOSAR ECU delivery package or config-only GenData layer.\n\n\
             Options:\n  \
               -o, --out <dir>       Destination directory for generated delivery\n  \
               -m, --mode <mode>     Delivery mode: standalone / standalone-virtual-ecu (default) or config-only\n  \
               -t, --target <id>     Build target: linux-x64-controlled-v1 or windows-x64-controlled-v1\n  \
                   --handoff         Include sealed handoff metadata\n  \
                   --with-app-tests  Include standalone SWC unit test scaffold (Mock_Rte + Unity + CTest)\n  \
               -h, --help            Print help\n"
        }
        Some("export-dbc") => {
            "Usage: autra export-dbc <project> --out <dir>\n\n\
             Batch-export all configured CAN channels to standard .dbc files.\n\n\
             Options:\n  \
               -o, --out <dir>       Destination directory for exported .dbc files\n  \
               -h, --help            Print help\n"
        }
        Some("export-odx") => {
            "Usage: autra export-odx <project> --out <path>\n\n\
             Export configured AUTOSAR diagnostics (Dcm/CanTp/Dem) to an ISO 22901-1 (ODX 2.2.0) .odx-d file.\n\n\
             Options:\n  \
               -o, --out <path>      Destination .odx-d file path\n  \
               -h, --help            Print help\n"
        }
        Some("inspect") => {
            "Usage: autra inspect <project> [--json]\n\n\
             Inspect project modules, CAN channels, frames/signals, diagnostics, and input SHA-256 fingerprints.\n\n\
             Options:\n  \
                   --json            Emit machine-readable JSON summary\n  \
               -h, --help            Print help\n"
        }
        Some("bridge") => {
            "Usage: autra bridge <project> (--socketcan <iface> | --tcp <addr>) [--channel <id>] [--tick-ms <ms>] [--binary <path>] [--duration-ms <ms>]\n\n\
             Run a virtual ECU in free-running real-time bridge mode over Linux SocketCAN or cross-platform TCP/JSONL (autra-vbus-v1).\n\n\
             Options:\n  \
                   --socketcan <if>  Bind native Linux SocketCAN interface (e.g. vcan0 or can0)\n  \
                   --tcp <addr>      Listen on cross-platform TCP/JSONL address (e.g. 127.0.0.1:19520)\n  \
               -c, --channel <id>    Default ECU CAN controller ID (default: 0)\n  \
                   --tick-ms <ms>    Real-time bridge tick cadence in ms (1..=200, default: 10)\n  \
               -b, --binary <path>   Reuse a pre-built ecu_host_batch executable instead of building\n  \
                   --duration-ms <n> Optional bounded run duration in ms before clean shutdown\n  \
               -h, --help            Print help\n"
        }
        Some("replay") => {
            "Usage: autra replay <project> --trace <path> [--format auto|asc|jsonl] [--out <path>] [--chunk-ms <ms>] [--max-batch <n>] [--binary <path>] [--json]\n\n\
             Replay a Vector .asc or JSONL CAN frame trace through a virtual ECU using safe segmented HostBatchV2/V3 streaming.\n\n\
             Options:\n  \
               -t, --trace <path>    Input .asc or .jsonl CAN frame log path\n  \
               -f, --format <fmt>    Trace format: auto (default), asc, or jsonl\n  \
               -o, --out <path>      Optional output JSONL path to record all ECU Tx frames\n  \
                   --chunk-ms <ms>   Max logical time span per HostBatch segment (1..=900, default: 500)\n  \
                   --max-batch <n>   Max Rx frames per HostBatch segment (1..=200, default: 128)\n  \
               -b, --binary <path>   Reuse a pre-built ecu_host_batch executable instead of building\n  \
                   --json            Emit machine-readable JSON replay summary\n  \
               -h, --help            Print help\n"
        }
        Some("sdk-check") => {
            "Usage: autra sdk-check <project> [--sdk-dir <path>] [--external-mcal-ar-minor <4|7|10>] [--json] [--verify-build]\n\n\
             Probe a local external chip SDK / MCAL directory against the project's enabled modules\n\
             and optionally run a Config-Only GenData CMake seam compilation check.\n\n\
             Options:\n  \
               -s, --sdk-dir <path>              Local external vendor SDK / MCAL root directory (defaults to manifest delivery.externalSdk.path)\n  \
                   --external-mcal-ar-minor <n>  Override AUTOSAR release minor boundary: 4 (R4.4), 7 (R21-11 4.7), or 10 (strict R24-11 4.10)\n  \
                   --json                        Emit machine-readable JSON report\n  \
                   --verify-build                Also run a CMake C99 compilation check of Config-Only GenData against the SDK\n  \
               -h, --help                        Print help\n\n\
             Exit codes:\n  \
               0  SDK satisfies required headers (and Config-Only seam build passed if --verify-build)\n  \
               1  Required headers missing, AUTOSAR release conflict/unsupported, or Config-Only seam build failed\n  \
               2  Invalid CLI arguments\n  \
               3  Failed to load project or probe SDK directory\n"
        }
        Some("import-dbc") => {
            "Usage: autra import-dbc <file.dbc>... --check
       autra import-dbc <file.dbc>... --out <dir> [--ecu <name>]
       autra import-dbc <file.dbc> --project <path> [--channel <name>] [--write]

  --check          Inspect frames, signals, encodings and diagnostics without writing.
  -o, --out        Create a project with one channel per file stem. By default select
                   the first ECU with mapped receive signals in name order.
  -p, --project    Preview changes to the matching or sole channel. An explicit new
                   channel name adds a channel. Only --write saves changes.

All modes accept --json and --encoding <mode> (auto, utf-8, gb18030, windows-1252,
utf-16le, utf-16be, shift_jis, big5). Auto detects BOMs.
Exit codes: 0 success, 1 invalid DBC or conflict, 2 usage, 3 I/O or project failure.
"
        }
        Some("import-ldf") => {
            "Usage: autra import-ldf <file.ldf> [--project <path> | --out <dir>] [--check | --write] [--json]\n\n\
             Parse a LIN 2.1 / 2.2 LDF file and preview or write standard AUTOSAR R24-11 LIN ECUC ARXML.\n\n\
             Options:\n  \
               -p, --project <path>  Existing Autra project (.autra, directory, or .arxml) to merge against\n  \
               -o, --out <dir>       Standalone output directory (exclusive with --project)\n  \
               --check               Parse, validate, and preview diff without writing files\n  \
               --write               Write generated LIN ECUC ARXML into --project or --out\n  \
               --json                Emit structured JSON summary, diagnostics, and file diffs\n  \
               -h, --help            Print help\n\n\
             Exit codes:\n  \
               0  LDF parsed and mapped cleanly\n  \
               1  LDF parse or validation error\n  \
               2  Invalid CLI arguments\n  \
               3  Failed to read LDF, load project, or write output\n"
        }
        _ => {
            "Autra headless CLI — AUTOSAR Classic validation, inspection, DBC/ODX export, DBC/LDF import, virtual bus bridge, and offline generation\n\n\
             Usage: autra <command> [options]\n\n\
             Commands:\n  \
               validate     Validate a project and emit text/JSON/SARIF 2.1.0/HTML reports\n  \
               generate     Generate an offline C99 ECU delivery package\n  \
               export-dbc   Export per-channel .dbc files from a project\n  \
               export-odx   Export an ISO 22901-1 (ODX 2.2.0) .odx-d diagnostic database\n  \
               import-dbc   Check CAN DBC files, create a project or sync a channel\n  \
               import-ldf   Parse a LIN 2.1/2.2 LDF and preview/write AUTOSAR R24-11 LIN ECUC ARXML\n  \
               inspect      Print a summary (or --json) of modules, channels, signals, and hashes\n  \
               bridge       Bridge a virtual ECU to Linux SocketCAN or cross-platform TCP/JSONL\n  \
               replay       Stream-replay a .asc or .jsonl CAN trace in safe HostBatch segments\n  \
               sdk-check    Probe an external chip SDK / MCAL directory for Config-Only CMake seam readiness\n\n\
             Global options:\n  \
               -h, --help     Print help\n  \
               -V, --version  Print version\n\n\
             Run `autra <command> --help` for subcommand details.\n"
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vec_s(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn parses_all_subcommands_and_infers_report_format() {
        assert_eq!(
            parse_args(&vec_s(&["validate", "demo.autra", "--report", "out.sarif"])).unwrap(),
            Command::Validate {
                project: PathBuf::from("demo.autra"),
                format: ValidateOutputFormat::Sarif,
                report: Some(PathBuf::from("out.sarif")),
            }
        );
        assert_eq!(
            parse_args(&vec_s(&[
                "validate",
                "demo.autra",
                "--format=html",
                "--report=out.dat"
            ]))
            .unwrap(),
            Command::Validate {
                project: PathBuf::from("demo.autra"),
                format: ValidateOutputFormat::Html,
                report: Some(PathBuf::from("out.dat")),
            }
        );
        assert_eq!(
            parse_args(&vec_s(&[
                "generate",
                "demo.autra",
                "--out",
                "dist",
                "--mode",
                "config-only"
            ]))
            .unwrap(),
            Command::Generate {
                project: PathBuf::from("demo.autra"),
                out: PathBuf::from("dist"),
                mode: Some(DeliveryMode::ConfigOnly),
                target: default_host_target(),
                handoff: false,
                with_app_tests: false,
            }
        );
        assert_eq!(
            parse_args(&vec_s(&[
                "generate",
                "demo.autra",
                "--out",
                "dist",
                "--mode=standalone-virtual-ecu",
                "--with-app-tests"
            ]))
            .unwrap(),
            Command::Generate {
                project: PathBuf::from("demo.autra"),
                out: PathBuf::from("dist"),
                mode: Some(DeliveryMode::StandaloneVirtualEcu),
                target: default_host_target(),
                handoff: false,
                with_app_tests: true,
            }
        );
        assert_eq!(
            parse_args(&vec_s(&["generate", "demo.autra", "--out", "dist"])).unwrap(),
            Command::Generate {
                project: PathBuf::from("demo.autra"),
                out: PathBuf::from("dist"),
                mode: None,
                target: default_host_target(),
                handoff: false,
                with_app_tests: false,
            }
        );
        assert_eq!(
            parse_args(&vec_s(&["export-dbc", "demo.autra", "--out=dbc_dir"])).unwrap(),
            Command::ExportDbc {
                project: PathBuf::from("demo.autra"),
                out: PathBuf::from("dbc_dir"),
            }
        );
        assert_eq!(
            parse_args(&vec_s(&["export-odx", "demo.autra", "--out", "ecu.odx-d"])).unwrap(),
            Command::ExportOdx {
                project: PathBuf::from("demo.autra"),
                out: PathBuf::from("ecu.odx-d"),
            }
        );
        assert_eq!(
            parse_args(&vec_s(&["inspect", "demo.autra", "--json"])).unwrap(),
            Command::Inspect {
                project: PathBuf::from("demo.autra"),
                json: true,
            }
        );
        assert_eq!(
            parse_args(&vec_s(&[
                "bridge",
                "demo.autra",
                "--tcp",
                "127.0.0.1:19520",
                "--channel",
                "1",
                "--tick-ms=20"
            ]))
            .unwrap(),
            Command::Bridge {
                project: PathBuf::from("demo.autra"),
                transport: TestbenchBridgeTransport::TcpJsonl,
                endpoint: "127.0.0.1:19520".into(),
                channel_id: 1,
                tick_ms: 20,
                binary: None,
                duration_ms: None,
            }
        );
        assert_eq!(
            parse_args(&vec_s(&[
                "bridge",
                "demo.autra",
                "--socketcan=vcan0",
                "--duration-ms",
                "500"
            ]))
            .unwrap(),
            Command::Bridge {
                project: PathBuf::from("demo.autra"),
                transport: TestbenchBridgeTransport::SocketCan,
                endpoint: "vcan0".into(),
                channel_id: 0,
                tick_ms: 10,
                binary: None,
                duration_ms: Some(500),
            }
        );
        assert_eq!(
            parse_args(&vec_s(&[
                "replay",
                "demo.autra",
                "--trace",
                "bus.asc",
                "--out",
                "tx.jsonl",
                "--chunk-ms",
                "400",
                "--max-batch",
                "64",
                "--json"
            ]))
            .unwrap(),
            Command::Replay {
                project: PathBuf::from("demo.autra"),
                trace: PathBuf::from("bus.asc"),
                format: TestbenchTraceFormat::Auto,
                out: Some(PathBuf::from("tx.jsonl")),
                chunk_ms: Some(400),
                max_batch: Some(64),
                binary: None,
                json: true,
            }
        );
        assert_eq!(
            parse_args(&vec_s(&[
                "sdk-check",
                "demo.autra",
                "--sdk-dir",
                "/opt/vendor/sdk",
                "--json",
                "--verify-build"
            ]))
            .unwrap(),
            Command::SdkCheck {
                project: PathBuf::from("demo.autra"),
                sdk_dir: Some(PathBuf::from("/opt/vendor/sdk")),
                external_mcal_ar_minor: None,
                json: true,
                verify_build: true,
            }
        );
        assert_eq!(
            parse_args(&vec_s(&[
                "sdk-check",
                "demo.autra",
                "--sdk-dir=/opt/vendor/sdk",
                "--external-mcal-ar-minor=7",
                "--verify-build"
            ]))
            .unwrap(),
            Command::SdkCheck {
                project: PathBuf::from("demo.autra"),
                sdk_dir: Some(PathBuf::from("/opt/vendor/sdk")),
                external_mcal_ar_minor: Some(ExternalMcalArMinor::R21_11),
                json: false,
                verify_build: true,
            }
        );
        assert_eq!(
            parse_args(&vec_s(&[
                "sdk-check",
                "demo.autra",
                "--external-mcal-ar-minor",
                "4"
            ]))
            .unwrap(),
            Command::SdkCheck {
                project: PathBuf::from("demo.autra"),
                sdk_dir: None,
                external_mcal_ar_minor: Some(ExternalMcalArMinor::R4_4),
                json: false,
                verify_build: false,
            }
        );
        assert_eq!(
            parse_args(&vec_s(&[
                "sdk-check",
                "demo.autra",
                "--external-mcal-ar-minor",
                "10"
            ]))
            .unwrap(),
            Command::SdkCheck {
                project: PathBuf::from("demo.autra"),
                sdk_dir: None,
                external_mcal_ar_minor: Some(ExternalMcalArMinor::R24_11),
                json: false,
                verify_build: false,
            }
        );
        assert_eq!(
            parse_args(&vec_s(&[
                "import-ldf",
                "bus.ldf",
                "--project",
                "demo.autra",
                "--check",
                "--json"
            ]))
            .unwrap(),
            Command::ImportLdf {
                ldf: PathBuf::from("bus.ldf"),
                project: Some(PathBuf::from("demo.autra")),
                out: None,
                check: true,
                write: false,
                json: true,
            }
        );
        assert_eq!(
            parse_args(&vec_s(&[
                "import-ldf",
                "bus.ldf",
                "--out",
                "lin_arxml",
                "--write"
            ]))
            .unwrap(),
            Command::ImportLdf {
                ldf: PathBuf::from("bus.ldf"),
                project: None,
                out: Some(PathBuf::from("lin_arxml")),
                check: false,
                write: true,
                json: false,
            }
        );
    }

    #[test]
    fn rejects_unknown_flags_and_missing_values() {
        assert!(parse_args(&vec_s(&["validate", "demo.autra", "--bogus"])).is_err());
        assert!(parse_args(&vec_s(&["validate", "demo.autra", "--format"])).is_err());
        assert!(parse_args(&vec_s(&["validate", "demo.autra", "--format", "xml"])).is_err());
        assert!(parse_args(&vec_s(&["generate", "demo.autra"])).is_err());
        assert!(parse_args(&vec_s(&["export-dbc", "demo.autra"])).is_err());
        assert!(parse_args(&vec_s(&["export-odx", "demo.autra"])).is_err());
        assert!(parse_args(&vec_s(&["inspect"])).is_err());
        assert!(parse_args(&vec_s(&["bridge", "demo.autra"])).is_err());
        assert!(
            parse_args(&vec_s(&[
                "bridge",
                "demo.autra",
                "--tcp",
                "127.0.0.1:19520",
                "--socketcan",
                "vcan0"
            ]))
            .is_err()
        );
        assert!(
            parse_args(&vec_s(&[
                "bridge",
                "demo.autra",
                "--tcp",
                "127.0.0.1:0",
                "--tick-ms",
                "0"
            ]))
            .is_err()
        );
        assert!(parse_args(&vec_s(&["replay", "demo.autra"])).is_err());
        assert!(
            parse_args(&vec_s(&[
                "replay",
                "demo.autra",
                "--trace",
                "a.asc",
                "--chunk-ms",
                "1500"
            ]))
            .is_err()
        );
        assert!(parse_args(&vec_s(&["sdk-check"])).is_err());
        assert!(parse_args(&vec_s(&["sdk-check", "demo.autra", "--bogus"])).is_err());
        assert!(parse_args(&vec_s(&["sdk-check", "demo.autra", "--sdk-dir"])).is_err());
        assert!(
            parse_args(&vec_s(&[
                "sdk-check",
                "demo.autra",
                "--external-mcal-ar-minor"
            ]))
            .is_err()
        );
        assert!(
            parse_args(&vec_s(&[
                "sdk-check",
                "demo.autra",
                "--external-mcal-ar-minor",
                "5"
            ]))
            .is_err()
        );
        assert!(parse_args(&vec_s(&["import-ldf"])).is_err());
        assert!(parse_args(&vec_s(&["import-ldf", "bus.ldf", "--check", "--write"])).is_err());
        assert!(parse_args(&vec_s(&["import-ldf", "bus.ldf", "--write"])).is_err());
        assert!(parse_args(&vec_s(&["import-ldf", "bus.ldf", "--bogus"])).is_err());
        assert!(parse_args(&vec_s(&["unknown-cmd"])).is_err());
    }
}
