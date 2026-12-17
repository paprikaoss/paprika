package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/sqlitedriver"
)

// VersionedBackup describes a local versioned database backup created before a desktop update
// or before a schema migration (PAP-A-138 / PAP-A-161).
type VersionedBackup struct {
	File            string `json:"file"`
	FromVersion     string `json:"fromVersion"`
	ToVersion       string `json:"toVersion"`
	Kind            string `json:"kind"` // "pre-update" or "migration"
	CreatedAt       string `json:"createdAt"`
	SizeBytes       int64  `json:"sizeBytes"`
	UsedForRollback bool   `json:"usedForRollback,omitempty"`
}

var (
	// Matches: <db>.pre-update-v1.4.0-to-v1.5.0.20261216T110500Z.bak (optional -2 suffix)
	rePreUpdateBackup = regexp.MustCompile(`\.pre-update-v([0-9A-Za-z._-]+)-to-v([0-9A-Za-z._-]+)\.(\d{8}T\d{6}Z)(?:-\d+)?\.bak$`)
	// Matches: <db>.v15-to-v16.20261216T110500Z.bak (optional -2 suffix)
	reMigrationBackup = regexp.MustCompile(`\.v(\d+)-to-v(\d+)\.(\d{8}T\d{6}Z)(?:-\d+)?\.bak$`)
	reSafeVersion     = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z._-]{0,31}$`)
)

// ListVersionedBackups scans the database directory for versioned pre-update and schema-migration
// `.bak` files belonging to dbPath, sorted newest-first.
func ListVersionedBackups(dbPath, rollbackBackupFile string) []VersionedBackup {
	if dbPath == "" || dbPath == ":memory:" || strings.HasPrefix(dbPath, "file:") {
		return nil
	}
	dir := filepath.Dir(dbPath)
	base := filepath.Base(dbPath)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	rollbackBase := ""
	if rollbackBackupFile != "" {
		rollbackBase = filepath.Base(rollbackBackupFile)
	}
	var out []VersionedBackup
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !strings.HasPrefix(name, base+".") || !strings.HasSuffix(name, ".bak") {
			continue
		}
		suffix := name[len(base):]
		var kind, fromVer, toVer, ts string
		if m := rePreUpdateBackup.FindStringSubmatch(suffix); m != nil {
			kind, fromVer, toVer, ts = "pre-update", m[1], m[2], m[3]
		} else if m := reMigrationBackup.FindStringSubmatch(suffix); m != nil {
			kind, fromVer, toVer, ts = "migration", "v"+m[1], "v"+m[2], m[3]
		} else {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		createdAt := info.ModTime().UTC().Format(time.RFC3339)
		if parsed, err := time.Parse("20060102T150405Z", ts); err == nil {
			createdAt = parsed.UTC().Format(time.RFC3339)
		}
		out = append(out, VersionedBackup{
			File:            name,
			FromVersion:     fromVer,
			ToVersion:       toVer,
			Kind:            kind,
			CreatedAt:       createdAt,
			SizeBytes:       info.Size(),
			UsedForRollback: rollbackBase != "" && name == rollbackBase,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CreatedAt != out[j].CreatedAt {
			return out[i].CreatedAt > out[j].CreatedAt
		}
		return out[i].File > out[j].File
	})
	return out
}

// CreatePreUpdateBackup takes a consistent SQLite snapshot via VACUUM INTO next to dbPath
// named `<dbPath>.pre-update-v<from>-to-v<to>.<UTC>.bak` with mode 0600. When key is non-nil
// (encrypted database using the adiantum VFS), the snapshot is written encrypted with the same key.
func CreatePreUpdateBackup(ctx context.Context, db *sql.DB, dbPath string, key []byte, fromVersion, toVersion string) (VersionedBackup, error) {
	if db == nil || dbPath == "" || dbPath == ":memory:" || strings.HasPrefix(dbPath, "file:") {
		return VersionedBackup{}, errors.New("pre-update backup requires a file-backed database")
	}
	if err := sqlitedriver.CheckKey(key); err != nil {
		return VersionedBackup{}, err
	}
	from := strings.TrimPrefix(strings.TrimSpace(fromVersion), "v")
	to := strings.TrimPrefix(strings.TrimSpace(toVersion), "v")
	if !reSafeVersion.MatchString(from) || !reSafeVersion.MatchString(to) {
		return VersionedBackup{}, errors.New("invalid fromVersion or toVersion")
	}
	now := time.Now().UTC()
	ts := now.Format("20060102T150405Z")
	base := fmt.Sprintf("%s.pre-update-v%s-to-v%s.%s", dbPath, from, to, ts)
	dest := base + ".bak"
	for i := 2; ; i++ {
		if _, err := os.Stat(dest); errors.Is(err, fs.ErrNotExist) {
			break
		}
		dest = fmt.Sprintf("%s-%d.bak", base, i)
	}
	if _, err := db.ExecContext(ctx, `VACUUM INTO ?`, sqlitedriver.URI(dest, key)); err != nil {
		_ = os.Remove(dest)
		return VersionedBackup{}, fmt.Errorf("creating pre-update backup: %w", err)
	}
	_ = os.Chmod(dest, 0o600)
	info, err := os.Stat(dest)
	if err != nil {
		return VersionedBackup{}, err
	}
	return VersionedBackup{
		File:        filepath.Base(dest),
		FromVersion: from,
		ToVersion:   to,
		Kind:        "pre-update",
		CreatedAt:   now.Format(time.RFC3339),
		SizeBytes:   info.Size(),
	}, nil
}

// withVersionedBackups attaches the versioned backup list to a backup status payload
// when at least one versioned backup exists, preserving the exact payload shape otherwise.
func withVersionedBackups(base any, versioned []VersionedBackup) any {
	if len(versioned) == 0 {
		return base
	}
	raw, err := json.Marshal(base)
	if err != nil {
		return base
	}
	var merged map[string]any
	if err := json.Unmarshal(raw, &merged); err != nil || merged == nil {
		return base
	}
	merged["versioned"] = versioned
	return merged
}
