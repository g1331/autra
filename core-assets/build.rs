use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Clone)]
struct Source {
    path: String,
    expected: String,
    license: String,
    role: String,
    responsibility: String,
    targets: Vec<String>,
    profiles: Vec<String>,
}

fn read_manifest(root: &Path, name: &str) -> serde_json::Value {
    serde_json::from_slice(&fs::read(root.join(name)).expect(name)).expect(name)
}

#[expect(
    clippy::too_many_arguments,
    reason = "fields of one asset inventory row"
)]
fn add(
    rows: &mut BTreeMap<String, Source>,
    path: String,
    hash: String,
    license: &str,
    role: &str,
    responsibility: &str,
    targets: &[&str],
    profiles: &[&str],
) {
    assert!(
        (path.starts_with("runtime/")
            || path.starts_with("third_party/freertos/")
            || path.starts_with("tools/python/src/ecu_tools/")
            || matches!(path.as_str(), "LICENSE" | "NOTICE"))
            && !path.contains(['\\', ':'])
            && Path::new(&path)
                .components()
                .all(|component| matches!(component, Component::Normal(_))),
        "uncontrolled asset path {path}"
    );
    assert!(matches!(license, "MIT" | "Apache-2.0"));
    assert!(matches!(
        role,
        "bsw" | "host" | "os" | "kernel" | "target" | "delivery" | "provenance"
    ));
    assert!(!responsibility.is_empty());
    assert!(
        !targets.is_empty()
            && targets.iter().all(|id| {
                matches!(*id, "windows-x64-controlled-v1" | "linux-x64-controlled-v1")
            })
    );
    assert!(!profiles.is_empty() && profiles.iter().all(|profile| *profile == "ecu"));
    assert!(hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()));
    assert!(
        rows.insert(
            path.clone(),
            Source {
                path,
                expected: hash,
                license: license.into(),
                role: role.into(),
                responsibility: responsibility.into(),
                targets: targets.iter().map(|id| id.to_string()).collect(),
                profiles: profiles.iter().map(|profile| profile.to_string()).collect(),
            }
        )
        .is_none(),
        "duplicate asset identity"
    );
}

fn main() {
    let crate_dir =
        PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let root = crate_dir.parent().expect("workspace root");
    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("OUT_DIR"));

    let helper = root.join("tools/python/src/ecu_tools/sealed_package.py");
    let helper_digest = hex::encode(Sha256::digest(
        fs::read(&helper).expect("sealed package helper"),
    ));
    let helper_manifest =
        read_manifest(root, "tools/python/src/ecu_tools/build-tool-inventory.json");
    assert_eq!(helper_manifest["files"][0]["path"], "sealed_package.py");
    assert_eq!(
        helper_manifest["files"][0]["sha256"].as_str(),
        Some(helper_digest.as_str()),
        "sealed package helper digest differs; review the source and update the asset inventory"
    );
    fs::write(
        out.join("delivery_helper.rs"),
        format!("pub const TRUSTED_HELPER_SHA256: &str = {helper_digest:?};\n"),
    )
    .expect("helper identity");
    println!("cargo:rerun-if-changed={}", helper.display());
    println!(
        "cargo:rerun-if-changed={}",
        root.join("tools/python/src/ecu_tools/build-tool-inventory.json")
            .display()
    );

    let common: &[&str] = &["windows-x64-controlled-v1", "linux-x64-controlled-v1"];
    let windows: &[&str] = &["windows-x64-controlled-v1"];
    let linux: &[&str] = &["linux-x64-controlled-v1"];
    let inventory_path = root.join("runtime/contracts/assets.json");
    let source_inventory = fs::read(&inventory_path).expect("asset inventory");
    let mut delivered_inventory =
        String::from_utf8(source_inventory.clone()).expect("UTF-8 inventory");
    let manifest = read_manifest(root, "runtime/contracts/assets.json");
    assert_eq!(manifest["format"], "autosar-asset-inventory-v2");
    let mut rows = BTreeMap::new();
    for entry in manifest["assets"].as_array().expect("assets array") {
        let path = entry["path"].as_str().expect("asset path").to_owned();
        let targets: Vec<_> = entry["targets"]
            .as_array()
            .expect("asset targets")
            .iter()
            .map(|value| value.as_str().expect("target name"))
            .collect();
        let profiles: Vec<_> = entry["profiles"]
            .as_array()
            .expect("asset profiles")
            .iter()
            .map(|value| value.as_str().expect("profile name"))
            .collect();
        assert!(
            entry.get("sha256").is_none(),
            "runtime digests are computed at build time"
        );
        let hash = hex::encode(Sha256::digest(
            fs::read(root.join(&path)).expect("asset bytes"),
        ));
        let anchor = format!(
            "      \"path\": {},\n",
            serde_json::to_string(&path).expect("asset path JSON")
        );
        assert_eq!(
            delivered_inventory.matches(&anchor).count(),
            1,
            "unique formatted asset path: {path}"
        );
        delivered_inventory = delivered_inventory.replacen(
            &anchor,
            &format!("{anchor}      \"sha256\": \"{hash}\",\n"),
            1,
        );
        add(
            &mut rows,
            path,
            hash,
            entry["license"].as_str().expect("asset license"),
            entry["role"].as_str().expect("asset role"),
            entry["responsibility"].as_str().expect("asset owner"),
            &targets,
            &profiles,
        );
    }

    let provenance = [
        ("third_party/freertos/source-manifest.json", "MIT", common),
        (
            "third_party/freertos/posix-source-manifest.json",
            "MIT",
            linux,
        ),
    ];
    let listed: Vec<_> = manifest["externalIdentitySources"]
        .as_array()
        .expect("provenance")
        .iter()
        .map(|value| value.as_str().expect("provenance path"))
        .collect();
    assert_eq!(
        listed,
        provenance.iter().map(|row| row.0).collect::<Vec<_>>()
    );
    for (path, license, targets) in provenance {
        let bytes = fs::read(root.join(path)).expect("provenance file");
        add(
            &mut rows,
            path.into(),
            hex::encode(Sha256::digest(bytes)),
            license,
            "provenance",
            "upstream inventory",
            targets,
            &["ecu"],
        );
    }

    let own_manifest = "runtime/contracts/assets.json";
    let delivered_path = out.join("delivered_assets.json");
    fs::write(&delivered_path, delivered_inventory.as_bytes()).expect("delivered asset inventory");
    add(
        &mut rows,
        own_manifest.into(),
        hex::encode(Sha256::digest(delivered_inventory.as_bytes())),
        "Apache-2.0",
        "provenance",
        "workbench",
        common,
        &["ecu"],
    );

    for (manifest_path, targets) in [
        ("third_party/freertos/source-manifest.json", windows),
        ("third_party/freertos/posix-source-manifest.json", linux),
    ] {
        let kernel = read_manifest(root, manifest_path);
        assert_eq!(kernel["tag"], "V11.3.1");
        assert_eq!(kernel["commit"], "054e14f3397023aa83813a65aa065fc4597d481b");
        assert_eq!(kernel["license"], "MIT");
        for (file, hash) in kernel["files"].as_object().expect("kernel source map") {
            let path = format!("third_party/freertos/{file}");
            let applicable = if file.starts_with("portable/MSVC-MingW/") {
                windows
            } else if file.starts_with("portable/ThirdParty/GCC/Posix/") {
                linux
            } else {
                common
            };
            assert!(targets.iter().any(|id| applicable.contains(id)));
            if let Some(existing) = rows.get_mut(&path) {
                assert_eq!(existing.expected, hash.as_str().expect("kernel SHA-256"));
                existing.targets = common.iter().map(|id| id.to_string()).collect();
            } else {
                add(
                    &mut rows,
                    path,
                    hash.as_str().expect("kernel SHA-256").into(),
                    "MIT",
                    "kernel",
                    "FreeRTOS upstream (patched in-tree)",
                    applicable,
                    &["ecu"],
                );
            }
        }
    }

    let mut output = format!(
        "pub const SOURCE_INVENTORY_SHA256: &str = {:?};\n",
        hex::encode(Sha256::digest(&source_inventory))
    );
    output.push_str("pub static EMBEDDED_ASSETS: &[AssetEntry] = &[\n");
    for item in rows.values() {
        let path = root.join(&item.path);
        let metadata = fs::symlink_metadata(&path).expect("asset file");
        assert!(
            metadata.file_type().is_file(),
            "asset is not a regular file: {}",
            item.path
        );
        let embedded_path = if item.path == own_manifest {
            &delivered_path
        } else {
            &path
        };
        let contents = fs::read(embedded_path).expect("asset bytes");
        assert_eq!(
            hex::encode(Sha256::digest(&contents)),
            item.expected,
            "asset digest differs: {}",
            item.path
        );
        println!("cargo:rerun-if-changed={}", path.display());
        output.push_str(&format!(
            "    AssetEntry {{ relative_path: {:?}, sha256: {:?}, license: {:?}, role: {:?}, responsibility: {:?}, targets: &[{}], profiles: &[{}], bytes: include_bytes!({:?}) }},\n",
            item.path,
            item.expected,
            item.license,
            item.role,
            item.responsibility,
            item.targets
                .iter()
                .map(|id| format!("{id:?}"))
                .collect::<Vec<_>>()
                .join(", "),
            item.profiles
                .iter()
                .map(|name| format!("{name:?}"))
                .collect::<Vec<_>>()
                .join(", "),
            embedded_path.to_str().expect("UTF-8 asset path"),
        ));
    }
    output.push_str("];\n");
    fs::write(out.join("asset_index.rs"), output).expect("write embedded asset index");
    println!("cargo:rerun-if-changed={}", inventory_path.display());
}
