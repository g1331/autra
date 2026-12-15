use autosar_config_core::DeliveryMode;
use autosar_config_core::report::ReportFormat;
use autosar_config_core::target::BuildTarget;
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
        other if other.starts_with('-') => Err(format!("unknown option '{other}'")),
        other => Err(format!(
            "unknown subcommand '{other}' (expected validate, generate, export-dbc, export-odx, or inspect)"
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
        _ => {
            "Autra headless CLI — AUTOSAR Classic validation, inspection, DBC export, and offline generation\n\n\
             Usage: autra <command> [options]\n\n\
             Commands:\n  \
               validate     Validate a project and emit text/JSON/SARIF 2.1.0/HTML reports\n  \
               generate     Generate an offline C99 ECU delivery package\n  \
               export-dbc   Export per-channel .dbc files from a project\n  \
               export-odx   Export an ISO 22901-1 (ODX 2.2.0) .odx-d diagnostic database\n  \
               inspect      Print a summary (or --json) of modules, channels, signals, and hashes\n\n\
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
        assert!(parse_args(&vec_s(&["unknown-cmd"])).is_err());
    }
}
