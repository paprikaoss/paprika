package team

import (
	"encoding/json"

	"github.com/paprikaoss/paprika/server/internal/server"
)

func remoteVersions(rawState json.RawMessage) map[string]server.SyncedVersion {
	var st struct {
		Versions map[string]server.SyncedVersion `json:"versions"`
	}
	_ = json.Unmarshal(rawState, &st)
	return st.Versions
}

// adoptVersions brings the versions the team published of a shared library into this instance, and sends
// back the ones a clash of numbers moved here and the ones the team lacks.
func (s *syncer) adoptVersions(doc string, rawState json.RawMessage) {
	if m, err := s.t.store.SyncMeta(doc); err != nil || m.Kind != server.KindLibrary {
		return
	}
	team := remoteVersions(rawState)
	list := make([]server.SyncedVersion, 0, len(team))
	for _, v := range team {
		list = append(list, v)
	}
	moved, err := s.t.store.AdoptLibraryVersions(doc, list)
	if err != nil {
		s.t.log("sync: versions: " + err.Error())
		return
	}
	s.pushVersionsAgainst(doc, team, moved)
}

// pushVersions sends the versions of library doc that the team does not have yet (after a publish here), plus those
// in resend (renumbered here).
func (s *syncer) pushVersions(doc string, resend []string) {
	if !s.shared[doc] {
		return
	}
	if m, err := s.t.store.SyncMeta(doc); err != nil || m.Kind != server.KindLibrary {
		return
	}
	raw, err := s.call(map[string]any{"t": "state", "doc": doc})
	if err != nil {
		s.t.log("sync: versions: " + err.Error())
		return
	}
	s.pushVersionsAgainst(doc, remoteVersions(raw), resend)
}

func (s *syncer) pushVersionsAgainst(doc string, team map[string]server.SyncedVersion, resend []string) {
	if !s.shared[doc] {
		return
	}
	local, err := s.t.store.LibraryVersionsForSync(doc)
	if err != nil {
		return
	}
	again := map[string]bool{}
	for _, k := range resend {
		again[k] = true
	}
	var changes []Change
	for _, v := range local {
		if _, known := team[v.Key()]; known && !again[v.Key()] {
			continue
		}
		changes = append(changes, Change{"k": "version", "key": v.Key(), "value": v})
	}
	if len(changes) == 0 {
		return
	}
	if _, err := s.call(map[string]any{"t": "local", "doc": doc, "author": "user", "changes": changes}); err != nil {
		s.t.log("sync: versions: " + err.Error())
	}
}
