use autosar_config_core::execution::ProcessOwner;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::time::Duration;

pub(crate) fn python_command() -> Command {
    let executable = autosar_config_core::target::ExecutionSettings::python_from_environment()
        .expect("Python interpreter on PATH or AUTOSAR_PYTHON");
    assert!(
        executable.is_absolute() && executable.is_file(),
        "Resolved Python interpreter must name an existing absolute file"
    );
    Command::new(executable)
}

pub(crate) fn execution_owner() -> autosar_config_core::execution::ProcessOwner {
    let command = python_command();
    autosar_config_core::execution::ProcessOwner::with_python(Path::new(command.get_program()))
        .expect("configured owner interpreter")
}

/// Waits for an owned child and fails with its output, not only its log paths.
pub(crate) fn wait_success(
    mut process: autosar_config_core::execution::OwnedProcess,
    context: &str,
) -> autosar_config_core::execution::ProcessResult {
    let result = process.wait().unwrap();
    assert!(
        result.success(),
        "{context}: {result:?}\n{}",
        result.output_tail()
    );
    result
}

pub(crate) fn native_target() -> autosar_config_core::target::BuildTarget {
    use autosar_config_core::target::BuildTarget;
    if cfg!(target_os = "linux") {
        BuildTarget::LinuxX64ControlledV1
    } else {
        BuildTarget::WindowsX64ControlledV1
    }
}

pub(crate) fn execution_settings() -> autosar_config_core::target::ExecutionSettings {
    autosar_config_core::target::ExecutionSettings::from_environment().unwrap()
}

/// The configured C compiler for a test executable. `AUTOSAR_SANITIZE` names
/// the GCC sanitizers of the Linux sanitizer lane (`thread`, or
/// `address,undefined`); each report then ends the program with an error.
pub(crate) fn c_compiler() -> Command {
    let compiler = execution_settings().compiler;
    let launcher = std::env::var("CMAKE_C_COMPILER_LAUNCHER").unwrap_or_default();
    let mut parts = launcher
        .split(';')
        .map(str::trim)
        .filter(|part| !part.is_empty());
    let mut command = if let Some(program) = parts.next() {
        let mut command = Command::new(program);
        command.args(parts).arg(compiler);
        command
    } else {
        Command::new(compiler)
    };
    if let Some(kinds) = std::env::var_os("AUTOSAR_SANITIZE").filter(|kinds| !kinds.is_empty()) {
        let mut sanitize = std::ffi::OsString::from("-fsanitize=");
        sanitize.push(kinds);
        command
            .arg(sanitize)
            .args(["-fno-sanitize-recover=all", "-fno-omit-frame-pointer", "-g"]);
    } else if c_coverage() {
        command.args([
            "-fprofile-instr-generate",
            "-fprofile-update=atomic",
            "-fcoverage-mapping",
        ]);
    }
    command
}

pub(crate) fn c_coverage() -> bool {
    cfg!(target_os = "linux") && std::env::var("AUTOSAR_C_COVERAGE").as_deref() == Ok("1")
}

/// Use the generated delivery's complete include closure, including native providers.
pub(crate) fn project_includes(command: &mut Command, project: &Path) {
    let target: serde_json::Value =
        serde_json::from_slice(&fs::read(project.join("target.json")).unwrap()).unwrap();
    for include in target["includePaths"].as_array().unwrap() {
        command
            .arg("-I")
            .arg(project.join(include.as_str().unwrap()));
    }
}

pub(crate) fn runtime_directories(kind: &str) -> std::collections::BTreeSet<&'static str> {
    autosar_config_core::resources::AssetInventory::embedded()
        .entries()
        .iter()
        .filter_map(|asset| {
            let path = asset.relative_path;
            let (directory, _) = path.rsplit_once('/')?;
            (path.starts_with("runtime/bsw/") || path.starts_with("runtime/mcal/"))
                .then_some(directory)
                .filter(|directory| {
                    directory
                        .rsplit_once('/')
                        .is_some_and(|(_, leaf)| leaf == kind)
                })
        })
        .collect()
}

pub(crate) fn runtime_include_flags(root: &Path) -> Vec<std::ffi::OsString> {
    std::iter::once("runtime/common/include")
        .chain(runtime_directories("include"))
        .flat_map(|directory| ["-I".into(), root.join(directory).into_os_string()])
        .collect()
}

fn find_build_tool(env_name: &str, executable: &str) -> Option<PathBuf> {
    if let Some(path) = std::env::var_os(env_name).filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(path));
    }
    let candidate_names: Vec<String> = if cfg!(windows) {
        vec![format!("{executable}.exe"), executable.to_owned()]
    } else {
        vec![executable.to_owned()]
    };
    if let Some(paths) = std::env::var_os("PATH") {
        for directory in std::env::split_paths(&paths) {
            for name in &candidate_names {
                let candidate = directory.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    if let Some(python) = autosar_config_core::target::ExecutionSettings::python_from_environment()
        && let Some(parent) = python.parent()
    {
        for name in &candidate_names {
            let candidate = parent.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

pub(crate) fn cmake_executable() -> PathBuf {
    let settings = execution_settings();
    autosar_config_core::target::find_build_tool("CMAKE", "cmake", &settings)
        .expect("cmake must be available on PATH, registry PATH, or standard install directory")
}

#[cfg(windows)]
pub(crate) fn build_with_default_msvc(project: &Path) -> PathBuf {
    let cmake = cmake_executable();
    for args in [
        &["-B", "build"][..],
        &[
            "--build",
            "build",
            "--config",
            "Debug",
            "--parallel",
            "--target",
            "ecu_host_batch",
            "ecu_probe",
        ],
    ] {
        let result = Command::new(&cmake)
            .args(args)
            .current_dir(project)
            .env_remove("CMAKE_GENERATOR")
            .env_remove("CC")
            .output()
            .unwrap();
        let stdout = String::from_utf8_lossy(&result.stdout);
        let stderr = String::from_utf8_lossy(&result.stderr);
        println!("{stdout}{stderr}");
        assert!(result.status.success(), "cmake {args:?}: {stdout}{stderr}");
        if args[0] == "-B" {
            assert!(stdout.contains("The C compiler identification is MSVC"));
            let cache = fs::read_to_string(project.join("build/CMakeCache.txt")).unwrap();
            assert!(cache.contains("CMAKE_GENERATOR:INTERNAL=Visual Studio "));
        }
    }
    project.join("build/Debug")
}

pub(crate) fn ninja_executable() -> Option<PathBuf> {
    let settings = execution_settings();
    autosar_config_core::target::find_build_tool("NINJA", "ninja", &settings)
}

pub(crate) fn nm_executable() -> PathBuf {
    find_build_tool("AUTOSAR_NM", "nm").expect("nm must be available on PATH or via AUTOSAR_NM")
}

pub(crate) fn ecu_build_command(
    project: &std::path::Path,
    output: &std::path::Path,
    mode: &str,
    control: Option<&std::path::Path>,
) -> Command {
    if let Ok(kinds) = std::env::var("AUTOSAR_SANITIZE")
        && matches!(kinds.as_str(), "thread" | "address,undefined")
    {
        return ecu_sanitizer_build_command(
            project,
            output,
            mode,
            control,
            std::ffi::OsStr::new(&kinds),
        );
    }
    ecu_production_build_command(project, output, mode, control)
}

/// Build an ECU target via its delivered CMakeLists.txt + Ninja.
pub(crate) fn ecu_fixture_build_command(
    project: &Path,
    output: &Path,
    mode: &str,
    control: Option<&Path>,
) -> Command {
    ecu_build_command(project, output, mode, control)
}

pub(crate) fn ecu_production_build_command(
    project: &Path,
    output: &Path,
    mode: &str,
    control: Option<&Path>,
) -> Command {
    cmake_build_command(project, output, mode, control, None, false)
}

/// Build with sanitizer flags (`-fsanitize=...`) via CMake.
pub(crate) fn ecu_sanitizer_build_command(
    project: &Path,
    output: &Path,
    mode: &str,
    control: Option<&Path>,
    kinds: &std::ffi::OsStr,
) -> Command {
    let sanitize = (!kinds.is_empty()).then_some(kinds);
    cmake_build_command(project, output, mode, control, sanitize, false)
}

/// Rebuild a verified HostBatch command for coverage in the test build tree.
pub(crate) fn ecu_coverage_build_command(project: &Path, output: &Path) -> Command {
    cmake_build_command(project, output, "host-batch", None, None, true)
}

/// Opt behavioral fixtures into coverage without instrumenting production binary oracles.
pub(crate) fn ecu_behavior_build_command(
    project: &Path,
    output: &Path,
    mode: &str,
    control: Option<&Path>,
) -> Command {
    cmake_build_command(project, output, mode, control, None, c_coverage())
}

fn cmake_build_command(
    project: &Path,
    output: &Path,
    mode: &str,
    control: Option<&Path>,
    sanitize: Option<&std::ffi::OsStr>,
    coverage: bool,
) -> Command {
    let settings = execution_settings();
    let target = match mode {
        "host-batch" => "ecu_host_batch",
        "probe" | "test" => "ecu_probe",
        other => panic!("unsupported ECU build mode: {other}"),
    };
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/support/cmake_build.cmake");
    let mut command = Command::new(cmake_executable());
    command
        .arg(format!("-DPROJECT={}", project.display()))
        .arg(format!("-DBUILD={}", output.display()))
        .arg(format!("-DTARGET={target}"))
        .arg(format!("-DCC={}", settings.compiler.display()));
    if let Some(ninja) = ninja_executable() {
        command.arg(format!("-DNINJA={}", ninja.display()));
    }
    if let Some(source) = control {
        command.arg(format!("-DCONTROL={}", source.display()));
    }
    if mode == "test" {
        command.arg("-DTEST_MODE=1");
    }
    if let Some(kinds) = sanitize {
        let mut arg = std::ffi::OsString::from("-DSANITIZE=");
        arg.push(kinds);
        command.arg(arg);
    }
    if coverage {
        command.arg("-DCOVERAGE=1");
    }
    command.arg("-P").arg(script).arg("--");
    command
}

pub(crate) fn native_binary(directory: &std::path::Path, stem: &str) -> PathBuf {
    directory.join(if cfg!(windows) {
        format!("{stem}.exe")
    } else {
        stem.to_owned()
    })
}

/// Section names defining each symbol, read with the target `objdump`.
/// ELF symbol tables name the section; PE/COFF ones give a 1-based
/// `(sec N)` index into the `objdump -h` section headers.
pub(crate) fn symbol_sections(objdump: &Path, binary: &Path) -> Vec<(String, String)> {
    let binary = std::path::absolute(binary).unwrap();
    let run = |flag: &str| {
        let output = run_public_command(
            Command::new(objdump).arg(flag).arg(&binary),
            binary.parent().unwrap(),
            &format!("objdump-{flag}"),
            std::time::Duration::from_secs(30),
        );
        assert!(
            output.status.success(),
            "objdump {flag} {}",
            binary.display()
        );
        String::from_utf8(output.stdout).unwrap()
    };
    let headers: Vec<String> = run("-h")
        .lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            fields.next()?.parse::<usize>().ok()?;
            fields.next().map(str::to_owned)
        })
        .collect();
    run("-t")
        .lines()
        .filter_map(|line| {
            let symbol = line.split_whitespace().last()?.to_owned();
            let section = match line.split_once("(sec") {
                Some((_, rest)) => {
                    let index: usize = rest.split(')').next()?.trim().parse().ok()?;
                    headers.get(index.checked_sub(1)?)?.clone()
                }
                None => line
                    .split_whitespace()
                    .find(|field| field.starts_with('.'))?
                    .to_owned(),
            };
            Some((symbol, section))
        })
        .collect()
}
pub(crate) fn run_public_command(
    command: &mut Command,
    directory: &Path,
    name: &str,
    watchdog: Duration,
) -> Output {
    run_public_command_with_owner(
        &ProcessOwner::new().unwrap(),
        command,
        directory,
        name,
        watchdog,
    )
}

pub(crate) fn run_public_command_with_owner(
    owner: &ProcessOwner,
    command: &mut Command,
    directory: &Path,
    name: &str,
    watchdog: Duration,
) -> Output {
    use autosar_config_core::execution::{ProcessSpec, ProcessStatus};
    let program = match command.get_program().to_str() {
        Some("gcc") => execution_settings().compiler,
        Some("objdump") => execution_settings().objdump,
        _ => {
            let path = std::path::PathBuf::from(command.get_program());
            if path.is_absolute() {
                path
            } else {
                std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
                    .find_map(|root| {
                        let candidate = root.join(&path);
                        if candidate.is_file() {
                            Some(candidate)
                        } else if cfg!(windows) && path.extension().is_none() {
                            let executable = candidate.with_extension("exe");
                            executable.is_file().then_some(executable)
                        } else {
                            None
                        }
                    })
                    .unwrap_or_else(|| {
                        panic!("Test command executable is unavailable: {}", path.display())
                    })
            }
        }
    };
    let logs = directory.join(format!("{name}.owned-logs"));
    fs::create_dir_all(&logs).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&logs, fs::Permissions::from_mode(0o700)).unwrap();
    }
    let mut argv = vec![program.as_os_str().to_owned()];
    argv.extend(command.get_args().map(std::ffi::OsStr::to_owned));
    let environment = command
        .get_envs()
        .map(|(name, value)| {
            (
                name.to_owned(),
                value
                    .expect("Test commands do not remove environment variables")
                    .to_owned(),
            )
        })
        .collect();
    let spec = ProcessSpec::for_duration(
        argv,
        command.get_current_dir().unwrap_or(directory).to_path_buf(),
        environment,
        watchdog,
        logs,
    )
    .unwrap();
    let result = owner.spawn(spec, None).unwrap().wait().unwrap();
    let stdout = fs::read(&result.stdout).unwrap();
    let stderr = fs::read(&result.stderr).unwrap();
    fs::write(directory.join(format!("{name}.stdout")), &stdout).unwrap();
    fs::write(directory.join(format!("{name}.stderr")), &stderr).unwrap();
    assert_eq!(
        result.status,
        ProcessStatus::Exited,
        "{name} exceeded host watchdog or scope closure failed: {result:?}; {}",
        result.output_tail(),
    );
    let exit_code = result
        .exit_code
        .expect("A normally exited root has an observed exit code");
    #[cfg(windows)]
    let status = {
        use std::os::windows::process::ExitStatusExt;
        std::process::ExitStatus::from_raw(exit_code as u32)
    };
    #[cfg(unix)]
    let status = {
        use std::os::unix::process::ExitStatusExt;
        assert!(
            exit_code >= 0,
            "{name} terminated by signal: {exit_code}; {}{}",
            String::from_utf8_lossy(&stdout),
            String::from_utf8_lossy(&stderr),
        );
        std::process::ExitStatus::from_raw(exit_code << 8)
    };
    Output {
        status,
        stdout,
        stderr,
    }
}

/// Leave room for libtest peers that also compile or run timed native tests.
pub(crate) fn compiler_workers() -> usize {
    std::thread::available_parallelism().map_or(1, |cores| (cores.get() / 2).clamp(1, 3))
}

/// Each worker owns its supervisor until all its commands have completed, including on unwind.
pub(crate) fn parallel_checks<T: Sync>(
    checks: &[T],
    check: impl Fn(&ProcessOwner, usize, &T) + Sync,
) {
    let pending = std::sync::Mutex::new(checks.iter().enumerate());
    std::thread::scope(|scope| {
        for _ in 0..compiler_workers().min(checks.len()) {
            scope.spawn(|| {
                let owner = ProcessOwner::new().unwrap();
                loop {
                    let next = pending.lock().unwrap().next();
                    let Some((index, item)) = next else { break };
                    check(&owner, index, item);
                }
            });
        }
    });
}

/// A concurrent fork may briefly retain a writer until exec closes inherited descriptors.
/// Retry only refused execs, never a child that has started.
pub(crate) fn spawn_command_retry_busy(
    command: &mut Command,
) -> std::io::Result<std::process::Child> {
    for delay in 2..=20 {
        match command.spawn() {
            Err(error) if error.kind() == std::io::ErrorKind::ExecutableFileBusy => {
                std::thread::sleep(Duration::from_millis(delay));
            }
            result => return result,
        }
    }
    command.spawn()
}
