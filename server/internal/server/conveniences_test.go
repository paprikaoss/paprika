package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"image"
	"image/color"
	"image/png"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func makeTestPNG(t *testing.T, c color.RGBA) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 8, 8))
	for y := range 8 {
		for x := range 8 {
			img.SetRGBA(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

type countingShot struct {
	calls atomic.Int32
	img1  []byte
	img2  []byte
}

func (c *countingShot) ScreenshotMode(_ context.Context, _ *core.Document, _ string, _ float64, _ string) ([]byte, int, int, error) {
	n := c.calls.Add(1)
	if n == 1 {
		return c.img1, 8, 8, nil
	}
	return c.img2, 8, 8, nil
}

func (c *countingShot) Close() error { return nil }

func mustCallOK(t *testing.T, m *MCP, name string, args *jsonv.Object) {
	t.Helper()
	if out, isErr := callText(t, m, name, args); isErr {
		t.Fatalf("%s failed: %s", name, out)
	}
}

func TestConveniencesSQLQuery(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)

	mustCallOK(t, m, "set_tokens", obj("tokens", obj("brand", "#ff3300", "gap.sm", 8.0)))
	mustCallOK(t, m, "set_tokens", obj("mode", "dark", "tokens", obj("brand", "#112233")))
	mustCallOK(t, m, "create_page", obj("name", "Home"))
	mustCallOK(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "frame", "id", "card", "name", "Card", "width", 200.0, "height", 100.0, "fill", "$brand"),
		obj("type", "text", "id", "title", "name", "Title", "text", "Hello"),
	}))

	// Create a second workspace to verify isolation.
	other, err := s.CreateWorkspace("Secret Other", "user")
	if err != nil {
		t.Fatal(err)
	}
	mustCallOK(t, m, "create_nodes", obj("workspaceId", other.ID, "nodes", []any{
		obj("type", "text", "id", "secret", "name", "SecretNode", "text", "TopSecret"),
	}))

	res := callJSONObj(t, m, "sql_query", obj("query", "SELECT id, type, name FROM nodes WHERE type IN ('frame', 'text') ORDER BY id"))
	rows := res.Arr("rows")
	if len(rows) != 2 {
		t.Fatalf("expected 2 rows in active workspace, got %d: %s", len(rows), jsonv.Stringify(res, ""))
	}
	if int(res.Num("rowCount")) != 2 || res.Bool("truncated") {
		t.Fatalf("unexpected metadata: %s", jsonv.Stringify(res, ""))
	}

	// Limit + truncated flag.
	lim := callJSONObj(t, m, "sql_query", obj("query", "SELECT id FROM nodes ORDER BY id", "limit", 1.0))
	if int(lim.Num("rowCount")) != 1 || !lim.Bool("truncated") {
		t.Fatalf("expected truncated=true with limit=1, got %s", jsonv.Stringify(lim, ""))
	}

	// Query tokens and pages tables.
	tokRes := callJSONObj(t, m, "sql_query", obj("query", "SELECT name, mode, value FROM tokens ORDER BY name, mode"))
	if len(tokRes.Arr("rows")) < 3 {
		t.Fatalf("expected base + mode tokens, got %s", jsonv.Stringify(tokRes, ""))
	}
	pageRes := callJSONObj(t, m, "sql_query", obj("query", "SELECT name FROM pages ORDER BY ord"))
	if len(pageRes.Arr("rows")) != 1 {
		t.Fatalf("expected 1 page row, got %s", jsonv.Stringify(pageRes, ""))
	}

	// Read-only enforcement: DML/DDL must fail.
	for _, bad := range []string{
		"DELETE FROM nodes",
		"INSERT INTO nodes(id, type, name, visible, component, children_count, json) VALUES('x','rect','x',1,0,0,'{}')",
		"DROP TABLE nodes",
	} {
		if _, isErr := callText(t, m, "sql_query", obj("query", bad)); !isErr {
			t.Fatalf("expected write query %q to fail", bad)
		}
	}

	// Isolation: persistent tables must not be accessible.
	for _, sysTable := range []string{"documents", "meta", "owner_auth", "agent_tokens"} {
		if _, isErr := callText(t, m, "sql_query", obj("query", "SELECT * FROM "+sysTable)); !isErr {
			t.Fatalf("expected query against persistent table %q to fail", sysTable)
		}
	}
}

func TestConveniencesCreateNodesPageIDAndDefault(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)

	p1 := callJSONObj(t, m, "create_page", obj("name", "Page 1")).Str("page")
	p2 := callJSONObj(t, m, "create_page", obj("name", "Page 2")).Str("page")

	// Omitting parentId on a paged doc defaults to first page.
	mustCallOK(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "rect", "id", "r_default", "x", 10.0, "y", 10.0, "width", 40.0, "height", 40.0),
	}))
	if got := core.GetNode(s.Doc(), "r_default").Str("parentId"); got != p1 {
		t.Fatalf("expected r_default parentId=%q, got %q", p1, got)
	}

	// Passing pageId targets that specific page.
	mustCallOK(t, m, "create_nodes", obj("pageId", p2, "nodes", []any{
		obj("type", "rect", "id", "r_p2", "width", 40.0, "height", 40.0),
	}))
	if got := core.GetNode(s.Doc(), "r_p2").Str("parentId"); got != p2 {
		t.Fatalf("expected r_p2 parentId=%q, got %q", p2, got)
	}

	// Passing both parentId and pageId fails.
	if _, isErr := callText(t, m, "create_nodes", obj("parentId", p1, "pageId", p2, "nodes", []any{
		obj("type", "rect", "id", "r_both", "width", 10.0, "height", 10.0),
	})); !isErr {
		t.Fatal("expected error when both parentId and pageId are passed")
	}

	// Passing a non-page id as pageId fails.
	if _, isErr := callText(t, m, "create_nodes", obj("pageId", "r_p2", "nodes", []any{
		obj("type", "rect", "id", "r_badpage", "width", 10.0, "height", 10.0),
	})); !isErr {
		t.Fatal("expected error when pageId is not a page")
	}

	// Explicit parentId: null with explicit x/y is still respected (fails paged doc check for non-page).
	if _, isErr := callText(t, m, "create_nodes", obj("parentId", nil, "nodes", []any{
		obj("type", "rect", "id", "r_null", "x", 1.0, "y", 1.0, "width", 10.0, "height", 10.0),
	})); !isErr {
		t.Fatal("expected error for explicit parentId: null on paged doc")
	}
}

func TestConveniencesGetNodesResolve(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)

	mustCallOK(t, m, "set_tokens", obj("tokens", obj("bg", "#ffffff", "fg", "#111111", "rad", 12.0, "fs", 18.0, "gap.md", 16.0)))
	mustCallOK(t, m, "set_tokens", obj("mode", "dark", "tokens", obj("bg", "#0f172a", "fg", "#f8fafc")))
	mustCallOK(t, m, "create_nodes", obj("nodes", []any{
		obj(
			"type", "frame", "id", "lightFrame", "width", 200.0, "height", 100.0,
			"fill", "$bg", "radius", "$rad",
			"layout", obj("mode", "column", "gap", "$gap.md"),
			"children", []any{
				obj("type", "text", "id", "lightText", "text", "Hi", "color", "$fg", "fontSize", "$fs"),
			},
		),
		obj(
			"type", "frame", "id", "darkFrame", "mode", "dark", "width", 200.0, "height", 100.0,
			"fill", "$bg",
			"children", []any{
				obj("type", "text", "id", "darkText", "text", "Hi", "color", "$fg"),
			},
		),
	}))

	// Without resolve: no `resolved` key.
	plain := callJSONObj(t, m, "get_nodes", obj("ids", []any{"lightFrame"}))
	if plain.Arr("nodes")[0].(*jsonv.Object).Has("resolved") {
		t.Fatal("expected no resolved object when resolve is omitted")
	}

	// With resolve: true.
	res := callJSONObj(t, m, "get_nodes", obj("ids", []any{"lightFrame", "lightText", "darkFrame", "darkText"}, "resolve", true))
	nodes := res.Arr("nodes")
	lf := nodes[0].(*jsonv.Object).Obj("resolved")
	if lf.Str("fill") != "#ffffff" || lf.Num("radius") != 12 || lf.Obj("layout").Num("gap") != 16 {
		t.Fatalf("unexpected lightFrame resolved: %s", jsonv.Stringify(lf, ""))
	}
	lt := nodes[1].(*jsonv.Object).Obj("resolved")
	if lt.Str("color") != "#111111" || lt.Num("fontSize") != 18 {
		t.Fatalf("unexpected lightText resolved: %s", jsonv.Stringify(lt, ""))
	}
	df := nodes[2].(*jsonv.Object).Obj("resolved")
	if df.Str("mode") != "dark" || df.Str("fill") != "#0f172a" {
		t.Fatalf("unexpected darkFrame resolved: %s", jsonv.Stringify(df, ""))
	}
	dt := nodes[3].(*jsonv.Object).Obj("resolved")
	if dt.Str("mode") != "dark" || dt.Str("color") != "#f8fafc" {
		t.Fatalf("unexpected darkText resolved: %s", jsonv.Stringify(dt, ""))
	}
}

func TestConveniencesOpenBatchHistory(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:builder", nil)

	mustCallOK(t, m, "create_nodes", obj("batch", "hero-pass", "historyLabel", "Build hero", "nodes", []any{
		obj("type", "rect", "id", "r1", "width", 50.0, "height", 50.0),
	}))

	h := callJSONObj(t, m, "get_history", obj())
	ob := h.Obj("openBatch")
	if ob == nil || ob.Str("key") != "hero-pass" || ob.Str("actor") != "agent:builder" || ob.Str("label") != "Build hero" {
		t.Fatalf("expected openBatch in get_history, got %s", jsonv.Stringify(h, ""))
	}
	panel, err := s.HistoryPanel("")
	if err != nil || panel.OpenBatch == nil || panel.OpenBatch.Key != "hero-pass" {
		t.Fatalf("expected OpenBatch in HistoryPanel, got %+v (err=%v)", panel.OpenBatch, err)
	}

	// Undo closes the open batch (redo stack non-empty).
	mustCallOK(t, m, "step_history", obj("direction", "undo"))
	h2 := callJSONObj(t, m, "get_history", obj())
	if h2.Has("openBatch") {
		t.Fatalf("expected openBatch to clear after undo, got %s", jsonv.Stringify(h2, ""))
	}
}

func TestConveniencesLiveCoverAndExportImport(t *testing.T) {
	s, _ := openTemp(t)
	s.SetLiveCoverDebounce(20 * time.Millisecond)

	img1 := makeTestPNG(t, color.RGBA{R: 255, A: 255})
	img2 := makeTestPNG(t, color.RGBA{G: 200, A: 255})
	shot := &countingShot{img1: img1, img2: img2}
	m := NewMCP(s, "agent:test", shot)

	mustCallOK(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "frame", "id", "hero", "width", 200.0, "height", 100.0, "fill", "#ff0000"),
	}))

	// Reject live with image or clear.
	if _, isErr := callText(t, m, "set_workspace_cover", obj("id", s.DocID(), "clear", true, "live", true)); !isErr {
		t.Fatal("expected live+clear to fail")
	}
	if _, isErr := callText(t, m, "set_workspace_cover", obj("id", s.DocID(), "image", base64.StdEncoding.EncodeToString(img1), "live", true)); !isErr {
		t.Fatal("expected live+image to fail")
	}

	// Enable live cover.
	res := callJSONObj(t, m, "set_workspace_cover", obj("id", s.DocID(), "rootId", "hero", "live", true))
	if !res.Bool("live") {
		t.Fatalf("expected live=true, got %s", jsonv.Stringify(res, ""))
	}
	got1, _, err := s.Cover(s.DocID())
	if err != nil || !bytes.Equal(got1, img1) {
		t.Fatalf("expected initial cover to match img1 (err=%v)", err)
	}

	// Edit workspace -> debounced live cover should re-render img2.
	mustCallOK(t, m, "update_nodes", obj("updates", []any{
		obj("id", "hero", "props", obj("fill", "#00cc00")),
	}))
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		got2, _, err := s.Cover(s.DocID())
		if err == nil && bytes.Equal(got2, img2) {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	got2, _, err := s.Cover(s.DocID())
	if err != nil || !bytes.Equal(got2, img2) {
		t.Fatalf("expected live cover to update to img2 after edit (calls=%d)", shot.calls.Load())
	}

	// ExportDocument and RawWorkspaceJSON include cover as data URL.
	exported, err := ExportDocument(s.DB(), s.DocID())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(exported, `"cover": "data:image/png;base64,`) {
		t.Fatalf("expected exported JSON to contain cover data URL")
	}
	raw, _, err := s.RawWorkspaceJSON(s.DocID())
	if err != nil || !strings.HasPrefix(raw.Str("cover"), "data:image/png;base64,") {
		t.Fatalf("expected RawWorkspaceJSON to include cover data URL")
	}

	// ImportDocument into a fresh store preserves the cover.
	s2, err := OpenStore(filepath.Join(t.TempDir(), "fresh.db"), OpenOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	doc2, err := ImportDocument(s2.DB(), []byte(exported), false)
	if err != nil {
		t.Fatal(err)
	}
	impCover, mime, err := s2.Cover(doc2.Str("id"))
	if err != nil || mime != "image/png" || !bytes.Equal(impCover, img2) {
		t.Fatalf("expected imported document cover to match img2 (mime=%q err=%v)", mime, err)
	}

	// ImportWorkspaceInFolder also preserves cover.
	wsInfo, err := s2.ImportWorkspace(raw, "Copied With Cover", "user")
	if err != nil {
		t.Fatal(err)
	}
	wsCover, _, err := s2.Cover(wsInfo.ID)
	if err != nil || !bytes.Equal(wsCover, img2) {
		t.Fatalf("expected ImportWorkspace cover to match img2 (err=%v)", err)
	}

	// ClearCover disables live mode.
	mustCallOK(t, m, "set_workspace_cover", obj("id", s.DocID(), "clear", true))
	if s.IsLiveCover(s.DocID()) {
		t.Fatal("expected ClearCover to disable live cover")
	}
}
