package server

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

// exploreFetcher answers like the sidecar's fetch_blob: tickets name packages.
func exploreFetcher(pkgs map[string][]byte) func(context.Context, string, string, int64) error {
	return func(_ context.Context, ticket, path string, max int64) error {
		raw, ok := pkgs[ticket]
		if !ok {
			return errors.New("no such blob")
		}
		if int64(len(raw)) > max {
			return errors.New("too large")
		}
		return os.WriteFile(path, raw, 0o600)
	}
}

func outsideToolError(t *testing.T, m *MCP, name string, args *jsonv.Object) string {
	t.Helper()
	r, text := callTool(t, m, name, args)
	if r != nil {
		t.Fatalf("%s should fail: %s", name, text)
	}
	return text
}

func TestOutsideToolsAreOffUntilAPersonTurnsThemOn(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	for _, c := range []struct {
		tool string
		args *jsonv.Object
		want string
	}{
		{"search_explore", obj("query", "botão"), "paprika explore consent"},
		{"install_library", obj("exploreId", "pub/lib"), "paprika explore consent"},
		{"follow_library", obj("actor", "@marca@fed.example.org"), "paprika federation consent"},
	} {
		if text := outsideToolError(t, m, c.tool, c.args); !strings.Contains(text, c.want) || !strings.Contains(text, "agents cannot") {
			t.Fatalf("%s off: %s", c.tool, text)
		}
	}

	// Consent alone is not enough when the feature does not run here (locked off by its environment variable).
	if _, err := RecordExploreConsent(s.db, "cli:ana"); err != nil {
		t.Fatal(err)
	}
	if _, err := RecordFederationConsent(s.db, "cli:ana"); err != nil {
		t.Fatal(err)
	}
	if text := outsideToolError(t, m, "search_explore", obj()); !strings.Contains(text, "is off") {
		t.Fatalf("locked: %s", text)
	}
	if text := outsideToolError(t, m, "follow_library", obj("actor", "@marca@fed.example.org")); !strings.Contains(text, "is off") {
		t.Fatalf("locked: %s", text)
	}

	// Revoking turns the tools off again, hooks or not.
	s.SetOutside(Outside{FetchExplore: exploreFetcher(nil), Follow: func(context.Context, string) (FollowedLibrary, int, error) {
		t.Fatal("not called")
		return FollowedLibrary{}, 0, nil
	}})
	structured(t, m, "search_explore", obj())
	if err := RevokeExploreConsent(s.db); err != nil {
		t.Fatal(err)
	}
	if err := RevokeFederationConsent(s.db); err != nil {
		t.Fatal(err)
	}
	outsideToolError(t, m, "search_explore", obj())
	outsideToolError(t, m, "follow_library", obj("actor", "@marca@fed.example.org"))
}

func TestInstallLibraryFromFileIsUntrusted(t *testing.T) {
	src, _ := openTemp(t)
	lib := packagedLibrary(t, src)
	key := newPublisher(t)
	raw, _, err := ExportLibraryPackage(src.db, lib, PackageOptions{}, key)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "marca.paprika-lib"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(ImportDirsEnv, dir)

	dst, _ := openTemp(t)
	m := NewMCP(dst, "agent:test", nil)
	if text := outsideToolError(t, m, "install_library", obj()); !strings.Contains(text, "exactly one") {
		t.Fatal(text)
	}
	elsewhere := filepath.Join(t.TempDir(), "marca.paprika-lib")
	if err := os.WriteFile(elsewhere, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	if text := outsideToolError(t, m, "install_library", obj("file", elsewhere)); !strings.Contains(text, "outside the allowed directories") {
		t.Fatal(text)
	}

	// A file needs neither Explore nor federation: it is the same as paprika lib import.
	out := structured(t, m, "install_library", obj("file", "marca.paprika-lib"))
	if out.Str("libraryId") != lib || !out.Bool("untrusted") || !out.Bool("readOnly") || out.Str("publisher") != publisherOf(key) || out.Str("note") == "" {
		t.Fatalf("install: %v", out)
	}
	if again := structured(t, m, "install_library", obj("file", "marca.paprika-lib")); !again.Bool("unchanged") {
		t.Fatalf("the same version again changes nothing: %v", again)
	}

	libs := structured(t, m, "list_libraries", obj()).Arr("libraries")
	if len(libs) != 1 || !libs[0].(*jsonv.Object).Bool("untrusted") || libs[0].(*jsonv.Object).Obj("origin").Str("source") != SourceFile {
		t.Fatalf("list_libraries marks it: %v", libs)
	}
	hits := structured(t, m, "search_components", obj("query", "Botão")).Arr("components")
	if len(hits) != 1 {
		t.Fatalf("search_components: %v", hits)
	}
	hit := hits[0].(*jsonv.Object)
	if !hit.Bool("untrusted") || hit.Str("origin") != SourceFile {
		t.Fatalf("search_components marks it: %v", hit)
	}
	comp := structured(t, m, "get_component", obj("libraryId", lib, "key", hit.Str("key")))
	if !comp.Bool("untrusted") || comp.Str("origin") != SourceFile {
		t.Fatalf("get_component marks it: %v", comp)
	}

	// A local library is not marked.
	local := packagedLibrary(t, dst)
	comp = structured(t, m, "get_component", obj("libraryId", local, "key", hit.Str("key")))
	if comp.Has("untrusted") || comp.Has("origin") {
		t.Fatalf("a local library is trusted: %v", comp)
	}

	// A new key is a person's decision.
	other, _, _ := ExportLibraryPackage(src.db, lib, PackageOptions{}, newPublisher(t))
	if err := os.WriteFile(filepath.Join(dir, "other.paprika-lib"), other, 0o600); err != nil {
		t.Fatal(err)
	}
	if text := outsideToolError(t, m, "install_library", obj("file", "other.paprika-lib")); !strings.Contains(text, "--accept-new-key") {
		t.Fatalf("key change: %s", text)
	}
	if err := os.WriteFile(filepath.Join(dir, "junk.paprika-lib"), []byte("not a zip"), 0o600); err != nil {
		t.Fatal(err)
	}
	if text := outsideToolError(t, m, "install_library", obj("file", "junk.paprika-lib")); !strings.Contains(text, "not a Paprika library package") {
		t.Fatalf("junk: %s", text)
	}
}

func TestInstallLibraryFromExplore(t *testing.T) {
	src, _ := openTemp(t)
	lib := packagedLibrary(t, src)
	key := newPublisher(t)
	now := time.Now()
	if err := PublishToExplore(src.db, lib, []string{"ui"}, "MIT"); err != nil {
		t.Fatal(err)
	}
	pkg, _, err := ExportLibraryPackage(src.db, lib, PackageOptions{}, key)
	if err != nil {
		t.Fatal(err)
	}
	entry, e, err := BuildExploreEntry(src.db, lib, ExploreSource{Ticket: "good", Size: int64(len(pkg))}, key, now)
	if err != nil {
		t.Fatal(err)
	}

	dst, _ := openTemp(t)
	if _, err := RecordExploreConsent(dst.db, "cli:ana"); err != nil {
		t.Fatal(err)
	}
	if kept, err := StoreExploreEntry(dst.db, entry, now); err != nil || !kept {
		t.Fatalf("store: %v %v", kept, err)
	}
	// Another library signed by another key, served under the ticket of this entry.
	impostor, _, _ := ExportLibraryPackage(src.db, packagedLibrary(t, src), PackageOptions{}, newPublisher(t))
	dst.SetOutside(Outside{FetchExplore: exploreFetcher(map[string][]byte{"good": pkg, "bad": impostor})})
	m := NewMCP(dst, "agent:test", nil)

	res := structured(t, m, "search_explore", obj("query", "marca"))
	entries := res.Arr("entries")
	if len(entries) != 1 || !res.Bool("untrusted") {
		t.Fatalf("search_explore: %v", res)
	}
	got := entries[0].(*jsonv.Object)
	id := got.Str("exploreId")
	if id != e.Publisher+"/"+lib || !got.Bool("untrusted") || got.Has("v") || got.Str("name") != "Marca" {
		t.Fatalf("entry: %v", got)
	}
	if text := outsideToolError(t, m, "install_library", obj("exploreId", "nope")); !strings.Contains(text, "<publisher>/<library>") {
		t.Fatal(text)
	}
	if text := outsideToolError(t, m, "install_library", obj("exploreId", e.Publisher+"/other")); !strings.Contains(text, "no live Explore entry") {
		t.Fatal(text)
	}

	out := structured(t, m, "install_library", obj("exploreId", id))
	if out.Str("libraryId") != lib || !out.Bool("untrusted") || out.Num("version") != 1 {
		t.Fatalf("install: %v", out)
	}
	info, err := dst.LibraryInfo(lib, "")
	if err != nil || info.Origin == nil || info.Origin.Source != "explore:"+id || !info.Untrusted {
		t.Fatalf("origin: %+v %v", info, err)
	}

	// The package must be the one the entry announced.
	bad, _, _ := BuildExploreEntry(src.db, lib, ExploreSource{Ticket: "bad"}, key, now.Add(time.Second))
	if kept, err := StoreExploreEntry(dst.db, bad, now.Add(time.Second)); err != nil || !kept {
		t.Fatalf("store: %v %v", kept, err)
	}
	if text := outsideToolError(t, m, "install_library", obj("exploreId", id)); !strings.Contains(text, "refused") {
		t.Fatalf("impostor: %s", text)
	}
}

func TestFollowLibraryTool(t *testing.T) {
	s, _ := openTemp(t)
	if _, err := RecordFederationConsent(s.db, "cli:ana"); err != nil {
		t.Fatal(err)
	}
	var asked string
	s.SetOutside(Outside{Follow: func(_ context.Context, acct string) (FollowedLibrary, int, error) {
		asked = acct
		if acct == "@fail@fed.example.org" {
			return FollowedLibrary{}, 0, errors.New("no actor")
		}
		return FollowedLibrary{Actor: "https://fed.example.org/fed/libraries/marca", Acct: acct, State: "accepted", LibraryID: "lib1", LastVersion: 2}, 2, nil
	}})
	m := NewMCP(s, "agent:test", nil)
	out := structured(t, m, "follow_library", obj("actor", "@marca@fed.example.org"))
	if asked != "@marca@fed.example.org" || !out.Bool("untrusted") || out.Num("newVersions") != 2 || out.Obj("following").Str("libraryId") != "lib1" || !strings.Contains(out.Str("next"), "manage_library") {
		t.Fatalf("follow: %v", out)
	}
	if text := outsideToolError(t, m, "follow_library", obj("actor", "@fail@fed.example.org")); !strings.Contains(text, "no actor") {
		t.Fatal(text)
	}
}
