package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func publishSimpleLib(t *testing.T, store *Store, libID, compName string) string {
	t.Helper()
	head, err := store.ReadWorkspace(libID)
	if err != nil {
		t.Fatalf("read library %s: %v", libID, err)
	}
	pageID := head.Doc.Strings("rootIds")[0]
	compID := "comp-" + libID
	ops := []any{
		jsonv.NewObject("op", "create", "parentId", pageID, "node", jsonv.NewObject(
			"id", compID, "type", "frame", "name", compName,
			"width", 100.0, "height", 40.0, "component", true,
		)),
	}
	if _, _, err := store.applyIn(libID, ops, "user", "add component", "", false); err != nil {
		t.Fatalf("add component to %s: %v", libID, err)
	}
	if _, err := store.PublishLibrary(libID, "v1", "user", false); err != nil {
		t.Fatalf("publish library %s: %v", libID, err)
	}
	return compID
}

func TestLibraryProjectScope(t *testing.T) {
	store, _ := openTemp(t)

	projA, err := store.CreateFolder("Project A")
	if err != nil {
		t.Fatal(err)
	}
	projB, err := store.CreateFolder("Project B")
	if err != nil {
		t.Fatal(err)
	}

	wsRoot, err := store.CreateWorkspace("Root WS", "user")
	if err != nil {
		t.Fatal(err)
	}
	wsA, err := store.CreateWorkspaceInFolder("WS A", projA.ID, "user")
	if err != nil {
		t.Fatal(err)
	}
	wsB, err := store.CreateWorkspaceInFolder("WS B", projB.ID, "user")
	if err != nil {
		t.Fatal(err)
	}

	// Reject unknown folder on create.
	if _, err := store.CreateLibraryInFolder("Bad", "", "missing-folder", "user"); !errors.Is(err, ErrNoFolder) {
		t.Fatalf("expected ErrNoFolder, got %v", err)
	}

	libGlobal, err := store.CreateLibrary("Global Kit", "Shared everywhere", "user")
	if err != nil {
		t.Fatal(err)
	}
	libA, err := store.CreateLibraryInFolder("Alpha Kit", "Only Project A", projA.ID, "user")
	if err != nil {
		t.Fatal(err)
	}
	libB, err := store.CreateLibraryInFolder("Beta Kit", "Only Project B", projB.ID, "user")
	if err != nil {
		t.Fatal(err)
	}
	if libGlobal.FolderID != "" || libA.FolderID != projA.ID || libB.FolderID != projB.ID {
		t.Fatalf("unexpected folderIds: global=%q a=%q b=%q", libGlobal.FolderID, libA.FolderID, libB.FolderID)
	}

	compGlobal := publishSimpleLib(t, store, libGlobal.ID, "GlobalButton")
	compA := publishSimpleLib(t, store, libA.ID, "AlphaButton")
	compB := publishSimpleLib(t, store, libB.ID, "BetaButton")

	// ListLibraries("") returns all libraries.
	allLibs, err := store.ListLibraries("", false)
	if err != nil {
		t.Fatal(err)
	}
	if len(allLibs) != 3 {
		t.Fatalf("expected 3 total libraries, got %d", len(allLibs))
	}

	idsOf := func(list []LibraryInfo) map[string]bool {
		m := map[string]bool{}
		for _, l := range list {
			m[l.ID] = true
		}
		return m
	}

	// Workspace-scoped listings.
	rootLibs, err := store.ListLibraries(wsRoot.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if m := idsOf(rootLibs); !m[libGlobal.ID] || m[libA.ID] || m[libB.ID] {
		t.Fatalf("root workspace should see only global library, got %v", m)
	}

	aLibs, err := store.ListLibraries(wsA.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if m := idsOf(aLibs); !m[libGlobal.ID] || !m[libA.ID] || m[libB.ID] {
		t.Fatalf("project A workspace should see global + A, got %v", m)
	}

	// SearchComponents respects scope (even when explicit libraryIds names an out-of-scope library).
	hitsA, err := store.SearchComponents(ComponentSearch{Query: "Button", WorkspaceID: wsA.ID})
	if err != nil {
		t.Fatal(err)
	}
	for _, h := range hitsA {
		if h.LibraryID == libB.ID {
			t.Fatalf("wsA search returned out-of-scope component from libB: %+v", h)
		}
	}
	hitsCross, err := store.SearchComponents(ComponentSearch{Query: "Beta", LibraryIDs: []string{libB.ID}, WorkspaceID: wsA.ID})
	if err != nil {
		t.Fatal(err)
	}
	if len(hitsCross) != 0 {
		t.Fatalf("expected 0 hits when searching libB from wsA, got %d", len(hitsCross))
	}

	// LoadLibrary enforces scope (both dryRun and real).
	if _, err := store.LoadLibrary(wsB.ID, libA.ID, 0, "", true); !errors.Is(err, ErrLibraryOutOfScope) {
		t.Fatalf("expected ErrLibraryOutOfScope for wsB dryRun load of libA, got %v", err)
	}
	if _, err := store.LoadLibrary(wsB.ID, libA.ID, 0, "", false); !errors.Is(err, ErrLibraryOutOfScope) {
		t.Fatalf("expected ErrLibraryOutOfScope for wsB load of libA, got %v", err)
	}
	if _, err := store.LoadLibrary(wsRoot.ID, libA.ID, 0, "", false); !errors.Is(err, ErrLibraryOutOfScope) {
		t.Fatalf("expected ErrLibraryOutOfScope for wsRoot load of libA, got %v", err)
	}
	if _, err := store.bringComponents(wsB.ID, libA.ID, []string{compA}, ""); !errors.Is(err, ErrLibraryOutOfScope) {
		t.Fatalf("expected ErrLibraryOutOfScope for wsB bringComponents of libA, got %v", err)
	}
	// Same project succeeds.
	if _, err := store.LoadLibrary(wsA.ID, libA.ID, 0, "", false); err != nil {
		t.Fatalf("wsA should load libA: %v", err)
	}
	// Global succeeds everywhere.
	if _, err := store.LoadLibrary(wsRoot.ID, libGlobal.ID, 0, "", false); err != nil {
		t.Fatalf("wsRoot should load libGlobal: %v", err)
	}

	// Preserve existing loads when a library moves into a project:
	// libGlobal is already loaded in wsRoot. Move libGlobal into projB.
	if _, err := store.MoveWorkspace(libGlobal.ID, projB.ID, "user"); err != nil {
		t.Fatal(err)
	}
	// wsRoot STILL sees libGlobal (loaded), STILL can bring components & unload.
	rootLibsAfter, err := store.ListLibraries(wsRoot.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if !idsOf(rootLibsAfter)[libGlobal.ID] {
		t.Fatalf("wsRoot should still see already-loaded libGlobal after it moved to projB")
	}
	if _, err := store.bringComponents(wsRoot.ID, libGlobal.ID, []string{compGlobal}, ""); err != nil {
		t.Fatalf("wsRoot should still instantiate already-loaded libGlobal: %v", err)
	}
	// wsA (did NOT have libGlobal loaded) can no longer see or load libGlobal.
	if _, err := store.LoadLibrary(wsA.ID, libGlobal.ID, 0, "", false); !errors.Is(err, ErrLibraryOutOfScope) {
		t.Fatalf("expected ErrLibraryOutOfScope for wsA loading libGlobal now in projB, got %v", err)
	}
	// After wsRoot unloads libGlobal, wsRoot can no longer re-load it.
	un, err := store.UnloadLibrary(wsRoot.ID, libGlobal.ID, "", "user")
	if err != nil {
		t.Fatal(err)
	}
	if !un.Unloaded {
		if _, err := store.UnloadLibrary(wsRoot.ID, libGlobal.ID, un.ConfirmToken, "user"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.LoadLibrary(wsRoot.ID, libGlobal.ID, 0, "", false); !errors.Is(err, ErrLibraryOutOfScope) {
		t.Fatalf("after unloading, wsRoot should be blocked from reloading libGlobal, got %v", err)
	}
	_ = compB
}

func TestMoveToNewLibraryInheritsProject(t *testing.T) {
	store, _ := openTemp(t)

	projA, err := store.CreateFolder("Project A")
	if err != nil {
		t.Fatal(err)
	}
	projB, err := store.CreateFolder("Project B")
	if err != nil {
		t.Fatal(err)
	}
	wsA, err := store.CreateWorkspaceInFolder("WS A", projA.ID, "user")
	if err != nil {
		t.Fatal(err)
	}
	page1 := "p1"
	ops := []any{
		jsonv.NewObject("op", "create", "parentId", nil, "node", jsonv.NewObject(
			"id", page1, "type", "page", "name", "Page 1",
		)),
		jsonv.NewObject("op", "create", "parentId", page1, "node", jsonv.NewObject(
			"id", "c1", "type", "frame", "name", "Card", "width", 120.0, "height", 80.0, "component", true,
		)),
		jsonv.NewObject("op", "create", "parentId", nil, "node", jsonv.NewObject(
			"id", "p2", "type", "page", "name", "Page 2",
		)),
		jsonv.NewObject("op", "create", "parentId", "p2", "node", jsonv.NewObject(
			"id", "c2", "type", "frame", "name", "Badge", "width", 60.0, "height", 24.0, "component", true,
		)),
	}
	if _, _, err := store.applyIn(wsA.ID, ops, "user", "seed components", "", false); err != nil {
		t.Fatal(err)
	}

	// Refuses targeting a different project than the source workspace.
	other := projB.ID
	if _, err := store.MoveToNewLibraryInFolder(wsA.ID, []string{page1}, "Wrong", "", &other, "user"); err == nil {
		t.Fatal("expected error when targeting a different project than source workspace")
	}

	// Default (nil folderID) inherits wsA's project.
	mv1, err := store.MoveToNewLibrary(wsA.ID, []string{page1}, "Inherited Lib", "", "user")
	if err != nil {
		t.Fatalf("MoveToNewLibrary failed: %v", err)
	}
	if mv1.Library.FolderID != projA.ID {
		t.Fatalf("expected inherited folderId %q, got %q", projA.ID, mv1.Library.FolderID)
	}

	// Explicit empty folderID overrides to global.
	global := ""
	mv2, err := store.MoveToNewLibraryInFolder(wsA.ID, []string{"p2"}, "Global Override Lib", "", &global, "user")
	if err != nil {
		t.Fatalf("MoveToNewLibraryInFolder global override failed: %v", err)
	}
	if mv2.Library.FolderID != "" {
		t.Fatalf("expected global folderId \"\", got %q", mv2.Library.FolderID)
	}
}

func TestLibraryProjectScopeHTTPAndMCP(t *testing.T) {
	store, _ := openTemp(t)

	projA, err := store.CreateFolder("Alpha")
	if err != nil {
		t.Fatal(err)
	}
	wsA, err := store.CreateWorkspaceInFolder("Alpha App", projA.ID, "user")
	if err != nil {
		t.Fatal(err)
	}
	wsRoot, err := store.CreateWorkspace("Root App", "user")
	if err != nil {
		t.Fatal(err)
	}

	srv, err := StartHTTP(store, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	doJSON := func(method, path string, body any) (int, []byte) {
		t.Helper()
		var buf bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&buf).Encode(body)
		}
		req, err := http.NewRequest(method, srv.URL+path, &buf)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, b
	}

	// HTTP create library in project A.
	code, body := doJSON(http.MethodPost, "/api/libraries", map[string]any{"name": "Alpha UI", "folderId": projA.ID})
	if code != 201 {
		t.Fatalf("POST /api/libraries expected 201, got %d: %s", code, string(body))
	}
	var created struct {
		Library LibraryInfo `json:"library"`
	}
	if err := json.Unmarshal(body, &created); err != nil {
		t.Fatal(err)
	}
	if created.Library.FolderID != projA.ID {
		t.Fatalf("expected folderId %q, got %q", projA.ID, created.Library.FolderID)
	}
	compID := publishSimpleLib(t, store, created.Library.ID, "AlphaBtn")

	// HTTP load from root workspace -> 403.
	code, body = doJSON(http.MethodPost, "/api/libraries/"+created.Library.ID+"/load", map[string]any{"workspaceId": wsRoot.ID})
	if code != 403 {
		t.Fatalf("expected 403 loading out-of-scope library, got %d: %s", code, string(body))
	}
	// HTTP create instance from root workspace -> 403.
	code, body = doJSON(http.MethodPost, "/api/workspaces/"+wsRoot.ID+"/instances", map[string]any{"componentId": compID, "libraryId": created.Library.ID})
	if code != 403 {
		t.Fatalf("expected 403 creating instance from out-of-scope library, got %d: %s", code, string(body))
	}

	// HTTP move library to global via /api/libraries/:id/folder.
	code, body = doJSON(http.MethodPost, "/api/libraries/"+created.Library.ID+"/folder", map[string]any{"folderId": nil})
	if code != 200 {
		t.Fatalf("expected 200 moving library to global, got %d: %s", code, string(body))
	}
	// Now root workspace can load it.
	code, body = doJSON(http.MethodPost, "/api/libraries/"+created.Library.ID+"/load", map[string]any{"workspaceId": wsRoot.ID})
	if code != 200 {
		t.Fatalf("expected 200 loading global library, got %d: %s", code, string(body))
	}

	// MCP manage_library action "move" + list_libraries all/folderId.
	mcp := NewMCP(store, "agent", nil)
	ctx := context.Background()
	res, err := mcp.runTool(ctx, "manage_library", jsonv.NewObject("action", "move", "libraryId", created.Library.ID, "folderId", projA.ID))
	if err != nil {
		t.Fatalf("MCP manage_library move failed: %v", err)
	}
	if sc := res.Obj("structuredContent"); sc.Str("folderId") != projA.ID {
		t.Fatalf("expected folderId %q, got %q", projA.ID, sc.Str("folderId"))
	}
	resAll, err := mcp.runTool(ctx, "list_libraries", jsonv.NewObject("workspaceId", wsA.ID, "folderId", projA.ID))
	if err != nil {
		t.Fatalf("MCP list_libraries folderId failed: %v", err)
	}
	if len(resAll.Obj("structuredContent").Arr("libraries")) != 1 {
		t.Fatalf("expected 1 library in projA, got %v", resAll)
	}
}
