package team

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"
)

func peerAddBoth(t *testing.T, a, b *instance) {
	t.Helper()
	call(t, b, map[string]any{"t": "peer.add", "addr": a.team.Sidecar().Addr})
	call(t, a, map[string]any{"t": "peer.add", "addr": b.team.Sidecar().Addr})
}

func peerState(t *testing.T, i *instance) (state, name string) {
	var st struct {
		Peers []struct{ State, Name string } `json:"peers"`
	}
	_ = json.Unmarshal(call(t, i, map[string]any{"t": "status"}), &st)
	if len(st.Peers) == 0 {
		return "", ""
	}
	return st.Peers[0].State, st.Peers[0].Name
}

func teamStatus(t *testing.T, i *instance) map[string]any {
	t.Helper()
	var st map[string]any
	if err := json.Unmarshal(call(t, i, map[string]any{"t": "status"}), &st); err != nil {
		t.Fatal(err)
	}
	return st
}

func assertPeerPresence(t *testing.T, from, to *instance, actor, tool string) {
	t.Helper()
	from.store.Presence.Report("s:abc", "agent:claude-code", tool, nil)
	want := actor
	eventually(t, "remote presence", func() bool {
		for _, p := range to.store.Presence.Recent() {
			if strings.HasPrefix(p.Agent, "peer:") && p.Actor == want && (tool == "" || p.Tool == tool) {
				return true
			}
		}
		return false
	})
}

func TestTwoInstancesConnectAndSharePresence(t *testing.T) {
	a, b := newInstance(t, "ana"), newInstance(t, "bruno")
	peerAddBoth(t, a, b)
	eventually(t, "direct connection", func() bool {
		s, n := peerState(t, a)
		return s == "direct" && n == "bruno"
	})
	st := teamStatus(t, a)
	if st["app"] == nil || st["format"] != "paprika/1" {
		t.Fatalf("local versions missing in status: app=%v format=%v", st["app"], st["format"])
	}
	peers, _ := st["peers"].([]any)
	peer0, _ := peers[0].(map[string]any)
	if peer0["app"] == nil || peer0["format"] != "paprika/1" {
		t.Fatalf("peer versions missing in status: %+v", peer0)
	}

	assertPeerPresence(t, a, b, "agent:claude-code @ ana", "update_nodes")
	for _, p := range a.store.Presence.Recent() {
		if strings.HasPrefix(p.Agent, "peer:") {
			t.Fatalf("presence echoed back to its origin: %+v", p)
		}
	}
}

func TestIncompatibleFormatRefusedOnBothSides(t *testing.T) {
	a := newInstanceVersions(t, "ana", "0.0.1", "paprika/1")
	b := newInstanceVersions(t, "bruno", "0.0.1", "paprika/0")
	peerAddBoth(t, a, b)
	eventually(t, "A refuses incompatible format", func() bool {
		return a.logs.has("incompatible document format")
	})
	eventually(t, "B refuses incompatible format", func() bool {
		return b.logs.has("incompatible document format")
	})
	eventually(t, "no lasting sync connection", func() bool {
		as, _ := peerState(t, a)
		bs, _ := peerState(t, b)
		return as != "direct" && as != "relay" && bs != "direct" && bs != "relay"
	})
}

func TestDifferentAppVersionSyncsWithWarning(t *testing.T) {
	a := newInstanceVersions(t, "ana", "0.0.1", "paprika/1")
	b := newInstanceVersions(t, "bruno", "9.9.9", "paprika/1")
	peerAddBoth(t, a, b)
	eventually(t, "direct connection despite different app", func() bool {
		s, _ := peerState(t, a)
		return s == "direct"
	})
	eventually(t, "A warns about peer app", func() bool {
		return a.logs.has("9.9.9") && a.logs.has("Sync continues")
	})
	eventually(t, "B warns about peer app", func() bool {
		return b.logs.has("0.0.1") && b.logs.has("Sync continues")
	})
	st := teamStatus(t, a)
	peers, _ := st["peers"].([]any)
	peer0, _ := peers[0].(map[string]any)
	if peer0["app"] != "9.9.9" || peer0["format"] != "paprika/1" {
		t.Fatalf("peer versions in status: %+v", peer0)
	}
	assertPeerPresence(t, a, b, "agent:claude-code @ ana", "")
}

func TestCursorPresenceAndMemberRenameRelayBetweenPeers(t *testing.T) {
	a, b := newInstance(t, "Ana"), newInstance(t, "Bruno")
	call(t, a, map[string]any{"t": "team.create", "name": "Estúdio"})
	var inv struct {
		Link string `json:"link"`
	}
	_ = json.Unmarshal(call(t, a, map[string]any{"t": "invite.create", "ttlSecs": 600}), &inv)
	call(t, b, map[string]any{"t": "join", "link": inv.Link})
	eventually(t, "team peers connected", func() bool {
		s, _ := peerState(t, a)
		return s == "direct"
	})
	if err := a.team.Share("shared"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "status reflects shared workspace", func() bool {
		return a.team.canSendCursor("shared")
	})

	var mu sync.Mutex
	var cursors []map[string]any
	stop := b.team.OnMessage(func(msg string) {
		var m map[string]any
		if json.Unmarshal([]byte(msg), &m) == nil && m["type"] == "cursor" {
			mu.Lock()
			cursors = append(cursors, m)
			mu.Unlock()
		}
	})
	defer stop()

	// Unshared private workspace must not leak cursor updates.
	a.team.SendCursor("private-doc", "p1", 10, 20, false)
	// Shared workspace cursor arrives on B without entering agent PresenceHub.
	a.team.SendCursor("shared", "p1", 120.5, 340.2, false)
	eventually(t, "remote cursor received with member name", func() bool {
		mu.Lock()
		defer mu.Unlock()
		for _, c := range cursors {
			if c["workspaceId"] == "shared" && c["pageId"] == "p1" && c["name"] == "Ana" && c["x"] == 120.5 && c["y"] == 340.2 {
				return true
			}
		}
		return false
	})
	if got := b.store.Presence.Recent(); len(got) != 0 {
		t.Fatalf("cursor leaked into agent presence hub: %+v", got)
	}
	mu.Lock()
	for _, c := range cursors {
		if c["workspaceId"] == "private-doc" {
			mu.Unlock()
			t.Fatalf("cursor leaked for unshared workspace: %+v", c)
		}
	}
	mu.Unlock()

	// Renaming Ana propagates to B's status and future cursor events.
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := a.team.SetName(ctx, "Ana Paula"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "B sees Ana Paula in team members", func() bool {
		st := teamStatus(t, b)
		teamObj, _ := st["team"].(map[string]any)
		members, _ := teamObj["members"].([]any)
		for _, m := range members {
			if mm, ok := m.(map[string]any); ok && mm["name"] == "Ana Paula" {
				return true
			}
		}
		return false
	})

	a.team.SendCursor("shared", "p1", 42, 84, false)
	eventually(t, "remote cursor carries renamed member name", func() bool {
		mu.Lock()
		defer mu.Unlock()
		for _, c := range cursors {
			if c["name"] == "Ana Paula" && c["x"] == 42.0 && c["y"] == 84.0 {
				return true
			}
		}
		return false
	})

	a.team.SendCursor("shared", "", 0, 0, true)
	eventually(t, "remote cursor left received", func() bool {
		mu.Lock()
		defer mu.Unlock()
		for _, c := range cursors {
			if c["workspaceId"] == "shared" && c["left"] == true {
				return true
			}
		}
		return false
	})
}
