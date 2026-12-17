package server

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/render"
)

func parityFontDir(t *testing.T) string {
	t.Helper()
	dir, err := filepath.Abs(filepath.Join("testdata", "fonts"))
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestSidecarTextInOtherFontsMatchesChromium(t *testing.T) {
	dir := parityFontDir(t)
	side := &Chrome{Render: render.New(sidecarBinary(t)), Shapes: &fonts.Source{Dirs: []string{dir}, Offline: true}}
	side.Render.FontData = side.FontData
	defer side.Close()
	text := func(id string, y float64, s, family string, size, weight float64) *jsonv.Object {
		return jsonv.NewObject("type", "text", "id", id, "x", 16.0, "y", y, "width", 368.0, "height", "hug", "text", s, "fontFamily", family, "fontSize", size, "fontWeight", weight, "color", "#141827")
	}
	cases := []struct {
		name   string
		height float64
		nodes  []*jsonv.Object
	}{
		{"inter", 64, []*jsonv.Object{text("t", 12, "Inter: Waffle AVATAR, Type", "Inter", 24, 400)}},
		{"roboto", 64, []*jsonv.Object{text("t", 12, "Roboto: Waffle AVATAR, Type", "Roboto", 24, 400)}},
		{"serif", 64, []*jsonv.Object{text("t", 12, "Serif heading, bold", "Noto Serif", 28, 700)}},
		{"cjk", 64, []*jsonv.Object{text("t", 12, "日本語のテキストを描く", "Noto Sans JP", 24, 400)}},
		{"fallback", 64, []*jsonv.Object{text("t", 12, "Roboto e 漢字のひらがな", "Roboto", 24, 400)}},
		{"mixed", 152, []*jsonv.Object{
			text("a", 12, "Roboto line, Waffle", "Roboto", 20, 400),
			text("b", 56, "Serif line, bold", "Noto Serif", 22, 700),
			text("c", 104, "カタカナの漢字", "Noto Sans JP", 20, 400),
		}},
	}
	for _, c := range cases {
		doc := parityTextDoc(t, c.height, c.nodes...)
		sc, err := buildSidecarScene(doc, "board", side.shapeFonts(context.Background()))
		if err != nil || len(sc.notes()) != 0 {
			t.Fatalf("%s: %v notes %v", c.name, err, sc.notes())
		}
		if len(sc.list.Fonts) == 0 || !strings.HasPrefix(sc.list.Texts, "g ") {
			t.Fatalf("%s: expected shaped glyph run, fonts=%v texts=%q", c.name, sc.list.Fonts, sc.list.Texts)
		}
		for _, scale := range []float64{1, 2} {
			got, w, h, err := side.ScreenshotMode(context.Background(), doc, "board", scale, "")
			if err != nil {
				t.Fatal(err)
			}
			img := decodePNG(t, got)
			if img.Bounds().Dx() != w || img.Bounds().Dy() != h || w != int(400*scale) || h != int(c.height*scale) {
				t.Fatalf("%s scale %v: size %dx%d (%v)", c.name, scale, w, h, img.Bounds())
			}
			if n := darkPixels(img); n < 100 {
				t.Fatalf("%s scale %v: only %d dark pixels drawn", c.name, scale, n)
			}
		}
	}
}

func parityTextDoc(t *testing.T, height float64, nodes ...*jsonv.Object) *core.Document {
	t.Helper()
	ops := []any{jsonv.NewObject("op", "create", "node", jsonv.NewObject("type", "frame", "id", "board", "x", 0.0, "y", 0.0, "width", 400.0, "height", height, "fill", "#ffffff"))}
	for _, n := range nodes {
		ops = append(ops, jsonv.NewObject("op", "create", "parentId", "board", "node", n))
	}
	r, err := core.ApplyOps(core.CreateDocument("t", "d"), ops)
	if err != nil {
		t.Fatal(err)
	}
	return r.Doc
}
