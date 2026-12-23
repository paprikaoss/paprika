//! Desktop signed-update policy, Tauri updater bridge, and automatic startup rollback state machine
//! (ADR 0017).
//!
//! Guarantees:
//! - Monotonic semver comparison: never downgrades on its own.
//! - Deterministic staged rollout eligibility bucket (0..=100) from a local-only install ID.
//! - Cryptographic minisign verification via `tauri-plugin-updater` before replacing the app.
//! - Pending-update marker (`<data_dir>/pending-update.json`) written right before install so
//!   startup failures automatically restore the pre-update SQLite snapshot and write
//!   `<data_dir>/update-rollback.json`.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::utils::config::BundleType;
use tauri::utils::platform::bundle_type;
use tauri_plugin_updater::UpdaterExt;

pub const PENDING_UPDATE_FILE: &str = "pending-update.json";
pub const ROLLBACK_FILE: &str = "update-rollback.json";
pub const INSTALL_ID_FILE: &str = "install-id";

pub const STABLE_ENDPOINTS: &[&str] = &[
    "https://paprikaspice.org/desktop/stable/latest.json",
    "https://github.com/paprikaoss/paprika/releases/latest/download/latest.json",
];
pub const BETA_ENDPOINTS: &[&str] = &["https://paprikaspice.org/desktop/beta/latest.json"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub pre: Vec<String>,
}

pub fn parse_semver(raw: &str) -> Option<SemVer> {
    let mut s = raw.trim().trim_start_matches('v');
    if let Some((before, _)) = s.split_once('+') {
        s = before;
    }
    let pre = if let Some((before, p)) = s.split_once('-') {
        if p.is_empty() {
            return None;
        }
        s = before;
        p.split('.').map(str::to_string).collect()
    } else {
        Vec::new()
    };
    let mut parts = s.split('.');
    let parse_num = |p: &str| -> Option<u64> {
        if p.is_empty() || (p.len() > 1 && p.starts_with('0')) {
            return None;
        }
        p.parse().ok()
    };
    let major = parse_num(parts.next()?)?;
    let minor = parse_num(parts.next()?)?;
    let patch = parse_num(parts.next()?)?;
    if parts.next().is_some() {
        return None;
    }
    Some(SemVer {
        major,
        minor,
        patch,
        pre,
    })
}

pub fn compare_semver(a: &SemVer, b: &SemVer) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let core = (a.major, a.minor, a.patch).cmp(&(b.major, b.minor, b.patch));
    if core != Ordering::Equal {
        return core;
    }
    match (a.pre.is_empty(), b.pre.is_empty()) {
        (true, true) => Ordering::Equal,
        (true, false) => Ordering::Greater,
        (false, true) => Ordering::Less,
        (false, false) => {
            for (x, y) in a.pre.iter().zip(b.pre.iter()) {
                let cmp = match (x.parse::<u64>(), y.parse::<u64>()) {
                    (Ok(nx), Ok(ny)) => nx.cmp(&ny),
                    (Ok(_), Err(_)) => Ordering::Less,
                    (Err(_), Ok(_)) => Ordering::Greater,
                    (Err(_), Err(_)) => x.cmp(y),
                };
                if cmp != Ordering::Equal {
                    return cmp;
                }
            }
            a.pre.len().cmp(&b.pre.len())
        }
    }
}

/// Strictly monotonic upgrade guard: returns true ONLY when `candidate > current`.
/// Equal or older versions are always rejected so the updater never downgrades on its own.
pub fn is_monotonic_upgrade(current: &str, candidate: &str) -> bool {
    match (parse_semver(current), parse_semver(candidate)) {
        (Some(cur), Some(cand)) => compare_semver(&cand, &cur) == std::cmp::Ordering::Greater,
        _ => false,
    }
}

/// Deterministic FNV-1a 64-bit bucket in 0..100 for staged rollout checks.
pub fn rollout_eligible(install_id: &str, target_version: &str, rollout_percent: u8) -> bool {
    if rollout_percent == 0 {
        return false;
    }
    if rollout_percent >= 100 {
        return true;
    }
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in install_id
        .as_bytes()
        .iter()
        .chain(b":".iter())
        .chain(target_version.as_bytes().iter())
    {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    (hash % 100) < u64::from(rollout_percent)
}

/// Extracts an optional `rollout` percentage (0..=100) from the update manifest JSON.
/// Defaults to 100 when absent; negative values pause rollout (0).
pub fn extract_rollout_percent(raw_json: &serde_json::Value) -> u8 {
    let Some(val) = raw_json.get("rollout") else {
        return 100;
    };
    if let Some(n) = val.as_u64() {
        return n.min(100) as u8;
    }
    if let Some(n) = val.as_i64() {
        return n.clamp(0, 100) as u8;
    }
    if let Some(f) = val.as_f64() {
        if !f.is_finite() || f <= 0.0 {
            return 0;
        }
        return (f.floor() as u64).min(100) as u8;
    }
    100
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdaterCapabilities {
    pub supported: bool,
    pub configured: bool,
    pub bundle_type: String,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateCheckResult {
    pub status: String,
    pub current_version: String,
    pub version: Option<String>,
    pub date: Option<String>,
    pub notes: Option<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateProgress {
    pub phase: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: u8,
    pub version: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInstallResult {
    pub status: String,
    pub version: Option<String>,
}

pub fn detect_bundle_type() -> &'static str {
    match bundle_type() {
        Some(BundleType::AppImage) => "appimage",
        Some(BundleType::Deb) => "deb",
        Some(BundleType::Rpm) => "rpm",
        Some(BundleType::App) => "app",
        Some(BundleType::Nsis) => "nsis",
        Some(BundleType::Msi) => "msi",
        _ => {
            if cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_some() {
                "appimage"
            } else {
                "unknown"
            }
        }
    }
}

pub fn effective_pubkey(config_pubkey: &str) -> String {
    if let Ok(env_key) = std::env::var("PAPRIKA_UPDATER_PUBKEY") {
        let trimmed = env_key.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    config_pubkey.trim().to_string()
}

pub fn endpoint_override() -> Option<String> {
    #[cfg(debug_assertions)]
    {
        std::env::var("PAPRIKA_UPDATER_ENDPOINT")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    }
    #[cfg(not(debug_assertions))]
    {
        None
    }
}

pub fn capabilities_for(
    pubkey: &str,
    detected_bundle: &str,
    has_endpoint_override: bool,
) -> DesktopUpdaterCapabilities {
    let configured = !pubkey.trim().is_empty();
    if !configured {
        return DesktopUpdaterCapabilities {
            supported: false,
            configured: false,
            bundle_type: detected_bundle.to_string(),
            reason: Some("unsigned-build".to_string()),
        };
    }
    if detected_bundle == "unknown" && !has_endpoint_override {
        return DesktopUpdaterCapabilities {
            supported: false,
            configured: true,
            bundle_type: detected_bundle.to_string(),
            reason: Some("dev-build".to_string()),
        };
    }
    DesktopUpdaterCapabilities {
        supported: true,
        configured: true,
        bundle_type: detected_bundle.to_string(),
        reason: None,
    }
}

pub fn endpoints_for_channel(
    channel: &str,
    override_raw: Option<&str>,
) -> Result<Vec<tauri::Url>, String> {
    let raw_urls: Vec<String> =
        if let Some(over) = override_raw.map(str::trim).filter(|s| !s.is_empty()) {
            over.split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .collect()
        } else if channel == "beta" {
            BETA_ENDPOINTS.iter().map(|s| (*s).to_string()).collect()
        } else {
            STABLE_ENDPOINTS.iter().map(|s| (*s).to_string()).collect()
        };

    if raw_urls.is_empty() {
        return Err("no updater endpoints configured".to_string());
    }

    raw_urls
        .into_iter()
        .map(|raw| {
            tauri::Url::parse(&raw).map_err(|e| format!("invalid updater endpoint '{raw}': {e}"))
        })
        .collect()
}

/// Reads or generates a per-install random ID stored locally in `<data_dir>/install-id` (mode 0600).
/// Never transmitted over the network; used exclusively for deterministic local rollout bucketing.
pub fn ensure_install_id(data_dir: &Path) -> String {
    let path = data_dir.join(INSTALL_ID_FILE);
    if let Ok(existing) = fs::read_to_string(&path) {
        let trimmed = existing.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    let mut bytes = [0u8; 16];
    let _ = getrandom::fill(&mut bytes);
    let id: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let _ = fs::create_dir_all(data_dir);
    let _ = fs::write(&path, format!("{id}\n"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    id
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingUpdate {
    pub from_version: String,
    pub to_version: String,
    pub backup_file: Option<String>,
    pub started_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RollbackRecord {
    pub failed_version: String,
    pub restored_version: String,
    pub reason: String,
    pub at: String,
    pub backup_file: Option<String>,
}

fn read_pending(data_dir: &Path) -> Option<PendingUpdate> {
    let raw = fs::read_to_string(data_dir.join(PENDING_UPDATE_FILE)).ok()?;
    let val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    Some(PendingUpdate {
        from_version: val.get("fromVersion")?.as_str()?.to_string(),
        to_version: val.get("toVersion")?.as_str()?.to_string(),
        backup_file: val
            .get("backupFile")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        started_at: val
            .get("startedAt")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string(),
    })
}

fn write_json_private(path: &Path, value: &serde_json::Value) -> std::io::Result<()> {
    let bytes = serde_json::to_vec_pretty(value)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    fs::write(path, bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/// Persists `<data_dir>/pending-update.json` right before installing an update so a startup failure
/// in the new version automatically restores the pre-update SQLite backup.
pub fn write_pending_update(data_dir: &Path, pending: &PendingUpdate) -> std::io::Result<()> {
    let _ = fs::create_dir_all(data_dir);
    let mut payload = serde_json::json!({
        "fromVersion": pending.from_version,
        "toVersion": pending.to_version,
        "startedAt": pending.started_at,
    });
    if let Some(ref bf) = pending.backup_file {
        if let Some(safe) = Path::new(bf).file_name().and_then(|s| s.to_str()) {
            payload["backupFile"] = serde_json::json!(safe);
        }
    }
    write_json_private(&data_dir.join(PENDING_UPDATE_FILE), &payload)
}

/// Removes `<data_dir>/pending-update.json` (used when installation aborts before restart).
pub fn clear_pending_update(data_dir: &Path) {
    let pending = data_dir.join(PENDING_UPDATE_FILE);
    if pending.exists() {
        let _ = fs::remove_file(pending);
    }
}

/// Clears any pending-update marker once the newly launched server reports healthy.
pub fn mark_startup_healthy(data_dir: &Path) {
    clear_pending_update(data_dir);
}

/// Records a startup failure when a pending update is active, restores the pre-update
/// SQLite backup snapshot if present and safe inside `data_dir`, clears the pending marker,
/// and writes `update-rollback.json` so the UI informs the user cleanly.
pub fn record_startup_failure(
    data_dir: &Path,
    reason: &str,
    now_iso: &str,
) -> Option<RollbackRecord> {
    let pending = read_pending(data_dir)?;

    // Restore pre-update database backup if it sits safely inside data_dir (never follow traversal).
    if let Some(ref backup_name) = pending.backup_file {
        if let Some(safe_name) = Path::new(backup_name).file_name() {
            let backup_path = data_dir.join(safe_name);
            let db_path = data_dir.join("paprika.db");
            if backup_path.is_file() {
                let tmp: PathBuf = data_dir.join(".paprika.db.rollback.tmp");
                if fs::copy(&backup_path, &tmp).is_ok() {
                    let _ = fs::remove_file(data_dir.join("paprika.db-wal"));
                    let _ = fs::remove_file(data_dir.join("paprika.db-shm"));
                    if fs::rename(&tmp, &db_path).is_err() {
                        let _ = fs::remove_file(&tmp);
                    }
                }
            }
        }
    }

    let rec = RollbackRecord {
        failed_version: pending.to_version,
        restored_version: pending.from_version,
        reason: reason.to_string(),
        at: now_iso.to_string(),
        backup_file: pending.backup_file,
    };

    let mut payload = serde_json::json!({
        "failedVersion": rec.failed_version,
        "restoredVersion": rec.restored_version,
        "reason": rec.reason,
        "at": rec.at,
    });
    if let Some(ref bf) = rec.backup_file {
        payload["backupFile"] = serde_json::json!(bf);
    }
    let _ = write_json_private(&data_dir.join(ROLLBACK_FILE), &payload);
    let _ = fs::remove_file(data_dir.join(PENDING_UPDATE_FILE));
    Some(rec)
}

pub fn emit_progress(window: &tauri::WebviewWindow, progress: &DesktopUpdateProgress) {
    if let Ok(detail) = serde_json::to_string(progress) {
        let js = format!(
            "window.dispatchEvent(new CustomEvent('paprika:updater-progress',{{detail:{detail}}}));"
        );
        let _ = window.eval(&js);
    }
}

pub fn build_channel_updater<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    channel: &str,
    pubkey: &str,
    on_before_exit: impl Fn() + Send + Sync + 'static,
) -> Result<tauri_plugin_updater::Updater, String> {
    let override_raw = endpoint_override();
    let endpoints = endpoints_for_channel(channel, override_raw.as_deref())?;
    app.updater_builder()
        .pubkey(pubkey.to_string())
        .endpoints(endpoints)
        .map_err(|e| format!("could not configure updater endpoints: {e}"))?
        .timeout(Duration::from_secs(30))
        .version_comparator(|current, remote| {
            is_monotonic_upgrade(&current.to_string(), &remote.version.to_string())
        })
        .on_before_exit(on_before_exit)
        .build()
        .map_err(|e| format!("could not initialize updater: {e}"))
}

pub async fn check_channel_update<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    data_dir: &Path,
    channel: &str,
    pubkey: &str,
    caps: &DesktopUpdaterCapabilities,
) -> Result<DesktopUpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();
    if !caps.supported {
        return Ok(DesktopUpdateCheckResult {
            status: "unsupported".to_string(),
            current_version,
            version: None,
            date: None,
            notes: None,
            reason: caps.reason.clone(),
        });
    }
    let updater = build_channel_updater(app, channel, pubkey, || {})?;
    let Some(update) = updater
        .check()
        .await
        .map_err(|e| format!("could not check signed update manifest: {e}"))?
    else {
        return Ok(DesktopUpdateCheckResult {
            status: "up-to-date".to_string(),
            current_version,
            version: None,
            date: None,
            notes: None,
            reason: None,
        });
    };

    let rollout_pct = extract_rollout_percent(&update.raw_json);
    let install_id = ensure_install_id(data_dir);
    if !rollout_eligible(&install_id, &update.version, rollout_pct) {
        return Ok(DesktopUpdateCheckResult {
            status: "rollout-deferred".to_string(),
            current_version,
            version: Some(update.version),
            date: update.date.map(|d| d.to_string()),
            notes: update.body,
            reason: Some("staged-rollout".to_string()),
        });
    }

    Ok(DesktopUpdateCheckResult {
        status: "available".to_string(),
        current_version,
        version: Some(update.version),
        date: update.date.map(|d| d.to_string()),
        notes: update.body,
        reason: None,
    })
}

pub struct InstallUpdateRequest<'a> {
    pub data_dir: &'a Path,
    pub channel: &'a str,
    pub pubkey: &'a str,
    pub caps: &'a DesktopUpdaterCapabilities,
    pub backup_file: Option<String>,
    pub now_iso: String,
}

pub async fn download_and_install_update(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
    req: InstallUpdateRequest<'_>,
    on_before_exit: impl Fn() + Send + Sync + 'static,
) -> Result<DesktopInstallResult, String> {
    let InstallUpdateRequest {
        data_dir,
        channel,
        pubkey,
        caps,
        backup_file,
        now_iso,
    } = req;
    if !caps.supported {
        let reason = caps
            .reason
            .clone()
            .unwrap_or_else(|| "updater-unavailable".to_string());
        return Err(format!("automatic updates are not available ({reason})"));
    }

    emit_progress(
        window,
        &DesktopUpdateProgress {
            phase: "checking".to_string(),
            downloaded: 0,
            total: None,
            percent: 5,
            version: None,
            error: None,
        },
    );

    let updater = build_channel_updater(app, channel, pubkey, on_before_exit)?;
    let Some(update) = updater.check().await.map_err(|e| {
        let msg = format!("could not check signed update manifest: {e}");
        emit_progress(
            window,
            &DesktopUpdateProgress {
                phase: "error".to_string(),
                downloaded: 0,
                total: None,
                percent: 0,
                version: None,
                error: Some(msg.clone()),
            },
        );
        msg
    })?
    else {
        return Ok(DesktopInstallResult {
            status: "up-to-date".to_string(),
            version: None,
        });
    };

    let target_version = update.version.clone();
    let current_version = update.current_version.clone();
    let rollout_pct = extract_rollout_percent(&update.raw_json);
    let install_id = ensure_install_id(data_dir);
    if !rollout_eligible(&install_id, &target_version, rollout_pct) {
        return Ok(DesktopInstallResult {
            status: "rollout-deferred".to_string(),
            version: Some(target_version),
        });
    }

    emit_progress(
        window,
        &DesktopUpdateProgress {
            phase: "downloading".to_string(),
            downloaded: 0,
            total: None,
            percent: 10,
            version: Some(target_version.clone()),
            error: None,
        },
    );

    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let mut last_percent: u8 = 0;
    let progress_window = window.clone();
    let progress_version = target_version.clone();
    let finish_window = window.clone();
    let finish_version = target_version.clone();

    let bytes = update
        .download(
            move |chunk_len, content_length| {
                downloaded = downloaded.saturating_add(chunk_len as u64);
                let pct = match content_length {
                    Some(total) if total > 0 => {
                        let raw = ((downloaded as f64 / total as f64) * 80.0).round() as u8;
                        10u8.saturating_add(raw.min(80))
                    }
                    _ => 50,
                };
                if pct != last_percent || last_emit.elapsed() >= Duration::from_millis(80) {
                    last_percent = pct;
                    last_emit = Instant::now();
                    emit_progress(
                        &progress_window,
                        &DesktopUpdateProgress {
                            phase: "downloading".to_string(),
                            downloaded,
                            total: content_length,
                            percent: pct,
                            version: Some(progress_version.clone()),
                            error: None,
                        },
                    );
                }
            },
            move || {
                emit_progress(
                    &finish_window,
                    &DesktopUpdateProgress {
                        phase: "verifying".to_string(),
                        downloaded,
                        total: Some(downloaded),
                        percent: 92,
                        version: Some(finish_version),
                        error: None,
                    },
                );
            },
        )
        .await
        .map_err(|e| {
            let msg = format!("update download or signature verification failed: {e}");
            emit_progress(
                window,
                &DesktopUpdateProgress {
                    phase: "error".to_string(),
                    downloaded,
                    total: None,
                    percent: 0,
                    version: Some(target_version.clone()),
                    error: Some(msg.clone()),
                },
            );
            msg
        })?;

    emit_progress(
        window,
        &DesktopUpdateProgress {
            phase: "installing".to_string(),
            downloaded: bytes.len() as u64,
            total: Some(bytes.len() as u64),
            percent: 96,
            version: Some(target_version.clone()),
            error: None,
        },
    );

    write_pending_update(
        data_dir,
        &PendingUpdate {
            from_version: current_version,
            to_version: target_version.clone(),
            backup_file,
            started_at: now_iso,
        },
    )
    .map_err(|e| format!("could not write pending-update state: {e}"))?;

    let install_result = tauri::async_runtime::spawn_blocking(move || update.install(&bytes))
        .await
        .map_err(|e| format!("updater install task failed: {e}"))
        .and_then(|r| r.map_err(|e| format!("could not install update package: {e}")));

    if let Err(err) = install_result {
        clear_pending_update(data_dir);
        emit_progress(
            window,
            &DesktopUpdateProgress {
                phase: "error".to_string(),
                downloaded: 0,
                total: None,
                percent: 0,
                version: Some(target_version),
                error: Some(err.clone()),
            },
        );
        return Err(err);
    }

    emit_progress(
        window,
        &DesktopUpdateProgress {
            phase: "restarting".to_string(),
            downloaded: 0,
            total: None,
            percent: 100,
            version: Some(target_version.clone()),
            error: None,
        },
    );

    Ok(DesktopInstallResult {
        status: "restarting".to_string(),
        version: Some(target_version),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monotonic_upgrade_never_downgrades() {
        assert!(is_monotonic_upgrade("1.4.0", "1.5.0"));
        assert!(is_monotonic_upgrade("1.4.0", "1.5.0-beta.1"));
        assert!(is_monotonic_upgrade("1.5.0-beta.1", "1.5.0"));
        assert!(!is_monotonic_upgrade("1.4.0", "1.4.0"));
        assert!(!is_monotonic_upgrade("1.5.0", "1.4.0"));
        assert!(!is_monotonic_upgrade("1.5.0", "1.5.0-beta.1"));
        assert!(!is_monotonic_upgrade("dev", "1.5.0"));
    }

    #[test]
    fn rollout_bucket_is_deterministic_and_bounded() {
        assert!(!rollout_eligible("install-1", "1.5.0", 0));
        assert!(rollout_eligible("install-1", "1.5.0", 100));
        let first = rollout_eligible("install-abc", "1.5.0", 25);
        assert_eq!(first, rollout_eligible("install-abc", "1.5.0", 25));
    }

    #[test]
    fn extracts_rollout_percent_safely() {
        assert_eq!(extract_rollout_percent(&serde_json::json!({})), 100);
        assert_eq!(
            extract_rollout_percent(&serde_json::json!({"rollout": 0})),
            0
        );
        assert_eq!(
            extract_rollout_percent(&serde_json::json!({"rollout": 25})),
            25
        );
        assert_eq!(
            extract_rollout_percent(&serde_json::json!({"rollout": 150})),
            100
        );
        assert_eq!(
            extract_rollout_percent(&serde_json::json!({"rollout": -10})),
            0
        );
        assert_eq!(
            extract_rollout_percent(&serde_json::json!({"rollout": 33.7})),
            33
        );
    }

    #[test]
    fn capabilities_reflect_pubkey_and_bundle_type() {
        let unsigned = capabilities_for("", "deb", false);
        assert!(!unsigned.supported);
        assert!(!unsigned.configured);
        assert_eq!(unsigned.reason.as_deref(), Some("unsigned-build"));

        let dev = capabilities_for("dW50cnVzdGVk", "unknown", false);
        assert!(!dev.supported);
        assert!(dev.configured);
        assert_eq!(dev.reason.as_deref(), Some("dev-build"));

        let dev_override = capabilities_for("dW50cnVzdGVk", "unknown", true);
        assert!(dev_override.supported);
        assert_eq!(dev_override.reason, None);

        for bundle in ["appimage", "deb", "rpm", "app", "nsis", "msi"] {
            let cap = capabilities_for("dW50cnVzdGVk", bundle, false);
            assert!(cap.supported, "bundle {bundle} should be supported");
            assert!(cap.configured);
            assert_eq!(cap.bundle_type, bundle);
            assert_eq!(cap.reason, None);
        }
    }

    #[test]
    fn resolves_channel_and_override_endpoints() {
        let stable = endpoints_for_channel("stable", None).unwrap();
        assert_eq!(stable.len(), 2);
        assert_eq!(stable[0].as_str(), STABLE_ENDPOINTS[0]);
        assert_eq!(stable[1].as_str(), STABLE_ENDPOINTS[1]);

        let beta = endpoints_for_channel("beta", None).unwrap();
        assert_eq!(beta.len(), 1);
        assert_eq!(beta[0].as_str(), BETA_ENDPOINTS[0]);

        let custom = endpoints_for_channel(
            "stable",
            Some("https://example.test/a.json, https://example.test/b.json"),
        )
        .unwrap();
        assert_eq!(custom.len(), 2);
        assert_eq!(custom[0].as_str(), "https://example.test/a.json");
        assert_eq!(custom[1].as_str(), "https://example.test/b.json");
    }

    #[test]
    fn install_id_is_persisted_and_stable() {
        let dir = std::env::temp_dir().join(format!("paprika-install-id-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let first = ensure_install_id(&dir);
        assert_eq!(first.len(), 32);
        let second = ensure_install_id(&dir);
        assert_eq!(first, second);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_pending_update_and_startup_failure_roundtrip() {
        let dir = std::env::temp_dir().join(format!("paprika-updater-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let backup_name = "paprika.db.pre-update-v1.4.0-to-v1.5.0.20261216T110500Z.bak";
        fs::write(dir.join("paprika.db"), b"broken-new-db").unwrap();
        fs::write(dir.join(backup_name), b"healthy-1.4.0-db").unwrap();
        write_pending_update(
            &dir,
            &PendingUpdate {
                from_version: "1.4.0".to_string(),
                to_version: "1.5.0".to_string(),
                backup_file: Some(format!("../evil/{backup_name}")),
                started_at: "2026-12-16T11:05:00Z".to_string(),
            },
        )
        .unwrap();

        let rec = record_startup_failure(&dir, "server timed out", "2026-12-16T11:06:00Z")
            .expect("expected rollback record");
        assert_eq!(rec.failed_version, "1.5.0");
        assert_eq!(rec.restored_version, "1.4.0");
        assert_eq!(rec.backup_file.as_deref(), Some(backup_name));
        assert_eq!(
            fs::read(dir.join("paprika.db")).unwrap(),
            b"healthy-1.4.0-db"
        );
        assert!(!dir.join(PENDING_UPDATE_FILE).exists());
        assert!(dir.join(ROLLBACK_FILE).exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn healthy_startup_clears_pending_update() {
        let dir = std::env::temp_dir().join(format!("paprika-updater-ok-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(PENDING_UPDATE_FILE), b"{}").unwrap();
        mark_startup_healthy(&dir);
        assert!(!dir.join(PENDING_UPDATE_FILE).exists());
        // Idempotent when already cleared.
        clear_pending_update(&dir);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parse_semver_and_compare_cover_prefixes_metadata_and_invalid_inputs() {
        assert!(is_monotonic_upgrade("v1.4.0+build.1", "v1.5.0+build.2"));
        assert!(is_monotonic_upgrade("1.5.0-alpha.2", "1.5.0-alpha.10"));
        assert!(is_monotonic_upgrade("1.5.0-1", "1.5.0-alpha"));
        assert!(!is_monotonic_upgrade("1.5.0+build.1", "1.5.0+build.2"));

        for bad in ["", "1.2", "1.2.3.4", "01.2.3", "1.02.3", "1.2.3-"] {
            assert!(
                parse_semver(bad).is_none(),
                "expected invalid semver for '{bad}'"
            );
        }
    }

    #[test]
    fn endpoints_for_channel_validates_overrides_and_falls_back_to_stable() {
        let fallback = endpoints_for_channel("unknown-channel", Some("   ")).unwrap();
        assert_eq!(fallback.len(), STABLE_ENDPOINTS.len());
        assert_eq!(fallback[0].as_str(), STABLE_ENDPOINTS[0]);

        let invalid = endpoints_for_channel("stable", Some("not a valid url"));
        assert!(invalid.is_err());
    }

    #[test]
    fn record_startup_failure_without_pending_returns_none_and_cleans_wal_on_rollback() {
        let dir = std::env::temp_dir().join(format!("paprika-updater-wal-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        assert!(record_startup_failure(&dir, "no pending", "2026-12-21T00:00:00Z").is_none());

        let backup_name = "paprika.db.pre-update.bak";
        fs::write(dir.join("paprika.db"), b"bad-db").unwrap();
        fs::write(dir.join("paprika.db-wal"), b"stale-wal").unwrap();
        fs::write(dir.join("paprika.db-shm"), b"stale-shm").unwrap();
        fs::write(dir.join(backup_name), b"good-db").unwrap();
        write_pending_update(
            &dir,
            &PendingUpdate {
                from_version: "2.1.0".to_string(),
                to_version: "2.2.0".to_string(),
                backup_file: Some(backup_name.to_string()),
                started_at: "2026-12-21T00:00:00Z".to_string(),
            },
        )
        .unwrap();

        let rec = record_startup_failure(&dir, "crash", "2026-12-21T00:01:00Z")
            .expect("expected rollback");
        assert_eq!(rec.failed_version, "2.2.0");
        assert_eq!(rec.restored_version, "2.1.0");
        assert_eq!(fs::read(dir.join("paprika.db")).unwrap(), b"good-db");
        assert!(!dir.join("paprika.db-wal").exists());
        assert!(!dir.join("paprika.db-shm").exists());

        let rollback_json: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join(ROLLBACK_FILE)).unwrap()).unwrap();
        assert_eq!(rollback_json["failedVersion"], "2.2.0");
        assert_eq!(rollback_json["restoredVersion"], "2.1.0");
        assert_eq!(rollback_json["reason"], "crash");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(dir.join(ROLLBACK_FILE))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }

        let _ = fs::remove_dir_all(&dir);
    }
}
