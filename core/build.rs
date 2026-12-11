use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

#[path = "build_support/software_version.rs"]
mod software_version;

fn main() {
    let core = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let root = core.parent().expect("workspace root");
    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("OUT_DIR"));

    for (path, prefix) in [
        ("runtime/common/include/Autsaro_Version.h", "AUTSARO"),
        ("runtime/os/include/Arti_Version.h", "ARTI"),
    ] {
        let full = root.join(path);
        println!("cargo:rerun-if-changed={}", full.display());
        let source = fs::read_to_string(&full).expect(path);
        let version = software_version::read(&source, prefix)
            .unwrap_or_else(|error| panic!("{path}: {error}"));
        println!("cargo:rustc-env={prefix}_SOFTWARE_VERSION={version}");
    }

    build_official_resources(root, &out);
    build_message_templates(&core, &out);
}

fn build_official_resources(root: &Path, out: &Path) {
    let path = root.join("core/resources/official.json");
    println!("cargo:rerun-if-changed={}", path.display());
    let official: serde_json::Value =
        serde_json::from_slice(&fs::read(&path).expect("official resources")).expect("official");
    let mut constants = String::new();
    for (env_name, constant) in [
        ("AUTOSAR_XSD_ARCHIVE", "SCHEMA_ZIP"),
        ("AUTOSAR_MOD_ARCHIVE", "MOD_ZIP"),
        ("AUTOSAR_SAMPLE_ARCHIVE", "SAMPLE_ZIP"),
    ] {
        let entry = official
            .as_array()
            .expect("official resources")
            .iter()
            .find(|item| item["environment"] == env_name)
            .expect("official resource");
        constants.push_str(&format!(
            "pub const {constant}: &str = {:?};\n",
            entry["path"].as_str().expect("official path")
        ));
        if constant == "SCHEMA_ZIP" {
            constants.push_str(&format!(
                "pub const XSD_SHA256: &str = {:?};\n",
                entry["sha256"].as_str().expect("XSD identity")
            ));
        }
    }
    fs::write(out.join("official_resources.rs"), constants).expect("official constants");
}

fn build_message_templates(core: &Path, out: &Path) {
    let path = core.join("src/messages.json");
    println!("cargo:rerun-if-changed={}", path.display());
    let resources: BTreeMap<String, BTreeMap<String, String>> =
        serde_json::from_slice(&fs::read(path).expect("backend message catalog"))
            .expect("valid backend message catalog");
    let chinese = resources.get("zh-CN").expect("Chinese backend messages");
    let english = resources.get("en").expect("English backend messages");
    assert_eq!(resources.len(), 2, "unexpected backend catalog language");
    assert_eq!(
        chinese.keys().collect::<Vec<_>>(),
        english.keys().collect::<Vec<_>>(),
        "backend catalog language keys differ",
    );
    fn placeholders(template: &str) -> BTreeSet<&str> {
        template
            .split("{{")
            .skip(1)
            .map(|part| part.split_once("}}").expect("closed interpolation").0)
            .collect()
    }
    let mut generated = String::from("const ENGLISH_TEMPLATES: &[(&str, &str)] = &[\n");
    for (key, template) in english {
        assert!(key.starts_with("backend."), "namespace: {key}");
        assert!(
            !template.is_empty() && !chinese[key].is_empty(),
            "empty: {key}"
        );
        assert_eq!(
            placeholders(&chinese[key]),
            placeholders(template),
            "placeholders: {key}"
        );
        generated.push_str(&format!("({key:?}, {template:?}),\n"));
    }
    generated.push_str("];\n");
    fs::write(out.join("message_templates.rs"), generated).expect("write message templates");
}
