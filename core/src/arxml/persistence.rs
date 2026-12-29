use super::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ExternalSourceKind {
    Application,
    Manifest,
    Arxml,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ExternalSourceChange {
    pub path: String,
    pub kind: ExternalSourceKind,
    pub before: Option<String>,
    pub after: Option<String>,
    pub missing: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ExternalSourceCheck {
    pub has_changes: bool,
    pub has_unsaved_edits: bool,
    pub changed_files: Vec<ExternalSourceChange>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub enum ExternalReloadMode {
    ReloadAll,
    KeepInMemoryEdits,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ipc-types", derive(specta::Type))]
pub struct ExternalReloadResult {
    pub reloaded_files: Vec<String>,
    pub kept_unsaved_edits: bool,
}

fn external_display_path(root: Option<&Path>, path: &Path) -> String {
    if let Some(root) = root
        && let Ok(rel) = path.strip_prefix(root)
    {
        return rel.to_string_lossy().replace('\\', "/");
    }
    path.display().to_string()
}

fn read_external_disk_bytes(path: &Path) -> Result<Option<Vec<u8>>, crate::message::LocalizedText> {
    super::project::safe_path(path, true)?;
    if !path.exists() {
        return Ok(None);
    }
    super::project::read_bounded(path).map(Some)
}

pub(super) struct Patch {
    pub(super) range: std::ops::Range<usize>,
    pub(super) value: String,
}

pub(super) fn patch_text(
    leaf: Node<'_, '_>,
    value: String,
    patches: &mut Vec<Patch>,
) -> Result<(), crate::message::LocalizedText> {
    let mut content = leaf.children();
    let text = content.next().filter(|n| n.is_text()).ok_or_else(|| {
        crate::product_message!("backend.arxml.persistence.value_not_simple_text")
    })?;
    if content.next().is_some() {
        return Err(crate::product_message!(
            "backend.arxml.persistence.value_has_mixed_content"
        ));
    }
    patches.push(Patch {
        range: text.range(),
        value,
    });
    Ok(())
}

/// Keep single and batch removals consistent. Only collapse wrappers emptied
/// by this edit, retaining comments and whitespace between their children.
pub(super) fn remove_container(node: Node<'_, '_>, patches: &mut Vec<Patch>) {
    patches.push(Patch {
        range: node.range(),
        value: String::new(),
    });
    let Some(group) = node
        .parent_element()
        .filter(|n| n.has_tag_name("SUB-CONTAINERS"))
    else {
        return;
    };
    if !group.children().filter(Node::is_element).all(|child| {
        patches
            .iter()
            .any(|p| p.range == child.range() && p.value.is_empty())
    }) {
        return;
    }
    let range = group.range();
    if patches
        .iter()
        .any(|p| range.contains(&p.range.start) && !p.value.is_empty())
    {
        return;
    }
    patches.retain(|p| !range.contains(&p.range.start));
    let input = node.document().input_text();
    let value = group
        .children()
        .filter(|c| !c.is_element())
        .map(|c| &input[c.range()])
        .collect();
    patches.push(Patch { range, value });
}

pub(super) fn apply_patches(
    text: &mut String,
    patches: &mut Vec<Patch>,
) -> Result<(), crate::message::LocalizedText> {
    patches.sort_by_key(|patch| std::cmp::Reverse(patch.range.start));
    let mut next_start = text.len();
    for patch in patches.iter() {
        if patch.range.end > next_start {
            return Err(crate::product_message!(
                "backend.arxml.persistence.overlapping_patch_ranges"
            ));
        }
        next_start = patch.range.start;
    }
    for patch in patches {
        text.replace_range(patch.range.clone(), &patch.value);
    }
    Ok(())
}

#[cfg(not(windows))]
pub(super) fn capture_file(original: &Path, captured: &Path) -> std::io::Result<()> {
    fs::rename(original, captured)
}

#[cfg(windows)]
pub(super) fn capture_file(original: &Path, captured: &Path) -> std::io::Result<()> {
    capture_file_with_open(original, captured, || Ok(()))
}

#[cfg(windows)]
fn capture_file_with_open(
    original: &Path,
    captured: &Path,
    after_open: impl FnOnce() -> std::io::Result<()>,
) -> std::io::Result<()> {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;

    #[repr(C)]
    struct RenameInfo {
        replace: u32,
        root: *mut c_void,
        length: u32,
        name: [u16; 1],
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn SetFileInformationByHandle(
            file: *mut c_void,
            class: i32,
            info: *const c_void,
            size: u32,
        ) -> i32;
    }
    // DELETE access permits handle-based rename. Omitting BACKUP_SEMANTICS
    // rejects directories at open; the live handle pins the file through capture.
    let file = fs::OpenOptions::new()
        .access_mode(0x0001_0000)
        .custom_flags(0x0020_0000) // FILE_FLAG_OPEN_REPARSE_POINT
        .open(original)?;
    if !file.metadata()?.is_file() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "capture requires an ordinary file",
        ));
    }
    after_open()?;
    // canonicalize supplies an absolute verbatim UTF-16 path, including long paths.
    let name = fs::canonicalize(captured)?
        .as_os_str()
        .encode_wide()
        .collect::<Vec<_>>();
    let name_bytes = u32::try_from(name.len() * size_of::<u16>()).map_err(|_| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "capture path too long")
    })?;
    let name_offset = std::mem::offset_of!(RenameInfo, name);
    let bytes = (name_offset + name_bytes as usize + size_of::<u16>()).max(size_of::<RenameInfo>());
    let size = u32::try_from(bytes).map_err(|_| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "capture path too long")
    })?;
    let mut buffer = vec![0usize; bytes.div_ceil(size_of::<usize>())];
    // SAFETY: pointer-aligned storage holds the repr(C) FILE_RENAME_INFO union,
    // HANDLE, DWORD and trailing UTF-16 array; byte length excludes a terminator.
    unsafe {
        let info = buffer.as_mut_ptr().cast::<RenameInfo>();
        info.write(RenameInfo {
            replace: 1,
            root: std::ptr::null_mut(),
            length: name_bytes,
            name: [0],
        });
        std::ptr::copy_nonoverlapping(
            name.as_ptr(),
            buffer
                .as_mut_ptr()
                .cast::<u8>()
                .add(name_offset)
                .cast::<u16>(),
            name.len(),
        );
        // FileRenameInfo = 3; replacement is only the reserved owned file.
        // The File owns the handle until this synchronous call returns.
        if SetFileInformationByHandle(file.as_raw_handle(), 3, info.cast(), size) == 0 {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(())
}

fn restore_backup(
    original: &Path,
    backup: &Path,
    installed: Option<&str>,
) -> Result<(), crate::message::LocalizedText> {
    restore_backup_with_publish(original, backup, installed, |from, to| {
        fs::hard_link(from, to)
    })
}

fn restore_backup_with_publish(
    original: &Path,
    backup: &Path,
    installed: Option<&str>,
    publish: impl Fn(&Path, &Path) -> std::io::Result<()>,
) -> Result<(), crate::message::LocalizedText> {
    let recovery = backup.with_extension("rollback");
    let captured = recovery.join("original");
    let mut captured_ours = false;
    if installed.is_some() {
        fs::create_dir(&recovery).map_err(|e| format!("{}: {e}", recovery.display()))?;
        let reservation = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&captured);
        match reservation {
            Ok(handle) => drop(handle),
            Err(error) => {
                let cleanup = fs::remove_dir(&recovery);
                return Err(crate::message::LocalizedText::messages([
                    format!("{}: {error}", captured.display()).into(),
                    cleanup
                        .err()
                        .map(|e| format!("{}: {e}", recovery.display()))
                        .unwrap_or_default()
                        .into(),
                ]));
            }
        }
        // A reserved ordinary file also rejects a raced directory before moving it.
        match capture_file(original, &captured) {
            Ok(()) => {
                // Inspect the captured file, never unlink a path after checking its bytes.
                captured_ours = fs::read_to_string(&captured)
                    .is_ok_and(|current| Some(current.as_str()) == installed);
                if !captured_ours {
                    let restored = publish(&captured, original);
                    if restored.is_ok() {
                        fs::remove_file(&captured)
                            .map_err(|e| format!("{}: {e}", captured.display()))?;
                        fs::remove_dir(&recovery)
                            .map_err(|e| format!("{}: {e}", recovery.display()))?;
                    }
                    let error = crate::product_message!(
                        "backend.arxml.persistence.external_file_preserved",
                        "original" => original.display(),
                        "backup" => backup.display()
                    );
                    return Err(match restored {
                        Ok(()) => error,
                        Err(e) => crate::message::LocalizedText::messages([
                            error,
                            format!("{} -> {}: {e}", captured.display(), original.display()).into(),
                        ]),
                    });
                }
            }
            Err(error) => {
                fs::remove_file(&captured)
                    .map_err(|e| format!("{}: {e}; {error}", captured.display()))?;
                fs::remove_dir(&recovery)
                    .map_err(|e| format!("{}: {e}; {error}", recovery.display()))?;
                if error.kind() != std::io::ErrorKind::NotFound {
                    return Err(format!(
                        "{} -> {}: {error}",
                        original.display(),
                        captured.display()
                    )
                    .into());
                }
            }
        }
    }
    publish(backup, original).map_err(|e| {
        if captured_ours {
            format!(
                "{} -> {}: {e}; {}",
                backup.display(),
                original.display(),
                captured.display()
            )
        } else {
            format!("{} -> {}: {e}", backup.display(), original.display())
        }
    })?;
    if captured_ours {
        fs::remove_file(&captured).map_err(|e| format!("{}: {e}", captured.display()))?;
        fs::remove_dir(&recovery).map_err(|e| format!("{}: {e}", recovery.display()))?;
    }
    fs::remove_file(backup).map_err(|e| format!("{}: {e}", backup.display()))?;
    Ok(())
}

#[cfg(test)]
fn install_staged(
    file: &SourceFile,
    stage: &Path,
    backup: &Path,
) -> Result<(), crate::message::LocalizedText> {
    install_staged_with_publish(file, stage, backup, |from, to| fs::hard_link(from, to))
}

pub(super) fn install_staged_with_publish(
    file: &SourceFile,
    stage: &Path,
    backup: &Path,
    publish: impl Fn(&Path, &Path) -> std::io::Result<()>,
) -> Result<(), crate::message::LocalizedText> {
    // Reserve the backup and verify hard-link support before moving the original.
    publish(stage, backup)
        .map_err(|e| format!("{} -> {}: {e}", stage.display(), backup.display()))?;
    if let Err(error) = capture_file(&file.path, backup) {
        let cleanup = fs::remove_file(backup);
        return Err(crate::message::LocalizedText::messages([
            format!("{} -> {}: {error}", file.path.display(), backup.display()).into(),
            cleanup
                .err()
                .map(|e| format!("{}: {e}", backup.display()))
                .unwrap_or_default()
                .into(),
        ]));
    }
    let result = fs::read_to_string(backup)
        .map_err(|e| {
            crate::message::LocalizedText::messages([
                crate::product_message!(
                    "backend.arxml.persistence.original_file_recheck_failed",
                    "path" => backup.display()
                ),
                e.to_string().into(),
            ])
        })
        .and_then(|actual| {
            if actual != file.saved {
                return Err(crate::product_message!(
                    "backend.arxml.persistence.external_modification_overwrite_refused",
                    "path" => file.path.display()
                ));
            }
            publish(stage, &file.path)
                .map_err(|e| format!("{} -> {}: {e}", stage.display(), file.path.display()).into())
        });
    if let Err(error) = result {
        return Err(match restore_backup(&file.path, backup, Some(&file.text)) {
            Ok(()) => error,
            Err(rollback) => crate::message::LocalizedText::messages([
                error,
                crate::product_message!("backend.arxml.persistence.rollback_problems"),
                rollback,
            ]),
        });
    }
    // Keep the staged link until the transaction finishes so failures stay recoverable.
    Ok(())
}

/// A validated immutable save snapshot; the complete disk transaction stays here.
pub struct PreparedSave {
    workspace: Workspace,
}

pub struct SaveFailure {
    workspace: Workspace,
    message: crate::message::LocalizedText,
}

impl SaveFailure {
    pub fn into_parts(self) -> (Workspace, crate::message::LocalizedText) {
        (self.workspace, self.message)
    }
}

impl std::fmt::Debug for SaveFailure {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("SaveFailure")
            .field("message", &self.message)
            .finish()
    }
}

impl std::fmt::Display for SaveFailure {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}", self.message)
    }
}

impl std::error::Error for SaveFailure {}

impl PreparedSave {
    pub(super) fn validated(
        workspace: Workspace,
        revision: &str,
    ) -> Result<Self, crate::message::LocalizedText> {
        if workspace.save_revision() != revision {
            return Err(crate::product_message!(
                "backend.arxml.persistence.save_preview_stale"
            ));
        }
        workspace.ensure_sources_current()?;
        Ok(Self { workspace })
    }

    #[expect(
        clippy::result_large_err,
        reason = "clippy baseline #37: a failed save returns the unchanged workspace"
    )]
    pub fn commit(mut self) -> Result<Workspace, SaveFailure> {
        match self.workspace.save_sources() {
            Ok(()) => Ok(self.workspace),
            Err(message) => Err(SaveFailure {
                workspace: self.workspace,
                message,
            }),
        }
    }
}

impl Workspace {
    pub fn prepare_save_previewed(
        mut self,
        revision: &str,
    ) -> Result<PreparedSave, crate::message::LocalizedText> {
        self.ensure_save_allowed()?;
        PreparedSave::validated(self, revision)
    }

    pub fn inspect_external_changes(
        &self,
    ) -> Result<ExternalSourceCheck, crate::message::LocalizedText> {
        let project_root = self
            .project
            .as_ref()
            .and_then(|project| project.path.parent())
            .or(self.integration_input_root.as_deref());
        let mut changed_files = Vec::new();

        if let Some(project) = &self.project {
            let disk = read_external_disk_bytes(&project.path)?;
            if disk.as_deref() != Some(project.saved.as_bytes()) {
                let missing = disk.is_none();
                changed_files.push(ExternalSourceChange {
                    path: external_display_path(project_root, &project.path),
                    kind: ExternalSourceKind::Manifest,
                    before: Some(project.saved.clone()),
                    after: disk.map(|bytes| String::from_utf8_lossy(&bytes).into_owned()),
                    missing,
                });
            }
            let root = project.path.parent().ok_or_else(|| {
                crate::product_message!("backend.arxml.persistence.project_root_missing")
            })?;
            for (rel_path, saved) in &project.application_bytes {
                let full_path = root.join(rel_path);
                let disk = read_external_disk_bytes(&full_path)?;
                if disk.as_deref() != Some(saved.as_slice()) {
                    let missing = disk.is_none();
                    changed_files.push(ExternalSourceChange {
                        path: rel_path.replace('\\', "/"),
                        kind: ExternalSourceKind::Application,
                        before: Some(String::from_utf8_lossy(saved).into_owned()),
                        after: disk.map(|bytes| String::from_utf8_lossy(&bytes).into_owned()),
                        missing,
                    });
                }
            }
        }

        for file in &self.files {
            let disk = read_external_disk_bytes(&file.path)?;
            if file.created_in_memory {
                if let Some(bytes) = disk {
                    changed_files.push(ExternalSourceChange {
                        path: external_display_path(project_root, &file.path),
                        kind: ExternalSourceKind::Arxml,
                        before: None,
                        after: Some(String::from_utf8_lossy(&bytes).into_owned()),
                        missing: false,
                    });
                }
                continue;
            }
            if disk.as_deref() != Some(file.saved.as_bytes()) {
                let missing = disk.is_none();
                changed_files.push(ExternalSourceChange {
                    path: external_display_path(project_root, &file.path),
                    kind: ExternalSourceKind::Arxml,
                    before: Some(file.saved.clone()),
                    after: disk.map(|bytes| String::from_utf8_lossy(&bytes).into_owned()),
                    missing,
                });
            }
        }

        Ok(ExternalSourceCheck {
            has_changes: !changed_files.is_empty(),
            has_unsaved_edits: self.is_dirty(),
            changed_files,
        })
    }

    pub fn reload_external_sources(
        &mut self,
        mode: ExternalReloadMode,
    ) -> Result<ExternalReloadResult, crate::message::LocalizedText> {
        let check = self.inspect_external_changes()?;
        if !check.has_changes {
            return Ok(ExternalReloadResult {
                reloaded_files: Vec::new(),
                kept_unsaved_edits: check.has_unsaved_edits,
            });
        }

        match mode {
            ExternalReloadMode::ReloadAll => {
                if self.is_dirty() {
                    return Err(crate::product_message!(
                        "backend.arxml.persistence.reload_refused_unsaved_edits"
                    ));
                }
                let non_app_changed = check
                    .changed_files
                    .iter()
                    .any(|file| file.kind != ExternalSourceKind::Application);
                if !non_app_changed {
                    let mut reloaded = Vec::new();
                    if let Some(project) = &mut self.project {
                        let root = project.path.parent().ok_or_else(|| {
                            crate::product_message!(
                                "backend.arxml.persistence.project_root_missing"
                            )
                        })?;
                        for (rel_path, saved) in &mut project.application_bytes {
                            let full_path = root.join(rel_path);
                            super::project::safe_path(&full_path, false)?;
                            let disk = super::project::read_bounded(&full_path)?;
                            if disk != *saved {
                                *saved = disk;
                                reloaded.push(rel_path.replace('\\', "/"));
                            }
                        }
                    }
                    if !reloaded.is_empty() {
                        self.revision = self.revision.checked_add(1).ok_or_else(|| {
                            crate::product_message!(
                                "backend.arxml.changes.workspace_revision_overflow"
                            )
                        })?;
                    }
                    return Ok(ExternalReloadResult {
                        reloaded_files: reloaded,
                        kept_unsaved_edits: false,
                    });
                }

                let reloaded_workspace = if let Some(project) = &self.project {
                    Workspace::open_project_with_catalog(&project.path, &self.catalog)?
                } else {
                    let paths = self.files.iter().map(|file| file.path.clone()).collect();
                    let catalog = self.catalog.clone();
                    super::load_sources_with(paths, |workspace| {
                        workspace.catalog = catalog;
                    })?
                };
                let reloaded_files = check.changed_files.into_iter().map(|f| f.path).collect();
                *self = reloaded_workspace;
                Ok(ExternalReloadResult {
                    reloaded_files,
                    kept_unsaved_edits: false,
                })
            }
            ExternalReloadMode::KeepInMemoryEdits => {
                let mut reloaded = Vec::new();
                if let Some(project) = &mut self.project {
                    let root = project.path.parent().ok_or_else(|| {
                        crate::product_message!("backend.arxml.persistence.project_root_missing")
                    })?;
                    for (rel_path, saved) in &mut project.application_bytes {
                        let full_path = root.join(rel_path);
                        super::project::safe_path(&full_path, false)?;
                        let disk = super::project::read_bounded(&full_path)?;
                        if disk != *saved {
                            *saved = disk;
                            reloaded.push(rel_path.replace('\\', "/"));
                        }
                    }
                }
                if !reloaded.is_empty() {
                    self.revision = self.revision.checked_add(1).ok_or_else(|| {
                        crate::product_message!("backend.arxml.changes.workspace_revision_overflow")
                    })?;
                }
                Ok(ExternalReloadResult {
                    reloaded_files: reloaded,
                    kept_unsaved_edits: self.is_dirty(),
                })
            }
        }
    }

    pub(super) fn ensure_sources_current(&self) -> Result<(), crate::message::LocalizedText> {
        for file in &self.files {
            super::project::safe_path(&file.path, file.created_in_memory)?;
        }
        if let Some(project) = &self.project {
            super::project::safe_path(&project.path, false)?;
            if super::project::read_bounded(&project.path)? != project.saved.as_bytes() {
                return Err(crate::product_message!(
                    "backend.arxml.persistence.project_manifest_externally_modified"
                ));
            }
            for (path, saved) in &project.application_bytes {
                let path = project
                    .path
                    .parent()
                    .ok_or_else(|| {
                        crate::product_message!("backend.arxml.persistence.project_root_missing")
                    })?
                    .join(path);
                super::project::safe_path(&path, false)?;
                if super::project::read_bounded(&path)? != *saved {
                    return Err(crate::product_message!(
                        "backend.arxml.persistence.application_source_externally_modified"
                    ));
                }
            }
        }
        for file in &self.files {
            if file.created_in_memory {
                if file.path.exists() {
                    return Err(crate::product_message!(
                        "backend.arxml.persistence.external_modification_overwrite_refused",
                        "path" => file.path.display()
                    ));
                }
                continue;
            }
            let disk = super::project::read_bounded(&file.path)?;
            if disk != file.saved.as_bytes() {
                return Err(crate::product_message!(
                    "backend.arxml.persistence.stale_source_reimport_required",
                    "path" => file.path.display()
                ));
            }
        }
        Ok(())
    }

    pub(super) fn save_revision(&self) -> String {
        self.save_revision_for_project(self.project.as_ref())
    }

    pub(super) fn save_revision_for_project(
        &self,
        membership: Option<&super::project::ProjectMembership>,
    ) -> String {
        let mut digest = Sha256::new();
        for file in &self.files {
            let path = file.path.to_string_lossy();
            let flag = [u8::from(file.created_in_memory)];
            for bytes in [
                path.as_bytes(),
                &flag,
                file.saved.as_bytes(),
                file.text.as_bytes(),
            ] {
                digest.update((bytes.len() as u64).to_le_bytes());
                digest.update(bytes);
            }
        }
        if let Ok(bytes) = serde_json::to_vec(&crate::rules::rule_set_identity()) {
            digest.update(bytes);
        }
        if let Ok(bytes) = serde_json::to_vec(&self.definition_fingerprint()) {
            digest.update(bytes);
        }
        if let Some(project) = membership {
            for bytes in [
                project.path.to_string_lossy().as_bytes(),
                project.saved.as_bytes(),
                project.current.as_bytes(),
            ] {
                digest.update((bytes.len() as u64).to_le_bytes());
                digest.update(bytes);
            }
            for (path, bytes) in &project.application_bytes {
                digest.update(path.as_bytes());
                digest.update((bytes.len() as u64).to_le_bytes());
                digest.update(bytes);
            }
        }
        hex::encode(digest.finalize())
    }

    pub fn preview_save(&mut self) -> Result<SavePreview, crate::message::LocalizedText> {
        self.ensure_save_allowed()?;
        Ok(SavePreview {
            revision: self.save_revision(),
            files: self.save_preview_files(),
        })
    }

    pub fn save_previewed(
        &mut self,
        revision: &str,
    ) -> Result<WorkspaceView, crate::message::LocalizedText> {
        if self.save_revision() != revision {
            return Err(crate::product_message!(
                "backend.arxml.persistence.save_preview_stale"
            ));
        }
        self.save()
    }

    pub fn save(&mut self) -> Result<WorkspaceView, crate::message::LocalizedText> {
        self.ensure_save_allowed()?;
        // Validation includes references across every imported file, including files this
        // edit leaves untouched. A stale untouched file would invalidate that result.
        self.save_sources()?;
        Ok(self.view())
    }

    pub(super) fn ensure_save_allowed(&mut self) -> Result<(), crate::message::LocalizedText> {
        self.verify_project_base()?;
        self.validate()?;
        self.ensure_no_recovery_backups()?;
        // Target-generation failures do not close safe configuration persistence.
        for scope in &self.snapshot.validation {
            if matches!(
                scope.scope,
                crate::project_model::ValidationScope::SourceSafety
                    | crate::project_model::ValidationScope::Schema
            ) && let Some(issue) = scope
                .diagnostics
                .iter()
                .find(|issue| matches!(issue.severity, Severity::Error))
            {
                return Err(crate::message::LocalizedText::messages([
                    crate::product_message!(
                        "backend.arxml.persistence.blocking_diagnostic",
                        "code" => issue.code
                    ),
                    issue.message.clone(),
                ]));
            }
        }
        Ok(())
    }

    pub(super) fn save_preview_files(&self) -> Vec<SavePreviewFile> {
        let mut files: Vec<_> = self
            .files
            .iter()
            .map(|file| {
                let changed = file.is_dirty();
                SavePreviewFile {
                    path: file.path.display().to_string(),
                    changed,
                    before: (changed && !file.created_in_memory).then(|| file.saved.clone()),
                    after: changed.then(|| file.text.clone()),
                }
            })
            .collect();
        if let Some(project) = &self.project {
            let changed = project.saved != project.current;
            files.push(SavePreviewFile {
                path: project.path.display().to_string(),
                changed,
                before: changed.then(|| project.saved.clone()),
                after: changed.then(|| project.current.clone()),
            });
        }
        files
    }

    fn ensure_no_recovery_backups(&self) -> Result<(), crate::message::LocalizedText> {
        for path in self
            .files
            .iter()
            .map(|file| &file.path)
            .chain(self.project.iter().map(|project| &project.path))
        {
            let prefix_path = path.with_extension("arxml.autosar-config-");
            let prefix = prefix_path
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or_else(|| {
                    crate::product_message!("backend.arxml.persistence.recovery_path_not_utf_eight")
                })?;
            for entry in fs::read_dir(path.parent().ok_or_else(|| {
                crate::product_message!("backend.arxml.persistence.source_directory_missing")
            })?)
            .map_err(|error| error.to_string())?
            {
                let entry = entry.map_err(|error| error.to_string())?;
                if entry.file_name().to_str().is_some_and(|name| {
                    name.starts_with(prefix)
                        && (name.ends_with(".bak") || name.ends_with(".rollback"))
                }) {
                    return Err(crate::product_message!(
                        "backend.arxml.persistence.unrecovered_backup_blocks_save",
                        "path" => entry.path().display()
                    ));
                }
            }
        }
        Ok(())
    }

    pub(super) fn save_sources(&mut self) -> Result<(), crate::message::LocalizedText> {
        self.save_sources_with_cleanup(
            |stage| fs::remove_file(stage),
            |backup| fs::remove_file(backup),
        )
    }

    fn save_sources_with_cleanup(
        &mut self,
        remove_stage: impl Fn(&Path) -> std::io::Result<()>,
        remove_backup: impl Fn(&Path) -> std::io::Result<()>,
    ) -> Result<(), crate::message::LocalizedText> {
        self.save_sources_with_publish(remove_stage, remove_backup, |from, to| {
            fs::hard_link(from, to)
        })
    }

    fn save_sources_with_publish(
        &mut self,
        remove_stage: impl Fn(&Path) -> std::io::Result<()>,
        remove_backup: impl Fn(&Path) -> std::io::Result<()>,
        publish: impl Fn(&Path, &Path) -> std::io::Result<()>,
    ) -> Result<(), crate::message::LocalizedText> {
        self.ensure_sources_current()?;
        self.ensure_no_recovery_backups()?;
        for (index, file) in self.files.iter().enumerate() {
            if file.is_dirty() {
                self.ensure_source_writable(index)?;
            }
        }
        let mut dirty = self
            .files
            .iter()
            .filter(|file| file.is_dirty())
            .cloned()
            .collect::<Vec<_>>();
        if let Some(project) = &self.project
            && project.current != project.saved
        {
            dirty.push(SourceFile {
                path: project.path.clone(),
                text: project.current.clone(),
                saved: project.saved.clone(),
                created_in_memory: false,
            });
        }
        let mut staged = Vec::new();
        for (index, file) in dirty.iter().enumerate() {
            let suffix = format!("arxml.autosar-config-{}-{index}", std::process::id());
            let stage = file.path.with_extension(format!("{suffix}.tmp"));
            let backup = file.path.with_extension(format!("{suffix}.bak"));
            let prepared = (|| -> Result<(), crate::message::LocalizedText> {
                if backup.exists() {
                    return Err(crate::product_message!(
                        "backend.arxml.persistence.recovery_backup_already_exists",
                        "path" => backup.display()
                    ));
                }
                if file.created_in_memory {
                    if file.path.exists() {
                        return Err(crate::product_message!(
                            "backend.arxml.persistence.external_modification_overwrite_refused",
                            "path" => file.path.display()
                        ));
                    }
                    if let Some(parent) = file.path.parent()
                        && !parent.as_os_str().is_empty()
                    {
                        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                    }
                } else if fs::read_to_string(&file.path).map_err(|e| e.to_string())? != file.saved {
                    return Err(crate::product_message!(
                        "backend.arxml.persistence.external_modification_overwrite_refused",
                        "path" => file.path.display()
                    ));
                }
                let mut handle = fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&stage)
                    .map_err(|e| {
                        crate::message::LocalizedText::messages([
                            crate::product_message!(
                                "backend.arxml.persistence.staged_file_creation_failed",
                                "path" => stage.display()
                            ),
                            e.to_string().into(),
                        ])
                    })?;
                let written = std::io::Write::write_all(&mut handle, file.text.as_bytes())
                    .and_then(|_| handle.sync_all());
                drop(handle);
                if written.is_err() {
                    let _ = fs::remove_file(&stage);
                }
                written.map_err(|e| {
                    crate::message::LocalizedText::messages([
                        crate::product_message!(
                            "backend.arxml.persistence.staged_file_write_failed",
                            "path" => stage.display()
                        ),
                        e.to_string().into(),
                    ])
                })
            })();
            if let Err(error) = prepared {
                for (_, stage, _) in &staged {
                    let _ = fs::remove_file(stage);
                }
                return Err(error);
            }
            staged.push((file, stage, backup));
        }
        for index in 0..staged.len() {
            let (file, stage, backup) = &staged[index];
            let install_result = if file.created_in_memory {
                publish(stage, &file.path).map_err(|e| {
                    format!("{} -> {}: {e}", stage.display(), file.path.display()).into()
                })
            } else {
                install_staged_with_publish(file, stage, backup, &publish)
            };
            if let Err(error) = install_result {
                let mut rollback_errors = Vec::new();
                for (file, _, backup) in staged[..index].iter().rev() {
                    if file.created_in_memory {
                        if fs::read_to_string(&file.path).ok().as_deref()
                            == Some(file.text.as_str())
                            && let Err(err) = fs::remove_file(&file.path)
                        {
                            rollback_errors.push(format!("{}: {err}", file.path.display()).into());
                        }
                    } else if let Err(rollback) =
                        restore_backup(&file.path, backup, Some(&file.text))
                    {
                        rollback_errors.push(rollback);
                    }
                }
                for (_, stage, _) in &staged {
                    let _ = fs::remove_file(stage);
                }
                return Err(crate::message::LocalizedText::messages([
                    crate::product_message!("backend.arxml.persistence.arxml_save_failed"),
                    error,
                    crate::product_message!("backend.arxml.persistence.rollback_problems"),
                    crate::message::LocalizedText::messages(rollback_errors),
                ]));
            }
        }
        // Publication is complete. Keep the in-memory baseline aligned with disk
        // even when a backup must remain for manual recovery.
        for file in &mut self.files {
            file.saved = file.text.clone();
            file.created_in_memory = false;
            self.saved_baselines
                .insert(file.path.clone(), file.saved.clone());
        }
        if let Some(project) = &mut self.project {
            project.saved = project.current.clone();
        }
        self.revision = self.revision.saturating_add(1);
        let mut cleanup_error = None;
        for (file, stage, backup) in &staged {
            if let Err(error) = remove_stage(stage) {
                cleanup_error = Some(crate::message::LocalizedText::messages([
                    crate::product_message!(
                        "backend.arxml.persistence.linked_stage_cleanup_failed_after_save",
                        "stage" => stage.display(),
                        "backup" => backup.display()
                    ),
                    error.to_string().into(),
                ]));
                break;
            }
            if file.created_in_memory {
                continue;
            }
            if fs::read_to_string(backup).ok().as_deref() != Some(&file.saved) {
                cleanup_error = Some(crate::product_message!(
                    "backend.arxml.persistence.backup_contents_changed",
                    "path" => backup.display()
                ));
                break;
            }
            if let Err(error) = remove_backup(backup) {
                cleanup_error = Some(crate::message::LocalizedText::messages([
                    crate::product_message!(
                        "backend.arxml.persistence.backup_cleanup_failed_after_save",
                        "path" => backup.display()
                    ),
                    error.to_string().into(),
                ]));
                break;
            }
        }
        if let Some(error) = cleanup_error {
            return Err(error);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::{
        SourceFile, install_staged, install_staged_with_publish, restore_backup,
        restore_backup_with_publish,
    };
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct Scratch(PathBuf);
    impl Scratch {
        fn new() -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path =
                std::env::temp_dir().join(format!("autosar-save-{}-{nonce}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn overlapping_patch_ranges_refuse_before_any_text_is_replaced() {
        for ranges in [[1..4, 3..5], [1..4, 1..4], [0..2, 4..7]] {
            let mut text = "abcdef".to_owned();
            let mut patches: Vec<_> = ranges
                .clone()
                .into_iter()
                .map(|range| super::Patch {
                    range,
                    value: "replacement".into(),
                })
                .collect();
            let error = super::apply_patches(&mut text, &mut patches).unwrap_err();
            assert_eq!(
                error,
                crate::product_message!("backend.arxml.persistence.overlapping_patch_ranges")
            );
            assert_eq!(text, "abcdef");
            let mut expected = ranges.to_vec();
            expected.sort_by_key(|range| std::cmp::Reverse(range.start));
            assert_eq!(
                patches
                    .iter()
                    .map(|patch| patch.range.clone())
                    .collect::<Vec<_>>(),
                expected
            );
        }
        let mut text = "aé日z".to_owned();
        let mut patches = vec![
            super::Patch {
                range: 1..3,
                value: "E".into(),
            },
            super::Patch {
                range: 3..6,
                value: "day".into(),
            },
        ];
        super::apply_patches(&mut text, &mut patches).unwrap();
        assert_eq!(text, "aEdayz");
    }

    #[test]
    fn published_save_keeps_memory_current_when_backup_cleanup_fails() {
        let root = Scratch::new();
        let directory = root.0.join("Project");
        let preview =
            crate::Workspace::preview_project_creation(&directory, "Project", "standard-ecu")
                .unwrap();
        let mut workspace = crate::Workspace::create_project_previewed(&preview).unwrap();
        let source = workspace.files[0].path.clone();
        let before = workspace.files[0].saved.clone();
        workspace.files[0].text.push_str("\n<!-- saved edit -->\n");
        let project = workspace.project.as_mut().unwrap();
        project.current.push('\n');
        let error = workspace
            .save_sources_with_cleanup(
                |stage| fs::remove_file(stage),
                |_| {
                    Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        "backup is locked",
                    ))
                },
            )
            .unwrap_err();
        assert_eq!(
            error,
            crate::message::LocalizedText::messages([
                crate::product_message!(
                    "backend.arxml.persistence.backup_cleanup_failed_after_save",
                    "path" => source
                        .with_extension(format!("arxml.autosar-config-{}-0.bak", std::process::id()))
                        .display()
                ),
                std::io::Error::new(std::io::ErrorKind::PermissionDenied, "backup is locked",)
                    .to_string()
                    .into(),
            ])
        );
        assert_ne!(fs::read_to_string(&source).unwrap(), before);
        for file in &workspace.files {
            assert_eq!(file.saved, file.text);
            assert_eq!(fs::read_to_string(&file.path).unwrap(), file.saved);
        }
        let project = workspace.project.as_ref().unwrap();
        assert_eq!(project.saved, project.current);
        assert_eq!(fs::read_to_string(&project.path).unwrap(), project.saved);
        workspace.ensure_sources_current().unwrap();
        assert!(!workspace.view().dirty);
        assert!(workspace.ensure_no_recovery_backups().is_err());
        let backup =
            source.with_extension(format!("arxml.autosar-config-{}-0.bak", std::process::id()));
        assert_eq!(fs::read_to_string(backup).unwrap(), before);
    }

    #[test]
    fn published_save_stage_cleanup_failure_retains_clean_baseline_and_backup() {
        let root = Scratch::new();
        let mut workspace = crate::Workspace::create(&root.0.join("Project"), "Project").unwrap();
        let source = workspace.files[0].path.clone();
        let before = workspace.files[0].saved.clone();
        workspace.files[0].text.push_str("\n<!-- saved edit -->\n");
        let error = workspace
            .save_sources_with_cleanup(
                |_| {
                    Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        "stage is locked",
                    ))
                },
                |backup| fs::remove_file(backup),
            )
            .unwrap_err();
        let stage =
            source.with_extension(format!("arxml.autosar-config-{}-0.tmp", std::process::id()));
        let backup =
            source.with_extension(format!("arxml.autosar-config-{}-0.bak", std::process::id()));
        assert!(error.to_string().contains(&stage.display().to_string()));
        assert!(error.to_string().contains(&backup.display().to_string()));
        assert_eq!(
            fs::read_to_string(&source).unwrap(),
            workspace.files[0].saved
        );
        assert_eq!(
            fs::read_to_string(&stage).unwrap(),
            workspace.files[0].saved
        );
        assert_eq!(fs::read_to_string(&backup).unwrap(), before);
        assert!(!workspace.view().dirty);
        assert!(workspace.ensure_no_recovery_backups().is_err());
        fs::write(&stage, "external edit through linked stage").unwrap();
        assert_eq!(
            fs::read_to_string(&source).unwrap(),
            "external edit through linked stage"
        );
        assert!(workspace.save_sources().is_err());
        assert_eq!(
            fs::read_to_string(&source).unwrap(),
            "external edit through linked stage"
        );
        assert_eq!(fs::read_to_string(&backup).unwrap(), before);
    }

    #[test]
    fn unsupported_backup_reservation_leaves_original_untouched() {
        let root = Scratch::new();
        let original = root.0.join("Ecu.arxml");
        let stage = root.0.join("Ecu.tmp");
        let backup = root.0.join("Ecu.bak");
        let file = SourceFile {
            path: original.clone(),
            saved: "original".into(),
            text: "ours".into(),
            created_in_memory: false,
        };
        fs::write(&original, &file.saved).unwrap();
        fs::write(&stage, &file.text).unwrap();
        let error = install_staged_with_publish(&file, &stage, &backup, |from, to| {
            assert_eq!(from, stage);
            assert_eq!(to, backup);
            Err(std::io::Error::new(
                std::io::ErrorKind::Unsupported,
                "hard links unsupported",
            ))
        })
        .unwrap_err();
        assert!(error.to_string().contains("hard links unsupported"));
        assert_eq!(fs::read_to_string(&original).unwrap(), "original");
        assert_eq!(fs::read_to_string(&stage).unwrap(), "ours");
        assert!(!backup.exists());
        fs::write(&backup, "external raced backup").unwrap();
        assert!(install_staged(&file, &stage, &backup).is_err());
        assert_eq!(fs::read_to_string(&original).unwrap(), "original");
        assert_eq!(
            fs::read_to_string(&backup).unwrap(),
            "external raced backup"
        );
    }

    #[test]
    fn later_manifest_publication_conflict_rolls_back_source_transaction() {
        let root = Scratch::new();
        let preview = crate::Workspace::preview_project_creation(
            &root.0.join("Project"),
            "Project",
            "standard-ecu",
        )
        .unwrap();
        let mut workspace = crate::Workspace::create_project_previewed(&preview).unwrap();
        let source = workspace.files[0].path.clone();
        let source_before = workspace.files[0].saved.clone();
        workspace.files[0]
            .text
            .push_str("\n<!-- pending edit -->\n");
        let source_pending = workspace.files[0].text.clone();
        let project = workspace.project.as_mut().unwrap();
        let manifest = project.path.clone();
        let manifest_before = project.saved.clone();
        project.current.push('\n');
        let manifest_pending = project.current.clone();
        let error = workspace
            .save_sources_with_publish(
                |stage| fs::remove_file(stage),
                |backup| fs::remove_file(backup),
                |from, to| {
                    if to == manifest {
                        fs::write(to, "external manifest during publication").unwrap();
                    }
                    fs::hard_link(from, to)
                },
            )
            .unwrap_err();
        let backup =
            manifest.with_extension(format!("arxml.autosar-config-{}-1.bak", std::process::id()));
        assert!(error.to_string().contains(&backup.display().to_string()));
        assert_eq!(fs::read_to_string(&source).unwrap(), source_before);
        assert_eq!(
            fs::read_to_string(&manifest).unwrap(),
            "external manifest during publication"
        );
        assert_eq!(fs::read_to_string(&backup).unwrap(), manifest_before);
        assert!(
            !source
                .with_extension(format!("arxml.autosar-config-{}-0.bak", std::process::id()))
                .exists()
        );
        assert_eq!(workspace.files[0].saved, source_before);
        assert_eq!(workspace.files[0].text, source_pending);
        let project = workspace.project.as_ref().unwrap();
        assert_eq!(project.saved, manifest_before);
        assert_eq!(project.current, manifest_pending);
        assert!(workspace.view().dirty);
        assert!(workspace.ensure_no_recovery_backups().is_err());
        assert!(workspace.save_sources().is_err());
        assert_eq!(
            fs::read_to_string(&manifest).unwrap(),
            "external manifest during publication"
        );
        assert_eq!(fs::read_to_string(&backup).unwrap(), manifest_before);
    }

    #[test]
    fn rollback_only_recovery_directory_blocks_before_mutation() {
        let root = Scratch::new();
        let mut workspace = crate::Workspace::create(&root.0.join("Project"), "Project").unwrap();
        let source = workspace.files[0].path.clone();
        let before = workspace.files[0].saved.clone();
        workspace.files[0]
            .text
            .push_str("\n<!-- pending edit -->\n");
        let recovery = source.with_extension("arxml.autosar-config-old-0.rollback");
        fs::create_dir(&recovery).unwrap();
        fs::write(recovery.join("original"), "retained recovery bytes").unwrap();
        let error = workspace.save_sources().unwrap_err();
        assert!(error.to_string().contains(&recovery.display().to_string()));
        assert_eq!(fs::read_to_string(&source).unwrap(), before);
        assert_eq!(workspace.files[0].saved, before);
        assert!(workspace.view().dirty);
        assert_eq!(
            fs::read_to_string(recovery.join("original")).unwrap(),
            "retained recovery bytes"
        );
    }

    #[test]
    fn installation_preserves_external_directory_at_original_path() {
        let root = Scratch::new();
        let original = root.0.join("Ecu.arxml");
        let stage = root.0.join("Ecu.tmp");
        let backup = root.0.join("Ecu.bak");
        fs::create_dir(&original).unwrap();
        fs::write(original.join("external"), "directory contents").unwrap();
        fs::write(&stage, "ours").unwrap();
        let file = SourceFile {
            path: original.clone(),
            saved: "original".into(),
            text: "ours".into(),
            created_in_memory: false,
        };
        assert!(install_staged(&file, &stage, &backup).is_err());
        assert!(original.is_dir());
        assert_eq!(
            fs::read_to_string(original.join("external")).unwrap(),
            "directory contents"
        );
        assert_eq!(fs::read_to_string(&stage).unwrap(), "ours");
        assert!(!backup.exists());
    }

    #[cfg(windows)]
    #[test]
    fn windows_capture_pins_file_when_long_unicode_original_path_becomes_directory() {
        let root = Scratch::new();
        let directory = root
            .0
            .join("long-segment".repeat(8))
            .join("nested-segment".repeat(8))
            .join("恢复资料");
        fs::create_dir_all(&directory).unwrap();
        let original = directory.join("原始源.arxml");
        let moved = directory.join("外部移动.arxml");
        let captured = directory.join("捕获源.arxml");
        assert!(original.as_os_str().len() > 260);
        fs::write(&original, "pinned source").unwrap();
        fs::write(&captured, "owned reservation").unwrap();
        super::capture_file_with_open(&original, &captured, || {
            fs::rename(&original, &moved)?;
            fs::create_dir(&original)?;
            fs::write(original.join("external"), "directory contents")
        })
        .unwrap();
        assert!(original.is_dir());
        assert_eq!(
            fs::read_to_string(original.join("external")).unwrap(),
            "directory contents"
        );
        assert_eq!(fs::read_to_string(&captured).unwrap(), "pinned source");
        assert!(!moved.exists());
        // The capture handle has closed, so ordinary cleanup can remove the file.
        fs::remove_file(&captured).unwrap();
    }

    #[test]
    fn rollback_preserves_external_directory_at_original_path() {
        let root = Scratch::new();
        let original = root.0.join("Ecu.arxml");
        let backup = root.0.join("Ecu.bak");
        fs::create_dir(&original).unwrap();
        fs::write(original.join("external"), "directory contents").unwrap();
        fs::write(&backup, "original").unwrap();
        assert!(restore_backup(&original, &backup, Some("ours")).is_err());
        assert!(original.is_dir());
        assert_eq!(
            fs::read_to_string(original.join("external")).unwrap(),
            "directory contents"
        );
        assert_eq!(fs::read_to_string(&backup).unwrap(), "original");
        assert!(!backup.with_extension("rollback").exists());
    }

    #[test]
    fn staged_save_preserves_external_edit_between_preparation_and_installation() {
        let root = Scratch::new();
        let original = root.0.join("Ecu.arxml");
        let stage = root.0.join("Ecu.tmp");
        let backup = root.0.join("Ecu.bak");
        let file = SourceFile {
            path: original.clone(),
            saved: "original".into(),
            text: "ours".into(),
            created_in_memory: false,
        };
        fs::write(&original, &file.saved).unwrap();
        fs::write(&stage, &file.text).unwrap();
        fs::write(&original, "external").unwrap();
        let conflict = install_staged(&file, &stage, &backup).unwrap_err();
        assert_eq!(
            conflict,
            crate::product_message!(
                "backend.arxml.persistence.external_modification_overwrite_refused",
                "path" => original.display()
            )
        );
        assert_eq!(fs::read_to_string(&original).unwrap(), "external");
        assert!(!backup.exists());
        assert!(stage.exists());

        fs::write(&original, &file.saved).unwrap();
        install_staged(&file, &stage, &backup).unwrap();
        assert_eq!(fs::read_to_string(&original).unwrap(), "ours");
        assert_eq!(fs::read_to_string(&backup).unwrap(), "original");
        restore_backup(&original, &backup, Some(&file.text)).unwrap();
        assert_eq!(fs::read_to_string(&original).unwrap(), "original");
    }

    #[test]
    fn staged_save_refuses_external_file_created_at_final_publication() {
        let root = Scratch::new();
        let original = root.0.join("Ecu.arxml");
        let stage = root.0.join("Ecu.tmp");
        let backup = root.0.join("Ecu.bak");
        let file = SourceFile {
            path: original.clone(),
            saved: "original".into(),
            text: "ours".into(),
            created_in_memory: false,
        };
        fs::write(&original, &file.saved).unwrap();
        fs::write(&stage, &file.text).unwrap();
        let error = install_staged_with_publish(&file, &stage, &backup, |from, to| {
            if to == original {
                assert_eq!(fs::read_to_string(&backup).unwrap(), "original");
                fs::write(to, "external").unwrap();
            }
            fs::hard_link(from, to)
        })
        .unwrap_err();
        assert!(error.to_string().contains(&backup.display().to_string()));
        assert_eq!(fs::read_to_string(&original).unwrap(), "external");
        assert_eq!(fs::read_to_string(&backup).unwrap(), "original");
        assert_eq!(fs::read_to_string(&stage).unwrap(), "ours");
    }

    #[test]
    fn rollback_publication_conflict_preserves_external_and_recovery_files() {
        for installed in [None, Some("ours"), Some("external replaced ours")] {
            let root = Scratch::new();
            let original = root.0.join("Ecu.arxml");
            let backup = root.0.join("Ecu.bak");
            fs::write(&backup, "original").unwrap();
            if let Some(text) = installed {
                fs::write(&original, text).unwrap();
            }
            let error = restore_backup_with_publish(
                &original,
                &backup,
                installed.map(|_| "ours"),
                |from, to| {
                    fs::write(to, "external during restore").unwrap();
                    fs::hard_link(from, to)
                },
            )
            .unwrap_err();
            assert_eq!(
                fs::read_to_string(&original).unwrap(),
                "external during restore"
            );
            assert_eq!(fs::read_to_string(&backup).unwrap(), "original");
            if let Some(text) = installed {
                let captured = backup.with_extension("rollback").join("original");
                assert_eq!(fs::read_to_string(&captured).unwrap(), text);
                assert!(error.to_string().contains(&captured.display().to_string()));
            }
        }
    }

    #[test]
    fn rollback_never_removes_a_new_external_original() {
        let root = Scratch::new();
        let original = root.0.join("Ecu.arxml");
        let backup = root.0.join("Ecu.bak");
        fs::write(&original, "external").unwrap();
        fs::write(&backup, "original").unwrap();
        assert!(restore_backup(&original, &backup, Some("ours")).is_err());
        assert_eq!(fs::read_to_string(&original).unwrap(), "external");
        assert_eq!(fs::read_to_string(&backup).unwrap(), "original");
    }
}
