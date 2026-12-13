package server

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestMCPLintMissingGlyph(t *testing.T) {
	s, _ := openTemp(t)
	shot := &Chrome{Shapes: &fonts.Source{Dirs: []string{filepath.Join("testdata", "fonts")}, Offline: true}}
	m := NewMCP(s, "agent:test", shot)

	callText(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "frame", "id", "board", "name", "Board", "width", 400.0, "height", 240.0, "fill", "#ffffff", "children", []any{
			// U+25BE (▾) is missing from Roboto-Regular.ttf and Inter-Regular.ttf.
			obj("type", "text", "id", "t-roboto", "name", "Select Roboto", "text", "Operador ▾", "fontFamily", "Roboto, sans-serif", "x", 16.0, "y", 16.0, "color", "#111111"),
			obj("type", "text", "id", "t-inter", "name", "Select Inter", "text", "Menu ▾", "fontFamily", "Inter, sans-serif", "x", 16.0, "y", 56.0, "color", "#111111"),
			obj("type", "text", "id", "t-ok", "name", "Clean PT", "text", "Configurações · Operador", "fontFamily", "Inter, sans-serif", "x", 16.0, "y", 96.0, "color", "#111111"),
			obj("type", "text", "id", "t-ignored", "name", "Ignored", "text", "Menu ▾", "fontFamily", "Inter", "lintIgnore", []any{"missing-glyph"}, "x", 16.0, "y", 136.0, "color", "#111111"),
			obj("type", "text", "id", "t-unknown", "name", "Offline Unknown", "text", "Operador ▾", "fontFamily", "NonExistentLocalFont", "x", 16.0, "y", 176.0, "color", "#111111"),
		}),
	}))

	out, isErr := callText(t, m, "lint_design", obj("rootId", "board", "ignoreRules", []any{"raw-color"}))
	if isErr {
		t.Fatalf("lint_design error: %s", out)
	}
	parsed, err := jsonv.Parse([]byte(out))
	if err != nil {
		t.Fatalf("parse lint output: %v", err)
	}
	res := parsed.(*jsonv.Object)
	var hits []string
	for _, raw := range res.Arr("issues") {
		iss := raw.(*jsonv.Object)
		if iss.Str("rule") == "missing-glyph" {
			hits = append(hits, iss.Str("nodeId")+": "+iss.Str("message"))
		}
	}
	joined := strings.Join(hits, "\n")
	if !strings.Contains(joined, `t-roboto: font "Roboto" is missing glyph(s) for "▾" (U+25BE)`) {
		t.Fatalf("expected Roboto missing-glyph warning, got:\n%s", joined)
	}
	if !strings.Contains(joined, `t-inter: font "Inter" is missing glyph(s) for "▾" (U+25BE)`) {
		t.Fatalf("expected Inter missing-glyph warning, got:\n%s", joined)
	}
	if strings.Contains(joined, "t-ok:") || strings.Contains(joined, "t-ignored:") || strings.Contains(joined, "t-unknown:") {
		t.Fatalf("unexpected missing-glyph warning on clean/ignored/unknown nodes:\n%s", joined)
	}

	// ignoreRules: ["missing-glyph"] suppresses all missing-glyph issues.
	outSkip, isErr := callText(t, m, "lint_design", obj("rootId", "board", "ignoreRules", []any{"raw-color", "missing-glyph"}))
	if isErr || strings.Contains(outSkip, `"missing-glyph"`) {
		t.Fatalf("ignoreRules did not suppress missing-glyph: %s", outSkip)
	}

	// minSeverity: "error" skips warning-level missing-glyph.
	outErr, isErr := callText(t, m, "lint_design", obj("rootId", "board", "minSeverity", "error"))
	if isErr || strings.Contains(outErr, `"missing-glyph"`) {
		t.Fatalf("minSeverity error did not skip missing-glyph: %s", outErr)
	}
}

func TestMCPBulkUpdateNodesAndApplyOps(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	callText(t, m, "create_nodes", obj("nodes", []any{
		obj("type", "rect", "id", "r1", "width", 80.0, "height", 40.0, "radius", 0.0, "fill", "#111111"),
		obj("type", "rect", "id", "r2", "x", 100.0, "width", 80.0, "height", 40.0, "radius", 0.0, "fill", "#111111"),
		obj("type", "rect", "id", "r3", "x", 200.0, "width", 80.0, "height", 40.0, "radius", 0.0, "fill", "#111111"),
	}))

	// 1. Top-level ids + shared props in update_nodes.
	if out, isErr := callText(t, m, "update_nodes", obj("ids", []any{"r1", "r2", "r3"}, "props", obj("radius", 8.0))); isErr {
		t.Fatalf("bulk top-level update_nodes: %s", out)
	}
	for _, id := range []string{"r1", "r2", "r3"} {
		if got := core.GetNode(s.Doc(), id).Num("radius"); got != 8 {
			t.Fatalf("%s radius=%v, want 8", id, got)
		}
	}

	// One undo reverts all three.
	callText(t, m, "undo", obj())
	for _, id := range []string{"r1", "r2", "r3"} {
		if got := core.GetNode(s.Doc(), id).Num("radius"); got != 0 {
			t.Fatalf("after undo %s radius=%v, want 0", id, got)
		}
	}

	// 2. Mixed per-entry ids and id inside updates[].
	if out, isErr := callText(t, m, "update_nodes", obj("updates", []any{
		obj("ids", []any{"r1", "r2"}, "props", obj("fill", "#222222")),
		obj("id", "r3", "props", obj("fill", "#333333")),
	})); isErr {
		t.Fatalf("mixed updates[] bulk: %s", out)
	}
	if core.GetNode(s.Doc(), "r1").Str("fill") != "#222222" || core.GetNode(s.Doc(), "r2").Str("fill") != "#222222" || core.GetNode(s.Doc(), "r3").Str("fill") != "#333333" {
		t.Fatalf("unexpected fills after mixed updates")
	}

	// 3. apply_ops with { op: "update", ids: [...], props }.
	if out, isErr := callText(t, m, "apply_ops", obj("ops", []any{
		obj("op", "update", "ids", []any{"r1", "r2"}, "props", obj("radius", 12.0)),
	})); isErr {
		t.Fatalf("apply_ops bulk update: %s", out)
	}
	if core.GetNode(s.Doc(), "r1").Num("radius") != 12 || core.GetNode(s.Doc(), "r2").Num("radius") != 12 || core.GetNode(s.Doc(), "r3").Num("radius") != 0 {
		t.Fatalf("unexpected radii after apply_ops bulk update")
	}

	// 4. Validation errors.
	for _, args := range []*jsonv.Object{
		obj(),
		obj("ids", []any{"r1"}),
		obj("props", obj("radius", 4.0)),
		obj("updates", []any{obj("id", "r1", "ids", []any{"r2"}, "props", obj("radius", 4.0))}),
		obj("updates", []any{obj("props", obj("radius", 4.0))}),
	} {
		if _, isErr := callText(t, m, "update_nodes", args); !isErr {
			t.Fatalf("expected validation error for %s", jsonv.Stringify(args, ""))
		}
	}
}

func TestMCPCreateInstanceSlotNodesPlaceCompact(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	callText(t, m, "create_page", obj("id", "p-comp", "name", "Components"))
	callText(t, m, "create_page", obj("id", "p-screens", "name", "Screens"))

	// Build an App Shell component with an activeNav prop, a content slot, and 15 nav items.
	navItems := make([]any, 0, 15)
	for i := range 15 {
		navItems = append(navItems, obj("type", "rect", "name", "Nav Item", "y", float64(i*28), "width", 200.0, "height", 24.0, "fill", "#222222"))
	}
	callText(t, m, "create_nodes", obj("parentId", "p-comp", "nodes", []any{
		obj("type", "frame", "id", "app-shell", "name", "App Shell", "width", 1280.0, "height", 800.0, "fill", "#ffffff", "children", []any{
			obj("type", "frame", "id", "sidebar", "name", "Sidebar", "width", 240.0, "height", 800.0, "fill", "#111111", "children", navItems),
			obj("type", "frame", "id", "content-slot", "name", "Content", "slot", "content", "x", 240.0, "width", 1040.0, "height", 800.0, "fill", "#fafafa"),
		}),
	}))
	callText(t, m, "create_component", obj("id", "app-shell", "props", []any{
		obj("name", "activeNav", "type", "variant", "default", "home", "options", []any{"home", "orders", "settings"}),
	}))

	beforeNodes := core.Nodes(s.Doc()).Len()
	r := m.CallTool(context.Background(), "create_instance", obj(
		"componentId", "app-shell",
		"parentId", "p-screens",
		"name", "Orders Screen",
		"place", "free",
		"compact", true,
		"propValues", obj("activeNav", "orders"),
		"slotNodes", obj(
			"content", []any{
				obj("type", "frame", "id", "orders-body", "name", "Orders Body", "width", 1040.0, "height", 600.0, "fill", "#ffffff", "children", []any{
					obj("type", "text", "id", "orders-title", "name", "Title", "text", "Orders", "color", "#111111"),
				}),
			},
		),
	), true)
	if r.Bool("isError") {
		t.Fatalf("create_instance failed: %s", jsonv.Stringify(r, ""))
	}
	sc := r.Obj("structuredContent")
	if sc.Has("created") {
		t.Fatalf("compact create_instance should omit created: %s", jsonv.Stringify(sc, ""))
	}
	if sc.Num("totalCopies") != 17 {
		t.Fatalf("expected totalCopies=17, got %v", sc.Num("totalCopies"))
	}
	if sc.Obj("copies").Len() != 1 || sc.Obj("copies").Str("content/orders-body") == "" {
		t.Fatalf("compact copies should hold only slot copy entry, got: %s", jsonv.Stringify(sc.Obj("copies"), ""))
	}
	if got := sc.Obj("slotSources").Strings("content"); len(got) != 1 || got[0] != "orders-body" {
		t.Fatalf("unexpected slotSources: %s", jsonv.Stringify(sc.Obj("slotSources"), ""))
	}
	// Source frame lives on p-comp (component's parent), instance lives on p-screens.
	srcNode := core.GetNode(s.Doc(), "orders-body")
	instNode := core.GetNode(s.Doc(), sc.Str("instance"))
	if srcNode == nil || srcNode.Str("parentId") != "p-comp" {
		t.Fatalf("expected orders-body on p-comp, got: %s", jsonv.Stringify(srcNode, ""))
	}
	if instNode == nil || instNode.Str("parentId") != "p-screens" {
		t.Fatalf("expected instance on p-screens, got: %s", jsonv.Stringify(instNode, ""))
	}

	// One undo removes both the instance and its inline slotNodes cleanly.
	callText(t, m, "undo", obj())
	if core.Nodes(s.Doc()).Len() != beforeNodes || core.GetNode(s.Doc(), "orders-body") != nil {
		t.Fatalf("undo did not remove instance and inline slotNodes: %d vs %d", core.Nodes(s.Doc()).Len(), beforeNodes)
	}
}

func BenchmarkMissingGlyphLint1k(b *testing.B) {
	doc := core.CreateDocument("Bench", "b")
	var ops []any
	ops = append(ops, obj("op", "create", "parentId", nil, "node", obj("type", "frame", "id", "root", "width", 1200.0, "height", 800.0)))
	for i := range 1000 {
		ops = append(ops, obj("op", "create", "parentId", "root", "node", obj(
			"type", "text", "name", "Label", "text", "Operador de impressora · Linha padrão",
			"fontFamily", "Inter, sans-serif", "x", 0.0, "y", float64(i*20), "color", "#111111",
		)))
	}
	res, err := core.ApplyOps(doc, ops)
	if err != nil {
		b.Fatal(err)
	}
	ctx := context.Background()
	b.ResetTimer()
	for b.Loop() {
		_ = missingGlyphLint(ctx, res.Doc, []string{"root"}, nil)
	}
}
