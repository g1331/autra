use crate::target::BuildTarget;
pub use autosar_config_assets::AssetEntry;
use autosar_config_assets::{EMBEDDED_ASSETS, UNITY_ASSETS};
use std::collections::BTreeMap;

/// Pinned upstream MIT ThrowTheSwitch Unity source and license files.
pub fn unity_assets() -> &'static [AssetEntry] {
    UNITY_ASSETS
}

/// Repository-relative implementation asset for a BSW or MCAL module.
pub(crate) fn runtime_module_source(module: &str) -> Option<&'static AssetEntry> {
    let directory = if module == "FiM" { "fim" } else { module };
    let suffix = format!("/{directory}/src/{module}.c");
    EMBEDDED_ASSETS.iter().find(|asset| {
        let path = asset.relative_path;
        (path.starts_with("runtime/bsw/") || path.starts_with("runtime/mcal/"))
            && path.ends_with(&suffix)
    })
}

#[derive(Clone, Copy)]
pub struct AssetInventory {
    entries: &'static [AssetEntry],
}

impl AssetInventory {
    pub(crate) fn kernel_digests(
        self,
        target: BuildTarget,
    ) -> Result<BTreeMap<String, String>, crate::LocalizedText> {
        let id = target.spec().id;
        let digests: BTreeMap<String, String> = self
            .entries
            .iter()
            .filter(|entry| entry.targets.contains(&id))
            .filter_map(|entry| {
                crate::target_spec::kernel_path(entry.relative_path)
                    .map(|name| (name.to_owned(), entry.sha256.to_owned()))
            })
            .collect();
        if digests.is_empty() {
            return Err(crate::LocalizedText::from(format!(
                "Missing built kernel identity: {id}"
            )));
        }
        Ok(digests)
    }

    pub const fn embedded() -> Self {
        Self {
            entries: EMBEDDED_ASSETS,
        }
    }

    pub fn entries(self) -> &'static [AssetEntry] {
        self.entries
    }

    pub fn get(self, path: &str) -> Option<&'static AssetEntry> {
        self.entries
            .iter()
            .find(|entry| entry.relative_path == path)
    }

    pub fn selected(self, target: BuildTarget) -> impl Iterator<Item = &'static AssetEntry> {
        self.entries
            .iter()
            .filter(move |entry| entry.targets.contains(&target.spec().id))
    }
}
