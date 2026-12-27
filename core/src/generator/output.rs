use crate::model::{
    GenerationPreview, GenerationPreviewFile, GenerationPreviewFileContent, GenerationReport,
    Issue, PreviewFileContentStatus,
};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::ffi::OsStr;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

const MAX_PREVIEW_FILE_BYTES: u64 = 2 * 1024 * 1024;

pub const BUILD_MARKER_FILE: &str = ".autra-build.json";
const BUILD_MARKER_FORMAT: u32 = 1;
const BUILD_MARKER_TOOL: &str = "autra";

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct BuildDirectoryMarker {
    format_version: u32,
    tool: String,
    source_directory: String,
}

fn is_transient_fs_lock(error: &std::io::Error) -> bool {
    if error.kind() == std::io::ErrorKind::PermissionDenied {
        return true;
    }
    #[cfg(windows)]
    {
        matches!(error.raw_os_error(), Some(5 | 32 | 145))
    }
    #[cfg(not(windows))]
    {
        false
    }
}

fn retry_transient_fs<T>(mut op: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    const DELAYS_MS: [u64; 8] = [20, 40, 60, 80, 120, 160, 200, 250];
    let mut attempt = 0usize;
    loop {
        match op() {
            Ok(value) => return Ok(value),
            Err(error) if is_transient_fs_lock(&error) && attempt < DELAYS_MS.len() => {
                std::thread::sleep(Duration::from_millis(DELAYS_MS[attempt]));
                attempt += 1;
            }
            Err(error) => return Err(error),
        }
    }
}

/// Removes a managed temporary directory with brief retries for transient
/// Windows handle/indexer locks (`os error 5` / sharing violation).
pub fn remove_dir_all_best_effort(path: &Path) {
    let _ = retry_transient_fs(|| match fs::remove_dir_all(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        other => other,
    });
}

fn remove_dir_contents_best_effort(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if is_reparse_point(&meta) || !meta.file_type().is_dir() {
            let _ = retry_transient_fs(|| match fs::remove_file(&path) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                other => other,
            });
        } else {
            remove_dir_all_best_effort(&path);
        }
    }
}

fn set_file_modified_best_effort(path: &Path, modified: SystemTime) {
    if let Ok(file) = fs::OpenOptions::new().write(true).open(path) {
        let _ = file.set_modified(modified);
    }
}

fn existing_unchanged_mtime(output: &Path, name: &str, new_bytes: &[u8]) -> Option<SystemTime> {
    let existing = read_existing_prepared_file(output, name).ok()??;
    if existing.bytes != new_bytes {
        return None;
    }
    existing.modified
}

/// Removes older `.autosar-config-backup-*` containers for `output_name`, retaining at most
/// the latest backup (`keep_backup_root`) for safe rollback without unbounded growth.
fn prune_stale_generation_backups(
    parent: &Path,
    output_name: &OsStr,
    keep_backup_root: Option<&Path>,
) {
    let Ok(entries) = fs::read_dir(parent) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if keep_backup_root.is_some_and(|keep| keep == path) {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if !name.starts_with(".autosar-config-backup-layers-") {
            continue;
        }
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if is_reparse_point(&meta) || !meta.file_type().is_dir() {
            continue;
        }
        if path.join(output_name).is_dir() && path.join(output_name).join(".complete").is_file() {
            remove_dir_all_best_effort(&path);
        }
    }
}

fn is_user_owned(path: &str) -> bool {
    path.starts_with("app/")
}

fn is_app_test_seed(path: &str) -> bool {
    path == crate::integration::emit::app_tests::APP_TEST_EXAMPLE_PATH
}

/// Returns true when user-owned `app/tests/` already contains at least one entry,
/// preventing regeneration from re-seeding `test_app_example.c` over custom user tests.
fn app_tests_already_populated(output: &Path) -> io::Result<bool> {
    let dir = output.join("app/tests");
    let Some(metadata) = metadata_if_present(&dir)? else {
        return Ok(false);
    };
    if is_reparse_point(&metadata) || !metadata.file_type().is_dir() {
        return Ok(true);
    }
    Ok(fs::read_dir(&dir)?.next().is_some())
}

fn is_reparse_point(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

pub(crate) fn reserve_directory(
    parent: &Path,
    role: &str,
    output_name: &OsStr,
) -> Result<PathBuf, crate::LocalizedText> {
    static NEXT_SUFFIX: AtomicU64 = AtomicU64::new(0);

    #[cfg(unix)]
    let builder = {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = fs::DirBuilder::new();
        builder.mode(0o700);
        builder
    };
    #[cfg(not(unix))]
    let builder = fs::DirBuilder::new();
    // A Windows directory being removed can still reject creation at the same path.
    while let Ok(suffix) = NEXT_SUFFIX.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |next| {
        next.checked_add(1)
    }) {
        let candidate = parent.join(format!(
            ".autosar-config-{role}-{}-{suffix}",
            std::process::id()
        ));
        if candidate.file_name() == Some(output_name) {
            continue;
        }
        match builder.create(&candidate) {
            Ok(()) => return Ok(candidate),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(
                    crate::product_message!("backend.generation.temporary_directory_failed", "path" => candidate.display(), "error" => error.to_string()),
                );
            }
        }
    }
    Err(crate::product_message!(
        "backend.generation.temporary_directory_exhausted"
    ))
}

fn check_no_links(dir: &Path, root: &Path) -> Result<(), crate::LocalizedText> {
    for entry in fs::read_dir(dir).map_err(|e| crate::LocalizedText::from(e.to_string()))? {
        let entry = entry.map_err(|e| crate::LocalizedText::from(e.to_string()))?;
        let path = entry.path();
        #[allow(
            clippy::disallowed_methods,
            reason = "normalizes Windows path separators of an existing file name"
        )]
        let name = path
            .strip_prefix(root)
            .map_err(|e| crate::LocalizedText::from(e.to_string()))?
            .to_str()
            .ok_or_else(|| crate::product_message!("backend.generation.output_name_not_utf8"))?
            .replace('\\', "/");
        let metadata =
            fs::symlink_metadata(&path).map_err(|e| crate::LocalizedText::from(e.to_string()))?;
        if is_reparse_point(&metadata) {
            return Err(
                crate::product_message!("backend.generation.output_link_refused", "path" => name),
            );
        }
        if metadata.file_type().is_dir() {
            check_no_links(&path, root)?;
        }
    }
    Ok(())
}

// Include both current package layouts and legacy delivery layers so obsolete
// generated files disappear even when their layer is no longer emitted.
pub(crate) const OWNED_DIRECTORIES: &[&str] = &[
    "generated",
    "common",
    "bsw",
    "mcal",
    "os",
    "kernel",
    "integration",
    "inputs",
    "meta",
    "include",
    "tools",
    "runtime",
    "third_party",
    "cmake",
];
const OWNED_ROOT_FILES: &[&str] = &[
    "CMakeLists.txt",
    "autra_gendata.cmake",
    "target.json",
    "contract.json",
    "README.md",
    "LICENSE",
    "NOTICE",
];
const CLANGD: &str = ".clangd";
const GITIGNORE: &str = ".gitignore";

fn owned_layers(include_common_and_clangd: bool) -> impl Iterator<Item = &'static str> {
    OWNED_DIRECTORIES
        .iter()
        .chain(OWNED_ROOT_FILES)
        .copied()
        .filter(move |name| *name != "common" || include_common_and_clangd)
        .chain(include_common_and_clangd.then_some(CLANGD))
}

fn metadata_if_present(path: &Path) -> io::Result<Option<fs::Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => Ok(Some(metadata)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

/// Check ownership before touching an existing package. User and IDE layers
/// are left in place and are never traversed.
fn verify_output_directory(dir: &Path, emits_clangd: bool) -> Result<(), crate::LocalizedText> {
    let Some(metadata) = metadata_if_present(dir).map_err(|error| error.to_string())? else {
        return Ok(());
    };
    if is_reparse_point(&metadata) || !metadata.file_type().is_dir() {
        return Err(
            crate::product_message!("backend.generation.output_not_plain_directory", "path" => dir.display()),
        );
    }
    if fs::read_dir(dir)
        .map_err(|e| crate::LocalizedText::from(e.to_string()))?
        .next()
        .is_none()
    {
        return Ok(());
    }
    let recognized = (dir.join("CMakeLists.txt").is_file() && dir.join("target.json").is_file())
        || dir.join("contract.json").is_file()
        || dir.join("meta/contract.json").is_file()
        || dir
            .join(crate::integration::GENDATA_MANIFEST_PATH)
            .is_file();
    if !recognized {
        return Err(
            crate::product_message!("backend.generation.output_inventory_missing", "path" => dir.display()),
        );
    }
    let delivered_common = common_is_delivered(dir)?;
    let manages_common = emits_clangd || delivered_common;
    for name in owned_layers(manages_common).chain(["app"]) {
        let path = dir.join(name);
        if let Some(metadata) = metadata_if_present(&path).map_err(|error| error.to_string())? {
            if is_reparse_point(&metadata) {
                return Err(
                    crate::product_message!("backend.generation.output_link_refused", "path" => name),
                );
            }
            if metadata.is_dir() {
                check_no_links(&path, dir)?;
            }
        }
    }
    // Validate create-only root `.gitignore` strictly via no-follow metadata;
    // never descend into a conflicting `.gitignore/` directory.
    if let Some(metadata) =
        metadata_if_present(&dir.join(GITIGNORE)).map_err(|error| error.to_string())?
    {
        if is_reparse_point(&metadata) {
            return Err(
                crate::product_message!("backend.generation.output_link_refused", "path" => GITIGNORE),
            );
        }
        if metadata.file_type().is_dir() {
            return Err(
                crate::product_message!("backend.generation.output_changed_type", "path" => GITIGNORE),
            );
        }
        if !metadata.file_type().is_file() {
            return Err(crate::product_message!(
                "backend.generation.output_special_file_refused",
                "path" => GITIGNORE
            ));
        }
    }
    let common = dir.join("common");
    if emits_clangd
        && metadata_if_present(&common)
            .map_err(|error| error.to_string())?
            .is_some()
        && !delivered_common
    {
        return Err(
            crate::product_message!("backend.generation.output_inventory_missing", "path" => common.display()),
        );
    }
    Ok(())
}

/// Older packages could have a user directory named `common`. The emitted
/// asset map proves that a previous generation owned this layer.
///
/// Opens `meta/integration.json` without following symlinks/reparse points and
/// enforces a strict byte cap before parsing JSON into memory.
fn common_is_delivered(dir: &Path) -> Result<bool, crate::LocalizedText> {
    let segments = ["meta".to_owned(), "integration.json".to_owned()];
    let Some(file) = open_file_no_follow(dir, &segments, crate::integration::INTEGRATION_PATH)?
    else {
        return Ok(false);
    };
    let meta = file.metadata().map_err(|error| {
        crate::product_message!(
            "backend.generation.previous_file_unreadable",
            "path" => crate::integration::INTEGRATION_PATH,
            "error" => error.to_string()
        )
    })?;
    if meta.len() > MAX_PREVIEW_FILE_BYTES {
        return Err(crate::product_message!(
            "backend.generation.metadata_file_too_large",
            "path" => crate::integration::INTEGRATION_PATH
        ));
    }
    let mut bytes = Vec::with_capacity(usize::try_from(meta.len()).unwrap_or(0));
    file.take(MAX_PREVIEW_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| {
            crate::product_message!(
                "backend.generation.previous_file_unreadable",
                "path" => crate::integration::INTEGRATION_PATH,
                "error" => error.to_string()
            )
        })?;
    if (bytes.len() as u64) > MAX_PREVIEW_FILE_BYTES {
        return Err(crate::product_message!(
            "backend.generation.metadata_file_too_large",
            "path" => crate::integration::INTEGRATION_PATH
        ));
    }
    Ok(serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()
        .is_some_and(|metadata| {
            metadata["originalBswSources"]["runtime/common/include/Std_Types.h"]
                == "common/include/Std_Types.h"
        }))
}

/// Publish a create-only file without a window in which it can overwrite
/// a user file. Record any directories created so rollback can remove them.
/// Returns `Ok(true)` if newly created, or `Ok(false)` if skipped because an
/// existing file appeared concurrently (`AlreadyExists`).
fn install_user_file(
    source: &Path,
    target: &Path,
    created_dirs: &mut Vec<PathBuf>,
    installed: &mut Vec<PathBuf>,
) -> io::Result<bool> {
    fn ensure_directory(path: &Path, created: &mut Vec<PathBuf>) -> io::Result<()> {
        match fs::create_dir(path) {
            Ok(()) => created.push(path.to_owned()),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                let metadata = fs::symlink_metadata(path)?;
                if !metadata.is_dir() || is_reparse_point(&metadata) {
                    return Err(error);
                }
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                let parent = path.parent().ok_or(error)?;
                ensure_directory(parent, created)?;
                fs::create_dir(path)?;
                created.push(path.to_owned());
            }
            Err(error) => return Err(error),
        }
        Ok(())
    }
    if let Some(parent) = target.parent() {
        ensure_directory(parent, created_dirs)?;
    }
    let mut destination = match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)
    {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => return Ok(false),
        Err(error) => return Err(error),
    };
    installed.push(target.to_owned());
    io::copy(&mut fs::File::open(source)?, &mut destination)?;
    Ok(true)
}

fn reconcile_skipped_create_only(
    written: &mut Vec<String>,
    preserved: &mut Vec<String>,
    skipped: &[String],
) {
    if skipped.is_empty() {
        return;
    }
    let skipped_set: BTreeSet<&str> = skipped.iter().map(String::as_str).collect();
    written.retain(|path| !skipped_set.contains(path.as_str()));
    let mut merged: BTreeSet<String> = preserved.drain(..).collect();
    for path in skipped {
        merged.insert(path.clone());
    }
    *preserved = merged.into_iter().collect();
}

fn refresh_owned_layers(
    stage: &Path,
    output: &Path,
    backup: &Path,
    names: &[String],
) -> Result<Vec<String>, crate::LocalizedText> {
    let mut moved = Vec::new();
    let mut installed = Vec::new();
    let mut created_dirs = Vec::new();
    let mut skipped_create_only = Vec::new();
    let manages_common = names.iter().any(|name| name == CLANGD) || common_is_delivered(output)?;
    let refresh = (|| {
        for name in owned_layers(manages_common) {
            let live = output.join(name);
            let previous = backup.join(name);
            let next = stage.join(name);
            if metadata_if_present(&live)?.is_some() {
                retry_transient_fs(|| fs::rename(&live, &previous))?;
                moved.push((previous, live.clone()));
            }
            if metadata_if_present(&next)?.is_some() {
                retry_transient_fs(|| fs::rename(&next, &live))?;
                moved.push((live, next));
            }
        }
        for name in names
            .iter()
            .filter(|name| is_user_owned(name) || *name == GITIGNORE)
        {
            let source = stage.join(name);
            if source.is_file()
                && !install_user_file(
                    &source,
                    &output.join(name),
                    &mut created_dirs,
                    &mut installed,
                )?
            {
                skipped_create_only.push(name.clone());
            }
        }
        // Only completed refreshes can be pruned by a later invocation.
        fs::write(backup.join(".complete"), b"")
    })();
    if let Err(error) = refresh {
        let mut rollback = Vec::new();
        for path in installed.iter().rev() {
            if let Err(error) = retry_transient_fs(|| fs::remove_file(path)) {
                rollback.push(format!("{}: {error}", path.display()));
            }
        }
        for path in created_dirs.iter().rev() {
            if let Err(error) = retry_transient_fs(|| fs::remove_dir(path)) {
                rollback.push(format!("{}: {error}", path.display()));
            }
        }
        for (from, to) in moved.iter().rev() {
            if let Err(error) = retry_transient_fs(|| fs::rename(from, to)) {
                rollback.push(format!("{}: {error}", from.display()));
            }
        }
        if rollback.is_empty() {
            if let Some(root) = backup.parent() {
                remove_dir_all_best_effort(root);
            }
            return Err(
                crate::product_message!("backend.generation.output_install_failed", "error" => error.to_string()),
            );
        }
        return Err(
            crate::product_message!("backend.generation.output_install_failed_backup", "error" => format!("{error}; {}", rollback.join(", ")), "path" => backup.display()),
        );
    }
    Ok(skipped_create_only)
}

pub fn normalize_output_path(output: &Path) -> Result<PathBuf, crate::LocalizedText> {
    output_path(output)
}

pub(super) fn output_path(output: &Path) -> Result<PathBuf, crate::LocalizedText> {
    let output = crate::target::strip_windows_verbatim_prefix(output);
    let output_name = output
        .file_name()
        .ok_or_else(|| crate::product_message!("backend.generation.output_name_required"))?;
    let parent = output
        .parent()
        .ok_or_else(|| crate::product_message!("backend.generation.output_parent_required"))?;
    if output_name == "." || output_name == ".." || parent.join(output_name) != output {
        return Err(crate::product_message!(
            "backend.generation.output_named_path_required"
        ));
    }
    let parent = if parent.is_absolute() {
        parent.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|e| crate::LocalizedText::from(e.to_string()))?
            .join(parent)
    };
    Ok(parent.join(output_name))
}

// Windows SDK `ntstatus.h` values for relative `NtCreateFile` opens.
#[cfg(any(windows, test))]
const NT_STATUS_STOPPED_ON_SYMLINK: i32 = 0x8000_002Du32 as i32;
#[cfg(any(windows, test))]
const NT_STATUS_OBJECT_NAME_NOT_FOUND: i32 = 0xC000_0034u32 as i32;
#[cfg(any(windows, test))]
const NT_STATUS_OBJECT_PATH_NOT_FOUND: i32 = 0xC000_003Au32 as i32;
#[cfg(any(windows, test))]
const NT_STATUS_FILE_IS_A_DIRECTORY: i32 = 0xC000_00BAu32 as i32;
#[cfg(any(windows, test))]
const NT_STATUS_NOT_A_DIRECTORY: i32 = 0xC000_0103u32 as i32;
#[cfg(any(windows, test))]
const NT_STATUS_REPARSE_POINT_ENCOUNTERED: i32 = 0xC000_050Bu32 as i32;

#[cfg(any(windows, test))]
fn map_nt_open_status(
    status: i32,
    display_rel: &str,
    reject_directory: bool,
) -> Result<(), crate::LocalizedText> {
    match status {
        NT_STATUS_REPARSE_POINT_ENCOUNTERED | NT_STATUS_STOPPED_ON_SYMLINK => Err(
            crate::product_message!("backend.generation.output_link_refused", "path" => display_rel),
        ),
        NT_STATUS_OBJECT_NAME_NOT_FOUND | NT_STATUS_OBJECT_PATH_NOT_FOUND => Ok(()),
        NT_STATUS_FILE_IS_A_DIRECTORY | NT_STATUS_NOT_A_DIRECTORY => {
            if reject_directory {
                Err(crate::product_message!(
                    "backend.generation.output_changed_type",
                    "path" => display_rel
                ))
            } else {
                Ok(())
            }
        }
        _ => Err(crate::product_message!(
            "backend.generation.previous_file_unreadable",
            "path" => display_rel,
            "error" => format!("NTSTATUS 0x{:08X}", status as u32)
        )),
    }
}

#[cfg(windows)]
mod win_fs {
    use sha2::{Digest, Sha256};
    use std::ffi::c_void;
    use std::fs;
    use std::io;
    use std::mem::{size_of, zeroed};
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use std::path::Path;
    use std::ptr::null_mut;

    type Handle = *mut c_void;
    type Bool = i32;
    type NtStatus = i32;

    const INVALID_HANDLE_VALUE: Handle = (-1isize) as Handle;
    const FILE_READ_DATA: u32 = 0x0000_0001;
    const FILE_LIST_DIRECTORY: u32 = 0x0000_0001;
    const FILE_READ_ATTRIBUTES: u32 = 0x0000_0080;
    const SYNCHRONIZE: u32 = 0x0010_0000;
    const FILE_SHARE_READ: u32 = 0x0000_0001;
    const FILE_SHARE_WRITE: u32 = 0x0000_0002;
    const FILE_SHARE_DELETE: u32 = 0x0000_0004;
    const OPEN_EXISTING: u32 = 3;
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x0000_0010;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0000_0400;
    const FILE_TYPE_DISK: u32 = 0x0001;

    // FILE_INFO_BY_HANDLE_CLASS
    const FILE_BASIC_INFO: u32 = 0;
    const FILE_ID_INFO: u32 = 18;

    // NT object / NtCreateFile flags
    const OBJ_CASE_INSENSITIVE: u32 = 0x0000_0040;
    const OBJ_DONT_REPARSE: u32 = 0x0000_1000;
    const FILE_OPEN: u32 = 0x0000_0001;
    const FILE_SYNCHRONOUS_IO_NONALERT: u32 = 0x0000_0020;
    const FILE_OPEN_REPARSE_POINT_OPT: u32 = 0x0020_0000;

    // Win32 error codes
    const ERROR_FILE_NOT_FOUND: i32 = 2;
    const ERROR_PATH_NOT_FOUND: i32 = 3;

    #[repr(C)]
    struct FileBasicInfo {
        creation_time: i64,
        last_access_time: i64,
        last_write_time: i64,
        change_time: i64,
        file_attributes: u32,
        _padding: u32,
    }

    #[repr(C)]
    struct FileIdInfo {
        volume_serial_number: u64,
        file_id: [u8; 16],
    }

    #[repr(C)]
    struct FileTime {
        low_date_time: u32,
        high_date_time: u32,
    }

    #[repr(C)]
    struct ByHandleFileInformation {
        file_attributes: u32,
        creation_time: FileTime,
        last_access_time: FileTime,
        last_write_time: FileTime,
        volume_serial_number: u32,
        file_size_high: u32,
        file_size_low: u32,
        number_of_links: u32,
        file_index_high: u32,
        file_index_low: u32,
    }

    #[repr(C)]
    struct UnicodeString {
        length: u16,
        maximum_length: u16,
        buffer: *const u16,
    }

    #[repr(C)]
    struct ObjectAttributes {
        length: u32,
        root_directory: Handle,
        object_name: *mut UnicodeString,
        attributes: u32,
        security_descriptor: *mut c_void,
        security_quality_of_service: *mut c_void,
    }

    #[repr(C)]
    struct IoStatusBlock {
        status_or_pointer: usize,
        information: usize,
    }

    const _: () = assert!(size_of::<FileBasicInfo>() == 40);
    const _: () = assert!(size_of::<FileIdInfo>() == 24);

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateFileW(
            file_name: *const u16,
            desired_access: u32,
            share_mode: u32,
            security_attributes: *mut c_void,
            creation_disposition: u32,
            flags_and_attributes: u32,
            template_file: Handle,
        ) -> Handle;

        fn GetFileInformationByHandleEx(
            file: Handle,
            file_information_class: u32,
            file_information: *mut c_void,
            buffer_size: u32,
        ) -> Bool;

        fn GetFileInformationByHandle(
            file: Handle,
            file_information: *mut ByHandleFileInformation,
        ) -> Bool;

        fn GetFileType(file: Handle) -> u32;
    }

    #[link(name = "ntdll")]
    unsafe extern "system" {
        fn NtCreateFile(
            file_handle: *mut Handle,
            desired_access: u32,
            object_attributes: *mut ObjectAttributes,
            io_status_block: *mut IoStatusBlock,
            allocation_size: *mut i64,
            file_attributes: u32,
            share_access: u32,
            create_disposition: u32,
            create_options: u32,
            ea_buffer: *mut c_void,
            ea_length: u32,
        ) -> NtStatus;
    }

    fn encode_wide_null(path: &Path) -> Vec<u16> {
        let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
        wide.push(0);
        wide
    }

    fn query_basic_info(
        handle: &OwnedHandle,
        display_rel: &str,
    ) -> Result<FileBasicInfo, crate::LocalizedText> {
        let mut basic: FileBasicInfo = unsafe { zeroed() };
        let ok = unsafe {
            GetFileInformationByHandleEx(
                handle.as_raw_handle(),
                FILE_BASIC_INFO,
                (&raw mut basic).cast::<c_void>(),
                size_of::<FileBasicInfo>() as u32,
            )
        };
        if ok == 0 {
            let err = io::Error::last_os_error();
            return Err(crate::product_message!(
                "backend.generation.previous_file_unreadable",
                "path" => display_rel,
                "error" => err.to_string()
            ));
        }
        Ok(basic)
    }

    pub(super) fn hash_handle_identity(
        digest: &mut Sha256,
        path: &Path,
        display_rel: &str,
    ) -> Result<(), crate::LocalizedText> {
        let wide = encode_wide_null(path);
        let raw = unsafe {
            CreateFileW(
                wide.as_ptr(),
                FILE_READ_ATTRIBUTES,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                null_mut(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                null_mut(),
            )
        };
        if raw == INVALID_HANDLE_VALUE || raw.is_null() {
            let err = io::Error::last_os_error();
            return Err(crate::product_message!(
                "backend.generation.previous_file_unreadable",
                "path" => display_rel,
                "error" => err.to_string()
            ));
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
        let basic = query_basic_info(&handle, display_rel)?;
        if (basic.file_attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return Err(crate::product_message!(
                "backend.generation.output_link_refused",
                "path" => display_rel
            ));
        }
        digest.update([21]);
        digest.update(basic.file_attributes.to_le_bytes());
        digest.update(basic.creation_time.to_le_bytes());
        digest.update(basic.last_write_time.to_le_bytes());
        digest.update(basic.change_time.to_le_bytes());

        let mut id_info: FileIdInfo = unsafe { zeroed() };
        let id_ok = unsafe {
            GetFileInformationByHandleEx(
                handle.as_raw_handle(),
                FILE_ID_INFO,
                (&raw mut id_info).cast::<c_void>(),
                size_of::<FileIdInfo>() as u32,
            )
        };
        if id_ok != 0 {
            digest.update([22]);
            digest.update(id_info.volume_serial_number.to_le_bytes());
            digest.update(id_info.file_id);
            return Ok(());
        }

        // Fallback for non-NTFS filesystems where `FileIdInfo` is unsupported.
        let mut legacy: ByHandleFileInformation = unsafe { zeroed() };
        let legacy_ok =
            unsafe { GetFileInformationByHandle(handle.as_raw_handle(), &raw mut legacy) };
        if legacy_ok != 0 {
            digest.update([23]);
            digest.update(legacy.volume_serial_number.to_le_bytes());
            digest.update(legacy.file_index_high.to_le_bytes());
            digest.update(legacy.file_index_low.to_le_bytes());
            digest.update(legacy.file_size_high.to_le_bytes());
            digest.update(legacy.file_size_low.to_le_bytes());
            return Ok(());
        }
        let err = io::Error::last_os_error();
        Err(crate::product_message!(
            "backend.generation.previous_file_unreadable",
            "path" => display_rel,
            "error" => err.to_string()
        ))
    }

    fn nt_open_relative(
        parent: &OwnedHandle,
        segment: &str,
        desired_access: u32,
        create_options: u32,
        display_rel: &str,
        reject_directory: bool,
    ) -> Result<Option<OwnedHandle>, crate::LocalizedText> {
        let utf16: Vec<u16> = segment.encode_utf16().collect();
        let byte_len = utf16
            .len()
            .checked_mul(2)
            .and_then(|n| u16::try_from(n).ok());
        let Some(byte_len) = byte_len else {
            return Err(crate::product_message!(
                "backend.delivery.portable_path_unsafe",
                "path" => display_rel
            ));
        };
        let mut name = UnicodeString {
            length: byte_len,
            maximum_length: byte_len,
            buffer: utf16.as_ptr(),
        };
        let mut attrs = ObjectAttributes {
            length: size_of::<ObjectAttributes>() as u32,
            root_directory: parent.as_raw_handle(),
            object_name: &raw mut name,
            attributes: OBJ_CASE_INSENSITIVE | OBJ_DONT_REPARSE,
            security_descriptor: null_mut(),
            security_quality_of_service: null_mut(),
        };
        let mut io_status: IoStatusBlock = unsafe { zeroed() };
        let mut handle: Handle = null_mut();
        let status = unsafe {
            NtCreateFile(
                &raw mut handle,
                desired_access,
                &raw mut attrs,
                &raw mut io_status,
                null_mut(),
                0,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                FILE_OPEN,
                create_options,
                null_mut(),
                0,
            )
        };
        if status >= 0 {
            if handle.is_null() || handle == INVALID_HANDLE_VALUE {
                return Ok(None);
            }
            return Ok(Some(unsafe { OwnedHandle::from_raw_handle(handle) }));
        }
        super::map_nt_open_status(status, display_rel, reject_directory)?;
        Ok(None)
    }

    pub(super) fn open_file_no_follow_mode(
        root: &Path,
        segments: &[String],
        display_rel: &str,
        reject_directory: bool,
    ) -> Result<Option<fs::File>, crate::LocalizedText> {
        if segments.is_empty() {
            return Ok(None);
        }
        let root_wide = encode_wide_null(root);
        let root_raw = unsafe {
            CreateFileW(
                root_wide.as_ptr(),
                FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                null_mut(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                null_mut(),
            )
        };
        if root_raw == INVALID_HANDLE_VALUE || root_raw.is_null() {
            let err = io::Error::last_os_error();
            return match err.raw_os_error() {
                Some(ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND) => Ok(None),
                _ => Err(crate::product_message!(
                    "backend.generation.previous_file_unreadable",
                    "path" => root.display(),
                    "error" => err.to_string()
                )),
            };
        }
        let mut current_dir = unsafe { OwnedHandle::from_raw_handle(root_raw) };
        let root_basic = query_basic_info(&current_dir, display_rel)?;
        if (root_basic.file_attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return Err(crate::product_message!(
                "backend.generation.output_link_refused",
                "path" => root.display()
            ));
        }
        if (root_basic.file_attributes & FILE_ATTRIBUTE_DIRECTORY) == 0 {
            return if reject_directory {
                Err(crate::product_message!(
                    "backend.generation.output_changed_type",
                    "path" => root.display()
                ))
            } else {
                Ok(None)
            };
        }

        for segment in &segments[..segments.len() - 1] {
            let Some(next_dir) = nt_open_relative(
                &current_dir,
                segment,
                FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
                FILE_OPEN_REPARSE_POINT_OPT | FILE_SYNCHRONOUS_IO_NONALERT,
                display_rel,
                reject_directory,
            )?
            else {
                return Ok(None);
            };
            let basic = query_basic_info(&next_dir, display_rel)?;
            if (basic.file_attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
                return Err(crate::product_message!(
                    "backend.generation.output_link_refused",
                    "path" => display_rel
                ));
            }
            if (basic.file_attributes & FILE_ATTRIBUTE_DIRECTORY) == 0 {
                return if reject_directory {
                    Err(crate::product_message!(
                        "backend.generation.output_changed_type",
                        "path" => display_rel
                    ))
                } else {
                    Ok(None)
                };
            }
            current_dir = next_dir;
        }

        let Some(leaf) = nt_open_relative(
            &current_dir,
            &segments[segments.len() - 1],
            FILE_READ_DATA | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
            FILE_OPEN_REPARSE_POINT_OPT | FILE_SYNCHRONOUS_IO_NONALERT,
            display_rel,
            reject_directory,
        )?
        else {
            return Ok(None);
        };
        let leaf_basic = query_basic_info(&leaf, display_rel)?;
        if (leaf_basic.file_attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return Err(crate::product_message!(
                "backend.generation.output_link_refused",
                "path" => display_rel
            ));
        }
        if (leaf_basic.file_attributes & FILE_ATTRIBUTE_DIRECTORY) != 0 {
            return if reject_directory {
                Err(crate::product_message!(
                    "backend.generation.output_changed_type",
                    "path" => display_rel
                ))
            } else {
                Ok(None)
            };
        }
        let file_type = unsafe { GetFileType(leaf.as_raw_handle()) };
        if file_type != FILE_TYPE_DISK {
            return Err(crate::product_message!(
                "backend.generation.output_special_file_refused",
                "path" => display_rel
            ));
        }
        Ok(Some(fs::File::from(leaf)))
    }
}

/// Hashes normalized relative path plus platform file identity and change
/// metadata so preview staleness detects replacement or in-place overwrites
/// (POSIX: `dev`, `ino`, `ctime`, `ctime_nsec`, `mode`; Windows: handle-based
/// `FileBasicInfo.ChangeTime` + `FileIdInfo` `VolumeSerialNumber` & 128-bit
/// `FileId`, falling back to `GetFileInformationByHandle` on non-NTFS volumes)
/// without eagerly reading every removed or preserved file's bytes.
fn hash_path_metadata(
    digest: &mut Sha256,
    path: &Path,
    rel: &str,
    meta: &fs::Metadata,
) -> Result<(), crate::LocalizedText> {
    digest.update((rel.len() as u64).to_le_bytes());
    digest.update(rel.as_bytes());
    let file_kind: u8 = if meta.file_type().is_file() {
        1
    } else if meta.file_type().is_dir() {
        2
    } else {
        3
    };
    digest.update([file_kind]);
    digest.update(meta.len().to_le_bytes());
    if let Ok(modified) = meta.modified() {
        match modified.duration_since(SystemTime::UNIX_EPOCH) {
            Ok(duration) => {
                digest.update([1]);
                digest.update(duration.as_secs().to_le_bytes());
                digest.update(duration.subsec_nanos().to_le_bytes());
            }
            Err(error) => {
                let duration = error.duration();
                digest.update([2]);
                digest.update(duration.as_secs().to_le_bytes());
                digest.update(duration.subsec_nanos().to_le_bytes());
            }
        }
    } else {
        digest.update([0]);
    }
    #[cfg(unix)]
    {
        let _ = path;
        use std::os::unix::fs::MetadataExt;
        digest.update([10]);
        digest.update(meta.dev().to_le_bytes());
        digest.update(meta.ino().to_le_bytes());
        digest.update(meta.ctime().to_le_bytes());
        digest.update(meta.ctime_nsec().to_le_bytes());
        digest.update(meta.mode().to_le_bytes());
    }
    #[cfg(windows)]
    {
        win_fs::hash_handle_identity(digest, path, rel)?;
    }
    Ok(())
}

fn collect_tree_entries(
    dir: &Path,
    prefix: &str,
    out: &mut Vec<(PathBuf, String, fs::Metadata)>,
) -> Result<(), crate::LocalizedText> {
    for entry in fs::read_dir(dir).map_err(|e| crate::LocalizedText::from(e.to_string()))? {
        let entry = entry.map_err(|e| crate::LocalizedText::from(e.to_string()))?;
        let path = entry.path();
        let child_name = entry
            .file_name()
            .to_str()
            .ok_or_else(|| crate::product_message!("backend.generation.output_name_not_utf8"))?
            .to_owned();
        let rel = if prefix.is_empty() {
            child_name
        } else {
            format!("{prefix}/{child_name}")
        };
        let metadata =
            fs::symlink_metadata(&path).map_err(|e| crate::LocalizedText::from(e.to_string()))?;
        if is_reparse_point(&metadata) {
            return Err(
                crate::product_message!("backend.generation.output_link_refused", "path" => rel),
            );
        }
        if metadata.file_type().is_dir() {
            collect_tree_entries(&path, &rel, out)?;
        } else if metadata.file_type().is_file() {
            out.push((path, rel, metadata));
        } else {
            return Err(crate::product_message!(
                "backend.generation.output_special_file_refused",
                "path" => rel
            ));
        }
    }
    Ok(())
}

fn collect_layer_files(
    output: &Path,
    layer: &str,
    out: &mut Vec<(PathBuf, String, fs::Metadata)>,
) -> Result<(), crate::LocalizedText> {
    let path = output.join(layer);
    let Some(metadata) = metadata_if_present(&path).map_err(|e| e.to_string())? else {
        return Ok(());
    };
    if is_reparse_point(&metadata) {
        return Err(
            crate::product_message!("backend.generation.output_link_refused", "path" => layer),
        );
    }
    if metadata.file_type().is_dir() {
        collect_tree_entries(&path, layer, out)?;
    } else if metadata.file_type().is_file() {
        out.push((path, layer.to_owned(), metadata));
    } else {
        return Err(crate::product_message!(
            "backend.generation.output_special_file_refused",
            "path" => layer
        ));
    }
    Ok(())
}

/// Collects a root create-only regular file (such as `.gitignore`) strictly as a
/// single regular file—never recursing into a conflicting directory or accepting
/// reparse points or special files.
fn collect_root_regular_file(
    output: &Path,
    name: &str,
    out: &mut Vec<(PathBuf, String, fs::Metadata)>,
) -> Result<(), crate::LocalizedText> {
    let path = output.join(name);
    let Some(metadata) = metadata_if_present(&path).map_err(|e| e.to_string())? else {
        return Ok(());
    };
    if is_reparse_point(&metadata) {
        return Err(
            crate::product_message!("backend.generation.output_link_refused", "path" => name),
        );
    }
    if metadata.file_type().is_dir() {
        return Err(
            crate::product_message!("backend.generation.output_changed_type", "path" => name),
        );
    }
    if !metadata.file_type().is_file() {
        return Err(crate::product_message!(
            "backend.generation.output_special_file_refused",
            "path" => name
        ));
    }
    out.push((path, name.to_owned(), metadata));
    Ok(())
}

fn validate_preview_relative_path(
    relative_path: &str,
) -> Result<Vec<String>, crate::LocalizedText> {
    if relative_path.is_empty()
        || relative_path.starts_with('/')
        || relative_path.ends_with('/')
        || relative_path.contains('\0')
    {
        return Err(
            crate::product_message!("backend.delivery.portable_path_unsafe", "path" => relative_path),
        );
    }
    #[cfg(windows)]
    if relative_path.contains('\\') || relative_path.contains(':') {
        return Err(
            crate::product_message!("backend.delivery.portable_path_unsafe", "path" => relative_path),
        );
    }
    // Split on '/' directly so Unix filenames containing literal '\\' or ':' stay
    // consistent with `collect_tree_entries`, while Windows rejects them above.
    let mut segments = Vec::new();
    for part in relative_path.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return Err(
                crate::product_message!("backend.delivery.portable_path_unsafe", "path" => relative_path),
            );
        }
        segments.push(part.to_owned());
    }
    if segments.is_empty() {
        return Err(
            crate::product_message!("backend.delivery.portable_path_unsafe", "path" => relative_path),
        );
    }
    Ok(segments)
}

#[cfg(unix)]
fn open_file_no_follow_mode(
    root: &Path,
    segments: &[String],
    display_rel: &str,
    reject_directory: bool,
) -> Result<Option<fs::File>, crate::LocalizedText> {
    use std::ffi::CString;
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    use std::os::unix::ffi::OsStrExt;

    if segments.is_empty() {
        return Ok(None);
    }
    let root_cstr = CString::new(root.as_os_str().as_bytes()).map_err(
        |_| crate::product_message!("backend.delivery.portable_path_unsafe", "path" => display_rel),
    )?;
    let root_fd_raw = unsafe {
        libc::open(
            root_cstr.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if root_fd_raw < 0 {
        let err = io::Error::last_os_error();
        return match err.raw_os_error() {
            Some(libc::ENOENT) => Ok(None),
            Some(libc::ENOTDIR) => {
                if reject_directory {
                    Err(crate::product_message!(
                        "backend.generation.output_changed_type",
                        "path" => root.display()
                    ))
                } else {
                    Ok(None)
                }
            }
            Some(libc::ELOOP) => Err(crate::product_message!(
                "backend.generation.output_link_refused",
                "path" => root.display()
            )),
            _ => Err(crate::product_message!(
                "backend.generation.previous_file_unreadable",
                "path" => root.display(),
                "error" => err.to_string()
            )),
        };
    }
    let mut current_dir = unsafe { OwnedFd::from_raw_fd(root_fd_raw) };
    for segment in &segments[..segments.len() - 1] {
        let seg_cstr = CString::new(segment.as_bytes()).map_err(|_| {
            crate::product_message!("backend.delivery.portable_path_unsafe", "path" => display_rel)
        })?;
        let next_raw = unsafe {
            libc::openat(
                current_dir.as_raw_fd(),
                seg_cstr.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            )
        };
        if next_raw < 0 {
            let err = io::Error::last_os_error();
            return match err.raw_os_error() {
                Some(libc::ENOENT) => Ok(None),
                Some(libc::ENOTDIR) => {
                    if reject_directory {
                        Err(crate::product_message!(
                            "backend.generation.output_changed_type",
                            "path" => display_rel
                        ))
                    } else {
                        Ok(None)
                    }
                }
                Some(libc::ELOOP) => Err(crate::product_message!(
                    "backend.generation.output_link_refused",
                    "path" => display_rel
                )),
                _ => Err(crate::product_message!(
                    "backend.generation.previous_file_unreadable",
                    "path" => display_rel,
                    "error" => err.to_string()
                )),
            };
        }
        current_dir = unsafe { OwnedFd::from_raw_fd(next_raw) };
    }
    let last_cstr = CString::new(segments[segments.len() - 1].as_bytes()).map_err(
        |_| crate::product_message!("backend.delivery.portable_path_unsafe", "path" => display_rel),
    )?;
    let file_raw = unsafe {
        libc::openat(
            current_dir.as_raw_fd(),
            last_cstr.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK,
        )
    };
    if file_raw < 0 {
        let err = io::Error::last_os_error();
        return match err.raw_os_error() {
            Some(libc::ENOENT) => Ok(None),
            Some(libc::ENOTDIR | libc::EISDIR) => {
                if reject_directory {
                    Err(crate::product_message!(
                        "backend.generation.output_changed_type",
                        "path" => display_rel
                    ))
                } else {
                    Ok(None)
                }
            }
            Some(libc::ELOOP) => Err(crate::product_message!(
                "backend.generation.output_link_refused",
                "path" => display_rel
            )),
            Some(libc::ENXIO) => Err(crate::product_message!(
                "backend.generation.output_special_file_refused",
                "path" => display_rel
            )),
            _ => Err(crate::product_message!(
                "backend.generation.previous_file_unreadable",
                "path" => display_rel,
                "error" => err.to_string()
            )),
        };
    }
    let owned = unsafe { OwnedFd::from_raw_fd(file_raw) };
    let file = fs::File::from(owned);
    let meta = file.metadata().map_err(|error| {
        crate::product_message!(
            "backend.generation.previous_file_unreadable",
            "path" => display_rel,
            "error" => error.to_string()
        )
    })?;
    if meta.file_type().is_dir() {
        return if reject_directory {
            Err(crate::product_message!(
                "backend.generation.output_changed_type",
                "path" => display_rel
            ))
        } else {
            Ok(None)
        };
    }
    if !meta.file_type().is_file() {
        return Err(crate::product_message!(
            "backend.generation.output_special_file_refused",
            "path" => display_rel
        ));
    }
    // Clear O_NONBLOCK now that fstat has proven this descriptor is a regular file.
    unsafe {
        let flags = libc::fcntl(file.as_raw_fd(), libc::F_GETFL);
        if flags >= 0 && (flags & libc::O_NONBLOCK) != 0 {
            let _ = libc::fcntl(file.as_raw_fd(), libc::F_SETFL, flags & !libc::O_NONBLOCK);
        }
    }
    Ok(Some(file))
}

#[cfg(windows)]
fn open_file_no_follow_mode(
    root: &Path,
    segments: &[String],
    display_rel: &str,
    reject_directory: bool,
) -> Result<Option<fs::File>, crate::LocalizedText> {
    win_fs::open_file_no_follow_mode(root, segments, display_rel, reject_directory)
}

fn open_file_no_follow(
    root: &Path,
    segments: &[String],
    display_rel: &str,
) -> Result<Option<fs::File>, crate::LocalizedText> {
    open_file_no_follow_mode(root, segments, display_rel, false)
}

struct ExistingPreparedFile {
    bytes: Vec<u8>,
    modified: Option<SystemTime>,
}

fn read_existing_prepared_file(
    output: &Path,
    name: &str,
) -> Result<Option<ExistingPreparedFile>, crate::LocalizedText> {
    let segments = validate_preview_relative_path(name)?;
    let Some(mut file) = open_file_no_follow_mode(output, &segments, name, true)? else {
        return Ok(None);
    };
    let modified = file.metadata().ok().and_then(|meta| meta.modified().ok());
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).map_err(|error| {
        crate::product_message!(
            "backend.generation.previous_file_unreadable",
            "path" => output.join(name).display(),
            "error" => error.to_string()
        )
    })?;
    Ok(Some(ExistingPreparedFile { bytes, modified }))
}

fn read_opened_preview_file(
    output: &Path,
    segments: &[String],
    normalized: String,
) -> Result<GenerationPreviewFileContent, crate::LocalizedText> {
    let Some(file) = open_file_no_follow(output, segments, &normalized)? else {
        return Ok(GenerationPreviewFileContent {
            path: normalized,
            status: PreviewFileContentStatus::Missing,
            byte_size: 0,
            content: None,
        });
    };
    let meta = file.metadata().map_err(|error| {
        crate::product_message!(
            "backend.generation.previous_file_unreadable",
            "path" => normalized,
            "error" => error.to_string()
        )
    })?;
    let byte_size = meta.len();
    if byte_size > MAX_PREVIEW_FILE_BYTES {
        return Ok(GenerationPreviewFileContent {
            path: normalized,
            status: PreviewFileContentStatus::TooLarge,
            byte_size,
            content: None,
        });
    }
    let mut bytes = Vec::with_capacity(usize::try_from(byte_size).unwrap_or(0));
    file.take(MAX_PREVIEW_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| {
            crate::product_message!(
                "backend.generation.previous_file_unreadable",
                "path" => normalized,
                "error" => error.to_string()
            )
        })?;
    let actual_size = bytes.len() as u64;
    if actual_size > MAX_PREVIEW_FILE_BYTES {
        return Ok(GenerationPreviewFileContent {
            path: normalized,
            status: PreviewFileContentStatus::TooLarge,
            byte_size: actual_size,
            content: None,
        });
    }
    if bytes.contains(&0) {
        return Ok(GenerationPreviewFileContent {
            path: normalized,
            status: PreviewFileContentStatus::Binary,
            byte_size: actual_size,
            content: None,
        });
    }
    match String::from_utf8(bytes) {
        Ok(content) => Ok(GenerationPreviewFileContent {
            path: normalized,
            status: PreviewFileContentStatus::Text,
            byte_size: actual_size,
            content: Some(content),
        }),
        Err(_) => Ok(GenerationPreviewFileContent {
            path: normalized,
            status: PreviewFileContentStatus::Binary,
            byte_size: actual_size,
            content: None,
        }),
    }
}

/// On-demand lazy reader for a file already authorized by a verified generation
/// preview inventory. Avoids rewalking the output tree on every click while
/// enforcing symlink no-follow on every path component.
pub fn read_preview_file_from_verified_preview(
    output: &Path,
    relative_path: &str,
) -> Result<GenerationPreviewFileContent, crate::LocalizedText> {
    let output = output_path(output)?;
    let segments = validate_preview_relative_path(relative_path)?;
    let normalized = segments.join("/");
    read_opened_preview_file(&output, &segments, normalized)
}

/// On-demand lazy reader for a single removed or preserved file inside a verified
/// Autra delivery directory. Safely handles binary, oversized, and deleted files.
pub fn read_preview_file(
    output: &Path,
    relative_path: &str,
) -> Result<GenerationPreviewFileContent, crate::LocalizedText> {
    let output = output_path(output)?;
    let segments = validate_preview_relative_path(relative_path)?;
    let normalized = segments.join("/");
    let output_meta = metadata_if_present(&output).map_err(|error| error.to_string())?;
    if output_meta.is_none() {
        return Ok(GenerationPreviewFileContent {
            path: normalized,
            status: PreviewFileContentStatus::Missing,
            byte_size: 0,
            content: None,
        });
    }
    verify_output_directory(&output, false)?;
    // Rely strictly on the verified asset map to authorize `common/` and `.clangd`—
    // never treat a user-created `.clangd` file as proof of `common/` ownership.
    let manages_common = common_is_delivered(&output)?;
    let top_layer = segments[0].as_str();
    let allowed = normalized == GITIGNORE
        || top_layer == "app"
        || owned_layers(manages_common).any(|layer| layer == top_layer);
    if !allowed {
        return Err(
            crate::product_message!("backend.delivery.portable_path_unsafe", "path" => normalized),
        );
    }
    read_opened_preview_file(&output, &segments, normalized)
}

fn inspect_prepared(
    files: &[(String, Vec<u8>)],
    output: &Path,
    include_changes: bool,
    guard: Option<&super::delivery::NativeGuard>,
    slots: &[super::delivery::ApplicationSlotDescriptor],
) -> Result<GenerationPreview, crate::LocalizedText> {
    inspect_prepared_with_preserved(files, output, include_changes, guard, slots)
        .map(|(preview, _)| preview)
}

fn inspect_prepared_with_preserved(
    files: &[(String, Vec<u8>)],
    output: &Path,
    include_changes: bool,
    guard: Option<&super::delivery::NativeGuard>,
    slots: &[super::delivery::ApplicationSlotDescriptor],
) -> Result<(GenerationPreview, Vec<String>), crate::LocalizedText> {
    if let Some(guard) = guard {
        guard.verify(Some(output))?;
    }
    let output = output_path(output)?;
    let emits_clangd = files.iter().any(|(name, _)| name == CLANGD);
    verify_output_directory(&output, emits_clangd)?;
    let output_exists = metadata_if_present(&output)
        .map_err(|error| error.to_string())?
        .is_some();
    let manages_common = emits_clangd || (output_exists && common_is_delivered(&output)?);
    let target_id = files
        .iter()
        .find(|(path, _)| path == "target.json")
        .and_then(|(_, bytes)| serde_json::from_slice::<serde_json::Value>(bytes).ok())
        .and_then(|value| value["target"].as_str().map(str::to_owned))
        .unwrap_or_default();
    let has_ownership = !target_id.is_empty()
        || files
            .iter()
            .any(|(path, _)| path == crate::integration::GENDATA_MANIFEST_PATH);
    let mut digest = Sha256::new();
    digest.update(output.to_string_lossy().as_bytes());
    if let Some(guard) = guard {
        digest.update(guard.revision_identity.as_bytes());
    }
    let app_tests_populated =
        app_tests_already_populated(&output).map_err(|error| error.to_string())?;
    let mut changes = Vec::new();
    let mut emitted_app_paths = BTreeSet::new();
    let mut preserved_paths = BTreeSet::new();
    for (name, after) in files {
        let path = output.join(name);
        if name == GITIGNORE
            && let Some(meta) = metadata_if_present(&path).map_err(|error| error.to_string())?
        {
            if is_reparse_point(&meta) {
                return Err(
                    crate::product_message!("backend.generation.output_link_refused", "path" => name),
                );
            }
            if meta.file_type().is_dir() {
                return Err(
                    crate::product_message!("backend.generation.output_changed_type", "path" => name),
                );
            }
            if !meta.file_type().is_file() {
                return Err(crate::product_message!(
                    "backend.generation.output_special_file_refused",
                    "path" => name
                ));
            }
            // Existing create-only `.gitignore` stays untouched on disk and is
            // accounted for truthfully in the preserved preview inventory.
            preserved_paths.insert(name.clone());
            digest.update([2]);
            hash_path_metadata(&mut digest, &path, name, &meta)?;
            if include_changes {
                let (owner, producer_id, snapshot_of) =
                    super::delivery::ownership::classify_path(name, &target_id, false, slots);
                changes.push(GenerationPreviewFile {
                    owner: has_ownership.then(|| owner.as_str().to_owned()),
                    producer_id: has_ownership.then_some(producer_id),
                    snapshot_of: has_ownership.then_some(snapshot_of).flatten(),
                    path: name.clone(),
                    status: "preserved".into(),
                    before: None,
                    after: None,
                });
            }
            continue;
        }
        if is_user_owned(name) {
            let existing_meta = metadata_if_present(&path).map_err(|error| error.to_string())?;
            if is_app_test_seed(name) && existing_meta.is_none() && app_tests_populated {
                continue;
            }
            if let Some(meta) = existing_meta {
                if is_reparse_point(&meta) {
                    return Err(
                        crate::product_message!("backend.generation.output_link_refused", "path" => name),
                    );
                }
                if meta.file_type().is_dir() {
                    return Err(
                        crate::product_message!("backend.generation.output_changed_type", "path" => name),
                    );
                }
                if !meta.file_type().is_file() {
                    return Err(crate::product_message!(
                        "backend.generation.output_special_file_refused",
                        "path" => name
                    ));
                }
                // Existing files under user-owned `app/` are preserved without eager reads.
                emitted_app_paths.insert(name.clone());
                preserved_paths.insert(name.clone());
                digest.update([2]);
                hash_path_metadata(&mut digest, &path, name, &meta)?;
                if include_changes {
                    let (owner, producer_id, snapshot_of) =
                        super::delivery::ownership::classify_path(name, &target_id, false, slots);
                    changes.push(GenerationPreviewFile {
                        owner: has_ownership.then(|| owner.as_str().to_owned()),
                        producer_id: has_ownership.then_some(producer_id),
                        snapshot_of: has_ownership.then_some(snapshot_of).flatten(),
                        path: name.clone(),
                        status: "preserved".into(),
                        before: None,
                        after: None,
                    });
                }
                continue;
            }
        }
        let before = read_existing_prepared_file(&output, name)?.map(|file| file.bytes);
        if is_app_test_seed(name) && before.is_none() && app_tests_populated {
            continue;
        }
        digest.update((name.len() as u64).to_le_bytes());
        digest.update(name.as_bytes());
        if let Some(bytes) = &before {
            digest.update([1]);
            digest.update((bytes.len() as u64).to_le_bytes());
            digest.update(bytes);
        } else {
            digest.update([0]);
        }
        digest.update((after.len() as u64).to_le_bytes());
        digest.update(after);
        if !include_changes {
            continue;
        }
        let status = if before.is_none() {
            "new"
        } else if before.as_deref() == Some(after.as_slice()) {
            "unchanged"
        } else {
            "changed"
        };
        let (owner, producer_id, snapshot_of) =
            super::delivery::ownership::classify_path(name, &target_id, false, slots);
        changes.push(GenerationPreviewFile {
            owner: has_ownership.then(|| owner.as_str().to_owned()),
            producer_id: has_ownership.then_some(producer_id),
            snapshot_of: has_ownership.then_some(snapshot_of).flatten(),
            path: name.clone(),
            status: status.into(),
            before: match before.as_deref() {
                Some(bytes) if status == "changed" => Some(
                    String::from_utf8(bytes.to_vec())
                        .map_err(|_| crate::product_message!("backend.generation.previous_file_not_utf8", "path" => name))?,
                ),
                _ => None,
            },
            after: if status != "unchanged" {
                Some(
                    String::from_utf8(after.to_vec())
                        .map_err(|_| crate::product_message!("backend.generation.new_file_not_utf8", "path" => name))?,
                )
            } else {
                None
            },
        });
    }
    if output_exists {
        let prepared_paths: BTreeSet<&str> = files.iter().map(|(name, _)| name.as_str()).collect();
        let mut removed_entries = Vec::new();
        for layer in owned_layers(manages_common) {
            collect_layer_files(&output, layer, &mut removed_entries)?;
        }
        removed_entries.retain(|(_, rel, _)| !prepared_paths.contains(rel.as_str()));
        removed_entries.sort_by(|left, right| left.1.cmp(&right.1));

        let mut preserved_extra_entries = Vec::new();
        collect_layer_files(&output, "app", &mut preserved_extra_entries)?;
        if !prepared_paths.contains(GITIGNORE) {
            collect_root_regular_file(&output, GITIGNORE, &mut preserved_extra_entries)?;
        }
        preserved_extra_entries.retain(|(_, rel, _)| !emitted_app_paths.contains(rel.as_str()));
        preserved_extra_entries.sort_by(|left, right| left.1.cmp(&right.1));

        digest.update(b"\0removed\0");
        for (path, rel, meta) in &removed_entries {
            hash_path_metadata(&mut digest, path, rel, meta)?;
        }
        digest.update(b"\0preserved\0");
        for (path, rel, meta) in &preserved_extra_entries {
            preserved_paths.insert(rel.clone());
            hash_path_metadata(&mut digest, path, rel, meta)?;
        }

        if include_changes {
            let target_label = if target_id.is_empty() {
                "autosar-target"
            } else {
                target_id.as_str()
            };
            for (_, rel, _) in removed_entries {
                let (owner, producer_id, snapshot_of) =
                    super::delivery::ownership::classify_path(&rel, target_label, false, slots);
                changes.push(GenerationPreviewFile {
                    owner: has_ownership.then(|| owner.as_str().to_owned()),
                    producer_id: has_ownership.then_some(producer_id),
                    snapshot_of: has_ownership.then_some(snapshot_of).flatten(),
                    path: rel,
                    status: "removed".into(),
                    before: None,
                    after: None,
                });
            }
            for (_, rel, _) in preserved_extra_entries {
                let (owner, producer_id, snapshot_of) =
                    super::delivery::ownership::classify_path(&rel, &target_id, false, slots);
                changes.push(GenerationPreviewFile {
                    owner: has_ownership.then(|| owner.as_str().to_owned()),
                    producer_id: has_ownership.then_some(producer_id),
                    snapshot_of: has_ownership.then_some(snapshot_of).flatten(),
                    path: rel,
                    status: "preserved".into(),
                    before: None,
                    after: None,
                });
            }
            changes.sort_by(|left, right| left.path.cmp(&right.path));
        }
    }
    Ok((
        GenerationPreview {
            output_directory: output.display().to_string(),
            revision: hex::encode(digest.finalize()),
            files: changes,
        },
        preserved_paths.into_iter().collect(),
    ))
}

pub(crate) fn preview_prepared(
    files: &[(String, Vec<u8>)],
    output: &Path,
) -> Result<GenerationPreview, crate::LocalizedText> {
    inspect_prepared(files, output, true, None, &[])
}

pub(crate) fn preview_prepared_checked(
    files: &[(String, Vec<u8>)],
    output: &Path,
    guard: Option<&super::delivery::NativeGuard>,
    slots: &[super::delivery::ApplicationSlotDescriptor],
) -> Result<GenerationPreview, crate::LocalizedText> {
    inspect_prepared(files, output, true, guard, slots)
}

/// An owned private source stage; dropping it never alters the destination.
pub struct StagedGeneration {
    files: Vec<(String, Vec<u8>)>,
    names: Vec<String>,
    written_names: Vec<String>,
    preserved_files: Vec<String>,
    output: PathBuf,
    stage: Option<PathBuf>,
    revision: String,
    guard: Option<super::delivery::NativeGuard>,
    slots: Vec<super::delivery::ApplicationSlotDescriptor>,
}

impl StagedGeneration {
    pub(crate) fn new(
        files: Vec<(String, Vec<u8>)>,
        output: &Path,
        expected_revision: Option<&str>,
    ) -> Result<Self, crate::LocalizedText> {
        Self::new_guarded(files, output, expected_revision, None, Vec::new())
    }

    pub(crate) fn new_guarded(
        files: Vec<(String, Vec<u8>)>,
        output: &Path,
        expected_revision: Option<&str>,
        guard: Option<super::delivery::NativeGuard>,
        slots: Vec<super::delivery::ApplicationSlotDescriptor>,
    ) -> Result<Self, crate::LocalizedText> {
        let output = output_path(output)?;
        let (preview, preserved_files) =
            inspect_prepared_with_preserved(&files, &output, false, guard.as_ref(), &slots)?;
        let revision = preview.revision;
        if expected_revision.is_some_and(|expected| expected != revision) {
            return Err(crate::product_message!("backend.generation.preview_stale"));
        }
        let names: Vec<String> = files.iter().map(|(name, _)| name.clone()).collect();
        let parent = output
            .parent()
            .ok_or_else(|| crate::product_message!("backend.generation.output_parent_required"))?;
        let output_name = output
            .file_name()
            .ok_or_else(|| crate::product_message!("backend.generation.output_name_required"))?;
        fs::create_dir_all(parent)
            .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
        let stage = reserve_directory(parent, "stage", output_name)?;
        let mut staged = Self {
            files,
            names,
            written_names: Vec::new(),
            preserved_files,
            output,
            stage: Some(stage.clone()),
            revision,
            guard,
            slots,
        };
        let app_tests_populated =
            app_tests_already_populated(&staged.output).map_err(|error| error.to_string())?;
        for (name, contents) in &staged.files {
            let target = stage.join(name);
            if is_app_test_seed(name) && app_tests_populated {
                continue;
            }
            if (is_user_owned(name) || name == GITIGNORE)
                && metadata_if_present(&staged.output.join(name))
                    .map_err(|error| error.to_string())?
                    .is_some()
            {
                continue;
            }
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)
                    .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
            }
            let preserved_mtime = existing_unchanged_mtime(&staged.output, name, contents);
            fs::write(&target, contents)
                .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
            // Preserve the original mtime for byte-identical files so CMake + Ninja
            // reuse compiled object files on incremental regeneration.
            if let Some(mtime) = preserved_mtime {
                set_file_modified_best_effort(&target, mtime);
            }
            staged.written_names.push(name.clone());
        }
        Ok(staged)
    }

    /// Call while holding the workbench's fingerprint/operation commit lock.
    pub fn commit(mut self) -> Result<GenerationReport, crate::LocalizedText> {
        static COMMIT: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _commit = COMMIT.lock().map_err(|error| error.to_string())?;
        if inspect_prepared(
            &self.files,
            &self.output,
            false,
            self.guard.as_ref(),
            &self.slots,
        )?
        .revision
            != self.revision
        {
            return Err(crate::product_message!(
                "backend.generation.confirmation_stale"
            ));
        }
        let output = &self.output;
        let parent = output
            .parent()
            .ok_or_else(|| crate::product_message!("backend.generation.output_parent_required"))?;
        let output_name = output
            .file_name()
            .ok_or_else(|| crate::product_message!("backend.generation.output_name_required"))?;
        let existing = match fs::symlink_metadata(output) {
            Ok(metadata) if is_reparse_point(&metadata) || !metadata.file_type().is_dir() => {
                return Err(
                    crate::product_message!("backend.generation.output_changed_type", "path" => output.display()),
                );
            }
            Ok(_) => true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            Err(error) => return Err(error.to_string().into()),
        };
        if let Some(guard) = &self.guard {
            guard.verify(Some(output))?;
        }
        let stage = self
            .stage
            .as_ref()
            .ok_or_else(|| crate::product_message!("backend.generation.confirmation_stale"))?;
        let backup = if existing {
            let backup_root = reserve_directory(parent, "backup-layers", output_name)?;
            let backup = backup_root.join(output_name);
            if let Err(error) = fs::create_dir(&backup) {
                remove_dir_all_best_effort(&backup_root);
                return Err(
                    crate::product_message!("backend.generation.previous_output_backup_failed", "path" => output.display(), "backup" => backup.display(), "error" => error.to_string()),
                );
            }
            let skipped_create_only = refresh_owned_layers(stage, output, &backup, &self.names)?;
            reconcile_skipped_create_only(
                &mut self.written_names,
                &mut self.preserved_files,
                &skipped_create_only,
            );
            prune_stale_generation_backups(parent, output_name, Some(&backup_root));
            Some(backup)
        } else {
            retry_transient_fs(|| fs::rename(stage, output)).map_err(|error| {
                crate::product_message!("backend.generation.output_install_failed", "error" => error.to_string())
            })?;
            self.stage = None;
            None
        };
        Ok(GenerationReport {
            output_directory: output.display().to_string(),
            previous_output_directory: backup.map(|path| path.display().to_string()),
            files: std::mem::take(&mut self.written_names),
            preserved_files: std::mem::take(&mut self.preserved_files),
            issues: Vec::<Issue>::new(),
        })
    }
}

impl Drop for StagedGeneration {
    fn drop(&mut self) {
        if let Some(stage) = &self.stage {
            remove_dir_all_best_effort(stage);
        }
    }
}

pub(crate) fn generate_prepared(
    files: Vec<(String, Vec<u8>)>,
    output: &Path,
    expected_revision: Option<&str>,
) -> Result<GenerationReport, crate::LocalizedText> {
    StagedGeneration::new(files, output, expected_revision)?.commit()
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum StagedBuildOrigin {
    Created,
    ExistingEmpty,
    ExistingAutra,
}

enum BuildOutputState {
    Missing,
    Empty,
    AutraOwned(BuildDirectoryMarker),
}

/// Writes the `.autra-build.json` ownership marker inside a successful build directory
/// so subsequent builds can safely reuse and incrementally rebuild in-place.
pub fn write_build_marker(build_dir: &Path, source_dir: &Path) -> Result<(), crate::LocalizedText> {
    let source = crate::target::strip_windows_verbatim_prefix(
        &fs::canonicalize(source_dir).unwrap_or_else(|_| source_dir.to_path_buf()),
    );
    let marker = BuildDirectoryMarker {
        format_version: BUILD_MARKER_FORMAT,
        tool: BUILD_MARKER_TOOL.to_owned(),
        source_directory: source.display().to_string(),
    };
    let mut bytes = serde_json::to_vec_pretty(&marker)
        .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    bytes.push(b'\n');
    let marker_path = build_dir.join(BUILD_MARKER_FILE);
    retry_transient_fs(|| fs::write(&marker_path, &bytes))
        .map_err(|error| crate::LocalizedText::from(error.to_string()))
}

fn read_build_marker(dir: &Path) -> Result<Option<BuildDirectoryMarker>, crate::LocalizedText> {
    let marker_path = dir.join(BUILD_MARKER_FILE);
    let meta = match fs::symlink_metadata(&marker_path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string().into()),
    };
    if is_reparse_point(&meta) || !meta.file_type().is_file() {
        return Ok(None);
    }
    let bytes = match fs::read(&marker_path) {
        Ok(bytes) => bytes,
        Err(_) => return Ok(None),
    };
    let Ok(marker) = serde_json::from_slice::<BuildDirectoryMarker>(&bytes) else {
        return Ok(None);
    };
    if marker.format_version == BUILD_MARKER_FORMAT && marker.tool == BUILD_MARKER_TOOL {
        Ok(Some(marker))
    } else {
        Ok(None)
    }
}

fn same_canonical_path(left: &Path, right: &Path) -> bool {
    match (fs::canonicalize(left), fs::canonicalize(right)) {
        (Ok(a), Ok(b)) => a == b,
        _ => left == right,
    }
}

fn cmake_cache_compatible(build_dir: &Path, source_dir: &Path) -> bool {
    let cache_path = build_dir.join("CMakeCache.txt");
    let Ok(contents) = fs::read_to_string(&cache_path) else {
        return true;
    };
    for line in contents.lines() {
        if let Some(cached_build) = line.strip_prefix("CMAKE_CACHEFILE_DIR:INTERNAL=")
            && !same_canonical_path(Path::new(cached_build), build_dir)
        {
            return false;
        }
        if let Some(cached_source) = line.strip_prefix("CMAKE_HOME_DIRECTORY:INTERNAL=")
            && !same_canonical_path(Path::new(cached_source), source_dir)
        {
            return false;
        }
    }
    true
}

/// Native build output stays guarded against arbitrary non-empty directories while
/// supporting safe in-place incremental reuse of Autra-marked build directories.
pub struct StagedBuild {
    project: PathBuf,
    output: PathBuf,
    origin: StagedBuildOrigin,
    committed: bool,
}

impl StagedBuild {
    pub fn new(project: &Path, output: &Path) -> Result<Self, crate::LocalizedText> {
        let output = output_path(output)?;
        for path in output.ancestors().chain(project.ancestors()) {
            match fs::symlink_metadata(path) {
                Ok(metadata) if is_reparse_point(&metadata) => {
                    return Err(
                        crate::product_message!("backend.generation.build_link_refused", "path" => path.display()),
                    );
                }
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.to_string().into()),
            }
        }
        let project = crate::target::strip_windows_verbatim_prefix(
            &project
                .canonicalize()
                .map_err(|error| crate::LocalizedText::from(error.to_string()))?,
        );
        let requested_parent = output
            .parent()
            .ok_or_else(|| crate::product_message!("backend.generation.build_parent_required"))?;
        let mut existing = requested_parent;
        while !existing
            .try_exists()
            .map_err(|error| crate::LocalizedText::from(error.to_string()))?
        {
            existing = existing.parent().ok_or_else(|| {
                crate::product_message!("backend.generation.build_existing_parent_required")
            })?;
        }
        let parent = crate::target::strip_windows_verbatim_prefix(
            &existing
                .canonicalize()
                .map_err(|error| crate::LocalizedText::from(error.to_string()))?,
        )
        .join(
            requested_parent
                .strip_prefix(existing)
                .map_err(|error| crate::LocalizedText::from(error.to_string()))?,
        );
        let output =
            parent.join(output.file_name().ok_or_else(|| {
                crate::product_message!("backend.generation.build_name_required")
            })?);
        if output.starts_with(&project) || project.starts_with(&output) {
            return Err(crate::product_message!(
                "backend.generation.build_independent_output_required"
            ));
        }
        let state = check_build_output(&output)?;
        let origin = match state {
            BuildOutputState::Missing => {
                fs::create_dir_all(&output)
                    .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
                StagedBuildOrigin::Created
            }
            BuildOutputState::Empty => StagedBuildOrigin::ExistingEmpty,
            BuildOutputState::AutraOwned(marker) => {
                let reusable = same_canonical_path(Path::new(&marker.source_directory), &project)
                    && cmake_cache_compatible(&output, &project);
                if !reusable {
                    remove_dir_contents_best_effort(&output);
                }
                StagedBuildOrigin::ExistingAutra
            }
        };
        Ok(Self {
            project,
            output,
            origin,
            committed: false,
        })
    }

    pub fn directory(&self) -> &Path {
        &self.output
    }

    pub fn commit(mut self) -> Result<PathBuf, crate::LocalizedText> {
        let metadata = fs::symlink_metadata(&self.output)
            .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
        if is_reparse_point(&metadata) || !metadata.file_type().is_dir() {
            return Err(crate::product_message!(
                "backend.generation.build_plain_directory_required"
            ));
        }
        write_build_marker(&self.output, &self.project)?;
        self.committed = true;
        Ok(std::mem::take(&mut self.output))
    }
}

impl Drop for StagedBuild {
    fn drop(&mut self) {
        if self.committed || self.output.as_os_str().is_empty() {
            return;
        }
        match self.origin {
            StagedBuildOrigin::Created => remove_dir_all_best_effort(&self.output),
            StagedBuildOrigin::ExistingEmpty => remove_dir_contents_best_effort(&self.output),
            StagedBuildOrigin::ExistingAutra => {}
        }
    }
}

fn check_build_output(output: &Path) -> Result<BuildOutputState, crate::LocalizedText> {
    match fs::symlink_metadata(output) {
        Ok(metadata) if is_reparse_point(&metadata) || !metadata.file_type().is_dir() => Err(
            crate::product_message!("backend.generation.build_plain_directory_required"),
        ),
        Ok(_) => {
            if fs::read_dir(output)
                .map_err(|error| crate::LocalizedText::from(error.to_string()))?
                .next()
                .is_none()
            {
                return Ok(BuildOutputState::Empty);
            }
            if let Some(marker) = read_build_marker(output)? {
                check_no_links(output, output)?;
                Ok(BuildOutputState::AutraOwned(marker))
            } else {
                Err(crate::product_message!(
                    "backend.generation.build_empty_output_required"
                ))
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(BuildOutputState::Missing),
        Err(error) => Err(error.to_string().into()),
    }
}

#[cfg(test)]
mod localization_tests {
    use super::{fs, install_user_file, output_path, refresh_owned_layers, reserve_directory};
    use crate::LocalizedText;
    use std::ffi::OsStr;
    use std::path::Path;

    #[test]
    fn user_file_install_records_failed_seeds_and_preserves_existing_files() {
        let scratch = reserve_directory(
            &std::env::temp_dir(),
            "user-file-test",
            OsStr::new("output"),
        )
        .unwrap();
        let existing = scratch.join(".gitignore");
        let missing_source = scratch.join("missing");
        fs::write(&existing, b"user settings").unwrap();
        let mut directories = Vec::new();
        let mut installed = Vec::new();

        install_user_file(&missing_source, &existing, &mut directories, &mut installed).unwrap();
        assert!(installed.is_empty());
        assert_eq!(fs::read(&existing).unwrap(), b"user settings");

        let target = scratch.join("app/Component/Component.c");
        assert!(
            install_user_file(&missing_source, &target, &mut directories, &mut installed).is_err()
        );
        assert_eq!(installed, [target]);
        assert_eq!(
            directories,
            [scratch.join("app"), scratch.join("app/Component")]
        );
        fs::remove_dir_all(scratch).unwrap();
    }

    #[test]
    fn a_late_layer_rename_failure_restores_earlier_layers() {
        let scratch =
            reserve_directory(&std::env::temp_dir(), "refresh-test", OsStr::new("output")).unwrap();
        let output = scratch.join("output");
        let stage = scratch.join("stage");
        let backup = scratch.join("backup").join("output");
        for (root, bytes) in [
            (&output, b"old".as_slice()),
            (&stage, b"new"),
            (&backup, b"collision"),
        ] {
            fs::create_dir_all(root.join("meta")).unwrap();
            fs::write(root.join("meta/contract.json"), bytes).unwrap();
        }
        for (root, bytes) in [(&output, b"old"), (&stage, b"new")] {
            fs::create_dir(root.join("generated")).unwrap();
            fs::write(root.join("generated/source.c"), bytes).unwrap();
        }

        let error = refresh_owned_layers(&stage, &output, &backup, &[]).unwrap_err();
        assert_eq!(
            serde_json::to_value(error).unwrap()["key"],
            "backend.generation.output_install_failed"
        );
        assert_eq!(fs::read(output.join("generated/source.c")).unwrap(), b"old");
        assert_eq!(fs::read(output.join("meta/contract.json")).unwrap(), b"old");
        fs::remove_dir_all(scratch).unwrap();
    }

    #[test]
    fn unnamed_output_uses_structured_product_error() {
        let error = output_path(Path::new("")).unwrap_err();
        assert_eq!(
            serde_json::to_value(error).unwrap(),
            serde_json::json!({"key": "backend.generation.output_name_required", "params": {}})
        );
    }

    #[test]
    fn temporary_directory_failure_preserves_path_and_system_evidence() {
        let parent = Path::new("missing\0parent");
        let error = reserve_directory(parent, "stage", OsStr::new("output")).unwrap_err();
        match error {
            LocalizedText::Message(message) => {
                assert_eq!(message.key, "backend.generation.temporary_directory_failed");
                assert!(
                    message.params["path"]
                        .as_str()
                        .unwrap()
                        .contains("missing\0parent")
                );
                assert!(!message.params["error"].as_str().unwrap().is_empty());
            }
            other => panic!("Expected a product envelope, got {other:?}"),
        }
    }

    #[test]
    fn staged_build_paths_omit_windows_verbatim_prefix_and_enforce_independence() {
        use super::StagedBuild;
        use std::sync::atomic::{AtomicU64, Ordering};

        static NEXT: AtomicU64 = AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "autsaro-staged-build-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let project = root.join("code");
        let output = root.join("build");
        std::fs::create_dir_all(&project).unwrap();

        let overlap = StagedBuild::new(&project, &project.join("nested-build")).err();
        assert!(overlap.is_some());

        let staged = StagedBuild::new(&project, &output).unwrap();
        let staged_dir = staged.directory().to_string_lossy().into_owned();
        assert!(
            !staged_dir.starts_with(r"\\?\"),
            "staged directory must not contain verbatim prefix: {staged_dir}"
        );
        std::fs::create_dir_all(staged.directory()).unwrap();
        let committed = staged.commit().unwrap();
        let committed_str = committed.to_string_lossy().into_owned();
        assert!(
            !committed_str.starts_with(r"\\?\"),
            "committed output directory must not contain verbatim prefix: {committed_str}"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn retry_transient_fs_recovers_from_permission_denied_and_stops_on_not_found() {
        use super::retry_transient_fs;

        let mut attempts = 0usize;
        let result = retry_transient_fs(|| {
            attempts += 1;
            if attempts < 3 {
                Err(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "transient access denied (os error 5)",
                ))
            } else {
                Ok("committed")
            }
        });
        assert_eq!(result.unwrap(), "committed");
        assert_eq!(attempts, 3);

        let mut non_transient_attempts = 0usize;
        let err = retry_transient_fs::<()>(|| {
            non_transient_attempts += 1;
            Err(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "missing path",
            ))
        })
        .unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::NotFound);
        assert_eq!(non_transient_attempts, 1);
    }

    #[test]
    fn staged_build_refuses_non_empty_output_directory() {
        use super::StagedBuild;
        use std::sync::atomic::{AtomicU64, Ordering};

        static NEXT: AtomicU64 = AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "autsaro-staged-build-nonempty-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let project = root.join("code");
        let output = root.join("build");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::create_dir_all(&output).unwrap();
        std::fs::write(output.join("existing.txt"), b"keep").unwrap();

        let err = StagedBuild::new(&project, &output).err().unwrap();
        assert_eq!(
            serde_json::to_value(err).unwrap(),
            serde_json::json!({
                "key": "backend.generation.build_empty_output_required",
                "params": {}
            })
        );
        assert!(output.join("existing.txt").is_file());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn nt_open_status_maps_reparse_point_encountered_to_link_refused() {
        use super::{
            NT_STATUS_FILE_IS_A_DIRECTORY, NT_STATUS_NOT_A_DIRECTORY,
            NT_STATUS_OBJECT_NAME_NOT_FOUND, NT_STATUS_OBJECT_PATH_NOT_FOUND,
            NT_STATUS_REPARSE_POINT_ENCOUNTERED, NT_STATUS_STOPPED_ON_SYMLINK, map_nt_open_status,
        };

        assert_eq!(NT_STATUS_REPARSE_POINT_ENCOUNTERED, 0xC000_050Bu32 as i32);
        for link_status in [
            NT_STATUS_REPARSE_POINT_ENCOUNTERED,
            NT_STATUS_STOPPED_ON_SYMLINK,
        ] {
            let err = map_nt_open_status(link_status, "bsw/junc/Det.c", false).unwrap_err();
            assert_eq!(
                serde_json::to_value(&err).unwrap()["key"],
                "backend.generation.output_link_refused"
            );
        }
        // `0xC0000275` is STATUS_NOT_A_REPARSE_POINT and must NOT map to `output_link_refused`.
        let wrong_code = map_nt_open_status(0xC000_0275u32 as i32, "bsw/Det.c", false).unwrap_err();
        assert_eq!(
            serde_json::to_value(&wrong_code).unwrap()["key"],
            "backend.generation.previous_file_unreadable"
        );
        assert!(map_nt_open_status(NT_STATUS_OBJECT_NAME_NOT_FOUND, "bsw/x.c", true).is_ok());
        assert!(map_nt_open_status(NT_STATUS_OBJECT_PATH_NOT_FOUND, "bsw/x.c", true).is_ok());
        assert!(map_nt_open_status(NT_STATUS_FILE_IS_A_DIRECTORY, "bsw/x.c", false).is_ok());
        let dir_err =
            map_nt_open_status(NT_STATUS_FILE_IS_A_DIRECTORY, "bsw/x.c", true).unwrap_err();
        assert_eq!(
            serde_json::to_value(&dir_err).unwrap()["key"],
            "backend.generation.output_changed_type"
        );
        let not_dir_err =
            map_nt_open_status(NT_STATUS_NOT_A_DIRECTORY, "bsw/x.c", true).unwrap_err();
        assert_eq!(
            serde_json::to_value(&not_dir_err).unwrap()["key"],
            "backend.generation.output_changed_type"
        );
    }

    #[test]
    fn late_create_only_gitignore_skip_moves_entry_from_written_to_preserved_in_report() {
        use super::{GITIGNORE, reconcile_skipped_create_only, refresh_owned_layers};
        use std::collections::BTreeSet;
        use std::sync::atomic::{AtomicU64, Ordering};

        static NEXT: AtomicU64 = AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "autsaro-late-create-only-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let stage = root.join("stage");
        let output = root.join("output");
        let backup = root.join("backup");
        std::fs::create_dir_all(stage.join("generated")).unwrap();
        std::fs::create_dir_all(output.join("generated")).unwrap();
        std::fs::create_dir_all(&backup).unwrap();

        std::fs::write(stage.join("generated/a.c"), b"/* new a */\n").unwrap();
        std::fs::write(stage.join(GITIGNORE), b"build/\n").unwrap();
        std::fs::write(output.join("generated/a.c"), b"/* old a */\n").unwrap();
        // Simulate another process creating `.gitignore` after inspection/staging but before `create_new`.
        std::fs::write(output.join(GITIGNORE), b"user-created/\n").unwrap();

        let names = vec!["generated/a.c".to_owned(), GITIGNORE.to_owned()];
        let mut written = names.clone();
        let mut preserved = vec!["app/existing.c".to_owned()];
        let skipped = refresh_owned_layers(&stage, &output, &backup, &names).unwrap();
        assert_eq!(skipped, vec![GITIGNORE.to_owned()]);
        reconcile_skipped_create_only(&mut written, &mut preserved, &skipped);

        let report = crate::GenerationReport {
            output_directory: output.display().to_string(),
            previous_output_directory: Some(backup.display().to_string()),
            files: written,
            preserved_files: preserved,
            issues: Vec::new(),
        };
        assert_eq!(report.files, vec!["generated/a.c".to_owned()]);
        assert_eq!(
            report.preserved_files,
            vec![GITIGNORE.to_owned(), "app/existing.c".to_owned()]
        );
        let w: BTreeSet<&str> = report.files.iter().map(String::as_str).collect();
        let p: BTreeSet<&str> = report.preserved_files.iter().map(String::as_str).collect();
        assert!(w.is_disjoint(&p));
        assert_eq!(
            std::fs::read(output.join(GITIGNORE)).unwrap(),
            b"user-created/\n"
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
