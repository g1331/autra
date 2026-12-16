//! Exercise the internal provider boundary without opening the public ECU profile.
use super::*;
use crate::target::BuildTarget;
use std::{fs, path::Path};

const RUNTIME: [&str; 2] = ["Fleet_Zulu", "Fleet_Alpha"];
const HOOKS: [&str; 2] = ["Fleet_Dev", "Fleet_Audit"];

fn fixture() -> ValidatedIntegrationPlan {
    let directory =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/component-pipeline/arxml");
    let sources = fs::read_dir(directory)
        .unwrap()
        .map(|entry| {
            let entry = entry.unwrap();
            InputSource::new(
                entry.file_name().to_str().unwrap(),
                fs::read(entry.path()).unwrap(),
            )
            .unwrap()
        })
        .collect::<Vec<_>>();
    build_plan_native(
        &sources,
        &crate::definitions::DefinitionCatalog::builtin().unwrap(),
    )
    .unwrap()
}

// Replace only the target's provider selection, retaining its checked producer
// namespace. A rejected selection never reaches the immutable plan.
fn select(
    plan: &mut ValidatedIntegrationPlan,
    runtime: &[&str],
    hooks: &[&str],
) -> Result<(), Vec<PlanDiagnostic>> {
    let mut records = plan.description.configuration.clone();
    let record = records
        .iter_mut()
        .find(|r| r.definition == "/AUTOSAR/EcucDefs/Det/DetNotification")
        .unwrap();
    for (parameter, list) in [
        ("DetReportRuntimeErrorCallout", runtime),
        ("DetErrorHook", hooks),
    ] {
        record.parameters.insert(
            format!("{}/{parameter}", record.definition),
            list.iter().map(|name| name.to_string()).collect(),
        );
    }
    let graph = super::super::graph::Graph::from_catalog_target_scope(
        plan.sources(),
        &crate::definitions::DefinitionCatalog::builtin().unwrap(),
    )?;
    let (_, reserved) = super::super::composition::seed_reserved_namespace(
        &graph,
        plan.description.ecu_composition()?,
    )?;
    let mut names = plan
        .description
        .symbols
        .iter()
        .map(|entry| entry.symbol.clone())
        .collect();
    // Keep the input receipt and its digest consistent with this internal fixture.
    let source = plan
        .inputs
        .iter_mut()
        .find(|src| src.logical_path() == "ecuc.arxml")
        .unwrap();
    let xml = std::str::from_utf8(source.bytes()).unwrap();
    let block = xml.find("<SHORT-NAME>Notification</SHORT-NAME>").unwrap();
    let begin =
        block + xml[block..].find("<PARAMETER-VALUES>").unwrap() + "<PARAMETER-VALUES>".len();
    let end = begin + xml[begin..].find("</PARAMETER-VALUES>").unwrap();
    let mut input = xml[..begin].to_owned();
    for (path, list) in &record.parameters {
        for name in list {
            input.push_str(&format!(r#"<ECUC-TEXTUAL-PARAM-VALUE><DEFINITION-REF DEST="ECUC-FUNCTION-NAME-DEF">{path}</DEFINITION-REF><VALUE>{name}</VALUE></ECUC-TEXTUAL-PARAM-VALUE>"#));
        }
    }
    input.push_str(&xml[end..]);
    configuration::DetNotifications::from_records(&records)?.reserve(&mut names, &reserved)?;
    *source = InputSource::new("ecuc.arxml", input.into_bytes()).unwrap();
    plan.description
        .sources
        .iter_mut()
        .find(|id| id.logical_path == "ecuc.arxml")
        .unwrap()
        .raw_sha256 = source.sha256();
    plan.description.configuration = records;
    Ok(())
}

fn package() -> BTreeMap<String, Vec<u8>> {
    let mut plan = fixture();
    select(&mut plan, &RUNTIME, &HOOKS).unwrap();
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/component-pipeline/applications");
    let apps = plan
        .application_slot_descriptors()
        .unwrap()
        .iter()
        .map(|slot| crate::ApplicationSource {
            component_instance: slot
                .producer_slot
                .strip_prefix("singlecore-ecu-v1:")
                .unwrap()
                .into(),
            path: root.join(slot.source_paths[0].rsplit('/').next().unwrap()),
        })
        .collect::<Vec<_>>();
    crate::prepare_ecu_project_with_applications(&plan, BuildTarget::LinuxX64ControlledV1, &apps)
        .unwrap()
        .into_files()
        .into_iter()
        .collect()
}

#[test]
fn det_names_are_reserved_before_emission() {
    let mut plan = fixture();
    let occupied = plan.description.symbols[0].symbol.clone();
    for name in [
        "Fleet_Zulu",
        "fleet_ZULU",
        "bad-name",
        "while",
        "Det_Init",
        "ErrorHook",
        "E_OK",
        "main",
        &occupied,
    ] {
        assert_eq!(
            select(&mut plan, &RUNTIME, &[name]).unwrap_err()[0].code,
            "SYMBOL_PRODUCER_DUPLICATE"
        );
    }
}

#[test]
fn det_notifications_follow_one_ordered_selection() {
    let files = package();
    for (path, bytes) in &files {
        assert!(
            !String::from_utf8_lossy(bytes)
                .to_ascii_uppercase()
                .contains("ECU_DETRUNTIMECALLOUT"),
            "{path}"
        );
    }
    let text = |path: &str| std::str::from_utf8(&files[path]).unwrap();
    let bswmd = text("generated/descriptions/Host_Implementation.arxml");
    for name in RUNTIME.into_iter().chain(HOOKS) {
        let section = format!("{}_CODE", name.to_ascii_uppercase());
        for path in [
            "generated/include/Det_Externals.h",
            "generated/src/Det_Callouts.c",
        ] {
            let body = text(path);
            let start = body
                .find(&format!("#define DET_START_SEC_{section}\n"))
                .unwrap();
            let stop = body
                .find(&format!("#define DET_STOP_SEC_{section}\n"))
                .unwrap();
            assert!(body[start..stop].contains(&format!("{name}(")));
        }
        assert!(bswmd.contains(&format!("<SYMBOL>{section}</SYMBOL>")));
        assert!(bswmd.contains(&format!(
            "/Autsaro_Rte/BswModuleEntrys/{name}</BSW-MODULE-ENTRY-REF>"
        )));
        assert!(bswmd.contains(&format!("<SHORT-NAME>{name}</SHORT-NAME>")));
    }
    let config = text("generated/src/Ecu_RuntimeConfig.c");
    for [first, second] in [RUNTIME, HOOKS] {
        assert!(
            config.find(&format!("&{first}")).unwrap()
                < config.find(&format!("&{second}")).unwrap()
        );
    }
}

#[cfg(all(feature = "native-tests", target_os = "linux"))]
#[test]
fn det_elf_sections_and_balanced_markers() {
    use std::process::Command;
    let files = package();
    let root = std::env::temp_dir().join(format!("autra-det-{}", std::process::id()));
    fs::create_dir(&root).unwrap();
    for (path, bytes) in &files {
        let destination = root.join(path);
        fs::create_dir_all(destination.parent().unwrap()).unwrap();
        fs::write(destination, bytes).unwrap();
    }
    let target: serde_json::Value = serde_json::from_slice(&files["target.json"]).unwrap();
    let settings = crate::target::ExecutionSettings::from_environment().unwrap();
    let compile = || {
        let mut cc = Command::new(&settings.compiler);
        cc.current_dir(&root)
            .args(["-std=c99", "-Wall", "-Wextra", "-Werror", "-pedantic"]);
        for include in target["includePaths"].as_array().unwrap() {
            cc.arg("-I").arg(include.as_str().unwrap());
        }
        cc
    };
    let output = compile()
        .args([
            "-c",
            "generated/src/Det_Callouts.c",
            "-o",
            "notifications.o",
        ])
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    let symbols = Command::new(&settings.objdump)
        .current_dir(&root)
        .args(["-t", "notifications.o"])
        .output()
        .unwrap();
    assert!(symbols.status.success());
    let table = String::from_utf8(symbols.stdout).unwrap();
    for name in RUNTIME.into_iter().chain(HOOKS) {
        let section = format!(".text.det.{name}");
        assert!(
            table
                .lines()
                .any(|line| line.split_whitespace().last() == Some(name)
                    && line.split_whitespace().any(|field| field == section)),
            "{table}"
        );
    }
    for (edge, reason) in [
        ("STOP", "Unmatched Det callout section"),
        ("START", "Nested Det memory section"),
    ] {
        fs::write(root.join("bad.c"),format!("#define DET_START_SEC_FLEET_ZULU_CODE\n#include \"Det_MemMap.h\"\n#define DET_{edge}_SEC_FLEET_DEV_CODE\n#include \"Det_MemMap.h\"\n")).unwrap();
        let output = compile().args(["-fsyntax-only", "bad.c"]).output().unwrap();
        assert!(
            !output.status.success() && String::from_utf8_lossy(&output.stderr).contains(reason),
            "{output:?}"
        );
    }
    let output = compile()
        .args(["-fsyntax-only", "generated/src/Ecu_RuntimeConfig.c"])
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    // Consume exactly the generated Det initializers without linking unrelated stacks.
    let config = std::str::from_utf8(&files["generated/src/Ecu_RuntimeConfig.c"]).unwrap();
    let begin = config
        .find("#define RTE_Det_START_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED")
        .unwrap();
    let stop =
        "#define RTE_Det_STOP_SEC_CONFIG_DATA_PREBUILD_UNSPECIFIED\n#include \"Rte_MemMap.h\"";
    let end = config[begin..].find(stop).unwrap() + begin + stop.len();
    fs::write(root.join("tables.h"), format!("{}\n", &config[begin..end])).unwrap();
    let consumer = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/bsw-contracts/det_notifications.c");
    let output = compile()
        .arg("-I.")
        .arg(consumer)
        .args([
            "bsw/diag/Det/src/Det.c",
            "notifications.o",
            "-o",
            "consumer",
        ])
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    assert!(
        Command::new(root.join("consumer"))
            .status()
            .unwrap()
            .success()
    );
    fs::remove_dir_all(root).unwrap();
}
