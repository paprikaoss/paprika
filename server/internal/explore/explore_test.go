package explore

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/libpkg"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/team"
)

func sidecarBin(t *testing.T) string {
	t.Helper()
	if p := os.Getenv("PAPRIKA_SYNC"); p != "" {
		return p
	}
	for _, prof := range []string{"release", "debug"} {
		p, _ := filepath.Abs(filepath.Join("..", "..", "..", "crates", "sync", "target", prof, team.BinaryName))
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	t.Skip("paprika-sync not built (cargo build in crates/sync, or set PAPRIKA_SYNC)")
	return ""
}

type node struct {
	store *server.Store
	svc   *Service
	log   []string
}

func newNode(t *testing.T, bootstrap []string) *node {
	t.Helper()
	dir := t.TempDir()
	s, err := server.OpenStore(filepath.Join(dir, "p.db"), server.OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	if _, err := server.RecordExploreConsent(s.DB(), "test"); err != nil {
		t.Fatal(err)
	}
	_, key, _ := ed25519.GenerateKey(rand.Reader)
	n := &node{store: s}
	n.svc = &Service{
		DB:        func() *sql.DB { return s.DB() },
		Publisher: func() (ed25519.PrivateKey, []libpkg.Rotation, error) { return key, nil, nil },
		Sidecar:   team.Options{Bin: sidecarBin(t), DataDir: filepath.Join(dir, "explore"), NoRelay: true, Bind: "127.0.0.1:0", Bootstrap: bootstrap},
		Log:       func(m string) { n.log = append(n.log, m) },
	}
	t.Cleanup(n.svc.stop)
	return n
}

func publishLibrary(t *testing.T, s *server.Store) string {
	t.Helper()
	m := server.NewMCP(s, "agent:test", nil)
	call := func(name string, args *jsonv.Object) *jsonv.Object {
		r := m.CallTool(context.Background(), name, args, true)
		if r.Bool("isError") {
			t.Fatalf("%s: %v", name, jsonv.Stringify(r, ""))
		}
		return r.Obj("structuredContent")
	}
	lib := call("create_library", jsonv.NewObject("name", "Marca", "description", "Botões da marca")).Obj("library").Str("id")
	call("create_nodes", jsonv.NewObject("workspaceId", lib, "nodes", []any{
		jsonv.NewObject("type", "frame", "id", "btn", "name", "Botão", "width", 80.0, "height", 32.0, "component", true),
	}))
	if _, err := s.PublishLibrary(lib, "primeira", "user", false); err != nil {
		t.Fatal(err)
	}
	return lib
}

func eventually(t *testing.T, what string, f func() bool) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		if f() {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func TestExploreAnnounceHearAndFetch(t *testing.T) {
	ctx := context.Background()
	pub := newNode(t, nil)
	lib := publishLibrary(t, pub.store)
	if err := server.PublishToExplore(pub.store.DB(), lib, []string{"ui"}, "MIT"); err != nil {
		t.Fatal(err)
	}
	pub.svc.Tick(ctx) // joins the topic, but has nobody to tell yet
	if !pub.svc.Running() {
		t.Fatalf("publisher on the topic: %v", pub.log)
	}

	sub := newNode(t, []string{string(pub.svc.Addr())})
	sub.svc.Tick(ctx)
	eventually(t, "neighbours", func() bool { return sub.svc.Neighbors() > 0 })
	// The publisher's entry was announced on its first tick; the newcomer hears it from its neighbour.
	var entries []server.ExploreEntry
	eventually(t, "the entry on the consumer", func() bool {
		entries, _ = server.ListExploreEntries(sub.store.DB(), time.Now())
		return len(entries) == 1
	})
	e := entries[0]
	if e.Library != lib || e.Name != "Marca" || e.License != "MIT" || e.Ticket == "" || e.Size == 0 || strings.Join(e.Tags, ",") != "ui" {
		t.Fatalf("entry: %+v", e)
	}

	// The package comes by ticket, signed by the key that signed the entry.
	out := filepath.Join(t.TempDir(), "got.paprika-lib")
	if err := sub.svc.Fetch(ctx, e.Ticket, out, libpkg.MaxPackage); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(out)
	p, err := libpkg.Open(raw)
	if err != nil || p.Manifest.Publisher != e.Publisher || p.Manifest.Library.ID != lib {
		t.Fatalf("package: %v %+v", err, p)
	}

	// Turning Explore off leaves the topic at the next tick.
	if err := server.RevokeExploreConsent(sub.store.DB()); err != nil {
		t.Fatal(err)
	}
	sub.svc.Tick(ctx)
	if sub.svc.Running() {
		t.Fatal("off leaves the topic")
	}
	if err := sub.svc.Fetch(ctx, e.Ticket, out, 0); err == nil {
		t.Fatal("nothing is fetched with Explore off")
	}
	if err := server.RevokeExploreConsent(pub.store.DB()); err != nil {
		t.Fatal(err)
	}
	pub.svc.Tick(ctx)
	if pub.svc.Running() {
		t.Fatal("revoking Explore consent leaves the topic")
	}
}

func TestExploreRetriesASidecarThatWillNotStart(t *testing.T) {
	n := newNode(t, nil)
	n.svc.Sidecar.Bin = filepath.Join(t.TempDir(), "missing")
	now := time.Now()
	n.svc.Now = func() time.Time { return now }
	n.svc.Tick(context.Background())
	if n.svc.Running() || n.svc.failures != 1 {
		t.Fatalf("failed once: %d", n.svc.failures)
	}
	n.svc.Tick(context.Background())
	if n.svc.failures != 1 {
		t.Fatal("waits before trying again")
	}
	now = now.Add(31 * time.Second)
	n.svc.Tick(context.Background())
	if n.svc.failures != 2 {
		t.Fatal("tries again after the wait")
	}
}

func TestExploreBlocklistReachesTheSidecar(t *testing.T) {
	ctx := context.Background()
	pub := newNode(t, nil)
	lib := publishLibrary(t, pub.store)
	if err := server.PublishToExplore(pub.store.DB(), lib, nil, "MIT"); err != nil {
		t.Fatal(err)
	}
	pub.svc.Tick(ctx)
	sub := newNode(t, []string{string(pub.svc.Addr())})
	sub.svc.Tick(ctx)
	var entries []server.ExploreEntry
	eventually(t, "the entry on the consumer", func() bool {
		entries, _ = server.ListExploreEntries(sub.store.DB(), time.Now())
		return len(entries) == 1
	})

	// The project's list, offered by default, blocks the publisher.
	_, listKey, _ := ed25519.GenerateKey(rand.Reader)
	listURL := "https://lists.example.org/paprika.json"
	signed, err := server.SignBlocklist(server.Blocklist{Name: "projeto", Issued: time.Now().Unix(),
		Entries: []server.ExploreBlock{{Kind: server.BlockPublisher, Value: entries[0].Publisher, Reason: "teste"}}}, listKey)
	if err != nil {
		t.Fatal(err)
	}
	fetched := 0
	sub.svc.FetchList = func(_ context.Context, url string) ([]byte, error) {
		fetched++
		if url != listURL {
			t.Errorf("fetched %s", url)
		}
		return signed, nil
	}
	sub.svc.DefaultBlocklists = []server.BlocklistSubscription{{URL: listURL, Key: libpkg.PublisherID(listKey.Public().(ed25519.PublicKey))}}
	sub.svc.Tick(ctx)
	if got, _ := server.ListExploreEntries(sub.store.DB(), time.Now()); len(got) != 0 {
		t.Fatalf("blocked entries leave the index: %v", got)
	}
	res, err := sub.svc.side.Call(ctx, map[string]any{"cmd": "entries"})
	if err != nil || strings.Contains(string(res), lib) {
		t.Fatalf("the sidecar dropped it too: %s %v", res, err)
	}
	sub.svc.Tick(ctx)
	if fetched != 1 {
		t.Fatalf("fetched again before a day: %d", fetched)
	}
	// Removed by the person, the default list is not offered again.
	if err := server.UnsubscribeBlocklist(sub.store.DB(), listURL); err != nil {
		t.Fatal(err)
	}
	sub.svc.Tick(ctx)
	if ls, _ := server.ListBlocklists(sub.store.DB()); len(ls) != 0 {
		t.Fatalf("offered again: %v", ls)
	}
}

func TestBootstrapEnv(t *testing.T) {
	old := DefaultBootstrap
	t.Cleanup(func() { DefaultBootstrap = old })
	DefaultBootstrap = []string{"project"}
	for env, want := range map[string]string{"": "project", "a b": "a b", "a default": "a project"} {
		if got := strings.Join(Bootstrap(env), " "); got != want {
			t.Errorf("%q: %q, want %q", env, got, want)
		}
	}
}
