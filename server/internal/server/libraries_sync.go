package server

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"sort"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

// SyncedVersion is a published version as it travels between team peers: the row of library_versions
// with its snapshot. Its key (fingerprint@createdAt) names it in the shared `<library>/versions` document, so the
// number can change while the version stays the same.
type SyncedVersion struct {
	Version     int64           `json:"version"`
	Notes       string          `json:"notes"`
	Summary     json.RawMessage `json:"summary"`
	Snapshot    json.RawMessage `json:"snapshot"`
	Fingerprint string          `json:"fingerprint"`
	Actor       string          `json:"actor"`
	CreatedAt   int64           `json:"createdAt"`
}

func (v SyncedVersion) Key() string { return fmt.Sprintf("%s@%d", v.Fingerprint, v.CreatedAt) }

// before orders two versions that claim the same number: the one published first keeps it (then the key, so every
// peer picks the same one).
func (v SyncedVersion) before(o SyncedVersion) bool {
	if v.CreatedAt != o.CreatedAt {
		return v.CreatedAt < o.CreatedAt
	}
	return v.Key() < o.Key()
}

// LibraryVersionsForSync lists the published versions of library id with their snapshots, oldest first.
func (s *Store) LibraryVersionsForSync(id string) ([]SyncedVersion, error) {
	if err := s.requireLibrary(id); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`SELECT version, notes, summary, snapshot, fingerprint, actor, created_at FROM library_versions WHERE library_id = ? ORDER BY version`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SyncedVersion
	for rows.Next() {
		var v SyncedVersion
		var summary, snap string
		if err := rows.Scan(&v.Version, &v.Notes, &summary, &snap, &v.Fingerprint, &v.Actor, &v.CreatedAt); err != nil {
			return nil, err
		}
		v.Summary, v.Snapshot = json.RawMessage(summary), json.RawMessage(snap)
		out = append(out, v)
	}
	return out, rows.Err()
}

// AdoptLibraryVersions merges the versions the team has for library id into this instance. A version this instance
// lacks is added under its number. When two versions claim one number (published offline on two peers), the one
// published first keeps it and the other moves to the next free number; the returned keys are the versions moved
// here, which the caller sends back so the team learns their new number. A version the team renumbered follows.
func (s *Store) AdoptLibraryVersions(id string, team []SyncedVersion) (moved []string, err error) {
	if err := s.requireLibrary(id); err != nil {
		return nil, err
	}
	local, err := s.LibraryVersionsForSync(id)
	if err != nil {
		return nil, err
	}
	byKey := map[string]SyncedVersion{}
	byNum := map[int64]SyncedVersion{}
	var top int64
	for _, v := range local {
		byKey[v.Key()] = v
		byNum[v.Version] = v
		top = max(top, v.Version)
	}
	for _, v := range team {
		top = max(top, v.Version)
	}
	sort.Slice(team, func(i, j int) bool { return team[i].before(team[j]) })
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	changed := false
	move := func(v SyncedVersion, to int64) error {
		if err := deleteVersion(tx, id, v.Version); err != nil {
			return err
		}
		delete(byNum, v.Version)
		from := v.Version
		v.Version = to
		if err := writeSynced(tx, id, v); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE library_loads SET version = ? WHERE library_id = ? AND version = ?`, to, id, from); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE library_loads SET skipped_version = ? WHERE library_id = ? AND skipped_version = ?`, to, id, from); err != nil {
			return err
		}
		byKey[v.Key()], byNum[to] = v, v
		changed = true
		return nil
	}
	for _, v := range team {
		if v.Version <= 0 || v.Fingerprint == "" {
			continue
		}
		if mine, ok := byKey[v.Key()]; ok {
			if mine.Version == v.Version {
				continue
			}
			if other, taken := byNum[v.Version]; taken && other.before(mine) {
				continue
			}
			if other, taken := byNum[v.Version]; taken {
				top++
				if err := move(other, top); err != nil {
					return nil, err
				}
				moved = append(moved, other.Key())
			}
			if err := move(mine, v.Version); err != nil {
				return nil, err
			}
			continue
		}
		if other, taken := byNum[v.Version]; taken {
			if other.before(v) {
				continue
			}
			top++
			if err := move(other, top); err != nil {
				return nil, err
			}
			moved = append(moved, other.Key())
		}
		if err := writeSynced(tx, id, v); err != nil {
			return nil, fmt.Errorf("version %d from the team: %w", v.Version, err)
		}
		byKey[v.Key()], byNum[v.Version] = v, v
		changed = true
	}
	if !changed {
		return nil, nil
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	s.libCache.forget(id)
	var name string
	_ = s.db.QueryRow(`SELECT name FROM documents WHERE id = ?`, id).Scan(&name)
	s.logWorkspaceOp("peer:time", "publish", id, name, map[string]any{"synced": true})
	return moved, nil
}

func deleteVersion(tx *sql.Tx, id string, version int64) error {
	if _, err := tx.Exec(`DELETE FROM library_components WHERE library_id = ? AND version = ?`, id, version); err != nil {
		return err
	}
	_, err := tx.Exec(`DELETE FROM library_versions WHERE library_id = ? AND version = ?`, id, version)
	return err
}

func writeSynced(tx *sql.Tx, id string, v SyncedVersion) error {
	parsed, err := jsonv.Parse(v.Snapshot)
	if err != nil {
		return fmt.Errorf("snapshot: %w", err)
	}
	snap, ok := parsed.(*core.Document)
	if !ok || snap.Obj("nodes") == nil {
		return fmt.Errorf("snapshot is not a document")
	}
	summary := string(v.Summary)
	if summary == "" {
		summary = "{}"
	}
	row := versionRow{Version: v.Version, Notes: v.Notes, Summary: summary, Fingerprint: v.Fingerprint, Actor: v.Actor, CreatedAt: v.CreatedAt}
	return insertVersion(tx, id, row, snap, snap, sharedComponents(snap))
}
