package versiondiff

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func makeBoard(t *testing.T, id, name string, ops []any) *core.Document {
	t.Helper()
	doc := core.CreateDocument(name, id)
	if len(ops) == 0 {
		return doc
	}
	res, err := core.ApplyOps(doc, ops)
	if err != nil {
		t.Fatalf("ApplyOps: %v", err)
	}
	return res.Doc
}

func frameOp(id, name string, x, y, w, h float64, fill string) *jsonv.Object {
	return jsonv.NewObject("op", "create", "node", jsonv.NewObject(
		"id", id, "type", "frame", "name", name,
		"x", x, "y", y, "width", w, "height", h,
		"fill", fill, "visible", true,
	))
}

func TestParseDocumentJSONStripsOptionalCover(t *testing.T) {
	doc := makeBoard(t, "doc-1", "Board", []any{frameOp("f1", "Hero", 0, 0, 120, 80, "#ffffff")})
	withCover := doc.Spread()
	withCover.Set("cover", "data:image/png;base64,iVBORw0KGgo=")
	parsed, err := ParseDocumentJSON([]byte(jsonv.Stringify(withCover, "  ")))
	if err != nil {
		t.Fatalf("ParseDocumentJSON failed: %v", err)
	}
	if parsed.Str("id") != "doc-1" || core.GetNode(parsed, "f1") == nil {
		t.Fatalf("unexpected parsed doc: id=%q", parsed.Str("id"))
	}
}

func TestDiscoverTargetsPagedAndFiltered(t *testing.T) {
	base := makeBoard(t, "doc-1", "Base", []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("id", "p1", "type", "page", "name", "Main")),
		jsonv.NewObject("op", "create", "parentId", "p1", "node", jsonv.NewObject(
			"id", "hero", "type", "frame", "name", "Hero", "x", 0.0, "y", 0.0, "width", 100.0, "height", 80.0, "fill", "#ffffff", "visible", true,
		)),
		jsonv.NewObject("op", "create", "parentId", "p1", "node", jsonv.NewObject(
			"id", "old", "type", "frame", "name", "Old", "x", 200.0, "y", 0.0, "width", 100.0, "height", 80.0, "fill", "#eeeeee", "visible", true,
		)),
	})
	head := makeBoard(t, "doc-1", "Head", []any{
		jsonv.NewObject("op", "create", "node", jsonv.NewObject("id", "p1", "type", "page", "name", "Main")),
		jsonv.NewObject("op", "create", "parentId", "p1", "node", jsonv.NewObject(
			"id", "hero", "type", "frame", "name", "Hero v2", "x", 0.0, "y", 0.0, "width", 100.0, "height", 80.0, "fill", "#ffffff", "visible", true,
		)),
		jsonv.NewObject("op", "create", "parentId", "p1", "node", jsonv.NewObject(
			"id", "pricing", "type", "frame", "name", "Pricing", "x", 200.0, "y", 0.0, "width", 100.0, "height", 80.0, "fill", "#ddeeff", "visible", true,
		)),
	})

	targets, err := DiscoverTargets(base, head, nil)
	if err != nil {
		t.Fatalf("DiscoverTargets: %v", err)
	}
	if len(targets) != 3 {
		t.Fatalf("expected 3 targets, got %d: %+v", len(targets), targets)
	}
	if targets[0].RootID != "hero" || !targets[0].InBase || !targets[0].InHead || targets[0].Name != "Hero v2" {
		t.Fatalf("unexpected target[0]: %+v", targets[0])
	}
	if targets[1].RootID != "old" || !targets[1].InBase || targets[1].InHead {
		t.Fatalf("unexpected target[1]: %+v", targets[1])
	}
	if targets[2].RootID != "pricing" || targets[2].InBase || !targets[2].InHead {
		t.Fatalf("unexpected target[2]: %+v", targets[2])
	}

	if _, err := DiscoverTargets(base, head, []string{"missing"}); err == nil {
		t.Fatal("expected error for missing filtered root")
	}
}

func TestRewindDocumentHistory(t *testing.T) {
	doc := core.CreateDocument("Hist", "doc-hist")
	h := core.NewHistory(doc)

	if _, err := h.Apply([]any{frameOp("f1", "Hero", 0, 0, 120, 80, "#ffffff")}, "user", "create hero"); err != nil {
		t.Fatal(err)
	}
	if _, err := h.Apply([]any{jsonv.NewObject("op", "update", "id", "f1", "props", jsonv.NewObject("fill", "#ff0000"))}, "user", "paint red"); err != nil {
		t.Fatal(err)
	}
	if _, err := h.Apply([]any{jsonv.NewObject("op", "update", "id", "f1", "props", jsonv.NewObject("fill", "#0000ff"))}, "user", "paint blue"); err != nil {
		t.Fatal(err)
	}

	prev1, label1, err := RewindDocument(h.Doc(), h.Entries(), "-1")
	if err != nil {
		t.Fatalf("rewind -1: %v", err)
	}
	if got := core.GetNode(prev1, "f1").Str("fill"); got != "#ff0000" {
		t.Fatalf("expected #ff0000 at -1 (%s), got %q", label1, got)
	}

	step1, labelStep1, err := RewindDocument(h.Doc(), h.Entries(), "1")
	if err != nil {
		t.Fatalf("rewind step 1: %v", err)
	}
	if got := core.GetNode(step1, "f1").Str("fill"); got != "#ffffff" || labelStep1 != "step 1" {
		t.Fatalf("expected #ffffff at step 1, got %q (%s)", got, labelStep1)
	}

	initial, label0, err := RewindDocument(h.Doc(), h.Entries(), "0")
	if err != nil {
		t.Fatalf("rewind 0: %v", err)
	}
	if core.GetNode(initial, "f1") != nil || label0 != "initial" {
		t.Fatalf("expected empty doc at initial, got f1=%v label=%q", core.GetNode(initial, "f1"), label0)
	}

	// Original doc must remain untouched.
	if got := core.GetNode(h.Doc(), "f1").Str("fill"); got != "#0000ff" {
		t.Fatalf("original doc mutated: %q", got)
	}

	if _, _, err := RewindDocument(h.Doc(), h.Entries(), "-99"); err == nil {
		t.Fatal("expected error rewinding past history length")
	}
	if _, _, err := RewindDocument(h.Doc(), h.Entries(), "999"); err == nil {
		t.Fatal("expected error for unknown step ord")
	}
}

func TestRunPureGoVisualDiffAndArtifacts(t *testing.T) {
	base := makeBoard(t, "doc-1", "Base", []any{
		frameOp("same", "Same", 0, 0, 80, 60, "#ffffff"),
		frameOp("changed", "Changed", 100, 0, 80, 60, "#ffffff"),
		jsonv.NewObject("op", "create", "parentId", "changed", "node", jsonv.NewObject(
			"id", "box", "type", "rect", "name", "Box", "x", 10.0, "y", 10.0, "width", 40.0, "height", 40.0, "fill", "#1166cc", "visible", true,
		)),
		frameOp("removed", "Removed", 200, 0, 80, 60, "#eeeeee"),
	})
	head := makeBoard(t, "doc-1", "Head", []any{
		frameOp("same", "Same", 0, 0, 80, 60, "#ffffff"),
		frameOp("changed", "Changed", 100, 0, 80, 60, "#ffffff"),
		jsonv.NewObject("op", "create", "parentId", "changed", "node", jsonv.NewObject(
			"id", "box", "type", "rect", "name", "Box", "x", 10.0, "y", 10.0, "width", 40.0, "height", 40.0, "fill", "#cc2211", "visible", true,
		)),
		frameOp("added", "Added", 200, 0, 80, 60, "#22aa55"),
	})

	outDir := t.TempDir()
	rep, err := Run(context.Background(), Options{
		Base:          base,
		Head:          head,
		BaseLabel:     "v1",
		HeadLabel:     "v2",
		MinSimilarity: 0.99,
		OutDir:        outDir,
	})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if rep.OK {
		t.Fatalf("expected regression to fail OK, summary=%+v", rep.Summary)
	}
	if rep.Summary.Total != 4 || rep.Summary.Unchanged != 1 || rep.Summary.Changed != 1 || rep.Summary.Added != 1 || rep.Summary.Removed != 1 {
		t.Fatalf("unexpected summary: %+v", rep.Summary)
	}
	if rep.Summary.Failed != 1 {
		t.Fatalf("expected 1 failed entry (changed), got %d", rep.Summary.Failed)
	}

	// Verify artifacts on disk.
	for _, rel := range []string{"report.json", "summary.md", "changed.base.png", "changed.head.png", "changed.diff.png", "added.head.png", "removed.base.png"} {
		if _, err := os.Stat(filepath.Join(outDir, rel)); err != nil {
			t.Fatalf("expected artifact %s: %v", rel, err)
		}
	}
	// Unchanged target skips writing PNGs unless WriteAllImages is set.
	if _, err := os.Stat(filepath.Join(outDir, "same.diff.png")); !os.IsNotExist(err) {
		t.Fatalf("unexpected diff PNG for unchanged target")
	}

	// Validate report.json round-trips cleanly.
	raw, err := os.ReadFile(rep.ReportPath)
	if err != nil {
		t.Fatal(err)
	}
	var parsed Report
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("unmarshal report.json: %v", err)
	}
	if parsed.Summary.Changed != 1 || parsed.Renderer != "pure-go" {
		t.Fatalf("unexpected parsed report: %+v", parsed)
	}

	md := FormatMarkdown(rep)
	if !strings.Contains(md, "Paprika Visual Diff — FAIL") || !strings.Contains(md, "changed.diff.png") {
		t.Fatalf("unexpected markdown:\n%s", md)
	}

	// FailOnAddedRemoved also fails added/removed targets.
	strictRep, err := Run(context.Background(), Options{
		Base:               base,
		Head:               head,
		MinSimilarity:      0.5,
		FailOnAddedRemoved: true,
	})
	if err != nil {
		t.Fatalf("strict Run: %v", err)
	}
	if strictRep.OK || strictRep.Summary.Failed != 2 {
		t.Fatalf("expected 2 failures (added + removed) under FailOnAddedRemoved, got ok=%v failed=%d", strictRep.OK, strictRep.Summary.Failed)
	}
}

func TestRunRespectsThemeModes(t *testing.T) {
	base := makeBoard(t, "doc-mode", "Themed", []any{
		jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("bg", "#ffffff")),
		jsonv.NewObject("op", "set_tokens", "mode", "dark", "tokens", jsonv.NewObject("bg", "#141827")),
		frameOp("card", "Card", 0, 0, 80, 60, "$bg"),
	})
	head := makeBoard(t, "doc-mode", "Themed", []any{
		jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("bg", "#ffffff")),
		jsonv.NewObject("op", "set_tokens", "mode", "dark", "tokens", jsonv.NewObject("bg", "#cc2211")),
		frameOp("card", "Card", 0, 0, 80, 60, "$bg"),
	})

	rep, err := Run(context.Background(), Options{
		Base:          base,
		Head:          head,
		Modes:         []string{"light,dark"},
		MinSimilarity: 1.0,
	})
	if err != nil {
		t.Fatalf("Run modes: %v", err)
	}
	if len(rep.Entries) != 2 {
		t.Fatalf("expected 2 mode entries, got %d", len(rep.Entries))
	}
	if !rep.Entries[0].OK || rep.Entries[0].Mode != "light" || rep.Entries[0].Status != StatusUnchanged {
		t.Fatalf("expected light mode unchanged: %+v", rep.Entries[0])
	}
	if rep.Entries[1].OK || rep.Entries[1].Mode != "dark" || rep.Entries[1].Status != StatusChanged {
		t.Fatalf("expected dark mode regression: %+v", rep.Entries[1])
	}
}

// BenchmarkVersionDiffWorstCase measures worst-case pure-Go rendering + visualdiff across
// 8 frames (400x300 each, 20 child rects per frame, half changed) for AGENTS rule 7 profiling.
func BenchmarkVersionDiffWorstCase(b *testing.B) {
	build := func(accent string) *core.Document {
		doc := core.CreateDocument("Bench", "bench")
		var ops []any
		for i := range 8 {
			fid := "f" + string(rune('a'+i))
			ops = append(ops, frameOp(fid, "Frame "+fid, float64(i*420), 0, 400, 300, "#faf6ee"))
			for j := range 20 {
				col := "#1c91a1"
				if i%2 == 1 && j == 0 {
					col = accent
				}
				ops = append(ops, jsonv.NewObject("op", "create", "parentId", fid, "node", jsonv.NewObject(
					"id", fid+"-r"+string(rune('a'+j)), "type", "rect", "name", "R",
					"x", float64((j%5)*72+16), "y", float64((j/5)*64+16), "width", 56.0, "height", 44.0,
					"fill", col, "visible", true,
				)))
			}
		}
		res, err := core.ApplyOps(doc, ops)
		if err != nil {
			b.Fatal(err)
		}
		return res.Doc
	}
	base := build("#1c91a1")
	head := build("#c4321f")
	ctx := context.Background()
	b.ResetTimer()
	for range b.N {
		if _, err := Run(ctx, Options{Base: base, Head: head, Scale: 1, MinSimilarity: 1.0}); err != nil {
			b.Fatal(err)
		}
	}
}
