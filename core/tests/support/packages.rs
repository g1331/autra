use std::{collections::BTreeMap, fs, path::Path};

pub(crate) fn payload(root: &Path) -> BTreeMap<String, Vec<u8>> {
    package_tree(root)
        .into_iter()
        .filter_map(|(path, bytes)| bytes.map(|data| (path, data)))
        .collect()
}

#[cfg(all(feature = "native-tests", any(windows, target_os = "linux")))]
pub(crate) fn copy_package(source: &Path, destination: &Path) {
    for (name, bytes) in payload(source) {
        let path = destination.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }
}

pub(crate) fn package_tree(root: &Path) -> BTreeMap<String, Option<Vec<u8>>> {
    fn visit(root: &Path, directory: &Path, entries: &mut BTreeMap<String, Option<Vec<u8>>>) {
        for entry in fs::read_dir(directory).unwrap() {
            let path = entry.unwrap().path();
            let kind = fs::symlink_metadata(&path).unwrap().file_type();
            let name = path
                .strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            assert!(!kind.is_symlink(), "unexpected link: {}", path.display());
            if kind.is_dir() {
                entries.insert(name, None);
                visit(root, &path, entries);
            } else {
                assert!(kind.is_file(), "unexpected entry: {}", path.display());
                entries.insert(name, Some(fs::read(path).unwrap()));
            }
        }
    }
    let mut entries = BTreeMap::new();
    visit(root, root, &mut entries);
    entries
}

pub(crate) fn assert_offline_build_readme(root: &Path, windows: bool) {
    let text = fs::read_to_string(root.join("README.md")).unwrap();
    assert_eq!(
        text.lines().find(|line| line.starts_with("cmake -S ")),
        Some(
            "cmake -S . -B build -G Ninja -DCMAKE_EXPORT_COMPILE_COMMANDS=ON -DCMAKE_C_COMPILER=gcc"
        )
    );
    for expected in [
        "CMake + Ninja + CTest",
        "cmake --build build",
        "ctest --test-dir build --output-on-failure",
        "build/compile_commands.json",
        "No Python, Git, Rust, Node or repository checkout is required",
        "app/",
    ] {
        assert!(
            text.contains(expected),
            "{}: missing {expected}",
            root.display()
        );
    }
    assert!(
        !text.contains("{{")
            && !text.contains("ecu-tool.py")
            && !text.contains("HostBatchV2")
            && !text.contains("HostBatchV3")
    );
    let cmake = fs::read_to_string(root.join("CMakeLists.txt")).unwrap();
    for expected in [
        "project(autra_ecu LANGUAGES C)",
        "add_library(autra_ecu OBJECT",
        "set(AUTRA_FLAGS ",
        "set(AUTRA_EXTRA_INCLUDES ",
        "set(AUTRA_EXTRA_SOURCES ",
        "set(AUTRA_CONTROL_SOURCE ",
    ] {
        assert!(cmake.contains(expected), "missing {expected}");
    }
    for artifact in [&text, &cmake] {
        assert!(!artifact.contains("autsaro_ecu") && !artifact.contains("AUTSARO_"));
    }
    assert_eq!(
        fs::read_to_string(root.join(".clangd")).unwrap(),
        "CompileFlags:\n  CompilationDatabase: build\nDiagnostics:\n  UnusedIncludes: None\n"
    );
    let target: serde_json::Value =
        serde_json::from_slice(&fs::read(root.join("target.json")).unwrap()).unwrap();
    let lock = &target["toolchain"];
    if windows {
        for expected in ["Windows x64", "```powershell"] {
            assert!(text.contains(expected), "missing {expected}");
        }
        assert_eq!(lock["target"], "x86_64-w64-mingw32");
    } else {
        for expected in ["Linux x64", "```sh"] {
            assert!(text.contains(expected), "missing {expected}");
        }
        assert_eq!(lock["target"], "x86_64-linux-gnu");
    }
}
