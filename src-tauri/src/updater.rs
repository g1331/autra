use crate::background;
use crate::workbench::{AppState, Reply, UpdateChannel};
use serde::Serialize;
use std::sync::Arc;
use tauri::{AppHandle, State};
use tauri_plugin_updater::UpdaterExt;

pub(crate) const STABLE_ENDPOINT: &str =
    "https://github.com/g1331/autra/releases/latest/download/latest.json";
pub(crate) const NIGHTLY_ENDPOINT: &str =
    "https://github.com/g1331/autra/releases/download/nightly/latest.json";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct UpdateCheckResult {
    pub configured: bool,
    pub channel: UpdateChannel,
    pub current_version: String,
    pub available: bool,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
}

pub(crate) fn endpoint_for(channel: UpdateChannel) -> &'static str {
    match channel {
        UpdateChannel::Stable => STABLE_ENDPOINT,
        UpdateChannel::Nightly => NIGHTLY_ENDPOINT,
    }
}

pub(crate) fn is_configured(config: &tauri::Config) -> bool {
    config
        .plugins
        .0
        .get("updater")
        .and_then(|value| value.get("pubkey"))
        .and_then(|value| value.as_str())
        .is_some_and(|key| !key.trim().is_empty())
}

fn should_offer_update<V: PartialOrd>(
    current_version: &str,
    target_channel: UpdateChannel,
    current: &V,
    remote: &V,
) -> bool {
    let build_channel = UpdateChannel::from_version(current_version);
    if target_channel == build_channel {
        remote > current
    } else {
        remote != current
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
fn windows_nsis_install_dir_arg(exe_path: &str) -> Option<String> {
    if exe_path.contains(['\0', '\r', '\n', '"']) {
        return None;
    }
    let trimmed = exe_path.trim();
    if trimmed.is_empty() {
        return None;
    }

    let normalized = if let Some(rest) = trimmed.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", rest.replace('/', r"\"))
    } else if let Some(rest) = trimmed.strip_prefix(r"\\?\") {
        rest.replace('/', r"\")
    } else {
        trimmed.replace('/', r"\")
    };

    let (raw_parent, file_name) = normalized.rsplit_once('\\')?;
    if file_name.is_empty() {
        return None;
    }

    let bytes = normalized.as_bytes();
    let is_drive_abs =
        bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'\\';

    let dir = if is_drive_abs {
        let parent = raw_parent.trim_end_matches('\\');
        if parent.len() == 2 {
            format!(r"{parent}\")
        } else {
            parent.to_owned()
        }
    } else if let Some(unc_rest) = raw_parent.trim_end_matches('\\').strip_prefix(r"\\") {
        let mut segments = unc_rest.split('\\');
        let server = segments.next()?;
        let share = segments.next()?;
        if server.is_empty() || server == "." || server == "?" || share.is_empty() {
            return None;
        }
        format!(r"\\{unc_rest}")
    } else {
        return None;
    };

    // NSIS requires `/D=<dir>` to be the final argument with no enclosing quotes, even when `<dir>`
    // contains spaces.
    Some(format!("/D={dir}"))
}

fn build_updater(
    app: &AppHandle,
    channel: UpdateChannel,
    current_version: &str,
) -> Result<tauri_plugin_updater::Updater, autosar_config_core::LocalizedText> {
    let endpoint = tauri::Url::parse(endpoint_for(channel)).map_err(|error| error.to_string())?;
    let current_str = current_version.to_owned();
    let builder = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|error| error.to_string())?
        .version_comparator(move |current, remote| {
            should_offer_update(&current_str, channel, &current, &remote.version)
        });
    #[cfg(windows)]
    let builder = if let Some(dir_arg) = std::env::current_exe()
        .ok()
        .and_then(|path| path.to_str().and_then(windows_nsis_install_dir_arg))
    {
        builder.installer_arg(dir_arg)
    } else {
        builder
    };
    builder.build().map_err(|error| error.to_string().into())
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn configure_update_channel(
    state: State<'_, Arc<AppState>>,
    fingerprint: String,
    channel: UpdateChannel,
) -> Result<Reply<()>, autosar_config_core::LocalizedText> {
    background(state, move |state| {
        state.configure_update_channel(&fingerprint, channel)
    })
    .await
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn check_for_update(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    channel: Option<UpdateChannel>,
) -> Result<UpdateCheckResult, autosar_config_core::LocalizedText> {
    let effective_channel = match channel {
        Some(value) => value,
        None => state.update_channel()?,
    };
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    if !is_configured(app.config()) {
        return Ok(UpdateCheckResult {
            configured: false,
            channel: effective_channel,
            current_version,
            available: false,
            version: None,
            notes: None,
            pub_date: None,
        });
    }
    let updater = build_updater(&app, effective_channel, &current_version)?;
    let update = updater.check().await.map_err(|error| error.to_string())?;
    Ok(match update {
        Some(release) => UpdateCheckResult {
            configured: true,
            channel: effective_channel,
            current_version,
            available: true,
            version: Some(release.version),
            notes: release.body,
            pub_date: release.date.map(|date| date.to_string()),
        },
        None => UpdateCheckResult {
            configured: true,
            channel: effective_channel,
            current_version,
            available: false,
            version: None,
            notes: None,
            pub_date: None,
        },
    })
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn install_update(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    channel: Option<UpdateChannel>,
) -> Result<(), autosar_config_core::LocalizedText> {
    let effective_channel = match channel {
        Some(value) => value,
        None => state.update_channel()?,
    };
    if !is_configured(app.config()) {
        return Err("Updater signing key is not configured for this build.".into());
    }
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let updater = build_updater(&app, effective_channel, &current_version)?;
    if let Some(update) = updater.check().await.map_err(|error| error.to_string())? {
        update
            .download_and_install(|_, _| {}, || {})
            .await
            .map_err(|error| error.to_string())?;
        app.restart();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_channel_tracks_build_version() {
        assert_eq!(UpdateChannel::from_version("0.1.0"), UpdateChannel::Stable);
        assert_eq!(
            UpdateChannel::from_version("0.1.1-nightly.20260401.1"),
            UpdateChannel::Nightly
        );
    }

    #[test]
    fn endpoint_urls_match_dual_channel_release_layout() {
        assert_eq!(endpoint_for(UpdateChannel::Stable), STABLE_ENDPOINT);
        assert_eq!(endpoint_for(UpdateChannel::Nightly), NIGHTLY_ENDPOINT);
        assert!(STABLE_ENDPOINT.starts_with("https://github.com/g1331/autra/"));
        assert!(NIGHTLY_ENDPOINT.starts_with("https://github.com/g1331/autra/"));
        assert!(tauri::Url::parse(STABLE_ENDPOINT).is_ok());
        assert!(tauri::Url::parse(NIGHTLY_ENDPOINT).is_ok());
    }

    #[test]
    fn pubkey_detection_treats_blank_or_missing_as_unconfigured() {
        let mut config = tauri::Config::default();
        assert!(!is_configured(&config));
        config.plugins.0.insert(
            "updater".into(),
            serde_json::json!({ "pubkey": "   ", "endpoints": [STABLE_ENDPOINT] }),
        );
        assert!(!is_configured(&config));
        config.plugins.0.insert(
            "updater".into(),
            serde_json::json!({ "pubkey": "dW50cnVzdGVkIGNvbW1lbnQ=", "endpoints": [STABLE_ENDPOINT] }),
        );
        assert!(is_configured(&config));
    }

    #[test]
    fn version_comparison_upgrades_same_channel_and_allows_channel_switches() {
        let stable = (0, 1, 0, 1);
        let next_stable = (0, 2, 0, 1);
        let nightly = (0, 1, 1, 0);
        let next_nightly = (0, 1, 1, 1);

        assert!(!should_offer_update(
            "0.1.0",
            UpdateChannel::Stable,
            &stable,
            &stable
        ));
        assert!(should_offer_update(
            "0.1.0",
            UpdateChannel::Stable,
            &stable,
            &next_stable
        ));
        assert!(should_offer_update(
            "0.1.0",
            UpdateChannel::Nightly,
            &stable,
            &nightly
        ));

        assert!(!should_offer_update(
            "0.1.1-nightly.20260401.1",
            UpdateChannel::Nightly,
            &nightly,
            &nightly
        ));
        assert!(should_offer_update(
            "0.1.1-nightly.20260401.1",
            UpdateChannel::Nightly,
            &nightly,
            &next_nightly
        ));
        assert!(should_offer_update(
            "0.1.1-nightly.20260401.1",
            UpdateChannel::Stable,
            &nightly,
            &stable
        ));
    }

    #[test]
    fn windows_nsis_install_dir_arg_formats_drive_and_unc_paths() {
        assert_eq!(
            windows_nsis_install_dir_arg(r"D:\Apps\Autra\Autra.exe"),
            Some(r"/D=D:\Apps\Autra".to_owned())
        );
        assert_eq!(
            windows_nsis_install_dir_arg("D:/Apps/Autra/Autra.exe"),
            Some(r"/D=D:\Apps\Autra".to_owned())
        );
        assert_eq!(
            windows_nsis_install_dir_arg(r"D:\Program Files\Autra\Autra.exe"),
            Some(r"/D=D:\Program Files\Autra".to_owned())
        );
        assert_eq!(
            windows_nsis_install_dir_arg(r"\\?\D:\Tools\Autra\Autra.exe"),
            Some(r"/D=D:\Tools\Autra".to_owned())
        );
        assert_eq!(
            windows_nsis_install_dir_arg(r"\\?\UNC\fileserver\share\Autra\Autra.exe"),
            Some(r"/D=\\fileserver\share\Autra".to_owned())
        );
        assert_eq!(
            windows_nsis_install_dir_arg(r"\\fileserver\share\Autra.exe"),
            Some(r"/D=\\fileserver\share".to_owned())
        );
        assert_eq!(
            windows_nsis_install_dir_arg(r"D:\Autra.exe"),
            Some(r"/D=D:\".to_owned())
        );
        assert_eq!(
            windows_nsis_install_dir_arg(r"\\?\D:\Autra.exe"),
            Some(r"/D=D:\".to_owned())
        );
    }

    #[test]
    fn windows_nsis_install_dir_arg_rejects_relative_and_invalid_paths() {
        assert_eq!(windows_nsis_install_dir_arg(""), None);
        assert_eq!(windows_nsis_install_dir_arg("   "), None);
        assert_eq!(windows_nsis_install_dir_arg("Autra.exe"), None);
        assert_eq!(windows_nsis_install_dir_arg(r"relative\Autra.exe"), None);
        assert_eq!(windows_nsis_install_dir_arg("/usr/bin/autra"), None);
        assert_eq!(windows_nsis_install_dir_arg(r"D:Autra.exe"), None);
        assert_eq!(windows_nsis_install_dir_arg(r"D:\Apps\Autra\"), None);
        assert_eq!(
            windows_nsis_install_dir_arg(r"\\fileserver\Autra.exe"),
            None
        );
        assert_eq!(
            windows_nsis_install_dir_arg(r#"D:\Bad"Dir\Autra.exe"#),
            None
        );
        assert_eq!(
            windows_nsis_install_dir_arg("D:\\Apps\\Autra\\Autra.exe\n"),
            None
        );
        assert_eq!(
            windows_nsis_install_dir_arg("D:\\Bad\rDir\\Autra.exe"),
            None
        );
        assert_eq!(
            windows_nsis_install_dir_arg("D:\\Bad\0Dir\\Autra.exe"),
            None
        );
    }
}
