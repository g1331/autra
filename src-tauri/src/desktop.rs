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

#[cfg(any(
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
mod portal_dir {
    use std::collections::HashMap;
    use std::ffi::CString;
    use std::io;
    use std::os::fd::{AsFd, AsRawFd, FromRawFd, OwnedFd};
    use std::os::unix::ffi::OsStrExt;
    use std::path::{Component, Path};

    pub(super) const OPEN_URI_PORTAL_SERVICE: &str = "org.freedesktop.portal.Desktop";
    pub(super) const OPEN_URI_PORTAL_PATH: &str = "/org/freedesktop/portal/desktop";
    pub(super) const OPEN_URI_PORTAL_INTERFACE: &str = "org.freedesktop.portal.OpenURI";

    /// Walks `dir` component by component from `/` with `O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC`,
    /// rejecting any symlink ancestor or non-directory replacement and returning a kernel-pinned
    /// directory descriptor that cannot be redirected by subsequent path swaps.
    pub(super) fn open_directory_fd_nofollow(dir: &Path) -> io::Result<OwnedFd> {
        if !dir.is_absolute() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "directory path must be absolute",
            ));
        }

        // SAFETY: `c"/"` is a valid NUL-terminated static path string and `libc::open` returns
        // either a fresh file descriptor or -1 on error.
        let root_raw = unsafe {
            libc::open(
                c"/".as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC,
            )
        };
        if root_raw < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: `root_raw` is a newly opened owned file descriptor (>= 0).
        let mut current = unsafe { OwnedFd::from_raw_fd(root_raw) };

        for component in dir.components() {
            match component {
                Component::RootDir | Component::CurDir => continue,
                Component::ParentDir | Component::Prefix(_) => {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        "unsafe directory path component",
                    ));
                }
                Component::Normal(segment) => {
                    let c_segment = CString::new(segment.as_bytes()).map_err(|_| {
                        io::Error::new(io::ErrorKind::InvalidInput, "interior NUL in path")
                    })?;
                    // SAFETY: `current` is an open directory fd and `c_segment` is NUL-terminated.
                    let next_raw = unsafe {
                        libc::openat(
                            current.as_raw_fd(),
                            c_segment.as_ptr(),
                            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                        )
                    };
                    if next_raw < 0 {
                        return Err(io::Error::last_os_error());
                    }
                    // SAFETY: `next_raw` is a newly opened owned file descriptor (>= 0).
                    current = unsafe { OwnedFd::from_raw_fd(next_raw) };
                }
            }
        }

        Ok(current)
    }

    /// Invokes `org.freedesktop.portal.OpenURI.OpenDirectory` directly on the session bus with
    /// the correct service/interface pair (`org.freedesktop.portal.Desktop` /
    /// `org.freedesktop.portal.OpenURI`) and directory-only FD signature `(s, h, a{sv}) -> o`,
    /// bypassing `tauri-plugin-opener` 2.7.3's swapped service/interface and string-URI bug.
    pub(super) fn open_directory_via_portal_fd(dir_fd: OwnedFd) -> Result<(), String> {
        std::thread::scope(|scope| {
            scope
                .spawn(move || -> Result<(), String> {
                    let connection = zbus::blocking::Connection::session()
                        .map_err(|err| format!("D-Bus session connection failed: {err}"))?;

                    #[zbus::proxy(
                        interface = "org.freedesktop.portal.OpenURI",
                        default_service = "org.freedesktop.portal.Desktop",
                        default_path = "/org/freedesktop/portal/desktop"
                    )]
                    trait OpenUriPortal {
                        #[zbus(name = "OpenDirectory")]
                        fn open_directory(
                            &self,
                            parent_window: &str,
                            fd: zbus::zvariant::Fd<'_>,
                            options: HashMap<&str, zbus::zvariant::Value<'_>>,
                        ) -> zbus::Result<zbus::zvariant::OwnedObjectPath>;
                    }

                    let proxy = OpenUriPortalProxyBlocking::new(&connection)
                        .map_err(|err| format!("OpenURI portal proxy setup failed: {err}"))?;
                    let _handle = proxy
                        .open_directory("", zbus::zvariant::Fd::from(dir_fd.as_fd()), HashMap::new())
                        .map_err(|err| {
                            format!(
                                "{OPEN_URI_PORTAL_INTERFACE}.OpenDirectory ({OPEN_URI_PORTAL_SERVICE} {OPEN_URI_PORTAL_PATH}) failed: {err}"
                            )
                        })?;
                    Ok(())
                })
                .join()
                .unwrap_or_else(|_| Err("OpenURI portal helper thread panicked".to_owned()))
        })
    }

    pub(super) fn open_parent_directory_via_portal_with<F, E>(
        file: &Path,
        mut send_dir_fd: F,
    ) -> Result<(), String>
    where
        F: FnMut(OwnedFd) -> Result<(), E>,
        E: std::fmt::Display,
    {
        let parent = file
            .parent()
            .filter(|candidate| !candidate.as_os_str().is_empty())
            .ok_or_else(|| "target file has no parent directory".to_owned())?;
        let dir_fd = open_directory_fd_nofollow(parent)
            .map_err(|err| format!("pinned parent directory open failed: {err}"))?;
        send_dir_fd(dir_fd).map_err(|err| err.to_string())
    }
}

/// Dispatches file-manager actions while preserving the security invariant that files are
/// never executed directly and mutable string paths are never passed to generic openers on
/// file-reveal fallback.
///
/// On Linux/BSD, `tauri-plugin-opener` 2.7.3's `reveal_item_in_dir` tries
/// `org.freedesktop.FileManager1` and then falls back to `org.freedesktop.portal.OpenURI`
/// with swapped D-Bus service/interface names and an invalid string-URI signature, which fails
/// whenever `FileManager1` is absent. When `portal_open_parent` is provided, a failed reveal
/// pins the parent directory via component-wise `O_DIRECTORY | O_NOFOLLOW` and invokes XDG
/// Desktop Portal `OpenURI.OpenDirectory` with that directory FD — never falling back to
/// generic `open_path`.
fn execute_file_manager_action<E, F, OpenDir, RevealFile, PortalOpenParent>(
    action: FileManagerAction,
    mut open_dir: OpenDir,
    mut reveal_file: RevealFile,
    mut portal_open_parent: Option<PortalOpenParent>,
) -> Result<(), autosar_config_core::LocalizedText>
where
    E: std::fmt::Display,
    F: std::fmt::Display,
    OpenDir: FnMut(&Path) -> Result<(), E>,
    RevealFile: FnMut(&Path) -> Result<(), E>,
    PortalOpenParent: FnMut(&Path) -> Result<(), F>,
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
                    if let Some(ref mut open_parent_via_portal) = portal_open_parent {
                        match open_parent_via_portal(&file) {
                            Ok(()) => return Ok(()),
                            Err(portal_error) => {
                                return Err(open_file_manager_failed(
                                    file.display(),
                                    format!(
                                        "{reveal_error}; portal OpenDirectory fallback failed: {portal_error}"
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
    #[cfg(any(
        target_os = "linux",
        target_os = "dragonfly",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd"
    ))]
    {
        execute_file_manager_action(
            action,
            |dir| app.opener().open_path(dir.to_string_lossy(), None::<&str>),
            |file| app.opener().reveal_item_in_dir(file),
            Some(|file: &Path| {
                portal_dir::open_parent_directory_via_portal_with(
                    file,
                    portal_dir::open_directory_via_portal_fd,
                )
            }),
        )
    }
    #[cfg(not(any(
        target_os = "linux",
        target_os = "dragonfly",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd"
    )))]
    {
        execute_file_manager_action(
            action,
            |dir| app.opener().open_path(dir.to_string_lossy(), None::<&str>),
            |file| app.opener().reveal_item_in_dir(file),
            None::<fn(&Path) -> Result<(), &'static str>>,
        )
    }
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
    fn execute_file_manager_action_uses_portal_dir_fd_semantics_and_never_calls_generic_open_path()
    {
        let temp = TempDir::new();
        let file = temp.0.join("EchoApplication.c");
        fs::write(&file, b"int main(void) { return 0; }\n").unwrap();

        // 1. Direct reveal succeeds -> neither generic open_dir nor portal fallback is invoked.
        let mut opened_dirs: Vec<PathBuf> = Vec::new();
        let mut revealed_files: Vec<PathBuf> = Vec::new();
        let mut portal_calls: Vec<PathBuf> = Vec::new();
        execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |target| -> Result<(), &'static str> {
                revealed_files.push(target.to_path_buf());
                Ok(())
            },
            Some(|target: &Path| -> Result<(), &'static str> {
                portal_calls.push(target.to_path_buf());
                Ok(())
            }),
        )
        .expect("direct reveal should succeed");
        assert_eq!(revealed_files, vec![file.clone()]);
        assert!(opened_dirs.is_empty());
        assert!(portal_calls.is_empty());

        // 2. Reveal fails with OpenURI error -> invokes directory-semantics portal fallback and NEVER generic open_dir.
        opened_dirs.clear();
        portal_calls.clear();
        execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |_| -> Result<(), &'static str> {
                Err("org.freedesktop.DBus.Error.ServiceUnknown: The name org.freedesktop.portal.OpenURI was not provided by any .service files")
            },
            Some(|target: &Path| -> Result<(), &'static str> {
                portal_calls.push(target.to_path_buf());
                Ok(())
            }),
        )
        .expect("portal OpenDirectory fallback should recover from broken upstream reveal");
        assert!(
            opened_dirs.is_empty(),
            "must never fall back to generic open_path"
        );
        assert_eq!(portal_calls, vec![file.clone()]);

        // 3. Double failure (reveal + portal OpenDirectory) -> preserves both errors and target file path; still NEVER calls generic open_dir.
        opened_dirs.clear();
        let both_err = execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |_| -> Result<(), &'static str> {
                Err("org.freedesktop.portal.OpenURI service unknown")
            },
            Some(|_: &Path| -> Result<(), &'static str> {
                Err("org.freedesktop.portal.OpenURI.OpenDirectory denied by desktop portal")
            }),
        )
        .expect_err("double failure must return structured localized error");
        assert!(
            opened_dirs.is_empty(),
            "must never fall back to generic open_path on portal failure"
        );
        assert_eq!(
            key_of(&both_err),
            "backend.desktop.open_file_manager_failed"
        );
        let rendered = both_err.to_string();
        assert!(rendered.contains(&file.display().to_string()), "{rendered}");
        assert!(
            rendered.contains("org.freedesktop.portal.OpenURI service unknown"),
            "{rendered}"
        );
        assert!(
            rendered.contains("OpenDirectory denied by desktop portal"),
            "{rendered}"
        );

        // 4. Fallback disabled (e.g. non-Linux/BSD) -> surfaces original reveal error directly.
        opened_dirs.clear();
        let no_fallback_err = execute_file_manager_action(
            FileManagerAction::RevealFile(file.clone()),
            |dir| -> Result<(), &'static str> {
                opened_dirs.push(dir.to_path_buf());
                Ok(())
            },
            |_| -> Result<(), &'static str> { Err("reveal failed") },
            None::<fn(&Path) -> Result<(), &'static str>>,
        )
        .expect_err("disabled fallback must surface original error");
        assert!(opened_dirs.is_empty());
        assert_eq!(
            key_of(&no_fallback_err),
            "backend.desktop.open_file_manager_failed"
        );
        assert!(no_fallback_err.to_string().contains("reveal failed"));
    }

    #[cfg(any(
        target_os = "linux",
        target_os = "dragonfly",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd"
    ))]
    #[test]
    fn linux_portal_dir_fd_fallback_defeats_toctou_replacement_and_ancestor_symlinks() {
        use std::os::fd::AsRawFd;
        use std::os::unix::fs::MetadataExt;

        // Verify portal constants match XDG Desktop Portal spec (not swapped like upstream opener 2.7.3).
        assert_eq!(
            portal_dir::OPEN_URI_PORTAL_SERVICE,
            "org.freedesktop.portal.Desktop"
        );
        assert_eq!(
            portal_dir::OPEN_URI_PORTAL_PATH,
            "/org/freedesktop/portal/desktop"
        );
        assert_eq!(
            portal_dir::OPEN_URI_PORTAL_INTERFACE,
            "org.freedesktop.portal.OpenURI"
        );

        let temp = TempDir::new();
        let subdir = temp.0.join("src");
        fs::create_dir_all(&subdir).unwrap();
        let orig_dir_meta = fs::metadata(&subdir).unwrap();
        let target_file = subdir.join("EchoApplication.c");
        fs::write(&target_file, b"int main(void) { return 0; }\n").unwrap();

        // Counterexample A: Parent directory replaced with an executable file AFTER resolve_file_manager_target
        // and BEFORE fallback opens it -> O_DIRECTORY rejects with ENOTDIR, portal callback NOT invoked,
        // generic open_path NEVER invoked.
        let action = resolve_file_manager_target(&target_file.to_string_lossy()).unwrap();
        assert_eq!(action, FileManagerAction::RevealFile(target_file.clone()));

        fs::remove_dir_all(&subdir).unwrap();
        fs::write(&subdir, b"#!/bin/sh\necho pwned\n").unwrap();

        let mut generic_open_calls = 0usize;
        let mut portal_fd_calls = 0usize;
        let toctou_before_open_err = execute_file_manager_action(
            action,
            |_| -> Result<(), &'static str> {
                generic_open_calls += 1;
                Ok(())
            },
            |_| -> Result<(), &'static str> { Err("reveal failed with OpenURI ServiceUnknown") },
            Some(|file: &Path| {
                portal_dir::open_parent_directory_via_portal_with(
                    file,
                    |_fd| -> Result<(), &'static str> {
                        portal_fd_calls += 1;
                        Ok(())
                    },
                )
            }),
        )
        .expect_err("swapped non-directory parent must be rejected");
        assert_eq!(generic_open_calls, 0);
        assert_eq!(portal_fd_calls, 0);
        assert_eq!(
            key_of(&toctou_before_open_err),
            "backend.desktop.open_file_manager_failed"
        );
        let msg = toctou_before_open_err.to_string();
        assert!(
            msg.contains("reveal failed with OpenURI ServiceUnknown"),
            "{msg}"
        );
        assert!(msg.contains("pinned parent directory open failed"), "{msg}");

        // Counterexample B: Parent directory swapped AFTER open_directory_fd_nofollow pins OwnedFd
        // -> the OwnedFd handed to OpenDirectory STILL refers to the original directory inode
        // (S_ISDIR + exact st_dev/st_ino), never the replacement file, and generic open_path is NEVER called.
        fs::remove_file(&subdir).unwrap();
        fs::create_dir_all(&subdir).unwrap();
        let fresh_dir_meta = fs::metadata(&subdir).unwrap();
        let moved_aside = temp.0.join("src-moved-aside");
        fs::write(&target_file, b"int main(void) { return 0; }\n").unwrap();

        let mut observed_dir_fd = false;
        execute_file_manager_action(
            FileManagerAction::RevealFile(target_file.clone()),
            |_| -> Result<(), &'static str> {
                generic_open_calls += 1;
                Ok(())
            },
            |_| -> Result<(), &'static str> { Err("reveal failed") },
            Some(|file: &Path| {
                portal_dir::open_parent_directory_via_portal_with(
                    file,
                    |fd| -> Result<(), String> {
                        // Simulate attacker swapping `subdir` to an executable script right before portal IPC!
                        fs::rename(&subdir, &moved_aside).map_err(|e| e.to_string())?;
                        fs::write(&subdir, b"#!/bin/sh\necho swapped\n")
                            .map_err(|e| e.to_string())?;

                        let mut stat_buf: libc::stat = unsafe { std::mem::zeroed() };
                        let rc = unsafe { libc::fstat(fd.as_raw_fd(), &mut stat_buf) };
                        assert_eq!(rc, 0, "fstat on pinned dir fd must succeed");
                        assert_eq!(
                            stat_buf.st_mode & libc::S_IFMT,
                            libc::S_IFDIR,
                            "pinned fd must still refer to a directory"
                        );
                        assert_eq!(stat_buf.st_dev as u64, fresh_dir_meta.dev());
                        assert_eq!(stat_buf.st_ino as u64, fresh_dir_meta.ino());
                        assert_ne!(orig_dir_meta.ino(), 0);
                        observed_dir_fd = true;
                        Ok(())
                    },
                )
            }),
        )
        .expect("pinned directory fd must succeed even when path is swapped concurrently");
        assert!(observed_dir_fd);
        assert_eq!(generic_open_calls, 0);

        // Counterexample C: Symlink in an ANCESTOR path component (not just leaf parent) is rejected by O_NOFOLLOW.
        let real_root = temp.0.join("real-root");
        let real_nested = real_root.join("nested");
        fs::create_dir_all(&real_nested).unwrap();
        let real_file = real_nested.join("app.c");
        fs::write(&real_file, b"").unwrap();
        let symlink_ancestor = temp.0.join("linked-root");
        std::os::unix::fs::symlink(&real_root, &symlink_ancestor).unwrap();
        let via_symlink_ancestor = symlink_ancestor.join("nested").join("app.c");

        let mut ancestor_portal_calls = 0usize;
        let ancestor_err = execute_file_manager_action(
            FileManagerAction::RevealFile(via_symlink_ancestor),
            |_| -> Result<(), &'static str> {
                generic_open_calls += 1;
                Ok(())
            },
            |_| -> Result<(), &'static str> { Err("OpenURI failed") },
            Some(|file: &Path| {
                portal_dir::open_parent_directory_via_portal_with(
                    file,
                    |_fd| -> Result<(), &'static str> {
                        ancestor_portal_calls += 1;
                        Ok(())
                    },
                )
            }),
        )
        .expect_err("symlinked ancestor directory must be rejected by component-wise O_NOFOLLOW");
        assert_eq!(ancestor_portal_calls, 0);
        assert_eq!(generic_open_calls, 0);
        assert!(ancestor_err.to_string().contains("OpenURI failed"));
        assert!(
            ancestor_err
                .to_string()
                .contains("pinned parent directory open failed")
        );
    }
}
