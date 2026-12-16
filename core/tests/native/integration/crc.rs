//! A library consumer independent of the ECU's Com and NvM callers.
use super::*;
use std::{fs, process::Command, time::Duration};

// Verifies: SWS_Crc_00013
#[test]
fn crc_single_routine_link_and_backend_selection() {
    for mode in ["TABLE", "RUNTIME"] {
        let scratch = Scratch::new();
        let project = scratch.0.join("project");
        let mut sources = inputs();
        configure_crc(
            &mut sources,
            &[("Crc32P76Mode", &format!("CRC_32P76_{mode}"))],
        );
        let plan = build(&sources).unwrap();
        write_files(&project, &prepared_pipeline_files(&plan));
        let build_dir = scratch.0.join("build");
        let run = |command: &mut Command, name: &str| {
            let output =
                tooling::run_public_command(command, &scratch.0, name, Duration::from_secs(60));
            assert!(output.status.success(), "{name}: {output:?}");
            String::from_utf8(output.stdout).unwrap()
        };
        let cmake = tooling::cmake_executable();
        run(
            Command::new(&cmake)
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
            Command::new(&cmake)
                .arg("--build")
                .arg(&build_dir)
                .args(["--target", "autra_crc"]),
            "archive",
        );
        let source = scratch.0.join("single.c");
        fs::write(
            &source,
            r#"#include "Crc.h"
int main(void)
{
    const uint8 data[] = {0xF2u, 0x01u, 0x83u};
    return Crc_CalculateCRC32P76(data, 3u, 0u, TRUE) == 0x22E39B5Du ? 0 : 1;
}
"#,
        )
        .unwrap();
        let binary = tooling::native_binary(&build_dir, "single");
        let map = build_dir.join("single.map");
        let mut link = tooling::c_compiler();
        tooling::project_includes(&mut link, &project);
        run(
            link.arg(source)
                .arg(build_dir.join("libautra_crc.a"))
                .arg(format!("-Wl,-Map,{}", map.display()))
                .arg("-o")
                .arg(&binary),
            "link",
        );
        run(&mut Command::new(&binary), "execute");
        let symbols = run(
            Command::new(tooling::nm_executable())
                .arg("--defined-only")
                .arg(&binary),
            "symbols",
        );
        let linked: Vec<_> = symbols
            .lines()
            .filter_map(|line| line.split_whitespace().last())
            .filter(|name| name.starts_with("Crc_Calculate") || *name == "Crc_GetVersionInfo")
            .collect();
        assert_eq!(linked, ["Crc_CalculateCRC32P76"]);
        let mut preprocess = tooling::c_compiler();
        tooling::project_includes(&mut preprocess, &project);
        let code = run(
            preprocess
                .args(["-E", "-P"])
                .arg(project.join("bsw/mem/Crc/src/Crc_CalculateCRC32P76.c")),
            "backend",
        );
        assert_eq!(code.contains("table[16]"), mode == "TABLE");
        assert_eq!(code.contains("feedback"), mode == "RUNTIME");
        let map = fs::read_to_string(map).unwrap();
        assert!(map.contains("Crc_CalculateCRC32P76.c."));
        for other in ["8", "8H2F", "16", "16ARC", "32", "32P4", "64"] {
            assert!(!map.contains(&format!("Crc_CalculateCRC{other}.c.")));
        }
    }
}
