//! Actual public types, object sections and initial state of analysis samples.
use super::*;
use std::fs;
use std::path::Path;

#[test]
fn generated_analysis_samples_use_selected_types_and_mapped_can_state() {
    let scratch = Scratch::new();
    let output = match std::env::var_os("AUTOSAR_C_ANALYSIS_SAMPLES") {
        Some(path) => std::path::absolute(std::path::PathBuf::from(path)).unwrap(),
        None => {
            let output = scratch.0.join("samples");
            analysis_samples::generate(&output, &scratch);
            output
        }
    };
    for case in ["standard-ecu", "component-pipeline"] {
        generated_can_object_sections_and_clear(&output.join(case));
    }
    // R24-11 SWS_COMTYPE_00005/00008: EcuC-selected unsigned types, exposed
    // through ComStack_Types.h. Numeric expectations are independent of emitters.
    for (case, expected) in [
        ("standard-ecu", "2 65535 2 65535 2\n"),
        ("user-application", "2 65535 2 65535 2\n"),
        ("component-pipeline", "1 255 4 4294967295 4\n"),
        ("no-diagnostic", "1 255 1 255 1\n"),
    ] {
        generated_communication_types(&output.join(case), expected);
    }
}

fn generated_communication_types(project: &Path, expected: &str) {
    use std::process::Command;
    use std::time::Duration;
    let scratch = Scratch::new();
    let source = scratch.0.join("communication-types.c");
    fs::write(
        &source,
        r#"#include "ComStack_Types.h"
#include <stdio.h>
int main(void) {
    PduIdType id = (PduIdType)-1;
    PduLengthType length = (PduLengthType)-1;
    PduInfoType info = {NULL_PTR, NULL_PTR, length};
    return printf("%zu %lu %zu %lu %zu\n", sizeof(id), (unsigned long)id,
                  sizeof(length), (unsigned long)info.SduLength,
                  sizeof(info.SduLength)) < 0 ? 1 : 0;
}
"#,
    )
    .unwrap();
    let target: serde_json::Value =
        serde_json::from_slice(&fs::read(project.join("target.json")).unwrap()).unwrap();
    let executable = tooling::native_binary(&scratch.0, "communication-types");
    let mut command = tooling::c_compiler();
    command.current_dir(project);
    for flag in target["compilerFlags"].as_array().unwrap() {
        command.arg(flag.as_str().unwrap());
    }
    for include in target["includePaths"].as_array().unwrap() {
        command.arg("-I").arg(include.as_str().unwrap());
    }
    command.arg(&source).arg("-o").arg(&executable);
    let compiled = tooling::run_public_command(
        &mut command,
        &scratch.0,
        "compile-types",
        Duration::from_secs(30),
    );
    assert!(compiled.status.success(), "{compiled:?}");
    let result = tooling::run_public_command(
        &mut Command::new(executable),
        &scratch.0,
        "run-types",
        Duration::from_secs(30),
    );
    assert!(result.status.success(), "{result:?}");
    assert_eq!(
        String::from_utf8(result.stdout)
            .unwrap()
            .replace("\r\n", "\n"),
        expected,
        "{}",
        project.display()
    );
}

fn generated_can_object_sections_and_clear(project: &Path) {
    use std::process::Command;
    let target: serde_json::Value =
        serde_json::from_slice(&fs::read(project.join("target.json")).unwrap()).unwrap();
    let scratch = workspace::Scratch::new();
    let settings = tooling::execution_settings();
    let compile = |source: &Path, output: &Path, object: bool| {
        let mut command = Command::new(&settings.compiler);
        command.current_dir(project);
        for flag in target["compilerFlags"].as_array().unwrap() {
            command.arg(flag.as_str().unwrap());
        }
        for include in target["includePaths"].as_array().unwrap() {
            command.arg("-I").arg(include.as_str().unwrap());
        }
        if object {
            command.arg("-c");
        }
        let result = command.arg(source).arg("-o").arg(output).output().unwrap();
        assert!(
            result.status.success(),
            "{}: {}",
            project.display(),
            String::from_utf8_lossy(&result.stderr)
        );
    };
    let object = scratch.0.join("Can.o");
    // Compile the actual generated source with the delivered profile flags and headers.
    compile(&project.join("bsw/src/Can.c"), &object, true);
    let symbols = tooling::symbol_sections(&settings.objdump, &object);
    for (symbol, section) in [
        ("Can_Write", ".text"),
        ("Can_Init", ".text"),
        ("Can_MainFunction_Read", ".text"),
        ("controllers", ".bss"),
        ("can_initialized", ".bss"),
        ("can_configuration", ".bss"),
        ("driver_lifetime", ".bss"),
    ] {
        assert!(
            symbols
                .iter()
                .any(|(name, actual)| name == symbol && actual == section),
            "{symbol}/{section}: {symbols:?}"
        );
    }
    let source = scratch.0.join("can-clear.c");
    fs::write(&source, format!(r#"#include "{}"
#include <assert.h>
const EcuPolicyConfig Ecu_Policy = {{0}};
void SchM_Enter_Can_CAN_STATE(void) {{}}
void SchM_Exit_Can_CAN_STATE(void) {{}}
void CanIf_TxConfirmation(PduIdType id) {{ (void)id; }}
void CanIf_ControllerModeIndication(uint8_t id, Can_ControllerStateType mode) {{ (void)id; (void)mode; }}
void CanIf_ControllerBusOff(uint8_t id) {{ (void)id; }}
void CanIf_RxIndication(const Can_HwType *mailbox, const PduInfoType *info) {{ (void)mailbox; (void)info; }}
Std_ReturnType Det_ReportRuntimeError(uint16_t module, uint8_t instance, uint8_t api, uint8_t error) {{
    (void)module; (void)instance; (void)api; (void)error; return E_OK;
}}
Ecu_StatusType Ecu_ExecutionTransmit(Can_TxSinkType sink, uint8 channel, PduIdType handle, uint32_t id, uint8_t length, const uint8_t *data, boolean brs, uint32 data_phase_bitrate) {{
    (void)brs; (void)data_phase_bitrate;
    (void)sink; (void)channel; (void)handle; (void)id; (void)length; (void)data; return ECU_OK;
}}
int main(void) {{
    assert(can_initialized == 0u && can_configuration == NULL_PTR && driver_lifetime == 0u);
    for (uint16 index = 0u; index < CAN_CONTROLLER_CAPACITY; ++index) {{
        const Can_ControllerRuntimeType *state = &controllers[index];
        assert(state->controller == 0u && state->can_if == 0u && state->fd_tx_bitrate == 0u &&
               state->fd_tx_brs == 0u && state->can_controller_mode == 0 && state->can_bus_off == 0u);
        assert(state->tx_pending == 0u && state->tx_in_flight == 0u && state->tx_cancelled == 0u);
        assert(state->tx_id == 0u && state->tx_length == 0u && state->tx_handle == 0u);
        assert(state->tx_confirmation_pending == 0u && state->tx_confirmation_handle == 0u &&
               state->tx_confirming == 0u);
        assert(state->interrupt_disable_count == 0u && state->mode_notification_pending == 0u &&
               state->indication_processing[0] == 0u && state->indication_processing[1] == 0u);
        assert(state->pending_controller_mode == 0 && state->busoff_notification_pending == 0u);
        assert(state->rx_pending == 0u && state->rx_processing == 0u && state->rx_id == 0u &&
               state->rx_length == 0u && state->rx_overrun_pending == 0u);
        assert(state->host_tx_sequence == 0u && state->host_tx_cancelled_through == 0u &&
               state->host_tx_completed_through == 0u);
        for (uint8 i = 0u; i < CAN_FD_MAX_LENGTH; ++i) {{
            assert(state->tx_payload[i] == 0u && state->rx_payload[i] == 0u);
        }}
    }}
    return 0;
}}
"#, project.join("bsw/src/Can.c").display().to_string().replace('\\', "/"))).unwrap();
    let executable = tooling::native_binary(&scratch.0, "can-clear");
    // Stubs only close linking: this oracle examines real generated static storage before Init.
    compile(&source, &executable, false);
    let result = Command::new(executable).output().unwrap();
    assert!(
        result.status.success(),
        "{}: {:?}",
        project.display(),
        result
    );
}

/// The OFF selection belongs to the derived delivery, independently of source-module refusal.
#[test]
fn generated_lsdur_off_consumers_and_startup() {
    // Verifies: ECUC_LSduR_00004
    // Verifies[LSduR]: SWS_BSW_00051、00236
    let scratch = Scratch::new();
    let samples = match std::env::var_os("AUTOSAR_C_ANALYSIS_SAMPLES") {
        Some(path) => std::path::absolute(std::path::PathBuf::from(path)).unwrap(),
        None => {
            let output = scratch.0.join("samples");
            analysis_samples::generate(&output, &scratch);
            output
        }
    };
    for case in [
        "standard-ecu",
        "user-application",
        "component-pipeline",
        "no-diagnostic",
    ] {
        let project = samples.join(case);
        let manual =
            fs::read_to_string(project.join("generated/descriptions/modules/LSduR/README.md"))
                .unwrap();
        assert!(
            manual.contains("LSduRVersionInfoApi=false"),
            "{case}: {manual}"
        );
        assert!(
            manual.contains("LSDUR_VERSION_INFO_API=STD_OFF"),
            "{case}: {manual}"
        );
        let consumer = scratch.0.join(format!("consumer-{case}"));
        fs::create_dir(&consumer).unwrap();
        for header in [
            "LSduR_Cfg.h",
            "LSduR.h",
            "LSduR_CanIf.h",
            "LSduR_CanTp.h",
            "LSduR_PduR.h",
        ] {
            lsdur_off_consumer(&project, &consumer, header);
        }
        let source = consumer.join("startup.c");
        fs::write(
            &source,
            include_str!("../fixtures/bsw-contracts/lsdur_startup.c"),
        )
        .unwrap();
        let build = consumer.join("build");
        let mut command = tooling::ecu_build_command(&project, &build, "probe", Some(&source));
        let result = tooling::run_public_command(
            &mut command,
            &consumer,
            "lsdur-build",
            std::time::Duration::from_secs(180),
        );
        assert!(
            result.status.success(),
            "{case}: {}\n{}",
            String::from_utf8_lossy(&result.stdout),
            String::from_utf8_lossy(&result.stderr)
        );
        let result = tooling::run_public_command(
            &mut std::process::Command::new(tooling::native_binary(&build, "ecu_probe")),
            &consumer,
            "lsdur-startup",
            std::time::Duration::from_secs(30),
        );
        assert!(
            result.status.success(),
            "{case}: {}\n{}",
            String::from_utf8_lossy(&result.stdout),
            String::from_utf8_lossy(&result.stderr)
        );
    }
}

fn lsdur_off_consumer(project: &Path, consumer: &Path, header: &str) {
    let source = consumer.join(format!("{header}.c"));
    fs::write(
        &source,
        format!(
            r#"#include "{header}"
#include "LSduR_Cfg.h"
#include "CanIf.h"
#include "SchM_LSduR.h"
#ifdef LSduR_GetVersionInfo
#error LSduR version API macro must be unavailable
#endif
#ifndef LSDUR_VERSION_INFO_API
#error Missing derived LSduR version API selection
#endif
#if LSDUR_VERSION_INFO_API != STD_OFF
#error LSduR version API must be disabled
#endif
/* A strong object of the API name conflicts with any public declaration or
 * linked external implementation, regardless of the disputed API signature. */
int LSduR_GetVersionInfo = 7;
void SchM_Enter_LSduR_LSDUR_STATE(void) {{}}
void SchM_Exit_LSduR_LSDUR_STATE(void) {{}}
Std_ReturnType CanIf_Transmit(PduIdType id, const PduInfoType *info)
{{ (void)id; (void)info; return E_NOT_OK; }}
int main(void) {{ return LSduR_GetVersionInfo != 7; }}
"#
        ),
    )
    .unwrap();
    let executable = tooling::native_binary(consumer, &format!("consumer-{header}"));
    let target: serde_json::Value =
        serde_json::from_slice(&fs::read(project.join("target.json")).unwrap()).unwrap();
    let mut command = tooling::c_compiler();
    command.current_dir(project);
    for flag in target["compilerFlags"].as_array().unwrap() {
        command.arg(flag.as_str().unwrap());
    }
    tooling::project_includes(&mut command, project);
    command
        .arg(&source)
        .arg(project.join("bsw/src/LSduR.c"))
        .arg("-o")
        .arg(&executable);
    let result = tooling::run_public_command(
        &mut command,
        consumer,
        &format!("compile-{header}"),
        std::time::Duration::from_secs(30),
    );
    assert!(
        result.status.success(),
        "{header}: {}\n{}",
        String::from_utf8_lossy(&result.stdout),
        String::from_utf8_lossy(&result.stderr)
    );
    let result = tooling::run_public_command(
        &mut std::process::Command::new(executable),
        consumer,
        &format!("run-{header}"),
        std::time::Duration::from_secs(30),
    );
    assert!(
        result.status.success(),
        "{header}: {}\n{}",
        String::from_utf8_lossy(&result.stdout),
        String::from_utf8_lossy(&result.stderr)
    );
}
