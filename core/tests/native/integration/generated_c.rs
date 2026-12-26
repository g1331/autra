//! Generated contract headers compiled and linked by independent consumers.
use super::*;
use std::path::Path;

#[test]
fn generated_ecu_builds_in_ide_subdirectories_and_refuses_reserved_paths() {
    let scratch = Scratch::new();
    let project = scratch.0.join("project");
    let workspace = initialized_pipeline_workspace(&scratch.0.join("live"));
    let plan = workspace.saved_integration_plan().unwrap();
    autosar_config_core::prepared::prepare_ecu_project_for_workspace(
        &workspace,
        &plan,
        tooling::native_target(),
        true,
    )
    .unwrap()
    .generate(&project)
    .unwrap();

    for directory in ["build", "cmake-build-debug"] {
        let build = project.join(directory);
        let output = tooling::run_public_command(
            &mut tooling::ecu_build_command(&project, &build, "probe", None),
            &scratch.0,
            directory,
            std::time::Duration::from_secs(180),
        );
        assert!(output.status.success(), "{output:?}");
        let commands: Vec<serde_json::Value> =
            serde_json::from_slice(&std::fs::read(build.join("compile_commands.json")).unwrap())
                .unwrap();
        assert!(commands.iter().any(|entry| {
            entry["file"]
                .as_str()
                .is_some_and(|file| file.ends_with("Ecu_Config.c"))
        }));
        assert!(tooling::native_binary(&build, "ecu_probe").is_file());
    }

    let mut reserved = vec!["", "cmake", "generated", "meta/nested/build", "app/build"];
    if cfg!(windows) {
        reserved.push("CMaKe/nested");
    }
    for directory in reserved {
        let rejected = tooling::run_public_command(
            std::process::Command::new(tooling::cmake_executable())
                .args(["-G", "Ninja", "-S"])
                .arg(&project)
                .arg("-B")
                .arg(project.join(directory)),
            &scratch.0,
            "reserved-build",
            std::time::Duration::from_secs(30),
        );
        assert!(!rejected.status.success(), "{directory}: {rejected:?}");
        let stderr = String::from_utf8_lossy(&rejected.stderr);
        assert!(
            stderr.contains("Use -B build or -B cmake-build-debug"),
            "{directory}: {stderr}"
        );
    }
}

#[test]
fn generated_bswm_action_reconciles_rejected_mode_and_recovers() {
    let scratch = Scratch::new();
    let plan = build(&comm_service_inputs()).unwrap();
    let project = scratch.0.join("project");
    write_files(
        &project,
        &prepared_pipeline_files_for_target(&plan, tooling::native_target()),
    );
    let control = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/bsw-contracts/generated_bswm_failure.c");
    let output = scratch.0.join("bswm-build");
    let kinds = std::env::var_os("AUTOSAR_SANITIZE").unwrap_or_default();
    let mut build =
        tooling::ecu_sanitizer_build_command(&project, &output, "probe", Some(&control), &kinds);
    build.args([
        "-Wl,--wrap=BswM_Init",
        "-Wl,--wrap=Ecu_StackRunCycle",
        "-Wl,--wrap=ComM_BusSM_ModeIndication",
    ]);
    let result = tooling::run_public_command(
        &mut build,
        &scratch.0,
        "build-bswm-probe",
        std::time::Duration::from_secs(180),
    );
    assert!(result.status.success(), "{result:?}");
    let executable = tooling::native_binary(&output, "ecu_probe");
    let result = tooling::run_public_command(
        &mut std::process::Command::new(executable),
        &scratch.0,
        "run-bswm-probe",
        std::time::Duration::from_secs(30),
    );
    assert!(result.status.success(), "{result:?}");
}

#[test]
fn comm_services_execute_real_user_calls_and_mode_publications() {
    let plan = build(&comm_service_inputs()).unwrap_or_else(|issues| panic!("{issues:#?}"));
    let scratch = Scratch::new();
    write_files(
        &scratch.0,
        &prepared_pipeline_files_for_target(&plan, tooling::native_target()),
    );
    std::fs::copy(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/bsw-contracts/rte_comm_contract.c"),
        scratch.0.join("consumer.c"),
    )
    .unwrap();
    let peer = "#include \"Rte_ComMService.h\"\nconst Rte_CDS_ComMService *comm_instance_peer(void);\nconst Rte_CDS_ComMService *comm_instance_peer(void) { return Rte_Inst_ComMService; }\n";
    let paths = [
        "generated/src/Rte.c",
        "generated/src/Ecu_RuntimeConfig.c",
        "bsw/comm/ComM/src/ComM.c",
    ];
    let original: Vec<_> = paths
        .iter()
        .map(|path| std::fs::read_to_string(scratch.0.join(path)).unwrap())
        .collect();
    let mut mutations = vec![("normal".to_owned(), original.clone(), true)];
    for operation in [
        "RequestComMode",
        "GetRequestedComMode",
        "GetCurrentComMode",
        "GetCurrentPNCComMode",
        "GetMaxComMode",
    ] {
        let mut changed = original.clone();
        let prefix = format!("return ComM_{operation}(");
        let start = changed[0].find(&prefix).unwrap();
        let end = start + changed[0][start..].find(';').unwrap() + 1;
        changed[0].replace_range(start..end, "(void)ComMode; return E_OK;");
        mutations.push((format!("missing-{operation}"), changed, false));
    }
    let mut changed = original.clone();
    assert!(changed[0].contains("ComM_RequestComMode((ComM_UserHandleType)0U, ComMode)"));
    changed[0] = changed[0].replacen(
        "ComM_RequestComMode((ComM_UserHandleType)0U, ComMode)",
        "ComM_RequestComMode((ComM_UserHandleType)43U, ComMode)",
        1,
    );
    mutations.push(("wrong-user".into(), changed, false));
    let mut changed = original.clone();
    assert_eq!(
        changed[0]
            .matches("ComM_RequestComMode((ComM_UserHandleType)43U, ComMode)")
            .count(),
        1
    );
    changed[0] = changed[0].replace(
        "ComM_RequestComMode((ComM_UserHandleType)43U, ComMode)",
        "ComM_RequestComMode((ComM_UserHandleType)0U, ComMode)",
    );
    mutations.push(("wrong-second-user".into(), changed, false));
    let mut changed = original.clone();
    let publication = "comm_publication.claims[i].notify(comm_publication.claims[i].mode);";
    assert_eq!(changed[2].matches(publication).count(), 1);
    changed[2] = changed[2].replace(
        publication,
        &format!(
            "if (comm_publication.claims[i].mode > COMM_FULL_COMMUNICATION) {{ {publication} }}"
        ),
    );
    mutations.push(("missing-user-notifications".into(), changed, false));
    let mut changed = original.clone();
    changed[1] = changed[1].replace(
        "RTE_MODE_ComMMode_COMM_FULL_COMMUNICATION",
        "RTE_MODE_ComMMode_COMM_NO_COMMUNICATION",
    );
    mutations.push(("wrong-mode-conversion".into(), changed, false));
    let mut changed = original.clone();
    assert_eq!(
        changed[2]
            .matches("valid = valid && ComM_ValidUsers(config);")
            .count(),
        1
    );
    changed[2] = changed[2].replace(
        "valid = valid && ComM_ValidUsers(config);",
        "valid = valid && (ComM_ValidUsers(config) || TRUE);",
    );
    mutations.push(("ignored-user-mapping-validation".into(), changed, false));
    let mut changed = original.clone();
    let callback = "SchM_Switch_ComM_UM_SecondUser(";
    assert_eq!(changed[1].matches(callback).count(), 3);
    changed[1] = changed[1].replace(callback, "SchM_Switch_ComM_UM_HostUser(");
    mutations.push(("wrong-user-publisher".into(), changed, false));
    let mut changed = original.clone();
    for published in ["state->published", "comm_publication.previous[i]"] {
        let marker = format!("{published} = COMM_NO_COMMUNICATION;");
        assert_eq!(changed[2].matches(&marker).count(), 1);
        changed[2] = changed[2].replace(
            &marker,
            &format!("{published} = COMM_SILENT_COMMUNICATION;"),
        );
    }
    mutations.push(("default-no-notification".into(), changed, false));
    mutations.push(("split-instance-identity".into(), original.clone(), false));
    for (label, sources, success) in mutations {
        let peer = if label == "split-instance-identity" {
            peer.replace(
                "return Rte_Inst_ComMService;",
                "static const Rte_CDS_ComMService other = {0u}; return &other;",
            )
        } else {
            peer.to_owned()
        };
        std::fs::write(scratch.0.join("instance-peer.c"), peer).unwrap();
        for (path, source) in paths.iter().zip(sources) {
            std::fs::write(scratch.0.join(path), source).unwrap();
        }
        // Consume the exact emitted ComM sections without retaining unrelated module
        // bootstrap functions that share the production RTE linker section.
        let config = std::fs::read_to_string(scratch.0.join(paths[1])).unwrap();
        let mut sections = String::new();
        let mut copying = false;
        let mut stopping = false;
        for line in config.lines() {
            if line.starts_with("#define RTE_ComM_START_SEC_") {
                copying = true;
            }
            if copying {
                sections.push_str(line);
                sections.push('\n');
            }
            if stopping && line == "#include \"Rte_MemMap.h\"" {
                copying = false;
                stopping = false;
            }
            if line.starts_with("#define RTE_ComM_STOP_SEC_") {
                stopping = true;
            }
        }
        assert!(sections.contains("static const ComM_ConfigType comm_config"));
        std::fs::write(scratch.0.join("comm-user-config.c"), sections).unwrap();
        let executable = tooling::native_binary(&scratch.0, &label);
        let mut compiler = tooling::c_compiler();
        tooling::project_includes(&mut compiler, &scratch.0);
        compiler.current_dir(&scratch.0).args([
            "-std=c99",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-pedantic",
            "-ffunction-sections",
            "-fdata-sections",
            "-Igenerated/src",
            "generated/src/Rte.c",
            "generated/src/SchM_Main.c",
            "bsw/comm/ComM/src/ComM.c",
            "integration/src/SchM_Mode_Host.c",
            "integration/src/Can_HostLock.c",
            "app/Ingress/Ingress.c",
            "app/Process/Process.c",
            "consumer.c",
            "instance-peer.c",
            "-Wl,--gc-sections",
            "-Wl,--wrap=SchM_Switch_ComM_UM_HostUser",
            "-Wl,--wrap=SchM_Switch_ComM_UM_SecondUser",
        ]);
        if cfg!(target_os = "linux") {
            compiler.arg("-pthread");
        }
        compiler.arg("-o").arg(&executable);
        let output = tooling::run_public_command(
            &mut compiler,
            &scratch.0,
            &format!("{label}-compile"),
            std::time::Duration::from_secs(60),
        );
        assert!(output.status.success(), "{label}: {output:?}");
        let output = tooling::run_public_command(
            &mut std::process::Command::new(executable),
            &scratch.0,
            &format!("{label}-run"),
            std::time::Duration::from_secs(30),
        );
        assert_eq!(output.status.success(), success, "{label}: {output:?}");
    }
}

#[test]
fn differently_named_service_calls_the_real_selected_bsw_entry() {
    let plan = build(&mapped_operation_inputs()).unwrap_or_else(|issues| panic!("{issues:?}"));
    let scratch = Scratch::new();
    for (path, bytes) in prepared_pipeline_files_for_target(&plan, tooling::native_target()) {
        let path = scratch.0.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }
    let rte = scratch.0.join("generated/src/Rte.c");
    let original = std::fs::read_to_string(&rte).unwrap();
    let start = original
        .find("Rte_Call_Observe_ResultService_Ping(")
        .unwrap();
    let end = start + original[start..].find("\n}").unwrap() + 2;
    assert!(original[start..end].contains("Can_MainFunction_Wakeup();"));
    for (name, source, success) in [
        ("normal", original.clone(), true),
        (
            "missing-bsw-call",
            format!(
                "{}{}{}",
                &original[..start],
                original[start..end].replace("Can_MainFunction_Wakeup();", ""),
                &original[end..]
            ),
            false,
        ),
    ] {
        std::fs::write(&rte, source).unwrap();
        let executable = tooling::native_binary(&scratch.0, name);
        let mut compiler = tooling::c_compiler();
        tooling::project_includes(&mut compiler, &scratch.0);
        compiler
            .current_dir(&scratch.0)
            .args([
                "-std=c99",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-pedantic",
                "-ffunction-sections",
                "-fdata-sections",
            ])
            .arg("generated/src/Rte.c")
            .arg("mcal/Can/src/Can.c")
            .arg(
                Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("tests/fixtures/bsw-contracts/rte_bsw_contract.c"),
            )
            .arg(
                Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("tests/fixtures/bsw-contracts/execution_sink.c"),
            )
            .arg("-Wl,--gc-sections")
            .arg("-o")
            .arg(&executable);
        let output = tooling::run_public_command(
            &mut compiler,
            &scratch.0,
            &format!("{name}-compile"),
            std::time::Duration::from_secs(60),
        );
        assert!(output.status.success(), "{name}: {output:?}");
        let output = tooling::run_public_command(
            &mut std::process::Command::new(executable),
            &scratch.0,
            &format!("{name}-run"),
            std::time::Duration::from_secs(30),
        );
        assert_eq!(output.status.success(), success, "{name}: {output:?}");
    }
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn standalone_contract_memmap_consumes_requests_and_reenters() {
    // Verifies: SWS_MemMap_00003, SWS_MemMap_00007, SWS_MemMap_00011
    let plan = build(&inputs()).unwrap();
    let files = plan.component_contract_files().unwrap();
    let scratch = Scratch::new();
    let directory = scratch.0.join("contract");
    let preview = files.preview(&directory).unwrap();
    files
        .generate_previewed(&directory, &preview.revision)
        .unwrap();
    let check = |label: &str, source: &str, diagnostic: Option<&str>| {
        let path = directory.join(format!("{label}.c"));
        std::fs::write(&path, source).unwrap();
        let output = tooling::run_public_command(
            tooling::c_compiler()
                .args(["-std=c99", "-Wall", "-Wextra", "-Werror", "-pedantic", "-c"])
                .arg("-I")
                .arg(directory.join("include"))
                .arg(&path)
                .arg("-o")
                .arg(directory.join(format!("{label}.o"))),
            &directory,
            label,
            std::time::Duration::from_secs(60),
        );
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert_eq!(
            output.status.success(),
            diagnostic.is_none(),
            "{label}: {stderr}"
        );
        if let Some(diagnostic) = diagnostic {
            assert!(stderr.contains(diagnostic), "{label}: {stderr}");
        }
    };
    // Real application headers request CONST and CODE from the standalone RTE map.
    // Each TU repeats a CODE pair after its header, exposing guards that swallow STOP.
    for scope in ["Ingress", "Process", "Observe", "DcmService"] {
        let source = format!(
            "#include \"Rte_{scope}.h\"\n\
             #define RTE_{scope}_START_SEC_CODE\n#include \"Rte_MemMap.h\"\n\
             RTE_{scope}_SEC_CODE void contract_code(void);\n\
             RTE_{scope}_SEC_CODE void contract_code(void) {{}}\n\
             #if defined(RTE_{scope}_START_SEC_CODE)\n#error START not consumed\n#endif\n\
             #define RTE_{scope}_STOP_SEC_CODE\n#include \"Rte_MemMap.h\"\n\
             #if defined(RTE_{scope}_STOP_SEC_CODE) || defined(RTE_{scope}_SEC_CODE)\n\
             #error STOP not consumed\n#endif\n\
             #if defined(RTE_MEMMAP_ACTIVE) || defined(RTE_{scope}_CODE_ACTIVE)\n\
             #error STOP not consumed\n#endif\n"
        );
        check(scope, &source, None);
        let sections = tooling::symbol_sections(
            &tooling::execution_settings().objdump,
            &directory.join(format!("{scope}.o")),
        );
        assert!(
            sections
                .iter()
                .any(|(symbol, section)| { symbol == "contract_code" && section == ".rte_code" }),
            "{scope}: {sections:?}"
        );
        check(
            &format!("{scope}-repeated-stop"),
            &format!(
                "#define RTE_{scope}_START_SEC_CODE\n#include \"Rte_MemMap.h\"\n\
                 #define RTE_{scope}_STOP_SEC_CODE\n#include \"Rte_MemMap.h\"\n\
                 #define RTE_{scope}_STOP_SEC_CODE\n#include \"Rte_MemMap.h\"\n"
            ),
            Some("Unmatched RTE memory section"),
        );
    }
    for (label, source, diagnostic) in [
        (
            "missing",
            "#include \"Rte_MemMap.h\"\n",
            "Unknown RTE memory section",
        ),
        (
            "nested",
            "#define RTE_Ingress_START_SEC_CODE\n#include \"Rte_MemMap.h\"\n\
             #define RTE_Process_START_SEC_CODE\n#include \"Rte_MemMap.h\"\n",
            "Nested RTE memory section",
        ),
        (
            "mismatched",
            "#define RTE_Ingress_START_SEC_CODE\n#include \"Rte_MemMap.h\"\n\
             #define RTE_Process_STOP_SEC_CODE\n#include \"Rte_MemMap.h\"\n",
            "Unmatched RTE memory section",
        ),
        (
            "multiple",
            "#define RTE_Ingress_START_SEC_CODE\n#define RTE_Ingress_STOP_SEC_CODE\n\
             #include \"Rte_MemMap.h\"\n",
            "Rte_MemMap requires exactly one supported marker",
        ),
    ] {
        check(label, source, Some(diagnostic));
    }
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn generated_headers_compile_and_link_independent_scalar_and_void_server_signatures() {
    for renamed in [false, true] {
        let mut inputs = pipeline_operation_inputs();
        if renamed {
            replace_all(&mut inputs, "/Types/uint32", "/Types/ValueType");
            xml_edit(
                &mut inputs,
                "types.arxml",
                |node| named(node, "IMPLEMENTATION-DATA-TYPE", "uint32"),
                |text| {
                    text.replace(
                        "<SHORT-NAME>uint32</SHORT-NAME>",
                        "<SHORT-NAME>ValueType</SHORT-NAME>",
                    )
                },
            );
            for (before, after) in [
                ("/Application/Process", "/Application/Compute"),
                ("/ProcessInstance", "/ComputeInstance"),
                (">ProcessInstance<", ">ComputeInstance<"),
                (
                    "<SHORT-NAME>Process</SHORT-NAME>",
                    "<SHORT-NAME>Compute</SHORT-NAME>",
                ),
                ("Process_", "Compute_"),
                ("ResultService", "Calculation"),
                ("Transform", "Calculate"),
            ] {
                replace_all(&mut inputs, before, after);
            }
            replace_all(
                &mut inputs,
                "/Application/Compute/Value",
                "/Application/Compute/InputValue",
            );
            xml_edit(
                &mut inputs,
                "process.arxml",
                |node| named(node, "R-PORT-PROTOTYPE", "Value"),
                |original| {
                    original.replace(
                        "<SHORT-NAME>Value</SHORT-NAME>",
                        "<SHORT-NAME>InputValue</SHORT-NAME>",
                    )
                },
            );
        }
        let plan = build(&inputs).unwrap_or_else(|issues| panic!("{issues:?}"));
        let scratch = Scratch::new();
        let directory = scratch.0.join("typed");
        std::fs::create_dir_all(directory.join("include")).unwrap();
        for (file, bytes) in plan.component_contract_files().unwrap().files() {
            let path = directory.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, bytes).unwrap();
        }
        // These definitions and function pointer types are independent of generated metadata.
        let sources = [
            (
                "process.c",
                r#"#include "Rte_Process.h"
const Rte_CDS_Process Rte_Instance_Process = {0u};
static uint32 written;
static uint32 pinged;
void Process_Ping(void) { pinged++; }
void (*const empty_server)(void) = Process_Ping;
void Process_Periodic(void) {}
void Process_Transform(uint32 Input, uint32 *Output, uint32 *State) { *Output=Input; *State+=Input; }
void (*const scalar_server)(uint32, uint32 *, uint32 *) = Process_Transform;
Std_ReturnType Rte_Read_Process_Value_Value(uint32 *data) { *data=7U; return E_OK; }
Std_ReturnType Rte_Write_Process_Result_Value(uint32 data) { written=data; return E_OK; }
int test_process(void);
int test_process(void) {
    uint32 value=0U, result=0U, state=1U;
    Std_ReturnType (*read_value)(uint32 *)=Rte_Read_Value_Value;
    Std_ReturnType (*write_result)(uint32)=Rte_Write_Result_Value;
    scalar_server(42U,&result,&state);
    empty_server();
    return read_value(&value)==E_OK && value==7U && write_result(43U)==E_OK && written==43U && result==42U && state==43U && pinged==1U ? 0 : 1;
}
"#,
            ),
            (
                "ingress.c",
                r#"#include "Rte_Ingress.h"
static uint32 tx_value, local_value;
void Ingress_Periodic(void) {}
Std_ReturnType Ingress_ReadData(Dcm_DataElement_ApplicationValueType Data) { Data[0]=1U; Data[1]=2U; Data[2]=3U; Data[3]=4U; return E_OK; }
Std_ReturnType (*const byte_server)(uint8 *) = Ingress_ReadData;
Std_ReturnType Rte_Read_Ingress_RxValue_Value(uint32 *data) { *data=11U; return E_OK; }
Std_ReturnType Rte_Write_Ingress_TxValue_Value(uint32 data) { tx_value=data; return E_OK; }
Std_ReturnType Rte_Write_Ingress_Value_Value(uint32 data) { local_value=data; return E_OK; }
int test_ingress(void);
int test_ingress(void) {
    uint32 value=0U;
    uint8 bytes[4]={0U,0U,0U,0U};
    if (byte_server(bytes) != E_OK) { return 1; }
    return Rte_Read_RxValue_Value(&value)==E_OK && value==11U && Rte_Write_TxValue_Value(21U)==E_OK && Rte_Write_Value_Value(31U)==E_OK && tx_value==21U && local_value==31U && bytes[0]==1U && bytes[3]==4U ? 0 : 1;
}
"#,
            ),
            (
                "observe.c",
                r#"#include "Rte_Observe.h"
void Observe_Periodic(void) {}
Std_ReturnType Rte_Call_Observe_ResultService_Ping(void) { return E_OK; }
Std_ReturnType (*const empty_client)(void) = Rte_Call_ResultService_Ping;
Std_ReturnType Rte_Read_Observe_Value_Value(uint32 *data) { *data=9U; return E_OK; }
Std_ReturnType Rte_Read_Observe_Result_Value(uint32 *data) { *data=19U; return E_OK; }
Std_ReturnType Rte_Call_Observe_ResultService_Transform(uint32 Input, uint32 *Output, uint32 *State) { *Output=Input; *State+=Input; return E_OK; }
Std_ReturnType (*const scalar_client)(uint32,uint32 *,uint32 *) = Rte_Call_ResultService_Transform;
int test_observe(void);
int test_observe(void) {
    uint32 result=0U, state=1U, value=0U, read_result=0U;
    return empty_client()==E_OK && scalar_client(42U,&result,&state)==E_OK && result==42U && state==43U && Rte_Read_Value_Value(&value)==E_OK && value==9U && Rte_Read_Result_Value(&read_result)==E_OK && read_result==19U ? 0 : 1;
}
"#,
            ),
            (
                "dcm.c",
                r#"#include "Rte_DcmService.h"
Std_ReturnType Rte_Call_DcmService_DataServices_ApplicationValue_ReadData(Dcm_DataElement_ApplicationValueType Data) { Data[0]=1U; Data[1]=2U; Data[2]=3U; Data[3]=4U; return E_OK; }
Std_ReturnType DcmService_ReadData(Dcm_DataElement_ApplicationValueType Data) { return Rte_Call_DataServices_ApplicationValue_ReadData(Data); }
Std_ReturnType (*const byte_client)(uint8 *)=Rte_Call_DataServices_ApplicationValue_ReadData;
Std_ReturnType (*const dcm_bridge)(uint8 *)=DcmService_ReadData;
int test_dcm(void);
int test_dcm(void) {
    uint8 bytes[4]={0U,0U,0U,0U};
    return byte_client(bytes)==E_OK && bytes[0]==1U && bytes[1]==2U && bytes[2]==3U && bytes[3]==4U && dcm_bridge(bytes)==E_OK ? 0 : 1;
}
"#,
            ),
            (
                "main.c",
                r#"int test_process(void);
int test_ingress(void);
int test_observe(void);
int test_dcm(void);
int main(void) { return test_process() || test_ingress() || test_observe() || test_dcm(); }
"#,
            ),
        ];
        for (file, bytes) in sources {
            let (mut file, mut bytes) = (file.to_owned(), bytes.to_owned());
            if renamed {
                for (before, after) in [
                    ("Process", "Compute"),
                    ("ResultService", "Calculation"),
                    ("Transform", "Calculate"),
                ] {
                    file = file.replace(before, after);
                    bytes = bytes.replace(before, after);
                }
                if file == "process.c" {
                    bytes = bytes
                        .replace("Rte_Read_Value_Value", "Rte_Read_InputValue_Value")
                        .replace(
                            "Rte_Read_Compute_Value_Value",
                            "Rte_Read_Compute_InputValue_Value",
                        );
                }
            }
            std::fs::write(directory.join(file), bytes).unwrap();
        }
        let executable = tooling::native_binary(&directory, "typed");
        let mut compiler = tooling::c_compiler();
        compiler
            .current_dir(&directory)
            .args([
                "-std=c99",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-pedantic",
                "-Iinclude",
                "process.c",
                "ingress.c",
                "observe.c",
                "dcm.c",
                "main.c",
                "-o",
            ])
            .arg(&executable);
        let output = tooling::run_public_command(
            &mut compiler,
            &directory,
            "typed-compile",
            std::time::Duration::from_secs(60),
        );
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let object = directory.join("contract.o");
        let mut compiler = tooling::c_compiler();
        compiler
            .current_dir(&directory)
            .args([
                "-std=c99",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-pedantic",
                "-Iinclude",
                "-c",
                "process.c",
                "-o",
            ])
            .arg(&object);
        let output = tooling::run_public_command(
            &mut compiler,
            &directory,
            "typed-contract-object",
            std::time::Duration::from_secs(30),
        );
        assert!(output.status.success(), "{output:?}");
        let sections = tooling::symbol_sections(&tooling::execution_settings().objdump, &object);
        let scope = if renamed { "Compute" } else { "Process" };
        for (symbol, section) in [
            (
                format!("Rte_Instance_{scope}"),
                format!(".data.rel.ro.rte.{scope}.CONST_UNSPECIFIED"),
            ),
            (
                format!(
                    "Rte_Read_{scope}_{}_Value",
                    if renamed { "InputValue" } else { "Value" }
                ),
                ".rte_code".to_owned(),
            ),
            (
                format!("Rte_Write_{scope}_Result_Value"),
                ".rte_code".to_owned(),
            ),
        ] {
            assert!(
                sections.contains(&(symbol.clone(), section.clone())),
                "{symbol} must use {section}: {sections:?}"
            );
        }
        let output = tooling::run_public_command(
            &mut std::process::Command::new(executable),
            &directory,
            "typed-run",
            std::time::Duration::from_secs(30),
        );
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        // Compile the actual generated producer too: the consumer definitions
        // above validate independent signatures, not this implementation's bodies.
        std::fs::create_dir_all(directory.join("src")).unwrap();
        let produced = prepared_pipeline_files(&plan);
        let metadata = std::str::from_utf8(
            &produced
                .iter()
                .find(|(file, _)| file == "generated/descriptions/Host_Implementation.arxml")
                .unwrap()
                .1,
        )
        .unwrap();
        assert!(metadata.contains(if renamed {
            "<SHORT-NAME>Compute_CODE</SHORT-NAME>"
        } else {
            "<SHORT-NAME>Process_CODE</SHORT-NAME>"
        }));
        let partition = plan
            .description()
            .communication_runtime
            .as_ref()
            .unwrap()
            .partition
            .path
            .rsplit('/')
            .next()
            .unwrap();
        assert!(metadata.contains(&format!(
            "<SHORT-NAME>{partition}_CALLOUT_CODE</SHORT-NAME>"
        )));
        for (file, bytes) in produced {
            let installed = directory.join(&file);
            std::fs::create_dir_all(installed.parent().unwrap()).unwrap();
            std::fs::write(installed, &bytes).unwrap();
            // Keep the independent producer source path alongside the actual delivery.
            if let Some(file) = file
                .strip_prefix("generated/")
                .filter(|file| file.starts_with("include/") || *file == "src/Rte.c")
            {
                let target = directory.join(file);
                std::fs::create_dir_all(target.parent().unwrap()).unwrap();
                std::fs::write(target, bytes).unwrap();
            }
        }
        let settings = tooling::execution_settings();
        let mut compiler = std::process::Command::new(&settings.compiler);
        compiler.current_dir(&directory).args([
            "-std=c99",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-pedantic",
            "-Iinclude",
        ]);
        tooling::project_includes(&mut compiler, &directory);
        compiler.args(["-c", "src/Rte.c", "-o", "Rte.o"]);
        let output = tooling::run_public_command(
            &mut compiler,
            &directory,
            "rte-producer-compile",
            std::time::Duration::from_secs(60),
        );
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let output = tooling::run_public_command(
            std::process::Command::new(&settings.objdump)
                .current_dir(&directory)
                .args(["-h", "Rte.o"]),
            &directory,
            "rte-producer-sections",
            std::time::Duration::from_secs(30),
        );
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let sections = String::from_utf8_lossy(&output.stdout);
        assert!(sections.contains(".rte_code"), "{sections}");
        assert!(
            sections.contains(".data.rte.Observe.VAR_INIT_UNSPECIFIED")
                && sections.contains(".bss.rte.Ingress.VAR_CLEARED_UNSPECIFIED"),
            "{sections}"
        );
        let nm = tooling::nm_executable();
        let output = tooling::run_public_command(
            std::process::Command::new(nm)
                .current_dir(&directory)
                .arg(if cfg!(windows) {
                    "--target=pe-x86-64"
                } else {
                    "--target=elf64-x86-64"
                })
                .args(["-g", "--defined-only", "Rte.o"]),
            &directory,
            "rte-public-symbols",
            std::time::Duration::from_secs(30),
        );
        assert!(output.status.success(), "{output:?}");
        let symbols: Vec<_> = std::str::from_utf8(&output.stdout)
            .unwrap()
            .lines()
            .filter_map(|line| line.split_whitespace().last())
            .collect();
        for component in [
            "Ingress",
            if renamed { "Compute" } else { "Process" },
            "Observe",
            "DcmService",
            "ComMService",
        ] {
            assert!(!symbols.contains(&format!("Rte_Inst_{component}").as_str()));
            assert!(symbols.contains(&format!("Rte_Instance_{component}").as_str()));
        }
        // Scratch owns cleanup. Coverage still needs the linked typed consumer.
        if !tooling::c_coverage() {
            std::fs::remove_dir_all(directory).unwrap();
        }
    }
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn generated_rte_com_header_links_independent_handle_callbacks_and_real_dispatch() {
    // Two Rx receivers at once (handles 43 and 61, neither the template's 17).
    let plan = build(&two_receiver_inputs()).unwrap();
    let scratch = Scratch::new();
    for (path, bytes) in prepared_pipeline_files(&plan) {
        let path = scratch.0.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let executable = tooling::native_binary(&scratch.0, "rte-com-consumer");
    let mut compiler = tooling::c_compiler();
    tooling::project_includes(&mut compiler, &scratch.0);
    compiler
        .current_dir(&scratch.0)
        .args(["-std=c99", "-Wall", "-Wextra", "-Werror", "-pedantic"])
        .args([
            "-Igenerated/include",
            "-Iintegration/include",
            "-Iintegration/src",
            "-Ios/include",
        ])
        .args([
            "generated/src/Rte.c",
            "bsw/comm/Com/src/Com.c",
            // COM enters its own state area; link the delivered host provider.
            "integration/src/SchM_CanIf_Host.c",
            "integration/src/Can_HostLock.c",
            "app/Ingress/Ingress.c",
            "app/Process/Process.c",
            "app/Observe/Observe.c",
        ])
        .arg(root.join("core/tests/fixtures/bsw-contracts/rte_com_contract.c"))
        .arg("-Wl,--wrap=Com_ReceiveSignal");
    if cfg!(target_os = "linux") {
        compiler.arg("-pthread");
    }
    compiler.arg("-o").arg(&executable);
    let output = tooling::run_public_command(
        &mut compiler,
        &scratch.0,
        "rte-com-compile",
        std::time::Duration::from_secs(60),
    );
    assert!(output.status.success(), "{output:?}");
    let output = tooling::run_public_command(
        &mut std::process::Command::new(executable),
        &scratch.0,
        "rte-com-run",
        std::time::Duration::from_secs(30),
    );
    assert!(output.status.success(), "{output:?}");
    assert!(output.stdout.is_empty() && output.stderr.is_empty());
}

/// The generated SchM lifecycle gates order, partition, single use and the
/// shutdown-only Deinit (`schm_contract.c`).
#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn generated_schm_lifecycle_refuses_misordered_repeated_and_foreign_calls() {
    let plan = build(&inputs()).unwrap();
    let scratch = Scratch::new();
    for (path, bytes) in prepared_pipeline_files(&plan) {
        let path = scratch.0.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let executable = tooling::native_binary(&scratch.0, "schm-lifecycle");
    let source_path = scratch.0.join("generated/src/SchM_Main.c");
    let compiler = |source: &Path, binary: &Path| {
        let mut command = tooling::c_compiler();
        tooling::project_includes(&mut command, &scratch.0);
        command
            .current_dir(&scratch.0)
            .args(["-std=c99", "-Wall", "-Wextra", "-Werror", "-pedantic"])
            .args([
                "-Igenerated/include",
                "-Iintegration/include",
                "-Iintegration/src",
                "-Ios/include",
            ])
            .arg(source)
            // The Dcm mode switches in SchM_Main.c enter the delivered host area.
            .arg("integration/src/Can_HostLock.c")
            .arg(root.join("core/tests/fixtures/bsw-contracts/schm_contract.c"));
        if cfg!(target_os = "linux") {
            command.arg("-pthread");
        }
        command.arg("-o").arg(binary);
        command
    };
    let output = tooling::run_public_command(
        &mut compiler(&source_path, &executable),
        &scratch.0,
        "schm-lifecycle-compile",
        std::time::Duration::from_secs(60),
    );
    assert!(output.status.success(), "{output:?}");
    let output = tooling::run_public_command(
        &mut std::process::Command::new(&executable),
        &scratch.0,
        "schm-lifecycle-run",
        std::time::Duration::from_secs(30),
    );
    assert!(output.status.success(), "{output:?}");
    let source = std::fs::read_to_string(&source_path).unwrap();
    let immediate = "(void)mode;\n    return SCHM_E_OK;";
    assert_eq!(source.matches(immediate).count(), 1);
    // Keep the original source and its coverage files together after the refusal check.
    let mutant_source = scratch.0.join("schm-refusal.c");
    std::fs::write(
        &mutant_source,
        source.replace(immediate, "(void)mode;\n    return E_NOT_OK;"),
    )
    .unwrap();
    let mutant = tooling::native_binary(&scratch.0, "schm-lifecycle-refusal");
    let output = tooling::run_public_command(
        &mut compiler(&mutant_source, &mutant),
        &scratch.0,
        "schm-lifecycle-refusal-compile",
        std::time::Duration::from_secs(60),
    );
    assert!(output.status.success(), "{output:?}");
    let output = tooling::run_public_command(
        &mut std::process::Command::new(mutant),
        &scratch.0,
        "schm-lifecycle-refusal-run",
        std::time::Duration::from_secs(30),
    );
    assert!(!output.status.success(), "{output:?}");
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn initialized_scaffolds_compile_link_and_initialize_only_out_arguments() {
    use autosar_config_core::prepared::prepare_ecu_project_for_workspace;
    for arguments in [
        [("Input", "value"), ("Output", "data"), ("State", "status")],
        [
            ("Input", "Ecu_sample"),
            ("Output", "Os_sample"),
            ("State", "xTask_sample"),
        ],
    ] {
        let scratch = Scratch::new();
        let live = scratch.0.join("live");
        let mut sources = inputs();
        for (before, after) in arguments {
            change(
                &mut sources,
                "types.arxml",
                &format!("<SHORT-NAME>{before}</SHORT-NAME>"),
                &format!("<SHORT-NAME>{after}</SHORT-NAME>"),
            );
        }
        let mut workspace = live_pipeline_workspace(&live, &sources);
        let preview = workspace.preview_application_initialization().unwrap();
        workspace
            .initialize_application_previewed(&preview)
            .unwrap();
        let plan = workspace.saved_integration_plan().unwrap();
        let project = scratch.0.join("sealed");
        prepare_ecu_project_for_workspace(&workspace, &plan, tooling::native_target(), true)
            .unwrap()
            .generate(&project)
            .unwrap();
        let build = scratch.0.join("build");
        // Only the independent C consumer runs here; keep its TSan scaffold prerequisite plain.
        let mut build_command = if std::env::var("AUTOSAR_SANITIZE").as_deref() == Ok("thread") {
            tooling::ecu_production_build_command(&project, &build, "host-batch", None)
        } else {
            tooling::ecu_build_command(&project, &build, "host-batch", None)
        };
        let compiled = build_command.output().unwrap();
        assert!(
            compiled.status.success(),
            "{}\n{}",
            String::from_utf8_lossy(&compiled.stdout),
            String::from_utf8_lossy(&compiled.stderr)
        );
        let harness = scratch.0.join("scaffold_contract.c");
        std::fs::write(
            &harness,
            r#"#define RTE_CORE
#include "Rte_Process.h"
#include "Rte_Ingress.h"
#include <assert.h>
int main(void) {
    uint32 output = 99u;
    uint32 state = 17u;
    Dcm_DataElement_ApplicationValueType data = {1u, 2u, 3u, 4u};
    void (*scalar_server)(uint32, uint32 *, uint32 *) = &Process_Transform;
    Std_ReturnType (*array_server)(Dcm_DataElement_ApplicationValueType) = &Ingress_ReadData;
    scalar_server(23u, &output, &state);
    assert(array_server(data) == E_OK);
    assert(output == 0u);
    assert(state == 17u);
    assert((data[0] == 0u) && (data[1] == 0u) && (data[2] == 0u) && (data[3] == 0u));
    return 0;
}
"#,
        )
        .unwrap();
        let binary = tooling::native_binary(&scratch.0, "scaffold_contract");
        let mut compiler = tooling::c_compiler();
        tooling::project_includes(&mut compiler, &project);
        let compiled = compiler
            .args(["-std=c99", "-Wall", "-Wextra", "-Werror", "-pedantic"])
            .arg(project.join("app/Process/Process.c"))
            .arg(project.join("app/Ingress/Ingress.c"))
            .arg(project.join("app/Observe/Observe.c"))
            .arg(&harness)
            .arg("-o")
            .arg(&binary)
            .output()
            .unwrap();
        assert!(
            compiled.status.success(),
            "{}",
            String::from_utf8_lossy(&compiled.stderr)
        );
        assert!(
            std::process::Command::new(binary)
                .status()
                .unwrap()
                .success()
        );
    }
}

#[test]
fn generated_rte_unconnected_and_first_publication_preserve_values_and_outputs() {
    for (unconnected, never_received) in [(false, true), (true, true), (false, false)] {
        let mut sources = inputs();
        for file in ["process.arxml", "observe.arxml"]
            .into_iter()
            .filter(|_| never_received)
        {
            change(
                &mut sources,
                file,
                "<HANDLE-NEVER-RECEIVED>false</HANDLE-NEVER-RECEIVED>",
                "<HANDLE-NEVER-RECEIVED>true</HANDLE-NEVER-RECEIVED>",
            );
        }
        if !never_received {
            change(
                &mut sources,
                "ingress.arxml",
                "<HANDLE-NEVER-RECEIVED>true</HANDLE-NEVER-RECEIVED>",
                "<HANDLE-NEVER-RECEIVED>false</HANDLE-NEVER-RECEIVED>",
            );
        }
        if unconnected {
            for connector in ["IngressProcess", "IngressObserve", "Scalar"] {
                xml_edit(
                    &mut sources,
                    "composition.arxml",
                    |node| named(node, "ASSEMBLY-SW-CONNECTOR", connector),
                    |_| String::new(),
                );
            }
        }
        let plan = build(&sources).unwrap();
        let scratch = Scratch::new();
        for (path, bytes) in prepared_pipeline_files(&plan) {
            let path = scratch.0.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, bytes).unwrap();
        }
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let executable = tooling::native_binary(&scratch.0, "rte-consumer");
        let cpp = scratch.0.join("callback.cpp");
        std::fs::write(&cpp, "#include \"Rte_Com.h\"\nvoid callback_linkage(void);\nvoid callback_linkage(void) { void (*volatile received)(CbkHandleIdType) = Rte_COMCbk; void (*volatile expired)(CbkHandleIdType) = Rte_COMCbkRxTOut; (void)received; (void)expired; }\n").unwrap();
        let object = scratch.0.join("callback.o");
        let mut compiler = tooling::c_compiler();
        tooling::project_includes(&mut compiler, &scratch.0);
        let output = tooling::run_public_command(
            compiler
                .current_dir(&scratch.0)
                .args([
                    "-x",
                    "c++",
                    "-std=c++11",
                    "-Wall",
                    "-Wextra",
                    "-Werror",
                    "-pedantic",
                    "-Igenerated/include",
                    "-c",
                ])
                .arg(&cpp)
                .arg("-o")
                .arg(&object),
            &scratch.0,
            "cpp-callback-compile",
            std::time::Duration::from_secs(60),
        );
        assert!(output.status.success(), "{output:?}");
        let mut compiler = tooling::c_compiler();
        tooling::project_includes(&mut compiler, &scratch.0);
        compiler
            .current_dir(&scratch.0)
            .args([
                "-std=c99",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-pedantic",
                "-Igenerated/include",
                "-Iintegration/include",
                "-Ios/include",
            ])
            .arg("generated/src/Rte.c")
            .arg(root.join("core/tests/fixtures/bsw-contracts/rte_contract.c"));
        if unconnected {
            compiler.arg("-DUNCONNECTED_PORTS");
        }
        if !never_received {
            compiler.arg("-DHANDLE_NEVER_DISABLED");
        }
        compiler.arg(&object).arg("-o").arg(&executable);
        let output = tooling::run_public_command(
            &mut compiler,
            &scratch.0,
            "rte-consumer-compile",
            std::time::Duration::from_secs(60),
        );
        assert!(output.status.success(), "{output:?}");
        let output = tooling::run_public_command(
            &mut std::process::Command::new(executable),
            &scratch.0,
            "rte-consumer-run",
            std::time::Duration::from_secs(30),
        );
        assert!(output.status.success(), "{output:?}");
    }
}

#[test]
fn schm_headers_preserve_c_linkage_for_cpp_consumers() {
    let scratch = Scratch::new();
    for (path, bytes) in prepared_pipeline_files(&build(&inputs()).unwrap()) {
        let path = scratch.0.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }
    let headers = "#include \"SchM_Can.h\"\n#include \"SchM_Dcm.h\"\n#include \"SchM_BswM.h\"\n";
    let consumer = scratch.0.join("schm-consumer.cpp");
    let provider = scratch.0.join("schm-provider.c");
    std::fs::write(
        &consumer,
        format!("{headers}{headers}extern \"C\" int observed;\nint main() {{ Can_MainFunction_Read(); SchM_Enter_Dcm_DCM_STATE(); BswM_MainFunction(); return observed == 7 ? 0 : 1; }}\n"),
    )
    .unwrap();
    std::fs::write(
        &provider,
        format!("{headers}int observed;\nvoid Can_MainFunction_Read(void) {{ observed |= 1; }}\nvoid SchM_Enter_Dcm_DCM_STATE(void) {{ observed |= 2; }}\nvoid BswM_MainFunction(void) {{ observed |= 4; }}\n"),
    )
    .unwrap();
    let mut objects = Vec::new();
    for (source, language, standard) in [
        (&provider, "c", "-std=c99"),
        (&consumer, "c++", "-std=c++11"),
    ] {
        let object = source.with_extension("o");
        let mut compiler = tooling::c_compiler();
        tooling::project_includes(&mut compiler, &scratch.0);
        compiler
            .current_dir(&scratch.0)
            .args([
                "-x",
                language,
                standard,
                "-Wall",
                "-Wextra",
                "-Werror",
                "-pedantic",
                "-Igenerated/include",
                "-Iintegration/include",
                "-Ios/include",
                "-c",
            ])
            .arg(source)
            .arg("-o")
            .arg(&object);
        let output = tooling::run_public_command(
            &mut compiler,
            &scratch.0,
            "compile-schm-linkage",
            std::time::Duration::from_secs(60),
        );
        assert!(output.status.success(), "{output:?}");
        objects.push(object);
    }
    let executable = tooling::native_binary(&scratch.0, "schm-linkage");
    let mut compiler = tooling::c_compiler();
    // TSan C++ call cleanup requires the C++ personality runtime.
    compiler
        .args(&objects)
        .arg("-lstdc++")
        .arg("-o")
        .arg(&executable);
    let output = tooling::run_public_command(
        &mut compiler,
        &scratch.0,
        "link-schm-linkage",
        std::time::Duration::from_secs(60),
    );
    assert!(output.status.success(), "{output:?}");
    let output = tooling::run_public_command(
        &mut std::process::Command::new(executable),
        &scratch.0,
        "run-schm-linkage",
        std::time::Duration::from_secs(30),
    );
    assert!(output.status.success(), "{output:?}");
}

#[test]
fn application_headers_enforce_runnable_visibility_memmap_and_imported_releases() {
    // Verifies: SWS_Rte_01005, SWS_Rte_01006, SWS_Rte_02751, SWS_Rte_05078
    // Verifies: SWS_Rte_06713, SWS_Rte_07120, SWS_Rte_07124, SWS_Rte_07194
    // Verifies: SWS_Rte_07692, SWS_MemMap_00027, SWS_MemMap_00029
    let plan = build(&inputs()).unwrap();
    let scratch = Scratch::new();
    for (path, bytes) in prepared_pipeline_files(&plan) {
        let path = scratch.0.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }
    let check = |label: &str, source: &str, cpp: bool, accepted: bool, diagnostic: &str| {
        let path = scratch.0.join(format!("{label}.c"));
        std::fs::write(&path, source).unwrap();
        let mut compiler = tooling::c_compiler();
        tooling::project_includes(&mut compiler, &scratch.0);
        compiler
            .current_dir(&scratch.0)
            .args([
                "-x",
                if cpp { "c++" } else { "c" },
                if cpp { "-std=c++11" } else { "-std=c99" },
                "-Wall",
                "-Wextra",
                "-Werror",
                "-pedantic",
                "-fsyntax-only",
                "-Igenerated/include",
                "-Iintegration/include",
                "-Ios/include",
            ])
            .arg(&path);
        let output = tooling::run_public_command(
            &mut compiler,
            &scratch.0,
            label,
            std::time::Duration::from_secs(60),
        );
        assert_eq!(
            output.status.success(),
            accepted,
            "{label}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        if !accepted {
            assert!(
                String::from_utf8_lossy(&output.stderr).contains(diagnostic),
                "{label}: {}",
                String::from_utf8_lossy(&output.stderr)
            );
        }
    };
    // Verifies: SWS_MemMap_00003, SWS_MemMap_00007, SWS_MemMap_00011
    for (header, prefix, code_keyword, variable_keyword) in [
        ("Can_MemMap.h", "CAN", "CAN_SEC_CODE", "CAN_SEC_VAR_CLEARED"),
        (
            "BswM_MemMap.h",
            "BSWM",
            "BSWM_SEC_CODE",
            "BSWM_SEC_VAR_CLEARED",
        ),
        (
            "CanIf_MemMap.h",
            "CANIF",
            "CANIF_SEC_CODE",
            "CANIF_SEC_VAR_CLEARED",
        ),
        (
            "CanTp_MemMap.h",
            "CANTP",
            "CANTP_SEC_CODE",
            "CANTP_SEC_VAR_CLEARED",
        ),
        ("Com_MemMap.h", "COM", "COM_SEC_CODE", "COM_SEC_VAR_CLEARED"),
        (
            "ComM_MemMap.h",
            "COMM",
            "COMM_SEC_CODE",
            "COMM_SEC_VAR_CLEARED",
        ),
        ("Dcm_MemMap.h", "DCM", "DCM_SEC_CODE", "DCM_SEC_VAR_CLEARED"),
        ("Det_MemMap.h", "DET", "DET_SEC_CODE", "DET_SEC_VAR_CLEARED"),
        (
            "LSduR_MemMap.h",
            "LSDUR",
            "LSDUR_SEC_CODE",
            "LSDUR_SEC_VAR_CLEARED",
        ),
        (
            "PduR_MemMap.h",
            "PDUR",
            "PDUR_SEC_CODE",
            "PDUR_SEC_VAR_CLEARED",
        ),
        (
            "Ecu_HostBusSM_MemMap.h",
            "ECU_HOSTBUSSM",
            "ECU_HOSTBUSSM_SEC_CODE",
            "ECU_HOSTBUSSM_SEC_VAR_CLEARED",
        ),
        ("Os_MemMap.h", "OS", "OS_MEMMAP", "OS_MEMMAP"),
        (
            "Rte_MemMap.h",
            "RTE_Rte",
            "RTE_Rte_SEC_CODE",
            "RTE_Rte_SEC_VAR_CLEARED_UNSPECIFIED",
        ),
        (
            "Ingress_MemMap.h",
            "Ingress",
            "Ingress_SEC_CODE",
            "Ingress_SEC_VAR_CLEARED_UNSPECIFIED",
        ),
    ] {
        for cpp in [false, true] {
            check(
                &format!("memmap-{prefix}-paired-{cpp}"),
                &format!(
                    "#define {prefix}_START_SEC_CODE\n#include \"{header}\"\n\
                     {code_keyword} void mapping_code(void) {{}}\n\
                     #define {prefix}_STOP_SEC_CODE\n#include \"{header}\"\n\
                     #if defined({prefix}_START_SEC_CODE) || defined({prefix}_STOP_SEC_CODE) || defined({code_keyword})\n\
                     #error Code section was not consumed\n#endif\n\
                     #define {prefix}_START_SEC_VAR_CLEARED_UNSPECIFIED\n#include \"{header}\"\n\
                     {variable_keyword} int mapping_state;\n\
                     #define {prefix}_STOP_SEC_VAR_CLEARED_UNSPECIFIED\n#include \"{header}\"\n\
                     #if defined({prefix}_START_SEC_VAR_CLEARED_UNSPECIFIED) || defined({prefix}_STOP_SEC_VAR_CLEARED_UNSPECIFIED) || defined({variable_keyword})\n\
                     #error Variable section was not consumed\n#endif\n"
                ),
                cpp,
                true,
                "",
            );
            let diagnostic = format!(
                "{} requires exactly one supported marker",
                header.trim_end_matches(".h")
            );
            check(
                &format!("memmap-{prefix}-missing-{cpp}"),
                &format!("#include \"{header}\"\nint mapping_control;\n"),
                cpp,
                false,
                if prefix == "OS" {
                    "Unsupported or missing OS memory mapping marker"
                } else {
                    &diagnostic
                },
            );
            check(
                &format!("memmap-{prefix}-multiple-{cpp}"),
                &format!(
                    "#define {prefix}_START_SEC_CODE\n#define {prefix}_STOP_SEC_CODE\n\
                     #include \"{header}\"\nint mapping_control;\n"
                ),
                cpp,
                false,
                if prefix == "OS" {
                    "Conflicting OS memory mapping markers"
                } else {
                    &diagnostic
                },
            );
            if prefix == "DET" {
                check(
                    &format!("memmap-DET-thread-paired-{cpp}"),
                    "#define DET_START_SEC_VAR_CLEARED_8\n#include \"Det_MemMap.h\"\n\
                     __thread unsigned char mapping_thread_state DET_SEC_VAR_CLEARED_8;\n\
                     #define DET_STOP_SEC_VAR_CLEARED_8\n#include \"Det_MemMap.h\"\n\
                     #if defined(DET_START_SEC_VAR_CLEARED_8) || defined(DET_STOP_SEC_VAR_CLEARED_8) || defined(DET_SEC_VAR_CLEARED_8) || defined(DET_MEMMAP_TLS_ACTIVE)\n\
                     #error Thread section was not consumed\n#endif\n",
                    cpp,
                    true,
                    "",
                );
                for (mode, source, expected) in [
                    (
                        "thread-nested",
                        "#define DET_START_SEC_VAR_CLEARED_8\n#include \"Det_MemMap.h\"\n#define DET_START_SEC_CODE\n#include \"Det_MemMap.h\"\n",
                        "Nested Det memory section",
                    ),
                    (
                        "thread-mismatch",
                        "#define DET_START_SEC_VAR_CLEARED_8\n#include \"Det_MemMap.h\"\n#define DET_STOP_SEC_VAR_CLEARED_UNSPECIFIED\n#include \"Det_MemMap.h\"\n",
                        "Unmatched Det cleared-variable section",
                    ),
                    (
                        "thread-unmatched",
                        "#define DET_STOP_SEC_VAR_CLEARED_8\n#include \"Det_MemMap.h\"\n",
                        "Unmatched Det thread-variable section",
                    ),
                    (
                        "thread-multiple",
                        "#define DET_START_SEC_VAR_CLEARED_8\n#define DET_START_SEC_CODE\n#include \"Det_MemMap.h\"\n",
                        "Det_MemMap requires exactly one supported marker",
                    ),
                ] {
                    check(
                        &format!("memmap-DET-{mode}-{cpp}"),
                        source,
                        cpp,
                        false,
                        expected,
                    );
                }
            }
        }
    }
    for cpp in [false, true] {
        check(
            if cpp { "cpp-contract" } else { "c-contract" },
            "#define RTE_RUNNABLEAPI_Periodic\n#include \"Rte_Ingress.h\"\n#ifndef Rte_Read_RxValue_Value\n#error Missing runnable read\n#endif\n#if Rte_InitValue_RxValue_Value != 0UL\n#error Wrong initial value\n#endif\nvoid (*entry)(void) = RTE_RUNNABLE_Periodic;\nRte_Instance instance(void);\nRte_Instance instance(void) { return Rte_Inst_Ingress; }\n",
            cpp,
            true,
            "",
        );
    }
    for cpp in [false, true] {
        check(
            if cpp {
                "cpp-data-handle-types"
            } else {
                "c-data-handle-types"
            },
            "#include \"Rte_DataHandleType.h\"\nDcm_DataElement_ApplicationValueType data;\n",
            cpp,
            true,
            "",
        );
        check(
            if cpp {
                "cpp-mode-types"
            } else {
                "c-mode-types"
            },
            "#include \"SchM_Dcm_Type.h\"\nRte_ModeType_DcmDiagnosticSessionControl session = RTE_MODE_DcmDiagnosticSessionControl_DCM_DEFAULT_SESSION;\nRte_ModeType_DcmAuthenticationState_Physical authentication = RTE_MODE_DcmAuthenticationState_Physical_DCM_DEAUTHENTICATED;\n#if RTE_TRANSITION_DcmDiagnosticSessionControl != 255u\n#error Wrong transition\n#endif\n",
            cpp,
            true,
            "",
        );
    }
    check(
        "cpp-module-interlinks",
        "#include \"SchM_Can.h\"\n#include \"SchM_CanIf.h\"\n#include \"SchM_CanTp.h\"\n#include \"SchM_Com.h\"\n#include \"SchM_ComM.h\"\n#include \"SchM_BswM.h\"\n#include \"SchM_Dcm.h\"\n#include \"SchM_Det.h\"\n#include \"SchM_PduR.h\"\n#include \"SchM_LSduR.h\"\n#if defined(COM_START_SEC_CODE) || defined(COM_STOP_SEC_CODE) || defined(Com_START_SEC_CODE) || defined(Com_STOP_SEC_CODE) || defined(DCM_START_SEC_CODE) || defined(DCM_STOP_SEC_CODE) || defined(Dcm_START_SEC_CODE) || defined(Dcm_STOP_SEC_CODE)\n#error Unconsumed module section marker\n#endif\n",
        true,
        true,
        "",
    );
    check(
        "multiple-app-headers",
        "#include \"Rte_Ingress.h\"\n#include \"Rte_Process.h\"\n",
        false,
        false,
        "Multiple application header",
    );
    check(
        "shared-cds-object",
        "#include \"Rte_Ingress.h\"\nconst Rte_CDS_Ingress *storage = &Rte_Instance_Ingress;\n",
        false,
        true,
        "",
    );
    check(
        "unselected-runnable-api",
        "#define RTE_RUNNABLEAPI_ServerReadData\n#include \"Rte_Ingress.h\"\nStd_ReturnType (*hidden)(uint32 *) = Rte_Read_Ingress_RxValue_Value;\n",
        false,
        false,
        "Rte_Read_Ingress_RxValue_Value",
    );
    for (label, source, error) in [
        (
            "unknown-swc-section",
            "#define Ingress_START_SEC_UNKNOWN\n#include \"Ingress_MemMap.h\"\n",
            "Unknown SWC memory section",
        ),
        (
            "unmatched-swc-section",
            "#define Ingress_STOP_SEC_CODE\n#include \"Ingress_MemMap.h\"\n",
            "Unmatched SWC memory section",
        ),
        (
            "nested-swc-section",
            "#define Ingress_START_SEC_CODE\n#include \"Ingress_MemMap.h\"\n#define Ingress_START_SEC_VAR_CLEARED_UNSPECIFIED\n#include \"Ingress_MemMap.h\"\n",
            "Nested SWC memory section",
        ),
        (
            "unknown-rte-section",
            "#define RTE_Ingress_START_SEC_UNKNOWN\n#include \"Rte_MemMap.h\"\n",
            "Unknown RTE memory section",
        ),
    ] {
        check(label, source, false, false, error);
    }
    for (header, prefix) in [
        ("bsw/comm/Com/include/Com_Version.h", "COM"),
        ("os/include/Os_Version.h", "OS"),
        ("common/include/Std_Types.h", "STD_TYPES"),
        ("common/include/Platform_Types.h", "PLATFORM"),
        ("common/include/ComStack_Version.h", "COMSTACKTYPE"),
    ] {
        let path = scratch.0.join(header);
        let original = std::fs::read_to_string(&path).unwrap();
        let token = original
            .lines()
            .find(|line| {
                line.split_whitespace().nth(1)
                    == Some(&format!("{prefix}_AR_RELEASE_MINOR_VERSION"))
            })
            .unwrap()
            .to_owned();
        assert!(original.contains(&token));
        std::fs::write(&path, original.replace(&token, &token.replace("10U", "9U"))).unwrap();
        check(
            &format!("wrong-release-{prefix}"),
            "#include \"generated/src/Rte.c\"\n",
            false,
            false,
            "Incompatible",
        );
        std::fs::write(path, original).unwrap();
    }
}

#[test]
fn bsw_description_native_widths_and_added_api_signatures_match_public_headers() {
    let plan = build(&inputs()).unwrap();
    let files = prepared_pipeline_files_for_target(&plan, tooling::native_target());
    let scratch = Scratch::new();
    for (path, bytes) in &files {
        let target = scratch.0.join(path);
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(target, bytes).unwrap();
    }
    let description = files
        .iter()
        .find(|(path, _)| path == "generated/descriptions/Host_Implementation.arxml")
        .unwrap();
    let document =
        roxmltree::Document::parse(std::str::from_utf8(&description.1).unwrap()).unwrap();
    let mut consumer = String::from(
        r#"#include <limits.h>
#include "Arti.h"
#include "Os.h"
#include "Can.h"
#include "CanIf.h"
#include "CanTp.h"
#include "Com.h"
#include "ComM.h"
#include "Dcm.h"
#include "PduR.h"
#include "LSduR.h"
void (*can_disable)(uint8) = Can_DisableControllerInterrupts;
Std_ReturnType (*canif_count)(uint8, uint8 *) = CanIf_GetControllerRxErrorCounter;
Std_ReturnType (*cancel_tx)(PduIdType) = CanTp_CancelTransmit;
uint8 (*invalidate)(Com_SignalIdType) = Com_InvalidateSignal;
Std_ReturnType (*request_mode)(ComM_UserHandleType, ComM_ModeType) = ComM_RequestComMode;
Std_ReturnType (*security_level)(Dcm_SecLevelType *) = Dcm_GetSecurityLevel;
void (*disable_route)(PduR_RoutingPathGroupIdType, boolean) = PduR_DisableRouting;
LSduR_PBConfigIdType (*routing_configuration)(void) = LSduR_GetConfigurationId;
"#,
    );
    for (index, native) in [
        "Arti_AddressCaptureType",
        "AlarmBaseRefType",
        "TaskRefType",
        "Com_StatusType",
        "ComM_InitStatusType *",
        "ComM_UserHandleType",
        "PduR_PBConfigIdType",
        "Dcm_SecLevelType *",
    ]
    .into_iter()
    .enumerate()
    {
        let base = document
            .descendants()
            .find(|node| {
                node.has_tag_name("SW-BASE-TYPE")
                    && node.children().any(|child| {
                        child.has_tag_name("NATIVE-DECLARATION") && child.text() == Some(native)
                    })
            })
            .unwrap_or_else(|| panic!("missing {native}"));
        let bits = base
            .children()
            .find(|node| node.has_tag_name("BASE-TYPE-SIZE"))
            .unwrap()
            .text()
            .unwrap()
            .parse::<u32>()
            .unwrap();
        consumer.push_str(&format!(
            "typedef char width_{index}[(sizeof({native}) * CHAR_BIT == {bits}u) ? 1 : -1];\n"
        ));
    }
    std::fs::write(scratch.0.join("consumer.c"), consumer).unwrap();
    let mut compiler = tooling::c_compiler();
    compiler.current_dir(&scratch.0).args([
        "-std=c99",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-pedantic",
        "-c",
        "consumer.c",
        "-o",
        "consumer.o",
    ]);
    let target: serde_json::Value =
        serde_json::from_slice(&std::fs::read(scratch.0.join("target.json")).unwrap()).unwrap();
    for path in target["includePaths"].as_array().unwrap() {
        compiler.arg("-I").arg(path.as_str().unwrap());
    }
    let output = tooling::run_public_command(
        &mut compiler,
        &scratch.0,
        "bsw-description-consumer",
        std::time::Duration::from_secs(60),
    );
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

#[test]
fn bsw_function_declarations_preserve_configured_code_placement() {
    // Verifies: SWS_MemMap_00003, SWS_MemMap_00018
    // The probe reads raw declarations, including the extended COM entry point.
    let mut sources = inputs();
    parameter(&mut sources, "Transmit", "ComMinimumDelayTime", "0.001");
    let plan = build(&sources).unwrap();
    let files = prepared_pipeline_files(&plan);
    let scratch = Scratch::new();
    for (path, bytes) in &files {
        let path = scratch.0.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }
    for (header, module) in [
        ("Ecu_HostBusSM.h", "Ecu_HostBusSM"),
        ("BswM.h", "BswM"),
        ("BswM_ComM.h", "BswM"),
        ("CanIf.h", "CanIf"),
        ("CanTp.h", "CanTp"),
        ("Com.h", "Com"),
        ("ComM.h", "ComM"),
        ("ComM_BswM.h", "ComM"),
        ("ComM_Dcm.h", "ComM"),
        ("ComM_EcuM.h", "ComM"),
        ("Dcm.h", "Dcm"),
        ("Dcm_ComM.h", "Dcm"),
        ("Det.h", "Det"),
        ("LSduR.h", "LSduR"),
        ("LSduR_CanIf.h", "LSduR"),
        ("LSduR_CanTp.h", "LSduR"),
        ("LSduR_PduR.h", "LSduR"),
        ("PduR.h", "PduR"),
        ("PduR_CanIf.h", "PduR"),
        ("PduR_CanTp.h", "PduR"),
        ("PduR_Com.h", "PduR"),
        ("PduR_Dcm.h", "PduR"),
        ("Can_Internal.h", "Can"),
        ("CanTp_Internal.h", "CanTp"),
        ("Com_Internal.h", "Com"),
        ("ComM_Internal.h", "ComM"),
        ("Det_Platform.h", "Det"),
        ("Crc.h", "Crc"),
        ("E2E.h", "E2E"),
        ("Fee.h", "Fee"),
        ("NvM.h", "NvM"),
        ("SchM_BswM.h", "BswM"),
        ("SchM_Can.h", "Can"),
        ("SchM_CanIf.h", "CanIf"),
        ("SchM_CanTp.h", "CanTp"),
        ("SchM_Com.h", "Com"),
        ("SchM_ComM.h", "ComM"),
        ("SchM_Dcm.h", "Dcm"),
        ("SchM_Det.h", "Det"),
        ("SchM_LSduR.h", "LSduR"),
        ("SchM_PduR.h", "PduR"),
    ] {
        let directory = scratch.0.join(header);
        std::fs::create_dir(&directory).unwrap();
        let (_, bytes) = files
            .iter()
            .find(|(path, _)| path.ends_with(&format!("/{header}")))
            .unwrap();
        std::fs::write(directory.join(header), bytes).unwrap();
        let map_name = format!("{module}_MemMap.h");
        let (_, map) = files
            .iter()
            .find(|(path, _)| path.ends_with(&format!("/{map_name}")))
            .unwrap();
        let map = std::str::from_utf8(map).unwrap();
        assert!(map.contains("MEMMAP_CODE(\".text\")"));
        std::fs::write(
            directory.join(map_name),
            map.replace(
                "MEMMAP_CODE(\".text\")",
                "MEMMAP_CODE(\".text.header_contract\")",
            ),
        )
        .unwrap();
        if header.starts_with("SchM_") {
            let (_, map) = files
                .iter()
                .find(|(path, _)| path.ends_with("/Rte_MemMap.h"))
                .unwrap();
            std::fs::write(
                directory.join("Rte_MemMap.h"),
                std::str::from_utf8(map)
                    .unwrap()
                    .replace("\".rte_code\"", "\".text.header_contract\""),
            )
            .unwrap();
        }
        let prefix = format!("{}_SEC_CODE ", module.to_uppercase());
        let mut source = format!(
            "#include \"{header}\"\n#include \"{header}\"\n#if defined({}_SEC_CODE)\n#error Header code section was not consumed\n#endif\n",
            module.to_uppercase()
        );
        let mut symbols = Vec::new();
        let mut declaration = String::new();
        for line in std::str::from_utf8(bytes).unwrap().lines() {
            let function = line.split_once('(').is_some_and(|(head, _)| {
                head.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
                    && !head.starts_with("typedef ")
                    && head.split_whitespace().count() >= 2
                    && head
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || b" _*".contains(&byte))
            });
            if function
                || line.starts_with("SCHM_CAN_LINKAGE ")
                || line.starts_with("SCHM_DCM_LINKAGE ")
                || line.starts_with("SCHM_BSWM_LINKAGE ")
                || line.starts_with(&prefix)
                || line.starts_with(&format!("RTE_{module}_SEC_CODE "))
                || line.starts_with("RTE_Rte_SEC_CODE ")
                || line.starts_with("RTE_SEC_CODE ")
                || !declaration.is_empty()
            {
                declaration.push_str(line.trim());
                declaration.push(' ');
                if declaration.contains(';') {
                    let prototype = declaration
                        .trim()
                        .trim_start_matches("SCHM_CAN_LINKAGE ")
                        .trim_start_matches("SCHM_DCM_LINKAGE ")
                        .trim_start_matches("SCHM_BSWM_LINKAGE ");
                    let prototype = prototype
                        .strip_prefix(&prefix)
                        .unwrap_or(prototype)
                        .trim_start_matches(&format!("RTE_{module}_SEC_CODE "))
                        .trim_start_matches("RTE_Rte_SEC_CODE ")
                        .trim_start_matches("RTE_SEC_CODE ")
                        .trim_end_matches(';');
                    let (head, arguments) = prototype.split_once('(').unwrap();
                    let symbol = head.split_whitespace().last().unwrap();
                    symbols.push(symbol.to_owned());
                    source.push_str(prototype);
                    source.push_str(" { ");
                    for argument in arguments.trim_end_matches(')').split(',') {
                        if argument.trim() != "void" {
                            let argument = argument.split('[').next().unwrap();
                            let name = argument
                                .rsplit(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                                .find(|word| !word.is_empty())
                                .unwrap();
                            source.push_str(&format!("(void){name}; "));
                        }
                    }
                    source.push_str("__builtin_trap(); }\n");
                    declaration.clear();
                }
            }
        }
        if header == "SchM_Dcm.h" {
            for symbol in [
                "SchM_Switch_Dcm_DcmDiagnosticSessionControl",
                "SchM_Mode_Dcm_DcmDiagnosticSessionControl",
            ] {
                assert!(
                    symbols.iter().any(|found| found == symbol),
                    "{header}: missing {symbol}"
                );
            }
        }
        assert!(!symbols.is_empty(), "{header}");
        std::fs::write(directory.join("consumer.c"), source).unwrap();
        let object = directory.join("consumer.o");
        let mut compiler = tooling::c_compiler();
        tooling::project_includes(&mut compiler, &scratch.0);
        compiler.current_dir(&directory).args([
            "-std=c99",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-pedantic",
        ]);
        for include in [
            "generated/include",
            "common/include",
            "integration/include",
            "os/include",
        ] {
            compiler.arg("-I").arg(scratch.0.join(include));
        }
        compiler.args(["-c", "consumer.c", "-o"]).arg(&object);
        let output = tooling::run_public_command(
            &mut compiler,
            &directory,
            "compile-header-placement",
            std::time::Duration::from_secs(30),
        );
        assert!(
            output.status.success(),
            "{header}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        let sections = tooling::symbol_sections(&tooling::execution_settings().objdump, &object);
        for symbol in symbols {
            assert!(
                sections
                    .iter()
                    .any(|(name, section)| name == &symbol && section == ".text.header_contract"),
                "{header}: {symbol}: {sections:?}"
            );
        }
    }

    // The OS service has ordinary provider prototypes followed by always-inline clients.
    let directory = scratch.0.join("os-service-provider");
    std::fs::create_dir(&directory).unwrap();
    for name in ["Rte_Os.h", "Rte_MemMap.h"] {
        let (_, bytes) = files
            .iter()
            .find(|(path, _)| path.ends_with(&format!("/{name}")))
            .unwrap();
        let text = std::str::from_utf8(bytes).unwrap();
        std::fs::write(
            directory.join(name),
            text.replace("\".rte_code\"", "\".text.header_contract\""),
        )
        .unwrap();
    }
    std::fs::write(
        directory.join("consumer.c"),
        r#"#include "Rte_Os.h"
#include "Rte_Os.h"
#ifdef RTE_Rte_SEC_CODE
#error Header code section was not consumed
#endif
StatusType OsService_SystemCounter_GetCounterValue(CounterType CounterID,
                                                   TimeInMicrosecondsType *Value)
{ (void)CounterID; (void)Value; return E_OK; }
StatusType OsService_SystemCounter_GetElapsedValue(CounterType CounterID,
                                                   TimeInMicrosecondsType *Value,
                                                   TimeInMicrosecondsType *ElapsedValue)
{ (void)CounterID; (void)Value; (void)ElapsedValue; return E_OK; }
"#,
    )
    .unwrap();
    let object = directory.join("consumer.o");
    let mut compiler = tooling::c_compiler();
    tooling::project_includes(&mut compiler, &scratch.0);
    compiler
        .current_dir(&directory)
        .args(["-std=c99", "-Wall", "-Wextra", "-Werror", "-pedantic"]);
    for include in [
        "generated/include",
        "common/include",
        "integration/include",
        "os/include",
    ] {
        compiler.arg("-I").arg(scratch.0.join(include));
    }
    let output = tooling::run_public_command(
        compiler.args(["-c", "consumer.c", "-o"]).arg(&object),
        &directory,
        "os-service-provider-placement",
        std::time::Duration::from_secs(30),
    );
    assert!(output.status.success(), "Rte_Os.h: {output:?}");
    let sections = tooling::symbol_sections(&tooling::execution_settings().objdump, &object);
    for symbol in [
        "OsService_SystemCounter_GetCounterValue",
        "OsService_SystemCounter_GetElapsedValue",
    ] {
        assert!(
            sections
                .iter()
                .any(|(name, section)| name == symbol && section == ".text.header_contract"),
            "Rte_Os.h: {symbol}: {sections:?}"
        );
    }
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
#[test]
fn component_application_definitions_preserve_configured_sections() {
    // Verifies: SWS_MemMap_00003, SWS_MemMap_00018.
    let check_layout = |source: &str, component: &str, class: &str, names: &[&str]| {
        let start =
            format!("#define {component}_START_SEC_{class}\n#include \"{component}_MemMap.h\"\n");
        let stop =
            format!("#define {component}_STOP_SEC_{class}\n#include \"{component}_MemMap.h\"");
        let bodies = source
            .split(&start)
            .skip(1)
            .map(|tail| {
                tail.split_once(&stop)
                    .map(|(body, _)| body)
                    .ok_or_else(|| format!("{component}: missing complete {class} STOP/include"))
            })
            .collect::<Result<Vec<_>, _>>()?;
        for name in names {
            if !bodies.iter().any(|body| body.contains(*name)) {
                return Err(format!("{component}: unmapped {name}"));
            }
        }
        if bodies
            .iter()
            .any(|body| body.lines().any(|line| line.trim_start().starts_with('#')))
        {
            return Err(format!("{component}: preprocessing inside {class}"));
        }
        Ok(())
    };
    let plan = build(&inputs()).unwrap();
    let scratch = Scratch::new();
    for (path, bytes) in prepared_pipeline_files_for_target(&plan, tooling::native_target()) {
        let path = scratch.0.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }
    for (component, objects, functions) in [
        (
            "Ingress",
            &["ingress_committed"][..],
            &["Ingress_Periodic", "Ingress_ReadData"][..],
        ),
        (
            "Process",
            &["process_committed"][..],
            &["Process_Periodic", "Process_Transform"][..],
        ),
        ("Observe", &[][..], &["Observe_Periodic"][..]),
    ] {
        let source_path = scratch.0.join(format!("app/{component}/{component}.c"));
        let source = std::fs::read_to_string(&source_path).unwrap();
        for (class, names) in [("VAR_CLEARED_UNSPECIFIED", objects), ("CODE", functions)] {
            check_layout(&source, component, class, names)
                .unwrap_or_else(|error| panic!("{error}"));
        }
        let map_path = scratch
            .0
            .join(format!("generated/include/{component}_MemMap.h"));
        let map = std::fs::read_to_string(&map_path).unwrap();
        assert!(
            map.contains("MEMMAP_DATA(\".bss\")") && map.contains("MEMMAP_CODE(\".rte_code\")")
        );
        std::fs::write(
            map_path,
            map.replace("\".bss\"", "\".bss.application_contract\"")
                .replace("\".rte_code\"", "\".text.application_contract\""),
        )
        .unwrap();
        let compile = |input: &Path, object: &Path| {
            let mut compiler = tooling::c_compiler();
            tooling::project_includes(&mut compiler, &scratch.0);
            compiler.current_dir(&scratch.0).args([
                "-std=c99",
                "-O0",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-pedantic",
            ]);
            for include in [
                "generated/include",
                "common/include",
                "integration/include",
                "os/include",
            ] {
                compiler.arg("-I").arg(scratch.0.join(include));
            }
            tooling::run_public_command(
                compiler.arg("-c").arg(input).arg("-o").arg(object),
                &scratch.0,
                "component-application-placement",
                std::time::Duration::from_secs(30),
            )
        };
        let object = scratch.0.join(format!("{component}.o"));
        let output = compile(&source_path, &object);
        assert!(output.status.success(), "{component}: {output:?}");
        let sections = tooling::symbol_sections(&tooling::execution_settings().objdump, &object);
        if objects.is_empty() {
            assert!(
                !sections
                    .iter()
                    .any(|(_, section)| section == ".bss.application_contract"),
                "{component}: scratch outputs must not allocate persistent mapped storage: {sections:?}"
            );
        }
        for (names, section) in [
            (objects, ".bss.application_contract"),
            (functions, ".text.application_contract"),
        ] {
            for symbol in names {
                assert!(
                    sections
                        .iter()
                        .any(|(name, found)| name == *symbol && found == section),
                    "{component}: {symbol} not in {section}: {sections:?}"
                );
            }
        }
        let include = format!("#include \"{component}_MemMap.h\"\n");
        let last = source.rfind(&include).unwrap();
        assert!(source[..last].ends_with(&format!("#define {component}_STOP_SEC_CODE\n")));
        let mut missing_stop = source.clone();
        missing_stop.replace_range(last..last + include.len(), "");
        let input = source_path.with_file_name(format!("{component}-missing-stop.c"));
        std::fs::write(&input, &missing_stop).unwrap();
        let object = scratch.0.join(format!("{component}-missing-stop.o"));
        let output = compile(&input, &object);
        assert!(
            output.status.success(),
            "{component}: missing STOP include: {output:?}"
        );
        let problem = check_layout(&missing_stop, component, "CODE", functions);
        assert_eq!(
            problem,
            Err(format!("{component}: missing complete CODE STOP/include"))
        );
        println!(
            "{component}: missing STOP include compiled successfully; exact structure rejection"
        );
    }
}

#[test]
fn typed_port_arguments_and_errors_reach_real_servers_and_kill_behavior_mutations() {
    for unconnected in [false, true] {
        let mut sources = typed_operation_inputs();
        if unconnected {
            xml_edit(
                &mut sources,
                "composition.arxml",
                |node| named(node, "ASSEMBLY-SW-CONNECTOR", "OtherScalar"),
                |_| String::new(),
            );
        }
        let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:?}"));
        let scratch = Scratch::new();
        for (path, bytes) in prepared_typed_pipeline(&plan, tooling::native_target()).into_files() {
            let path = scratch.0.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, bytes).unwrap();
        }
        let path = scratch.0.join("generated/src/Rte.c");
        let original = std::fs::read_to_string(&path).unwrap();
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let mut variants = vec![("normal", original.clone(), true)];
        if !unconnected {
            for (name, before, after) in [
                (
                    "omitted-implicit-value",
                    "(uint8)1U, (uint8)29U",
                    "(uint8)0U, (uint8)29U",
                ),
                (
                    "reordered-implicit-values",
                    "(uint8)0U, (uint8)13U",
                    "(uint8)13U, (uint8)0U",
                ),
                (
                    "fixed-implicit-values",
                    "(uint8)1U, (uint8)29U",
                    "(uint8)0U, (uint8)13U",
                ),
                (
                    "discarded-return",
                    "return Process_Transform((uint8)0U, (uint8)13U, Input, Output, State);",
                    "(void)Process_Transform((uint8)0U, (uint8)13U, Input, Output, State);\n\
                        \x20   return E_OK;",
                ),
                (
                    "stopped-output-write",
                    "return RTE_E_COM_STOPPED;",
                    "*Output = 0U;\n        return RTE_E_COM_STOPPED;",
                ),
            ] {
                let start = original
                    .find("Rte_Call_Observe_ResultService_Transform(")
                    .unwrap();
                let body = original[start..].find("\n}").unwrap() + start + 2;
                let other_start = original
                    .find("Rte_Call_Observe_OtherService_Transform(")
                    .unwrap();
                let other_body = original[other_start..].find("\n}").unwrap() + other_start + 2;
                let range = if matches!(name, "fixed-implicit-values" | "omitted-implicit-value") {
                    other_start..other_body
                } else {
                    start..body
                };
                let selected = &original[range.clone()];
                assert_eq!(selected.matches(before).count(), 1, "{name}");
                let mut mutated = original.clone();
                mutated.replace_range(range, &selected.replace(before, after));
                variants.push((name, mutated, false));
            }
        }
        if unconnected {
            let start = original
                .find("Rte_Call_Observe_OtherService_Transform(")
                .unwrap();
            let end = original[start..].find("\n}").unwrap() + start + 2;
            let selected = &original[start..end];
            assert_eq!(selected.matches("return RTE_E_UNCONNECTED;").count(), 1);
            let mut mutated = original.clone();
            mutated.replace_range(
                start..end,
                &selected.replace(
                    "return RTE_E_UNCONNECTED;",
                    "*Output = 0U;\n    return RTE_E_UNCONNECTED;",
                ),
            );
            variants.push(("unconnected-output-write", mutated, false));
        }
        for (name, source, success) in variants {
            std::fs::write(&path, source).unwrap();
            let executable = tooling::native_binary(&scratch.0, name);
            let mut compiler = tooling::c_compiler();
            tooling::project_includes(&mut compiler, &scratch.0);
            compiler
                .current_dir(&scratch.0)
                .args(["-std=c99", "-Wall", "-Wextra", "-Werror", "-pedantic"])
                .arg("generated/src/Rte.c")
                .arg(root.join("core/tests/fixtures/bsw-contracts/rte_typed_contract.c"));
            if unconnected {
                compiler.arg("-DUNCONNECTED_PORTS");
            }
            compiler.arg("-o").arg(&executable);
            let output = tooling::run_public_command(
                &mut compiler,
                &scratch.0,
                &format!("{name}-compile"),
                std::time::Duration::from_secs(60),
            );
            assert!(output.status.success(), "{name}: {output:?}");
            let output = tooling::run_public_command(
                &mut std::process::Command::new(executable),
                &scratch.0,
                &format!("{name}-run"),
                std::time::Duration::from_secs(30),
            );
            assert_eq!(output.status.success(), success, "{name}: {output:?}");
        }
    }
}

#[test]
fn synchronized_modes_execute_shared_state_and_reject_storage_mutations() {
    // Verifies: SWS_Rte_07532, SWS_Rte_07535, SWS_Rte_02628, SWS_Rte_02629
    run_synchronized_mode_consumer(false);
    run_synchronized_mode_consumer(true);
}

fn run_synchronized_mode_consumer(swc_managed: bool) {
    let sources = if swc_managed {
        swc_managed_mode_inputs()
    } else {
        mode_binding_inputs()
    };
    let plan = build(&sources).unwrap_or_else(|issues| panic!("{issues:#?}"));
    let scratch = Scratch::new();
    for (path, bytes) in prepared_pipeline_files_for_target(&plan, tooling::native_target()) {
        let path = scratch.0.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }
    let composition = plan.description().composition.as_ref().unwrap();
    let primary = composition
        .mode_machines
        .iter()
        .find(|machine| machine.switch_symbol == "SchM_Switch_ComM_Primary")
        .unwrap();
    let secondary = composition
        .mode_machines
        .iter()
        .find(|machine| machine.switch_symbol == "SchM_Switch_ComM_Secondary")
        .unwrap();
    let schm = scratch.0.join("generated/src/SchM_Main.c");
    let rte = scratch.0.join("generated/src/Rte.c");
    let original = std::fs::read_to_string(&schm).unwrap();
    let original_rte = std::fs::read_to_string(&rte).unwrap();
    std::fs::copy(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/bsw-contracts/rte_mode_contract.c"),
        scratch.0.join("rte_mode_contract.c"),
    )
    .unwrap();
    let assignment = format!("{} = mode;", primary.variable);
    assert_eq!(original.matches(&assignment).count(), 1);
    let receiver = "return SchM_Mode_ComM_Primary();";
    assert_eq!(original_rte.matches(receiver).count(), 2);
    for (name, source, rte_source, success) in [
        ("normal", original.clone(), original_rte.clone(), true),
        (
            "missing-shared-write",
            original.replace(&assignment, "(void)mode;"),
            original_rte.clone(),
            false,
        ),
        (
            "private-receiver-copy",
            original.clone(),
            original_rte.replacen(
                receiver,
                "static Rte_ModeType_PowerState private_mode = 3u;\n    return private_mode;",
                1,
            ),
            false,
        ),
        (
            "mixed-publishers",
            original.clone(),
            original_rte.replacen("return SchM_Mode_ComM_Secondary();", receiver, 1),
            false,
        ),
    ] {
        std::fs::write(&schm, source).unwrap();
        std::fs::write(&rte, rte_source).unwrap();
        let executable = tooling::native_binary(&scratch.0, name);
        let mut compiler = tooling::c_compiler();
        tooling::project_includes(&mut compiler, &scratch.0);
        compiler
            .current_dir(&scratch.0)
            .args([
                "-std=c99",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-pedantic",
                "-ffunction-sections",
                "-fdata-sections",
                "generated/src/Rte.c",
                "generated/src/SchM_Main.c",
                "integration/src/Can_HostLock.c",
                "app/Ingress/Ingress.c",
                "app/Process/Process.c",
            ])
            .arg("rte_mode_contract.c")
            .arg("-Wl,--gc-sections");
        if swc_managed {
            compiler.arg("-DSWC_MODE_PUBLISHER");
        }
        if cfg!(target_os = "linux") {
            compiler.arg("-pthread");
        }
        compiler.arg("-o").arg(&executable);
        let output = tooling::run_public_command(
            &mut compiler,
            &scratch.0,
            &format!("{name}-compile"),
            std::time::Duration::from_secs(60),
        );
        assert!(output.status.success(), "{name}: {output:?}");
        let output = tooling::run_public_command(
            &mut std::process::Command::new(executable),
            &scratch.0,
            &format!("{name}-run"),
            std::time::Duration::from_secs(30),
        );
        assert_eq!(output.status.success(), success, "{name}: {output:?}");
    }
    assert_ne!(primary.variable, secondary.variable);
}

#[test]
fn dcm_services_call_real_apis_and_preserve_outputs() {
    let plan = build(&dcm_service_inputs()).unwrap_or_else(|issues| panic!("{issues:?}"));
    let scratch = Scratch::new();
    write_files(
        &scratch.0,
        &prepared_pipeline_files_for_target(&plan, tooling::native_target()),
    );
    let constants = scratch.0.join("service-errors.c");
    std::fs::write(
        &constants,
        r#"#include "Rte_DcmService.h"
#ifndef RTE_E_DCMServices_E_OK
#error "DCMServices E_OK is required"
#endif
#if RTE_E_DCMServices_E_OK != 0U || RTE_E_DCMServices_E_NOT_OK != 1U
#error "DCMServices application error contract"
#endif
int service_errors(void);
int service_errors(void) { return RTE_E_DCMServices_E_NOT_OK; }
"#,
    )
    .unwrap();
    let mut compiler = tooling::c_compiler();
    tooling::project_includes(&mut compiler, &scratch.0);
    compiler
        .args(["-std=c99", "-Wall", "-Wextra", "-Werror", "-pedantic", "-c"])
        .arg(&constants)
        .arg("-o")
        .arg(scratch.0.join("service-errors.o"));
    let output = tooling::run_public_command(
        &mut compiler,
        &scratch.0,
        "service-errors-compile",
        std::time::Duration::from_secs(60),
    );
    assert!(output.status.success(), "{output:?}");
    let rte = scratch.0.join("generated/src/Rte.c");
    let original = std::fs::read_to_string(&rte).unwrap();
    for mutation in [
        None,
        Some("GetSecurityLevel"),
        Some("GetSesCtrlType"),
        Some("ResetToDefaultSession"),
        Some("SetActiveDiagnostic"),
    ] {
        let label = mutation.unwrap_or("normal");
        let source = if let Some(operation) = mutation {
            let prefix = format!("return Dcm_{operation}(");
            let start = original.find(&prefix).unwrap();
            let end = start + original[start..].find(';').unwrap() + 1;
            let ignored = match operation {
                "GetSecurityLevel" => "(void)SecLevel; ",
                "GetSesCtrlType" => "(void)SesCtrlType; ",
                "SetActiveDiagnostic" => "(void)active; ",
                _ => "",
            };
            format!(
                "{}{ignored}return E_OK;{}",
                &original[..start],
                &original[end..]
            )
        } else {
            original.clone()
        };
        std::fs::write(&rte, source).unwrap();
        let executable = tooling::native_binary(&scratch.0, label);
        let mut compiler = tooling::c_compiler();
        tooling::project_includes(&mut compiler, &scratch.0);
        compiler
            .current_dir(&scratch.0)
            .args([
                "-std=c99",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-pedantic",
                "-ffunction-sections",
                "-fdata-sections",
            ])
            .args([
                "generated/src/Rte.c",
                "bsw/diag/Dcm/src/Dcm.c",
                "integration/src/SchM_Diagnostic_Host.c",
                "integration/src/Can_HostLock.c",
            ])
            .arg(
                Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("tests/fixtures/bsw-contracts/rte_dcm_contract.c"),
            )
            .arg("-Wl,--gc-sections");
        if cfg!(target_os = "linux") {
            compiler.arg("-pthread");
        }
        compiler.arg("-o").arg(&executable);
        let output = tooling::run_public_command(
            &mut compiler,
            &scratch.0,
            &format!("{label}-compile"),
            std::time::Duration::from_secs(60),
        );
        assert!(output.status.success(), "{label}: {output:?}");
        let output = tooling::run_public_command(
            &mut std::process::Command::new(executable),
            &scratch.0,
            &format!("{label}-run"),
            std::time::Duration::from_secs(30),
        );
        assert_eq!(
            output.status.success(),
            mutation.is_none(),
            "{label}: {output:?}"
        );
    }
}

/* Verifies: SWS_Rte_02598, SWS_Rte_01094, SWS_Rte_02572, SWS_Rte_07673, SWS_Rte_01292,
 * SWS_Com_00301 */
#[test]
fn generated_fifo_preserves_burst_order_and_raises_data_received_event() {
    use super::protocol::{RECEIVE, field, run, script};
    use autosar_config_core::{ApplicationSource, prepare_ecu_project_with_applications};

    for (deferred, group, receiver_task) in [
        (false, false, None),
        (true, false, None),
        (false, true, None),
        (true, true, None),
        (false, true, Some(false)),
        (true, true, Some(true)),
    ] {
        let scratch = Scratch::new();
        let mut sources = if group {
            crate::support::com_phase_two::grouped_receiver_sources(deferred)
        } else {
            mainline::queued_component_sources(deferred)
        };
        if let Some(extended) = receiver_task {
            crate::support::com_phase_two::map_receive_worker(&mut sources, extended);
        }
        let plan = mainline::build(&sources)
            .unwrap_or_else(|issues| panic!("group={group}, deferred={deferred}: {issues:#?}"));
        let source = scratch.0.join("Ingress.c");
        let mut code = crate::support::com_phase_two::receiver_application(group);
        if receiver_task.is_some() {
            code = code
                .replace(
                    "#include \"Rte_Ingress.h\"",
                    "#include \"Rte_Ingress.h\"\n#include \"Os_Host.h\"",
                )
                .replace(
                    "static boolean received_event",
                    "static volatile Os_Atomic32Type received_event",
                )
                .replace(
                    "received_event = TRUE;",
                    "(void)Os_HostAtomicExchange(&received_event, 1);",
                )
                .replace(
                    "if (received_event)",
                    "if (Os_HostAtomicLoad(&received_event) != 0)",
                );
        }
        std::fs::write(&source, code).unwrap();
        let project = scratch.0.join("project");
        prepare_ecu_project_with_applications(
            &plan,
            tooling::native_target(),
            &[ApplicationSource {
                component_instance: "/Application/Pipeline/IngressInstance".into(),
                path: source,
            }],
        )
        .unwrap_or_else(|issues| panic!("{issues:#?}"))
        .generate(&project)
        .unwrap();
        let binary = sealed_builds::host_batch(&project, &scratch.0.join("build"));
        let burst = if group {
            [
                (RECEIVE, "013f800000112233"),
                (RECEIVE, "0040000000445566"),
                (RECEIVE, "0140400000778899"),
            ]
        } else {
            [
                (RECEIVE, "11000000"),
                (RECEIVE, "22000000"),
                (RECEIVE, "33000000"),
            ]
        };
        let batches = script(&[(10, &[]), (11, &burst), (40, &[])]);
        let verify = |binary: &Path, trace: &str| {
            let output = run(binary, &scratch.0.join(trace), batches.as_bytes());
            let samples = output
                .lines()
                .filter(|line| line.starts_with("OUT ") && field(line, "id=") == "801")
                .map(|line| (field(line, "epoch="), field(line, "data=")))
                .collect::<Vec<_>>();
            assert_eq!(
                samples,
                [
                    ("10", "ff000083"),
                    ("20", "11000140"),
                    ("30", "22000100"),
                    ("40", "ff000183")
                ],
                "group={group}, deferred={deferred}, receiver_task={receiver_task:?}: {output}"
            );
        };
        verify(&binary, "wire");
        #[cfg(windows)]
        if deferred && group && receiver_task.is_none() {
            let build = tooling::build_with_default_msvc(&project);
            verify(&build.join("ecu_host_batch.exe"), "wire-msvc");
        }
    }
}

#[test]
fn generated_protected_mixed_frames_and_confirmation() {
    use super::protocol::{RECEIVE, field, run, script};
    use crate::support::com_protection::{PROFILES, generate};
    for (profile, first, second, jump, headers) in [
        (
            PROFILES[0],
            "5100000001000000",
            "b601000002000000",
            "7604000005000000",
            ["1ef0ff", "43f1ff", "03f2ff", "5ef3ff"],
        ),
        (
            PROFILES[1],
            "6901000001000000",
            "b102000002000000",
            "6605000005000000",
            ["00f1ff", "00f2ff", "d4f3ff", "31f4ff"],
        ),
        (
            PROFILES[2],
            "0a37000001000000",
            "39be010002000000",
            "c63e040005000000",
            ["7b9200", "a8d501", "0de402", "dea303"],
        ),
        (
            "",
            "0000000001000000",
            "0000000002000000",
            "0000000009000000",
            ["01ffff", "01ffff", "01ffff", "01ffff"],
        ),
    ] {
        let scratch = Scratch::new();
        let project = scratch.0.join("project");
        generate(&project, &scratch, tooling::native_target(), profile);
        let binary = sealed_builds::host_batch(&project, &scratch.0.join("build"));
        let corrupt = if profile.is_empty() {
            "0000000007000000".to_owned()
        } else {
            format!("ff{}", &second[2..])
        };
        let input = script(&[
            (1, &[(RECEIVE, first)]),
            (11, &[(RECEIVE, first)]),
            (31, &[(RECEIVE, &corrupt)]),
            (51, &[(RECEIVE, second)]),
            (81, &[(RECEIVE, jump)]),
            (100, &[]),
        ]);
        let output = run(&binary, &scratch.0.join("trace"), input.as_bytes());
        let frames: Vec<_> = output
            .lines()
            .filter(|l| l.starts_with("OUT ") && field(l, "id=") == "801")
            .map(|l| (field(l, "epoch="), field(l, "data=")))
            .collect();
        assert_eq!(
            frames.iter().map(|(at, _)| *at).collect::<Vec<_>>(),
            ["10", "30", "60", "80"],
            "{profile}: {frames:?}"
        );
        for (i, (_, data)) in frames.iter().enumerate() {
            let value = if i < 2 { "ff01000000" } else { "ff02000001" };
            assert_eq!(
                *data,
                format!("{}{value}", headers[i]),
                "{profile}: {frames:?}"
            );
        }
    }
}

/* Verifies: SWS_Rte_02521, SWS_Rte_02522, SWS_Rte_02523, SWS_Rte_02524,
 * SWS_Rte_02525, SWS_Rte_02634, SWS_Rte_07821, SWS_Rte_02527, SWS_Rte_02528,
 * SWS_Rte_02530, SWS_Rte_08608 */
#[test]
fn local_queued_fanout_and_serialized_operation_run_in_the_mapped_tasks() {
    use super::protocol::{field, run, script};
    for extended in [true, false] {
        let scratch = Scratch::new();
        let project = scratch.0.join("project");
        crate::support::rte_tasks::generate(&project, tooling::native_target(), extended);
        let binary = sealed_builds::host_batch(&project, &scratch.0.join("build"));
        let batches = script(&[(10, &[]), (20, &[]), (30, &[])]);
        let output = run(&binary, &scratch.0.join("wire"), batches.as_bytes());
        let samples = output
            .lines()
            .filter(|line| line.starts_with("OUT ") && field(line, "id=") == "801")
            .map(|line| field(line, "data="))
            .collect::<Vec<_>>();
        assert_eq!(
            samples,
            ["00000000", "2a000000", "2a000000"],
            "extended={extended}: {output}"
        );
    }
}

#[test]
fn queue_api_rejects_reversed_argument_directions() {
    let scratch = Scratch::new();
    let project = scratch.0.join("project");
    crate::support::rte_tasks::generate(&project, tooling::native_target(), true);
    for (component, verb, valid, invalid) in [
        ("Ingress", "Send", "uint32", "uint32 *"),
        ("Observe", "Receive", "uint32 *", "uint32"),
    ] {
        for parameter in [valid, invalid] {
            let source = scratch.0.join("signature.c");
            std::fs::write(&source, format!(
                "#include \"Rte_{component}.h\"\nStd_ReturnType (*const typed)({parameter}) = Rte_{verb}_Value_Value;\n"
            )).unwrap();
            let mut compiler = tooling::c_compiler();
            tooling::project_includes(&mut compiler, &project);
            compiler
                .args(["-std=c99", "-Wall", "-Werror", "-pedantic", "-fsyntax-only"])
                .arg(source);
            let output = tooling::run_public_command(
                &mut compiler,
                &scratch.0,
                &format!("signature-{verb}-{}", parameter == valid),
                std::time::Duration::from_secs(30),
            );
            assert_eq!(
                output.status.success(),
                parameter == valid,
                "{verb}({parameter}): {output:?}"
            );
        }
    }
}

#[test]
fn multi_instance_application_routes_only_the_connected_prototype() {
    // Verifies: SWS_Rte_02015, SWS_Rte_03706, SWS_Rte_01013, SWS_Rte_01016
    // Verifies: SWS_Rte_01330, SWS_Rte_01331, SWS_Rte_01332, SWS_Rte_01334
    use super::protocol::{field, run, script};
    for (queued, delegated) in [(false, false), (true, false), (false, true), (true, true)] {
        let scratch = Scratch::new();
        let project = scratch.0.join("project");
        crate::support::rte_tasks::generate_multi(
            &project,
            tooling::native_target(),
            queued,
            delegated,
        );
        let batches = script(&[(10, &[]), (20, &[]), (30, &[])]);
        let execute = |label: &str| {
            let binary =
                sealed_builds::host_batch(&project, &scratch.0.join(format!("build-{label}")));
            let output = run(
                &binary,
                &scratch.0.join(format!("wire-{label}")),
                batches.as_bytes(),
            );
            output
                .lines()
                .filter(|line| line.starts_with("OUT ") && field(line, "id=") == "801")
                .map(|line| field(line, "data=").to_owned())
                .collect::<Vec<_>>()
        };
        let expected = ["00000000", "2a000000", "2a000000"];
        assert_eq!(execute("normal"), expected, "queued={queued}");
        let (file, from, to) = if queued {
            (
                "Rte.c",
                "Observe_Arrival(&Rte_Instance_Observe_Left)",
                "Observe_Arrival(&Rte_Instance_Observe_Right)",
            )
        } else {
            (
                "Ecu_RuntimeConfig.c",
                "Observe_Periodic(&Rte_Instance_Observe_Right)",
                "Observe_Periodic(&Rte_Instance_Observe_Left)",
            )
        };
        let path = project.join("generated/src").join(file);
        let original = std::fs::read_to_string(&path).unwrap();
        let symbol = |call: &str| {
            if delegated {
                call.replace("Observe_Left", "Observe_1_A4_View4_Left")
                    .replace("Observe_Right", "Observe_1_B4_Left")
            } else {
                call.to_owned()
            }
        };
        let (from, to) = (symbol(from), symbol(to));
        assert!(original.contains(&from));
        std::fs::write(&path, original.replace(&from, &to)).unwrap();
        let mutated = execute("wrong-instance");
        assert_eq!(mutated.len(), expected.len());
        assert_ne!(mutated, expected, "queued={queued}");
    }
}

#[test]
fn generated_e2e_target_supplies_crc_without_ecu_objects() {
    use std::{fs, process::Command, time::Duration};

    let scratch = Scratch::new();
    let project = scratch.0.join("project");
    crate::support::com_protection::generate(
        &project,
        &scratch,
        tooling::native_target(),
        crate::support::com_protection::PROFILES[0],
    );
    let cmake_file = project.join("CMakeLists.txt");
    let mut cmake = fs::read_to_string(&cmake_file).unwrap();
    cmake.push_str("\nadd_executable(receiver receiver.c)\ntarget_link_libraries(receiver PRIVATE autra_e2e)\n");
    fs::write(cmake_file, cmake).unwrap();
    fs::write(
        project.join("receiver.c"),
        r#"#include "E2E_P01.h"
int main(void)
{
    const E2E_P01ConfigType config = { .CounterOffset = 8u, .DataID = 0x123u, .DataLength = 64u };
    const uint8 frame[8] = {0x51u, 0u, 0u, 0u, 1u, 0u, 0u, 0u};
    E2E_P01CheckStateType rx;
    return ((E2E_P01CheckInit(&rx) == E_OK) && (E2E_P01Check(&config, &rx, frame) == E_OK)
        && (rx.Status == E2E_P01STATUS_INITIAL)) ? 0 : 1;
}
"#,
    )
    .unwrap();
    let build_dir = scratch.0.join("build");
    let run = |command: &mut Command, label: &str| {
        let out = tooling::run_public_command(command, &scratch.0, label, Duration::from_secs(60));
        assert!(out.status.success(), "{label}: {out:?}");
    };
    let tool = tooling::cmake_executable();
    run(
        Command::new(&tool)
            .args(["-G", "Ninja", "-S"])
            .arg(&project)
            .arg("-B")
            .arg(&build_dir)
            .arg(format!(
                "-DCMAKE_C_COMPILER={}",
                tooling::execution_settings().compiler.display()
            )),
        "configure",
    );
    run(
        Command::new(&tool)
            .arg("--build")
            .arg(&build_dir)
            .args(["--target", "receiver"]),
        "link",
    );
    run(
        &mut Command::new(tooling::native_binary(&build_dir, "receiver")),
        "execute",
    );
}
