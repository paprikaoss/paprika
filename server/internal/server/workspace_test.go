package server

import (
	"database/sql"
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestWorkspacesListOpenCreate(t *testing.T) {
	s, _ := openTemp(t)
	first := s.DocID()
	createRect(t, s, "a")

	created, err := s.CreateWorkspace("  Landing  ", "user")
	if err != nil {
		t.Fatal(err)
	}
	if created.Name != "Landing" || created.Active || created.Nodes != 0 {
		t.Fatalf("created = %+v", created)
	}
	if blank, _ := s.CreateWorkspace(" ", "user"); blank.Name != "Untitled" {
		t.Fatalf("blank name = %q", blank.Name)
	}
	ws, err := s.ListWorkspaces()
	if err != nil || len(ws) != 3 {
		t.Fatalf("list = %+v, %v", ws, err)
	}
	active := 0
	for _, w := range ws {
		if w.Active {
			active++
			if w.ID != first || w.Nodes != 1 {
				t.Fatalf("active = %+v", w)
			}
		}
	}
	if active != 1 {
		t.Fatalf("%d active workspaces", active)
	}

	var events []ChangeEvent
	s.OnChange(func(e ChangeEvent) { events = append(events, e) })
	opened, err := s.OpenWorkspace(created.ID, "user")
	if err != nil || !opened.Active || s.DocID() != created.ID || s.Doc().Str("name") != "Landing" {
		t.Fatalf("open = %+v, %v (active %s)", opened, err, s.DocID())
	}
	if len(events) != 1 || events[0].Kind != "open" || events[0].Doc.Str("id") != created.ID {
		t.Fatalf("events = %+v", events)
	}
	if s.CanUndo() {
		t.Fatal("the new workspace must not inherit the undo history")
	}
	createRect(t, s, "b")
	if _, err := s.OpenWorkspace(first, "user"); err != nil {
		t.Fatal(err)
	}
	if !s.CanUndo() || s.Doc().Obj("nodes").Has("b") || !s.Doc().Obj("nodes").Has("a") {
		t.Fatal("switching back must restore that workspace's document and history")
	}
	if _, err := s.OpenWorkspace(first, "user"); err != nil || len(events) != 3 {
		t.Fatalf("reopen: %v, %d events", err, len(events))
	}
	if _, err := s.OpenWorkspace("nope", "user"); !errors.Is(err, ErrNoWorkspace) {
		t.Fatalf("unknown id: %v", err)
	}
}

func TestWorkspacesRenameDelete(t *testing.T) {
	s, _ := openTemp(t)
	first := s.DocID()
	if _, err := s.DeleteWorkspace(first, "user"); !errors.Is(err, ErrLastWorkspace) {
		t.Fatalf("delete only workspace: %v", err)
	}
	other, err := s.CreateWorkspace("Outro", "user")
	if err != nil {
		t.Fatal(err)
	}
	got, err := s.RenameWorkspace(other.ID, "  Marca  ", "user")
	if err != nil || got.Name != "Marca" || got.Active {
		t.Fatalf("rename other = %+v, %v", got, err)
	}
	if doc, _, err := LoadDocument(s.DB(), other.ID); err != nil || doc.Str("name") != "Marca" {
		t.Fatalf("stored name: %v", err)
	}
	if _, err := s.RenameWorkspace(other.ID, " ", "user"); err == nil {
		t.Fatal("blank name must fail")
	}
	if _, err := s.RenameWorkspace("nope", "x", "user"); !errors.Is(err, ErrNoWorkspace) {
		t.Fatalf("rename unknown: %v", err)
	}

	before := s.Doc().Str("name")
	if _, err := s.RenameWorkspace(first, "Ativo", "user"); err != nil || s.Doc().Str("name") != "Ativo" || !s.CanUndo() {
		t.Fatalf("rename active: %v (%q)", err, s.Doc().Str("name"))
	}
	if ok, _ := s.Undo("user"); !ok || s.Doc().Str("name") != before {
		t.Fatalf("undo rename: %q", s.Doc().Str("name"))
	}

	createRect(t, s, "a")
	var events []ChangeEvent
	s.OnChange(func(e ChangeEvent) { events = append(events, e) })
	active, err := s.DeleteWorkspace(first, "user")
	if err != nil || active != other.ID || s.DocID() != other.ID {
		t.Fatalf("delete active = %q, %v (active %s)", active, err, s.DocID())
	}
	if len(events) != 1 || events[0].Kind != "open" {
		t.Fatalf("events = %+v", events)
	}
	var n int
	for _, table := range []string{"documents", "nodes", "history"} {
		if err := s.DB().QueryRow(`SELECT COUNT(*) FROM `+table+` WHERE `+map[bool]string{true: "id", false: "doc_id"}[table == "documents"]+` = ?`, first).Scan(&n); err != nil || n != 0 {
			t.Fatalf("%s rows left for deleted doc: %d, %v", table, n, err)
		}
	}
	if _, err := s.DeleteWorkspace(first, "user"); !errors.Is(err, ErrNoWorkspace) {
		t.Fatalf("delete twice: %v", err)
	}
}

func TestWorkspaceCover(t *testing.T) {
	s, _ := openTemp(t)
	id := s.DocID()
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89")
	if ws, _ := s.ListWorkspaces(); ws[0].Cover != nil {
		t.Fatalf("new workspace has a cover: %v", ws[0].Cover)
	}
	if _, err := s.SetCover(id, []byte("<svg xmlns='http://www.w3.org/2000/svg'/>")); !errors.Is(err, ErrBadCover) {
		t.Fatalf("svg cover: %v", err)
	}
	if _, err := s.SetCover(id, make([]byte, MaxCoverBytes+1)); !errors.Is(err, ErrBadCover) {
		t.Fatalf("big cover: %v", err)
	}
	if _, err := s.SetCover("nope", png); !errors.Is(err, ErrNoWorkspace) {
		t.Fatalf("unknown id: %v", err)
	}
	info, err := s.SetCover(id, png)
	if err != nil || info.Cover == nil {
		t.Fatalf("set cover = %+v, %v", info, err)
	}
	data, mime, err := s.Cover(id)
	if err != nil || mime != "image/png" || string(data) != string(png) {
		t.Fatalf("cover = %q %v", mime, err)
	}
	if info, err = s.ClearCover(id); err != nil || info.Cover != nil {
		t.Fatalf("clear = %+v, %v", info, err)
	}
	if _, _, err := s.Cover(id); !errors.Is(err, ErrNoWorkspace) {
		t.Fatalf("cover after clear: %v", err)
	}
	other, _ := s.CreateWorkspace("Outro", "user")
	if _, err := s.SetCover(other.ID, png); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DeleteWorkspace(other.ID, "user"); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := s.DB().QueryRow(`SELECT COUNT(*) FROM covers`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("covers left: %d, %v", n, err)
	}
}

func TestImportWorkspaceKeepsActive(t *testing.T) {
	s, _ := openTemp(t)
	active := s.DocID()
	createRect(t, s, "a")
	doc := func() *jsonv.Object {
		return jsonv.NewObject(
			"format", "paprika/1", "id", "board-doc", "name", "Board EN",
			"rootIds", []any{"a"},
			"nodes", jsonv.NewObject("a", jsonv.NewObject("type", "rect", "id", "a", "parentId", nil, "x", 0.0, "y", 0.0, "width", 10.0, "height", 10.0)),
			"tokens", jsonv.NewObject(),
		)
	}
	info, err := s.ImportWorkspace(doc(), "  Copiado  ", "user")
	if err != nil {
		t.Fatal(err)
	}
	if info.ID != "board-doc" || info.Name != "Copiado" || info.Active || info.Nodes != 1 {
		t.Fatalf("info = %+v", info)
	}
	if s.DocID() != active {
		t.Fatalf("active switched to %s", s.DocID())
	}
	info2, err := s.ImportWorkspace(doc(), "", "user")
	if err != nil {
		t.Fatal(err)
	}
	if info2.ID == "board-doc" || info2.Name != "Board EN" {
		t.Fatalf("copy = %+v", info2)
	}
	loaded, err := s.WorkspaceDocument(info2.ID)
	if err != nil || !loaded.Obj("nodes").Has("a") || loaded.Str("name") != "Board EN" {
		t.Fatalf("copy doc: %v, %+v", err, loaded)
	}
	if _, err := s.ImportWorkspace(jsonv.NewObject("format", "paprika/1"), "", "user"); err == nil || !strings.HasPrefix(err.Error(), "document:") {
		t.Fatalf("invalid doc error: %v", err)
	}
	if ws, _ := s.ListWorkspaces(); len(ws) != 3 {
		t.Fatalf("workspaces = %+v", ws)
	}
}

func TestExportFrameStandalone(t *testing.T) {
	s, _ := openTemp(t)
	apply := func(ops ...any) *core.ApplyResult {
		t.Helper()
		r, err := s.Apply(ops, "test", "setup")
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	apply(jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject(
		"ink", "#111111", "paper", "#fbf8f4", "accent", "$ink", "unused", "#123456",
	)))
	apply(jsonv.NewObject("op", "create", "node", jsonv.NewObject(
		"type", "frame", "id", "comp", "name", "Chip", "component", true, "x", 500.0, "y", 0.0, "width", 60.0, "height", 60.0, "fill", "$ink",
		"children", []any{jsonv.NewObject("type", "rect", "id", "ck", "x", 5.0, "y", 5.0, "width", 20.0, "height", 20.0)},
	)))
	apply(jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "rect", "id", "fora", "x", 900.0, "y", 0.0, "width", 30.0, "height", 30.0)))
	apply(jsonv.NewObject("op", "create", "node", jsonv.NewObject(
		"type", "frame", "id", "board", "name", "Board", "x", 0.0, "y", 0.0, "width", 300.0, "height", 200.0, "fill", "$paper",
		"children", []any{
			jsonv.NewObject("type", "shape", "id", "a", "shape", "rect", "x", 10.0, "y", 10.0, "width", 80.0, "height", 40.0, "fill", "$accent"),
			jsonv.NewObject("type", "shape", "id", "b", "shape", "rect", "x", 150.0, "y", 60.0, "width", 80.0, "height", 40.0, "color", "$ink"),
			jsonv.NewObject("type", "connector", "id", "k-in", "from", jsonv.NewObject("nodeId", "a"), "to", jsonv.NewObject("nodeId", "b")),
			jsonv.NewObject("type", "connector", "id", "k-out", "from", jsonv.NewObject("nodeId", "a"), "to", jsonv.NewObject("nodeId", "fora")),
		},
	)))
	apply(jsonv.NewObject("op", "create", "parentId", "board", "node", jsonv.NewObject("type", "frame", "id", "inst", "instanceOf", "comp", "x", 20.0, "y", 120.0)))

	text, warnings, err := ExportFrame(s.DB(), s.DocID(), "board")
	if err != nil {
		t.Fatal(err)
	}
	if len(warnings) != 1 || !strings.Contains(warnings[0], `"k-out"`) || !strings.Contains(warnings[0], `"fora"`) {
		t.Fatalf("warnings = %v", warnings)
	}
	v, err := jsonv.Parse([]byte(text))
	if err != nil {
		t.Fatal(err)
	}
	exported := v.(*jsonv.Object)
	if _, err := core.ParseDocument(exported); err != nil {
		t.Fatalf("exported document invalid: %v", err)
	}
	nodes := exported.Obj("nodes")
	for _, id := range []string{"board", "a", "b", "k-in", "comp", "ck", "inst"} {
		if !nodes.Has(id) {
			t.Fatalf("node %q missing from the export (%v)", id, nodes.Keys())
		}
	}
	for _, id := range []string{"fora", "k-out"} {
		if nodes.Has(id) {
			t.Fatalf("node %q must not be in the export", id)
		}
	}
	copies := 0
	for _, id := range nodes.Keys() {
		if nodes.Obj(id).Has("sourceId") {
			copies++
		}
	}
	if copies < 1 {
		t.Fatal("instance copies must come along with the instance")
	}
	if nodes.Obj("board").Has("parentId") && nodes.Obj("board").Str("parentId") != "" {
		if p, _ := nodes.Obj("board").Get("parentId"); p != nil {
			t.Fatalf("the root must be re-parented to null, got %v", p)
		}
	}
	if roots := exported.Strings("rootIds"); len(roots) != 2 || roots[0] != "comp" || roots[1] != "board" {
		t.Fatalf("rootIds = %v (the top level keeps the document's order)", roots)
	}
	if exported.Str("name") != "Board" {
		t.Fatalf("name = %q", exported.Str("name"))
	}
	tk := exported.Obj("tokens")
	for _, name := range []string{"ink", "paper", "accent"} {
		if !tk.Has(name) {
			t.Fatalf("token %q missing", name)
		}
	}
	if tk.Has("unused") {
		t.Fatal("an unreferenced token must not be exported")
	}
	active := s.DocID()
	info, err := s.ImportWorkspace(mustParse(t, text), "", "user")
	if err != nil {
		t.Fatal(err)
	}
	if info.ID == s.DocID() || info.Nodes != nodes.Len() || info.Active {
		t.Fatalf("import = %+v", info)
	}
	if s.DocID() != active {
		t.Fatalf("active switched to %s", s.DocID())
	}
	docB, err := s.WorkspaceDocument(info.ID)
	if err != nil || !docB.Obj("nodes").Has("board") || docB.Obj("nodes").Len() != nodes.Len() {
		t.Fatalf("imported doc: %v, %+v", err, docB)
	}
}

func mustParse(t *testing.T, text string) *jsonv.Object {
	t.Helper()
	v, err := jsonv.Parse([]byte(text))
	if err != nil {
		t.Fatal(err)
	}
	return v.(*jsonv.Object)
}

func TestCreateNodesIgnoresDerivedConnectorFields(t *testing.T) {
	s, _ := openTemp(t)
	createRect(t, s, "a")
	createRect(t, s, "b")
	m := NewMCP(s, "agent:test", nil)
	text, isErr := callText(t, m, "create_nodes", jsonv.NewObject("nodes", []any{
		jsonv.NewObject("type", "connector", "id", "c1",
			"from", jsonv.NewObject("nodeId", "a"), "to", jsonv.NewObject("nodeId", "b"),
			"x", 0.0, "y", 0.0, "width", 77.0, "height", 9.0, "d", "M0 0 L1 1"),
	}))
	if isErr {
		t.Fatalf("create_nodes refused derived fields: %s", text)
	}
	if !strings.Contains(text, `connector "c1"`) || !strings.Contains(text, "were ignored") {
		t.Fatalf("no warning in result: %s", text)
	}
	c1 := s.Doc().Obj("nodes").Obj("c1")
	if c1.Str("d") == "M0 0 L1 1" {
		t.Fatal("the copied d must not be stored (geometry comes from the ends)")
	}
	if c1.Num("width") == 77.0 && c1.Num("height") == 9.0 {
		t.Fatal("the geometry must come from the endpoints, not from the payload")
	}
	_, isErr = callText(t, m, "apply_ops", jsonv.NewObject("ops", []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "connector", "id", "c2", "d", "M0 0 L1 1")),
	}))
	if !isErr {
		t.Fatal("apply_ops must keep refusing derived connector fields")
	}
}

func quotedAfter(text, key string) string {
	i := strings.Index(text, `"`+key+`"`)
	if i < 0 {
		return ""
	}
	colon := strings.Index(text[i:], ":")
	if colon < 0 {
		return ""
	}
	rest := text[i+colon+1:]
	open := strings.Index(rest, `"`)
	if open < 0 {
		return ""
	}
	rest = rest[open+1:]
	end := strings.Index(rest, `"`)
	if end < 0 {
		return ""
	}
	return rest[:end]
}

func TestWorkspaceDeleteNeedsTokenAndLogsOps(t *testing.T) {
	s, _ := openTemp(t)
	first := s.DocID()
	createRect(t, s, "a")
	other, err := s.CreateWorkspace("Outro", "user")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.RenameWorkspace(other.ID, "Outro 2", "agent:claude"); err != nil {
		t.Fatal(err)
	}
	m := NewMCP(s, "agent:claude", nil)

	text, isErr := callText(t, m, "delete_workspace", jsonv.NewObject("id", first))
	if isErr {
		t.Fatalf("first call refused: %s", text)
	}
	flat := strings.Join(strings.Fields(text), "")
	for _, want := range []string{`"needsConfirmation":true`, `"confirmToken":`, `"nodes":1`, `"active":true`, `"undoable":false`} {
		if !strings.Contains(flat, want) {
			t.Fatalf("summary missing %s in %s", want, text)
		}
	}
	if ws, err := s.ListWorkspaces(); err != nil || len(ws) != 2 {
		t.Fatalf("the first call deleted something: %+v %v", ws, err)
	}
	token := quotedAfter(text, "confirmToken")
	if token == "" {
		t.Fatalf("no token in %s", text)
	}
	if text, isErr = callText(t, m, "delete_workspace", jsonv.NewObject("id", other.ID, "confirmToken", token)); !isErr || !strings.Contains(text, "not valid") {
		t.Fatalf("token reused on another workspace: %s %v", text, isErr)
	}
	s.mu.Lock()
	grant := s.deleteGrants[token]
	grant.expiresAt = 1
	s.deleteGrants[token] = grant
	s.mu.Unlock()
	if text, isErr = callText(t, m, "delete_workspace", jsonv.NewObject("id", first, "confirmToken", token)); !isErr || !strings.Contains(text, "expired") {
		t.Fatalf("expired token: %s %v", text, isErr)
	}
	issued, ttl, err := s.IssueDeleteConfirm(first)
	if err != nil || ttl <= 0 {
		t.Fatalf("issue: %v %d", err, ttl)
	}
	if text, isErr = callText(t, m, "delete_workspace", jsonv.NewObject("id", first, "confirmToken", issued)); isErr {
		t.Fatalf("second call: %s", text)
	}
	flat = strings.Join(strings.Fields(text), "")
	if !strings.Contains(flat, `"deleted":"`+first+`"`) || !strings.Contains(flat, `"active":"`+other.ID+`"`) {
		t.Fatalf("delete result: %s", text)
	}
	if err := s.ConsumeDeleteConfirm(first, issued); !errors.Is(err, ErrBadConfirmToken) {
		t.Fatalf("the token was not single-use: %v", err)
	}

	text, isErr = callText(t, m, "list_workspace_ops", jsonv.NewObject("limit", 20.0))
	if isErr {
		t.Fatalf("list_workspace_ops: %s", text)
	}
	flat = strings.Join(strings.Fields(text), "")
	for _, want := range []string{`"op":"delete"`, `"actor":"agent:claude"`, `"op":"rename"`, `"op":"create"`, `"op":"open"`, "Outro2"} {
		if !strings.Contains(flat, want) {
			t.Fatalf("log missing %s in %s", want, text)
		}
	}
	entries, err := s.ListWorkspaceOps(50, first)
	if err != nil || len(entries) == 0 {
		t.Fatalf("entries for the deleted workspace: %+v %v", entries, err)
	}
	last := entries[0]
	if last.Op != "delete" || last.Actor != "agent:claude" {
		t.Fatalf("newest entry = %+v", last)
	}
	summary, ok := last.Detail.(map[string]any)
	if !ok || summary["nodes"] != float64(1) || summary["undoable"] != false {
		t.Fatalf("delete entry lost its summary: %+v", last.Detail)
	}
}

func TestApplyInKeepsTheCanvasAndHistoryApart(t *testing.T) {
	s, _ := openTemp(t)
	active := s.DocID()
	createRect(t, s, "on-a")
	other, err := s.CreateWorkspace("Board", "agent:test")
	if err != nil {
		t.Fatal(err)
	}
	var events []ChangeEvent
	s.OnChange(func(e ChangeEvent) { events = append(events, e) })

	_, head, err := s.ApplyIn(other.ID, []any{obj("op", "create", "node", obj("type", "rect", "id", "on-b"))}, "agent:test", "draw b", "batch-b")
	if err != nil {
		t.Fatal(err)
	}
	if head.ID != other.ID || head.Name != "Board" || head.Version != 1 {
		t.Fatalf("head = %+v", head)
	}
	if s.DocID() != active || !s.Doc().Obj("nodes").Has("on-a") || s.Doc().Obj("nodes").Has("on-b") {
		t.Fatalf("active moved or A changed: %s", s.DocID())
	}
	if len(events) != 0 {
		t.Fatalf("writing another workspace broadcast %d events", len(events))
	}
	b, err := s.ReadWorkspace(other.ID)
	if err != nil || core.GetNode(b.Doc, "on-b") == nil {
		t.Fatalf("B: %+v %v", b, err)
	}
	if _, _, err := s.ApplyIn(other.ID, []any{obj("op", "create", "node", obj("type", "rect", "id", "on-b2"))}, "agent:test", "draw b2", "batch-b"); err != nil {
		t.Fatal(err)
	}
	ok, head, err := s.StepIn(other.ID, "agent:test", false)
	if err != nil || !ok || head.CanUndo || core.GetNode(head.Doc, "on-b") != nil || core.GetNode(head.Doc, "on-b2") != nil {
		t.Fatalf("undo B: ok=%v head=%+v err=%v", ok, head, err)
	}
	if !s.Doc().Obj("nodes").Has("on-a") || !s.CanUndo() || s.DocID() != active {
		t.Fatal("undo in B touched A")
	}
	if _, err := s.OpenWorkspace(other.ID, "user"); err != nil {
		t.Fatal(err)
	}
	if s.CanUndo() || s.Doc().Obj("nodes").Has("on-b") {
		t.Fatal("opening B restored a history the undo already cleared")
	}
	if _, err := s.OpenWorkspace(active, "user"); err != nil || !s.CanUndo() || !s.Doc().Obj("nodes").Has("on-a") {
		t.Fatal("A history did not survive the round trip")
	}
	_, _, err = s.ApplyIn("missing", []any{obj("op", "create", "node", obj("type", "rect", "id", "x"))}, "agent:test", "nope", "")
	if !errors.Is(err, ErrNoWorkspace) {
		t.Fatalf("unknown workspace: %v", err)
	}
	choice := s.WorkspaceChoiceError("missing")
	if !strings.Contains(choice.Error(), active) || !strings.Contains(choice.Error(), `"Board"`) || !strings.Contains(choice.Error(), "Workspaces:") {
		t.Fatalf("choice error: %v", choice)
	}
}

func TestArchiveWorkspace(t *testing.T) {
	s, _ := openTemp(t)
	first := s.DocID()
	if _, err := s.ArchiveWorkspace(first, "user"); !errors.Is(err, ErrArchiveOnly) {
		t.Fatalf("archive only: %v", err)
	}
	other, err := s.CreateWorkspace("Outro", "user")
	if err != nil {
		t.Fatal(err)
	}
	hidden, err := s.ArchiveWorkspace(other.ID, "user")
	if err != nil || !hidden.Archived || hidden.Active {
		t.Fatalf("archive = %+v, %v", hidden, err)
	}
	listed, err := s.ListWorkspaces()
	if err != nil || len(listed) != 1 || listed[0].ID != first || listed[0].Archived {
		t.Fatalf("default list = %+v, %v", listed, err)
	}
	all, err := s.ListWorkspacesFiltered(true, false)
	if err != nil || len(all) != 2 {
		t.Fatalf("include = %+v, %v", all, err)
	}
	only, err := s.ListWorkspacesFiltered(false, true)
	if err != nil || len(only) != 1 || only[0].ID != other.ID || !only[0].Archived {
		t.Fatalf("archived only = %+v, %v", only, err)
	}
	again, err := s.ArchiveWorkspace(other.ID, "user")
	if err != nil || !again.Archived {
		t.Fatalf("archive twice = %+v, %v", again, err)
	}
	back, err := s.UnarchiveWorkspace(other.ID, "user")
	if err != nil || back.Archived {
		t.Fatalf("unarchive = %+v, %v", back, err)
	}
	if _, err := s.UnarchiveWorkspace(other.ID, "user"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ArchiveWorkspace("nope", "user"); !errors.Is(err, ErrNoWorkspace) {
		t.Fatalf("unknown archive: %v", err)
	}

	var events []ChangeEvent
	s.OnChange(func(e ChangeEvent) { events = append(events, e) })
	if _, err := s.OpenWorkspace(other.ID, "user"); err != nil {
		t.Fatal(err)
	}
	moved, err := s.ArchiveWorkspace(other.ID, "user")
	if err != nil || !moved.Archived || s.DocID() != first {
		t.Fatalf("archive active = %+v doc %s err %v", moved, s.DocID(), err)
	}
	if len(events) != 2 || events[1].Kind != "open" || events[1].DocID != first {
		t.Fatalf("events = %+v", events)
	}
	if _, err := s.DeleteWorkspace(first, "user"); !errors.Is(err, ErrLastWorkspace) {
		t.Fatalf("delete last visible while one is archived: %v", err)
	}
	opened, err := s.OpenWorkspace(other.ID, "user")
	if err != nil || opened.Archived || s.DocID() != other.ID {
		t.Fatalf("open archived = %+v doc %s err %v", opened, s.DocID(), err)
	}
	ops, err := s.ListWorkspaceOps(20, other.ID)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]int{}
	for _, op := range ops {
		seen[op.Op]++
	}
	if seen["archive"] < 1 || seen["unarchive"] < 1 {
		t.Fatalf("ops = %+v", ops)
	}

	m := NewMCP(s, "agent:test", nil)
	text, isErr := callText(t, m, "archive_workspace", obj("id", first))
	if isErr || !strings.Contains(text, `"archived": true`) || !strings.Contains(text, `"active": "`+other.ID+`"`) {
		t.Fatalf("mcp archive: %v %q", isErr, text)
	}
	text, isErr = callText(t, m, "list_workspaces", obj())
	if isErr || strings.Contains(text, first) {
		t.Fatalf("list hid nothing: %v %q", isErr, text)
	}
	text, isErr = callText(t, m, "list_workspaces", obj("includeArchived", true))
	if isErr || !strings.Contains(text, first) || !strings.Contains(text, `"archived": true`) {
		t.Fatalf("include: %v %q", isErr, text)
	}
	text, isErr = callText(t, m, "unarchive_workspace", obj("id", first))
	if isErr || !strings.Contains(text, `"archived": false`) {
		t.Fatalf("mcp unarchive: %v %q", isErr, text)
	}
	text, isErr = callText(t, m, "archive_workspace", obj("id", "nope"))
	if !isErr || !strings.Contains(text, "does not exist") {
		t.Fatalf("mcp missing: %v %q", isErr, text)
	}
	if _, err := s.DeleteWorkspace(other.ID, "user"); err != nil {
		t.Fatal(err)
	}
	text, isErr = callText(t, m, "archive_workspace", obj("id", first))
	if !isErr || !strings.Contains(text, "cannot be archived") {
		t.Fatalf("mcp only: %v %q", isErr, text)
	}
}

func TestArchivedColumnMigration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	db, err := sql.Open("sqlite3", "file:"+path+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`
		CREATE TABLE documents (
		  id TEXT PRIMARY KEY, format TEXT NOT NULL, name TEXT NOT NULL, root_ids TEXT NOT NULL,
		  version INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
		);
		CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
		INSERT INTO meta(key, value) VALUES ('schema_version', '1');
		INSERT INTO documents(id, format, name, root_ids, version, created_at, updated_at)
		  VALUES ('old', 'paprika/1', 'Old', '[]', 0, 1, 1);
	`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	s, err := OpenStore(path, OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	ws, err := s.ListWorkspaces()
	if err != nil || len(ws) != 1 || ws[0].ID != "old" || ws[0].Archived || ws[0].Name != "Old" {
		t.Fatalf("migrated = %+v, %v", ws, err)
	}
	latest, err := latestMigration(migrationFiles, goMigrations)
	if err != nil {
		t.Fatal(err)
	}
	var version int64
	if err := s.DB().QueryRow(`SELECT MAX(version_id) FROM goose_db_version WHERE is_applied = 1`).Scan(&version); err != nil || version != latest {
		t.Fatalf("goose version = %d, %v", version, err)
	}
}

func TestCreateWorkspaceMakesAFirstPage(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	for _, c := range []struct {
		page any
		want string
	}{{nil, ""}, {false, ""}, {true, "Page 1"}, {"Characters", "Characters"}} {
		args := obj("name", "Art")
		if c.page != nil {
			args.Set("page", c.page)
		}
		r, text := callTool(t, m, "create_workspace", args)
		if r == nil {
			t.Fatal(text)
		}
		sc := r.Obj("structuredContent")
		head, err := s.ReadWorkspace(sc.Obj("workspace").Str("id"))
		if err != nil {
			t.Fatal(err)
		}
		first := core.FirstPage(head.Doc)
		if c.want == "" {
			if first != nil || sc.Has("pageId") {
				t.Fatalf("%v: %v", c.page, sc)
			}
			continue
		}
		if first == nil || first.Str("name") != c.want || sc.Str("pageId") != first.Str("id") || s.DocID() == head.Doc.Str("id") {
			t.Fatalf("%v: %v", c.page, sc)
		}
		imp, text := callTool(t, m, "create_nodes", obj("workspaceId", head.Doc.Str("id"), "parentId", sc.Str("pageId"), "nodes", []any{obj("type", "rect", "width", 10.0, "height", 10.0)}))
		if imp == nil {
			t.Fatal(text)
		}
	}
}

func TestFavoriteWorkspaceAndLastOpenedAt(t *testing.T) {
	s, dbPath := openTemp(t)
	created, err := s.CreateWorkspace("Boards", "user")
	if err != nil {
		t.Fatal(err)
	}
	if created.Favorited || created.LastOpenedAt != 0 {
		t.Fatalf("new workspace should not be favorited or opened yet: %+v", created)
	}

	// Background edit updates UpdatedAt but must NOT touch LastOpenedAt (PAP-A-077).
	if _, _, err := s.ApplyIn(created.ID, parseOps(t, `[{"op":"create","node":{"type":"rect","id":"r1","width":40,"height":40}}]`), "agent:x", "edit", ""); err != nil {
		t.Fatal(err)
	}
	afterEdit, err := s.workspaceInfo(created.ID)
	if err != nil || afterEdit.LastOpenedAt != 0 {
		t.Fatalf("background edit must not set lastOpenedAt: %+v, %v", afterEdit, err)
	}

	// Opening sets LastOpenedAt (and opening an already-active workspace still updates LastOpenedAt).
	opened, err := s.OpenWorkspace(created.ID, "user")
	if err != nil || opened.LastOpenedAt == 0 {
		t.Fatalf("open should set lastOpenedAt: %+v, %v", opened, err)
	}
	time.Sleep(2 * time.Millisecond)
	reopened, err := s.OpenWorkspace(created.ID, "user")
	if err != nil || reopened.LastOpenedAt < opened.LastOpenedAt {
		t.Fatalf("reopening active workspace should keep/advance lastOpenedAt: %+v vs %+v, %v", reopened, opened, err)
	}

	// Favorite & unfavorite persist across reopen and log workspace ops.
	fav, err := s.FavoriteWorkspace(created.ID, "user")
	if err != nil || !fav.Favorited {
		t.Fatalf("favorite failed: %+v, %v", fav, err)
	}
	if _, err := s.FavoriteWorkspace("nope", "user"); !errors.Is(err, ErrNoWorkspace) {
		t.Fatalf("expected ErrNoWorkspace, got %v", err)
	}

	s.Close()
	s2, err := OpenStore(dbPath, OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s2.Close() })
	ws, err := s2.ListWorkspaces()
	if err != nil {
		t.Fatal(err)
	}
	var persisted *WorkspaceInfo
	for i := range ws {
		if ws[i].ID == created.ID {
			persisted = &ws[i]
			break
		}
	}
	if persisted == nil || !persisted.Favorited || persisted.LastOpenedAt != reopened.LastOpenedAt {
		t.Fatalf("favorite/lastOpenedAt not persisted across reopen: %+v", persisted)
	}

	unfav, err := s2.UnfavoriteWorkspace(created.ID, "user")
	if err != nil || unfav.Favorited {
		t.Fatalf("unfavorite failed: %+v, %v", unfav, err)
	}
	ops, err := s2.ListWorkspaceOps(20, created.ID)
	if err != nil {
		t.Fatal(err)
	}
	var sawFav, sawUnfav bool
	for _, op := range ops {
		if op.Op == "favorite" {
			sawFav = true
		}
		if op.Op == "unfavorite" {
			sawUnfav = true
		}
	}
	if !sawFav || !sawUnfav {
		t.Fatalf("expected favorite and unfavorite ops, got %+v", ops)
	}
}

func TestHTTPAndMCPWorkspaceFavorite(t *testing.T) {
	s, _ := openTemp(t)
	created, err := s.CreateWorkspace("Starred", "user")
	if err != nil {
		t.Fatal(err)
	}
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	// POST with explicit boolean
	resp, err := http.Post(srv.URL+"/api/workspaces/"+created.ID+"/favorite", "application/json", strings.NewReader(`{"favorited":true}`))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("POST favorite status = %d", resp.StatusCode)
	}
	if info, _ := s.workspaceInfo(created.ID); !info.Favorited {
		t.Fatalf("expected favorited=true: %+v", info)
	}

	// DELETE unfavorites
	req, _ := http.NewRequest(http.MethodDelete, srv.URL+"/api/workspaces/"+created.ID+"/favorite", nil)
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("DELETE favorite status = %d", resp.StatusCode)
	}
	if info, _ := s.workspaceInfo(created.ID); info.Favorited {
		t.Fatalf("expected favorited=false: %+v", info)
	}

	// Error cases
	resp, _ = http.Get(srv.URL + "/api/workspaces/" + created.ID + "/favorite")
	resp.Body.Close()
	if resp.StatusCode != 405 {
		t.Fatalf("GET favorite status = %d", resp.StatusCode)
	}
	resp, _ = http.Post(srv.URL+"/api/workspaces/"+created.ID+"/favorite", "application/json", strings.NewReader(`{"favorited":"yes"}`))
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Fatalf("bad body status = %d", resp.StatusCode)
	}
	resp, _ = http.Post(srv.URL+"/api/workspaces/nope/favorite", "application/json", strings.NewReader(`{"favorited":true}`))
	resp.Body.Close()
	if resp.StatusCode != 404 {
		t.Fatalf("unknown id status = %d", resp.StatusCode)
	}

	// MCP manage_workspace favorite / unfavorite
	m := NewMCP(s, "agent:test", nil)
	r, text := callTool(t, m, "manage_workspace", obj("action", "favorite", "id", created.ID))
	if r == nil || !r.Obj("structuredContent").Obj("workspace").Bool("favorited") {
		t.Fatalf("MCP favorite failed: %v %s", r, text)
	}
	r, text = callTool(t, m, "manage_workspace", obj("action", "unfavorite", "id", created.ID))
	if r == nil || r.Obj("structuredContent").Obj("workspace").Bool("favorited") {
		t.Fatalf("MCP unfavorite failed: %v %s", r, text)
	}
}

func TestHTTPCreateWorkspaceInFolder(t *testing.T) {
	s, _ := openTemp(t)
	folder, err := s.CreateFolder("Studio")
	if err != nil {
		t.Fatal(err)
	}
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	// Unknown folder must 404 without creating an orphan workspace.
	before, _ := s.ListWorkspaces()
	resp, err := http.Post(srv.URL+"/api/workspaces", "application/json", strings.NewReader(`{"name":"Orphan","folderId":"nope"}`))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 404 {
		t.Fatalf("unknown folder status = %d", resp.StatusCode)
	}
	afterBad, _ := s.ListWorkspaces()
	if len(afterBad) != len(before) {
		t.Fatalf("failed create left an orphan workspace: %d -> %d", len(before), len(afterBad))
	}

	// Valid folder creates directly inside that folder.
	resp, err = http.Post(srv.URL+"/api/workspaces", "application/json", strings.NewReader(`{"name":"Inside","folderId":"`+folder.ID+`"}`))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 201 {
		t.Fatalf("create in folder status = %d", resp.StatusCode)
	}
	ws, _ := s.ListWorkspaces()
	var found *WorkspaceInfo
	for i := range ws {
		if ws[i].Name == "Inside" {
			found = &ws[i]
			break
		}
	}
	if found == nil || found.FolderID != folder.ID {
		t.Fatalf("expected Inside in folder %s, got %+v", folder.ID, found)
	}
}

func TestHTTPImportWorkspaceAtomic(t *testing.T) {
	s, _ := openTemp(t)
	activeBefore := s.DocID()
	folder, err := s.CreateFolder("Imports")
	if err != nil {
		t.Fatal(err)
	}
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	// Method not allowed.
	resp, err := http.Get(srv.URL + "/api/workspaces/import")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 405 {
		t.Fatalf("GET /api/workspaces/import = %d, want 405", resp.StatusCode)
	}

	// Build a valid document to import.
	srcDoc := core.CreateDocument("Original Doc", "")
	applied, err := core.ApplyOps(srcDoc, []any{
		obj("op", "create", "parentId", nil, "node", obj("type", "rect", "id", "hero", "name", "Hero", "x", 0.0, "y", 0.0, "width", 120.0, "height", 80.0, "fill", "#112233")),
	})
	if err != nil {
		t.Fatal(err)
	}

	// Unknown folder must 404 without creating an orphan workspace.
	before, _ := s.ListWorkspaces()
	badFolderPayload := jsonv.Stringify(obj("kind", "document", "document", applied.Doc, "name", "Orphan", "folderId", "missing-folder"), "")
	resp, err = http.Post(srv.URL+"/api/workspaces/import", "application/json", strings.NewReader(badFolderPayload))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 404 {
		t.Fatalf("unknown folder status = %d, want 404", resp.StatusCode)
	}
	if after, _ := s.ListWorkspaces(); len(after) != len(before) {
		t.Fatalf("failed import left orphan: %d -> %d", len(before), len(after))
	}

	// Invalid document payload must 400 without creating an orphan workspace.
	resp, err = http.Post(srv.URL+"/api/workspaces/import", "application/json", strings.NewReader(`{"kind":"document","document":{"format":"wrong"}}`))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Fatalf("invalid document status = %d, want 400", resp.StatusCode)
	}
	if after, _ := s.ListWorkspaces(); len(after) != len(before) {
		t.Fatalf("invalid doc left orphan: %d -> %d", len(before), len(after))
	}

	// Empty payload must 400 without creating an orphan workspace.
	resp, err = http.Post(srv.URL+"/api/workspaces/import", "application/json", strings.NewReader(`{"name":"Empty"}`))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Fatalf("empty payload status = %d, want 400", resp.StatusCode)
	}

	// Invalid SVG must 400 without creating an orphan workspace.
	resp, err = http.Post(srv.URL+"/api/workspaces/import", "application/json", strings.NewReader(`{"kind":"svg","svg":"not svg at all"}`))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Fatalf("invalid svg status = %d, want 400", resp.StatusCode)
	}
	if after, _ := s.ListWorkspaces(); len(after) != len(before) {
		t.Fatalf("invalid svg left orphan: %d -> %d", len(before), len(after))
	}

	// Valid document import into folder.
	docPayload := jsonv.Stringify(obj("kind", "document", "document", applied.Doc, "name", "Imported Doc", "folderId", folder.ID), "")
	resp, err = http.Post(srv.URL+"/api/workspaces/import", "application/json", strings.NewReader(docPayload))
	if err != nil {
		t.Fatal(err)
	}
	rawBody, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 201 {
		t.Fatalf("document import = %d %s", resp.StatusCode, string(rawBody))
	}
	parsedObj, err := jsonv.Parse(rawBody)
	if err != nil {
		t.Fatal(err)
	}
	wsDoc := parsedObj.(*jsonv.Object).Obj("workspace")
	if wsDoc.Str("name") != "Imported Doc" || wsDoc.Str("folderId") != folder.ID {
		t.Fatalf("unexpected imported doc info: %s", string(rawBody))
	}
	head, err := s.ReadWorkspace(wsDoc.Str("id"))
	if err != nil || head.Doc.Obj("nodes").Obj("hero") == nil {
		t.Fatalf("imported document missing node hero: err=%v", err)
	}

	// Valid SVG import into folder.
	svgPayload := jsonv.Stringify(obj("kind", "svg", "svg", `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect x="10" y="10" width="100" height="60" fill="#22aa66"/></svg>`, "name", "Imported SVG", "folderId", folder.ID), "")
	resp, err = http.Post(srv.URL+"/api/workspaces/import", "application/json", strings.NewReader(svgPayload))
	if err != nil {
		t.Fatal(err)
	}
	rawBody, _ = io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 201 {
		t.Fatalf("svg import = %d %s", resp.StatusCode, string(rawBody))
	}
	parsedObj, _ = jsonv.Parse(rawBody)
	wsSVG := parsedObj.(*jsonv.Object).Obj("workspace")
	if wsSVG.Str("name") != "Imported SVG" || wsSVG.Str("folderId") != folder.ID {
		t.Fatalf("unexpected svg workspace: %s", string(rawBody))
	}
	headSVG, err := s.ReadWorkspace(wsSVG.Str("id"))
	if err != nil || headSVG.Doc.Obj("nodes").Len() == 0 {
		t.Fatalf("svg workspace should contain imported nodes: err=%v", err)
	}

	// Valid HTML import (inferred kind).
	htmlPayload := jsonv.Stringify(obj("html", `<div style="width:200px;height:100px;background:#ffffff"><p style="color:#111111;font-size:16px">Hello Import</p></div>`, "name", "Imported HTML"), "")
	resp, err = http.Post(srv.URL+"/api/workspaces/import", "application/json", strings.NewReader(htmlPayload))
	if err != nil {
		t.Fatal(err)
	}
	rawBody, _ = io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 201 {
		t.Fatalf("html import = %d %s", resp.StatusCode, string(rawBody))
	}
	parsedObj, _ = jsonv.Parse(rawBody)
	wsHTML := parsedObj.(*jsonv.Object).Obj("workspace")
	if wsHTML.Str("name") != "Imported HTML" || wsHTML.Str("folderId") != "" {
		t.Fatalf("unexpected html workspace: %s", string(rawBody))
	}
	headHTML, err := s.ReadWorkspace(wsHTML.Str("id"))
	if err != nil || headHTML.Doc.Obj("nodes").Len() == 0 {
		t.Fatalf("html workspace should contain imported nodes: err=%v", err)
	}
	if s.DocID() != activeBefore {
		t.Fatalf("import must not switch active workspace: got %s want %s", s.DocID(), activeBefore)
	}
}

func TestHTTPScreenshotAndSVGWorkspaceID(t *testing.T) {
	s, _ := openTemp(t)
	activeID := s.DocID()
	createRect(t, s, "alpha")
	other, err := s.CreateWorkspace("Second", "test")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.ApplyIn(other.ID, []any{
		obj("op", "create", "parentId", nil, "node", obj("type", "rect", "id", "beta", "name", "Beta Box", "x", 0.0, "y", 0.0, "width", 140.0, "height", 90.0, "fill", "#4455ff")),
	}, "test", "add beta", ""); err != nil {
		t.Fatal(err)
	}
	shot := &sceneShot{memShot: memShot{png: []byte("fake-png"), w: 140, h: 90}}
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0, Shot: shot})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	// /api/screenshot?workspaceId=<other>
	resp, err := http.Get(srv.URL + "/api/screenshot?workspaceId=" + other.ID)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("/api/screenshot?workspaceId status = %d, want 200", resp.StatusCode)
	}
	if shot.doc == nil || shot.doc.Str("id") != other.ID {
		t.Fatalf("screenshot rendered wrong doc: got %v, want %s", shot.doc, other.ID)
	}
	if s.DocID() != activeID {
		t.Fatalf("screenshot switched active workspace to %s", s.DocID())
	}

	// /api/svg?workspaceId=<other>
	resp, err = http.Get(srv.URL + "/api/svg?workspaceId=" + other.ID)
	if err != nil {
		t.Fatal(err)
	}
	svgBody, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("/api/svg?workspaceId status = %d %s", resp.StatusCode, string(svgBody))
	}
	if !strings.Contains(string(svgBody), "#4455ff") {
		t.Fatalf("svg body missing non-active workspace fill: %s", string(svgBody))
	}
	if s.DocID() != activeID {
		t.Fatalf("svg switched active workspace to %s", s.DocID())
	}

	// Unknown workspaceId -> 404 on both routes.
	for _, route := range []string{"/api/screenshot?workspaceId=missing", "/api/svg?workspaceId=missing"} {
		resp, err = http.Get(srv.URL + route)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != 404 {
			t.Fatalf("%s status = %d, want 404", route, resp.StatusCode)
		}
	}
}
