use crate::background;
use crate::workbench::{AppState, Reply, UpdateChannel};
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

pub(crate) const STABLE_ENDPOINT: &str =
    "https://github.com/g1331/autra/releases/latest/download/latest.json";
pub(crate) const NIGHTLY_ENDPOINT: &str =
    "https://github.com/g1331/autra/releases/download/nightly/latest.json";
pub(crate) const RELEASES_PAGE_URL: &str = "https://github.com/g1331/autra/releases";
pub(crate) const UPDATE_PROGRESS_EVENT: &str = "autra://update-progress";

const PROGRESS_THROTTLE_INTERVAL: Duration = Duration::from_millis(100);
const RATE_SAMPLE_MIN_ELAPSED: Duration = Duration::from_millis(50);
const RATE_SMOOTHING_ALPHA: f64 = 0.3;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) enum UpdateInstallOutcome {
    NoUpdate,
    // Handed off to installer / app restart; `app.restart()` diverges at runtime,
    // while keeping this variant explicitly models the non-NoUpdate contract in IPC types.
    #[allow(dead_code)]
    Restarting,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) enum UpdateProgressPhase {
    Checking,
    Downloading,
    VerifyingAndInstalling,
    Restarting,
    Failed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(specta::Type))]
pub(crate) struct UpdateProgressEvent {
    pub phase: UpdateProgressPhase,
    pub version: Option<String>,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub bytes_per_second: Option<u64>,
    pub error: Option<String>,
}

/// Computes an integer download percentage clamped to `0..=100`, returning `None` when
/// total size is absent or zero so callers never produce `NaN`.
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn progress_percent(downloaded_bytes: u64, total_bytes: Option<u64>) -> Option<u8> {
    let total = total_bytes.filter(|&value| value > 0)?;
    let clamped = downloaded_bytes.min(total) as u128;
    let total_u128 = total as u128;
    let rounded = (clamped * 100 + total_u128 / 2) / total_u128;
    Some(rounded.min(100) as u8)
}

#[derive(Debug)]
pub(crate) struct UpdateProgressTracker {
    version: Option<String>,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    last_emit_at: Option<Instant>,
    last_rate_at: Option<Instant>,
    bytes_at_last_rate: u64,
    smoothed_bps: Option<f64>,
    throttle_interval: Duration,
}

impl UpdateProgressTracker {
    pub(crate) fn new(throttle_interval: Duration) -> Self {
        Self {
            version: None,
            downloaded_bytes: 0,
            total_bytes: None,
            last_emit_at: None,
            last_rate_at: None,
            bytes_at_last_rate: 0,
            smoothed_bps: None,
            throttle_interval,
        }
    }

    pub(crate) fn checking(&mut self) -> UpdateProgressEvent {
        self.reset_transfer_state(None);
        UpdateProgressEvent {
            phase: UpdateProgressPhase::Checking,
            version: None,
            downloaded_bytes: 0,
            total_bytes: None,
            bytes_per_second: None,
            error: None,
        }
    }

    pub(crate) fn start_download(&mut self, version: String, now: Instant) -> UpdateProgressEvent {
        self.reset_transfer_state(Some(version));
        self.last_rate_at = Some(now);
        UpdateProgressEvent {
            phase: UpdateProgressPhase::Downloading,
            version: self.version.clone(),
            downloaded_bytes: 0,
            total_bytes: None,
            bytes_per_second: None,
            error: None,
        }
    }

    pub(crate) fn on_chunk(
        &mut self,
        chunk_length: usize,
        content_length: Option<u64>,
        now: Instant,
    ) -> Option<UpdateProgressEvent> {
        self.downloaded_bytes = self.downloaded_bytes.saturating_add(chunk_length as u64);
        if let Some(length) = content_length.filter(|&value| value > 0) {
            self.total_bytes = Some(length);
        }

        let is_first_chunk = self.last_emit_at.is_none();
        let is_complete = self
            .total_bytes
            .is_some_and(|total| self.downloaded_bytes >= total);
        let window_elapsed = self.last_emit_at.is_none_or(|previous| {
            now.saturating_duration_since(previous) >= self.throttle_interval
        });

        if !is_first_chunk && !is_complete && !window_elapsed {
            return None;
        }

        if let Some(rate_at) = self.last_rate_at {
            let rate_elapsed = now.saturating_duration_since(rate_at);
            if rate_elapsed >= RATE_SAMPLE_MIN_ELAPSED
                && self.downloaded_bytes > self.bytes_at_last_rate
            {
                let delta_bytes = (self.downloaded_bytes - self.bytes_at_last_rate) as f64;
                let sample_bps = delta_bytes / rate_elapsed.as_secs_f64();
                self.smoothed_bps = Some(match self.smoothed_bps {
                    Some(previous) => {
                        previous * (1.0 - RATE_SMOOTHING_ALPHA) + sample_bps * RATE_SMOOTHING_ALPHA
                    }
                    None => sample_bps,
                });
                self.last_rate_at = Some(now);
                self.bytes_at_last_rate = self.downloaded_bytes;
            }
        } else {
            self.last_rate_at = Some(now);
            self.bytes_at_last_rate = self.downloaded_bytes;
        }

        self.last_emit_at = Some(now);
        Some(UpdateProgressEvent {
            phase: UpdateProgressPhase::Downloading,
            version: self.version.clone(),
            downloaded_bytes: self.downloaded_bytes,
            total_bytes: self.total_bytes,
            bytes_per_second: self
                .smoothed_bps
                .filter(|value| value.is_finite() && *value >= 1.0)
                .map(|value| value.round() as u64),
            error: None,
        })
    }

    pub(crate) fn finish_download(&mut self) -> UpdateProgressEvent {
        self.smoothed_bps = None;
        UpdateProgressEvent {
            phase: UpdateProgressPhase::VerifyingAndInstalling,
            version: self.version.clone(),
            downloaded_bytes: self.downloaded_bytes,
            total_bytes: self.total_bytes,
            bytes_per_second: None,
            error: None,
        }
    }

    pub(crate) fn restarting(&self) -> UpdateProgressEvent {
        UpdateProgressEvent {
            phase: UpdateProgressPhase::Restarting,
            version: self.version.clone(),
            downloaded_bytes: self.downloaded_bytes,
            total_bytes: self.total_bytes,
            bytes_per_second: None,
            error: None,
        }
    }

    pub(crate) fn failed(&mut self, error: impl Into<String>) -> UpdateProgressEvent {
        let event = UpdateProgressEvent {
            phase: UpdateProgressPhase::Failed,
            version: self.version.clone(),
            downloaded_bytes: self.downloaded_bytes,
            total_bytes: self.total_bytes,
            bytes_per_second: None,
            error: Some(error.into()),
        };
        self.reset_transfer_state(None);
        event
    }

    fn reset_transfer_state(&mut self, version: Option<String>) {
        self.version = version;
        self.downloaded_bytes = 0;
        self.total_bytes = None;
        self.last_emit_at = None;
        self.last_rate_at = None;
        self.bytes_at_last_rate = 0;
        self.smoothed_bps = None;
    }
}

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
    } else {
        let unc_rest = raw_parent.trim_end_matches('\\').strip_prefix(r"\\")?;
        let mut segments = unc_rest.split('\\');
        let server = segments.next()?;
        let share = segments.next()?;
        if server.is_empty() || server == "." || server == "?" || share.is_empty() {
            return None;
        }
        format!(r"\\{unc_rest}")
    };

    // NSIS requires `/D=<dir>` to be the final argument with no enclosing quotes, even when `<dir>`
    // contains spaces.
    Some(format!("/D={dir}"))
}

fn build_updater(
    app: &AppHandle,
    channel: UpdateChannel,
    current_version: &str,
    on_before_exit: Option<Arc<dyn Fn() + Send + Sync>>,
) -> Result<tauri_plugin_updater::Updater, autosar_config_core::LocalizedText> {
    let endpoint = tauri::Url::parse(endpoint_for(channel)).map_err(|error| error.to_string())?;
    let current_str = current_version.to_owned();
    let mut builder = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|error| error.to_string())?
        .version_comparator(move |current, remote| {
            should_offer_update(&current_str, channel, &current, &remote.version)
        });
    if let Some(callback) = on_before_exit {
        // On Windows, `tauri-plugin-updater` launches the NSIS/MSI installer and calls
        // `std::process::exit(0)` inside `download_and_install` without returning `Ok(())`.
        // Emit the pre-exit progress event here while preserving Tauri's `cleanup_before_exit`.
        let app_for_exit = app.clone();
        builder = builder.on_before_exit(move || {
            callback();
            app_for_exit.cleanup_before_exit();
        });
    }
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
    let updater = build_updater(&app, effective_channel, &current_version, None)?;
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
) -> Result<UpdateInstallOutcome, autosar_config_core::LocalizedText> {
    let tracker = Arc::new(Mutex::new(UpdateProgressTracker::new(
        PROGRESS_THROTTLE_INTERVAL,
    )));
    let emit_progress = |event: UpdateProgressEvent| {
        let _ = app.emit(UPDATE_PROGRESS_EVENT, &event);
    };
    let fail = |message: String| -> autosar_config_core::LocalizedText {
        let event = tracker.lock().failed(message.clone());
        let _ = app.emit(UPDATE_PROGRESS_EVENT, &event);
        message.into()
    };

    let effective_channel = match channel {
        Some(value) => value,
        None => match state.update_channel() {
            Ok(value) => value,
            Err(error) => {
                emit_progress(tracker.lock().failed(error.to_string()));
                return Err(error);
            }
        },
    };
    if !is_configured(app.config()) {
        return Err(fail(
            "Updater signing key is not configured for this build.".to_string(),
        ));
    }
    emit_progress(tracker.lock().checking());
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let exit_tracker = Arc::clone(&tracker);
    let exit_app = app.clone();
    let on_before_exit: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
        let event = exit_tracker.lock().restarting();
        let _ = exit_app.emit(UPDATE_PROGRESS_EVENT, &event);
    });
    let updater = match build_updater(
        &app,
        effective_channel,
        &current_version,
        Some(on_before_exit),
    ) {
        Ok(updater) => updater,
        Err(error) => {
            emit_progress(tracker.lock().failed(error.to_string()));
            return Err(error);
        }
    };
    let update = match updater.check().await {
        Ok(update) => update,
        Err(error) => return Err(fail(error.to_string())),
    };
    if let Some(update) = update {
        let start_event = tracker
            .lock()
            .start_download(update.version.clone(), Instant::now());
        emit_progress(start_event);

        let chunk_tracker = Arc::clone(&tracker);
        let chunk_app = app.clone();
        let finish_tracker = Arc::clone(&tracker);
        let finish_app = app.clone();
        let install_result = update
            .download_and_install(
                move |chunk_length, content_length| {
                    if let Some(event) =
                        chunk_tracker
                            .lock()
                            .on_chunk(chunk_length, content_length, Instant::now())
                    {
                        let _ = chunk_app.emit(UPDATE_PROGRESS_EVENT, &event);
                    }
                },
                move || {
                    let event = finish_tracker.lock().finish_download();
                    let _ = finish_app.emit(UPDATE_PROGRESS_EVENT, &event);
                },
            )
            .await;

        match install_result {
            Ok(()) => {
                emit_progress(tracker.lock().restarting());
                app.restart();
            }
            Err(error) => return Err(fail(error.to_string())),
        }
    }
    Ok(UpdateInstallOutcome::NoUpdate)
}

#[tauri::command]
#[cfg_attr(test, specta::specta)]
pub(crate) async fn open_releases_page(
    app: AppHandle,
) -> Result<(), autosar_config_core::LocalizedText> {
    app.opener()
        .open_url(RELEASES_PAGE_URL, None::<&str>)
        .map_err(|error| error.to_string().into())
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
        assert!(RELEASES_PAGE_URL.starts_with("https://github.com/g1331/autra/releases"));
        assert!(tauri::Url::parse(RELEASES_PAGE_URL).is_ok());
    }

    #[test]
    fn progress_percent_handles_known_unknown_zero_and_overflow_sizes() {
        assert_eq!(progress_percent(0, None), None);
        assert_eq!(progress_percent(1024, None), None);
        assert_eq!(progress_percent(1024, Some(0)), None);
        assert_eq!(progress_percent(0, Some(1000)), Some(0));
        assert_eq!(progress_percent(430, Some(1000)), Some(43));
        assert_eq!(progress_percent(1000, Some(1000)), Some(100));
        assert_eq!(progress_percent(1500, Some(1000)), Some(100));
    }

    #[test]
    fn progress_tracker_accumulates_throttles_and_flushes_first_and_final_chunks() {
        let base = Instant::now();
        let mut tracker = UpdateProgressTracker::new(Duration::from_millis(100));

        let checking = tracker.checking();
        assert_eq!(checking.phase, UpdateProgressPhase::Checking);
        assert_eq!(checking.downloaded_bytes, 0);
        assert_eq!(checking.total_bytes, None);

        let started = tracker.start_download("0.2.0".into(), base);
        assert_eq!(started.phase, UpdateProgressPhase::Downloading);
        assert_eq!(started.version.as_deref(), Some("0.2.0"));
        assert_eq!(started.downloaded_bytes, 0);

        // First chunk always emits immediately even right after download start.
        let first = tracker
            .on_chunk(100_000, Some(1_000_000), base + Duration::from_millis(10))
            .expect("first chunk must emit immediately");
        assert_eq!(first.downloaded_bytes, 100_000);
        assert_eq!(first.total_bytes, Some(1_000_000));
        assert_eq!(first.bytes_per_second, None);

        // Intermediate chunk inside the 100ms throttle window accumulates without emitting.
        assert!(
            tracker
                .on_chunk(200_000, Some(1_000_000), base + Duration::from_millis(60))
                .is_none()
        );

        // Once the throttle window elapses, accumulated bytes and smoothed speed are pushed.
        let mid = tracker
            .on_chunk(200_000, Some(1_000_000), base + Duration::from_millis(120))
            .expect("chunk after throttle window must emit");
        assert_eq!(mid.downloaded_bytes, 500_000);
        assert_eq!(mid.total_bytes, Some(1_000_000));
        assert!(mid.bytes_per_second.is_some_and(|bps| bps > 0));

        // Final chunk reaching total_bytes flushes immediately even inside the throttle window.
        let done = tracker
            .on_chunk(500_000, Some(1_000_000), base + Duration::from_millis(150))
            .expect("final chunk reaching total must emit immediately");
        assert_eq!(done.downloaded_bytes, 1_000_000);
        assert_eq!(done.total_bytes, Some(1_000_000));

        let verifying = tracker.finish_download();
        assert_eq!(verifying.phase, UpdateProgressPhase::VerifyingAndInstalling);
        assert_eq!(verifying.downloaded_bytes, 1_000_000);
        assert_eq!(verifying.bytes_per_second, None);

        let restarting = tracker.restarting();
        assert_eq!(restarting.phase, UpdateProgressPhase::Restarting);
        assert_eq!(restarting.version.as_deref(), Some("0.2.0"));
    }

    #[test]
    fn progress_tracker_handles_unknown_total_bytes_and_smooths_rate() {
        let base = Instant::now();
        let mut tracker = UpdateProgressTracker::new(Duration::from_millis(100));
        tracker.start_download("0.1.1-nightly.20261209.1".into(), base);

        // First chunk after 200ms establishes an initial ~1 MB/s baseline (200_000 B / 0.2 s).
        let first = tracker
            .on_chunk(200_000, None, base + Duration::from_millis(200))
            .expect("first chunk emits");
        assert_eq!(first.total_bytes, None);
        assert_eq!(first.downloaded_bytes, 200_000);
        assert_eq!(first.bytes_per_second, Some(1_000_000));

        // Zero content-length is treated as unknown, never stored as Some(0).
        let burst = tracker
            .on_chunk(1_000_000, Some(0), base + Duration::from_millis(400))
            .expect("second window emits");
        assert_eq!(burst.total_bytes, None);
        assert_eq!(burst.downloaded_bytes, 1_200_000);
        // Raw sample is 5_000_000 B/s; EMA (alpha=0.3) damps jump to ~2_200_000 B/s.
        let bps = burst.bytes_per_second.expect("smoothed rate present");
        assert!(
            bps > 1_500_000 && bps < 3_000_000,
            "unexpected smoothed bps: {bps}"
        );
    }

    #[test]
    fn progress_tracker_failure_reports_error_and_resets_for_retry() {
        let base = Instant::now();
        let mut tracker = UpdateProgressTracker::new(Duration::from_millis(100));
        tracker.start_download("0.2.0".into(), base);
        let _ = tracker.on_chunk(64_000, Some(512_000), base + Duration::from_millis(120));

        let failed = tracker.failed("network timeout");
        assert_eq!(failed.phase, UpdateProgressPhase::Failed);
        assert_eq!(failed.version.as_deref(), Some("0.2.0"));
        assert_eq!(failed.downloaded_bytes, 64_000);
        assert_eq!(failed.total_bytes, Some(512_000));
        assert_eq!(failed.bytes_per_second, None);
        assert_eq!(failed.error.as_deref(), Some("network timeout"));

        // Retry starts completely fresh without leaking previous bytes or rate.
        let retry = tracker.start_download("0.2.0".into(), base + Duration::from_secs(2));
        assert_eq!(retry.downloaded_bytes, 0);
        assert_eq!(retry.total_bytes, None);
        assert_eq!(retry.bytes_per_second, None);
        assert_eq!(retry.error, None);
    }

    #[test]
    fn update_progress_event_serializes_expected_camel_case_wire_contract() {
        let payload = UpdateProgressEvent {
            phase: UpdateProgressPhase::VerifyingAndInstalling,
            version: Some("0.2.0".into()),
            downloaded_bytes: 12_345,
            total_bytes: Some(28_600),
            bytes_per_second: Some(2_100),
            error: None,
        };
        let value = serde_json::to_value(&payload).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "phase": "verifyingAndInstalling",
                "version": "0.2.0",
                "downloadedBytes": 12345,
                "totalBytes": 28600,
                "bytesPerSecond": 2100,
                "error": null
            })
        );
        assert_eq!(
            serde_json::to_value(UpdateInstallOutcome::NoUpdate).unwrap(),
            serde_json::json!("noUpdate")
        );
        assert_eq!(
            serde_json::to_value(UpdateInstallOutcome::Restarting).unwrap(),
            serde_json::json!("restarting")
        );
    }

    #[test]
    fn windows_pre_exit_handoff_preserves_failure_recovery_path() {
        let base = Instant::now();
        let mut tracker = UpdateProgressTracker::new(Duration::from_millis(100));
        tracker.start_download("0.2.0".into(), base);
        let _ = tracker.on_chunk(512_000, Some(512_000), base + Duration::from_millis(100));
        let verifying = tracker.finish_download();
        assert_eq!(verifying.phase, UpdateProgressPhase::VerifyingAndInstalling);

        // Pre-exit hook emits `restarting` before launching installer on Windows without
        // mutating transfer state, so an installer launch failure still reports bytes and resets cleanly.
        let pre_exit = tracker.restarting();
        assert_eq!(pre_exit.phase, UpdateProgressPhase::Restarting);
        assert_eq!(pre_exit.downloaded_bytes, 512_000);
        assert_eq!(pre_exit.total_bytes, Some(512_000));

        let launch_failed = tracker.failed("ShellExecuteW failed");
        assert_eq!(launch_failed.phase, UpdateProgressPhase::Failed);
        assert_eq!(launch_failed.downloaded_bytes, 512_000);
        assert_eq!(launch_failed.error.as_deref(), Some("ShellExecuteW failed"));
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
