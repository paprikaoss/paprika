package server

import (
	"net/http"
	"path/filepath"
	"testing"
	"time"
)

func sessionsOf(t *testing.T, b *browser) []map[string]any {
	t.Helper()
	r := b.do("GET", "/api/auth/sessions", nil)
	if r.status != http.StatusOK {
		t.Fatalf("list sessions: %d %s", r.status, r.raw)
	}
	raw, _ := r.body["sessions"].([]any)
	out := make([]map[string]any, len(raw))
	for i, v := range raw {
		out[i] = v.(map[string]any)
	}
	return out
}

func signIn(t *testing.T, e *loginEnv, agent string) *browser {
	t.Helper()
	b := e.browser(t)
	b.header["User-Agent"] = agent
	if r := b.do("POST", "/api/auth/unlock", map[string]string{"password": ownerPassword}); r.status != http.StatusOK {
		t.Fatalf("unlock: %d %s", r.status, r.raw)
	}
	return b
}

func TestSessionsListEndAndEndOthers(t *testing.T) {
	e := startLogin(t, "")
	owner, _ := setupOwner(t, e)
	other := signIn(t, e, "Other/1.0")
	third := signIn(t, e, "Third/1.0")

	if r := e.browser(t).do("GET", "/api/auth/sessions", nil); r.status != http.StatusUnauthorized {
		t.Fatalf("anonymous list: %d %s", r.status, r.raw)
	}
	list := sessionsOf(t, owner)
	if len(list) != 3 || list[0]["current"] != true || list[1]["current"] != false {
		t.Fatalf("sessions: %v", list)
	}
	for _, s := range list {
		if s["id"] == "" || s["from"] == "" || s["createdAt"] == "" || s["lastSeenAt"] == "" {
			t.Fatalf("session row: %v", s)
		}
	}
	var otherID string
	for _, s := range list {
		if s["agent"] == "Other/1.0" {
			otherID, _ = s["id"].(string)
		}
	}
	if otherID == "" {
		t.Fatalf("user agent not recorded: %v", list)
	}
	if r := owner.do("POST", "/api/auth/sessions/"+otherID+"/end", map[string]any{}); r.status != http.StatusOK || r.body["current"] != false {
		t.Fatalf("end other: %d %s", r.status, r.raw)
	}
	if r := other.do("GET", "/api/workspaces", nil); r.status != http.StatusUnauthorized {
		t.Fatalf("ended session still works: %d", r.status)
	}
	if r := owner.do("POST", "/api/auth/sessions/"+otherID+"/end", map[string]any{}); r.status != http.StatusNotFound {
		t.Fatalf("end twice: %d %s", r.status, r.raw)
	}
	if r := owner.do("POST", "/api/auth/sessions/end-others", map[string]any{}); r.status != http.StatusOK || r.body["ended"] != float64(1) {
		t.Fatalf("end others: %d %s", r.status, r.raw)
	}
	if r := third.do("GET", "/api/workspaces", nil); r.status != http.StatusUnauthorized {
		t.Fatalf("third session survived end-others: %d", r.status)
	}
	list = sessionsOf(t, owner)
	if len(list) != 1 || list[0]["current"] != true {
		t.Fatalf("after end-others: %v", list)
	}
	selfID, _ := list[0]["id"].(string)
	if r := owner.do("POST", "/api/auth/sessions/"+selfID+"/end", map[string]any{}); r.status != http.StatusOK || r.body["current"] != true || owner.cookies[SessionCookie] != "" {
		t.Fatalf("end current: %d %s %v", r.status, r.raw, owner.cookies)
	}
}

func TestProfileNameCanBeChanged(t *testing.T) {
	e := startLogin(t, "")
	owner, _ := setupOwner(t, e)
	if r := e.browser(t).do("POST", "/api/auth/profile", map[string]string{"name": "X"}); r.status != http.StatusUnauthorized {
		t.Fatalf("anonymous rename: %d %s", r.status, r.raw)
	}
	if r := owner.do("POST", "/api/auth/profile", map[string]string{"name": "   "}); r.status != http.StatusBadRequest {
		t.Fatalf("blank name: %d %s", r.status, r.raw)
	}
	if r := owner.do("POST", "/api/auth/profile", map[string]string{"name": "  Leo  "}); r.status != http.StatusOK {
		t.Fatalf("rename: %d %s", r.status, r.raw)
	}
	r := owner.do("GET", "/api/auth/state", nil)
	profile, _ := r.body["profile"].(map[string]any)
	if profile["name"] != "Leo" {
		t.Fatalf("state after rename: %s", r.raw)
	}
	if got := e.store.ProfileName(); got != "Leo" {
		t.Fatalf("Store.ProfileName() = %q, want Leo", got)
	}
}

func TestProfileRenameNotifiesCallback(t *testing.T) {
	var renamed []string
	s, _ := openTemp(t)
	e := (&loginEnv{
		store:           s,
		keys:            filepath.Join(t.TempDir(), "paprika.db.keys"),
		clock:           &clock{t: time.Unix(1_800_000_000, 0)},
		onProfileChange: func(name string) { renamed = append(renamed, name) },
	}).start(t, "")
	owner, _ := setupOwner(t, e)
	if r := owner.do("POST", "/api/auth/profile", map[string]string{"name": "  Ana Paula  "}); r.status != http.StatusOK {
		t.Fatalf("rename: %d %s", r.status, r.raw)
	}
	if len(renamed) != 1 || renamed[0] != "Ana Paula" {
		t.Fatalf("OnProfileChange calls = %v, want [Ana Paula]", renamed)
	}
}
