use crate::workbench::AppState;
use autosar_config_core::arxml::{is_project_manifest_file_name, resolve_project_manifest_path};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use tauri::State;
use tauri_plugin_opener::OpenerExt;

#[cfg(not(feature = "native-webdriver"))]
pub(crate) const EXTERNAL_OPEN_EVENT: &str = "autra://open-external";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) enum ExternalOpenKind {
    Project,
    Dbc,
    Arxml,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct ExternalOpenRequest {
    pub kind: ExternalOpenKind,
    pub paths: Vec<String>,
}

fn extension_is_ascii_ignore_case(path: &Path, expected: &str) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case(expected))
}

fn resolve_candidate_path(raw: &str, cwd: Option<&Path>) -> PathBuf {
    let candidate = PathBuf::from(raw);
    if candidate.is_absolute() {
        candidate
    } else if let Some(base) = cwd {
        base.join(candidate)
    } else {
        candidate
    }
}

/// Parses OS launch / second-instance CLI arguments into a structured open request.
///
/// Priority order: project manifest (`.autra`, `workbench-project.json`, or project directory)
/// > `.dbc` files > `.arxml` files. Flags starting with `-` are ignored.
pub(crate) fn parse_launch_request(
    argv: &[String],
    cwd: Option<&Path>,
) -> Option<ExternalOpenRequest> {
    let mut dbc_paths = Vec::new();
    let mut arxml_paths = Vec::new();
    for arg in argv.iter().skip(1) {
        let trimmed = arg.trim();
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }
        let resolved = resolve_candidate_path(trimmed, cwd);
        if resolved
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(is_project_manifest_file_name)
        {
            return Some(ExternalOpenRequest {
                kind: ExternalOpenKind::Project,
                paths: vec![resolved.to_string_lossy().into_owned()],
            });
        }
        if resolved.is_dir()
            && let Ok(manifest) = resolve_project_manifest_path(&resolved)
        {
            return Some(ExternalOpenRequest {
                kind: ExternalOpenKind::Project,
                paths: vec![manifest.to_string_lossy().into_owned()],
            });
        }
        if extension_is_ascii_ignore_case(&resolved, "dbc") {
            dbc_paths.push(resolved.to_string_lossy().into_owned());
        } else if extension_is_ascii_ignore_case(&resolved, "arxml") {
            arxml_paths.push(resolved.to_string_lossy().into_owned());
        }
    }
    if !dbc_paths.is_empty() {
        return Some(ExternalOpenRequest {
            kind: ExternalOpenKind::Dbc,
            paths: dbc_paths,
        });
    }
    if !arxml_paths.is_empty() {
        return Some(ExternalOpenRequest {
            kind: ExternalOpenKind::Arxml,
            paths: arxml_paths,
        });
    }
    None
}

#[derive(Debug, PartialEq, Eq)]
enum FileManagerAction {
    OpenDirectory(PathBuf),
    RevealFile(PathBuf),
}

fn looks_like_url(value: &str) -> bool {
    if value.contains("://") {
        return true;
    }
    if let Some((scheme, _)) = value.split_once(':') {
        // Allow single-letter Windows drive prefixes (`C:\...`, `D:/...`), reject URL schemes.
        if scheme.len() >= 2
            && scheme
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '+' | '-' | '.'))
        {
            return true;
        }
    }
    false
}

fn open_file_manager_failed(
    path: impl std::fmt::Display,
    error: impl std::fmt::Display,
) -> autosar_config_core::LocalizedText {
    autosar_config_core::product_message!(
        "backend.desktop.open_file_manager_failed",
        "path" => path,
        "error" => error
    )
}

fn resolve_file_manager_target(
    raw_path: &str,
) -> Result<FileManagerAction, autosar_config_core::LocalizedText> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(autosar_config_core::product_message!(
            "backend.desktop.path_required"
        ));
    }
    if looks_like_url(trimmed) {
        return Err(autosar_config_core::product_message!(
            "backend.desktop.unsafe_path",
            "path" => trimmed
        ));
    }
    let path = Path::new(trimmed);
    if !path.is_absolute()
        || path
            .components()
            .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(autosar_config_core::product_message!(
            "backend.desktop.unsafe_path",
            "path" => trimmed
        ));
    }
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(autosar_config_core::product_message!(
                "backend.desktop.path_not_found",
                "path" => trimmed
            ));
        }
        Err(error) => {
            return Err(open_file_manager_failed(trimmed, error));
        }
    };
    if meta.file_type().is_symlink() {
        return Err(autosar_config_core::product_message!(
            "backend.desktop.unsafe_path",
            "path" => trimmed
        ));
    }
    if meta.is_dir() {
        Ok(FileManagerAction::OpenDirectory(path.to_path_buf()))
    } else if meta.is_file() {
        Ok(FileManagerAction::RevealFile(path.to_path_buf()))
    } else {
        Err(autosar_config_core::product_message!(
            "backend.desktop.unsafe_path",
            "path" => trimmed
        ))
    }
}

fn validated_parent_directory(file: &Path) -> Option<PathBuf> {
    let parent = file.parent()?;
    if parent.as_os_str().is_empty() {
        return None;
    }
    let meta = fs::symlink_metadata(parent).ok()?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return None;
    }
    Some(parent.to_path_buf())
}

/// Dispatches file-manager actions while preserving the security invariant that files are
/// never executed directly.
///
/// On Linux/BSD, `tauri-plugin-opener` 2.7.3's `reveal_item_in_dir` tries
/// `org.freedesktop.FileManager1` and then falls back to `org.freedesktop.portal.OpenURI`
/// with swapped D-Bus service/interface names, which fails whenever `FileManager1` is absent.
/// When `fallback_to_parent_dir` is enabled, a failed reveal safely falls back to opening the
/// validated containing directory via `open_dir` instead of opening the file itself.
fn execute_file_manager_action<E, OpenDir, RevealFile>(
    action: FileManagerAction,
    fallback_to_parent_dir: bool,
    mut open_dir: OpenDir,
    mut reveal_file: RevealFile,
) -> Result<(), autosar_config_core::LocalizedText>
where
    E: std::fmt::Display,
    OpenDir: FnMut(&Path) -> Result<(), E>,
    RevealFile: FnMut(&Path) -> Result<(), E>,
{
    match action {
        FileManagerAction::OpenDirectory(dir) => {
            open_dir(&dir).map_err(|error| open_file_manager_failed(dir.display(), error))
        }
        FileManagerAction::RevealFile(file) => {
            // Reveal the file inside its parent folder; never execute the file directly.
            match reveal_file(&file) {
                Ok(()) => Ok(()),
                Err(reveal_error) => {
                    if fallback_to_parent_dir
                        && let Some(parent) = validated_parent_directory(&file)
                    {
                        match open_dir(&parent) {
                            Ok(()) => return Ok(()),
                            Err(dir_error) => {
                                return Err(open_file_manager_failed(
                                    file.display(),
                                    format!(
                                        "{reveal_error}; parent directory fallback failed: {dir_error}"
                                    ),
                                ));
                            }
                        }
                    }
                    Err(open_file_manager_failed(file.display(), reveal_error))
                }
            }
        }
    }
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn open_in_file_manager(
    app: tauri::AppHandle,
    path: String,
) -> Result<(), autosar_config_core::LocalizedText> {
    let action = resolve_file_manager_target(&path)?;
    let fallback_to_parent_dir = cfg!(any(
        target_os = "linux",
        target_os = "dragonfly",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd"
    ));
    execute_file_manager_action(
        action,
        fallback_to_parent_dir,
        |dir| app.opener().open_path(dir.to_string_lossy(), None::<&str>),
        |file| app.opener().reveal_item_in_dir(file),
    )
}

pub(crate) const CUSTOM_TEST_DOCS_URL: &str = "https://github.com/g1331/autra/blob/master/docs/development/testing/native.md#custom-app-tests";

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn open_custom_test_docs(
    app: tauri::AppHandle,
) -> Result<(), autosar_config_core::LocalizedText> {
    app.opener()
        .open_url(CUSTOM_TEST_DOCS_URL, None::<&str>)
        .map_err(|error| error.to_string().into())
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) fn take_pending_external_open(
    state: State<'_, Arc<AppState>>,
) -> Option<ExternalOpenRequest> {
    state.take_pending_external_open()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TempDir(PathBuf);
    impl TempDir {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let dir = std::env::temp_dir().join(format!(
                "autra-desktop-test-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&dir).unwrap();
            let dir = PathBuf::from(crate::workbench::display_path_string(
                &fs::canonicalize(&dir).unwrap(),
            ));
            Self(dir)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn key_of(error: &autosar_config_core::LocalizedText) -> String {
        serde_json::to_value(error).unwrap()["key"]
            .as_str()
            .unwrap_or_default()
            .to_owned()
    }

    #[test]
    fn parse_launch_request_classifies_autra_legacy_dir_dbc_and_arxml() {
        let temp = TempDir::new();
        let autra_file = temp.0.join("Chassis.autra");
        fs::write(&autra_file, "{}").unwrap();

        let from_file = parse_launch_request(
            &["autra".into(), "--verbose".into(), "Chassis.autra".into()],
            Some(&temp.0),
        )
        .unwrap();
        assert_eq!(from_file.kind, ExternalOpenKind::Project);
        assert_eq!(
            from_file.paths,
            vec![autra_file.to_string_lossy().into_owned()]
        );

        let from_dir = parse_launch_request(
            &["autra".into(), temp.0.to_string_lossy().into_owned()],
            None,
        )
        .unwrap();
        assert_eq!(from_dir.kind, ExternalOpenKind::Project);
        assert_eq!(
            from_dir.paths,
            vec![autra_file.to_string_lossy().into_owned()]
        );

        let dbc = parse_launch_request(
            &["autra".into(), "bus1.dbc".into(), "bus2.DBC".into()],
            Some(&temp.0),
        )
        .unwrap();
        assert_eq!(dbc.kind, ExternalOpenKind::Dbc);
        assert_eq!(dbc.paths.len(), 2);

        let arxml =
            parse_launch_request(&["autra".into(), "ecuc.arxml".into()], Some(&temp.0)).unwrap();
        assert_eq!(arxml.kind, ExternalOpenKind::Arxml);
        assert_eq!(arxml.paths.len(), 1);

        assert!(parse_launch_request(&["autra".into(), "--flag".into()], Some(&temp.0)).is_none());
    }

    #[test]
    fn custom_test_docs_url_points_to_existing_native_doc_anchor() {
        assert!(
            CUSTOM_TEST_DOCS_URL.ends_with("docs/development/testing/native.md#custom-app-tests")
        );
        let doc = include_str!("../../docs/development/testing/native.md");
        assert!(doc.contains("<a id=\"custom-app-tests\"></a>"));
        assert!(doc.contains("app/tests/*.c"));
        assert!(doc.contains("Mock_Rte"));
        assert!(doc.contains("ctest --test-dir build -R '^app_'"));
    }

    #[test]
    fn resolve_file_manager_target_allows_dirs_and_reveals_files_but_rejects_unsafe_inputs() {
        let temp = TempDir::new();
        let file = temp.0.join("ecu_host.exe");
        fs::write(&file, b"binary").unwrap();

        assert_eq!(
            resolve_file_manager_target(&temp.0.to_string_lossy()).unwrap(),
            FileManagerAction::OpenDirectory(temp.0.clone())
        );
        // Executable files are NEVER opened directly; they are only revealed in their folder.
        assert_eq!(
            resolve_file_manager_target(&file.to_string_lossy()).unwrap(),
            FileManagerAction::RevealFile(file.clone())
        );

        assert_eq!(
            key_of(&resolve_file_manager_target("   ").unwrap_err()),
            "backend.desktop.path_required"
        );
        for unsafe_input in [
            "https://example.com",
            "file:///etc/passwd",
            "mailto:dev@example.com",
            "relative/path",
            &format!("{}/../escape", temp.0.display()),
        ] {
            assert_eq!(
                key_of(&resolve_file_manager_target(unsafe_input).unwrap_err()),
                "backend.desktop.unsafe_path",
                "expected unsafe rejection for {unsafe_input}"
            );
        }
        assert_eq!(
            key_of(
                &resolve_file_manager_target(&temp.0.join("missing").to_string_lossy())
                    .unwrap_err()
            ),
            "backend.desktop.path_not_found"
        );

        #[cfg(unix)]
        {
            let link = temp.0.join("link-to-file");
            std::os::unix::fs::symlink(&file, &link).unwrap();
            assert_eq!(
                key_of(&resolve_file_manager_target(&link.to_string_lossy()).unwrap_err()),
                "backend.desktop.unsafe_path"
            );
        }
    }

    fn render_catalog_template(
        locale: &str,
        key: &str,
        params: &serde_json::Map<String, serde_json::Value>,
    ) -> String {
        let catalog: serde_json::Value =
            serde_json::from_str(include_str!("../../core/src/messages.json"))
                .expect("valid messages.json");
        let template = catalog[locale][key]
            .as_str()
            .unwrap_or_else(|| panic!("missing template {locale}:{key}"));
        let mut rendered = String::new();
        let mut remaining = template;
        while let Some(start) = remaining.find("{{") {
            rendered.push_str(&remaining[..start]);
            let rest = &remaining[start + 2..];
            let end = rest.find("}}").expect("closed placeholder");
            let name = &rest[..end];
            let value = params
                .get(name)
                .and_then(serde_json::Value::as_str)
                .unwrap_or_else(|| panic!("missing parameter {name:?} for {locale}:{key}"));
            rendered.push_str(value);
            remaining = &rest[end + 2..];
        }
        rendered.push_str(remaining);
        rendered
    }

    #[test]
    fn open_file_manager_failed_renders_path_in_both_locales() {
        let sample_path = "/workspace/Chassis/ECU.autra";
        let sample_error = "permission denied";
        let message = open_file_manager_failed(sample_path, sample_error);
        let wire = serde_json::to_value(&message).unwrap();
        assert_eq!(wire["key"], "backend.desktop.open_file_manager_failed");
        let params = wire["params"].as_object().unwrap();
        assert_eq!(
            params.get("path").and_then(|v| v.as_str()),
            Some(sample_path)
        );
        assert_eq!(
            params.get("error").and_then(|v| v.as_str()),
            Some(sample_error)
        );

        let rendered_en = message.to_string();
        assert_eq!(
            rendered_en,
            format!("Could not open {sample_path} in the file manager: {sample_error}")
        );
        assert!(rendered_en.contains(sample_path));
        assert!(!rendered_en.contains("{path}"));
        assert!(!rendered_en.contains("{error}"));

        let rendered_zh =
            render_catalog_template("zh-CN", "backend.desktop.open_file_manager_failed", params);
        assert_eq!(
            rendered_zh,
            format!("无法在文件管理器中打开 {sample_path}：{sample_error}")
        );
        assert!(rendered_zh.contains(sample_path));
        assert!(!rendered_zh.contains("{path}"));
        assert!(!rendered_zh.contains("{error}"));

        #[cfg(unix)]
        {
            let temp = TempDir::new();
            let file = temp.0.join("ecu_host.exe");
            fs::write(&file, b"binary").unwrap();
            let invalid_child = file.join("child").to_string_lossy().into_owned();
            let err = resolve_file_manager_target(&invalid_child).unwrap_err();
            let err_wire = serde_json::to_value(&err).unwrap();
            assert_eq!(err_wire["key"], "backend.desktop.open_file_manager_failed");
            let err_params = err_wire["params"].as_object().unwrap();
            assert_eq!(
                err_params.get("path").and_then(|v| v.as_str()),
                Some(invalid_child.as_str())
            );
            let err_en = err.to_string();
            assert!(err_en.contains(&invalid_child));
            assert!(!err_en.contains("{path}"));
            let err_zh = render_catalog_template(
                "zh-CN",
                "backend.desktop.open_file_manager_failed",
                err_params,
            );
            assert!(err_zh.contains(&invalid_child));
            assert!(!err_zh.contains("{path}"));
        }
    }

    #[test]
    fn execute_file_manager_action_falls_back_to_parent_dir_when_linux_reveal_fails_with_openuri() {
        let temp = TempDir::new();
        let file = temp.0.join("EchoApplication.c");
        fs::write(&file, b"int main(void) { return 0; }\n").unwrap();

        // 1. Direct reveal succeeds -> parent directory fallback is never invoked.
        let mut opened_dirs: Vec<PathBuf> = Vec::new();
        let mut revealed_files: Vec<PathBuf> = Vec::new();
        execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            true,
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |target| -> Result<(), &'static str> {
                revealed_files.push(target.to_path_buf());
                Ok(())
            },
        )
        .expect("direct reveal should succeed");
        assert_eq!(revealed_files, vec![file.clone()]);
        assert!(opened_dirs.is_empty());

        // 2. Reveal fails with Linux OpenURI D-Bus error -> safely opens containing folder (never the file).
        opened_dirs.clear();
        execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            true,
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |_| -> Result<(), &'static str> {
                Err("org.freedesktop.DBus.Error.ServiceUnknown: The name org.freedesktop.portal.OpenURI was not provided by any .service files")
            },
        )
        .expect("parent directory fallback should recover from OpenURI failure");
        assert_eq!(opened_dirs, vec![temp.0.clone()]);
        assert_ne!(opened_dirs[0], file);

        // 3. Both reveal and parent fallback fail -> preserves both diagnostics with target file path.
        let both_err = execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            true,
            |_| -> Result<(), &'static str> {
                Err("Launcher \"xdg-open\" failed with exit status 4")
            },
            |_| -> Result<(), &'static str> {
                Err("org.freedesktop.portal.OpenURI service unknown")
            },
        )
        .expect_err("double failure must return structured localized error");
        assert_eq!(
            key_of(&both_err),
            "backend.desktop.open_file_manager_failed"
        );
        let rendered = both_err.to_string();
        assert!(rendered.contains(&file.display().to_string()), "{rendered}");
        assert!(
            rendered.contains("org.freedesktop.portal.OpenURI"),
            "{rendered}"
        );
        assert!(rendered.contains("xdg-open"), "{rendered}");

        // 4. Fallback disabled -> does not invoke open_dir when reveal fails.
        opened_dirs.clear();
        let no_fallback_err = execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            false,
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |_| -> Result<(), &'static str> { Err("reveal failed") },
        )
        .expect_err("disabled fallback must surface original error");
        assert!(opened_dirs.is_empty());
        assert_eq!(
            key_of(&no_fallback_err),
            "backend.desktop.open_file_manager_failed"
        );
        assert!(no_fallback_err.to_string().contains("reveal failed"));

        // 5. Symlinked parent directory is rejected by validated_parent_directory.
        #[cfg(unix)]
        {
            let real_subdir = temp.0.join("real");
            fs::create_dir_all(&real_subdir).unwrap();
            let real_file = real_subdir.join("app.c");
            fs::write(&real_file, b"").unwrap();
            let symlink_dir = temp.0.join("linked");
            std::os::unix::fs::symlink(&real_subdir, &symlink_dir).unwrap();
            let via_symlink_parent = symlink_dir.join("app.c");
            assert!(validated_parent_directory(&via_symlink_parent).is_none());

            opened_dirs.clear();
            let sym_err = execute_file_manager_action(
                FileManagerAction::RevealFile(via_symlink_parent),
                true,
                |dir| -> Result<(), &'static str> {
                    opened_dirs.push(dir.to_path_buf());
                    Ok(())
                },
                |_| -> Result<(), &'static str> { Err("OpenURI failed") },
            )
            .expect_err("must not open symlinked parent directory");
            assert!(opened_dirs.is_empty());
            assert!(sym_err.to_string().contains("OpenURI failed"));
        }
    }
}
