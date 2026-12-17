package server

import (
	"context"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/pressly/goose/v3"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func makeSpriteCel(fill byte, size int) *jsonv.Object {
	px := make([]byte, size*size)
	for i := range px {
		px[i] = fill
	}
	return jsonv.NewObject("x", 0.0, "y", 0.0, "w", float64(size), "h", float64(size), "data", core.EncodeCel(px, 1))
}

func TestSpriteCelsPerRowPersistenceAndLifecycle(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sprite-cels.db")
	s, err := OpenStore(path, OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })

	// Create a 2-frame sprite with 4 frames of cels on one layer.
	cels := jsonv.NewObject(
		"0", makeSpriteCel(1, 32),
		"1", makeSpriteCel(2, 32),
		"2", makeSpriteCel(3, 32),
	)
	palette := []any{
		jsonv.NewObject("color", "#000000"),
		jsonv.NewObject("color", "#ff0000"),
		jsonv.NewObject("color", "#00ff00"),
		jsonv.NewObject("color", "#0000ff"),
	}
	frames := []any{
		jsonv.NewObject("durationMs", 100.0),
		jsonv.NewObject("durationMs", 100.0),
		jsonv.NewObject("durationMs", 100.0),
		jsonv.NewObject("durationMs", 100.0),
	}
	createOp := jsonv.NewObject("op", "create", "parentId", nil, "node", jsonv.NewObject(
		"type", "sprite", "id", "spr", "name", "Hero",
		"x", 0.0, "y", 0.0, "width", 32.0, "height", 32.0,
		"gridWidth", 32.0, "gridHeight", 32.0, "frames", frames,
		"palette", palette,
		"children", []any{jsonv.NewObject("type", "sprite_layer", "id", "lay", "name", "Base", "cels", cels)},
	))
	if _, err := s.Apply([]any{createOp}, "create sprite", "test"); err != nil {
		t.Fatal(err)
	}

	// nodes.data must store only the tiny stripped shell ("cels":{}); cels live in sprite_cels.
	var nodeData string
	if err := s.DB().QueryRow(`SELECT data FROM nodes WHERE doc_id = ? AND id = 'lay'`, s.DocID()).Scan(&nodeData); err != nil {
		t.Fatal(err)
	}
	if len(nodeData) > 512 {
		t.Fatalf("sprite_layer row in nodes should be stripped, got %d bytes", len(nodeData))
	}
	var celCount int
	if err := s.DB().QueryRow(`SELECT COUNT(*) FROM sprite_cels WHERE doc_id = ? AND node_id = 'lay'`, s.DocID()).Scan(&celCount); err != nil {
		t.Fatal(err)
	}
	if celCount != 3 {
		t.Fatalf("sprite_cels count = %d, want 3", celCount)
	}

	// Paint on frame 1: only frame 1 changes; cold reload matches in-memory doc exactly.
	before0 := ""
	before1 := ""
	_ = s.DB().QueryRow(`SELECT data FROM sprite_cels WHERE doc_id = ? AND node_id = 'lay' AND frame = '0'`, s.DocID()).Scan(&before0)
	_ = s.DB().QueryRow(`SELECT data FROM sprite_cels WHERE doc_id = ? AND node_id = 'lay' AND frame = '1'`, s.DocID()).Scan(&before1)
	paintOp := jsonv.NewObject("op", "paint", "id", "lay", "frame", 1.0, "runs", []any{
		jsonv.NewObject("x", 0.0, "y", 0.0, "values", []any{3.0, 3.0, 3.0}),
	})
	if _, err := s.Apply([]any{paintOp}, "paint", "test"); err != nil {
		t.Fatal(err)
	}
	after0, after1 := "", ""
	_ = s.DB().QueryRow(`SELECT data FROM sprite_cels WHERE doc_id = ? AND node_id = 'lay' AND frame = '0'`, s.DocID()).Scan(&after0)
	_ = s.DB().QueryRow(`SELECT data FROM sprite_cels WHERE doc_id = ? AND node_id = 'lay' AND frame = '1'`, s.DocID()).Scan(&after1)
	if after0 != before0 || after1 == before1 {
		t.Fatalf("expected only frame 1 to change in sprite_cels")
	}

	assertReloadMatches := func(step string) {
		t.Helper()
		reloaded, _, err := LoadDocument(s.DB(), s.DocID())
		if err != nil {
			t.Fatalf("%s: reload failed: %v", step, err)
		}
		if !jsonv.Equal(reloaded, s.Doc()) {
			t.Fatalf("%s: reloaded document differs from in-memory document", step)
		}
	}
	assertReloadMatches("after paint")

	// Update layer metadata (name) without touching cels.
	if _, err := s.Apply([]any{jsonv.NewObject("op", "update", "id", "lay", "props", jsonv.NewObject("name", "Body"))}, "rename layer", "test"); err != nil {
		t.Fatal(err)
	}
	assertReloadMatches("after rename")

	// Clear cel on frame 2: row must be deleted from sprite_cels.
	if _, err := s.Apply([]any{jsonv.NewObject("op", "paint", "id", "lay", "frame", 2.0, "cel", nil)}, "clear cel", "test"); err != nil {
		t.Fatal(err)
	}
	if err := s.DB().QueryRow(`SELECT COUNT(*) FROM sprite_cels WHERE doc_id = ? AND node_id = 'lay'`, s.DocID()).Scan(&celCount); err != nil {
		t.Fatal(err)
	}
	if celCount != 2 {
		t.Fatalf("sprite_cels count after cel clear = %d, want 2", celCount)
	}
	assertReloadMatches("after clear cel")

	// Undo clear cel + undo rename + undo paint, then redo them all.
	for _, label := range []string{"undo clear", "undo rename", "undo paint"} {
		if _, err := s.Undo("test"); err != nil {
			t.Fatalf("%s: %v", label, err)
		}
		assertReloadMatches(label)
	}
	for _, label := range []string{"redo paint", "redo rename", "redo clear"} {
		if _, err := s.Redo("test"); err != nil {
			t.Fatalf("%s: %v", label, err)
		}
		assertReloadMatches(label)
	}

	// Delete the sprite_layer node: sprite_cels rows must be cleaned up.
	if _, err := s.Apply([]any{jsonv.NewObject("op", "delete", "id", "lay")}, "delete layer", "test"); err != nil {
		t.Fatal(err)
	}
	if err := s.DB().QueryRow(`SELECT COUNT(*) FROM sprite_cels WHERE doc_id = ?`, s.DocID()).Scan(&celCount); err != nil {
		t.Fatal(err)
	}
	if celCount != 0 {
		t.Fatalf("orphan sprite_cels rows after deleting layer: %d", celCount)
	}
	assertReloadMatches("after delete layer")

	// Undo layer delete restores both the node and its sprite_cels rows.
	if _, err := s.Undo("test"); err != nil {
		t.Fatal(err)
	}
	if err := s.DB().QueryRow(`SELECT COUNT(*) FROM sprite_cels WHERE doc_id = ? AND node_id = 'lay'`, s.DocID()).Scan(&celCount); err != nil {
		t.Fatal(err)
	}
	if celCount != 2 {
		t.Fatalf("sprite_cels count after undo delete = %d, want 2", celCount)
	}
	assertReloadMatches("after undo delete layer")

	// Export -> ImportDocument(replace: true) preserves cels and leaves no stale rows.
	exported, err := ExportDocument(s.DB(), s.DocID())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ImportDocument(s.DB(), []byte(exported), true); err != nil {
		t.Fatal(err)
	}
	assertReloadMatches("after replace import")
}

func TestMigration18MovesInlineSpriteCelsToTable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "pre-v18.db")
	db := rawDB(t, path)

	// Apply migrations 1..17 only (before sprite_cels existed).
	pre18 := make([]*goose.Migration, 0, len(goMigrations)-1)
	for _, m := range goMigrations {
		if m.Version < 18 {
			pre18 = append(pre18, m)
		}
	}
	if _, err := migrateDB(context.Background(), db, path, nil, migrationFiles, pre18); err != nil {
		t.Fatal(err)
	}

	cel0 := makeSpriteCel(1, 16)
	cel1 := makeSpriteCel(2, 16)
	spr := jsonv.NewObject(
		"id", "spr", "type", "sprite", "name", "Legacy", "parentId", nil,
		"x", 0.0, "y", 0.0, "width", 16.0, "height", 16.0, "rotation", 0.0,
		"opacity", 1.0, "visible", true, "locked", false,
		"gridWidth", 16.0, "gridHeight", 16.0,
		"frames", []any{jsonv.NewObject("durationMs", 100.0), jsonv.NewObject("durationMs", 100.0)},
		"palette", []any{jsonv.NewObject("color", "#000000"), jsonv.NewObject("color", "#ff0000"), jsonv.NewObject("color", "#00ff00")},
		"children", []any{"lay"},
	)
	lay := jsonv.NewObject(
		"id", "lay", "type", "sprite_layer", "name", "Base", "parentId", "spr",
		"opacity", 1.0, "visible", true, "locked", false,
		"cels", jsonv.NewObject("0", cel0, "1", cel1),
	)
	if _, err := db.Exec(`INSERT INTO documents(id, format, name, root_ids, version, created_at, updated_at) VALUES ('d1', 'paprika/1', 'Legacy', '["spr"]', 1, 1, 1)`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO nodes(doc_id, id, ord, parent_id, type, name, data) VALUES ('d1', 'spr', 0, NULL, 'sprite', 'Legacy', ?)`, jsonv.Stringify(spr, "")); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO nodes(doc_id, id, ord, parent_id, type, name, data) VALUES ('d1', 'lay', 1, 'spr', 'sprite_layer', 'Base', ?)`, jsonv.Stringify(lay, "")); err != nil {
		t.Fatal(err)
	}
	db.Close()

	// Opening with OpenStore runs migration 18 and moves inline cels into sprite_cels.
	s, err := OpenStore(path, OpenOptions{DocID: "d1", Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })

	var nodeData string
	if err := s.DB().QueryRow(`SELECT data FROM nodes WHERE doc_id = 'd1' AND id = 'lay'`).Scan(&nodeData); err != nil {
		t.Fatal(err)
	}
	if len(nodeData) > 512 {
		t.Fatalf("migrated sprite_layer nodes.data should be stripped, got %d bytes", len(nodeData))
	}
	var celCount int
	if err := s.DB().QueryRow(`SELECT COUNT(*) FROM sprite_cels WHERE doc_id = 'd1' AND node_id = 'lay'`).Scan(&celCount); err != nil {
		t.Fatal(err)
	}
	if celCount != 2 {
		t.Fatalf("migrated sprite_cels count = %d, want 2", celCount)
	}
	loadedLayer := core.GetNode(s.Doc(), "lay")
	if loadedLayer == nil || !jsonv.Equal(loadedLayer.Obj("cels").Obj("0"), cel0) || !jsonv.Equal(loadedLayer.Obj("cels").Obj("1"), cel1) {
		t.Fatalf("migrated cels did not round-trip identically")
	}
}

func BenchmarkWorstCaseSpriteStroke(b *testing.B) {
	const (
		size   = 256
		layers = 8
		frames = 24
	)
	path := filepath.Join(b.TempDir(), "sprite-bench.db")
	s, err := OpenStore(path, OpenOptions{Poll: -1})
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { s.Close() })

	palette := make([]any, 16)
	for i := range 16 {
		palette[i] = jsonv.NewObject("color", "#112233")
	}
	frameList := make([]any, frames)
	for i := range frames {
		frameList[i] = jsonv.NewObject("durationMs", 100.0)
	}
	children := make([]any, layers)
	for l := range layers {
		cels := jsonv.NewObject()
		for f := range frames {
			px := make([]byte, size*size)
			for p := range px {
				px[p] = byte((p*31 + l*7 + f*13) % 16)
			}
			cels.Set(strconv.Itoa(f), jsonv.NewObject("x", 0.0, "y", 0.0, "w", float64(size), "h", float64(size), "data", core.EncodeCel(px, 1)))
		}
		children[l] = jsonv.NewObject("type", "sprite_layer", "id", "spl"+strconv.Itoa(l), "name", "L"+strconv.Itoa(l), "cels", cels)
	}
	createOp := jsonv.NewObject("op", "create", "parentId", nil, "node", jsonv.NewObject(
		"type", "sprite", "id", "spr", "name", "PerfSprite",
		"x", 0.0, "y", 0.0, "width", float64(size), "height", float64(size),
		"gridWidth", float64(size), "gridHeight", float64(size),
		"frames", frameList, "palette", palette, "children", children,
	))
	if _, err := s.Apply([]any{createOp}, "create", "bench"); err != nil {
		b.Fatal(err)
	}
	runs := make([]any, 200)
	for k := range 200 {
		runs[k] = jsonv.NewObject("x", float64((k*37)%size), "y", float64(k), "values", []any{float64(k % 16)})
	}
	// Prime writeJournaled path with 1 stroke.
	if _, err := s.Apply([]any{jsonv.NewObject("op", "paint", "id", "spl0", "frame", 0.0, "runs", runs)}, "prime", "bench"); err != nil {
		b.Fatal(err)
	}

	b.ResetTimer()
	for i := range b.N {
		op := jsonv.NewObject("op", "paint", "id", "spl"+strconv.Itoa(i%layers), "frame", float64((i*3)%frames), "runs", runs)
		if _, err := s.Apply([]any{op}, "paint", "bench"); err != nil {
			b.Fatal(err)
		}
	}
}
