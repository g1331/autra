use super::{
    FORMAT, HandoffMetadata, InputKind, PROJECT_PATH, application_package_path, safe_relative,
};
use serde::{Deserialize, Serialize};

pub(crate) const CONFIG_PRODUCER: &str = "autosar-workbench-config";
pub(crate) const PRODUCT_PRODUCER: &str = "autosar-product";
pub(crate) const GENERATED_PRODUCER: &str = "autosar-generator";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FileOwner {
    Configuration,
    UserApplication,
    Product,
    Generated,
    Target,
}

impl FileOwner {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Configuration => "configuration",
            Self::UserApplication => "user-application",
            Self::Product => "product",
            Self::Generated => "generated",
            Self::Target => "target",
        }
    }
}

/// Derive file ownership strictly from its package directory layer (ADR 0034).
pub(crate) fn classify_path(
    path: &str,
    target_id: &str,
    has_asset_source: bool,
    slots: &[super::ApplicationSlotDescriptor],
) -> (FileOwner, String, Option<String>) {
    if path == PROJECT_PATH || path.starts_with("inputs/") {
        return (FileOwner::Configuration, CONFIG_PRODUCER.into(), None);
    }
    if path.starts_with("app/") {
        for slot in slots {
            if let Some(logical) = slot.source_paths.first()
                && application_package_path(logical).as_deref() == Some(path)
            {
                return (
                    FileOwner::UserApplication,
                    slot.producer_slot.clone(),
                    Some(logical.clone()),
                );
            }
        }
        return (FileOwner::UserApplication, "user-application".into(), None);
    }
    if path == "target.json" {
        return (FileOwner::Target, target_id.into(), None);
    }
    if has_asset_source
        || ["bsw/", "os/", "kernel/", "integration/"]
            .iter()
            .any(|prefix| path.starts_with(prefix))
        || matches!(path, "LICENSE" | "NOTICE")
    {
        return (FileOwner::Product, PRODUCT_PRODUCER.into(), None);
    }
    (FileOwner::Generated, GENERATED_PRODUCER.into(), None)
}

pub(crate) fn metadata_from_target(
    target_bytes: &[u8],
) -> Result<Option<HandoffMetadata>, crate::LocalizedText> {
    let target: serde_json::Value = serde_json::from_slice(target_bytes)
        .map_err(|error| crate::LocalizedText::from(error.to_string()))?;
    if target.get("format").and_then(serde_json::Value::as_str)
        != Some(crate::prepared::TARGET_FORMAT)
        || target.get("profile").and_then(serde_json::Value::as_str) != Some("ecu")
    {
        return Err(crate::product_message!(
            "backend.delivery.native_identity_unsupported"
        ));
    }
    match target.get("nativeDelivery") {
        Some(value) => serde_json::from_value(value.clone())
            .map(Some)
            .map_err(|error| crate::LocalizedText::from(error.to_string())),
        None => Ok(None),
    }
}

pub(crate) fn validate_metadata(metadata: &HandoffMetadata) -> Result<(), crate::LocalizedText> {
    if metadata.format != FORMAT
        || metadata.producer_version != env!("CARGO_PKG_VERSION")
        || metadata.project_path != PROJECT_PATH
        || metadata.profile_id != crate::integration::PROFILE
        || metadata.input_snapshots.is_empty()
    {
        return Err(crate::product_message!(
            "backend.delivery.native_identity_unsupported"
        ));
    }
    if metadata.resource_identities.rule_set_identity != crate::rules::rule_set_identity()? {
        return Err(crate::product_message!(
            "backend.delivery.rule_identity_changed"
        ));
    }
    let mut logical = std::collections::BTreeSet::new();
    let mut package = std::collections::BTreeSet::new();
    for input in &metadata.input_snapshots {
        safe_relative(&input.logical_path)?;
        safe_relative(&input.package_path)?;
        if input.sha256.len() != 64
            || !input.sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
            || !logical.insert(input.logical_path.to_ascii_lowercase())
            || !package.insert(input.package_path.to_ascii_lowercase())
        {
            return Err(crate::product_message!(
                "backend.delivery.snapshot_identity_invalid"
            ));
        }
        match input.kind {
            InputKind::Arxml => {
                if input.package_path != format!("inputs/{}", input.logical_path)
                    || input.producer_slot.is_some()
                    || input.role.is_empty()
                {
                    return Err(crate::product_message!(
                        "backend.delivery.snapshot_identity_invalid"
                    ));
                }
            }
            InputKind::InactiveApplication => {
                if input.package_path != format!("inputs/inactive/{}", input.logical_path)
                    || application_package_path(&input.logical_path).is_none()
                    || input.producer_slot.is_none()
                    || input.role != "inactive-application"
                {
                    return Err(crate::product_message!(
                        "backend.delivery.application_boundary_unsupported"
                    ));
                }
            }
            InputKind::Application => {
                let mapping = application_package_path(&input.logical_path).as_deref()
                    == Some(input.package_path.as_str())
                    && input.producer_slot.is_some();
                if !mapping || input.role != "user-application" {
                    return Err(crate::product_message!(
                        "backend.delivery.application_boundary_unsupported"
                    ));
                }
            }
        }
    }
    let required = &metadata.resource_identities.required_extension_definitions;
    if required
        .windows(2)
        .any(|pair| pair[0].catalog_id >= pair[1].catalog_id)
        || required.iter().any(|identity| {
            identity.release != "R24-11"
                || identity.version.is_empty()
                || identity.sha256.len() != 64
                || !identity.sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
        })
    {
        return Err(crate::product_message!(
            "backend.delivery.extension_closure_invalid"
        ));
    }
    Ok(())
}
