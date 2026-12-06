//! Embedded runtime and vendored FreeRTOS assets, isolated from `core/src/` rebuilds.

/// Immutable, source-backed bytes embedded from `runtime/` and `third_party/freertos/`.
#[derive(Clone, Copy, Debug)]
pub struct AssetEntry {
    pub relative_path: &'static str,
    pub sha256: &'static str,
    pub license: &'static str,
    pub role: &'static str,
    pub responsibility: &'static str,
    pub targets: &'static [&'static str],
    pub profiles: &'static [&'static str],
    pub bytes: &'static [u8],
}

include!(concat!(env!("OUT_DIR"), "/asset_index.rs"));
include!(concat!(env!("OUT_DIR"), "/delivery_helper.rs"));
