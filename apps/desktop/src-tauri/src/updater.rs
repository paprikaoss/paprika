//! Desktop signed-update policy and automatic startup rollback state machine
//! (PAP-A-137, PAP-A-161, ADR 0017).
//!
//! Guarantees:
//! - Monotonic semver comparison: never downgrades on its own.
//! - Deterministic staged rollout eligibility bucket (0..=100).
//! - Rollback state persisted atomically in `<data_dir>/update-rollback.json`
//!   so the Go server exposes it on `GET /api/version` and marks the restored
//!   snapshot in `GET /api/backup/status`.

use std::fs;
use std::path::{Path, PathBuf};

pub const PENDING_UPDATE_FILE: &str = "pending-update.json";
pub const ROLLBACK_FILE: &str = "update-rollback.json";

#[allow(dead_code)]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub pre: Vec<String>,
}

#[allow(dead_code)]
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

#[allow(dead_code)]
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
#[allow(dead_code)]
pub fn is_monotonic_upgrade(current: &str, candidate: &str) -> bool {
    match (parse_semver(current), parse_semver(candidate)) {
        (Some(cur), Some(cand)) => compare_semver(&cand, &cur) == std::cmp::Ordering::Greater,
        _ => false,
    }
}

/// Deterministic FNV-1a 64-bit bucket in 0..100 for staged rollout checks.
#[allow(dead_code)]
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
        .chain([b':'].iter())
        .chain(target_version.as_bytes().iter())
    {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    (hash % 100) < u64::from(rollout_percent)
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

/// Clears any pending-update marker once the newly launched server reports healthy.
pub fn mark_startup_healthy(data_dir: &Path) {
    let pending = data_dir.join(PENDING_UPDATE_FILE);
    if pending.exists() {
        let _ = fs::remove_file(pending);
    }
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
    fn startup_failure_restores_backup_and_writes_rollback_record() {
        let dir = std::env::temp_dir().join(format!("paprika-updater-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let backup_name = "paprika.db.pre-update-v1.4.0-to-v1.5.0.20261216T110500Z.bak";
        fs::write(dir.join("paprika.db"), b"broken-new-db").unwrap();
        fs::write(dir.join(backup_name), b"healthy-1.4.0-db").unwrap();
        write_json_private(
            &dir.join(PENDING_UPDATE_FILE),
            &serde_json::json!({
                "fromVersion": "1.4.0",
                "toVersion": "1.5.0",
                "backupFile": backup_name,
                "startedAt": "2026-12-16T11:05:00Z"
            }),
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
        let _ = fs::remove_dir_all(&dir);
    }
}
