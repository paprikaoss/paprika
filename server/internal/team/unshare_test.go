package team

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/server"
)

func TestUnshareStopsSyncAndReshareResumes(t *testing.T) {
	a, b := newInstance(t, "Ana"), newInstance(t, "Bruno")
	call(t, a, map[string]any{"t": "team.create", "name": "Estúdio Norte"})
	var inv struct {
		Link string `json:"link"`
	}
	_ = json.Unmarshal(call(t, a, map[string]any{"t": "invite.create", "ttlSecs": 600}), &inv)
	call(t, b, map[string]any{"t": "join", "link": inv.Link})

	if _, err := a.store.Apply(ops(t, `[{"op":"create","node":{"type":"frame","id":"card","width":120,"height":80,"fill":"#ffffff"}}]`), "user", "card"); err != nil {
		t.Fatal(err)
	}
	docID := a.store.DocID()
	if err := a.team.Share(docID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "B gets the shared workspace", func() bool {
		return core.GetNode(b.store.Doc(), "card") != nil
	})

	if err := a.team.Unshare(docID); err != nil {
		t.Fatalf("unshare: %v", err)
	}
	eventually(t, "B drops docID from shared status", func() bool {
		var st struct {
			Docs []struct{ ID string } `json:"docs"`
		}
		_ = json.Unmarshal(call(t, b, map[string]any{"t": "status"}), &st)
		return len(st.Docs) == 0
	})

	// Local edit while unshared stays local on A (and B keeps its copy untouched).
	if _, err := a.store.Apply(ops(t, `[{"op":"update","id":"card","props":{"fill":"#112233"}}]`), "user", "local-only"); err != nil {
		t.Fatal(err)
	}
	a.team.Flush()
	if got := b.store.Doc().Obj("nodes").Obj("card").Str("fill"); got != "#ffffff" {
		t.Fatalf("unshared edit leaked to B: got %q, want #ffffff", got)
	}

	// Re-sharing pushes the local edit made while unshared and resumes live sync.
	if err := a.team.Share(docID); err != nil {
		t.Fatalf("reshare: %v", err)
	}
	eventually(t, "B receives edit after reshare", func() bool {
		return b.store.Doc().Obj("nodes").Obj("card").Str("fill") == "#112233"
	})
}

func TestOnDemandStartsSidecarOnFirstTeamAction(t *testing.T) {
	bin := sidecarBin(t)
	dir := t.TempDir()
	store, err := server.OpenStore(filepath.Join(dir, "a.db"), server.OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })

	opts := Options{Bin: bin, DataDir: filepath.Join(dir, "team"), Name: "Ana", NoRelay: true, Bind: "127.0.0.1:0"}
	svc := NewDeferred(store, opts, nil)
	t.Cleanup(svc.Close)

	var starts atomic.Int32
	svc.SetOnDemand(func(ctx context.Context) error {
		starts.Add(1)
		return svc.Begin(ctx)
	})

	gin.SetMode(gin.TestMode)
	r := gin.New()
	svc.Routes(r)

	// GET /api/team returns dormant status without launching the sidecar.
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest("GET", "/api/team", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("GET /api/team dormant: %d %s", w.Code, w.Body.String())
	}
	if starts.Load() != 0 {
		t.Fatalf("GET /api/team started sidecar eagerly (%d)", starts.Load())
	}
	var dormant struct {
		Team    any  `json:"team"`
		Started bool `json:"started"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &dormant); err != nil {
		t.Fatal(err)
	}
	if dormant.Team != nil || dormant.Started {
		t.Fatalf("unexpected dormant status: %+v", dormant)
	}

	// POST /api/team starts the sidecar on demand and creates the team.
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest("POST", "/api/team", strings.NewReader(`{"name":"Estúdio Sul"}`)))
	if w.Code != http.StatusOK {
		t.Fatalf("POST /api/team on-demand: %d %s", w.Code, w.Body.String())
	}
	if starts.Load() != 1 {
		t.Fatalf("expected 1 on-demand start, got %d", starts.Load())
	}
	var created struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &created); err != nil || created.Name != "Estúdio Sul" {
		t.Fatalf("create reply: %s (%v)", w.Body.String(), err)
	}
}
