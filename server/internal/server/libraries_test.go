package server

import (
	"errors"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func newLibrary(t *testing.T, m *MCP, name string) (string, string) {
	t.Helper()
	out := structured(t, m, "create_library", obj("name", name, "description", "Brand controls"))
	return out.Obj("library").Str("id"), out.Str("pageId")
}

func drawLibrary(t *testing.T, m *MCP, lib, page string) {
	t.Helper()
	structured(t, m, "set_tokens", obj("workspaceId", lib, "tokens", obj("accent", "#e5484d", "ink", "#111111", "unused", "#00ff00"), "type", "color"))
	structured(t, m, "create_nodes", obj("workspaceId", lib, "parentId", page, "nodes", []any{
		obj("type", "frame", "id", "btn", "name", "Botão primário", "notes", "Ação principal; uma por tela", "x", 0.0, "y", 0.0, "width", 120.0, "height", 40.0, "fill", "$accent",
			"component", true,
			"componentProps", []any{obj("name", "label", "type", "text", "default", "OK"), obj("name", "size", "type", "variant", "options", []any{"sm", "md"}, "default", "md")},
			"children", []any{obj("type", "text", "id", "lbl", "text", "OK", "color", "$ink", "bind", obj("text", "label"))}),
		obj("type", "frame", "id", "draft", "name", "Rascunho", "x", 0.0, "y", 200.0, "width", 40.0, "height", 40.0, "component", true, "libraryHidden", true),
		obj("type", "frame", "id", "icon", "name", "Icon/Star", "x", 0.0, "y", 300.0, "width", 24.0, "height", 24.0),
	}))
	structured(t, m, "create_nodes", obj("workspaceId", lib, "parentId", page, "nodes", []any{
		obj("type", "frame", "id", "card", "name", "Card", "x", 300.0, "y", 0.0, "width", 240.0, "height", 160.0, "component", true,
			"children", []any{obj("type", "frame", "id", "slotBody", "name", "Body", "slot", "body", "width", 200.0, "height", 80.0)}),
	}))
	structured(t, m, "create_instance", obj("workspaceId", lib, "componentId", "btn", "parentId", "card", "id", "cardBtn"))
}

func hitKeys(o *jsonv.Object) []string {
	keys := []string{}
	for _, h := range o.Arr("components") {
		keys = append(keys, h.(*jsonv.Object).Str("key"))
	}
	return keys
}

func TestLibraryIsListedApartFromWorkspaces(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	lib, page := newLibrary(t, m, "Marca")
	if page == "" {
		t.Fatal("a new library starts with a page")
	}
	for _, v := range structured(t, m, "list_workspaces", obj()).Arr("workspaces") {
		if v.(*jsonv.Object).Str("id") == lib {
			t.Fatal("list_workspaces must not list libraries")
		}
	}
	libs := structured(t, m, "list_libraries", obj()).Arr("libraries")
	if len(libs) != 1 || libs[0].(*jsonv.Object).Str("id") != lib || libs[0].(*jsonv.Object).Str("description") != "Brand controls" {
		t.Fatalf("list_libraries: %s", jsonv.Stringify(libs, ""))
	}
	if got := structured(t, m, "list_libraries", obj("query", "brand")).Arr("libraries"); len(got) != 1 {
		t.Fatalf("query by description: %d", len(got))
	}
	if got := structured(t, m, "list_libraries", obj("query", "icons")).Arr("libraries"); len(got) != 0 {
		t.Fatalf("query should filter: %d", len(got))
	}
	open := structured(t, m, "open_workspace", obj("id", lib))
	if open.Obj("workspace").Str("kind") != "library" {
		t.Fatalf("open_workspace on a library: %s", jsonv.Stringify(open, ""))
	}
}

func TestPublishLibraryVersions(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	lib, page := newLibrary(t, m, "Marca")
	out, isErr := callText(t, m, "publish_library", obj("libraryId", lib))
	if !isErr || !strings.Contains(out, "no shared component yet") {
		t.Fatalf("empty library: %q", out)
	}
	drawLibrary(t, m, lib, page)

	dry := structured(t, m, "publish_library", obj("libraryId", lib, "dryRun", true))
	if dry.Num("version") != 1 || !dry.Bool("dryRun") || len(dry.Obj("summary").Arr("added")) != 2 || dry.Num("components") != 2 {
		t.Fatalf("dry run: %s", jsonv.Stringify(dry, ""))
	}
	if nc := dry.Arr("notComponents"); len(nc) != 1 || nc[0].(*jsonv.Object).Str("key") != "icon" {
		t.Fatalf("notComponents: %s", jsonv.Stringify(nc, ""))
	}
	if v, _ := s.latestVersion(lib); v != nil {
		t.Fatal("dryRun must not publish")
	}

	v1 := structured(t, m, "publish_library", obj("libraryId", lib, "notes", "first"))
	if v1.Num("version") != 1 || v1.Has("notComponents") {
		t.Fatalf("v1: %s", jsonv.Stringify(v1, ""))
	}
	if out, isErr := callText(t, m, "publish_library", obj("libraryId", lib)); !isErr || !strings.Contains(out, "nothing changed") {
		t.Fatalf("republish without changes: %q", out)
	}
	info := structured(t, m, "list_libraries", obj()).Arr("libraries")[0].(*jsonv.Object)
	if info.Num("version") != 1 || info.Bool("unpublishedChanges") || info.Num("components") != 2 {
		t.Fatalf("after v1: %s", jsonv.Stringify(info, ""))
	}

	structured(t, m, "update_nodes", obj("workspaceId", lib, "updates", []any{obj("id", "btn", "props", obj("x", 50.0))}))
	if _, isErr := callText(t, m, "publish_library", obj("libraryId", lib)); !isErr {
		t.Fatal("moving a component on the library canvas is not a change")
	}
	structured(t, m, "update_nodes", obj("workspaceId", lib, "updates", []any{obj("id", "lbl", "props", obj("fontSize", 18.0))}))
	structured(t, m, "set_tokens", obj("workspaceId", lib, "tokens", obj("accent", "#d13438")))
	info = structured(t, m, "list_libraries", obj()).Arr("libraries")[0].(*jsonv.Object)
	if !info.Bool("unpublishedChanges") {
		t.Fatal("an edit leaves unpublished changes")
	}
	v2 := structured(t, m, "publish_library", obj("libraryId", lib))
	sum := v2.Obj("summary")
	changed := sum.Arr("changed")
	if v2.Num("version") != 2 || len(changed) != 2 || changed[0].(*jsonv.Object).Str("key") != "btn" || changed[1].(*jsonv.Object).Str("key") != "card" || len(sum.Arr("added")) != 0 {
		t.Fatalf("v2: %s", jsonv.Stringify(v2, ""))
	}
	if tc := sum.Strings("tokensChanged"); len(tc) != 1 || tc[0] != "accent" {
		t.Fatalf("tokensChanged: %v", tc)
	}

	structured(t, m, "delete_nodes", obj("workspaceId", lib, "ids", []any{"cardBtn", "card"}))
	v3 := structured(t, m, "publish_library", obj("libraryId", lib))
	if rm := v3.Obj("summary").Arr("removed"); len(rm) != 1 || rm[0].(*jsonv.Object).Str("key") != "card" {
		t.Fatalf("v3 removed: %s", jsonv.Stringify(v3, ""))
	}
	versions, err := s.LibraryVersions(lib, 0)
	if err != nil || len(versions) != 3 || versions[2].Notes != "first" {
		t.Fatalf("versions: %+v %v", versions, err)
	}
}

func TestLibrarySnapshotCarriesDependenciesAndUsedTokens(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	lib, page := newLibrary(t, m, "Marca")
	drawLibrary(t, m, lib, page)
	structured(t, m, "publish_library", obj("libraryId", lib))
	snap, v, err := s.versionSnapshot(lib, 0)
	if err != nil || v != 1 {
		t.Fatalf("snapshot: %v v%d", err, v)
	}
	for _, id := range []string{"btn", "lbl", "card", "slotBody", "cardBtn"} {
		if snap.Obj("nodes").Obj(id) == nil {
			t.Errorf("snapshot misses %s", id)
		}
	}
	for _, id := range []string{"draft", "icon", page} {
		if snap.Obj("nodes").Obj(id) != nil {
			t.Errorf("snapshot must not carry %s", id)
		}
	}
	if tk := snap.Obj("tokens"); !tk.Has("accent") || !tk.Has("ink") || tk.Has("unused") {
		t.Fatalf("snapshot tokens: %s", jsonv.Stringify(tk, ""))
	}
	if meta := snap.Obj("tokenMeta"); meta == nil || meta.Obj("accent").Str("type") != "color" {
		t.Fatalf("snapshot tokenMeta: %v", meta)
	}
}

func TestSearchAndGetComponent(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	lib, page := newLibrary(t, m, "Marca")
	drawLibrary(t, m, lib, page)
	if got := hitKeys(structured(t, m, "search_components", obj("query", "botao"))); len(got) != 0 {
		t.Fatalf("unpublished components are not found in libraries: %v", got)
	}
	structured(t, m, "publish_library", obj("libraryId", lib))

	got := structured(t, m, "search_components", obj("query", "BOTAO prim"))
	if keys := hitKeys(got); len(keys) != 1 || keys[0] != "btn" {
		t.Fatalf("accent and case insensitive prefix search: %v", keys)
	}
	h := got.Arr("components")[0].(*jsonv.Object)
	if h.Str("source") != "library" || h.Str("libraryId") != lib || h.Num("version") != 1 || h.Bool("loaded") || !strings.Contains(h.Str("link"), "node=btn") {
		t.Fatalf("hit: %s", jsonv.Stringify(h, ""))
	}
	if keys := hitKeys(structured(t, m, "search_components", obj("query", "sm"))); len(keys) != 1 || keys[0] != "btn" {
		t.Fatalf("variant options are searchable: %v", keys)
	}
	if keys := hitKeys(structured(t, m, "search_components", obj("query", "body"))); len(keys) != 1 || keys[0] != "card" {
		t.Fatalf("slots are searchable: %v", keys)
	}
	if keys := hitKeys(structured(t, m, "search_components", obj("query", "uma tela"))); len(keys) != 1 || keys[0] != "btn" {
		t.Fatalf("notes are searchable: %v", keys)
	}
	if keys := hitKeys(structured(t, m, "search_components", obj())); len(keys) != 2 {
		t.Fatalf("no query lists everything: %v", keys)
	}
	if keys := hitKeys(structured(t, m, "search_components", obj("query", "rascunho"))); len(keys) != 0 {
		t.Fatalf("libraryHidden stays private: %v", keys)
	}

	structured(t, m, "create_nodes", obj("nodes", []any{obj("type", "frame", "id", "localBtn", "name", "Botão local", "component", true, "width", 10.0, "height", 10.0)}))
	local := structured(t, m, "search_components", obj("query", "botao"))
	if keys := hitKeys(local); len(keys) != 2 || keys[0] != "localBtn" || local.Arr("components")[0].(*jsonv.Object).Str("source") != "local" {
		t.Fatalf("local first: %v", keys)
	}
	if keys := hitKeys(structured(t, m, "search_components", obj("query", "botao", "includeLocal", false))); len(keys) != 1 {
		t.Fatalf("includeLocal false: %v", keys)
	}
	if keys := hitKeys(structured(t, m, "search_components", obj("query", "botao", "libraryIds", []any{"other"}))); len(keys) != 0 {
		t.Fatalf("libraryIds filter: %v", keys)
	}

	card := structured(t, m, "get_component", obj("libraryId", lib, "key", "card"))
	if deps := card.Strings("dependencies"); len(deps) != 1 || deps[0] != "btn" {
		t.Fatalf("dependencies: %v", deps)
	}
	if slots := card.Strings("slots"); len(slots) != 1 || slots[0] != "body" {
		t.Fatalf("slots: %v", slots)
	}
	btn := structured(t, m, "get_component", obj("libraryId", lib, "key", "btn"))
	if !btn.Bool("published") || btn.Num("version") != 1 || btn.Obj("tokenValues").Str("accent") != "#e5484d" || btn.Str("pageId") != page {
		t.Fatalf("btn: %s", jsonv.Stringify(btn, ""))
	}
	if props := btn.Arr("props"); len(props) != 2 || props[1].(*jsonv.Object).Strings("options")[0] != "sm" {
		t.Fatalf("props: %s", jsonv.Stringify(props, ""))
	}
	if kids := btn.Obj("tree").Arr("children"); len(kids) != 1 || kids[0].(*jsonv.Object).Str("text") != "OK" {
		t.Fatalf("tree: %s", jsonv.Stringify(btn.Obj("tree"), ""))
	}
	structured(t, m, "set_tokens", obj("workspaceId", lib, "tokens", obj("accent", "#000000")))
	if structured(t, m, "get_component", obj("libraryId", lib, "key", "btn")).Obj("tokenValues").Str("accent") != "#e5484d" {
		t.Fatal("get_component reads the published version, not the live library")
	}
	if out, isErr := callText(t, m, "get_component", obj("libraryId", lib, "key", "nope")); !isErr || !strings.Contains(out, "search_components") {
		t.Fatalf("missing key: %q", out)
	}
	if out, isErr := callText(t, m, "get_component", obj("libraryId", lib, "key", "btn", "version", 9.0)); !isErr || !strings.Contains(out, "no version 9") {
		t.Fatalf("missing version: %q", out)
	}
	ws := s.DocID()
	if out, isErr := callText(t, m, "get_component", obj("libraryId", ws, "key", "localBtn")); !isErr || !strings.Contains(out, "not a library") {
		t.Fatalf("a workspace is not a library: %q", out)
	}
}

func TestUnpublishedComponentIsReadLive(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	lib, page := newLibrary(t, m, "Marca")
	drawLibrary(t, m, lib, page)
	got := structured(t, m, "get_component", obj("libraryId", lib, "key", "btn"))
	if got.Bool("published") || got.Num("version") != 0 {
		t.Fatalf("unpublished: %s", jsonv.Stringify(got, ""))
	}
}

func TestDeleteLibrary(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	lib, page := newLibrary(t, m, "Marca")
	drawLibrary(t, m, lib, page)
	structured(t, m, "publish_library", obj("libraryId", lib))
	ws := s.DocID()
	if _, err := s.DB().Exec(`INSERT INTO library_loads(doc_id, library_id, version, loaded_at) VALUES(?,?,1,0)`, ws, lib); err != nil {
		t.Fatal(err)
	}
	_, err := s.DeleteWorkspace(lib, "user")
	var inUse *LibraryInUseError
	if !errors.As(err, &inUse) || len(inUse.Users) != 1 || inUse.Users[0].ID != ws {
		t.Fatalf("loaded library: %v", err)
	}
	if _, err := s.DB().Exec(`DELETE FROM library_loads`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DeleteWorkspace(lib, "user"); err != nil {
		t.Fatalf("a library is never the last workspace: %v", err)
	}
	var n int
	if err := s.DB().QueryRow(`SELECT COUNT(*) FROM library_versions`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("versions go with the library: %d %v", n, err)
	}
	if _, err := s.DeleteWorkspace(ws, "user"); !errors.Is(err, ErrLastWorkspace) {
		t.Fatalf("the only workspace still cannot be deleted: %v", err)
	}
}

func TestLibraryCannotBeTheLastWorkspaceStanding(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	lib, _ := newLibrary(t, m, "Marca")
	ws := s.DocID()
	structured(t, m, "open_workspace", obj("id", lib))
	if _, err := s.DeleteWorkspace(ws, "user"); !errors.Is(err, ErrLastWorkspace) {
		t.Fatalf("deleting the only workspace while a library is open: %v", err)
	}
	active, err := s.DeleteWorkspace(lib, "user")
	if err != nil || active != ws {
		t.Fatalf("deleting the open library falls back to the workspace: %q %v", active, err)
	}
}

func TestLibrariesHTTP(t *testing.T) {
	s, _ := openTemp(t)
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	status, body, _ := httpDo(t, srv, "POST", "/api/libraries", nil, `{"name":"Marca","description":"Controles"}`)
	if status != 201 || !strings.Contains(body, `"description":"Controles"`) {
		t.Fatalf("create: %d %s", status, body)
	}
	created, err := jsonv.Parse([]byte(body))
	if err != nil {
		t.Fatal(err)
	}
	id := created.(*jsonv.Object).Obj("library").Str("id")
	status, body, _ = httpDo(t, srv, "GET", "/api/libraries", nil, "")
	if status != 200 || !strings.Contains(body, id) || !strings.Contains(body, `"description":"Controles"`) {
		t.Fatalf("list: %d %s", status, body)
	}
	status, body, _ = httpDo(t, srv, "GET", "/api/workspaces", nil, "")
	if status != 200 || strings.Contains(body, id) {
		t.Fatalf("workspaces must not list the library: %s", body)
	}
	if status, _, _ = httpDo(t, srv, "GET", "/api/libraries?workspaceId=missing", nil, ""); status != 404 {
		t.Fatalf("missing workspace: %d", status)
	}
	if status, _, _ = httpDo(t, srv, "PUT", "/api/libraries", nil, ""); status != 405 {
		t.Fatalf("method: %d", status)
	}
	if status, body, _ = httpDo(t, srv, "POST", "/api/workspaces/"+id+"/open", nil, ""); status != 200 {
		t.Fatalf("open a library: %d %s", status, body)
	}
}

func TestPublishLibraryHTTP(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	lib, page := newLibrary(t, m, "Marca")
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	status, body, _ := httpDo(t, srv, "GET", "/api/libraries/"+lib+"/publish", nil, "")
	if status != 200 || !strings.Contains(body, `"ready":false`) || !strings.Contains(body, `"added":[]`) {
		t.Fatalf("preview of an empty library: %d %s", status, body)
	}
	if status, body, _ = httpDo(t, srv, "POST", "/api/libraries/"+lib+"/publish", nil, `{}`); status != 409 {
		t.Fatalf("publish an empty library: %d %s", status, body)
	}
	drawLibrary(t, m, lib, page)
	status, body, _ = httpDo(t, srv, "GET", "/api/libraries/"+lib+"/publish", nil, "")
	if status != 200 || !strings.Contains(body, `"ready":true`) || !strings.Contains(body, `"version":1`) || !strings.Contains(body, `"Botão primário"`) {
		t.Fatalf("preview: %d %s", status, body)
	}
	status, body, _ = httpDo(t, srv, "POST", "/api/libraries/"+lib+"/publish", nil, `{"notes":"Primeira"}`)
	if status != 200 || !strings.Contains(body, `"version":1`) || !strings.Contains(body, `"dryRun":false`) {
		t.Fatalf("publish: %d %s", status, body)
	}
	if status, body, _ = httpDo(t, srv, "POST", "/api/libraries/"+lib+"/publish", nil, `{}`); status != 409 || !strings.Contains(body, "nothing changed") {
		t.Fatalf("publish again with no change: %d %s", status, body)
	}
	if status, body, _ = httpDo(t, srv, "POST", "/api/libraries/"+lib+"/publish", nil, `{"notes":`+strings.Repeat(`"x`, 1)+strings.Repeat("x", 600)+`"}`); status != 400 {
		t.Fatalf("notes over 500: %d %s", status, body)
	}
	vs, err := s.LibraryVersions(lib, 5)
	if err != nil || len(vs) != 1 || vs[0].Notes != "Primeira" {
		t.Fatalf("versions: %v %+v", err, vs)
	}
	if status, _, _ = httpDo(t, srv, "GET", "/api/libraries/missing/publish", nil, ""); status != 404 {
		t.Fatalf("missing library: %d", status)
	}
	ws := structured(t, m, "create_workspace", obj("name", "App")).Obj("workspace").Str("id")
	if status, _, _ = httpDo(t, srv, "POST", "/api/libraries/"+ws+"/publish", nil, `{}`); status != 400 {
		t.Fatalf("publish a workspace: %d", status)
	}
}

func TestLoadSearchAndInstanceHTTP(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	lib, page := newLibrary(t, m, "Marca")
	drawLibrary(t, m, lib, page)
	if _, err := s.PublishLibrary(lib, "", "t", false); err != nil {
		t.Fatal(err)
	}
	ws := structured(t, m, "create_workspace", obj("name", "App", "page", true)).Obj("workspace").Str("id")
	structured(t, m, "set_tokens", obj("workspaceId", ws, "tokens", obj("accent", "#000000"), "type", "color"))
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	status, body, _ := httpDo(t, srv, "GET", "/api/libraries/"+lib+"/load?workspaceId="+ws, nil, "")
	if status != 200 || !strings.Contains(body, `"dryRun":true`) || !strings.Contains(body, `"token":"accent"`) || !strings.Contains(body, `"loaded":false`) {
		t.Fatalf("load preview: %d %s", status, body)
	}
	if status, body, _ = httpDo(t, srv, "POST", "/api/libraries/"+lib+"/load", nil, `{"workspaceId":"`+ws+`","onConflict":"sideways"}`); status != 400 {
		t.Fatalf("bad onConflict: %d %s", status, body)
	}
	status, body, _ = httpDo(t, srv, "POST", "/api/libraries/"+lib+"/load", nil, `{"workspaceId":"`+ws+`","onConflict":"prefix"}`)
	if status != 200 || !strings.Contains(body, `"onConflict":"prefix"`) || !strings.Contains(body, `"loaded":true`) {
		t.Fatalf("load: %d %s", status, body)
	}
	if status, _, _ = httpDo(t, srv, "POST", "/api/libraries/"+lib+"/load", nil, `{"workspaceId":"`+lib+`"}`); status != 409 {
		t.Fatalf("a library loading itself: %d", status)
	}

	status, body, _ = httpDo(t, srv, "GET", "/api/components?workspaceId="+ws+"&q=botao", nil, "")
	if status != 200 || !strings.Contains(body, `"key":"btn"`) || !strings.Contains(body, `"libraryId":"`+lib+`"`) || strings.Contains(body, `"key":"draft"`) {
		t.Fatalf("search: %d %s", status, body)
	}
	if status, _, _ = httpDo(t, srv, "GET", "/api/components?workspaceId=missing", nil, ""); status != 404 {
		t.Fatalf("search in a missing workspace: %d", status)
	}

	status, body, _ = httpDo(t, srv, "POST", "/api/workspaces/"+ws+"/instances", nil, `{"libraryId":"`+lib+`","componentId":"btn","x":40,"y":60}`)
	if status != 201 {
		t.Fatalf("instance: %d %s", status, body)
	}
	head, err := s.ReadWorkspace(ws)
	if err != nil {
		t.Fatal(err)
	}
	if v, ok := core.Tokens(head.Doc).Get("marca.accent"); !ok || v != "#e5484d" {
		t.Fatalf("the remembered prefix policy should bring the library token as marca.accent: %v %v", v, ok)
	}
	if v, _ := core.Tokens(head.Doc).Get("accent"); v != "#000000" {
		t.Fatalf("the local token must stay: %v", v)
	}
	var inst *core.Node
	for _, id := range core.FirstPage(head.Doc).Strings("children") {
		if n := core.GetNode(head.Doc, id); n != nil && n.Str("instanceOf") == libCopyID(lib, "btn") {
			inst = n
		}
	}
	if inst == nil || inst.Num("x") != 40 || inst.Num("y") != 60 {
		t.Fatalf("instance on the first page at 40,60: %v", inst)
	}
	if status, body, _ = httpDo(t, srv, "POST", "/api/workspaces/"+ws+"/instances", nil, `{"libraryId":"`+lib+`","componentId":"nope"}`); status != 422 || !strings.Contains(body, "search_components") {
		t.Fatalf("unknown component: %d %s", status, body)
	}
}

func TestLibraryUpdatesHTTP(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	lib, page := newLibrary(t, m, "Marca")
	drawLibrary(t, m, lib, page)
	if _, err := s.PublishLibrary(lib, "", "t", false); err != nil {
		t.Fatal(err)
	}
	ws := structured(t, m, "create_workspace", obj("name", "App", "page", true)).Obj("workspace").Str("id")
	structured(t, m, "create_instance", obj("workspaceId", ws, "libraryId", lib, "componentId", "btn", "id", "pay"))
	structured(t, m, "update_nodes", obj("workspaceId", lib, "updates", []any{obj("id", "btn", "props", obj("radius", 10.0))}))
	if _, err := s.PublishLibrary(lib, "Botão mais redondo.", "t", false); err != nil {
		t.Fatal(err)
	}
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	path := "/api/workspaces/" + ws + "/library-updates"

	status, body, _ := httpDo(t, srv, "GET", path, nil, "")
	for _, want := range []string{`"available":true`, `"current":1`, `"latest":2`, `"instances":1`, `"key":"btn"`, `"notes":"Botão mais redondo."`, `"lostOverrides":[]`} {
		if status != 200 || !strings.Contains(body, want) {
			t.Fatalf("updates should hold %s: %d %s", want, status, body)
		}
	}
	if status, body, _ = httpDo(t, srv, "POST", path+"/"+lib, nil, `{"skip":true}`); status != 200 || !strings.Contains(body, `"skipped":true`) {
		t.Fatalf("skip: %d %s", status, body)
	}
	if status, body, _ = httpDo(t, srv, "GET", path, nil, ""); !strings.Contains(body, `"available":false`) || !strings.Contains(body, `"skipped":2`) {
		t.Fatalf("a skipped version is not available: %d %s", status, body)
	}
	if status, body, _ = httpDo(t, srv, "POST", path+"/"+lib, nil, `{"version":2}`); status != 200 || !strings.Contains(body, `"to":2`) {
		t.Fatalf("update: %d %s", status, body)
	}
	head, err := s.ReadWorkspace(ws)
	if err != nil {
		t.Fatal(err)
	}
	if r := core.GetNode(head.Doc, libCopyID(lib, "btn")).Num("radius"); r != 10 {
		t.Fatalf("the linked copy should take the new radius: %v", r)
	}
	if status, body, _ = httpDo(t, srv, "POST", path+"/"+lib, nil, `{"version":2}`); status != 409 || !strings.Contains(body, "list_libraries") {
		t.Fatalf("the same version again: %d %s", status, body)
	}
	if status, _, _ = httpDo(t, srv, "POST", path+"/"+lib, nil, `{"skip":"yes"}`); status != 400 {
		t.Fatalf("bad body: %d", status)
	}
	if status, _, _ = httpDo(t, srv, "GET", "/api/workspaces/missing/library-updates", nil, ""); status != 404 {
		t.Fatalf("missing workspace: %d", status)
	}
	other := structured(t, m, "create_workspace", obj("name", "Other", "page", true)).Obj("workspace").Str("id")
	if status, body, _ = httpDo(t, srv, "POST", "/api/workspaces/"+other+"/library-updates/"+lib, nil, `{}`); status != 409 || !strings.Contains(body, "not loaded") {
		t.Fatalf("a library that is not loaded: %d %s", status, body)
	}
}

func TestFavoriteLibraryHTTPAndMCP(t *testing.T) {
	s, dbPath := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	lib, _ := newLibrary(t, m, "Marca")
	ws := structured(t, m, "create_workspace", obj("name", "App", "page", true)).Obj("workspace").Str("id")

	info, err := s.LibraryInfo(lib, "")
	if err != nil || info.Favorited {
		t.Fatalf("new library should not be favorited: %+v %v", info, err)
	}

	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	// POST /api/libraries/:id/favorite sets favorited=true and is reflected in GET /api/libraries.
	status, body, _ := httpDo(t, srv, "POST", "/api/libraries/"+lib+"/favorite", map[string]string{"Content-Type": "application/json"}, `{"favorited":true}`)
	if status != 200 || !strings.Contains(body, `"favorited":true`) {
		t.Fatalf("POST favorite: %d %s", status, body)
	}
	status, body, _ = httpDo(t, srv, "GET", "/api/libraries", nil, "")
	if status != 200 || !strings.Contains(body, `"id":"`+lib+`"`) || !strings.Contains(body, `"favorited":true`) {
		t.Fatalf("GET /api/libraries should report favorited=true: %d %s", status, body)
	}

	// DELETE unfavorites; POST without body favorites again; validation errors return 400/404/405.
	status, body, _ = httpDo(t, srv, "DELETE", "/api/libraries/"+lib+"/favorite", nil, "")
	if status != 200 || !strings.Contains(body, `"favorited":false`) {
		t.Fatalf("DELETE favorite: %d %s", status, body)
	}
	status, body, _ = httpDo(t, srv, "POST", "/api/libraries/"+lib+"/favorite", nil, "")
	if status != 200 || !strings.Contains(body, `"favorited":true`) {
		t.Fatalf("POST favorite with empty body: %d %s", status, body)
	}
	if status, _, _ = httpDo(t, srv, "GET", "/api/libraries/"+lib+"/favorite", nil, ""); status != 405 {
		t.Fatalf("GET favorite should be 405: %d", status)
	}
	if status, _, _ = httpDo(t, srv, "POST", "/api/libraries/"+lib+"/favorite", map[string]string{"Content-Type": "application/json"}, `{"favorited":"yes"}`); status != 400 {
		t.Fatalf("bad favorited type should be 400: %d", status)
	}
	if status, _, _ = httpDo(t, srv, "POST", "/api/libraries/"+ws+"/favorite", nil, ""); status != 400 {
		t.Fatalf("workspace id on library favorite route should be 400: %d", status)
	}
	if status, _, _ = httpDo(t, srv, "POST", "/api/libraries/missing/favorite", nil, ""); status != 404 {
		t.Fatalf("missing library should be 404: %d", status)
	}

	// MCP manage_library favorite / unfavorite + list_libraries reports favorited.
	unfav := structured(t, m, "manage_library", obj("action", "unfavorite", "libraryId", lib))
	if unfav.Bool("favorited") || unfav.Obj("library").Bool("favorited") {
		t.Fatalf("MCP unfavorite failed: %v", unfav)
	}
	fav := structured(t, m, "manage_library", obj("action", "favorite", "libraryId", lib))
	if !fav.Bool("favorited") || !fav.Obj("library").Bool("favorited") {
		t.Fatalf("MCP favorite failed: %v", fav)
	}
	listed := structured(t, m, "list_libraries", obj())
	libs := listed.Arr("libraries")
	if len(libs) != 1 || !libs[0].(*jsonv.Object).Bool("favorited") {
		t.Fatalf("list_libraries should report favorited=true: %v", listed)
	}
	if txt, isErr := callText(t, m, "manage_library", obj("action", "favorite", "libraryId", ws)); !isErr || !strings.Contains(txt, "not a library") {
		t.Fatalf("MCP favorite on workspace should fail: %v %s", isErr, txt)
	}
	if txt, isErr := callText(t, m, "manage_library", obj("action", "favorite", "libraryId", lib, "version", 1.0)); !isErr || !strings.Contains(txt, "does not take") {
		t.Fatalf("MCP favorite with version should fail: %v %s", isErr, txt)
	}

	// Persists across store reopen.
	s2, err := OpenStore(dbPath, OpenOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	reopened, err := s2.LibraryInfo(lib, "")
	if err != nil || !reopened.Favorited {
		t.Fatalf("library favorite did not persist across reopen: %+v %v", reopened, err)
	}
}
