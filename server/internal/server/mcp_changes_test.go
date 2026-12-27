package server

import (
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestWriteResultsCarryChangeTokens(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	call := func(tool string, args *jsonv.Object) *jsonv.Object {
		t.Helper()
		res := m.CallTool(t.Context(), tool, args, true)
		if res.Bool("isError") {
			t.Fatalf("%s: %s", tool, jsonv.Stringify(res, ""))
		}
		ch := res.Obj("structuredContent").Obj("changes")
		if ch == nil {
			t.Fatalf("%s: no changes in %s", tool, jsonv.Stringify(res, ""))
		}
		for _, k := range []string{"tokens", "nodes", "pages", "assets"} {
			if len(ch.Str(k)) != 16 {
				t.Fatalf("%s: bad %s token in %s", tool, k, jsonv.Stringify(ch, ""))
			}
		}
		return ch
	}
	same := func(a, b *jsonv.Object, moved ...string) {
		t.Helper()
		for _, k := range []string{"tokens", "nodes", "pages", "assets"} {
			want := true
			for _, mv := range moved {
				if mv == k {
					want = false
				}
			}
			if (a.Str(k) == b.Str(k)) != want {
				t.Fatalf("%s: moved=%v, before %s after %s", k, moved, jsonv.Stringify(a, ""), jsonv.Stringify(b, ""))
			}
		}
	}
	c0 := call("create_nodes", obj("nodes", []any{obj("type", "frame", "id", "card", "name", "Card", "width", 100.0, "height", 100.0, "fill", "#ffffff")}))
	c1 := call("update_nodes", obj("updates", []any{obj("id", "card", "props", obj("fill", "#eeeeee"))}))
	same(c0, c1, "nodes")
	c2 := call("set_tokens", obj("tokens", obj("ink", "#111111")))
	same(c1, c2, "tokens")
	c3 := call("create_page", obj("name", "Second"))
	same(c2, c3, "nodes", "pages")
	c4 := call("undo", obj())
	same(c3, c4, "nodes", "pages")
	if c4.Str("nodes") != c2.Str("nodes") || c4.Str("pages") != c2.Str("pages") {
		t.Fatalf("undo did not bring the tokens back: %s vs %s", jsonv.Stringify(c4, ""), jsonv.Stringify(c2, ""))
	}
	c5 := call("update_nodes", obj("updates", []any{obj("id", "card", "props", obj("fill", "#eeeeee"))}))
	same(c4, c5)
	docChanges.mu.Lock()
	cached := len(docChanges.byWS[s.DocID()].nodes)
	docChanges.mu.Unlock()
	if cached == 0 {
		t.Fatal("node hashes are not cached: the committed nodes are not frozen")
	}
	out, isErr := callText(t, m, "get_document_outline", obj())
	if isErr {
		t.Fatal(out)
	}
	line := "changes: tokens=" + c5.Str("tokens") + " nodes=" + c5.Str("nodes") + " pages=" + c5.Str("pages") + " assets=" + c5.Str("assets")
	if !strings.Contains(out, line) {
		t.Fatalf("outline lacks %q:\n%s", line, out)
	}
}

func TestIncrementalChangeTokensMatchFullScan(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	assertMatchesCold := func(step string, got *jsonv.Object) {
		t.Helper()
		cold := (&changeCache{byWS: map[string]*wsChangeCache{}}).of(s.DocID(), s.Doc())
		want := cold.object()
		if jsonv.Stringify(got, "") != jsonv.Stringify(want, "") {
			t.Fatalf("%s: incremental changes=%s != cold=%s", step, jsonv.Stringify(got, ""), jsonv.Stringify(want, ""))
		}
	}
	call := func(step, tool string, args *jsonv.Object) {
		t.Helper()
		res := m.CallTool(t.Context(), tool, args, true)
		if res.Bool("isError") {
			t.Fatalf("%s (%s): %s", step, tool, jsonv.Stringify(res, ""))
		}
		assertMatchesCold(step, res.Obj("structuredContent").Obj("changes"))
	}
	call("create component", "create_nodes", obj("nodes", []any{
		obj("type", "frame", "id", "chip", "name", "Chip", "component", true, "width", 80.0, "height", 24.0, "children", []any{
			obj("type", "text", "id", "chip_t", "name", "Label", "text", "Chip", "fontSize", 12.0),
		}),
		obj("type", "frame", "id", "i1", "name", "Chip 1", "instanceOf", "chip", "width", 80.0, "height", 24.0),
		obj("type", "frame", "id", "i2", "name", "Chip 2", "instanceOf", "chip", "width", 80.0, "height", 24.0),
	}))
	call("update master", "update_nodes", obj("updates", []any{obj("id", "chip_t", "props", obj("opacity", 0.5))}))
	call("update master again", "update_nodes", obj("updates", []any{obj("id", "chip_t", "props", obj("opacity", 0.8))}))
	call("delete instance", "delete_nodes", obj("ids", []any{"i2"}))
	call("undo", "undo", obj())
}
