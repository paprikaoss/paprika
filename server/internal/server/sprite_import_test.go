package server

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/aseprite"
	"github.com/paprikaoss/paprika/server/internal/aseprite/asetest"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func spriteDataURL(mime string, b []byte) string {
	return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(b)
}

func pngOf(t *testing.T, w, h int, px map[[2]int]color.NRGBA) []byte {
	t.Helper()
	m := image.NewNRGBA(image.Rect(0, 0, w, h))
	for p, c := range px {
		m.SetNRGBA(p[0], p[1], c)
	}
	var b bytes.Buffer
	if err := png.Encode(&b, m); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func importAse() *aseprite.File {
	return &aseprite.File{
		Width: 4, Height: 3, Depth: 8,
		Palette: []aseprite.Color{{A: 0}, {R: 255, A: 255, Name: "red"}, {B: 255, A: 255}},
		Layers: []aseprite.Layer{
			{Name: "body", Visible: true, Opacity: 255},
			{Name: "gear", Type: aseprite.LayerGroup, Visible: false, Opacity: 255},
			{Name: "hat", ChildLevel: 1, Visible: true, Opacity: 51, BlendMode: 1},
			{Name: "addfx", ChildLevel: 1, Visible: true, Opacity: 255, BlendMode: 16},
			{Name: "map", Type: aseprite.LayerTilemap, Visible: true, Opacity: 255},
		},
		Frames: []aseprite.Frame{
			{Duration: 120, Cels: []aseprite.Cel{
				{Layer: 0, X: -1, Y: 1, W: 3, H: 2, Opacity: 255, Link: -1, Pixels: []byte{1, 1, 2, 0, 2, 1}},
				{Layer: 2, X: 2, Y: 0, W: 1, H: 1, Opacity: 128, ZIndex: 1, Link: -1, Pixels: []byte{2}},
			}},
			{Duration: 80, Cels: []aseprite.Cel{{Layer: 0, Opacity: 255, Link: 0}}},
		},
		Tags: []aseprite.Tag{{Name: "idle", From: 0, To: 1, Direction: "pingpong", Repeat: 2}},
	}
}

func TestImportSpriteAseprite(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	r, text := callTool(t, m, "import_sprite", obj("src", spriteDataURL("application/octet-stream", asetest.Encode(importAse(), asetest.Options{Slices: 1})), "name", "Knight"))
	if r == nil {
		t.Fatal(text)
	}
	sc := r.Obj("structuredContent")
	if sc.Str("colorMode") != "indexed" || sc.Num("frames") != 2 || sc.Num("paletteSize") != 3 || sc.Num("pixelScale") != 32 || !slices.Equal(sc.Arr("tags"), []any{"idle"}) {
		t.Fatalf("result %v", sc)
	}
	warnings := strings.Join(sc.Strings("warnings"), "\n")
	for _, w := range []string{"tilemap layers skipped (map)", "blend modes imported as normal (addfx)", "1 cel with opacity below 100%", "1 cel with a z-index", "1 cel cut to the canvas", "1 slice skipped"} {
		if !strings.Contains(warnings, w) {
			t.Errorf("missing warning %q in\n%s", w, warnings)
		}
	}
	nodes := s.Doc().Obj("nodes")
	sprite := nodes.Obj(sc.Str("spriteId"))
	if sprite.Str("name") != "Knight" || sprite.Arr("frames")[0].(*jsonv.Object).Num("duration") != 120 || sprite.Arr("palette")[1].(*jsonv.Object).Str("name") != "red" {
		t.Fatalf("sprite %v", sprite)
	}
	if tag := sprite.Arr("tags")[0].(*jsonv.Object); tag.Str("direction") != "pingpong" || tag.Num("repeat") != 2 {
		t.Fatalf("tag %v", tag)
	}
	layers := sc.Strings("layerIds")
	hat := nodes.Obj(layers[1])
	if len(layers) != 3 || hat.Str("name") != "hat" || !hat.Bool("visible") || hat.Str("groupId") != "g_1" || hat.Num("opacity") != 0.2 || hat.Str("blendMode") != "multiply" {
		t.Fatalf("layers %v hat %v", layers, hat)
	}
	groups := sprite.Arr("layerGroups")
	if len(groups) != 1 || groups[0].(*jsonv.Object).Str("name") != "gear" || groups[0].(*jsonv.Object).Bool("visible") {
		t.Fatalf("layerGroups %v", groups)
	}
	for f := range 2 {
		if rows := pixelRows(t, m, layers[0], "frame", float64(f)); !slices.Equal(rows, []string{"....", "12..", "21.."}) {
			t.Fatalf("frame %d rows %v", f, rows)
		}
	}
	if nodes.Obj(layers[0]).Obj("cels").Obj("1").Num("link") != 0 {
		t.Fatal("frame 1 must stay linked")
	}
}

func TestImportSpritePNGSheetAndFrames(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	red, blue := color.NRGBA{255, 0, 0, 255}, color.NRGBA{0, 0, 255, 128}
	sheet := pngOf(t, 11, 2, map[[2]int]color.NRGBA{{0, 0}: red, {4, 1}: blue, {6, 0}: red, {7, 0}: blue})
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "walk.png"), sheet, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(ImportDirsEnv, dir)
	r, text := callTool(t, m, "import_sprite", obj("src", "walk.png", "slice", obj("width", 2.0, "height", 2.0, "spacing", 1.0), "duration", 90.0, "tags", []any{obj("name", "walk", "from", 0.0, "to", 2.0)}))
	if r == nil {
		t.Fatal(text)
	}
	sc := r.Obj("structuredContent")
	if sc.Num("frames") != 3 || sc.Str("colorMode") != "indexed" || sc.Num("paletteSize") != 3 || !strings.Contains(strings.Join(sc.Strings("warnings"), ""), "1 empty cell") {
		t.Fatalf("sheet %v", sc)
	}
	sprite := s.Doc().Obj("nodes").Obj(sc.Str("spriteId"))
	if sprite.Str("name") != "walk" || sprite.Arr("frames")[2].(*jsonv.Object).Num("duration") != 90 || sprite.Arr("palette")[2].(*jsonv.Object).Str("color") != "#0000ff80" {
		t.Fatalf("sprite %v", sprite)
	}
	layer := sc.Strings("layerIds")[0]
	for f, want := range [][]string{{"1.", ".."}, {"..", ".2"}, {"12", ".."}} {
		if rows := pixelRows(t, m, layer, "frame", float64(f)); !slices.Equal(rows, want) {
			t.Fatalf("frame %d rows %v want %v", f, rows, want)
		}
	}
	a := spriteDataURL("image/png", pngOf(t, 2, 1, map[[2]int]color.NRGBA{{0, 0}: red}))
	b := spriteDataURL("image/png", pngOf(t, 2, 1, map[[2]int]color.NRGBA{{1, 0}: red}))
	r, text = callTool(t, m, "import_sprite", obj("src", []any{a, b}, "colorMode", "rgba"))
	if r == nil {
		t.Fatal(text)
	}
	if sc := r.Obj("structuredContent"); sc.Num("frames") != 2 || sc.Str("colorMode") != "rgba" || s.Doc().Obj("nodes").Obj(sc.Str("spriteId")).Str("name") != "Sprite" {
		t.Fatalf("frames %v", sc)
	}
}

func TestImportSpriteManyColorsFallsBackToRGBA(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	px := map[[2]int]color.NRGBA{}
	for x := range 300 {
		px[[2]int{x, 0}] = color.NRGBA{uint8(x), uint8(x / 256), 0, 255}
	}
	src := spriteDataURL("image/png", pngOf(t, 300, 1, px))
	r, text := callTool(t, m, "import_sprite", obj("src", src))
	if r == nil || r.Obj("structuredContent").Str("colorMode") != "rgba" || !strings.Contains(text, "imported as RGBA") {
		t.Fatalf("auto: %s", text)
	}
	if r, text := callTool(t, m, "import_sprite", obj("src", src, "colorMode", "indexed")); r != nil || !strings.Contains(text, "more than 255 colors") {
		t.Fatalf("indexed: %s", text)
	}
}

func TestImportSpriteErrors(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	ase := spriteDataURL("application/octet-stream", asetest.Encode(importAse(), asetest.Options{}))
	big := importAse()
	big.Width = 2000
	onlyGroup := importAse()
	onlyGroup.Layers = []aseprite.Layer{{Name: "g", Type: aseprite.LayerGroup, Visible: true}}
	onlyGroup.Frames = []aseprite.Frame{{Duration: 100}}
	small := spriteDataURL("image/png", pngOf(t, 2, 2, nil))
	wide := spriteDataURL("image/png", pngOf(t, 3, 2, nil))
	for _, c := range []struct {
		args *jsonv.Object
		want string
	}{
		{obj("src", ase, "slice", obj("width", 1.0, "height", 1.0)), "slice does not apply to an .aseprite file"},
		{obj("src", []any{ase, small}), "imported alone"},
		{obj("src", spriteDataURL("application/octet-stream", asetest.Encode(big, asetest.Options{}))), "the cap is 1024×1024"},
		{obj("src", spriteDataURL("application/octet-stream", asetest.Encode(onlyGroup, asetest.Options{}))), "no image layer"},
		{obj("src", []any{small, wide}), "frame 1 is 3×2; frame 0 is 2×2"},
		{obj("src", "data:image/gif;base64,R0lGODlhAQABAAAAACw="), "export the frames as PNG"},
		{obj("src", small, "slice", obj("width", 4.0, "height", 4.0)), "does not fit"},
		{obj("src", small, "slice", obj("width", 1.0, "height", 1.0, "count", 9.0)), "holds 4 cells"},
		{obj("src", "https://example.com/a.png"), "not fetched"},
	} {
		if r, text := callTool(t, m, "import_sprite", c.args); r != nil || !strings.Contains(text, c.want) {
			t.Errorf("%v: %q want %q", c.args, text, c.want)
		}
	}
}

func TestImportSpriteMapsOntoAPalette(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	red, blue, off := color.NRGBA{255, 0, 0, 255}, color.NRGBA{0, 0, 255, 255}, color.NRGBA{250, 4, 2, 255}
	src := spriteDataURL("image/png", pngOf(t, 3, 1, map[[2]int]color.NRGBA{{0, 0}: blue, {1, 0}: red}))
	r, text := callTool(t, m, "import_sprite", obj("src", src, "palette", []any{"#00ff00", obj("color", "#ff0000", "name", "red"), "#0000ff"}))
	if r == nil {
		t.Fatal(text)
	}
	sc := r.Obj("structuredContent")
	sprite := s.Doc().Obj("nodes").Obj(sc.Str("spriteId"))
	pal := sprite.Arr("palette")
	if sc.Num("paletteSize") != 4 || pal[0].(*jsonv.Object).Str("color") != "#00000000" || pal[2].(*jsonv.Object).Str("name") != "red" {
		t.Fatalf("palette %v", pal)
	}
	if rows := pixelRows(t, m, sc.Strings("layerIds")[0]); !slices.Equal(rows, []string{"32."}) {
		t.Fatalf("rows %v", rows)
	}

	gpl := "GIMP Palette\nName: Test\nColumns: 4\n#\n  0   0   0\tUntitled\n255   0   0\tRed\n  0   0 255\tDeep blue\n"
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "project.gpl"), []byte(gpl), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(ImportDirsEnv, dir)
	for _, p := range []any{gpl, "project.gpl"} {
		r, text = callTool(t, m, "import_sprite", obj("src", src, "palette", p))
		if r == nil {
			t.Fatal(text)
		}
		sc = r.Obj("structuredContent")
		pal = s.Doc().Obj("nodes").Obj(sc.Str("spriteId")).Arr("palette")
		if len(pal) != 4 || pal[3].(*jsonv.Object).Str("name") != "Deep blue" || pal[1].(*jsonv.Object).Has("name") {
			t.Fatalf("gpl palette %v", pal)
		}
		if rows := pixelRows(t, m, sc.Strings("layerIds")[0]); !slices.Equal(rows, []string{"32."}) {
			t.Fatalf("gpl rows %v", rows)
		}
	}

	offSrc := spriteDataURL("image/png", pngOf(t, 2, 1, map[[2]int]color.NRGBA{{0, 0}: off, {1, 0}: blue}))
	if r, text := callTool(t, m, "import_sprite", obj("src", offSrc, "palette", []any{"#ff0000", "#0000ff"})); r != nil || !strings.Contains(text, "1 image color not in the palette: #fa0402") || !strings.Contains(text, "paletteMatch") {
		t.Fatalf("exact: %s", text)
	}
	r, text = callTool(t, m, "import_sprite", obj("src", offSrc, "palette", []any{"#00000000", "#ff0000", "#0000ff"}, "paletteMatch", "nearest"))
	if r == nil {
		t.Fatal(text)
	}
	sc = r.Obj("structuredContent")
	if !strings.Contains(strings.Join(sc.Strings("warnings"), ""), "mapped to the nearest entry") || sc.Num("paletteSize") != 3 {
		t.Fatalf("nearest %v", sc)
	}
	if rows := pixelRows(t, m, sc.Strings("layerIds")[0]); !slices.Equal(rows, []string{"12"}) {
		t.Fatalf("nearest rows %v", rows)
	}

	for _, c := range []struct {
		args *jsonv.Object
		want string
	}{
		{obj("src", src, "palette", []any{"#ff0000"}, "colorMode", "rgba"), "palette makes an indexed sprite"},
		{obj("src", src, "paletteMatch", "nearest"), "paletteMatch needs palette"},
		{obj("src", src, "palette", []any{"nope"}), `palette[0]: "nope" is not a color`},
		{obj("src", src, "palette", "GIMP Palette\n1 2\n"), ".gpl line 2"},
		{obj("src", src, "palette", "missing.gpl"), "palette: cannot read"},
		{obj("src", spriteDataURL("application/octet-stream", asetest.Encode(importAse(), asetest.Options{})), "palette", []any{"#ff0000"}), "palette does not apply to an .aseprite file"},
	} {
		if r, text := callTool(t, m, "import_sprite", c.args); r != nil || !strings.Contains(text, c.want) {
			t.Errorf("%v: %q want %q", c.args, text, c.want)
		}
	}
}

func TestImportSpriteBatchGrid(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)
	red := color.NRGBA{R: 255, A: 255}
	sheet := spriteDataURL("image/png", pngOf(t, 4, 2, map[[2]int]color.NRGBA{{0, 0}: red, {2, 0}: red}))
	tall := spriteDataURL("image/png", pngOf(t, 2, 4, map[[2]int]color.NRGBA{{0, 0}: red}))
	ase := spriteDataURL("application/octet-stream", asetest.Encode(importAse(), asetest.Options{}))
	r, text := callTool(t, m, "import_sprite", obj(
		"items", []any{
			obj("src", sheet, "name", "Walk", "slice", obj("width", 2.0, "height", 2.0), "tags", []any{obj("name", "walk", "from", 0.0, "to", 1.0)}),
			obj("src", tall),
			obj("src", ase, "name", "Knight"),
		},
		"grid", obj("columns", 2.0, "gap", 10.0), "pixelScale", 4.0, "x", 100.0, "y", 50.0, "historyLabel", "import cast"))
	if r == nil {
		t.Fatal(text)
	}
	sc := r.Obj("structuredContent")
	ids := sc.Strings("spriteIds")
	if len(ids) != 3 {
		t.Fatalf("spriteIds %v", ids)
	}
	grid := sc.Obj("grid")
	if grid.Num("columns") != 2 || grid.Num("rows") != 2 || grid.Num("cellWidth") != 16 || grid.Num("cellHeight") != 16 || grid.Num("gap") != 10 {
		t.Fatalf("grid %v", grid)
	}
	nodes := s.Doc().Obj("nodes")
	want := []struct {
		name  string
		x, y  float64
		frame int
	}{{"Walk", 100, 50, 2}, {"Sprite 2", 126, 50, 1}, {"Knight", 100, 76, 2}}
	for i, w := range want {
		n := nodes.Obj(ids[i])
		if n.Str("name") != w.name || n.Num("x") != w.x || n.Num("y") != w.y || len(n.Arr("frames")) != w.frame {
			t.Errorf("sprite %d: %s at %v,%v with %d frames, want %+v", i, n.Str("name"), n.Num("x"), n.Num("y"), len(n.Arr("frames")), w)
		}
	}
	sprites := sc.Arr("sprites")
	if sprites[0].(*jsonv.Object).Arr("tags")[0] != "walk" || !strings.Contains(strings.Join(sprites[2].(*jsonv.Object).Strings("warnings"), "\n"), "tilemap layers skipped (map)") {
		t.Fatalf("sprites %v", sprites)
	}
	if groups := nodes.Obj(ids[2]).Arr("layerGroups"); len(groups) != 1 || groups[0].(*jsonv.Object).Str("name") != "gear" {
		t.Fatalf("knight layerGroups %v", groups)
	}
	if !s.CanUndo() {
		t.Fatal("nothing to undo")
	}
	if ok, err := s.Undo("agent:test"); !ok || err != nil {
		t.Fatalf("undo: %v %v", ok, err)
	}
	for _, id := range ids {
		if nodes := s.Doc().Obj("nodes"); nodes.Has(id) {
			t.Fatalf("undo left %s: the batch is not one step", id)
		}
	}

	r, text = callTool(t, m, "import_sprite", obj("items", []any{obj("src", tall), obj("src", tall)}))
	if r == nil {
		t.Fatal(text)
	}
	free := r.Obj("structuredContent").Obj("grid")
	if free.Num("columns") != 2 || free.Num("rows") != 1 {
		t.Fatalf("default grid %v", free)
	}

	for _, c := range []struct {
		args *jsonv.Object
		want string
	}{
		{obj(), "give src (one sprite) or items"},
		{obj("src", tall, "grid", obj("columns", 2.0)), "grid lays out items"},
		{obj("src", tall, "items", []any{obj("src", tall)}), "src goes inside each entry of items"},
		{obj("items", []any{obj("src", tall), obj("src", "https://example.com/a.png")}), "items[1]: src"},
	} {
		if r, text := callTool(t, m, "import_sprite", c.args); r != nil || !strings.Contains(text, c.want) {
			t.Errorf("%v: %q want %q", c.args, text, c.want)
		}
	}
}

func makeUpscaledTestPNG(t *testing.T, baseW, baseH, scale int, frames int) []byte {
	t.Helper()
	w, h := baseW*scale*frames, baseH*scale
	pixels := map[[2]int]color.NRGBA{}
	pal := []color.NRGBA{
		{24, 20, 37, 255},
		{228, 59, 68, 255},
		{254, 174, 52, 255},
		{99, 199, 77, 255},
		{0, 149, 233, 255},
	}
	for f := range frames {
		xOff := f * baseW * scale
		for by := 1; by < baseH-1; by++ {
			for bx := 1; bx < baseW-1; bx++ {
				var c color.NRGBA
				if bx == 1 || bx == baseW-2 || by == 1 || by == baseH-2 {
					c = pal[0]
				} else {
					c = pal[1+((bx/2+by/2+f)%4)]
				}
				for sy := range scale {
					for sx := range scale {
						px := c
						// Add slight per-frame color drift to exercise shared OKLab quantization
						if f > 0 && px.R > 30 && px.R < 250 {
							px.R += uint8(f * 2)
						}
						pixels[[2]int{xOff + bx*scale + sx, by*scale + sy}] = px
					}
				}
			}
		}
	}
	return pngOf(t, w, h, pixels)
}

func TestImportSpritePixelateMCP(t *testing.T) {
	s, _ := openTemp(t)
	m := NewMCP(s, "agent:test", nil)

	// 2-frame sheet where each frame is 12x12 pixel art upscaled 4x -> 48x48 per cell (96x48 sheet)
	sheet := spriteDataURL("image/png", makeUpscaledTestPNG(t, 12, 12, 4, 2))
	r, text := callTool(t, m, "import_sprite", obj(
		"src", sheet,
		"name", "PixelatedHero",
		"slice", obj("width", 48.0, "height", 48.0),
		"pixelate", obj("mode", "auto_grid", "maxColors", 6.0, "sharedPalette", true, "cleanAlpha", true),
	))
	if r == nil {
		t.Fatal(text)
	}
	sc := r.Obj("structuredContent")
	if sc.Num("gridWidth") != 12 || sc.Num("gridHeight") != 12 || sc.Num("frames") != 2 || sc.Str("colorMode") != "indexed" {
		t.Fatalf("unexpected auto_grid summary: %v", sc)
	}
	if sc.Num("paletteSize") > 7 { // index 0 transparent + <= 6 opaque colors
		t.Fatalf("shared palette exceeded maxColors=6: paletteSize=%v", sc.Num("paletteSize"))
	}
	pix := sc.Obj("pixelate")
	if pix == nil || pix.Str("mode") != "auto_grid" || pix.Num("detectedStepX") != 4 || pix.Num("detectedStepY") != 4 {
		t.Fatalf("unexpected pixelate metadata: %v", pix)
	}

	// Explicit palette + pixelate defaults paletteMatch to nearest
	rPal, text := callTool(t, m, "import_sprite", obj(
		"src", sheet,
		"slice", obj("width", 48.0, "height", 48.0),
		"palette", []any{"#181425", "#e43b44", "#feae34"},
		"pixelate", obj("mode", "pixeloe", "targetWidth", 12.0, "targetHeight", 12.0),
	))
	if rPal == nil {
		t.Fatal(text)
	}
	palSC := rPal.Obj("structuredContent")
	if palSC.Num("gridWidth") != 12 || palSC.Num("paletteSize") != 4 || palSC.Str("colorMode") != "indexed" {
		t.Fatalf("unexpected pixeloe + explicit palette summary: %v", palSC)
	}

	// Reject pixelate on .aseprite and reject k_centroid without target dimensions
	ase := spriteDataURL("application/octet-stream", asetest.Encode(importAse(), asetest.Options{}))
	if rBad, errText := callTool(t, m, "import_sprite", obj("src", ase, "pixelate", obj("mode", "auto_grid"))); rBad != nil || !strings.Contains(errText, "pixelate does not apply to an .aseprite file") {
		t.Fatalf("expected aseprite rejection, got r=%v err=%q", rBad, errText)
	}
	if rBad, errText := callTool(t, m, "import_sprite", obj("src", sheet, "pixelate", obj("mode", "k_centroid"))); rBad != nil || !strings.Contains(errText, "requires targetWidth") {
		t.Fatalf("expected k_centroid targetWidth error, got r=%v err=%q", rBad, errText)
	}
}
