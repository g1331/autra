use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, btree_map::Entry};
use std::fmt::Write;
use std::fs;
use std::path::{Component, Path, PathBuf};

const WINDOWS: &[&str] = &["windows-x64-controlled-v1"];
const LINUX: &[&str] = &["linux-x64-controlled-v1"];
const COMMON: &[&str] = &["windows-x64-controlled-v1", "linux-x64-controlled-v1"];

struct Source {
    sha256: String,
    targets: &'static [&'static str],
}

fn watch(path: &Path) {
    println!("cargo:rerun-if-changed={}", path.display());
}

fn read_asset(root: &Path, relative: &str) -> Vec<u8> {
    assert!(
        !relative.contains(['\\', ':'])
            && Path::new(relative)
                .components()
                .all(|part| matches!(part, Component::Normal(_))),
        "uncontrolled asset path {relative}"
    );
    let path = root.join(relative);
    watch(&path);
    let file_type = fs::symlink_metadata(&path)
        .unwrap_or_else(|error| panic!("{relative}: {error}"))
        .file_type();
    assert!(
        file_type.is_file(),
        "asset is not a regular file: {relative}"
    );
    fs::read(path).unwrap_or_else(|error| panic!("{relative}: {error}"))
}

fn asset_digest(root: &Path, relative: &str) -> String {
    hex::encode(Sha256::digest(read_asset(root, relative)))
}

fn runtime_targets(path: &str) -> &'static [&'static str] {
    if path.starts_with("runtime/os/src/host/windows/") {
        WINDOWS
    } else if path.starts_with("runtime/os/src/host/linux/") {
        LINUX
    } else {
        COMMON
    }
}

fn runtime_asset(path: &str) -> bool {
    let name = path.rsplit('/').next().expect("runtime asset name");
    matches!(Path::new(name).extension().and_then(|ext| ext.to_str()), Some("c" | "h" | "cmake"))
        || path == "runtime/bsw/diag/Det/include/Det_MemMap.h.in"
        || name == "CMakeLists.txt"
        || (path.starts_with("runtime/ecu/templates/")
            && (name.ends_with(".c.in") || name.ends_with(".h.in")))
        // The OS README ships alongside the OS sources.
        || path == "runtime/os/README.md"
}

fn check_runtime_directory(path: &Path) {
    let metadata =
        fs::symlink_metadata(path).unwrap_or_else(|error| panic!("{}: {error}", path.display()));
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        assert_eq!(
            metadata.file_attributes() & 0x400,
            0,
            "reparse point: {}",
            path.display()
        );
    }
    assert!(
        metadata.file_type().is_dir(),
        "asset directory is not a regular directory: {}",
        path.display()
    );
}

fn scan_runtime(root: &Path, directory: &str, rows: &mut BTreeMap<String, Source>) {
    let path = root.join(directory);
    check_runtime_directory(&path);
    watch(&path);
    for entry in fs::read_dir(path).unwrap_or_else(|error| panic!("{directory}: {error}")) {
        let entry = entry.expect("runtime directory entry");
        let name = entry.file_name().into_string().expect("UTF-8 asset name");
        if name.starts_with('.') || name == "tests" {
            continue;
        }
        let relative = format!("{directory}/{name}");
        let file_type = entry.file_type().expect("runtime entry type");
        assert!(!file_type.is_symlink(), "linked runtime asset: {relative}");
        if file_type.is_dir() {
            scan_runtime(root, &relative, rows);
        } else if runtime_asset(&relative) {
            let sha256 = asset_digest(root, &relative);
            rows.insert(
                relative.clone(),
                Source {
                    sha256,
                    targets: runtime_targets(&relative),
                },
            );
        }
    }
}

fn add_freertos(root: &Path, rows: &mut BTreeMap<String, Source>) {
    for (manifest, port_targets, manifest_targets) in [
        ("source-manifest.json", WINDOWS, COMMON),
        ("posix-source-manifest.json", LINUX, LINUX),
    ] {
        let manifest = format!("third_party/freertos/{manifest}");
        let bytes = read_asset(root, &manifest);
        let sha256 = hex::encode(Sha256::digest(&bytes));
        let kernel: serde_json::Value = serde_json::from_slice(&bytes).expect(&manifest);
        rows.insert(
            manifest,
            Source {
                sha256,
                targets: manifest_targets,
            },
        );
        assert_eq!(kernel["tag"], "V11.3.1");
        assert_eq!(kernel["commit"], "054e14f3397023aa83813a65aa065fc4597d481b");
        assert_eq!(kernel["license"], "MIT");
        for (file, hash) in kernel["files"].as_object().expect("kernel source map") {
            let relative = format!("third_party/freertos/{file}");
            let applicable = if file.starts_with("portable/MSVC-MingW/") {
                WINDOWS
            } else if file.starts_with("portable/ThirdParty/GCC/Posix/") {
                LINUX
            } else {
                COMMON
            };
            assert!(port_targets.iter().any(|id| applicable.contains(id)));
            let expected = hash.as_str().expect("kernel SHA-256");
            match rows.entry(relative.clone()) {
                Entry::Occupied(mut entry) => {
                    assert_eq!(entry.get().sha256, expected);
                    entry.get_mut().targets = COMMON;
                }
                Entry::Vacant(entry) => {
                    let sha256 = asset_digest(root, &relative);
                    assert_eq!(sha256, expected, "asset digest differs: {relative}");
                    entry.insert(Source {
                        sha256,
                        targets: applicable,
                    });
                }
            }
        }
    }
}

fn add_unity(root: &Path) -> BTreeMap<String, String> {
    let manifest = "third_party/unity/source-manifest.json";
    let bytes = read_asset(root, manifest);
    let unity: serde_json::Value = serde_json::from_slice(&bytes).expect(manifest);
    assert_eq!(unity["tag"], "v2.7.0");
    assert_eq!(unity["commit"], "b6763fbd9cedfacaa89e2ad9fd00d615a234e355");
    assert_eq!(unity["license"], "MIT");
    let mut files = BTreeMap::new();
    for (file, hash) in unity["files"].as_object().expect("unity source map") {
        let relative = format!("third_party/unity/{file}");
        let expected = hash.as_str().expect("unity SHA-256");
        let sha256 = asset_digest(root, &relative);
        assert_eq!(sha256, expected, "asset digest differs: {relative}");
        files.insert(relative, sha256);
    }
    for required in [
        "third_party/unity/LICENSE.txt",
        "third_party/unity/src/unity.c",
        "third_party/unity/src/unity.h",
        "third_party/unity/src/unity_internals.h",
    ] {
        assert!(
            files.contains_key(required),
            "missing pinned Unity asset: {required}"
        );
    }
    files
}

fn write_if_changed(path: PathBuf, contents: String) -> std::io::Result<()> {
    if fs::read(&path).is_ok_and(|old| old == contents.as_bytes()) {
        return Ok(());
    }
    fs::write(path, contents)
}

fn main() {
    let crate_dir =
        PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let root = crate_dir.parent().expect("workspace root");
    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("OUT_DIR"));
    let mut rows = BTreeMap::new();
    check_runtime_directory(&root.join("runtime"));
    for directory in [
        "runtime/common",
        "runtime/bsw",
        "runtime/mcal",
        "runtime/host",
        "runtime/ecu",
        "runtime/os",
    ] {
        scan_runtime(root, directory, &mut rows);
    }
    for relative in ["LICENSE", "NOTICE"] {
        rows.insert(
            relative.into(),
            Source {
                sha256: asset_digest(root, relative),
                targets: COMMON,
            },
        );
    }
    add_freertos(root, &mut rows);
    let unity_files = add_unity(root);

    let mut output = String::from("pub static EMBEDDED_ASSETS: &[AssetEntry] = &[\n");
    for (relative, source) in rows {
        let path = root.join(&relative);
        writeln!(
            output,
            "    AssetEntry {{ relative_path: {relative:?}, sha256: {:?}, targets: &{:?}, bytes: include_bytes!({:?}) }},",
            source.sha256,
            source.targets,
            path.to_str().expect("UTF-8 asset path"),
        )
        .expect("write embedded asset row");
    }
    output.push_str("];\n\npub static UNITY_ASSETS: &[AssetEntry] = &[\n");
    for (relative, sha256) in unity_files {
        let path = root.join(&relative);
        writeln!(
            output,
            "    AssetEntry {{ relative_path: {relative:?}, sha256: {:?}, targets: &{:?}, bytes: include_bytes!({:?}) }},",
            sha256,
            COMMON,
            path.to_str().expect("UTF-8 asset path"),
        )
        .expect("write embedded unity asset row");
    }
    output.push_str("];\n");
    write_if_changed(out.join("asset_index.rs"), output).expect("write embedded asset index");
}
