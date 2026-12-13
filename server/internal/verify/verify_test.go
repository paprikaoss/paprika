package verify

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/render"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/visualdiff"
)

type fakeRenderer struct {
	w, h int
	c    color.RGBA
	err  error
}

func (f fakeRenderer) ScreenshotMode(_ context.Context, _ *core.Document, _ string, scale float64, mode string) ([]byte, int, int, error) {
	if f.err != nil {
		return nil, 0, 0, f.err
	}
	w, h := int(float64(f.w)*scale), int(float64(f.h)*scale)
	col := f.c
	if mode == "dark" {
		col = color.RGBA{R: 24, G: 26, B: 32, A: 255}
	}
	return solidPNG(w, h, col), w, h, nil
}

func solidPNG(w, h int, c color.RGBA) []byte {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.SetRGBA(x, y, c)
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func makeBoardDoc(t testing.TB) *core.Document {
	t.Helper()
	doc := core.CreateDocument("Verify Boards", "doc-verify")
	res, err := core.ApplyOps(doc, []any{
		jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("bg", "#ffffff", "ink", "#111111", "accent", "#d9462f")),
		jsonv.NewObject("op", "set_tokens", "mode", "dark", "tokens", jsonv.NewObject("bg", "#14161f", "ink", "#f4f5f7")),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"id", "comp-btn", "type", "frame", "name", "Btn", "component", true,
			"x", 0.0, "y", 400.0, "width", 80.0, "height", 32.0, "fill", "$accent", "radius", 6.0, "visible", true,
		)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"id", "screen-main", "type", "frame", "name", "Main Screen",
			"x", 0.0, "y", 0.0, "width", 320.0, "height", 200.0, "fill", "$bg", "visible", true,
			"children", []any{
				jsonv.NewObject("id", "title", "type", "text", "x", 16.0, "y", 16.0, "width", 200.0, "height", 28.0, "text", "Hello Paprika", "fontSize", 18.0, "color", "$ink", "visible", true),
				jsonv.NewObject("id", "btn-use", "type", "frame", "instanceOf", "comp-btn", "x", 16.0, "y", 64.0, "width", 80.0, "height", 32.0, "visible", true),
			},
		)),
		jsonv.NewObject("op", "create", "node", jsonv.NewObject(
			"id", "other-screen", "type", "frame", "name", "Unrelated",
			"x", 500.0, "y", 0.0, "width", 120.0, "height", 120.0, "fill", "#eeeeee", "visible", true,
		)),
	})
	if err != nil {
		t.Fatalf("ApplyOps: %v", err)
	}
	return res.Doc
}

func writeBoardFile(t testing.TB, dir, name string, doc *core.Document) string {
	t.Helper()
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, []byte(jsonv.Stringify(doc, "  ")), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestManifestValidationAndDirectoryLoading(t *testing.T) {
	valid := Manifest{
		SchemaVersion: SchemaVersion,
		Screen:        "workspace-fonts",
		Mode:          "light",
		Board:         "board.paprika.json",
		FrameID:       "screen-main",
		Width:         320,
		Height:        200,
	}
	if err := valid.Validate(); err != nil {
		t.Fatalf("expected valid manifest, got %v", err)
	}

	cases := []struct {
		name string
		edit func(*Manifest)
		want string
	}{
		{"bad schemaVersion", func(m *Manifest) { m.SchemaVersion = 2 }, "schemaVersion"},
		{"bad screen slug", func(m *Manifest) { m.Screen = "Bad Screen!" }, "invalid screen"},
		{"bad mode", func(m *Manifest) { m.Mode = "sepia" }, "invalid mode"},
		{"missing source", func(m *Manifest) { m.Board = "" }, "exactly one"},
		{"both sources", func(m *Manifest) { m.DB = "a.db" }, "exactly one"},
		{"missing frameId", func(m *Manifest) { m.FrameID = "" }, "frameId"},
		{"zero width", func(m *Manifest) { m.Width = 0 }, "positive width"},
		{"mask without reason", func(m *Manifest) {
			m.Masks = []visualdiff.Mask{{X: 0, Y: 0, Width: 10, Height: 10, Reason: "   "}}
		}, "no reason"},
		{"negative mask origin", func(m *Manifest) {
			m.Masks = []visualdiff.Mask{{X: -1, Y: 0, Width: 10, Height: 10, Reason: "clock"}}
		}, "negative origin"},
		{"bad capture locale", func(m *Manifest) {
			m.Capture = &CaptureSpec{Locale: "fr-FR"}
		}, "capture.locale"},
		{"bad capture scenario", func(m *Manifest) {
			m.Capture = &CaptureSpec{Scenario: "Bad Name!"}
		}, "capture.scenario"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m := valid
			tc.edit(&m)
			err := m.Validate()
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected error containing %q, got %v", tc.want, err)
			}
		})
	}

	// Duplicate (screen, mode) in directory is rejected.
	dir := t.TempDir()
	if err := SaveManifest(filepath.Join(dir, "a.manifest.json"), valid); err != nil {
		t.Fatal(err)
	}
	if err := SaveManifest(filepath.Join(dir, "b.manifest.json"), valid); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadManifests(dir); err == nil || !strings.Contains(err.Error(), "duplicate manifest") {
		t.Fatalf("expected duplicate manifest error, got %v", err)
	}

	// Unknown JSON fields are rejected.
	badJSON := filepath.Join(t.TempDir(), "unknown.manifest.json")
	if err := os.WriteFile(badJSON, []byte(`{"schemaVersion":1,"screen":"ok","mode":"light","board":"b.json","frameId":"f","width":10,"height":10,"typo":true}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadManifest(badJSON); err == nil {
		t.Fatal("expected unknown field error")
	}
}

func TestFrameHashDeterminismAndSensitivity(t *testing.T) {
	doc := makeBoardDoc(t)
	hLight1, err := FrameHash(doc, "screen-main", "light", 1)
	if err != nil {
		t.Fatal(err)
	}
	hLight2, err := FrameHash(doc, "screen-main", "light", 1)
	if err != nil {
		t.Fatal(err)
	}
	if hLight1 != hLight2 || !strings.HasPrefix(hLight1, "sha256:") {
		t.Fatalf("expected deterministic sha256 hash, got %q and %q", hLight1, hLight2)
	}

	// Different mode produces a different hash (dark mode token overrides differ).
	hDark, err := FrameHash(doc, "screen-main", "dark", 1)
	if err != nil {
		t.Fatal(err)
	}
	if hDark == hLight1 {
		t.Fatal("expected different FrameHash for light vs dark mode")
	}

	// Editing an unrelated frame does NOT change screen-main's hash.
	resUnrelated, err := core.ApplyOps(doc, []any{
		jsonv.NewObject("op", "update", "id", "other-screen", "props", jsonv.NewObject("fill", "#00ff00")),
	})
	if err != nil {
		t.Fatal(err)
	}
	hAfterUnrelated, err := FrameHash(resUnrelated.Doc, "screen-main", "light", 1)
	if err != nil {
		t.Fatal(err)
	}
	if hAfterUnrelated != hLight1 {
		t.Fatalf("editing unrelated frame changed FrameHash: %s != %s", hAfterUnrelated, hLight1)
	}

	// Editing a child text node changes FrameHash.
	resText, err := core.ApplyOps(doc, []any{
		jsonv.NewObject("op", "update", "id", "title", "props", jsonv.NewObject("text", "Tampered")),
	})
	if err != nil {
		t.Fatal(err)
	}
	if h, _ := FrameHash(resText.Doc, "screen-main", "light", 1); h == hLight1 {
		t.Fatal("editing child text did not change FrameHash")
	}

	// Editing a referenced token changes FrameHash.
	resTok, err := core.ApplyOps(doc, []any{
		jsonv.NewObject("op", "set_tokens", "tokens", jsonv.NewObject("bg", "#f9f9f9")),
	})
	if err != nil {
		t.Fatal(err)
	}
	if h, _ := FrameHash(resTok.Doc, "screen-main", "light", 1); h == hLight1 {
		t.Fatal("editing referenced token did not change FrameHash")
	}

	// Editing the master component referenced by an instance inside the frame changes FrameHash.
	resComp, err := core.ApplyOps(doc, []any{
		jsonv.NewObject("op", "update", "id", "comp-btn", "props", jsonv.NewObject("radius", 12.0)),
	})
	if err != nil {
		t.Fatal(err)
	}
	if h, _ := FrameHash(resComp.Doc, "screen-main", "light", 1); h == hLight1 {
		t.Fatal("editing referenced instanceOf component did not change FrameHash")
	}
}

func TestRenderAndCheckReferenceDetectsTampering(t *testing.T) {
	dir := t.TempDir()
	doc := makeBoardDoc(t)
	writeBoardFile(t, dir, "boards.paprika.json", doc)

	mPath := filepath.Join(dir, "main.light.manifest.json")
	m := Manifest{
		SchemaVersion: SchemaVersion,
		Screen:        "main",
		Mode:          "light",
		Board:         "boards.paprika.json",
		FrameID:       "screen-main",
		Width:         320,
		Height:        200,
	}
	if err := SaveManifest(mPath, m); err != nil {
		t.Fatal(err)
	}
	lm, err := LoadManifest(mPath)
	if err != nil {
		t.Fatal(err)
	}

	// Checking before rendering fails clearly.
	stUnrendered, err := CheckReference(lm)
	if err != nil {
		t.Fatal(err)
	}
	if stUnrendered.OK || len(stUnrendered.Issues) == 0 {
		t.Fatalf("expected unrendered manifest to fail check, got %+v", stUnrendered)
	}

	// Wrong rendered dimensions fail RenderReference.
	badR := fakeRenderer{w: 300, h: 200, c: color.RGBA{R: 255, G: 255, B: 255, A: 255}}
	if _, err := RenderReference(t.Context(), lm, badR, true); err == nil || !strings.Contains(err.Error(), "manifest expects 320x200") {
		t.Fatalf("expected size mismatch error, got %v", err)
	}

	// Render and write reference + manifest hashes.
	goodR := fakeRenderer{w: 320, h: 200, c: color.RGBA{R: 255, G: 255, B: 255, A: 255}}
	stWrote, err := RenderReference(t.Context(), lm, goodR, true)
	if err != nil {
		t.Fatalf("RenderReference: %v", err)
	}
	if !stWrote.OK || !stWrote.Wrote {
		t.Fatalf("expected OK & Wrote, got %+v", stWrote)
	}

	// Reload manifest and verify CheckReference + CheckReferenceFresh pass.
	lm, err = LoadManifest(mPath)
	if err != nil {
		t.Fatal(err)
	}
	stOK, err := CheckReference(lm)
	if err != nil || !stOK.OK {
		t.Fatalf("expected CheckReference OK, got st=%+v err=%v", stOK, err)
	}
	stFresh, err := CheckReferenceFresh(t.Context(), lm, goodR)
	if err != nil || !stFresh.OK {
		t.Fatalf("expected CheckReferenceFresh OK, got st=%+v err=%v", stFresh, err)
	}

	// Tamper 1: overwrite reference PNG on disk -> detected immediately!
	origPNG, err := os.ReadFile(stWrote.ReferencePath)
	if err != nil {
		t.Fatal(err)
	}
	tamperedPNG := solidPNG(320, 200, color.RGBA{R: 250, G: 250, B: 250, A: 255})
	if err := os.WriteFile(stWrote.ReferencePath, tamperedPNG, 0o644); err != nil {
		t.Fatal(err)
	}
	stTamperedPNG, err := CheckReference(lm)
	if err != nil {
		t.Fatal(err)
	}
	if stTamperedPNG.OK || !strings.Contains(strings.Join(stTamperedPNG.Issues, "; "), "edited on disk") {
		t.Fatalf("expected edited-PNG detection, got %+v", stTamperedPNG)
	}
	if err := os.WriteFile(stWrote.ReferencePath, origPNG, 0o644); err != nil {
		t.Fatal(err)
	}

	// Tamper 2: edit the board frame -> detected via FrameHash!
	editedDoc, err := core.ApplyOps(doc, []any{
		jsonv.NewObject("op", "update", "id", "title", "props", jsonv.NewObject("text", "Cheated")),
	})
	if err != nil {
		t.Fatal(err)
	}
	writeBoardFile(t, dir, "boards.paprika.json", editedDoc.Doc)
	stTamperedBoard, err := CheckReference(lm)
	if err != nil {
		t.Fatal(err)
	}
	if stTamperedBoard.OK || !strings.Contains(strings.Join(stTamperedBoard.Issues, "; "), "changed on board") {
		t.Fatalf("expected edited-board detection, got %+v", stTamperedBoard)
	}
}

func TestRenderReferenceWithSQLiteAndRealPaprikaRender(t *testing.T) {
	dir := t.TempDir()
	doc := makeBoardDoc(t)

	// Store board in a SQLite database and load via manifest db + workspace.
	dbPath := filepath.Join(dir, "boards.db")
	db, err := server.OpenDB(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := server.ImportDocument(db, []byte(jsonv.Stringify(doc, "")), true); err != nil {
		db.Close()
		t.Fatal(err)
	}
	db.Close()

	mPath := filepath.Join(dir, "main.dark.manifest.json")
	m := Manifest{
		SchemaVersion: SchemaVersion,
		Screen:        "main",
		Mode:          "dark",
		Workspace:     "doc-verify",
		DB:            "boards.db",
		FrameID:       "screen-main",
		Width:         320,
		Height:        200,
	}
	if err := SaveManifest(mPath, m); err != nil {
		t.Fatal(err)
	}
	lm, err := LoadManifest(mPath)
	if err != nil {
		t.Fatal(err)
	}

	bin, err := render.FindBinary()
	if err != nil {
		t.Skipf("paprika-render binary not built: %v", err)
	}
	shot := &server.Chrome{}
	shot.Render = render.New(bin)
	shot.Render.FontData = shot.FontData
	defer shot.Close()

	st, err := RenderReference(t.Context(), lm, shot, true)
	if err != nil {
		t.Fatalf("real paprika-render RenderReference: %v", err)
	}
	if !st.OK || !st.Wrote || st.Width != 320 || st.Height != 200 {
		t.Fatalf("unexpected real render status: %+v", st)
	}
	lm, err = LoadManifest(mPath)
	if err != nil {
		t.Fatal(err)
	}
	if lm.Manifest.Reference == nil || lm.Manifest.Reference.Painter != PainterName {
		t.Fatalf("unexpected recorded reference: %+v", lm.Manifest.Reference)
	}
	stFresh, err := CheckReferenceFresh(t.Context(), lm, shot)
	if err != nil || !stFresh.OK {
		t.Fatalf("CheckReferenceFresh with real paprika-render failed: st=%+v err=%v", stFresh, err)
	}
}

func BenchmarkFrameHashAndCheck(b *testing.B) {
	dir := b.TempDir()
	doc := makeBoardDoc(b)
	writeBoardFile(b, dir, "boards.paprika.json", doc)
	mPath := filepath.Join(dir, "main.light.manifest.json")
	m := Manifest{
		SchemaVersion: SchemaVersion,
		Screen:        "main",
		Mode:          "light",
		Board:         "boards.paprika.json",
		FrameID:       "screen-main",
		Width:         320,
		Height:        200,
	}
	if err := SaveManifest(mPath, m); err != nil {
		b.Fatal(err)
	}
	lm, err := LoadManifest(mPath)
	if err != nil {
		b.Fatal(err)
	}
	r := fakeRenderer{w: 320, h: 200, c: color.RGBA{R: 255, G: 255, B: 255, A: 255}}
	if _, err := RenderReference(context.Background(), lm, r, true); err != nil {
		b.Fatal(err)
	}
	lm, err = LoadManifest(mPath)
	if err != nil {
		b.Fatal(err)
	}

	b.Run("FrameHash", func(b *testing.B) {
		for range b.N {
			if _, err := FrameHash(doc, "screen-main", "light", 1); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("CheckReference", func(b *testing.B) {
		for range b.N {
			st, err := CheckReference(lm)
			if err != nil || !st.OK {
				b.Fatalf("st=%+v err=%v", st, err)
			}
		}
	})
}
