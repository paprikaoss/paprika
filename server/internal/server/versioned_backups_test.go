package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestVersionedBackupsListAndPreUpdateHTTP(t *testing.T) {
	s, dbPath := openTemp(t)
	dir := filepath.Dir(dbPath)
	base := filepath.Base(dbPath)

	// Seed a schema migration backup on disk.
	migFile := base + ".v16-to-v17.20261215T174200Z.bak"
	if err := os.WriteFile(filepath.Join(dir, migFile), []byte("sqlite-mig"), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Setenv("PAPRIKA_INSTALL", "desktop")
	u := NewUpdateChecker(s.DB(), "1.4.0")
	u.DataDir = dir

	h, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0, Updates: u})
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()

	// Create a versioned pre-update backup via POST /api/backup/pre-update.
	status, body, _ := httpDo(t, h, "POST", "/api/backup/pre-update", nil, `{"fromVersion":"1.4.0","toVersion":"1.5.0"}`)
	if status != 201 {
		t.Fatalf("POST /api/backup/pre-update: %d %s", status, body)
	}
	var created VersionedBackup
	if err := json.Unmarshal([]byte(body), &created); err != nil {
		t.Fatal(err)
	}
	if created.Kind != "pre-update" || created.FromVersion != "1.4.0" || created.ToVersion != "1.5.0" || created.SizeBytes == 0 {
		t.Fatalf("unexpected created backup: %+v", created)
	}

	// Mark the created backup as used in a rollback record.
	rbJSON, _ := json.Marshal(RollbackRecord{
		FailedVersion:   "1.5.0",
		RestoredVersion: "1.4.0",
		Reason:          "startup timed out",
		At:              "2026-12-16T11:05:00Z",
		BackupFile:      created.File,
	})
	if err := os.WriteFile(filepath.Join(dir, updateRollbackFile), rbJSON, 0o600); err != nil {
		t.Fatal(err)
	}

	// GET /api/backup/status returns both versioned backups sorted newest-first with rollback flag.
	status, body, _ = httpDo(t, h, "GET", "/api/backup/status", nil, "")
	if status != 200 {
		t.Fatalf("GET /api/backup/status: %d %s", status, body)
	}
	var parsed struct {
		Configured bool              `json:"configured"`
		Versioned  []VersionedBackup `json:"versioned"`
	}
	if err := json.Unmarshal([]byte(body), &parsed); err != nil {
		t.Fatal(err)
	}
	if len(parsed.Versioned) != 2 {
		t.Fatalf("want 2 versioned backups, got %d (%s)", len(parsed.Versioned), body)
	}
	if parsed.Versioned[0].File != created.File || !parsed.Versioned[0].UsedForRollback {
		t.Fatalf("first backup should be the pre-update rollback backup: %+v", parsed.Versioned[0])
	}
	if parsed.Versioned[1].File != migFile || parsed.Versioned[1].Kind != "migration" || parsed.Versioned[1].FromVersion != "v16" {
		t.Fatalf("second backup should be the migration backup: %+v", parsed.Versioned[1])
	}

	// Invalid version characters are rejected.
	if status, body, _ := httpDo(t, h, "POST", "/api/backup/pre-update", nil, `{"toVersion":"../evil"}`); status != 400 || !strings.Contains(body, "invalid") {
		t.Fatalf("traversal version should fail with 400: %d %s", status, body)
	}
}
