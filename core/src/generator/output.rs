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

fn existing_unchanged_mtime(path: &Path, new_bytes: &[u8]) -> Option<SystemTime> {
    let meta = fs::symlink_metadata(path).ok()?;
    if is_reparse_point(&meta) || !meta.file_type().is_file() {
        return None;
    }
    let existing = fs::read(path).ok()?;
    if existing != new_bytes {
        return None;
    }
    meta.modified().ok()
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
    for name in owned_layers(manages_common).chain(["app", GITIGNORE]) {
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
fn install_user_file(
    source: &Path,
    target: &Path,
    created_dirs: &mut Vec<PathBuf>,
    installed: &mut Vec<PathBuf>,
) -> io::Result<()> {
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
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => return Ok(()),
        Err(error) => return Err(error),
    };
    installed.push(target.to_owned());
    io::copy(&mut fs::File::open(source)?, &mut destination)?;
    Ok(())
}

fn refresh_owned_layers(
    stage: &Path,
    output: &Path,
    backup: &Path,
    names: &[String],
) -> Result<(), crate::LocalizedText> {
    let mut moved = Vec::new();
    let mut installed = Vec::new();
    let mut created_dirs = Vec::new();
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
            if source.is_file() {
                install_user_file(
                    &source,
                    &output.join(name),
                    &mut created_dirs,
                    &mut installed,
                )?;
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
    Ok(())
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

/// Hashes normalized relative path plus platform file identity and change
/// metadata so preview staleness detects replacement or in-place overwrites
/// (including equal-size + restored-mtime replacements on POSIX via `dev`,
/// `ino`, `ctime`, `ctime_nsec`, `mode`, and creation time + attributes on
/// Windows) without eagerly reading every removed or preserved file's bytes.
fn hash_path_metadata(digest: &mut Sha256, rel: &str, meta: &fs::Metadata) {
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
        use std::os::windows::fs::MetadataExt;
        // Stable Rust exposes creation_time, last_write_time, file_attributes, and file_size
        // without unsafe FFI; volume serial / file index require unstable windows_by_handle.
        digest.update([20]);
        digest.update(meta.file_attributes().to_le_bytes());
        digest.update(meta.creation_time().to_le_bytes());
        digest.update(meta.last_write_time().to_le_bytes());
    }
}

fn collect_tree_entries(
    dir: &Path,
    prefix: &str,
    out: &mut Vec<(String, fs::Metadata)>,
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
        } else {
            out.push((rel, metadata));
        }
    }
    Ok(())
}

fn collect_layer_files(
    output: &Path,
    layer: &str,
    out: &mut Vec<(String, fs::Metadata)>,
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
    } else {
        out.push((layer.to_owned(), metadata));
    }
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
fn open_file_no_follow(
    root: &Path,
    segments: &[String],
    display_rel: &str,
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
            Some(libc::ENOENT | libc::ENOTDIR) => Ok(None),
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
                Some(libc::ENOENT | libc::ENOTDIR) => Ok(None),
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
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if file_raw < 0 {
        let err = io::Error::last_os_error();
        return match err.raw_os_error() {
            Some(libc::ENOENT | libc::ENOTDIR | libc::EISDIR) => Ok(None),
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
    let owned = unsafe { OwnedFd::from_raw_fd(file_raw) };
    let file = fs::File::from(owned);
    let meta = file.metadata().map_err(|error| {
        crate::product_message!(
            "backend.generation.previous_file_unreadable",
            "path" => display_rel,
            "error" => error.to_string()
        )
    })?;
    if !meta.file_type().is_file() {
        return Ok(None);
    }
    Ok(Some(file))
}

#[cfg(windows)]
fn open_file_no_follow(
    root: &Path,
    segments: &[String],
    display_rel: &str,
) -> Result<Option<fs::File>, crate::LocalizedText> {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;

    if segments.is_empty() {
        return Ok(None);
    }
    let Some(root_meta) = metadata_if_present(root).map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    if is_reparse_point(&root_meta) {
        return Err(crate::product_message!(
            "backend.generation.output_link_refused",
            "path" => root.display()
        ));
    }
    if !root_meta.file_type().is_dir() {
        return Ok(None);
    }
    let mut current = root.to_path_buf();
    for segment in &segments[..segments.len() - 1] {
        current = current.join(segment);
        let Some(meta) = metadata_if_present(&current).map_err(|error| error.to_string())? else {
            return Ok(None);
        };
        if is_reparse_point(&meta) {
            return Err(crate::product_message!(
                "backend.generation.output_link_refused",
                "path" => display_rel
            ));
        }
        if !meta.file_type().is_dir() {
            return Ok(None);
        }
    }
    current = current.join(&segments[segments.len() - 1]);
    let file = match fs::OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(&current)
    {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(crate::product_message!(
                "backend.generation.previous_file_unreadable",
                "path" => current.display(),
                "error" => error.to_string()
            ));
        }
    };
    let meta = file.metadata().map_err(|error| {
        crate::product_message!(
            "backend.generation.previous_file_unreadable",
            "path" => current.display(),
            "error" => error.to_string()
        )
    })?;
    if is_reparse_point(&meta) {
        return Err(crate::product_message!(
            "backend.generation.output_link_refused",
            "path" => display_rel
        ));
    }
    if !meta.file_type().is_file() {
        return Ok(None);
    }
    Ok(Some(file))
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
            // Existing create-only `.gitignore` stays untouched on disk and is
            // accounted for truthfully in the preserved preview inventory.
            digest.update([2]);
            hash_path_metadata(&mut digest, name, &meta);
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
                // Existing files under user-owned `app/` are preserved without eager reads.
                emitted_app_paths.insert(name.clone());
                digest.update([2]);
                hash_path_metadata(&mut digest, name, &meta);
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
        let before = match fs::read(&path) {
            Ok(bytes) => Some(bytes),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => {
                return Err(
                    crate::product_message!("backend.generation.previous_file_unreadable", "path" => path.display(), "error" => error.to_string()),
                );
            }
        };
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
        removed_entries.retain(|(rel, _)| !prepared_paths.contains(rel.as_str()));
        removed_entries.sort_by(|left, right| left.0.cmp(&right.0));

        let mut preserved_extra_entries = Vec::new();
        collect_layer_files(&output, "app", &mut preserved_extra_entries)?;
        if !prepared_paths.contains(GITIGNORE) {
            collect_layer_files(&output, GITIGNORE, &mut preserved_extra_entries)?;
        }
        preserved_extra_entries.retain(|(rel, _)| !emitted_app_paths.contains(rel.as_str()));
        preserved_extra_entries.sort_by(|left, right| left.0.cmp(&right.0));

        digest.update(b"\0removed\0");
        for (rel, meta) in &removed_entries {
            hash_path_metadata(&mut digest, rel, meta);
        }
        digest.update(b"\0preserved\0");
        for (rel, meta) in &preserved_extra_entries {
            hash_path_metadata(&mut digest, rel, meta);
        }

        if include_changes {
            let target_label = if target_id.is_empty() {
                "autosar-target"
            } else {
                target_id.as_str()
            };
            for (rel, _) in removed_entries {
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
            for (rel, _) in preserved_extra_entries {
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
    Ok(GenerationPreview {
        output_directory: output.display().to_string(),
        revision: hex::encode(digest.finalize()),
        files: changes,
    })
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
        let revision = inspect_prepared(&files, &output, false, guard.as_ref(), &slots)?.revision;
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
        let staged = Self {
            files,
            names,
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
            let preserved_mtime = existing_unchanged_mtime(&staged.output.join(name), contents);
            fs::write(&target, contents)
                .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
            // Preserve the original mtime for byte-identical files so CMake + Ninja
            // reuse compiled object files on incremental regeneration.
            if let Some(mtime) = preserved_mtime {
                set_file_modified_best_effort(&target, mtime);
            }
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
            refresh_owned_layers(stage, output, &backup, &self.names)?;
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
            files: std::mem::take(&mut self.names),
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
}
